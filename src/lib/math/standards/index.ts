// ============================================================
// 课标检索：根据所选课时匹配课标领域 / 主题，生成注入提示词的课标依据
// 初中：义务教育数学课程标准（2022年版2025年修订）第四学段
// 高中：普通高中数学课程标准（2017年版2025年修订）必修与选择性必修
// 大学场景无对应课标，返回 null
// ============================================================

import type { LessonContext } from "@/lib/math/types";
import {
  JUNIOR_ACADEMIC_QUALITY,
  JUNIOR_ACTION_VERBS,
  JUNIOR_ASSESSMENT_ADVICE,
  JUNIOR_CORE_COMPETENCIES,
  JUNIOR_DOMAINS,
  JUNIOR_STAGE_GOALS,
  JUNIOR_STANDARD_NOTES,
  JUNIOR_STANDARD_TITLE,
  JUNIOR_TEACHING_ADVICE,
  type StandardDomainId,
} from "@/lib/math/standards/junior-math-2025";
import {
  SENIOR_ACADEMIC_QUALITY,
  SENIOR_ASSESSMENT_ADVICE,
  SENIOR_COMPETENCY_LEVELS,
  SENIOR_CORE_COMPETENCIES,
  SENIOR_TEACHING_ADVICE,
  SENIOR_GOALS,
  SENIOR_STANDARD_TITLE,
  SENIOR_TOPICS,
  type CompetencyLevel,
  type SeniorTopicId,
} from "@/lib/math/standards/senior-math-2025";

/** 核心素养水平划分（附录1）；only 指定时只输出该水平 */
function seniorLevelsText(only?: CompetencyLevel): string {
  return Object.entries(SENIOR_COMPETENCY_LEVELS)
    .map(([name, levels]) =>
      only
        ? `- ${name}（${only}）：${levels[only].replace(/\n/g, " ")}`
        : `#### ${name}\n${(Object.keys(levels) as CompetencyLevel[]).map((lv) => `【${lv}】${levels[lv].replace(/\n/g, " ")}`).join("\n")}`,
    )
    .join("\n");
}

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

/** 高中：人教A版各册章名 → 课标主题（必修 c1–c5，选择性必修 s1–s4） */
const SENIOR_TOPIC_RULES: Array<{ volumes: string[]; keywords: string[]; topic: SeniorTopicId }> = [
  { volumes: ["s1a"], keywords: ["集合", "常用逻辑用语", "一元二次函数", "不等式"], topic: "c1" },
  { volumes: ["s1a"], keywords: ["函数", "指数", "对数", "三角"], topic: "c2" },
  { volumes: ["s1b"], keywords: ["向量", "复数", "立体几何"], topic: "c3" },
  { volumes: ["s1b"], keywords: ["统计", "概率"], topic: "c4" },
  { volumes: ["s2b"], keywords: ["数列", "导数"], topic: "s1" },
  { volumes: ["s2a"], keywords: ["空间向量", "直线", "圆", "圆锥曲线"], topic: "s2" },
  { volumes: ["s2c"], keywords: ["计数", "随机变量", "成对数据", "统计", "概率"], topic: "s3" },
];

export function getSeniorTopicsForLesson(lesson: LessonContext): SeniorTopicId[] {
  if (lesson.scene !== "middle" || lesson.stage !== "senior") return [];
  const text = `${lesson.unitTitle ?? ""} ${lesson.lessonTitle ?? lesson.title}`;
  const hit = SENIOR_TOPIC_RULES.find(
    (r) => (!lesson.volumeId || r.volumes.includes(lesson.volumeId)) && r.keywords.some((kw) => text.includes(kw)),
  );
  const topics: SeniorTopicId[] = hit ? [hit.topic] : [];
  // 「函数的应用」「建模」类课时同时参照数学建模活动与数学探究活动主题
  if (/函数的应用|建模|探究/.test(text)) topics.push(lesson.volumeId?.startsWith("s2") ? "s4" : "c5");
  return topics;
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
  if (lesson.scene === "middle" && lesson.stage === "senior") return buildSeniorContext(lesson, mode);
  return buildJuniorContext(lesson, mode);
}

function buildSeniorContext(lesson: LessonContext, mode: "plan" | "review" | "mentor"): string | null {
  const topicIds = getSeniorTopicsForLesson(lesson);
  if (topicIds.length === 0) return null;
  const topics = topicIds.map((id) => SENIOR_TOPICS[id]);
  const parts: string[] = [
    `## 课标依据：${SENIOR_STANDARD_TITLE}`,
    `本课所属：${topics.map((t) => `${t.course}·${t.title}`).join("、")}。以下为课标原文摘录，判断「本课应讲什么、达到什么要求、培养什么核心素养」时以此为准，不要超出课标要求（标有*的为选学内容）。`,
  ];
  for (const t of topics) {
    if (mode === "plan") {
      parts.push(
        `### ${t.course}·${t.title}·内容要求\n${t.contentRequirements}`,
        `### ${t.course}·${t.title}·教学提示\n${t.teachingTips}`,
        `### ${t.course}·${t.title}·学业要求\n${t.academicRequirements}`,
      );
    } else if (mode === "review") {
      parts.push(`### ${t.course}·${t.title}·学业要求\n${t.academicRequirements}`);
    } else {
      parts.push(`### ${t.course}·${t.title}·内容要求\n${t.contentRequirements}`);
    }
  }
  // 必修课程对应素养水平一（毕业要求），选择性必修对应水平二（高考要求）
  const targetLevel: CompetencyLevel = topics.some((t) => t.course === "选择性必修") ? "水平二" : "水平一";
  if (mode !== "mentor") parts.push(`### 数学学科核心素养\n${SENIOR_CORE_COMPETENCIES}`);
  if (mode === "plan") {
    parts.push(`### 目标要求\n${SENIOR_GOALS}`);
    parts.push(`### 本课对应的核心素养水平（附录1，${targetLevel}）\n设定「能力素养」时以下列${targetLevel}的表现为参照，不要拔高到更高水平。\n${seniorLevelsText(targetLevel)}`);
  }
  if (mode === "review") {
    parts.push(`### 学业质量描述\n${SENIOR_ACADEMIC_QUALITY}`);
    parts.push(`### 数学学科核心素养的水平划分（附录1）\n复盘育人目标时，判断讲授者设计的提问、例题和练习分别指向哪个素养的哪个水平；本课的目标水平为${targetLevel}。\n${seniorLevelsText()}`);
    parts.push(`### 教学建议（课标实施建议）\n评价讲授者的教学设计时参照以下建议。\n${SENIOR_TEACHING_ADVICE}`);
    parts.push(`### 评价建议（课标实施建议）\n${SENIOR_ASSESSMENT_ADVICE}`);
  }
  if (mode === "mentor") parts.push(`### 教学建议（课标实施建议）\n给讲授者提建议时参照以下要求。\n${SENIOR_TEACHING_ADVICE}`);
  return parts.join("\n\n");
}

function buildJuniorContext(lesson: LessonContext, mode: "plan" | "review" | "mentor"): string | null {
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
  if (mode === "plan" || mode === "review") {
    parts.push(
      `### 行为动词的含义（附录2）\n课标用「了解、理解、掌握、运用」等词区分要求程度。${mode === "plan" ? "拆解应讲要点、写学业要求时按原文动词把握深度，不要把「了解」拔高成「掌握」。" : "判断讲授者是否讲到课标要求的深度时，按原文动词对照。"}\n${JUNIOR_ACTION_VERBS}`,
    );
  }
  if (mode === "review") {
    parts.push(`### 教学建议（课标课程实施）\n评价讲授者的教学设计时参照以下建议。\n${JUNIOR_TEACHING_ADVICE}`);
    parts.push(`### 评价建议·教学评价（课标课程实施）\n${JUNIOR_ASSESSMENT_ADVICE}`);
  }
  if (mode === "mentor") parts.push(`### 教学建议（课标课程实施）\n给讲授者提建议时参照以下要求。\n${JUNIOR_TEACHING_ADVICE}`);
  parts.push(`### 说明\n${JUNIOR_STANDARD_NOTES.map((n) => `- ${n}`).join("\n")}`);
  return parts.join("\n\n");
}
