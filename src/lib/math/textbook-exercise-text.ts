import type { TextbookExercise } from "@/lib/math/types";

export const MISSING_EXERCISE_TEXT = "这道题的文字题面尚未整理，暂不能发题。";

export function textbookExerciseLabel(question: TextbookExercise): string {
  return `${question.kind}${question.setNo ? ` ${question.setNo}` : ""} · 第 ${question.num} 题`;
}

export function formatTextbookExercise(question: TextbookExercise): string {
  return `${textbookExerciseLabel(question)}\n${question.text}`;
}
