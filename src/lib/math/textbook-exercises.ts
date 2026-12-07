import { readFile } from "node:fs/promises";
import path from "node:path";
import transcriptions from "../../../content/question-bank/reviewed/text.json";
import { findCollegeTextbook } from "@/lib/math/college-catalog";
import { findVolume } from "@/lib/math/curriculum";
import { normalizeExtractedTextbookExerciseText } from "@/lib/math/textbook-exercise-text";
import type { SceneId, TextbookExercise } from "@/lib/math/types";

const QUESTION_BANK_DIR = path.join(process.cwd(), "content", "question-bank");
const reviewedText: Readonly<Partial<Record<string, string>>> = transcriptions;

export function getTextbookExerciseCatalog(volumeId: string): { scene: SceneId; chapters: string[][] } | null {
  const volume = findVolume(volumeId);
  if (volume) return { scene: "middle", chapters: volume.units.map((unit) => unit.lessons.map((lesson) => lesson.id)) };
  const book = findCollegeTextbook(volumeId);
  if (book) return { scene: "college", chapters: book.chapters.map((chapter) => chapter.sections.map((section) => section.id)) };
  return null;
}

async function readOptionalFile(filePath: string): Promise<Buffer | null> {
  try {
    return await readFile(filePath);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

export async function readTextbookExercises(volumeId: string): Promise<TextbookExercise[] | null> {
  if (!getTextbookExerciseCatalog(volumeId)) return null;
  const data = await readOptionalFile(path.join(QUESTION_BANK_DIR, `${volumeId}.json`));
  if (!data) return null;
  const questions = JSON.parse(data.toString("utf8")) as TextbookExercise[];
  return questions.map((question) => {
    const text = reviewedText[question.id]?.trim() ?? normalizeExtractedTextbookExerciseText(question.text ?? "");
    return { ...question, text: text === "题面请看教材原图。" ? "" : text };
  });
}

export async function readTextbookExercise(volumeId: string, questionId: string): Promise<TextbookExercise | null> {
  if (!questionId.startsWith(`${volumeId}-`) || !/^\d{4}$/.test(questionId.slice(volumeId.length + 1))) return null;
  const questions = await readTextbookExercises(volumeId);
  return questions?.find((question) => question.id === questionId) ?? null;
}

export async function readTextbookExerciseImage(volumeId: string, questionId: string): Promise<Buffer | null> {
  const question = await readTextbookExercise(volumeId, questionId);
  if (!question) return null;
  return readOptionalFile(path.join(QUESTION_BANK_DIR, "img", volumeId, `${question.id}.webp`));
}
