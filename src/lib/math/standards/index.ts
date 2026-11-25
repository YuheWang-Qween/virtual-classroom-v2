// ============================================================
// 课标检索：根据所选课时匹配课标领域，生成注入提示词的课标依据
// 目前只收录初中课标（2022年版2025年修订）；高中与大学场景返回 null
// ============================================================

import type { LessonContext } from "@/lib/math/types";
import {
  JUNIOR_ACADEMIC_QUALITY,
  JUNIOR_CORE_COMPETENCIES,
  JUNIOR_DOMAINS,
  JUNIOR_STAGE_GOALS,
  JUNIOR_STANDARD_NOTES,
  JUNIOR_STANDARD_TITLE,
  type StandardDomainId,
} from "@/lib/math/standards/junior-math-2025";

/** 章 / 课时关键词 → 课标领域（按教材章名匹配，可同时命中多个领域） */
const DOMAIN_KEYWORDS: Record<StandardDomainId, string[]> = {
  algebra: ["有理数", "实数", "代数式", "整式", "方程", "不等式", "函数", "二次根式", "分式", "因式分解", "乘法公式", "幂"],
  geometry: [
    "几何", "直线", "射线", "线段", "角", "相交线", "平行线", "命题", "平移", "坐标", "三角形", "全等", "轴对称",
    "勾股", "四边形", "多边形", "旋转", "圆", "相似", "位似", "锐角三角函数", "直角三角形", "投影", "视图",
  ],
  statistics: ["数据", "统计", "调查", "直方图", "概率", "随机"],
  practice: ["综合与实践"],
};

function matchDomains(text: string): StandardDomainId[] {
  const hits = (Object.keys(DOMAIN_KEYWORDS) as StandardDomainId[]).filter((id) =>
    DOMAIN_KEYWORDS[id].some((kw) => text.includes(kw)),
  );
  // 课标中「锐角三角函数」属于图形与几何（图形的相似），不归入数与代数的「函数」
  return text.includes("锐角三角函数") ? hits.filter((id) => id !== "algebra") : hits;
}

export function getStandardDomainsForLesson(lesson: LessonContext): StandardDomainId[] {
  if (lesson.scene !== "middle" || lesson.stage !== "junior") return [];
  const byUnit = matchDomains(lesson.unitTitle ?? "");
  if (byUnit.length > 0) return byUnit;
  const byLesson = matchDomains(lesson.lessonTitle ?? lesson.title);
  return byLesson.length > 0 ? byLesson : ["algebra", "geometry", "statistics"];
}

function competencyText(brief: boolean): string {
  return JUNIOR_CORE_COMPETENCIES.map((c) =>
    brief ? `- ${c.name}：${c.meaning.split("。")[0]}。` : `- ${c.name}：${c.meaning}`,
  ).join("\n");
}

/**
 * 课标依据（注入提示词）。
 * - plan：课时蓝图——领域内容要求、学业要求、教学提示 + 核心素养
 * - review：下课复盘——核心素养、领域学业要求、第四学段学业质量
 * - mentor：带教导师——领域内容要求 + 核心素养（简版）
 */
export function buildStandardContext(lesson: LessonContext, mode: "plan" | "review" | "mentor"): string | null {
  const domainIds = getStandardDomainsForLesson(lesson);
  if (domainIds.length === 0) return null;
  const domains = domainIds.map((id) => JUNIOR_DOMAINS[id]);
  const parts: string[] = [
    `## 课标依据：${JUNIOR_STANDARD_TITLE}（初中·第四学段 7~9年级）`,
    `本课所属领域：${domains.map((d) => `${d.name}（${d.themes}）`).join("、")}。以下为课标原文摘录，判断「本课应讲什么、达到什么要求、培养什么能力」时以此为准，不要超出课标要求。`,
  ];

  for (const d of domains) {
    if (mode === "plan") {
      parts.push(
        `### ${d.name}·内容要求\n${d.contentRequirements}`,
        `### ${d.name}·学业要求\n${d.academicRequirements}`,
        `### ${d.name}·教学提示\n${d.teachingTips}`,
      );
    } else if (mode === "review") {
      parts.push(`### ${d.name}·学业要求\n${d.academicRequirements}`);
    } else {
      parts.push(`### ${d.name}·内容要求\n${d.contentRequirements}`);
    }
  }

  parts.push(`### 初中阶段核心素养\n${competencyText(mode === "mentor")}`);
  if (mode === "review") parts.push(`### 第四学段学业质量描述\n${JUNIOR_ACADEMIC_QUALITY}`);
  if (mode === "plan") parts.push(`### 第四学段课程目标\n${JUNIOR_STAGE_GOALS}`);
  parts.push(`### 说明\n${JUNIOR_STANDARD_NOTES.map((n) => `- ${n}`).join("\n")}`);
  return parts.join("\n\n");
}
