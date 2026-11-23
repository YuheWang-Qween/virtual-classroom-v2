import { NextRequest } from "next/server";
import { LLMClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { STUDENTS, getAllStudentsSystemPrompt, getFastSpeakerIds, findStudentByName } from "@/lib/students";
import { requireSession } from "@/lib/require-session";
import { SUBJECTS } from "@/lib/subjects";

export const runtime = "nodejs";

// ============================================================
// 系统提示词：多学生课堂对话引擎
// 要求LLM返回JSON格式的发言稿对象数组（含speakerId）
// ============================================================

/** 按学科名取学生回复语言规则；英语课学生用英文回答，其余默认中文 */
function getLanguageRule(subjectName: string): string {
  const subjectConfig = SUBJECTS.find((s) => s.name === subjectName);
  if (subjectConfig?.replyLanguage === "en") {
    return `## 语言规则（英语课堂，最高优先级）
1. 学生们都能完全听懂老师的英语授课和英文提问（无论老师用英文还是中文说话）
2. **学生必须用英文回答**，符合小学生的英语水平：
   - 用学过的简单词汇和基础句型（如 "Yes, I do!" / "It's an apple." / "C-A-T, cat!"）
   - 严格控制在3-10个英文单词，一两个短句，绝对不要长句
   - 允许口语化的省略（如 "Me too!" / "Wow, so cute!"）
   - 学业好的学生用词更准确，学业一般的学生可以说简单的单词或短句，甚至说错
3. content中不要出现中文（教学对象的单词本身除外），不要拼音，不要中英混杂长句`;
  }
  return `## 语言规则
- content必须是中文，符合小学生的语言习惯（用词简单直白、天真活泼，不用成人化表达）`;
}

function buildSystemPrompt(subject: string, teachingStyle: string, textbook: string): string {
  const studentInfo = getAllStudentsSystemPrompt();
  const fastSpeakers = getFastSpeakerIds();
  const fastSpeakerNames = fastSpeakers
    .map((id) => STUDENTS.find((s) => s.id === id)?.name)
    .filter(Boolean)
    .join("、");
  const isEnglishClass = SUBJECTS.find((s) => s.name === subject)?.replyLanguage === "en";
  const lengthRule = isEnglishClass
    ? "3-10个英文单词"
    : "12-15个中文字符，不超过15字";

  return `你是一个小学课堂模拟系统，学生们是一群天真活泼的小学生。当前正在上【${subject}】课，教材/教学内容如下：

---
${textbook}
---

## 学科教学特点（学生反应要符合该学科的课堂特征）
${teachingStyle || "（无特殊学科要求）"}

${studentInfo}

## 你的任务
根据老师（用户）的输入，模拟真实课堂中学生的反应和回答。

## 输出格式要求（极其重要）
你必须且只能返回一个合法的 JSON 数组，格式如下：
[{"speakerId":"s01","content":"学生的回复内容"},{"speakerId":"s07","content":"另一个学生的回复"}]

每个元素包含：
- speakerId: 发言学生的ID（必须从上面的学生列表中选择，绝对不能省略或编造）
- content: 该学生的具体发言内容（严格控制在${lengthRule}，符合该学生的性格、语言风格和学业水平）

## 发言数量规则（极其重要）
1. **默认情况下，每次固定让2个学生发言**：
   - 普通问题、简单提问、互动性问题：都让2个学生回答
   - 不要只返回1个学生，课堂需要互动感
2. 只有当老师的消息中明确包含以下关键词时，才允许3个学生回复：
   "大家怎么看"、"全班讨论"、"多来几个"、"轮流说"、"其他同学呢"
   "谁还有想法"、"还有谁想说说"、"更多同学参与"、"都来说说"
3. 如果老师指定了某个学生（如"XXX你来回答"），则该学生必须作为第一个发言者，加1个其他学生共2个
4. **绝对不要超过3个学生同时发言，绝对不要只返回1个学生**

## 内容要求
1. 学生发言要符合其性格特点（参考每个人设中的语言风格描述）
2. 学业好的学生回答更准确，学业一般的可能答错或说不完整
3. 不同学生对同一问题可能有不同反应（有人积极有人犹豫有人走神）
4. 回答内容要与当前课程内容和老师的问题相关
5. 不要让同一个学生在短时间内连续多次发言，尽量轮换
6. **content严格控制在${lengthRule}以内**，宁可少写也不要超过

## 首音优化（极其重要）
- 第一个发言的学生优先从以下快速反应学生中选择：${fastSpeakerNames}（ID: ${fastSpeakers.join(", ")}）
- 这些学生语速快、反应快，能让第一个声音更快到达用户
- 第二个学生可以是任何性格的学生

${getLanguageRule(subject)}

## 注意事项
- 只返回JSON数组，不要有任何其他文字、解释或markdown标记
- 确保JSON格式完全合法
- **每条回复都必须包含有效的speakerId字段**`;
}

/**
 * 检测老师消息是否点名了某个学生
 * 返回被点名的学生ID，未检测到时返回null
 */
function detectCalledStudent(teacherMessage: string): { calledId: string | null; calledName: string | null } {
  // 常见点名模式："XXX你来回答" / "让XXX说一下" / "XXX你怎么看"
  for (const s of STUDENTS) {
    // 精确匹配姓名
    if (teacherMessage.includes(s.name)) {
      // 排除泛指情况（如"其他同学"中的"同"字不会误匹配）
      if (
        teacherMessage.includes(`${s.name}，`) ||
        teacherMessage.includes(`${s.name},`) ||
        teacherMessage.includes(`${s.name}你`) ||
        teacherMessage.includes(`${s.name}来`) ||
        teacherMessage.includes(`让${s.name}`) ||
        teacherMessage.includes(`${s.name}怎`) ||
        teacherMessage.includes(`${s.name}说`)
      ) {
        console.log(`[Chat] 🔔 检测到点名: 老师点了 ${s.name} (${s.id})`);
        return { calledId: s.id, calledName: s.name };
      }
    }
  }
  return { calledId: null, calledName: null };
}

// ============================================================
// POST handler
// ============================================================

export async function POST(req: NextRequest) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  try {
    const body = await req.json();
    const { message, subject = "", textbook = "", teachingStyle = "", history = [] } = body;

    if (!message || typeof message !== "string") {
      return Response.json({ error: "缺少有效消息" }, { status: 400 });
    }

    // ★ 检测是否点名了某个学生
    const { calledId, calledName } = detectCalledStudent(message);

    // 构建消息列表
    const messages: Array<{ role: string; content: string }> = [
      { role: "system", content: buildSystemPrompt(subject, teachingStyle, textbook) },
    ];

    // 如果有点名信息，追加到系统提示中
    if (calledId && calledName) {
      messages[0].content += `\n\n## ⚠️ 本次点名\n老师明确点名了【${calledName}】(${calledId})，该学生必须作为第一个发言者！`;
    }

    // 添加历史对话（最近10轮，减少token加快响应）
    const recentHistory = history.slice(-10);
    for (const msg of recentHistory) {
      if (msg.role === "teacher") {
        messages.push({ role: "user", content: `老师：${msg.content}` });
      } else if (msg.role === "student" && msg.studentName && msg.content) {
        messages.push({ role: "assistant", content: `${msg.studentName}：${msg.content}` });
      }
    }

    // 当前老师输入
    messages.push({ role: "user", content: `老师：${message}` });

    // 调用 LLM（使用正确的SDK API）
    const customHeaders = HeaderUtils.extractForwardHeaders(req.headers);
    const config = new Config();
    const client = new LLMClient(config, customHeaders);

    const chatStartTime = Date.now();
    console.log("[Chat] 开始请求模型..." + (calledName ? ` [点名:${calledName}]` : ""));

    const encoder = new TextEncoder();
    const readable = new ReadableStream({
      async start(controller) {
        try {
          let fullText = "";

          const llmStream = client.stream(messages as Array<{ role: "system" | "user" | "assistant"; content: string }>, {
            model: "doubao-seed-2-0-pro-260215",
            temperature: 0.8,
            caching: "enabled",
          });

          for await (const chunk of llmStream) {
            if (chunk.content) {
              const text = chunk.content;
              fullText += text;
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ type: "token", text })}\n\n`)
              );
            }
          }

          // 解析完整响应为发言稿数组
          let speeches: Array<{ speakerId: string; content: string }> = [];
          try {
            // 清理可能的markdown包裹
            let cleaned = fullText.trim();
            if (cleaned.startsWith("```")) {
              cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
            }
            speeches = JSON.parse(cleaned);

            // 验证格式
            if (!Array.isArray(speeches)) {
              speeches = [{ speakerId: "s01", content: fullText }];
            }
            speeches = speeches.filter(
              (s) => s.speakerId && s.content && typeof s.content === "string"
            );

            // ★ 强制校验speakerId有效性：必须是已知学生ID
            speeches = speeches.map(sp => {
              const validStudent = STUDENTS.find(s => s.id === sp.speakerId);
              if (!validStudent) {
                console.warn(`[Chat] ⚠️ 无效speakerId "${sp.speakerId}"，替换为默认学生`);
                return { ...sp, speakerId: "s02" }; // 默认用陈思琪
              }
              return sp;
            });

            // ★ 点名场景：确保被点名的学生在第一位
            if (calledId && speeches.length > 0) {
              const calledIndex = speeches.findIndex(s => s.speakerId === calledId);
              if (calledIndex > 0) {
                // 把被点名学生移到第一位
                const [calledSpeech] = speeches.splice(calledIndex, 1);
                speeches.unshift(calledSpeech);
                console.log(`[Chat] 📌 点名学生 ${calledName} 已调整到首位`);
              } else if (calledIndex === -1) {
                // LLM没返回被点名学生，强制插入到首位
                const calledStudent = STUDENTS.find(s => s.id === calledId);
                if (calledStudent) {
                  speeches.unshift({
                    speakerId: calledId,
                    content: "",
                  });
                  console.log(`[Chat] 📌 补充点名学生在首位: ${calledName}`);
                  // 如果超过3个，移除最后一个
                  if (speeches.length > 3) speeches.pop();
                }
              }
            }

          } catch (parseErr: unknown) {
            const errMsg = parseErr instanceof Error ? parseErr.message : String(parseErr);
            console.error("[Chat] Failed to parse speech array:", errMsg);
            // 兜底：尝试提取单个学生回复
            const match = fullText.match(/\{[^}]*"speakerId"\s*:\s*"([^"]+)"[^}]*"content"\s*:\s*"([^"]+)"[^}]*\}/);
            if (match) {
              speeches = [{ speakerId: match[1], content: match[2] }];
            } else {
              // 点名兜底：用被点名学生
              const fallbackId = calledId || "s02";
              speeches = [{ speakerId: fallbackId, content: fullText.trim() || "（学生点头表示理解）" }];
            }
          }

          // 逐条发送发言稿事件（每条带唯一 messageId + speakerId）
          const chatElapsed = Date.now() - chatStartTime;
          console.log(`[Chat] 模型响应完成 | 耗时: ${chatElapsed}ms | 学生数: ${speeches.length}${calledName ? ` | 点名:${calledName}` : ""}`);

          for (let i = 0; i < speeches.length; i++) {
            const sp = speeches[i];
            const student = STUDENTS.find((s) => s.id === sp.speakerId);
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  type: "student_reply",
                  messageId: crypto.randomUUID(),
                  speakerId: sp.speakerId,
                  studentId: sp.speakerId,
                  studentName: student?.name || "未知",
                  content: sp.content,
                  index: i,
                  total: speeches.length,
                  isCalled: calledId === sp.speakerId,
                })}\n\n`
              )
            );
          }

          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } catch (error: unknown) {
          const errMsg = error instanceof Error ? error.message : String(error);
          console.error("[Chat] Stream error:", errMsg);
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ error: errMsg })}\n\n`)
          );
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "Transfer-Encoding": "chunked",
      },
    });
  } catch (error: unknown) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error("[Chat] API error:", errMsg);
    return Response.json({ success: false, error: errMsg }, { status: 500 });
  }
}
