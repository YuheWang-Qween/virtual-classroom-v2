"""Slice scanned books using OCR lines and reviewed group boundaries in scan-layout.json."""

import argparse
import json
import re
import unicodedata
from pathlib import Path

import fitz

from extract import OUT_DIR, TEXTBOOK_DIR, render_regions

START = re.compile(r"^\s*[*•]?\s*([1-9]\d?|[ILl])(?:[.。．、:]\s*|\s+|(?=[\u3400-\u9fff]))")
TIERS = ("复习巩固", "综合运用", "拓广探索")
SETTINGS = {"j9b": (0.049, 0.952, 0.062, 0.935, 0.178), "ode4": (0.073, 0.939, 0.080, 0.925, 0.220)}


def load_json(filename):
    with open(filename, encoding="utf-8") as source:
        return json.load(source)


def normalized_line(row):
    x0, top, x1, bottom = row["box"]
    return (round(top * 1000), round(bottom * 1000), x0, x1, unicodedata.normalize("NFKC", row["text"]))


def find_items(lines, start, end, count, layout, max_x):
    found = []
    expected = 1
    anchors = {num: layout["anchors"][key] for num in range(1, count + 1)
               if (key := f"{start[0]}:{start[1]}:{num}") in layout["anchors"]}
    for page in range(start[0], end[0] + 1):
        candidates = [(top, 0, left, text) for top, _, left, _, text in lines[page]]
        candidates += [(top, number, 0, "") for number, (anchor_page, top) in anchors.items() if anchor_page == page]
        for top, manual_number, left, text in sorted(candidates):
            where = (page, top)
            if not start <= where < end or expected > count:
                continue
            marker = START.match(text)
            number = (1 if marker[1] in "ILl" else int(marker[1])) if marker else None
            last_column = found[-1][2] if found and found[-1][0] == page else None
            same_column = last_column is None or abs(last_column - left) < 0.023 or text.lstrip().startswith(("*", "•"))
            if expected in anchors:
                if manual_number != expected:
                    continue
                left = last_column
            elif number != expected or not 0.067 < left < max_x or not same_column:
                continue
            found.append((page, top, left))
            expected += 1
    return found


def text_in(lines, start, end, body_top, body_bottom):
    return [
        text for page in range(start[0], end[0] + 1) for top, _, _, _, text in lines[page]
        if start <= (page, top) < end and body_top <= top < body_bottom and not any(text.startswith(tier) for tier in TIERS)
    ]


def crop(doc, lines, start, end, settings, figures):
    left, right, body_top, body_bottom, _ = settings
    regions = []
    for page in range(start[0], end[0] + 1):
        top = start[1] / 1000 - 0.007 if page == start[0] else body_top
        bottom = end[1] / 1000 - 0.004 if page == end[0] else body_bottom
        if page == end[0] and page > start[0] and not any(top * 1000 < line[0] < bottom * 1000 for line in lines[page]):
            continue
        bounds = doc[page - 1].rect
        regions.append([page - 1, bounds.height * top, bounds.height * bottom, bounds.width * left, bounds.width * right])
    for page, left, top, right, bottom in figures:
        bounds = doc[page - 1].rect
        regions.append([page - 1, bounds.height * top / 1000, bounds.height * bottom / 1000, bounds.width * left / 1000, bounds.width * right / 1000])
    return render_regions(doc, regions, dpi=155)


def extract_scans(book, catalog, ocr_path, out, index_only):
    layout = load_json(Path(__file__).with_name("scan-layout.json"))[book]
    settings = SETTINGS[book]
    lines = {row["page"]: sorted(map(normalized_line, row["lines"])) for row in load_json(ocr_path)}
    lesson_ids = {lesson["id"] for volume in catalog if volume["id"] == book for lesson in volume["lessons"]}
    questions, failures = [], []
    img_dir = out / "img" / book
    with fitz.open(Path(TEXTBOOK_DIR) / f"{book}.pdf") as doc:
        for set_no, suffix, first, top, last, bottom, count in layout["groups"]:
            lesson_id = f"{book}-{suffix}"
            if lesson_id not in lesson_ids:
                raise ValueError(f"{book}: unknown lesson {lesson_id}")
            kind = "练习" if not set_no else "习题" if "." in set_no else "总练习" if book == "ode4" else "复习题"
            start, end = (first, top), (last, bottom)
            items = find_items(lines, start, end, count, layout, settings[-1])
            if len(items) != count:
                failures.append(f"{book} {first}:{top} {kind}{set_no or ''}: found {len(items)}/{count}, positions {[(item[0], item[1]) for item in items]}")
                continue
            for index, (page, start_y, _) in enumerate(items):
                num = index + 1
                item_start = (page, start_y)
                item_end = items[index + 1][:2] if num < count else end
                tier = None
                for tier_page in range(first, item_end[0] + 1):
                    for tier_top, _, left, _, tier_text in lines[tier_page]:
                        match = next((tier for tier in TIERS if tier_text.startswith(tier)), None)
                        if match and left < 0.21 and (first, top - 42) <= (tier_page, tier_top) < item_end:
                            if (tier_page, tier_top) < item_start:
                                tier = match
                            else:
                                item_end = (tier_page, tier_top)
                text = "\n".join(text_in(lines, item_start, item_end, settings[2] * 1000, settings[3] * 1000))
                text = START.sub("", text, count=1).strip() or "题面请看教材原图。"
                qid = f"{book}-{len(questions) + 1:04d}"
                figures = layout["figures"].get(f"{first}:{top}:{num}", [])
                if not index_only:
                    image = crop(doc, lines, item_start, item_end, settings, figures)
                    if image is None:
                        raise ValueError(f"{qid}: empty crop on page {page}")
                    img_dir.mkdir(parents=True, exist_ok=True)
                    (img_dir / f"{qid}.webp").write_bytes(image)
                questions.append({"id": qid, "kind": kind, "setNo": set_no, "tier": tier, "num": num, "page": page,
                                  "lessonId": lesson_id, "text": text, "hasFigure": bool(figures or re.search(r"如图|下图|右图|下表|第\d+题\)", text))})
    if failures:
        raise ValueError("\n".join(failures))
    out.mkdir(parents=True, exist_ok=True)
    if not index_only:
        keep = {f"{question['id']}.webp" for question in questions}
        for image in img_dir.glob(f"{book}-[0-9][0-9][0-9][0-9].webp"):
            if image.name not in keep:
                image.unlink()
    (out / f"{book}.json").write_text(json.dumps(questions, ensure_ascii=False, indent=0), encoding="utf-8")
    print(f"{book}: {len(questions)} 题，共 {len(layout['groups'])} 个题组")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("book", choices=SETTINGS)
    parser.add_argument("ocr", type=Path)
    parser.add_argument("--out", type=Path, default=Path(OUT_DIR))
    parser.add_argument("--index-only", action="store_true")
    args = parser.parse_args()
    if args.index_only and args.out.resolve() == Path(OUT_DIR):
        parser.error("--index-only requires a separate --out directory")
    extract_scans(args.book, load_json(args.catalog), args.ocr, args.out, args.index_only)


if __name__ == "__main__":
    main()
