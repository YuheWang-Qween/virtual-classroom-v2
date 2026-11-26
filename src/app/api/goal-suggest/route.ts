import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import { describeLesson } from "@/lib/math/scenes";
import { buildStandardContext } from "@/lib/math/standards";
import { createLLMClient, invokeText, extractJson, asRecord, asStringArray, LATEX_RULES } from "@/lib/math/llm";
import type { LessonContext } from "@/lib/math/types";

export const runtime = "nodejs";

// ============================================================
// 课前育人目标 AI 建议（功能清单第 5 项的辅助联动）
// 依据所选课时 + 对应课标，给出 3 条可选的育人目标草稿
// 只做参考建议，讲授者可点选后继续修改
// ============================================================

function buildPrompt(lesson: LessonContext): string {
  const standard = buildStandardContext(lesson, "plan");
  return `你是中学数学教研员。请针对下面这个具体课时，给出 3 条「育人目标」候选草稿。

要求：
- 每条对应一种能力/素养发展路径，互相不重复
- 句式具体可落实：通过什么活动/情境/练习，发展什么能力，达到什么可观察表现
- 紧扣本课时内容与对应课标（核心素养：数学抽象、逻辑推理、数学建模、直观想象、数学运算、数据分析、抽象能力、运算能力、推理能力、几何直观、模型观念、数据观念、空间观念、应用意识、创新意识等，选与课时最相关的）
- 每条 30-60 字，写成一句完整的话
- 不要出现「本课」「本节课」以外空泛表述，禁止喊口号

## 课程信息
${describeLesson(lesson)}
${standard ? `\n${standard}\n` : ""}

## 输出格式
只输出一个 JSON 对象，不要任何解释或 markdown：
{"suggestions":["目标1","目标2","目标3"]}
${LATEX_RULES}`;
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const body = (await req.json()) as { lesson?: LessonContext };
  const lesson = body.lesson;
  if (!lesson || (lesson.scene !== "middle" && lesson.scene !== "college") || !lesson.title) {
    return Response.json({ error: "缺少课时信息" }, { status: 400 });
  }

  try {
    const { client } = createLLMClient(req);
    // 失败或解析不出时重试一次
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await invokeText(
        client,
        [
          { role: "system", content: buildPrompt(lesson) },
          { role: "user", content: "请给出本课育人目标的 3 条候选草稿 JSON" },
        ],
        0.4,
      );
      const data = asRecord(extractJson(raw));
      const suggestions = asStringArray(data.suggestions, 4, 90);
      if (suggestions.length >= 2) return Response.json({ suggestions });
      console.warn(`[GoalSuggest] 第 ${attempt + 1} 次解析失败`);
    }
    return Response.json({ error: "育人目标建议生成失败" }, { status: 502 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[GoalSuggest] 错误:", message);
    return Response.json({ error: "育人目标建议生成失败" }, { status: 500 });
  }
}
