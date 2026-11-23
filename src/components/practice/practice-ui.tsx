'use client';

import { CheckCircle2, AlertCircle, Lightbulb, BarChart3 } from 'lucide-react';
import type { AnalysisListProps, PracticeAnalysis, SubjectStatLike } from '@/lib/practice-types';

/** 秒数 → 可读时长（如 "1小时23分" / "36分" / "45秒"）。 */
export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0秒';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (hours > 0) return `${hours}小时${minutes > 0 ? `${minutes}分` : ''}`;
  if (minutes > 0) return `${minutes}分${seconds > 0 ? `${seconds}秒` : ''}`;
  return `${seconds}秒`;
}

/** ISO 时间 → 本地短格式（如 "09-06 14:30"）。 */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 分数 → 颜色语义（沿用主题变量体系，不硬编码色值）。 */
export function scoreTone(score: number): string {
  if (score >= 85) return 'text-primary';
  if (score >= 70) return 'text-foreground';
  if (score > 0) return 'text-muted-foreground';
  return 'text-muted-foreground/50';
}

export function StatCard({
  label,
  value,
  sub,
  icon,
}: {
  label: string;
  value: string;
  sub?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border/50 bg-card px-4 py-3.5 shadow-xs">
      {icon ? (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {icon}
        </span>
      ) : null}
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="truncate text-lg font-semibold tabular-nums text-foreground">{value}</p>
        {sub ? <p className="truncate text-[11px] text-muted-foreground/80">{sub}</p> : null}
      </div>
    </div>
  );
}

/** 优缺点/建议列表。 */
export function AnalysisList({ analysis, dense = false }: AnalysisListProps) {
  if (!analysis) {
    return <p className="text-sm text-muted-foreground">本次练习未生成学情分析</p>;
  }
  const sections: Array<{
    key: 'strengths' | 'weaknesses' | 'suggestions';
    title: string;
    items: string[];
    icon: React.ReactNode;
    iconClass: string;
  }> = [
    {
      key: 'strengths',
      title: '优点',
      items: analysis.strengths,
      icon: <CheckCircle2 className="size-4" />,
      iconClass: 'text-primary bg-primary/10',
    },
    {
      key: 'weaknesses',
      title: '待改进',
      items: analysis.weaknesses,
      icon: <AlertCircle className="size-4" />,
      iconClass: 'text-destructive bg-destructive/10',
    },
    {
      key: 'suggestions',
      title: '建议',
      items: analysis.suggestions,
      icon: <Lightbulb className="size-4" />,
      iconClass: 'text-foreground bg-muted',
    },
  ];

  return (
    <div className={`grid gap-3 ${dense ? 'sm:grid-cols-1' : 'sm:grid-cols-3'}`}>
      {sections.map((section) => (
        <div key={section.key} className="rounded-xl border border-border/50 bg-background/60 p-3.5">
          <div className="mb-2 flex items-center gap-2">
            <span className={`flex size-6 items-center justify-center rounded-md ${section.iconClass}`}>
              {section.icon}
            </span>
            <span className="text-sm font-semibold text-foreground">{section.title}</span>
            <span className="text-[11px] text-muted-foreground">{section.items.length} 条</span>
          </div>
          {section.items.length === 0 ? (
            <p className="text-xs text-muted-foreground/70">暂无</p>
          ) : (
            <ul className="space-y-1.5">
              {section.items.map((item, index) => (
                <li key={index} className="flex gap-1.5 text-xs leading-relaxed text-foreground/85">
                  <span className="mt-1 size-1 shrink-0 rounded-full bg-muted-foreground/50" />
                  <span className="break-words">{item}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}

/** 学科分布条形图。 */
export function SubjectBars({ subjects }: { subjects: SubjectStatLike[] }) {
  if (subjects.length === 0) {
    return <p className="text-sm text-muted-foreground">暂无学科练习记录</p>;
  }
  const maxCount = Math.max(...subjects.map((s) => s.count), 1);
  return (
    <div className="space-y-2.5">
      {subjects.map((subject, index) => (
        <div key={subject.subjectId} className="flex items-center gap-3">
          <span className="w-20 shrink-0 truncate text-xs font-medium text-foreground/90" title={subject.subjectName}>
            {subject.subjectName}
          </span>
          <div className="h-6 flex-1 overflow-hidden rounded-md bg-muted/40">
            <div
              className="flex h-full items-center justify-end rounded-md bg-primary/25 pr-2 transition-all"
              style={{ width: `${Math.max((subject.count / maxCount) * 100, 12)}%` }}
            >
              <span className="text-[11px] font-semibold tabular-nums text-foreground/80">{subject.count} 次</span>
            </div>
          </div>
          <span className="w-20 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
            {formatDuration(subject.totalSeconds)}
          </span>
          {index === 0 && subjects.length > 1 ? (
            <BarChart3 className="hidden size-3.5 shrink-0 text-primary/60 sm:block" />
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** 评分徽章。 */
export function ScorePill({ label, score }: { label: string; score: number }) {
  const hasScore = score > 0;
  return (
    <div className="flex flex-col items-center rounded-xl border border-border/50 bg-background/60 px-3 py-2 min-w-[72px]">
      <span className={`text-xl font-bold tabular-nums ${scoreTone(score)}`}>
        {hasScore ? score : '--'}
      </span>
      <span className="text-[11px] text-muted-foreground">{label}</span>
    </div>
  );
}

export type { PracticeAnalysis };
