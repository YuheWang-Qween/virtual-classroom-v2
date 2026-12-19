"use client";

// ============================================================
// 入口图标：线条风格，颜色跟随主题强调色
//   中学数学：三角尺 + 刻度 + 圆规画的圆（尺规作图）
//   大学数学：坐标系中的曲线与其下方的面积（微积分）
// ============================================================

import { useId } from "react";
import type { SceneId } from "@/lib/math/types";

interface SceneIconProps {
  scene: SceneId;
  /** 线条颜色 */
  color: string;
  size?: number;
}

export function SceneIcon({ scene, color, size = 34 }: SceneIconProps) {
  const clipId = useId();
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 48 48",
    fill: "none",
    stroke: color,
    strokeWidth: 2.4,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  if (scene !== "college") {
    return (
      <svg {...common}>
        {/* 三角尺 */}
        <path d="M9 40V12l28 28H9Z" />
        <path d="M15 34v-9l9 9h-9Z" strokeWidth={1.8} />
        {/* 刻度 */}
        <path d="M9 17h3.5M9 22h2.5M9 27h3.5M9 32h2.5" strokeWidth={1.8} />
        {/* 圆规画的圆 */}
        <circle cx="33" cy="15" r="7.5" strokeDasharray="3.2 2.6" strokeWidth={1.8} />
        <circle cx="33" cy="15" r="1.4" fill={color} stroke="none" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <defs>
        <clipPath id={clipId}>
          <path d="M9 34C17 10 27 10 40 21V40H9Z" />
        </clipPath>
      </defs>
      {/* 曲线下的面积 */}
      <rect x="18" y="6" width="14" height="34" fill={color} fillOpacity={0.22} stroke="none" clipPath={`url(#${clipId})`} />
      <g clipPath={`url(#${clipId})`} strokeWidth={1.8}>
        <path d="M18 8v32M32 8v32" />
      </g>
      {/* 坐标轴 */}
      <path d="M7 40h34M7 40V7" />
      <path d="M38 37l3 3-3 3M4 10l3-3 3 3" strokeWidth={1.8} />
      {/* 曲线 */}
      <path d="M9 34C17 10 27 10 40 21" />
    </svg>
  );
}
