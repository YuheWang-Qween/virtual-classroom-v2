'use client';

// ============================================================
// 电子课本内置阅读器
// 按页加载（/api/textbook/[v]/page/[p]，单页几百 KB），翻页秒开；
// 预加载当前页 ±1，翻到下一页时通常已就绪。
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';

interface TextbookReaderProps {
  volumeId: string;
  title: string;
  initialPage: number;
}

export default function TextbookReader({ volumeId, title, initialPage }: TextbookReaderProps) {
  const [page, setPage] = useState<number>(initialPage);
  const [totalPages, setTotalPages] = useState<number | null>(null);
  const [jumpInput, setJumpInput] = useState<string>(String(initialPage));
  const [error, setError] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // 获取总页数（首接口 404 响应体会带"页码超出范围（1-N）"提示，也可经 manifest 接口；
  // 这里直接请求首页并从 X-Total-Pages 头读取）
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/textbook/${volumeId}/page/${initialPage}`);
        const total = res.headers.get('X-Total-Pages');
        if (!cancelled && total) setTotalPages(Number.parseInt(total, 10) || null);
        if (!cancelled && !res.ok && res.status !== 200) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          setError(body?.error ?? '教材页面加载失败');
        }
      } catch {
        if (!cancelled) setError('教材页面加载失败');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [volumeId, initialPage]);

  // 预加载相邻页（浏览器 HTTP 缓存直接生效）
  useEffect(() => {
    const neighbours = [page - 1, page + 1].filter((p) => p >= 1 && (!totalPages || p <= totalPages));
    for (const p of neighbours) {
      fetch(`/api/textbook/${volumeId}/page/${p}`).catch(() => undefined);
    }
  }, [page, totalPages, volumeId]);

  const go = useCallback(
    (next: number) => {
      if (!Number.isFinite(next)) return;
      const clamped = Math.max(1, totalPages ? Math.min(next, totalPages) : next);
      setPage(clamped);
      setJumpInput(String(clamped));
      setError(null);
    },
    [totalPages],
  );

  // 键盘翻页
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(page - 1);
      if (e.key === 'ArrowRight' || e.key === 'PageDown') go(page + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, page]);

  const jump = (): void => {
    const n = Number.parseInt(jumpInput, 10);
    if (Number.isFinite(n)) go(n);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-neutral-900 text-white">
      {/* 顶栏 */}
      <header className="flex items-center gap-2 sm:gap-3 px-3 sm:px-5 h-12 shrink-0 border-b border-white/10 bg-black/40">
        <button
          type="button"
          onClick={() => window.close()}
          className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 transition-colors"
        >
          关闭
        </button>
        <h1 className="text-sm font-semibold truncate flex-1 min-w-0">{title}</h1>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => go(page - 1)}
            disabled={page <= 1}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            上一页
          </button>
          <span className="text-xs tabular-nums text-white/80 whitespace-nowrap">
            {page}
            {totalPages ? ` / ${totalPages}` : ''}
          </span>
          <input
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value.replace(/[^0-9]/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') jump();
            }}
            inputMode="numeric"
            aria-label="跳转页码"
            className="w-12 px-1.5 py-1 rounded-md text-xs text-center bg-white/10 border border-white/20 focus:outline-none focus:border-white/50"
          />
          <button
            type="button"
            onClick={jump}
            className="px-2 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 transition-colors"
          >
            跳转
          </button>
          <button
            type="button"
            onClick={() => go(page + 1)}
            disabled={totalPages !== null && page >= totalPages}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            下一页
          </button>
        </div>
      </header>

      {/* 页面内容 */}
      <main className="flex-1 min-h-0 relative bg-neutral-800">
        {error ? (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-white/70">{error}</div>
        ) : (
          <iframe
            key={`${volumeId}-${page}`}
            ref={iframeRef}
            src={`/api/textbook/${volumeId}/page/${page}`}
            title={`${title} 第 ${page} 页`}
            className="absolute inset-0 w-full h-full border-0"
          />
        )}
      </main>
    </div>
  );
}
