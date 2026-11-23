import { NextRequest } from "next/server";
import { LLMClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { STUDENTS, getAllStudentsSystemPrompt } from "@/lib/students";
import { requireSession } from "@/lib/require-session";

export const runtime = "nodejs";

interface AssistantRequestBody {
  message: string;
  subject: string;
  teachingStyle: string;
  textbook: string;
  classHistory: string;
  studentsInfo: string;
  assistantHistory: Array<{ role: string; content: string }>;
}

export async function POST(request: NextRequest) {
  const unauthorized = await requireSession(request);
  if (unauthorized) return unauthorized;

  const body: AssistantRequestBody = await request.json();
  const { message, subject, teachingStyle, textbook, classHistory, studentsInfo, assistantHistory } = body;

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
    const systemPrompt = `你是一位经验丰富的小学教学AI助教，正在协助一位实习老师进行${subject}教学。

## 你的职责
1. **教材解读**：帮助老师理解教材内容、重点难点
2. **学生分析**：根据学生人设，提供针对性的教学建议
3. **课堂管理**：建议如何调动不同性格学生的积极性
4. **教学策略**：针对当前课堂情况给出具体建议

## 当前课程信息
- 学科：${subject}
- 教学风格：${teachingStyle}
- 教材内容：
${textbook}

## 班级学生信息
${studentsInfo}

## 近期课堂对话记录
${classHistory || "(暂无对话记录)"}

## 回复要求
- 回答简洁实用，100-200字以内
- 给出可操作的具体建议，不要泛泛而谈
- 如果老师问的是关于某个学生的问题，结合该学生的人设特点回答
- 可以引用课堂对话中的具体情况来分析
- 保持专业但友好的语气`;

    // 构建消息列表
    const chatMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
      { role: "system", content: systemPrompt },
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
