import { EQUATION_GALLERY, loadEquationTools, type EquationStructureGroup } from "ooxml-core/math";
import { repairLimitVariable, sanitizeLatex } from "./latex";

type FormulaKey = readonly [label: string, latex: string];

export interface FormulaGroup {
  label: string;
  keys: readonly FormulaKey[];
  symbols?: boolean;
}

const CASES = "\\begin{cases}⬚ & ⬚\\\\⬚ & ⬚\\end{cases}";

export const QUICK_FORMULA_GROUPS: readonly FormulaGroup[] = [
  {
    label: "常用结构",
    keys: [
      ["分式", "\\frac{⬚}{⬚}"], ["根式", "\\sqrt{⬚}"],
      ["上标", "⬚^{⬚}"], ["下标", "⬚_{⬚}"],
      ["极限", "\\lim_{⬚\\to ⬚}⬚"], ["分式极限", "\\lim_{x\\to 0}\\frac{\\sin(3x)}{x}"],
      ["导数", "\\frac{\\mathrm{d}⬚}{\\mathrm{d}⬚}"], ["定积分", "\\int_{⬚}^{⬚}⬚\\,\\mathrm{d}⬚"],
      ["求和", "\\sum_{⬚}^{⬚}⬚"], ["向量", "\\vec{⬚}"],
      ["矩阵", "\\begin{pmatrix}⬚&⬚\\\\⬚&⬚\\end{pmatrix}"], ["分段函数", CASES],
    ],
  },
  {
    label: "常微分方程",
    keys: [
      ["高阶导数", "\\frac{\\mathrm{d}^{n}y}{\\mathrm{d}x^{n}}"], ["偏导数", "\\frac{\\partial ⬚}{\\partial ⬚}"],
      ["变量可分离方程", "\\frac{\\mathrm{d}y}{\\mathrm{d}x}=g(x)h(y)"], ["一阶线性方程", "y'+p(x)y=q(x)"],
      ["伯努利方程", "y'+p(x)y=q(x)y^{n}"], ["恰当微分方程", "M(x,y)\\,\\mathrm{d}x+N(x,y)\\,\\mathrm{d}y=0"],
      ["初值问题", "\\begin{cases}y'=f(x,y)\\\\y(x_0)=y_0\\end{cases}"],
      ["二阶线性方程", "ay''+by'+cy=f(x)"], ["特征方程", "a\\lambda^{2}+b\\lambda+c=0"],
      ["线性方程组", "\\mathbf{x}'=A(t)\\mathbf{x}+\\mathbf{b}(t)"],
      ["朗斯基行列式", "W=\\begin{vmatrix}y_1&y_2\\\\y_1'&y_2'\\end{vmatrix}"],
      ["边值条件", "y(a)=\\alpha,\\quad y(b)=\\beta"],
    ],
  },
];

const STRUCTURE_LABELS: Record<EquationStructureGroup, string> = {
  fraction: "分式与微分", script: "上下标", radical: "根式", integral: "积分",
  largeOperator: "求和与乘积", bracket: "括号与分段", function: "三角与双曲函数",
  accent: "向量与标记", limitLog: "极限与对数", operator: "关系与运算", matrix: "矩阵与行列式",
};

const GALLERY_LABELS: Record<(typeof EQUATION_GALLERY)[number]["id"], string> = {
  area: "圆的面积", binomial: "二项式定理", expansion: "二项展开", fourier: "傅里叶级数",
  pythagorean: "勾股定理", quadratic: "求根公式", taylor: "泰勒展开",
  trig1: "正弦和差化积", trig2: "余弦和化积",
};

const SYMBOL_LATEX: Record<string, string> = {
  "%": "\\%", "~": "\\sim", "√": "\\sqrt{⬚}", "∛": "\\sqrt[3]{⬚}", "∜": "\\sqrt[4]{⬚}",
  "℃": "{}^{\\circ}\\mathrm{C}", "℉": "{}^{\\circ}\\mathrm{F}", "∆": "\\Delta",
};

// MathLive serializes a few Unicode symbols with names outside KaTeX's command set.
// Save an equivalent expression that the question preview and the students can both read.
const CLASSROOM_COMMANDS: Readonly<Record<string, string>> = {
  doubleprime: "\\prime\\prime", tripleprime: "\\prime\\prime\\prime",
  measeq: "\\mathrel{≝}", eqdef: "\\mathrel{≞}", questeq: "\\overset{?}{=}",
  biconditional: "\\longleftrightarrow", mapsfrom: "\\mathrel{↤}",
  nsubset: "\\not\\subset", nsupset: "\\not\\supset", Colon: "\\mathrel{∷}",
  parallelogram: "\\text{▱}",
};

// MathLive expands \liminf and \limsup as \operatorname*, which already
// responds to the display mode. Inserting a limits modifier on those macros loses their subscript.
const NAMED_LIMITS = new Set(["lim", "min", "max", "inf", "sup", "det", "gcd", "Pr"]);

export function hasFormulaSlots(value: string): boolean {
  return /\\placeholder(?![a-zA-Z])|⬚/.test(value);
}

/** Editable slots in the source view occupy one character, like the visual field's boxes. */
export function formulaSourceText(latex: string): string {
  return latex.replace(/\\placeholder\{\}/g, "⬚");
}

export function classroomFormulaLatex(latex: string): string {
  // KaTeX already applies display limits to these operators and does not parse \displaylimits.
  const source = repairLimitVariable(sanitizeLatex(latex)).replace(/\\\\|\\([a-zA-Z]+)\s*\\displaylimits(?![a-zA-Z])/g, (command, name: string) =>
    NAMED_LIMITS.has(name) ? "\\" + name : command,
  );
  return source.replace(/\\(?:\\|([a-zA-Z]+))/g, (command, name?: string) => {
    const replacement = name && CLASSROOM_COMMANDS[name];
    return typeof replacement === "string" && replacement ? replacement : command;
  });
}

// MathLive stacks named limits by default even in an inline field. Explicit TeX
// display limits give inline and block formulas the same positioning as the student preview.
export function visualFormulaLatex(latex: string): string {
  return repairLimitVariable(latex).replaceAll("⬚", "\\placeholder{}").replace(/\\\\|\\([a-zA-Z]+)(?=\s*[_^])/g, (command, name: string) =>
    NAMED_LIMITS.has(name) ? command + "\\displaylimits" : command,
  );
}

export async function loadFormulaGroups(): Promise<readonly FormulaGroup[]> {
  const { EQUATION_STRUCTURES, EQUATION_SYMBOLS, EQUATION_GALLERY_STRINGS } = await loadEquationTools();
  const labels: Readonly<Record<string, string>> = EQUATION_GALLERY_STRINGS["zh-CN"];
  const structures: FormulaGroup[] = EQUATION_STRUCTURES.map(group => ({
    label: STRUCTURE_LABELS[group.id],
    keys: group.structures.map(item => {
      if (item.id === "cases") return ["分段函数", CASES];
      if (item.id === "linear") return ["斜线分式", "{⬚}/{⬚}"];
      if (item.name === "Integral") return ["不定积分", item.latex];
      if (item.name === "Log") return ["对数函数", item.latex];
      return [labels[item.name] ?? item.name, item.latex];
    }),
  }));
  const symbols: FormulaGroup[] = EQUATION_SYMBOLS.map(group => ({
    label: labels[group.name] ?? group.name,
    symbols: true,
    keys: group.symbols.map(symbol => [symbol, SYMBOL_LATEX[symbol] ?? symbol]),
  }));
  return [
    ...QUICK_FORMULA_GROUPS, ...structures,
    { label: "常用恒等式与展开", keys: EQUATION_GALLERY.map(item => [GALLERY_LABELS[item.id], item.latex]) },
    ...symbols,
  ];
}
