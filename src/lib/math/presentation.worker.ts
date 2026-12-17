import type { PresentationReply, PresentationRequest } from "@/lib/math/classroom-presentation";
import { openPresentation } from "@/lib/math/render-presentation";

let showSlide: Awaited<ReturnType<typeof openPresentation>> | undefined;

self.onmessage = async ({ data }: MessageEvent<PresentationRequest>) => {
  let reply: PresentationReply;
  try {
    if (data.type === "open") showSlide = await openPresentation(data.file);
    if (!showSlide) throw new Error("请先上传课件。");
    reply = showSlide(data.type === "open" ? 1 : data.page);
  } catch (error) {
    reply = { type: "error", message: error instanceof Error ? error.message : "无法显示这页幻灯片，请重新上传。" };
  }
  self.postMessage(reply);
};
