"use client";

// ============================================================
// 开课页「暖色纸质」风格：米色纸张卡片 + 宋体标题 + 朱红印章 + 壹贰叁肆步骤
// 纸张配色固定（不随主题切换），主题只影响背景照片
// ============================================================

import type { ReactNode } from "react";
import type { SceneId } from "@/lib/math/types";
import { COURSE_SUBTITLE, COURSE_TITLE } from "@/lib/math/course-identity";
import type { ThemePreset } from "@/lib/theme";

export const PAPER = {
  paper: "#fbf6ef",
  paperDeep: "#f5ece1",
  ink: "#3d2218",
  body: "#4f382d",
  muted: "#8a6656",
  faint: "#a8907f",
  rust: "#8f513d",
  rustSoft: "#f3e5db",
  sage: "#49685c",
  sageSoft: "#e4ebe5",
  line: "rgba(157,95,74,0.22)",
  edge: "#e6d7ca",
  spine: "#e9d9cd",
  seal: "#b8432f",
  serif: '"Songti SC", "STSong", "SimSun", "Noto Serif SC", serif',
} as const;

/** 把主题换成纸张配色，供开课页内的组件统一使用 */
export function toPaperTheme(base: ThemePreset): ThemePreset {
  return {
    ...base,
    accentColor: PAPER.rust,
    accentLight: PAPER.rustSoft,
    inputBg: "#fffdf9",
    inputBorder: PAPER.edge,
    titleColor: PAPER.ink,
    bodyText: PAPER.body,
    mutedText: PAPER.muted,
    cardBg: PAPER.paper,
    cardBorder: PAPER.edge,
  };
}

/** 纸张卡片：细密纸纹 + 内框线 + 轻投影 */
export function PaperCard({ children, className = "", testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <div
      data-testid={testId}
      className={`relative rounded-md ${className}`}
      style={{
        backgroundColor: PAPER.paper,
        backgroundImage: "radial-gradient(rgba(120,80,50,0.05) 1px, transparent 1px)",
        backgroundSize: "4px 4px",
        boxShadow: `0 2px 0 ${PAPER.edge}, 0 30px 70px rgba(70,40,25,0.28)`,
        color: PAPER.body,
      }}
    >
      <div className="pointer-events-none absolute inset-2.5 rounded-sm" style={{ border: `1px solid ${PAPER.line}` }} aria-hidden="true" />
      <div className="relative flex flex-col min-h-0 h-full">{children}</div>
    </div>
  );
}

/** 卡片头部：宋体标题 + 学校 + 朱红印章（compact 用于成员等垂直空间紧张的分步） */
export function PaperHeader({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 ${compact ? "pb-3" : "pb-4"} shrink-0`} style={{ borderBottom: `1px solid ${PAPER.line}` }}>
      <div className="min-w-0">
        <h1 className={`${compact ? "text-xl sm:text-2xl md:text-3xl" : "text-2xl sm:text-3xl md:text-[40px]"} leading-tight font-bold select-none`} style={{ fontFamily: PAPER.serif, color: PAPER.ink }}>
          {COURSE_TITLE}
        </h1>
        {!compact && (
          <p className="mt-2 text-sm md:text-base tracking-[0.06em] select-none" style={{ fontFamily: PAPER.serif, color: PAPER.muted }}>
            {COURSE_SUBTITLE}
          </p>
        )}
      </div>
      <span aria-hidden="true" className={`math-unit-circle ml-auto hidden shrink-0 sm:block ${compact ? "h-10 w-16" : "h-16 w-28"}`} />
      <div
        className={`hidden shrink-0 min-[375px]:flex ${compact ? "w-11 h-11 text-xs" : "w-14 h-14 md:w-16 md:h-16 text-sm md:text-[15px]"} rounded-lg items-center justify-center text-center font-bold leading-tight select-none`}
        style={{ border: `2.5px solid ${PAPER.seal}`, color: PAPER.seal, fontFamily: PAPER.serif, transform: "rotate(-6deg)" }}
        aria-hidden="true"
      >
        唐山
        <br />
        师范
      </div>
    </div>
  );
}

const STEP_NUMERALS = ["壹", "贰", "叁", "肆"] as const;

/** 壹贰叁肆步骤：current 为 0–3 */
export function PaperSteps({ current, scene }: { current: number; scene?: SceneId }) {
  const labels = ["选择入口", "选择内容", scene === "primary" ? "课前准备" : "育人目标", "认识学生"];
  return (
    <ol className="math-step-axis relative mt-4 grid w-full max-w-md shrink-0 grid-cols-4" aria-label={`第 ${current + 1} 步，共 4 步`} style={{ fontFamily: PAPER.serif }}>
      {labels.map((label, i) => {
        const active = i === current;
        const done = i < current;
        return (
          <li
            key={label}
            aria-current={active ? "step" : undefined}
            className="relative flex min-w-0 flex-col items-center gap-1.5 text-xs sm:text-[13px]"
            style={{
              color: active ? PAPER.rust : PAPER.muted,
              fontWeight: active ? 700 : 400,
            }}
          >
            <span aria-hidden="true" className="pointer-events-none flex h-[9px] items-center">
              <span className={`bg-current ${active ? "size-[9px] rounded-full" : done ? "size-[5px] rounded-full" : "h-[7px] w-px"}`} />
            </span>
            <span><span className="hidden sm:inline">{STEP_NUMERALS[i]} · </span>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
