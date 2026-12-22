import { drawOmmlTree, type EquationDrawing } from "ooxml-core/math";
import { SvgExporter, type PptxElement, type PptxSlide, type SvgExportOptions, type TextSegment } from "ooxml-core/pptx";
import { designTextWidthEm, isSymbolEncodedFont, symbolCharToUnicode } from "ooxml-core/text";
import { buildXml, elements, parseXml } from "ooxml-core/xml";

type Measure = NonNullable<SvgExportOptions["measureText"]>;
const DRAWING_SIZE = 32;
const FIRST_MARKER = 0xf0000;
const MARKER_COUNT = 0xfffe;

// U+0020 advance from the Office fonts' hmtx tables, in em.
const SPACE_ADVANCES: Readonly<Record<string, number>> = {
  "华文中宋": 0.32, stzhongsong: 0.32,
  "宋体": 0.5, simsun: 0.5, "新宋体": 0.5, nsimsun: 0.5,
  "黑体": 0.5, simhei: 0.5,
  "仿宋": 0.5, fangsong: 0.5, "仿宋_gb2312": 0.5,
  "楷体": 0.5, kaiti: 0.5, "楷体_gb2312": 0.5,
  "微软雅黑": 303 / 1024, "microsoft yahei": 303 / 1024,
  "等线": 0.25, dengxian: 0.25, "等线 light": 0.25, "dengxian light": 0.25,
  "century gothic": 569 / 2048,
  cambria: 452 / 2048, "cambria math": 452 / 2048,
};

/** Map astral Geometric Shapes Extended / Supplemental Arrows-C to BMP glyphs present in standard CJK/UI fonts. */
export function normalizeSymbolGlyph(glyph: string): string {
  const code = glyph.codePointAt(0);
  if (code === undefined || code <= 0xffff) return glyph;
  if (code >= 0x1f780 && code <= 0x1f784) return "●";
  if (code >= 0x1f785 && code <= 0x1f789) return "○";
  if (code >= 0x1f78a && code <= 0x1f78b) return "◎";
  if (code >= 0x1f78c && code <= 0x1f78d) return "▪";
  if (code >= 0x1f78e && code <= 0x1f793) return "□";
  if (code >= 0x1f794 && code <= 0x1f799) return "▣";
  if (code >= 0x1f79a && code <= 0x1f79f) return "◇";
  if (code === 0x1f7a0) return "◊";
  if (code >= 0x1f7a1 && code <= 0x1f7a7) return "✚";
  if (code >= 0x1f7a8 && code <= 0x1f7ae) return "✕";
  if (code >= 0x1f7af && code <= 0x1f7bf) return "✱";
  if (code >= 0x1f7c0 && code <= 0x1f7d4) return "★";
  if (code === 0x1f878 || code === 0x1f880 || code === 0x1f890 || code === 0x1f894) return "⬅";
  if (code === 0x1f87a || code === 0x1f882 || code === 0x1f892 || code === 0x1f896) return "➔";
  if (code === 0x1f879 || code === 0x1f881 || code === 0x1f891 || code === 0x1f895) return "⬆";
  if (code === 0x1f87b || code === 0x1f883 || code === 0x1f893 || code === 0x1f897) return "⬇";
  if (code === 0x1f86c || code === 0x1f87c || code === 0x1f884 || code === 0x1f8ac) return "↖";
  if (code === 0x1f86d || code === 0x1f87d || code === 0x1f885 || code === 0x1f8ad) return "↗";
  if (code === 0x1f86e || code === 0x1f87e || code === 0x1f886) return "↘";
  if (code === 0x1f86f || code === 0x1f87f || code === 0x1f887) return "↙";
  return glyph;
}

function mapSymbolText(family: string, text: string, puaOnly: boolean): { text: string; changed: boolean } {
  let changed = false;
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const eligible = puaOnly ? code >= 0xf020 && code <= 0xf0ff : (code >= 0x20 && code <= 0xff && char.trim().length > 0) || (code >= 0xf020 && code <= 0xf0ff);
    if (!eligible) {
      out += char;
      continue;
    }
    const mapped = symbolCharToUnicode(family, char);
    if (mapped) {
      out += normalizeSymbolGlyph(mapped);
      changed = true;
      continue;
    }
    if (code >= 0xf020 && code <= 0xf0ff) {
      // Symbol encodes these punctuation marks at their ASCII positions.
      const byte = String.fromCharCode(code - 0xf000);
      if (family.toLowerCase() === "symbol" && /^[ :;,.!?0-9]$/u.test(byte)) {
        out += byte;
        changed = true;
        continue;
      }
    }
    out += char;
  }
  return { text: out, changed };
}

function primaryFontFamily(family: string): string {
  return family.split(",")[0].replace(/["']/gu, "").trim();
}

function singleSpaceEm(family: string, bold: boolean): number | undefined {
  const clean = primaryFontFamily(family);
  return SPACE_ADVANCES[clean.toLowerCase()] ?? designTextWidthEm(" ", clean, bold);
}

const spaceWidth: NonNullable<SvgExportOptions["substituteTextWidth"]> = (text, font) => {
  if (!/^ {2,}$/u.test(text)) return undefined;
  const em = singleSpaceEm(font.family, font.bold) ?? designTextWidthEm(" ", "Calibri", font.bold) ?? 0.25;
  return text.length * em * font.size;
};

export function renderSlideSvg(slide: PptxSlide, width: number, height: number): { svg: string; simplified: boolean } {
  const drawings = new Map<string, EquationDrawing>();
  let simplified = false;
  const tag = (run: TextSegment): TextSegment => {
    if (!run.equationXml) return run;
    const drawing = drawOmmlTree(run.equationXml, DRAWING_SIZE);
    if (!drawing) {
      simplified = true;
      return { ...run, text: "（公式未能预览）" };
    }
    const marker = String.fromCodePoint(FIRST_MARKER + drawings.size % MARKER_COUNT).repeat(1 + Math.floor(drawings.size / MARKER_COUNT));
    drawings.set(marker, drawing);
    return { ...run, text: marker };
  };
  const prepareRuns = (runs: TextSegment[]): TextSegment[] => runs.flatMap((run) => {
    if (run.equationXml) return [tag(run)];
    if (run.bulletInfo?.char && !run.bulletInfo.autoNumType && isSymbolEncodedFont(run.bulletInfo.fontFamily)) {
      const bullet = mapSymbolText(run.bulletInfo.fontFamily!, run.bulletInfo.char, false);
      const text = mapSymbolText(run.bulletInfo.fontFamily!, run.text, false);
      if (bullet.changed || text.changed) {
        run = {
          ...run,
          text: text.changed ? text.text : run.text,
          bulletInfo: { ...run.bulletInfo, char: bullet.changed ? bullet.text : run.bulletInfo.char, fontFamily: undefined },
          style: isSymbolEncodedFont(run.style.fontFamily) ? { ...run.style, fontFamily: undefined } : run.style,
        };
      }
    }
    const symbol = run.style.symbolFont;
    if (symbol) {
      const puaOnly = !isSymbolEncodedFont(run.style.fontFamily) && !/^[\u0020-\u00ff]+$/u.test(run.text);
      const mapped = mapSymbolText(symbol, run.text, puaOnly);
      if (mapped.changed) {
        run = {
          ...run,
          text: mapped.text,
          style: {
            ...run.style,
            symbolFont: undefined,
            fontFamily: isSymbolEncodedFont(run.style.fontFamily) ? undefined : run.style.fontFamily,
          },
        };
      }
    }
    if (!run.bulletInfo && isSymbolEncodedFont(run.style.fontFamily)) {
      const mapped = mapSymbolText(run.style.fontFamily!, run.text, false);
      if (mapped.changed) {
        run = { ...run, text: mapped.text, style: { ...run.style, fontFamily: undefined } };
      }
    }
    if (/[\u{1f780}-\u{1f8ff}]/u.test(run.text)) {
      run = { ...run, text: Array.from(run.text, normalizeSymbolGlyph).join("") };
    }
    if (!run.text.includes("  ") || run.bulletInfo || run.fieldType) return [run];
    // Separate the gap from its neighbouring Chinese text so SVG can use its authored Latin font advance.
    return run.text.split(/( {2,})/u).filter(Boolean).map((text) => ({ ...run, text }));
  });
  const prepare = (element: PptxElement): PptxElement => {
    if (element.type === "group") return { ...element, children: element.children.map(prepare) };
    if ("shapeStyle" in element && element.shapeStyle?.fillMode === "gradient" && element.shapeStyle.fillGradientStops?.length) {
      // The loader also copies the first stop's alpha to fillOpacity. SVG already paints each stop's alpha.
      element = { ...element, shapeStyle: { ...element.shapeStyle, fillOpacity: undefined } };
    }
    if (element.type === "table" && element.tableData) {
      const rows = element.tableData.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => (
        cell.textSegments ? { ...cell, textSegments: prepareRuns(cell.textSegments) } : cell
      )) }));
      return { ...element, tableData: { ...element.tableData, rows } };
    }
    if ("paragraphIndents" in element && element.paragraphIndents?.length) {
      // Prevent SvgExporter from leaking a later paragraph's indent onto unindented paragraphs via textStyle.
      element = {
        ...element,
        paragraphIndents: element.paragraphIndents.map((entry) => ({
          ...entry,
          marginLeft: entry.marginLeft ?? 0,
          indent: entry.indent ?? 0,
        })),
      };
    }
    if ("textSegments" in element && element.textSegments) {
      return { ...element, textSegments: prepareRuns(element.textSegments) };
    }
    return element;
  };
  const prepared = { ...slide, elements: slide.elements.map(prepare) };
  const context = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1).getContext("2d") : null;
  const measure: Measure = (text, font) => {
    const drawing = drawings.get(text);
    if (drawing) return drawing.widthPx * font.size / DRAWING_SIZE;
    const gap = spaceWidth(text, font);
    if (gap !== undefined) return gap;
    if (!context) {
      const clean = primaryFontFamily(font.family);
      return Array.from(text).reduce((sum, char) => {
        if ((char.codePointAt(0) ?? 0) > 255) return sum + 1;
        if (char === " ") {
          return sum + (singleSpaceEm(clean, font.bold) ?? designTextWidthEm(" ", "Calibri", font.bold) ?? 0.25);
        }
        return sum + (designTextWidthEm(char, clean, font.bold) ?? designTextWidthEm(char, "Calibri", font.bold) ?? 0.55);
      }, 0) * font.size;
    }
    context.font = [font.italic ? "italic" : "normal", font.bold ? "bold" : "normal", font.size + "px", font.family].join(" ");
    return context.measureText(text).width;
  };
  // Preserve the spaces the teacher left for separately positioned formula objects.
  const svg = SvgExporter.exportSlide(prepared, width, height, {
    physicalTextSize: true,
    textPaths: !drawings.size,
    measureText: measure,
    substituteTextWidth: spaceWidth,
    onPlaceholder: () => { simplified = true; },
  }).replace(/<text /gu, '<text xml:space="preserve" ');
  if (!drawings.size && !svg.includes('textLength="')) return { svg, simplified };

  const document = parseXml(svg);
  let mutated = false;
  for (const line of Array.from(document.getElementsByTagName("text"))) {
    const runs = elements(line);
    if (!runs.length || !runs.every((run) => run.tagName === "tspan")) continue;
    const hasDrawing = runs.some((run) => drawings.has(run.textContent ?? ""));
    const hasSpaceGap = !hasDrawing && runs.some((run) => /^ {2,}$/u.test(run.textContent ?? "") && run.hasAttribute("textLength"));
    if (!hasDrawing && !hasSpaceGap) continue;
    const parent = line.parentNode;
    if (!parent) continue;
    const measured = runs.map((run) => {
      const text = run.textContent ?? "";
      const size = Number(run.getAttribute("font-size") || line.getAttribute("font-size") || 18);
      const drawing = drawings.get(text);
      const spacing = Number(run.getAttribute("letter-spacing") || line.getAttribute("letter-spacing") || 0) || 0;
      const explicitLength = Number(run.getAttribute("textLength"));
      const advance = explicitLength > 0 ? explicitLength : measure(text, {
        size, family: run.getAttribute("font-family") || line.getAttribute("font-family") || "sans-serif",
        bold: (run.getAttribute("font-weight") || line.getAttribute("font-weight")) === "bold",
        italic: (run.getAttribute("font-style") || line.getAttribute("font-style")) === "italic",
      }) + (spacing ? spacing * Array.from(text).length : 0);
      const isSpaceGap = /^ {2,}$/u.test(text) && explicitLength > 0;
      return { run, drawing, advance, isSpaceGap, scale: size / DRAWING_SIZE };
    });
    const total = measured.reduce((sum, run) => sum + run.advance, 0);
    const anchor = line.getAttribute("text-anchor");
    const lineX = Number(line.getAttribute("x") || 0);
    let left = lineX - (anchor === "middle" ? total / 2 : anchor === "end" ? total : 0);
    if (hasSpaceGap) {
      if (anchor === "middle" || anchor === "end") {
        line.setAttribute("x", String(left));
        line.setAttribute("text-anchor", "start");
      }
      let afterGap = false;
      for (const { run, advance, isSpaceGap } of measured) {
        if (afterGap && !isSpaceGap) {
          run.setAttribute("x", String(left));
        }
        left += advance;
        afterGap = isSpaceGap;
      }
      mutated = true;
      continue;
    }
    for (const { run, drawing, advance, scale } of measured) {
      if (drawing) {
        const picture = document.importNode(parseXml(drawing.svg).documentElement, true);
        picture.setAttribute("x", String(left));
        picture.setAttribute("y", String(Number(line.getAttribute("y")) - (drawing.heightPx - drawing.descentPx) * scale));
        picture.setAttribute("width", String(drawing.widthPx * scale));
        picture.setAttribute("height", String(drawing.heightPx * scale));
        picture.setAttribute("color", run.getAttribute("fill") || line.getAttribute("fill") || "#000");
        parent.insertBefore(picture, line);
      } else {
        const text = line.cloneNode(false) as Element;
        text.setAttribute("x", String(left));
        text.setAttribute("text-anchor", "start");
        text.appendChild(run.cloneNode(true));
        parent.insertBefore(text, line);
      }
      left += advance;
    }
    parent.removeChild(line);
    mutated = true;
  }
  return { svg: mutated ? buildXml(document) : svg, simplified };
}
