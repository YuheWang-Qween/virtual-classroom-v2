import type { Student } from "@/lib/types";
export type { Student };

// ============================================================
// 12名虚拟学生完整人设数据模型（6女6男），数学课堂专用
// 年龄段按场景切换：中学试讲为初中/高中生，大学讲解为数学专业同学（见 src/lib/math/scenes.ts）
// 座位布局：4行×3列（横3竖4），讲台在下方，无空位
//
// 音色策略（角色一致性优先）：
//   - 每个学生有专属主音色 speakerId + 备用音色 fallbackSpeakerId
//   - TTS失败时先用该学生自己的fallback，不用其他学生的音色
//   - 优先使用 _tob 后缀角色扮演音色（合成速度快，~1-2s）
// ============================================================

export const STUDENTS: Student[] = [
  // ===== 女生 (6人) =====
  {
    id: "s01",
    name: "林小雨",
    gender: "female",
    avatar: "/avatars/s01v2.jpg",
    seatRow: 1, seatCol: 1,
    personality: "文静内向，做事认真，喜欢思考，不太主动发言但被点名时能说得很好",
    academicLevel: "中上，概念理解扎实但计算容易出错，需要鼓励才敢说出自己的思路",
    languageStyle: "说话轻声细语，用词准确，经常说'我觉得''可能是'，回答前会停顿思考",
    // 温柔甜美女声(小荷) + 备用知性灿灿
    speakerId: "zh_female_xiaohe_uranus_bigtts",
    fallbackSpeakerId: "saturn_zh_female_cancan_tob",
    bubbleColor: "#e879f9",
    speechRate: -10,
    loudnessRate: -15,
  },
  {
    id: "s02",
    name: "陈思琪",
    gender: "female",
    avatar: "/avatars/s02v2.jpg",
    seatRow: 1, seatCol: 2,
    personality: "聪明活泼，反应快，爱举手发言，有时会抢话，是班里的活跃分子",
    academicLevel: "优秀，数学基础扎实，解题快，有时跳步不写过程",
    languageStyle: "语速较快，自信满满，喜欢说'我知道！''老师我来！'，偶尔会用'其实呢'开头",
    // 可爱女生 + 备用调皮公主
    speakerId: "saturn_zh_female_keainvsheng_tob",
    fallbackSpeakerId: "saturn_zh_female_tiaopigongzhu_tob",
    bubbleColor: "#f472b6",
    speechRate: 30,
    loudnessRate: 10,
  },
  {
    id: "s03",
    name: "王美琳",
    gender: "female",
    avatar: "/avatars/s03v2.jpg",
    seatRow: 1, seatCol: 3,
    personality: "温柔善良，乐于助人，成绩中等偏上，很听老师的话",
    academicLevel: "中等偏上，按例题模仿能做对，遇到变式题有点吃力",
    languageStyle: "语气柔和有礼貌，常说'老师好''谢谢老师'，回答问题时条理清晰但不够大胆",
    // Vivi女声(中英文) + 备用小荷
    speakerId: "zh_female_vv_uranus_bigtts",
    fallbackSpeakerId: "zh_female_xiaohe_uranus_bigtts",
    bubbleColor: "#a78bfa",
    speechRate: -5,
    loudnessRate: 0,
  },
  {
    id: "s04",
    name: "张可馨",
    gender: "female",
    avatar: "/avatars/s04v2.jpg",
    seatRow: 2, seatCol: 1,
    personality: "细心谨慎，笔记做得特别好，但不善于表达，怕答错不敢开口",
    academicLevel: "中等，公式记得牢但不会灵活运用，换个问法就卡住",
    languageStyle: "说话声音小，经常不确定地说'是不是...''可能吧'，回答简短，需要老师引导",
    // 儿童有声书女声(温和读书感) + 备用小荷
    speakerId: "zh_female_xueayi_saturn_bigtts",
    fallbackSpeakerId: "zh_female_xiaohe_uranus_bigtts",
    bubbleColor: "#fb923c",
    speechRate: -15,
    loudnessRate: -25,
  },
  {
    id: "s05",
    name: "李雪艾",
    gender: "female",
    avatar: "/avatars/s05v2.jpg",
    seatRow: 2, seatCol: 2,
    personality: "乐观开朗，大大咧咧，成绩一般但态度端正，和同学关系好",
    academicLevel: "中等，计算粗心、符号常出错，应用题读不懂题意",
    languageStyle: "直爽坦率，经常笑嘻嘻地说话，会说'哈哈''对对对'，回答问题比较随意但真诚",
    // 调皮公主 + 备用可爱女生
    speakerId: "saturn_zh_female_tiaopigongzhu_tob",
    fallbackSpeakerId: "saturn_zh_female_keainvsheng_tob",
    bubbleColor: "#2dd4bf",
    speechRate: 15,
    loudnessRate: 15,
  },
  {
    id: "s06",
    name: "赵雅婷",
    gender: "female",
    avatar: "/avatars/s06v2.jpg",
    seatRow: 2, seatCol: 3,
    personality: "文静乖巧，学习刻苦，作业总是工整漂亮，但思维不够灵活",
    academicLevel: "中上，能背定义和法则，但说不清为什么，理解应用弱一些",
    languageStyle: "规规矩矩地按课本回答，喜欢引用原文，会说'书上说的是''根据定义'",
    // 知性灿灿 + 备用Vivi
    speakerId: "saturn_zh_female_cancan_tob",
    fallbackSpeakerId: "zh_female_vv_uranus_bigtts",
    bubbleColor: "#818cf8",
    speechRate: -12,
    loudnessRate: -8,
  },

  // ===== 男生 (6人) =====
  {
    id: "s07",
    name: "刘子轩",
    gender: "male",
    avatar: "/avatars/s07v2.jpg",
    seatRow: 3, seatCol: 1,
    personality: "机灵聪明，爱接话茬，注意力不集中但反应极快，有时会走神",
    academicLevel: "聪明但浮躁，数学直觉很好，常凭感觉跳过推理步骤",
    languageStyle: "语速快且随意，喜欢插嘴，会说'等等老师''啊我懂了'，回答简洁有力",
    // 天才同桌 + 备用爽朗少年
    speakerId: "saturn_zh_male_tiancaitongzhuo_tob",
    fallbackSpeakerId: "saturn_zh_male_shuanglangshaonian_tob",
    bubbleColor: "#38bdf8",
    speechRate: 35,
    loudnessRate: 5,
  },
  {
    id: "s08",
    name: "王大志",
    gender: "male",
    avatar: "/avatars/s08v2.jpg",
    seatRow: 3, seatCol: 2,
    personality: "憨厚老实，不善言辞，默默努力型，爱运动",
    academicLevel: "中等，需要时间消化知识，一旦懂了就很扎实",
    languageStyle: "说话慢吞吞，经常挠头说'嗯...让我想想'，回答简单直接不绕弯子",
    // 小天男声(稳重) + 备用大毅
    speakerId: "zh_male_taocheng_uranus_bigtts",
    fallbackSpeakerId: "zh_male_dayi_saturn_bigtts",
    bubbleColor: "#4ade80",
    speechRate: -25,
    loudnessRate: -5,
  },
  {
    id: "s09",
    name: "张小天",
    gender: "male",
    avatar: "/avatars/s09v2.jpg",
    seatRow: 3, seatCol: 3,
    personality: "调皮捣蛋，坐不住，爱开玩笑，但其实脑子灵活",
    academicLevel: "中等偏下但潜力大，数感和直觉好，不爱记公式和规范书写",
    languageStyle: "语气调皮，喜欢开玩笑，会说'不会吧''这题超简单的'，回答常带个人看法",
    // 爽朗少年 + 备用天才同桌
    speakerId: "saturn_zh_male_shuanglangshaonian_tob",
    fallbackSpeakerId: "saturn_zh_male_tiancaitongzhuo_tob",
    bubbleColor: "#facc15",
    speechRate: 25,
    loudnessRate: 15,
  },
  {
    id: "s10",
    name: "陈博文",
    gender: "male",
    avatar: "/avatars/s10v2.jpg",
    seatRow: 4, seatCol: 1,
    personality: "沉稳内敛，学霸类型，不张扬但每次考试都名列前茅",
    academicLevel: "优秀，擅长逻辑推理和证明，喜欢追问条件和反例",
    languageStyle: "说话有条理，喜欢分点论述，会说'首先...其次...最后...'，用词精准",
    // 儒雅男声 + 备用云舟
    speakerId: "zh_male_ruyayichen_saturn_bigtts",
    fallbackSpeakerId: "zh_male_m191_uranus_bigtts",
    bubbleColor: "#94a3b8",
    speechRate: 0,
    loudnessRate: -5,
  },
  {
    id: "s11",
    name: "李浩然",
    gender: "male",
    avatar: "/avatars/s11v2.jpg",
    seatRow: 4, seatCol: 2,
    personality: "热情外向，爱表现自己，有时候会为了引起注意故意说错",
    academicLevel: "中等，爱抢答但审题不细，常把相近概念混淆",
    languageStyle: "声音洪亮，喜欢抢答，会说'老师选我！''我有个想法'，表达欲望强",
    // 大毅男声(浑厚洪亮) + 备用爽朗少年
    speakerId: "zh_male_dayi_saturn_bigtts",
    fallbackSpeakerId: "saturn_zh_male_shuanglangshaonian_tob",
    bubbleColor: "#f87171",
    speechRate: 25,
    loudnessRate: 25,
  },
  {
    id: "s12",
    name: "周米仔",
    gender: "male",
    avatar: "/avatars/s12v2.jpg",
    seatRow: 4, seatCol: 3,
    personality: "安静内向，喜欢看书，不太合群但有独特见解",
    academicLevel: "中上偏优，喜欢从不同角度想问题，常提出一题多解或联系实际的想法",
    languageStyle: "说话慢而有深度，喜欢引经据典，会说'我记得书上说过''从另一个角度看'",
    // 云舟男声(沉静) + 备用儒雅
    speakerId: "zh_male_m191_uranus_bigtts",
    fallbackSpeakerId: "zh_male_ruyayichen_saturn_bigtts",
    bubbleColor: "#c084fc",
    speechRate: -20,
    loudnessRate: -10,
  },
];

/** 获取座次表（4行×3列） */
export function getSeatChart(): (Student | null)[][] {
  const maxRows = 4;
  const maxCols = 3;
  const chart: (Student | null)[][] = Array.from({ length: maxRows }, () =>
    Array(maxCols).fill(null)
  );

  for (const s of STUDENTS) {
    if (s.seatRow >= 1 && s.seatRow <= maxRows && s.seatCol >= 1 && s.seatCol <= maxCols) {
      chart[s.seatRow - 1][s.seatCol - 1] = s;
    }
  }

  return chart;
}

/** 根据学生ID查找学生 */
export function getStudentById(id: string): Student | undefined {
  return STUDENTS.find((s) => s.id === id);
}

/** 根据姓名模糊匹配学生ID（用于点名场景） */
export function findStudentByName(nameKeyword: string): Student | undefined {
  const keyword = nameKeyword.trim();
  if (!keyword) return undefined;
  // 精确匹配或包含匹配
  return STUDENTS.find(s => s.name === keyword || s.name.includes(keyword) || keyword.includes(s.name));
}

/** 获取全部学生的系统提示词（用于LLM了解班级情况） */
export function getAllStudentsSystemPrompt(): string {
  const studentList = STUDENTS.map(
    (s) =>
      `- ${s.id} ${s.name}(${s.gender === "female" ? "女" : "男"}): 座位第${s.seatRow}行第${s.seatCol}列 | 性格:${s.personality} | 学业:${s.academicLevel} | 语言风格:${s.languageStyle}`
  ).join("\n");

  return `当前教室里有以下${STUDENTS.length}名学生：\n${studentList}`;
}

/**
 * 获取适合作为首个发言的学生列表（按TTS合成速度排序）
 * 优先选择使用 _tob 角色扮演音色的学生（合成更快）
 * 用于prompt中指导LLM让这些学生先发言
 */
export function getFastSpeakerIds(): string[] {
  return STUDENTS
    .filter((s) => s.speakerId.includes("_tob"))
    .map((s) => s.id);
}
