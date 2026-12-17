import {
  checkPresentationFile, PRESENTATION_MAX_PAGES, type PresentationReply, type PresentationRequest, type PresentationSlide,
} from "@/lib/math/classroom-presentation";
import type { WordPreviewReply } from "@/lib/math/word-courseware";

export interface CoursewareViewer {
  first: PresentationSlide;
  show: (page: number) => Promise<PresentationSlide>;
}

function workerReply<Reply>(worker: Worker, request: File | PresentationRequest, signal: AbortSignal): Promise<Reply> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener("message", received);
      worker.removeEventListener("error", failed);
      signal.removeEventListener("abort", aborted);
    };
    const received = (event: MessageEvent<Reply>) => { cleanup(); resolve(event.data); };
    const failed = () => { cleanup(); reject(new Error("课件预览未能启动，请刷新后重试。")); };
    const aborted = () => { cleanup(); reject(signal.reason); };
    worker.addEventListener("message", received);
    worker.addEventListener("error", failed);
    signal.addEventListener("abort", aborted, { once: true });
    try { worker.postMessage(request); } catch (error) { cleanup(); reject(error); }
  });
}

async function openPowerPoint(file: File, signal: AbortSignal): Promise<CoursewareViewer> {
  const worker = new Worker("/classroom-presentation.worker.js", { type: "module" });
  signal.addEventListener("abort", () => worker.terminate(), { once: true });
  const request = async (message: PresentationRequest) => {
    const result = await workerReply<PresentationReply>(worker, message, signal);
    if (result.type === "error") throw new Error(result.message);
    return result;
  };
  return { first: await request({ type: "open", file }), show: (page) => request({ type: "show", page }) };
}

async function openPdf(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal, simplifiedPages: number[] = []): Promise<CoursewareViewer> {
  if (!new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-")) {
    throw new Error("文件内容不是 PDF，请检查格式后重新上传。");
  }
  const pdfjs = await import("pdfjs-dist");
  signal.throwIfAborted();
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({
    data: bytes, cMapUrl: location.origin + "/pdf-cmaps/", cMapPacked: true,
    standardFontDataUrl: location.origin + "/pdf-assets/standard_fonts/", wasmUrl: location.origin + "/pdf-assets/wasm/",
    iccUrl: location.origin + "/pdf-assets/iccs/", enableXfa: false, maxImageSize: 64 * 1024 * 1024,
  });
  signal.addEventListener("abort", () => { void task.destroy().catch(() => undefined); }, { once: true });
  const documentPdf = await task.promise.catch((cause: unknown) => {
    signal.throwIfAborted();
    throw new Error(cause instanceof Error && cause.name === "PasswordException"
      ? "此 PDF 受密码保护，请解除密码后重试。" : "无法读取这个 PDF，请确认文件完整后重试。");
  });
  const count = documentPdf.numPages;
  if (!count || count > PRESENTATION_MAX_PAGES) throw new Error("课件没有页面或超过 200 页，请检查或拆分后重试。");
  const show = async (page: number): Promise<PresentationSlide> => {
    signal.throwIfAborted();
    const sheet = await documentPdf.getPage(page);
    const canvas = document.createElement("canvas");
    try {
      const original = sheet.getViewport({ scale: 1 });
      const viewport = sheet.getViewport({ scale: Math.min(3, 2048 / Math.max(original.width, original.height)) });
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      await sheet.render({ canvas, viewport, background: "#fff" }).promise;
      const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error("本页预览失败，请重试。")), "image/png",
      ));
      signal.throwIfAborted();
      return { type: "slide", page, count, image, simplified: simplifiedPages.includes(page) };
    } finally {
      sheet.cleanup();
      canvas.width = canvas.height = 0;
    }
  };
  return { first: await show(1), show };
}

export async function openCourseware(file: File, signal: AbortSignal): Promise<CoursewareViewer> {
  signal.throwIfAborted();
  const format = checkPresentationFile(file);
  if (format === "powerpoint") return openPowerPoint(file, signal);
  if (format === "pdf") return openPdf(new Uint8Array(await file.arrayBuffer()), signal);
  const converter = new Worker("/classroom-word-presentation.worker.js", { type: "module" });
  let result: WordPreviewReply;
  try {
    result = await workerReply<WordPreviewReply>(converter, file, signal);
  } finally {
    converter.terminate();
  }
  if (result.type === "error") throw new Error(result.message);
  return openPdf(result.bytes, signal, result.simplifiedPages);
}
