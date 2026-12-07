import type { LessonBlueprint } from "@/lib/math/types";

export const EXERCISES_PER_BATCH = 8;

export type LessonPlanEvent =
  | { type: "exercises"; blueprint: LessonBlueprint }
  | { type: "done" }
  | { type: "error"; error: string };

export async function readLessonPlan(
  response: Response,
  onProgress: (batch: LessonBlueprint) => void,
): Promise<LessonBlueprint> {
  if (response.status === 401) throw new Error("登录已过期，请重新登录后再试。");
  if (response.status === 504) throw new Error("等待出题超时，请重试。");
  if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) {
    const data = await response.json().catch(() => null) as { blueprint?: LessonBlueprint; error?: string } | null;
    if (!response.ok || !data?.blueprint) throw new Error(data?.error || "出题服务暂时不可用，请稍后重试。");
    return data.blueprint;
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error("无法读取出题结果，请重试。");
  const decoder = new TextDecoder();
  let buffer = "";
  let batch: LessonBlueprint = { keyPoints: [], requirements: [], competencies: [], exercises: [] };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error("出题连接已中断，请重试。");
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const event = JSON.parse(line.slice(6)) as LessonPlanEvent;
        if (event.type === "error") throw new Error(event.error);
        if (event.type === "done") {
          if (!batch.exercises.length) throw new Error("这次没有得到新的完整题目，请重试。");
          return batch;
        }
        if (event.type === "exercises") {
          batch = { ...event.blueprint, exercises: [...batch.exercises, ...event.blueprint.exercises] };
          onProgress(batch);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
