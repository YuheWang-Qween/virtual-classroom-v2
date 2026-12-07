import assert from "node:assert/strict";
import fileSystem from "node:fs/promises";
import { beforeEach, test } from "node:test";
import { LLMClient, type Message } from "coze-coding-dev-sdk";
import { NextRequest } from "next/server";
import { POST as chat } from "@/app/api/chat/route";
import { GET as list } from "@/app/api/question-bank/[volumeId]/route";
import { POST as answer } from "@/app/api/question-bank/[volumeId]/[questionId]/route";
import { SUPABASE_AUTH_COOKIE_NAME } from "@/lib/supabase-cookie-config";
import { getTextbookExerciseCatalog, readTextbookExercises } from "@/lib/math/textbook-exercises";
import { formatTextbookExercise } from "@/lib/math/textbook-exercise-text";
import { TEXTBOOK_FILES } from "@/lib/math/textbook-pages";
import type { TextbookExercise } from "@/lib/math/types";

const ORIGIN = "http://localhost";
const AUTH_ORIGIN = "http://supabase.test";
const USER_ID = "e9cd90f1-40e0-4de7-b96f-f02af65487e6";
const QUESTION = "j7a-0015";
const COLLEGE_QUESTION = "ode4-0012";
const ANSWER = "模拟参考答案";
const CLIENT_TEXT = "客户端替换的题干";

const encoded = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
const expiresAt = Math.floor(Date.now() / 1000) + 3600;
const accessToken = `${encoded({ alg: "HS256", typ: "JWT" })}.${encoded({ exp: expiresAt, sub: USER_ID })}.dGVzdA`;
const session = `base64-${encoded({ access_token: accessToken, refresh_token: "test-refresh-token", expires_at: expiresAt })}`;

function request(path: string, authenticated = true, method = "GET", body?: unknown): NextRequest {
  const headers = new Headers();
  if (authenticated) headers.set("cookie", `${SUPABASE_AUTH_COOKIE_NAME}=${session}`);
  if (body) headers.set("content-type", "application/json");
  return new NextRequest(`${ORIGIN}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
}

const volumeParams = (volumeId: string) => ({ params: Promise.resolve({ volumeId }) });
const questionParams = (volumeId = "j7a", questionId = QUESTION) => ({ params: Promise.resolve({ volumeId, questionId }) });
const questionUrl = `/api/question-bank/j7a/${QUESTION}`;

async function listedQuestion(volumeId: string, lessonId: string, id: string): Promise<TextbookExercise> {
  const response = await list(request(`/api/question-bank/${volumeId}?lessonId=${lessonId}`), volumeParams(volumeId));
  assert.equal(response.status, 200);
  const { questions } = (await response.json()) as { questions: TextbookExercise[] };
  const question = questions.find((item) => item.id === id);
  assert.ok(question, id);
  return question;
}

function assertTextPrompt(messages: Message[], expected: string) {
  assert.ok(messages.every((message) => typeof message.content === "string"));
  assert.equal(messages.at(-1)?.content, expected);
  assert.doesNotMatch(JSON.stringify(messages), /data:image\/|image_url|以原图为准/);
  assert.ok(!JSON.stringify(messages).includes(CLIENT_TEXT));
}

beforeEach((context) => {
  if (!("mock" in context)) throw new Error("This hook requires a test context");
  Object.assign(process.env, {
    COZE_SUPABASE_URL: AUTH_ORIGIN,
    COZE_SUPABASE_ANON_KEY: "local-test-key",
    COZE_WORKLOAD_IDENTITY_API_KEY: "local-test-key",
    COZE_INTEGRATION_BASE_URL: "http://coze.test",
    COZE_INTEGRATION_MODEL_BASE_URL: "http://coze.test",
  });
  context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    assert.equal(url, `${AUTH_ORIGIN}/auth/v1/user`);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    assert.equal(headers.get("authorization"), `Bearer ${accessToken}`);
    return Response.json({ id: USER_ID, app_metadata: { app_role: "student" }, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
  });
});

test("requires login to read textbook exercises or request answers", async () => {
  assert.equal((await list(request("/api/question-bank/j7a?lessonId=j7a-u1-l1", false), volumeParams("j7a"))).status, 401);
  assert.equal((await answer(request(questionUrl, false, "POST"), questionParams())).status, 401);
});

test("limits lists to the selected chapter in all textbook volumes", async () => {
  for (const volumeId of Object.keys(TEXTBOOK_FILES)) {
    const catalog = getTextbookExerciseCatalog(volumeId);
    assert.ok(catalog);
    const chapter = catalog.chapters[0];
    const response = await list(request(`/api/question-bank/${volumeId}?lessonId=${chapter[0]}`), volumeParams(volumeId));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const { questions } = (await response.json()) as { questions: TextbookExercise[] };
    assert.ok(questions.length > 0, `${volumeId}: the first chapter has no exercises`);
    assert.ok(questions.every((question) => question.lessonId && chapter.includes(question.lessonId)));
  }
  assert.equal((await list(request("/api/question-bank/j7a?lessonId=s1a-u1-l1"), volumeParams("j7a"))).status, 400);
  assert.equal((await list(request("/api/question-bank/ode4?lessonId=j9b-u1-l1"), volumeParams("ode4"))).status, 400);
  assert.equal((await list(request("/api/question-bank/unknown"), volumeParams("unknown"))).status, 404);
});

test("every indexed exercise has a valid lesson, a unique ID and a text prompt", async () => {
  for (const [volumeId, volume] of Object.entries(TEXTBOOK_FILES)) {
    const questions = await readTextbookExercises(volumeId);
    assert.ok(questions?.length, `${volumeId}: missing index`);
    questions.forEach((question, index) => {
      assert.equal(question.id, `${volumeId}-${String(index + 1).padStart(4, "0")}`);
      assert.ok(question.lessonId && Object.hasOwn(volume.pages, question.lessonId), question.id);
      assert.ok(Number.isInteger(question.page) && question.page >= volume.pages[question.lessonId], question.id);
      assert.ok(question.text.trim(), question.id);
      assert.doesNotMatch(question.text, /请看教材原图|查看原图|data:image\/|!\[|<img\b|\\includegraphics|\.webp\b/i, question.id);
      assert.doesNotMatch(question.text, /第\s*[\d０-９]+\s*页/, question.id);
    });
  }
});

test("rejects unknown, cross-volume and malformed question IDs", async () => {
  for (const params of [questionParams("s1a", QUESTION), questionParams("j7a", "j7a-9999"), questionParams("j7a", "../j7a")]) {
    assert.equal((await answer(request(questionUrl, true, "POST"), params)).status, 404);
  }
});

test("answers and student replies use the displayed text without disclosing the reference answer", async (context) => {
  const displayed = await listedQuestion("j7a", "j7a-u1-l1", QUESTION);
  assert.match(displayed.text, /转盘型密码锁/);
  const prompt = formatTextbookExercise(displayed);
  const invoke = context.mock.method(LLMClient.prototype, "invoke", async (messages: Message[]) => {
    assertTextPrompt(messages, prompt);
    return { content: ANSWER };
  });
  const stream = context.mock.method(LLMClient.prototype, "stream", async function* (messages: Message[]) {
    assertTextPrompt(messages, `讲授者发题：${prompt}`);
    assert.ok(!JSON.stringify(messages).includes(ANSWER));
    yield { content: JSON.stringify({ replies: [{ speakerId: "s01", content: "我先按顺序记录转盘的转动方向。" }], hands: [], mentor: "" }) };
  });

  const answerResponse = await answer(request(questionUrl, true, "POST"), questionParams());
  assert.equal(answerResponse.status, 200);
  assert.deepEqual(await answerResponse.json(), { answer: ANSWER });
  assert.equal(invoke.mock.callCount(), 1);

  const body = {
    message: CLIENT_TEXT,
    trigger: "exercise",
    lesson: { scene: "middle", volumeId: "j7a", lessonId: "j7a-u1-l1", title: "有理数" },
    exercise: { text: CLIENT_TEXT, textbookQuestionId: QUESTION, answer: ANSWER },
  };
  const chatResponse = await chat(request("/api/chat", true, "POST", body));
  assert.equal(chatResponse.status, 200);
  assert.match(await chatResponse.text(), /"type":"student_reply"/);
  assert.equal(stream.mock.callCount(), 1);

  const missing = await chat(request("/api/chat", true, "POST", { ...body, exercise: { text: "无效题号", textbookQuestionId: "s1a-0001" } }));
  assert.equal(missing.status, 404);
  assert.equal(stream.mock.callCount(), 1);
});

test("college catalogue questions use the transcribed formula for both students and the college-level answer", async (context) => {
  const lessonId = "ode4-c2-s1";
  const displayed = await listedQuestion("ode4", lessonId, COLLEGE_QUESTION);
  assert.ok(displayed.text.includes("\\int_0^x f(t)"));
  const prompt = formatTextbookExercise(displayed);
  const url = `/api/question-bank/ode4/${COLLEGE_QUESTION}`;
  const params = questionParams("ode4", COLLEGE_QUESTION);
  context.mock.method(LLMClient.prototype, "invoke", async (messages: Message[]) => {
    assert.match(String(messages[0].content), /大学数学教师/);
    assertTextPrompt(messages, prompt);
    return { content: ANSWER };
  });
  const answerResponse = await answer(request(url, true, "POST"), params);
  assert.equal(answerResponse.status, 200);

  const stream = context.mock.method(LLMClient.prototype, "stream", async function* (messages: Message[]) {
    assertTextPrompt(messages, `讲授者发题：${prompt}`);
    yield { content: JSON.stringify({ replies: [{ speakerId: "s01", content: "我会先设一个函数表示这个积分。" }], hands: [], mentor: "" }) };
  });
  const body = {
    message: "发一道教材题",
    trigger: "exercise",
    lesson: { scene: "college", collegeEntry: "catalog", volumeId: "ode4", lessonId, title: "变量分离方程" },
    exercise: { text: "教材习题", textbookQuestionId: COLLEGE_QUESTION },
  };
  const sent = await chat(request("/api/chat", true, "POST", body));
  assert.equal(sent.status, 200);
  assert.match(await sent.text(), /"type":"student_reply"/);
  const topic = await chat(request("/api/chat", true, "POST", { ...body, lesson: { ...body.lesson, collegeEntry: "topic" } }));
  assert.equal(topic.status, 400);
  assert.equal(stream.mock.callCount(), 1);
});

test("a missing transcription can neither be sent nor answered using an image", async (context) => {
  const question = await listedQuestion("j7a", "j7a-u1-l1", QUESTION);
  const lesson = { scene: "middle", volumeId: "j7a", lessonId: question.lessonId, title: "有理数" };
  for (const text of ["   ", "题面请看教材原图。"]) {
    const read = context.mock.method(fileSystem, "readFile", async (path: string) => {
      assert.ok(path.endsWith("/j7a.json"));
      return Buffer.from(JSON.stringify([{ ...question, text }]));
    });
    assert.equal((await listedQuestion("j7a", "j7a-u1-l1", QUESTION)).text, "");
    assert.equal((await answer(request(questionUrl, true, "POST"), questionParams())).status, 422);
    const sent = await chat(request("/api/chat", true, "POST", {
      trigger: "exercise", message: CLIENT_TEXT, lesson, exercise: { text: CLIENT_TEXT, textbookQuestionId: QUESTION },
    }));
    assert.equal(sent.status, 422);
    read.mock.restore();
  }
});
