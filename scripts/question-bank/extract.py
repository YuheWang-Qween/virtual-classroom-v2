"""
教材习题切题：从有文字层的教材 PDF 中切出每道练习 / 习题，生成题目文本 + 题目截图。

用法：
  pnpm tsx scripts/question-bank/dump-catalog.ts > /tmp/qb-catalog.json
  python scripts/question-bank/extract.py /tmp/qb-catalog.json j7a j7b ...   （不写册别则处理全部 10 册）

输出（供网站登录后读取）：
  content/question-bank/{册别}.json          题目列表
  content/question-bank/img/{册别}/{题号}.webp 题目截图（含公式与插图，题面以截图为准）

识别规则：
  - 题组开始：「练习」标签、「习题X.Y」、「复习参考题N」/「复习题N」
  - 题组结束：思考 / 探究 / 阅读与思考 等非习题栏目、节标题、章标题、小结、数学活动等
  - 每道题以行首「１．」「２．」…开始，到下一题或题组结束为止，可跨页
  - 习题内的「复习巩固 / 综合运用 / 拓广探索」作为题目层次标签
  - 依赖：PyMuPDF（fitz）、Pillow
"""

import io
import json
import os
import re
import sys

import fitz  # PyMuPDF
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TEXTBOOK_DIR = os.path.join(ROOT, "content", "textbooks")
OUT_DIR = os.path.join(ROOT, "content", "question-bank")
TEXT_BOOKS = ["j7a", "j7b", "j8a", "j8b", "j9a", "s1a", "s1b", "s2a", "s2b", "s2c"]

FW = str.maketrans("０１２３４５６７８９．（）＋－＝＜＞，：；？！", "0123456789.()+-=<>,:;?!")
LOWER = "犪犫犮犱犲犳犵犺犻犼犽犾犿狀狅狆狇狉狊狋狌狏狑狓狔狕"
UPPER = "犃犅犆犇犈犉犌犎犐犑犓犔犕犖犗犘犙犚犛犜犝犞犠犡犢犣"
SYMBOLS = {c: chr(ord("a") + i) for i, c in enumerate(LOWER)}
SYMBOLS.update({c: chr(ord("A") + i) for i, c in enumerate(UPPER)})
SYMBOLS.update({"槡": "√", "": ".", "": "*"})

# 标签字体中的乱码 → 栏目名（同一套教材通用）
LABELS = {
    "ጷ˸": "练习",
    "ܭ˸ ڍ": "复习巩固",
    "፬Ռᤂၹ": "综合运用",
    "ጊ": "拓广探索",
}
STOP_LABELS = {"Ꮶ", "ᕊ5", "ᣏ/", "ቃ", "᫞឴ˁ Ꮶ"}  # 思考 / 探究 / 阅读与思考 等
STOP_WORDS = re.compile(r"^(小\s*结|数学活动|阅读与思考|探究与发现|信息技术应用|文献阅读|综合与实践|数学建模|数学探究|图说数学史|归\s*纳|观\s*察|思\s*考|探\s*究|本章知识结构|回顾与思考|部分中英文词汇索引|活动\s*\d)")
GAP_STOP = 60  # 同一题内相邻两行间距超过此值（pt），视为题组已结束
SET_START = re.compile(r"^(习\s*题|复习参考题|复习题)\s*(\d+(?:\.\d+)?)")
ITEM_START = re.compile(r"^([1-9]\d?)\.(?!\d)\s*(?=\S)")
# 题号后紧跟数字（如「3．7的相反数」）时与小数无法区分，只在题号列且为下一个题号时才认
ITEM_START_LOOSE = re.compile(r"^([1-9]\d?)\.(?=\d)")
CHAPTER = re.compile(r"^第[一二三四五六七八九十]+章")
SECTION_HEAD = re.compile(r"^\d+\.\d+(?:\.\d+)?\s+\S")


def decode_set_glyph(raw: str):
    """初中「习题」横幅：编号用控制字符编码，0x11+n 表示数字 n，0x0f 表示小数点。"""
    if not raw or any(ord(c) >= 0x20 for c in raw):
        return None
    out = ""
    for c in raw:
        o = ord(c)
        if o == 0x0F:
            out += "."
        elif 0x11 <= o <= 0x1A:
            out += str(o - 0x11)
        else:
            return None
    return out if re.fullmatch(r"\d+(\.\d+)?", out) else None


BANNER_FONTS = ("FZHTJW", "FZLTHJW", "FZHTK", "FZLTZHJW", "FZLTZH", "FZCHJW", "FZZHJW")


def is_other_banner(line, raw) -> bool:
    """栏目横幅（思考、探究、阅读与思考、数学活动……）：横幅字体、乱码文字、不是习题栏目。"""
    return line["font"].startswith(BANNER_FONTS) and line["size"] >= 11.5 and raw not in LABELS


def is_body_text(line) -> bool:
    """正文（非习题）行：宋体 / 仿宋 / 黑体正文字号。习题文字字号更小或用楷体、数字字体。"""
    return line["font"].startswith(("SSJ", "FSJ", "HTJ")) and line["size"] >= 23.0


def clean(text: str) -> str:
    text = "".join(SYMBOLS.get(c, c) for c in text).translate(FW)
    return re.sub(r"[ 　]+", " ", text).strip()


def page_lines(page):
    """页面上的文本行：(y0, y1, x0, x1, 文本, 字体, 字号)。"""
    lines = []
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            spans = [s for s in line["spans"] if s["text"].strip()]
            if not spans:
                continue
            raw = "".join(s["text"] for s in spans).strip()
            x0, y0, x1, y1 = line["bbox"]
            lines.append({"y0": y0, "y1": y1, "x0": x0, "x1": x1, "raw": raw, "text": clean(raw), "font": spans[0]["font"], "size": spans[0]["size"]})
    lines.sort(key=lambda l: (round(l["y0"] / 3), l["x0"]))
    return lines


def body_bounds(page, lines):
    """去掉页眉（章名 + 页码）与页脚页码后的正文上下边界。"""
    h = page.rect.height
    top, bottom = 40.0, h - 40.0
    for l in lines:
        if l["y1"] < 75 and re.search(r"第.+章|^\d+$|[一-鿿]+\s*\d+$", l["text"]):
            top = max(top, l["y1"] + 2)
        if l["y0"] > h - 85 and re.fullmatch(r"\d{1,3}", l["text"]):
            bottom = min(bottom, l["y0"] - 4)
    return top, bottom


def figure_boxes(page):
    """页面上的插图区域 (x0, y0, x1, y1)：图片 + 矢量图形；去掉整块底色、通栏边框和细线。"""
    w, h = page.rect.width, page.rect.height
    boxes = []
    for info in page.get_image_info():
        x0, y0, x1, y1 = info["bbox"]
        if (x1 - x0) < w * 0.5 and (y1 - y0) < h * 0.5:
            boxes.append((x0, y0, x1, y1))
    try:
        drawings = page.get_drawings()
    except Exception:
        drawings = []
    for d in drawings:
        r = d["rect"]
        if r.width < w * 0.5 and r.height < h * 0.45 and r.width > 4 and r.height > 4:
            boxes.append((r.x0, r.y0, r.x1, r.y1))
    return boxes


def extend_with_figures(boxes, top, base_bottom, page_bottom, below=0):
    """纳入从本题区域内（或紧接其下 below pt 内）开始的插图，不连锁扩展。"""
    bottom = base_bottom
    for _, y0, _, y1 in boxes:
        if top - 2 <= y0 < base_bottom + below and y1 > bottom and y1 <= min(page_bottom, base_bottom + 260):
            bottom = y1
    return bottom + 4


def lesson_for(page_no, lessons):
    """按 PDF 页码找所属课时（起始页 ≤ 当前页的最后一个课时）。"""
    hit = None
    for les in lessons:
        if les["page"] and les["page"] <= page_no:
            hit = les
    return hit


def render_regions(doc, regions, x0, x1, dpi=130, mask=()):
    """把一道题跨页的若干区域渲染并竖直拼接成一张图；mask 中的文字行（其他题目）涂白。"""
    from PIL import ImageDraw
    scale = dpi / 72
    parts = []
    for pno, y0, y1 in regions:
        if y1 - y0 < 6:
            continue
        clip = fitz.Rect(x0, y0 - 2, x1, y1 + 2)
        pix = doc[pno].get_pixmap(dpi=dpi, clip=clip)
        im = Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGB")
        draw = ImageDraw.Draw(im)
        for mp, my0, my1, mx0, mx1 in mask:
            if mp == pno:
                draw.rectangle([(mx0 - 2 - clip.x0) * scale, (my0 - 1 - clip.y0) * scale, (mx1 + 2 - clip.x0) * scale, (my1 + 1 - clip.y0) * scale], fill="white")
        parts.append(im)
    if not parts:
        return None
    w = max(p.width for p in parts)
    canvas = Image.new("RGB", (w, sum(p.height for p in parts) + 8 * (len(parts) - 1)), "white")
    y = 0
    for p in parts:
        canvas.paste(p, (0, y))
        y += p.height + 8
    buf = io.BytesIO()
    canvas.save(buf, "WEBP", quality=72, method=6)
    return buf.getvalue()


def extract_book(vid, catalog):
    doc = fitz.open(os.path.join(TEXTBOOK_DIR, f"{vid}.pdf"))
    lessons = next(v for v in catalog if v["id"] == vid)["lessons"]
    first_page = min(l["page"] for l in lessons if l["page"])
    img_dir = os.path.join(OUT_DIR, "img", vid)
    os.makedirs(img_dir, exist_ok=True)
    for f in os.listdir(img_dir):
        os.remove(os.path.join(img_dir, f))

    pages = []
    for pno in range(len(doc)):
        lines = page_lines(doc[pno])
        top, bottom = body_bounds(doc[pno], lines)
        pages.append({"lines": [l for l in lines if top <= l["y0"] <= bottom], "top": top, "bottom": bottom, "w": doc[pno].rect.width})

    figures = [figure_boxes(doc[pno]) for pno in range(len(doc))]
    items = []
    active = None  # 当前题组 {kind, setNo, tier}
    current = None  # 当前题 {regions: [[pno, y0, y1]], texts, ...}

    def close_item(end_pno=None, end_y=None, by_next=False):
        nonlocal current
        if current is None:
            return
        current["byNext"] = by_next
        if end_pno is not None:
            last = current["regions"][-1]
            if last[0] == end_pno:
                last[2] = end_y
        items.append(current)
        current = None

    for pno in range(first_page - 1, len(doc)):
        pg = pages[pno]
        # 跨页续题：上一题在新页从正文顶部开始（一道题最多跨 2 页，防止漏判结束时一直延续）
        if current is not None:
            first = pg["lines"][0] if pg["lines"] else None
            # 新页第一行须像本题的延续（下一题号，或在题号列 / 续行列），否则题组已在上一页结束
            looks_continued = first is not None and (
                ITEM_START.match(first["text"]) or abs(first["x0"] - current["x"]) < 8 or abs(first["x0"] - current.get("cx", current["x"] + 16)) < 8
            ) and not is_body_text(first)
            if len(current["regions"]) >= 2 or not looks_continued:
                close_item()
                active = None
            else:
                current["regions"].append([pno, pg["top"], pg["bottom"]])
        for l in pg["lines"]:
            raw, text = l["raw"], l["text"]
            label = LABELS.get(raw)
            set_match = SET_START.match(text)
            glyph_set = decode_set_glyph(raw) if l["font"].startswith("FZLTZHJW") else None
            is_stop = (
                raw in STOP_LABELS
                or (is_other_banner(l, raw) and not glyph_set)
                or "人民教育出版社" in text or "电子邮箱" in text
                or (STOP_WORDS.match(text) and len(text) <= 14 and l["x0"] < pg["w"] * 0.45)
                or CHAPTER.match(text)
                or (SECTION_HEAD.match(text) and l["size"] >= 26)
                or (active is not None and is_body_text(l) and not set_match)
            )
            if label == "练习" or set_match or glyph_set:
                close_item(pno, l["y0"] - 2)
                if label == "练习":
                    kind, set_no = "练习", None
                elif glyph_set:
                    # 初中横幅：带小数点为「习题X.Y」，否则为章末「复习题N」
                    kind, set_no = ("习题" if "." in glyph_set else "复习题"), glyph_set
                else:
                    kind = "习题" if set_match.group(1).replace(" ", "") == "习题" else "复习参考题"
                    set_no = set_match.group(2)
                active = {"kind": kind, "setNo": set_no, "tier": None}
                continue
            if label in ("复习巩固", "综合运用", "拓广探索") and active:
                close_item(pno, l["y0"] - 2)
                active["tier"] = label
                continue
            if is_stop:
                close_item(pno, l["y0"] - 2)
                active = None
                continue
            if active is None:
                continue
            if current is not None and current["lines"]:
                prev = current["lines"][-1]
                gap_has_figure = any(fy0 < l["y0"] and fy1 > prev[2] for _, fy0, _, fy1 in figures[pno])
                if prev[0] == pno and l["y0"] - prev[2] > GAP_STOP and not gap_has_figure:
                    close_item()
                    active = None
                    continue
            m = ITEM_START.match(text)
            if not m and current is not None:
                loose = ITEM_START_LOOSE.match(text)
                if loose and int(loose.group(1)) == current["num"] + 1 and abs(l["x0"] - current["x"]) < 4:
                    m = loose
            # 题号须在正文左侧（排除表格、图中的数字）
            if m and l["x0"] < pg["w"] * 0.3:
                close_item(pno, l["y0"] - 2, by_next=True)
                les = lesson_for(pno + 1, lessons)
                current = {
                    "kind": active["kind"], "setNo": active["setNo"], "tier": active["tier"], "num": int(m.group(1)),
                    "page": pno + 1, "lessonId": les["id"] if les else None, "regions": [[pno, l["y0"], pg["bottom"]]], "texts": [], "lines": [], "x": l["x0"],
                }
            if current is not None:
                if len(current["lines"]) == 1 and "cx" not in current:
                    current["cx"] = l["x0"]  # 续行（第二行）缩进位置
                current["texts"].append(text)
                current["lines"].append((pno, l["y0"], l["y1"], l["x0"], l["x1"]))
        # 一页结束：没有续题标记时，题目保持到下一页继续
    close_item()

    # 生成题目记录与截图
    out = []
    for idx, it in enumerate(items, 1):
        x0 = 30
        x1 = pages[it["regions"][0][0]]["w"] - 30
        regions = []
        n = len(it["regions"])
        for k, (pno, y0, y_end) in enumerate(it["regions"]):
            ys = [ln for ln in it["lines"] if ln[0] == pno]
            if not ys:
                continue  # 只有空白的续页
            top = min(y0, min(ln[1] for ln in ys))
            text_bottom = max(ln[2] for ln in ys)
            if k == n - 1 and it.get("byNext"):
                # 下面紧跟下一题：区域到下一题开头为止，再纳入并排的插图
                bottom = extend_with_figures(figures[pno], top, y_end, pages[pno]["bottom"])
            else:
                # 题组最后一题 / 跨页前段：只到本题文字末尾 + 旁边或紧接其下的插图
                bottom = extend_with_figures(figures[pno], top, text_bottom, pages[pno]["bottom"])
            regions.append([pno, top, bottom])
        # 区域内属于其他题目的文字涂白（插图较高时会带到下一题开头）
        others = [ln for o in items if o is not it for ln in o["lines"] if any(ln[0] == r[0] and r[1] - 1 <= ln[1] <= r[2] for r in regions)]
        img = render_regions(doc, regions, x0, x1, mask=others)
        if img is None:
            continue
        qid = f"{vid}-{idx:04d}"
        with open(os.path.join(img_dir, f"{qid}.webp"), "wb") as f:
            f.write(img)
        text = "\n".join(it["texts"])
        text = re.sub(r"\(第\s*\d+\s*题\)", "", text)
        text = re.sub(r"^\d{1,2}\.\s*", "", text).strip()
        out.append({
            "id": qid, "kind": it["kind"], "setNo": it["setNo"], "tier": it["tier"], "num": it["num"],
            "page": it["page"], "lessonId": it["lessonId"], "text": text,
            "hasFigure": bool(re.search(r"如图|图\s*\d|下图|右图|表\s*\d|下表", text)),
        })
    with open(os.path.join(OUT_DIR, f"{vid}.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0)
    return out


def main():
    catalog = json.load(open(sys.argv[1], encoding="utf-8"))
    books = sys.argv[2:] or TEXT_BOOKS
    os.makedirs(OUT_DIR, exist_ok=True)
    for vid in books:
        qs = extract_book(vid, catalog)
        kinds = {}
        for q in qs:
            kinds[q["kind"]] = kinds.get(q["kind"], 0) + 1
        no_lesson = sum(1 for q in qs if not q["lessonId"])
        print(f"{vid}: {len(qs)} 题 {kinds} 未归课时 {no_lesson}")


if __name__ == "__main__":
    main()
