import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { NextRequest } from "next/server";
import { TTSClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { requireSession } from "@/lib/require-session";
import { toSpokenText } from "@/lib/math/latex";

const execFileAsync = promisify(execFile);

const MACOS_VOICE_MAP: Record<string, string> = {
  // 6 女生音色映射
  zh_female_xiaohe_uranus_bigtts: "Tingting (中文（中国大陆）)",
  saturn_zh_female_keainvsheng_tob: "Flo (中文（中国大陆）)",
  zh_female_vv_uranus_bigtts: "Sandy (中文（中国大陆）)",
  zh_female_xueayi_saturn_bigtts: "Shelley (中文（中国大陆）)",
  zh_female_xueai_saturn_bigtts: "Shelley (中文（中国大陆）)",
  saturn_zh_female_tiaopigongzhu_tob: "Meijia",
  saturn_zh_female_cancan_tob: "Tingting (中文（中国大陆）)",
  // 6 男生音色映射
  saturn_zh_male_tiancaitongzhuo_tob: "Eddy (中文（中国大陆）)",
  zh_male_taocheng_uranus_bigtts: "Reed (中文（中国大陆）)",
  saturn_zh_male_shuanglangshaonian_tob: "Rocko (中文（中国大陆）)",
  zh_male_ruyayichen_saturn_bigtts: "Eddy (中文（台湾）)",
  zh_male_dayi_saturn_bigtts: "Grandpa (中文（中国大陆）)",
  zh_male_m191_uranus_bigtts: "Reed (中文（台湾）)",
};

function hasCozeTtsAuth(config: Config): boolean {
  return Boolean(
    config.apiKey ||
    process.env.COZE_API_TOKEN?.trim() ||
    process.env.COZE_WORKLOAD_IDENTITY_API_KEY?.trim(),
  );
}

async function synthesizeWithMacOS(
  text: string,
  voice: string,
  speechRate: number,
): Promise<{ audioUri: string; audioSize: number }> {
  const macVoice =
    MACOS_VOICE_MAP[voice] ??
    (voice.includes("_male_") ? "Eddy (中文（中国大陆）)" : "Tingting (中文（中国大陆）)");
  // speechRate (-50..+100) 映射到每分钟字数 (约 140..280, 基准 190)
  const wpm = Math.round(190 * (1 + speechRate / 180));
  const outPath = join(tmpdir(), `vc-tts-${randomUUID()}.m4a`);
  try {
    await execFileAsync("say", [
      "-v",
      macVoice,
      "-r",
      String(wpm),
      "-o",
      outPath,
      "--data-format=aac",
      text,
    ]);
    const buf = await readFile(outPath);
    return {
      audioUri: `data:audio/mp4;base64,${buf.toString("base64")}`,
      audioSize: buf.byteLength,
    };
  } finally {
    await unlink(outPath).catch(() => {});
  }
}

export const runtime = "nodejs";

interface TTSRequestBody {
  text: string;
  speakerId?: string;       // 学生主音色ID
  fallbackSpeakerId?: string; // 学生备用音色ID（主音色失败时使用）
  speechRate?: number;      // 语速调节 (-50~+100)
  loudnessRate?: number;    // 音量调节 (-50~+100)
}

// ============================================================
// 内存缓存：避免相同参数重复调用 TTS 服务
// key = speakerId|fallbackSpeakerId|text|speechRate|loudnessRate
// 不同学生说同一句话会命中不同缓存（因为speakerId不同）
// ============================================================
const ttsCache = new Map<string, { audioUri: string; audioSize: number; timestamp: number }>();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10分钟过期

function getCacheKey(speakerId: string, text: string, speechRate: number, loudnessRate: number): string {
  return `${speakerId}|${text}|${speechRate}|${loudnessRate}`;
}

function cleanExpiredCache(): void {
  const now = Date.now();
  for (const [key, entry] of ttsCache) {
    if (now - entry.timestamp > CACHE_TTL_MS) {
      ttsCache.delete(key);
    }
  }
}

/**
 * 调用TTS服务合成语音（内部函数，支持重试）
 * 遇到"临时限流"错误时自动延迟重试（最多2次）
 */
async function synthesizeWithVoice(
  client: TTSClient | null,
  text: string,
  voice: string,
  speechRate: number,
  loudnessRate: number,
): Promise<{ audioUri: string; audioSize: number }> {
  if (!client) {
    return synthesizeWithMacOS(text, voice, speechRate);
  }
  const maxRetries = 2;
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await client.synthesize({
        uid: "classroom-user",
        text: text,
        speaker: voice,
        audioFormat: "ogg_opus",
        speechRate: speechRate,
        loudnessRate: loudnessRate,
      });
      return { audioUri: result.audioUri, audioSize: result.audioSize || 0 };
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : String(error);
      const isRateLimit = msg.includes("限流") || msg.includes("频繁");
      if (isRateLimit && attempt < maxRetries) {
        // 限流：等待后重试（递增退避 1.2s / 2.4s）
        console.warn(`[TTS] ⏳ 限流，${(attempt + 1) * 1.2}s后重试(${voice})...`);
        await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 1200));
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

export async function POST(request: NextRequest) {
  const unauthorized = await requireSession(request);
  if (unauthorized) return unauthorized;

  const body: TTSRequestBody = await request.json();
  const {
    text,
    speakerId,
    fallbackSpeakerId,
    speechRate = 0,
    loudnessRate = 0,
  } = body;

  if (!text || !text.trim()) {
    return new Response(JSON.stringify({ error: "文本不能为空" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const customHeaders = HeaderUtils.extractForwardHeaders(request.headers);
    const config = new Config();
    const useLocalMacTts = !hasCozeTtsAuth(config) && process.platform === "darwin";
    const client = useLocalMacTts ? null : new TTSClient(config, customHeaders);

    // ★ 确定音色优先级：主音色 > 备用音色 > 默认女声
    const primaryVoice = speakerId || "zh_female_xiaohe_uranus_bigtts";
    const fallbackVoice = fallbackSpeakerId || primaryVoice;

    // ★ 口语化转写：公式（LaTeX / 裸记号）→ 中文读法，避免 TTS 读出反斜杠命令
    // 转写结果为空（极端：纯命令被清空）时回退原文
    const spoken = toSpokenText(text) || text.trim();

    // 参数边界约束（SDK范围 -50~+100）
    const clampedSpeechRate = Math.max(-50, Math.min(100, speechRate));
    const clampedLoudnessRate = Math.max(-50, Math.min(100, loudnessRate));

    // ★ 缓存key基于清洗后的口语文本（相同口语内容共享缓存）
    const cacheKey = getCacheKey(primaryVoice, spoken, clampedSpeechRate, clampedLoudnessRate);

    // ★ 检查缓存
    cleanExpiredCache();
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      console.log(
        `[TTS] ✅ 缓存命中 | 音色:${primaryVoice} | 文本长度:${text.length} | ` +
        `大小: ${cached.audioSize} bytes`
      );
      return new Response(
        JSON.stringify({
          success: true,
          audioUri: cached.audioUri,
          audioSize: cached.audioSize,
          voice: primaryVoice,
          speakerId: speakerId || "default",
          fallbackSpeakerId: fallbackSpeakerId || undefined,
          speechRate: clampedSpeechRate,
          loudnessRate: clampedLoudnessRate,
          cached: true,
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    console.log(
      `[TTS] 🔃 未命中缓存，开始合成 | 主音色:${primaryVoice} | 备用:${fallbackVoice} | ` +
      `文本长度:${text.length} | 语速:${clampedSpeechRate} | 音量:${clampedLoudnessRate}` +
      (spoken !== text ? ` | 口语化: "${text.slice(0, 40)}" → "${spoken.slice(0, 40)}"` : "")
    );

    let audioUri: string;
    let audioSize: number;
    let usedVoice = primaryVoice;
    let usedFallback = false;

    try {
      // ★ 第1次尝试：使用主音色
      const result = await synthesizeWithVoice(client, spoken, primaryVoice, clampedSpeechRate, clampedLoudnessRate);
      audioUri = result.audioUri;
      audioSize = result.audioSize;
      usedVoice = primaryVoice;
      console.log(`[TTS] ✅ 主音色合成成功 | 音色:${primaryVoice} | 大小:${audioSize} bytes`);
    } catch (primaryError) {
      const primaryErrMsg = primaryError instanceof Error ? primaryError.message : String(primaryError);
      console.warn(`[TTS] ⚠️ 主音色失败(${primaryVoice}): ${primaryErrMsg}，尝试备用音色...`);

      if (fallbackVoice && fallbackVoice !== primaryVoice) {
        try {
          // ★ 第2次尝试：使用该学生自己的备用音色
          const fallbackResult = await synthesizeWithVoice(client, spoken, fallbackVoice, clampedSpeechRate, clampedLoudnessRate);
          audioUri = fallbackResult.audioUri;
          audioSize = fallbackResult.audioSize;
          usedVoice = fallbackVoice;
          usedFallback = true;
          console.log(`[TTS] ✅ 备用音色合成成功 | 音色:${fallbackVoice} | 大小:${audioSize} bytes`);
        } catch (fallbackError) {
          const fallbackErrMsg = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
          console.error(`[TTS] ❌ 备用音色也失败(${fallbackVoice}): ${fallbackErrMsg}，跳过该学生`);
          // 两个都失败 → 返回错误，前端跳过此学生
          return new Response(
            JSON.stringify({
              success: false,
              error: `主音色和备用音色均失败: ${primaryErrMsg}; ${fallbackErrMsg}`,
              speakerId: speakerId || "default",
              triedVoices: [primaryVoice, fallbackVoice],
            }),
            {
              status: 500,
              headers: { "Content-Type": "application/json" },
            }
          );
        }
      } else {
        // 没有备用音色或备用=主音色，直接报错
        console.error(`[TTS] ❌ 无可用备用音色，跳过该学生`);
        return new Response(
          JSON.stringify({
            success: false,
            error: `TTS合成失败: ${primaryErrMsg}`,
            speakerId: speakerId || "default",
            triedVoices: [primaryVoice],
          }),
          {
            status: 500,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
    }

    // ★ 写入缓存（用实际使用的音色作为key）
    const actualCacheKey = getCacheKey(usedVoice, spoken, clampedSpeechRate, clampedLoudnessRate);
    ttsCache.set(actualCacheKey, {
      audioUri: audioUri,
      audioSize: audioSize,
      timestamp: Date.now(),
    });
    console.log(`[TTS] 合成完成并缓存 | 音色:${usedVoice}${usedFallback ? "(备用)" : ""} | 大小:${audioSize} bytes`);

    // 返回音频URL供前端使用
    return new Response(
      JSON.stringify({
        success: true,
        audioUri: audioUri,
        audioSize: audioSize,
        voice: usedVoice,
        speakerId: speakerId || "default",
        fallbackSpeakerId: fallbackSpeakerId || undefined,
        speechRate: clampedSpeechRate,
        loudnessRate: clampedLoudnessRate,
        cached: false,
        usedFallback: usedFallback,
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error("[TTS] 错误:", errorMessage);
    return new Response(
      JSON.stringify({ error: `语音合成失败: ${errorMessage}` }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
}
