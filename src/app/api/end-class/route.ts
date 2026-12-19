import { NextRequest } from "next/server";
import { LLMClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { STUDENTS } from "@/lib/students";
import { getSessionUser } from "@/lib/supabase-auth";
import {
  generatePracticeAnalysis,
  savePracticeRecord,
  type PracticeClassData,
} from "@/lib/practice-analysis";
import {
  computeDimensionScores,
  buildActivityBuckets,
  buildChartSection,
  injectCharts,
  type StudentSpeakerStat,
} from "@/lib/report-charts";
import { describeLessonScope } from "@/lib/math/scenes";
import { materialReference } from "@/lib/math/lesson-materials";
import { buildStandardContext } from "@/lib/math/standards";
import type { LessonContext, SentExercise } from "@/lib/math/types";

export const runtime = "nodejs";

interface EndClassRequestBody {
  subject: { id: string; name: string; teachingStyle: string };
  textbook: string;
  messages: Array<{
    role: string;
    content: string;
    studentId?: string;
    studentName?: string;
    timestamp: number;
  }>;
  startTime: number;
  /** 数学课堂：课时/知识点上下文 */
  lesson?: LessonContext;
  /** AI 拆解的本课应讲要点 */
  keyPoints?: string[];
  /** 已发给虚拟学生的题目（含逐题选题用意） */
  exercises?: SentExercise[];
}

/** 场景专属的复盘要求（功能清单第 18、22、23 项） */
function buildReviewRequirements(
  lesson: LessonContext | undefined,
  keyPoints: string[],
  exercises: SentExercise[],
): { context: string; sections: string } {
  const keyPointText = keyPoints.length
    ? keyPoints.map((k, i) => `${i + 1}. ${k}`).join("\n")
    : "（未生成，请你根据课程信息自行拆解应讲要点）";
  const exerciseText = exercises.length
    ? exercises
        .map((e, i) => {
          const time = new Date(e.sentAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
          const src = e.source === "textbook" ? "教材习题" : e.source === "bank" ? "备选题" : e.source === "image" ? "图片题" : "自备题";
          return `第${i + 1}题 [${time}]（${src}）：${e.text}\n  选题用意：${e.purpose || "（未填写）"}`;
        })
        .join("\n")
    : "本节课没有发题";

  const standard = lesson ? buildStandardContext(lesson, "review") : null;
  const context = `${standard ? `${standard}\n\n` : ""}## 本课应讲要点（AI 依据教材/课标或自拟主题拆解）
${keyPointText}

## 课堂中发出的题目
${exerciseText}`;

  const coverage = `**知识点覆盖与遗漏**：逐条对照「本课应讲要点」与讲授者的实际讲授（对话记录中的讲授者发言），用表格列出：要点 | 覆盖情况（已覆盖 / 部分涉及 / 遗漏）| 依据（引用讲授者原话的关键片段）。表格后用 2-3 句话指出最需要补的遗漏。`;

  if (lesson?.scene === "primary") {
    return {
      context,
      sections: `4. ${coverage}
5. **学生理解与练习**：结合学生实际回答，分析老师使用的实例、图形或算式是否帮助学生理解，所发练习与试讲课题是否匹配
6. **下次试讲建议**：针对课堂中实际出现的困惑，给出一个可尝试的讲解或提问方式`,
    };
  }
  if (lesson?.scene === "college") {
    return {
      context,
      sections: `4. ${coverage}
5. **追问应对情况**：列出虚拟学生提出的追问（概念追问 / 辨析 / 改错 / 应用开放），逐条评价讲授者的回应：是否准确、是否换了角度解释、是否只是重复原话；指出讲授者理解上可能存在的薄弱点
6. **讲解表现评价**：概念准确性、逻辑与推导、例子与反例、应对追问的能力（做得好的方面 + 需要改进的方面，具体举例）
7. **后续建议**：建议重点再理解或补充的内容`,
    };
  }

  return {
    context,
    sections: `4. ${coverage}
5. **育人目标落实情况**：依据上面的课标核心素养与学业要求（如有），把课前写的育人目标、实际讲授内容、课堂提问、所发练习与逐题用意对应起来，用表格列出：目标（拆成具体能力）| 支撑它的教学活动（提问/例题/练习，引用原话或题目）| 落实程度（已落实 / 部分 / 写了但没落实）。评价的是教学设计，不要只统计讲了多久、发了几道题
6. **选题分析（观察，不扣分）**：逐题说明题目与当时刚讲的内容是否匹配、与该题填写的用意是否一致、与课前总目标是否一致；发现选题偏差时具体指出。没有发题时说明这一点，并建议在哪个环节安排什么样的练习
7. **教学组织评价**：概念讲完后是否检查理解、例题讲完后是否安排练习、如何回应举手和答错的学生（做得好的方面 + 需要改进的方面，具体举例）
8. **下次试讲建议**`,
  };
}

export async function POST(request: NextRequest) {
  const session = await getSessionUser(request.cookies);
  if (!session) {
    return new Response(
      JSON.stringify({ error: "未登录或会话已过期" }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    );
  }

  const body: EndClassRequestBody = await request.json();
  const { subject, textbook, messages, startTime, lesson } = body;
  const keyPoints = Array.isArray(body.keyPoints) ? body.keyPoints.filter((k) => typeof k === "string").slice(0, 12) : [];
  const exercises = Array.isArray(body.exercises) ? body.exercises.slice(0, 30) : [];
  const review = buildReviewRequirements(lesson, keyPoints, exercises);
  const courseInfo = lesson ? describeLessonScope(lesson) : `教材内容：${textbook}`;
  // 课堂时长以下课请求到达时刻为准，报告生成与学情分析耗时不算进课堂时长
  const endTime = Date.now();

  try {
    const customHeaders = HeaderUtils.extractForwardHeaders(request.headers);
    const config = new Config();
    const client = new LLMClient(config, customHeaders);

    // 计算课堂时长
    const durationMs = endTime - startTime;
    const durationMin = Math.floor(durationMs / 60000);
    const durationSec = Math.floor((durationMs % 60000) / 1000);

    // 统计学生发言情况
    const speakerStats: Record<string, { count: number; name: string; gender: string }> = {};
    let studentMessageCount = 0;
    for (const msg of messages) {
      if (msg.studentId && msg.studentName) {
        studentMessageCount += 1;
        if (!speakerStats[msg.studentId]) {
          const student = STUDENTS.find(s => s.id === msg.studentId);
          speakerStats[msg.studentId] = {
            count: 0,
            name: msg.studentName,
            gender: student?.gender || "unknown",
          };
        }
        speakerStats[msg.studentId].count++;
      }
    }

    // 按发言次数排序
    const sortedSpeakers = Object.entries(speakerStats)
      .sort((a, b) => b[1].count - a[1].count);

    // 构建对话记录文本
    const dialogueText = messages.map(m => {
      const time = new Date(m.timestamp).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      if (m.role === "teacher") {
        return `[${time}] 讲授者：${m.content}`;
      }
      return `[${time}] ${m.studentName || "学生"}：${m.content}`;
    }).join("\n");

    // 学生发言统计文本
    const statsText = sortedSpeakers.length > 0
      ? sortedSpeakers.map(([id, info], idx) => `${idx + 1}. ${info.name}（${info.gender === "male" ? "男" : "女"}生）：${info.count}次`).join("\n")
      : "本次课程无学生发言记录";

    const classData: PracticeClassData = {
      subjectId: subject.id,
      subjectName: subject.name,
      textbook,
      startTime,
      endTime,
      messageCount: messages.length,
      studentMessageCount,
      participatingStudents: Object.keys(speakerStats).length,
      dialogueText,
      statsText,
    };

    // 课堂数据可视化（KPI/雷达图/发言排行/环形图/折线图，数据来自真实统计）
    const teacherMessageCount = messages.length - studentMessageCount;
    const dimensionScores = computeDimensionScores({
      totalStudents: STUDENTS.length,
      participatingStudents: Object.keys(speakerStats).length,
      studentMessageCount,
      teacherMessageCount,
      durationMinutes: durationMs / 60000,
      speakerCounts: Object.values(speakerStats).map((v) => v.count),
    });
    const activityBuckets = buildActivityBuckets(messages, startTime, endTime);
    // 全班学生发言统计（含 0 次的沉默学生，按发言次数降序）
    const studentStats: StudentSpeakerStat[] = STUDENTS.map((s) => ({
      id: s.id,
      name: s.name,
      gender: s.gender,
      count: speakerStats[s.id]?.count ?? 0,
    })).sort((a, b) => b.count - a.count);
    const chartSection = buildChartSection({
      scores: dimensionScores,
      buckets: activityBuckets,
      studentStats,
      studentMessageCount,
      teacherMessageCount,
      durationMs,
      totalStudents: STUDENTS.length,
      participatingStudents: Object.keys(speakerStats).length,
    });
    const dimensionText = dimensionScores
      .map((d) => `- ${d.label}：${d.value} 分`)
      .join("\n");

    const systemPrompt = `你是一位资深的数学教学评估专家。讲授者是正在练习的真人学生，课堂里的学生是 AI 扮演的虚拟学生。请根据以下课堂数据，生成一份专业的HTML格式课堂报告。

## 课程信息
- 场景：${subject.name}
- 场景评价重点：${subject.teachingStyle}
${courseInfo}
- 课堂时长：${durationMin}分${durationSec}秒

${review.context}

## 虚拟学生信息
${STUDENTS.map(s => `- ${s.name}（${s.gender === "male" ? "男" : "女"}生）：${s.personality}`).join("\n")}

## 学生发言统计
${statsText}

## 课堂数据统计维度（系统基于真实数据计算，可在分析中引用）
${dimensionText}

## 完整对话记录
${dialogueText}

## 输出要求
请生成一份完整的HTML文档，包含以下部分：
1. **基本信息**：场景、课时/知识点、时间、时长
2. **课堂概括**：本节课讲了什么内容，教学流程如何
3. **学生参与度分析**：哪些虚拟学生被点名、举手、作答，回应是否及时
${review.sections}

HTML要求：
- 使用现代美观的CSS样式，适合打印和阅读
- 配色温和专业（蓝灰色调）
- 包含适当的标题层级和分段
- 对话记录用表格或列表展示
- 数学式子直接用普通文字或 Unicode 书写（如 x²、√2、≤），不要输出 LaTeX 源码
- 统计数据已由系统自动可视化（指标卡/雷达图/发言排行/环形图/折线图），你不要自己绘制图表、不要用ASCII字符画图，用文字分析即可
- **在"学生参与度分析"章节标题之后，原样输出一行占位符注释：<!--CHART:VISUAL-->
  （系统会在该占位符处自动插入基于真实数据生成的可视化图表区块；你不要改写或删除这个占位符）**
- **直接输出HTML标签，绝对不要用markdown代码围栏包裹（如\`\`\`html），不要任何markdown标记**`;

    const chatMessages = [
      { role: "system" as const, content: systemPrompt },
      ...materialReference(lesson?.notes),
      { role: "user" as const, content: "请生成课堂报告" },
    ];

    // 流式响应
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (payload: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };

        try {
          const llmStream = client.stream(chatMessages, {
            model: "doubao-seed-2-0-pro-260215",
            temperature: 0.7,
          });

          let fullContent = "";

          for await (const chunk of llmStream) {
            if (chunk.content) {
              fullContent += chunk.content.toString();
              send({ content: chunk.content.toString() });
            }
          }

          // 注入数据图表（雷达图/折线图）后交付完整报告
          const reportHtml = injectCharts(fullContent, chartSection);

          // 报告先交付给前端，再异步补学情分析入库，前端无需等待
          send({ type: "done", html: reportHtml });

          // 学生身份的练习才计入学情记录（教师演示课不入库）
          if (session.user.appRole === "student") {
            try {
              const analysis = await generatePracticeAnalysis(customHeaders, classData);
              const recordId = await savePracticeRecord(session.user, classData, reportHtml, analysis);
              send({
                type: "saved",
                saved: true,
                recordId,
                message: analysis
                  ? "本次练习已保存，学情分析已生成"
                  : "本次练习已保存（学情分析生成失败，记录已保留）",
              });
            } catch (saveError) {
              const message = saveError instanceof Error ? saveError.message : String(saveError);
              console.error("[EndClass] 保存练习记录失败:", message);
              send({
                type: "saved",
                saved: false,
                message: "学情记录保存失败（报告查看不受影响）",
              });
            }
          }

          controller.close();
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : "Unknown error";
          console.error("[EndClass API] 错误:", errorMessage);
          send({ error: errorMessage });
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
    console.error("[EndClass] 错误:", errorMessage);
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
