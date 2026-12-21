import { getPptxLoadLimitViolation, PptxHandler, type PptxData } from "ooxml-core/pptx";
import { ZipLimitError } from "ooxml-core/opc";
import { checkPresentationFile, PRESENTATION_MAX_BYTES, PRESENTATION_MAX_PAGES, type PresentationSlide } from "@/lib/math/classroom-presentation";
import { resolvePresentationFrames } from "@/lib/math/presentation-compatibility";
import { renderSlideSvg } from "@/lib/math/presentation-equations";
import { preparePresentationMetafiles } from "@/lib/math/presentation-metafiles";

const LIMITS = { maxInputBytes: PRESENTATION_MAX_BYTES, maxUncompressedBytes: 128 * 1024 * 1024, maxEntries: 8000, maxSlides: PRESENTATION_MAX_PAGES, maxShapes: 30000 };

export async function openPresentation(file: File, readSymbolFont?: () => Promise<string>): Promise<(page: number) => PresentationSlide> {
  if (checkPresentationFile(file) !== "powerpoint") throw new Error("请选择 PowerPoint 课件。");
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const isPackage = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
  const isOfficeBinary = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((value, index) => bytes[index] === value);
  if (!isPackage && !isOfficeBinary) throw new Error("文件内容不是 PowerPoint 课件，请用 PowerPoint 重新另存后上传。");

  let deck: PptxData;
  const handler = new PptxHandler();
  try {
    const source = isPackage ? await resolvePresentationFrames(buffer, {
      maxInputBytes: LIMITS.maxInputBytes, maxEntries: LIMITS.maxEntries, maxTotalBytes: LIMITS.maxUncompressedBytes,
    }) : buffer;
    deck = await handler.load(source, { limits: LIMITS, allowExternalImages: false, eagerDecodeImages: true, preferDataUrls: true });
  } catch (error) {
    if (getPptxLoadLimitViolation(error) || error instanceof ZipLimitError) throw new Error("课件页数或内容过多，请拆分为较小的课件后重试。");
    throw new Error("无法打开课件，请检查文件是否损坏或加密，或用 PowerPoint 重新另存后上传。");
  }
  if (deck.slides.length > LIMITS.maxSlides) throw new Error("课件超过 200 页，请拆分后重试。");
  const slides = deck.slides.filter((slide) => !slide.hidden);
  if (!slides.length) throw new Error("课件中没有可放映的幻灯片，请确认页面没有全部隐藏。");
  const simplifiedSlides = await preparePresentationMetafiles(handler, slides, readSymbolFont, isOfficeBinary);
  return (page) => {
    if (!Number.isInteger(page) || page < 1 || page > slides.length) throw new Error("这页幻灯片不存在。");
    const slide = slides[page - 1];
    const { svg, simplified } = renderSlideSvg(slide, deck.width, deck.height);
    return { type: "slide", page, count: slides.length, image: new Blob([svg], { type: "image/svg+xml" }), simplified: simplified || simplifiedSlides.has(slide) };
  };
}
