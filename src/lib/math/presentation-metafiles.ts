import { convertMetafileToSvg, getMetafileInfo, type MetafileInfo } from "emf-converter";
import type { PptxElement, PptxHandler, PptxSlide } from "ooxml-core/pptx";
import { base64ToBytes, bytesToBase64 } from "ooxml-core/pptx/converter";
import { symbolFontBytes } from "ooxml-core/text";
import { buildXml, parseXml } from "ooxml-core/xml";

/** The Foxit Symbol outlines distributed with PDF.js, packaged as a web font. */
const SYMBOL_FONT_URL = "/classroom-fonts/CoursewareSymbol.woff";
const SVG_DATA_URL = "data:image/svg+xml;base64,";
const MT_EXTRA_DOTS: Record<string, string> = { K: "…", L: "⋯", M: "⋮", N: "⋰", O: "⋱" };

async function loadSymbolFont(): Promise<string> {
  const response = await fetch(SYMBOL_FONT_URL);
  if (!response.ok) throw new Error("课件符号字体加载失败。");
  return "data:font/woff;base64," + bytesToBase64(new Uint8Array(await response.arrayBuffer()));
}

/** Retain the physical frame and origin, including the area where the EMF drew no ink. */
function restoreObjectFrame(svg: Element, info: MetafileInfo): void {
  const { bounds, frame, device, deviceMm } = info;
  if (info.format === "wmf" || !frame || !device || !deviceMm) return;
  const pixelsX = device.width / (100 * deviceMm.width);
  const pixelsY = device.height / (100 * deviceMm.height);
  const scaleX = Number(svg.getAttribute("width")) / (bounds.right - bounds.left + 1);
  const scaleY = Number(svg.getAttribute("height")) / (bounds.bottom - bounds.top + 1);
  const left = (frame.left * pixelsX - bounds.left) * scaleX;
  const top = (frame.top * pixelsY - bounds.top) * scaleY;
  const width = (frame.right - frame.left) * pixelsX * scaleX;
  const height = (frame.bottom - frame.top) * pixelsY * scaleY;
  if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return;
  svg.setAttribute("viewBox", [left, top, width, height].join(" "));
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
}

/** Every nested metafile image is a separate SVG document with its own font scope. */
export async function prepareMetafileSvg(
  markup: string, symbolFont: () => Promise<string>, objectFrame?: MetafileInfo | null,
): Promise<string> {
  const doc = parseXml(markup);
  const svg = doc.documentElement;
  if (objectFrame) restoreObjectFrame(svg, objectFrame);
  let usesSymbol = false;
  for (const node of Array.from(svg.getElementsByTagName("text"))) {
    const family = node.getAttribute("font-family")?.replace(/["']/gu, "").toLowerCase();
    const text = node.textContent;
    if (!text) continue;
    if (family === "symbol") {
      node.textContent = symbolFontBytes("Symbol", text) ?? text;
      node.setAttribute("font-family", "CoursewareSymbol");
      usesSymbol = true;
    } else if (family === "mt extra") {
      const dots = Array.from(text, (char) => MT_EXTRA_DOTS[String.fromCharCode(char.charCodeAt(0) & 0xff)]);
      if (dots.every(Boolean)) {
        node.textContent = dots.join("");
        node.setAttribute("font-family", '"Cambria Math", "STIXGeneral", serif');
      }
    }
  }
  if (usesSymbol) {
    const style = doc.createElementNS(svg.namespaceURI, "style");
    style.textContent = "@font-face{font-family:CoursewareSymbol;src:url(" + await symbolFont() + ") format('woff')}";
    svg.insertBefore(style, svg.firstChild);
  }
  for (const image of Array.from(svg.getElementsByTagName("image"))) {
    const href = image.getAttribute("href");
    if (!href?.startsWith(SVG_DATA_URL)) continue;
    const nested = new TextDecoder().decode(base64ToBytes(href.slice(SVG_DATA_URL.length)));
    image.setAttribute("href", await prepareMetafileSvg(nested, symbolFont));
  }
  return SVG_DATA_URL + bytesToBase64(new TextEncoder().encode(buildXml(doc)));
}

async function formulaPreview(bytes: ArrayBuffer, useFrame: boolean, font: () => Promise<string>) {
  // Fit both axes together before the converter clamps oversized logical WMF coordinates.
  const markup = await convertMetafileToSvg(bytes, { maxWidth: 8192, maxHeight: 8192 });
  if (!markup) return undefined;
  const info = useFrame ? await getMetafileInfo(bytes, { maxRecords: 1 }) : undefined;
  return prepareMetafileSvg(markup, font, info);
}

export async function preparePresentationMetafiles(
  handler: PptxHandler, slides: PptxSlide[], readSymbolFont = loadSymbolFont, legacyPpt = false,
): Promise<Set<PptxSlide>> {
  const simplifiedSlides = new Set<PptxSlide>();
  const previews = new Map<string, string | undefined>();
  let font: Promise<string> | undefined;
  const symbolFont = () => font ??= readSymbolFont();
  async function visit(element: PptxElement, slide: PptxSlide): Promise<void> {
    if (element.hidden) return;
    if (element.type === "group") {
      for (const child of element.children) await visit(child, slide);
      return;
    }
    if (element.type !== "ole" && element.type !== "picture" && element.type !== "image") return;
    const path = element.type === "ole" ? element.previewImagePath : element.imagePath;
    if (!path || !/\.(?:wmf|emf)$/iu.test(path)) return;
    // Binary PPT picture records may be equation previews too. Their EMF frame
    // is the whole picture, even if only a narrow part of it contains glyphs.
    const useFrame = /\.emf$/iu.test(path) && (legacyPpt || element.type === "ole");
    const key = useFrame ? "frame:" + path : path;
    if (!previews.has(key)) {
      const bytes = await handler.getMediaArrayBuffer(path);
      const preview = bytes && await formulaPreview(bytes, useFrame, symbolFont).catch(() => undefined);
      previews.set(key, preview);
    }
    const preview = previews.get(key);
    if (!preview) {
      // Keep the loader's fallback, but report when we could not verify the object's appearance.
      simplifiedSlides.add(slide);
      return;
    }
    if (element.type === "ole") element.previewImageData = preview;
    else element.imageData = preview;
  }
  for (const slide of slides) {
    for (const element of slide.elements) await visit(element, slide);
  }
  return simplifiedSlides;
}
