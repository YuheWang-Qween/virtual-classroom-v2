import { NextRequest } from "next/server";
import { LLMClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { requireSession } from "@/lib/require-session";
import { buildStandardContext } from "@/lib/math/standards";
import { materialReference } from "@/lib/math/lesson-materials";
import type { LessonContext } from "@/lib/math/types";

export const runtime = "nodejs";

interface GoalReviewRequestBody {
  lesson: LessonContext;
  goal: string;
}

const MAX_GOAL_LENGTH = 300;

/**
 * 育人目标 AI 批阅（SSE 流式）
 * 只点评、给修改方向，不代写——育人目标必须由讲授者自己完成。
 */
export async function POST(request: NextRequest) {
  const unauthorized = await requireSession(request);
  if (unauthorized) return unauthorized;

  const body = (await request.json().catch(() => null)) as GoalReviewRequestBody | null;
  const goal = body?.goal?.trim() ?? "";
  const lesson = body?.lesson;

  if (!lesson || lesson.scene !== "middle") {
    return Response.json({ error: "育人目标批阅仅支持中学场景" }, { status: 400 });
  }
  if (!goal) {
    return Response.json({ error: "请先填写育人目标，再让 AI 批阅" }, { status: 400 });
  }
  if (goal.length > MAX_GOAL_LENGTH) {
    return Response.json({ error: `育人目标过长（最多 ${MAX_GOAL_LENGTH} 字）` }, { status: 400 });
  }

  const lessonLabel = [lesson.volumeLabel, lesson.unitTitle, lesson.title]
    .filter(Boolean)
    .join(" · ") || lesson.title;
  const standard = buildStandardContext(lesson, "plan");

  const systemPrompt = `你是一位中学数学教研组的评课导师。一位师范生在试讲前，为下面的课时写了一条课前「育人目标」，请你批阅这条目标写得怎么样。

## 课时信息
${lessonLabel}

${standard ? `## 课标依据（节选）\n${standard}\n\n` : ""}## 学生写的育人目标（原文）
${goal}

## 批阅要求
- 先用一句话给总体判断（如「方向对，但还不够具体」或「写得具体、可检验」）
- 从三个角度点评，指出亮点与不足，并引用目标原文中的关键词：
  1. 具体性——是否点明了具体能力（如运算能力、推理能力、几何直观、模型观念、应用意识），还是「锻炼能力」「培养素养」这类放到哪节课都成立的空泛表述
  2. 可评性——下课后能否对照这条目标检验课堂效果，是否有可观察的行为（能说出/能画出/能解决）
  3. 匹配度——是否贴合本课内容${standard ? "与课标的核心素养表述" : ""}
- 最后给 1-2 条修改方向：用关键词或句式提示（如「可以点明通过什么活动发展什么能力」），帮助他自己改好
- 你只批阅和给方向，**不要整段替他重写目标**
- 语气是建议不是批评；全文 180 字以内；用短段落，条目用「一、二、三」或破折号，不用 Markdown 标记`;

  try {
    const customHeaders = HeaderUtils.extractForwardHeaders(request.headers);
    const config = new Config();
    const client = new LLMClient(config, customHeaders);

    const chatMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
      { role: "system", content: systemPrompt },
      ...materialReference(lesson.notes),
      { role: "user", content: "请批阅这条育人目标。" },
    ];

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        try {
          const llmStream = client.stream(chatMessages, {
            model: "doubao-seed-2-0-pro-260215",
            temperature: 0.4,
            caching: "enabled",
          });

          for await (const chunk of llmStream) {
            if (chunk.content) {
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ content: chunk.content.toString() })}\n\n`)
              );
            }
          }

          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "done" })}\n\n`));
          controller.close();
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : "Unknown error";
          console.error("[GoalReview API] 流式错误:", errorMessage);
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ error: errorMessage })}\n\n`)
          );
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error("[GoalReview] 初始化错误:", errorMessage);
    return Response.json({ error: errorMessage }, { status: 500 });
  }
}
