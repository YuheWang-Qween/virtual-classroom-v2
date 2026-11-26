"use client";

// ============================================================
// 开课设置（功能清单第 1、2、3、4、5 项）
// 中学试讲：学段 → 册别 → 单元 → 课时，并必填育人目标
// 大学讲解：内置教材目录（待任课教师提供）或自行输入知识点
// ============================================================

import { useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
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
import type { LessonContext, SceneId } from "@/lib/math/types";

const TOPIC_EXAMPLES = ["极限", "导数的定义", "一致连续", "线性无关", "特征值与特征向量", "条件概率"];

interface LessonSetupProps {
  theme: ThemePreset;
  isStarting: boolean;
  onStart: (lesson: LessonContext) => void;
}

export function LessonSetup({ theme, isStarting, onStart }: LessonSetupProps) {
  const [scene, setScene] = useState<SceneId>("middle");
  // ---- 中学 ----
  const [stage, setStage] = useState<SchoolStage>("junior");
  const [volumeId, setVolumeId] = useState<string>("");
  const [unitId, setUnitId] = useState<string>("");
  const [lessonId, setLessonId] = useState<string>("");
  const [goal, setGoal] = useState("");
  const [goalError, setGoalError] = useState<string | null>(null);
  const [goalSuggestions, setGoalSuggestions] = useState<string[]>([]);
  const [goalSuggestLoading, setGoalSuggestLoading] = useState(false);
  const [goalSuggestError, setGoalSuggestError] = useState<string | null>(null);
  // ---- 大学 ----
  const [collegeEntry, setCollegeEntry] = useState<"catalog" | "topic">("topic");
  const [topic, setTopic] = useState("");
  // ---- 通用 ----
  const [notes, setNotes] = useState("");

  const volumes = useMemo(() => getVolumesByStage(stage), [stage]);
  const volume = findVolume(volumeId);
  const unit = volume?.units.find((u) => u.id === unitId);
  const lesson = unit?.lessons.find((l) => l.id === lessonId);

  const middleReady = Boolean(volume && unit && lesson && goal.trim());
  const collegeReady = collegeEntry === "topic" && topic.trim().length > 0;
  const canStart = (scene === "middle" ? middleReady : collegeReady) && !isStarting;

  // ---- 育人目标 AI 建议（选好课时后可请求） ----
  const goalSuggestReady = Boolean(volume && unit && lesson);
  const requestGoalSuggestions = async () => {
    if (!goalSuggestReady || !volume || !unit || !lesson || goalSuggestLoading) return;
    setGoalSuggestLoading(true);
    setGoalSuggestError(null);
    try {
      const payload: LessonContext = {
        scene: "middle",
        stage,
        volumeId: volume.id,
        volumeLabel: `${volume.edition} ${volume.grade}${volume.volume}`,
        unitTitle: unit.title,
        lessonTitle: lesson.title,
        isLegacyEdition: !volume.isCurrentEdition,
        standard: CURRICULUM_STANDARDS[stage],
        title: lesson.title,
        goal: "",
        notes: notes.trim() || undefined,
      };
      const res = await fetch("/api/goal-suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lesson: payload }),
      });
      const data = (await res.json()) as { suggestions?: string[]; error?: string };
      if (!res.ok || !data.suggestions) {
        setGoalSuggestError(data.error || "建议生成失败，请稍后重试");
        return;
      }
      setGoalSuggestions(data.suggestions);
    } catch {
      setGoalSuggestError("网络异常，建议生成失败");
    } finally {
      setGoalSuggestLoading(false);
    }
  };

  const handleStart = () => {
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
    const t = topic.trim();
    if (!t) return;
    onStart({
      scene: "college",
      collegeEntry: "topic",
      topic: t,
      title: t,
      notes: notes.trim() || undefined,
    });
  };

  const selectStyle = {
    background: theme.inputBg,
    borderColor: theme.inputBorder,
    color: theme.bodyText,
  };
  const labelCls = "text-xs font-semibold mb-1 block";

  return (
    <div className="flex flex-col gap-3.5 min-h-0 flex-1">
      {/* ===== 场景选择 ===== */}
      <div className="space-y-2 shrink-0">
        <SectionTitle theme={theme}>选择入口：中学数学 / 大学数学</SectionTitle>
        <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="入口">
          {(Object.keys(SCENES) as SceneId[]).map((id) => {
            const cfg = SCENES[id];
            const active = scene === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                data-scene={id}
                onClick={() => setScene(id)}
                className="text-left rounded-xl px-3.5 py-3 transition-all cursor-pointer"
                style={{
                  background: active ? theme.accentLight : "rgba(249,251,253,0.85)",
                  border: `1.5px solid ${active ? theme.accentColor : theme.inputBorder}`,
                  boxShadow: active ? `0 4px 14px ${theme.accentColor}26` : "none",
                }}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="w-6 h-6 rounded-md flex items-center justify-center text-sm font-bold text-white shrink-0"
                    style={{ background: cfg.subject.color }}
                  >
                    {cfg.subject.icon}
                  </span>
                  <span className="font-bold text-sm" style={{ color: active ? theme.accentColor : theme.titleColor }}>
                    {cfg.name}
                  </span>
                </div>
                <p className="text-[11px] mt-1.5 leading-snug" style={{ color: theme.bodyText }}>
                  {cfg.description}
                </p>
                <p className="text-[11px] mt-0.5 leading-snug" style={{ color: theme.mutedText }}>
                  {cfg.focus}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3.5" style={{ scrollbarWidth: "thin" }}>
        {scene === "middle" ? (
          <>
            {/* ===== 教材课时 ===== */}
            <div className="space-y-2">
              <SectionTitle theme={theme}>选择课时（人教版）</SectionTitle>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <div>
                  <label className={labelCls} style={{ color: theme.mutedText }} htmlFor="setup-stage">学段</label>
                  <select
                    id="setup-stage"
                    value={stage}
                    onChange={(e) => {
                      setStage(e.target.value as SchoolStage);
                      setVolumeId("");
                      setUnitId("");
                      setLessonId("");
                    }}
                    className="w-full rounded-lg border px-2 py-2 text-sm"
                    style={selectStyle}
                  >
                    {(Object.keys(STAGE_LABELS) as SchoolStage[]).map((s) => (
                      <option key={s} value={s}>
                        {STAGE_LABELS[s]}{s === "junior" ? "（重点）" : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls} style={{ color: theme.mutedText }} htmlFor="setup-volume">年级 / 册别</label>
                  <select
                    id="setup-volume"
                    value={volumeId}
                    onChange={(e) => {
                      setVolumeId(e.target.value);
                      setUnitId("");
                      setLessonId("");
                    }}
                    className="w-full rounded-lg border px-2 py-2 text-sm"
                    style={selectStyle}
                  >
                    <option value="">请选择</option>
                    {volumes.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.grade} {v.volume}{v.isCurrentEdition ? "" : "（旧版目录）"}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls} style={{ color: theme.mutedText }} htmlFor="setup-unit">单元</label>
                  <select
                    id="setup-unit"
                    value={unitId}
                    disabled={!volume}
                    onChange={(e) => {
                      setUnitId(e.target.value);
                      setLessonId("");
                    }}
                    className="w-full rounded-lg border px-2 py-2 text-sm disabled:opacity-50"
                    style={selectStyle}
                  >
                    <option value="">请选择</option>
                    {volume?.units.map((u) => (
                      <option key={u.id} value={u.id}>{u.title}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls} style={{ color: theme.mutedText }} htmlFor="setup-lesson">课时</label>
                  <select
                    id="setup-lesson"
                    value={lessonId}
                    disabled={!unit}
                    onChange={(e) => setLessonId(e.target.value)}
                    className="w-full rounded-lg border px-2 py-2 text-sm disabled:opacity-50"
                    style={selectStyle}
                  >
                    <option value="">请选择</option>
                    {unit?.lessons.map((l) => (
                      <option key={l.id} value={l.id}>{l.title}</option>
                    ))}
                  </select>
                </div>
              </div>
              {volume && (
                <p className="text-[11px] leading-snug" style={{ color: volume.isCurrentEdition ? theme.mutedText : "#B45309" }}>
                  {volume.edition} · 对照{CURRICULUM_STANDARDS[stage]}{STANDARD_VERIFIED[stage] ? "" : "（待核对）"}
                  {!volume.isCurrentEdition && " · ⚠ 该册暂用旧版目录，章号与新版不同，拿到新版目录后替换"}
                </p>
              )}
            </div>

            {/* ===== 育人目标（必填，支持 AI 建议草稿） ===== */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <SectionTitle theme={theme} required>这节课希望学生发展什么能力？</SectionTitle>
                <button
                  type="button"
                  onClick={requestGoalSuggestions}
                  disabled={!goalSuggestReady || goalSuggestLoading}
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{
                    background: `${theme.accentColor}1a`,
                    border: `1px solid ${theme.accentColor}55`,
                    color: theme.accentColor,
                  }}
                  title={goalSuggestReady ? "根据所选课时与课标生成育人目标草稿" : "先选好课时再生成建议"}
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden />
                  {goalSuggestLoading ? "生成中…" : "AI 建议育人目标"}
                </button>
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
                className="min-h-[76px] resize-none rounded-xl text-sm leading-relaxed"
                aria-invalid={goalError ? true : undefined}
                style={{
                  background: theme.inputBg,
                  borderColor: goalError ? "#DC2626" : theme.inputBorder,
                  color: theme.bodyText,
                }}
              />
              {goalSuggestError && (
                <p className="text-xs" style={{ color: "#B45309" }} role="alert">{goalSuggestError}</p>
              )}
              {goalSuggestions.length > 0 && (
                <div className="space-y-1.5" aria-label="AI 育人目标建议">
                  <p className="text-[11px] font-medium" style={{ color: theme.mutedText }}>
                    点击一条填入，可继续修改：
                  </p>
                  {goalSuggestions.map((s, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        setGoal(s);
                        setGoalError(null);
                      }}
                      className="block w-full text-left text-xs leading-relaxed rounded-lg px-3 py-2 transition-all hover:translate-x-0.5 cursor-pointer"
                      style={{
                        background: theme.accentLight,
                        border: `1px solid ${theme.accentColor}40`,
                        color: theme.bodyText,
                      }}
                    >
                      <span className="font-semibold" style={{ color: theme.accentColor }}>草稿 {i + 1}：</span>
                      {s}
                    </button>
                  ))}
                </div>
              )}
              {goalError ? (
                <p className="text-xs" style={{ color: "#DC2626" }} role="alert">{goalError}</p>
              ) : (
                <p className="text-[11px]" style={{ color: theme.mutedText, opacity: 0.8 }}>
                  填写后才能开课。写清楚具体能力，如运算能力、推理能力、模型观念、几何直观；下课后会对照它复盘。
                </p>
              )}
            </div>
          </>
        ) : (
          <>
            {/* ===== 大学：讲解入口 ===== */}
            <div className="space-y-2">
              <SectionTitle theme={theme}>讲解内容</SectionTitle>
              <div className="inline-flex rounded-lg p-1 gap-1" style={{ background: "rgba(249,251,253,0.85)", border: `1px solid ${theme.inputBorder}` }}>
                {([
                  ["topic", "自己输入知识点"],
                  ["catalog", "从教材目录选一节"],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCollegeEntry(id)}
                    className="px-3 py-1.5 rounded-md text-xs font-medium transition-all"
                    style={{
                      background: collegeEntry === id ? theme.accentColor : "transparent",
                      color: collegeEntry === id ? "#fff" : theme.bodyText,
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {collegeEntry === "topic" ? (
                <div className="space-y-2">
                  <input
                    id="setup-topic"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="输入一个想讲的知识点，如「极限」"
                    maxLength={60}
                    className="w-full rounded-lg border px-3 py-2.5 text-sm"
                    style={selectStyle}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {TOPIC_EXAMPLES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTopic(t)}
                        className="px-2.5 py-1 rounded-full text-[11px] border transition-colors"
                        style={{ borderColor: theme.inputBorder, color: theme.mutedText, background: "rgba(249,251,253,0.7)" }}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px]" style={{ color: theme.mutedText, opacity: 0.8 }}>
                    不需要先上传讲稿。虚拟同学会根据你讲的内容，在讲完一个片段后追问。
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed px-4 py-5 text-center" style={{ borderColor: theme.inputBorder, background: "rgba(249,251,253,0.6)" }}>
                  <p className="text-sm font-medium" style={{ color: theme.titleColor }}>内置教材目录尚未导入</p>
                  <p className="text-xs mt-1" style={{ color: theme.mutedText }}>
                    大学专业课以任课教师提供的教材为依据，拿到教材后导入章节目录。现在可以先用「自己输入知识点」。
                  </p>
                </div>
              )}
            </div>
          </>
        )}

        {/* ===== 补充材料（可选） ===== */}
        <div className="space-y-2">
          <SectionTitle theme={theme}>补充材料（可选）</SectionTitle>
          <Textarea
            id="setup-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="可粘贴教材原文、讲稿要点或任课教师的要求，帮助 AI 更准确地判断应讲内容"
            className="min-h-[64px] resize-none rounded-xl text-sm leading-relaxed"
            style={{ background: theme.inputBg, borderColor: theme.inputBorder, color: theme.bodyText }}
          />
        </div>
      </div>

      <button
        type="button"
        onClick={handleStart}
        disabled={!canStart}
        data-testid="start-class"
        className="w-full py-3 rounded-xl text-base font-bold tracking-wide shadow-md hover:shadow-lg transition-shadow shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
        style={{ background: `linear-gradient(135deg, ${theme.accentColor}, ${theme.accentColor}dd)`, color: "#fff" }}
      >
        {isStarting
          ? "正在进入教室..."
          : scene === "middle"
            ? lesson
              ? `开始试讲：${lesson.title}`
              : "请先选择课时"
            : topic.trim()
              ? `开始讲解：${topic.trim()}`
              : "请先输入知识点"}
      </button>
    </div>
  );
}

function SectionTitle({ theme, children, required }: { theme: ThemePreset; children: React.ReactNode; required?: boolean }) {
  return (
    <div className="text-sm font-bold flex items-center gap-2" style={{ color: theme.titleColor }}>
      <span className="w-1 h-4 rounded-full" style={{ backgroundColor: theme.accentColor }} />
      {children}
      {required && <span className="text-xs font-normal" style={{ color: "#DC2626" }}>必填</span>}
    </div>
  );
}
