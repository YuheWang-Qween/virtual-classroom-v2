// 共享类型定义，避免循环依赖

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

export interface ClassSession {
  phase: "select" | "classroom" | "report";
  subject: {
    id: string;
    name: string;
    icon: string;
    teachingStyle: string;
    description?: string;
  };
  textbook: string;
  messages: ClassMessage[];
  assistantMessages: AssistantMessage[];
  startTime: number;
  reportHtml?: string;
}
