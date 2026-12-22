import { NextRequest } from "next/server";
import type { Message } from "coze-coding-dev-sdk";
import { STUDENTS, getFastSpeakerIds } from "@/lib/students";
import { requireSession } from "@/lib/require-session";
import {
  describeLessonScope,
  getSceneInteractionRules,
  getStudentIdentity,
} from "@/lib/math/scenes";
import { createLLMClient, extractJson, repairJsonLatexEscapes, asRecord, asString, getLLMModel } from "@/lib/math/llm";
import { materialReference } from "@/lib/math/lesson-materials";
import { formatTextbookExercise, MISSING_EXERCISE_TEXT } from "@/lib/math/textbook-exercise-text";
import { getTextbookExerciseCatalog, readTextbookExercise } from "@/lib/math/textbook-exercises";
import type { ExercisePrompt, HandKind, LessonContext } from "@/lib/math/types";

export const runtime = "nodejs";

// ============================================================
// 数学课堂：虚拟学生对话引擎
//
// 三种触发：
//   lecture  — 讲授者在讲课（语音/文字）。只有讲授者提问、点名、布置练习时学生才作答；
//              否则保持安静，讲完一个完整片段后可能有学生「举手」，等讲授者点名才说出来。
//   call_on  — 讲授者在座次表上点了一名（没有举手的）学生，请他回答。
//   exercise — 讲授者从发题区发出一道题，学生尝试作答。
//
// 输出 SSE 事件：student_reply / hand_raise / mentor / [DONE]
// ============================================================

type Trigger = "lecture" | "call_on" | "exercise";

const HAND_KINDS: HandKind[] = ["question", "confused", "idea", "try"];
/** 距上次举手至少间隔的讲授段数（避免每停顿一句就机械发问） */
const MIN_SEGMENTS_BETWEEN_HANDS = 2;
const MAX_PENDING_HANDS = 2;

interface ChatRequestBody {
  message: string;
  trigger?: Trigger;
  lesson: LessonContext;
  keyPoints?: string[];
  calledStudentId?: string;
  exercise?: ExercisePrompt;
  pendingHands?: Array<{ studentId: string; kind: HandKind }>;
  segmentsSinceLastHand?: number;
  history?: Array<{ role: string; content: string; studentName?: string }>;
}

function studentRoster(): string {
  return STUDENTS.map(
    (s) =>
      `- ${s.id} ${s.name}(${s.gender === "female" ? "女" : "男"}) | 性格:${s.personality} | 学业:${s.academicLevel} | 语言风格:${s.languageStyle}`,
  ).join("\n");
}

function lengthRule(lesson: LessonContext, trigger: Trigger): string {
  if (trigger === "exercise") return "作答写出关键步骤和结果，40-120 字";
  return lesson.scene === "college" ? "20-90 字" : "12-50 字";
}

function buildSystemPrompt(body: ChatRequestBody, trigger: Trigger): string {
  const { lesson } = body;
  const fastSpeakers = getFastSpeakerIds();
  const keyPoints = body.keyPoints?.length
    ? body.keyPoints.map((k, i) => `${i + 1}. ${k}`).join("\n")
    : "（暂未生成）";
  const pending = body.pendingHands?.length
    ? body.pendingHands.map((h) => `${STUDENTS.find((s) => s.id === h.studentId)?.name ?? h.studentId}(${h.kind})`).join("、")
    : "无";

  let triggerRule: string;
  if (trigger === "call_on") {
    const called = STUDENTS.find((s) => s.id === body.calledStudentId);
    triggerRule = `## 本次情况：讲授者在座次表上点名了【${called?.name ?? "某学生"}】(${body.calledStudentId})
- replies 只包含这一名学生，针对讲授者最近的问题或刚讲的内容作答；若讲授者最近没有提问，就说出他对刚才内容的理解或疑问
- 按他的学业水平作答，学业一般的可以答错或说不完整
- hands 为空数组`;
  } else if (trigger === "exercise") {
    triggerRule = `## 本次情况：讲授者发了一道题给全班
${body.exercise?.textbookQuestionId ? "以当前消息中的教材题文和公式为准，不要补猜未给出的图形或表格条件。" : `题目：${body.exercise?.text ?? body.message}`}
- 让 2-3 名学业水平不同的学生尝试作答，写出关键步骤和结果
- 条件充分时至少一人答对。学业一般的学生可以出现该学段的典型错误（错误要真实，不要离谱）
- 题目条件不足或有歧义时，学生可以如实提出疑问，不要硬编答案
- hands 为空数组`;
  } else {
    triggerRule = `## 本次情况：讲授者正在讲课（下面是他刚说的一段话）
先判断这段话属于哪一种：
A. 讲授者向学生提问 / 请学生回答 / 布置练习 / 点名 → replies 放 1-3 名学生的回答（点名时被点学生排第一）；hands 为空
B. 讲授者在连续讲解，还没讲完一个完整概念、例题或片段 → replies 和 hands 都为空数组（学生安静听讲，不插话）
C. 讲授者刚讲完一个完整概念 / 例题 / 有意义的片段，但没有检查学生 → replies 为空；可以让 1 名学生举手（hands），按下面的场景规则提出具体疑问或请求
   - 当前已经举手等待的学生：${pending}；已有 ${MAX_PENDING_HANDS} 人等待时不要再新增举手
   - 距上次有人举手已过 ${body.segmentsSinceLastHand ?? 0} 段讲授；少于 ${MIN_SEGMENTS_BETWEEN_HANDS} 段时不要新增举手`;
  }

  return `你在模拟一节数学课里的虚拟学生。

## 课程信息
${describeLessonScope(lesson)}

## 本课应讲要点（参考，用于判断讲到哪里、学生会在哪里卡住）
${keyPoints}

${getStudentIdentity(lesson)}

## 班级学生（共 ${STUDENTS.length} 人）
${studentRoster()}

${getSceneInteractionRules(lesson.scene)}

${triggerRule}

## 带教导师提示（mentor 字段）
- 大多数情况下为空字符串
- 只有在明显需要时才写一句不超过 40 字的提示，例如：例题讲完了还没安排练习；学生答错了讲授者没有纠正；连续讲了很多却没有检查理解
- 用建议口吻，不要批评

## 表达铁律（replies 和 hands 的 content 都必须遵守）
- 只写学生当众对老师说的口语本身；禁止任何旁白、动作、神态、心理描写
- 不要写「（举手）」「（低头想了想）」「*笑*」「（心想：……）」「我在心里嘀咕」这类内容，括号/星号/方括号里的舞台说明一律不要
- 不要替老师或别的学生转述、接话，不要自言自语
- 数学式子用口语能读出来的写法（如「x 的平方」），方便语音播放

## 输出格式（只输出 JSON 对象，不要任何其他文字）
{"replies":[{"speakerId":"s02","content":"..."}],"hands":[{"speakerId":"s05","kind":"confused","content":"被点名后要说的话"}],"mentor":""}
- speakerId 必须来自上面的学生列表
- kind 取值：question(想追问) / confused(没听懂) / idea(有不同想法) / try(想试一试)
- content 长度：${lengthRule(lesson, trigger)}
- 同一学生不要短时间内连续发言，尽量轮换；第一个发言者优先从快速反应学生中选：${fastSpeakers.join(", ")}`;
}

interface ParsedTurn {
  replies: Array<{ speakerId: string; content: string }>;
  hands: Array<{ speakerId: string; kind: HandKind; content: string }>;
  mentor: string;
}

function isValidStudent(id: string): boolean {
  return STUDENTS.some((s) => s.id === id);
}

/** 流式提取出的单条学生回复 */
interface StreamReply {
  speakerId: string;
  content: string;
}

/**
 * LLM 输出流式增量解析器：replies 数组里每出现一个完整对象就立即返回。
 * 兼容顶层包装 {"replies":[...]}、裸数组与裸对象序列三种输出形态。
 * - 引号/转义状态跨 chunk 保持
 * - hands 元素（带 kind 字段）不会被误判为回复
 */
function createReplyExtractor() {
  let buffer = "";
  let scanFrom = 0;
  const stack: number[] = [];
  let inString = false;
  let escaped = false;
  const emittedKeys = new Set<string>();

  const tryEmit = (piece: string, nested: boolean, out: StreamReply[]): void => {
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(repairJsonLatexEscapes(piece)) as Record<string, unknown>;
    } catch {
      return;
    }
    // 顶层包装大对象（含 replies/hands 数组）不作为回复下发
    if (!nested && ("replies" in rec || "hands" in rec)) return;
    const speakerId = typeof rec.speakerId === "string" ? rec.speakerId.slice(0, 10) : "";
    const content = typeof rec.content === "string" ? rec.content.slice(0, 400) : "";
    if ("kind" in rec || !content || !isValidStudent(speakerId)) return;
    const key = `${speakerId}::${content}`;
    if (emittedKeys.has(key)) return;
    emittedKeys.add(key);
    out.push({ speakerId, content });
  };

  return {
    push(chunk: string): StreamReply[] {
      buffer += chunk;
      const out: StreamReply[] = [];
      for (let i = scanFrom; i < buffer.length; i++) {
        const ch = buffer[i] as string;
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (ch === '"') {
          inString = true;
        } else if (ch === "{") {
          stack.push(i);
        } else if (ch === "}") {
          const start = stack.pop();
          if (start === undefined) continue;
          tryEmit(buffer.slice(start, i + 1), stack.length > 0, out);
          if (stack.length === 0) {
            // 顶层对象已完整消费，丢弃已扫描文本并从头继续
            buffer = buffer.slice(i + 1);
            scanFrom = 0;
            i = -1;
          }
        }
      }
      // 记录扫描推进位置（buffer 可能因未闭合对象而保留，下个 chunk 从这里续扫）
      scanFrom = buffer.length;
      if (stack.length === 0) {
        buffer = "";
        scanFrom = 0;
      }
      return out;
    },
  };
}

function parseTurn(raw: string): ParsedTurn {
  const data = asRecord(extractJson(raw));
  const replies = (Array.isArray(data.replies) ? data.replies : [])
    .map((r) => asRecord(r))
    .map((r) => ({ speakerId: asString(r.speakerId, 10), content: asString(r.content, 400) }))
    .filter((r) => r.content && isValidStudent(r.speakerId));
  const hands = (Array.isArray(data.hands) ? data.hands : [])
    .map((h) => asRecord(h))
    .map((h) => ({
      speakerId: asString(h.speakerId, 10),
      kind: (HAND_KINDS as string[]).includes(asString(h.kind, 20)) ? (asString(h.kind, 20) as HandKind) : "question",
      content: asString(h.content, 400),
    }))
    .filter((h) => h.content && isValidStudent(h.speakerId));
  return { replies, hands, mentor: asString(data.mentor, 80) };
}

/** 讲授者口头点名（「XXX你来回答」） */
function detectCalledStudent(teacherMessage: string): string | null {
  for (const s of STUDENTS) {
    if (!teacherMessage.includes(s.name)) continue;
    const patterns = [`${s.name}，`, `${s.name},`, `${s.name}你`, `${s.name}来`, `让${s.name}`, `${s.name}怎`, `${s.name}说`, `请${s.name}`];
    if (patterns.some((p) => teacherMessage.includes(p))) return s.id;
  }
  return null;
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  let body: ChatRequestBody;
  try {
    body = (await req.json()) as ChatRequestBody;
  } catch {
    return Response.json({ error: "请求格式错误" }, { status: 400 });
  }
  if (!body.message || typeof body.message !== "string" || !body.lesson?.scene) {
    return Response.json({ error: "缺少有效消息或课程信息" }, { status: 400 });
  }

  const trigger: Trigger = body.trigger === "call_on" || body.trigger === "exercise" ? body.trigger : "lecture";
  let exerciseText = body.exercise?.text ?? body.message;
  const questionId = body.exercise?.textbookQuestionId;
  if (trigger === "exercise" && questionId !== undefined) {
    const { volumeId, lessonId, scene, collegeEntry } = body.lesson;
    const catalog = typeof volumeId === "string" ? getTextbookExerciseCatalog(volumeId) : null;
    if (typeof questionId !== "string" || typeof volumeId !== "string" || typeof lessonId !== "string"
      || catalog?.scene !== scene || !catalog.chapters.some((chapter) => chapter.includes(lessonId))
      || (scene === "college" && collegeEntry !== "catalog")) {
      return Response.json({ error: "缺少有效的教材习题信息" }, { status: 400 });
    }
    const question = await readTextbookExercise(volumeId, questionId);
    if (!question) return Response.json({ error: "未找到教材习题" }, { status: 404 });
    if (!question.text) return Response.json({ error: MISSING_EXERCISE_TEXT }, { status: 422 });
    exerciseText = formatTextbookExercise(question);
  }
  const calledId =
    trigger === "call_on" && body.calledStudentId && isValidStudent(body.calledStudentId)
      ? body.calledStudentId
      : trigger === "lecture"
        ? detectCalledStudent(body.message)
        : null;

  let systemPrompt = buildSystemPrompt({ ...body, calledStudentId: calledId ?? undefined }, trigger);
  if (trigger === "lecture" && calledId) {
    const name = STUDENTS.find((s) => s.id === calledId)?.name;
    systemPrompt += `\n\n## ⚠️ 本次点名\n讲授者口头点名了【${name}】(${calledId})，属于情况 A，该学生必须第一个回答。`;
  }

  const messages: Message[] = [
    { role: "system", content: systemPrompt },
    ...materialReference(body.lesson.notes),
  ];
  for (const msg of (body.history ?? []).slice(-14)) {
    if (msg.role === "teacher") messages.push({ role: "user", content: `讲授者：${msg.content}` });
    else if (msg.role === "student" && msg.studentName && msg.content)
      messages.push({ role: "assistant", content: `${msg.studentName}：${msg.content}` });
  }
  const current =
    trigger === "exercise"
      ? `讲授者发题：${exerciseText}`
      : trigger === "call_on"
        ? `讲授者点名：${STUDENTS.find((s) => s.id === calledId)?.name ?? ""}，请你说说`
        : `讲授者：${body.message}`;
  messages.push({ role: "user", content: current });

  const { client } = createLLMClient(req);
  const encoder = new TextEncoder();
  const startedAt = Date.now();

  /** 首个 chunk 到达前的失败可安全重试（尚未下发任何事件，不会造成重复发言） */
  class RetryableLLMError extends Error {
    original: unknown;
    constructor(original: unknown) {
      super("LLM 调用失败（未产生输出）");
      this.original = original;
    }
  }

  const readable = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      try {
        let fullText = "";
        // 流式增量推送：无点名重排需求时（lecture/exercise），每解析出一个学生回复
        // 立即下发，前端即时合成 TTS——首个学生开口时间提前一整个 LLM 生成周期
        const canStream = !calledId;
        const streamedKeys = new Set<string>();
        let streamedCount = 0;

        const emitReply = (reply: StreamReply, isCalled: boolean) => {
          streamedCount++;
          const student = STUDENTS.find((s) => s.id === reply.speakerId);
          send({
            type: "student_reply",
            messageId: crypto.randomUUID(),
            studentId: reply.speakerId,
            studentName: student?.name ?? "未知",
            content: reply.content,
            index: streamedCount - 1,
            total: -1,
            isCalled,
          });
        };

        /** 单次 LLM 流式调用；未收到首个 chunk 前的失败包装为 RetryableLLMError */
        const runLlmTurn = async (): Promise<void> => {
          let attemptFullText = "";
          const extractor = canStream ? createReplyExtractor() : null;
          let firstChunk = false;
          const llmStream = client.stream(messages, { model: getLLMModel(), temperature: 0.7, caching: "enabled" });
          try {
            for await (const chunk of llmStream) {
              firstChunk = true;
              const piece = chunk.content?.toString() ?? "";
              if (piece) attemptFullText += piece;
              if (!extractor || !piece) continue;
              for (const reply of extractor.push(piece)) {
                streamedKeys.add(`${reply.speakerId}::${reply.content}`);
                emitReply(reply, false);
              }
            }
          } catch (error) {
            if (firstChunk) throw error;
            throw new RetryableLLMError(error);
          }
          fullText = attemptFullText;
        };

        try {
          await runLlmTurn();
        } catch (error) {
          if (!(error instanceof RetryableLLMError)) throw error;
          const detail = error.original instanceof Error ? error.original.message : String(error.original);
          console.warn(`[Chat] LLM 首次调用失败（${detail}），900ms 后重试`);
          await new Promise((resolve) => setTimeout(resolve, 900));
          await runLlmTurn();
        }

        const turn = parseTurn(fullText);

        // ---- 服务端兜底规则 ----
        if (calledId) {
          const idx = turn.replies.findIndex((r) => r.speakerId === calledId);
          if (idx > 0) turn.replies.unshift(...turn.replies.splice(idx, 1));
          if (trigger === "call_on") turn.replies = turn.replies.filter((r) => r.speakerId === calledId).slice(0, 1);
        }
        turn.replies = turn.replies.slice(0, 3);
        const pendingCount = body.pendingHands?.length ?? 0;
        const handsAllowed =
          trigger === "lecture" &&
          turn.replies.length === 0 &&
          pendingCount < MAX_PENDING_HANDS &&
          (body.segmentsSinceLastHand ?? 0) >= MIN_SEGMENTS_BETWEEN_HANDS;
        const pendingIds = new Set((body.pendingHands ?? []).map((h) => h.studentId));
        turn.hands = handsAllowed ? turn.hands.filter((h) => !pendingIds.has(h.speakerId)).slice(0, 1) : [];

        console.log(
          `[Chat] ${trigger} | ${Date.now() - startedAt}ms | 回答:${turn.replies.length}（流式先行:${streamedCount}） 举手:${turn.hands.length}${turn.mentor ? " 有导师提示" : ""}`,
        );

        turn.replies.forEach((sp) => {
          // 已流式下发的回复不重复推送（按 speakerId+content 匹配）
          if (canStream && streamedKeys.has(`${sp.speakerId}::${sp.content}`)) return;
          emitReply(sp, calledId === sp.speakerId);
        });
        for (const hand of turn.hands) {
          send({ type: "hand_raise", studentId: hand.speakerId, kind: hand.kind, content: hand.content });
        }
        if (turn.mentor) send({ type: "mentor", text: turn.mentor });

        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error("[Chat] Stream error:", errMsg);
        send({ error: errMsg });
        controller.close();
      }
    },
  });

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
