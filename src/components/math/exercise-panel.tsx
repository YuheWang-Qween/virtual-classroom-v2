"use client";

// ============================================================
// 发题区（功能清单第 14、15、16、17 项）
// 备选题（随课时生成）/ 自备题（输入或粘贴）/ 图片题（上传识别）
// 中学试讲：发送前必须填写本题的选题用意
// ============================================================

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, SquareFunction } from "lucide-react";
import type { ThemePreset } from "@/lib/theme";
import type { BlueprintStatus } from "@/lib/types";
import { EXERCISES_PER_BATCH } from "@/lib/math/lesson-plan-stream";
import type { ExercisePrompt, ExerciseSource, LessonBlueprint, LessonContext, SentExercise, TextbookExercise } from "@/lib/math/types";
import { checkExercisePurpose } from "@/lib/math/text-check";
import { findFlattenedLimit, MISSING_FORMULA, readExercisePaste } from "@/lib/math/exercise-clipboard";
import { hasFormulaSlots } from "@/lib/math/formula-palette";
import { formatTextbookExercise } from "@/lib/math/textbook-exercise-text";
import { MathText, splitMath } from "@/components/math/math-text";
import { FormulaEditor, type FormulaEdit } from "@/components/math/formula-editor";
import { QuestionInput, type QuestionInputHandle, type QuestionRange } from "@/components/math/question-input";
import { TextbookExercisePicker } from "@/components/math/textbook-exercise-picker";

export interface ExerciseDraft extends ExercisePrompt {
  source: ExerciseSource;
  answer?: string;
  bankId?: string;
}

interface ExercisePanelProps {
  theme: ThemePreset;
  lesson: LessonContext;
  blueprint: LessonBlueprint | null;
  blueprintStatus: BlueprintStatus;
  blueprintError?: string;
  onRequestBatch: () => void;
  sent: SentExercise[];
  sentBankIds: string[];
  onSend: (draft: ExerciseDraft) => void;
}

type Tab = "bank" | "textbook" | "custom" | "image";

const MAX_IMAGE_EDGE = 1600;

/** 压缩图片为 JPEG data URL，控制上传体积 */
async function compressImage(image: Blob | string, signal?: AbortSignal): Promise<string> {
  let source = image;
  if (typeof source === "string" && /^https?:\/\//i.test(source)) {
    const response = await fetch(source, { credentials: "omit", referrerPolicy: "no-referrer", signal });
    if (!response.ok) throw new Error("无法读取网页中的公式图片");
    source = await response.blob();
  }
  const url = typeof source === "string" ? source : URL.createObjectURL(source);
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
    if (typeof source !== "string") URL.revokeObjectURL(url);
  }
}

async function recognizeQuestion(image: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch("/api/recognize-question", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image }),
    signal,
  });
  const data = (await res.json()) as { text?: string; error?: string };
  if (!res.ok || !data.text?.trim()) throw new Error(data.error || "图片识别失败");
  return data.text.trim();
}

export function ExercisePanel({
  theme,
  lesson,
  blueprint,
  blueprintStatus,
  blueprintError,
  onRequestBatch,
  sent,
  sentBankIds,
  onSend,
}: ExercisePanelProps) {
  const [tab, setTab] = useState<Tab>("bank");
  const [textbookOpened, setTextbookOpened] = useState(false);
  const [selectedBankId, setSelectedBankId] = useState<string | null>(null);
  const [selectedTextbook, setSelectedTextbook] = useState<TextbookExercise | null>(null);
  const [openAnswerId, setOpenAnswerId] = useState<string | null>(null);
  const [customText, setCustomText] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const guideId = useId();
  const questionInput = useRef<QuestionInputHandle>(null);
  const [formulaEdit, setFormulaEdit] = useState<FormulaEdit | null>(null);
  const [pasteJob, setPasteJob] = useState<AbortController | null>(null);
  const [pasteNotice, setPasteNotice] = useState("");
  useEffect(() => () => pasteJob?.abort(), [pasteJob]);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageText, setImageText] = useState("");
  const [imageStatus, setImageStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [imageError, setImageError] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  const [purposeError, setPurposeError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const bankCount = blueprint?.exercises.length ?? 0;
  const firstBankId = blueprint?.exercises[0]?.id;
  const showQuestionEditor = tab === "custom" || (tab === "image" && imageStatus === "ready");
  const questionText = tab === "image" ? imageText : customText;
  const setQuestionText = tab === "image" ? setImageText : setCustomText;
  const limitLayout = useMemo(() => findFlattenedLimit(questionText), [questionText]);
  const missingFormula = questionText.includes(MISSING_FORMULA);
  const emptySlots = hasFormulaSlots(questionText);
  const questionBlocked = showQuestionEditor && (missingFormula || emptySlots || Boolean(pasteJob));

  useEffect(() => {
    if (tab === "bank" && listRef.current) listRef.current.scrollTop = 0;
  }, [firstBankId, tab]);

  const selectBankItem = (id: string) => {
    setSelectedBankId(selectedBankId === id ? null : id);
    setPurpose("");
    setPurposeError(null);
  };
  const needPurpose = lesson.scene === "middle";
  const hasTextbook = Boolean(lesson.volumeId && lesson.lessonId) && (needPurpose || lesson.collegeEntry === "catalog");
  const tabs: Array<[Tab, string]> = [["bank", "备选题"], ["custom", "自备题"], ["image", "图片题"]];
  if (hasTextbook) tabs.splice(1, 0, ["textbook", "教材习题"]);
  const bankItem = blueprint?.exercises.find((e) => e.id === selectedBankId) ?? null;

  let currentDraft: ExerciseDraft | null = null;
  if (tab === "bank" && bankItem) {
    currentDraft = { text: bankItem.text, answer: bankItem.answer, source: "bank", bankId: bankItem.id };
  } else if (tab === "textbook" && selectedTextbook?.text) {
    currentDraft = {
      text: formatTextbookExercise(selectedTextbook),
      source: "textbook",
      textbookQuestionId: selectedTextbook.id,
    };
  } else if (showQuestionEditor && questionText.trim()) {
    currentDraft = { text: questionText.trim(), source: tab };
  }

  const cancelPaste = () => {
    pasteJob?.abort();
    setPasteJob(null);
  };

  const handleRecognize = async (file: File) => {
    cancelPaste();
    setPasteNotice("");
    setImageError(null);
    setImageDataUrl(null);
    setImageText("");
    setImageStatus("loading");
    try {
      const dataUrl = await compressImage(file);
      setImageDataUrl(dataUrl);
      setImageText(await recognizeQuestion(dataUrl));
      setImageStatus("ready");
    } catch (err) {
      setImageStatus("error");
      setImageError(err instanceof Error ? err.message : "识别失败");
    }
  };

  const handleQuestionPaste = async (clipboard: DataTransfer, range: QuestionRange) => {
    const input = questionInput.current;
    if (pasteJob || !input) return;
    setPasteNotice("");
    const parts = readExercisePaste(clipboard) ?? [clipboard.getData("text/plain")];
    if (parts.every(part => typeof part === "string")) {
      const text = parts.join("");
      if (text) input.replace(range, text);
      return;
    }

    const job = new AbortController();
    setPasteJob(job);
    const fragments: string[] = [];
    let failure = "";
    try {
      for (const part of parts) {
        if (typeof part === "string") {
          fragments.push(part);
        } else if (part.image) {
          try {
            const image = await compressImage(part.image, job.signal);
            fragments.push(await recognizeQuestion(image, job.signal));
          } catch (err) {
            failure = err instanceof Error ? err.message : "图片识别失败";
            fragments.push(MISSING_FORMULA);
          }
        } else {
          fragments.push(MISSING_FORMULA);
        }
        if (job.signal.aborted) return;
      }
      if (fragments.every(fragment => !fragment.trim() || fragment === MISSING_FORMULA)) {
        setPasteNotice((failure || "剪贴板没有附上公式内容") + "。请重新粘贴截图或公式。");
        return;
      }
      input.replace(range, fragments.join(""), false);
      if (!fragments.includes(MISSING_FORMULA)) setPasteNotice("图片已转成题面，请核对公式后发送。");
    } finally {
      if (!job.signal.aborted) setPasteJob(null);
    }
  };

  const handleSend = () => {
    if (!currentDraft || questionBlocked) return;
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
    if (tab === "bank") setSelectedBankId(null);
    if (tab === "textbook") setSelectedTextbook(null);
    if (showQuestionEditor) {
      setQuestionText("");
      setPasteNotice("");
    }
    if (tab === "image") {
      setImageDataUrl(null);
      setImageStatus("idle");
    }
  };

  const applyLimitLayout = (replacement: string) => {
    const input = questionInput.current;
    if (!input || !limitLayout || pasteJob) return;
    input.replace(limitLayout, replacement);
    setPasteNotice("");
  };

  const openFormulaEditor = (start: number, end: number) => {
    if (pasteJob) return;
    if (limitLayout && limitLayout.start <= start && end <= limitLayout.end) {
      const [formula] = splitMath(limitLayout.quotient);
      setFormulaEdit({ start: limitLayout.start, end: limitLayout.end, latex: formula.value, display: false });
      return;
    }
    const marker = questionText.lastIndexOf(MISSING_FORMULA, start);
    if (marker >= 0 && end <= marker + MISSING_FORMULA.length && (start !== end || start < marker + MISSING_FORMULA.length)) {
      setFormulaEdit({ start: marker, end: marker + MISSING_FORMULA.length, latex: "", display: false });
      return;
    }
    const formulas = splitMath(questionText).filter(part => part.kind === "math");
    const existing = formulas.find(part =>
      part.start <= start && end <= part.end && (start !== end || (part.start < start && start < part.end)),
    );
    if (existing) {
      setFormulaEdit({ start: existing.start, end: existing.end, latex: existing.value, display: existing.display });
    } else {
      // A replacement crossing an existing formula must also replace its opening and closing delimiters.
      const overlap = formulas.filter(part => start < end && start < part.end && part.start < end);
      const from = Math.min(start, overlap[0]?.start ?? start);
      const to = Math.max(end, overlap.at(-1)?.end ?? end);
      const selected = questionText.slice(from, to);
      const latex = selected === MISSING_FORMULA ? "" : splitMath(selected).map(part => part.value).join("");
      setFormulaEdit({ start: from, end: to, latex, display: false });
    }
  };

  const saveFormula = (latex: string, display: boolean) => {
    const input = questionInput.current;
    if (!formulaEdit || !input) return;
    const { start, end } = formulaEdit;
    const original = questionText.slice(start, end);
    const dollar = original.startsWith("$") && original.endsWith("$");
    const [open, close] = display ? ["\\[", "\\]"] : ["\\(", "\\)"];
    const delimiter = display ? "$$" : "$";
    const formatted = dollar ? delimiter + latex + delimiter : open + latex + close;
    input.replace(formulaEdit, formatted);
    setPasteNotice("");
    setFormulaEdit(null);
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
        <div className={`grid ${hasTextbook ? "grid-cols-4" : "grid-cols-3"} rounded-lg p-0.5 gap-0.5`} style={{ background: theme.inputBg, border: `1px solid ${theme.inputBorder}` }} role="tablist">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                if (showQuestionEditor && id !== tab) {
                  cancelPaste();
                  setPasteNotice("");
                }
                if (id === "textbook") setTextbookOpened(true);
                if (id !== tab && (id === "textbook" || tab === "textbook")) {
                  setSelectedTextbook(null);
                  setPurpose("");
                  setPurposeError(null);
                }
                setTab(id);
              }}
              className="py-1 rounded-md text-xs font-medium transition-all"
              style={{ background: tab === id ? theme.accentColor : "transparent", color: tab === id ? "#fff" : theme.bodyText }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "bank" && bankCount > 0 && (
        <div className="flex shrink-0 items-center justify-between px-3 pt-2">
          <span role="status" className="text-[11px] font-semibold" style={{ color: theme.mutedText }}>
            {blueprintStatus === "streaming" ? `已就绪 ${bankCount}/${EXERCISES_PER_BATCH} 道，可先发题` : `本批 ${bankCount} 道`}
          </span>
          <button
            type="button"
            onClick={onRequestBatch}
            disabled={blueprintStatus === "loading" || blueprintStatus === "streaming"}
            className="rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-60"
            style={{ color: theme.accentColor, borderColor: theme.inputBorder }}
          >
            {blueprintStatus === "loading" ? "换题中…" : blueprintStatus === "error" ? "重试换一批" : "换一批"}
          </button>
        </div>
      )}

      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1.5" style={{ scrollbarWidth: "thin" }}>
        {tab === "bank" && (
          <>
            {blueprintStatus === "loading" && bankCount === 0 && (
              <p role="status" className="text-xs py-4 text-center" style={{ color: theme.mutedText }}>
                正在根据本课生成备选题…
              </p>
            )}
            {blueprintStatus === "error" && (
              <div role="alert" className="text-xs py-2 text-center space-y-2" style={{ color: theme.mutedText }}>
                <p>{blueprintError ?? "备选题生成失败，请重试。"}{bankCount > 0 && " 仍可使用当前这批题。"}</p>
                {bankCount === 0 && <button type="button" onClick={onRequestBatch} className="underline" style={{ color: theme.accentColor }}>重试</button>}
              </div>
            )}
            {blueprintStatus === "ready" && blueprint?.exercises.length === 0 && (
              <p className="text-xs py-4 text-center" style={{ color: theme.mutedText }}>
                本课暂无备选题。 <button type="button" onClick={onRequestBatch} className="underline" style={{ color: theme.accentColor }}>重新生成</button>
              </p>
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
                  onClick={() => selectBankItem(ex.id)}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      selectBankItem(ex.id);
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
            {bankCount > 0 && (
              <p className="text-[10px] pt-1" style={{ color: theme.mutedText, opacity: 0.75 }}>
                备选题与参考答案由 AI 按本课生成，使用前请核对。
              </p>
            )}
          </>
        )}

        {textbookOpened && lesson.volumeId && lesson.lessonId && (
          <div hidden={tab !== "textbook"} className="space-y-1.5">
            <TextbookExercisePicker
              theme={theme}
              volumeId={lesson.volumeId}
              lessonId={lesson.lessonId}
              lessonScopeLabel={lesson.teachingPoint ? "本节" : "本课"}
              selectedId={selectedTextbook?.id}
              sentIds={new Set(sent.flatMap((exercise) => exercise.textbookQuestionId ? [exercise.textbookQuestionId] : []))}
              onSelect={(question) => {
                setSelectedTextbook(question);
                setPurpose("");
                setPurposeError(null);
              }}
            />
          </div>
        )}

        {tab === "image" && (
          <div className="space-y-1.5">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              disabled={imageStatus === "loading"}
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
          </div>
        )}

        {showQuestionEditor && (
          <div key={tab} className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-auto text-xs font-semibold" style={{ color: theme.bodyText }}>{tab === "image" ? "识别结果" : "题面"}</span>
              <button type="button" aria-expanded={guideOpen} aria-controls={guideId}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium hover:underline focus-visible:outline-2"
                style={{ color: theme.accentColor }} onClick={() => setGuideOpen(open => !open)}>
                操作引导<ChevronDown size={14} aria-hidden="true" className={guideOpen ? "rotate-180" : undefined} />
              </button>
              <button type="button" aria-haspopup="dialog" disabled={Boolean(pasteJob)}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-50"
                style={{ color: theme.accentColor, borderColor: theme.inputBorder }}
                onMouseDown={event => event.preventDefault()} onClick={() => {
                  const range = questionInput.current?.getSelection();
                  if (range) openFormulaEditor(range.start, range.end);
                }}><SquareFunction size={14} aria-hidden="true" />编辑公式</button>
            </div>
            <ol id={guideId} aria-label={tab === "image" ? "图片题操作步骤" : "自备题操作步骤"} hidden={!guideOpen}
              className="list-decimal space-y-1.5 rounded-lg border py-2 pr-3 pl-7 text-xs leading-relaxed marker:font-semibold"
              style={inputStyle}>
              {tab === "image"
                ? <li>对照上方原图<strong>核对识别结果</strong>，在题面中直接修改文字、题号和条件。</li>
                : <li>在题面框<strong>输入或粘贴题目</strong>。可以从 Word、PDF 或网页复制整题，也可以直接粘贴公式截图进行识别。</li>}
              <li>把光标放在需要公式的位置，点<strong>「编辑公式」</strong>，选择模板或切换到 LaTeX 输入。
                {lesson.scene === "college" ? "「分式极限」模板依次填变量、趋近值、分子和分母。" : "「分式」模板先填分子，再填分母。"}
                按 <kbd className="rounded border px-1 font-mono" style={{ borderColor: theme.inputBorder }}>Tab</kbd> 切换方框，填完点「插入题目」。
              </li>
              <li><strong>对照原题核对排版</strong>。点题面中的公式可修改。遇到排版提示，按原题选「用分式」或「用乘积」。选中{MISSING_FORMULA}再点「编辑公式」可补全缺失的公式。</li>
              <li>{needPurpose && "填写「选题用意」，说明这道题想检查什么。"}确认题面后，点<strong>「发给学生」</strong>。</li>
            </ol>
            <QuestionInput
              ref={questionInput}
              label={tab === "image" ? "图片题识别结果" : "自备题目"}
              value={questionText}
              onChange={value => { setQuestionText(value); setPasteNotice(""); }}
              onPaste={handleQuestionPaste}
              onEditFormula={openFormulaEditor}
              readOnly={Boolean(pasteJob)}
              style={inputStyle}
            />
            {pasteJob && (
              <div className="flex items-center gap-2 text-xs" style={{ color: theme.mutedText }}>
                <span role="status">正在识别粘贴的图片…</span>
                <button type="button" className="underline" onClick={cancelPaste}>取消识别</button>
              </div>
            )}
            {pasteNotice && <p role="status" className="text-xs" style={{ color: theme.mutedText }}>{pasteNotice}</p>}
            {limitLayout && !pasteJob && (
              <fieldset className="space-y-1.5 text-xs" style={{ color: theme.bodyText }}>
                <legend>这段文字缺少运算符，请选择原题排版</legend>
                <div className="flex flex-wrap gap-1.5">
                  {([["用分式", limitLayout.quotient], ["用乘积", limitLayout.product]] as const).map(([label, replacement]) => (
                    <button key={label} type="button" aria-label={label} onClick={() => applyLimitLayout(replacement)}
                      className="flex items-center gap-1.5 rounded-md border px-2 py-1.5" style={inputStyle}>
                      <span>{label}</span><MathText text={replacement} />
                    </button>
                  ))}
                  <button type="button" aria-haspopup="dialog" className="rounded-md border px-2 py-1.5" style={inputStyle}
                    onClick={() => openFormulaEditor(limitLayout.start, limitLayout.end)}>自己编辑</button>
                </div>
              </fieldset>
            )}
            {missingFormula && (
              <p role="status" className="text-xs" style={{ color: theme.mutedText }}>点题面中的【待补公式】，再点「编辑公式」补全，也可以选中后粘贴截图。</p>
            )}
            {emptySlots && (
              <p role="status" className="text-xs" style={{ color: theme.mutedText }}>题面还有未填写的公式空位。请选中公式，点「编辑公式」补全。</p>
            )}
          </div>
        )}

      </div>

      {formulaEdit && <FormulaEditor initial={formulaEdit} theme={theme} onSave={saveFormula} onCancel={() => setFormulaEdit(null)} />}

      {/* ===== 发送区 ===== */}
      <div className="px-3 pb-3 pt-1.5 shrink-0 space-y-1.5 border-t" style={{ borderColor: theme.inputBorder }}>
        {needPurpose && (
          <>
            <textarea
              value={currentDraft ? purpose : ""}
              onChange={(e) => {
                setPurpose(e.target.value);
                if (purposeError) setPurposeError(null);
              }}
              disabled={!currentDraft}
              placeholder={currentDraft ? "为什么在这里出这道题？想培养或检查什么能力？（必填）" : "先选择或输入一道题"}
              rows={2}
              aria-label="选题用意"
              aria-invalid={currentDraft && purposeError ? true : undefined}
              className="w-full rounded-lg border px-2.5 py-1.5 text-[12px] leading-snug resize-none disabled:opacity-50"
              style={{ ...inputStyle, borderColor: currentDraft && purposeError ? "#DC2626" : theme.inputBorder }}
            />
            {currentDraft && purposeError && <p className="text-[11px]" style={{ color: "#DC2626" }} role="alert">{purposeError}</p>}
          </>
        )}
        <button
          type="button"
          onClick={handleSend}
          disabled={!currentDraft || questionBlocked || (needPurpose && !purpose.trim())}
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
