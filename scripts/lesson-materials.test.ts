import assert from "node:assert/strict";
import { test } from "node:test";
import { appendMaterial, MATERIAL_CHAR_LIMIT, materialExtension, materialReference } from "@/lib/math/lesson-materials";
import { readLessonMaterial } from "@/lib/math/read-lesson-material";
import { describeLesson, describeLessonScope } from "@/lib/math/scenes";

test("accepts common document formats and rejects empty, oversized, or unsupported files", () => {
  for (const extension of ["PDF", "DOC", "DOCX", "PPT", "PPTX", "TXT", "MD"]) {
    assert.equal(materialExtension({ name: `第一章.${extension}`, size: 500 }), extension.toLowerCase());
  }
  assert.throws(() => materialExtension({ name: "空.pdf", size: 0 }), /文件为空/);
  assert.throws(() => materialExtension({ name: "大.pdf", size: 10 * 1024 * 1024 + 1 }), /10 MB/);
  assert.throws(() => materialExtension({ name: "讲义.pdf.exe", size: 50 }), /请选择/);
});

test("appends after the current teaching notes and reports when a file only partially fits", () => {
  const written = "教师刚刚输入的例题。";
  const imported = appendMaterial(written, "一.txt", "先检查常值解。 ");
  assert.equal(imported.text, `${written}\n\n【一.txt】\n先检查常值解。 `);
  const partial = appendMaterial(imported.text, "二.txt", "解".repeat(MATERIAL_CHAR_LIMIT));
  assert.equal(partial.text.length, MATERIAL_CHAR_LIMIT);
  assert.ok(partial.text.startsWith(imported.text + "\n\n【二.txt】\n"));
  assert.match(partial.notice ?? "", /上限/);
  const full = appendMaterial(partial.text, "三.txt", "更多文字");
  assert.equal(full.text, partial.text);
  assert.match(full.notice ?? "", /正文已满/);
});

test("imports Chinese text and rejects a document with no readable body", async () => {
  const utf16 = Uint8Array.from([0xff, 0xfe, 0x1d, 0x52, 0x3c, 0x50]);
  assert.equal(await readLessonMaterial(new File([utf16], "讲稿.TXT")), "初值");
  assert.equal(await readLessonMaterial(new File([" 课时目标\r\n模型练习 "], "问题.md")), "课时目标\n模型练习");
  await assert.rejects(readLessonMaterial(new File([" \n "], "空白.txt")), /未读到正文/);
  await assert.rejects(readLessonMaterial(new File(["损坏"], "坏.docx")), /无法读取/);
});

test("both classroom modes use a bounded reference message and allow a lesson without materials", () => {
  for (const scene of ["middle", "college"] as const) {
    const lesson = { scene, title: "微分方程", notes: "参考资料中的例题" };
    assert.ok(describeLesson(lesson).includes(lesson.notes));
    assert.ok(!describeLessonScope(lesson).includes(lesson.notes));
    assert.equal(materialReference(lesson.notes)[0].role, "user");
    assert.ok(materialReference(lesson.notes)[0].content.includes(lesson.notes));
  }
  assert.deepEqual(materialReference(" \n"), []);
  assert.deepEqual(materialReference(undefined), []);
  assert.ok(!materialReference("字".repeat(MATERIAL_CHAR_LIMIT) + "超限")[0].content.includes("超限"));
});
