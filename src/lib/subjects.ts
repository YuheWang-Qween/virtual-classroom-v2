// ============================================================
// 虚拟课堂 - 学科类型：仅数学（中学数学 / 大学数学，见 src/lib/math/scenes.ts）
// ============================================================

export interface Subject {
  id: string;
  name: string;
  icon: string;
  /** 学科插画图标（public/subjects/ 下圆形学科图标） */
  iconImage: string;
  description: string;
  color: string; // 主题色
  // 该学科的教学特点（用于LLM系统提示词）
  teachingStyle: string;
}
