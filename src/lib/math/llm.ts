// ============================================================
// 服务端 LLM 调用辅助（仅在 route.ts 中使用）
// ⚠️ 所有 LLMClient 调用必须显式传 model，SDK 默认模型已停运
// ============================================================

import type { NextRequest } from "next/server";
import { LLMClient, Config, HeaderUtils, type Message } from "coze-coding-dev-sdk";

export const MATH_MODEL = "doubao-seed-2-0-pro-260215";

export function createLLMClient(req: NextRequest): {
  client: LLMClient;
  headers: Record<string, string>;
} {
  const headers = HeaderUtils.extractForwardHeaders(req.headers);
  return { client: new LLMClient(new Config(), headers), headers };
}

/** 非流式调用，返回纯文本 */
export async function invokeText(
  client: LLMClient,
  messages: Message[],
  temperature = 0.4,
): Promise<string> {
  const res = await client.invoke(messages, { model: MATH_MODEL, temperature });
  return typeof res.content === "string" ? res.content : String(res.content ?? "");
}

/** 从 LLM 输出中截取 JSON（容忍 markdown 围栏与前后缀说明） */
export function extractJson(raw: string): unknown {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) text = fence[1].trim();
  const firstObj = text.indexOf("{");
  const firstArr = text.indexOf("[");
  const useArray = firstArr >= 0 && (firstObj < 0 || firstArr < firstObj);
  const start = useArray ? firstArr : firstObj;
  const end = useArray ? text.lastIndexOf("]") : text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asString(value: unknown, maxLength = 2000): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export function asStringArray(value: unknown, maxItems = 12, maxLength = 300): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asString(item, maxLength))
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

/** 板书 / 题面通用的 LaTeX 书写约定 */
export const LATEX_RULES = `公式用 LaTeX 书写（KaTeX 可渲染的子集）：分式 \\frac{a}{b}，根号 \\sqrt{x}，上下标 x^{2}、a_{n}，
极限 \\lim_{x\\to 0}，求和 \\sum_{i=1}^{n}，积分 \\int_a^b，不等号 \\le \\ge \\ne，集合 \\in \\subseteq \\cup \\cap，绝对值 |x|。
命令必须用标准拼写：分式是 \\frac（不是 \\rac、不是 frac），根号是 \\sqrt，不要自创或漏写命令、漏写反斜杠。
不要输出 $ 符号，不要使用 \\begin{align} 等环境。输出前自查每个命令的拼写。`;
