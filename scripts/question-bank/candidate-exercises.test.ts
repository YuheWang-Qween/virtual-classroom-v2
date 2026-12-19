import assert from "node:assert/strict";
import { beforeEach, test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { AuthClient } from "@supabase/supabase-js";
import { LLMClient, type Message } from "coze-coding-dev-sdk";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/lesson-plan/route";
import { findCollegeTextbook, getCollegeLessonOptions, resolveCollegeLesson } from "@/lib/math/college-catalog";
import { readLessonPlan } from "@/lib/math/lesson-plan-stream";
import { describeLessonScope } from "@/lib/math/scenes";
import { getTextbookLink } from "@/lib/math/textbook-pages";
import type { LessonBlueprint, LessonContext } from "@/lib/math/types";

beforeEach((context) => {
  if (!("mock" in context)) throw new Error("Expected a test context");
  Object.assign(process.env, {
    COZE_SUPABASE_URL: "http://supabase.test",
    COZE_SUPABASE_ANON_KEY: "test-key",
    COZE_WORKLOAD_IDENTITY_API_KEY: "test-key",
    COZE_INTEGRATION_MODEL_BASE_URL: "http://coze.test",
  });
  context.mock.method(AuthClient.prototype, "getUser", async () => ({ data: { user: { id: "test-user" } } }));
});

function requestBatch(lesson: LessonContext, seenIds: string[] = [], exclude: string[] = [], accept = "application/json"): Promise<Response> {
  return POST(new NextRequest("http://localhost/api/lesson-plan", {
    method: "POST",
    headers: { "content-type": "application/json", accept },
    body: JSON.stringify({ lesson, seenIds, exclude }),
  }));
}

function output(texts: string[]): { content: string } {
  return { content: JSON.stringify({ keyPoints: ["定义"], exercises: texts.map((text) => ({ text, answer: "参考答案" })) }) };
}

function mockOutput(context: TestContext, reply: (messages: Message[]) => Promise<{ content: string }>): void {
  context.mock.method(LLMClient.prototype, "stream", async function* (messages: Message[]) {
    yield await reply(messages);
  });
}

function stems(label: string): string[] {
  return Array.from({ length: 8 }, (_, index) => `${label}：练习 ${index + 1}`);
}

async function batchFrom(response: Response): Promise<{ blueprint: LessonBlueprint; cached: boolean }> {
  assert.equal(response.status, 200);
  return response.json();
}

test("a primary classroom accepts a self-chosen topic and generates exercises for that age group", async (context) => {
  const lesson: LessonContext = { scene: "primary", title: "认识分数" };
  mockOutput(context, async (messages) => {
    const prompt = String(messages[0].content);
    assert.match(prompt, /小学数学试讲/);
    assert.ok(prompt.includes(lesson.title));
    return output(["把一个圆平均分成四份，其中的一份可以用哪个分数表示？"]);
  });
  const { blueprint } = await batchFrom(await requestBatch(lesson));
  assert.equal(blueprint.exercises.length, 1);
});

test("every ODE section offers individual teaching points and its original whole-section scope", () => {
  const book = findCollegeTextbook("ode4");
  assert.ok(book);
  const ids = new Set<string>();
  for (const chapter of book.chapters) {
    for (const section of chapter.sections) {
      const options = getCollegeLessonOptions(book, chapter, section);
      const points = options.filter((option) => option.lesson.teachingPoint);
      const whole = options.find((option) => !option.lesson.teachingPoint);
      assert.ok(points.length > 1 && whole, section.no);
      assert.deepEqual(points.map((point) => point.label), section.suggestedTopics ?? section.subsections);
      assert.deepEqual(whole.lesson.sectionOutline, section.subsections);
      assert.ok(getTextbookLink(book.id, section.id)?.page);
      for (const option of options) {
        assert.ok(!ids.has(option.id));
        ids.add(option.id);
        assert.equal(option.lesson.lessonId, section.id);
        assert.equal(option.lesson.isOptionalSection, section.optional);
      }
      for (const { label, lesson } of points) {
        assert.equal(lesson.title, label);
        assert.equal(lesson.sectionOutline, undefined);
        assert.ok(describeLessonScope(lesson).includes(`只试讲「${label}」`));
      }
    }
  }
});

test("students can keep a catalog scope or use just their selected subdivision without losing the textbook section", () => {
  const book = findCollegeTextbook("ode4");
  assert.ok(book);
  const draft = { enabled: true, selectedId: 2, points: [{ id: 1, text: "另一个细分点" }, { id: 2, text: "  本次讲解的细分点  " }] };
  for (const section of book.chapters[0].sections) {
    const options = getCollegeLessonOptions(book, book.chapters[0], section);
    const parent = options[0].lesson;
    const whole = options[options.length - 1].lesson;
    assert.equal(resolveCollegeLesson(parent, { ...draft, enabled: false }), parent);
    assert.equal(resolveCollegeLesson(whole, draft), whole);
    assert.equal(resolveCollegeLesson(parent, { ...draft, points: [{ id: 2, text: "  " }] }), undefined);
    const refined = resolveCollegeLesson(parent, draft);
    assert.ok(refined);
    assert.deepEqual(refined, { ...parent, parentTeachingPoint: parent.teachingPoint, teachingPoint: "本次讲解的细分点", title: "本次讲解的细分点" });
    assert.ok(describeLessonScope(refined).includes(`所属教材知识点「${parent.teachingPoint}」`));
    assert.ok(!describeLessonScope(refined).includes("另一个细分点"));
  }
});

test("sibling and student-defined teaching points with the same section ID get separate prompts and cached exercises", async (context) => {
  const book = findCollegeTextbook("ode4");
  assert.ok(book);
  const chapter = book.chapters[1];
  const [first, second] = getCollegeLessonOptions(book, chapter, chapter.sections[0]);
  const subdivisions = { enabled: true, selectedId: 1, points: [{ id: 1, text: "常数解的检验" }, { id: 2, text: "分离后两端的积分" }] };
  const lessons = [first.lesson, second.lesson,
    resolveCollegeLesson(first.lesson, subdivisions),
    resolveCollegeLesson(first.lesson, { ...subdivisions, selectedId: 2 }),
    resolveCollegeLesson(second.lesson, subdivisions),
  ];
  mockOutput(context, async (messages) => {
    const scope = String(messages[0].content);
    const active = lessons.find((lesson) => lesson && scope.includes(describeLessonScope(lesson)));
    assert.ok(active);
    return output(stems([active.parentTeachingPoint, active.title].filter(Boolean).join(" / ")));
  });
  for (const lesson of lessons) {
    assert.ok(lesson);
    const { blueprint, cached } = await batchFrom(await requestBatch(lesson));
    assert.equal(cached, false);
    assert.deepEqual(blueprint.exercises.map((exercise) => exercise.text), stems([lesson.parentTeachingPoint, lesson.title].filter(Boolean).join(" / ")));
    assert.ok((await batchFrom(await requestBatch(lesson))).cached);
    await setImmediate();
  }
});

test("a cold lesson exposes complete questions before the model finishes and replays them to late subscribers", async (context) => {
  const lesson: LessonContext = { scene: "college", title: "分离变量法" };
  const texts = stems("通解");
  const answer = String.raw`代入得 \(y=Ce^x\)。`;
  const block = (text: string) => `<exercise><text>${text}</text><answer>${answer}</answer></exercise>`;
  let release!: () => void;
  const paused = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  context.mock.method(LLMClient.prototype, "stream", async function* () {
    if (++calls > 1) { yield output(stems("预生成")); return; }
    yield { content: JSON.stringify({ keyPoints: ["分离变量"] }) + "\n" + block(texts[0]).slice(0, -3) };
    yield { content: "se>" + block(texts[0]) + "<exercise><text>半道题" };
    await paused;
    yield { content: "</text><answer></answer></exercise>" + texts.slice(1).map(block).join("\n") };
  });

  const first: LessonBlueprint[] = [];
  const response = await requestBatch(lesson, [], [], "text/event-stream");
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  const finished = readLessonPlan(response, (batch) => first.push(batch));
  try {
    await setImmediate();
    assert.deepEqual(first.map((batch) => batch.exercises.map(({ text, answer }) => [text, answer])), [[[texts[0], answer]]]);
    const late: LessonBlueprint[] = [];
    const joined = readLessonPlan(await requestBatch(lesson, [], [], "text/event-stream"), (batch) => late.push(batch));
    await setImmediate();
    assert.deepEqual(late, first);
    assert.equal(calls, 1);
    release();
    const result = await finished;
    assert.deepEqual(await joined, result);
    assert.deepEqual(result.exercises.map((exercise) => exercise.text), texts);
    assert.equal(first[0].exercises.length, 1);
    const cached = await requestBatch(lesson, [], [], "text/event-stream");
    assert.match(cached.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await readLessonPlan(cached, () => assert.fail("cached batches are ready in one response")), result);
  } finally {
    release();
    await setImmediate();
  }
});

test("a swap gets answered questions from the running prefetch and keeps them if that stream fails", async (context) => {
  const lesson: LessonContext = { scene: "middle", title: "实数的运算" };
  const original = stems("计算");
  const next = "验证实数运算律";
  let release!: () => void;
  const paused = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  context.mock.method(LLMClient.prototype, "stream", async function* () {
    if (++calls === 1) { yield output(original); return; }
    yield { content: `<exercise><text>${next}</text><answer>运算过程</answer></exercise>` };
    await paused;
    throw new Error("connection closed");
  });
  const { blueprint } = await batchFrom(await requestBatch(lesson));
  const ids = blueprint.exercises.map((exercise) => exercise.id);
  await setImmediate();
  const discarded = await requestBatch(lesson, ids, original, "text/event-stream");
  await discarded.body!.cancel();
  const snapshots: LessonBlueprint[] = [];
  const finished = readLessonPlan(await requestBatch(lesson, ids, original, "text/event-stream"), (batch) => snapshots.push(batch));
  try {
    await setImmediate();
    assert.equal(calls, 2);
    assert.deepEqual(snapshots.map((batch) => batch.exercises.map((exercise) => exercise.text)), [[next]]);
    release();
    assert.deepEqual(await finished, snapshots[0]);
  } finally {
    release();
    await setImmediate();
  }
});

test("a truncated connection preserves the partial result and reports the interruption across split UTF-8 bytes", async () => {
  const blueprint: LessonBlueprint = {
    keyPoints: ["定义"], requirements: [], competencies: [], exercises: [{ id: "first", text: "求斜率", answer: "2" }],
  };
  const bytes = new TextEncoder().encode(`data: ${JSON.stringify({ type: "exercises", blueprint })}\n\n`);
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
  const received: LessonBlueprint[] = [];
  await assert.rejects(readLessonPlan(response, (batch) => received.push(batch)), /中断/);
  assert.deepEqual(received, [blueprint]);
});

test("middle and college classes can swap past the cache limit without repeating stems or sent IDs", async (context) => {
  let serial = 0;
  mockOutput(context, async () => output(["共有题", ...stems(`变式 ${++serial}`)]));
  for (const scene of ["middle", "college"] as const) {
    const lesson = { scene, title: "函数的定义" };
    const ids = new Set<string>();
    const texts = new Set<string>();
    let previous: string[] = [];
    for (let index = 0; index < 9; index++) {
      const { blueprint, cached } = await batchFrom(await requestBatch(lesson, [...ids], previous));
      assert.equal(blueprint.exercises.length, 8);
      if (index === 1) assert.ok(cached);
      previous = blueprint.exercises.map((exercise) => exercise.text);
      for (const exercise of blueprint.exercises) {
        assert.ok(!ids.has(exercise.id) && !texts.has(exercise.text));
        ids.add(exercise.id);
        texts.add(exercise.text);
      }
      await setImmediate();
    }
    assert.equal(texts.size, 72);
  }
});

test("prewarming and starting a lesson share a batch and fill only the missing exercises", async (context) => {
  const lesson: LessonContext = { scene: "middle", title: "一次函数", goal: "用函数描述水位变化" };
  const texts = stems("水位");
  let firstCalls = 0;
  let fillCalls = 0;
  mockOutput(context, async (messages) => {
    const prompt = String(messages[0].content);
    if (!prompt.includes("换一批要求")) {
      firstCalls++;
      await setImmediate();
      assert.match(prompt, /恰好 8 道/);
      assert.ok(prompt.includes(lesson.goal!));
      return output([...texts.slice(0, 7), `  ${texts[0].replace("水位", "水 位")}  `]);
    }
    if (prompt.includes("恰好 1 道")) {
      fillCalls++;
      assert.ok(prompt.includes(texts[0]));
      return output([texts[7]]);
    }
    return output(stems("预生成"));
  });
  const responses = await Promise.all([requestBatch(lesson), requestBatch(lesson)]);
  const [prewarmed, started] = await Promise.all(responses.map(batchFrom));
  assert.equal(firstCalls, 1);
  assert.equal(fillCalls, 1);
  assert.deepEqual(started.blueprint, prewarmed.blueprint);
  assert.deepEqual(started.blueprint.exercises.map((exercise) => exercise.text), texts);
  await setImmediate();
});

test("the same lesson uses distinct reference material for each generated set", async (context) => {
  const references = ["冷却模型例题", "种群增长例题"];
  mockOutput(context, async (messages) => {
    const reference = references.find((text) => messages.some((message) => message.role === "user" && String(message.content).includes(text)));
    assert.ok(reference);
    assert.ok(!String(messages[0].content).split("## 换一批要求")[0].includes(reference));
    return output(stems(reference));
  });
  for (const notes of references) {
    const lesson: LessonContext = { scene: "college", title: "数学建模与微分方程", notes };
    const { blueprint } = await batchFrom(await requestBatch(lesson));
    assert.ok(blueprint.exercises.every((exercise) => exercise.text.includes(notes)));
  }
  await setImmediate();
});

test("a failed swap leaves the previous batch usable and a retry still excludes it", async (context) => {
  const lesson: LessonContext = { scene: "college", title: "条件概率" };
  let texts = stems("旧批");
  mockOutput(context, async () => output(texts));
  const first = await batchFrom(await requestBatch(lesson));
  const ids = first.blueprint.exercises.map((exercise) => exercise.id);
  const previous = [...texts];
  await setImmediate();
  assert.equal((await requestBatch(lesson, ids, previous)).status, 502);
  assert.deepEqual((await batchFrom(await requestBatch(lesson))).blueprint, first.blueprint);
  await setImmediate();
  texts = stems("新批");
  const retry = await batchFrom(await requestBatch(lesson, ids, previous));
  assert.deepEqual(retry.blueprint.exercises.map((exercise) => exercise.text), texts);
  await setImmediate();
});

test("a short swap survives a failed top-up and keeps only answered, unseen questions", async (context) => {
  const lesson: LessonContext = { scene: "middle", title: "分式的乘除" };
  const original = stems("首批");
  const next = stems("巩固").slice(0, 5);
  let refreshing = false;
  let calls = 0;
  mockOutput(context, async () => {
    if (!refreshing) return output(original);
    if (++calls > 1) throw Object.assign(new Error("Service unavailable"), { status: 503 });
    return { content: JSON.stringify({ exercises: [
      ...[original[0], ...next, next[0]].map((text) => ({ text, answer: "参考答案" })),
      { text: "不完整的题", answer: "" },
    ] }) };
  });
  const first = await batchFrom(await requestBatch(lesson));
  await setImmediate();
  refreshing = true;
  const refreshed = await batchFrom(await requestBatch(lesson, first.blueprint.exercises.map((exercise) => exercise.id), original));
  assert.deepEqual(refreshed.blueprint.exercises.map((exercise) => exercise.text), next);
  assert.deepEqual(refreshed.blueprint.keyPoints, first.blueprint.keyPoints);
  await setImmediate();
});

test("unseen exercises from partially seen cached batches can fill a swap while the provider is down", async (context) => {
  const lesson: LessonContext = { scene: "college", title: "微分中值定理" };
  let batches = 0;
  mockOutput(context, async () => {
    if (batches >= 3) throw new Error("Unavailable");
    return output(stems(`批次${++batches}`));
  });
  await batchFrom(await requestBatch(lesson));
  await setImmediate();
  const exclude = [1, 2, 3].map((batch) => stems(`批次${batch}`)[0]);
  const result = await batchFrom(await requestBatch(lesson, [], exclude));
  assert.ok(result.cached);
  assert.equal(result.blueprint.exercises.length, 8);
  assert.ok(result.blueprint.exercises.every((exercise) => !exclude.includes(exercise.text)));
  await setImmediate();
});

test("a transient provider refusal is retried once, and a partial maths reply preserves completed formulae", async (context) => {
  const lesson: LessonContext = { scene: "college", title: "数列的极限" };
  const original = stems("定义");
  const text = String.raw`各项都在 [0,1] 内，求 \(\lim_{n\to\infty}\frac{1}{n}\)。`;
  const answer = String.raw`极限为 \(0\)。`;
  let first = true;
  let swap = false;
  mockOutput(context, async (messages) => {
    if (first) {
      first = false;
      throw Object.assign(new Error("Rate limited"), { status: 429 });
    }
    if (!swap) {
      const header = JSON.stringify({ keyPoints: ["数列极限的定义"], requirements: ["判断收敛"], competencies: ["推理"] });
      return { content: [header, ...original.map((stem) => `<exercise><text>${stem}</text><answer>参考答案</answer></exercise>`)].join("\n") };
    }
    assert.ok(String(messages[0].content).includes("<exercise>"));
    return { content: `<exercise><text>${text}</text><answer>${answer}</answer><keyPoint>极限</keyPoint></exercise>\n<exercise><text>未完成的题目</text><answer>` };
  });
  const initial = await batchFrom(await requestBatch(lesson));
  assert.equal(initial.blueprint.exercises.length, 8);
  assert.deepEqual(initial.blueprint.keyPoints, ["数列极限的定义"]);
  await setImmediate();
  swap = true;
  const result = await batchFrom(await requestBatch(lesson, initial.blueprint.exercises.map((exercise) => exercise.id), original));
  assert.deepEqual(result.blueprint.exercises.map((exercise) => [exercise.text, exercise.answer]), [[text, answer]]);
  await setImmediate();
});
