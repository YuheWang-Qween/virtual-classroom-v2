import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import { describeLesson, describeLessonScope } from "@/lib/math/scenes";
import { materialReference } from "@/lib/math/lesson-materials";
import { EXERCISES_PER_BATCH, type LessonPlanEvent } from "@/lib/math/lesson-plan-stream";
import { buildStandardContext } from "@/lib/math/standards";
import {
  createLLMClient,
  getLLMModel,
  extractJson,
  asRecord,
  asString,
  asStringArray,
  LATEX_RULES,
} from "@/lib/math/llm";
import type { CandidateExercise, LessonBlueprint, LessonContext } from "@/lib/math/types";

export const runtime = "nodejs";

// ============================================================
// 课时蓝图（功能清单第 4、14、22 项）
// 依据所选教材课时 + 适用课标，拆解：应讲要点 / 学业要求 / 能力素养 / 备选题
// 大学场景依据所选章节或自拟知识点拆解
//
// 多批预生成：首次生成一批后，后台异步再生成 2 批入缓存；「换一批」优先从缓存抽现成批次（秒出），
// 每批按 ANGLES 轮换命题侧重，降低批间重复。
// ============================================================

/** 每批命题侧重（循环使用），让预生成的批次天然错开 */
const ANGLES = [
  "侧重基础巩固：直接考查核心定义、基本运算与概念辨析",
  "侧重变式应用：换情境、换设问方式，考查方法迁移",
  "侧重综合辨析：围绕易错点出判断改错题或综合性题目",
];

const MAX_BATCHES_PER_LESSON = 6;
const PREGEN_EXTRA = 2;

type BatchListener = (batch: LessonBlueprint) => void;
type PendingBatch = {
  result: Promise<LessonBlueprint | null>;
  latest?: LessonBlueprint;
  listeners: Set<BatchListener>;
};
type BatchStore = {
  batches: LessonBlueprint[];
  nextAngle: number;
  warming: boolean;
  pending: Map<string, PendingBatch>;
};
const blueprintCache = new Map<string, BatchStore>();

function exerciseId(text: string): string {
  const normalized = text.normalize("NFC").replace(/\s+/gu, "");
  return `bank-${createHash("sha256").update(normalized).digest("hex").slice(0, 32)}`;
}

function buildPrompt(lesson: LessonContext, exclude: string[], angleIndex: number, count: number, plan: LessonBlueprint | null): string {
  const angle = ANGLES[angleIndex % ANGLES.length];
  const exercises = `本批${angle}。请给出恰好 ${count} 道不同的练习，难度由易到难，答案写关键步骤。
每道题单独写成一个完整区块，按以下格式逐题输出：
<exercise><text>题干</text><answer>参考答案</answer><keyPoint>对应要点</keyPoint></exercise>
区块中直接书写数学文本和 \\( ... \\) 公式。
${LATEX_RULES}${buildExcludeRule(exclude)}`;
  if (plan) {
    return `请按以下课时和教学要点出课堂练习。
${describeLessonScope(lesson)}
教学要点：${plan.keyPoints.join("；")}
${exercises}`;
  }
  const sceneRule =
    lesson.scene === "middle"
      ? `你是中学数学教研员。请依据所给人教版教材课时，结合对应课程标准，判断本课时应该讲什么。
- 只针对这一个课时，不要扩展到整章
- 学业要求写成「学生能……」的可检验表述
- 能力素养从课标核心素养中选取（如抽象能力、运算能力、推理能力、几何直观、模型观念、数据观念、空间观念、应用意识、创新意识；高中为数学抽象、逻辑推理、数学建模、直观想象、数学运算、数据分析），并说明在本课如何体现
- 备选题为本课配套的课堂练习，覆盖不同要点，难度由易到难；每题给出严谨的参考答案`
      : `你是大学数学专业课教师。请为讲授者要讲的内容拆解应讲要点。
- 要点覆盖：定义（含条件）、概念含义/直观理解、关键性质或定理、推导/证明思路、典型例子与反例、应用
- 学业要求写成「讲授者应能……」的可检验表述
- 能力素养写本内容主要锻炼的数学能力
- 备选题用于检验迁移：整批覆盖辨析判断、改错、计算/证明和应用；每题给出严谨的参考答案`;

  const standard = buildStandardContext(lesson, "plan");
  return `${sceneRule}

## 课程信息
${describeLessonScope(lesson)}
${standard ? `\n${standard}\n` : ""}

## 输出格式
首行用严格合法的 JSON 给出课时信息，各项用中文短句（JSON 字符串中尽量不写 LaTeX，若包含反斜杠必须写成双反斜杠 \\\\）：
{"keyPoints":["要点"],"requirements":["学业要求"],"competencies":["能力素养"]}
- keyPoints 4-8 条，每条不超过 40 字
- requirements 2-5 条；competencies 2-4 条
然后另起一行输出练习区块。
${exercises}`;
}

/** 换一批时在提示词中注入已出过的题目，强制换角度、换数字、换情境 */
function buildExcludeRule(exclude: string[]): string {
  if (exclude.length === 0) return "";
  return `\n## 换一批要求
以下题目已经出过，请换考查角度、情境或题型，避免重复或仅改数字、改说法：
${exclude.slice(-EXERCISES_PER_BATCH * 3).map((text, index) => `${index + 1}. ${text.slice(0, 160)}`).join("\n")}`;
}

function parseBlueprint(raw: string, plan: LessonBlueprint | null, fallbackTitle?: string): LessonBlueprint | null {
  const [header, ...sections] = raw.split("<exercise>");
  const json = extractJson(header);
  const data = asRecord(json);

  const items = Array.isArray(json) ? json : data.exercises;
  const records = Array.isArray(items) ? items.map(asRecord) : [];
  for (const section of sections) {
    const end = section.indexOf("</exercise>");
    if (end < 0) continue;
    const block = section.slice(0, end);
    records.push({
      text: block.match(/<text>([\s\S]*?)<\/text>/)?.[1],
      answer: block.match(/<answer>([\s\S]*?)<\/answer>/)?.[1],
      keyPoint: block.match(/<keyPoint>([\s\S]*?)<\/keyPoint>/)?.[1],
    });
  }
  const exercises: CandidateExercise[] = [];
  for (const record of records) {
    const text = asString(record.text, 800);
    const answer = asString(record.answer, 800);
    if (text && answer) exercises.push({ id: exerciseId(text), text, answer, keyPoint: asString(record.keyPoint, 120) || undefined });
  }
  let keyPoints = plan?.keyPoints ?? asStringArray(data.keyPoints, 10, 120);
  if (keyPoints.length === 0 && exercises.length > 0) {
    const derived = [...new Set(exercises.map((e) => e.keyPoint).filter((k): k is string => Boolean(k)))];
    keyPoints = derived.length > 0 ? derived : (fallbackTitle ? [fallbackTitle] : []);
  }
  if (keyPoints.length === 0) return null;
  return {
    keyPoints,
    requirements: plan?.requirements ?? asStringArray(data.requirements, 6, 160),
    competencies: plan?.competencies ?? asStringArray(data.competencies, 5, 160),
    exercises,
  };
}

function storeOf(lesson: LessonContext): BatchStore {
  const key = createHash("sha256").update(JSON.stringify([lesson.scene, lesson.stage, lesson.volumeId, lesson.lessonId, describeLesson(lesson)])).digest("hex");
  let store = blueprintCache.get(key);
  if (!store) {
    store = { batches: [], nextAngle: 0, warming: false, pending: new Map() };
    const oldest = blueprintCache.keys().next();
    if (blueprintCache.size >= 50 && !oldest.done) blueprintCache.delete(oldest.value);
    blueprintCache.set(key, store);
  }
  return store;
}

function isTemporaryFailure(error: unknown): boolean {
  const { status: httpStatus, statusCode, code } = asRecord(error);
  const status = httpStatus ?? statusCode;
  if (typeof status === "number") return status === 408 || status === 429 || (status >= 500 && status < 600);
  const message = error instanceof Error ? `${error.name} ${error.message}` : "";
  return /\b(408|429|50[0234]|ETIMEDOUT|ECONNRESET|EAI_AGAIN|TimeoutError|timed? out|timeout|fetch failed|rate limit(?:ed)?)\b/i.test(`${code ?? ""} ${message}`);
}

async function generateBatch(
  client: ReturnType<typeof createLLMClient>["client"],
  lesson: LessonContext,
  exclude: string[],
  excludedIds: Set<string>,
  angleIndex: number,
  plan: LessonBlueprint | undefined,
  onProgress: BatchListener,
): Promise<LessonBlueprint | null> {
  let blueprint: LessonBlueprint | null = plan ? { ...plan, exercises: [] } : null;
  const collect = (raw: string, previous: LessonBlueprint | null, allowFallbackKeyPoints = false): LessonBlueprint | null => {
    const parsed = parseBlueprint(raw, previous, allowFallbackKeyPoints ? lesson.title : undefined);
    if (!parsed) return previous;
    const exercises = [...(previous?.exercises ?? [])];
    for (const exercise of parsed.exercises) {
      if (excludedIds.has(exercise.id)) continue;
      excludedIds.add(exercise.id);
      exclude.push(exercise.text);
      exercises.push(exercise);
      if (exercises.length === EXERCISES_PER_BATCH) break;
    }
    const updated = { ...parsed, exercises };
    if (exercises.length > (previous?.exercises.length ?? 0)) onProgress(updated);
    return updated;
  };
  const endTag = "</exercise>";
  for (let attempt = 0; attempt < 2; attempt++) {
    const count = EXERCISES_PER_BATCH - (blueprint?.exercises.length ?? 0);
    try {
      const stream = client.stream([
        { role: "system", content: buildPrompt(lesson, exclude, angleIndex + attempt, count, blueprint) },
        ...materialReference(lesson.notes),
        { role: "user", content: blueprint ? "请逐题输出新的练习区块。" : "请先输出本课要点，再逐题输出练习区块。" },
      ], { model: getLLMModel(), temperature: 0.3 });
      let buffer = "";
      for await (const chunk of stream) {
        const searchFrom = Math.max(0, buffer.length - endTag.length + 1);
        buffer += chunk.content?.toString() ?? "";
        if (buffer.indexOf(endTag, searchFrom) < 0) continue;
        const end = buffer.lastIndexOf(endTag) + endTag.length;
        blueprint = collect(buffer.slice(0, end), blueprint, false);
        if (blueprint?.exercises.length === EXERCISES_PER_BATCH) return blueprint;
        if (blueprint) buffer = buffer.slice(end);
      }
      if (buffer.trim()) blueprint = collect(buffer, blueprint, true);
      if (blueprint?.exercises.length === EXERCISES_PER_BATCH) return blueprint;
    } catch (error) {
      if (blueprint?.exercises.length) return blueprint;
      if (attempt > 0 || !isTemporaryFailure(error)) throw error;
      await delay(500);
    }
  }
  return blueprint?.exercises.length ? blueprint : null;
}

function generateAndCache(
  req: NextRequest,
  lesson: LessonContext,
  store: BatchStore,
  exclude: string[],
  seenIds: ReadonlySet<string>,
): PendingBatch {
  const cachedExercises = store.batches.flatMap((batch) => batch.exercises);
  const excludedIds = new Set([...seenIds, ...cachedExercises.map((exercise) => exercise.id)]);
  const key = [...excludedIds].sort().join("|");
  const pending = store.pending.get(key);
  if (pending) return pending;

  const priorTexts = [...new Set([...cachedExercises.map((exercise) => exercise.text), ...exclude])];
  const listeners = new Set<BatchListener>();
  const result = generateBatch(createLLMClient(req).client, lesson, priorTexts, excludedIds, store.nextAngle++, store.batches[0], (batch) => {
    task.latest = batch;
    for (const notify of listeners) notify(batch);
  })
    .then((batch) => {
      if (batch) {
        store.batches.push(batch);
        if (store.batches.length > MAX_BATCHES_PER_LESSON) store.batches.shift();
      }
      return batch;
    })
    .finally(() => store.pending.delete(key));
  const task: PendingBatch = { result, listeners };
  store.pending.set(key, task);
  return task;
}

function warmExtraBatches(
  req: NextRequest,
  lesson: LessonContext,
  store: BatchStore,
  exclude: string[],
  seenIds: ReadonlySet<string>,
  count: number,
): void {
  if (store.warming || count <= 0) return;
  store.warming = true;
  void (async () => {
    try {
      for (let index = 0; index < count; index++) {
        if (!await generateAndCache(req, lesson, store, exclude, seenIds).result) break;
      }
    } catch (error) {
      console.warn("[LessonPlan] 后台补批失败:", error instanceof Error ? error.message : String(error));
    } finally {
      store.warming = false;
    }
  })();
}

class EmptyBatchError extends Error {}

function batchFailure(error: unknown): { message: string; status: number } {
  if (error instanceof EmptyBatchError) return { message: error.message, status: 502 };
  console.error("[LessonPlan] 错误:", error instanceof Error ? error.message : String(error));
  return isTemporaryFailure(error)
    ? { message: "出题服务暂时繁忙，请稍后重试。", status: 503 }
    : { message: "出题服务暂时不可用，请稍后重试。", status: 500 };
}

function streamBatch(task: PendingBatch, result: Promise<LessonBlueprint>): Response {
  const encoder = new TextEncoder();
  let connected = true;
  let unsubscribe: (() => void) | undefined;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: LessonPlanEvent) => {
        if (connected) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      let delivered = 0;
      const publish = (batch: LessonBlueprint) => {
        const exercises = batch.exercises.slice(delivered);
        if (!exercises.length) return;
        delivered = batch.exercises.length;
        send({ type: "exercises", blueprint: { ...batch, exercises } });
      };
      task.listeners.add(publish);
      unsubscribe = () => task.listeners.delete(publish);
      try {
        if (task.latest) publish(task.latest);
        await result;
        send({ type: "done" });
      } catch (error) {
        send({ type: "error", error: batchFailure(error).message });
      } finally {
        unsubscribe();
        if (connected) controller.close();
      }
    },
    cancel() {
      connected = false;
      unsubscribe?.();
    },
  });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  } });
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const body = (await req.json()) as { lesson?: LessonContext; exclude?: string[]; seenIds?: string[] };
  const lesson = body.lesson;
  if (!lesson || (lesson.scene !== "middle" && lesson.scene !== "college") || !lesson.title) {
    return Response.json({ error: "缺少课时信息" }, { status: 400 });
  }
  const exclude = asStringArray(body.exclude, EXERCISES_PER_BATCH * 3, 800);
  const seenIds = new Set(exclude.map(exerciseId));
  if (Array.isArray(body.seenIds)) {
    for (const id of body.seenIds) {
      if (typeof id === "string" && /^bank-[a-f0-9]{32}$/.test(id)) seenIds.add(id);
    }
  }

  try {
    const store = storeOf(lesson);
    const unavailable = new Set(seenIds);
    const available = store.batches.flatMap((batch) => batch.exercises).filter((exercise) => {
      if (unavailable.has(exercise.id)) return false;
      unavailable.add(exercise.id);
      return true;
    });
    if (available.length) {
      const batch = { ...store.batches[0], exercises: available.slice(0, EXERCISES_PER_BATCH) };
      const spares = Math.floor((available.length - batch.exercises.length) / EXERCISES_PER_BATCH);
      warmExtraBatches(req, lesson, store, exclude, seenIds, PREGEN_EXTRA - spares);
      return Response.json({ blueprint: batch, cached: true });
    }
    const task = generateAndCache(req, lesson, store, exclude, seenIds);
    const result = task.result.then((batch) => {
      if (!batch) throw new EmptyBatchError("这次没有得到新的完整题目，请重试。");
      if (batch.exercises.length === EXERCISES_PER_BATCH) warmExtraBatches(req, lesson, store, exclude, seenIds, PREGEN_EXTRA);
      return batch;
    });
    if (req.headers.get("accept")?.includes("text/event-stream")) return streamBatch(task, result);
    return Response.json({ blueprint: await result, cached: false });
  } catch (error) {
    const { message, status } = batchFailure(error);
    return Response.json({ error: message }, { status });
  }
}
