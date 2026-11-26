"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  X,
  Bot,
  BookOpen,
  Users,
  LogOut,
  MessageSquare,
  Home,
  Sparkles,
} from "lucide-react";
import { STUDENTS, type Student } from "@/lib/students";
import { ThemeSelector, THEME_PRESETS, FONT_OPTIONS, FONT_SIZE_OPTIONS } from "@/lib/theme";
import type { ClassSession, AssistantMessage, ClassMessage } from "@/lib/types";
import { HAND_KIND_LABELS, type MentorAlert, type RaisedHand } from "@/lib/math/types";
import { MathText } from "@/components/math/math-text";

interface TeacherPanelProps {
  session: ClassSession;
  onAssistantMessagesChange: (messages: AssistantMessage[]) => void;
  onEndClass: () => void;
  onCloseSidebar?: () => void;
  onGoHome?: () => void;
  /** 举手 / 疑问中的虚拟学生 */
  hands: RaisedHand[];
  /** 带教导师提醒（只提示，不打断） */
  alerts: MentorAlert[];
  onDismissAlert: (id: string) => void;
  /** 点击座次表点名 */
  onSeatClick: (studentId: string) => void;
  /** 主题/字体/字号控制（训练页使用） */
  themeId?: string; onThemeChange?: (v: string) => void;
  fontId?: string; onFontChange?: (v: string) => void;
  fontSizeId?: string; onFontSizeChange?: (v: string) => void;
}

export function TeacherPanel({
  session,
  onAssistantMessagesChange,
  onEndClass,
  onCloseSidebar,
  onGoHome,
  hands,
  alerts,
  onDismissAlert,
  onSeatClick,
  themeId, onThemeChange,
  fontId, onFontChange,
  fontSizeId, onFontSizeChange,
}: TeacherPanelProps) {
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // 自动滚动到底部
  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [session.assistantMessages]);

  // ─── 从props计算当前主题/字体/字号 ───
  const currentTheme = THEME_PRESETS.find(t => t.id === themeId) || THEME_PRESETS[0];
  const currentFont = FONT_OPTIONS.find(f => f.id === fontId) || FONT_OPTIONS[0];
  const currentFontSize = FONT_SIZE_OPTIONS.find(s => s.id === fontSizeId) || FONT_SIZE_OPTIONS[1];

  // 发送消息给AI助教
  const sendToAssistant = useCallback(async (textOverride?: string) => {
    const text = (textOverride || input).trim();
    if (!text || isStreaming) return;

    // 添加用户消息
    const userMsg: AssistantMessage = { role: "user", content: text, timestamp: Date.now() };
    const newMessages = [...session.assistantMessages, userMsg];
    onAssistantMessagesChange(newMessages);
    setInput("");
    setIsStreaming(true);

    try {
      // 构建对话历史摘要（最近20条）
      const recentClassMsgs = session.messages.slice(-20).map((m: ClassMessage) =>
        m.role === "teacher"
          ? `老师：${m.content}`
          : `${m.studentName || '学生'}：${m.content}`
      ).join("\n");

      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          subject: session.subject.name,
          teachingStyle: session.subject.teachingStyle,
          textbook: session.textbook,
          lesson: session.lesson,
          classHistory: recentClassMsgs,
          studentsInfo: STUDENTS.map(s =>
            `【${s.name}】${s.gender === "male" ? "男" : "女"}生，${s.personality}。学业：${s.academicLevel}。${s.languageStyle}`
          ).join("\n"),
          assistantHistory: session.assistantMessages.map((m: AssistantMessage) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      if (!res.ok) throw new Error("Assistant request failed");

      const reader = res.body?.getReader();
      if (!reader) throw new Error("No reader available");

      const decoder = new TextDecoder();
      let fullContent = "";
      // SSE 行可能跨 chunk 被切断，缓冲不完整行
      let sseBuffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split("\n");
        sseBuffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.startsWith("data: ")) {
            try {
              const data = JSON.parse(line.slice(6));
              if (data.error) {
                fullContent += `[错误: ${data.error}]`;
              } else if (data.content) {
                fullContent += data.content;
                // 实时更新assistant消息
                const updatedMessages = [
                  ...newMessages,
                  { role: "assistant" as const, content: fullContent, timestamp: Date.now() },
                ];
                onAssistantMessagesChange(updatedMessages);
              }
            } catch { /* ignore */ }
          }
        }
      }

      // 最终确认
      const finalMessages = [
        ...newMessages.filter(m => m.role !== "assistant"),
        { role: "assistant" as const, content: fullContent, timestamp: Date.now() },
      ];
      onAssistantMessagesChange(finalMessages);
    } catch (err) {
      console.error("[助教] 请求失败:", err);
      const errorMessages = [
        ...newMessages,
        { role: "assistant" as const, content: "抱歉，我暂时无法回答。请稍后再试。", timestamp: Date.now() },
      ];
      onAssistantMessagesChange(errorMessages);
    } finally {
      setIsStreaming(false);
    }
  }, [input, isStreaming, session, onAssistantMessagesChange]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendToAssistant();
      }
    },
    [sendToAssistant]
  );

  // 从STUDENTS构建座次表（4行×3列，横3竖4）
  interface SeatInfo { row: number; col: number; student?: Student }
  const maxRows = 4;
  const maxCols = 3;
  const seatChart: SeatInfo[][] = Array.from({ length: maxRows }, (_, r) =>
    Array.from({ length: maxCols }, (_, c) => {
      const student = STUDENTS.find(s => s.seatRow === r + 1 && s.seatCol === c + 1);
      return { row: r + 1, col: c + 1, student: student || undefined };
    })
  );

  // AI 助教快捷提问（含举手上下文的动态项）
  const assistantQuickPrompts: string[] = [
    "接下来该怎么讲？",
    "如何检查学生是否真的理解了？",
    "帮我设计一道例题",
    "怎么点评刚才学生的回答？",
    ...(hands.length > 0
      ? [`举手的学生提问了，我该怎么回应？`]
      : []),
  ];

  return (
    <div
      className="flex h-full flex-col backdrop-blur-sm border-r w-[300px] shrink-0"
      style={{
        background: currentTheme.cardBg,
        borderRightColor: currentTheme.cardBorder,
        fontFamily: currentFont.family,
        fontSize: currentFontSize.size,
        color: currentTheme.bodyText,
      }}
    >
      {/* 主题/字体/字号选择器 + 首页按钮 */}
      {themeId && onThemeChange && (
        <div className="px-3 pt-3 pb-1 flex items-center gap-1.5 flex-nowrap">
          <ThemeSelector
            themeId={themeId} onThemeChange={onThemeChange!}
            fontId={fontId || "yahei"} onFontChange={onFontChange || (() => {})}
            fontSizeId={fontSizeId || "md"} onFontSizeChange={onFontSizeChange || (() => {})}
            compact
          />
          {onGoHome && (
            <button
              onClick={onGoHome}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-all hover:shadow-sm shrink-0"
              style={{
                background: currentTheme.inputBg,
                borderColor: currentTheme.inputBorder,
                color: currentTheme.bodyText,
              }}
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                <polyline points="9 22 9 12 15 12 15 22"/>
              </svg>
              首页
            </button>
          )}
        </div>
      )}

      {/* Header */}
      <div className="px-4 pt-3 pb-1.5 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5" style={{ color: currentTheme.accentColor }} />
          <h2
            className="text-base font-serif font-semibold tracking-wide"
            style={{ color: currentTheme.titleColor }}
          >
            AI 带教导师
          </h2>
        </div>
        {onCloseSidebar && (
          <button
            onClick={onCloseSidebar}
            className="lg:hidden p-2 rounded-xl transition-colors"
            style={{ color: currentTheme.mutedText }}
            aria-label="收起左栏"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* ===== 导师提醒（醒目，只提示不打断） ===== */}
      {alerts.length > 0 && (
        <div className="px-3 pb-2 space-y-1.5" aria-live="polite">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              role="alert"
              data-testid="mentor-alert"
              className="flex items-start gap-2 rounded-xl px-3 py-2 text-[12.5px] leading-snug shadow-sm"
              style={{
                background: alert.kind === "monologue" ? "#FEF2F2" : "#FFFBEB",
                border: `1.5px solid ${alert.kind === "monologue" ? "#F87171" : "#FBBF24"}`,
                color: alert.kind === "monologue" ? "#991B1B" : "#92400E",
              }}
            >
              <span className="shrink-0 font-bold">{alert.kind === "monologue" ? "⏱" : "💡"}</span>
              <span className="flex-1"><MathText text={alert.text} /></span>
              <button
                type="button"
                onClick={() => onDismissAlert(alert.id)}
                className="shrink-0 opacity-60 hover:opacity-100"
                aria-label="知道了"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* ===== 座次表（常显，可点名，显示举手状态） ===== */}
      <div className="px-3 pb-2">
        <div className="flex items-center gap-1.5 mb-1.5">
          <Users className="h-3.5 w-3.5" style={{ color: currentTheme.accentColor, opacity: 0.7 }} />
          <span className="text-xs font-medium" style={{ color: currentTheme.mutedText }}>座次表 · 点击姓名点名</span>
          <span className="text-[10px] ml-auto" style={{ color: currentTheme.mutedText, opacity: 0.6 }}>讲台 ↓</span>
        </div>

        <div className="space-y-1">
          {seatChart.map((row, rowIdx) => (
            <div key={rowIdx} className="flex gap-1">
              {row.map((seat) => {
                const student = seat.student;
                if (!student) {
                  return (
                    <div key={`${seat.row}-${seat.col}`} className="flex-1 min-w-0 flex items-center justify-center py-1.5 rounded-md bg-muted/20">
                      <span className="text-[10px] text-muted-foreground/30">—</span>
                    </div>
                  );
                }
                const hand = hands.find((h) => h.studentId === student.id);
                return (
                  <button
                    key={`${seat.row}-${seat.col}`}
                    type="button"
                    data-student-id={student.id}
                    onClick={() => onSeatClick(student.id)}
                    title={hand ? `${student.name}${HAND_KIND_LABELS[hand.kind]}，点击请他说` : `点名 ${student.name} 回答`}
                    className="relative flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 rounded-md transition-all hover:-translate-y-0.5 hover:shadow-sm cursor-pointer"
                    style={{
                      backgroundColor: hand ? "#FEF3C7" : student.bubbleColor + "12",
                      boxShadow: hand ? "0 0 0 2px #F59E0B" : undefined,
                    }}
                  >
                    {hand && (
                      <span
                        className="absolute -top-1.5 -right-1 text-[13px] leading-none animate-bounce"
                        aria-hidden="true"
                      >
                        {hand.kind === "confused" ? "❓" : "✋"}
                      </span>
                    )}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={student.avatar}
                      alt=""
                      className="w-7 h-7 rounded-full object-cover shrink-0"
                      style={{ boxShadow: `0 0 0 1.5px ${student.bubbleColor}` }}
                    />
                    <span className="text-[10px] font-medium text-foreground leading-none truncate max-w-full">
                      {student.name}
                    </span>
                    {hand && (
                      <span className="text-[9px] leading-none font-semibold" style={{ color: "#B45309" }}>
                        {HAND_KIND_LABELS[hand.kind]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        {hands.length > 0 && (
          <p className="text-[10px] mt-1.5" style={{ color: "#B45309" }}>
            {hands.map((h) => STUDENTS.find((s) => s.id === h.studentId)?.name).filter(Boolean).join("、")} 想发言，点击姓名请他说
          </p>
        )}
      </div>

      <Separator />

      {/* ===== 带教导师对话 ===== */}
      <div className="flex-1 flex flex-col min-h-0 px-3 pt-2 overflow-hidden">
        <div className="flex items-center gap-1.5 mb-1.5 shrink-0">
          <MessageSquare className="h-3.5 w-3.5" style={{ color: currentTheme.accentColor, opacity: 0.7 }} />
          <span className="text-xs font-medium" style={{ color: currentTheme.mutedText }}>向带教导师请教</span>
        </div>

        <div
          className="flex-1 min-h-[96px] border rounded-xl mb-2 overflow-y-auto"
          style={{
            borderColor: currentTheme.cardBorder,
            background: currentTheme.inputBg,
          }}
        >
          <div ref={scrollRef} className="p-3 space-y-3">
            {session.assistantMessages.length === 0 && (
              <div className="text-center py-3">
                <p className="text-xs" style={{ color: currentTheme.mutedText }}>
                  卡住了可以问我：这里该怎么检查理解？学生答错了怎么接？
                </p>
              </div>
            )}

            {session.assistantMessages.map((msg: AssistantMessage, idx: number) =>
              msg.role === "user" ? (
                <div key={idx} className="flex justify-end">
                  <div
                    className="max-w-[85%] px-3 py-2 rounded-xl rounded-br-md text-sm shadow-sm break-words overflow-hidden"
                    style={{
                      background: currentTheme.accentColor,
                      color: currentTheme.btnText,
                    }}
                  >
                    {msg.content}
                  </div>
                </div>
              ) : (
                <div key={idx} className="flex justify-start">
                  <div
                    className="max-w-[85%] px-3 py-2.5 rounded-xl rounded-bl-md border text-sm leading-relaxed break-words overflow-hidden"
                    style={{
                      background: currentTheme.accentLight,
                      borderColor: currentTheme.cardBorder,
                      color: currentTheme.bodyText,
                    }}
                  >
                    <AIMessageContent content={msg.content} isStreaming={idx === session.assistantMessages.length - 1 && isStreaming} />
                  </div>
                </div>
              )
            )}

            {isStreaming && session.assistantMessages.length === 0 && (
              <div className="flex justify-start">
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl rounded-bl-md bg-muted/50 text-sm text-muted-foreground">
                  <Bot className="h-4 w-4 animate-pulse" />
                  正在思考...
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 快捷提问 */}
        <div className="mb-2 space-y-1.5" aria-label="AI 助教快捷提问">
          <p className="flex items-center gap-1 text-[10px] font-semibold" style={{ color: currentTheme.mutedText }}>
            <Sparkles className="h-3 w-3" aria-hidden /> 快捷提问
          </p>
          <div className="flex flex-wrap gap-1.5">
            {assistantQuickPrompts.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => void sendToAssistant(q)}
                disabled={isStreaming}
                className="rounded-full px-2.5 py-1 text-[11px] transition-all hover:opacity-80 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                style={{
                  background: `${currentTheme.accentColor}14`,
                  border: `1px solid ${currentTheme.accentColor}44`,
                  color: currentTheme.accentColor,
                }}
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        {/* 输入框 */}
        <div className="flex items-end gap-2 mb-2">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="向带教导师提问..."
            className="min-h-[40px] max-h-[100px] resize-none rounded-lg pr-4 text-sm"
            style={{
              background: currentTheme.inputBg,
              borderColor: currentTheme.inputBorder,
              color: currentTheme.bodyText,
            }}
            rows={1}
            disabled={isStreaming}
          />
          <Button
            onClick={() => sendToAssistant()}
            disabled={!input.trim() || isStreaming}
            size="icon"
            className="h-[40px] w-[40px] rounded-lg shrink-0"
            style={{
              background: currentTheme.accentColor,
              color: currentTheme.btnText,
              opacity: (!input.trim() || isStreaming) ? 0.5 : 1,
            }}
            aria-label="发送"
          >
            <SendIcon className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Separator />

      {/* ===== 下课按钮 ===== */}
      <div className="p-3 pb-3">
        <Button
          onClick={onEndClass}
          variant="outline"
          className="w-full py-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2"
          style={{
            borderColor: currentTheme.cardBorder,
            color: currentTheme.bodyText,
            background: "transparent",
          }}
        >
          <LogOut className="h-4 w-4" />
          下课 · 生成课堂报告
        </Button>
        <p className="text-[10px] text-muted-foreground/50 text-center mt-1.5">
          生成课堂报告：知识点覆盖、目标落实与教学评价
        </p>
      </div>
    </div>
  );
}

// 简单的Send图标（避免额外导入问题）
function SendIcon({ className }: { className?: string }) {
  return (
    <svg className={className || ""} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 19V5M5 12l7-7 7 7" transform="rotate(90 12 12)" />
    </svg>
  );
}

// ===== 轻量级 Markdown 渲染器（支持流式输出） =====
function renderMarkdown(text: string): string {
  let html = text;

  // 转义HTML特殊字符（在markdown处理之前）
  html = html
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  // 代码块 ``` ... ```
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_match, lang, code) => {
    return `<pre class="my-2 p-2.5 rounded-lg bg-foreground/5 border border-border/50 overflow-x-auto text-xs font-mono leading-relaxed"><code class="text-foreground/90">${code.trim()}</code></pre>`;
  });

  // 行内代码 `...`
  html = html.replace(/`([^`\n]+)`/g, '<code class="px-1.5 py-0.5 rounded bg-primary/10 text-primary font-mono text-[13px]">$1</code>');

  // 标题 ## / ###
  html = html.replace(/^### (.+)$/gm, '<h3 class="text-sm font-bold text-foreground mt-3 mb-1.5">$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2 class="text-base font-bold text-foreground mt-4 mb-2">$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1 class="text-lg font-bold text-foreground mt-4 mb-2">$1</h1>');

  // 加粗 **text** 或 __text__
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong class="font-bold text-foreground">$1</strong>');
  html = html.replace(/__(.+?)__/g, '<strong class="font-bold text-foreground">$1</strong>');

  // 斜体 *text* 或 _text_（排除已处理的加粗）
  html = html.replace(/(?<!\*)\*(?!\*)([^*\n]+)(?<!\*)\*(?!\*)/g, '<em class="italic text-foreground/80">$1</em>');

  // 无序列表 - * 或 -
  html = html.replace(/^[\s]*[-*] (.+)$/gm, '<li class="ml-3 list-disc text-foreground/85 text-[13px] leading-relaxed">$1</li>');
  // 包裹连续的li
  html = html.replace(/(<li[\s\S]*?<\/li>)(\n<li)/g, '$1$2');
  html = html.replace(/((?:<li[\s\S]*?<\/li>\n?)+)/g, '<ul class="my-2 pl-1 space-y-0.5">$1</ul>');

  // 有序列表 1. 2.
  html = html.replace(/^[\s]*(\d+)\. (.+)$/gm, '<li class="ml-3 list-decimal text-foreground/85 text-[13px] leading-relaxed">$2</li>');
  html = html.replace(/((?:<li[\s\S]*?<\/li>\n?)+)/g, (match) => {
    if (match.includes('list-decimal')) {
      return `<ol class="my-2 pl-1 space-y-0.5">${match}</ol>`;
    }
    return match;
  });

  // 分隔线 ---
  html = html.replace(/^---$/gm, '<hr class="my-3 border-border" />');

  // 段落：双换行或首行
  html = html.replace(/\n\n+/g, '</p><p class="mb-2 text-[13px] leading-relaxed text-foreground/85">');
  html = html.replace(/\n/g, '<br />');

  // 包裹整体
  html = `<p class="mb-2 text-[13px] leading-relaxed text-foreground/85">${html}</p>`;

  // 清理空标签
  html = html.replace(/<p[^>]*><\/p>/g, '');
  html = html.replace(/<br\s*\/?>\s*<\/p>/g, '</p>');

  return html;
}

// AI回复消息组件（Markdown渲染 + 流式光标）
function AIMessageContent({ content, isStreaming }: { content: string; isStreaming: boolean }) {
  return (
    <div
      className="[&_p]:mb-2 [&_p]:text-[13px] [&_p]:leading-relaxed [&_p]:text-foreground/85 [&_strong]:font-bold [&_strong]:text-foreground [&_em]:italic [&_em]:text-foreground/80 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-primary/10 [&_code]:text-primary [&_code]:font-mono [&_code]:text-[13px] [&_ul]:my-2 [&_ul]:pl-1 [&_ul]:space-y-0.5 [&_ol]:my-2 [&_ol]:pl-1 [&_li]:text-foreground/85 [&_li]:text-[13px] [&_li]:leading-relaxed [&_h1]:text-lg [&_h1]:font-bold [&_h1]:mt-4 [&_h1]:mb-2 [&_h2]:text-base [&_h2]:font-bold [&_h2]:mt-4 [&_h2]:mb-2 [&_h3]:text-sm [&_h3]:font-bold [&_h3]:mt-3 [&_h3]:mb-1.5 [&_pre]:my-2 [&_pre]:p-2.5 [&_pre]:rounded-lg [&_pre]:bg-foreground/5 [&_pre]:border [&_pre]:border-border/50 [&_pre]:overflow-x-auto [&_pre]:text-xs [&_pre]:font-mono"
      dangerouslySetInnerHTML={{ __html: renderMarkdown(content) }}
    />
  );
}
