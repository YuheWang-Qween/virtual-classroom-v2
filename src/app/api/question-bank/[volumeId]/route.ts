import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import { getTextbookExerciseCatalog, readTextbookExercises } from "@/lib/math/textbook-exercises";

export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ volumeId: string }> }) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const { volumeId } = await params;
  const catalog = getTextbookExerciseCatalog(volumeId);
  if (!catalog) return Response.json({ error: "未找到该册教材" }, { status: 404 });

  const lessonId = req.nextUrl.searchParams.get("lessonId");
  const chapter = lessonId && catalog.chapters.find((lessons) => lessons.includes(lessonId));
  if (!chapter) return Response.json({ error: "课时不属于所选教材" }, { status: 400 });

  const chapterLessonIds = new Set(chapter);
  const questions = await readTextbookExercises(volumeId);
  return Response.json({
    questions: questions?.filter((question) => question.lessonId && chapterLessonIds.has(question.lessonId)) ?? null,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
