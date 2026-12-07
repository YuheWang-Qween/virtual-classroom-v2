import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { AuthClient } from "@supabase/supabase-js";
import { LLMClient, type Message } from "coze-coding-dev-sdk";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/lesson-plan/route";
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

function requestBatch(lesson: LessonContext, seenIds: string[] = [], exclude: string[] = []): Promise<Response> {
  return POST(new NextRequest("http://localhost/api/lesson-plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lesson, seenIds, exclude }),
  }));
}

function output(texts: string[]): { content: string } {
  return { content: JSON.stringify({ keyPoints: ["定义"], exercises: texts.map((text) => ({ text, answer: "参考答案" })) }) };
}

function stems(label: string): string[] {
  return Array.from({ length: 8 }, (_, index) => `${label}：练习 ${index + 1}`);
}

async function batchFrom(response: Response): Promise<{ blueprint: LessonBlueprint; cached: boolean }> {
  assert.equal(response.status, 200);
  return response.json();
}

test("middle and college classes can swap past the cache limit without repeating stems or sent IDs", async (context) => {
  let serial = 0;
  context.mock.method(LLMClient.prototype, "invoke", async () => output(["共有题", ...stems(`变式 ${++serial}`)]));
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
  context.mock.method(LLMClient.prototype, "invoke", async (messages: Message[]) => {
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
  context.mock.method(LLMClient.prototype, "invoke", async (messages: Message[]) => {
    const reference = references.find((text) => messages.some((message) => message.role === "user" && String(message.content).includes(text)));
    assert.ok(reference);
    assert.ok(!String(messages[0].content).includes(reference));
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
  context.mock.method(LLMClient.prototype, "invoke", async () => output(texts));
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
  context.mock.method(LLMClient.prototype, "invoke", async () => {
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
  context.mock.method(LLMClient.prototype, "invoke", async () => {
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
  context.mock.method(LLMClient.prototype, "invoke", async (messages: Message[]) => {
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
