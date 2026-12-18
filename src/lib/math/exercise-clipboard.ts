import { MathMLToLaTeX } from "mathml-to-latex";
import { convertOmmlToLatex, parseOmml } from "ooxml-core/math";

export type ExercisePastePart = string | { image: File | string | null };

export const MISSING_FORMULA = "【待补公式】";

const DELIMITED = /^(?:\\\([\s\S]*\\\)|\\\[[\s\S]*\\\]|\$\$[\s\S]*\$\$|\$[^$\n]+\$)$/;
const HAS_DELIMITERS = /\\[([]|\$[^$]+\$/;
const MATHML_NS = "http://www.w3.org/1998/Math/MathML";
const MATHML_FRAGMENT = "mrow, mi, mn, mo, mtext, mspace, mfrac, msqrt, mroot, msub, msup, msubsup, munder, mover, munderover, mfenced, mtable, mstyle, menclose, semantics, annotation";
const FUNCTIONS = /^(?:lim|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp|min|max|det|gcd)$/;
const BLOCKS = /^(?:p|div|li|tr|pre|blockquote|h[1-6]|m:omathpara)$/;
const IMAGE_SOURCE = /^(?:data:image\/(?:png|jpe?g|webp|gif|svg\+xml)[;,]|https?:\/\/)/i;
const OFFICE_NAMES = new Map(
  "oMath sSub sSup sSubSup sPre fName limLow limUpp eqArr groupChr borderBox fPr radPr naryPr dPr accPr barPr groupChrPr begChr endChr sepChr subHide supHide degHide".split(" ").map(name => [name.toLowerCase(), name]),
);

function formula(value: string, display = false): string {
  const tex = value.trim();
  if (!tex || DELIMITED.test(tex)) return tex;
  return display ? "\\[" + tex + "\\]" : "\\(" + tex + "\\)";
}

function looksLikeFormula(text: string): boolean {
  if (HAS_DELIMITERS.test(text)) return false;
  const expression = text.trim()
    .replace(/\\(?:text|mathrm|operatorname|begin|end)\{[^{}]*\}/g, "x")
    .replace(/\\[a-zA-Z]+/g, "x");
  if (!expression || /[\p{Script=Han}。！？；]|[a-z]{3,}/iu.test(expression)) return false;
  return /\\(?:[dt]?frac|sqrt|i*int|sum|prod|lim|begin|left|sin|cos|tan|ln|log|partial|infty|alpha|beta|theta|lambda|pi|cdot|times)(?![A-Za-z])/.test(text)
    || (/^[\w\s{}()[\]^.,'′=+*/−-]+$/.test(expression) && /[a-zA-Z0-9)}][_^][{\w]/.test(expression));
}

function normalizePlainText(text: string): string {
  if (HAS_DELIMITERS.test(text)) return text;
  if (text.includes("\\begin{") && looksLikeFormula(text)) return formula(text, true);
  // In a Chinese question an undelimited TeX expression often sits directly between two phrases.
  return text.replace(/(?:\\(?:text|mathrm|operatorname)\{[^{}]*\}|[^\p{Script=Han}，。？！；：、\r\n])+/gu, run =>
    looksLikeFormula(run) ? run.replace(run.trim(), () => formula(run)) : run,
  );
}

// Word embeds OMML in conditional HTML, often followed by a second, image-only copy.
// Convert before HTML parsing folds Office's case-sensitive XML element names to lowercase.
function readOfficeEquations(html: string): string {
  const converted = html.replace(/<m:oMath\b[^>]*>[\s\S]*?<\/m:oMath\s*>/gi, xml => {
    const normalized = xml.replace(/(<\/?)m:(\w+)/gi, (_match, open: string, tag: string) =>
      open + "m:" + (OFFICE_NAMES.get(tag.toLowerCase()) ?? tag),
    ).replace(/&nbsp;/g, "&#160;");
    try {
      const root = parseOmml('<root xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' + normalized + "</root>").root;
      const tex = convertOmmlToLatex(root as Record<string, unknown>);
      if (tex.trim()) {
        const attribute = tex.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
        return '<span data-office-tex="' + attribute + '"></span>';
      }
    } catch { /* Let the editor offer a screenshot when the source omits part of the equation. */ }
    return "<span data-missing-equation></span>";
  });
  return converted.replace(
    /(?:<!--|<!)\[if\s+[^!\]]+\]>(?:<!-->)?([\s\S]*?)(?:<!--)?<!\[endif\](?:-->|>)(?:\s*(?:<!--|<!)\[if\s+!msEquation\]>(?:<!-->)?([\s\S]*?)(?:<!--)?<!\[endif\](?:-->|>))?/gi,
    (whole: string, body: string, fallback?: string) => {
      if (body.includes("data-office-tex")) return body;
      return body.includes("data-missing-equation") ? fallback || body : whole;
    },
  );
}

// A browser selection can start inside <math>. Its clipboard HTML then starts at
// <msub> or <mfrac>, although it still contains the complete operands in order.
function wrapMathMLFragments(template: HTMLTemplateElement): void {
  for (const first of template.content.querySelectorAll(MATHML_FRAGMENT)) {
    if (first.closest("math") || first.parentElement?.closest(MATHML_FRAGMENT)) continue;
    const math = document.createElementNS(MATHML_NS, "math");
    first.before(math);
    let next: ChildNode | null = first;
    while (next?.nodeType === Node.ELEMENT_NODE && (next as Element).matches(MATHML_FRAGMENT)) {
      const sibling: ChildNode | null = next.nextSibling;
      math.append(next);
      next = sibling;
      while (next?.nodeType === Node.TEXT_NODE && !next.textContent?.trim() &&
        next.nextSibling?.nodeType === Node.ELEMENT_NODE && (next.nextSibling as Element).matches(MATHML_FRAGMENT)) {
        const space = next;
        next = space.nextSibling;
        space.remove();
      }
    }
  }
}

function mathML(element: Element): string {
  const tex = Array.from(element.querySelectorAll("annotation")).find(node =>
    /(?:tex|latex)$/i.test(node.getAttribute("encoding") ?? ""),
  )?.textContent?.trim();
  if (tex) return tex;
  const tree = element.cloneNode(true) as Element;
  for (const token of tree.querySelectorAll("mi, mo")) {
    const name = token.textContent?.trim() ?? "";
    if (name === "\u2061") token.remove();
    else if (FUNCTIONS.test(name)) token.textContent = "\\" + name;
  }
  for (const row of Array.from(tree.querySelectorAll("mrow")).reverse()) {
    if (row.childElementCount === 1 && row.textContent?.trim() === row.firstElementChild?.textContent?.trim()) {
      row.replaceWith(row.firstElementChild!);
    }
  }
  if (tree.firstElementChild) {
    const converted = MathMLToLaTeX.convert(new XMLSerializer().serializeToString(tree)).trim();
    if (converted) return converted;
  }
  return element.getAttribute("alttext")?.trim() ?? "";
}

// KaTeX's HTML-only renderer stores rows from bottom to top. A copied fraction
// has a real .frac-line between those rows; textContent alone reverses the operands.
function katexLayout(node: Node): string | null {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/[\u200b\u2061-\u2064]/g, "");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  if (el.matches(".strut, .pstrut, .vlist-s, .mspace, .nulldelimiter")) return "";
  const rows = Array.from(el.querySelectorAll(":scope > .vlist-t > .vlist-r:first-child > .vlist > span"));
  if (el.matches(".mfrac")) {
    const bar = rows.findIndex(row => row.querySelector(":scope > .frac-line"));
    if (bar !== 1 || rows.length !== 3) return null;
    const numerator = katexLayout(rows[2]);
    const denominator = katexLayout(rows[0]);
    return numerator && denominator ? "\\frac{" + numerator + "}{" + denominator + "}" : null;
  }
  if (el.matches(".msupsub")) {
    if (!rows.length || rows.length > 2) return null;
    const scripts: string[] = [];
    for (const row of rows) {
      const top = (row as HTMLElement).style.top;
      const strut = row.querySelector<HTMLElement>(":scope > .pstrut")?.style.height;
      if (!top.endsWith("em") || !strut?.endsWith("em")) return null;
      const shift = parseFloat(top) + parseFloat(strut);
      const value = katexLayout(row);
      if (!shift || !value) return null;
      scripts.push((shift > 0 ? "_{" : "^{") + value + "}");
    }
    return scripts.join("");
  }
  if (el.matches(".op-limits")) {
    const base = rows.findIndex(row => row.querySelector(".mop"));
    if (base < 0 || base > 1 || rows.length > base + 2) return null;
    const values = rows.map(katexLayout);
    if (values.some(value => !value)) return null;
    return values[base] + "\\limits" + (base ? "_{" + values[0] + "}" : "") + (values[base + 1] ? "^{" + values[base + 1] + "}" : "");
  }
  if (el.matches(".mop") && FUNCTIONS.test(el.textContent ?? "")) return "\\" + el.textContent + " ";
  // Other two-dimensional layouts require a semantic source or the original image.
  if (el.matches(".vlist, svg, .mtable, .sqrt, .accent, .mtext")) return null;
  const children = Array.from(node.childNodes, katexLayout);
  return children.includes(null) ? null : children.join("");
}

function readHTML(html: string): ExercisePastePart[] | null {
  const template = document.createElement("template");
  const fragment = /<!--\s*StartFragment\s*-->([\s\S]*?)<!--\s*EndFragment\s*-->/i.exec(html);
  template.innerHTML = readOfficeEquations(fragment?.[1] ?? html);
  wrapMathMLFragments(template);
  // Chromium on macOS appends this transport marker even to a single inline equation.
  template.content.querySelectorAll("br.Apple-interchange-newline").forEach(marker => marker.remove());
  // Selecting the contents of a KaTeX .base can also discard all its outer spans.
  const roots = Array.from(template.content.children);
  const katexAtoms = ".strut, .base, .mord, .mop, .mbin, .mrel, .mopen, .mclose, .mpunct, .minner, .mspace, .mfrac";
  if (roots.length && roots.every(el => el.matches(katexAtoms)) &&
    !Array.from(template.content.childNodes).some(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) {
    const visual = document.createElement("span");
    visual.className = "katex-html";
    visual.append(template.content);
    template.content.append(visual);
  }
  const parts: ExercisePastePart[] = [];
  let hasRichContent = false;

  function append(text: string) {
    if (!text) return;
    const last = parts.length - 1;
    if (typeof parts[last] === "string") parts[last] += text;
    else parts.push(text);
  }
  function lineBreak() {
    const last = parts.at(-1);
    if (last !== undefined && !(typeof last === "string" && last.endsWith("\n"))) append("\n");
  }
  function visit(node: Node, pre = false): void {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").replace(/\u00a0/g, " ");
      const last = parts.at(-1);
      if (pre || text.trim() || (last !== undefined && !(typeof last === "string" && last.endsWith("\n")))) {
        append(pre ? text : text.replace(/[\t\n\r ]+/g, " "));
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const name = el.localName;
    if (el.matches(".katex-html") && el.previousElementSibling?.matches(".katex-mathml, math")) return;
    if (el.matches(".MathJax_Preview") || (el.matches(".MathJax, .MathJax_Display, .MathJax_SVG") && el.nextElementSibling?.matches('script[type^="math/tex"]'))) return;
    const isTexScript = name === "script" && el.getAttribute("type")?.startsWith("math/tex");
    if (!isTexScript && el.matches("head,style,script,link,meta,noscript,template")) return;

    const isKatex = el.matches(".katex, .katex-html, .mfrac, .mop.op-limits") ||
      (el.matches(".base, .mop") && Boolean(el.querySelector(".mfrac, .msupsub, .op-limits")));
    const mathContainer = isKatex || el.matches("math, mjx-container, .mwe-math-element, .MathJax, .MathJax_Display, .MathJax_SVG");
    const math = name === "math" ? el : mathContainer ? el.querySelector("math") : null;
    const encoded = el.getAttribute("data-mathml");
    let tex = el.getAttribute("data-office-tex") || el.getAttribute("data-latex") || el.getAttribute("data-tex") || (isTexScript ? el.textContent : "");
    if (!tex) {
      try {
        if (math) tex = mathML(math);
        else if (encoded) tex = MathMLToLaTeX.convert(encoded.replace(/«/g, "<").replace(/»/g, ">").replace(/¨/g, '"'));
        else if (isKatex) tex = katexLayout(el.querySelector(".katex-html") ?? el) ?? "";
      } catch { /* Try the accessible image alternative below. */ }
    }
    if (tex?.trim()) {
      const display = math?.getAttribute("display") === "block" || el.getAttribute("display") === "true"
        || Boolean(el.closest(".katex-display, m\\:omathpara")) || el.getAttribute("type")?.includes("mode=display");
      append(formula(tex, display));
      hasRichContent = true;
      return;
    }
    if (name === "img" || mathContainer || el.hasAttribute("data-missing-equation")) {
      const img = name === "img" ? el : el.querySelector("img");
      const alt = img?.getAttribute("alt")?.trim();
      if (alt && !/^(?:公式(?:截图)?|图像|图片|equation(?:\.dsmt\d+)?|formula|image)(?:[\s._-]*\d+)?$/i.test(alt)) {
        append(looksLikeFormula(alt) || /^[a-z\d]$|^[^。\s]+[=+−∫√][^。]*$/i.test(alt) ? formula(alt) : alt);
      } else {
        const src = img?.getAttribute("src") ?? "";
        const svg = mathContainer && !isKatex ? el.querySelector("svg") : null;
        const image = svg && !src ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg)) : src;
        parts.push({ image: IMAGE_SOURCE.test(image) ? image : null });
      }
      hasRichContent = true;
      return;
    }
    if (name === "sup" || name === "sub") {
      const script = (name === "sup" ? "^{" : "_{") + (el.textContent ?? "").trim() + "}";
      const last = parts.at(-1);
      const base = typeof last === "string" ? /(?:\([^()]*\)|\d+(?:\.\d+)?|[a-zα-ω])$/i.exec(last)?.[0] : "";
      if (typeof last === "string" && last.endsWith("\\)")) {
        parts[parts.length - 1] = last.slice(0, -2) + script + "\\)";
      } else if (typeof last === "string" && base) {
        parts[parts.length - 1] = last.slice(0, -base.length) + formula(base + script);
      } else {
        append(formula("{}" + script));
      }
      hasRichContent = true;
      return;
    }
    if (name === "br") { append("\n"); return; }
    const block = BLOCKS.test(name);
    if (block) lineBreak();
    if (name === "li" && el.parentElement?.localName === "ol") {
      const start = Number(el.parentElement.getAttribute("start") ?? 1);
      append((el.getAttribute("value") ?? (start + Array.from(el.parentElement.children).indexOf(el))) + ". ");
    }
    for (const child of el.childNodes) visit(child, pre || name === "pre");
    if (block) lineBreak();
    if (name === "td" && el.nextElementSibling) append("\t");
  }

  for (const child of template.content.childNodes) visit(child);
  if (!hasRichContent) return null;
  const last = parts.at(-1);
  if (typeof last === "string") parts[parts.length - 1] = last.replace(/\n$/, "");
  return parts;
}


export interface LimitLayoutChoice {
  start: number;
  end: number;
  quotient: string;
  product: string;
}

// Only blank operator templates immediately following a flattened limit belong
// to the failed edit. Leave other formulas, punctuation and question text alone.
function flattenedLimitEnd(text: string, end: number): number {
  const line = /^[ \t]*\r?\n([^\r\n]*)/.exec(text.slice(end));
  if (!line) return end;
  const source = line[1].trim();
  if (!/^(?:\\[([]|\$\$?)?\\lim(?:\\displaylimits)?\s*_/.test(source) || !/\\placeholder\b|⬚/.test(source)) return end;
  const operands = source.replace(/\\(?:lim|displaylimits|placeholder|to)(?![a-zA-Z])|\\[()[\]]|[{}_^$⬚→\s]/g, "");
  if (operands) return end;
  return end + line[0].trimEnd().length;
}

// PDF selections can expose only the glyphs. Without a fraction bar, f(x)x can
// denote a product or a quotient. Offer both layouts without changing the draft.
export function findFlattenedLimit(text: string): LimitLayoutChoice | null {
  const heads = /(?:【待补公式】[ \t]*)?(?:lim|𝑙𝑖𝑚|𝒍𝒊𝒎|𝐥𝐢𝐦)[ \t]*[₍(]?[ \t]*([\p{L}×])[ \t]*(?:→|->)[ \t]*([+−-]?(?:[\p{L}∞]|\d+(?:\.\d+)?))[ \t]*[₎)]?/giu;
  for (const head of text.matchAll(heads)) {
    const start = head.index;
    // A delimited formula already encodes its operators. Keep source offsets in UTF-16 for textarea edits.
    const before = text.slice(0, start);
    if (/[\\a-zA-Z]$/.test(before) || before.lastIndexOf("\\(") > before.lastIndexOf("\\)") ||
      before.lastIndexOf("\\[") > before.lastIndexOf("\\]") || (before.match(/\$+/g)?.length ?? 0) % 2) continue;
    const target = head[2].normalize("NFKC").replace("∞", "\\infty").replace("−", "-");
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\\infty|[a-zα-ω])$/iu.test(target)) continue;
    const rest = text.slice(start + head[0].length);
    const body = /^[ \t]*(?:\r?\n[ \t]*)?(?:【待补公式】[ \t]*)?((?:[\p{L}]{1,6})\s*[（(][^()（）\r\n]*[)）])[ \t]*([\p{L}])(?![\p{L}\p{N}_^])/u.exec(rest);
    if (!body) continue;
    const numerator = body[1].normalize("NFKC").trim();
    const fn = /^([a-z]+)\s*(\([^()]*\))$/i.exec(numerator);
    if (!fn || !FUNCTIONS.test(fn[1]) || !/^[a-zA-Zα-ω\d+\-−*/^.,() \t]+$/u.test(fn[2])) continue;
    const denominator = body[2].normalize("NFKC");
    if (!/^[a-zα-ω]$/iu.test(denominator)) continue;
    const variable = head[1] === "×" && denominator === "x" ? "x" : head[1].normalize("NFKC");
    if (!/^[a-zα-ω]$/iu.test(variable)) continue;
    const limit = "\\lim_{" + variable + "\\to " + target + "}";
    const term = "\\" + fn[1] + fn[2].replace(/−/g, "-");
    const end = start + head[0].length + body[0].length;
    return {
      start, end: flattenedLimitEnd(text, end),
      quotient: formula(limit + "\\frac{" + term + "}{" + denominator + "}"),
      product: formula(limit + term + "\\cdot " + denominator),
    };
  }
  return null;
}

function clipboardComparison(text: string): string {
  return text.normalize("NFKC").replace(/[\s\u200b\u2061-\u2064]/gu, "");
}

/** Read during the paste event, while the browser still exposes all clipboard representations. */
export function readExercisePaste(clipboard: DataTransfer): ExercisePastePart[] | null {
  const plain = clipboard.getData("text/plain");
  const html = clipboard.getData("text/html");
  const images = Array.from(clipboard.files).filter(file => file.type.startsWith("image/"));
  const tex = clipboard.getData("application/x-latex") || clipboard.getData("text/latex") || clipboard.getData("text/x-tex");
  const xml = clipboard.getData("application/mathml+xml") || clipboard.getData("text/mathml") || (/^\s*<(?:math|m:oMath(?:Para)?)\b/i.test(plain) ? plain : "");
  const equation = tex ? [formula(tex)] : xml ? readHTML(xml) : null;
  const text = normalizePlainText(plain);
  if (html) {
    const parts = readHTML(html);
    if (parts) {
      const imageParts = parts.filter(part => typeof part !== "string");
      if (equation?.length === 1 && typeof equation[0] === "string") {
        const fragments = parts.filter(part => typeof part === "string").join("").trim();
        const layout = imageParts.length ? findFlattenedLimit(fragments) : null;
        if (!fragments || (layout?.start === 0 && layout.end === fragments.length
          && clipboardComparison(fragments) === clipboardComparison(plain))) return equation;
      }
      if (imageParts.length === 1 && equation?.every(part => typeof part === "string")) {
        return parts.map(part => typeof part === "string" ? part : equation.join(""));
      }
      const references = imageParts.filter(part => !part.image || typeof part.image === "string" && /^https?:/.test(part.image));
      if (references.length === images.length) {
        references.forEach((part, i) => { part.image = images[i]; });
      }
      const hasMissing = parts.some(part => typeof part !== "string" && !part.image);
      if (hasMissing && plain.trim() && parts.every(part => typeof part === "string" || !part.image)) {
        if ((text !== plain || HAS_DELIMITERS.test(plain)) && parts.every(part => typeof part !== "string" || plain.includes(part.trim()))) return [text];
        // PDF/Office can copy an inaccessible image before *each* line of its
        // text alternative. Discard only those markers if all the text matches.
        const marked = parts.map(part => typeof part === "string" ? part : MISSING_FORMULA).join("");
        const layout = findFlattenedLimit(marked);
        if (layout && clipboardComparison(marked.replaceAll(MISSING_FORMULA, "")) === clipboardComparison(plain)
          && !marked.slice(0, layout.start).includes(MISSING_FORMULA) && !marked.slice(layout.end).includes(MISSING_FORMULA)) return [text];
      }
      return parts;
    }
  }
  if (equation) return equation;
  if (text !== plain || (images.length && HAS_DELIMITERS.test(plain))) return [text];
  if (images.length) return [...(plain.trim() ? [plain + "\n"] : []), ...images.map(image => ({ image }))];
  return null; // Let native text paste preserve whitespace, selection and undo.
}
