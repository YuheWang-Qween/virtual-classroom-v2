"use client";

// ============================================================
// 同步板书（功能清单第 7、8 项）
// 讲到哪儿显示到哪儿；可以往前翻看已讲内容，再回到最新；未讲内容不会出现
// ============================================================

import { useEffect, useRef, useState } from "react";
import type { ThemePreset } from "@/lib/theme";
import type { BoardEntry } from "@/lib/math/types";
import { MathFormula } from "@/components/math/math-text";

interface BoardPanelProps {
  entries: BoardEntry[];
  theme: ThemePreset;
}

export function BoardPanel({ entries, theme }: BoardPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // 用户往上翻时不强制跳到底部
  const [followLatest, setFollowLatest] = useState(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && followLatest) el.scrollTop = el.scrollHeight;
  }, [entries, followLatest]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    setFollowLatest(atBottom);
  };

  return (
    <section className="flex flex-col min-h-0 h-full" aria-label="同步板书">
      <header className="flex items-center gap-2 px-3 pt-3 pb-2 shrink-0">
        <span className="w-1 h-4 rounded-full" style={{ background: theme.accentColor }} />
        <h3 className="text-sm font-bold" style={{ color: theme.titleColor }}>同步板书</h3>
        <span className="text-[10px] ml-auto" style={{ color: theme.mutedText }}>
          只记录已讲内容 · 可上翻回看
        </span>
      </header>

      <div className="relative flex-1 min-h-0 mx-3 mb-3">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          data-testid="board-scroll"
          className={`absolute inset-0 overflow-y-auto rounded-xl px-3.5 py-3 space-y-3 ${entries.length === 0 ? "math-grid board-grid" : ""}`}
          style={{
            backgroundColor: "#1F3A2E",
            color: "#F1F5EE",
            boxShadow: "inset 0 2px 10px rgba(0,0,0,0.35)",
            border: "6px solid #8B6B4A",
            scrollbarWidth: "thin",
          }}
        >
          {entries.length === 0 ? (
            <p className="text-xs leading-relaxed opacity-70 pt-6 text-center">
              开始讲课后，你说过的内容会整理成板书显示在这里。
              <br />
              公式和连续推导会按先后顺序逐步写出。
            </p>
          ) : (
            entries.map((entry, idx) => <BoardEntryView key={entry.id} entry={entry} index={idx + 1} />)
          )}
        </div>
        {!followLatest && entries.length > 0 && (
          <button
            type="button"
            onClick={() => setFollowLatest(true)}
            className="absolute bottom-2 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full text-[11px] font-medium shadow-md"
            style={{ background: theme.accentColor, color: "#fff" }}
          >
            回到最新 ↓
          </button>
        )}
      </div>
    </section>
  );
}

function BoardEntryView({ entry, index }: { entry: BoardEntry; index: number }) {
  const time = new Date(entry.timestamp).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  if (entry.blocks === null) {
    return (
      <div className="text-[13px] leading-relaxed opacity-60">
        <span className="text-[10px] mr-1.5 opacity-70">{index}</span>
        {entry.raw}
        <span className="ml-1 text-[10px]">（整理中…）</span>
      </div>
    );
  }
  if (entry.blocks.length === 0) {
    // 板书整理判为无要点（如课堂管理话）：灰显原话，保证「讲到哪显示到哪」不漏条目
    return (
      <div className="text-[13px] leading-relaxed opacity-50" title={`${time} · 原话：${entry.raw}`}>
        <span className="text-[10px] mr-1.5 opacity-70">{index}</span>
        {entry.raw}
      </div>
    );
  }

  const mathCount = entry.blocks.filter((b) => b.type === "math").length;
  // 每个公式块在本条板书中的推导步序号
  const stepNumbers = entry.blocks.reduce<number[]>((acc, b) => {
    const prev = acc.length ? acc[acc.length - 1] : 0;
    acc.push(b.type === "math" ? prev + 1 : prev);
    return acc;
  }, []);
  return (
    <div className="text-[13px] leading-relaxed" title={`${time} · 原话：${entry.raw}`}>
      {entry.blocks.map((block, i) => {
        if (block.type === "text") {
          return (
            <p key={i} className="mb-1">
              {i === 0 && <span className="text-[10px] mr-1.5 opacity-50">{index}</span>}
              {block.text}
            </p>
          );
        }
        return (
          <div key={i} className="flex items-start gap-2 my-1 pl-2 board-math" style={{ borderLeft: "2px solid rgba(241,245,238,0.25)" }}>
            {mathCount > 1 && (
              <span className="text-[10px] opacity-50 mt-1.5 shrink-0 w-6">({stepNumbers[i]})</span>
            )}
            <MathFormula latex={block.latex} display className="block overflow-x-auto text-left" />
          </div>
        );
      })}
    </div>
  );
}
