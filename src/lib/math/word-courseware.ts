import { detectDocumentFormat, loadDocument } from "ooxml-core/docx/load";
import { exportDocxPdf } from "ooxml-core/docx/pdf-export";
import { checkPresentationFile, PRESENTATION_MAX_BYTES, PRESENTATION_MAX_PAGES } from "@/lib/math/classroom-presentation";

export type WordPreviewReply =
  | { type: "pdf"; bytes: Uint8Array<ArrayBuffer>; simplifiedPages: number[] }
  | { type: "error"; message: string };

export async function wordPreviewPdf(file: File, chineseFont: Uint8Array): Promise<Extract<WordPreviewReply, { type: "pdf" }>> {
  if (checkPresentationFile(file) !== "word") throw new Error("请选择 Word 课件。");
  const bytes = await file.arrayBuffer();
  let parsed: Awaited<ReturnType<typeof loadDocument>>;
  try {
    const format = detectDocumentFormat(bytes);
    if (format === "encrypted") throw new Error("encrypted");
    if (format !== "doc" && format !== "docx") throw new Error("invalid format");
    parsed = await loadDocument(bytes, {
      limits: { maxInputBytes: PRESENTATION_MAX_BYTES, maxTotalBytes: 128 * 1024 * 1024, maxParts: 5000, maxPartBytes: 48 * 1024 * 1024 },
    });
  } catch (error) {
    if (error instanceof Error && /encrypt|password/iu.test(error.message)) throw new Error("此 Word 文件受密码保护，请解除密码后重试。");
    throw new Error("无法读取 Word 文件，请检查格式或重新另存为 DOCX 后上传。");
  }
  const { bytes: pdf, report } = await exportDocxPdf(parsed.model, {
    fonts: [{ family: "Droid Sans Fallback", data: chineseFont }],
    pages: { from: 1, to: PRESENTATION_MAX_PAGES + 1 },
    media: parsed.media, markup: "none", bookmarks: "none", documentProperties: false,
  });
  if (report.pages > PRESENTATION_MAX_PAGES) throw new Error("课件超过 200 页，请拆分后重试。");
  const simplifiedPages = report.missingCharacters.length
    ? Array.from({ length: report.pages }, (_, index) => index + 1)
    : [...new Set(report.omitted.flatMap((item) => item.pages))];
  return { type: "pdf", bytes: pdf, simplifiedPages };
}
