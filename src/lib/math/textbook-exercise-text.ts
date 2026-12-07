import type { TextbookExercise } from "@/lib/math/types";

export const MISSING_EXERCISE_TEXT = "这道题的文字题面尚未整理，暂不能发题。";

const PDF_GLYPH_REPLACEMENTS: Readonly<Record<string, string>> = {
  "\uE011": "-",
  "\uE01B": "⊂",
  "\uE020": "⊆",
  "\uE02F": "∀",
  "\uE039": "⇔",
  "\uE054": "°F",
  "\uE055": "∃",
  "\uE05B": "∉",
  "\uE061": "⊄",
  "\uE064": "∅",
  "\uE07E": "∅",
  "\uE0B4": "平行四边形",
  "\uE5C6": "",
};

const PDF_GLYPH = new RegExp(`[${Object.keys(PDF_GLYPH_REPLACEMENTS).join("")}]`, "gu");
const FORMULA = /\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|\$[^$\n]+?\$/gu;
const SUBQUESTION = /^(?:[（(]\s*(?:\d{1,2}|[一二三四五六七八九十]+|[A-D])[）)]|[①-⑳]|[A-D][.、])/u;
const HAN = /\p{Script=Han}/u;

function reflowProse(text: string): string {
  const paragraphs: string[] = [];
  const table = /表格|下表|表中|填表|记录如下/u.test(text);
  for (const rawLine of text.split(/\r\n?|\n/u)) {
    const line = rawLine.trim();
    if (!line || /^[（(]第\s*\d+\s*题[）)]$/u.test(line)) continue;
    const previous = paragraphs.at(-1) ?? "";
    const wrapped = HAN.test(previous) && HAN.test(line) && !SUBQUESTION.test(line)
      && !/[.。?？!！;；:：]$/u.test(previous) && !/[\t]| {2}/u.test(previous + line)
      && !/(?:^|\s)[+-]?\d+(?:\.\d+)?\s+[+-]?\d/u.test(previous + " " + line)
      && (!table || (previous.length >= 12 && /[，,？?]/u.test(previous) && !/[:：]/u.test(line)));
    if (wrapped) paragraphs[paragraphs.length - 1] += line;
    else paragraphs.push(line);
  }
  return paragraphs.join("\n");
}

function formatPunctuation(text: string): string {
  let depth = 0;
  return text.replace(/[()[\]{}（），,.:;?!]/gu, (mark: string, offset: number) => {
    const before = text[offset - 1] ?? "";
    const after = text[offset + 1] ?? "";
    if ("([{（".includes(mark)) depth++;
    if (")]}）".includes(mark)) depth = Math.max(0, depth - 1);
    if (mark === "," && (!depth || HAN.test(before + after))) return "，";
    if (mark === "." && before !== "." && after !== "." && !/\d/u.test(after)
      && (!after || after === "\n" || HAN.test(before + after))) return "。";
    if (mark === ":" && (HAN.test(before + after) || !after || after === "\n")) return "：";
    if (mark === ";" && !depth) return "；";
    if (mark === "?") return "？";
    if (mark === "!" && HAN.test(before)) return "！";
    return mark;
  });
}

export function normalizeExtractedTextbookExerciseText(text: string): string {
  const formulas: string[] = [];
  let marker = "\u0000";
  while (text.includes(marker)) marker += "\u0000";
  const masked = text.replace(FORMULA, (formula) => `${marker}${formulas.push(formula) - 1}${marker}`);
  const decoded = masked
    .replace(/([A-Z]{2})→\s*\uE5C6/gu, (_, name: string) => `\\(\\overrightarrow{${name}}\\)`)
    .replace(PDF_GLYPH, (glyph) => PDF_GLYPH_REPLACEMENTS[glyph])
    .replace(/(\d)(?=(?:ｋｍ|ｃｍ|ｍｍ|ｋｇ|ｍｇ|ｍｉｎ|ｍ|ｇ|ｓ|ｈ|Ｌ)(?![ａ-ｚＡ-Ｚ]))/gu, "$1 ")
    .replace(/[０-９Ａ-Ｚａ-ｚ％＋－／＝＜＞｛｝［］｜]/gu, (character) => String.fromCharCode(character.charCodeAt(0) - 0xFEE0));
  const formatted = formatPunctuation(reflowProse(decoded))
    .replace(/([；。？！])\s*(?=[(（]\d{1,2}[)）])/gu, "$1\n")
    .replace(/[ \t]*([，。；：？！、])[ \t]*/gu, "$1");
  return formatted.replace(new RegExp(`${marker}(\\d+)${marker}`, "gu"), (_, index: string) => formulas[Number(index)]);
}

export function textbookExerciseLabel(question: TextbookExercise): string {
  return `${question.kind}${question.setNo ? ` ${question.setNo}` : ""} · 第 ${question.num} 题`;
}

export function formatTextbookExercise(question: TextbookExercise): string {
  return `${textbookExerciseLabel(question)}\n${question.text}`;
}
