"use client";

// ============================================================
// 开课设置（功能清单第 1、2、3、4、5 项）—— 三屏向导
//   第 1 屏：选择入口（小学数学 / 中学数学 / 大学数学）
//   第 2 屏：选择讲授内容
//            小学：自拟课题；中学：学段 + 三栏（册别 → 单元 → 课时）
//            大学：教材 → 章 → 节 → 试讲知识点，或自拟知识点
//   第 3 屏：中学必填育人目标；各场景都可选填补充材料
// 完成后交给上层进入「认识班级学生」
// ============================================================

import { useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import Image from "next/image";
import { Upload } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ThemePreset } from "@/lib/theme";
import {
  CURRICULUM_STANDARDS,
  STANDARD_VERIFIED,
  STAGE_LABELS,
  getVolumesByStage,
  findVolume,
  type SchoolStage,
} from "@/lib/math/curriculum";
import { SCENES } from "@/lib/math/scenes";
import { checkTeachingGoal, GOAL_EXAMPLES } from "@/lib/math/text-check";
import { COLLEGE_TEXTBOOKS, findCollegeTextbook, getCollegeLessonOptions, resolveCollegeLesson, type CollegeSubdivision } from "@/lib/math/college-catalog";
import type { LessonContext, SceneId } from "@/lib/math/types";
import { CollegeSubdivisionEditor } from "@/components/math/college-subdivision-editor";
import { SceneIcon } from "@/components/math/scene-icon";
import { PAPER, PaperSteps } from "@/components/math/paper";
import { getTextbookLink } from "@/lib/math/textbook-pages";
import { appendMaterial, MATERIAL_ACCEPT, MATERIAL_CHAR_LIMIT, MATERIAL_FILE_MB } from "@/lib/math/lesson-materials";
import { readLessonMaterial } from "@/lib/math/read-lesson-material";

const TOPIC_EXAMPLES = ["极限", "导数的定义", "一致连续", "线性无关", "特征值与特征向量", "条件概率"];
const PRIMARY_TOPIC_EXAMPLES = ["表内乘法", "认识分数", "长方形的面积"];
const EMPTY_SUBDIVISION: CollegeSubdivision = { enabled: false, selectedId: 1, points: [{ id: 1, text: "" }] };

const ENTRY_COVERS = {
  middle: [
    { id: "j7a", label: "七年级上册" },
    { id: "s1a", label: "必修第一册" },
  ],
  college: [{ id: "ode4", label: "常微分方程（第四版）" }],
} as const satisfies Partial<Record<SceneId, readonly { id: string; label: string }[]>>;

type WizardStep = 1 | 2 | 3;

interface LessonSetupProps {
  theme: ThemePreset;
  isStarting: boolean;
  onStart: (lesson: LessonContext) => void;
}

export function LessonSetup({ theme, isStarting, onStart }: LessonSetupProps) {
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [scene, setScene] = useState<SceneId>("middle");
  const [primaryTopic, setPrimaryTopic] = useState("");
  // ---- 中学 ----
  const [stage, setStage] = useState<SchoolStage>("junior");
  const [volumeId, setVolumeId] = useState<string>("");
  const [unitId, setUnitId] = useState<string>("");
  const [lessonId, setLessonId] = useState<string>("");
  const [goal, setGoal] = useState("");
  const [goalError, setGoalError] = useState<string | null>(null);
  // ---- 大学 ----
  const [collegeEntry, setCollegeEntry] = useState<"catalog" | "topic">("catalog");
  const [collegeTopic, setCollegeTopic] = useState("");
  const [bookId, setBookId] = useState<string>(COLLEGE_TEXTBOOKS[0]?.id ?? "");
  const [chapterId, setChapterId] = useState<string>("");
  const [sectionId, setSectionId] = useState<string>("");
  const [scopeId, setScopeId] = useState("");
  const [subdivisions, setSubdivisions] = useState<Record<string, CollegeSubdivision>>({});
  // ---- 通用 ----
  const [material, setMaterial] = useState<{ text: string; feedback: string[] }>({ text: "", feedback: [] });
  const notes = material.text;
  const [notesOpen, setNotesOpen] = useState(false);
  const [readingFile, setReadingFile] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  // ---- 对应课标弹窗 ----
  const [standardOpen, setStandardOpen] = useState(false);
  const [standardLoading, setStandardLoading] = useState(false);
  const [standardTitle, setStandardTitle] = useState<string | null>(null);
  const [standardText, setStandardText] = useState<string | null>(null);
  const [standardError, setStandardError] = useState<string | null>(null);
  // ---- 育人目标 AI 批阅 ----
  const [goalReview, setGoalReview] = useState("");
  const [goalReviewing, setGoalReviewing] = useState(false);
  const [goalReviewError, setGoalReviewError] = useState<string | null>(null);
  const [goalAtReview, setGoalAtReview] = useState<string | null>(null);

  const volumes = useMemo(() => getVolumesByStage(stage), [stage]);
  const volume = findVolume(volumeId);
  const unit = volume?.units.find((u) => u.id === unitId);
  const lesson = unit?.lessons.find((l) => l.id === lessonId);

  const book = findCollegeTextbook(bookId);
  const chapter = book?.chapters.find((c) => c.id === chapterId);
  const section = chapter?.sections.find((s) => s.id === sectionId);
  const scopeOptions = book && chapter && section ? getCollegeLessonOptions(book, chapter, section) : [];
  const selectedScope = scopeOptions.find((option) => option.id === scopeId);
  const subdivision = subdivisions[scopeId] ?? EMPTY_SUBDIVISION;
  const catalogLesson = resolveCollegeLesson(selectedScope?.lesson, subdivision);
  const missingCatalogContent = subdivision.enabled ? "请填写选中的细分知识点" : "请选择试讲范围";
  const usingCollegeCatalog = scene === "college" && collegeEntry === "catalog";
  const topic = scene === "primary" ? primaryTopic : collegeTopic;
  const setTopic = scene === "primary" ? setPrimaryTopic : setCollegeTopic;

  const contentReady =
    scene === "middle"
      ? Boolean(volume && unit && lesson)
      : usingCollegeCatalog
        ? Boolean(catalogLesson)
        : topic.trim().length > 0;

  /** 第 3 屏顶部显示的已选内容 */
  const chosenPath = scene === "middle"
      ? volume && unit && lesson
        ? [`${STAGE_LABELS[stage]} · ${volume.grade}${volume.volume}`, unit.title, lesson.title]
        : []
      : usingCollegeCatalog
        ? book && chapter && section && catalogLesson
          ? [
              book.title, chapter.title, `${section.optional ? "*" : ""}${section.no} ${section.title}`,
              catalogLesson.parentTeachingPoint, catalogLesson.teachingPoint ?? "讲整节",
            ].filter((label) => label !== undefined)
          : []
        : topic.trim()
          ? [scene === "primary" ? "小学数学试讲" : "自拟知识点", topic.trim()]
          : [];

  const importMaterials = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length || readingFile) return;
    setMaterial((current) => ({ ...current, feedback: [] }));
    for (const file of files) {
      setReadingFile(file.name);
      try {
        const content = await readLessonMaterial(file);
        setMaterial((current) => {
          const result = appendMaterial(current.text, file.name, content);
          return { text: result.text, feedback: [...current.feedback, `${file.name} · ${result.notice ?? "已导入"}`] };
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "读取失败，请重试。";
        setMaterial((current) => ({ ...current, feedback: [...current.feedback, `${file.name} · ${message}`] }));
      }
    }
    setReadingFile("");
  };

  const handleFinish = () => {
    if (readingFile) return;
    if (scene === "middle") {
      if (!volume || !unit || !lesson) return;
      const check = checkTeachingGoal(goal);
      if (!check.ok) {
        setGoalError(check.message ?? "请填写育人目标");
        return;
      }
      onStart({
        scene: "middle",
        stage,
        volumeId: volume.id,
        lessonId: lesson.id,
        volumeLabel: `${volume.edition} ${volume.grade}${volume.volume}`,
        unitTitle: unit.title,
        lessonTitle: lesson.title,
        isLegacyEdition: !volume.isCurrentEdition,
        standard: CURRICULUM_STANDARDS[stage],
        title: lesson.title,
        goal: goal.trim(),
        notes: notes.trim() || undefined,
      });
      return;
    }
    if (usingCollegeCatalog) {
      if (catalogLesson) onStart({ ...catalogLesson, notes: notes.trim() || undefined });
      return;
    }
    const t = topic.trim();
    if (!t) return;
    onStart({ scene, collegeEntry: scene === "college" ? "topic" : undefined, topic: t, title: t, notes: notes.trim() || undefined });
  };

  const inputStyle = { background: theme.inputBg, borderColor: theme.inputBorder, color: theme.bodyText };

  /** 拉取当前课时对应的课标原文摘录并打开弹窗 */
  const openStandardDialog = async () => {
    setStandardOpen(true);
    setStandardLoading(true);
    setStandardError(null);
    setStandardText(null);
    setStandardTitle(null);
    try {
      const lessonPayload = {
        scene: "middle" as const,
        stage,
        volumeId: volume?.id,
        volumeLabel: volume ? `${volume.edition} ${volume.grade}${volume.volume}` : undefined,
        unitTitle: unit?.title,
        lessonTitle: lesson?.title,
        title: lesson?.title ?? "",
      };
      const res = await fetch("/api/standard-context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lesson: lessonPayload }),
      });
      const data = (await res.json()) as { title: string | null; text: string | null; error?: string };
      if (!res.ok) {
        setStandardError(data.error ?? "获取课标失败，请稍后重试");
        return;
      }
      if (!data.text) {
        setStandardError("未匹配到对应课标，请检查所选课时");
        return;
      }
      setStandardTitle(data.title);
      setStandardText(data.text);
    } catch {
      setStandardError("网络异常，获取课标失败");
    } finally {
      setStandardLoading(false);
    }
  };

  /** AI 批阅当前育人目标：只点评与给修改方向，不代写（SSE 流式） */
  const runGoalReview = async () => {
    const text = goal.trim();
    if (!text || goalReviewing) return;
    setGoalReviewing(true);
    setGoalReviewError(null);
    setGoalReview("");
    setGoalAtReview(text);
    try {
      const lessonPayload = {
        scene: "middle" as const,
        stage,
        volumeId: volume?.id,
        volumeLabel: volume ? `${volume.edition} ${volume.grade}${volume.volume}` : undefined,
        unitTitle: unit?.title,
        lessonTitle: lesson?.title,
        title: lesson?.title ?? "",
      };
      const res = await fetch("/api/goal-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lesson: { ...lessonPayload, notes: notes.trim() || undefined }, goal: text }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "批阅请求失败，请稍后重试");
      }
      const reader = res.body?.getReader();
      if (!reader) throw new Error("无法读取批阅结果");

      const decoder = new TextDecoder();
      let buffer = "";
      let full = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const data = JSON.parse(line.slice(6)) as { content?: string; type?: string; error?: string };
            if (data.error) {
              setGoalReviewError(`批阅失败：${data.error}`);
              return;
            }
            if (data.content) {
              full += data.content;
              setGoalReview(full);
            }
          } catch {
            /* 忽略无法解析的行 */
          }
        }
      }
      if (!full) setGoalReviewError("批阅结果为空，请稍后重试");
    } catch (err) {
      setGoalReviewError(err instanceof Error ? err.message : "批阅失败，请稍后重试");
    } finally {
      setGoalReviewing(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 min-h-0 flex-1" data-testid="setup-wizard" data-step={wizardStep}>
      {/* 壹贰叁肆步骤（第 4 步「认识学生」在下一页） */}
      <PaperSteps current={wizardStep - 1} scene={scene} />

      <div className="flex-1 min-h-0 overflow-y-auto pr-1" style={{ scrollbarWidth: "thin" }}>
        {/* ===================== 第 1 屏：选择入口 ===================== */}
        {wizardStep === 1 && (
          <div className="space-y-4">
            <StepTitle theme={theme} title="选择入口" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="入口">
              {(Object.keys(SCENES) as SceneId[]).map((id) => {
                const cfg = SCENES[id];
                const active = scene === id;
                const ink = id === "college" ? PAPER.sage : PAPER.rust;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-scene={id}
                    onClick={() => setScene(id)}
                    onDoubleClick={() => {
                      setScene(id);
                      setWizardStep(2);
                    }}
                    className="@container min-w-0 text-left rounded overflow-hidden transition-all cursor-pointer hover:-translate-y-0.5"
                    style={{
                      background: "#fff",
                      border: `1px solid ${active ? ink : PAPER.edge}`,
                      boxShadow: active ? `0 4px 14px ${ink}24` : "0 2px 6px rgba(80,50,30,0.08)",
                    }}
                  >
                    <span className="flex h-full flex-col @min-[23rem]:flex-row">
                      <span className="min-w-0 flex-1 px-4 py-4">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1" style={{ color: ink }}>
                          <SceneIcon scene={id} color="currentColor" size={22} />
                          <span className="text-[21px] font-bold" style={{ fontFamily: PAPER.serif, color: active ? ink : PAPER.ink }}>{cfg.name}</span>
                          <span aria-hidden="true" className="ml-auto whitespace-nowrap font-serif text-xs italic">{id === "primary" ? "½ + ½ = 1" : id === "middle" ? "a² + b² = c²" : "∫₀¹ f(x) dx"}</span>
                        </span>
                        <span className="block text-[13px] mt-2 leading-relaxed" style={{ color: PAPER.body }}>{cfg.description}</span>
                        <span className="block text-xs mt-1.5 leading-relaxed" style={{ color: PAPER.muted }}>{cfg.focus}</span>
                      </span>
                      <span
                        className="math-grid flex items-center justify-center gap-3 px-2.5 py-3 transition-colors @min-[23rem]:order-first @min-[23rem]:w-40 @min-[23rem]:shrink-0"
                        style={{ backgroundColor: active ? ink : id === "college" ? PAPER.sageSoft : PAPER.spine, color: active ? "#fff" : ink }}
                      >
                        {id === "primary" ? (
                          <Image src="/classroom-primary-preview.webp" alt="小学数学课堂" width={360} height={202}
                            unoptimized draggable={false} className="h-24 max-w-full rounded-sm object-cover shadow-sm" />
                        ) : ENTRY_COVERS[id].map((cover) => (
                          <span key={cover.id} className="flex min-w-0 flex-col items-center gap-1.5">
                            <Image src={`/textbook-covers/${cover.id}.webp`} alt={`${cover.label}封面`} width={208} height={294} unoptimized draggable={false} className="h-20 w-auto rounded-[2px] object-contain shadow-sm @min-[23rem]:h-[90px]" />
                            <span aria-hidden="true" className="text-center text-[11px] leading-tight">{cover.label}</span>
                          </span>
                        ))}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ===================== 第 2 屏：选择讲授内容 ===================== */}
        {wizardStep === 2 && scene === "middle" && (
          <div className="space-y-3">
            <div className="flex items-end justify-between gap-3 flex-wrap">
              <StepTitle theme={theme} title="选择课时（人教版）" hint="依次点选册别、单元、课时" />
              <Segmented
                theme={theme}
                ariaLabel="学段"
                value={stage}
                options={(Object.keys(STAGE_LABELS) as SchoolStage[]).map((s) => ({ value: s, label: `${STAGE_LABELS[s]}${s === "junior" ? "（重点）" : ""}` }))}
                onChange={(v) => {
                  setStage(v as SchoolStage);
                  setVolumeId("");
                  setUnitId("");
                  setLessonId("");
                }}
              />
            </div>
            <ThreeColumns theme={theme}>
              <PickColumn
                theme={theme}
                title="册别"
                testId="col-volume"
                items={volumes.map((v) => ({ id: v.id, label: `${v.grade}${v.volume}` }))}
                selectedId={volumeId}
                onSelect={(id) => {
                  setVolumeId(id);
                  setUnitId("");
                  setLessonId("");
                }}
              />
              <PickColumn
                theme={theme}
                title="单元"
                testId="col-unit"
                items={volume?.units.map((u) => ({ id: u.id, label: u.title })) ?? []}
                selectedId={unitId}
                emptyText="先选册别"
                onSelect={(id) => {
                  setUnitId(id);
                  setLessonId("");
                }}
              />
              <PickColumn
                theme={theme}
                title="课时"
                testId="col-lesson"
                items={unit?.lessons.map((l) => ({ id: l.id, label: l.title })) ?? []}
                selectedId={lessonId}
                emptyText="先选单元"
                onSelect={setLessonId}
              />
            </ThreeColumns>
            {volume && (
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <p className="text-[11px] leading-snug" style={{ color: theme.mutedText }}>
                  {volume.edition} · 对照{CURRICULUM_STANDARDS[stage]}{STANDARD_VERIFIED[stage] ? "" : "（待核对）"}
                </p>
                <TextbookButton
                  theme={theme}
                  volumeId={volume.id}
                  itemId={lesson?.id}
                  label={lesson ? `查看教材 · ${lesson.title}` : `查看${volume.grade}${volume.volume}电子课本`}
                />
              </div>
            )}
          </div>
        )}

        {wizardStep === 2 && scene !== "middle" && (
          <div className="space-y-3">
            <div className="flex items-end justify-between gap-3 flex-wrap">
              <StepTitle
                theme={theme}
                title={scene === "primary" ? "填写小学试讲课题" : "选择讲解内容"}
                hint={usingCollegeCatalog ? "可以讲整节，也可以选一个知识点直接试讲或继续细分。" : undefined}
              />
              {scene === "college" && (
                <Segmented
                  theme={theme}
                  ariaLabel="讲解入口"
                  value={collegeEntry}
                  options={[
                    { value: "catalog", label: "教材目录" },
                    { value: "topic", label: "自拟知识点" },
                  ]}
                  onChange={(v) => setCollegeEntry(v as "catalog" | "topic")}
                />
              )}
            </div>
            {usingCollegeCatalog ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex min-w-0 items-center gap-2 text-xs font-semibold" style={{ color: theme.mutedText }}>
                    教材
                    <select
                      data-testid="col-book"
                      value={bookId}
                      onChange={(event) => {
                        setBookId(event.target.value);
                        setChapterId("");
                        setSectionId("");
                        setScopeId("");
                      }}
                      className="min-w-0 rounded-lg border px-2 py-1.5 text-sm" style={inputStyle}
                    >
                      {COLLEGE_TEXTBOOKS.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                    </select>
                  </label>
                  {book && <TextbookButton theme={theme} volumeId={book.id} itemId={section?.id} label={section ? "查看本节教材" : "查看电子课本"} />}
                </div>
                <ThreeColumns theme={theme}>
                  <PickColumn
                    theme={theme}
                    title="章"
                    testId="col-chapter"
                    mobileSelect
                    items={book?.chapters.map((c) => ({ id: c.id, label: c.title })) ?? []}
                    selectedId={chapterId}
                    emptyText="先选教材"
                    onSelect={(id) => {
                      if (chapterId === id) return;
                      setChapterId(id);
                      setSectionId("");
                      setScopeId("");
                    }}
                  />
                  <PickColumn
                    theme={theme}
                    title="节"
                    testId="col-section"
                    mobileSelect
                    items={chapter?.sections.map((s) => ({ id: s.id, label: `${s.optional ? "*" : ""}${s.no} ${s.title}` })) ?? []}
                    selectedId={sectionId}
                    emptyText="先选章"
                    onSelect={(id) => {
                      if (sectionId === id) return;
                      setSectionId(id);
                      setScopeId("");
                    }}
                  />
                  <PickColumn
                    theme={theme}
                    title={section?.suggestedTopics ? "建议知识点" : section ? "教材小节" : "试讲知识点"}
                    testId="col-teaching-point"
                    items={scopeOptions}
                    selectedId={scopeId}
                    emptyText="先选节"
                    onSelect={setScopeId}
                  />
                </ThreeColumns>
                {selectedScope?.lesson.teachingPoint && (
                  <CollegeSubdivisionEditor
                    theme={theme}
                    parentPoint={selectedScope.lesson.teachingPoint}
                    subdivision={subdivision}
                    onChange={(next) => setSubdivisions((current) => ({ ...current, [scopeId]: next }))}
                  />
                )}
                {book && (
                  <p className="text-[11px] leading-snug" style={{ color: theme.mutedText }}>
                    {book.label}{section?.optional ? " · 本节为教材标 * 的选学内容" : ""}
                  </p>
                )}
              </>
            ) : (
              <div className="space-y-2.5">
                <input
                  id="setup-topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  aria-label={scene === "primary" ? "小学试讲课题" : "自拟知识点"}
                  placeholder={scene === "primary" ? "输入想试讲的课题，如「认识分数」" : "输入一个想讲的知识点，如「极限」"}
                  maxLength={60}
                  className="w-full rounded-xl border px-4 py-3 text-sm"
                  style={inputStyle}
                />
                <div className="flex flex-wrap gap-1.5">
                  {(scene === "primary" ? PRIMARY_TOPIC_EXAMPLES : TOPIC_EXAMPLES).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTopic(t)}
                      className="px-3 py-1 rounded-full text-xs border transition-colors"
                      style={{ borderColor: theme.inputBorder, color: theme.mutedText, background: "rgba(255,255,255,0.8)" }}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                {scene === "college" && <p className="text-[11px]" style={{ color: theme.mutedText }}>
                  不需要先上传讲稿。虚拟同学会根据你讲的内容，在讲完一个片段后追问。
                </p>}
              </div>
            )}
          </div>
        )}

        {/* ===================== 第 3 屏：育人目标 / 补充材料 ===================== */}
        {wizardStep === 3 && (
          <div className="space-y-4">
            <div
              className="rounded-xl px-4 py-3 text-sm"
              style={{ background: theme.accentLight, color: theme.bodyText }}
              data-testid="chosen-path"
            >
              <span className="text-xs" style={{ color: theme.mutedText }}>已选：</span>
              {chosenPath.map((p, i) => (
                <span key={i}>
                  {i > 0 && <span className="mx-1.5" style={{ color: theme.mutedText }}>›</span>}
                  {i === chosenPath.length - 1 ? <b style={{ color: theme.accentColor }}>{p}</b> : p}
                </span>
              ))}
            </div>

            {scene === "middle" ? (
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <StepTitle theme={theme} title="这节课希望学生发展什么能力？" required />
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={openStandardDialog}
                      className="rounded-lg border px-2.5 py-1 text-xs font-medium transition-opacity hover:opacity-80"
                      style={{ borderColor: `${theme.accentColor}4D`, color: theme.accentColor }}
                      aria-label="查看本节课对应的课标原文摘录"
                    >
                      对应课标 ↗
                    </button>
                    <button
                      type="button"
                      onClick={runGoalReview}
                      disabled={!goal.trim() || goalReviewing || Boolean(readingFile)}
                      className="rounded-lg border px-2.5 py-1 text-xs font-medium transition-opacity hover:opacity-80 disabled:opacity-40 disabled:cursor-not-allowed"
                      style={{ borderColor: `${theme.accentColor}4D`, color: theme.accentColor }}
                      aria-label="让 AI 批阅你写的育人目标"
                      data-testid="goal-review-btn"
                    >
                      {goalReviewing ? "批阅中…" : "AI 批阅"}
                    </button>
                  </div>
                </div>
                <Textarea
                  id="setup-goal"
                  value={goal}
                  onChange={(e) => {
                    setGoal(e.target.value);
                    if (goalError) setGoalError(null);
                  }}
                  onBlur={() => {
                    if (goal.trim()) {
                      const check = checkTeachingGoal(goal);
                      setGoalError(check.ok ? null : check.message ?? null);
                    }
                  }}
                  placeholder={`由你自己写，例如：${GOAL_EXAMPLES[0]}`}
                  className="min-h-[104px] resize-none rounded-xl text-sm leading-relaxed"
                  aria-invalid={goalError ? true : undefined}
                  style={{ ...inputStyle, borderColor: goalError ? "#DC2626" : theme.inputBorder }}
                />
                {goalError ? (
                  <p className="text-xs" style={{ color: "#DC2626" }} role="alert">{goalError}</p>
                ) : (
                  <p className="text-[11px]" style={{ color: theme.mutedText }}>
                    写清楚具体能力，如运算能力、推理能力、模型观念、几何直观；下课后会对照它复盘。
                  </p>
                )}
                {(goalReviewing || goalReview || goalReviewError) && (
                  <div
                    className="rounded-xl px-4 py-3 text-sm leading-relaxed"
                    style={{ background: theme.accentLight, border: `1px solid ${theme.accentColor}33` }}
                    data-testid="goal-review-panel"
                    aria-live="polite"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-xs font-bold" style={{ color: theme.accentColor }}>
                        AI 批阅{goalReviewing && !goalReview ? "（正在点评…）" : ""}
                      </span>
                      {goalAtReview !== null && goal.trim() !== goalAtReview && (
                        <span className="text-[11px]" style={{ color: theme.mutedText }}>
                          目标已修改，可点击「AI 批阅」重新点评
                        </span>
                      )}
                    </div>
                    {goalReviewError ? (
                      <p style={{ color: "#DC2626" }}>{goalReviewError}</p>
                    ) : (
                      <p className="whitespace-pre-wrap" style={{ color: theme.bodyText }}>
                        {goalReview}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ) : scene === "college" ? (
              <p className="text-sm leading-relaxed" style={{ color: theme.bodyText }}>
                讲解时，虚拟同学会在你讲完一个片段后，从概念、辨析、改错、应用等角度追问。下一步可以先认识他们。
              </p>
            ) : null}

            {notesOpen ? (
              <div className="space-y-2">
                <StepTitle theme={theme} title="补充材料（可选）" />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <input ref={fileInput} type="file" multiple accept={MATERIAL_ACCEPT} onChange={importMaterials} disabled={Boolean(readingFile)} className="hidden" aria-label="选择补充材料文件" />
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    disabled={Boolean(readingFile)}
                    className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-60"
                    style={{ borderColor: theme.inputBorder, background: theme.inputBg, color: theme.accentColor }}
                  >
                    <Upload className="size-4" aria-hidden="true" /> 上传文件
                  </button>
                  <span className="text-xs" style={{ color: theme.mutedText }}>PDF、Word、PPT、TXT、Markdown，可多选，单个文件上限 {MATERIAL_FILE_MB} MB</span>
                </div>
                <label htmlFor="setup-notes" className="block text-sm" style={{ color: theme.bodyText }}>材料正文</label>
                <Textarea
                  id="setup-notes"
                  value={notes}
                  maxLength={MATERIAL_CHAR_LIMIT}
                  onChange={(event) => {
                    const text = event.target.value;
                    setMaterial((current) => ({ ...current, text }));
                  }}
                  placeholder="直接输入或粘贴讲稿、例题、课件要点。上传的文件正文也会追加在这里，可继续编辑。"
                  className="min-h-24 resize-y rounded-xl text-sm leading-relaxed"
                  style={inputStyle}
                />
                <div className="flex flex-wrap justify-between gap-2 text-xs" style={{ color: theme.mutedText }}>
                  <span>文件在本机提取文字，开课前可在此核对正文和公式。</span>
                  <span>{notes.length.toLocaleString("zh-CN")} / {MATERIAL_CHAR_LIMIT.toLocaleString("zh-CN")} 字</span>
                </div>
                <div role="status" className="space-y-1 break-words text-xs" style={{ color: theme.bodyText }}>
                  {material.feedback.map((message, index) => <p key={index}>{message}</p>)}
                  {readingFile && <p>正在读取「{readingFile}」…</p>}
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setNotesOpen(true)}
                className="text-sm font-semibold"
                style={{ color: theme.accentColor }}
              >
                ＋ 添加补充材料（可选）
              </button>
            )}
          </div>
        )}
      </div>

      {/* ===================== 底部导航 ===================== */}
      <div className="flex items-center gap-3 shrink-0">
        {wizardStep > 1 && (
          <button
            type="button"
            onClick={() => setWizardStep((s) => (s - 1) as WizardStep)}
            className="shrink-0 whitespace-nowrap rounded border px-3 py-3 text-sm font-semibold transition-all hover:shadow-sm sm:px-6"
            style={{ borderColor: PAPER.edge, color: PAPER.body, background: "#fffdf9", fontFamily: PAPER.serif }}
          >
            ← 上一步
          </button>
        )}
        {wizardStep < 3 ? (
          <button
            type="button"
            onClick={() => setWizardStep((s) => (s + 1) as WizardStep)}
            disabled={wizardStep === 2 && !contentReady}
            data-testid="wizard-next"
            className="ml-auto min-w-28 rounded px-3 py-3 text-sm font-bold shadow-md hover:shadow-lg transition-shadow disabled:opacity-50 disabled:cursor-not-allowed sm:px-12 sm:text-base"
            style={{ background: PAPER.rust, color: "#fff", fontFamily: PAPER.serif }}
          >
            {wizardStep === 2 && !contentReady
              ? scene === "middle"
                ? "请先选择课时"
                : usingCollegeCatalog
                  ? missingCatalogContent
                  : scene === "primary" ? "请先填写课题" : "请先输入知识点"
              : "下一步"}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleFinish}
            disabled={(scene === "middle" && !goal.trim()) || isStarting || Boolean(readingFile)}
            data-testid="start-class"
            className="ml-auto min-w-28 rounded px-3 py-3 text-sm font-bold shadow-md hover:shadow-lg transition-shadow disabled:opacity-50 disabled:cursor-not-allowed sm:px-12 sm:text-base"
            style={{ background: PAPER.rust, color: "#fff", fontFamily: PAPER.serif }}
          >
            {scene === "middle" && !goal.trim() ? "请先填写育人目标" : "下一步：认识学生"}
          </button>
        )}
      </div>

      {/* 对应课标弹窗 */}
      <Dialog open={standardOpen} onOpenChange={setStandardOpen}>
        <DialogContent className="flex h-[88vh] max-h-[88vh] w-[min(860px,94vw)] flex-col overflow-hidden sm:max-w-[860px]">
          <DialogHeader>
            <DialogTitle className="text-left">{standardTitle ?? "对应课标"}</DialogTitle>
            <DialogDescription className="text-left">
              本节课对应的课标原文摘录（内容要求、学业要求、教学提示与核心素养），可作为书写育人目标的依据。
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto pr-2" style={{ scrollbarWidth: "thin" }}>
            {standardLoading ? (
              <p className="py-10 text-center text-sm" style={{ color: theme.mutedText }}>正在获取课标…</p>
            ) : standardError ? (
              <p className="py-10 text-center text-sm" style={{ color: "#DC2626" }}>{standardError}</p>
            ) : standardText ? (
              parseStandardSections(standardText).map((sec) => (
                <section key={sec.heading} className="mb-5">
                  <h4 className="mb-1.5 text-sm font-bold" style={{ color: theme.accentColor }}>{sec.heading}</h4>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed" style={{ color: theme.bodyText }}>{sec.body}</p>
                </section>
              ))
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------- 小组件

/** 解析课标摘录（### 节标题 + 正文）为分段结构 */
function parseStandardSections(text: string): Array<{ heading: string; body: string }> {
  const out: Array<{ heading: string; body: string }> = [];
  let current: { heading: string; body: string } | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("### ")) {
      if (current) out.push(current);
      current = { heading: line.slice(4).trim(), body: "" };
    } else if (current) {
      current.body += (current.body ? "\n" : "") + line;
    }
  }
  if (current) out.push(current);
  return out.filter((s) => s.heading);
}

/** 打开电子课本（新标签页，跳到所选课时 / 节的起始页；需已登录） */
function TextbookButton({ theme, volumeId, itemId, label }: { theme: ThemePreset; volumeId: string; itemId?: string; label: string }) {
  const link = getTextbookLink(volumeId, itemId);
  if (!link) return null;
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="textbook-link"
      className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all hover:shadow-sm max-w-full"
      style={{ borderColor: `${theme.accentColor}55`, color: theme.accentColor, background: theme.accentLight }}
      title={link.page ? `在新标签页打开电子课本，从第 ${link.page} 页开始` : "在新标签页打开电子课本"}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
        <path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z" />
        <path d="M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z" />
      </svg>
      <span className="truncate">{label}</span>
      <span className="shrink-0">↗</span>
    </a>
  );
}

function StepTitle({ theme, title, hint, required }: { theme: ThemePreset; title: string; hint?: string; required?: boolean }) {
  return (
    <div>
      <h3 className="text-lg font-bold flex items-center gap-2 tracking-[0.06em]" style={{ color: theme.titleColor, fontFamily: PAPER.serif }}>
        {title}
        {required && <span className="text-xs font-normal" style={{ color: "#DC2626" }}>必填</span>}
      </h3>
      {hint && <p className="text-xs mt-1" style={{ color: theme.mutedText }}>{hint}</p>}
    </div>
  );
}

function Segmented({
  theme,
  ariaLabel,
  value,
  options,
  onChange,
}: {
  theme: ThemePreset;
  ariaLabel: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <div className="inline-flex rounded-xl p-1 gap-1" role="tablist" aria-label={ariaLabel} style={{ background: `${theme.accentColor}14` }}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className="px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all"
          style={{ background: value === o.value ? theme.accentColor : "transparent", color: value === o.value ? "#fff" : theme.bodyText }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function ThreeColumns({ theme, children }: { theme: ThemePreset; children: ReactNode }) {
  return (
    <div
      className="grid grid-cols-1 sm:grid-cols-[1fr_1.3fr_1.4fr] rounded-xl border overflow-hidden"
      style={{ borderColor: theme.inputBorder, background: "rgba(255,255,255,0.92)" }}
    >
      {children}
    </div>
  );
}

function PickColumn({
  theme,
  title,
  items,
  selectedId,
  onSelect,
  emptyText,
  testId,
  mobileSelect = false,
}: {
  theme: ThemePreset;
  title: string;
  items: Array<{ id: string; label: string }>;
  selectedId: string;
  onSelect: (id: string) => void;
  emptyText?: string;
  testId: string;
  mobileSelect?: boolean;
}) {
  return (
    <div className="flex flex-col min-h-0 border-b sm:border-b-0 sm:border-r last:border-0" style={{ borderColor: theme.inputBorder }}>
      <p className="px-3 pt-2.5 pb-1.5 text-[11px] font-semibold shrink-0" style={{ color: theme.mutedText }}>{title}</p>
      {mobileSelect && (
        <select
          aria-label={title}
          value={selectedId}
          disabled={!items.length}
          onChange={(event) => onSelect(event.target.value)}
          className="mx-3 mb-2 min-w-0 rounded-md border px-2 py-2 text-sm sm:hidden"
          style={{ background: theme.inputBg, color: theme.bodyText, borderColor: theme.inputBorder }}
        >
          <option value="" disabled>{items.length ? `选择${title}` : emptyText}</option>
          {items.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      )}
      <div className={`${mobileSelect ? "hidden sm:block" : ""} h-[208px] overflow-y-auto pb-1.5`} role="listbox" aria-label={title} data-testid={testId} style={{ scrollbarWidth: "thin" }}>
        {items.length === 0 ? (
          <p className="px-3 py-6 text-xs text-center" style={{ color: theme.mutedText, opacity: 0.7 }}>{emptyText}</p>
        ) : (
          items.map((item) => {
            const active = item.id === selectedId;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                data-id={item.id}
                onClick={() => onSelect(item.id)}
                className="block w-full text-left px-3 py-2 text-[13px] leading-snug transition-colors"
                style={{
                  background: active ? theme.accentLight : "transparent",
                  color: active ? theme.accentColor : theme.bodyText,
                  fontWeight: active ? 600 : 400,
                }}
                title={item.label}
              >
                {item.label}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
