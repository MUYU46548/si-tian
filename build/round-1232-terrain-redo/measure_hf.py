# -*- coding: utf-8 -*-
"""陆地高频能量（与 build/look-eu4-probe/compare_ref.py 同一个公式，2026-12-31）

用法：python build/round-1232-terrain-redo/measure_hf.py [图.png [掩膜.png]]
不给参数时量本目录 before-fit.png / after-fit.png（掩膜用 landmask-fit.png）。
掩膜：白=陆；只统计陆地上的像素，海面与 UI 不进指标。
"""
import sys
import os
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))


def metrics(path, mask_path=None, label=''):
    im = Image.open(path).convert('RGB')
    L = im.convert('L')
    mask = None
    if mask_path:
        m = Image.open(mask_path).convert('L')
        if m.size != L.size:
            m = m.resize(L.size)
        mask = m.load()
    blur = L.filter(ImageFilter.GaussianBlur(1.0))
    la, lb = L.load(), blur.load()
    tot = cnt = 0
    for y in range(0, L.height, 2):
        for x in range(0, L.width, 2):
            if mask is not None and mask[x, y] < 128:
                continue
            tot += abs(la[x, y] - lb[x, y])
            cnt += 1
    hf = tot / cnt if cnt else 0.0
    print('%-34s HF=%.2f  samples=%d' % (label, hf, cnt))
    return hf


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1].endswith('.png'):
        p = sys.argv[1]
        m = sys.argv[2] if len(sys.argv) > 2 else None
        metrics(p, m, os.path.basename(p))
    else:
        maskp = os.path.join(HERE, 'landmask-fit.png')
        metrics(os.path.join(HERE, 'before-fit.png'), maskp, 'before-fit (land only)')
        metrics(os.path.join(HERE, 'after-fit.png'), maskp, 'after-fit (land only)')
