# -*- coding: utf-8 -*-
"""Crop + nearest-neighbour upscale so band structure is visible 1:1 without resampling blur.

Usage:
  python build/crop_zoom.py <src> <out.png> <x0> <y0> <x1> <y1> [scale]
"""
import sys
from PIL import Image


def main():
    src, out = sys.argv[1], sys.argv[2]
    x0, y0, x1, y1 = (int(v) for v in sys.argv[3:7])
    scale = int(sys.argv[7]) if len(sys.argv) > 7 else 4
    im = Image.open(src)
    print("src format=%s mode=%s size=%s" % (im.format, im.mode, im.size))
    im = im.convert("RGB").crop((x0, y0, x1, y1))
    im = im.resize((im.width * scale, im.height * scale), Image.NEAREST)
    im.save(out)
    print("saved %s  %dx%d" % (out, im.width, im.height))


if __name__ == "__main__":
    main()
