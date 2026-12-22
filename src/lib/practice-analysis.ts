import { createLLMClientFromHeaders, getLLMModel, repairJsonLatexEscapes } from '@/lib/math/llm';
import { getSupabaseAdminClient } from '@/lib/supabase-client';
import type { SessionUser } from '@/lib/supabase-auth';
import type { ChaoxingUserInfo } from '@/lib/chaoxing-client';
import type { PracticeAnalysis } from '@/lib/practice-types';

export type { PracticeAnalysis } from '@/lib/practice-types';

/** 课堂原始数据（来自 end-class 请求体）。 */
export interface PracticeClassData {
  subjectId: string;
  subjectName: string;
  textbook: string;
  startTime: number;
  endTime: number;
  messageCount: number;
  studentMessageCount: number;
  participatingStudents: number;
  dialogueText: string;
  statsText: string;
}

/** 数据库行（轻量字段，不含 report_html）——类型定义见 practice-types.ts。 */
export type { PracticeSessionRow } from '@/lib/practice-types';

function clampScore(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function toStringArray(value: unknown, maxItems = 5, maxLength = 200): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, maxLength))
    .slice(0, maxItems);
}

/** 从 LLM 输出中提取并校验 JSON 分析结果，失败返回 null。 */
export function parsePracticeAnalysis(raw: string): PracticeAnalysis | null {
  let text = raw.trim();
  // 去掉 markdown 代码围栏
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1].trim();
  // 截取首个 { 到最后一个 }，容忍模型输出前后缀说明文字
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  try {
    const parsed = JSON.parse(repairJsonLatexEscapes(text.slice(start, end + 1))) as Record<string, unknown>;
    const summary = typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 300) : '';
    const strengths = toStringArray(parsed.strengths);
    const weaknesses = toStringArray(parsed.weaknesses);
    const suggestions = toStringArray(parsed.suggestions);
    if (!summary && strengths.length === 0 && weaknesses.length === 0) return null;
    return {
      summary,
      strengths,
      weaknesses,
      suggestions,
      participationScore: clampScore(parsed.participationScore ?? parsed.participation_score),
      teachingScore: clampScore(parsed.teachingScore ?? parsed.teaching_score),
    };
  } catch {
    return null;
  }
}

/** 用 LLM 对本次课堂生成结构化学情分析（非流式，严格 JSON）。 */
export async function generatePracticeAnalysis(
  customHeaders: Record<string, string>,
  classData: PracticeClassData,
): Promise<PracticeAnalysis | null> {
  const durationMin = Math.floor((classData.endTime - classData.startTime) / 60000);
  const systemPrompt = `你是一位师范生教学技能评估专家。根据以下模拟课堂数据，对授课者的教学表现做结构化分析。

## 课程信息
- 学科：${classData.subjectName}
- 课堂时长：${durationMin} 分钟
- 总消息数：${classData.messageCount}（其中学生发言 ${classData.studentMessageCount} 条，参与学生 ${classData.participatingStudents}/12 人）

## 学生发言统计
${classData.statsText}

## 完整对话记录
${classData.dialogueText}

## 输出要求
只输出一个 JSON 对象，禁止输出任何其他文字或 markdown 代码围栏。字段如下：
{
  "summary": "一句话课堂概括（50字以内）",
  "strengths": ["教学优点，具体举例，最多5条，每条50字以内"],
  "weaknesses": ["待改进之处，具体举例，最多5条，每条50字以内"],
  "suggestions": ["下次课具体建议，最多5条，每条50字以内"],
  "participationScore": 0到100的整数，表示课堂互动组织能力,
  "teachingScore": 0到100的整数，表示综合教学表现
}
评分标准：评分要客观克制，结合课堂互动质量、提问设计、对学情的回应综合判断，普通表现给 60-80 分。`;

  const client = createLLMClientFromHeaders(customHeaders);
  const response = await client.invoke(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: '请生成结构化教学分析 JSON' },
    ],
    { model: getLLMModel(), temperature: 0.3 },
  );
  return parsePracticeAnalysis(response.content);
}

function pickDisplayName(user: SessionUser): string {
  return (
    user.chaoxing.displayName ||
    user.profile.displayName ||
    user.chaoxing.name ||
    user.chaoxing.uid ||
    '未知用户'
  );
}

function pickStudentNumber(chaoxing: ChaoxingUserInfo): string | null {
  const first = chaoxing.loginNames.find((name) => name.trim().length > 0);
  return first ? first.slice(0, 64) : null;
}

/** 将一次练习写入数据库（仅学生身份调用），失败抛错由调用方决定是否吞掉。 */
export async function savePracticeRecord(
  user: SessionUser,
  classData: PracticeClassData,
  reportHtml: string,
  analysis: PracticeAnalysis | null,
): Promise<string> {
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin
    .from('practice_sessions')
    .insert({
      user_id: user.id,
      display_name: pickDisplayName(user).slice(0, 128),
      student_number: pickStudentNumber(user.chaoxing),
      org_name: user.chaoxing.orgName ? user.chaoxing.orgName.slice(0, 128) : null,
      subject_id: classData.subjectId.slice(0, 64),
      subject_name: classData.subjectName.slice(0, 64),
      textbook_excerpt: classData.textbook.trim().slice(0, 300) || null,
      started_at: new Date(classData.startTime).toISOString(),
      ended_at: new Date(classData.endTime).toISOString(),
      duration_seconds: Math.max(0, Math.round((classData.endTime - classData.startTime) / 1000)),
      message_count: classData.messageCount,
      student_message_count: classData.studentMessageCount,
      participating_students: classData.participatingStudents,
      report_html: reportHtml,
      analysis,
    })
    .select('id')
    .single();
  if (error) throw new Error(`保存练习记录失败: ${error.message}`);
  if (!data?.id) throw new Error('保存练习记录失败: 未返回记录 ID');
  return data.id;
}
