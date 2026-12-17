export const PRESENTATION_ACCEPT = ".ppt,.pptx,.doc,.docx,.pdf";
export const PRESENTATION_MAX_MB = 30;
export const PRESENTATION_MAX_BYTES = PRESENTATION_MAX_MB * 1024 * 1024;
export const PRESENTATION_MAX_PAGES = 200;

export type CoursewareFormat = "powerpoint" | "word" | "pdf";

export function checkPresentationFile(file: Pick<File, "name" | "size">): CoursewareFormat {
  const extension = file.name.match(/\.([^.]+)$/u)?.[1].toLowerCase();
  const format = extension === "ppt" || extension === "pptx" ? "powerpoint"
    : extension === "doc" || extension === "docx" ? "word" : extension === "pdf" ? "pdf" : null;
  if (!format) throw new Error("请选择 PowerPoint、Word 或 PDF 课件。");
  if (!file.size) throw new Error("这个课件是空文件，请重新选择。");
  if (file.size > PRESENTATION_MAX_BYTES) throw new Error("课件超过 30 MB，请压缩图片或拆分课件后重试。");
  return format;
}

export type PresentationRequest = { type: "open"; file: File } | { type: "show"; page: number };

export interface PresentationSlide {
  type: "slide";
  page: number;
  count: number;
  image: Blob;
  simplified: boolean;
}

export type PresentationReply = PresentationSlide | { type: "error"; message: string };
