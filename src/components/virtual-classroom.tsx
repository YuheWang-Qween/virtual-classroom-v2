"use client";
import { useState, useCallback, useRef, useEffect, type SyntheticEvent } from "react";
import ReactDOM from "react-dom";
import { PanelLeftOpen, X } from "lucide-react";
import { LessonSetup } from "@/components/math/lesson-setup";
import { PaperCard, PaperHeader, PaperSteps, PAPER, toPaperTheme } from "@/components/math/paper";
import { BoardPanel } from "@/components/math/board-panel";
import { ExercisePanel, type ExerciseDraft } from "@/components/math/exercise-panel";
import { COURSE_SUBTITLE, COURSE_TITLE } from "@/lib/math/course-identity";
import { SCENES, describeLesson } from "@/lib/math/scenes";
import { readLessonPlan } from "@/lib/math/lesson-plan-stream";
import { MONOLOGUE_ALERT_MS, MONOLOGUE_REPEAT_MS, MAX_VISIBLE_ALERTS } from "@/lib/math/mentor-config";
import type { ExercisePrompt, HandKind, LessonBlueprint, LessonContext, MentorAlert, RaisedHand, SentExercise } from "@/lib/math/types";
import type { ClassMessage, ClassSession } from "@/lib/types";
import { STUDENTS } from "@/lib/students";
import { ThemeSelector, THEME_PRESETS, FONT_OPTIONS, FONT_SIZE_OPTIONS, type ThemePreset } from "@/lib/theme";

const THEMES = Object.values(THEME_PRESETS);
import ClassroomView, { type ClassroomVideoControls } from "@/components/classroom-view";
import { TeacherPanel } from "@/components/teacher-panel";
import SessionBadge from "@/components/session-badge";
import type { SessionUser } from "@/lib/supabase-auth";

// ============================================================
// ============================================================
// 5种完全不同的主题风格（布局+配色+按钮形态）
// 方案评比结果：阳光自然教室(9.2) > 温馨书屋(8.5) > 现代白板(8.0)
// ============================================================

function createEmptySession(): ClassSession {
    return {
        phase: "select",
        subject: SCENES.middle.subject,
        textbook: "",
        messages: [],
        assistantMessages: [],
        startTime: Date.now(),
        lesson: null,
        blueprint: null,
        blueprintStatus: "idle",
        seenBankIds: [],
        board: [],
        exercises: [],
        sentBankIds: [],
        hands: [],
        alerts: [],
    };
}

function newId(prefix: string): string {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// ---- 启动动画 ----
function SplashScreen({ onComplete, theme }: { onComplete: () => void; theme: ThemePreset }) {
    const [progress, setProgress] = useState(0);
    const [skipped, setSkipped] = useState(false);

    useEffect(() => {
        if (skipped) { onComplete(); return; }
        const start = Date.now();
        const duration = 3000;
        const timer = setInterval(() => {
            const elapsed = Date.now() - start;
            setProgress(Math.min(elapsed / duration, 1));
            if (elapsed >= duration) {
                clearInterval(timer);
                setTimeout(onComplete, 200);
            }
        }, 30);
        return () => clearInterval(timer);
    }, [skipped, onComplete]);

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden"
            style={{
                transition: "opacity 500ms ease-out",
                opacity: skipped ? 0 : 1,
            }}
        >
            {/* 背景：主题实景 + 缓慢推近 */}
            <div className="absolute inset-0 overflow-hidden">
                <div
                    className="absolute inset-0"
                    style={{
                        backgroundImage: `url(${theme.bgImage})`,
                        backgroundSize: "cover",
                        backgroundPosition: "center",
                        animation: "kenburns 9s ease-out forwards",
                    }}
                />
                {/* 底部局部渐变：仅压暗下部控件区域，照片上部完整呈现 */}
                <div
                    className="absolute inset-x-0 bottom-0 h-[45%] pointer-events-none"
                    style={{
                        background: theme.splashBottomGradient,
                    }}
                />
            </div>

            {/* 左上角：校徽 + 校名（启动页品牌标识） */}
            <div
                className="absolute top-4 left-5 md:top-5 md:left-6 z-20 flex items-center gap-3"
                style={{ animation: "fadeInUp 0.8s ease-out 0.1s forwards", opacity: 0 }}
            >
                <img
                    src="/school-badge.png"
                    alt="唐山师范学院校徽"
                    className="w-9 h-9 md:w-11 md:h-11"
                    style={{ filter: "drop-shadow(0 2px 10px rgba(20,12,8,0.5))" }}
                />
                <div className="flex flex-col relative">
                    <div
                        aria-hidden
                        className="absolute -inset-x-4 -inset-y-2.5 rounded-2xl pointer-events-none"
                        style={{ background: theme.splashTitleGlow, animation: "fadeInUp 0.8s ease-out 0.1s forwards", opacity: 0 }}
                    />
                    <span
                        className="relative text-sm md:text-base font-semibold leading-tight"
                        style={{ color: theme.onBgTitle, textShadow: `0 1px 6px ${theme.onBgShadow}, 0 0 16px ${theme.onBgShadow}` }}
                    >
                        唐山师范学院
                    </span>
                    <span
                        className="relative text-[9px] md:text-[10px] tracking-[0.08em] leading-tight"
                        style={{ color: theme.onBgSub, textShadow: `0 1px 4px ${theme.onBgShadow}, 0 0 12px ${theme.onBgShadow}` }}
                    >
                        TANGSHAN NORMAL UNIVERSITY
                    </span>
                </div>
            </div>

            <div className="relative z-10 flex flex-col items-center" style={{ paddingTop: "24vh" }}>
                <div className="relative flex flex-col items-center gap-3 px-4 text-center">
                    {/* 标题区椭圆柔光垫：仅垫住文字区域，非全屏遮罩，保证深色文字在复杂照片纹理上可读 */}
                    <div
                        aria-hidden
                        className="absolute -inset-x-24 -inset-y-14 pointer-events-none"
                        style={{ background: theme.splashTitleGlow, animation: "fadeInUp 0.8s ease-out forwards", opacity: 0 }}
                    />
                    <div
                        className="relative text-3xl sm:text-4xl md:text-5xl font-serif font-bold select-none"
                        style={{
                            animation: "fadeInUp 0.8s ease-out forwards",
                            color: theme.onBgTitle,
                            textShadow: `0 2px 14px ${theme.onBgShadow}, 0 0 46px ${theme.onBgShadow}, 0 0 90px ${theme.onBgShadow}`,
                        }}
                    >
                        {COURSE_TITLE}
                    </div>
                    <div
                        className="relative text-sm md:text-base tracking-[0.06em] select-none"
                        style={{
                            animation: "fadeInUp 0.8s ease-out 0.2s both",
                            color: theme.onBgSub,
                            textShadow: `0 1px 8px ${theme.onBgShadow}, 0 0 18px ${theme.onBgShadow}, 0 0 36px ${theme.onBgShadow}`,
                        }}
                    >
                        {COURSE_SUBTITLE}
                    </div>
                </div>
            </div>

            {/* 进度条 + 跳过按钮：沉底，落在底部渐变区内 */}
            <div className="absolute inset-x-0 bottom-16 z-10 flex flex-col items-center gap-5">
                <div className="w-64 h-[2px] bg-white/15 rounded-full overflow-hidden">
                    <div
                        className="h-full rounded-full transition-all duration-75 ease-linear"
                        style={{
                            width: `${progress * 100}%`,
                            background: "linear-gradient(90deg, #e8926b, #f5c07a)",
                            boxShadow: "0 0 12px rgba(240,160,90,0.45)",
                        }}
                    />
                </div>

                {!skipped && (
                    <button
                        type="button"
                        onClick={() => setSkipped(true)}
                        className="flex items-center gap-1.5 px-5 py-2 rounded-full text-sm font-medium cursor-pointer select-none transition-all duration-200"
                        style={{
                            background: "rgba(26,16,11,0.35)",
                            border: "1px solid rgba(255,215,175,0.35)",
                            color: "#FFF3E4",
                            backdropFilter: "blur(8px)",
                            textShadow: "0 1px 4px rgba(30,15,8,0.4)",
                        }}
                    >
                        <span>跳过</span>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="9 18 15 12 9 6" />
                        </svg>
                    </button>
                )}
            </div>

            <div
                className="absolute bottom-8 text-[11px] tracking-wide select-none relative"
                style={{ animation: "fadeInUp 0.8s ease-out 0.5s forwards, opacity: 0", color: theme.onBgSub, textShadow: `0 1px 6px ${theme.onBgShadow}, 0 0 14px ${theme.onBgShadow}, 0 0 28px ${theme.onBgShadow}` }}
            >
                唐山师范学院 · AI教学模拟平台
            </div>

            <style>{`
                @keyframes fadeInUp {
                    from { opacity: 0; transform: translateY(16px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                @keyframes kenburns {
                    from { transform: scale(1.02); }
                    to { transform: scale(1.14); }
                }
            `}</style>
        </div>
    );
}

function SelectScreen(
    {
        onPrepareLesson,
        onStartClass,
        themeId, setThemeId,
        fontId, setFontId,
        fontSizeId, setFontSizeId
    }: {
        onPrepareLesson: (lesson: LessonContext) => void;
        onStartClass: (lesson: LessonContext) => void;
        themeId: string; setThemeId: (v: string) => void;
        fontId: string; setFontId: (v: string) => void;
        fontSizeId: string; setFontSizeId: (v: string) => void;
    }
) {
    const [isStarting, setIsStarting] = useState(false);
    // ---- 两步流程：先选讲授内容，再查看班级学生 ----
    const [step, setStep] = useState<"content" | "class">("content");
    const [pendingLesson, setPendingLesson] = useState<LessonContext | null>(null);
    // ---- 班级成员详情 ----
    const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);

    const baseTheme = THEME_PRESETS.find(t => t.id === themeId) || THEME_PRESETS[0];
    // 开课页卡片统一用暖色纸质配色，主题只决定背景照片
    const currentTheme = toPaperTheme(baseTheme);
    const currentFont = FONT_OPTIONS.find(f => f.id === fontId) || FONT_OPTIONS[0];
    const currentFontSize = FONT_SIZE_OPTIONS.find(s => s.id === fontSizeId) || FONT_SIZE_OPTIONS[1];
    const selectedStudent = selectedStudentId ? STUDENTS.find(s => s.id === selectedStudentId) : null;

    const handleContentDone = (lesson: LessonContext) => {
        setPendingLesson(lesson);
        setStep("class");
        onPrepareLesson(lesson);
    };

    const handleStart = () => {
        if (!pendingLesson) return;
        setIsStarting(true);
        setTimeout(() => {
            onStartClass(pendingLesson);
        }, 300);
    };

    return (
        <div
            className="relative min-h-screen lg:h-screen lg:overflow-hidden"
            style={{
                fontFamily: currentFont.family,
                fontSize: currentFontSize.size,
            }}
        >
            {/* ===== 背景：随主题切换的实景照片 ===== */}
            <div
                className="fixed inset-0 z-0 pointer-events-none"
                style={{
                    backgroundImage: `url(${baseTheme.bgImage})`,
                    backgroundSize: "cover",
                    backgroundPosition: "center",
                    transition: "background-image 0.5s ease",
                }}
            />
            {/* ===== 暖色柔光：压低照片的花丛细节，让纸张卡片更突出 ===== */}
            <div className="fixed inset-0 z-0 pointer-events-none" style={{ background: "rgba(250,240,232,0.42)" }} />
            {/* ===== 内容层 ===== */}
            <div className="relative z-10 min-h-screen lg:h-screen lg:overflow-hidden flex flex-col" style={{ color: currentTheme.bodyText }}>

                {/* ===== 顶栏：学情入口 + 主题选择器（右侧，避开左上角会话徽章） ===== */}
                <div
                    className="w-full px-5 pt-16 pb-2 sm:py-2 md:px-6 lg:py-2.5"
                >
                    <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
                        <a
                            href="/practice"
                            className="flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-all hover:shadow-sm active:scale-[0.97]"
                            style={{
                                background: "rgba(30,19,13,0.42)",
                                borderColor: "rgba(255,215,175,0.28)",
                                color: "#FFF3E4",
                                backdropFilter: "blur(8px)",
                                WebkitBackdropFilter: "blur(8px)",
                            }}
                        >
                            <svg
                                className="w-4 h-4"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={1.8}
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                                />
                            </svg>
                            我的学情分析
                        </a>
                        <ThemeSelector themeId={themeId} fontId={fontId} fontSizeId={fontSizeId} onThemeChange={setThemeId} onFontChange={setFontId} onFontSizeChange={setFontSizeId} onDark />
                    </div>
                </div>

                {/* ===== 主体内容：两步流程（第一步选内容，第二步看学生） ===== */}
                <div className="flex-1 min-h-0 w-full max-w-7xl mx-auto p-4 md:p-5 lg:px-8 lg:py-4 flex flex-col items-center justify-center">

                        {/* ===== 第一步：选择讲授内容（返回修改时保留已填内容） ===== */}
                        <div className={`w-full max-w-5xl max-h-full min-h-0 flex-col ${step === "content" ? "flex" : "hidden"}`}>
                        <PaperCard className="px-6 py-7 md:px-12 md:py-9 max-h-full min-h-0" testId="paper-content">
                            <PaperHeader />
                            <LessonSetup
                                theme={currentTheme}
                                isStarting={false}
                                onStart={handleContentDone}
                            />
                        </PaperCard>
                    </div>

                    {/* ===== 第二步：认识班级学生 ===== */}
                    <div className={`w-full max-w-5xl flex-1 min-h-0 flex-col ${step === "class" ? "flex" : "hidden"}`}>
                    <PaperCard className="px-6 py-6 md:px-12 md:py-7 flex-1 min-h-0" testId="paper-class">
                        <PaperHeader compact />
                        <PaperSteps current={3} />
                        <div className="mt-5 flex flex-col flex-1 min-h-0">
                        {/* 本次讲授内容 + 返回修改 */}
                        {pendingLesson && (
                            <div
                                className="mb-4 shrink-0 rounded px-4 py-3 flex items-start gap-3"
                                style={{ background: currentTheme.accentLight, border: `1px solid ${currentTheme.accentColor}33` }}
                                data-testid="lesson-summary"
                            >
                                <div className="min-w-0 flex-1">
                                    <p className="text-[11px] font-semibold" style={{ color: currentTheme.accentColor }}>
                                        {SCENES[pendingLesson.scene].name} · {pendingLesson.volumeLabel ?? "自拟知识点"}
                                    </p>
                                    <p className="text-base font-bold mt-0.5 truncate" style={{ color: currentTheme.titleColor }}>
                                        {pendingLesson.title}
                                    </p>
                                    {pendingLesson.goal && (
                                        <p className="text-xs mt-1 leading-relaxed line-clamp-2" style={{ color: currentTheme.bodyText }}>
                                            育人目标：{pendingLesson.goal}
                                        </p>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setStep("content")}
                                    className="shrink-0 px-3 py-1.5 rounded-lg border text-xs font-medium transition-all hover:shadow-sm"
                                    style={{ borderColor: currentTheme.inputBorder, color: currentTheme.bodyText, background: currentTheme.inputBg }}
                                >
                                    ← 返回修改
                                </button>
                            </div>
                        )}

                        {/* 班级成员标题（说明并入标题行，省出垂直空间） */}
                        <div
                            className="text-sm font-bold mb-2.5 flex items-center gap-2 shrink-0"
                            style={{ color: currentTheme.titleColor }}
                        >
                            <span className="w-1 h-4 rounded-full" style={{ backgroundColor: currentTheme.accentColor }} />
                            班级成员 ({STUDENTS.length}人)
                            <span className="ml-1 text-[11px] font-normal hidden md:inline" style={{ color: currentTheme.mutedText }}>
                                点击头像查看档案；上课时他们会按各自特点回应你
                            </span>
                        </div>

                        <div
                            className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 overflow-y-auto"
                            style={{ scrollbarWidth: "thin" }}
                        >
                        {/* 成员网格：彩色头像（每人专属气泡色），lg 下 6 列 × 2 行，矮视口也放得下 */}
                        <div className="lg:col-span-5 grid grid-cols-4 lg:grid-cols-6 gap-1.5 content-start">
                            {STUDENTS.map(student => {
                                const isSel = selectedStudentId === student.id;
                                return (
                                    <button
                                        key={student.id}
                                        type="button"
                                        onClick={() => setSelectedStudentId(
                                            selectedStudentId === student.id ? null : student.id
                                        )}
                                        className="flex flex-col items-center gap-1 py-1.5 rounded-xl transition-all duration-200 cursor-pointer hover:bg-black/[0.03] group"
                                    >
                                        <span
                                            className="relative block rounded-full overflow-hidden"
                                            style={{
                                                width: 46,
                                                height: 46,
                                                boxShadow: "0 1px 4px rgba(0,0,0,0.18)",
                                            }}
                                        >
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                                src={student.avatar}
                                                alt={student.name}
                                                className="w-full h-full object-cover"
                                                draggable={false}
                                            />
                                        </span>
                                        <span
                                            className="text-[11px] leading-none truncate w-full text-center transition-colors"
                                            style={{
                                                color: isSel ? student.bubbleColor : currentTheme.mutedText,
                                                fontWeight: isSel ? 700 : 400,
                                            }}
                                        >
                                            {student.name.slice(1)}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>

                        {/* 成员详情面板：行高由档案内容撑起，成员区整体滚动兜底 */}
                        <div
                            className="lg:col-span-7 min-h-[220px] rounded-xl border p-3 lg:p-3.5 overflow-hidden"
                            style={{
                                background: currentTheme.detailBg,
                                borderColor: currentTheme.studentCardBg,
                            }}
                        >
                            {selectedStudent ? (
                                <div className="h-full overflow-y-auto pr-1" style={{ scrollbarWidth: "thin" }}>
                                    <div
                                        className="rounded-xl p-3"
                                        style={{
                                            background: "rgba(249,251,253,0.82)",
                                            border: `1px solid ${selectedStudent.bubbleColor}30`,
                                        }}
                                    >
                                        {/* 档案头：大头像 + 姓名 + 徽章 */}
                                        <div className="flex items-center gap-3 pb-2.5 mb-2.5 border-b" style={{ borderColor: `${selectedStudent.bubbleColor}1f` }}>
                                            <div
                                                className="w-11 h-11 rounded-full overflow-hidden shrink-0"
                                                style={{
                                                    boxShadow: `0 3px 12px ${selectedStudent.bubbleColor}45, 0 0 0 2px ${selectedStudent.bubbleColor}55`,
                                                }}
                                            >
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img
                                                    src={selectedStudent.avatar}
                                                    alt={selectedStudent.name}
                                                    className="w-full h-full object-cover"
                                                    draggable={false}
                                                />
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <h3 className="font-bold text-base leading-tight" style={{ color: currentTheme.titleColor }}>
                                                    {selectedStudent.name}
                                                </h3>
                                                <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                                    <span
                                                        className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                                                        style={{
                                                            background: "rgba(249,251,253,0.85)",
                                                            color: currentTheme.mutedText,
                                                            border: `1px solid ${currentTheme.inputBorder}`,
                                                        }}
                                                    >
                                                        {selectedStudent.gender === "female" ? "♀ 女生" : "♂ 男生"}
                                                    </span>
                                                    <span
                                                        className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                                                        style={{
                                                            background: "rgba(249,251,253,0.85)",
                                                            color: currentTheme.mutedText,
                                                            border: `1px solid ${currentTheme.inputBorder}`,
                                                        }}
                                                    >
                                                        第{selectedStudent.seatRow}行 · 第{selectedStudent.seatCol}列
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        {/* 2×2 特质板块 */}
                                        <div className="grid grid-cols-2 gap-2">
                                            {[
                                                { icon: "✦", label: "性格特点", text: selectedStudent.personality },
                                                { icon: "◈", label: "学力水平", text: selectedStudent.academicLevel },
                                                { icon: "✎", label: "语言风格", text: selectedStudent.languageStyle },
                                                { icon: "❖", label: "人生态度", text: generateStudentValues(selectedStudent) },
                                            ].map(block => (
                                                <div
                                                    key={block.label}
                                                    className="rounded-lg p-2.5"
                                                    style={{
                                                        background: "rgba(249,251,253,0.8)",
                                                        border: `1px solid ${currentTheme.inputBorder}`,
                                                    }}
                                                >
                                                    <div className="flex items-center gap-1.5 mb-1">
                                                        <span className="text-xs" style={{ color: selectedStudent.bubbleColor }}>
                                                            {block.icon}
                                                        </span>
                                                        <span
                                                            className="text-xs font-bold"
                                                            style={{ color: currentTheme.titleColor }}
                                                        >
                                                            {block.label}
                                                        </span>
                                                    </div>
                                                    <p className="text-[12px] leading-normal" style={{ color: currentTheme.bodyText }}>
                                                        {block.text}
                                                    </p>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <div className="h-full flex flex-col items-center justify-center gap-2">
                                    <span
                                        className="w-12 h-12 rounded-full flex items-center justify-center text-xl"
                                        style={{ background: `${currentTheme.accentColor}12`, color: currentTheme.accentColor }}
                                    >
                                        ☺
                                    </span>
                                    <p className="text-sm" style={{ color: currentTheme.mutedText, opacity: 0.6 }}>
                                        点击上方头像，查看学生档案
                                    </p>
                                </div>
                            )}
                        </div>

                        </div>

                        <button
                            type="button"
                            onClick={handleStart}
                            disabled={!pendingLesson || isStarting}
                            data-testid="enter-classroom"
                            className="mt-4 self-end px-12 py-3 rounded text-base font-bold tracking-[0.2em] shadow-md hover:shadow-lg transition-shadow shrink-0 disabled:opacity-50"
                            style={{ background: PAPER.rust, color: "#fff", fontFamily: PAPER.serif }}
                        >
                            {isStarting ? "正在进入教室…" : "开始上课"}
                        </button>
                        </div>
                    </PaperCard>
                    </div>
                </div>

                {/* ===== 底部页脚 ===== */}
                <div
                    className="pb-2 md:pb-3 pt-0 text-center text-[11px] tracking-[0.25em] select-none shrink-0"
                    style={{ textShadow: `0 1px 6px ${currentTheme.onBgShadow}`, color: currentTheme.onBgSub }}
                >
                    唐山师范学院 · AI教学模拟平台
                </div>
            </div>
        </div>
    );
}

/**
 * 根据学生人设生成三观与价值观描述
 */
function generateStudentValues(student: (typeof STUDENTS)[0]): string {
    const valuesMap: Record<string, string> = {
        s01: "重视内在修养，认为'静以修身'是人生信条。对世界保持好奇但表达含蓄，相信努力比天赋更重要。在集体中倾向于默默付出而非张扬表现。",
        s02: "自信乐观，认为'机会总是留给有准备的人'。喜欢竞争和挑战，认为失败是成长的阶梯。在团队中乐于担当领导角色，有强烈的责任感。",
        s03: "崇尚和谐友善的价值观，认为'己所不欲勿施于人'。重视人际关系，害怕冲突，倾向于通过沟通解决问题。对他人的感受非常敏感。",
        s04: "谨慎保守型价值观，认为'三思而后行'是处世准则。害怕犯错被批评，追求完美主义。内心渴望认可但不敢主动争取。",
        s05: "随性洒脱的生活态度，认为'开心最重要'。不拘小节，看重友情胜过成绩。相信真诚待人终会得到回报，不喜欢复杂的人际算计。",
        s06: "传统守序型价值观，认为遵守规则是社会运转的基础。尊重权威，相信勤奋能改变命运。对未来有明确规划，按部就班地前进。",
        s07: "机灵变通的实用主义者，认为'条条大路通罗马'。不拘泥于形式，善于发现捷径。好奇心强，对新鲜事物充满热情，但不擅长坚持。",
        s08: "朴实厚道的乡土价值观，认为'做人要踏实'。不善言辞但行动力强，相信天道酬勤。相信一步一个脚印，做题宁慢勿错。",
        s09: "叛逆中有创造力的价值观，认为'规则就是用来打破的'（适度）。讨厌死记硬背，崇尚理解和直觉。幽默感是他的社交武器，也是他面对压力的方式。",
        s10: "理性客观的知识分子价值观，认为'真理需要证据支撑'。逻辑至上，情感内敛。追求卓越但不炫耀，相信能力是最好的证明。",
        s11: "外向表现型的价值观，认为'存在感很重要'。渴望被关注和认可，有时会为了引起注意而做出出格举动。本质上善良热心，只是表达方式过于直接。",
        s12: "独立思考的内省型价值观，认为'独处是一种享受'。不随波逐流，有自己的判断标准。阅读和思考是他认识世界的窗口，文字比语言更能表达他的想法。",
    };
    return valuesMap[student.id] || "一位正在成长中的学生，拥有独特的个性和无限的潜力。";
}

/** Textarea 自适应高度 */

function ReportScreen(
    {
        session,
        saveNotice,
        onBackToSelect,
        currentTime,
        isGenerating
    }: {
        session: ClassSession;
        saveNotice: string | null;
        onBackToSelect: () => void;
        currentTime: number;
        isGenerating: boolean;
    }
) {
    const cleanHtml = (() => {
        if (!session.reportHtml)
            return "";

        let html = session.reportHtml.trim();
        const fenceMatch = html.match(/^```(?:html)?\s*\n([\s\S]*?)\n```\s*$/);

        if (fenceMatch)
            return fenceMatch[1];

        html = html.replace(/^```(?:html)?\s*\n?/, "");
        html = html.replace(/\n?```\s*$/, "");
        return html;
    })();

    const handleDownload = () => {
        if (!cleanHtml)
            return;

        const blob = new Blob([cleanHtml], {
            type: "text/html;charset=utf-8"
        });

        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `课堂报告_${new Date().toLocaleString("zh-CN").replace(/[\/:*?"<>|]/g, "_")}.html`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    if (isGenerating || !session.reportHtml) {
        return (
            <div
                className="min-h-screen bg-background flex flex-col items-center justify-center p-8">
                {}
                <div className="relative w-40 h-40 md:w-48 md:h-48 mb-10">
                    {}
                    <div
                        className="absolute inset-0 rounded-full bg-primary/8 animate-ping"
                        style={{
                            animationDuration: "2.5s"
                        }} />
                    {}
                    <div
                        className="absolute inset-[12px] rounded-full bg-primary/12 animate-pulse"
                        style={{
                            animationDuration: "1.8s"
                        }} />
                    {}
                    <div
                        className="absolute inset-[24px] rounded-full bg-gradient-to-br from-primary/20 via-primary/10 to-primary/5 border-2 border-primary/25 shadow-xl shadow-primary/15 flex items-center justify-center overflow-hidden">
                        {}
                        <div
                            className="absolute inset-0 rounded-full animate-spin"
                            style={{
                                animationDuration: "3s"
                            }}>
                            <svg className="w-full h-full" viewBox="0 0 100 100">
                                <defs>
                                    <linearGradient id="spinGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                                        <stop offset="0%" stopColor="currentColor" stopOpacity="0" />
                                        <stop offset="50%" stopColor="currentColor" stopOpacity="0.6" />
                                        <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                                    </linearGradient>
                                </defs>
                                <circle
                                    cx="50"
                                    cy="50"
                                    r="48"
                                    fill="none"
                                    stroke="url(#spinGrad)"
                                    strokeWidth="4"
                                    strokeLinecap="round"
                                    strokeDasharray="120 240"
                                    className="text-primary" />
                            </svg>
                        </div>
                        {}
                        <svg
                            className="w-14 h-14 md:w-16 md:h-16 text-primary animate-spin"
                            style={{
                                animationDuration: "4s",
                                animationDirection: "reverse"
                            }}
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={1.5}>
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                    </div>
                </div>
                {}
                <h2
                    className="text-2xl md:text-3xl font-serif font-bold text-foreground tracking-wide mb-3">AI 正在生成课堂报告
                            </h2>
                <p
                    className="text-base text-muted-foreground leading-relaxed max-w-md text-center mb-10">分析课堂数据 · 评估教学效果 · 生成专业报告
                            </p>
                {}
                <div className="w-72 max-w-[80vw] space-y-4">
                    <div className="h-2 bg-muted rounded-full overflow-hidden">
                        <div
                            className="h-full bg-gradient-to-r from-primary/50 via-primary to-primary/50 rounded-full animate-pulse"
                            style={{
                                width: "65%"
                            }} />
                    </div>
                    <div className="flex justify-center gap-2">
                        {[0, 1, 2].map(i => <span
                            key={i}
                            className="w-2.5 h-2.5 rounded-full bg-primary animate-bounce"
                            style={{
                                animationDelay: `${i * 0.18}s`,
                                animationDuration: "0.7s"
                            }} />)}
                    </div>
                    <p className="text-sm text-muted-foreground/60 text-center pt-1">请稍候，通常需要 10-20 秒...
                                  </p>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-background">
            {}
            <div
                className="sticky top-0 z-10 bg-background/80 backdrop-blur-sm border-b border-border/40">
                <div
                    className="max-w-4xl mx-auto px-4 py-3 md:py-4 grid grid-cols-[1fr_auto_1fr] items-center gap-4">
                    {}
                    <div className="flex items-center gap-3">
                        <div
                            className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center border border-primary/25 shadow-sm shrink-0">
                            <svg
                                className="w-5 h-5 text-primary"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={1.5}>
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                            </svg>
                        </div>
                        <div
                            className="hidden sm:flex items-center gap-1.5 text-xs text-muted-foreground">
                            <svg
                                className="w-3.5 h-3.5"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={1.5}>
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            <span>{new Date().toLocaleString("zh-CN")}</span>
                        </div>
                    </div>
                    {}
                    <h1
                        className="text-lg md:text-xl font-serif font-bold text-foreground tracking-tight text-center whitespace-nowrap">课堂报告
                                  </h1>
                    {}
                    <div className="flex items-center justify-end gap-2">
                        {}
                        {saveNotice && !(saveNotice.includes("失败") || saveNotice.includes("未能")) && (
                            <a
                                href="/practice"
                                className="px-4 py-2 text-sm font-medium text-primary hover:bg-primary/10 rounded-xl transition-all border border-primary/30 hover:border-primary/50 active:scale-[0.97] flex items-center gap-2"
                                style={{ padding: "4px 14px" }}>
                                <svg
                                    className="w-4 h-4"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth={1.8}>
                                    <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        d="M3 3v18h18M7 15v3m5-8v8m5-11v11" />
                                </svg>
                                <span>我的学情分析</span>
                            </a>
                        )}
                        {}
                        <button
                            onClick={handleDownload}
                            className="group relative px-4 py-2 text-sm font-medium text-primary-foreground bg-primary hover:bg-primary/90 rounded-xl transition-all shadow-sm shadow-primary/20 hover:shadow-md hover:shadow-primary/30 active:scale-[0.97] flex items-center gap-2"
                            style={{
                                padding: "4px"
                            }}>
                            <svg
                                className="w-4 h-4 group-hover:translate-y-0.5 transition-transform"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={2}>
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                            </svg>
                            <span>下载报告</span>
                        </button>
                        {}
                        <button
                            onClick={onBackToSelect}
                            className="px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground bg-background hover:bg-muted/60 rounded-xl transition-all border border-border/50 hover:border-border active:scale-[0.97] flex items-center gap-1.5"
                            style={{
                                padding: "4px"
                            }}>
                            <svg
                                className="w-4 h-4"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={1.8}>
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3" />
                            </svg>
                            <span>返回</span>
                        </button>
                    </div>
                </div>
            </div>
            {}
            <div className="max-w-4xl mx-auto px-4 py-8">
                {/* 学情保存结果提示（仅在失败时显示，成功时静默） */}
                {saveNotice && (saveNotice.includes("失败") || saveNotice.includes("未能")) && (
                    <div
                        className="mb-5 rounded-2xl border px-5 py-4 flex flex-wrap items-center justify-between gap-3 bg-destructive/8 border-destructive/30"
                    >
                        <div className="flex items-center gap-2.5">
                            <svg
                                className="w-5 h-5 shrink-0 text-destructive"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={1.8}
                            >
                                <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                                />
                            </svg>
                            <span className="text-sm text-foreground/85">{saveNotice}</span>
                        </div>
                    </div>
                )}
                {!cleanHtml ? (
                    <div className="bg-card rounded-2xl border border-border/40 shadow-lg">
                        <div className="text-center py-20">
                            <p className="text-muted-foreground text-lg">暂无报告内容</p>
                        </div>
                    </div>
                ) : (
                    <ReportFrame html={cleanHtml} />
                )}
            </div>
        </div>
    );
}

/**
 * 报告隔离渲染：LLM 生成的是完整 HTML 文档（自带样式与布局），
 * 直接 innerHTML 注入会被浏览器剥离 html/head/body 且与页面样式互相污染，
 * 因此用 iframe 渲染并按内容自动测量高度。
 */
function ReportFrame({ html }: { html: string }) {
    const [height, setHeight] = useState<number>(720);

    const handleLoad = useCallback((event: SyntheticEvent<HTMLIFrameElement>) => {
        try {
            const doc = event.currentTarget.contentDocument;
            if (!doc) return;
            const contentHeight = Math.max(
                doc.documentElement?.scrollHeight ?? 0,
                doc.body?.scrollHeight ?? 0,
            );
            if (contentHeight > 0) {
                setHeight(Math.min(contentHeight + 24, 30000));
            }
        } catch {
            // 跨域等异常时保留默认高度，iframe 内部自行滚动
        }
    }, []);

    return (
        <iframe
            title="课堂报告"
            srcDoc={html}
            onLoad={handleLoad}
            className="w-full rounded-2xl border border-border/40 bg-white shadow-lg"
            style={{ height, minHeight: 480 }}
            sandbox="allow-same-origin"
        />
    );
}

interface VirtualClassroomProps {
    /** 当前登录用户，仅在学科选择页渲染会话徽章（课堂/报告页不显示） */
    user?: SessionUser;
}

export default function HomePage({ user }: VirtualClassroomProps) {
    // 预加载全部主题背景图（启动页+选择页按主题切换）
    for (const t of THEMES) {
        ReactDOM.preload(t.bgImage, { as: "image" });
    }

    const [session, setSession] = useState<ClassSession>(createEmptySession);
    const [rightPanelOpen, setRightPanelOpen] = useState(true);
    const rightPanelToggleRef = useRef<HTMLButtonElement>(null);

    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [currentTime, setCurrentTime] = useState(Date.now());
    const [volumeLevel, setVolumeLevel] = useState(0);
    const [isRecording, setIsRecording] = useState(false);
    const [isEndingClass, setIsEndingClass] = useState(false);
    // 学情分析保存结果提示（成功/失败文案，null=未保存）
    const [saveNotice, setSaveNotice] = useState<string | null>(null);

    // ---- 全局主题/字体/字号状态（选择页+训练页共享） ----
    const [themeId, setThemeId] = useState<string>("morning-light");
    const [fontId, setFontId] = useState<string>("yahei");
    const [fontSizeId, setFontSizeId] = useState<string>("md");
    const [showSplash, setShowSplash] = useState<boolean>(true);

    // 从学情页返回（URL 带 skipSplash=1）时跳过启动动画，直接进入学科选择页
    useEffect(() => {
        if (typeof window === "undefined") return;
        const params = new URLSearchParams(window.location.search);
        if (params.get("skipSplash") === "1") {
            setShowSplash(false);
            params.delete("skipSplash");
            const query = params.toString();
            const nextUrl = query
                ? `${window.location.pathname}?${query}`
                : window.location.pathname;
            window.history.replaceState(null, "", nextUrl);
        }
    }, []);

    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(Date.now()), 60000);
        return () => clearInterval(timer);
    }, []);

    // 将主题设置应用到全局CSS变量（影响选择页+训练页）
    useEffect(() => {
        const currentTheme = THEME_PRESETS.find(t => t.id === themeId) || THEME_PRESETS[0];
        const currentFont = FONT_OPTIONS.find(f => f.id === fontId) || FONT_OPTIONS[0];
        const currentFontSize = FONT_SIZE_OPTIONS.find(s => s.id === fontSizeId) || FONT_SIZE_OPTIONS[1];
        const root = document.documentElement;
        root.style.setProperty("--theme-bg", currentTheme.bgGradient);
        root.style.setProperty("--theme-bg-pattern", currentTheme.bgPattern || "none");
        root.style.setProperty("--theme-body-bg", currentTheme.bodyBg);
        root.style.setProperty("--theme-card-bg", currentTheme.cardBg);
        root.style.setProperty("--theme-card-border", currentTheme.cardBorder);
        root.style.setProperty("--theme-card-shadow", currentTheme.cardShadow);
        root.style.setProperty("--theme-header-bg", currentTheme.headerBg);
        root.style.setProperty("--theme-header-text", currentTheme.headerText);
        root.style.setProperty("--theme-header-shadow", currentTheme.headerShadow);
        root.style.setProperty("--theme-title", currentTheme.titleColor);
        root.style.setProperty("--theme-body", currentTheme.bodyText);
        root.style.setProperty("--theme-muted", currentTheme.mutedText);
        root.style.setProperty("--theme-accent", currentTheme.accentColor);
        root.style.setProperty("--theme-accent-hover", currentTheme.accentHover);
        root.style.setProperty("--theme-accent-light", currentTheme.accentLight);
        root.style.setProperty("--theme-input-bg", currentTheme.inputBg);
        root.style.setProperty("--theme-input-border", currentTheme.inputBorder);
        root.style.setProperty("--theme-input-focus-ring", currentTheme.inputFocusRing);
        root.style.setProperty("--theme-student-card", currentTheme.studentCardBg);
        root.style.setProperty("--theme-student-hover", currentTheme.studentHoverBg);
        root.style.setProperty("--theme-student-selected-border", currentTheme.studentSelectedBorder);
        root.style.setProperty("--theme-detail-bg", currentTheme.detailBg);
        root.style.setProperty("--theme-detail-border", currentTheme.detailBorder);
        root.style.setProperty("--theme-btn-bg", currentTheme.btnBg);
        root.style.setProperty("--theme-btn-text", currentTheme.btnText);
        root.style.setProperty("--theme-btn-hover-bg", currentTheme.btnHoverBg);
        root.style.setProperty("--theme-btn-radius", currentTheme.btnRadius);
        root.style.setProperty("--theme-btn-shadow", currentTheme.btnShadow);
        root.style.setProperty("--theme-font-family", currentFont.family);
        root.style.setProperty("--theme-font-size", currentFontSize.size);
    }, [themeId, fontId, fontSizeId]);

    const isStreamingRef = useRef(false);
    const isPlayingAudioRef = useRef(false);
    const isListeningRef = useRef(false);
    const audioContextRef = useRef<AudioContext | null>(null);
    const analyserRef = useRef<AnalyserNode | null>(null);
    const mediaStreamRef = useRef<MediaStream | null>(null);
    const rafIdRef = useRef<number | null>(null);
    const silenceTimerRef = useRef<NodeJS.Timeout | null>(null);
    const currentAudioRef = useRef<HTMLAudioElement | null>(null);
    const vadThreshold = 25;
    const sendMessageRef = useRef<(text: string) => void>(() => {});
    const sendRecordingRef = useRef<(audioBlob: Blob) => void>(() => {});
    const stopTTSRef = useRef<() => void>(() => {});
    const playSpeechRef = useRef<(studentId: string, text: string, prefetchedUri?: string | null) => Promise<void>>(async () => {});
    const fetchTtsRef = useRef<(studentId: string, text: string) => Promise<string | null>>(async () => null);
    /** TTS 批次锁：一轮多学生流水线期间持有，防止播放间隙提前恢复监听 */
    const ttsHoldRef = useRef<{ hold: () => void; release: () => void } | null>(null);
    /** 学生回复流水线的顺序播放链（保证先到先播） */
    const replyChainRef = useRef<Promise<void>>(Promise.resolve());

    const videoControlRef = useRef<ClassroomVideoControls | null>(null);

    // ---- 数学课堂：最新会话快照（供异步回调读取）与独讲计时 ----
    const sessionRef = useRef(session);
    useEffect(() => { sessionRef.current = session; }, [session]);
    const playTtsQueueRef = useRef<(msgs: ClassMessage[]) => Promise<void>>(async () => {});
    /** 自上次与学生互动后，第一段讲授的时刻；null 表示还没开始单向讲授 */
    const lectureSinceInteractionRef = useRef<number | null>(null);
    const lastMonologueAlertAtRef = useRef<number>(0);
    /** 距上次有学生举手已过的讲授段数 */
    const segmentsSinceHandRef = useRef<number>(0);

    const pushAlert = useCallback((kind: MentorAlert["kind"], text: string) => {
        setSession(prev => ({
            ...prev,
            alerts: [...prev.alerts, { id: newId("alert"), kind, text, createdAt: Date.now() }].slice(-MAX_VISIBLE_ALERTS),
        }));
    }, []);

    /** 学生作答 / 点名 / 发题：视为关注了学生反应，独讲计时清零 */
    const markInteraction = useCallback(() => {
        lectureSinceInteractionRef.current = null;
        setSession(prev => prev.alerts.some(a => a.kind === "monologue")
            ? { ...prev, alerts: prev.alerts.filter(a => a.kind !== "monologue") }
            : prev);
    }, []);

    const blueprintRequestRef = useRef<LessonContext | null>(null);
    const loadBlueprint = useCallback(async (lesson: LessonContext, exclude: string[] = [], seenIds: string[] = []) => {
        if (blueprintRequestRef.current === lesson) return;
        blueprintRequestRef.current = lesson;
        setSession(prev => prev.lesson === lesson ? { ...prev, blueprintStatus: "loading", blueprintError: undefined } : prev);
        const showBatch = (batch: LessonBlueprint, status: "streaming" | "ready") => {
            setSession(prev => prev.lesson === lesson ? {
                ...prev,
                blueprint: prev.blueprint ? { ...prev.blueprint, exercises: batch.exercises } : batch,
                seenBankIds: [...new Set([...prev.seenBankIds, ...batch.exercises.map(exercise => exercise.id)])],
                blueprintStatus: status,
            } : prev);
        };
        try {
            const response = await fetch("/api/lesson-plan", {
                method: "POST",
                headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
                body: JSON.stringify({ lesson, exclude, seenIds }),
            });
            const batch = await readLessonPlan(response, partial => showBatch(partial, "streaming"));
            showBatch(batch, "ready");
        } catch (err) {
            console.error("[课时蓝图] 失败:", err);
            let detail = err instanceof Error ? err.message : "请稍后重试。";
            if (err instanceof TypeError) detail = "连接出题服务失败，请检查网络后重试。";
            setSession(prev => prev.lesson === lesson ? { ...prev, blueprintStatus: "error", blueprintError: detail } : prev);
        } finally {
            if (blueprintRequestRef.current === lesson) blueprintRequestRef.current = null;
        }
    }, []);

    const handlePrepareLesson = useCallback((lesson: LessonContext) => {
        setSession({
            ...createEmptySession(),
            subject: SCENES[lesson.scene].subject,
            textbook: describeLesson(lesson),
            lesson,
            blueprintStatus: "loading",
        });
        void loadBlueprint(lesson);
    }, [loadBlueprint]);

    const handleStartClass = useCallback((lesson: LessonContext) => {
        if (window.matchMedia("(width < 64rem)").matches) {
            setSidebarOpen(false);
            setRightPanelOpen(false);
        }
        setSession(prev => ({
            ...prev,
            phase: "classroom",
            startTime: Date.now(),
        }));
        lectureSinceInteractionRef.current = null;
        lastMonologueAlertAtRef.current = 0;
        segmentsSinceHandRef.current = 0;
        setSaveNotice(null);
        const prepared = sessionRef.current;
        if (prepared.blueprintStatus === "error" && !prepared.blueprint) void loadBlueprint(lesson);

        setTimeout(() => {
            videoControlRef.current?.unmute();
        }, 500);
    }, [loadBlueprint]);

    const handleEndClass = useCallback(async () => {
        if (isEndingClass)
            return;

        setIsEndingClass(true);
        const snapshot = sessionRef.current;

        setSession(prev => ({
            ...prev,
            phase: "report",
            reportHtml: undefined
        }));

        try {
            const res = await fetch("/api/end-class", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    subject: snapshot.subject,
                    textbook: snapshot.textbook,
                    messages: snapshot.messages,
                    startTime: snapshot.startTime,
                    lesson: snapshot.lesson,
                    keyPoints: snapshot.blueprint?.keyPoints ?? [],
                    exercises: snapshot.exercises,
                })
            });

            if (!res.body)
                throw new Error("No response body");

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let htmlContent = "";
            // SSE 行可能跨 chunk 被切断，必须缓冲不完整行（done 事件的完整报告可达数十 KB）
            let sseBuffer = "";

            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;

                sseBuffer += decoder.decode(value, { stream: true });
                const lines = sseBuffer.split("\n");
                sseBuffer = lines.pop() ?? "";

                for (const line of lines) {
                    if (line.startsWith("data: ")) {
                        try {
                            const data = JSON.parse(line.slice(6));
                            if (data.content)
                                htmlContent += data.content;
                            if (data.html)
                                htmlContent = data.html;
                            // 学情分析落库结果通知
                            if (data.type === "saved" && typeof data.message === "string")
                                setSaveNotice(data.message);
                        } catch {}
                    }
                }
            }

            setSession(prev => ({
                ...prev,
                reportHtml: htmlContent
            }));

            setIsEndingClass(false);
        } catch (err) {
            console.error("[下课] 失败:", err);
            alert("生成报告失败，请重试");
            setIsEndingClass(false);
        }
    }, [isEndingClass]);

    // ============================================================
    // 同步板书：讲授者说完一句 → 先显示原话 → 整理成文字 + 公式后替换
    // ============================================================
    const addBoardEntry = useCallback(async (messageId: string, raw: string) => {
        const entryId = newId("board");
        const snapshot = sessionRef.current;
        const recent = snapshot.board.slice(-4).map(e =>
            e.blocks ? e.blocks.map(b => b.type === "math" ? b.latex : b.text).join(" ") : e.raw
        );
        setSession(prev => ({
            ...prev,
            board: [...prev.board, { id: entryId, messageId, timestamp: Date.now(), raw, blocks: null }],
        }));
        let blocks: ClassSession["board"][number]["blocks"] = [{ type: "text", text: raw }];
        try {
            const res = await fetch("/api/board", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ utterance: raw, recent, topic: snapshot.lesson?.title }),
            });
            const data = await res.json();
            if (Array.isArray(data.blocks)) blocks = data.blocks;
        } catch (err) {
            console.error("[板书] 整理失败，保留原话:", err);
        }
        setSession(prev => ({
            ...prev,
            board: prev.board.map(e => e.id === entryId ? { ...e, blocks } : e),
        }));
    }, []);

    // ============================================================
    // 请虚拟学生回应：lecture（讲课）/ call_on（座次表点名）/ exercise（发题）
    // ============================================================
    const requestStudents = useCallback(async (opts: {
        message: string;
        trigger: "lecture" | "call_on" | "exercise";
        calledStudentId?: string;
        exercise?: ExercisePrompt;
    }) => {
        if (opts.trigger === "lecture") {
            // 学生正在回应时继续讲：只记录板书与对话，不打断当前回应
            if (isStreamingRef.current) return;
        } else {
            // 点名 / 发题：等当前回应结束再发
            const waitStart = Date.now();
            while (isStreamingRef.current && Date.now() - waitStart < 20000) await sleep(200);
            if (isStreamingRef.current) return;
        }
        isStreamingRef.current = true;

        const snapshot = sessionRef.current;
        const chatStartTime = Date.now();
        let firstReplyAt = 0;
        const collectedReplies: Array<{ messageId: string; studentId: string; studentName: string; content: string; bubbleColor: string }> = [];
        const newHands: RaisedHand[] = [];

        /** 即时流水线：合成并发启动，播放按到达顺序串行（先到先播，间隙零等待） */
        const enqueueReplySpeech = (msg: ClassMessage) => {
            const audioPromise = fetchTtsRef.current(msg.studentId!, msg.content);
            replyChainRef.current = replyChainRef.current
                .then(async () => {
                    const audioUrl = await audioPromise;
                    if (!audioUrl) {
                        console.error(`[TTS Pipeline] ${msg.studentName} 合成失败，跳过播放`);
                        return;
                    }
                    await playSpeechRef.current?.(msg.studentId!, msg.content, audioUrl);
                    setSession(prev => ({
                        ...prev,
                        messages: prev.messages.map(m => m.id === msg.id ? { ...m, hasPlayed: true } : m),
                    }));
                })
                .catch(err => console.error(`[TTS Pipeline] ${msg.studentName} 播放失败:`, err));
        };

        try {
            // 批次锁：整个"回复流水线"期间（含流式等待+逐个播放）不恢复监听
            ttsHoldRef.current?.hold();
            const res = await fetch("/api/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    message: opts.message,
                    trigger: opts.trigger,
                    calledStudentId: opts.calledStudentId,
                    exercise: opts.exercise,
                    lesson: snapshot.lesson,
                    keyPoints: snapshot.blueprint?.keyPoints ?? [],
                    pendingHands: snapshot.hands.map(h => ({ studentId: h.studentId, kind: h.kind })),
                    segmentsSinceLastHand: segmentsSinceHandRef.current,
                    history: snapshot.messages.map(m => ({
                        role: m.role,
                        content: m.content,
                        studentName: m.studentName,
                    })),
                }),
            });

            if (!res.body)
                throw new Error("No response body");

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let sseBuffer = "";

            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                sseBuffer += decoder.decode(value, { stream: true });
                const lines = sseBuffer.split("\n");
                sseBuffer = lines.pop() ?? "";

                for (const line of lines) {
                    if (!line.startsWith("data: ")) continue;
                    try {
                        const data = JSON.parse(line.slice(6));
                        if (data.type === "student_reply") {
                            const student = STUDENTS.find(s => s.id === data.studentId);
                            const replyMsg: ClassMessage = {
                                id: `msg-${Date.now()}-${data.studentId}`,
                                messageId: data.messageId || crypto.randomUUID(),
                                role: "student",
                                content: data.content,
                                studentId: data.studentId,
                                studentName: student?.name || data.studentName || "未知",
                                bubbleColor: student?.bubbleColor || "#888",
                                timestamp: Date.now(),
                                ttsStatus: "idle" as const,
                                audioUrl: null,
                                hasPlayed: false,
                            };
                            collectedReplies.push({
                                messageId: replyMsg.messageId ?? "",
                                studentId: replyMsg.studentId ?? "",
                                studentName: replyMsg.studentName ?? "",
                                content: replyMsg.content,
                                bubbleColor: replyMsg.bubbleColor ?? "",
                            });
                            if (!firstReplyAt) {
                                firstReplyAt = Date.now();
                                console.log(`[Chat] 首个学生回复到达 | 耗时: ${firstReplyAt - chatStartTime}ms（原整段等待模式为流结束才开始TTS）`);
                            }
                            // 即时入 UI 并放下该学生的手，不等整个流结束
                            setSession(prev => ({
                                ...prev,
                                messages: [...prev.messages, replyMsg],
                                hands: prev.hands.filter(h => h.studentId !== data.studentId),
                            }));
                            markInteraction();
                            // 立即入队：合成已并发启动，播放按顺序
                            enqueueReplySpeech(replyMsg);
                        } else if (data.type === "hand_raise") {
                            newHands.push({
                                studentId: data.studentId,
                                kind: data.kind as HandKind,
                                content: data.content,
                                raisedAt: Date.now(),
                            });
                        } else if (data.type === "mentor" && typeof data.text === "string") {
                            pushAlert("check", data.text);
                        }
                    } catch {}
                }
            }

            console.log(`[Chat] ${opts.trigger} 完成 | 耗时: ${Date.now() - chatStartTime}ms | 回答: ${collectedReplies.length} | 举手: ${newHands.length}`);

            if (newHands.length > 0) {
                segmentsSinceHandRef.current = 0;
                setSession(prev => ({
                    ...prev,
                    hands: [
                        ...prev.hands,
                        ...newHands.filter(h => !prev.hands.some(p => p.studentId === h.studentId)),
                    ],
                }));
            }

            // 流结束：等待流水线把已到达的回复全部播完（合成早在逐条到达时就已并发启动）
            if (collectedReplies.length > 0) {
                console.log(`[Chat] ${opts.trigger} 完成 | 流耗时: ${firstReplyAt ? `${firstReplyAt - chatStartTime}ms(首条)/` : ""}${Date.now() - chatStartTime}ms | 回答: ${collectedReplies.length} | 举手: ${newHands.length}`);
                await replyChainRef.current;
            } else {
                console.log(`[Chat] ${opts.trigger} 完成 | 耗时: ${Date.now() - chatStartTime}ms | 回答: 0 | 举手: ${newHands.length}`);
            }
        } catch (error) {
            console.error("[Chat] 错误:", error);
        } finally {
            isStreamingRef.current = false;
            // 释放批次锁：锁释放且无活跃TTS时，VAD 走冷却→恢复监听
            ttsHoldRef.current?.release();
        }
    }, [pushAlert, markInteraction]);

    /** 讲授者说了一段话（语音识别或文字输入） */
    const sendMessage = useCallback(async (text: string) => {
        const content = text.trim();
        if (!content)
            return;

        const teacherMsg: ClassMessage = {
            id: newId("msg"),
            role: "teacher",
            content,
            timestamp: Date.now()
        };
        setSession(prev => ({
            ...prev,
            messages: [...prev.messages, teacherMsg]
        }));
        if (lectureSinceInteractionRef.current === null)
            lectureSinceInteractionRef.current = Date.now();
        segmentsSinceHandRef.current += 1;

        void addBoardEntry(teacherMsg.id, content);
        await requestStudents({ message: content, trigger: "lecture" });
    }, [addBoardEntry, requestStudents]);

    /** 点击座次表：举手的学生说出疑问；没举手的学生被点名回答（功能清单第 11 项） */
    const handleSeatClick = useCallback((studentId: string) => {
        if (sessionRef.current.phase !== "classroom") return;
        const student = STUDENTS.find(s => s.id === studentId);
        if (!student) return;
        const hand = sessionRef.current.hands.find(h => h.studentId === studentId);
        const now = Date.now();
        const callMsg: ClassMessage = {
            id: newId("msg"),
            role: "teacher",
            content: hand ? `（点名请举手的${student.name}发言）` : `（点名${student.name}回答）`,
            timestamp: now,
        };
        markInteraction();

        if (hand) {
            const studentMsg: ClassMessage = {
                id: newId("msg"),
                messageId: crypto.randomUUID(),
                role: "student",
                content: hand.content,
                studentId,
                studentName: student.name,
                bubbleColor: student.bubbleColor,
                timestamp: now + 1,
                ttsStatus: "idle",
                audioUrl: null,
                hasPlayed: false,
            };
            setSession(prev => ({
                ...prev,
                hands: prev.hands.filter(h => h.studentId !== studentId),
                messages: [...prev.messages, callMsg, studentMsg],
            }));
            playTtsQueueRef.current([studentMsg]).catch(err => console.error("[TTS Queue] 播放错误:", err));
            return;
        }

        setSession(prev => ({ ...prev, messages: [...prev.messages, callMsg] }));
        void requestStudents({ message: callMsg.content, trigger: "call_on", calledStudentId: studentId });
    }, [markInteraction, requestStudents]);

    /** 从发题区发出一道题（功能清单第 14-17 项） */
    const handleSendExercise = useCallback((draft: ExerciseDraft) => {
        const exercise: SentExercise = {
            id: newId("ex"),
            text: draft.text,
            source: draft.source,
            purpose: draft.purpose,
            answer: draft.answer,
            textbookQuestionId: draft.textbookQuestionId,
            sentAt: Date.now(),
        };
        const teacherMsg: ClassMessage = {
            id: newId("msg"),
            role: "teacher",
            content: `【发题】${draft.text}`,
            timestamp: Date.now(),
        };
        setSession(prev => ({
            ...prev,
            exercises: [...prev.exercises, exercise],
            sentBankIds: draft.bankId ? [...prev.sentBankIds, draft.bankId] : prev.sentBankIds,
            messages: [...prev.messages, teacherMsg],
        }));
        videoControlRef.current?.playExercise();
        markInteraction();
        void requestStudents({
            message: teacherMsg.content,
            trigger: "exercise",
            exercise: { text: draft.text, purpose: draft.purpose, textbookQuestionId: draft.textbookQuestionId },
        });
    }, [markInteraction, requestStudents]);

    // ---- 独讲提醒：只提示，不打断（功能清单第 9 项） ----
    useEffect(() => {
        if (session.phase !== "classroom") return;
        const timer = setInterval(() => {
            const since = lectureSinceInteractionRef.current;
            if (since === null) return;
            const now = Date.now();
            if (now - since < MONOLOGUE_ALERT_MS) return;
            if (now - lastMonologueAlertAtRef.current < MONOLOGUE_REPEAT_MS) return;
            lastMonologueAlertAtRef.current = now;
            const minutes = Math.round((now - since) / 30000) / 2;
            pushAlert("monologue", `你已连续讲了约 ${minutes} 分钟，还没关注学生的反应。可以提个问题检查理解，或从右侧发一道练习。`);
        }, 5000);
        return () => clearInterval(timer);
    }, [session.phase, pushAlert]);

    // ============================================================
    // TTS 播放队列 v3：
    //   1. 所有学生并发请求TTS（不等待）
    //   2. 音频按顺序逐个播放
    //   3. 第一个就绪后立即开始播放
    //   4. 去重：audioUrl存在/loading/hasPlayed → 跳过
    //   5. 更新每条消息的 ttsStatus / audioUrl / hasPlayed
    // ============================================================
    const playTtsQueue = useCallback(async (msgs: ClassMessage[]) => {
        if (msgs.length === 0) return;

        // ★ 精确计时：从chat返回到TTS启动的延迟
        const chatResponseReceivedAt = Date.now();
        const queueStartTime = Date.now();
        console.log(`[TTS Queue] ▶ 开始 | 共 ${msgs.length} 个学生 | messageId: ${msgs.map(m => m.messageId).join(", ")}`);

        // ---- Step 1: 并发发起所有TTS请求（不等待） ----
        const ttsPromises = msgs.map(async (msg, idx) => {
            const mid = msg.messageId || msg.id;

            // ★ 去重判断
            if (msg.audioUrl) {
                console.log(`[TTS] ⏭ [${idx + 1}/${msgs.length}] ${msg.studentName} 跳过(audioUrl已存在) | mid=${mid}`);
                return { msg, audioUrl: msg.audioUrl, cached: true, skipped: true };
            }
            if (msg.ttsStatus === "loading") {
                console.log(`[TTS] ⏭ [${idx + 1}/${msgs.length}] ${msg.studentName} 跳过(正在加载) | mid=${mid}`);
                return { msg, audioUrl: null, cached: false, skipped: true };
            }
            if (msg.hasPlayed) {
                console.log(`[TTS] ⏭ [${idx + 1}/${msgs.length}] ${msg.studentName} 跳过(已播放) | mid=${mid}`);
                return { msg, audioUrl: null, cached: false, skipped: true };
            }

            // ★ 记录每个TTS请求的实际启动时间
            const ttsRequestStartAt = Date.now();
            const chatToTtsDelay = ttsRequestStartAt - chatResponseReceivedAt;
            console.log(`[TTS] 📤 [${idx + 1}/${msgs.length}] ${msg.studentName} 请求TTS | chat→Tts延迟: ${chatToTtsDelay}ms | mid=${mid}`);

            // 标记为 loading
            setSession(prev => ({
                ...prev,
                messages: prev.messages.map(m =>
                    m.id === msg.id ? { ...m, ttsStatus: "loading" as const } : m
                ),
            }));

            const t0 = Date.now();
            try {
                let audioUrl: string | null = null;
                let cached = false;

                if (fetchTtsRef.current) {
                    audioUrl = await fetchTtsRef.current(msg.studentId!, msg.content);
                }

                if (!audioUrl) {
                    // ★ 根据chat返回的speakerId找到该学生，使用其专属音色参数
                    const student = STUDENTS.find(s => s.id === msg.studentId);
                    const voiceSpeakerId = student?.speakerId;
                    const voiceFallback = student?.fallbackSpeakerId;

                    console.log(
                        `[TTS] 🎤 [${idx + 1}/${msgs.length}] ${msg.studentName} 使用专属音色 | ` +
                        `主音色:${voiceSpeakerId || "默认"} | 备用:${voiceFallback || "无"} | ` +
                        `语速:${student?.speechRate ?? 0} | 音量:${student?.loudnessRate ?? 0} | mid=${mid}`
                    );

                    const res = await fetch("/api/tts", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            text: msg.content,
                            speakerId: voiceSpeakerId,
                            fallbackSpeakerId: voiceFallback,
                            speechRate: student?.speechRate || 0,
                            loudnessRate: student?.loudnessRate || 0,
                        }),
                    });
                    const data = await res.json();
                    if (data.success && data.audioUri) {
                        audioUrl = data.audioUri;
                        cached = !!data.cached;
                        if (data.usedFallback) {
                            console.log(`[TTS] 🔄 [${idx + 1}/${msgs.length}] ${msg.studentName} 使用了备用音色 | mid=${mid}`);
                        }
                    } else {
                        console.warn(`[TTS] ⚠️ [${idx + 1}/${msgs.length}] ${msg.studentName} TTS失败(主+备用均失败)，跳过播放 | mid=${mid}`);
                    }
                }

                const elapsed = Date.now() - t0;
                if (audioUrl) {
                    console.log(
                        `[TTS] ✅ [${idx + 1}/${msgs.length}] ${msg.studentName} 合成完成 | ` +
                        `${elapsed}ms | 缓存:${cached ? "命中" : "未命中"} | mid=${mid}`
                    );

                    setSession(prev => ({
                        ...prev,
                        messages: prev.messages.map(m =>
                            m.id === msg.id
                                ? { ...m, ttsStatus: "done" as const, audioUrl }
                                : m
                        ),
                    }));

                    return { msg, audioUrl, cached, skipped: false };
                } else {
                    console.error(`[TTS] ❌ [${idx + 1}/${msgs.length}] ${msg.studentName} 合成失败(无音频) | mid=${mid}`);
                    setSession(prev => ({
                        ...prev,
                        messages: prev.messages.map(m =>
                            m.id === msg.id ? { ...m, ttsStatus: "error" as const } : m
                        ),
                    }));
                    return { msg, audioUrl: null, cached: false, skipped: false, error: "无音频返回" };
                }
            } catch (err: unknown) {
                const errMsg = err instanceof Error ? err.message : String(err);
                console.error(`[TTS] ❌ [${idx + 1}/${msgs.length}] ${msg.studentName} 合成异常 | ${errMsg} | mid=${mid}`);
                setSession(prev => ({
                    ...prev,
                    messages: prev.messages.map(m =>
                        m.id === msg.id ? { ...m, ttsStatus: "error" as const } : m
                    ),
                }));
                return { msg, audioUrl: null, cached: false, skipped: false, error: errMsg };
            }
        });

        // ---- Step 2: 按顺序逐个播放（★ 关键优化：不等全部完成，就绪即播） ----
        // 所有Promise已并发启动，这里逐个await只等待当前学生的结果
        // 学生1完成后立即播放，同时学生2/3在后台继续合成
        for (let i = 0; i < msgs.length; i++) {
            const tBeforeAwait = Date.now();
            const result = await ttsPromises[i];  // 只等这一个！

            if (!result || result.skipped || !result.audioUrl) continue;

            const queueWaitTime = Date.now() - tBeforeAwait;
            const t1 = Date.now();

            console.log(
                `[TTS] 🎵 [${i + 1}/${msgs.length}] 开始播放: ${result.msg.studentName} | ` +
                `mid=${result.msg.messageId} | 队列等待: ${queueWaitTime}ms`
            );

            try {
                await playSpeechRef.current?.(
                    result.msg.studentId!,
                    result.msg.content,
                    result.audioUrl
                );
            } catch (playErr) {
                console.error(`[TTS] ❌ [${i + 1}/${msgs.length}] ${result.msg.studentName} 播放失败:`, playErr);
            }

            const playElapsed = Date.now() - t1;
            console.log(`[TTS] ✅ [${i + 1}/${msgs.length}] ${result.msg.studentName} 播放完成 | ${playElapsed}ms`);

            setSession(prev => ({
                ...prev,
                messages: prev.messages.map(m =>
                    m.id === result.msg.id ? { ...m, hasPlayed: true } : m
                ),
            }));
        }

        const totalElapsed = Date.now() - queueStartTime;
        console.log(`[TTS Queue] ■ 全部完成 | 总耗时: ${totalElapsed}ms | 学生数: ${msgs.length}`);
    }, []);

    const sendRecording = useCallback(async (audioBlob: Blob) => {
        try {
            const formData = new FormData();
            formData.append("audio", audioBlob, "recording.webm");

            const res = await fetch("/api/asr", {
                method: "POST",
                body: formData
            });

            const result = await res.json();

            if (result.text && result.text.trim()) {
                const recognizedText = result.text.trim();
                console.log(`[ASR] 识别结果: "${recognizedText}"`);
                sendMessage(recognizedText);
            } else {
                console.log("[ASR] 未识别到有效文本");
            }
        } catch (error) {
            console.error("[ASR] 错误:", error);
        }
    }, [sendMessage]);

    useEffect(() => {
        const win = window as unknown as Record<string, unknown>;
        win.__sendTeacherMessage = (text: string) => sendMessage(text);
        win.__setVolumeLevel = (level: number) => setVolumeLevel(level);

        return () => {
            win.__sendTeacherMessage = undefined;
            win.__setVolumeLevel = undefined;
        };
    }, [sendMessage]);

    // ============================================================
    // API 预热：进入课堂后预热 ASR / Chat / TTS 接口
    // 避免首次请求 compile 冷启动过慢
    // ============================================================
    useEffect(() => {
        if (session.phase !== "classroom") return;

        const warmupTimeout = setTimeout(() => {
            console.log("[Warmup] 开始接口预热...");
            const t0 = Date.now();

            Promise.allSettled([
                // 1. ASR 预热：发一个空请求触发路由编译
                fetch("/api/asr", { method: "POST", body: new FormData() }).catch(() => {}),
                // 2. TTS 预热：合成一个极短文本
                fetch("/api/tts", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ text: "好", speakerId: "zh_female_xiaohe_uranus_bigtts" }),
                }).catch(() => {}),
            ]).then(() => {
                console.log(`[Warmup] ✅ 预热完成 | 耗时: ${Date.now() - t0}ms`);
            });
        }, 2000); // 延迟2秒，等页面稳定后再预热

        return () => clearTimeout(warmupTimeout);
    }, [session.phase]);

    const stopTTS = useCallback(() => {
        if (currentAudioRef.current) {
            currentAudioRef.current.pause();
            currentAudioRef.current.currentTime = 0;
            currentAudioRef.current = null;
        }

        isPlayingAudioRef.current = false;
    }, []);

    useEffect(() => {
        sendMessageRef.current = sendMessage;
        sendRecordingRef.current = sendRecording;
        stopTTSRef.current = stopTTS;
        playTtsQueueRef.current = playTtsQueue;
    }, [sendMessage, sendRecording, stopTTS, playTtsQueue]);

    // 启动动画（所有页面之前显示，fixed定位覆盖全屏）
    if (showSplash) {
        const splashTheme = THEME_PRESETS.find(t => t.id === themeId) || THEME_PRESETS[0];
        return <SplashScreen theme={splashTheme} onComplete={() => setShowSplash(false)} />;
    }

    if (session.phase === "select") {
        return <>
            {user && <SessionBadge user={user} />}
            <SelectScreen
                onPrepareLesson={handlePrepareLesson}
                onStartClass={handleStartClass}
                themeId={themeId} setThemeId={setThemeId}
                fontId={fontId} setFontId={setFontId}
                fontSizeId={fontSizeId} setFontSizeId={setFontSizeId}
            />
        </>;
    }

    if (session.phase === "report") {
        return (
            <ReportScreen
                session={session}
                saveNotice={saveNotice}
                onBackToSelect={() => {
                    setIsEndingClass(false);
                    setSession(createEmptySession());
                }}
                currentTime={currentTime}
                isGenerating={isEndingClass} />
        );
    }

    const classroomTheme = THEME_PRESETS.find(t => t.id === themeId) || THEME_PRESETS[0];
    const classroomScene = session.lesson && SCENES[session.lesson.scene];

    return (
        <div className="h-screen w-screen flex overflow-hidden bg-background">
            {sidebarOpen && <TeacherPanel
                session={session}
                onAssistantMessagesChange={msgs => setSession(prev => ({
                    ...prev,
                    assistantMessages: msgs
                }))}
                onEndClass={handleEndClass}
                hands={session.hands}
                alerts={session.alerts}
                onDismissAlert={id => setSession(prev => ({
                    ...prev,
                    alerts: prev.alerts.filter(a => a.id !== id)
                }))}
                onSeatClick={handleSeatClick}
                onCloseSidebar={() => setSidebarOpen(false)}
                onGoHome={() => {
                    if (confirm("确定要回到首页吗？当前课堂进度将不会保存。")) {
                        setSession(createEmptySession());
                    }
                }}
                themeId={themeId}
                fontId={fontId}
                fontSizeId={fontSizeId}
                onThemeChange={setThemeId}
                onFontChange={setFontId}
                onFontSizeChange={setFontSizeId}
            />}
            <div className="flex-1 relative min-w-0">
                {!sidebarOpen && <button
                    type="button"
                    aria-label="打开教师侧栏"
                    onClick={() => setSidebarOpen(true)}
                    className="absolute top-3 left-3 z-50 p-2.5 rounded-xl bg-card/90 backdrop-blur-sm border border-border shadow-md hover:bg-card transition-colors">
                    <PanelLeftOpen className="size-5 text-foreground" aria-hidden="true" />
                </button>}
                <ClassroomView
                    phase={session.phase}
                    isRecording={isRecording}
                    volumeLevel={volumeLevel}
                    onToggleRecording={() => setIsRecording(true)}
                    onStopRecording={() => setIsRecording(false)}
                    playSpeechRef={playSpeechRef}
                    fetchTtsRef={fetchTtsRef}
                    ttsHoldRef={ttsHoldRef}
                    videoControlRef={videoControlRef}
                    videoSrc={classroomScene?.classroomVideo}
                    exerciseVideoSrc={classroomScene?.exerciseVideo} />

                {/* 当前课时 */}
                {session.lesson && (
                    <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 max-w-[70%] pointer-events-none">
                        <div className="px-3 py-1 rounded-full bg-black/45 backdrop-blur-sm text-white text-xs truncate border border-white/15">
                            {SCENES[session.lesson.scene].shortName} · {session.lesson.title}
                        </div>
                    </div>
                )}

                {/* 右栏开关（窄屏） */}
                <button
                    ref={rightPanelToggleRef}
                    type="button"
                    onClick={() => {
                        if (!rightPanelOpen && window.matchMedia("(width < 64rem)").matches) setSidebarOpen(false);
                        setRightPanelOpen(!rightPanelOpen);
                    }}
                    className="absolute top-3 right-3 z-50 px-3 py-1.5 rounded-xl bg-card/90 backdrop-blur-sm border border-border shadow-md text-xs font-medium hover:bg-card transition-colors"
                    aria-expanded={rightPanelOpen}
                    aria-controls="classroom-right-panel"
                >
                    {rightPanelOpen ? "收起板书 / 发题 →" : "← 板书 / 发题"}
                </button>
            </div>

            {/* ===== 右栏：上半同步板书，下半发题区（功能清单第 6 项） ===== */}
            {session.lesson && (
                <aside
                    id="classroom-right-panel"
                    className={`${rightPanelOpen ? "flex" : "hidden"} w-[340px] max-w-full xl:w-[380px] shrink-0 flex-col border-l min-h-0 max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-[60] max-lg:shadow-xl max-lg:backdrop-blur-xl`}
                    style={{
                        background: classroomTheme.cardBg,
                        borderLeftColor: classroomTheme.cardBorder,
                        color: classroomTheme.bodyText,
                    }}
                    aria-label="板书与发题"
                >
                    <div className="flex shrink-0 justify-end px-2 pt-2 lg:hidden">
                        <button type="button" aria-label="收起板书与发题" title="收起板书与发题" onClick={() => {
                            setRightPanelOpen(false);
                            rightPanelToggleRef.current?.focus();
                        }} className="rounded-md p-2 hover:bg-black/5">
                            <X className="size-5" aria-hidden="true" />
                        </button>
                    </div>
                    <div className="flex-1 basis-0 min-h-0">
                        <BoardPanel entries={session.board} theme={classroomTheme} />
                    </div>
                    <div className="flex-1 basis-0 min-h-0 border-t" style={{ borderTopColor: classroomTheme.cardBorder }}>
                        <ExercisePanel
                            key={session.lesson.lessonId ?? session.lesson.title}
                            theme={classroomTheme}
                            lesson={session.lesson}
                            blueprint={session.blueprint}
                            blueprintStatus={session.blueprintStatus}
                            blueprintError={session.blueprintError}
                            onRequestBatch={() => {
                                if (session.lesson) void loadBlueprint(session.lesson, session.blueprint?.exercises.map(exercise => exercise.text), session.seenBankIds);
                            }}
                            sent={session.exercises}
                            sentBankIds={session.sentBankIds}
                            onSend={handleSendExercise}
                        />
                    </div>
                </aside>
            )}
        </div>
    );
}
