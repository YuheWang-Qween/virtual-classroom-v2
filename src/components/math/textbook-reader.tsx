'use client';

// ============================================================
// 电子课本内置阅读器（pdf.js 连续滚动版）
// 视觉上与整册 PDF 一致：页面连续往下滚；但每一页仍是按需
// 加载（/api/textbook/[v]/page/[p]，单页几百 KB）与懒渲染。
// - 双向无限加载：滚近顶端加载上一页（带滚动位置补偿），
//   滚近底端加载下一页
// - 离屏远页自动卸载 canvas（控制显存），重新进入视口再渲染
// - 缩放 / 跳页 / 键盘 ←→ 翻页 / 预取相邻页
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

interface TextbookReaderProps {
  volumeId: string;
  title: string;
  initialPage: number;
}

interface PageSlot {
  page: number;
  /** 首次渲染后记录的页面宽高比（宽/高），用于占位防跳动 */
  aspect: number | null;
}

/** 页数据缓存上限（单页 PDF 文档代理） */
const DOC_CACHE_MAX = 16;
/** 离屏卸载阈值：与视口中心的距离超过 N 倍视口高才卸载 */
const UNLOAD_DISTANCE_FACTOR = 3;
/** 双向加载触发的边缘距离（px） */
const LOAD_EDGE_PX = 600;
const MIN_SCALE = 0.6;
const MAX_SCALE = 2.5;

export default function TextbookReader({ volumeId, title, initialPage }: TextbookReaderProps) {
  const [slots, setSlots] = useState<PageSlot[]>([{ page: initialPage, aspect: null }]);
  const [firstPage, setFirstPage] = useState(initialPage);
  const [lastPage, setLastPage] = useState(initialPage);
  const [totalPages, setTotalPages] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [scale, setScale] = useState(1);
  const [jumpInput, setJumpInput] = useState<string>(String(initialPage));
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const containerRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const renderedRef = useRef<Set<number>>(new Set());
  const renderingRef = useRef<Set<number>>(new Set());
  const docCacheRef = useRef<Map<number, PDFDocumentProxy>>(new Map());
  const dataCacheRef = useRef<Map<number, ArrayBuffer>>(new Map());
  const pdfjsRef = useRef<typeof import('pdfjs-dist') | null>(null);
  const scaleRef = useRef(scale);
  const loadingPageRef = useRef<Set<number>>(new Set());
  const pageHeightRef = useRef<Map<number, number>>(new Map());
  const restoringRef = useRef<{ offset: number; before: number } | null>(null);

  scaleRef.current = scale;

  // ---------- pdf.js 加载 ----------
  const loadPdfjs = useCallback(async (): Promise<typeof import('pdfjs-dist')> => {
    if (pdfjsRef.current) return pdfjsRef.current;
    const lib = await import('pdfjs-dist');
    lib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
    pdfjsRef.current = lib;
    return lib;
  }, []);

  // ---------- 页数据获取（fetch + 缓存） ----------
  const fetchPageData = useCallback(
    async (page: number): Promise<{ data: ArrayBuffer; total: number | null }> => {
      const cached = dataCacheRef.current.get(page);
      if (cached) return { data: cached, total: null };
      const res = await fetch(`/api/textbook/${volumeId}/page/${page}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `第 ${page} 页加载失败`);
      }
      const total = res.headers.get('X-Total-Pages');
      const buf = await res.arrayBuffer();
      dataCacheRef.current.set(page, buf);
      if (total) setTotalPages((prev) => prev ?? (Number.parseInt(total, 10) || null));
      return { data: buf, total: null };
    },
    [volumeId],
  );

  // ---------- 打开单页文档（缓存代理） ----------
  const openPageDoc = useCallback(
    async (page: number): Promise<PDFDocumentProxy> => {
      const cachedDoc = docCacheRef.current.get(page);
      if (cachedDoc) return cachedDoc;
      const lib = await loadPdfjs();
      const { data } = await fetchPageData(page);
      const doc = await lib.getDocument({ data: new Uint8Array(data) }).promise;
      if (docCacheRef.current.size >= DOC_CACHE_MAX) {
        const oldest = docCacheRef.current.keys().next().value;
        if (oldest !== undefined) {
          const old = docCacheRef.current.get(oldest);
          if (old) void old.cleanup();
          docCacheRef.current.delete(oldest);
          dataCacheRef.current.delete(oldest);
          renderedRef.current.delete(oldest);
        }
      }
      docCacheRef.current.set(page, doc);
      return doc;
    },
    [fetchPageData, loadPdfjs],
  );

  // ---------- 渲染某页到 canvas ----------
  const renderPage = useCallback(
    async (page: number): Promise<void> => {
      if (renderingRef.current.has(page) || renderedRef.current.has(page)) return;
      const canvas = canvasRefs.current.get(page);
      if (!canvas) return;
      renderingRef.current.add(page);
      try {
        const doc = await openPageDoc(page);
        if (renderedRef.current.has(page)) return;
        const pdfPage = await doc.getPage(1);
        const viewport = pdfPage.getViewport({ scale: scaleRef.current * 1.4 });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        await pdfPage.render({
          canvasContext: ctx,
          viewport,
          canvas,
        }).promise;
        pageHeightRef.current.set(page, Math.floor(viewport.height));
        renderedRef.current.add(page);
        // 记录真实宽高比，修正占位
        setSlots((prev) =>
          prev.map((s) =>
            s.page === page && s.aspect === null
              ? { ...s, aspect: viewport.width / viewport.height }
              : s,
          ),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : '页面渲染失败');
      } finally {
        renderingRef.current.delete(page);
      }
    },
    [openPageDoc],
  );

  // ---------- 初始化：加载 pdf.js 与首页元信息 ----------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await loadPdfjs();
        const res = await fetch(`/api/textbook/${volumeId}/page/${initialPage}`);
        if (cancelled) return;
        const total = res.headers.get('X-Total-Pages');
        if (total) setTotalPages(Number.parseInt(total, 10) || null);
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          setError(body?.error ?? '教材页面加载失败');
          return;
        }
        await res.arrayBuffer(); // 命中浏览器缓存供首次渲染用
        if (!cancelled) setReady(true);
      } catch {
        if (!cancelled) setError('教材页面加载失败');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialPage, loadPdfjs, volumeId]);

  // ---------- 预取相邻页（HTTP 缓存） ----------
  useEffect(() => {
    const neighbours = [currentPage - 1, currentPage + 1].filter(
      (p) => p >= 1 && (!totalPages || p <= totalPages),
    );
    for (const p of neighbours) {
      fetch(`/api/textbook/${volumeId}/page/${p}`).catch(() => undefined);
    }
  }, [currentPage, totalPages, volumeId]);

  // ---------- 双向扩展页面段 ----------
  const appendNext = useCallback((): void => {
    setLastPage((last) => {
      if (totalPages && last >= totalPages) return last;
      setSlots((prev) =>
        prev.some((s) => s.page === last + 1) ? prev : [...prev, { page: last + 1, aspect: null }],
      );
      return last + 1;
    });
  }, [totalPages]);

  const prependPrev = useCallback((): void => {
    setFirstPage((first) => {
      if (first <= 1) return first;
      const target = first - 1;
      restoringRef.current = {
        offset: scrollRef.current?.scrollHeight ?? 0,
        before: target,
      };
      setSlots((prev) =>
        prev.some((s) => s.page === target) ? prev : [{ page: target, aspect: null }, ...prev],
      );
      return target;
    });
  }, []);

  // prepend 后恢复滚动位置（避免视口跳动）
  useEffect(() => {
    const r = restoringRef.current;
    if (!r) return;
    const el = scrollRef.current;
    if (!el) return;
    const inserted = pageHeightRef.current.get(r.before);
    if (inserted) {
      el.scrollTop += inserted;
      restoringRef.current = null;
    } else {
      // 占位高度未知时用默认比例估算
      const width = el.clientWidth - 48;
      el.scrollTop += Math.round(width * Math.SQRT2);
      restoringRef.current = null;
    }
  }, [slots]);

  // ---------- 滚动处理（节流）：扩展加载 / 卸载远页 / 当前页跟踪 ----------
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !ready) return;
    let ticking = false;

    const onScroll = (): void => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const { scrollTop, scrollHeight, clientHeight } = el;
        if (scrollTop + clientHeight > scrollHeight - LOAD_EDGE_PX) appendNext();
        if (scrollTop < LOAD_EDGE_PX) prependPrev();

        // 当前页 = 与视口中心最近的页
        const center = scrollTop + clientHeight / 2;
        let best = currentPage;
        let bestDist = Number.POSITIVE_INFINITY;
        containerRefs.current.forEach((node, page) => {
          const dist = Math.abs(node.offsetTop + node.offsetHeight / 2 - center);
          if (dist < bestDist) {
            bestDist = dist;
            best = page;
          }
        });
        if (best !== currentPage) {
          setCurrentPage(best);
          setJumpInput(String(best));
        }

        // 卸载远页 canvas（控制内存）
        containerRefs.current.forEach((node, page) => {
          const distance = Math.abs(node.offsetTop + node.offsetHeight / 2 - center);
          if (distance > clientHeight * UNLOAD_DISTANCE_FACTOR && renderedRef.current.has(page)) {
            const canvas = canvasRefs.current.get(page);
            if (canvas) {
              canvas.width = 0;
              canvas.height = 0;
            }
            renderedRef.current.delete(page);
          }
        });
      });
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [appendNext, currentPage, prependPrev, ready]);

  // ---------- IntersectionObserver：进入视口渲染 ----------
  useEffect(() => {
    if (!ready) return;
    const io = new IntersectionObserver(
      (entries: IntersectionObserverEntry[]) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const page = Number.parseInt(
            (entry.target as HTMLElement).dataset.page ?? '',
            10,
          );
          if (Number.isFinite(page)) void renderPage(page);
        }
      },
      { root: scrollRef.current, rootMargin: '120% 0px' },
    );
    containerRefs.current.forEach((node) => io.observe(node));
    return () => io.disconnect();
  }, [ready, renderPage, slots, scale]);

  // ---------- 缩放：清空全部渲染，IO 自动重渲染可视页 ----------
  const changeScale = useCallback((factor: number): void => {
    setScale((prev) => {
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round((prev + factor) * 100) / 100));
      if (next === prev) return prev;
      renderedRef.current.clear();
      canvasRefs.current.forEach((canvas) => {
        canvas.width = 0;
        canvas.height = 0;
      });
      return next;
    });
  }, []);

  // ---------- 跳页 ----------
  const go = useCallback(
    (target: number): void => {
      if (!Number.isFinite(target)) return;
      const clamped = Math.max(1, totalPages ? Math.min(target, totalPages) : target);
      setSlots((prev) => {
        const pages = prev.map((s) => s.page);
        if (pages.includes(clamped)) return prev;
        if (clamped < Math.min(...pages) || clamped > Math.max(...pages)) {
          // 跨度大：重置为以目标页为中心的窗口
          const windowPages = [clamped - 1, clamped, clamped + 1].filter((p) => p >= 1);
          renderedRef.current.clear();
          canvasRefs.current.forEach((c) => {
            c.width = 0;
            c.height = 0;
          });
          setFirstPage(windowPages[0]);
          setLastPage(windowPages[windowPages.length - 1]);
          return windowPages.map((p) => ({ page: p, aspect: null }));
        }
        // 跨度小：线性补齐
        const min = Math.min(...pages, clamped);
        const max = Math.max(...pages, clamped);
        const filled: PageSlot[] = [];
        for (let p = min; p <= max; p += 1) {
          filled.push({ page: p, aspect: null });
        }
        setFirstPage(min);
        setLastPage(max);
        return filled;
      });
      setCurrentPage(clamped);
      setJumpInput(String(clamped));
      requestAnimationFrame(() => {
        const node = containerRefs.current.get(clamped);
        if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else scrollRef.current?.scrollTo({ top: 0 });
      });
    },
    [totalPages],
  );

  // ---------- 键盘翻页 ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(currentPage - 1);
      if (e.key === 'ArrowRight' || e.key === 'PageDown') go(currentPage + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentPage, go]);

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
            onClick={() => changeScale(-0.2)}
            disabled={scale <= MIN_SCALE + 0.01}
            aria-label="缩小"
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 disabled:opacity-30 transition-colors"
          >
            −
          </button>
          <span className="text-xs tabular-nums text-white/60 w-10 text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => changeScale(0.2)}
            disabled={scale >= MAX_SCALE - 0.01}
            aria-label="放大"
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 disabled:opacity-30 transition-colors"
          >
            +
          </button>
          <span className="mx-1 h-5 w-px bg-white/15" aria-hidden="true" />
          <span className="text-xs tabular-nums text-white/80 whitespace-nowrap">
            {currentPage}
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
        </div>
      </header>

      {/* 连续滚动页面流 */}
      <main
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-auto bg-neutral-800"
        aria-label={`${title} 阅读器`}
      >
        {error ? (
          <div className="h-full flex items-center justify-center text-sm text-white/70">{error}</div>
        ) : (
          <div className="mx-auto py-4 px-3 sm:px-6 flex flex-col items-center gap-4">
            {slots.map((slot) => (
              <div
                key={slot.page}
                data-page={slot.page}
                ref={(node: HTMLDivElement | null) => {
                  if (node) containerRefs.current.set(slot.page, node);
                  else containerRefs.current.delete(slot.page);
                }}
                className="relative bg-white shadow-lg rounded-[2px] overflow-hidden"
                style={{
                  width: 'min(100%, 860px)',
                  aspectRatio: slot.aspect ? `${slot.aspect}` : '210 / 297',
                }}
              >
                <canvas
                  ref={(node: HTMLCanvasElement | null) => {
                    if (node) canvasRefs.current.set(slot.page, node);
                    else canvasRefs.current.delete(slot.page);
                  }}
                  className="absolute inset-0 w-full h-full"
                  aria-label={`${title} 第 ${slot.page} 页`}
                />
                <span className="absolute bottom-1.5 right-2 text-[10px] text-black/40 tabular-nums select-none">
                  {slot.page}
                </span>
              </div>
            ))}
            {totalPages && lastPage >= totalPages ? (
              <p className="py-6 text-xs text-white/40">已到最后一页</p>
            ) : (
              <p className="py-6 text-xs text-white/40">向下滚动加载更多…</p>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
