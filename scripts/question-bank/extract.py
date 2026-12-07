"""
教材习题切题：从有文字层的教材 PDF 中切出每道练习 / 习题，生成题目文本 + 题目截图。

用法：
  pnpm tsx scripts/question-bank/dump-catalog.ts > /tmp/qb-catalog.json
  python scripts/question-bank/extract.py /tmp/qb-catalog.json j7a j7b ...   （不写册别则处理全部 10 册）

输出（供网站登录后读取）：
  content/question-bank/{册别}.json          题目列表
  content/question-bank/img/{册别}/{题号}.webp 题目截图（供维护时核对公式与插图）

识别规则：
  - 题组开始：「练习」标签、「习题X.Y」、「复习参考题N」/「复习题N」
  - 题组结束：思考 / 探究 / 阅读与思考 等非习题栏目、节标题、章标题、小结、数学活动等
  - 每道题以行首「１．」「２．」…开始，到下一题或题组结束为止，可跨页
  - 习题内的「复习巩固 / 综合运用 / 拓广探索」作为题目层次标签
  - 依赖：PyMuPDF（fitz）、Pillow
"""

import argparse
import io
import json
import os
import re

import fitz  # PyMuPDF
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TEXTBOOK_DIR = os.path.join(ROOT, "content", "textbooks")
OUT_DIR = os.path.join(ROOT, "content", "question-bank")
TEXT_BOOKS = ["j7a", "j7b", "j8a", "j8b", "j9a", "s1a", "s1b", "s2a", "s2b", "s2c"]
LEGACY_BOOKS = {"j7a", "s1a"}
SECTION_BREAKS = {
    "j7b": {119: 50},
    "j8a": {61: 50},
    "j8b": {104: 262},
    "j9a": {173: 50},
}

FW = str.maketrans("０１２３４５６７８９．（）＋－＝＜＞，：；？！", "0123456789.()+-=<>,:;?!")
LOWER = "犪犫犮犱犲犳犵犺犻犼犽犾犿狀狅狆狇狉狊狋狌狏狑狓狔狕"
UPPER = "犃犅犆犇犈犉犌犎犐犑犓犔犕犖犗犘犙犚犛犜犝犞犠犡犢犣"
SYMBOLS = {c: chr(ord("a") + i) for i, c in enumerate(LOWER)}
SYMBOLS.update({c: chr(ord("A") + i) for i, c in enumerate(UPPER)})
SYMBOLS.update({"槡": "√", "": ".", "": "*"})
CAPTION = re.compile(r"\(\s*第\s*(\d{1,2})\s*题\s*\)")
TEXT_FLAGS = fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES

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


def fraction_rules(page):
    rules = {}
    for drawing in page.get_drawings():
        if len(drawing["items"]) != 1 or drawing["items"][0][0] != "l":
            continue
        rect = drawing["rect"]
        if rect.height < 0.1 and 3 < rect.width < 65:
            rules.setdefault(int(rect.y0), []).append(rect)
    return rules


def fraction_at_rule(chars, index, rule):
    char, font, size = chars[index]
    baseline = char["origin"][1]
    numerator, denominator = [], []
    for position, (other, other_font, other_size) in enumerate(chars):
        center = (other["bbox"][0] + other["bbox"][2]) / 2
        vertical = other["origin"][1] - baseline
        if not rule.x0 <= center <= rule.x1 or not -1 <= vertical <= size * 0.82:
            continue
        if other_font != font or abs(other_size - size) > 0.2 or not re.fullmatch("[0-9]", clean(other["c"])):
            return None
        if abs(vertical / size) < 0.03:
            numerator.append(position)
        elif 0.47 < vertical / size < 0.74:
            denominator.append(position)
        else:
            return None
    positions = numerator + denominator
    if not numerator or not denominator or positions != list(range(index, index + len(positions))):
        return None
    expected_width = size * (0.24 * max(len(numerator), len(denominator)) + 0.14)
    if not 0.6 < rule.width / expected_width < 1.4:
        return None
    values = ["".join(clean(chars[position][0]["c"]) for position in row) for row in (numerator, denominator)]
    return positions, r"\frac{%s}{%s}" % tuple(values)


def numeric_fraction(chars, index, rules):
    char, _, size = chars[index]
    left, baseline = char["origin"]
    center = (left + char["bbox"][2]) / 2
    for height in range(int(baseline), int(baseline + size * 0.18) + 1):
        for rule in rules.get(height, []):
            if rule.x0 <= center <= rule.x1 and (found := fraction_at_rule(chars, index, rule)):
                return found
    return None


def fractional_power(chars, index, positions, value):
    start = index
    if start and clean(chars[start - 1][0]["c"]) in ("-", "+"):
        start -= 1
    if not start:
        return None
    base, font, size = chars[start - 1]
    if not font.startswith(("E-BX", "E-BZ")) or not re.fullmatch("[a-zA-Z0-9]", clean(base["c"])):
        return None
    top, _, small = chars[index]
    bottom = chars[positions[-1]][0]
    gap = (chars[start][0]["origin"][0] - base["bbox"][2]) / size
    rise = (base["origin"][1] - bottom["origin"][1]) / size
    if not (-0.30 < gap < 0.25 and 0.38 < small / size < 0.56 and 0.06 < rise < 0.36):
        return None
    if start < index:
        sign = chars[start][0]
        if not top["origin"][1] < sign["origin"][1] < bottom["origin"][1]:
            return None
        value = clean(sign["c"]) + value
    base_start = start - 1
    if clean(base["c"]).isdigit():
        while base_start:
            previous, previous_font, previous_size = chars[base_start - 1]
            advance = (chars[base_start][0]["origin"][0] - previous["origin"][0]) / size
            if previous_font != font or abs(previous_size - size) > 0.2 or not 0 < advance < 0.4:
                break
            if abs(previous["origin"][1] - base["origin"][1]) > 0.3 or not clean(previous["c"]).isdigit():
                break
            base_start -= 1
    base_text = "".join(clean(chars[position][0]["c"]) for position in range(base_start, start))
    return base_start, base_text + "^{" + value + "}"


def digit_scripts(chars, output, covered):
    for index, (char, font, size) in enumerate(chars):
        if index == 0 or index in covered or index - 1 in covered or not font.startswith("E-BZ") or not re.fullmatch("[0-9]", clean(char["c"])):
            continue
        previous, previous_font, previous_size = chars[index - 1]
        if not previous_font.startswith(("E-BX", "E-BZ")) or not re.fullmatch("[a-zA-Z0-9)]", clean(previous["c"])):
            continue
        offset = (char["origin"][1] - previous["origin"][1]) / previous_size
        if not 0.48 < size / previous_size < 0.68 or abs(char["origin"][0] - previous["bbox"][2]) > previous_size * 0.3:
            continue
        if -0.35 < offset < -0.12:
            digits = "⁰¹²³⁴⁵⁶⁷⁸⁹"
        elif 0.04 < offset < 0.3:
            digits = "₀₁₂₃₄₅₆₇₈₉"
        else:
            continue
        end = index + 1
        while end < len(chars) and abs(chars[end][0]["origin"][1] - char["origin"][1]) < 0.45 and abs(chars[end][2] - size) < 0.2:
            end += 1
        if all(re.fullmatch("[0-9]", clean(chars[position][0]["c"])) and position not in covered for position in range(index, end)):
            for position in range(index, end):
                output[position] = digits[int(clean(chars[position][0]["c"]))]


def separate_numeric_columns(chars, output, covered):
    start = len(chars)
    while start and re.fullmatch(r"[0-9.+-]?", clean(chars[start - 1][0]["c"])):
        start -= 1
    positions = [index for index in range(start, len(chars)) if clean(chars[index][0]["c"])]
    if len(positions) < 3 or covered.intersection(positions):
        return
    first, _, size = chars[positions[0]]
    columns = [[]]
    for index in positions:
        char, _, char_size = chars[index]
        if abs(char_size - size) > 0.2 or abs(char["origin"][1] - first["origin"][1]) > size * 0.04:
            return
        if columns[-1] and char["origin"][0] - chars[columns[-1][-1]][0]["origin"][0] > size * 0.48:
            columns.append([])
        columns[-1].append(index)
    if len(columns) < 3 or sum(len(column) > 1 for column in columns) < 2:
        return
    values = ["".join(clean(output[pos]) for pos in column) for column in columns]
    if not all(re.fullmatch(r"[+-]?\d+(?:\.\d+)?", value) for value in values):
        return
    for column in columns if start else columns[1:]:
        output[column[0]] = " " + output[column[0]]


def positioned_math(spans, rules):
    chars = [(char, span["font"], span["size"]) for span in spans for char in span["chars"]]
    output = [char["c"] for char, _, _ in chars]
    covered = set()
    for index, (char, font, _) in enumerate(chars):
        if index in covered or not font.startswith("E-BZ") or not re.fullmatch("[0-9]", clean(char["c"])):
            continue
        if found := numeric_fraction(chars, index, rules):
            positions, value = found
            start = index
            power = fractional_power(chars, index, positions, value)
            if power and not covered.intersection(range(power[0], index)):
                start, value = power
            end = positions[-1] + 1
            output[start:end] = [r"\(" + value + r"\)"] + [""] * (end - start - 1)
            covered.update(range(start, end))
    digit_scripts(chars, output, covered)
    separate_numeric_columns(chars, output, covered)
    return clean("".join(output))


def page_lines(page):
    """页面上的文本行：(y0, y1, x0, x1, 文本, 字体, 字号)。"""
    lines = []
    rules = fraction_rules(page)
    for block in page.get_text("rawdict", flags=TEXT_FLAGS)["blocks"]:
        for line in block.get("lines", []):
            spans = [span for span in line["spans"] if any(char["c"].strip() for char in span["chars"])]
            if not spans:
                continue
            raw = "".join(char["c"] for span in spans for char in span["chars"]).strip()
            x0, y0, x1, y1 = line["bbox"]
            lines.append({"y0": y0, "y1": y1, "x0": x0, "x1": x1, "raw": raw, "text": clean(raw), "display": positioned_math(spans, rules), "font": spans[0]["font"], "size": spans[0]["size"]})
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


def render_regions(doc, regions, x0=None, x1=None, dpi=130, mask=()):
    """把一道题跨页的若干区域渲染并竖直拼接成一张图；mask 中的文字行（其他题目）涂白。"""
    from PIL import ImageDraw
    scale = dpi / 72
    parts = []
    for pno, y0, y1, *horizontal in regions:
        if y1 - y0 < 6:
            continue
        left, right = horizontal or (x0, x1)
        clip = fitz.Rect(left, y0 - 2, right, y1 + 2)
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


def section_number(line):
    if line["font"].startswith(("E-HZ", "E-F59")) and line["size"] >= 24:
        return re.match(r"^\*?(\d+\.\d+(?:\.\d+)?)(?!\d)", line["text"])
    return None


def lesson_at_group(page_no, marker, pages, lessons, set_no):
    if set_no:
        matches = [lesson for lesson in lessons if lesson["page"] <= page_no and (
            lesson["title"].split()[0] == set_no or lesson["title"].startswith(f"{set_no}.")
        )]
        if matches:
            return matches[-1]
    prior = lesson_for(page_no - 1, lessons)
    on_page = [lesson for lesson in lessons if lesson["page"] == page_no]
    for lesson in on_page:
        number = lesson["title"].split()[0]
        headings = [line for line in pages[page_no - 1]["lines"] if (match := section_number(line)) and match[1] == number]
        if not headings or headings[0]["y0"] < marker["y0"]:
            prior = lesson
    return prior


def next_item_number(line, active, page_no, width):
    starred = line["text"].startswith("*")
    if (not starred and not line["font"].startswith("E-BZ")) or line["x0"] >= width * 0.2:
        return None
    match = re.match(r"^\*?\s*([1-9]\d?)\.", line["text"])
    if not match or int(match[1]) != active["nextNum"]:
        return None
    if active.get("page") == page_no and abs(line["x0"] - active["x"]) > 4 and not starred:
        if not (active["kind"] == "练习" and 14 < line["x0"] - active["x"] < 23 and len(line["text"]) >= 10):
            return None
    return int(match[1])


def page_captions(page):
    captions = []
    for block in page.get_text("rawdict", flags=TEXT_FLAGS)["blocks"]:
        for line in block.get("lines", []):
            chars = [char for span in line["spans"] for char in span["chars"]]
            text = "".join(char["c"] for char in chars).translate(FW)
            for match in CAPTION.finditer(text):
                boxes = [char["bbox"] for char in chars[match.start():match.end()]]
                captions.append((int(match[1]), fitz.Rect(min(b[0] for b in boxes), min(b[1] for b in boxes),
                                                          max(b[2] for b in boxes), max(b[3] for b in boxes))))
    return captions


def figure_region(page, caption, neighbors, lines):
    center = (caption.x0 + caption.x1) / 2
    width = page.rect.width
    left, right = max(30, center - width * 0.26), min(width - 30, center + width * 0.26)
    top = max(40, caption.y0 - 160)
    for other in neighbors:
        other_center = (other.x0 + other.x1) / 2
        if abs(other.y0 - caption.y0) < 9 and abs(center - other_center) > 10:
            if other_center < center:
                left = max(left, (other_center + center) / 2)
            else:
                right = min(right, (other_center + center) / 2)
        elif other.y1 < caption.y0 and abs(other_center - center) < width * 0.13:
            top = max(top, other.y1 - 3)
    for line in lines:
        if (line["x0"] + 9 < center < line["x1"] - 9 and line["y1"] < caption.y0 - 12
                and line["size"] >= 19 and len(line["text"]) >= 9
                and line["font"].startswith(("E-BZ", "SSJ", "H-SS", "FSJ")) and not CAPTION.search(line["text"])):
            top = max(top, line["y1"] - 3)
    if caption.y0 - top < 14:
        return None
    return [page.number, top, caption.y1, left, right]


def supplement_figures(doc, pages, items, regions_by_item):
    by_page = {}
    for index, item in enumerate(items):
        for pno in range(max(0, item["page"] - 2), max(region[0] for region in item["regions"]) + 1):
            by_page.setdefault(pno, []).append((index, item))
    extras = {}
    for pno, candidates in by_page.items():
        lines = pages[pno]["lines"]
        if not any(CAPTION.search(line["text"]) for line in lines):
            continue
        captions = page_captions(doc[pno])
        for number, caption in captions:
            group = max((item["group"] for _, item in candidates if item["group"] <= (pno, caption.y0)), default=None)
            targets = [(index, item) for index, item in candidates if item["group"] == group and item["num"] == number]
            if not targets:
                continue
            index, item = targets[0]
            if abs(item["page"] - 1 - pno) > 1:
                continue
            region = figure_region(doc[pno], caption, [box for _, box in captions], lines)
            if not region:
                continue
            contained = any(source[0] == pno and source[1] <= region[1] + 7 and source[2] >= caption.y1 - 4
                            for source in regions_by_item[index])
            if not contained:
                extras.setdefault(index, []).append(region)
    return extras


def extract_book(vid, catalog, out_dir=OUT_DIR, index_only=False):
    doc = fitz.open(os.path.join(TEXTBOOK_DIR, f"{vid}.pdf"))
    lessons = [lesson for volume in catalog if volume["id"] == vid for lesson in volume["lessons"] if lesson["page"]]
    first_page = min(lesson["page"] for lesson in lessons)
    expanded = vid not in LEGACY_BOOKS
    img_dir = os.path.join(out_dir, "img", vid)
    if not index_only:
        os.makedirs(img_dir, exist_ok=True)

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
        if current is not None and expanded:
            current["regions"].append([pno, pg["top"], pg["bottom"]])
        elif current is not None:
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
        section_break = SECTION_BREAKS.get(vid, {}).get(pno + 1)
        for l in pg["lines"]:
            raw, text = l["raw"], l["text"]
            if section_break is not None and l["y0"] >= section_break:
                break
            label = LABELS.get(raw)
            set_match = SET_START.match(text)
            glyph_set = decode_set_glyph(raw.removeprefix("ܭ˸ᮥ") if expanded else raw) if l["font"].startswith("FZLTZHJW") else None
            is_stop = (
                raw in STOP_LABELS
                or (is_other_banner(l, raw) and not glyph_set)
                or "人民教育出版社" in text or "电子邮箱" in text
                or (STOP_WORDS.match(text) and len(text) <= 14 and l["x0"] < pg["w"] * 0.45)
                or CHAPTER.match(text)
                or (expanded and raw == "ᦊѬ˗ᔮ ឈ ጊ")
                or (expanded and (section_number(l) or (l["font"].startswith("E-HZ") and l["size"] >= 24 and ITEM_START.match(text))))
                or (SECTION_HEAD.match(text) and l["size"] >= 26)
                or (active is not None and is_body_text(l) and not set_match and (not expanded or l["x0"] < pg["w"] * 0.22))
                or (expanded and re.match(r"^例\s*\d", text) and l["x0"] < pg["w"] * 0.22)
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
                active = {"kind": kind, "setNo": set_no, "tier": None, "nextNum": 1, "group": (pno, l["y0"])}
                if expanded:
                    les = lesson_at_group(pno + 1, l, pages, lessons, set_no)
                    active["lessonId"] = les["id"] if les else None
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
            if not expanded and current is not None and current["lines"]:
                prev = current["lines"][-1]
                gap_has_figure = any(fy0 < l["y0"] and fy1 > prev[2] for _, fy0, _, fy1 in figures[pno])
                if prev[0] == pno and l["y0"] - prev[2] > GAP_STOP and not gap_has_figure:
                    close_item()
                    active = None
                    continue
            if expanded:
                num = next_item_number(l, active, pno, pg["w"])
            else:
                m = ITEM_START.match(text)
                if not m and current is not None:
                    loose = ITEM_START_LOOSE.match(text)
                    if loose and int(loose.group(1)) == current["num"] + 1 and abs(l["x0"] - current["x"]) < 4:
                        m = loose
                num = int(m.group(1)) if m and l["x0"] < pg["w"] * 0.3 else None
            if num is not None:
                close_item(pno, l["y0"] - 2, by_next=True)
                if expanded:
                    lesson_id = active["lessonId"]
                    if not text.startswith("*") or active.get("page") != pno:
                        active.update(x=l["x0"], page=pno)
                    active["nextNum"] = num + 1
                else:
                    les = lesson_for(pno + 1, lessons)
                    lesson_id = les["id"] if les else None
                current = {
                    "kind": active["kind"], "setNo": active["setNo"], "tier": active["tier"], "num": num,
                    "page": pno + 1, "lessonId": lesson_id, "regions": [[pno, l["y0"], pg["bottom"]]], "texts": [], "lines": [], "x": l["x0"], "group": active["group"],
                }
            if current is not None:
                if len(current["lines"]) == 1 and "cx" not in current:
                    current["cx"] = l["x0"]  # 续行（第二行）缩进位置
                current["texts"].append(l["display"])
                current["lines"].append((pno, l["y0"], l["y1"], l["x0"], l["x1"]))
        if section_break is not None:
            close_item(pno, section_break)
            active = None
    close_item()

    regions_by_item = []
    for it in items:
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
            if expanded and pno + 1 in SECTION_BREAKS.get(vid, {}):
                bottom = min(bottom, SECTION_BREAKS[vid][pno + 1] + 2)
            regions.append([pno, top, bottom])
        regions_by_item.append(regions)

    extra_figures = supplement_figures(doc, pages, items, regions_by_item) if expanded and not index_only else {}
    out = []
    for index, (it, regions) in enumerate(zip(items, regions_by_item)):
        x0 = 30
        x1 = pages[it["regions"][0][0]]["w"] - 30
        figures_for_item = extra_figures.get(index, [])
        # 区域内属于其他题目的文字涂白（插图较高时会带到下一题开头）
        qid = f"{vid}-{index + 1:04d}"
        if not index_only:
            others = [ln for o in items if o is not it for ln in o["lines"] if any(ln[0] == r[0] and r[1] - 1 <= ln[1] <= r[2] for r in regions)]
            img = render_regions(doc, regions + figures_for_item, x0, x1, mask=others)
            if img is None:
                raise ValueError(f"{qid}: empty crop at page {it['page']}")
            with open(os.path.join(img_dir, f"{qid}.webp"), "wb") as output:
                output.write(img)
        text = "\n".join(it["texts"])
        text = re.sub(r"\(第\s*\d+\s*题\)", "", text)
        text = re.sub(r"^\*?\s*\d{1,2}\.\s*", "", text).strip()
        out.append({
            "id": qid, "kind": it["kind"], "setNo": it["setNo"], "tier": it["tier"], "num": it["num"],
            "page": it["page"], "lessonId": it["lessonId"], "text": text,
            "hasFigure": bool(figures_for_item or re.search(r"如图|图\s*\d|下图|右图|表\s*\d|下表", text)),
        })
    if not index_only:
        keep = {f"{question['id']}.webp" for question in out}
        for file_name in os.listdir(img_dir):
            if re.fullmatch(rf"{re.escape(vid)}-\d{{4}}\.webp", file_name) and file_name not in keep:
                os.remove(os.path.join(img_dir, file_name))
    with open(os.path.join(out_dir, f"{vid}.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0)
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog")
    parser.add_argument("books", nargs="*", metavar="book")
    parser.add_argument("--out", default=OUT_DIR)
    parser.add_argument("--index-only", action="store_true")
    args = parser.parse_intermixed_args()
    with open(args.catalog, encoding="utf-8") as source:
        catalog = json.load(source)
    books = args.books or TEXT_BOOKS
    if any(book not in TEXT_BOOKS for book in books):
        parser.error(f"Supported books: {', '.join(TEXT_BOOKS)}")
    if args.index_only and os.path.abspath(args.out) == OUT_DIR:
        parser.error("--index-only requires a separate --out directory")
    os.makedirs(args.out, exist_ok=True)
    for vid in books:
        qs = extract_book(vid, catalog, args.out, args.index_only)
        kinds = {}
        for q in qs:
            kinds[q["kind"]] = kinds.get(q["kind"], 0) + 1
        no_lesson = sum(1 for q in qs if not q["lessonId"])
        print(f"{vid}: {len(qs)} 题 {kinds} 未归课时 {no_lesson}")


if __name__ == "__main__":
    main()
