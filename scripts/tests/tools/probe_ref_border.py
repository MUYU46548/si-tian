# -*- coding: utf-8 -*-
"""Scanline run-length profiler: read the exact band structure of a reference border.

Usage:
  python build/probe_ref_border.py <image> vertical <x> <y0> <y1>
  python build/probe_ref_border.py <image> horizontal <y> <x0> <x1>
"""
import sys
from PIL import Image


def rle(pixels):
    runs = []
    for p in pixels:
        if runs and runs[-1][0] == p:
            runs[-1][1] += 1
        else:
            runs.append([p, 1])
    return runs


def fmt(p):
    return "%3d,%3d,%3d" % (p[0], p[1], p[2])


def lum(p):
    return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]


def main():
    path, mode, pos, a0, a1 = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
    im = Image.open(path).convert("RGB")
    W, H = im.size
    if mode == "vertical":
        x = pos
        px = [im.getpixel((x, y)) for y in range(max(0, a0), min(H, a1))]
    else:
        y = pos
        px = [im.getpixel((x, y)) for x in range(max(0, a0), min(W, a1))]
    print("image %s  size=%dx%d  mode=%s  fixed=%d  range=%d..%d" % (path, W, H, mode, pos, a0, a1))
    print("--- single-pixel runs (only where run<=14) ---")
    off = a0
    for p, n in rle(px):
        if n <= 14:
            print("  @%-5d x%-2d  %s   L=%.0f" % (off, n, fmt(p), lum(p)))
        off += n
    print("--- long runs (country fill) ---")
    off = a0
    for p, n in rle(px):
        if n > 14:
            print("  @%-5d x%-3d  %s   L=%.0f" % (off, n, fmt(p), lum(p)))
        off += n


if __name__ == "__main__":
    main()
