#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""make_long.py —— 每种子拼 5 行 × 3 栏对照长图（整城 + 4 处 3 倍放大）。
列：现代城样板 | 古城旧手绘（改前） | 古城新原型（改后）。"""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'out')
CELL_W, CELL_H = 1400, 950
GAP, CAP, ROWH = 10, 40, 26
COLS = [('modern', '现代城样板（已签收 Bright）'), ('old', '古城旧手绘（改前 Canvas2D）'), ('new', '古城新原型（改后 Bright）')]


def font(sz):
    for fp in (r'C:\Windows\Fonts\msyh.ttc', r'C:\Windows\Fonts\simhei.ttf'):
        if os.path.exists(fp):
            try:
                return ImageFont.truetype(fp, sz)
            except Exception:
                pass
    return ImageFont.load_default()


def jload(p):
    raw = open(p, 'rb').read()
    for enc in ('utf-8', 'gbk'):
        try:
            return json.loads(raw.decode(enc))
        except Exception:
            continue
    return {}


def metrics_for(tag):
    p = os.path.join(OUT, tag, 'metrics.json')
    return jload(p) if os.path.exists(p) else {}


def compose(seed_tag, out_name):
    m = metrics_for(seed_tag)
    anchors = jload(os.path.join(OUT, seed_tag, 'anchors.json'))
    names = ['整城'] + ['3x ' + a['name'] for a in anchors[:4]]
    W = CELL_W * 3 + GAP * 4
    H = CAP + (CELL_H + ROWH + GAP) * 5 + GAP
    canvas = Image.new('RGB', (W, H), (245, 242, 234))
    d = ImageDraw.Draw(canvas)
    f1 = font(30)
    f2 = font(20)
    for c, (pref, cap) in enumerate(COLS):
        x = GAP + c * (CELL_W + GAP)
        d.text((x, 6), cap, fill=(50, 44, 34), font=f1)
    for r in range(5):
        y0 = CAP + GAP + r * (CELL_H + ROWH + GAP)
        d.text((6, y0 + CELL_H // 2), names[r], fill=(50, 44, 34), font=f1)
        for c, (pref, _cap) in enumerate(COLS):
            suffix = '-full.png' if r == 0 else '-z%d.png' % r
            src = os.path.join(OUT, seed_tag, pref + suffix)
            x = GAP + c * (CELL_W + GAP)
            if os.path.exists(src):
                im = Image.open(src).convert('RGB')
                if im.size != (CELL_W, CELL_H):
                    im = im.resize((CELL_W, CELL_H), Image.LANCZOS)
                canvas.paste(im, (x, y0))
            else:
                d.rectangle((x, y0, x + CELL_W, y0 + CELL_H), outline=(180, 60, 60), width=3)
                d.text((x + 20, y0 + 20), 'missing ' + os.path.basename(src), fill=(180, 60, 60), font=f2)
            key = '%s.%s' % (pref, 'full.viewport' if r == 0 else 'z%d' % r)
            mk = m.get(key, {})
            if isinstance(mk, dict) and 'pureBlack' in mk:
                color = (30, 110, 60) if mk['pureBlack'] == 0 else (180, 40, 40)
                d.text((x + 8, y0 + CELL_H + 2), 'pureBlack=%d near16=%d' % (mk['pureBlack'], mk['nearBlackLum16']), fill=color, font=f2)
    p = os.path.join(OUT, out_name)
    canvas.save(p)
    print('saved', p, canvas.size)
    return p


if __name__ == '__main__':
    compose('proto-aurelia', 'long-aurelia.png')
    compose('proto-lanxi', 'long-lanxi.png')
    for t in ('proto-aurelia', 'proto-lanxi'):
        src = os.path.join(OUT, t)
        for f in os.listdir(src):
            if f.endswith('.png'):
                im = Image.open(os.path.join(src, f))
                pw = os.path.join(OUT, 'singles-%s' % t.replace('proto-', ''), f)
                os.makedirs(os.path.dirname(pw), exist_ok=True)
                im.save(pw)
