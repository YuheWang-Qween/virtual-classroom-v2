// ============================================================
// 数学虚拟课堂：共享类型
// 讲授者 = 正在练习的真人学生（师范生 / 大学生）；虚拟学生 = AI 扮演的听课学生
// ============================================================

import type { SchoolStage } from "@/lib/math/curriculum";

/** 两种训练场景（功能清单第 1 项）：两者的提问与评价规则互相独立 */
export type SceneId = "middle" | "college";

/** 开课时确定的课时/知识点上下文 */
export interface LessonContext {
  scene: SceneId;
  /** 中学学段 */
  stage?: SchoolStage;
  /** 选自教材时的册别与课时 / 大学节 */
  volumeId?: string;
  lessonId?: string;
  /** 如「人教版（2024）七年级上册」 */
  volumeLabel?: string;
  unitTitle?: string;
  lessonTitle?: string;
  /** 是否为旧版目录（需在反馈中提示） */
  isLegacyEdition?: boolean;
  /** 适用课标 */
  standard?: string;
  /** 大学：讲解入口 */
  collegeEntry?: "catalog" | "topic";
  /** 大学：自行输入的知识点，如「极限」 */
  topic?: string;
  teachingPoint?: string;
  parentTeachingPoint?: string;
  /** 大学：讲整节时使用的教材小节目录 */
  sectionOutline?: string[];
  /** 大学：所选节是否为教材标 * 的选学内容 */
  isOptionalSection?: boolean;
  /** 展示用标题 */
  title: string;
  /** 中学试讲课前育人目标（必填） */
  goal?: string;
  /** 讲授者补充的教材内容/讲稿要点（可选） */
  notes?: string;
}

/** 课时蓝图：开课后由 AI 依据教材与课标拆解 */
export interface LessonBlueprint {
  /** 本课应讲要点（用于覆盖与遗漏反馈） */
  keyPoints: string[];
  /** 学业要求 */
  requirements: string[];
  /** 适合培养的能力 / 核心素养 */
  competencies: string[];
  /** 备选题 */
  exercises: CandidateExercise[];
}

export type ExerciseSource = "bank" | "textbook" | "custom" | "image";

export interface ExercisePrompt {
  text: string;
  purpose?: string;
  textbookQuestionId?: string;
}

export interface CandidateExercise {
  id: string;
  text: string;
  answer?: string;
  keyPoint?: string;
}

export interface TextbookExercise {
  id: string;
  kind: string;
  setNo: string | null;
  tier: string | null;
  num: number;
  page: number;
  lessonId: string | null;
  text: string;
  hasFigure: boolean;
}

/** 已发给虚拟学生的题目 */
export interface SentExercise extends ExercisePrompt {
  id: string;
  source: ExerciseSource;
  answer?: string;
  sentAt: number;
}

/** 板书：一条讲授记录拆成文字段与公式段 */
export type BoardBlock =
  | { type: "text"; text: string }
  | { type: "math"; latex: string };

export interface BoardEntry {
  id: string;
  /** 关联的讲授消息 id */
  messageId: string;
  timestamp: number;
  /** 讲授者原话（ASR / 文字） */
  raw: string;
  /** 整理后的板书段；为空表示仍在整理，先显示原话 */
  blocks: BoardBlock[] | null;
}

/** 虚拟学生举手 / 疑问状态（功能清单第 10 项） */
export type HandKind = "question" | "confused" | "idea" | "try";

export interface RaisedHand {
  studentId: string;
  kind: HandKind;
  /** 被点名后要说出的内容 */
  content: string;
  raisedAt: number;
}

export const HAND_KIND_LABELS: Record<HandKind, string> = {
  question: "想追问",
  confused: "没听懂",
  idea: "有不同想法",
  try: "想试一试",
};

/** 带教导师提醒（功能清单第 9 项）：只提示，不打断 */
export interface MentorAlert {
  id: string;
  kind: "monologue" | "check" | "coverage";
  text: string;
  createdAt: number;
}
