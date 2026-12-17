import { wordPreviewPdf, type WordPreviewReply } from "@/lib/math/word-courseware";

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const response = await fetch("/classroom-fonts/DroidSansFallback.ttf");
    if (!response.ok) throw new Error("中文预览字体加载失败，请刷新后重试。");
    const reply = await wordPreviewPdf(file, new Uint8Array(await response.arrayBuffer()));
    self.postMessage(reply, { transfer: [reply.bytes.buffer] });
  } catch (cause) {
    self.postMessage({ type: "error", message: cause instanceof Error ? cause.message : "无法预览这个 Word 文件。" } satisfies WordPreviewReply);
  }
};
