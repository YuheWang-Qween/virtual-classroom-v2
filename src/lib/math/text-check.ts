// ============================================================
// 育人目标 / 选题用意的有效填写校验（功能清单第 5、17 项）
// ⚠️ 校验标准待细化：这里只拦明显的无意义占位，不做语义相关性判断。
// ============================================================

const PLACEHOLDER_PATTERNS: RegExp[] = [
  /^(无|没有|暂无|不知道|不清楚|随便|随意|待定|略|同上|测试|test|todo|xxx|abc|asdf|qwer|哈+|啊+|嗯+|111+|123+)[。.!！]*$/i,
  /^(.)\1+$/, // 同一字符重复
  /^[\d\s\p{P}]+$/u, // 只有数字和标点
  /^[a-z\s]+$/i, // 只有英文字母（随手敲的占位）
];

export interface TextCheckResult {
  ok: boolean;
  message?: string;
}

function checkMeaningfulText(raw: string, minChars: number, what: string): TextCheckResult {
  const text = raw.trim();
  if (!text) return { ok: false, message: `请填写${what}` };
  const compact = text.replace(/\s+/g, "");
  if (PLACEHOLDER_PATTERNS.some((re) => re.test(compact))) {
    return { ok: false, message: `「${text}」看起来是占位内容，请写出具体的${what}` };
  }
  const hanCount = (compact.match(/\p{Script=Han}/gu) ?? []).length;
  if (hanCount < minChars) {
    return { ok: false, message: `${what}写得太简略了，请至少写 ${minChars} 个字，说清楚具体内容` };
  }
  return { ok: true };
}

/** 课前育人目标：「这节课希望学生发展什么能力？」 */
export function checkTeachingGoal(goal: string): TextCheckResult {
  return checkMeaningfulText(goal, 8, "育人目标");
}

/** 逐题选题用意：「为什么在这里出这道题？想培养或检查什么能力？」 */
export function checkExercisePurpose(purpose: string): TextCheckResult {
  return checkMeaningfulText(purpose, 6, "选题用意");
}

/** 育人目标填写参考（只做提示，不替讲授者填写） */
export const GOAL_EXAMPLES = [
  "通过生活中的温度、海拔情境，让学生理解负数的意义，发展数感和抽象能力",
  "在合并同类项的练习中培养运算能力，能说清每一步的依据",
  "借助数轴把数和点对应起来，发展几何直观",
];
