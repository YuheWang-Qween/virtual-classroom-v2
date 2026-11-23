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
  const { subject, textbook, messages, startTime } = body;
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
        return `[${time}] 老师：${m.content}`;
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

    const systemPrompt = `你是一位资深的教学评估专家。请根据以下课堂数据，生成一份专业的HTML格式课堂报告。

## 课程信息
- 学科：${subject.name}
- 教学风格：${subject.teachingStyle}
- 教材内容：${textbook}
- 课堂时长：${durationMin}分${durationSec}秒

## 学生信息
${STUDENTS.map(s => `- ${s.name}（${s.gender === "male" ? "男" : "女"}生）：${s.personality}，学业水平：${s.academicLevel}`).join("\n")}

## 学生发言统计
${statsText}

## 课堂数据统计维度（系统基于真实数据计算，可在分析中引用）
${dimensionText}

## 完整对话记录
${dialogueText}

## 输出要求
请生成一份完整的HTML文档，包含以下部分：
1. **基本信息**：学科、时间、时长
2. **课堂概括**：本节课讲了什么内容，教学流程如何
3. **学生参与度分析**：哪些学生积极、哪些沉默、原因分析
4. **教学表现评价**：
   - 做得好的方面（具体举例）
   - 需要改进的方面（具体建议）
   - 针对不同学生的互动建议
5. **下次课建议**：基于本节课的情况给出具体建议

HTML要求：
- 使用现代美观的CSS样式，适合打印和阅读
- 配色温和专业（蓝灰色调）
- 包含适当的标题层级和分段
- 对话记录用表格或列表展示
- 统计数据已由系统自动可视化（指标卡/雷达图/发言排行/环形图/折线图），你不要自己绘制图表、不要用ASCII字符画图，用文字分析即可
- **在"学生参与度分析"章节标题之后，原样输出一行占位符注释：<!--CHART:VISUAL-->
  （系统会在该占位符处自动插入基于真实数据生成的可视化图表区块；你不要改写或删除这个占位符）**
- **直接输出HTML标签，绝对不要用markdown代码围栏包裹（如\`\`\`html），不要任何markdown标记**`;

    const chatMessages = [
      { role: "system" as const, content: systemPrompt },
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
