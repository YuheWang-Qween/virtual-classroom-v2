"""Browser regression for 自备题 and 图片题 editing, typesetting and send.
PLAYWRIGHT_CHANNEL=chrome uses an installed Google Chrome instead.
"""

import json
import os
import subprocess
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = """
import { createRoot } from "react-dom/client";
import { ExercisePanel } from "./src/components/math/exercise-panel";
import { THEME_PRESETS } from "./src/lib/theme";
createRoot(document.querySelector("main")).render(
  <ExercisePanel theme={THEME_PRESETS[0]} lesson={{scene: "college", title: "导数"}}
    blueprint={null} blueprintStatus="idle" sent={[]} sentBankIds={[]}
    onRequestBatch={() => {}} onSend={draft => window.lastDraft = draft} />
);
"""


def paste(field, formats, screenshot=False):
    field.focus()
    field.evaluate("""(field, {formats, screenshot}) => {
      const data = new DataTransfer();
      for (const [type, text] of Object.entries(formats)) data.setData(type, text);
      if (screenshot) {
        const png = document.createElement("canvas").toDataURL();
        const bytes = Uint8Array.from(atob(png.split(",")[1]), c => c.charCodeAt(0));
        data.items.add(new File([bytes], "formula.png", {type: "image/png"}));
      }
      const event = new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true});
      field.dispatchEvent(event);
      if (!event.defaultPrevented) document.execCommand("insertText", false, data.getData("text/plain"));
    }""", {"formats": formats, "screenshot": screenshot})


# Read the visible text and editable equation nodes in document order. The
# sent payload is checked separately through the ExercisePanel onSend callback.
PARTS = """field => Array.from(field.querySelector("p").childNodes).map(node => ({
    node, value: node.nodeType === Node.TEXT_NODE ? node.textContent :
      node.getAttribute("data-tex") ?? (node.matches("br:not(.ProseMirror-trailingBreak)") ? "\\n" : "")
}))"""
SOURCE = f"field => ({PARTS})(field).map(part => part.value).join('')"


def question_source(field):
    return field.evaluate(SOURCE)


def expect_question(field, expected):
    field.page.wait_for_function(f"([field, value]) => ({SOURCE})(field) === value",
                                 arg=[field.element_handle(), expected], timeout=5000)


def select_question(field, start, end):
    field.focus()
    field.evaluate("""(field, [start, end]) => {
      const paragraph = field.querySelector('p');
      const parts = (""" + PARTS + """)(field);
      function point(offset, endPoint) {
        for (const [index, {node, value}] of parts.entries()) {
          if (offset <= value.length && value) {
            if (node.nodeType === Node.TEXT_NODE) return [node, offset];
            return [paragraph, index + Number(offset === value.length || (endPoint && offset > 0))];
          }
          offset -= value.length;
        }
        return [paragraph, paragraph.childNodes.length];
      }
      const range = document.createRange();
      range.setStart(...point(start, false)); range.setEnd(...point(end, start !== end));
      const selection = window.getSelection();
      selection.removeAllRanges(); selection.addRange(range);
      return new Promise(resolve => requestAnimationFrame(resolve));
    }""", [start, end])


def test_clipboard():
    bundle = subprocess.check_output(
        ["pnpm", "exec", "esbuild", "--loader=tsx", "--jsx=automatic", "--bundle",
         '--define:process.env.NODE_ENV="production"', "--log-level=error"],
        cwd=ROOT, input=FIXTURE, text=True,
    )
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=os.getenv("PLAYWRIGHT_CHANNEL"))
        page = browser.new_page()
        url = "http://localhost/clipboard-test"
        page.route(url, lambda route: route.fulfill(content_type="text/html; charset=utf-8",
                                                  body='<!doctype html><meta charset="utf-8"><main></main>'))
        katex_dir = ROOT / "node_modules/katex/dist"
        page.route("**/fonts/*.woff2", lambda route: route.fulfill(
            content_type="font/woff2", body=(katex_dir / "fonts" / route.request.url.split("/")[-1]).read_bytes()
        ))
        page.goto(url)
        page.add_style_tag(content=(katex_dir / "katex.min.css").read_text())
        page.add_style_tag(path=ROOT / "node_modules/prosemirror-view/style/prosemirror.css")
        page.route("**/exercise-test.js", lambda route: route.fulfill(content_type="application/javascript; charset=utf-8", body=bundle))
        page.add_script_tag(url="http://localhost/exercise-test.js")
        page.get_by_role("tab", name="自备题").click()
        field = page.get_by_label("自备题目")
        send = page.get_by_role("button", name="发给学生")

        def check_send(expected):
            expect_question(field, expected)
            expect(field.locator(".katex")).to_have_count(1)
            expect(field.locator(".katex-error")).to_have_count(0)
            send.click()
            assert page.evaluate("window.lastDraft.text") == expected
            expect_question(field, "")

        mathml = "<math><msup><mi>x</mi><mn>2</mn></msup></math>"
        paste(field, {"text/html": "<p>求" + mathml + "的导数。</p>", "text/plain": "求的导数。"})
        check_send(r"求\(x^{2}\)的导数。")

        office = (
            "<!--[if gte msEquation 12]><m:oMath><m:f><m:num><m:r><m:t>dy</m:t></m:r></m:num>"
            "<m:den><m:r><m:t>dx</m:t></m:r></m:den></m:f></m:oMath><![endif]-->"
            '<![if !msEquation]><img src="file:///equation.png"><![endif]>'
        )
        paste(field, {"text/html": "<p>设" + office + "=2x。</p>", "text/plain": "设=2x。"})
        check_send(r"设\(\frac{dy}{dx}\)=2x。")

        # The reported selection has a side subscript and a horizontal fraction bar.
        # Verify the actual rendered geometry and the math sent, not only the string in the field.
        source = r"\lim_{x\to 0}\frac{\sin(3x)}{x}"
        flat = "lim𝑥→0\nsin(3𝑥)𝑥"
        broken_html = '<p><img src="file:///lim.png">lim𝑥→0</p><p><img src="file:///sin.png">sin(3𝑥)𝑥</p>'
        mixed_clipboard = {"text/plain": flat, "text/html": broken_html}
        rendered = json.loads(subprocess.check_output(
            ["node", "-e", """
              const katex = require("katex");
              console.log(JSON.stringify(["html","htmlAndMathml"].map(output =>
                katex.renderToString(process.argv[1], {output}))));
            """, source], cwd=ROOT, text=True,
        ))

        def check_limit_rendering(question):
            layout = question.locator(".katex-html")
            expect(layout).to_have_count(1)
            fraction = layout.locator(".mfrac")
            rows = fraction.locator(":scope > .vlist-t > .vlist-r").first.locator(".vlist > span")
            expect(rows.nth(0)).to_have_text("x")
            expect(rows.nth(2)).to_have_text("sin(3x)")
            bar = fraction.locator(".frac-line").bounding_box()
            assert bar["width"] > 0 and bar["height"] > 0
            assert rows.nth(2).locator(".mop").bounding_box()["y"] < bar["y"]
            assert rows.nth(0).locator(".mathnormal").bounding_box()["y"] > bar["y"]
            op = layout.locator(".mop").get_by_text("lim", exact=True).first.bounding_box()
            expect(layout.locator(".msupsub .mathnormal")).to_have_text("x")
            sub = layout.locator(".msupsub .mathnormal").bounding_box()
            assert sub["x"] >= op["x"] + op["width"] - 1 and sub["y"] > op["y"]

        def check_limit(expected):
            check_limit_rendering(field)
            check_send(expected)

        # The 13:08 screenshot showed the source in the primary input and × in the limit.
        # Inspect the rendered operator and fraction *inside the editable question*, then send it.
        wrong = r"\lim_{\times\to0}\frac{\sin(3x)}{x}"
        corrected = r"\(\lim_{x\to0}\frac{\sin(3x)}{x}\)"
        for formats in ({"text/plain": r"\(" + wrong + r"\)"},
                        {"application/x-latex": wrong},
                        {"text/html": rendered[1].replace(source, wrong), "text/plain": flat}):
            paste(field, formats)
            assert field.evaluate("f => f.isContentEditable")
            expect(field.locator("p > button .katex-html")).to_be_visible()
            assert field.evaluate("""f => [...f.querySelector('p').childNodes].filter(n => n.nodeType === 3)
                                  .every(n => !n.textContent.includes('\\\\lim'))""")
            check_limit(corrected)
        paste(field, {"text/plain": "lim×→0\nsin(3x)x"})
        page.get_by_role("button", name="用分式", exact=True).click()
        check_limit(r"\(" + source + r"\)")
        for unchanged in (r"\(\lim_{a\times b\to0}\frac{a\times b}{x}\)",
                          r"\(\lim_{x\to0}\frac{x\times 3}{x}\)",
                          r"\(\lim_{\times\to0}\frac{u}{y}\)"):
            paste(field, {"text/plain": unchanged})
            check_send(unchanged)

        paste(field, {"text/html": rendered[1], "text/plain": flat})
        check_limit(r"\(" + source + r"\)")

        # Inaccessible image references accompanying an intact PDF text alternative.
        paste(field, mixed_clipboard)
        expect_question(field, flat)
        page.get_by_role("button", name="用分式", exact=True).click()
        check_limit(r"\(" + source + r"\)")
        paste(field, {**mixed_clipboard, "application/x-latex": source})
        check_limit(r"\(" + source + r"\)")

        # A browser can serialize only the selected children, dropping the outer math/KaTeX node.
        fragment = page.evaluate("""html => {
          const template = document.createElement("template"); template.innerHTML = html;
          const range = new Range(); range.selectNodeContents(template.content.querySelector("semantics > mrow"));
          const output = document.createElement("div"); output.append(range.cloneContents()); return output.innerHTML;
        }""", rendered[1])
        paste(field, {"text/html": fragment, "text/plain": flat})
        assert r"\lim_" in question_source(field) and r"\frac{" in question_source(field)
        check_limit(question_source(field))

        for visual in (rendered[0], page.evaluate("""html => {
          const temp = document.createElement("div"); temp.innerHTML = html;
          return temp.querySelector(".base").innerHTML + '<br class="Apple-interchange-newline">';
        }""", rendered[0])):
            paste(field, {"text/html": visual, "text/plain": flat})
            check_limit(question_source(field))

        paste(field, {"text/plain": "题目一\n" + flat + "\n题目二"})
        expect_question(field, "题目一\n" + flat + "\n题目二")
        page.get_by_role("button", name="用分式", exact=True).click()
        check_limit("题目一\n" + r"\(" + source + r"\)" + "\n题目二")
        paste(field, {"text/plain": flat})
        page.get_by_role("button", name="用乘积", exact=True).click()
        expect(page.locator(".frac-line")).to_have_count(0)
        check_send(r"\(\lim_{x\to 0}\sin(3x)\cdot x\)")

        # A screenshot should replace the selection, survive edits, and send on the first click.
        page.route("**/api/recognize-question", lambda route: route.fulfill(json={"text": r"\(\sqrt{3}\)"}))
        field.fill("求X的值。")
        select_question(field, 1, 2)
        paste(field, {}, screenshot=True)
        expect_question(field, r"求\(\sqrt{3}\)的值。")
        field.fill("")
        paste(field, {"text/html": '<p>已知<img src="file:///equation.png">。</p>'}, screenshot=True)
        check_send(r"已知\(\sqrt{3}\)。")

        # Build a nested formula with the same buttons and empty slots as a teacher.
        field.fill("求的值。")
        select_question(field, 1, 1)
        # Consulting the guide mid-edit must preserve the insertion point in the question.
        guide = page.get_by_role("button", name="操作引导", exact=True)
        steps = page.get_by_role("list", name="自备题操作步骤")
        expect(guide).to_have_attribute("aria-expanded", "false")
        guide.press("Enter")
        expect(steps.get_by_role("listitem")).to_have_count(4)
        expect(steps).to_contain_text("分式极限")
        guide.press("Space")
        expect(steps).to_be_hidden()
        page.get_by_role("button", name="编辑公式", exact=True).click()
        editor = page.get_by_role("dialog", name="公式编辑器")
        expect(editor.locator("math-field")).to_be_visible()
        editor.get_by_role("button", name="分式", exact=True).click()
        expect(editor.get_by_role("button", name="插入题目")).to_be_disabled()
        page.keyboard.type("3")
        page.keyboard.press("Tab")
        editor.get_by_role("button", name="根式", exact=True).click()
        page.keyboard.type("5")
        editor.get_by_role("button", name="插入题目").click()
        assert question_source(field).startswith(r"求\(\frac{3}{") and question_source(field).endswith(r"}\)的值。")
        expect(page.locator("mfrac msqrt")).to_have_text("5")

        # Click a rendered formula directly in the question, and keep the rest of the stem.
        field.fill(r"已知 $x_1$，求 \(\frac{3}{\sqrt{5}}\) 的值。")
        page.get_by_role("button", name="编辑公式 x_1", exact=True).click()
        editor.get_by_role("button", name="LaTeX", exact=True).click()
        source_input = editor.get_by_role("textbox", name="LaTeX 公式")
        expect(source_input).to_have_value("x_1")
        source_input.fill(r"\unknowncommand{x}")
        expect(editor.get_by_role("button", name="替换所选公式")).to_be_disabled()
        source_input.fill("x_2")
        editor.get_by_label("独占一行").check()
        editor.get_by_role("button", name="替换所选公式").click()
        edited = r"已知 $$x_2$$，求 \(\frac{3}{\sqrt{5}}\) 的值。"
        expect_question(field, edited)
        expect(page.locator(".katex-display")).to_have_count(1)
        send.click()
        assert page.evaluate("window.lastDraft.text") == edited

        # A caret next to a formula inserts a new one. A selection crossing a
        # delimiter replaces the whole intersected formula, keeping valid math on both sides.
        for start, end, expected in (
            (2, 2, r"求：\(b\)$a$。"), (5, 5, r"求：$a$\(b\)。"),
            (1, 3, r"求\(b\)。"), (4, 6, r"求：\(b\)"),
        ):
            field.fill("求：$a$。")
            select_question(field, start, end)
            page.get_by_role("button", name="编辑公式", exact=True).click()
            editor.get_by_role("button", name="LaTeX", exact=True).click()
            source_input.fill("b")
            editor.get_by_role("button", name="插入题目" if start == end else "替换所选公式").click()
            expect_question(field, expected)
            expect(page.locator(".katex")).to_have_count(2 if start == end else 1)
        field.fill("")

        def check_editor_limit(display):
            mathfield = editor.locator("math-field")
            expect(mathfield).to_have_js_property("defaultMode", "math" if display else "inline-math")
            page.evaluate("document.fonts.ready")
            page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
            operator = mathfield.locator(".ML__latex").get_by_text("lim", exact=True).bounding_box()
            variable = mathfield.locator(".ML__latex .ML__mathit").first.bounding_box()
            assert variable["y"] > operator["y"]
            if display:
                assert variable["x"] < operator["x"] + operator["width"] / 2
            else:
                assert variable["x"] >= operator["x"] + operator["width"] - 1

        # Start with the flattened limit from the screenshot and edit only that fragment.
        draft = "题一\n" + flat + "\n题二"
        paste(field, {"text/plain": draft})
        page.get_by_role("button", name="自己编辑", exact=True).click()
        editor.get_by_role("button", name="取消", exact=True).click()
        expect_question(field, draft)
        page.get_by_role("button", name="自己编辑", exact=True).click()
        check_editor_limit(False)
        editor.get_by_role("button", name="LaTeX", exact=True).click()
        expect(source_input).to_have_value(source)
        editor.get_by_role("button", name="替换所选公式").click()
        check_limit("题一\n" + r"\(" + source + r"\)" + "\n题二")

        # The exact damaged draft includes two missing-image markers and a
        # twice-inserted empty template. Repair it in place without consuming the next question.
        missing = "【待补公式】"
        empty_limit = r"\lim_{\placeholder{}\to \placeholder{}}\placeholder{}"
        nested = r"\lim_{" + empty_limit + r"\to \placeholder{}}\placeholder{}"
        damaged = "求\n" + missing + flat.replace("\n", "\n" + missing) + "\n" + nested + "\n下题"
        field.fill(damaged)
        expect(send).to_be_disabled()
        offset = len(damaged.split(r"\placeholder", 1)[0].encode("utf-16-le")) // 2
        select_question(field, offset, offset + 14)
        page.get_by_role("button", name="编辑公式", exact=True).click()
        editor.get_by_role("button", name="取消", exact=True).click()
        expect_question(field, damaged)
        page.get_by_role("button", name="自己编辑", exact=True).click()
        check_editor_limit(False)
        editor.get_by_role("button", name="替换所选公式").click()
        check_limit("求\n" + r"\(" + source + r"\)" + "\n下题")

        # An independent incomplete equation or a real missing image must survive repair.
        independent = r"\(\lim_{x\to\placeholder{}}f(x)\)"
        field.fill(flat + "\n" + independent)
        page.get_by_role("button", name="用分式", exact=True).click()
        expect_question(field, r"\(" + source + r"\)" + "\n" + independent)
        expect(send).to_be_disabled()
        field.fill("")
        paste(field, {"text/html": '<p>已知<img src="file:///other.png">，求面积。</p>' + broken_html,
                      "text/plain": "已知，求面积。\n" + flat})
        page.get_by_role("button", name="用分式", exact=True).click()
        expect_question(field, "已知" + missing + "，求面积。\n" + r"\(" + source + r"\)")
        expect(send).to_be_disabled()
        select_question(field, 4, 4)
        page.get_by_role("button", name="编辑公式", exact=True).click()
        editor.get_by_role("button", name="LaTeX", exact=True).click()
        source_input.fill("r=2")
        editor.get_by_role("button", name="替换所选公式").click()
        repaired = r"已知\(r=2\)，求面积。" + "\n" + r"\(" + source + r"\)"
        expect_question(field, repaired)
        send.click()
        assert page.evaluate("window.lastDraft.text") == repaired

        # Both editor modes accept a direct rich paste; ambiguous text uses the chosen layout
        # at the selection, without copying the flattened text or placeholder commands into the draft.
        for mode in ("LaTeX", "可视化"):
            page.get_by_role("button", name="编辑公式", exact=True).click()
            if mode == "LaTeX":
                editor.get_by_role("button", name=mode, exact=True).click()
                target = source_input
            else:
                target = editor.locator("math-field")
            expect(target).to_be_visible()
            paste(target, mixed_clipboard)
            editor.get_by_role("button", name="用分式", exact=True).click()
            editor.get_by_role("button", name="插入题目").click()
            check_limit(question_source(field))
            page.get_by_role("button", name="编辑公式", exact=True).click()
            if mode == "LaTeX":
                editor.get_by_role("button", name=mode, exact=True).click()
            paste(target, {"text/html": rendered[1], "text/plain": flat})
            editor.get_by_role("button", name="插入题目").click()
            check_limit(question_source(field))

        # Two consecutive clicks on the same blank template leave the first slot selected.
        # Source mode shows editable single-character boxes and Tab visits them in order.
        page.get_by_role("button", name="编辑公式", exact=True).click()
        editor.get_by_role("button", name="LaTeX", exact=True).click()
        for _ in range(2):
            editor.get_by_role("button", name="极限", exact=True).click()
        expect(source_input).to_have_value(r"\lim_{⬚\to ⬚}⬚")
        expect(editor.get_by_role("button", name="插入题目")).to_be_disabled()
        source_input.press("x")
        source_input.press("Tab")
        source_input.press("0")
        source_input.press("Tab")
        editor.get_by_role("button", name="分式", exact=True).click()
        page.keyboard.type(r"\sin(3x)")
        source_input.press("Tab")
        source_input.press("x")
        expect(source_input).to_have_value(source)
        editor.get_by_role("button", name="插入题目").click()
        check_limit(r"\(" + source + r"\)")

        page.get_by_role("button", name="编辑公式", exact=True).click()
        for _ in range(2):
            editor.get_by_role("button", name="极限", exact=True).click()
        mathfield = editor.locator("math-field")
        assert mathfield.evaluate(r"""f => f.getValue('latex-expanded').match(/\\lim\b/g).length""") == 1
        expect(editor.get_by_role("button", name="插入题目")).to_be_disabled()
        editor.get_by_role("button", name="取消", exact=True).click()
        expect_question(field, "")

        # Correct a screenshot transcription returned by OCR and the same source
        # entered in the formula dialog, without changing neighboring Chinese text.
        page.route("**/api/recognize-question", lambda route: route.fulfill(json={"text": r"\(" + wrong + r"\)"}))
        field.fill("求的值。")
        select_question(field, 1, 1)
        paste(field, {}, screenshot=True)
        check_limit("求" + corrected + "的值。")
        page.get_by_role("button", name="编辑公式", exact=True).click()
        editor.get_by_role("button", name="LaTeX", exact=True).click()
        source_input.fill(wrong)
        editor.get_by_role("button", name="插入题目").click()
        check_limit(corrected)

        # The one rendered field supports continued typing, Enter, edit/undo,
        # tab switching, and a lossless clipboard round trip of both prose and formulas.
        field.focus()
        page.keyboard.type("$$x^2$")
        expect(field.locator("button[data-tex]")).to_have_count(0)
        page.keyboard.type("$")
        expect(field.locator(".katex-display")).to_have_count(1)
        check_send("$$x^2$$")
        for method in ("type", "paste"):
            expression = "$a$$b$$$c$$$$d$$"
            if method == "type":
                field.focus()
                page.keyboard.type(expression)
            else:
                paste(field, {"text/plain": expression})
            expect(field.locator("button[data-tex]")).to_have_count(4)
            expect(field.locator(".katex-display")).to_have_count(2)
            assert field.locator("button[data-tex]").evaluate_all("nodes => nodes.map(n => n.dataset.tex)") == ["$a$", "$b$", "$$c$$", "$$d$$"]
            send.click()
            assert page.evaluate("window.lastDraft.text") == expression

        field.fill("第一题")
        field.press("End")
        field.press("Enter")
        page.keyboard.type(r"$x_1$")
        page.keyboard.insert_text(" 的值。")
        composed = "第一题\n$x_1$ 的值。"
        expect_question(field, composed)
        field.get_by_role("button", name="编辑公式 x_1", exact=True).click()
        editor.get_by_role("button", name="LaTeX", exact=True).click()
        source_input.fill(r"x_2")
        editor.get_by_role("button", name="替换所选公式").click()
        changed = composed.replace("x_1", "x_2")
        expect_question(field, changed)
        field.press("ControlOrMeta+z")
        expect_question(field, composed)
        field.press("ControlOrMeta+Shift+z")
        expect_question(field, changed)
        page.get_by_role("tab", name="备选题").click()
        page.get_by_role("tab", name="自备题").click()
        expect_question(field, changed)
        field.press("ControlOrMeta+a")
        clipboard = field.evaluate("""f => {
          const data = new DataTransfer();
          f.dispatchEvent(new ClipboardEvent("cut", { clipboardData: data, bubbles: true, cancelable: true }));
          return Object.fromEntries([...data.types].map(type => [type, data.getData(type)]));
        }""")
        assert clipboard["text/plain"] == changed
        expect_question(field, "")
        paste(field, clipboard)
        check_send(changed)

        # Fill all four slots of a quotient limit in each editor and send the custom formula.
        for mode in ("可视化", "LaTeX"):
            page.get_by_role("button", name="编辑公式", exact=True).click()
            if mode == "LaTeX":
                editor.get_by_role("button", name=mode, exact=True).click()
            template = editor.get_by_role("button", name="分式极限", exact=True)
            expect(template.locator("math").get_by_text("□", exact=True)).to_have_count(4)
            template.click()
            if mode == "LaTeX":
                expect(source_input).to_have_value(r"\lim_{⬚\to ⬚}\frac{⬚}{⬚}")
            else:
                assert mathfield.evaluate("f => f.getValue('latex-expanded')").count(r"\placeholder{}") == 4
            insert = editor.get_by_role("button", name="插入题目")
            approach = "infty" if mode == "可视化" else r"\infty"
            for index, operand in enumerate(("t", approach, "2t^2-t+5", "4t^2+3t-1")):
                expect(insert).to_be_disabled()
                if index:
                    page.keyboard.press("Tab")
                page.keyboard.type(operand)
            if mode == "可视化":
                check_editor_limit(False)
                editor.get_by_label("独占一行").check()
                check_editor_limit(True)
                editor.get_by_label("独占一行").uncheck()
            insert.click()
            expect(field.locator("msub > :nth-child(2)")).to_have_text("t→∞")
            expect(field.locator("mfrac > *")).to_have_text(["2t2−t+5", "4t2+3t−1"])
            expect(field.locator("mfrac msup")).to_have_text(["t2", "t2"])
            assert r"\displaylimits" not in question_source(field)
            check_send(question_source(field))

        # The typed limit shortcut and the source editor preserve their lower bounds.
        page.get_by_role("button", name="编辑公式", exact=True).click()
        mathfield = editor.locator("math-field")
        mathfield.focus()
        page.keyboard.type("limx")
        page.keyboard.press("Tab")
        page.keyboard.type("0")
        check_editor_limit(False)
        editor.get_by_role("button", name="插入题目").click()
        expect(page.locator("msub > :nth-child(2)")).to_have_text("x→0")
        check_send(question_source(field))
        for operator in ("liminf", "limsup"):
            page.get_by_role("button", name="编辑公式", exact=True).click()
            editor.get_by_role("button", name="LaTeX", exact=True).click()
            source_input.fill("\\" + operator + r"_{n\to\infty}a_n")
            editor.get_by_role("button", name="可视化", exact=True).click()
            mathfield.press("End")
            page.keyboard.type("z")
            editor.get_by_role("button", name="插入题目").click()
            assert r"_{n\to\infty}" in question_source(field)
            check_send(question_source(field))

        # Course templates use the same notation downstream, including a double prime.
        page.get_by_role("button", name="编辑公式", exact=True).click()
        editor.get_by_label("公式分类").select_option(label="常微分方程")
        editor.get_by_role("button", name="二阶线性方程", exact=True).click()
        editor.get_by_role("button", name="插入题目").click()
        assert r"\prime\prime" in question_source(field)
        check_send(question_source(field))

        page.get_by_role("button", name="编辑公式", exact=True).click()
        editor.get_by_label("公式分类").select_option(label="希腊字母")
        editor.get_by_role("button", name="λ", exact=True).click()
        editor.get_by_role("button", name="插入题目").click()
        assert r"\lambda" in question_source(field)
        check_send(question_source(field))

        # Upload a rendered question, then use the OCR response shown in the screenshot.
        recognized = r"求极限 \(\lim_{x \to 0} \frac{\sin(3x)}{x}\)。"
        field.fill(recognized)
        image_file = {"name": "limit.png", "mimeType": "image/png", "buffer": field.locator("p").screenshot()}
        custom_draft = "自备题 $x_1$。"
        field.fill(custom_draft)
        page.get_by_role("tab", name="图片题").click()
        upload = page.locator("input[type=file]")
        image_field = page.get_by_role("textbox", name="图片题识别结果")
        page.route("**/api/recognize-question", lambda route: route.fulfill(json={"text": recognized}))
        page.route("**/api/recognize-question", lambda route: route.fulfill(
            status=502, json={"error": "没有识别出题面"}), times=1)
        upload.set_input_files(image_file)
        expect(page.get_by_role("alert")).to_have_text("没有识别出题面")
        expect(send).to_be_disabled()
        upload.set_input_files(image_file)
        expect(page.get_by_role("img", name="上传的题目图片")).to_be_visible()
        expect_question(image_field, recognized)
        check_limit_rendering(image_field)
        expect(image_field.locator("msub > :nth-child(2)")).to_have_text("x→0")

        # The editable OCR result survives clearing, undo and switching to an independent custom draft.
        image_field.press("ControlOrMeta+a")
        image_field.press("Backspace")
        expect_question(image_field, "")
        expect(send).to_be_disabled()
        image_field.press("ControlOrMeta+z")
        expect_question(image_field, recognized)
        image_field.get_by_role("button", name="编辑公式", exact=False).click()
        editor.get_by_role("button", name="LaTeX", exact=True).click()
        replacement = r"\lim_{t\to\infty}\frac{2t+1}{t}"
        source_input.fill(replacement)
        editor.get_by_role("button", name="替换所选公式").click()
        revised = r"求极限 \(" + replacement + r"\)。"
        expect_question(image_field, revised)
        page.get_by_role("tab", name="自备题").click()
        expect_question(field, custom_draft)
        page.get_by_role("tab", name="图片题").click()
        expect_question(image_field, revised)
        expect(image_field.locator("mfrac > *")).to_have_text(["2t+1", "t"])
        send.click()
        assert page.evaluate("[window.lastDraft.source, window.lastDraft.text]") == ["image", revised]
        expect(image_field).to_have_count(0)
        expect(send).to_be_disabled()
        browser.close()


if __name__ == "__main__":
    test_clipboard()
