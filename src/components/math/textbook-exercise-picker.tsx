"use client";

import { ExternalLink, Sparkles } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { MathText } from "@/components/math/math-text";
import { MISSING_EXERCISE_TEXT, textbookExerciseLabel } from "@/lib/math/textbook-exercise-text";
import type { TextbookExercise } from "@/lib/math/types";
import type { ThemePreset } from "@/lib/theme";

interface TextbookExercisePickerProps {
  theme: ThemePreset;
  volumeId: string;
  lessonId: string;
  lessonScopeLabel: "本课" | "本节";
  selectedId?: string;
  sentIds: Set<string>;
  onSelect: (question: TextbookExercise | null) => void;
}

type ListState = { status: "loading" } | { status: "error" } | { status: "ready"; questions: TextbookExercise[] | null };
type AnswerState = { status: "loading" } | { status: "ready"; answer: string } | { status: "error"; message: string };
type Scope = "lesson" | "chapter";

const PAGE_SIZE = 8;

export function TextbookExercisePicker({ theme, volumeId, lessonId, lessonScopeLabel, selectedId, sentIds, onSelect }: TextbookExercisePickerProps) {
  const pickerId = useId();
  const [list, setList] = useState<ListState>({ status: "loading" });
  const [scope, setScope] = useState<Scope>("lesson");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [attempt, setAttempt] = useState(0);
  const [answers, setAnswers] = useState<Partial<Record<string, AnswerState>>>({});
  const [openAnswerId, setOpenAnswerId] = useState<string | null>(null);
  const volumeUrl = `/api/question-bank/${encodeURIComponent(volumeId)}`;

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ lessonId });
    async function loadQuestions() {
      try {
        const response = await fetch(`${volumeUrl}?${query}`, { signal: controller.signal });
        if (!response.ok) throw new Error("题库加载失败");
        const { questions } = (await response.json()) as { questions: TextbookExercise[] | null };
        if (!controller.signal.aborted) setList({ status: "ready", questions });
      } catch {
        if (!controller.signal.aborted) setList({ status: "error" });
      }
    }
    void loadQuestions();
    return () => controller.abort();
  }, [volumeUrl, lessonId, attempt]);

  async function showAnswer(questionId: string) {
    const previous = answers[questionId];
    if (previous?.status === "ready" && openAnswerId === questionId) {
      setOpenAnswerId(null);
      return;
    }
    setOpenAnswerId(questionId);
    if (previous?.status === "loading" || previous?.status === "ready") return;

    setAnswers((current) => ({ ...current, [questionId]: { status: "loading" } }));
    try {
      const response = await fetch(`${volumeUrl}/${encodeURIComponent(questionId)}`, { method: "POST" });
      const data = (await response.json()) as { answer?: string; error?: string };
      if (!response.ok || !data.answer) throw new Error(data.error || "参考答案生成失败，请重试");
      const answer = data.answer;
      setAnswers((current) => ({ ...current, [questionId]: { status: "ready", answer } }));
    } catch (error) {
      const message = error instanceof Error && error.message === "未登录或会话已过期" ? error.message : "参考答案生成失败，请重试。";
      setAnswers((current) => ({ ...current, [questionId]: { status: "error", message } }));
    }
  }

  function changeScope(next: Scope) {
    if (next === scope) return;
    setScope(next);
    setVisibleCount(PAGE_SIZE);
    setOpenAnswerId(null);
    onSelect(null);
  }

  const statusStyle = { color: theme.mutedText };
  if (list.status === "loading") return <p className="py-4 text-center text-xs" style={statusStyle} role="status">正在加载教材习题…</p>;
  if (list.status === "error") {
    return (
      <div className="space-y-2 py-4 text-center text-xs" style={statusStyle}>
        <p role="alert">教材习题加载失败。</p>
        <button type="button" className="underline" style={{ color: theme.accentColor }} onClick={() => {
          setList({ status: "loading" });
          setAttempt((current) => current + 1);
        }}>重试</button>
      </div>
    );
  }
  if (list.questions === null) return <p className="py-4 text-center text-xs" style={statusStyle}>这册教材暂未收录习题。</p>;

  const byLesson = list.questions.filter((question) => question.lessonId === lessonId);
  const questions = scope === "lesson" ? byLesson : list.questions;
  const scopes = [
    { id: "lesson", label: lessonScopeLabel, count: byLesson.length },
    { id: "chapter", label: "本章", count: list.questions.length },
  ] as const;

  return (
    <>
      <div role="group" aria-label="教材习题范围" className="flex gap-1 text-xs">
        {scopes.map(({ id, label, count }) => (
          <button
            key={id}
            type="button"
            aria-pressed={scope === id}
            onClick={() => changeScope(id)}
            className="rounded-md border px-2 py-1"
            style={{ background: scope === id ? theme.accentLight : theme.inputBg, borderColor: scope === id ? theme.accentColor : theme.inputBorder, color: theme.bodyText }}
          >
            {label} {count}
          </button>
        ))}
      </div>
      {questions.length === 0 && (
        <p className="py-4 text-center text-xs" style={statusStyle}>{scope === "lesson" ? lessonScopeLabel : "本章"}暂无教材习题。</p>
      )}
      {questions.slice(0, visibleCount).map((question) => {
        const selected = selectedId === question.id;
        const wasSent = sentIds.has(question.id);
        const label = textbookExerciseLabel(question);
        const answer = answers[question.id];
        const stemId = `${pickerId}-${question.id}`;
        const answerOpen = openAnswerId === question.id;
        let answerLabel = "生成参考答案";
        if (answer?.status === "loading") answerLabel = "生成中…";
        else if (answer?.status === "ready") answerLabel = answerOpen ? "收起答案" : "AI 参考答案";
        else if (answer?.status === "error") answerLabel = "重试参考答案";
        return (
          <div
            key={question.id}
            className="overflow-hidden rounded-lg border"
            style={{ borderColor: selected ? theme.accentColor : theme.inputBorder, background: selected ? theme.accentLight : theme.inputBg }}
          >
            <button
              type="button"
              aria-label={wasSent ? `${label}，已发` : label}
              aria-describedby={stemId}
              aria-pressed={selected}
              disabled={!question.text}
              className="block w-full space-y-1 px-2.5 py-2 text-left disabled:cursor-not-allowed"
              onClick={() => {
                setOpenAnswerId(null);
                onSelect(selected ? null : question);
              }}
            >
              <span className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-0.5 text-[11px]">
                <span className="font-semibold" style={{ color: theme.titleColor }}>{label}</span>
                {wasSent && <span style={statusStyle}>已发</span>}
              </span>
              <span
                id={stemId}
                className={`select-text break-words text-[13px] leading-relaxed ${selected ? "block overflow-x-auto" : "line-clamp-3"}`}
                style={{ color: question.text ? theme.bodyText : theme.mutedText }}
              >
                {question.text ? <MathText text={question.text} className="textbook-stem" /> : MISSING_EXERCISE_TEXT}
              </span>
            </button>
            <div className="space-y-1.5 px-2.5 pb-2">
              {selected && question.hasFigure && <p className="text-[11px]" style={statusStyle}>本题涉及图表。若文字条件不足，可在「自备题」中补充后再发。</p>}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: theme.accentColor }}>
                <a
                  href={`${volumeUrl}/${encodeURIComponent(question.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`查看原图（${label}，在新标签页打开）`}
                  className="inline-flex items-center gap-1 underline"
                >
                  <ExternalLink className="size-3" aria-hidden="true" /> 查看原图
                </a>
                {selected && (
                  <button
                    type="button"
                    aria-expanded={answerOpen}
                    onClick={() => void showAnswer(question.id)}
                    disabled={answer?.status === "loading"}
                    className="inline-flex items-center gap-1 underline disabled:opacity-60"
                  >
                    <Sparkles className="size-3" aria-hidden="true" />
                    {answerLabel}
                  </button>
                )}
              </div>
              {selected && answerOpen && answer?.status === "error" && <p role="alert" className="text-[11px]" style={{ color: "#DC2626" }}>{answer.message}</p>}
              {selected && answerOpen && answer?.status === "ready" && (
                <div className="space-y-1 border-t pt-1.5 text-xs" style={{ borderColor: theme.inputBorder, color: theme.bodyText }}>
                  <p className="text-[10px]" style={statusStyle}>AI 生成，仅供参考。</p>
                  <div className="overflow-x-auto"><MathText text={answer.answer} /></div>
                </div>
              )}
            </div>
          </div>
        );
      })}
      {questions.length > visibleCount && (
        <button
          type="button"
          className="w-full rounded-md border py-1.5 text-xs font-medium"
          style={{ borderColor: theme.inputBorder, color: theme.accentColor }}
          onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
        >
          显示更多（{questions.length - visibleCount}）
        </button>
      )}
    </>
  );
}
