// ============================================================
// LaTeX 清洗：修正 LLM 高频命令笔误，保证 KaTeX 正常渲染
// 纯函数、无依赖，服务端出口（板书/题面）与前端渲染（math-text）共用
// 只做无歧义的拼写修正，不做结构级改写
// ============================================================

/**
 * 常见笔误映射：
 * - \rac → \frac（LLM 漏写 f，实测最高频，会渲染出红色原文 "rac{k}{x}"）
 * - \frca → \frac（字母换位）
 * - frac{ / sqrt{ / lim_ 漏反斜杠 → 补上（KaTeX 中会被当作多个变量斜体排布）
 */
const COMMAND_FIXES: Array<[RegExp, string]> = [
  [/\\rac(?![a-zA-Z])/g, "\\frac"],
  [/\\frca(?![a-zA-Z])/g, "\\frac"],
  [/(?<![a-zA-Z\\])frac(?=\s*\{)/g, "\\frac"],
  [/(?<![a-zA-Z\\])sqrt(?=\s*\{)/g, "\\sqrt"],
  [/(?<![a-zA-Z\\])lim(?=\s*[_{])/g, "\\lim"],
];

/** 修正 LLM 输出 LaTeX 中的常见命令笔误 */
export function sanitizeLatex(latex: string): string {
  let result = latex;
  for (const [pattern, replacement] of COMMAND_FIXES) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

/** A copied × on its own before the limit arrow can be a misread italic x.
 * Use the fraction's explicit denominator as evidence; keep actual products intact. */
export function repairLimitVariable(latex: string): string {
  return latex.replace(
    /(\\lim\s*(?:\\(?:displaylimits|limits|nolimits)\s*)?_\s*\{\s*)(?:\\times|×)(?=\s*(?:\\(?:to|rightarrow)(?![a-zA-Z])|→)[^{}]*\}\s*\\[dt]?frac\s*\{(?:[^{}]|\{[^{}]*\})*\}\s*\{\s*x\s*\})/g,
    "$1x",
  );
}

// ============================================================
// 口语化转写：把题目 / 回复里的 LaTeX 与数学记号转成 TTS 能自然朗读的中文
// 例：\frac{1}{2} → 二分之一（读作"2分之1"），x^2 → x的平方，\sqrt{3} → 根号3
// 只做无歧义的结构化转写，处理不到的命令直接丢弃（宁可不读，不读出反斜杠）
// ============================================================

/** 一层非嵌套的 \frac{a}{b} → b分之a；循环两轮可覆盖一层嵌套 */
function replaceFrac(input: string): string {
  let result = input;
  for (let round = 0; round < 2; round++) {
    result = result.replace(/\\(?:d)?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_m, a: string, b: string) => `${b}分之${a}`);
  }
  return result;
}

/** 数字幂特例：^2 → 的平方、^3 → 的立方，其余 ^{...} 或 ^x → 的x次方 */
function replacePowers(input: string): string {
  return input
    .replace(/\^\s*\{\s*2\s*\}/g, "的平方")
    .replace(/\^\s*2(?![0-9])/g, "的平方")
    .replace(/\^\s*\{\s*3\s*\}/g, "的立方")
    .replace(/\^\s*3(?![0-9])/g, "的立方")
    .replace(/\^\s*\{([^{}]+)\}/g, "的$1次方")
    .replace(/\^\s*([a-zA-Z])(?![a-zA-Z0-9])/g, "的$1次方");
}

/** 下标 _{...} / _x 直接并进正文（x_1 → x1，够用且不产生怪异读法） */
function replaceSubscripts(input: string): string {
  return input
    .replace(/_\s*\{([^{}]+)\}/g, "$1")
    .replace(/_\s*([a-zA-Z0-9])(?![a-zA-Z0-9])/g, "$1");
}

/** 单符号与常用命令 → 中文读法；命中不了的 \command 丢弃 */
const SPOKEN_SYMBOLS: Array<[RegExp, string]> = [
  [/\\sqrt\s*\[([^\[\]]+)\]\s*\{([^{}]*)\}/g, "$2的$1次方根"],
  [/\\sqrt\s*\{([^{}]*)\}/g, "根号$1"],
  [/\\sqrt\s*([a-zA-Z0-9]+)/g, "根号$1"],
  [/\\left|\\right/g, ""],
  [/\\times/g, "乘以"],
  [/\\cdot/g, "乘"],
  [/\\div/g, "除以"],
  [/\\pm/g, "正负"],
  [/\\mp/g, "负正"],
  [/\\leq|\\le\b/g, "小于等于"],
  [/\\geq|\\ge\b/g, "大于等于"],
  [/\\neq|\\ne\b/g, "不等于"],
  [/\\approx/g, "约等于"],
  [/\\equiv/g, "恒等于"],
  [/\\infty/g, "无穷大"],
  [/\\pi\b/g, "派"],
  [/\\alpha\b/g, "阿尔法"],
  [/\\beta\b/g, "贝塔"],
  [/\\theta\b/g, "西塔"],
  [/\\lambda\b/g, "拉姆达"],
  [/\\mu\b/g, "缪"],
  [/\\omega\b/g, "欧米伽"],
  [/\\cdots|\\ldots|\\dots/g, "等等"],
  [/\\sum/g, "求和"],
  [/\\int/g, "积分"],
  [/\\lim/g, "极限"],
  [/\\log/g, "log"],
  [/\\ln/g, "自然对数"],
  [/\\lg/g, "lg"],
  [/\\sin/g, "sin"],
  [/\\cos/g, "cos"],
  [/\\tan/g, "tan"],
  [/\\prime/g, "撇"],
  [/\\circ/g, "度"],
  [/\\degree/g, "度"],
];

/**
 * LaTeX / 数学记号 → 可朗读中文。
 * 处理顺序：剥定界符 → 分式 → 根式 → 幂 → 下标 → 符号表 → 兜底清残渣
 */
export function toSpokenText(input: string): string {
  if (!input) return input;
  let result = input;
  // 1. 剥公式定界符（内容保留，交给后续步骤转写）
  result = result
    .replace(/\$\$([\s\S]+?)\$\$/g, "$1")
    .replace(/\$([^$\n]+?)\$/g, "$1")
    .replace(/\\\[([\s\S]+?)\\\]/g, "$1")
    .replace(/\\\(([\s\S]+?)\\\)/g, "$1");
  // 2. 结构化命令
  result = replaceFrac(result);
  result = replacePowers(result);
  result = replaceSubscripts(result);
  for (const [pattern, replacement] of SPOKEN_SYMBOLS) {
    result = result.replace(pattern, replacement);
  }
  // 3. 兜底：残留的 \command / 花括号 / 反斜杠全部去掉，避免读出"反斜杠"
  result = result
    .replace(/\\[a-zA-Z]+/g, "")
    .replace(/[{}]/g, "")
    .replace(/\\/g, "");
  // 4. 无定界符的裸记号（用户直接打字的写法）
  result = result
    .replace(/×/g, "乘以")
    .replace(/÷/g, "除以")
    .replace(/≤/g, "小于等于")
    .replace(/≥/g, "大于等于")
    .replace(/≠/g, "不等于")
    .replace(/±/g, "正负")
    .replace(/√/g, "根号");
  // 5. 收紧空白
  result = result.replace(/[ \t]{2,}/g, " ").trim();
  return result;
}
