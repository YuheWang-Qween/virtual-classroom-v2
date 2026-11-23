'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  LogOut,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  Clock,
  FileText,
  GraduationCap,
  RefreshCw,
  TrendingUp,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { ReportDialog } from '@/components/practice/report-dialog';
import {
  StatCard,
  formatDateTime,
  formatDuration,
  scoreTone,
} from '@/components/practice/practice-ui';
import type { PracticeAggregate, StudentOverview } from '@/lib/practice-types';

export default function TeacherDashboard({
  initialStudents,
  initialSummary,
}: {
  initialStudents: StudentOverview[];
  initialSummary: PracticeAggregate & { studentCount: number };
}) {
  const router = useRouter();
  const [students, setStudents] = useState(initialStudents);
  const [summary, setSummary] = useState(initialSummary);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<{ id: string; title: string } | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const signOut = async (): Promise<void> => {
    setSigningOut(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      router.replace('/');
      router.refresh();
    } catch (error) {
      console.error('[TeacherDashboard] 退出失败:', error);
    } finally {
      setSigningOut(false);
    }
  };

  const refresh = async (): Promise<void> => {
    setRefreshing(true);
    try {
      const response = await fetch('/api/practice/overview');
      if (response.status === 401) {
        router.refresh();
        return;
      }
      const payload = (await response.json()) as {
        students?: StudentOverview[];
        summary?: PracticeAggregate & { studentCount: number };
        error?: string;
      };
      if (response.ok && payload.students && payload.summary) {
        setStudents(payload.students);
        setSummary(payload.summary);
      }
    } catch (error) {
      console.error('[TeacherDashboard] 刷新失败:', error);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="min-h-screen bg-background pb-16">
      {/* 顶部导航 */}
      <header className="sticky top-0 z-10 border-b border-border/40 bg-background/85 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="outline"
              size="icon"
              onClick={() => void signOut()}
              disabled={signingOut}
              aria-label="退出登录"
              className="size-9 shrink-0 rounded-xl"
            >
              <LogOut className="size-4" />
            </Button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold text-foreground sm:text-lg">
                教师端 · 班级学情总览
              </h1>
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
        {/* 全班统计 */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="练习学生数" value={`${summary.studentCount} 人`} icon={<Users className="size-5" />} />
          <StatCard
            label="练习总次数"
            value={`${summary.totalSessions} 次`}
            sub={summary.lastPracticeAt ? `最近 ${formatDateTime(summary.lastPracticeAt)}` : undefined}
            icon={<GraduationCap className="size-5" />}
          />
          <StatCard
            label="累计授课时长"
            value={formatDuration(summary.totalSeconds)}
            sub={`覆盖 ${summary.subjectCount} 门学科`}
            icon={<Clock className="size-5" />}
          />
          <StatCard
            label="全班平均教学分"
            value={summary.avgTeachingScore > 0 ? `${summary.avgTeachingScore} 分` : '暂无'}
            sub={summary.avgParticipationScore > 0 ? `互动 ${summary.avgParticipationScore} 分` : undefined}
            icon={<TrendingUp className="size-5" />}
          />
        </section>

        {/* 学生列表 */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">学生学情</h2>
            <span className="text-xs text-muted-foreground">共 {students.length} 人</span>
          </div>

          {students.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-card/60 px-6 py-16 text-center">
              <Users className="mx-auto mb-3 size-10 text-muted-foreground/40" />
              <p className="text-sm font-medium text-foreground">暂无学生练习数据</p>
              <p className="mt-1 text-xs text-muted-foreground">学生完成模拟授课后，学习记录会自动出现在这里</p>
            </div>
          ) : (
            <ul className="space-y-3">
              {students.map((student) => {
                const expanded = expandedUserId === student.userId;
                return (
                  <li
                    key={student.userId}
                    className="overflow-hidden rounded-2xl border border-border/40 bg-card shadow-sm transition-colors hover:border-primary/30"
                  >
                    {/* 学生头部（可展开） */}
                    <button
                      type="button"
                      onClick={() => setExpandedUserId(expanded ? null : student.userId)}
                      className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-left"
                      aria-expanded={expanded}
                    >
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                        {student.displayName.charAt(0)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">{student.displayName}</span>
                          {student.studentNumber ? (
                            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                              学号 {student.studentNumber}
                            </span>
                          ) : null}
                          {student.orgName ? (
                            <span className="hidden max-w-40 truncate text-[11px] text-muted-foreground/80 sm:inline">
                              {student.orgName}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          练习 {student.aggregate.totalSessions} 次 · {formatDuration(student.aggregate.totalSeconds)}
                          {student.aggregate.lastPracticeAt
                            ? ` · 最近 ${formatDateTime(student.aggregate.lastPracticeAt)}`
                            : ''}
                        </p>
                      </div>
                      {student.latestAnalysis ? (
                        <span className="flex items-center gap-2 text-xs">
                          <span className="rounded-full bg-muted px-2 py-0.5 tabular-nums text-muted-foreground">
                            互动 {student.latestAnalysis.participationScore}
                          </span>
                          <span
                            className={`rounded-full bg-primary/10 px-2 py-0.5 font-semibold tabular-nums ${scoreTone(
                              student.latestAnalysis.teachingScore,
                            )}`}
                          >
                            教学 {student.latestAnalysis.teachingScore}
                          </span>
                        </span>
                      ) : null}
                      <ChevronDown
                        className={`size-4 shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
                      />
                    </button>

                    {/* 最新优缺点摘要（始终显示） */}
                    {student.latestAnalysis ? (
                      <div className="grid gap-2 border-t border-border/40 px-4 py-3 sm:grid-cols-2">
                        <div className="rounded-lg bg-primary/5 px-3 py-2">
                          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-primary">
                            <CheckCircle2 className="size-3.5" />
                            学习优点
                          </div>
                          <ul className="space-y-1">
                            {student.latestAnalysis.strengths.slice(0, 3).map((item, index) => (
                              <li key={index} className="text-xs leading-relaxed text-foreground/85">
                                · {item}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="rounded-lg bg-destructive/5 px-3 py-2">
                          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-destructive">
                            <AlertCircle className="size-3.5" />
                            待改进
                          </div>
                          <ul className="space-y-1">
                            {student.latestAnalysis.weaknesses.slice(0, 3).map((item, index) => (
                              <li key={index} className="text-xs leading-relaxed text-foreground/85">
                                · {item}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    ) : null}

                    {/* 展开的完整练习历史 */}
                    {expanded ? (
                      <div className="border-t border-border/40 bg-background/40 px-4 py-3">
                        <div className="mb-2 flex flex-wrap items-center gap-1.5">
                          {student.aggregate.subjects.map((subject) => (
                            <span
                              key={subject.subjectId}
                              className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                            >
                              {subject.subjectName} ×{subject.count}
                            </span>
                          ))}
                        </div>
                        {student.sessions.length === 0 ? (
                          <p className="text-xs text-muted-foreground">暂无记录</p>
                        ) : (
                          <ul className="divide-y divide-border/40">
                            {student.sessions.map((row) => (
                              <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                                <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                                  {row.subject_name}
                                </span>
                                <span className="text-xs text-foreground/85">{formatDateTime(row.started_at)}</span>
                                <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                  <Clock className="size-3" />
                                  {formatDuration(row.duration_seconds)}
                                </span>
                                <span className="text-[11px] text-muted-foreground">
                                  {row.student_message_count} 条发言
                                </span>
                                {row.analysis ? (
                                  <span className="text-[11px] tabular-nums text-muted-foreground">
                                    教学 {row.analysis.teachingScore} · 互动 {row.analysis.participationScore}
                                  </span>
                                ) : null}
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="ml-auto h-7 rounded-lg px-2 text-xs"
                                  onClick={() =>
                                    setActiveReport({
                                      id: row.id,
                                      title: `${student.displayName} · ${row.subject_name}`,
                                    })
                                  }
                                >
                                  <FileText className="size-3.5" />
                                  报告
                                </Button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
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
