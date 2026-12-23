import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { buildPptFile } from "@christophervr/ole2/legacy-ppt-writer";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Presentation } from "ooxml-core/pptx";
import sharp from "sharp";
import { openPdf } from "ooxml-core/pdf";
import { NS, parseXml } from "ooxml-core/xml";
import { checkPresentationFile, PRESENTATION_MAX_BYTES } from "@/lib/math/classroom-presentation";
import {
  createPresignedOssPutUrl,
  generateAliyunWebofficeToken,
  getAliyunWebofficeConfig,
  isValidCoursewareObjectKey,
  refreshAliyunWebofficeToken,
  signAliyunOssPut,
  signAliyunRpcParams,
  uploadCoursewareToOss,
} from "@/lib/math/aliyun-weboffice";
import { openCourseware } from "@/lib/math/open-courseware";
import { prepareMetafileSvg } from "@/lib/math/presentation-metafiles";
import { openPresentation } from "@/lib/math/render-presentation";
import { wordPreviewPdf } from "@/lib/math/word-courseware";

const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iRZkAAAAASUVORK5CYII=";

function asFile(bytes: Uint8Array, name: string): File {
  return new File([Uint8Array.from(bytes)], name);
}

test("routes the five courseware extensions and applies the same file limits to them all", () => {
  const formats = { "课件.PPT": "powerpoint", "课件.PptX": "powerpoint", "讲义.DoC": "word", "讲义.DOCX": "word", "扫描讲义.PdF": "pdf" };
  for (const [name, format] of Object.entries(formats)) {
    assert.equal(checkPresentationFile({ name, size: PRESENTATION_MAX_BYTES }), format);
    assert.throws(() => checkPresentationFile({ name, size: 0 }), /空文件/u);
    assert.throws(() => checkPresentationFile({ name, size: PRESENTATION_MAX_BYTES + 1 }), /30 MB/u);
  }
  for (const name of ["资料.xlsx", "课件.pdf.exe", "pdf"]) assert.throws(() => checkPresentationFile({ name, size: 4 }), /Word 或 PDF/u);
});

for (const format of ["doc", "docx"]) {
  test("paginates " + format + " with Chinese, a fraction, a table and a picture-only page", async () => {
    const font = await readFile("public/classroom-fonts/DroidSansFallback.ttf");
    const fixture = await readFile("scripts/fixtures/courseware/lecture." + format);
    const result = await wordPreviewPdf(asFile(fixture, "讲义." + format), font);
    const document = await openPdf(result.bytes);
    assert.equal(document.pageCount, 2);
    const first = await document.page(0);
    const text = first.spans.map((span) => span.text).join("");
    assert.match(text, /常微分方程讲义/u);
    assert.match(text, /先检查常数解/u);
    assert.match(text, /初值/u);
    assert.match(text, /函数解/u);
    assert.match(text, /导数：dydx/u);
    assert.equal((await document.page(1)).images.length, 1);
    assert.deepEqual(result.simplifiedPages, []);
  });
}

test("rejects renamed non-documents and cancelled courseware before opening a renderer", async () => {
  await assert.rejects(openCourseware(new File(["plain text"], "讲义.pdf"), new AbortController().signal), /不是 PDF/u);
  await assert.rejects(wordPreviewPdf(new File(["plain text"], "讲义.docx"), new Uint8Array()), /无法读取 Word/u);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(openCourseware(new File(["empty"], "讲义.doc"), controller.signal), { name: "AbortError" });
});

test("renders the authored PPTX slide order, including image-only pages, but not notes or hidden slides", async () => {
  const deck = await Presentation.create();
  deck.addSlide("Blank").addText("变量分离", { x: 50, y: 40, width: 400, height: 80 }).setNotes("不放映的备注");
  deck.addSlide("Blank").addText("备用页").setHidden(true);
  deck.addSlide("Blank").addImage("data:image/png;base64," + pixel, { x: 100, y: 80, width: 200, height: 150 });
  const show = await openPresentation(asFile(await deck.save(), "常微分方程.pptx"));
  const first = show(1);
  assert.equal(first.count, 2);
  assert.equal(first.image.type, "image/svg+xml");
  const markup = await first.image.text();
  assert.match(markup, /变量分离/u);
  assert.doesNotMatch(markup, /备用页|不放映的备注/u);
  const second = show(2);
  assert.equal(second.page, 2);
  assert.match(await second.image.text(), /<image[^>]+data:image\/png;base64,/u);
  assert.throws(() => show(0), /不存在/u);
  assert.throws(() => show(3), /不存在/u);
});

test("renders legacy binary PPT slides rather than extracting their text", async () => {
  const anchor = { x: 100000, y: 150000, w: 2000000, h: 700000 };
  const bytes = await buildPptFile({
    widthEmu: 9144000, heightEmu: 6858000, pictures: [{ extension: "png", bytes: Buffer.from(pixel, "base64") }],
    slides: [
      { shapes: [{ kind: "shape", spt: 1, isConnector: false, anchor, text: { textType: 4, paragraphs: [{ indentLevel: 0, runs: [{ text: "初值条件" }] }] } }] },
      { shapes: [{ kind: "picture", anchor, pictureIndex: 0 }] },
    ],
  });
  const show = await openPresentation(asFile(bytes, "旧课件.ppt"));
  assert.equal(show(1).count, 2);
  assert.match(await show(1).image.text(), /初值条件/u);
  assert.match(await show(2).image.text(), /<image[^>]+data:image\/png;base64,/u);
});

// The small WMF fixture draws a prime, integral, two bracket pieces and a vertical ellipsis.
async function symbolFontUrl(): Promise<string> {
  const font = await readFile("public/classroom-fonts/CoursewareSymbol.woff");
  return "data:font/woff;base64," + font.toString("base64");
}

function checkMetafileSymbols(preview: Element): void {
  const url = preview.getAttribute("href") ?? "";
  assert.match(url, /^data:image\/svg\+xml;base64,/u);
  const drawing = parseXml(Buffer.from(url.slice(url.indexOf(",") + 1), "base64").toString("utf8"));
  assert.match(drawing.getElementsByTagName("style")[0]?.textContent ?? "", /data:font\/woff;base64,d09GRg/u);
  const glyphs = Array.from(drawing.getElementsByTagName("text"));
  assert.equal(glyphs.filter((glyph) => glyph.getAttribute("font-family") === "CoursewareSymbol").map((glyph) => glyph.textContent).join(""), "¢òéë");
  assert.equal(glyphs.at(-1)?.textContent, "⋮");
}

test("renders one grouped MathType preview and preserves the authored gap for it in the text", async () => {
  const deck = await Presentation.create();
  deck.addSlide("Blank").addText("若          在", { x: 12, y: 20, width: 400, height: 90, fontFamily: "华文中宋", fontSize: 32 });
  const parts = unzipSync(await deck.save());
  parts["ppt/media/symbols.wmf"] = await readFile("scripts/fixtures/courseware/symbols.wmf");
  const slide = "ppt/slides/slide1.xml";
  const rels = "ppt/slides/_rels/slide1.xml.rels";
  parts[rels] = strToU8(strFromU8(parts[rels]).replace("</Relationships>",
    '<Relationship Id="rIdFormula" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/symbols.wmf"/></Relationships>'));
  const frame = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="8" name="公式"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
    <p:xfrm><a:off x="381000" y="190500"/><a:ext cx="1143000" cy="571500"/></p:xfrm>
    <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole">
      <p:oleObj progId="Equation.DSMT4"><p:embed/><p:pic><p:blipFill><a:blip r:embed="rIdFormula"/></p:blipFill></p:pic></p:oleObj>
    </a:graphicData></a:graphic></p:graphicFrame>`;
  const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="7" name="证明"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
    <p:grpSpPr><a:xfrm><a:off x="952500" y="476250"/><a:ext cx="1905000" cy="952500"/>
      <a:chOff x="0" y="0"/><a:chExt cx="1905000" cy="952500"/></a:xfrm></p:grpSpPr>
    <mc:AlternateContent xmlns:mc="${NS.mc}"><mc:Choice xmlns:future="urn:future-office" Requires="future">${frame}</mc:Choice>
      <mc:Fallback>${frame}</mc:Fallback></mc:AlternateContent></p:grpSp>`;
  parts[slide] = strToU8(strFromU8(parts[slide]).replace("</p:spTree>", group + "</p:spTree>"));
  const show = await openPresentation(asFile(zipSync(parts), "组合中的公式.pptx"), symbolFontUrl);
  const svg = parseXml(await show(1).image.text());
  const text = Array.from(svg.getElementsByTagName("text")).find((line) => line.textContent === "若          在");
  assert.ok(text);
  assert.equal(text.getAttributeNS(NS.xml, "space"), "preserve");
  const gap = Array.from(text.getElementsByTagName("tspan")).find((run) => run.textContent === "          ");
  assert.ok(gap);
  const size = Number(gap.getAttribute("font-size") || text.getAttribute("font-size"));
  assert.equal(Number(gap.getAttribute("textLength")), 10 * 0.32 * size);
  const images = Array.from(svg.getElementsByTagName("image"));
  assert.equal(images.length, 1);
  assert.equal(images[0].getAttribute("width"), "120");
  assert.equal(images[0].getAttribute("height"), "60");
  assert.match(images[0].parentElement?.getAttribute("transform") ?? "", /translate\(40[ ,]+20\)/u);
  checkMetafileSymbols(images[0]);
});

test("renders the same symbol font and formula geometry in a binary PowerPoint picture", async () => {
  const wmf = await readFile("scripts/fixtures/courseware/symbols.wmf");
  const anchor = { x: 952500, y: 476250, w: 1143000, h: 571500 };
  const bytes = await buildPptFile({
    widthEmu: 9144000, heightEmu: 6858000,
    pictures: [{ extension: "wmf", bytes: wmf, metafile: { bounds: [0, 0, 120, 60], widthEmu: anchor.w, heightEmu: anchor.h } }],
    slides: [{ shapes: [{ kind: "picture", anchor, pictureIndex: 0 }] }],
  });
  const show = await openPresentation(asFile(bytes, "旧版公式.ppt"), symbolFontUrl);
  const svg = parseXml(await show(1).image.text());
  const image = svg.getElementsByTagName("image")[0];
  assert.ok(image);
  assert.equal(image.getAttribute("width"), "120");
  checkMetafileSymbols(image);
});

function readSvgImage(url: string): Document {
  assert.match(url, /^data:image\/svg\+xml;base64,/u);
  return parseXml(Buffer.from(url.slice(url.indexOf(",") + 1), "base64").toString("utf8"));
}

test("scales both WMF axes together when a MathType formula exceeds the SVG dimension limit", async () => {
  const wmf = await readFile("scripts/fixtures/courseware/symbols.wmf");
  // META_SETWINDOWEXT stores height and width as signed 16-bit logical units.
  wmf.writeInt16LE(2336, 42);
  wmf.writeInt16LE(13344, 44);
  const deck = await Presentation.create();
  deck.addSlide("Blank").addImage("data:image/png;base64," + pixel, { x: 10, y: 10, width: 556, height: 98 });
  const parts = unzipSync(await deck.save());
  const relPath = "ppt/slides/_rels/slide1.xml.rels";
  parts[relPath] = strToU8(strFromU8(parts[relPath]).replace(/Target="[^"]+\.png"/u, 'Target="../media/wide.wmf"'));
  parts["ppt/media/wide.wmf"] = wmf;
  const show = await openPresentation(asFile(zipSync(parts), "长公式.pptx"), symbolFontUrl);
  const image = parseXml(await show(1).image.text()).getElementsByTagName("image")[0];
  const svg = readSvgImage(image.getAttribute("href")!);
  const [, , width, height] = svg.documentElement.getAttribute("viewBox")!.split(" ").map(Number);
  assert.ok(Math.abs(height - width * 2336 / 13344) < 1);
  checkMetafileSymbols(image);
});

test("embeds symbol outlines inside nested Word drawing images and preserves UTF-8 text", async () => {
  const inner = '<svg xmlns="http://www.w3.org/2000/svg"><text font-family="Symbol">¹Þæçè</text><text font-family="MT Extra">M</text><text>通解</text></svg>';
  const href = "data:image/svg+xml;base64," + Buffer.from(inner).toString("base64");
  const raster = "data:image/png;base64," + pixel;
  const outer = readSvgImage(await prepareMetafileSvg(
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="' + href + '"/><image href="' + raster + '"/></svg>', symbolFontUrl,
  ));
  const images = outer.getElementsByTagName("image");
  const drawing = readSvgImage(images[0].getAttribute("href")!);
  const glyphs = drawing.getElementsByTagName("text");
  assert.match(drawing.getElementsByTagName("style")[0].textContent ?? "", /data:font\/woff;base64,d09GRg/u);
  assert.equal(glyphs[0].getAttribute("font-family"), "CoursewareSymbol");
  assert.equal(glyphs[0].textContent, "¹Þæçè");
  assert.equal(glyphs[1].textContent, "⋮");
  assert.equal(glyphs[2].textContent, "通解");
  assert.equal(images[1].getAttribute("href"), raster);
});

test("keeps the physical EMF frame for OLE and the ink bounds for the same standalone picture", async () => {
  // ENHMETAHEADER, a rectangle, then EMR_EOF. The frame is 100 × 50 mm at 100 dpi.
  const emf = Buffer.alloc(132);
  emf.writeUInt32LE(1, 0);
  emf.writeUInt32LE(88, 4);
  [20, 10, 119, 39, 0, 0, 10000, 5000].forEach((value, i) => emf.writeInt32LE(value, 8 + i * 4));
  emf.writeUInt32LE(0x464d4520, 40);
  emf.writeUInt32LE(0x10000, 44);
  emf.writeUInt32LE(emf.length, 48);
  emf.writeUInt32LE(3, 52);
  emf.writeUInt16LE(1, 56);
  [1000, 1000, 254, 254].forEach((value, i) => emf.writeInt32LE(value, 72 + i * 4));
  [43, 24, 20, 10, 119, 39, 14, 20, 0, 0, 20].forEach((value, i) => emf.writeInt32LE(value, 88 + i * 4));
  const deck = await Presentation.create();
  deck.addSlide("Blank").addImage("data:image/png;base64," + pixel, { x: 0, y: 0, width: 100, height: 30 });
  const parts = unzipSync(await deck.save());
  const relPath = "ppt/slides/_rels/slide1.xml.rels";
  const rels = parseXml(strFromU8(parts[relPath]));
  const imgRel = Array.from(rels.getElementsByTagName("Relationship")).find((r) => r.getAttribute("Type")?.endsWith("/image"))!;
  const slidePath = "ppt/slides/slide1.xml";
  const frame = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Word"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
    <p:xfrm><a:off x="0" y="0"/><a:ext cx="3750000" cy="1875000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole">
    <p:oleObj progId="Word.Document.12"><p:embed/><p:pic><p:blipFill><a:blip r:embed="${imgRel.getAttribute("Id")}"/></p:blipFill></p:pic></p:oleObj>
    </a:graphicData></a:graphic></p:graphicFrame>`;
  parts[relPath] = strToU8(strFromU8(parts[relPath]).replace(imgRel.getAttribute("Target")!, "../media/frame.emf"));
  parts[slidePath] = strToU8(strFromU8(parts[slidePath]).replace("</p:spTree>", frame + "</p:spTree>"));
  parts["ppt/media/frame.emf"] = emf;
  const show = await openPresentation(asFile(zipSync(parts), "画布.pptx"));
  const doc = parseXml(await show(1).image.text());
  const images = Array.from(doc.getElementsByTagName("image"));
  assert.equal(images.length, 2);
  for (const image of images) {
    const drawing = readSvgImage(image.getAttribute("href")!);
    const view = drawing.documentElement.getAttribute("viewBox")!.split(" ").map(Number);
    if (image.getAttribute("data-pptx-element") === "ole") {
      assert.deepEqual(view.slice(0, 2), [-20, -10]);
      assert.ok(Math.abs(view[2] - 10000 / 25.4) < 0.01);
      assert.ok(Math.abs(view[3] - 5000 / 25.4) < 0.01);
    } else assert.deepEqual(view, [0, 0, 100, 30]);
  }
});

test("wraps Chinese by grapheme across styled runs while respecting punctuation and no-wrap boxes", async () => {
  const deck = await Presentation.create();
  const sample = "解方程时（先检查常数解），再分离变量求通解。";
  const slide = deck.addSlide("Blank");
  for (const y of [0, 200]) slide.addText(sample, { x: 0, y, width: 145, height: 200, fontSize: 18 });
  const parts = unzipSync(await deck.save());
  const path = "ppt/slides/slide1.xml";
  let body = 0;
  const xml = strFromU8(parts[path]).replace(/<a:bodyPr[^>]*>/gu, (tag) =>
    tag.replace(/ wrap="[^"]*"/u, "").replace("<a:bodyPr", '<a:bodyPr wrap="' + (++body === 1 ? "square" : "none") + '"'));
  parts[path] = strToU8(xml.replaceAll(sample, '解方程时</a:t></a:r><a:r><a:rPr b="1"/><a:t>（先检查常数解），再分离变量求通解。'));
  const show = await openPresentation(asFile(zipSync(parts), "段落.pptx"));
  const doc = parseXml(await show(1).image.text());
  const lines = Array.from(doc.getElementsByTagName("text"), (line) => line.textContent ?? "");
  assert.equal(lines.pop(), sample);
  assert.ok(lines.length >= 3, JSON.stringify(lines));
  assert.equal(lines.join(""), sample);
  assert.ok(lines.every((line) => !/^[），。]|（$/u.test(line)));
});

test("draws editable Office fractions on the slide baseline alongside ordinary text", async () => {
  const deck = await Presentation.create();
  deck.addSlide("Blank").addText("公式位置", { x: 40, y: 50, width: 600, height: 150 });
  const parts = unzipSync(await deck.save());
  const part = "ppt/slides/slide1.xml";
  const fraction = '<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main"><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:f><m:num><m:r><m:t>dy</m:t></m:r></m:num><m:den><m:r><m:t>dx</m:t></m:r></m:den></m:f></m:oMath></a14:m>';
  parts[part] = strToU8(strFromU8(parts[part]).replace(/<a:r>[\s\S]*?<\/a:r>/u, '<a:r><a:t>导数：</a:t></a:r>' + fraction + '<a:r><a:t>= xy</a:t></a:r>'));
  const show = await openPresentation(asFile(zipSync(parts), "原生公式.pptx"));
  const markup = await show(1).image.text();
  assert.match(markup, /导数：/u);
  assert.match(markup, />dy<\/text>/u);
  assert.match(markup, />dx<\/text>/u);
  assert.match(markup, /<line [^>]*stroke="currentColor"/u);
  assert.match(markup, /= xy/u);
  assert.doesNotMatch(markup, /\[Equation\]|[\u{f0000}-\u{ffffd}]/u);
});

test("rejects renamed text, unreadable packages, and decks without visible pages", async () => {
  await assert.rejects(openPresentation(new File(["文字"], "课件.ppt")), /不是 PowerPoint/u);
  await assert.rejects(openPresentation(asFile(Uint8Array.of(0x50, 0x4b, 3, 4), "课件.pptx")), /无法打开/u);
  const deck = await Presentation.create();
  deck.addSlide("Blank").setHidden(true);
  await assert.rejects(openPresentation(asFile(await deck.save(), "隐藏.pptx")), /没有可放映/u);
});


for (const format of ["pptx", "ppt"]) {
  test("preserves layer order, crop, table cells and picture-only pages in independently authored " + format, async () => {
    // The fixture was authored with python-pptx and exported to PPT by LibreOffice.
    // Sample the interiors, away from font substitutions and antialiasing at edges.
    const file = "phase-plane." + format;
    const show = await openPresentation(asFile(await readFile("scripts/fixtures/courseware/" + file), file));
    const pages = [
      { text: "相平面  Phase plane", colors: [[144, 240, "187f91"], [336, 336, "ce4836"], [690, 240, "453385"], [816, 288, "453385"]] },
      { text: "特征值  Eigenvalues重根共轭根r = 0r ≠ 0", colors: [[432, 317, "e1ecf2"], [816, 317, "efe4ce"], [432, 461, "dbecdd"], [816, 461, "f4d7d0"]] },
      { text: "", colors: [[240, 360, "e6a620"], [720, 360, "453385"]] },
    ] as const;
    for (const [index, expected] of pages.entries()) {
      const page = show(index + 1);
      assert.equal(page.count, pages.length);
      assert.equal(page.simplified, false);
      const svg = await page.image.text();
      const doc = parseXml(svg);
      assert.equal(doc.documentElement.getAttribute("viewBox"), "0 0 960 720");
      assert.equal(Array.from(doc.getElementsByTagName("text"), (line) => line.textContent).join(""), expected.text);
      const { data, info } = await sharp(Buffer.from(svg)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      for (const [x, y, rgb] of expected.colors) {
        const offset = (y * info.width + x) * info.channels;
        const channels = Buffer.from(rgb, "hex");
        assert.ok(channels.every((value, channel) => Math.abs(data[offset + channel] - value) <= 4),
          file + " page " + page.page + " at (" + x + ", " + y + ") expected " + rgb + ", got " + data.subarray(offset, offset + 3).toString("hex"));
      }
    }
  });
}

test("uses the Office-saved equation picture when present and retains the editable formula if it is missing", async () => {
  const deck = await Presentation.create();
  const page = deck.addSlide("Blank");
  page.addText("先读条件");
  page.addText("替换为公式");
  page.addImage("data:image/png;base64," + pixel, { x: 35, y: 50, width: 120, height: 60 });
  page.addText("再作答");
  const parts = unzipSync(await deck.save());
  const path = "ppt/slides/slide1.xml";
  const original = strFromU8(parts[path]);
  const equationShape = original.match(/<p:sp>(?:(?!<\/p:sp>)[\s\S])*替换为公式[\s\S]*?<\/p:sp>/u)![0]
    .replace(/<a:r>[\s\S]*?<\/a:r>/u, '<a14:m><m:oMath xmlns:m="' + NS.m + '"><m:r><m:t>dy</m:t></m:r></m:oMath></a14:m>');
  const pic = original.match(/<p:pic>[\s\S]*?<\/p:pic>/u)![0];
  const branch = `<mc:AlternateContent xmlns:mc="${NS.mc}" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main">
    <mc:Choice Requires="a14">${equationShape}</mc:Choice><mc:Fallback>${pic}</mc:Fallback></mc:AlternateContent>`;
  parts[path] = strToU8(original.replace(/<p:sp>(?:(?!<\/p:sp>)[\s\S])*替换为公式[\s\S]*?<\/p:pic>/u, branch));
  const media = Object.keys(parts).find((part) => /^ppt\/media\/.*\.png$/u.test(part))!;
  for (const source of ["saved", "truncated", "missing"]) {
    const present = source === "saved";
    if (source === "truncated") parts[media] = parts[media].subarray(0, 8);
    if (source === "missing") delete parts[media];
    const show = await openPresentation(asFile(zipSync(parts), "兼容预览.pptx"));
    const page = show(1);
    const svg = await page.image.text();
    assert.equal(page.simplified, false);
    assert.equal(svg.includes("data:image/png;base64," + pixel), present);
    assert.equal(svg.includes(">dy</text>"), !present);
    const object = present ? svg.indexOf("data:image/png") : svg.indexOf(">dy</text>");
    assert.ok(svg.indexOf("先读条件") < object && object < svg.indexOf("再作答"));
  }
});

test("flags a failed symbol font only on the affected slide", async () => {
  const deck = await Presentation.create();
  deck.addSlide("Blank").addText("正常页");
  deck.addSlide("Blank").addImage("data:image/png;base64," + pixel);
  const parts = unzipSync(await deck.save());
  const rels = "ppt/slides/_rels/slide2.xml.rels";
  parts[rels] = strToU8(strFromU8(parts[rels]).replace(/Target="[^"]+\.png"/u, 'Target="../media/formula.wmf"'));
  parts["ppt/media/formula.wmf"] = await readFile("scripts/fixtures/courseware/symbols.wmf");
  const show = await openPresentation(asFile(zipSync(parts), "带旧公式的课件.pptx"), async () => { throw new Error("unavailable"); });
  assert.equal(show(2).simplified, true);
  assert.equal(show(1).simplified, false);
});

test("keeps binary PPT text wrapping, insets and ink position for equations stored as pictures", async () => {
  // LibreOffice .ppt fixture: the same EMF formula appears twice. The first picture
  // has extra blank space on the right, where a separate text box starts at x=336.
  const file = "factor-layout.ppt";
  const show = await openPresentation(asFile(await readFile("scripts/fixtures/courseware/" + file), file));
  const slide = show(1);
  assert.equal(slide.simplified, false);
  const svg = await slide.image.text();
  const doc = parseXml(svg);
  const lines = Array.from(doc.getElementsByTagName("text"));
  assert.deepEqual(lines.map((line) => line.textContent), ["积分因子的意义", "允许换行的长", "标题", "乘以积分因子前的方程"]);
  assert.ok(lines.every((line) => Number(line.getAttribute("x")) === 0));

  const { data, info } = await sharp(Buffer.from(svg)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rightmostGlyph = (top: number) => {
    let right = -1;
    for (let y = top; y < top + 40; y++) {
      for (let x = 96; x < 336; x++) {
        if (data[(y * info.width + x) * info.channels] < 160) right = Math.max(right, x);
      }
    }
    return right;
  };
  const padded = rightmostGlyph(90);
  const tight = rightmostGlyph(182);
  // The office PDF shows both lines ending near x=311 on the 960-pixel slide.
  assert.ok(Math.abs(tight - 311) <= 5);
  assert.ok(Math.abs(padded - tight) <= 2);
});

test("anchors text after multi-space formula gaps including Century Gothic and decodes GBK metafile font names", async () => {
  const deck = await Presentation.create();
  const slide = deck.addSlide("Blank");
  slide.addText("将方程写成               的形式;", { x: 40, y: 60, width: 800, height: 80, fontFamily: "宋体", fontSize: 28, bold: true });
  slide.addText("唯一解        ，满足初值条件", { x: 40, y: 180, width: 800, height: 80, fontFamily: "Century Gothic", fontSize: 28 });
  const show = await openPresentation(asFile(await deck.save(), "空格留白.pptx"));
  const svg = await show(1).image.text();
  const doc = parseXml(svg);
  for (const expected of ["将方程写成               的形式;", "唯一解        ，满足初值条件"]) {
    const line = Array.from(doc.getElementsByTagName("text")).find((node) => node.textContent === expected);
    assert.ok(line, expected);
    const spans = Array.from(line.getElementsByTagName("tspan"));
    const gapIndex = spans.findIndex((span) => /^ {2,}$/u.test(span.textContent ?? ""));
    assert.ok(gapIndex >= 0);
    const gapLength = Number(spans[gapIndex].getAttribute("textLength"));
    assert.ok(gapLength > 60, `expected positive gap textLength, got ${gapLength}`);
    const afterX = Number(spans[gapIndex + 1]?.getAttribute("x"));
    const lineX = Number(line.getAttribute("x"));
    assert.ok(afterX >= lineX + gapLength, `expected trailing run x (${afterX}) >= lineX (${lineX}) + gap (${gapLength})`);
  }

  // "ËÎÌå" is GBK bytes [0xCB, 0xCE, 0xCC, 0xE5] ("宋体") widened as Latin-1.
  const mojibakeSvg = '<svg xmlns="http://www.w3.org/2000/svg"><text font-family="ËÎÌå">时</text></svg>';
  const normalized = readSvgImage(await prepareMetafileSvg(mojibakeSvg, symbolFontUrl));
  assert.equal(normalized.getElementsByTagName("text")[0]?.getAttribute("font-family"), "宋体");
});

test("preserves Wingdings p bullets, no-wrap headings, first-line indents, and WMFC OLE frames in legacy PPT", async () => {
  // Build a 132-byte EMF (ink bounds 100×30 at (20,10) inside a 100×50 mm OLE document frame at 100 dpi)
  // wrapped inside a standard WMF META_ESCAPE / MFCOMMENT ("WMFC") spool record.
  const emf = Buffer.alloc(132);
  emf.writeUInt32LE(1, 0);
  emf.writeUInt32LE(88, 4);
  [20, 10, 119, 39, 0, 0, 10000, 5000].forEach((value, i) => emf.writeInt32LE(value, 8 + i * 4));
  emf.writeUInt32LE(0x464d4520, 40);
  emf.writeUInt32LE(0x10000, 44);
  emf.writeUInt32LE(emf.length, 48);
  emf.writeUInt32LE(3, 52);
  emf.writeUInt16LE(1, 56);
  [1000, 1000, 254, 254].forEach((value, i) => emf.writeInt32LE(value, 72 + i * 4));
  [43, 24, 20, 10, 119, 39, 14, 20, 0, 0, 20].forEach((value, i) => emf.writeInt32LE(value, 88 + i * 4));

  const commentLen = 34 + emf.length;
  const escBytes = 10 + commentLen;
  const wmf = Buffer.alloc(18 + escBytes + 6);
  wmf.writeUInt16LE(1, 0);
  wmf.writeUInt16LE(9, 2);
  wmf.writeUInt16LE(0x0300, 4);
  wmf.writeUInt32LE(wmf.length / 2, 6);
  wmf.writeUInt32LE(escBytes / 2, 12);
  wmf.writeUInt32LE(escBytes / 2, 18);
  wmf.writeUInt16LE(0x0626, 22);
  wmf.writeUInt16LE(15, 24);
  wmf.writeUInt16LE(commentLen, 26);
  wmf.writeUInt32LE(0x43464d57, 28);
  wmf.writeUInt32LE(1, 32);
  wmf.writeUInt32LE(0x10000, 36);
  wmf.writeUInt16LE(0, 40);
  wmf.writeUInt32LE(0, 42);
  wmf.writeUInt32LE(1, 46);
  wmf.writeUInt32LE(emf.length, 50);
  wmf.writeUInt32LE(0, 54);
  wmf.writeUInt32LE(emf.length, 58);
  emf.copy(wmf, 62);
  wmf.writeUInt32LE(3, 18 + escBytes);
  wmf.writeUInt16LE(0, 18 + escBytes + 4);

  const sentinelDeg = 123.45;
  const pptBytes = Buffer.from(await buildPptFile({
    widthEmu: 9144000,
    heightEmu: 6858000,
    pictures: [
      { extension: "wmf", bytes: wmf, metafile: { bounds: [0, 0, 400, 200], widthEmu: 3750000, heightEmu: 1875000 } },
    ],
    slides: [{
      shapes: [
        {
          kind: "shape",
          spt: 202,
          isConnector: false,
          rotationDeg: sentinelDeg,
          // Deliberately narrower than 7 × 24pt CJK chars so it would wrap onto 2 lines without WrapText=2.
          anchor: { x: 457200, y: 300000, w: 914400, h: 457200 },
          text: {
            textType: 4,
            paragraphs: [{ indentLevel: 0, runs: [{ text: "积分因子的意义", fontName: "宋体", sizePt: 24, bold: true }] }],
          },
        },
        {
          kind: "shape",
          spt: 202,
          isConnector: false,
          anchor: { x: 457200, y: 1000000, w: 7772400, h: 2743200 },
          text: {
            textType: 4,
            paragraphs: [
              {
                indentLevel: 0,
                runs: [
                  { text: "p", fontName: "Wingdings", sizePt: 24 },
                  { text: "定义：若          是恰当方程", fontName: "宋体", sizePt: 24 },
                ],
              },
              {
                indentLevel: 0,
                marginLeftEmu: 0,
                indentEmu: 457200,
                runs: [{ text: "注：显然，求解非恰当方程的关键是求积分因子.", fontName: "宋体", sizePt: 20 }],
              },
            ],
          },
        },
        {
          kind: "picture",
          anchor: { x: 1828800, y: 950000, w: 3750000, h: 1875000 },
          pictureIndex: 0,
        },
      ],
    }],
  }));

  // Replace the sentinel rotation FOPT entry (id=4) with WrapText=2 (msowrapNone, id=0x0085) in-place.
  const sentinelEntry = Buffer.alloc(6);
  sentinelEntry.writeUInt16LE(4, 0);
  sentinelEntry.writeInt32LE(Math.round(sentinelDeg * 65536), 2);
  const wrapPos = pptBytes.indexOf(sentinelEntry);
  assert.ok(wrapPos >= 0, "expected sentinel FOPT entry");
  pptBytes.writeUInt16LE(133, wrapPos);
  pptBytes.writeUInt32LE(2, wrapPos + 2);

  // Mark the picture's OfficeArtFSP (recVer=2, recInstance=75 -> 0x04B2, recType=0xF00A) with FSP_FLAG_OLE_SHAPE (0x10)
  // to simulate a legacy Word.Document OLE shape whose preview metafile has no separate embed storage.
  const fspHeader = Buffer.from([0xb2, 0x04, 0x0a, 0xf0, 0x08, 0x00, 0x00, 0x00]);
  const fspPos = pptBytes.indexOf(fspHeader);
  assert.ok(fspPos >= 0, "expected picture FSP record");
  pptBytes.writeUInt32LE(pptBytes.readUInt32LE(fspPos + 12) | 0x10, fspPos + 12);

  const show = await openPresentation(asFile(pptBytes, "2.3 恰当方程与积分因子.ppt"));
  const doc = parseXml(await show(1).image.text());
  const textLines = Array.from(doc.getElementsByTagName("text"));

  // 1. No-wrap heading stays on a single line instead of breaking "义" onto line 2.
  assert.ok(textLines.some((line) => line.textContent === "积分因子的意义"));

  // 2. Wingdings 'p' (0x70 -> U+1F790 -> BMP "□") renders as a hollow square, not literal 'p', and preserves gap x.
  const defLine = textLines.find((line) => (line.textContent ?? "").includes("定义："));
  assert.ok(defLine);
  assert.equal(defLine.textContent, "□定义：若          是恰当方程");
  const defSpans = Array.from(defLine.getElementsByTagName("tspan"));
  const gapIdx = defSpans.findIndex((span) => span.textContent === "          ");
  assert.ok(gapIdx >= 0);
  assert.ok(Number(defSpans[gapIdx + 1]?.getAttribute("x")) > Number(defLine.getAttribute("x")) + Number(defSpans[gapIdx].getAttribute("textLength")));

  // 3. Positive first-line indent shifts the note line right rather than inverting to negative -Math.abs(indent).
  const noteLine = textLines.find((line) => (line.textContent ?? "").startsWith("注：显然"));
  assert.ok(noteLine);
  assert.ok(Number(noteLine.getAttribute("x")) > Number(defLine.getAttribute("x")) + 35);

  // 4. Embed-less OLE shape with WMF-wrapped WMFC EMF restores full physical OLE frame instead of stretching ink bounds.
  const oleImage = Array.from(doc.getElementsByTagName("image")).find((img) => img.getAttribute("data-pptx-element") === "ole");
  assert.ok(oleImage, "expected OLE graphicFrame image");
  const innerSvg = readSvgImage(oleImage.getAttribute("href")!);
  const viewBox = innerSvg.documentElement.getAttribute("viewBox")!.split(" ").map(Number);
  assert.deepEqual(viewBox.slice(0, 2), [-20, -10]);
  assert.ok(Math.abs(viewBox[2] - 10000 / 25.4) < 0.01);
  assert.ok(Math.abs(viewBox[3] - 5000 / 25.4) < 0.01);
});

test("signs Aliyun OSS private upload and IMM GenerateWebofficeToken / RefreshWebofficeToken requests", async () => {
  assert.equal(getAliyunWebofficeConfig({}), null);

  const config = getAliyunWebofficeConfig({
    ALIYUN_ACCESS_KEY_ID: "LTAI_TEST_KEY",
    ALIYUN_ACCESS_KEY_SECRET: "SECRET_TEST_VALUE",
    ALIYUN_REGION: "oss-cn-hangzhou.aliyuncs.com",
    ALIYUN_OSS_BUCKET: "math-courseware",
    ALIYUN_IMM_PROJECT: "classroom-imm",
    ALIYUN_OSS_PREFIX: "/slides",
  });
  assert.ok(config);
  assert.equal(config.region, "cn-hangzhou");
  assert.equal(config.ossHost, "math-courseware.oss-cn-hangzhou.aliyuncs.com");
  assert.equal(config.immEndpoint, "https://imm.cn-hangzhou.aliyuncs.com");
  assert.equal(config.ossPrefix, "slides/");

  const ossAuth = signAliyunOssPut({
    accessKeyId: "LTAI_TEST_KEY",
    accessKeySecret: "SECRET_TEST_VALUE",
    bucket: "math-courseware",
    objectKey: "slides/2026-12-21/demo.pptx",
    contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    date: "Mon, 21 Dec 2026 07:00:00 GMT",
    ossHeaders: { "x-oss-object-acl": "private" },
  });
  assert.match(ossAuth, /^OSS LTAI_TEST_KEY:[A-Za-z0-9+/=]+$/u);

  const rpcSigned = signAliyunRpcParams(
    {
      Action: "GenerateWebofficeToken",
      AccessKeyId: "LTAI_TEST_KEY",
      Format: "JSON",
      ProjectName: "classroom-imm",
      SignatureMethod: "HMAC-SHA1",
      SignatureNonce: "nonce-1",
      SignatureVersion: "1.0",
      SourceURI: "oss://math-courseware/slides/demo.ppt",
      Timestamp: "2026-12-21T07:00:00Z",
      Version: "2020-09-30",
    },
    "SECRET_TEST_VALUE",
  );
  assert.match(rpcSigned.body, /Signature=[A-Za-z0-9%]+$/u);

  const calls: Array<{ url: string; method: string; headers: Headers; bodyText: string }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const bodyText = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, method, headers, bodyText });

    if (method === "PUT") {
      return new Response("", { status: 200 });
    }
    if (bodyText.includes("Action=GenerateWebofficeToken")) {
      return Response.json({
        WebofficeURL: "https://office-cn-hangzhou.imm.aliyuncs.com/office/p/demo",
        AccessToken: "access-token-1",
        RefreshToken: "refresh-token-1",
        AccessTokenExpiredTime: "2026-12-21T07:30:00Z",
        RefreshTokenExpiredTime: "2026-12-22T07:00:00Z",
        RequestId: "req-1",
      });
    }
    return Response.json({
      AccessToken: "access-token-2",
      RefreshToken: "refresh-token-2",
      AccessTokenExpiredTime: "2026-12-21T08:00:00Z",
      RefreshTokenExpiredTime: "2026-12-22T07:30:00Z",
      RequestId: "req-2",
    });
  };

  const uploaded = await uploadCoursewareToOss(
    config,
    "2.3 恰当方程与积分因子.ppt",
    Uint8Array.of(1, 2, 3, 4),
    fakeFetch,
  );
  assert.match(uploaded.sourceUri, /^oss:\/\/math-courseware\/slides\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]+\.ppt$/u);
  assert.equal(calls[0].method, "PUT");
  assert.equal(calls[0].headers.get("x-oss-object-acl"), "private");
  assert.equal(calls[0].headers.get("content-type"), "application/vnd.ms-powerpoint");

  const token = await generateAliyunWebofficeToken(
    config,
    {
      sourceUri: uploaded.sourceUri,
      fileName: "2.3 恰当方程与积分因子.ppt",
      userId: "teacher-1",
      userName: "王老师",
    },
    fakeFetch,
  );
  assert.equal(token.webofficeUrl, "https://office-cn-hangzhou.imm.aliyuncs.com/office/p/demo");
  assert.equal(token.accessToken, "access-token-1");
  assert.match(decodeURIComponent(calls[1].bodyText), /"Readonly":true/u);

  const refreshed = await refreshAliyunWebofficeToken(
    config,
    { accessToken: token.accessToken, refreshToken: token.refreshToken },
    fakeFetch,
  );
  assert.equal(refreshed.accessToken, "access-token-2");
  assert.equal(refreshed.refreshToken, "refresh-token-2");
  assert.match(calls[2].bodyText, /AccessToken=access-token-1/u);
  assert.match(calls[2].bodyText, /RefreshToken=refresh-token-1/u);
});

test("creates presigned Aliyun OSS PUT URLs and validates courseware object keys", () => {
  const config = getAliyunWebofficeConfig({
    ALIYUN_ACCESS_KEY_ID: "LTAI_TEST_KEY",
    ALIYUN_ACCESS_KEY_SECRET: "secret-key-value",
    ALIYUN_REGION: "cn-hangzhou",
    ALIYUN_OSS_BUCKET: "math-courseware",
    ALIYUN_IMM_PROJECT: "math-imm",
    ALIYUN_OSS_PREFIX: "courseware/",
  });
  assert.ok(config);

  const presigned = createPresignedOssPutUrl(
    config,
    "2.1.2 可化为变量分离方程的方程.pptx",
    600,
    Date.UTC(2026, 11, 23, 5, 0, 0),
  );
  assert.equal(
    presigned.contentType,
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  );
  assert.match(
    presigned.objectKey,
    /^courseware\/2026-12-23\/[0-9a-f-]+\.pptx$/u,
  );
  const parsed = new URL(presigned.uploadUrl);
  assert.equal(parsed.origin, "https://math-courseware.oss-cn-hangzhou.aliyuncs.com");
  assert.equal(parsed.searchParams.get("OSSAccessKeyId"), "LTAI_TEST_KEY");
  assert.equal(parsed.searchParams.get("Expires"), String(presigned.expiresAt));
  assert.ok((parsed.searchParams.get("Signature") ?? "").length > 16);

  assert.equal(isValidCoursewareObjectKey(config, presigned.objectKey), true);
  assert.equal(isValidCoursewareObjectKey(config, "courseware/../secret.pptx"), false);
  assert.equal(isValidCoursewareObjectKey(config, "other/2026-12-23/a.pptx"), false);
  assert.equal(isValidCoursewareObjectKey(config, "courseware/2026-12-23/a.exe"), false);
  assert.equal(isValidCoursewareObjectKey(config, "/courseware/2026-12-23/a.pptx"), false);
});
