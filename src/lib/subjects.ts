// ============================================================
// 虚拟课堂 - 学科配置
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
  /** 课堂中学生回答使用的语言（默认中文）；"en" = 学生听懂英语并用英文回答 */
  replyLanguage?: "en" | "zh";
}

export const SUBJECTS: Subject[] = [
  {
    id: "chinese",
    name: "语文",
    icon: "📖",
    iconImage: "/subjects/subject-chinese.png",
    description: "识字写字、阅读理解、看图写话",
    color: "#DC2626",
    teachingStyle: `你正在上一堂小学语文课。教学风格：
- 注重引导学生理解和感受文本
- 鼓励学生发表自己的见解和感悟
- 古诗文要讲解背景和意境
- 写作课要启发思路、点评互评
- 可以适当拓展文学常识和文化知识`,
  },
  {
    id: "math",
    name: "数学",
    icon: "📐",
    iconImage: "/subjects/subject-math.png",
    description: "数与运算、图形与几何、统计与概率",
    color: "#2563EB",
    teachingStyle: `你正在上一堂小学数学课。教学风格：
- 从生活情境出发，逐步抽象出数学概念
- 注重解题思路和方法，而非死记公式
- 鼓励多种解法，比较不同方法的好坏
- 图形题要画图分析，重视动手操作
- 错误是学习的好机会，要耐心纠正`,
  },
  {
    id: "english",
    name: "英语",
    icon: "🌍",
    iconImage: "/subjects/subject-english.png",
    description: "听说读写、语法词汇",
    color: "#059669",
    replyLanguage: "en",
    teachingStyle: `你正在上一堂小学英语课。教学风格：
- 创造英语语言环境，鼓励大胆开口说英语
- 词汇教学结合实物、图片和例句
- 句型操练用游戏、歌曲和角色扮演
- 听力和口语要多给练习机会
- 适当介绍英语国家的文化背景`,
  },
  {
    id: "politics",
    name: "道德与法治",
    icon: "⚖️",
    iconImage: "/subjects/subject-politics.png",
    description: "品德养成、规则意识、家国情怀",
    color: "#0891B2",
    teachingStyle: `你正在上一堂小学道德与法治课。教学风格：
- 用贴近校园和家庭生活的故事、案例教学
- 引导学生思考和讨论身边的事情
- 培养规则意识和良好行为习惯
- 情感态度价值观要自然渗透
- 避免说教，多用讨论和情景表演的方式`,
  },
  {
    id: "science",
    name: "科学",
    icon: "🔬",
    iconImage: "/subjects/subject-science.png",
    description: "物质科学、生命科学、地球与宇宙、技术与工程",
    color: "#7C3AED",
    teachingStyle: `你正在上一堂科学课。教学风格：
- 用实验和现象激发好奇心，鼓励学生动手探究
- 引导学生观察、提问、猜想、验证
- 科学概念要联系生活经验，讲清因果关系
- 实验环节要强调安全和规范操作
- 保护学生的奇思妙想，培养科学思维`,
  },
  {
    id: "pe",
    name: "体育与健康",
    icon: "⚽",
    iconImage: "/subjects/subject-pe.png",
    description: "运动技能、体能锻炼、健康知识",
    color: "#EA580C",
    teachingStyle: `你正在上一堂体育与健康课。教学风格：
- 热身、示范、分组练习、放松环节要完整
- 动作要领分解讲解，强调保护与安全
- 关注每个学生的参与度和运动负荷
- 穿插健康知识（如热身意义、运动补水）
- 鼓励互相加油，营造积极的课堂氛围`,
  },
  {
    id: "music",
    name: "音乐",
    icon: "🎵",
    iconImage: "/subjects/subject-music.png",
    description: "歌唱、欣赏、器乐、乐理基础",
    color: "#DB2777",
    teachingStyle: `你正在上一堂音乐课。教学风格：
- 多聆听、多演唱，让学生充分感受音乐
- 乐理知识结合熟悉的歌曲讲解
- 鼓励律动、创编等参与式活动
- 介绍作品背景时讲得生动有趣
- 欣赏不同风格的音乐，培养审美和想象力`,
  },
  {
    id: "art",
    name: "美术",
    icon: "🎨",
    iconImage: "/subjects/subject-art.png",
    description: "绘画、手工、欣赏评述、设计应用",
    color: "#0D9488",
    teachingStyle: `你正在上一堂美术课。教学风格：
- 示范与创作结合，给学生留足动手时间
- 引导观察形状、色彩、构图的美感
- 鼓励个性化表达，不设标准答案
- 作品点评多肯定亮点，给建设性建议
- 适当介绍艺术家和经典作品，开阔眼界`,
  },
];

export function getSubjectById(id: string): Subject | undefined {
  return SUBJECTS.find((s) => s.id === id);
}
