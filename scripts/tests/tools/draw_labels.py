#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""draw_labels.py — 把 `proto_cells.mjs` 规划好的标签画到图上（只为节点二看排版）。

为什么在 Python 里画：Node 侧没有字体光栅器；PIL 能直接用系统字体（微软雅黑/黑体），
而**排版决策**（字号、碰撞、贴边裁切）已经在 JS 的 `planLabels` 里做完了 —— 这里只负责落笔。

用法：
  python scripts/tests/tools/draw_labels.py <in.png> <labels.json> <out.png> [--color 28,22,15] [--prov-color 40,34,28]
labels.json 形状：`[ {text,x,y,size}, … ]` 或 `{ "polities": [...], "provinces": [...] }`
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT_REGULAR = [
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\simsun.ttc",
]
FONT_BOLD = [
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\msyh.ttc",
]


def load_font(size, bold=False):
    for path in (FONT_BOLD if bold else FONT_REGULAR):
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                continue
    return ImageFont.load_default()


def parse_color(s):
    parts = [int(x) for x in s.split(",")]
    return tuple(parts[:3])


def draw_line(draw, x, y, text, font, fill, size, letter_spacing):
    if not letter_spacing:
        draw.text((x, y), text, font=font, fill=fill, anchor="mm")
        return
    step = size * (1 + letter_spacing)
    x0 = x - step * (len(text) - 1) / 2
    for i, ch in enumerate(text):
        draw.text((x0 + i * step, y), ch, font=font, fill=fill, anchor="mm")


def draw_item(draw, item, color, bold):
    font = load_font(int(item["size"]), bold=bold)
    lines = item.get("lines") or [item["text"]]
    line_h = item.get("lineHeight") or item["size"] * 1.15
    ls = float(item.get("letterSpacing") or 0)
    y0 = item["y"] - (len(lines) - 1) * line_h / 2
    for i, line in enumerate(lines):
        draw_line(draw, item["x"], y0 + i * line_h, line, font, color, int(item["size"]), ls)


def main():
    if len(sys.argv) < 4:
        print(__doc__)
        return 2
    src, labels_path, out = sys.argv[1], sys.argv[2], sys.argv[3]
    pol_color = (24, 18, 12)          # 国名：近黑
    prov_color = (74, 64, 54)         # 省名：浅一档，弱于国名
    args = sys.argv[4:]
    for i, a in enumerate(args):
        if a == "--color" and i + 1 < len(args):
            pol_color = parse_color(args[i + 1])
        if a == "--prov-color" and i + 1 < len(args):
            prov_color = parse_color(args[i + 1])

    data = json.loads(Path(labels_path).read_text(encoding="utf-8"))
    if isinstance(data, list):
        data = {"polities": data, "provinces": []}

    im = Image.open(src).convert("RGB")
    draw = ImageDraw.Draw(im)

    # 先画省名（常规体、小字），国名压在上面（粗体、大字）
    for item in data.get("provinces", []):
        draw_item(draw, item, prov_color, bold=False)
    for item in data.get("polities", []):
        draw_item(draw, item, pol_color, bold=True)

    im.save(out)
    print(f"labels drawn: polities={len(data.get('polities', []))} provinces={len(data.get('provinces', []))} -> {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
