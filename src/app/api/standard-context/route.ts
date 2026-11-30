import { NextResponse, type NextRequest } from "next/server";

import { requireSession } from "@/lib/require-session";
import { buildStandardContext } from "@/lib/math/standards";
import type { LessonContext } from "@/lib/math/types";

export const runtime = "nodejs";

/**
 * POST /api/standard-context
 * 返回当前课时对应的课标原文摘录（领域/主题内容要求、学业要求、教学提示、核心素养等）。
 * 大学场景或未匹配到课标时返回 null。
 */
export async function POST(request: NextRequest) {
  const unauthorized = await requireSession(request);
  if (unauthorized) {
    return unauthorized;
  }

  let body: { lesson?: LessonContext };
  try {
    body = (await request.json()) as { lesson?: LessonContext };
  } catch {
    return NextResponse.json({ error: "请求格式不正确" }, { status: 400 });
  }

  const lesson = body.lesson;
  if (!lesson || typeof lesson !== "object") {
    return NextResponse.json({ error: "缺少课时上下文" }, { status: 400 });
  }

  const text = buildStandardContext(lesson, "plan");
  if (!text) {
    return NextResponse.json({ title: null, text: null });
  }

  // 文本形如 "## 课标依据：xxx\n..."，首行作为标题
  const [firstLine, ...rest] = text.split("\n");
  const title = firstLine.replace(/^#+\s*/, "").trim();
  const bodyText = rest.join("\n").trim();

  return NextResponse.json({ title, text: bodyText });
}
