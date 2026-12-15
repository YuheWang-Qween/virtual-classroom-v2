"use client";

import { useCallback, useRef, useEffect, useImperativeHandle, useState } from "react";
import { Button } from "@/components/ui/button";
import { STUDENTS, type Student } from "@/lib/students";
import type { ClassMessage } from "@/lib/types";

const FALLBACK_STUDENT = {
  id: "s07",
  name: "刘子轩",
  bubbleColor: "#38bdf8",
};

// 全局回调类型声明
declare global {
  interface Window {
    __sendTeacherMessage?: (text: string) => void;
    __setVolumeLevel?: (level: number) => void;
  }
}

// ============================================================
// 教室视频播放组件 - 独立模块，循环播放+声音
// 浏览器策略：muted+autoPlay可自动播放，用户交互后取消静音
// ============================================================

const DEFAULT_VIDEO_URL = '/classroom-middle-lesson.mp4?v=20261207';

export interface ClassroomVideoControls {
  unmute: () => void;
  playExercise: () => void;
}

interface ClassroomVideoProps {
  videoControlRef?: React.Ref<ClassroomVideoControls>;
  src: string;
  exerciseSrc?: string;
}

function ClassroomVideo({ videoControlRef, src, exerciseSrc }: ClassroomVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const exerciseRef = useRef<HTMLVideoElement>(null);
  const [showExercise, setShowExercise] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const resumeLesson = useCallback(() => {
    setShowExercise(false);
    const lesson = videoRef.current;
    if (lesson?.paused && !lesson.error) void lesson.play().catch(() => {});
  }, []);

  useImperativeHandle(videoControlRef, () => ({
    unmute: () => {
      const lesson = videoRef.current;
      if (!lesson) return;
      lesson.muted = false;
      if (exerciseRef.current?.paused !== false) void lesson.play().catch(() => {});
    },
    playExercise: () => {
      const clip = exerciseRef.current;
      if (!clip) return;
      if (clip.error) clip.load();
      clip.currentTime = 0;
      void clip.play().catch(() => {
        if (exerciseRef.current === clip && clip.paused) resumeLesson();
      });
    },
  }), [resumeLesson]);

  return (
    <div className="absolute inset-0 w-full h-full bg-muted">
      <video
        ref={videoRef}
        className="absolute inset-0 w-full h-full object-cover"
        style={{ transform: "translateZ(0)", willChange: "transform" }}  // 独立合成层：降低上层毛玻璃重绘对视频渲染的影响
        autoPlay
        loop
        muted           // 默认静音（浏览器允许自动播放）
        playsInline
        preload="auto"
        src={src}
        onCanPlay={() => setIsLoading(false)}
        onError={(e) => {
          console.error("[Video] Load error:", e);
          setHasError(true);
          setIsLoading(false);
        }}
      >
        您的浏览器不支持视频播放
      </video>
      {/* 加载中状态 */}
      {isLoading && !hasError && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/80">
          <div className="text-center">
            <div className="w-10 h-10 border-3 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">正在加载教室视频...</p>
          </div>
        </div>
      )}
      {/* 加载失败状态 */}
      {hasError && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/90">
          <div className="text-center p-6 max-w-sm">
            <p className="text-lg font-semibold text-primary mb-2">教室场景</p>
            <p className="text-sm text-muted-foreground mb-3">
              视频暂时无法加载，课堂功能正常使用。
              <br />请刷新页面重试。
            </p>
            <button
              onClick={() => {
                setHasError(false);
                setIsLoading(true);
                if (videoRef.current) {
                  videoRef.current.load();
                  videoRef.current.play().catch(() => {});
                }
              }}
              className="px-4 py-2 text-sm bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
            >
              重新加载
            </button>
          </div>
        </div>
      )}
      {exerciseSrc && (
        <video
          ref={exerciseRef}
          src={exerciseSrc}
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover ${showExercise ? "opacity-100" : "opacity-0"}`}
          muted
          playsInline
          preload="none"
          aria-hidden="true"
          onPlaying={() => {
            videoRef.current?.pause();
            setShowExercise(true);
          }}
          onEnded={resumeLesson}
          onError={resumeLesson}
        />
      )}
    </div>
  );
}

// ============================================================
// 主组件
// ============================================================

interface ClassroomViewProps {
  phase: string;
  isRecording: boolean;
  volumeLevel: number;
  onToggleRecording: () => void;
  onStopRecording: () => void;
  playSpeechRef: React.MutableRefObject<((studentId: string, text: string, prefetchedUri?: string | null) => Promise<void>) | null>;
  fetchTtsRef: React.MutableRefObject<((studentId: string, text: string) => Promise<string | null>) | null>;
  /** TTS 批次锁：父组件在"一轮多学生流水线"期间持有，防止中途提前恢复监听 */
  ttsHoldRef?: React.MutableRefObject<{ hold: () => void; release: () => void } | null>;
  videoControlRef?: React.Ref<ClassroomVideoControls>;
  /** 课堂背景视频（按场景切换：中学 / 大学），缺省用中学课堂视频 */
  videoSrc?: string;
  exerciseVideoSrc?: string;
}

export default function ClassroomView({
  phase,
  isRecording,
  volumeLevel,
  onToggleRecording,
  onStopRecording,
  playSpeechRef,
  fetchTtsRef,
  ttsHoldRef,
  videoControlRef,
  videoSrc = DEFAULT_VIDEO_URL,
  exerciseVideoSrc,
}: ClassroomViewProps) {
  // ===== 底层音频资源 =====
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chunksRef = useRef<BlobPart[]>([]);

  // 状态 refs（避免闭包陈旧）
  const isRecordingRef = useRef(isRecording);
  const onToggleRecordingRef = useRef(onToggleRecording);
  const onStopRecordingRef = useRef(onStopRecording);

  useEffect(() => { isRecordingRef.current = isRecording; }, [isRecording]);
  useEffect(() => { onToggleRecordingRef.current = onToggleRecording; }, [onToggleRecording]);
  useEffect(() => { onStopRecordingRef.current = onStopRecording; }, [onStopRecording]);

  // 文本/语音输入模式切换
  const [inputMode, setInputMode] = useState<'voice' | 'text'>('voice');
  const [textInput, setTextInput] = useState('');

  // TTS 播放相关
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const isPlayingAudioRef = useRef(false);
  // 当前正在播放 TTS 的学生（驱动发言指示器显示真实发言人）
  const [speakingStudentId, setSpeakingStudentId] = useState<string | null>(null);

  // ASR 连续识别失败提示（帮助"说话不显示转写"的用户定位麦克风问题）
  const consecutiveAsrFailRef = useRef(0);
  const asrNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [asrNotice, setAsrNotice] = useState<string | null>(null);

  // ══════════════════════════════════════════════════
  // V5 链路锁：统一控制VAD暂停的全流程
  // ══════════════════════════════════════════════════

  /** 主锁：true = VAD完全暂停（从录音停止到所有TTS播完+冷却结束） */
  const vadLockedRef = useRef(false);

  /** 活跃TTS计数：每次TTS开始+1，结束-1；归零时触发冷却→解锁 */
  const activeTtsCountRef = useRef(0);

  /** 批次锁计数：父组件在一轮多学生流水线期间持有（>0 时即使 activeTts 归零也不解锁） */
  const ttsHoldCountRef = useRef(0);

  /** 冷却截止时间戳 */
  const vadCooldownUntilRef = useRef(0);

  /** 安全超时ID（30s无响应时强制解锁） */
  const safetyTimeoutIdRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  /** 录音状态机锁：IDLE/RECORDING/PROCESSING/PLAYING，防止重复开始录音 */
  const recorderStateRef = useRef<'IDLE' | 'RECORDING' | 'PROCESSING' | 'PLAYING'>('IDLE');

  /**
   * 解锁VAD：最后一个TTS播完时调用
   * 流程：设置冷却期 → 冷却结束 → vadLocked=false → VAD恢复监听
   */
  const unlockVADRef = useRef<() => void>(() => {});

  // ══════════════════════════════════════════════════
  // TTS 播放函数 —— 管理TTS生命周期 + 链路锁计数
  // ══════════════════════════════════════════════════

  // ============================================================
  // TTS：仅合成音频（不播放），用于预加载
  // ============================================================
  const fetchTtsAudio = useCallback(async (
    studentId: string,
    text: string
  ): Promise<string | null> => {
    if (!text) return null;

    try {
      const t0 = Date.now();
      const student = getStudentById(studentId);
      const speakerId = student?.speakerId || "zh_female_xueai_saturn_bigtts";
      const speechRate = student?.speechRate ?? 0;
      const loudnessRate = student?.loudnessRate ?? 0;

      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, speakerId, speechRate, loudnessRate }),
      });

      if (!res.ok) {
        console.error("[TTS] 合成HTTP错误:", res.status);
        return null;
      }

      const data = await res.json();
      if (!data.success || !data.audioUri) {
        console.error("[TTS] 合成API错误:", data.error);
        return null;
      }

      console.log(`[TTS] 📦 预合成完成 | ${student?.name || studentId} | 耗时: ${Date.now() - t0}ms`);
      return data.audioUri;
    } catch (error) {
      console.error("[TTS] 预合成异常:", error);
      return null;
    }
  }, []);

  // ============================================================
  // TTS：播放音频（支持预加载的audioUri跳过合成）
  // ============================================================
  const playStudentSpeech = useCallback(async (
    studentId: string,
    text: string,
    prefetchedUri?: string | null,
  ): Promise<void> => {
    if (!text || isPlayingAudioRef.current) return;

    try {
      // ★ TTS开始：增加活跃计数
      activeTtsCountRef.current++;
      console.log(`[TTS] 🎵 开始播放 (${activeTtsCountRef.current}个活跃TTS)`);

      isPlayingAudioRef.current = true;

      if (currentAudioRef.current) {
        currentAudioRef.current.pause();
        currentAudioRef.current.currentTime = 0;
      }

      const student = getStudentById(studentId);
      let audioUri: string | null = prefetchedUri || null;

      // ★ 如果没有预加载的音频，则合成
      if (!audioUri) {
        const speakerId = student?.speakerId || "zh_female_xueai_saturn_bigtts";
        const speechRate = student?.speechRate ?? 0;
        const loudnessRate = student?.loudnessRate ?? 0;

        const res = await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, speakerId, speechRate, loudnessRate }),
        });

        if (!res.ok) {
          console.error("[TTS] HTTP error:", res.status);
          isPlayingAudioRef.current = false;
          activeTtsCountRef.current--;
          return;
        }

        const data = await res.json();
        if (!data.success || !data.audioUri) {
          console.error("[TTS] API error:", data.error);
          isPlayingAudioRef.current = false;
          activeTtsCountRef.current--;
          return;
        }
        audioUri = data.audioUri;
      } else {
        console.log(`[TTS] 🚀 使用预加载音频，跳过合成`);
      }

      if (!audioUri) {
        console.error("[TTS] 无有效音频URI");
        isPlayingAudioRef.current = false;
        activeTtsCountRef.current--;
        return;
      }

      const audio = new Audio(audioUri);
      audio.preload = "auto";
      currentAudioRef.current = audio;

      // ★ 标记当前发言人（覆盖上一条），指示器随真实播放切换
      setSpeakingStudentId(studentId);

      await new Promise<void>((resolve, reject) => {
        audio.onended = () => {
          isPlayingAudioRef.current = false;
          currentAudioRef.current = null;
          activeTtsCountRef.current--;
          setSpeakingStudentId(null);
          console.log(`[TTS] ✅ 播放完成 (剩余${activeTtsCountRef.current}个活跃TTS)`);

          // ★ 最后一个TTS播完 → 触发解锁流程
          if (activeTtsCountRef.current <= 0 && ttsHoldCountRef.current <= 0) {
            activeTtsCountRef.current = 0;
            unlockVADRef.current?.();
          }
          resolve();
        };
        audio.onerror = () => {
          console.error("[TTS] Audio playback error");
          isPlayingAudioRef.current = false;
          currentAudioRef.current = null;
          activeTtsCountRef.current--;
          setSpeakingStudentId(null);
          if (activeTtsCountRef.current <= 0 && ttsHoldCountRef.current <= 0) {
            activeTtsCountRef.current = 0;
            unlockVADRef.current?.();
          }
          reject(new Error("Audio playback error"));
        };
        audio.play().catch((err) => {
          console.warn("[TTS] Autoplay blocked:", err.message);
          isPlayingAudioRef.current = false;
          currentAudioRef.current = null;
          activeTtsCountRef.current--;
          setSpeakingStudentId(null);
          if (activeTtsCountRef.current <= 0 && ttsHoldCountRef.current <= 0) {
            activeTtsCountRef.current = 0;
            unlockVADRef.current?.();
          }
          resolve();
        });
      });
    } catch (error) {
      console.error("[TTS] Error:", error);
      isPlayingAudioRef.current = false;
      currentAudioRef.current = null;
      activeTtsCountRef.current--;
      setSpeakingStudentId(null);
      if (activeTtsCountRef.current <= 0 && ttsHoldCountRef.current <= 0) {
        activeTtsCountRef.current = 0;
        unlockVADRef.current?.();
      }
    }
  }, []);

  // 暴露给父组件
  useEffect(() => {
    playSpeechRef.current = playStudentSpeech;
    fetchTtsRef.current = fetchTtsAudio;
    // 批次锁：一轮多学生流水线期间，播放间隙不恢复监听；锁释放且无活跃TTS时才走解锁流程
    if (ttsHoldRef) {
      ttsHoldRef.current = {
        hold: () => {
          ttsHoldCountRef.current++;
        },
        release: () => {
          ttsHoldCountRef.current = Math.max(0, ttsHoldCountRef.current - 1);
          if (ttsHoldCountRef.current <= 0 && activeTtsCountRef.current <= 0) {
            unlockVADRef.current?.();
          }
        },
      };
    }
  }, [playSpeechRef, fetchTtsRef, ttsHoldRef, playStudentSpeech, fetchTtsAudio]);

  // ══════════════════════════════════════════════════
  // VAD 录音核心逻辑（v5 - 链路锁+严格顺序）
  // ══════════════════════════════════════════════════

  // ══════════════════════════════════════════════════
  // VAD 录音参数（v7 - 动态阈值+噪声过滤）
  // ══════════════════════════════════════════════════
  const BASE_VOICE_THRESHOLD = 1.2;
  const SPEECH_CONFIRM_FRAMES = 6;
  const SILENCE_DURATION_MS = 900;
  const COOLDOWN_MS = 800;

  /** WAV最小大小：30KB（低于此值说明录音太短或无有效语音） */
  const MIN_WAV_SIZE_KB = 30;

  /** 最小录音时长：800ms（低于此值ASR识别率极低） */
  const MIN_RECORDING_DURATION_MS = 800;

  /** 有效人声占比阈值：低于此值认为是环境噪声误触发（0.25→0.18：轻声说话间隙帧多，避免整段被误判丢弃） */
  const MIN_VOICE_RATIO = 0.18;

  /**
   * WebM/Opus → WAV 转换器（PCM 16bit, 16kHz, mono）
   */
  const convertToWav = useCallback(async (webmBlob: Blob): Promise<Blob | null> => {
    try {
      const arrayBuffer = await webmBlob.arrayBuffer();
      const audioCtx = new AudioContext({ sampleRate: 16000 });
      const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
      const len = audioBuffer.length;

      const pcm = new Int16Array(len);
      const ch0 = audioBuffer.getChannelData(0);
      if (audioBuffer.numberOfChannels > 1) {
        const ch1 = audioBuffer.getChannelData(1);
        for (let i = 0; i < len; i++)
          pcm[i] = Math.max(-32768, Math.min(32767, ((ch0[i] + ch1[i]) / 2) * 32768));
      } else {
        for (let i = 0; i < len; i++)
          pcm[i] = Math.max(-32768, Math.min(32768, ch0[i] * 32768));
      }

      // WAV header 44 bytes
      const hdr = new ArrayBuffer(44);
      const v = new DataView(hdr);
      const ws = (o: number, s: string) => { for (let j = 0; j < s.length; j++) v.setUint8(o + j, s.charCodeAt(j)); };
      ws(0, 'RIFF'); v.setUint32(4, 36 + len * 2, true); ws(8, 'WAVE');
      ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, audioBuffer.sampleRate, true); v.setUint32(28, audioBuffer.sampleRate * 2, true);
      v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      ws(36, 'data'); v.setUint32(40, len * 2, true);

      const wavBlob = new Blob([hdr, pcm.buffer], { type: 'audio/wav' });
      audioCtx.close();
      return wavBlob;
    } catch (err) {
      console.error('[VAD] WAV转换失败:', err instanceof Error ? err.message : err);
      return null;
    }
  }, []);

  /**
   * 发送录音 → WAV转换校验 → ASR识别 → 触发聊天
   *
   * 严格流程：
   * 停止录音 → 🔒上锁 → 等onstop获取blob → decodeAudioData转WAV
   * → 校验时长+大小 → 上传ASR → Chat → [TTS...] → 冷却→🔓解锁
   *
   * ★ 失败时不上传ASR，直接丢弃并恢复监听
   */
  const sendRecording = useCallback(async (
    getBlob: () => Promise<Blob>,
    speakingDurationMs: number,
    voiceRatio: number
  ): Promise<boolean> => {
    try {
      console.log(`[VAD] ⏹ 停止录音 | 时长:${speakingDurationMs.toFixed(0)}ms`);

      // ★ 上锁！从这一刻起VAD完全暂停，直到所有TTS播完+冷却结束
      vadLockedRef.current = true;
      activeTtsCountRef.current = 0;
      recorderStateRef.current = 'PROCESSING';
      console.log('[VAD] 🔒 链路上锁（VAD已暂停）');

      // 步骤1：等onstop回调获取录音数据
      console.log('[VAD] ⏳ 等待MediaRecorder onstop...');
      const rawBlob = await getBlob();
      const rawSizeKB = rawBlob.size / 1024;
      console.log(`[VAD] 📦 录音数据就绪 | 格式:${rawBlob.type} | 大小:${rawSizeKB.toFixed(1)}KB`);

      // 步骤2：转换为WAV格式（必须成功，失败则丢弃）
      console.log('[ASR] 正在转换音频格式(WAV)...');
      const wavBlob = await convertToWav(rawBlob);
      if (!wavBlob) {
        console.error('[ASR] ❌ WAV转换失败，丢弃该片段');
        recorderStateRef.current = 'IDLE';
        vadLockedRef.current = false;
        console.log('[VAD] 🔓 转换失败，立即恢复监听');
        return false;
      }

      // 步骤3：校验时长和大小
      const wavSizeKB = wavBlob.size / 1024;
      console.log(`[ASR] ✅ WAV转换成功 | 大小:${wavSizeKB.toFixed(1)}KB`);

      if (wavSizeKB < MIN_WAV_SIZE_KB) {
        console.log(`[ASR] ❌ WAV过小(${wavSizeKB.toFixed(1)}KB < ${MIN_WAV_SIZE_KB}KB)，丢弃`);
        recorderStateRef.current = 'IDLE';
        vadLockedRef.current = false;
        console.log('[VAD] 🔓 音频过小，立即恢复监听');
        return false;
      }

      if (speakingDurationMs < MIN_RECORDING_DURATION_MS) {
        console.log(`[ASR] ❌ 录音过短(${speakingDurationMs.toFixed(0)}ms < ${MIN_RECORDING_DURATION_MS}ms)，丢弃`);
        recorderStateRef.current = 'IDLE';
        vadLockedRef.current = false;
        console.log('[VAD] 🔓 录音过短，立即恢复监听');
        return false;
      }

      // 步骤3.5：有效人声占比校验（短录音+低占比=环境噪声误触发）
      if (speakingDurationMs < 2000 && voiceRatio < MIN_VOICE_RATIO) {
        console.log(`[ASR] ❌ 环境噪声误触发 | 时长:${speakingDurationMs.toFixed(0)}ms | 人声占比:${(voiceRatio * 100).toFixed(0)}% < ${(MIN_VOICE_RATIO * 100).toFixed(0)}%`);
        console.log(`[VAD] 🗑 丢弃原因: 短语音+低人声占比，疑似环境噪声`);
        recorderStateRef.current = 'IDLE';
        vadLockedRef.current = false;
        console.log('[VAD] 🔓 噪声丢弃，立即恢复监听');
        return false;
      }

      console.log(`[VAD] ✅ 有效人声占比: ${(voiceRatio * 100).toFixed(0)}% | 时长:${speakingDurationMs.toFixed(0)}ms`);

      // 步骤4：上传ASR识别（仅使用WAV格式）
      console.log(`[ASR] 📤 上传识别... (${wavSizeKB.toFixed(1)}KB WAV)`);
      const formData = new FormData();
      formData.append("audio", wavBlob, "recording.wav");

      const res = await fetch("/api/asr", { method: "POST", body: formData });
      const data = await res.json();

      if (!data.success || !data.text?.trim()) {
        console.log(`[ASR] ❌ 识别无结果 | ${JSON.stringify(data).slice(0, 100)}`);
        recorderStateRef.current = 'IDLE';
        vadLockedRef.current = false;
        consecutiveAsrFailRef.current += 1;
        if (consecutiveAsrFailRef.current >= 2) {
          setAsrNotice("刚才这段没听清，请靠近麦克风或调高音量后再试");
          if (asrNoticeTimerRef.current) clearTimeout(asrNoticeTimerRef.current);
          asrNoticeTimerRef.current = setTimeout(() => setAsrNotice(null), 5000);
        }
        console.log('[VAD] 🔓 ASR无结果，立即恢复监听');
        return false;
      }

      const recognizedText = data.text.trim();
      console.log(`[ASR] ✅ 识别成功 | "${recognizedText.slice(0, 50)}${recognizedText.length > 50 ? '...' : ''}"`);
      consecutiveAsrFailRef.current = 0;
      setAsrNotice(null);

      // 步骤5：触发聊天（异步，由page.tsx处理Chat→TTS全流程）
      // 注意：此处不解锁！解锁权交给后续TTS的onended回调
      window.__sendTeacherMessage?.(recognizedText);
      console.log('[Chat] 已发送消息，等待AI回复...');

      // 安全超时：若30秒内没有任何TTS开始/完成（Chat完全无响应），强制解锁
      safetyTimeoutIdRef.current = setTimeout(() => {
        if (vadLockedRef.current && activeTtsCountRef.current === 0 && recorderStateRef.current === 'PROCESSING') {
          recorderStateRef.current = 'IDLE';
          vadLockedRef.current = false;
          console.log('[VAD] ⚠️ 安全超时(30s)，强制恢复监听');
        }
      }, 30000);

      return true;
    } catch (error) {
      console.error("[ASR] 请求异常:", error instanceof Error ? error.message : error);
      recorderStateRef.current = 'IDLE';
      vadLockedRef.current = false;
      console.log('[VAD] 🔓 异常，立即恢复监听');
      return false;
    }
  }, [convertToWav]);

  /**
   * VAD 启动函数 —— 完整状态机 v6
   *
   * 状态流转：
   * IDLE → DETECTING(确认人声) → RECORDING(录音中) → SILENCING(等待静音)
   * → sendRecording(🔒上锁→等onstop→WAV转换校验→ASR→Chat→[TTS...]) → unlockVAD(冷却→🔓解锁) → IDLE
   *
   * ★ recorderState锁防止重复开始录音
   */
  const startRecording = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        console.warn("[VAD] 浏览器不支持 getUserMedia");
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          noiseSuppression: true,
          echoCancellation: true,
          autoGainControl: true,
          sampleRate: 16000,
          channelCount: 1,
        },
      });
      streamRef.current = stream;

      const ctx = new AudioContext({ sampleRate: 16000 });
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.3;
      src.connect(analyser);
      // 不 connect 到 destination（避免回声）
      audioContextRef.current = ctx;
      analyserRef.current = analyser;

      const mr = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm',
      });
      mediaRecorderRef.current = mr;

      // ★ onstop 回调：通过 Promise resolve 传递 blob
      let onStopResolve: ((blob: Blob) => void) | null = null;
      let pendingBlob: Blob | null = null;

      mr.ondataavailable = (e: BlobEvent) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mr.onstop = () => {
        // 合并所有 chunks 为一个 Blob
        if (chunksRef.current.length > 0) {
          pendingBlob = new Blob(chunksRef.current, { type: 'audio/webm' });
          chunksRef.current = [];
        }
        // 通知等待者
        if (onStopResolve) {
          onStopResolve(pendingBlob || new Blob([], { type: 'audio/webm' }));
          onStopResolve = null;
        }
      };

      console.log(`[VAD] 🎤 就绪 | 基础阈值:${BASE_VOICE_THRESHOLD} | 确认:${SPEECH_CONFIRM_FRAMES}帧 | 静音等待:${SILENCE_DURATION_MS}ms | 冷却:${COOLDOWN_MS}ms`);

      const timeData = new Float32Array(analyser.fftSize);

      // --- 状态机变量 ---
      let vadState: 'IDLE' | 'DETECTING' | 'RECORDING' | 'SILENCING' = 'IDLE';
      let confirmCnt = 0;
      let speakStartTs = 0;

      // --- 动态阈值 + 人声占比统计 ---
      let noiseFloor = 0.3;          // 环境底噪（EMA平滑）
      let voiceFrames = 0;            // 录音期间有效人声帧数
      let totalFrames = 0;            // 录音期间总帧数

      /**
       * 等待 MediaRecorder onstop 回调完成，返回录音 Blob
       */
      const waitForStop = (): Promise<Blob> => {
        return new Promise<Blob>((resolve) => {
          onStopResolve = resolve;
          // 安全兜底：如果5秒内onstop没触发，返回空blob
          setTimeout(() => {
            if (onStopResolve) {
              console.warn('[VAD] ⚠️ onstop超时(5s)，强制获取数据');
              if (chunksRef.current.length > 0) {
                const fallbackBlob = new Blob(chunksRef.current, { type: 'audio/webm' });
                chunksRef.current = [];
                onStopResolve(fallbackBlob);
              } else {
                onStopResolve(new Blob([], { type: 'audio/webm' }));
              }
              onStopResolve = null;
            }
          }, 5000);
        });
      };

      // 初始化unlockVAD引用（闭包捕获最新状态）
      unlockVADRef.current = () => {
        vadCooldownUntilRef.current = performance.now() + COOLDOWN_MS;
        console.log(`[VAD] 所有TTS播放完成，冷却${COOLDOWN_MS}ms...`);

        // 清除安全超时
        if (safetyTimeoutIdRef.current != null) {
          clearTimeout(safetyTimeoutIdRef.current);
          safetyTimeoutIdRef.current = undefined;
        }

        // rAF轮询等待冷却结束
        const checkCooldown = () => {
          if (performance.now() >= vadCooldownUntilRef.current) {
            recorderStateRef.current = 'IDLE';
            vadLockedRef.current = false;
            console.log('[VAD] ✅ 恢复监听');
          } else {
            requestAnimationFrame(checkCooldown);
          }
        };
        requestAnimationFrame(checkCooldown);
      };

      const detectVol = () => {
        if (!analyserRef.current) return;

        analyserRef.current.getFloatTimeDomainData(timeData);

        // RMS 音量计算
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          sumSq += timeData[i] * timeData[i];
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const vol = rms * 200;

        window.__setVolumeLevel?.(Math.min(100, vol));

        // ════════════════════════════════════════
        // 暂停条件：链路锁 或 TTS播放中 或 冷却期内
        // ════════════════════════════════════════
        if (
          vadLockedRef.current ||
          isPlayingAudioRef.current ||
          performance.now() < vadCooldownUntilRef.current
        ) {
          animationFrameRef.current = requestAnimationFrame(detectVol);
          return;
        }

        // ★ 动态阈值：IDLE/DETECTING阶段持续更新环境底噪
        if (vadState === 'IDLE' || vadState === 'DETECTING') {
          noiseFloor = noiseFloor * 0.95 + vol * 0.05; // EMA平滑
        }
        // 动态阈值：底噪越高要求越高，但系数从3.0放缓至1.8+0.4，上限30防噪音环境疯狂误触发
      // （轻声用户场景：底噪vol≈3时旧公式阈值9会盖过人声vol≈5，导致VAD永不触发、转写不显示；
      //   误触发代价低——ASR无结果会立即解锁，漏触发代价高——用户语音完全无法上板书）
      const dynamicThreshold = Math.min(Math.max(BASE_VOICE_THRESHOLD, noiseFloor * 1.8 + 0.4), 30);
        const isVoice = vol > dynamicThreshold;

        // ★ 录音期间统计有效人声占比
        if (vadState === 'RECORDING' || vadState === 'SILENCING') {
          totalFrames++;
          if (isVoice) voiceFrames++;
        }

        // ════════════════════════════════════════
        // 状态机核心逻辑 + recorderState 锁
        // ════════════════════════════════════════

        switch (vadState) {
          case 'IDLE':
          case 'DETECTING': {
            // ★ 只有 IDLE 状态才能开始录音（recorderState 锁）
            if (isVoice && recorderStateRef.current === 'IDLE') {
              confirmCnt++;
              if (confirmCnt >= SPEECH_CONFIRM_FRAMES) {
                vadState = 'RECORDING';
                speakStartTs = performance.now();
                confirmCnt = 0;
                // ★ 重置人声统计计数器
                voiceFrames = 0;
                totalFrames = 0;
                console.log(`[VAD] 🔊 检测到人声 | vol:${vol.toFixed(1)} | 动态阈值:${dynamicThreshold.toFixed(1)} | 底噪:${noiseFloor.toFixed(2)}`);

                onToggleRecordingRef.current?.();

                if (mr.state === "inactive") {
                  mr.start(100);
                  chunksRef.current = [];
                  recorderStateRef.current = 'RECORDING';
                  console.log('[VAD] ⏺ 开始录音');
                }
              }
            } else {
              confirmCnt = Math.max(0, confirmCnt - 1);
            }
            break;
          }

          case 'RECORDING': {
            if (isVoice) {
              // 仍在说话，保持录音
            } else {
              vadState = 'SILENCING';
              console.log('[VAD] 👂 检测到停顿，等待静音确认...');

              const silenceStartTs = performance.now();
              silenceTimerRef.current = setTimeout(() => {
                const actualDuration = silenceStartTs - speakStartTs;
                if (actualDuration < 0) return; // 安全检查

                // ★ 计算有效人声占比
                const finalVoiceRatio = totalFrames > 0 ? voiceFrames / totalFrames : 0;
                console.log(`[VAD] ⏹ 静音确认(${SILENCE_DURATION_MS}ms)，停止录音 | 实际时长:${Math.abs(actualDuration).toFixed(0)}ms | 人声占比:${(finalVoiceRatio * 100).toFixed(0)}%`);

                if (isRecordingRef.current) onStopRecordingRef.current?.();

                if (mr.state !== "inactive") {
                  mr.stop(); // 触发 onstop 回调
                }

                // ★ 等待 onstop 回调完成后再处理（传入voiceRatio）
                waitForStop().then((blob) => {
                  if (blob.size > 0) {
                    sendRecording(() => Promise.resolve(blob), Math.abs(actualDuration), finalVoiceRatio).catch((err) => {
                      console.error('[VAD] sendRecording异常:', err);
                      recorderStateRef.current = 'IDLE';
                      vadLockedRef.current = false;
                    });
                  } else {
                    console.log('[VAD] ❌ 无录音数据(onstop后)');
                    recorderStateRef.current = 'IDLE';
                  }
                });

                vadState = 'IDLE';
                confirmCnt = 0;
              }, SILENCE_DURATION_MS);
            }
            break;
          }

          case 'SILENCING': {
            if (isVoice) {
              if (silenceTimerRef.current != null) {
                clearTimeout(silenceTimerRef.current);
                silenceTimerRef.current = undefined;
              }
              vadState = 'RECORDING';
              console.log('[VAD] 🔙 取消静音，继续录音');
            }
            break;
          }
        }

        animationFrameRef.current = requestAnimationFrame(detectVol);
      };

      animationFrameRef.current = requestAnimationFrame(detectVol);
    } catch (err) {
      console.warn("[VAD] 启动失败:", err instanceof Error ? err.message : err);
    }
  }, [sendRecording]);

  const stopAll = useCallback(() => {
    if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    if (safetyTimeoutIdRef.current) clearTimeout(safetyTimeoutIdRef.current);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
    }
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      audioContextRef.current.close();
    }
    analyserRef.current = null;
    // 清理链路锁状态
    vadLockedRef.current = false;
    activeTtsCountRef.current = 0;
    recorderStateRef.current = 'IDLE';
    if (asrNoticeTimerRef.current) {
      clearTimeout(asrNoticeTimerRef.current);
      asrNoticeTimerRef.current = null;
    }
  }, []);

  // 课堂阶段启动/停止录音，文字模式不监听语音
  useEffect(() => {
    if (phase === "classroom" && inputMode === "voice") {
      startRecording();
    } else {
      stopAll();
    }
    return () => { stopAll(); };
  }, [phase, inputMode, startRecording, stopAll]);

  // 当前发言学生显示：跟随 TTS 真实播放进度切换（而非最后一条消息）
  const speakingStudent = speakingStudentId ? getStudentById(speakingStudentId) : null;

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      {/* 视频层：独立循环播放（无遮罩，画面直接呈现） */}
      <ClassroomVideo key={videoSrc} videoControlRef={videoControlRef} src={videoSrc} exerciseSrc={exerciseVideoSrc} />

      {/* 当前发言指示器 */}
      {speakingStudent && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 animate-fade-in">
          <div
            className="px-4 py-2 rounded-full shadow-lg backdrop-blur-sm border border-white/30 text-white font-bold text-sm flex items-center gap-2"
            style={{ backgroundColor: `${speakingStudent.bubbleColor}99` }}
          >
            <span className="flex gap-1">
              <span className="w-2 h-2 rounded-full bg-white animate-bounce" style={{ animationDelay: "0ms" }} />
              <span className="w-2 h-2 rounded-full bg-white animate-bounce" style={{ animationDelay: "150ms" }} />
              <span className="w-2 h-2 rounded-full bg-white animate-bounce" style={{ animationDelay: "300ms" }} />
            </span>
            {speakingStudent.name} 正在发言...
          </div>
        </div>
      )}

      {/* 底部控制栏 */}
      <div className="absolute bottom-0 left-0 right-0 z-10 p-4 sm:p-6">
        <div className="max-w-md mx-auto">
          {/* 音量条 - 仅语音模式显示 */}
          {inputMode === 'voice' && isRecording && volumeLevel > 5 && (
            <div className="mb-3 h-1.5 bg-white/30 rounded-full overflow-hidden">
              <div
                className="h-full bg-red-400 rounded-full transition-all duration-75"
                style={{ width: `${Math.min(100, volumeLevel)}%` }}
              />
            </div>
          )}

          {/* 模式切换按钮 */}
          <div className="flex justify-center mb-2">
            <div className="inline-flex rounded-lg bg-black/40 p-1 backdrop-blur-sm border border-white/10">
              <button
                onClick={() => setInputMode('voice')}
                className={`px-4 py-1.5 rounded-md text-xs font-medium transition-all ${
                  inputMode === 'voice'
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                语音模式
              </button>
              <button
                onClick={() => setInputMode('text')}
                className={`px-4 py-1.5 rounded-md text-xs font-medium transition-all ${
                  inputMode === 'text'
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                文字模式
              </button>
            </div>
          </div>

          {/* 文本模式：输入框 + 发送按钮 */}
          {inputMode === 'text' ? (
            <div className="flex gap-2">
              <textarea
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !shiftKey(e) && textInput.trim()) {
                    e.preventDefault();
                    if (window.__sendTeacherMessage) {
                      window.__sendTeacherMessage(textInput.trim());
                      setTextInput('');
                    }
                  }
                }}
                placeholder="输入你想说的话，按Enter发送..."
                rows={2}
                className="flex-1 px-4 py-2.5 rounded-xl bg-white/90 backdrop-blur-sm border border-white/30 text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-2 focus:ring-primary/50 text-sm"
              />
              <Button
                size="lg"
                onClick={() => {
                  if (textInput.trim() && window.__sendTeacherMessage) {
                    window.__sendTeacherMessage(textInput.trim());
                    setTextInput('');
                  }
                }}
                disabled={!textInput.trim()}
                className="h-auto px-5 rounded-xl bg-primary hover:bg-primary text-primary-foreground font-bold shadow-lg"
              >
                发送
              </Button>
            </div>
          ) : (
          /* 语音模式：麦克风按钮 */
          <Button
            size="lg"
            onClick={() => {
              if (isRecording) onStopRecording();
              else onToggleRecording();
            }}
            className={`w-full h-14 rounded-2xl font-bold text-base transition-all ${
              isRecording
                ? "bg-red-500 hover:bg-red-600 text-white shadow-lg shadow-red-500/40 scale-105"
                : "bg-primary/90 hover:bg-primary text-primary-foreground shadow-lg"
            }`}
          >
            {isRecording ? (
              <span className="flex items-center justify-center gap-2">
                <span className="relative flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                  <span className="relative inline-flex rounded-full h-full w-3 bg-white" />
                </span>
                正在聆听...点击停止
              </span>
            ) : (
              <span className="flex items-center justify-center gap-2">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>
                点击开始说话
              </span>
            )}
          </Button>
          )}

          {asrNotice && (
            <p className="text-center text-xs text-amber-200 bg-black/45 rounded-lg px-3 py-1.5 mt-2 mx-auto w-fit max-w-[90%]">
              {asrNotice}
            </p>
          )}

          <p className="text-center text-xs text-white/60 mt-2">
            {isRecording ? "正在监听您的声音..." : "按住或点击麦克风开始语音输入"}
          </p>
        </div>
      </div>
    </div>
  );
}

/** 根据学生ID查找学生 */
function getStudentById(id: string): Student | undefined {
  return STUDENTS.find((s) => s.id === id);
}

/** 检测Shift键是否按下（用于textarea换行） */
function shiftKey(e: React.KeyboardEvent): boolean {
  return e.shiftKey;
}
