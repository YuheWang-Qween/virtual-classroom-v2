'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarDays,
  ClipboardList,
  Clock,
  FileText,
  GraduationCap,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { ReportDialog } from '@/components/practice/report-dialog';
import {
  AnalysisList,
  StatCard,
  SubjectBars,
  formatDateTime,
  formatDuration,
} from '@/components/practice/practice-ui';
import type { PracticeAggregate, PracticeSessionRow } from '@/lib/practice-types';

export default function PracticeDashboard({
  displayName,
  initialSessions,
  initialAggregate,
}: {
  displayName: string;
  initialSessions: PracticeSessionRow[];
  initialAggregate: PracticeAggregate;
}) {
  const router = useRouter();
  const [sessions, setSessions] = useState(initialSessions);
  const [aggregate, setAggregate] = useState(initialAggregate);
  const [refreshing, setRefreshing] = useState(false);
  const [activeReport, setActiveReport] = useState<{ id: string; title: string } | null>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch('/api/practice/my');
      if (response.status === 401) {
        router.refresh();
        return;
      }
      const payload = (await response.json()) as {
        sessions?: PracticeSessionRow[];
        aggregate?: PracticeAggregate;
        error?: string;
      };
      if (response.ok && payload.sessions && payload.aggregate) {
        setSessions(payload.sessions);
        setAggregate(payload.aggregate);
      }
    } catch (error) {
      console.error('[PracticeDashboard] 刷新失败:', error);
    } finally {
      setRefreshing(false);
    }
  }, [router]);

  // 从课堂返回本页时自动刷新一次（bfcache 或导航均覆盖）
  useEffect(() => {
    const onPageShow = () => {
      void refresh();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [refresh]);

  const latestAnalysis = sessions.find((row) => row.analysis !== null)?.analysis ?? null;

  return (
    <div className="min-h-screen bg-background pb-16">
      {/* 顶部导航 */}
      <header className="sticky top-0 z-10 border-b border-border/40 bg-background/85 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button variant="outline" size="icon" asChild className="size-9 shrink-0 rounded-xl">
              <Link href="/?skipSplash=1" aria-label="返回首页">
                <ArrowLeft className="size-4" />
              </Link>
            </Button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold text-foreground sm:text-lg">
                我的练习 · 学情分析
              </h1>
              <p className="truncate text-xs text-muted-foreground">{displayName} 的模拟授课记录</p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="shrink-0 rounded-xl"
          >
            {refreshing ? <Spinner className="size-4" /> : <RefreshCw className="size-4" />}
            刷新
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6">
        {/* 总览统计 */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="练习次数"
            value={`${aggregate.totalSessions} 次`}
            sub={aggregate.firstPracticeAt ? `首次 ${formatDateTime(aggregate.firstPracticeAt)}` : undefined}
            icon={<ClipboardList className="size-5" />}
          />
          <StatCard
            label="累计授课时长"
            value={formatDuration(aggregate.totalSeconds)}
            sub={aggregate.lastPracticeAt ? `最近 ${formatDateTime(aggregate.lastPracticeAt)}` : undefined}
            icon={<Clock className="size-5" />}
          />
          <StatCard
            label="覆盖学科"
            value={`${aggregate.subjectCount} 门`}
            sub={aggregate.subjects[0]?.subjectName ? `最多：${aggregate.subjects[0].subjectName}` : undefined}
            icon={<BookOpen className="size-5" />}
          />
          <StatCard
            label="平均教学分"
            value={aggregate.avgTeachingScore > 0 ? `${aggregate.avgTeachingScore} 分` : '暂无'}
            sub={aggregate.avgParticipationScore > 0 ? `互动 ${aggregate.avgParticipationScore} 分` : undefined}
            icon={<TrendingUp className="size-5" />}
          />
        </section>

        {/* 学科分布 + 综合学情 */}
        <section className="grid gap-4 lg:grid-cols-5">
          <div className="rounded-2xl border border-border/40 bg-card p-4 shadow-sm lg:col-span-2">
            <div className="mb-3 flex items-center gap-2">
              <BarChart3 className="size-4 text-primary" />
              <h2 className="text-sm font-semibold text-foreground">学科分布</h2>
            </div>
            <SubjectBars subjects={aggregate.subjects} />
          </div>
          <div className="rounded-2xl border border-border/40 bg-card p-4 shadow-sm lg:col-span-3">
            <div className="mb-3 flex items-center gap-2">
              <GraduationCap className="size-4 text-primary" />
              <h2 className="text-sm font-semibold text-foreground">最近一次学情分析</h2>
              {latestAnalysis ? (
                <span className="ml-auto rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                  互动 {latestAnalysis.participationScore} · 教学 {latestAnalysis.teachingScore}
                </span>
              ) : null}
            </div>
            {latestAnalysis?.summary ? (
              <p className="mb-3 rounded-lg bg-muted/40 px-3 py-2 text-xs leading-relaxed text-foreground/85">
                {latestAnalysis.summary}
              </p>
            ) : null}
            <AnalysisList analysis={latestAnalysis} />
          </div>
        </section>

        {/* 练习记录列表 */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="size-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">练习记录</h2>
            <span className="text-xs text-muted-foreground">共 {sessions.length} 条</span>
          </div>

          {sessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card/60 px-6 py-16 text-center">
              <GraduationCap className="mx-auto mb-3 size-10 text-muted-foreground/40" />
              <p className="text-sm font-medium text-foreground">还没有练习记录</p>
              <p className="mt-1 text-xs text-muted-foreground">
                回到首页开始一堂模拟授课，下课后练习数据会自动保存在这里
              </p>
              <Button asChild className="mt-4 rounded-xl">
                <Link href="/?skipSplash=1">开始第一堂课</Link>
              </Button>
            </div>
          ) : (
            <ul className="space-y-3">
              {sessions.map((row) => (
                <li
                  key={row.id}
                  className="rounded-2xl border border-border/40 bg-card p-4 shadow-sm transition-colors hover:border-primary/30"
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                          {row.subject_name}
                        </span>
                        <span className="text-sm font-medium text-foreground">
                          {formatDateTime(row.started_at)}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs text-muted-foreground" title={row.textbook_excerpt ?? ''}>
                        {row.textbook_excerpt || '未填写教材内容'}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Clock className="size-3.5" />
                        {formatDuration(row.duration_seconds)}
                      </span>
                      <span>{row.student_message_count} 条学生发言</span>
                      {row.analysis ? (
                        <span className="rounded-full bg-muted px-2 py-0.5 tabular-nums">
                          教学 {row.analysis.teachingScore}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-xl"
                      onClick={() =>
                        setActiveReport({ id: row.id, title: `${row.subject_name} · ${formatDateTime(row.started_at)}` })
                      }
                    >
                      <FileText className="size-3.5" />
                      查看报告
                    </Button>
                  </div>

                  {row.analysis ? (
                    <div className="mt-3 border-t border-border/40 pt-3">
                      <AnalysisList analysis={row.analysis} dense />
                    </div>
                  ) : (
                    <p className="mt-3 border-t border-border/40 pt-3 text-xs text-muted-foreground/70">
                      本条记录未生成学情分析
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <ReportDialog
        sessionId={activeReport?.id ?? null}
        title={activeReport?.title}
        onClose={() => setActiveReport(null)}
      />
    </div>
  );
}
