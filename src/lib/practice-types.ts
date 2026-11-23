/** 学情结构化分析（LLM 生成，存 practice_sessions.analysis 字段）。 */
export interface PracticeAnalysis {
  /** 课堂表现总评（80字内） */
  summary: string;
  /** 教学优点（3-5条） */
  strengths: string[];
  /** 待改进点（2-4条） */
  weaknesses: string[];
  /** 改进建议（3-5条） */
  suggestions: string[];
  /** 课堂互动分（0-100） */
  participationScore: number;
  /** 教学综合分（0-100） */
  teachingScore: number;
}

/** practice_sessions 表轻量行（不含 report_html）。 */
export interface PracticeSessionRow {
  id: string;
  user_id: string;
  display_name: string;
  student_number: string | null;
  org_name: string | null;
  subject_id: string;
  subject_name: string;
  textbook_excerpt: string;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  message_count: number;
  student_message_count: number;
  participating_students: number;
  analysis: PracticeAnalysis | null;
  created_at: string;
}

export interface SubjectStat {
  subjectId: string;
  subjectName: string;
  count: number;
  totalSeconds: number;
  avgTeachingScore: number;
}

export interface PracticeAggregate {
  totalSessions: number;
  totalSeconds: number;
  subjectCount: number;
  subjects: SubjectStat[];
  avgParticipationScore: number;
  avgTeachingScore: number;
  firstPracticeAt: string | null;
  lastPracticeAt: string | null;
}

/** 教师端总览中的单个学生条目。 */
export interface StudentOverview {
  userId: string;
  displayName: string;
  studentNumber: string | null;
  orgName: string | null;
  aggregate: PracticeAggregate;
  /** 最新一次练习的分析（优缺点以最近表现为准）。 */
  latestAnalysis: PracticeAnalysis | null;
  latestSubjectName: string | null;
  sessions: PracticeSessionRow[];
}

/** practice-ui.tsx AnalysisList 组件的 props。 */
export interface AnalysisListProps {
  analysis: PracticeAnalysis | null;
  dense?: boolean;
}

/** practice-ui.tsx SubjectBars 组件使用的学科统计子集。 */
export interface SubjectStatLike {
  subjectId: string;
  subjectName: string;
  count: number;
  totalSeconds: number;
}
