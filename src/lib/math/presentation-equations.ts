import { drawOmmlTree, type EquationDrawing } from "ooxml-core/math";
import { SvgExporter, type PptxElement, type PptxSlide, type SvgExportOptions, type TextSegment } from "ooxml-core/pptx";
import { designTextWidthEm, symbolCharToUnicode } from "ooxml-core/text";
import { buildXml, elements, parseXml } from "ooxml-core/xml";

type Measure = NonNullable<SvgExportOptions["measureText"]>;
const DRAWING_SIZE = 32;
const FIRST_MARKER = 0xf0000;
const MARKER_COUNT = 0xfffe;

// U+0020 advance from the Office fonts' hmtx tables, in em.
const SPACE_ADVANCES: Readonly<Record<string, number>> = {
  "华文中宋": 0.32, stzhongsong: 0.32,
  "宋体": 0.5, simsun: 0.5, "黑体": 0.5, simhei: 0.5,
  "仿宋": 0.5, fangsong: 0.5, "楷体": 0.5, kaiti: 0.5,
  "微软雅黑": 303 / 1024, "microsoft yahei": 303 / 1024,
};

const spaceWidth: NonNullable<SvgExportOptions["substituteTextWidth"]> = (text, font) => {
  if (!/^ {2,}$/u.test(text)) return undefined;
  const family = font.family.split(",")[0].replace(/["']/gu, "").trim();
  const em = SPACE_ADVANCES[family.toLowerCase()] ?? designTextWidthEm(" ", family, font.bold);
  return em === undefined ? undefined : text.length * em * font.size;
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
    const symbol = run.style.symbolFont;
    if (symbol && /[\uf020-\uf0ff]/u.test(run.text)) {
      const text = run.text.replace(/[\uf020-\uf0ff]/gu, (char) => {
        const mapped = symbolCharToUnicode(symbol, char);
        if (mapped) return mapped;
        // Symbol encodes these punctuation marks at their ASCII positions.
        const byte = String.fromCharCode(char.charCodeAt(0) - 0xf000);
        return symbol.toLowerCase() === "symbol" && /^[ :;,.!?0-9]$/u.test(byte) ? byte : char;
      });
      run = { ...run, text };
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
    if (!context) return Array.from(text).reduce((sum, char) => sum + (char.codePointAt(0)! > 255 ? 1 : 0.55), 0) * font.size;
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
  if (!drawings.size) return { svg, simplified };

  const document = parseXml(svg);
  for (const line of Array.from(document.getElementsByTagName("text"))) {
    const runs = elements(line);
    if (!runs.some((run) => drawings.has(run.textContent ?? ""))) continue;
    const parent = line.parentNode;
    if (!parent) continue;
    const measured = runs.map((run) => {
      const text = run.textContent ?? "";
      const size = Number(run.getAttribute("font-size") || line.getAttribute("font-size") || 18);
      const drawing = drawings.get(text);
      const advance = Number(run.getAttribute("textLength")) || measure(text, {
        size, family: run.getAttribute("font-family") || line.getAttribute("font-family") || "sans-serif",
        bold: run.getAttribute("font-weight") === "bold", italic: run.getAttribute("font-style") === "italic",
      });
      return { run, drawing, advance, scale: size / DRAWING_SIZE };
    });
    const total = measured.reduce((sum, run) => sum + run.advance, 0);
    const anchor = line.getAttribute("text-anchor");
    let left = Number(line.getAttribute("x")) - (anchor === "middle" ? total / 2 : anchor === "end" ? total : 0);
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
  }
  return { svg: buildXml(document), simplified };
}
