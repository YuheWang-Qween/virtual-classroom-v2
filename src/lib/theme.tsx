"use client";

import { type ReactNode } from "react";

// ─── 主题预设类型 ───
export interface ThemePreset {
    id: string;
    name: string;
    icon: string;
    layoutType: 'warm' | 'clean' | 'cozy' | 'classic' | 'tech';
    bgImage: string;
    bgGradient: string;
    bgPattern: string;
    /** 背景照片上的主标题色（亮背景用深色，暗背景用金色/米白） */
    onBgTitle: string;
    /** 背景照片上的副标题/页脚文字色 */
    onBgSub: string;
    /** 背景照片上文字的投影色（亮背景用浅色光晕，暗背景用深投影） */
    onBgShadow: string;
    /** 启动页底部局部渐变（仅压暗下部控件区，保证进度条/按钮可读） */
    splashBottomGradient: string;
    /** 启动页标题/校名文字区的椭圆柔光垫（局部垫底，非全屏遮罩，保证深色文字在复杂照片纹理上可读） */
    splashTitleGlow: string;
    bodyBg: string;
    cardBg: string;
    cardBorder: string;
    cardShadow: string;
    headerBg: string;
    headerText: string;
    headerShadow: string;
    titleColor: string;
    bodyText: string;
    mutedText: string;
    accentColor: string;
    accentHover: string;
    accentLight: string;
    inputBg: string;
    inputBorder: string;
    inputFocusRing: string;
    studentCardBg: string;
    studentHoverBg: string;
    studentSelectedBorder: string;
    detailBg: string;
    detailBorder: string;
    btnBg: string;
    btnText: string;
    btnHoverBg: string;
    btnActiveBg: string;
    btnRadius: string;
    btnShadow: string;
}

export const THEME_PRESETS: ThemePreset[] = [
    {
        id: "morning-light",
        name: "晨光校园",
        icon: "🌸",
        layoutType: "warm",
        bgImage: "/bg-blossom.webp",
        bgGradient: "linear-gradient(175deg, #fbf7f4 0%, #f9f3ef 40%, #f7f0ea 75%, #faf4ef 100%)",
        bgPattern: "none",
        onBgTitle: "#4a2a1c",
        onBgSub: "rgba(74,42,28,0.78)",
        onBgShadow: "rgba(255,255,255,0.9)",
        splashBottomGradient: "linear-gradient(to top, rgba(252,246,242,0.92) 0%, rgba(252,246,242,0.5) 45%, transparent 100%)",
        splashTitleGlow: "radial-gradient(ellipse 60% 62% at 50% 50%, rgba(253,248,244,0.85) 0%, rgba(253,248,244,0.6) 42%, rgba(253,248,244,0) 76%)",
        bodyBg: "#faf6f2",
        cardBg: "rgba(249,251,253,0.96)",
        cardBorder: "rgba(148,163,184,0.18)",
        cardShadow: "0 1px 3px rgba(15,23,42,0.04), 0 4px 16px rgba(100,116,139,0.07)",
        headerBg: "linear-gradient(135deg, #5c4032 0%, #3e2a20 100%)",
        headerText: "#f5ede6",
        headerShadow: "0 2px 12px rgba(92,64,50,0.18)",
        titleColor: "#33241c",
        bodyText: "#3d2e24",
        mutedText: "#94796a",
        accentColor: "#9d5f4a",
        accentHover: "#8a5140",
        accentLight: "rgba(157,95,74,0.08)",
        inputBg: "rgba(250,252,254,0.95)",
        inputBorder: "rgba(148,163,184,0.22)",
        inputFocusRing: "rgba(157,95,74,0.25)",
        studentCardBg: "rgba(250,252,254,0.88)",
        studentHoverBg: "rgba(244,247,250,0.95)",
        studentSelectedBorder: "#9d5f4a",
        detailBg: "rgba(249,251,253,0.96)",
        detailBorder: "rgba(148,163,184,0.18)",
        btnBg: "linear-gradient(135deg, #9d5f4a 0%, #8a5140 100%)",
        btnText: "#ffffff",
        btnHoverBg: "linear-gradient(135deg, #8a5140 0%, #774536 100%)",
        btnActiveBg: "linear-gradient(135deg, #774536 0%, #653a2d 100%)",
        btnRadius: "10px",
        btnShadow: "0 2px 10px rgba(157,95,74,0.18)",
    },
    {
        id: "scholar-garden",
        name: "书香雅苑",
        icon: "🌿",
        layoutType: "cozy",
        bgImage: "/bg-scholar.jpg",
        bgGradient: "linear-gradient(175deg, #faf9f6 0%, #f7f5f0 40%, #f4f2ec 75%, #f8f6f1 100%)",
        bgPattern: "none",
        onBgTitle: "#33372a",
        onBgSub: "rgba(51,55,42,0.78)",
        onBgShadow: "rgba(255,255,255,0.92)",
        splashBottomGradient: "linear-gradient(to top, rgba(248,246,242,0.92) 0%, rgba(248,246,242,0.5) 45%, transparent 100%)",
        splashTitleGlow: "radial-gradient(ellipse 60% 62% at 50% 50%, rgba(250,248,244,0.85) 0%, rgba(250,248,244,0.6) 42%, rgba(250,248,244,0) 76%)",
        bodyBg: "#f8f6f2",
        cardBg: "rgba(249,251,253,0.96)",
        cardBorder: "rgba(148,163,184,0.18)",
        cardShadow: "0 1px 3px rgba(15,23,42,0.04), 0 4px 16px rgba(100,116,139,0.07)",
        headerBg: "linear-gradient(135deg, #4a5240 0%, #333a2c 100%)",
        headerText: "#f0f3ea",
        headerShadow: "0 2px 12px rgba(74,82,64,0.18)",
        titleColor: "#26291f",
        bodyText: "#33362b",
        mutedText: "#83867a",
        accentColor: "#5f7052",
        accentHover: "#51603f",
        accentLight: "rgba(95,112,82,0.08)",
        inputBg: "rgba(250,252,254,0.95)",
        inputBorder: "rgba(148,163,184,0.22)",
        inputFocusRing: "rgba(95,112,82,0.25)",
        studentCardBg: "rgba(250,252,254,0.88)",
        studentHoverBg: "rgba(244,247,250,0.95)",
        studentSelectedBorder: "#5f7052",
        detailBg: "rgba(249,251,253,0.96)",
        detailBorder: "rgba(148,163,184,0.18)",
        btnBg: "linear-gradient(135deg, #5f7052 0%, #51603f 100%)",
        btnText: "#ffffff",
        btnHoverBg: "linear-gradient(135deg, #51603f 0%, #435135 100%)",
        btnActiveBg: "linear-gradient(135deg, #435135 0%, #37442c 100%)",
        btnRadius: "10px",
        btnShadow: "0 2px 10px rgba(95,112,82,0.18)",
    },
    {
        id: "dusk-campus",
        name: "薄暮校园",
        icon: "🌆",
        layoutType: "warm",
        bgImage: "/campus-bg.jpg",
        bgGradient: "linear-gradient(175deg, #faf1e9 0%, #f7e8dd 55%, #f3ddcc 100%)",
        bgPattern: "none",
        onBgTitle: "#3a2318",
        onBgSub: "rgba(58,35,24,0.78)",
        onBgShadow: "rgba(255,255,255,0.88)",
        splashBottomGradient: "linear-gradient(to top, rgba(30,18,12,0.82) 0%, rgba(30,18,12,0.4) 45%, transparent 100%)",
        splashTitleGlow: "radial-gradient(ellipse 60% 62% at 50% 50%, rgba(255,243,232,0.78) 0%, rgba(255,243,232,0.52) 42%, rgba(255,243,232,0) 76%)",
        bodyBg: "#f9f4f0",
        cardBg: "rgba(249,251,253,0.96)",
        cardBorder: "rgba(190,150,130,0.12)",
        cardShadow: "0 1px 3px rgba(0,0,0,0.03), 0 4px 16px rgba(160,110,80,0.05)",
        headerBg: "linear-gradient(135deg, #4d3a32 0%, #382a24 100%)",
        headerText: "#f5eadf",
        headerShadow: "0 2px 12px rgba(77,58,50,0.18)",
        titleColor: "#38251d",
        bodyText: "#452f26",
        mutedText: "#9a7d6d",
        accentColor: "#d97c52",
        accentHover: "#c86c42",
        accentLight: "rgba(217,124,82,0.08)",
        inputBg: "rgba(250,252,254,0.95)",
        inputBorder: "rgba(190,150,130,0.2)",
        inputFocusRing: "rgba(217,124,82,0.22)",
        studentCardBg: "rgba(250,252,254,0.88)",
        studentHoverBg: "rgba(244,247,250,0.95)",
        studentSelectedBorder: "#d97c52",
        detailBg: "rgba(249,251,253,0.96)",
        detailBorder: "rgba(190,150,130,0.1)",
        btnBg: "linear-gradient(135deg, #d97c52 0%, #c86c42 100%)",
        btnText: "#ffffff",
        btnHoverBg: "linear-gradient(135deg, #c86c42 0%, #b75c37 100%)",
        btnActiveBg: "linear-gradient(135deg, #b75c37 0%, #a04e2d 100%)",
        btnRadius: "10px",
        btnShadow: "0 2px 10px rgba(217,124,82,0.18)",
    },
];

export const FONT_OPTIONS = [
    { id: "yahei", name: "雅黑", family: '"Microsoft YaHei", "PingFang SC", sans-serif' },
    { id: "heiti", name: "黑体", family: '"SimHei", "PingFang SC", sans-serif' },
    { id: "songti", name: "宋体", family: '"SimSun", "Songti SC", serif' },
];

export const FONT_SIZE_OPTIONS = [
    { id: "sm", name: "小号", size: "14px" },
    { id: "md", name: "中号", size: "16px" },
    { id: "lg", name: "大号", size: "18px" },
];

// ─── 可复用主题选择器 ───
export function ThemeSelector({
    themeId, fontId, fontSizeId,
    onThemeChange, onFontChange, onFontSizeChange,
    compact = false, onDark = false,
}: {
    themeId: string; fontId: string; fontSizeId: string;
    onThemeChange: (v: string) => void; onFontChange: (v: string) => void; onFontSizeChange: (v: string) => void;
    compact?: boolean; onDark?: boolean;
}) {
    const currentTheme = THEME_PRESETS.find(t => t.id === themeId) || THEME_PRESETS[0];
    // onDark: 照片/深色背景上的暖调磨砂样式；否则用主题色浅底
    const selectStyle = onDark
        ? { background: "rgba(30,19,13,0.42)", borderColor: "rgba(255,215,175,0.28)", color: "#FFF3E4", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)" }
        : { background: currentTheme.inputBg, borderColor: currentTheme.inputBorder, color: currentTheme.bodyText };
    return (
        <div className={`flex items-center ${compact ? "gap-1" : "gap-2"} flex-nowrap`}>
            <select
                value={themeId} onChange={(e) => onThemeChange(e.target.value)}
                className={`px-1.5 ${compact ? "py-1 text-[11px]" : "py-1.5 text-xs"} rounded-lg border cursor-pointer transition-all hover:shadow-sm shrink-0`}
                style={selectStyle}
            >{THEME_PRESETS.map(t => <option key={t.id} value={t.id} style={{ color: "#3a3a3a" }}>{t.name}</option>)}</select>

            <select
                value={fontId} onChange={(e) => onFontChange(e.target.value)}
                className={`px-1.5 ${compact ? "py-1 text-[11px]" : "py-1.5 text-xs"} rounded-lg border cursor-pointer transition-all hover:shadow-sm shrink-0`}
                style={selectStyle}
            >{FONT_OPTIONS.map(f => <option key={f.id} value={f.id} style={{ color: "#3a3a3a" }}>{f.name}</option>)}</select>

            <select
                value={fontSizeId} onChange={(e) => onFontSizeChange(e.target.value)}
                className={`px-1.5 ${compact ? "py-1 text-[11px]" : "py-1.5 text-xs"} rounded-lg border cursor-pointer transition-all hover:shadow-sm shrink-0`}
                style={selectStyle}
            >{FONT_SIZE_OPTIONS.map(s => <option key={s.id} value={s.id} style={{ color: "#3a3a3a" }}>{s.name}</option>)}</select>
        </div>
    );
}
