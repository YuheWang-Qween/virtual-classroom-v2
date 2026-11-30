import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { LLMClient, type Message } from "coze-coding-dev-sdk";
import { NextRequest } from "next/server";
import { POST as chat } from "@/app/api/chat/route";
import { GET as list } from "@/app/api/question-bank/[volumeId]/route";
import { GET as image, POST as answer } from "@/app/api/question-bank/[volumeId]/[questionId]/route";
import { SUPABASE_AUTH_COOKIE_NAME } from "@/lib/supabase-cookie-config";
import { getTextbookExerciseCatalog, readTextbookExercises } from "@/lib/math/textbook-exercises";
import { TEXTBOOK_FILES } from "@/lib/math/textbook-pages";
import type { TextbookExercise } from "@/lib/math/types";

const ORIGIN = "http://localhost";
const AUTH_ORIGIN = "http://supabase.test";
const USER_ID = "e9cd90f1-40e0-4de7-b96f-f02af65487e6";
const QUESTION = "j7a-0015";
const COLLEGE_QUESTION = "ode4-0001";
const ANSWER = "模拟参考答案";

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

function assertOriginalImage(messages: Message[], bytes: Buffer) {
  const content = messages.at(-1)?.content;
  assert.ok(Array.isArray(content));
  const attachment = content.find((part) => part.type === "image_url");
  assert.equal(attachment?.image_url?.url, `data:image/webp;base64,${bytes.toString("base64")}`);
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

test("requires login to read exercise metadata, images, or answers", async () => {
  assert.equal((await list(request("/api/question-bank/j7a?lessonId=j7a-u1-l1", false), volumeParams("j7a"))).status, 401);
  assert.equal((await image(request(questionUrl, false), questionParams())).status, 401);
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

test("every indexed question has a unique ID, valid lesson and original WebP", async () => {
  for (const [volumeId, volume] of Object.entries(TEXTBOOK_FILES)) {
    const questions = await readTextbookExercises(volumeId);
    assert.ok(questions?.length, `${volumeId}: missing index`);
    const path = join("content", "question-bank", "img", volumeId);
    const files = await readdir(path);
    const names = questions.map((question, index) => {
      assert.equal(question.id, `${volumeId}-${String(index + 1).padStart(4, "0")}`);
      assert.ok(question.lessonId && Object.hasOwn(volume.pages, question.lessonId), question.id);
      assert.ok(Number.isInteger(question.page) && question.page >= volume.pages[question.lessonId], question.id);
      return `${question.id}.webp`;
    });
    assert.deepEqual(files.sort(), names);
    const sample = await readFile(join(path, names[0]));
    assert.equal(sample.subarray(0, 4).toString(), "RIFF");
    assert.equal(sample.subarray(8, 12).toString(), "WEBP");
  }
});

test("serves original WebP bytes for a known question in its own volume", async () => {
  const response = await image(request(questionUrl), questionParams());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(`content/question-bank/img/j7a/${QUESTION}.webp`));
  assert.equal((await image(request(questionUrl), questionParams("s1a", QUESTION))).status, 404);
  assert.equal((await image(request(questionUrl), questionParams("j7a", "j7a-9999"))).status, 404);
  assert.equal((await image(request(questionUrl), questionParams("j7a", "../j7a"))).status, 404);
});

test("answers from the original image and sends no reference answer to virtual students", async (context) => {
  const original = await readFile(`content/question-bank/img/j7a/${QUESTION}.webp`);
  const invoke = context.mock.method(LLMClient.prototype, "invoke", async (messages: Message[]) => {
    assertOriginalImage(messages, original);
    return { content: ANSWER };
  });
  const stream = context.mock.method(LLMClient.prototype, "stream", async function* (messages: Message[]) {
    assertOriginalImage(messages, original);
    assert.ok(!JSON.stringify(messages).includes(ANSWER));
    yield { content: JSON.stringify({ replies: [{ speakerId: "s01", content: "我会先检查原图里的条件。" }], hands: [], mentor: "" }) };
  });

  const answerResponse = await answer(request(questionUrl, true, "POST"), questionParams());
  assert.equal(answerResponse.status, 200);
  assert.deepEqual(await answerResponse.json(), { answer: ANSWER });
  assert.equal(invoke.mock.callCount(), 1);

  const body = {
    message: "发一道教材题",
    trigger: "exercise",
    lesson: { scene: "middle", volumeId: "j7a", lessonId: "j7a-u1-l1", title: "有理数" },
    exercise: { text: "发一道教材题", textbookQuestionId: QUESTION, answer: ANSWER },
  };
  const chatResponse = await chat(request("/api/chat", true, "POST", body));
  assert.equal(chatResponse.status, 200);
  assert.match(await chatResponse.text(), /"type":"student_reply"/);
  assert.equal(stream.mock.callCount(), 1);

  const missing = await chat(request("/api/chat", true, "POST", { ...body, exercise: { text: "无效题号", textbookQuestionId: "s1a-0001" } }));
  assert.equal(missing.status, 404);
  assert.equal(stream.mock.callCount(), 1);
});

test("college textbook questions use their original image and college-level answer prompt", async (context) => {
  const original = await readFile(`content/question-bank/img/ode4/${COLLEGE_QUESTION}.webp`);
  const url = `/api/question-bank/ode4/${COLLEGE_QUESTION}`;
  const params = questionParams("ode4", COLLEGE_QUESTION);
  const response = await image(request(url), params);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), original);
  context.mock.method(LLMClient.prototype, "invoke", async (messages: Message[]) => {
    assert.match(String(messages[0].content), /大学数学教师/);
    assertOriginalImage(messages, original);
    return { content: ANSWER };
  });
  const answerResponse = await answer(request(url, true, "POST"), params);
  assert.equal(answerResponse.status, 200);

  const stream = context.mock.method(LLMClient.prototype, "stream", async function* (messages: Message[]) {
    assertOriginalImage(messages, original);
    yield { content: JSON.stringify({ replies: [{ speakerId: "s01", content: "我会先判断方程的阶。" }], hands: [], mentor: "" }) };
  });
  const body = {
    message: "发一道教材题",
    trigger: "exercise",
    lesson: { scene: "college", collegeEntry: "catalog", volumeId: "ode4", lessonId: "ode4-c1-s2", title: "常微分方程基本概念" },
    exercise: { text: "教材习题", textbookQuestionId: COLLEGE_QUESTION },
  };
  const sent = await chat(request("/api/chat", true, "POST", body));
  assert.equal(sent.status, 200);
  assert.match(await sent.text(), /"type":"student_reply"/);
  const topic = await chat(request("/api/chat", true, "POST", { ...body, lesson: { ...body.lesson, collegeEntry: "topic" } }));
  assert.equal(topic.status, 400);
  assert.equal(stream.mock.callCount(), 1);
});
