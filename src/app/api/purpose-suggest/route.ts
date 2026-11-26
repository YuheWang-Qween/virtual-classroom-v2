import { NextRequest } from "next/server";
import { requireSession } from "@/lib/require-session";
import { describeLesson } from "@/lib/math/scenes";
import { createLLMClient, invokeText, extractJson, asRecord, asString } from "@/lib/math/llm";
import type { LessonContext } from "@/lib/math/types";

export const runtime = "nodejs";

// ============================================================
// 选题用意 AI 建议（功能清单第 17 项的辅助联动）
// 根据题目内容 + 本课讲授进度，生成「为什么在这里出这道题」的用意草稿
// 只做参考建议，讲授者可点选后继续修改
// ============================================================

function buildPrompt(lesson: LessonContext, exerciseText: string, recent: string[]): string {
  return `你是数学教研员。讲授者刚出了下面这道题，请帮他说清「选题用意」。

要求：
- 一句话 20-60 字，说清这道题检查/培养什么能力、为什么放在当前环节
- 结合本课课时内容与最近讲授进度（若给了），不要复述题面
- 紧扣数学能力关键词（运算能力、推理能力、几何直观、建模、数感、抽象、应用意识等，按题目实际选）
- 语气平实，是讲授者自己的口吻，不要喊口号

## 课程信息
${describeLesson(lesson)}

## 最近讲授进度
${recent.length ? recent.map((t) => `- ${t}`).join("\n") : "（刚进入本环节）"}

## 题目
${exerciseText.slice(0, 500)}

## 输出格式
只输出一个 JSON 对象，不要任何解释或 markdown：
{"suggestion":"选题用意一句话"}`;
}

export async function POST(req: NextRequest) {
  const unauthorized = await requireSession(req);
  if (unauthorized) return unauthorized;

  const body = (await req.json()) as {
    lesson?: LessonContext;
    exerciseText?: string;
    recent?: unknown;
  };
  const lesson = body.lesson;
  const exerciseText = (body.exerciseText || "").trim();
  if (!lesson || (lesson.scene !== "middle" && lesson.scene !== "college") || !lesson.title) {
    return Response.json({ error: "缺少课时信息" }, { status: 400 });
  }
  if (exerciseText.length < 4) {
    return Response.json({ error: "请先输入题目内容" }, { status: 400 });
  }
  const recent = Array.isArray(body.recent)
    ? body.recent.filter((t): t is string => typeof t === "string").slice(-5)
    : [];

  try {
    const { client } = createLLMClient(req);
    // 失败或解析不出时重试一次
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await invokeText(
        client,
        [
          { role: "system", content: buildPrompt(lesson, exerciseText, recent) },
          { role: "user", content: "请给出这道题的选题用意 JSON" },
        ],
        0.4,
      );
      const data = asRecord(extractJson(raw));
      const suggestion = asString(data.suggestion, 120);
      if (suggestion) return Response.json({ suggestion });
      console.warn(`[PurposeSuggest] 第 ${attempt + 1} 次解析失败`);
    }
    return Response.json({ error: "选题用意建议生成失败" }, { status: 502 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[PurposeSuggest] 错误:", message);
    return Response.json({ error: "选题用意建议生成失败" }, { status: 500 });
  }
}
