// ============================================================
// 服务端 LLM 调用辅助（仅在 route.ts / 服务端模块中使用）
// ⚠️ 所有 LLMClient 调用必须显式传 model，SDK 默认模型已停运
// 支持通过 OPENAI_API_KEY + OPENAI_BASE_URL + OPENAI_MODEL 接入自定义 OpenAI 兼容接口
// ============================================================

import type { NextRequest } from "next/server";
import dotenv from "dotenv";
import { LLMClient, Config, HeaderUtils, type Message } from "coze-coding-dev-sdk";

const DEFAULT_COZE_MODEL = "doubao-seed-2-0-pro-260215";
const DEFAULT_OPENAI_COMPAT_MODEL = "gpt-4o";

let localEnvLoaded = false;

function ensureLocalEnv(): void {
  if (localEnvLoaded) return;
  localEnvLoaded = true;
  dotenv.config({ path: ".env.local", quiet: true });
  dotenv.config({ path: ".env", quiet: true });
}

function normalizeOpenAIBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.pathname === "" || parsed.pathname === "/") {
      return `${trimmed}/v1`;
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

export function getLLMModel(): string {
  ensureLocalEnv();
  const configuredModel = process.env.OPENAI_MODEL?.trim();
  if (configuredModel) return configuredModel;
  if (process.env.OPENAI_API_KEY?.trim()) return DEFAULT_OPENAI_COMPAT_MODEL;
  return DEFAULT_COZE_MODEL;
}

export function getVisionLLMModel(): string {
  ensureLocalEnv();
  const visionModel = process.env.OPENAI_VISION_MODEL?.trim();
  if (visionModel) return visionModel;
  return getLLMModel();
}

export const MATH_MODEL = getLLMModel();

export function isUsingCustomOpenAI(): boolean {
  ensureLocalEnv();
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

export function createLLMConfig(): Config {
  ensureLocalEnv();
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return new Config();
  const baseUrlRaw = process.env.OPENAI_BASE_URL?.trim();
  const modelBaseUrl = baseUrlRaw ? normalizeOpenAIBaseUrl(baseUrlRaw) : undefined;
  return new Config({
    apiKey,
    ...(modelBaseUrl ? { modelBaseUrl } : {}),
  });
}

export function createLLMClientFromHeaders(
  headers: Record<string, string> = {},
): LLMClient {
  const forwarded = isUsingCustomOpenAI() ? {} : headers;
  return new LLMClient(createLLMConfig(), forwarded);
}

export function createLLMClient(req: NextRequest): {
  client: LLMClient;
  headers: Record<string, string>;
} {
  const headers = isUsingCustomOpenAI()
    ? {}
    : HeaderUtils.extractForwardHeaders(req.headers);
  return { client: new LLMClient(createLLMConfig(), headers), headers };
}

/** 非流式调用，返回纯文本 */
export async function invokeText(
  client: LLMClient,
  messages: Message[],
  temperature = 0.4,
  modelOverride?: string,
): Promise<string> {
  const res = await client.invoke(messages, {
    model: modelOverride || getLLMModel(),
    temperature,
  });
  return typeof res.content === "string" ? res.content : String(res.content ?? "");
}

const LATEX_TNR_COMMANDS =
  /^(theta|times|to|text|textbf|textrm|textit|tan|tanh|tau|tilde|triangle|top|tfrac|nabla|ne|neq|neg|ni|not|notin|nu|natural|rho|right|rightarrow|Rightarrow|rm|rangle|rceil|rfloor)(?![a-zA-Z])/;

/**
 * 修复数学模型在 JSON 字符串字面量中未双写反斜杠的 LaTeX 转义（如 \(、\frac、\partial、\theta 等）
 * 以及字符串内裸换行/制表符，避免 JSON.parse 抛错或把 \frac 误吞为换页控制符。
 */
export function repairJsonLatexEscapes(input: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i] as string;
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inString = false;
      out += ch;
      continue;
    }
    if (ch === "\n") {
      out += "\\n";
      continue;
    }
    if (ch === "\r") {
      out += "\\r";
      continue;
    }
    if (ch === "\t") {
      out += "\\t";
      continue;
    }
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = input[i + 1];
    if (next === undefined) {
      out += "\\\\";
      break;
    }
    if (next === "\\" || next === '"' || next === "/") {
      out += "\\" + next;
      i++;
      continue;
    }
    if (next === "u" && /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))) {
      out += input.slice(i, i + 6);
      i += 5;
      continue;
    }
    if (next === "b" || next === "f") {
      const after = input[i + 2] ?? "";
      if (/[a-zA-Z]/.test(after)) {
        out += "\\\\" + next;
      } else {
        out += "\\" + next;
      }
      i++;
      continue;
    }
    if (next === "t" || next === "n" || next === "r") {
      if (LATEX_TNR_COMMANDS.test(input.slice(i + 1))) {
        out += "\\\\" + next;
      } else {
        out += "\\" + next;
      }
      i++;
      continue;
    }
    // 其余（如 \(、\)、\[、\]、\partial、\le、\ge、\sin、\sqrt 等）均非合法 JSON 转义，补全为双反斜杠
    out += "\\\\" + next;
    i++;
  }
  return out;
}

/** 从 LLM 输出中截取 JSON（容忍 markdown 围栏、前后缀说明与未转义的 LaTeX 反斜杠） */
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
  const slice = text.slice(start, end + 1);
  try {
    return JSON.parse(repairJsonLatexEscapes(slice));
  } catch {
    try {
      return JSON.parse(slice);
    } catch {
      return null;
    }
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
