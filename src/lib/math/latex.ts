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
