#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""measure_accept_scene.py —— 验收场景的**两项自动测量**（2026-12-09）。

P0 卡（`506b96a4`）收口时要往 baseline 里补的两项，就在这里：
  · **海陆亮度差 ΔL** —— 中位亮度（陆地）− 中位亮度（海）。判的是"政治档里陆地和海有没有糊成一片"。
  · **网格周期** —— 画布像素的行/列边缘能量的自相关峰。判的是"世界档有没有周期性网格"
    （2026-11 抓到过 48px 的省界网格，适屏档不该有）。

为什么在页面里算而不是拿 PNG 裁：
  1. 截图是整窗（1280×800），画布在哪要另外一个矩形才知道，裁错一格数就全错；
  2. 页面里能直接读**画布自己的像素**（`getImageData`），不含侧栏/工具栏/注记层的干扰。
所以本工具不自己起浏览器，而是复用 `shot_real_project.py` 的 `--eval` 取证口（同一份 harness，不复制）。

口径（改这三条要连用例一起改）：
  · 海 = 与 `FLAT_SEA_RGB`(36,69,95) 相差 ≤3 的像素；其余算陆地；
  · 亮度 L = 0.299R + 0.587G + 0.114B；
  · 网格周期只在 lag 6..160 里找峰（<6px 是抗锯齿噪声，>160px 是构图本身），
    自相关按 lag0 归一，返回最大的那个峰与其强度。

用法：
  python scripts/tests/tools/measure_accept_scene.py --project build/province-gen/scene.sitian
  python scripts/tests/tools/measure_accept_scene.py --project <f> --tag w2 --write-baseline
"""
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
BASELINE = os.path.join(ROOT, 'build', 'province-gen', 'scene-baseline.json')

# 在页面里跑的一段 JS：读画布像素 → 海陆亮度中位 + 边缘能量自相关峰。
# 注意：不要用模板字符串/反引号，`--eval` 是原样当参数传的。
JS = r"""
(() => {
  const cv = document.querySelector('.scenario-canvas-wrap canvas');
  if (!cv) return JSON.stringify({ ok: false, err: 'no-canvas' });
  const g = cv.getContext('2d', { willReadFrequently: true });
  const W = cv.width, H = cv.height;
  const d = g.getImageData(0, 0, W, H).data;
  const N = W * H;
  const lum = new Float32Array(N);
  const sea = new Uint8Array(N);
  const seaL = [], landL = [];
  for (let p = 0; p < N; p++) {
    const i = p * 4, r = d[i], gg = d[i + 1], b = d[i + 2];
    const L = 0.299 * r + 0.587 * gg + 0.114 * b;
    lum[p] = L;
    const isSea = Math.abs(r - 36) <= 3 && Math.abs(gg - 69) <= 3 && Math.abs(b - 95) <= 3;
    if (isSea) { sea[p] = 1; seaL.push(L); } else landL.push(L);
  }
  const med = (a) => {
    if (!a.length) return null;
    a.sort((x, y) => x - y);
    return a[Math.floor(a.length / 2)];
  };
  // 列边缘能量 / 行边缘能量
  const ex = new Float32Array(W), ey = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 1; x < W; x++) ex[x] += Math.abs(lum[row + x] - lum[row + x - 1]);
  }
  for (let y = 1; y < H; y++) {
    const row = y * W, up = (y - 1) * W;
    for (let x = 0; x < W; x++) ey[y] += Math.abs(lum[row + x] - lum[up + x]);
  }
  // 去趋势（减滑动均值，窗口 21）+ 自相关
  const detrend = (a) => {
    const out = new Float32Array(a.length), k = 10;
    for (let i = 0; i < a.length; i++) {
      let s = 0, n = 0;
      for (let j = Math.max(0, i - k); j <= Math.min(a.length - 1, i + k); j++) { s += a[j]; n++; }
      out[i] = a[i] - s / n;
    }
    return out;
  };
  const peaks = (arr, lo, hi) => {
    const e = detrend(Array.from(arr));
    const len = e.length;
    let r0 = 0;
    for (let i = 0; i < len; i++) r0 += e[i] * e[i];
    const out = [];
    for (let lag = lo; lag <= hi && lag < len; lag++) {
      let s = 0;
      for (let i = 0; i + lag < len; i++) s += e[i] * e[i + lag];
      out.push({ lag, r: r0 > 0 ? s / r0 : 0 });
    }
    out.sort((a, b) => b.r - a.r);
    return out.slice(0, 5).map((q) => ({ lag: q.lag, r: +q.r.toFixed(3) }));
  };
  // 48px 那一档单独报：2026-11 抓到的省界网格就是 48px 周期（适屏档不该有）。
  const rAt = (arr, lag) => {
    const e = detrend(Array.from(arr));
    let r0 = 0, s = 0;
    for (let i = 0; i < e.length; i++) r0 += e[i] * e[i];
    for (let i = 0; i + lag < e.length; i++) s += e[i] * e[i + lag];
    return r0 > 0 ? +(s / r0).toFixed(3) : 0;
  };
  const seaMed = med(seaL), landMed = med(landL);
  return JSON.stringify({
    ok: true, canvas: { w: W, h: H }, seaPct: +(100 * seaL.length / N).toFixed(1),
    seaMedian: seaMed === null ? null : +seaMed.toFixed(1),
    landMedian: landMed === null ? null : +landMed.toFixed(1),
    deltaL: (seaMed === null || landMed === null) ? null : +(landMed - seaMed).toFixed(1),
    edgePeaksX: peaks(ex, 6, 160), edgePeaksY: peaks(ey, 6, 160),
    r48: { x: rAt(ex, 48), y: rAt(ey, 48) },
  });
})()
"""


def arg(name, default):
    a = sys.argv[1:]
    return a[a.index('--' + name) + 1] if ('--' + name) in a and a.index('--' + name) + 1 < len(a) else default


def log(m):
    print(m, flush=True)


def main():
    project = arg('project', os.path.join(ROOT, 'build', 'province-gen', 'scene.sitian'))
    key = arg('key', 'accept_land')
    zoom = arg('zoom', '1')
    tag = arg('tag', 'scene-measure')
    out = arg('out', os.path.join(ROOT, 'build', 'accept-scene'))
    write_baseline = '--write-baseline' in sys.argv[1:]
    if not os.path.isfile(project):
        log('项目不存在：%s' % project)
        return 1
    cmd = [sys.executable, os.path.join(HERE, 'shot_real_project.py'),
           '--project', project, '--key', key, '--zoom', zoom, '--focus', 'center',
           '--out', out, '--tag', tag, '--eval', JS]
    log('跑取证口：%s' % ' '.join(os.path.basename(c) for c in cmd[:3]))
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    text = (proc.stdout or '') + (proc.stderr or '')
    m = re.search(r'eval 结果：(\{.*\})', text)
    if not m:
        log('没拿到 eval 结果（shot_real_project 可能没跑起来）')
        log(text[-1500:])
        return 2
    data = json.loads(m.group(1))
    log(json.dumps(data, ensure_ascii=False, indent=2))
    if not data.get('ok'):
        log('页面侧测量失败：%s' % data)
        return 3
    if write_baseline:
        if not os.path.isfile(BASELINE):
            log('baseline 不存在，先跑 make_accept_scene.mjs')
            return 4
        with open(BASELINE, 'r', encoding='utf-8') as f:
            b = json.load(f)
        b['measure'] = {
            'shot': os.path.basename(os.path.join(out, tag + '.png')),
            'canvas': data['canvas'],
            'seaPct': data['seaPct'],
            'seaMedianL': data['seaMedian'],
            'landMedianL': data['landMedian'],
            'deltaL': data['deltaL'],
            'edgePeaksX': data['edgePeaksX'],
            'edgePeaksY': data['edgePeaksY'],
            'r48': data['r48'],
            'method': 'canvas getImageData; sea = FLAT_SEA_RGB±3; L = 0.299R+0.587G+0.114B; '
                      'grid = detrended edge-energy autocorr over lag 6..160',
        }
        with open(BASELINE, 'w', encoding='utf-8') as f:
            json.dump(b, f, ensure_ascii=False, indent=2)
        log('已写入 baseline：%s' % BASELINE)
    return 0


if __name__ == '__main__':
    sys.exit(main())
