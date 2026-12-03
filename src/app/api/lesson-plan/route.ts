import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import { describeLesson } from "@/lib/math/scenes";
import { buildStandardContext } from "@/lib/math/standards";
import {
  createLLMClient,
  invokeText,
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
// 批次用尽才现场生成并再补一批。每批按 ANGLES 轮换命题侧重，降低批间重复。
// ============================================================

/** 每批命题侧重（循环使用），让预生成的批次天然错开 */
const ANGLES = [
  "侧重基础巩固：直接考查核心定义、基本运算与概念辨析",
  "侧重变式应用：换情境、换设问方式，考查方法迁移",
  "侧重综合辨析：围绕易错点出判断改错题或综合性题目",
];

/** 每个课时最多预存批次数 */
const MAX_BATCHES_PER_LESSON = 6;
/** 首次生成后后台预生成的额外批数 */
const PREGEN_EXTRA = 2;

type BatchStore = { batches: LessonBlueprint[]; issued: number };
/** 进程级多批缓存：课时 key → 批次列表 + 已发放计数 */
const blueprintCache = new Map<string, BatchStore>();
/** 并发去重：同课时+同排除集的生成请求共享同一个 Promise，避免重复生成 */
const inflight = new Map<string, Promise<LessonBlueprint | null>>();

function baseKey(lesson: LessonContext): string {
  return `${lesson.scene}|${lesson.volumeId ?? ""}|${lesson.lessonId ?? ""}|${lesson.title}`;
}

function buildPrompt(lesson: LessonContext, exclude: string[] = [], angleIndex = 0): string {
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
- 备选题用于检验迁移：包含辨析判断、改错、计算/证明、应用各至少一道；每题给出严谨的参考答案`;

  const standard = buildStandardContext(lesson, "plan");
  const angleRule = `\n## 本批命题侧重\n${ANGLES[angleIndex % ANGLES.length]}（keyPoints/requirements/competencies 与其他批保持一致水平）`;
  return `${sceneRule}

## 课程信息
${describeLesson(lesson)}
${standard ? `\n${standard}\n` : ""}

## 输出格式
只输出一个 JSON 对象，不要任何解释或 markdown：
{"keyPoints":["要点1",...],"requirements":["..."],"competencies":["..."],"exercises":[{"text":"题面","answer":"参考答案","keyPoint":"对应要点"}]}
- keyPoints 4-8 条，每条不超过 40 字
- requirements 2-5 条；competencies 2-4 条
- exercises 4 道，题面与答案中的公式用 \\( ... \\) 包裹的 LaTeX 行内公式
${LATEX_RULES}${angleRule}${buildExcludeRule(exclude)}`;
}

/** 换一批时在提示词中注入已出过的题目，强制换角度、换数字、换情境 */
function buildExcludeRule(exclude: string[]): string {
  if (exclude.length === 0) return "";
  return `\n## 换一批要求
以下题目是刚刚出过的，新一批的 4 道题必须全部避开它们——换考查角度、换数字、换情境、换题型，禁止仅改数字或改说法的近似重复：
${exclude.map((t, i) => `${i + 1}. ${t.slice(0, 120)}`).join("\n")}`;
}

function parseBlueprint(raw: string): LessonBlueprint | null {
  const data = asRecord(extractJson(raw));
  const keyPoints = asStringArray(data.keyPoints, 10, 120);
  if (keyPoints.length === 0) return null;
  const exercises: CandidateExercise[] = Array.isArray(data.exercises)
    ? data.exercises
        .map((item, idx) => {
          const rec = asRecord(item);
          const text = asString(rec.text, 800);
          if (!text) return null;
          return {
            id: `bank-${idx + 1}`,
            text,
            answer: asString(rec.answer, 800) || undefined,
            keyPoint: asString(rec.keyPoint, 120) || undefined,
          };
        })
        .filter((e): e is NonNullable<typeof e> => e !== null)
        .slice(0, 8)
    : [];
  return {
    keyPoints,
    requirements: asStringArray(data.requirements, 6, 160),
    competencies: asStringArray(data.competencies, 5, 160),
    exercises,
  };
}

function storeOf(key: string): BatchStore {
  let store = blueprintCache.get(key);
  if (!store) {
    store = { batches: [], issued: 0 };
    if (blueprintCache.size > 50) blueprintCache.clear();
    blueprintCache.set(key, store);
  }
  return store;
}

/** 单次生成一批（不含重试），供现场生成与后台补批共用 */
async function generateBatch(
  client: ReturnType<typeof createLLMClient>["client"],
  lesson: LessonContext,
  exclude: string[],
  angleIndex: number,
): Promise<LessonBlueprint | null> {
  const raw = await invokeText(
    client,
    [
      { role: "system", content: buildPrompt(lesson, exclude, angleIndex) },
      {
        role: "user",
        content: exclude.length
          ? "请换一批全新的题目，输出本课的课时蓝图 JSON"
          : "请输出本课的课时蓝图 JSON",
      },
    ],
    0.3,
  );
  return parseBlueprint(raw);
}

/** 后台补批：静默生成并入库，失败只记日志不影响主流程 */
function warmExtraBatches(
  client: ReturnType<typeof createLLMClient>["client"],
  lesson: LessonContext,
  key: string,
  count: number,
): void {
  void (async () => {
    for (let i = 0; i < count; i++) {
      const store = blueprintCache.get(key);
      if (!store || store.batches.length >= MAX_BATCHES_PER_LESSON) return;
      const angleIndex = store.batches.length;
      try {
        const batch = await generateBatch(client, lesson, [], angleIndex);
        const current = blueprintCache.get(key);
        if (batch && current && current.batches.length < MAX_BATCHES_PER_LESSON) {
          current.batches.push(batch);
          console.info(`[LessonPlan] 后台补批成功 | ${key} | 现有 ${current.batches.length} 批`);
        }
      } catch (error) {
        console.warn(`[LessonPlan] 后台补批失败（忽略）: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  })();
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const body = (await req.json()) as { lesson?: LessonContext; exclude?: string[] };
  const lesson = body.lesson;
  if (!lesson || (lesson.scene !== "middle" && lesson.scene !== "college") || !lesson.title) {
    return Response.json({ error: "缺少课时信息" }, { status: 400 });
  }
  const exclude = Array.isArray(body.exclude)
    ? body.exclude.filter((t): t is string => typeof t === "string" && t.trim().length > 0).slice(0, 12)
    : [];

  const key = baseKey(lesson);

  try {
    // 有未发放的预生成批 → 直接抽一批，秒出
    const store = blueprintCache.get(key);
    if (store && store.issued < store.batches.length) {
      const batch = store.batches[store.issued];
      store.issued += 1;
      return Response.json({ blueprint: batch, cached: true });
    }

    // 无可用批 → 现场生成（并发请求共享同一 Promise）
    const inflightKey = `${key}|${exclude.map((t) => t.slice(0, 24)).join("~")}`;
    let task = inflight.get(inflightKey);
    if (!task) {
      const { client } = createLLMClient(req);
      task = (async () => {
        // 失败或解析不出时重试一次
        for (let attempt = 0; attempt < 2; attempt++) {
          const batch = await generateBatch(client, lesson, exclude, store?.batches.length ?? 0);
          if (batch) return batch;
          console.warn(`[LessonPlan] 第 ${attempt + 1} 次解析失败`);
        }
        return null;
      })();
      inflight.set(inflightKey, task);
    }

    const batch = await task.finally(() => inflight.delete(inflightKey));
    if (!batch) return Response.json({ error: "课时要点生成失败" }, { status: 502 });

    // 入库并发放（并发共享同一 Promise 时只入一次库）；同时后台预生成额外批次，让之后的「换一批」秒出
    const current = storeOf(key);
    if (current.batches.length === 0) current.batches.push(batch);
    current.issued = Math.min(current.issued + 1, current.batches.length);
    if (current.batches.length <= 1) {
      const deficit = Math.min(PREGEN_EXTRA, MAX_BATCHES_PER_LESSON - current.batches.length);
      if (deficit > 0) warmExtraBatches(createLLMClient(req).client, lesson, key, deficit);
    }
    return Response.json({ blueprint: batch, cached: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[LessonPlan] 错误:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
