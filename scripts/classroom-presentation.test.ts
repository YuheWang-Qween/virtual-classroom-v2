import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { buildPptFile } from "@christophervr/ole2/legacy-ppt-writer";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Presentation } from "ooxml-core/pptx";
import { openPdf } from "ooxml-core/pdf";
import { checkPresentationFile, PRESENTATION_MAX_BYTES } from "@/lib/math/classroom-presentation";
import { openCourseware } from "@/lib/math/open-courseware";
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
