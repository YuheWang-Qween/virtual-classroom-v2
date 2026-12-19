// ============================================================
// 数学课堂场景配置
// 小学 / 中学数学试讲：看师范生如何组织教学、检查学生是否学会
// 大学专业课讲解：看讲授者自己是否理解、能否应对追问
// ============================================================

import type { Subject } from "@/lib/subjects";
import type { LessonContext, SceneId } from "@/lib/math/types";
import { STAGE_LABELS, STANDARD_VERIFIED } from "@/lib/math/curriculum";
import { MATERIAL_CHAR_LIMIT } from "@/lib/math/lesson-materials";

export interface SceneConfig {
  id: SceneId;
  name: string;
  shortName: string;
  description: string;
  focus: string;
  /** 课堂中间画面的背景视频 */
  classroomVideo: string;
  exerciseVideo?: string;
  subject: Subject;
}

export const SCENES: Record<SceneId, SceneConfig> = {
  primary: {
    id: "primary",
    name: "小学数学",
    shortName: "小学数学",
    description: "自选小学数学课题，面向虚拟小学生试讲",
    focus: "练习用图形、实物和生活例子讲清数学概念",
    classroomVideo: "/classroom-primary.mp4",
    exerciseVideo: "/classroom-primary-exercise.mp4",
    subject: {
      id: "math-primary",
      name: "小学数学",
      icon: "🧮",
      iconImage: "/subjects/subject-math.png",
      description: "小学数学自选课题试讲",
      color: "#8f513d",
      teachingStyle: "讲授者是师范生。观察他如何借助实物、图形或生活情境引出数学问题，是否请小学生用自己的话说明想法，并通过练习检查理解。",
    },
  },
  middle: {
    id: "middle",
    name: "中学数学",
    shortName: "中学数学",
    description: "初中 / 高中：按人教版教材选课时，面向虚拟学生试讲一节课",
    focus: "关注你如何组织教学、检查学生是否真的学会",
    classroomVideo: "/classroom-middle-lesson.mp4?v=20261207",
    exerciseVideo: "/classroom-middle-exercise.mp4",
    subject: {
      id: "math-middle",
      name: "中学数学",
      icon: "📐",
      iconImage: "/subjects/subject-math.png",
      description: "按年级、册别、单元、课时选择内容",
      color: "#2563EB",
      teachingStyle: `这是一节中学数学试讲课，讲授者是师范生。
- 关注教学组织：情境引入、概念形成、例题示范、练习巩固、小结
- 关注是否检查学生理解：讲完概念有没有提问，讲完例题有没有安排练习
- 关注育人目标：运算能力、推理能力、模型观念、几何直观等是否有具体教学活动支撑`,
    },
  },
  college: {
    id: "college",
    name: "大学数学",
    shortName: "大学数学",
    description: "从教材选择或自拟一个知识点，向虚拟同学讲清楚",
    focus: "关注你自己是否真正理解、能否应对多角度追问",
    classroomVideo: "/classroom-college.mp4?v=20261218",
    exerciseVideo: "/classroom-college-exercise.mp4?v=20261218",
    subject: {
      id: "math-college",
      name: "大学数学",
      icon: "∫",
      iconImage: "/subjects/subject-math.png",
      description: "数学专业课知识点讲解",
      color: "#7C3AED",
      teachingStyle: `这是一次大学数学专业课讲解练习，讲授者是数学专业学生。
- 关注概念是否讲准确：定义、条件、适用范围、反例
- 关注能否换角度解释，而不是重复原话
- 关注能否处理辨析、改错、应用与开放问题`,
    },
  },
};


/** 课程内容描述（供 prompt 与记录使用） */
export function describeLesson(lesson: LessonContext): string {
  const scope = describeLessonScope(lesson);
  const notes = typeof lesson.notes === "string" ? lesson.notes.trim().slice(0, MATERIAL_CHAR_LIMIT) : "";
  return notes ? `${scope}\n讲授者补充材料：\n${notes}` : scope;
}

export function describeLessonScope(lesson: LessonContext): string {
  if (lesson.scene === "primary") {
    return `场景：小学数学试讲\n讲授者自拟课题：${lesson.topic ?? lesson.title}`;
  }
  if (lesson.scene === "middle") {
    const lines = [
      `场景：中学数学试讲（${lesson.stage ? STAGE_LABELS[lesson.stage] : "中学"}）`,
      `教材：${lesson.volumeLabel ?? "未指定"}${lesson.isLegacyEdition ? "（旧版目录，待替换为新版）" : ""}`,
      `单元：${lesson.unitTitle ?? "未指定"}`,
      `课时：${lesson.lessonTitle ?? lesson.title}`,
      `对照课标${lesson.stage && STANDARD_VERIFIED[lesson.stage] ? "" : "（待核对）"}：${lesson.standard ?? "未指定"}`,
      `讲授者课前写的育人目标：${lesson.goal ?? "（未填写）"}`,
    ];
    return lines.join("\n");
  }
  const lines = ["场景：大学数学专业课讲解"];
  if (lesson.collegeEntry === "topic") {
    lines.push(`讲授者自拟知识点：${lesson.topic ?? lesson.title}`);
  } else {
    lines.push(
      `教材：${lesson.volumeLabel ?? "未指定"}`,
      `章：${lesson.unitTitle ?? "未指定"}`,
      `节：${lesson.lessonTitle ?? lesson.title}${lesson.isOptionalSection ? "（教材标 * 的选学内容）" : ""}`,
    );
    if (lesson.teachingPoint) {
      if (lesson.parentTeachingPoint) lines.push(`所属教材知识点「${lesson.parentTeachingPoint}」`);
      lines.push(`本次只试讲「${lesson.teachingPoint}」。备课、出题、追问和评价都围绕这一知识点。`);
    } else if (lesson.sectionOutline?.length) {
      lines.push(`本节小节（讲解范围以此为准）：${lesson.sectionOutline.join("；")}`);
    }
  }
  return lines.join("\n");
}

/** 虚拟学生身份说明：沿用 12 人的姓名、性格和音色，只切换年龄段与口吻 */
export function getStudentIdentity(lesson: LessonContext): string {
  if (lesson.scene === "college") {
    return `虚拟学生身份：数学专业大学本科生，是讲授者的同学。
- 他们学过高中数学，正在学习本课程，会认真思考，提问有深度
- 说话自然、书面化程度适中，可以使用数学术语和公式
- 人设中的性格、语言风格沿用，学业水平中的强弱项按「大学数学专业学生」的水平理解`;
  }
  const stageName = lesson.scene === "primary" ? "小学生" : lesson.stage === "senior" ? "高中生" : "初中生";
  return `虚拟学生身份：${stageName}，正在听一位实习老师（师范生）试讲本节课。
- 用${stageName}的口吻说话，自然、简短，不说成人化套话
- 人设中的性格、语言风格沿用，学业水平按「${stageName}」理解，学业一般的学生会出现该学段典型错误`;
}

/** 场景专属的互动与提问规则（功能清单第 12、13、19、20、21 项） */
export function getSceneInteractionRules(scene: SceneId): string {
  if (scene === "primary") {
    return `## 小学数学试讲的互动规则
1. 听老师讲解时先认真听，等一个例子讲完再举手问具体的问题。
2. 老师提问或发题时，用本课的图形、算式或生活例子作答，说清楚自己是怎样想的。回应要符合小学生的词汇和知识水平。
3. 老师询问是否理解时，可以用一个具体例子说出困惑，或展示自己的做法请老师检查。`;
  }
  if (scene === "middle") {
    return `## 中学试讲的互动规则（检查师范生是否检查了学生的学习）
1. **概念讲完后的理解检查**：判断讲授者刚刚是否讲完了一个概念（定义/性质/法则）。
   - 若讲授者主动提问 → 学生作答（有人答对、有人答得不完整或有典型错误）。
   - 若讲授者没提问就直接往下讲 → 可以让一个学生举手（kind="confused"或"question"），针对**刚才那个概念**提出具体疑问，例如「老师，为什么 0 既不是正数也不是负数？」。这里检查的是概念有没有讲明白。
2. **例题讲完后的应用检查**：判断讲授者是否刚讲完一道例题。
   - 若讲授者布置了配套练习 → 学生尝试作答（写出关键步骤和结果，允许出错）。
   - 若没有布置练习 → 让一个学生举手（kind="try"），说「老师，能出一道类似的题让我试试吗？」，或提出一个应用问题；同时在 mentor 里提醒讲授者考虑安排练习。不要只重复问定义。
3. 讲授者在连续讲解、还没讲完一个完整概念或例题时，学生不插话（replies 和 hands 都为空）。`;
  }
  return `## 大学讲解的追问规则（检查讲授者自己是否理解）
1. 你们是同学，不是评委：**绝不直接批评**「你讲得不好」「你漏讲了」，而是提出真实的疑问。
2. **只在讲完一个有意义的片段后追问**（一个定义、一个定理及其证明思路、一个例子讲完），不是每句话都问。讲授者还在连续推进时，replies 和 hands 都为空。
3. **递进加深**：先问概念理解，再逐步进入辨析、解法、应用。可参考已发生的追问，避免重复同一类型。
4. 追问类型（轮换使用，重点检验能否迁移）：
   - 概念追问：「按刚才这个定义，如果去掉 XX 条件还成立吗？」
   - 辨析判断：给出一个具体实例，请讲授者判断是否属于该类并说明依据，例如「按刚才这个定义，这道方程也属于这一类吗？判断依据是什么？」
   - 反向改错：学生先展示一个**含错误的解法**（错误要隐蔽、真实），请讲授者判对错、指出错在哪一步
   - 应用 / 开放：结合真实情境或开放问题，例如「这个结论在实际中能用来估算什么？」
5. 追问要能逼讲授者**换一个角度解释**，而不是让他再背一遍原话。`;
}
