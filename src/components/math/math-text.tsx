"use client";

// ============================================================
// 数学文本渲染：普通文字中夹带 \( ... \) / \[ ... \] / $...$ 公式，用 KaTeX 渲染
// ============================================================

import { useMemo } from "react";
import katex from "katex";
import { sanitizeLatex } from "@/lib/math/latex";

type Segment = { kind: "text"; value: string } | { kind: "math"; value: string; display: boolean };

const MATH_PATTERN = /\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;

export function splitMath(input: string): Segment[] {
  const segments: Segment[] = [];
  let last = 0;
  for (const match of input.matchAll(MATH_PATTERN)) {
    const index = match.index ?? 0;
    if (index > last) segments.push({ kind: "text", value: input.slice(last, index) });
    const display = match[1] !== undefined || match[3] !== undefined;
    const value = match[1] ?? match[2] ?? match[3] ?? match[4] ?? "";
    segments.push({ kind: "math", value, display });
    last = index + match[0].length;
  }
  if (last < input.length) segments.push({ kind: "text", value: input.slice(last) });
  return segments;
}

export function renderLatex(latex: string, display: boolean): string {
  return katex.renderToString(sanitizeLatex(latex), {
    displayMode: display,
    throwOnError: false,
    strict: "ignore",
    output: "html",
  });
}

/** 单个公式 */
export function MathFormula({ latex, display = false, className }: { latex: string; display?: boolean; className?: string }) {
  const html = useMemo(() => renderLatex(latex, display), [latex, display]);
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 文字 + 行内公式混排 */
export function MathText({ text, className }: { text: string; className?: string }) {
  const segments = useMemo(() => splitMath(text), [text]);
  return (
    <span className={className} style={{ whiteSpace: "pre-wrap" }}>
      {segments.map((seg, i) =>
        seg.kind === "text" ? (
          <span key={i}>{seg.value}</span>
        ) : (
          <MathFormula key={i} latex={seg.value} display={seg.display} />
        ),
      )}
    </span>
  );
}
