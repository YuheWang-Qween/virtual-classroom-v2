"use client";

import Image from "next/image";
import { ChevronLeft, ChevronRight, Expand, Presentation, Upload, X } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { PRESENTATION_ACCEPT, PRESENTATION_MAX_MB, type PresentationSlide } from "@/lib/math/classroom-presentation";
import { openCourseware, type CoursewareViewer } from "@/lib/math/open-courseware";
import type { ThemePreset } from "@/lib/theme";

interface SlideView {
  name: string;
  page: number;
  count: number;
  url: string;
  simplified: boolean;
}

function SlideScreen({ slide, busy, onPage }: { slide: SlideView; busy: boolean; onPage: (page: number) => void }) {
  return (
    <>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-stone-900">
        <Image src={slide.url} alt={slide.name + "，第 " + slide.page + " 页"} fill unoptimized className="object-contain" />
      </div>
      <nav aria-label="课件翻页" className="flex shrink-0 items-center justify-center gap-3 text-xs">
        <button type="button" aria-label="上一页" title="上一页（←）" disabled={busy || slide.page === 1}
          onClick={() => onPage(slide.page - 1)} className="rounded-md p-1.5 hover:bg-black/5 disabled:opacity-30">
          <ChevronLeft className="size-4" aria-hidden="true" />
        </button>
        <label className="flex items-center gap-1.5 tabular-nums">
          <select aria-label="跳到指定页" value={slide.page} disabled={busy} onChange={(event) => onPage(Number(event.target.value))}
            className="rounded border bg-transparent px-1 py-1">
            {Array.from({ length: slide.count }, (_, index) => <option key={index} value={index + 1}>第 {index + 1} 页</option>)}
          </select>
          <span>/ 共 {slide.count} 页</span>
        </label>
        <button type="button" aria-label="下一页" title="下一页（→）" disabled={busy || slide.page === slide.count}
          onClick={() => onPage(slide.page + 1)} className="rounded-md p-1.5 hover:bg-black/5 disabled:opacity-30">
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
      </nav>
    </>
  );
}

export function PresentationPanel({ theme }: { theme: ThemePreset }) {
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<{ viewer: CoursewareViewer; controller: AbortController } | null>(null);
  const opening = useRef<AbortController | null>(null);
  const imageUrl = useRef("");
  const [slide, setSlide] = useState<SlideView | null>(null);
  const [loading, setLoading] = useState("");
  const [turning, setTurning] = useState(false);
  const [error, setError] = useState("");
  const busy = Boolean(loading) || turning;

  useEffect(() => () => {
    opening.current?.abort();
    active.current?.controller.abort();
    opening.current = null;
    active.current = null;
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
  }, []);

  function display(name: string, data: PresentationSlide) {
    const url = URL.createObjectURL(data.image);
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = url;
    setSlide({ name, page: data.page, count: data.count, url, simplified: data.simplified });
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    opening.current?.abort();
    const controller = new AbortController();
    opening.current = controller;
    setLoading(file.name);
    setError("");
    const timer = setTimeout(() => controller.abort(new Error("课件打开超时，请拆分课件后重试。")), 60000);
    try {
      const viewer = await openCourseware(file, controller.signal);
      controller.signal.throwIfAborted();
      display(file.name, viewer.first);
      active.current?.controller.abort();
      active.current = { viewer, controller };
      setTurning(false);
    } catch (cause) {
      controller.abort();
      if (opening.current === controller) setError(cause instanceof Error ? cause.message : "无法打开课件，请重新选择。");
    } finally {
      clearTimeout(timer);
      if (opening.current === controller) {
        opening.current = null;
        setLoading("");
      }
    }
  }

  async function changePage(page: number) {
    const current = active.current;
    if (!slide || busy || page === slide.page || page < 1 || page > slide.count || !current) return;
    setTurning(true);
    try {
      const data = await current.viewer.show(page);
      if (current === active.current) { display(slide.name, data); setError(""); }
    } catch {
      if (current === active.current) setError("本页未能显示，请重试或更换课件。");
    } finally {
      if (current === active.current) setTurning(false);
    }
  }

  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (!slide || event.target instanceof HTMLSelectElement || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    changePage(slide.page + (event.key === "ArrowLeft" ? -1 : 1));
  }

  const notice = error || (loading ? "正在打开「" + loading + "」…" : slide?.simplified ? "第 " + slide.page + " 页有对象未能完整预览。需要保留原版式时，可将原课件导出为 PDF 后更换。" : "");
  return (
    <section aria-label="试讲课件" onKeyDown={keyboard} className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto p-3">
      <input ref={input} type="file" accept={PRESENTATION_ACCEPT} aria-label="选择试讲课件" className="hidden" onChange={upload} />
      <header className="flex shrink-0 items-center gap-2">
        <span className="h-4 w-1 rounded-full" style={{ background: theme.accentColor }} />
        <h3 className="text-sm font-bold" style={{ color: theme.titleColor }}>试讲课件</h3>
        {slide && <>
          <button type="button" onClick={() => input.current?.click()} className="ml-auto text-xs font-semibold" style={{ color: theme.accentColor }}>更换课件</button>
          <button type="button" aria-label="放大课件" title="放大课件" onClick={() => dialog.current?.showModal()} className="rounded-md p-1.5 hover:bg-black/5">
            <Expand className="size-4" aria-hidden="true" />
          </button>
        </>}
      </header>
      {slide ? <>
        <p className="truncate text-xs" title={slide.name} style={{ color: theme.mutedText }}>{slide.name}</p>
        <SlideScreen slide={slide} busy={busy} onPage={changePage} />
        <dialog ref={dialog} aria-label="课件放映" className="m-auto h-[90dvh] w-[96vw] max-w-none flex-col gap-3 rounded-xl border bg-white p-4 shadow-xl open:flex backdrop:bg-black/70">
          <header className="flex items-center justify-between gap-3">
            <h3 className="truncate text-sm font-semibold">{slide.name}</h3>
            <button type="button" aria-label="关闭放大视图" onClick={() => dialog.current?.close()} className="rounded-md p-2 hover:bg-black/5">
              <X className="size-5" aria-hidden="true" />
            </button>
          </header>
          <SlideScreen slide={slide} busy={busy} onPage={changePage} />
          {notice && <p role="status" className="text-xs">{notice}</p>}
        </dialog>
      </> : (
        <div className="math-grid flex min-h-24 flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-3 py-2 text-center"
          style={{ borderColor: theme.inputBorder, color: theme.mutedText }}>
          <Presentation className="size-6" aria-hidden="true" />
          <button type="button" onClick={() => input.current?.click()} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-white" style={{ background: theme.accentColor }}>
            <Upload className="size-4" aria-hidden="true" /> 上传试讲课件
          </button>
          <p className="text-[11px]">PowerPoint、Word、PDF · 最大 {PRESENTATION_MAX_MB} MB<br />仅在本机展示，不上传服务器。</p>
        </div>
      )}
      {notice && <p role={error ? "alert" : "status"} className="shrink-0 break-words text-xs" style={{ color: error ? "#b42318" : theme.mutedText }}>{notice}</p>}
    </section>
  );
}
