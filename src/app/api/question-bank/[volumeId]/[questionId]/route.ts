import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import { findCollegeTextbook } from "@/lib/math/college-catalog";
import { createLLMClient, invokeText, LATEX_RULES, asString } from "@/lib/math/llm";
import { formatTextbookExercise, MISSING_EXERCISE_TEXT } from "@/lib/math/textbook-exercise-text";
import { readTextbookExercise, readTextbookExerciseImage } from "@/lib/math/textbook-exercises";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ volumeId: string; questionId: string }> };

function answerPrompt(volumeId: string): string {
  return `你是${findCollegeTextbook(volumeId) ? "大学" : "中学"}数学教师。根据给出的教材题文生成参考答案，不要声称答案来自教材。
- 逐问作答，给出关键推理与结论，使用适合该学段的方法。
- 只使用题文给出的条件。若公式、图形或表格的必要条件缺失，指出还需要什么，不要猜测。
- 行内公式使用 \\( ... \\)，独立公式使用 \\[ ... \\]。不要使用代码块。
${LATEX_RULES}`;
}

export async function GET(req: NextRequest, { params }: RouteContext): Promise<Response> {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const { volumeId, questionId } = await params;
  const image = await readTextbookExerciseImage(volumeId, questionId);
  if (!image) return Response.json({ error: "未找到教材题图" }, { status: 404 });

  return new Response(new Uint8Array(image), {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const { volumeId, questionId } = await params;
  const question = await readTextbookExercise(volumeId, questionId);
  if (!question) return Response.json({ error: "未找到教材习题" }, { status: 404 });
  if (!question.text) return Response.json({ error: MISSING_EXERCISE_TEXT }, { status: 422 });

  try {
    const { client } = createLLMClient(req);
    const answer = asString(await invokeText(client, [
      { role: "system", content: answerPrompt(volumeId) },
      { role: "user", content: formatTextbookExercise(question) },
    ], 0.2), 4000);
    if (!answer) return Response.json({ error: "未生成参考答案，请重试" }, { status: 502 });
    return Response.json({ answer }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[TextbookExercise] 参考答案生成失败:", error instanceof Error ? error.message : String(error));
    return Response.json({ error: "AI 参考答案暂不可用，请重试" }, { status: 502 });
  }
}
