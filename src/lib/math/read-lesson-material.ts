import { MATERIAL_CHAR_LIMIT, materialExtension } from "@/lib/math/lesson-materials";

class MaterialReadError extends Error {}

function parseXml(bytes: Uint8Array): Document {
  const source = decodeText(bytes);
  const document = new DOMParser().parseFromString(source, "application/xml");
  if (document.getElementsByTagNameNS("*", "parsererror").length) throw new Error("Invalid Office XML");
  return document;
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
  }
}

function officeMath(element: Element): string {
  const children = Array.from(element.children);
  const part = (name: string) => {
    const child = children.find((item) => item.localName === name);
    return child ? officeMath(child) : "";
  };
  switch (element.localName) {
    case "t": return element.textContent ?? "";
    case "f": return `\\frac{${part("num")}}{${part("den")}}`;
    case "sSup": return `{${part("e")}}^{${part("sup")}}`;
    case "sSub": return `{${part("e")}}_{${part("sub")}}`;
    case "sSubSup": return `{${part("e")}}_{${part("sub")}}^{${part("sup")}}`;
    case "rad": {
      const degree = part("deg");
      return `\\sqrt${degree ? `[${degree}]` : ""}{${part("e")}}`;
    }
    default: return children.map(officeMath).join("");
  }
}

function officeParagraphs(bytes: Uint8Array): string {
  const document = parseXml(bytes);
  for (const formula of Array.from(document.getElementsByTagNameNS("*", "oMath"))) {
    const token = document.createElement("t");
    token.textContent = `\\(${officeMath(formula)}\\)`;
    formula.replaceWith(token);
  }
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT);
  const parts: string[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const element = node as Element;
    switch (element.localName) {
      case "p": case "br": case "cr": parts.push("\n"); break;
      case "tab": parts.push("\t"); break;
      case "t": parts.push(element.textContent ?? ""); break;
    }
  }
  return parts.join("").trim();
}

function orderedSlides(parts: Record<string, Uint8Array>): string[] {
  const presentation = parts["ppt/presentation.xml"];
  const relationships = parts["ppt/_rels/presentation.xml.rels"];
  if (!presentation || !relationships) throw new Error("Missing slide manifest");
  const targets = new Map<string, string>();
  for (const link of parseXml(relationships).getElementsByTagNameNS("*", "Relationship")) {
    if (link.getAttribute("TargetMode") === "External") continue;
    const id = link.getAttribute("Id");
    const target = link.getAttribute("Target");
    if (id && target) targets.set(id, new URL(target, "https://office.invalid/ppt/").pathname.slice(1));
  }
  return Array.from(parseXml(presentation).getElementsByTagNameNS("*", "sldId"), (slide) => {
    const relation = Array.from(slide.attributes).find((attribute) => attribute.localName === "id" && attribute.namespaceURI);
    const target = relation && targets.get(relation.value);
    if (!target || !parts[target]) throw new Error("Missing slide");
    return target;
  });
}

async function readOpenXml(bytes: Uint8Array, extension: "docx" | "pptx"): Promise<string> {
  const { unzipSync } = await import("fflate");
  let expandedBytes = 0;
  const parts = unzipSync(bytes, { filter(entry) {
    const needed = extension === "docx" ? entry.name === "word/document.xml"
      : /^(?:ppt\/slides\/[^/]+\.xml|ppt\/presentation\.xml|ppt\/_rels\/presentation\.xml\.rels)$/u.test(entry.name);
    if (needed) expandedBytes += entry.originalSize;
    if (expandedBytes > 24 * 1024 * 1024) throw new MaterialReadError("文档正文过大，请选取本课章节后重新上传。");
    return needed;
  } });
  if (extension === "docx") {
    if (!parts["word/document.xml"]) throw new Error("Missing Word document");
    return officeParagraphs(parts["word/document.xml"]);
  }
  let text = "";
  for (const path of orderedSlides(parts)) {
    text += officeParagraphs(parts[path]) + "\n\n";
    if (text.trim().length > MATERIAL_CHAR_LIMIT) break;
  }
  return text;
}

async function readPdf(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({ data: bytes, cMapUrl: "/pdf-cmaps/", cMapPacked: true, useWasm: false });
  try {
    const document = await task.promise;
    let text = "";
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const content = await page.getTextContent();
      const lines = content.items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "").join("").trim();
      page.cleanup();
      if (lines) text += (text ? "\n\n" : "") + lines;
      if (text.length > MATERIAL_CHAR_LIMIT) break;
    }
    return text;
  } finally {
    await task.destroy();
  }
}

export async function readLessonMaterial(file: File): Promise<string> {
  const extension = materialExtension(file);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let text: string;
    switch (extension) {
      case "pdf": text = await readPdf(bytes); break;
      case "docx": case "pptx": text = await readOpenXml(bytes, extension); break;
      case "doc": {
        const { readOleDocParagraphs } = await import("@christophervr/ole2/ole-document-doc-editor");
        const paragraphs = readOleDocParagraphs(bytes, { maxCharacters: 2_000_000 });
        if (!paragraphs) throw new Error("Unreadable Word document");
        text = paragraphs.join("\n").replaceAll(String.fromCharCode(7), "\t");
        break;
      }
      case "ppt": {
        const { readPptSlideTexts } = await import("@christophervr/ole2/legacy-ppt-text");
        text = readPptSlideTexts(bytes).slides.map((slide) => slide.texts.map((item) => item.text).join("\n")).join("\n\n");
        break;
      }
      default: text = decodeText(bytes);
    }
    if (text.includes("\0")) throw new Error("Unreadable text");
    const normalized = text.replace(/\r\n?/gu, "\n").replace(/\n{3,}/gu, "\n\n").trim();
    if (!normalized) throw new MaterialReadError("未读到正文。扫描件或图片课件请先做文字识别（OCR），也可以直接粘贴文字。");
    return normalized.slice(0, MATERIAL_CHAR_LIMIT + 1);
  } catch (error) {
    if (error instanceof MaterialReadError) throw error;
    if (error instanceof Error && error.name === "PasswordException") throw new Error("该 PDF 已加密，请解除密码后重新上传。");
    throw new Error("无法读取此文件，请检查格式及密码，或重新另存后上传。");
  }
}
