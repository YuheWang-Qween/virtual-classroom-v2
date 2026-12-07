// 共享类型定义，避免循环依赖
import type { Subject } from "@/lib/subjects";
import type {
  BoardEntry,
  LessonBlueprint,
  LessonContext,
  MentorAlert,
  RaisedHand,
  SentExercise,
} from "@/lib/math/types";

export interface Student {
  id: string;
  name: string;
  gender: "male" | "female";
  /** 学生形象头像（public/avatars/，按性格生成的3D角色头像） */
  avatar: string;
  seatRow: number;
  seatCol: number;
  personality: string;
  academicLevel: string;
  languageStyle: string;
  speakerId: string;
  /** 备用音色（主音色失败时使用，保持角色一致性） */
  fallbackSpeakerId?: string;
  bubbleColor: string;
  /** TTS语速调节 (-50~+100, 默认0) */
  speechRate: number;
  /** TTS音量调节 (-50~+100, 默认0) */
  loudnessRate: number;
}

/** TTS 状态 */
export type TtsStatus = "idle" | "loading" | "done" | "error";

export interface ClassMessage {
  id: string;
  /** 唯一消息ID (crypto.randomUUID) */
  messageId?: string;
  role: "teacher" | "student";
  content: string;
  studentId?: string;
  studentName?: string;
  bubbleColor?: string;
  timestamp: number;
  // ---- TTS 相关字段（仅 student 消息）----
  ttsStatus?: TtsStatus;
  audioUrl?: string | null;
  hasPlayed?: boolean;
}

export interface AssistantMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: number;
}

export type BlueprintStatus = "idle" | "loading" | "streaming" | "ready" | "error";

export interface ClassSession {
  phase: "select" | "classroom" | "report";
  /** 场景对应的「学科」（中学数学 / 大学数学），沿用原学情记录字段 */
  subject: Subject;
  /** 课程内容描述（由课时上下文生成，用于 prompt 与学情记录） */
  textbook: string;
  messages: ClassMessage[];
  assistantMessages: AssistantMessage[];
  startTime: number;
  reportHtml?: string;
  // ---- 数学课堂 ----
  lesson: LessonContext | null;
  blueprint: LessonBlueprint | null;
  blueprintStatus: BlueprintStatus;
  blueprintError?: string;
  seenBankIds: string[];
  board: BoardEntry[];
  exercises: SentExercise[];
  /** 已发出的备选题 id */
  sentBankIds: string[];
  hands: RaisedHand[];
  alerts: MentorAlert[];
}
