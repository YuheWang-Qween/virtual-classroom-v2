"use client";

import Image from "next/image";
import { ChevronLeft, ChevronRight, Expand, Minimize2, Play, Presentation, Square, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import {
  checkPresentationFile,
  PRESENTATION_ACCEPT,
  PRESENTATION_MAX_MB,
  type CoursewareFormat,
  type PresentationSlide,
} from "@/lib/math/classroom-presentation";
import { openCourseware, type CoursewareViewer } from "@/lib/math/open-courseware";
import type { ThemePreset } from "@/lib/theme";

const ALIYUN_WEBOFFICE_SDK_URL =
  "https://g.alicdn.com/IMM/office-js/1.1.19/aliyun-web-office-sdk.min.js";
const TOKEN_REFRESH_TIMEOUT_MS = 25 * 60 * 1000;

interface AliyunSlideShowView {
  Exit?: () => Promise<void>;
  GotoNextClick?: () => Promise<void>;
  GotoPreClick?: () => Promise<void>;
}

interface AliyunSlideShowWindow {
  View?: Promise<AliyunSlideShowView> | AliyunSlideShowView;
}

interface AliyunSlideShowSettings {
  Run?: (inBrowser?: boolean) => Promise<void>;
}

interface AliyunActivePresentation {
  SlideShowSettings?: Promise<AliyunSlideShowSettings> | AliyunSlideShowSettings;
  SlideShowWindow?: Promise<AliyunSlideShowWindow> | AliyunSlideShowWindow;
}

interface AliyunApplicationSub {
  SlideShowBegin?: () => void | Promise<void>;
  SlideShowEnd?: () => void | Promise<void>;
}

interface AliyunApplication {
  ActivePresentation?: Promise<AliyunActivePresentation> | AliyunActivePresentation;
  Sub?: AliyunApplicationSub;
}

interface AliyunFullscreenEvent {
  status?: number;
}

interface AliyunCommonOptions {
  isShowTopArea?: boolean;
  isShowHeader?: boolean;
  isBrowserViewFullscreen?: boolean;
  isIframeViewFullscreen?: boolean;
  acceptVisualViewportResizeEvent?: boolean;
}

interface AliyunWebOfficeInstance {
  setToken: (tokenInfo: { token: string; timeout?: number }) => void;
  ready: () => Promise<void>;
  destroy?: () => void;
  on?: (eventName: string, handler: (data: AliyunFullscreenEvent) => void) => Promise<void> | void;
  Application?: AliyunApplication;
}

interface AliyunWebOfficeGlobal {
  config: (options: {
    mount: HTMLElement;
    url: string;
    mode?: "normal" | "simple";
    commonOptions?: AliyunCommonOptions;
    refreshToken?: () => Promise<{ token: string; timeout: number }>;
  }) => AliyunWebOfficeInstance;
}

declare global {
  interface Window {
    aliyun?: AliyunWebOfficeGlobal;
  }
}

let sdkLoaderPromise: Promise<AliyunWebOfficeGlobal> | null = null;

function loadAliyunWebOfficeSdk(): Promise<AliyunWebOfficeGlobal> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("浏览器环境不可用"));
  }
  if (window.aliyun) {
    return Promise.resolve(window.aliyun);
  }
  if (sdkLoaderPromise) {
    return sdkLoaderPromise;
  }
  sdkLoaderPromise = new Promise<AliyunWebOfficeGlobal>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${ALIYUN_WEBOFFICE_SDK_URL}"]`,
    );
    const finish = () => {
      if (window.aliyun) {
        resolve(window.aliyun);
      } else {
        sdkLoaderPromise = null;
        reject(new Error("阿里云 WebOffice SDK 加载后未初始化"));
      }
    };
    const fail = () => {
      sdkLoaderPromise = null;
      reject(new Error("加载阿里云 WebOffice SDK 失败，请检查网络连接"));
    };
    if (existing) {
      existing.addEventListener("load", finish, { once: true });
      existing.addEventListener("error", fail, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = ALIYUN_WEBOFFICE_SDK_URL;
    script.async = true;
    script.addEventListener("load", finish, { once: true });
    script.addEventListener("error", fail, { once: true });
    document.head.appendChild(script);
  });
  return sdkLoaderPromise;
}

interface SlideView {
  name: string;
  page: number;
  count: number;
  url: string;
  simplified: boolean;
}

interface CloudSlideSession {
  id: number;
  name: string;
  format: CoursewareFormat;
  webofficeUrl: string;
  accessToken: string;
  refreshToken: string;
}

interface WebofficeApiResponse {
  enabled?: boolean;
  format?: CoursewareFormat;
  webofficeUrl?: string;
  accessToken?: string;
  refreshToken?: string;
  error?: string;
}

interface PresignApiResponse {
  enabled?: boolean;
  format?: CoursewareFormat;
  uploadUrl?: string;
  objectKey?: string;
  contentType?: string;
  error?: string;
}

interface RefreshApiResponse {
  accessToken?: string;
  refreshToken?: string;
  error?: string;
}

function createTimedSignal(outerSignal: AbortSignal, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort(outerSignal.reason);
  if (outerSignal.aborted) {
    controller.abort(outerSignal.reason);
  } else {
    outerSignal.addEventListener("abort", onOuterAbort, { once: true });
  }
  const timer = setTimeout(
    () => controller.abort(new Error("请求超时")),
    timeoutMs,
  );
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      outerSignal.removeEventListener("abort", onOuterAbort);
    },
  };
}

function uploadFileDirectToOss(
  uploadUrl: string,
  file: File,
  contentType: string,
  outerSignal: AbortSignal,
  onProgress: (percent: number) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (outerSignal.aborted) {
      reject(outerSignal.reason instanceof Error ? outerSignal.reason : new Error("已取消上传"));
      return;
    }
    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanup = () => {
      outerSignal.removeEventListener("abort", onOuterAbort);
    };
    const finishOk = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const onOuterAbort = () => {
      xhr.abort();
      finishErr(outerSignal.reason instanceof Error ? outerSignal.reason : new Error("已取消上传"));
    };

    outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    xhr.open("PUT", uploadUrl, true);
    xhr.timeout = 45_000;
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        finishOk();
      } else {
        finishErr(new Error(`直传阿里云 OSS 失败（HTTP ${xhr.status}）`));
      }
    };
    xhr.onerror = () => finishErr(new Error("直传阿里云 OSS 网络连接失败"));
    xhr.ontimeout = () => finishErr(new Error("直传阿里云 OSS 超时"));
    xhr.onabort = () => finishErr(new Error("已取消上传"));
    xhr.send(file);
  });
}

function SlideScreen({
  slide,
  busy,
  onPage,
}: {
  slide: SlideView;
  busy: boolean;
  onPage: (page: number) => void;
}) {
  return (
    <>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-stone-900">
        <Image
          src={slide.url}
          alt={slide.name + "，第 " + slide.page + " 页"}
          fill
          unoptimized
          className="object-contain"
        />
      </div>
      <nav aria-label="课件翻页" className="flex shrink-0 items-center justify-center gap-3 text-xs">
        <button
          type="button"
          aria-label="上一页"
          title="上一页（←）"
          disabled={busy || slide.page === 1}
          onClick={() => onPage(slide.page - 1)}
          className="rounded-md p-1.5 hover:bg-black/5 disabled:opacity-30"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </button>
        <label className="flex items-center gap-1.5 tabular-nums">
          <select
            aria-label="跳到指定页"
            value={slide.page}
            disabled={busy}
            onChange={(event) => onPage(Number(event.target.value))}
            className="rounded border bg-transparent px-1 py-1"
          >
            {Array.from({ length: slide.count }, (_, index) => (
              <option key={index} value={index + 1}>
                第 {index + 1} 页
              </option>
            ))}
          </select>
          <span>/ 共 {slide.count} 页</span>
        </label>
        <button
          type="button"
          aria-label="下一页"
          title="下一页（→）"
          disabled={busy || slide.page === slide.count}
          onClick={() => onPage(slide.page + 1)}
          className="rounded-md p-1.5 hover:bg-black/5 disabled:opacity-30"
        >
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
      </nav>
    </>
  );
}

function WebOfficeScreen({
  session,
  theme,
  expanded,
  onToggleExpand,
  onReplace,
  onError,
}: {
  session: CloudSlideSession;
  theme: ThemePreset;
  expanded: boolean;
  onToggleExpand: () => void;
  onReplace: () => void;
  onError: (msg: string) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<AliyunWebOfficeInstance | null>(null);
  const onErrorRef = useRef(onError);
  const onToggleExpandRef = useRef(onToggleExpand);
  const tokensRef = useRef({
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
  });
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const { webofficeUrl, accessToken, format } = session;

  useEffect(() => {
    onErrorRef.current = onError;
    onToggleExpandRef.current = onToggleExpand;
  }, [onError, onToggleExpand]);

  useEffect(() => {
    tokensRef.current = {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    };
  }, [session.accessToken, session.refreshToken]);

  const getSlideShowView = useCallback(async (): Promise<AliyunSlideShowView | undefined> => {
    const instance = instanceRef.current;
    if (!instance) return undefined;
    await instance.ready();
    const presentation = await instance.Application?.ActivePresentation;
    const slideShowWindow = await presentation?.SlideShowWindow;
    return await slideShowWindow?.View;
  }, []);

  const exitSlideShow = useCallback(async (): Promise<void> => {
    try {
      const view = await getSlideShowView();
      await view?.Exit?.();
    } catch {
      // Ignore if slideshow already exited inside iframe
    } finally {
      setPlaying(false);
    }
  }, [getSlideShowView]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    let lastWidth = -1;
    let lastHeight = -1;
    const syncIframeSize = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      const iframe = container.querySelector("iframe");
      if (!iframe) return;
      const sizeChanged = width !== lastWidth || height !== lastHeight;
      if (sizeChanged) {
        lastWidth = width;
        lastHeight = height;
        window.dispatchEvent(new Event("resize"));
      }
      iframe.style.width = "100%";
      iframe.style.height = "100%";
    };
    syncIframeSize();
    const observer = new ResizeObserver(() => {
      syncIframeSize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [expanded, ready]);

  useEffect(() => {
    if (!expanded) return;
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        if (playing) {
          void exitSlideShow();
          return;
        }
        onToggleExpandRef.current();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [expanded, playing, exitSlideShow]);

  useEffect(() => {
    let cancelled = false;
    const container = mountRef.current;
    if (!container) return;
    setReady(false);
    setPlaying(false);
    container.innerHTML = "";

    async function mountWebOffice(): Promise<void> {
      try {
        const sdk = await loadAliyunWebOfficeSdk();
        if (cancelled || !mountRef.current) return;

        const instance = sdk.config({
          mount: mountRef.current,
          url: webofficeUrl,
          mode: "simple",
          commonOptions: {
            acceptVisualViewportResizeEvent: true,
          },
          refreshToken: async () => {
            const response = await fetch("/api/courseware/weboffice/refresh", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(tokensRef.current),
            });
            const data = (await response.json()) as RefreshApiResponse;
            if (!response.ok || !data.accessToken || !data.refreshToken) {
              throw new Error(data.error || "刷新阿里云 WebOffice 凭证失败");
            }
            tokensRef.current = {
              accessToken: data.accessToken,
              refreshToken: data.refreshToken,
            };
            return {
              token: data.accessToken,
              timeout: TOKEN_REFRESH_TIMEOUT_MS,
            };
          },
        });

        const iframe = mountRef.current.querySelector("iframe");
        if (iframe) {
          iframe.setAttribute(
            "allow",
            "fullscreen; autoplay; screen-wake-lock; clipboard-read; clipboard-write",
          );
          iframe.style.width = "100%";
          iframe.style.height = "100%";
        }

        instanceRef.current = instance;
        instance.setToken({
          token: accessToken,
          timeout: TOKEN_REFRESH_TIMEOUT_MS,
        });
        void instance.on?.("fullscreenChange", (event) => {
          if (cancelled) return;
          if (event?.status === 1) setPlaying(true);
          if (event?.status === 0) setPlaying(false);
        });
        await instance.ready();
        if (cancelled) return;

        if (format === "powerpoint" && instance.Application?.Sub) {
          instance.Application.Sub.SlideShowBegin = () => {
            if (!cancelled) setPlaying(true);
          };
          instance.Application.Sub.SlideShowEnd = () => {
            if (!cancelled) setPlaying(false);
          };
        }
        setReady(true);
      } catch (cause) {
        if (!cancelled) {
          onErrorRef.current(cause instanceof Error ? cause.message : "阿里云 WebOffice 加载失败");
        }
      }
    }

    void mountWebOffice();

    return () => {
      cancelled = true;
      const prev = instanceRef.current;
      instanceRef.current = null;
      try {
        prev?.destroy?.();
      } catch {
        // Ignore SDK teardown exceptions
      }
      if (container) {
        container.innerHTML = "";
      }
    };
  }, [webofficeUrl, accessToken, format]);

  async function startSlideShow(): Promise<void> {
    const instance = instanceRef.current;
    if (!instance) return;
    try {
      await instance.ready();
      const presentation = await instance.Application?.ActivePresentation;
      const settings = await presentation?.SlideShowSettings;
      // Pass `true` so WebOffice runs the animated slideshow inside the browser
      // container rather than requesting OS fullscreen (which fails across
      // async cross-origin postMessage and leaves a black fullscreen backdrop).
      await settings?.Run?.(true);
      setPlaying(true);
      mountRef.current?.querySelector("iframe")?.focus();
    } catch (cause) {
      console.warn("[AliyunWebOffice] 启动容器内动态放映失败:", cause);
    }
  }

  async function stepSlideShow(direction: "prev" | "next"): Promise<void> {
    try {
      const view = await getSlideShowView();
      if (direction === "next") {
        await view?.GotoNextClick?.();
      } else {
        await view?.GotoPreClick?.();
      }
      mountRef.current?.querySelector("iframe")?.focus();
    } catch (cause) {
      console.warn("[AliyunWebOffice] 切换放映动画步骤失败:", cause);
    }
  }

  function renderPlayControls(compact: boolean) {
    if (format !== "powerpoint") return null;
    if (playing) {
      return (
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void stepSlideShow("prev")}
            title="上一步动画 / 上一页"
            className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md border px-2 py-1 text-xs font-medium hover:bg-black/5"
            style={{ borderColor: theme.inputBorder, color: theme.bodyText }}
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
            上一步
          </button>
          <button
            type="button"
            onClick={() => void stepSlideShow("next")}
            title="下一步动画 / 下一页"
            className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold text-white"
            style={{ background: theme.accentColor }}
          >
            下一步
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void exitSlideShow()}
            title="退出动态放映"
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1 text-xs font-medium hover:bg-black/5"
            style={{ borderColor: theme.inputBorder, color: theme.bodyText }}
          >
            <Square className="size-3" aria-hidden="true" />
            退出放映
          </button>
        </div>
      );
    }
    return (
      <button
        type="button"
        disabled={!ready}
        onClick={() => void startSlideShow()}
        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md ${compact ? "px-2 py-1" : "px-2.5 py-1"} text-xs font-semibold text-white disabled:opacity-40`}
        style={{ background: theme.accentColor }}
      >
        <Play className={compact ? "size-3" : "size-3.5"} aria-hidden="true" /> 动态放映
      </button>
    );
  }

  return (
    <>
      {expanded && (
        <div
          aria-hidden="true"
          onClick={onToggleExpand}
          className="fixed inset-0 z-[70] bg-black/70"
        />
      )}
      <div
        className={
          expanded
            ? "fixed inset-3 z-[80] flex flex-col gap-3 rounded-xl border bg-white p-4 shadow-2xl"
            : "flex min-h-0 flex-1 flex-col gap-2"
        }
      >
        {expanded && (
          <header className="flex shrink-0 items-center justify-between gap-3">
            <h3 className="min-w-0 truncate text-sm font-semibold">{session.name}</h3>
            <div className="flex shrink-0 items-center gap-2">
              {renderPlayControls(false)}
              <button
                type="button"
                onClick={onReplace}
                className="shrink-0 whitespace-nowrap text-xs font-semibold"
                style={{ color: theme.accentColor }}
              >
                更换课件
              </button>
              <button
                type="button"
                aria-label="关闭放大视图"
                title="收起放大视图（Esc）"
                onClick={onToggleExpand}
                className="shrink-0 rounded-md p-1.5 hover:bg-black/5"
              >
                <Minimize2 className="size-4" aria-hidden="true" />
              </button>
            </div>
          </header>
        )}
        <div className="relative min-h-[200px] flex-1 overflow-hidden rounded-lg border bg-stone-900">
          <div
            ref={mountRef}
            className="relative h-full w-full [&>iframe]:!block [&>iframe]:!h-full [&>iframe]:!w-full [&>iframe]:border-0"
          />
        </div>
        {!expanded && session.format === "powerpoint" && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 text-xs">
            {!playing && (
              <span style={{ color: theme.mutedText }}>支持点击分步播放 PPT 动画</span>
            )}
            <div className="ml-auto">{renderPlayControls(true)}</div>
          </div>
        )}
      </div>
    </>
  );
}

export function PresentationPanel({ theme }: { theme: ThemePreset }) {
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<{ viewer: CoursewareViewer; controller: AbortController } | null>(null);
  const opening = useRef<AbortController | null>(null);
  const imageUrl = useRef("");
  const cloudEnabledRef = useRef<boolean | null>(null);
  const sessionSeqRef = useRef(0);
  const lastFileRef = useRef<File | null>(null);

  const [cloudEnabled, setCloudEnabled] = useState(false);
  const [cloudSlide, setCloudSlide] = useState<CloudSlideSession | null>(null);
  const [cloudExpanded, setCloudExpanded] = useState(false);
  const [slide, setSlide] = useState<SlideView | null>(null);
  const [loading, setLoading] = useState("");
  const [loadingStage, setLoadingStage] = useState("");
  const [turning, setTurning] = useState(false);
  const [error, setError] = useState("");
  const [fallbackHint, setFallbackHint] = useState("");
  const busy = Boolean(loading) || turning;
  const hasCourseware = Boolean(cloudSlide || slide);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/courseware/weboffice")
      .then((res) => (res.ok ? (res.json() as Promise<WebofficeApiResponse>) : null))
      .then((data) => {
        if (cancelled) return;
        const enabled = Boolean(data?.enabled);
        cloudEnabledRef.current = enabled;
        setCloudEnabled(enabled);
      })
      .catch(() => {
        if (!cancelled) {
          cloudEnabledRef.current = false;
        }
      });

    return () => {
      cancelled = true;
      opening.current?.abort();
      active.current?.controller.abort();
      opening.current = null;
      active.current = null;
      if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    };
  }, []);

  function clearLocalSlide(): void {
    active.current?.controller.abort();
    active.current = null;
    if (imageUrl.current) {
      URL.revokeObjectURL(imageUrl.current);
      imageUrl.current = "";
    }
    setSlide(null);
  }

  function displayLocal(name: string, data: PresentationSlide): void {
    const url = URL.createObjectURL(data.image);
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = url;
    setCloudSlide(null);
    setCloudExpanded(false);
    setSlide({ name, page: data.page, count: data.count, url, simplified: data.simplified });
  }

  async function openWithLocalFallback(
    file: File,
    controller: AbortController,
    hint = "",
  ): Promise<void> {
    const viewer = await openCourseware(file, controller.signal);
    controller.signal.throwIfAborted();
    displayLocal(file.name, viewer.first);
    active.current?.controller.abort();
    active.current = { viewer, controller };
    setFallbackHint(hint);
    setTurning(false);
  }

  async function openCloudCourseware(
    file: File,
    outerSignal: AbortSignal,
  ): Promise<"opened" | "disabled" | "fallback"> {
    try {
      setLoadingStage(`正在准备上传「${file.name}」…`);
      const presignTimed = createTimedSignal(outerSignal, 10_000);
      let presignRes: Response;
      try {
        presignRes = await fetch("/api/courseware/weboffice/presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName: file.name, fileSize: file.size }),
          signal: presignTimed.signal,
        });
      } finally {
        presignTimed.cleanup();
      }
      outerSignal.throwIfAborted();

      if (presignRes.status === 503) {
        cloudEnabledRef.current = false;
        setCloudEnabled(false);
        return "disabled";
      }

      const presign = (await presignRes.json().catch(() => ({}))) as PresignApiResponse;
      if (!presignRes.ok || !presign.uploadUrl || !presign.objectKey || !presign.contentType) {
        console.warn("[AliyunWebOffice] 获取直传签名失败，回退本地预览:", presign.error);
        return "fallback";
      }

      setLoadingStage(`正在上传「${file.name}」（0%）…`);
      await uploadFileDirectToOss(
        presign.uploadUrl,
        file,
        presign.contentType,
        outerSignal,
        (percent) => {
          if (!outerSignal.aborted) {
            setLoadingStage(`正在上传「${file.name}」（${percent}%）…`);
          }
        },
      );
      outerSignal.throwIfAborted();

      setLoadingStage(`正在初始化「${file.name}」动态预览…`);
      const tokenTimed = createTimedSignal(outerSignal, 15_000);
      let tokenRes: Response;
      try {
        tokenRes = await fetch("/api/courseware/weboffice/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ objectKey: presign.objectKey, fileName: file.name }),
          signal: tokenTimed.signal,
        });
      } finally {
        tokenTimed.cleanup();
      }
      outerSignal.throwIfAborted();

      const data = (await tokenRes.json().catch(() => ({}))) as WebofficeApiResponse;
      if (tokenRes.ok && data.webofficeUrl && data.accessToken && data.refreshToken && data.format) {
        clearLocalSlide();
        setCloudSlide({
          id: ++sessionSeqRef.current,
          name: file.name,
          format: data.format,
          webofficeUrl: data.webofficeUrl,
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        });
        setTurning(false);
        return "opened";
      }

      console.warn("[AliyunWebOffice] 获取动态预览凭证失败，回退本地预览:", data.error);
      return "fallback";
    } catch (cause) {
      if (outerSignal.aborted) throw cause;
      console.warn("[AliyunWebOffice] 云端直传或初始化失败，自动切换本地预览:", cause);
      return "fallback";
    }
  }

  async function upload(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    try {
      checkPresentationFile(file);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法打开课件，请重新选择。");
      return;
    }

    lastFileRef.current = file;
    opening.current?.abort();
    const controller = new AbortController();
    opening.current = controller;
    setLoading(file.name);
    setLoadingStage(`正在打开「${file.name}」…`);
    setError("");
    setFallbackHint("");

    try {
      let useCloud = cloudEnabledRef.current;
      if (useCloud === null) {
        const capTimed = createTimedSignal(controller.signal, 8_000);
        try {
          const capRes = await fetch("/api/courseware/weboffice", {
            signal: capTimed.signal,
          }).catch(() => null);
          const capJson = capRes?.ok ? ((await capRes.json()) as WebofficeApiResponse) : null;
          useCloud = Boolean(capJson?.enabled);
          cloudEnabledRef.current = useCloud;
          setCloudEnabled(useCloud);
        } finally {
          capTimed.cleanup();
        }
      }

      let fallbackMessage = "";
      if (useCloud) {
        const cloudResult = await openCloudCourseware(file, controller.signal);
        if (cloudResult === "opened") return;
        if (cloudResult === "fallback") {
          fallbackMessage = "云端动态预览连接较慢或暂不可用，已自动切换为本地预览。";
        }
      }

      controller.signal.throwIfAborted();
      setLoadingStage(`正在本地解析「${file.name}」…`);
      const localController = new AbortController();
      const onOuterAbort = () => localController.abort(controller.signal.reason);
      controller.signal.addEventListener("abort", onOuterAbort, { once: true });
      const localTimer = setTimeout(
        () => localController.abort(new Error("课件打开超时，请拆分课件后重试。")),
        60_000,
      );
      try {
        await openWithLocalFallback(file, localController, fallbackMessage);
      } finally {
        clearTimeout(localTimer);
        controller.signal.removeEventListener("abort", onOuterAbort);
      }
    } catch (cause) {
      controller.abort();
      if (opening.current === controller) {
        setError(cause instanceof Error ? cause.message : "无法打开课件，请重新选择。");
      }
    } finally {
      if (opening.current === controller) {
        opening.current = null;
        setLoading("");
        setLoadingStage("");
      }
    }
  }

  async function handleCloudRuntimeError(message: string): Promise<void> {
    const file = lastFileRef.current;
    if (!file) {
      setError(message);
      return;
    }
    const controller = new AbortController();
    opening.current?.abort();
    opening.current = controller;
    setLoading(file.name);
    try {
      await openWithLocalFallback(
        file,
        controller,
        "云端预览连接中断，已自动切换为本地预览。",
      );
      setError("");
    } catch {
      setError(message);
    } finally {
      if (opening.current === controller) {
        opening.current = null;
        setLoading("");
      }
    }
  }

  async function changePage(page: number): Promise<void> {
    const current = active.current;
    if (!slide || busy || page === slide.page || page < 1 || page > slide.count || !current) return;
    setTurning(true);
    try {
      const data = await current.viewer.show(page);
      if (current === active.current) {
        displayLocal(slide.name, data);
        setError("");
      }
    } catch {
      if (current === active.current) setError("本页未能显示，请重试或更换课件。");
    } finally {
      if (current === active.current) setTurning(false);
    }
  }

  function keyboard(event: KeyboardEvent<HTMLElement>): void {
    if (
      cloudSlide ||
      !slide ||
      event.target instanceof HTMLSelectElement ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey
    ) {
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    void changePage(slide.page + (event.key === "ArrowLeft" ? -1 : 1));
  }

  function handleExpand(): void {
    if (cloudSlide) {
      setCloudExpanded(true);
    } else {
      dialog.current?.showModal();
    }
  }

  const activeName = cloudSlide?.name ?? slide?.name ?? "";
  const notice =
    error ||
    (loading
      ? loadingStage || "正在打开「" + loading + "」…"
      : fallbackHint ||
        (slide?.simplified
          ? "第 " +
            slide.page +
            " 页有对象未能完整预览。需要保留原版式时，可将原课件导出为 PDF 后更换。"
          : ""));

  return (
    <section
      aria-label="试讲课件"
      onKeyDown={keyboard}
      className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto p-3"
    >
      <input
        ref={input}
        type="file"
        accept={PRESENTATION_ACCEPT}
        aria-label="选择试讲课件"
        className="hidden"
        onChange={(e) => void upload(e)}
      />
      <header className="flex shrink-0 items-center gap-2">
        <span className="h-4 w-1 rounded-full" style={{ background: theme.accentColor }} />
        <h3 className="text-sm font-bold" style={{ color: theme.titleColor }}>
          试讲课件
        </h3>
        {hasCourseware && (
          <>
            <button
              type="button"
              onClick={() => input.current?.click()}
              className="ml-auto text-xs font-semibold"
              style={{ color: theme.accentColor }}
            >
              更换课件
            </button>
            <button
              type="button"
              aria-label="放大课件"
              title="放大课件"
              onClick={handleExpand}
              className="rounded-md p-1.5 hover:bg-black/5"
            >
              <Expand className="size-4" aria-hidden="true" />
            </button>
          </>
        )}
      </header>
      {cloudSlide ? (
        <>
          <p className="truncate text-xs" title={activeName} style={{ color: theme.mutedText }}>
            {activeName}
          </p>
          <WebOfficeScreen
            key={cloudSlide.id}
            session={cloudSlide}
            theme={theme}
            expanded={cloudExpanded}
            onToggleExpand={() => setCloudExpanded((prev) => !prev)}
            onReplace={() => input.current?.click()}
            onError={(msg) => void handleCloudRuntimeError(msg)}
          />
        </>
      ) : slide ? (
        <>
          <p className="truncate text-xs" title={slide.name} style={{ color: theme.mutedText }}>
            {slide.name}
          </p>
          <SlideScreen slide={slide} busy={busy} onPage={(p) => void changePage(p)} />
          <dialog
            ref={dialog}
            aria-label="课件放映"
            className="m-auto h-[90dvh] w-[96vw] max-w-none flex-col gap-3 rounded-xl border bg-white p-4 shadow-xl open:flex backdrop:bg-black/70"
          >
            <header className="flex items-center justify-between gap-3">
              <h3 className="truncate text-sm font-semibold">{slide.name}</h3>
              <button
                type="button"
                aria-label="关闭放大视图"
                onClick={() => dialog.current?.close()}
                className="rounded-md p-2 hover:bg-black/5"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </header>
            <SlideScreen slide={slide} busy={busy} onPage={(p) => void changePage(p)} />
            {notice && (
              <p role="status" className="text-xs">
                {notice}
              </p>
            )}
          </dialog>
        </>
      ) : (
        <div
          className="math-grid flex min-h-24 flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-3 py-2 text-center"
          style={{ borderColor: theme.inputBorder, color: theme.mutedText }}
        >
          <Presentation className="size-6" aria-hidden="true" />
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-white"
            style={{ background: theme.accentColor }}
          >
            <Upload className="size-4" aria-hidden="true" /> 上传试讲课件
          </button>
          <p className="text-[11px]">
            PowerPoint、Word、PDF · 最大 {PRESENTATION_MAX_MB} MB
            <br />
            {cloudEnabled ? "阿里云动态预览 · 支持 PPT 动画与原版公式" : "仅在本机展示，不上传服务器。"}
          </p>
        </div>
      )}
      {notice && (
        <p
          role={error ? "alert" : "status"}
          className="shrink-0 break-words text-xs"
          style={{ color: error ? "#b42318" : theme.mutedText }}
        >
          {notice}
        </p>
      )}
    </section>
  );
}
