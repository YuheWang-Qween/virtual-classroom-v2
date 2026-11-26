"use client";

// ============================================================
// 发题区（功能清单第 14、15、16、17 项）
// 备选题（随课时生成）/ 自备题（输入或粘贴）/ 图片题（上传识别）
// 中学试讲：发送前必须填写本题的选题用意
// ============================================================

import { useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import type { ThemePreset } from "@/lib/theme";
import type { ExerciseSource, LessonBlueprint, LessonContext, SceneId, SentExercise } from "@/lib/math/types";
import { checkExercisePurpose } from "@/lib/math/text-check";
import { MathText } from "@/components/math/math-text";

export interface ExerciseDraft {
  text: string;
  source: ExerciseSource;
  purpose?: string;
  answer?: string;
  bankId?: string;
}

interface ExercisePanelProps {
  theme: ThemePreset;
  scene: SceneId;
  /** 当前课时上下文（用于 AI 建议选题用意） */
  lesson: LessonContext | null;
  blueprint: LessonBlueprint | null;
  blueprintStatus: "idle" | "loading" | "ready" | "error";
  onRetryBlueprint: () => void;
  sent: SentExercise[];
  sentBankIds: string[];
  onSend: (draft: ExerciseDraft) => void;
  /** 最近讲授内容（用于 AI 结合进度建议选题用意） */
  recentUtterances?: string[];
}

type Tab = "bank" | "custom" | "image";

const MAX_IMAGE_EDGE = 1600;

/** 压缩图片为 JPEG data URL，控制上传体积 */
async function compressImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片读取失败"));
      el.src = url;
    });
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("浏览器不支持图片处理");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ExercisePanel({
  theme,
  scene,
  lesson,
  blueprint,
  blueprintStatus,
  onRetryBlueprint,
  sent,
  sentBankIds,
  onSend,
  recentUtterances,
}: ExercisePanelProps) {
  const [tab, setTab] = useState<Tab>("bank");
  const [selectedBankId, setSelectedBankId] = useState<string | null>(null);
  const [openAnswerId, setOpenAnswerId] = useState<string | null>(null);
  const [customText, setCustomText] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageText, setImageText] = useState("");
  const [imageStatus, setImageStatus] = useState<"idle" | "loading" | "error">("idle");
  const [imageError, setImageError] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  const [purposeError, setPurposeError] = useState<string | null>(null);
  const [purposeLoading, setPurposeLoading] = useState(false);
  const [purposeSuggestError, setPurposeSuggestError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const needPurpose = scene === "middle";
  const bankItem = blueprint?.exercises.find((e) => e.id === selectedBankId) ?? null;

  const currentDraft: ExerciseDraft | null =
    tab === "bank"
      ? bankItem
        ? { text: bankItem.text, answer: bankItem.answer, source: "bank", bankId: bankItem.id }
        : null
      : tab === "custom"
        ? customText.trim()
          ? { text: customText.trim(), source: "custom" }
          : null
        : imageText.trim()
          ? { text: imageText.trim(), source: "image" }
          : null;

  const handleRecognize = async (file: File) => {
    setImageError(null);
    setImageText("");
    setImageStatus("loading");
    try {
      const dataUrl = await compressImage(file);
      setImageDataUrl(dataUrl);
      const res = await fetch("/api/recognize-question", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: dataUrl }),
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || !data.text) throw new Error(data.error || "识别失败");
      setImageText(data.text);
      setImageStatus("idle");
    } catch (err) {
      setImageStatus("error");
      setImageError(err instanceof Error ? err.message : "识别失败");
    }
  };

  const handleSend = () => {
    if (!currentDraft) return;
    if (needPurpose) {
      const check = checkExercisePurpose(purpose);
      if (!check.ok) {
        setPurposeError(check.message ?? "请填写选题用意");
        return;
      }
    }
    onSend({ ...currentDraft, purpose: needPurpose ? purpose.trim() : undefined });
    setPurpose("");
    setPurposeError(null);
    setPurposeSuggestError(null);
    if (tab === "bank") setSelectedBankId(null);
    if (tab === "custom") setCustomText("");
    if (tab === "image") {
      setImageText("");
      setImageDataUrl(null);
    }
  };

  // ---- 选题用意 AI 建议（结合课时与最近讲授进度） ----
  const requestPurposeSuggestion = async () => {
    if (!currentDraft || !lesson || purposeLoading) return;
    setPurposeLoading(true);
    setPurposeSuggestError(null);
    try {
      const res = await fetch("/api/purpose-suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lesson,
          exerciseText: currentDraft.text,
          recent: recentUtterances ?? [],
        }),
      });
      const data = (await res.json()) as { suggestion?: string; error?: string };
      if (!res.ok || !data.suggestion) {
        setPurposeSuggestError(data.error || "建议生成失败，请稍后重试");
        return;
      }
      setPurpose(data.suggestion);
      setPurposeError(null);
    } catch {
      setPurposeSuggestError("网络异常，建议生成失败");
    } finally {
      setPurposeLoading(false);
    }
  };

  const inputStyle = { background: theme.inputBg, borderColor: theme.inputBorder, color: theme.bodyText };

  return (
    <section className="flex flex-col min-h-0 h-full" aria-label="发题区">
      <header className="flex items-center gap-2 px-3 pt-3 pb-2 shrink-0">
        <span className="w-1 h-4 rounded-full" style={{ background: theme.accentColor }} />
        <h3 className="text-sm font-bold" style={{ color: theme.titleColor }}>发题区</h3>
        <span className="text-[10px] ml-auto" style={{ color: theme.mutedText }}>已发 {sent.length} 题</span>
      </header>

      <div className="px-3 shrink-0">
        <div className="grid grid-cols-3 rounded-lg p-0.5 gap-0.5" style={{ background: theme.inputBg, border: `1px solid ${theme.inputBorder}` }} role="tablist">
          {([
            ["bank", "备选题"],
            ["custom", "自备题"],
            ["image", "图片题"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className="py-1 rounded-md text-xs font-medium transition-all"
              style={{ background: tab === id ? theme.accentColor : "transparent", color: tab === id ? "#fff" : theme.bodyText }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1.5" style={{ scrollbarWidth: "thin" }}>
        {tab === "bank" && (
          <>
            {blueprintStatus === "loading" && (
              <p className="text-xs py-4 text-center" style={{ color: theme.mutedText }}>正在根据本课生成备选题…</p>
            )}
            {blueprintStatus === "error" && (
              <div className="text-xs py-4 text-center space-y-2" style={{ color: theme.mutedText }}>
                <p>备选题生成失败。</p>
                <button type="button" onClick={onRetryBlueprint} className="underline" style={{ color: theme.accentColor }}>重试</button>
              </div>
            )}
            {blueprintStatus === "ready" && blueprint?.exercises.length === 0 && (
              <p className="text-xs py-4 text-center" style={{ color: theme.mutedText }}>本课暂无备选题，可用自备题或图片题。</p>
            )}
            {blueprint?.exercises.map((ex, idx) => {
              const selected = selectedBankId === ex.id;
              const used = sentBankIds.includes(ex.id);
              return (
                <div
                  key={ex.id}
                  className="rounded-lg border px-2.5 py-2 text-[12.5px] leading-relaxed cursor-pointer transition-all"
                  style={{
                    background: selected ? theme.accentLight : theme.inputBg,
                    borderColor: selected ? theme.accentColor : theme.inputBorder,
                    color: theme.bodyText,
                    opacity: used && !selected ? 0.6 : 1,
                  }}
                  onClick={() => setSelectedBankId(selected ? null : ex.id)}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedBankId(selected ? null : ex.id);
                    }
                  }}
                >
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold shrink-0" style={{ color: theme.accentColor }}>{idx + 1}.</span>
                    <MathText text={ex.text} />
                  </div>
                  <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                    {ex.keyPoint && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ background: `${theme.accentColor}14`, color: theme.accentColor }}>
                        {ex.keyPoint}
                      </span>
                    )}
                    {used && <span className="text-[10px]" style={{ color: theme.mutedText }}>已发</span>}
                    {ex.answer && (
                      <button
                        type="button"
                        className="text-[10px] ml-auto underline"
                        style={{ color: theme.mutedText }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenAnswerId(openAnswerId === ex.id ? null : ex.id);
                        }}
                      >
                        {openAnswerId === ex.id ? "收起答案" : "参考答案"}
                      </button>
                    )}
                  </div>
                  {openAnswerId === ex.id && ex.answer && (
                    <div className="mt-1 pt-1 border-t text-[12px]" style={{ borderColor: theme.inputBorder, color: theme.mutedText }}>
                      <MathText text={ex.answer} />
                    </div>
                  )}
                </div>
              );
            })}
            {blueprintStatus === "ready" && (blueprint?.exercises.length ?? 0) > 0 && (
              <p className="text-[10px] pt-1" style={{ color: theme.mutedText, opacity: 0.75 }}>
                备选题与参考答案由 AI 按本课生成，使用前请核对。
              </p>
            )}
          </>
        )}

        {tab === "custom" && (
          <div className="space-y-1.5">
            <textarea
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              placeholder="输入或粘贴提前准备的题目。公式可直接写，或用 \( x^2 \) 的形式"
              rows={5}
              className="w-full rounded-lg border px-2.5 py-2 text-[13px] leading-relaxed resize-none"
              style={inputStyle}
            />
            {customText.includes("\\(") && (
              <div className="rounded-lg border px-2.5 py-2 text-[12.5px]" style={{ ...inputStyle, opacity: 0.9 }}>
                <span className="text-[10px] block mb-0.5" style={{ color: theme.mutedText }}>预览</span>
                <MathText text={customText} />
              </div>
            )}
          </div>
        )}

        {tab === "image" && (
          <div className="space-y-1.5">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleRecognize(file);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={imageStatus === "loading"}
              className="w-full rounded-lg border border-dashed py-3 text-xs font-medium disabled:opacity-60"
              style={{ borderColor: theme.accentColor, color: theme.accentColor, background: theme.inputBg }}
            >
              {imageStatus === "loading" ? "正在识别题面…" : imageDataUrl ? "重新上传题目图片" : "上传题目图片（含公式、图形）"}
            </button>
            {imageDataUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageDataUrl} alt="上传的题目图片" className="w-full max-h-32 object-contain rounded-lg border" style={{ borderColor: theme.inputBorder }} />
            )}
            {imageError && <p className="text-xs" style={{ color: "#DC2626" }} role="alert">{imageError}</p>}
            {imageText && (
              <>
                <label className="text-[10px] block" style={{ color: theme.mutedText }}>识别结果（请与原图核对，可直接修改）</label>
                <textarea
                  value={imageText}
                  onChange={(e) => setImageText(e.target.value)}
                  rows={4}
                  className="w-full rounded-lg border px-2.5 py-2 text-[12.5px] leading-relaxed resize-none"
                  style={inputStyle}
                />
                <div className="rounded-lg border px-2.5 py-2 text-[12.5px]" style={inputStyle}>
                  <MathText text={imageText} />
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* ===== 发送区 ===== */}
      <div className="px-3 pb-3 pt-1.5 shrink-0 space-y-1.5 border-t" style={{ borderColor: theme.inputBorder }}>
        {needPurpose && (
          <>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-semibold" style={{ color: theme.mutedText }} htmlFor="exercise-purpose">
                选题用意（必填）
              </label>
              <button
                type="button"
                onClick={requestPurposeSuggestion}
                disabled={!currentDraft || !lesson || purposeLoading}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                style={{
                  background: `${theme.accentColor}1a`,
                  border: `1px solid ${theme.accentColor}55`,
                  color: theme.accentColor,
                }}
                title="根据题目内容与讲授进度生成用意草稿"
              >
                <Sparkles className="w-3 h-3" aria-hidden />
                {purposeLoading ? "生成中…" : "AI 建议用意"}
              </button>
            </div>
            <textarea
              id="exercise-purpose"
              value={purpose}
              onChange={(e) => {
                setPurpose(e.target.value);
                if (purposeError) setPurposeError(null);
              }}
              disabled={!currentDraft}
              placeholder={currentDraft ? "为什么在这里出这道题？想培养或检查什么能力？（必填）" : "先选择或输入一道题"}
              rows={2}
              aria-label="选题用意"
              aria-invalid={purposeError ? true : undefined}
              className="w-full rounded-lg border px-2.5 py-1.5 text-[12px] leading-snug resize-none disabled:opacity-50"
              style={{ ...inputStyle, borderColor: purposeError ? "#DC2626" : theme.inputBorder }}
            />
            {purposeSuggestError && <p className="text-[11px]" style={{ color: "#B45309" }} role="alert">{purposeSuggestError}</p>}
            {purposeError && <p className="text-[11px]" style={{ color: "#DC2626" }} role="alert">{purposeError}</p>}
          </>
        )}
        <button
          type="button"
          onClick={handleSend}
          disabled={!currentDraft || (needPurpose && !purpose.trim())}
          data-testid="send-exercise"
          className="w-full py-2 rounded-lg text-sm font-bold disabled:opacity-45 disabled:cursor-not-allowed"
          style={{ background: theme.accentColor, color: "#fff" }}
        >
          发给学生
        </button>
      </div>
    </section>
  );
}
