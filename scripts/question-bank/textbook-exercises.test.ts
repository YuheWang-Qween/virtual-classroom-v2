import assert from "node:assert/strict";
import fileSystem from "node:fs/promises";
import { beforeEach, test } from "node:test";
import { LLMClient, type Message } from "coze-coding-dev-sdk";
import { NextRequest } from "next/server";
import { renderLatex, splitMath } from "@/components/math/math-text";
import { POST as chat } from "@/app/api/chat/route";
import { GET as list } from "@/app/api/question-bank/[volumeId]/route";
import { GET as originalImage, POST as answer } from "@/app/api/question-bank/[volumeId]/[questionId]/route";
import { SUPABASE_AUTH_COOKIE_NAME } from "@/lib/supabase-cookie-config";
import { getTextbookExerciseCatalog, readTextbookExercises } from "@/lib/math/textbook-exercises";
import { formatTextbookExercise, normalizeExtractedTextbookExerciseText } from "@/lib/math/textbook-exercise-text";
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

test("requires login to read textbook exercises, view original images or request answers", async () => {
  assert.equal((await list(request("/api/question-bank/j7a?lessonId=j7a-u1-l1", false), volumeParams("j7a"))).status, 401);
  assert.equal((await originalImage(request(questionUrl, false), questionParams())).status, 401);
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

test("every indexed exercise has a valid lesson, a unique ID, a text prompt and an original crop", async () => {
  for (const [volumeId, volume] of Object.entries(TEXTBOOK_FILES)) {
    const questions = await readTextbookExercises(volumeId);
    assert.ok(questions?.length, `${volumeId}: missing index`);
    const images = new Set(await fileSystem.readdir(`content/question-bank/img/${volumeId}`));
    questions.forEach((question, index) => {
      assert.equal(question.id, `${volumeId}-${String(index + 1).padStart(4, "0")}`);
      assert.ok(images.has(`${question.id}.webp`), `${question.id}: missing original crop`);
      assert.ok(question.lessonId && Object.hasOwn(volume.pages, question.lessonId), question.id);
      assert.ok(Number.isInteger(question.page) && question.page >= volume.pages[question.lessonId], question.id);
      assert.ok(question.text.trim(), question.id);
      assert.doesNotMatch(question.text, /请看教材原图|查看原图|data:image\/|!\[|<img\b|\\includegraphics|\.webp\b/i, question.id);
      assert.doesNotMatch(question.text, /第\s*[\d０-９]+\s*页/, question.id);
      assert.doesNotMatch(question.text.replace(/[\n\t]/gu, ""), /[\p{Cc}\p{Co}\uFFFD]/u, question.id);
      assert.doesNotMatch(question.text, /[烄烅烆烍烌烎ႁϧ᪝᪚᭧๊]/u, question.id);
      for (const segment of splitMath(question.text)) {
        if (segment.kind === "math") assert.doesNotMatch(renderLatex(segment.value, segment.display), /katex-error/u, question.id);
        else assert.doesNotMatch(segment.value, /\\[()[\]]/u, question.id);
      }
    });
  }
});

test("normalizes wrapped Chinese text without changing explicit math punctuation", () => {
  assert.equal(
    normalizeExtractedTextbookExerciseText("如图,在平面直角坐标系中有点\\(A(5,0)\\),求这两点间\n的距离."),
    "如图，在平面直角坐标系中有点\\(A(5,0)\\)，求这两点间的距离。",
  );
  assert.equal(
    normalizeExtractedTextbookExerciseText("向量OA→\n\uE5C6=a."),
    "向量\\(\\overrightarrow{OA}\\)=a。",
  );
  const formula = String.raw`\[f(x,y)=\frac{n!}{2!}\qquad (x:y=2:1).\]`;
  assert.equal(normalizeExtractedTextbookExerciseText(`验证:\n${formula}`), `验证：\n${formula}`);
  assert.equal(normalizeExtractedTextbookExerciseText("点A(x,y)在区间[-2,1)内,求n!."), "点A(x,y)在区间[-2,1)内，求n!。");
  assert.equal(normalizeExtractedTextbookExerciseText("比较.5与0.05."), "比较.5与0.05。");
  assert.equal(normalizeExtractedTextbookExerciseText(`\u00001\u0000${formula}`), `\u00001\u0000${formula}`);
  assert.equal(normalizeExtractedTextbookExerciseText("如下表:\n组别\nA\nB\nC\n1\n2\n3"), "如下表：\n组别\nA\nB\nC\n1\n2\n3");
  assert.equal(normalizeExtractedTextbookExerciseText("销售量如下:\n甲组 12 13 14\n乙组 16 15 14"), "销售量如下：\n甲组 12 13 14\n乙组 16 15 14");
});

test("reviewed middle-school questions use clean textbook typography without figure-label OCR", async () => {
  const questions = await readTextbookExercises("j8b");
  assert.ok(questions);
  const coordinateQuestion = questions.find((question) => question.id === "j8b-0064");
  const pondQuestion = questions.find((question) => question.id === "j8b-0065");

  assert.equal(coordinateQuestion?.text, "如图，在平面直角坐标系中有两点 \\(A(5,0)\\) 和 \\(B(0,4)\\)，求这两点间的距离。");
  assert.equal(pondQuestion?.text, "如图，\\(A\\)、\\(B\\) 是池塘边上的两点，\\(C\\) 是与 \\(BA\\) 方向成直角的方向上一点，测得 \\(BC=60\\,\\mathrm{m}\\)，\\(AC=20\\,\\mathrm{m}\\)。求 \\(A\\)、\\(B\\) 两点间的距离（结果取整数）。");
});

test("reviewed source crops exclude page furniture and unrelated following-page text", async () => {
  const elementary = await readTextbookExercises("j7a");
  const symmetry = await readTextbookExercises("j9a");
  const vectors = await readTextbookExercises("s2a");
  const algebraQuestion = elementary?.find((question) => question.id === "j7a-0141");
  const symmetryQuestion = symmetry?.find((question) => question.id === "j9a-0173");
  const vectorQuestion = vectors?.find((question) => question.id === "s2a-0088");

  assert.match(algebraQuestion?.text ?? "", /（4）甲、乙两地相距/);
  assert.match(algebraQuestion?.text ?? "", /华罗庚纪念馆目前累计接待/);
  assert.doesNotMatch(algebraQuestion?.text ?? "", /|ӨᎭ|专著和/);
  assert.match(symmetryQuestion?.text ?? "", /蜂巢图案/);
  assert.match(vectorQuestion?.text ?? "", /（3）当/);
  assert.doesNotMatch(vectorQuestion?.text ?? "", /本章知识结构|必修课程/);
});

test("keeps grouping, fractional exponents, data columns and continuation questions in the served text", async () => {
  const books = await Promise.all(["j7b", "j8b", "s1a", "ode4"].map(readTextbookExercises));
  const text = new Map(books.flatMap((questions) => (questions ?? []).map((question) => [question.id, question.text] as const)));
  const choices = text.get("j7b-0187") ?? "";
  assert.deepEqual([...choices.matchAll(/^（([A-D])）/gmu)].map((match) => match[1]), ["A", "B", "C", "D"]);
  assert.ok(choices.includes(String.raw`\begin{cases}x+6y=4\\3x-y=2.5\end{cases}`));
  assert.ok(text.get("s1a-0165")?.includes(String.raw`a^{-\frac{3}{5}}`));
  const sales = (text.get("j7b-0336") ?? "").split("\n").filter((line) => /^\d/u.test(line));
  assert.deepEqual(sales.map((row) => row.split(/\s+/u).length), [12, 12, 12, 12]);
  assert.match(text.get("s1a-0164") ?? "", /（1）将利润[\s\S]+（2）当月产量为何值时/);
  assert.match(text.get("j8b-0079") ?? "", /\\frac\{1\}\{12\}/u);
  assert.match(text.get("ode4-0018") ?? "", /（16）.*\\int_0\^x/u);
});

test("opens the original question crop in each textbook volume", async () => {
  for (const volumeId of Object.keys(TEXTBOOK_FILES)) {
    const questionId = `${volumeId}-0001`;
    const response = await originalImage(request(`/api/question-bank/${volumeId}/${questionId}`), questionParams(volumeId, questionId));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/webp");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
    assert.deepEqual(bytes, await fileSystem.readFile(`content/question-bank/img/${volumeId}/${questionId}.webp`));
  }
});

test("rejects unknown, cross-volume and malformed question IDs", async () => {
  for (const params of [questionParams("s1a", QUESTION), questionParams("j7a", "j7a-9999"), questionParams("j7a", "../j7a")]) {
    assert.equal((await originalImage(request(questionUrl), params)).status, 404);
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
