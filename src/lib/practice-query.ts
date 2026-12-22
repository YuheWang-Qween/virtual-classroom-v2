import { getSupabaseAdminClient, isSupabaseConfigured } from '@/lib/supabase-client';
import type { PracticeAnalysis, PracticeSessionRow, SubjectStat, PracticeAggregate, StudentOverview } from '@/lib/practice-types';

export type {
  PracticeAnalysis,
  PracticeSessionRow,
  SubjectStat,
  PracticeAggregate,
  StudentOverview,
} from '@/lib/practice-types';

/** 轻量列：不含 report_html（报告按需单独取，避免列表响应膨胀）。 */
const LIGHT_COLUMNS =
  'id, user_id, display_name, student_number, org_name, subject_id, subject_name, textbook_excerpt, started_at, ended_at, duration_seconds, message_count, student_message_count, participating_students, analysis, created_at';

function asAnalysis(value: unknown): PracticeAnalysis | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.strengths) && !Array.isArray(record.weaknesses)) return null;
  return {
    summary: typeof record.summary === 'string' ? record.summary : '',
    strengths: Array.isArray(record.strengths) ? record.strengths.filter((s): s is string => typeof s === 'string') : [],
    weaknesses: Array.isArray(record.weaknesses) ? record.weaknesses.filter((s): s is string => typeof s === 'string') : [],
    suggestions: Array.isArray(record.suggestions) ? record.suggestions.filter((s): s is string => typeof s === 'string') : [],
    participationScore: typeof record.participationScore === 'number' ? record.participationScore : 0,
    teachingScore: typeof record.teachingScore === 'number' ? record.teachingScore : 0,
  };
}

/** 当前开课入口支持的学科。 */
export const TEACHING_SUBJECT_IDS = ['math-middle', 'math-college'] as const;

// 已在旧入口生成的试讲记录仍可按原学科查看。
const recordedSubjectIds = [...TEACHING_SUBJECT_IDS, 'math-primary'];

/** 拉取练习记录（轻量字段）。userId 提供时只查该用户。 */
export async function fetchPracticeRows(userId?: string): Promise<PracticeSessionRow[]> {
  if (!isSupabaseConfigured()) return [];
  const admin = getSupabaseAdminClient();
  let query = admin
    .from('practice_sessions')
    .select(LIGHT_COLUMNS)
    .in('subject_id', recordedSubjectIds)
    .order('created_at', { ascending: false })
    .limit(500);
  if (userId) query = query.eq('user_id', userId);
  const { data, error } = await query;
  if (error) throw new Error(`查询练习记录失败: ${error.message}`);
  return (data ?? []).map((row: Record<string, unknown>) => ({
    ...(row as unknown as PracticeSessionRow),
    analysis: asAnalysis(row.analysis),
  }));
}

/** 按学生 ID 取单条完整记录（含报告 HTML）。 */
export async function fetchPracticeRecordById(id: string): Promise<(PracticeSessionRow & { report_html: string | null }) | null> {
  if (!isSupabaseConfigured()) return null;
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin
    .from('practice_sessions')
    .select(`${LIGHT_COLUMNS}, report_html`)
    .eq('id', id)
    .in('subject_id', recordedSubjectIds)
    .maybeSingle();
  if (error) throw new Error(`查询练习记录失败: ${error.message}`);
  if (!data) return null;
  const row = data as Record<string, unknown>;
  return {
    ...(row as unknown as PracticeSessionRow & { report_html: string | null }),
    analysis: asAnalysis(row.analysis),
  };
}



function avg(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

/** 对一组练习记录做聚合统计。 */
export function aggregatePractice(rows: PracticeSessionRow[]): PracticeAggregate {
  const bySubject = new Map<string, SubjectStat & { scores: number[] }>();
  for (const row of rows) {
    const entry = bySubject.get(row.subject_id) ?? {
      subjectId: row.subject_id,
      subjectName: row.subject_name,
      count: 0,
      totalSeconds: 0,
      avgTeachingScore: 0,
      scores: [],
    };
    entry.count += 1;
    entry.totalSeconds += row.duration_seconds;
    if (row.analysis && row.analysis.teachingScore > 0) entry.scores.push(row.analysis.teachingScore);
    bySubject.set(row.subject_id, entry);
  }

  const subjects = Array.from(bySubject.values())
    .map(({ scores, ...stat }) => ({ ...stat, avgTeachingScore: avg(scores) }))
    .sort((a, b) => b.count - a.count);

  const teachingScores = rows
    .map((row) => row.analysis?.teachingScore ?? 0)
    .filter((score) => score > 0);
  const participationScores = rows
    .map((row) => row.analysis?.participationScore ?? 0)
    .filter((score) => score > 0);

  const sortedByTime = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));

  return {
    totalSessions: rows.length,
    totalSeconds: rows.reduce((sum, row) => sum + row.duration_seconds, 0),
    subjectCount: subjects.length,
    subjects,
    avgParticipationScore: avg(participationScores),
    avgTeachingScore: avg(teachingScores),
    firstPracticeAt: sortedByTime[0]?.created_at ?? null,
    lastPracticeAt: sortedByTime[sortedByTime.length - 1]?.created_at ?? null,
  };
}



/** 按学生分组（教师端用）。 */
export function groupByStudent(rows: PracticeSessionRow[]): StudentOverview[] {
  const byUser = new Map<string, PracticeSessionRow[]>();
  for (const row of rows) {
    const list = byUser.get(row.user_id) ?? [];
    list.push(row);
    byUser.set(row.user_id, list);
  }

  const students: StudentOverview[] = [];
  for (const [userId, sessions] of byUser) {
    // rows 已按 created_at 倒序，首条即最新
    students.push({
      userId,
      displayName: sessions[0]?.display_name ?? '未知用户',
      studentNumber: sessions[0]?.student_number ?? null,
      orgName: sessions[0]?.org_name ?? null,
      aggregate: aggregatePractice(sessions),
      latestAnalysis: sessions.find((row) => row.analysis !== null)?.analysis ?? null,
      latestSubjectName: sessions[0]?.subject_name ?? null,
      sessions,
    });
  }
  return students.sort((a, b) => b.aggregate.lastPracticeAt?.localeCompare(a.aggregate.lastPracticeAt ?? '') ?? 0);
}
