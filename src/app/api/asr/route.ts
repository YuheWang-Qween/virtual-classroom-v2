import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { NextRequest, NextResponse } from "next/server";
import { ASRClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { requireSession } from "@/lib/require-session";

export const runtime = "nodejs";

const execFileAsync = promisify(execFile);

const WHISPER_BIN_CANDIDATES = [
  process.env.WHISPER_CLI_BIN?.trim(),
  "/opt/homebrew/bin/whisper-cli",
  "/usr/local/bin/whisper-cli",
].filter((item): item is string => Boolean(item));

const WHISPER_MODEL_CANDIDATES = [
  process.env.WHISPER_MODEL_PATH?.trim(),
].filter((item): item is string => Boolean(item));

const MATH_CLASSROOM_PROMPT =
  "简体中文大学数学课堂试讲：常微分方程，变量分离方程，齐次方程，恰当方程，积分因子，初值问题，存在唯一性定理，通解，特解。";

const WHISPER_HALLUCINATION_RE =
  /^(?:\[[^\]]*\]|\([^)]*\)|（[^）]*）|字幕.*|谢谢观看.*|感谢观看.*|请不吝点赞.*|\.|\s)+$/iu;

function hasCozeAsrAuth(config: Config, forwardHeaders: Record<string, string>): boolean {
  if (
    config.apiKey ||
    process.env.COZE_API_TOKEN?.trim() ||
    process.env.COZE_WORKLOAD_IDENTITY_API_KEY?.trim()
  ) {
    return true;
  }
  return Object.keys(forwardHeaders).some((key) =>
    /^(?:authorization|x-coze-|x-tt-)/iu.test(key),
  );
}

async function findExistingPath(candidates: readonly string[]): Promise<string | null> {
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function transcribeWithLocalWhisper(wavBuffer: Buffer): Promise<string | null> {
  const [bin, model] = await Promise.all([
    findExistingPath(WHISPER_BIN_CANDIDATES),
    findExistingPath(WHISPER_MODEL_CANDIDATES),
  ]);
  if (!bin || !model) return null;

  const wavPath = join(tmpdir(), `vc-asr-${randomUUID()}.wav`);
  try {
    await writeFile(wavPath, wavBuffer);
    const { stdout } = await execFileAsync(
      bin,
      [
        "-m",
        model,
        "-l",
        "zh",
        "-nt",
        "-np",
        "--prompt",
        MATH_CLASSROOM_PROMPT,
        "-f",
        wavPath,
      ],
      { timeout: 25000 },
    );
    const cleaned = stdout
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" ")
      .trim();
    if (!cleaned || WHISPER_HALLUCINATION_RE.test(cleaned)) {
      return "";
    }
    return cleaned;
  } finally {
    await unlink(wavPath).catch(() => {});
  }
}

export async function POST(request: NextRequest) {
  const unauthorized = await requireSession(request);
  if (unauthorized) return unauthorized;

  let audioBuffer: Buffer | null = null;
  let audioData: string | null = null;

  // 支持两种输入格式：FormData（前端录音）和 JSON
  const contentType = request.headers.get("content-type") || "";

  if (contentType.includes("multipart/form-data")) {
    try {
      const formData = await request.formData();
      const audioFile = formData.get("audio") as File | null;
      if (!audioFile) {
        return NextResponse.json({ error: "音频文件不能为空" }, { status: 400 });
      }
      audioBuffer = Buffer.from(await audioFile.arrayBuffer());
      audioData = audioBuffer.toString("base64");
    } catch {
      return NextResponse.json({ error: "解析 FormData 失败" }, { status: 400 });
    }
  } else {
    try {
      const body = (await request.json()) as { audioData?: string };
      if (typeof body.audioData === "string" && body.audioData.length > 0) {
        audioData = body.audioData;
        audioBuffer = Buffer.from(body.audioData, "base64");
      }
    } catch {
      return NextResponse.json({ error: "无效的请求格式" }, { status: 400 });
    }
  }

  if (!audioData || !audioBuffer) {
    return NextResponse.json({ error: "音频数据不能为空" }, { status: 400 });
  }

  try {
    const customHeaders = HeaderUtils.extractForwardHeaders(request.headers);
    const config = new Config();

    if (process.platform === "darwin" && !hasCozeAsrAuth(config, customHeaders)) {
      const localText = await transcribeWithLocalWhisper(audioBuffer);
      if (localText !== null) {
        return NextResponse.json({
          success: true,
          text: localText,
        });
      }
    }

    const client = new ASRClient(config, customHeaders);
    const result = await client.recognize({
      uid: "teacher-user",
      base64Data: audioData,
    });

    return NextResponse.json({
      success: true,
      text: result.text,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    console.error("[ASR] 识别失败:", errorMessage);
    return NextResponse.json({ success: false, error: errorMessage, text: "" }, { status: 200 });
  }
}
