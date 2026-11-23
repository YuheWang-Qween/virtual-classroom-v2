'use client';

import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { formatDateTime, formatDuration, ScorePill } from '@/components/practice/practice-ui';
import type { PracticeSessionRow } from '@/lib/practice-types';

interface ReportRecord extends PracticeSessionRow {
  report_html: string | null;
}

/** 按需加载单次练习的完整 HTML 报告，隔离渲染在 iframe 中。 */
export function ReportDialog({
  sessionId,
  title,
  onClose,
}: {
  sessionId: string | null;
  title?: string;
  onClose: () => void;
}) {
  const [record, setRecord] = useState<ReportRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!sessionId) {
      setRecord(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRecord(null);
    fetch(`/api/practice/sessions/${sessionId}`)
      .then(async (response) => {
        const payload = (await response.json()) as { record?: ReportRecord; error?: string };
        if (!response.ok || !payload.record) {
          throw new Error(payload.error ?? `加载失败（${response.status}）`);
        }
        return payload.record;
      })
      .then((data) => {
        if (!cancelled) setRecord(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  return (
    <Dialog open={sessionId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[92vh] max-h-[92vh] w-[min(920px,94vw)] flex-col overflow-hidden sm:max-w-[920px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="size-4 text-primary" />
            {title ?? '课堂报告'}
          </DialogTitle>
          <DialogDescription>
            {record
              ? `${record.subject_name} · ${formatDateTime(record.started_at)} · 时长 ${formatDuration(record.duration_seconds)}`
              : '完整课堂评估报告'}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-hidden">
          {loading ? (
            <div className="flex h-64 flex-col items-center justify-center gap-3 text-muted-foreground">
              <Spinner className="size-6" />
              <p className="text-sm">正在加载报告...</p>
            </div>
          ) : error ? (
            <div className="flex h-64 items-center justify-center px-6 text-center">
              <p className="text-sm text-destructive">{error}</p>
            </div>
          ) : record ? (
            <div className="flex h-full flex-col gap-3">
              {record.analysis ? (
                <div className="flex items-center justify-center gap-3">
                  <ScorePill label="互动分" score={record.analysis.participationScore} />
                  <ScorePill label="教学分" score={record.analysis.teachingScore} />
                </div>
              ) : null}
              <iframe
                title="课堂报告"
                srcDoc={record.report_html ?? '<p style="padding:24px;color:#888">该记录没有保存报告内容</p>'}
                className="min-h-0 w-full flex-1 rounded-lg border border-border/50 bg-white"
                sandbox="allow-same-origin"
              />
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
