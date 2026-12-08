// ============================================================
// 大学数学专业课内置教材目录，可按教材小节、建议知识点或整节试讲。
// 标 optional 的节为教材中带 * 的选学内容。
// ============================================================

import type { LessonContext } from "@/lib/math/types";

export interface CollegeSection {
  id: string;
  /** 如「§2.1」 */
  no: string;
  title: string;
  /** 教材标 * 的选学节 */
  optional?: boolean;
  /** 小节标题，如「2.1.1 变量分离方程」 */
  subsections: string[];
  suggestedTopics?: string[];
}

export interface CollegeChapter {
  id: string;
  title: string;
  sections: CollegeSection[];
}

export interface CollegeTextbook {
  id: string;
  title: string;
  /** 展示用：作者、版次、出版社 */
  label: string;
  chapters: CollegeChapter[];
}

type RawSection = [no: string, title: string, points: string[] | { suggestedTopics: string[] }, optional?: boolean];

function buildTextbook(id: string, title: string, label: string, chapters: Array<[string, RawSection[]]>): CollegeTextbook {
  return {
    id,
    title,
    label,
    chapters: chapters.map(([chapterTitle, sections], ci) => ({
      id: `${id}-c${ci + 1}`,
      title: chapterTitle,
      sections: sections.map(([no, sectionTitle, points, optional], si) => ({
        id: `${id}-c${ci + 1}-s${si + 1}`,
        no,
        title: sectionTitle,
        optional: optional ?? false,
        subsections: Array.isArray(points) ? points : [],
        suggestedTopics: Array.isArray(points) ? undefined : points.suggestedTopics,
      })),
    })),
  };
}

// 王高雄等编，朱思铭、周之铭、李艳会修订《常微分方程》（第四版），高等教育出版社，2020（ISBN 978-7-04-051465-0）
// 依据教材目录（扫描版 PDF）逐条录入；附录、索引未收录。
const ODE_4TH = buildTextbook(
  "ode4",
  "常微分方程（第四版）",
  "王高雄等编《常微分方程》第四版 · 高等教育出版社 2020",
  [
    ["第一章 绪论", [
      ["§1.1", "常微分方程模型", { suggestedTopics: ["用基尔霍夫定律建立电路方程", "单摆运动方程与小角度近似", "人口增长模型与环境容量"] }],
      ["§1.2", "常微分方程基本概念和学习常微分方程的重要性", ["1.2.1 常微分方程基本概念", "1.2.2 学习常微分方程的重要性"]],
    ]],
    ["第二章 一阶微分方程的初等解法", [
      ["§2.1", "变量分离方程与变量变换", ["2.1.1 变量分离方程", "2.1.2 可化为变量分离方程的类型", "2.1.3 应用举例"]],
      ["§2.2", "线性微分方程与常数变易法", { suggestedTopics: ["一阶齐次线性方程的通解", "用常数变易法求非齐次方程的通解", "用变量代换解伯努利方程"] }],
      ["§2.3", "恰当微分方程与积分因子", ["2.3.1 恰当微分方程", "2.3.2 积分因子"]],
      ["§2.4", "一阶隐式微分方程与参数表示", ["2.4.1 可以解出 y（或 x）的方程", "2.4.2 不显含 y（或 x）的方程"]],
    ]],
    ["第三章 一阶微分方程的解的存在定理", [
      ["§3.1", "解的存在唯一性定理与逐步逼近法", ["3.1.1 存在唯一性定理", "3.1.2 近似计算和误差估计"]],
      ["§3.2", "解的延拓和解对初值的连续性与可微性", ["3.2.1 解的延拓", "3.2.2 解对初值的连续性与可微性"]],
      ["§3.3", "奇解", ["3.3.1 包络和奇解", "3.3.2 克莱罗微分方程"], true],
      ["§3.4", "数值解", ["3.4.1 欧拉方法", "3.4.2 龙格-库塔方法"], true],
    ]],
    ["第四章 高阶微分方程", [
      ["§4.1", "线性微分方程的一般理论", ["4.1.1 齐次线性微分方程的解的性质与结构", "4.1.2 非齐次线性微分方程与常数变易法"]],
      ["§4.2", "常系数线性微分方程的解法", ["4.2.1 常系数齐次线性微分方程", "4.2.2 非齐次线性微分方程与比较系数法", "4.2.3 质点振动"]],
      ["§4.3", "高阶微分方程的降阶和幂级数解法", ["4.3.1 可降阶的一些方程类型", "4.3.2 二阶线性微分方程的幂级数解法", "*4.3.3 第二宇宙速度的计算"]],
    ]],
    ["第五章 线性微分方程组", [
      ["§5.1", "线性微分方程组的一般理论", ["5.1.1 齐次线性微分方程组", "5.1.2 非齐次线性微分方程组"]],
      ["§5.2", "常系数线性微分方程组", ["5.2.1 基解矩阵 exp At", "5.2.2 基解矩阵的计算公式"]],
      ["§5.3", "拉普拉斯变换", ["5.3.1 微分方程的拉普拉斯变换法", "5.3.2 微分方程组的拉普拉斯变换法"]],
    ]],
    ["第六章 非线性微分方程", [
      ["§6.1", "稳定性：李雅普诺夫稳定性与 V 函数", ["6.1.1 李雅普诺夫稳定性", "6.1.2 按线性近似决定稳定性", "6.1.3 V 函数方法（李雅普诺夫第二方法）"]],
      ["§6.2", "定性：奇点、极限环及平面图貌", ["6.2.1 奇点", "6.2.2 极限环", "6.2.3 平面图貌"]],
      ["§6.3", "哈密顿方程、孤立子和混沌", ["6.3.1 哈密顿方程与完全可积性", "6.3.2 孤立子", "6.3.3 洛伦茨方程", "6.3.4 虫口模型和李-约克混沌定理"], true],
    ]],
    ["第七章 一阶线性偏微分方程", [
      ["§7.1", "首次积分和求解常微分方程组", ["7.1.1 基本概念", "7.1.2 一阶线性偏微分方程与常微分方程组的关系", "7.1.3 利用首次积分求解常微分方程组"]],
      ["§7.2", "一阶线性偏微分方程的解法", ["7.2.1 一阶齐次线性偏微分方程", "7.2.2 一阶拟线性偏微分方程"]],
      ["§7.3", "柯西问题", ["7.3.1 一阶线性（拟线性）偏微分方程几何解释", "7.3.2 线性偏微分方程柯西问题"]],
      ["§7.4", "李群分析与对称", ["7.4.1 李变换群", "7.4.2 对称"], true],
    ]],
    ["第八章 边值问题", [
      ["§8.1", "边值问题的可解性和待定系数法", ["8.1.1 边值问题的概念和可解性", "8.1.2 待定系数法"]],
      ["§8.2", "格林函数", { suggestedTopics: ["格林函数的连续性与一阶导数的跳跃", "根据边界条件构造格林函数", "用格林函数表示非齐次边值问题的解"] }],
      ["§8.3", "本征值和本征函数", ["8.3.1 本征值和本征函数", "8.3.2 自伴的本征值问题"]],
    ]],
  ],
);

export const COLLEGE_TEXTBOOKS: CollegeTextbook[] = [ODE_4TH];

export function findCollegeTextbook(id: string): CollegeTextbook | undefined {
  return COLLEGE_TEXTBOOKS.find((t) => t.id === id);
}

export interface CollegeSubdivision {
  enabled: boolean;
  points: Array<{ id: number; text: string }>;
  selectedId: number;
}

export function resolveCollegeLesson(lesson: LessonContext | undefined, subdivision?: CollegeSubdivision): LessonContext | undefined {
  if (!lesson?.teachingPoint || !subdivision?.enabled) return lesson;
  const teachingPoint = subdivision.points.find((point) => point.id === subdivision.selectedId)?.text.trim();
  if (!teachingPoint) return undefined;
  return { ...lesson, parentTeachingPoint: lesson.teachingPoint, teachingPoint, title: teachingPoint };
}

export function getCollegeLessonOptions(book: CollegeTextbook, chapter: CollegeChapter, section: CollegeSection): Array<{
  id: string;
  label: string;
  lesson: LessonContext;
}> {
  const sectionTitle = `${section.no} ${section.title}`;
  const base: LessonContext = {
    scene: "college",
    collegeEntry: "catalog",
    volumeId: book.id,
    lessonId: section.id,
    volumeLabel: book.label,
    unitTitle: chapter.title,
    lessonTitle: sectionTitle,
    isOptionalSection: section.optional,
    title: sectionTitle,
  };
  const points = section.suggestedTopics ?? section.subsections;
  return [
    ...points.map((point, index) => ({
      id: `${section.id}-p${index + 1}`,
      label: point,
      lesson: { ...base, teachingPoint: point, title: point },
    })),
    { id: section.id, label: "讲整节", lesson: { ...base, sectionOutline: section.subsections } },
  ];
}
