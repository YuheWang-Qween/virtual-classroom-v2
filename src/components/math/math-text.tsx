"use client";

// ============================================================
// 数学文本渲染：普通文字中夹带 \( ... \) / \[ ... \] / $...$ 公式，用 KaTeX 渲染
// ============================================================

import { useMemo } from "react";
import katex from "katex";
import { sanitizeLatex } from "@/lib/math/latex";

export interface FormulaSegment {
  kind: "math";
  value: string;
  display: boolean;
  start: number;
  end: number;
}

type Segment = { kind: "text"; value: string } | FormulaSegment;

// Consume an unmatched $$ opener through the end of the draft as plain text.
// While typing, its second $ must never become a new inline opener.
const MATH_PATTERN = /\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$\$([\s\S]*?)(\$\$|$)|\$([^$\n]+?)\$/g;

export function splitMath(input: string): Segment[] {
  const segments: Segment[] = [];
  let last = 0;
  for (const match of input.matchAll(MATH_PATTERN)) {
    if (match[3] !== undefined && (!match[3] || !match[4])) continue;
    const index = match.index ?? 0;
    if (index > last) segments.push({ kind: "text", value: input.slice(last, index) });
    const display = match[1] !== undefined || match[3] !== undefined;
    const value = match[1] ?? match[2] ?? match[3] ?? match[5] ?? "";
    last = index + match[0].length;
    segments.push({ kind: "math", value, display, start: index, end: last });
  }
  if (last < input.length) segments.push({ kind: "text", value: input.slice(last) });
  return segments;
}

export function renderLatex(latex: string, display: boolean, throwOnError = false): string {
  return katex.renderToString(sanitizeLatex(latex), {
    displayMode: display,
    throwOnError,
    strict: "ignore",
    output: "htmlAndMathml",
  });
}

/** 单个公式 */
export function MathFormula({ latex, display = false, className }: { latex: string; display?: boolean; className?: string }) {
  const html = useMemo(() => renderLatex(latex, display), [latex, display]);
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 文字 + 行内公式混排 */
export function MathText({ text, className, onEditFormula }: {
  text: string;
  className?: string;
  onEditFormula?: (formula: FormulaSegment) => void;
}) {
  const segments = useMemo(() => splitMath(text), [text]);
  return (
    <span className={className} style={{ whiteSpace: "pre-wrap" }}>
      {segments.map((seg, i) =>
        seg.kind === "text" ? (
          <span key={i}>{seg.value}</span>
        ) : onEditFormula ? (
          <button key={i} type="button" title="编辑这条公式" aria-label={`编辑公式 ${seg.value}`}
            className={`rounded-sm text-inherit hover:outline hover:outline-1 focus-visible:outline-2 ${seg.display ? "block w-full" : "inline-block align-baseline"}`}
            onClick={() => onEditFormula(seg)}>
            <MathFormula latex={seg.value} display={seg.display} />
          </button>
        ) : (
          <MathFormula key={i} latex={seg.value} display={seg.display} />
        ),
      )}
    </span>
  );
}
