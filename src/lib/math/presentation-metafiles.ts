import { convertMetafileToSvg, getMetafileInfo, type MetafileInfo } from "emf-converter";
import type { PptxElement, PptxHandler, PptxSlide } from "ooxml-core/pptx";
import { base64ToBytes, bytesToBase64 } from "ooxml-core/pptx/converter";
import { symbolFontBytes } from "ooxml-core/text";
import { buildXml, parseXml } from "ooxml-core/xml";

/** The Foxit Symbol outlines distributed with PDF.js, packaged as a web font. */
const SYMBOL_FONT_URL = "/classroom-fonts/CoursewareSymbol.woff";
const SVG_DATA_URL = "data:image/svg+xml;base64,";
const MT_EXTRA_DOTS: Record<string, string> = { K: "…", L: "⋯", M: "⋮", N: "⋰", O: "⋱" };
const META_ESCAPE = 0x0626;
const MFCOMMENT = 15;
const WMFC_MAGIC = 0x43464d57;
const PLACEABLE_WMF_MAGIC = 0x9ac6cdd7;
const EMF_SIGNATURE = 0x464d4520;
const gbkDecoder = new TextDecoder("gbk", { fatal: true });

async function loadSymbolFont(): Promise<string> {
  const response = await fetch(SYMBOL_FONT_URL);
  if (!response.ok) throw new Error("课件符号字体加载失败。");
  return "data:font/woff;base64," + bytesToBase64(new Uint8Array(await response.arrayBuffer()));
}

/** Decode 8-bit GBK LOGFONT face names that were widened to Latin-1 (e.g. "ËÎÌå" -> "宋体"). */
function normalizeMetafileFontFamily(raw: string): string {
  const trimmed = raw.replace(/["']/gu, "").trim();
  if (!trimmed) return trimmed;
  if (/^[\u0020-\u00ff]+$/u.test(trimmed) && /[\u0080-\u00ff]{2}/u.test(trimmed)) {
    try {
      const bytes = Uint8Array.from(trimmed, (char) => char.charCodeAt(0));
      const decoded = gbkDecoder.decode(bytes).replace(/\0+$/u, "").replace(/^@/u, "").trim();
      if (/[\u4e00-\u9fff]/u.test(decoded)) return decoded;
    } catch {
      // Keep original Latin-1 string if not valid GBK.
    }
  }
  return trimmed.startsWith("@") && /[\u4e00-\u9fff]/u.test(trimmed) ? trimmed.slice(1) : trimmed;
}

/** Extract an embedded spool EMF from WMF META_ESCAPE / MFCOMMENT ("WMFC") records when present. */
function extractEmbeddedEmfFromWmf(bytes: ArrayBuffer): ArrayBuffer | undefined {
  const view = new DataView(bytes);
  if (view.byteLength >= 88 && view.getUint32(0, true) === 1 && view.getUint32(40, true) === EMF_SIGNATURE) {
    return undefined;
  }
  const placeable = view.byteLength >= 22 && view.getUint32(0, true) === PLACEABLE_WMF_MAGIC ? 22 : 0;
  if (placeable + 18 > view.byteLength) return undefined;
  const headerWords = view.getUint16(placeable + 2, true);
  let pos = placeable + headerWords * 2;
  if (headerWords < 9 || pos > view.byteLength) return undefined;
  let assembledBuffer: ArrayBuffer | null = null;
  let assembled: Uint8Array | null = null;
  let offset = 0;
  let expectedBytes = 0;
  let expectedRecords = 0;
  let seenRecords = 0;
  for (let steps = 0; pos + 6 <= view.byteLength && steps < 1_000_000; steps++) {
    const recordBytes = view.getUint32(pos, true) * 2;
    const fn = view.getUint16(pos + 4, true);
    if (recordBytes < 6 || pos + recordBytes > view.byteLength || fn === 0) break;
    if (fn === META_ESCAPE && recordBytes >= 44) {
      const params = pos + 6;
      const escapeId = view.getUint16(params, true);
      const byteCount = view.getUint16(params + 2, true);
      const data = params + 4;
      if (
        escapeId === MFCOMMENT && byteCount >= 34
        && view.getUint32(data, true) === WMFC_MAGIC && view.getUint32(data + 4, true) === 1
      ) {
        const recordCount = view.getUint32(data + 18, true);
        const chunkBytes = view.getUint32(data + 22, true);
        const remainingBytes = view.getUint32(data + 26, true);
        const totalBytes = view.getUint32(data + 30, true);
        const chunkStart = data + 34;
        if (chunkBytes > byteCount - 34 || chunkStart + chunkBytes > pos + recordBytes) return undefined;
        if (!assembled) {
          if (totalBytes === 0 || totalBytes > 64 * 1024 * 1024) return undefined;
          assembledBuffer = new ArrayBuffer(totalBytes);
          assembled = new Uint8Array(assembledBuffer);
          expectedBytes = totalBytes;
          expectedRecords = recordCount;
        }
        if (totalBytes !== expectedBytes || offset + chunkBytes > expectedBytes || remainingBytes !== expectedBytes - offset - chunkBytes) {
          return undefined;
        }
        assembled.set(new Uint8Array(bytes, chunkStart, chunkBytes), offset);
        offset += chunkBytes;
        seenRecords++;
      }
    }
    pos += recordBytes;
  }
  if (!assembledBuffer || offset !== expectedBytes || seenRecords !== expectedRecords || expectedBytes < 88) {
    return undefined;
  }
  const emfView = new DataView(assembledBuffer);
  return emfView.getUint32(0, true) === 1 ? assembledBuffer : undefined;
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
    const rawFamily = node.getAttribute("font-family");
    const normalizedFamily = rawFamily ? normalizeMetafileFontFamily(rawFamily) : undefined;
    if (normalizedFamily && normalizedFamily !== rawFamily?.replace(/["']/gu, "").trim()) {
      node.setAttribute("font-family", normalizedFamily);
    }
    const family = normalizedFamily?.toLowerCase();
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

async function formulaPreview(bytes: ArrayBuffer, useFrame: boolean, isEmf: boolean, font: () => Promise<string>) {
  // Fit both axes together before the converter clamps oversized logical WMF coordinates.
  const markup = await convertMetafileToSvg(bytes, { maxWidth: 8192, maxHeight: 8192 });
  if (!markup) return undefined;
  const emfBytes = useFrame ? (isEmf ? bytes : extractEmbeddedEmfFromWmf(bytes)) : undefined;
  const info = emfBytes ? await getMetafileInfo(emfBytes, { maxRecords: 1 }) : undefined;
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
    const isEmf = /\.emf$/iu.test(path);
    // Binary PPT picture records may be equation previews too. Their EMF frame
    // is the whole picture, even if only a narrow part of it contains glyphs.
    const useFrame = element.type === "ole" || (legacyPpt && isEmf);
    const key = useFrame ? "frame:" + path : path;
    if (!previews.has(key)) {
      const bytes = await handler.getMediaArrayBuffer(path);
      const preview = bytes && await formulaPreview(bytes, useFrame, isEmf, symbolFont).catch(() => undefined);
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
