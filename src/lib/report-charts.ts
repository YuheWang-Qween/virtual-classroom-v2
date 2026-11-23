// ============================================================
// 课堂报告数据可视化：从真实课堂数据确定性计算并生成
// KPI 指标卡 / 五维雷达图+进度条明细 / 全班学生发言排行 /
// 师生互动环形图 / 活跃度折线图，注入 LLM 生成的 HTML 报告。
// 图表不依赖报告自身 CSS，全部内联样式 + 蓝灰色调，下载离线可看。
// ============================================================

export interface DimensionScore {
  /** 维度名称（雷达图轴标签） */
  label: string;
  /** 0-100 分值 */
  value: number;
}

export interface ActivityBucket {
  /** 时间桶标签（如 "2分"） */
  label: string;
  /** 该时段学生发言次数 */
  count: number;
}

/** 单个学生发言统计（含 0 次的沉默学生） */
export interface StudentSpeakerStat {
  id: string;
  name: string;
  gender: string;
  count: number;
}

/** 图表配色（与报告蓝灰色调一致） */
const COLOR = {
  primary: "#4a6fa5",
  primaryDark: "#3a5a8c",
  primaryLight: "#9db4d0",
  fill: "rgba(74,111,165,0.22)",
  grid: "#dde4ee",
  axis: "#c3cedd",
  text: "#5a6b82",
  textLight: "#8a97a8",
  warn: "#cf8a5b",
  cardBg: "#f7f9fc",
  cardBorder: "#e3e9f2",
  heading: "#3d4d63",
};

const clamp = (v: number, min = 0, max = 100): number =>
  Math.max(min, Math.min(max, v));

const round1 = (v: number): number => Math.round(v * 10) / 10;

const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** 课堂时长格式化：12分30秒 / 45秒 */
function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m === 0) return `${s}秒`;
  return s === 0 ? `${m}分钟` : `${m}分${s}秒`;
}

// ------------------------------------------------------------
// 1. 维度评分（全部来自真实统计数据，不经过 LLM）
// ------------------------------------------------------------

/** 发言次数分布的均衡度：1 - 基尼系数，映射到 0-100 */
function evennessScore(counts: number[]): number {
  const positive = counts.filter((c) => c > 0);
  if (positive.length <= 1) return positive.length === 1 ? 40 : 0;
  const sorted = [...positive].sort((a, b) => a - b);
  const n = sorted.length;
  const sum = sorted.reduce((a, b) => a + b, 0);
  if (sum === 0) return 0;
  let cumulative = 0;
  for (let i = 0; i < n; i++) cumulative += (n - i) * sorted[i];
  const gini = (n + 1 - (2 * cumulative) / sum) / n;
  return clamp((1 - gini) * 100);
}

/**
 * 计算课堂五维评分：
 * 参与广度 / 互动频次 / 发言均衡 / 师生互动 / 时长饱和
 */
export function computeDimensionScores(params: {
  totalStudents: number;
  participatingStudents: number;
  studentMessageCount: number;
  teacherMessageCount: number;
  durationMinutes: number;
  speakerCounts: number[];
}): DimensionScore[] {
  const {
    totalStudents,
    participatingStudents,
    studentMessageCount,
    teacherMessageCount,
    durationMinutes,
    speakerCounts,
  } = params;

  // 参与广度：发言学生占比
  const breadth =
    totalStudents > 0 ? (participatingStudents / totalStudents) * 100 : 0;

  // 互动频次：理想每分钟 2 次学生发言
  const frequency =
    durationMinutes > 0
      ? clamp(Math.min(studentMessageCount / (durationMinutes * 2), 1) * 100)
      : 0;

  // 发言均衡：分布越均匀越高
  const evenness = evennessScore(speakerCounts);

  // 师生互动比：学生发言占比 55% 为理想，线性衰减
  const totalMessages = studentMessageCount + teacherMessageCount;
  const studentRatio =
    totalMessages > 0 ? studentMessageCount / totalMessages : 0;
  const idealRatio = 0.55;
  const ratioHealth = clamp(
    100 - (Math.abs(studentRatio - idealRatio) / idealRatio) * 100,
  );

  // 时长饱和：10-45 分钟为满分区间，过短线性不足，过长轻微衰减
  let duration: number;
  if (durationMinutes < 10) duration = (durationMinutes / 10) * 100;
  else if (durationMinutes <= 45) duration = 100;
  else duration = clamp(100 - (durationMinutes - 45) * 2, 60, 100);

  return [
    { label: "参与广度", value: round1(breadth) },
    { label: "互动频次", value: round1(frequency) },
    { label: "发言均衡", value: round1(evenness) },
    { label: "师生互动", value: round1(ratioHealth) },
    { label: "时长饱和", value: round1(duration) },
  ];
}

/**
 * 把课堂时长切分时间桶并统计各桶学生发言次数（活跃度走势）
 */
export function buildActivityBuckets(
  messages: Array<{ role: string; timestamp: number }>,
  startTime: number,
  endTime: number,
): ActivityBucket[] {
  const durationMs = Math.max(endTime - startTime, 1);
  // 课堂过短（<2分钟）按 30 秒切桶，其余固定 8 桶
  const bucketCount =
    durationMs < 2 * 60 * 1000
      ? Math.max(1, Math.min(4, Math.ceil(durationMs / (30 * 1000))))
      : 8;
  const bucketMs = durationMs / bucketCount;

  const buckets: ActivityBucket[] = Array.from({ length: bucketCount }, (_, i) => ({
    label: formatBucketLabel(((i + 1) * bucketMs) / 60000),
    count: 0,
  }));

  for (const msg of messages) {
    if (msg.role !== "student") continue;
    const offset = msg.timestamp - startTime;
    if (offset < 0 || offset >= durationMs) continue;
    const idx = Math.min(Math.floor(offset / bucketMs), bucketCount - 1);
    buckets[idx].count += 1;
  }
  return buckets;
}

/** 桶标签：分钟数（<1 分钟显示秒） */
function formatBucketLabel(minutes: number): string {
  if (minutes < 1) return `${Math.max(1, Math.round(minutes * 60))}秒`;
  return `${Math.round(minutes)}分`;
}

// ------------------------------------------------------------
// 2. SVG 生成
// ------------------------------------------------------------

/** 五维雷达图（内联样式，自适应宽度） */
export function buildRadarSvg(scores: DimensionScore[]): string {
  const n = scores.length;
  if (n < 3) return "";
  const cx = 175;
  const cy = 155;
  const r = 100;
  const angle = (i: number): number => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const point = (i: number, ratio: number): [number, number] => {
    const a = angle(i);
    return [cx + r * ratio * Math.cos(a), cy + r * ratio * Math.sin(a)];
  };
  const poly = (ratio: number): string =>
    scores
      .map((_, i) => {
        const [x, y] = point(i, ratio);
        return `${round1(x)},${round1(y)}`;
      })
      .join(" ");

  const gridRings = [1 / 3, 2 / 3, 1]
    .map((ratio) => `<polygon points="${poly(ratio)}" fill="none" stroke="${COLOR.grid}" stroke-width="1"/>`)
    .join("");

  const axes = scores
    .map((_, i) => {
      const [x, y] = point(i, 1);
      return `<line x1="${cx}" y1="${cy}" x2="${round1(x)}" y2="${round1(y)}" stroke="${COLOR.grid}" stroke-width="1"/>`;
    })
    .join("");

  const dataPoints = scores.map((s, i) => {
    const ratio = clamp(s.value) / 100;
    const [x, y] = point(i, ratio);
    return { x: round1(x), y: round1(y) };
  });
  const dataPoly = dataPoints.map((p) => `${p.x},${p.y}`).join(" ");
  const dots = dataPoints
    .map(
      (p) =>
        `<circle cx="${p.x}" cy="${p.y}" r="3.5" fill="${COLOR.primaryDark}" stroke="#ffffff" stroke-width="1.5"/>`,
    )
    .join("");

  const labels = scores
    .map((s, i) => {
      const [lx, ly] = point(i, 1.24);
      const cos = Math.cos(angle(i));
      const anchor = cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle";
      const dy = Math.sin(angle(i)) > 0.3 ? 14 : -6;
      return `<text x="${round1(lx)}" y="${round1(ly + dy)}" text-anchor="${anchor}" font-size="12" fill="${COLOR.text}" font-weight="600">${esc(s.label)}</text>
      <text x="${round1(lx)}" y="${round1(ly + dy + 15)}" text-anchor="${anchor}" font-size="11" fill="${COLOR.primary}">${Math.round(s.value)}</text>`;
    })
    .join("");

  return `<svg viewBox="0 0 350 320" style="width:100%;max-width:340px;height:auto;display:block;margin:0 auto;" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="课堂五维评估雷达图">
  ${gridRings}
  ${axes}
  <polygon points="${dataPoly}" fill="${COLOR.fill}" stroke="${COLOR.primary}" stroke-width="2" stroke-linejoin="round"/>
  ${dots}
  ${labels}
</svg>`;
}

/** 活跃度折线图（时间桶学生发言次数走势） */
export function buildLineSvg(buckets: ActivityBucket[]): string {
  if (buckets.length === 0) return "";
  const W = 680;
  const H = 240;
  const left = 44;
  const right = 24;
  const top = 24;
  const bottom = 42;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const maxCount = Math.max(2, ...buckets.map((b) => b.count));
  const stepX = buckets.length > 1 ? plotW / (buckets.length - 1) : 0;

  const px = (i: number): number =>
    buckets.length > 1 ? left + i * stepX : left + plotW / 2;
  const py = (count: number): number => top + plotH - (count / maxCount) * plotH;

  // 水平网格线（4 档）
  const gridLines = Array.from({ length: 4 }, (_, i) => {
    const ratio = i / 3;
    const y = round1(top + plotH - ratio * plotH);
    const value = round1(maxCount * ratio);
    return `<line x1="${left}" y1="${y}" x2="${W - right}" y2="${y}" stroke="${COLOR.grid}" stroke-width="1"/>
    <text x="${left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="${COLOR.textLight}">${value}</text>`;
  }).join("");

  const points = buckets.map((b, i) => `${round1(px(i))},${round1(py(b.count))}`);
  const linePath = points.join(" ");
  const areaPath = `${left + (buckets.length > 1 ? 0 : plotW / 2)},${top + plotH} ${linePath} ${round1(px(buckets.length - 1))},${top + plotH}`;

  const dots = buckets
    .map(
      (b, i) =>
        `<circle cx="${round1(px(i))}" cy="${round1(py(b.count))}" r="3.5" fill="${COLOR.primaryDark}" stroke="#ffffff" stroke-width="1.5"/>`,
    )
    .join("");

  const xLabels = buckets
    .map(
      (b, i) =>
        `<text x="${round1(px(i))}" y="${H - 16}" text-anchor="middle" font-size="11" fill="${COLOR.textLight}">${esc(b.label)}</text>`,
    )
    .join("");

  const noData = buckets.every((b) => b.count === 0)
    ? `<text x="${W / 2}" y="${top + plotH / 2}" text-anchor="middle" font-size="13" fill="${COLOR.textLight}">本节课暂无学生发言记录</text>`
    : "";

  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="课堂活跃度走势折线图">
  ${gridLines}
  <polygon points="${areaPath}" fill="${COLOR.fill}" stroke="none"/>
  <polyline points="${linePath}" fill="none" stroke="${COLOR.primary}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
  ${dots}
  ${xLabels}
  <text x="${left - 8}" y="${top - 8}" text-anchor="end" font-size="11" fill="${COLOR.textLight}">次</text>
  ${noData}
</svg>`;
}

/** 师生互动占比环形图（甜甜圈，中心显示消息总数） */
export function buildDonutSvg(
  studentMessageCount: number,
  teacherMessageCount: number,
): string {
  const total = studentMessageCount + teacherMessageCount;
  const size = 200;
  const cx = 100;
  const cy = 100;
  const r = 70;
  const strokeWidth = 26;
  const circumference = 2 * Math.PI * r;

  // 占比（无消息时整环灰色）
  const studentRatio = total > 0 ? studentMessageCount / total : 0;
  const teacherRatio = total > 0 ? teacherMessageCount / total : 0;
  const studentLen = round1(circumference * studentRatio);
  const teacherLen = round1(circumference * teacherRatio);

  const baseRing = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${COLOR.grid}" stroke-width="${strokeWidth}"/>`;
  const studentArc =
    studentRatio > 0
      ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${COLOR.primary}" stroke-width="${strokeWidth}" stroke-dasharray="${studentLen} ${round1(circumference - studentLen)}" transform="rotate(-90 ${cx} ${cy})"/>`
      : "";
  const teacherArc =
    teacherRatio > 0
      ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${COLOR.primaryLight}" stroke-width="${strokeWidth}" stroke-dasharray="${teacherLen} ${round1(circumference - teacherLen)}" stroke-dashoffset="${-studentLen}" transform="rotate(-90 ${cx} ${cy})"/>`
      : "";

  const centerNum = total > 0 ? String(total) : "--";
  const centerLabel = total > 0 ? "条师生消息" : "暂无消息";

  return `<svg viewBox="0 0 ${size} ${size}" style="width:180px;height:180px;display:block;" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="师生互动占比环形图">
  ${baseRing}
  ${studentArc}
  ${teacherArc}
  <text x="${cx}" y="${cy + 2}" text-anchor="middle" font-size="34" font-weight="700" fill="${COLOR.heading}">${centerNum}</text>
  <text x="${cx}" y="${cy + 26}" text-anchor="middle" font-size="12" fill="${COLOR.textLight}">${centerLabel}</text>
</svg>`;
}

// ------------------------------------------------------------
// 3. HTML 组件（内联样式，不依赖报告 CSS）
// ------------------------------------------------------------

/** 通用卡片容器 */
function card(inner: string, title: string, flex = "1 1 300px"): string {
  return `<div style="flex:${flex};min-width:280px;background:${COLOR.cardBg};border:1px solid ${COLOR.cardBorder};border-radius:12px;padding:18px 20px;box-sizing:border-box;">
  <div style="font-size:15px;font-weight:700;color:${COLOR.heading};margin-bottom:12px;">${title}</div>
  ${inner}
</div>`;
}

/** KPI 指标卡行：学生发言次数 / 参与学生 / 课堂时长 / 师生消息总数 */
function buildKpiRow(params: {
  studentMessageCount: number;
  teacherMessageCount: number;
  durationMs: number;
  totalStudents: number;
  participatingStudents: number;
}): string {
  const total = params.studentMessageCount + params.teacherMessageCount;
  const items: Array<{ value: string; label: string }> = [
    { value: String(params.studentMessageCount), label: "学生发言（次）" },
    {
      value: `${params.participatingStudents}/${params.totalStudents}`,
      label: "参与学生（人）",
    },
    { value: formatDuration(params.durationMs), label: "课堂时长" },
    { value: String(total), label: "师生消息总数（条）" },
  ];
  const cards = items
    .map(
      (item) => `<div style="flex:1 1 140px;min-width:130px;background:${COLOR.cardBg};border:1px solid ${COLOR.cardBorder};border-radius:12px;padding:16px 12px;text-align:center;box-sizing:border-box;">
  <div style="font-size:26px;font-weight:700;color:${COLOR.primaryDark};line-height:1.2;">${item.value}</div>
  <div style="font-size:12px;color:${COLOR.textLight};margin-top:6px;">${item.label}</div>
</div>`,
    )
    .join("");
  return `<div style="display:flex;flex-wrap:wrap;gap:12px;margin:20px 0;">${cards}</div>`;
}

/** 维度分档：文字 + 颜色 */
function scoreTier(value: number): { text: string; color: string } {
  if (value >= 85) return { text: "优秀", color: COLOR.primaryDark };
  if (value >= 70) return { text: "良好", color: COLOR.primary };
  if (value >= 50) return { text: "一般", color: COLOR.textLight };
  return { text: "待加强", color: COLOR.warn };
}

/** 五维评分进度条明细（雷达图的文字化对照） */
function buildDimensionBars(scores: DimensionScore[]): string {
  const rows = scores
    .map((s) => {
      const tier = scoreTier(s.value);
      const width = clamp(s.value);
      return `<div style="display:flex;align-items:center;gap:10px;margin:10px 0;">
  <span style="width:60px;flex:none;font-size:13px;font-weight:600;color:${COLOR.heading};">${esc(s.label)}</span>
  <div style="flex:1;height:8px;background:${COLOR.grid};border-radius:4px;overflow:hidden;">
    <div style="width:${round1(width)}%;height:100%;background:${tier.color};border-radius:4px;"></div>
  </div>
  <span style="width:44px;flex:none;text-align:right;font-size:13px;font-weight:700;color:${COLOR.primaryDark};">${Math.round(s.value)}分</span>
  <span style="width:48px;flex:none;font-size:11px;color:${tier.color};">${tier.text}</span>
</div>`;
    })
    .join("");
  const avg = round1(scores.reduce((a, b) => a + b.value, 0) / scores.length);
  return `${rows}
<div style="margin-top:14px;padding-top:12px;border-top:1px dashed ${COLOR.cardBorder};display:flex;justify-content:space-between;align-items:center;">
  <span style="font-size:13px;color:${COLOR.textLight};">综合得分（五维平均）</span>
  <span style="font-size:20px;font-weight:700;color:${COLOR.primaryDark};">${avg}<span style="font-size:12px;color:${COLOR.textLight};font-weight:400;"> / 100</span></span>
</div>`;
}

/** 全班学生发言排行（含 0 次的沉默学生，横向条形） */
function buildSpeakerChart(studentStats: StudentSpeakerStat[]): string {
  const max = Math.max(1, ...studentStats.map((s) => s.count));
  const rows = studentStats
    .map((s) => {
      const spoke = s.count > 0;
      const width = spoke ? Math.max(3, round1((s.count / max) * 100)) : 0;
      const barColor = s.count === max && s.count > 0 ? COLOR.primaryDark : COLOR.primary;
      return `<div style="display:flex;align-items:center;gap:8px;margin:6px 0;">
  <span style="width:56px;flex:none;font-size:12px;color:${COLOR.text};text-align:right;${spoke && s.count === max ? "font-weight:700;" : ""}">${esc(s.name)}</span>
  <div style="flex:1;height:14px;background:#eef2f8;border-radius:4px;overflow:hidden;">
    ${spoke ? `<div style="width:${width}%;height:100%;background:${barColor};border-radius:4px;"></div>` : ""}
  </div>
  <span style="width:52px;flex:none;font-size:11px;color:${spoke ? COLOR.text : COLOR.textLight};font-style:${spoke ? "normal" : "italic"};">${spoke ? `${s.count} 次` : "未发言"}</span>
</div>`;
    })
    .join("");
  return rows;
}

/** 师生互动环形图卡片内容（环形 + 图例） */
function buildInteractionContent(
  studentMessageCount: number,
  teacherMessageCount: number,
): string {
  const total = studentMessageCount + teacherMessageCount;
  const studentPct = total > 0 ? round1((studentMessageCount / total) * 100) : 0;
  const teacherPct = total > 0 ? round1((teacherMessageCount / total) * 100) : 0;
  const donut = buildDonutSvg(studentMessageCount, teacherMessageCount);
  return `<div style="display:flex;align-items:center;justify-content:center;gap:20px;flex-wrap:wrap;">
  ${donut}
  <div style="display:flex;flex-direction:column;gap:12px;">
    <div style="display:flex;align-items:center;gap:8px;">
      <span style="width:12px;height:12px;border-radius:3px;background:${COLOR.primary};flex:none;"></span>
      <span style="font-size:13px;color:${COLOR.heading};">学生发言 <b style="color:${COLOR.primaryDark};">${studentMessageCount}</b> 条（${studentPct}%）</span>
    </div>
    <div style="display:flex;align-items:center;gap:8px;">
      <span style="width:12px;height:12px;border-radius:3px;background:${COLOR.primaryLight};flex:none;"></span>
      <span style="font-size:13px;color:${COLOR.heading};">老师发言 <b style="color:${COLOR.primaryDark};">${teacherMessageCount}</b> 条（${teacherPct}%）</span>
    </div>
    <div style="font-size:11px;color:${COLOR.textLight};max-width:180px;line-height:1.6;">理想课堂中学生发言约占 55%，老师讲授与引导约占 45%</div>
  </div>
</div>`;
}

// ------------------------------------------------------------
// 4. 图表区块组装与注入
// ------------------------------------------------------------

/** 组装可视化区块的入参 */
export interface ChartSectionParams {
  scores: DimensionScore[];
  buckets: ActivityBucket[];
  /** 全班学生发言统计（含 0 次，按发言次数降序） */
  studentStats: StudentSpeakerStat[];
  studentMessageCount: number;
  teacherMessageCount: number;
  durationMs: number;
  totalStudents: number;
  participatingStudents: number;
}

/**
 * 组装完整数据可视化区块：
 * KPI 指标卡 → 雷达图+维度进度条 → 发言排行+师生互动环形图 → 活跃度折线图
 */
export function buildChartSection(params: ChartSectionParams): string {
  const {
    scores,
    buckets,
    studentStats,
    studentMessageCount,
    teacherMessageCount,
    durationMs,
    totalStudents,
    participatingStudents,
  } = params;

  const radar = buildRadarSvg(scores);
  const line = buildLineSvg(buckets);
  if (!radar && !line) return "";

  const kpiRow = buildKpiRow({
    studentMessageCount,
    teacherMessageCount,
    durationMs,
    totalStudents,
    participatingStudents,
  });

  const radarCard = radar
    ? card(radar, "课堂五维评估雷达图（真实数据统计）", "1 1 320px")
    : "";
  const dimensionCard = card(
    buildDimensionBars(scores),
    "五维评分明细",
    "1.2 1 340px",
  );

  const speakerCard = card(
    buildSpeakerChart(studentStats),
    `全班发言排行（${participatingStudents}/${totalStudents} 人参与）`,
    "1.4 1 360px",
  );
  const interactionCard = card(
    buildInteractionContent(studentMessageCount, teacherMessageCount),
    "师生互动占比",
    "1 1 300px",
  );
  const lineCard = line
    ? card(line, "课堂活跃度走势（学生发言频次 / 时间）", "1 1 100%")
    : "";

  return `<div style="margin:24px 0;">
<div style="font-size:17px;font-weight:700;color:${COLOR.heading};margin:18px 0 4px;padding-left:10px;border-left:4px solid ${COLOR.primary};">课堂数据可视化</div>
<div style="font-size:12px;color:${COLOR.textLight};margin-bottom:4px;">以下图表由系统基于真实课堂记录统计生成</div>
${kpiRow}
<div style="display:flex;flex-wrap:wrap;gap:16px;margin:16px 0;">
${radarCard}
${dimensionCard}
</div>
<div style="display:flex;flex-wrap:wrap;gap:16px;margin:16px 0;">
${speakerCard}
${interactionCard}
</div>
<div style="display:flex;flex-wrap:wrap;gap:16px;margin:16px 0;">
${lineCard}
</div>
</div>`;
}

/**
 * 将图表区块注入报告 HTML：
 * 1. 优先替换 LLM 放置的 <!--CHART:VISUAL--> 占位符
 * 2. 无占位符时兜底插入 </body> 前（或文末）
 */
export function injectCharts(html: string, chartSection: string): string {
  if (!chartSection) return html;
  if (html.includes("<!--CHART:VISUAL-->")) {
    return html.replace("<!--CHART:VISUAL-->", chartSection);
  }
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${chartSection}</body>`);
  }
  return html + chartSection;
}
