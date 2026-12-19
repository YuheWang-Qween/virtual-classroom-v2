import { NextRequest } from "next/server";
import { LLMClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { STUDENTS, getAllStudentsSystemPrompt } from "@/lib/students";
import { requireSession } from "@/lib/require-session";
import { buildStandardContext } from "@/lib/math/standards";
import { describeLessonScope } from "@/lib/math/scenes";
import { materialReference } from "@/lib/math/lesson-materials";
import type { LessonContext } from "@/lib/math/types";

export const runtime = "nodejs";

interface AssistantRequestBody {
  message: string;
  subject: string;
  teachingStyle: string;
  textbook: string;
  classHistory: string;
  studentsInfo: string;
  assistantHistory: Array<{ role: string; content: string }>;
  lesson?: LessonContext | null;
}

export async function POST(request: NextRequest) {
  const unauthorized = await requireSession(request);
  if (unauthorized) return unauthorized;

  const body: AssistantRequestBody = await request.json();
  const { message, subject, teachingStyle, textbook, classHistory, studentsInfo, assistantHistory, lesson } = body;
  const standard = lesson?.scene ? buildStandardContext(lesson, "mentor") : null;

  if (!message) {
    return new Response(JSON.stringify({ error: "消息不能为空" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const customHeaders = HeaderUtils.extractForwardHeaders(request.headers);
    const config = new Config();
    const client = new LLMClient(config, customHeaders);

    // 构建系统提示词
    // 带教导师（功能清单第 9 项）：像带教老师一样给讲授者提建议，不替其讲课
    const systemPrompt = `你是一位经验丰富的数学带教导师，正在旁听一位讲授者的「${subject}」练习，并在他提问时给出指导。
讲授者是正在练习的真人学生（小学和中学试讲时是师范生，大学讲解时是数学专业学生）；课堂里的学生是 AI 扮演的虚拟学生。

## 你的职责
1. **教学组织**：何时检查理解、何时安排练习、如何衔接下一环节
2. **内容把关**：讲授者讲的概念、推导是否准确，是否遗漏应讲要点
3. **学生回应**：哪些虚拟学生举手了、答错了，应如何回应和追问
4. **育人目标**（中学试讲）：当前活动是否支撑课前写的目标

## 场景重点
${teachingStyle}

## 课程信息
${lesson ? describeLessonScope(lesson) : textbook}

${standard ? `${standard}\n\n` : ""}## 班级学生信息
${studentsInfo}

## 近期课堂对话记录
${classHistory || "(暂无对话记录)"}

## 回复要求
- 回答简洁实用，100-200 字以内，给出下一步可以直接做的事
- 不替讲授者写完整讲稿，不提前写出他还没讲的推导
- 结合课堂对话中的具体情况，用建议口吻，不要批评
- 数学式子用 \\( ... \\) 包裹的 LaTeX`;

    // 构建消息列表
    const chatMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
      { role: "system", content: systemPrompt },
      ...materialReference(lesson?.notes),
    ];

    // 加入历史对话（最近10轮）
    if (assistantHistory && assistantHistory.length > 0) {
      for (const msg of assistantHistory.slice(-10)) {
        if (msg.role === "user") {
          chatMessages.push({ role: "user", content: msg.content });
        } else if (msg.role === "assistant") {
          chatMessages.push({ role: "assistant", content: msg.content });
        }
      }
    }

    // 当前消息
    chatMessages.push({ role: "user", content: message });

    // 流式响应
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        try {
          const llmStream = client.stream(chatMessages, {
            model: "doubao-seed-2-0-pro-260215",
            temperature: 0.7,
            caching: "enabled",
          });

          for await (const chunk of llmStream) {
            if (chunk.content) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ content: chunk.content.toString() })}\n\n`
                )
              );
            }
          }

          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "done" })}\n\n`));
          controller.close();
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : "Unknown error";
          console.error("[Assistant API] 错误:", errorMessage);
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
    console.error("[Assistant] 初始化错误:", errorMessage);
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
