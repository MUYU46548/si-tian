#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""视觉回归闸：同项目、同机位截图对照「5758855 基线」（2026-12-30）

为什么要有它（日志 log_20261230132745_owjirq「后续要做什么」第 1 项）：
  12-30 司天地图连做三刀又全回滚，根源是**没有可机检的“怎么算不比基线差”**。
  这条闸把判据钉死：拿同一份项目、同一台相机拍 fit + zoom 两张，与 5758855（0.5.35
  司天地图基线）留的基线 PNG 按画布区域逐像素对比；差异超过阈值就 **exit 1**。

口径：
  · 基线 tag = `rd5758855`（就是 5758855 那一份，map 相关文件在 5758855..705dc0e 无 diff）。
  · 只比**画布区域**（shot 输出里的 canvas rect）：顶栏/侧栏等 UI 不进来，少误报。
  · 项目数据钉死：取 `build/visual-regression/project/测试地图-20261222.sitian`
    （用户项目的只读副本）；manifest 记 sha256，换项目/项目变了直接红。
  · 两个阈值都判（都能失败）：
      changedPct  = 任一通道有差（>0）的像素占比   ≤ 0.05%
      gt32Pct     = 通道差 >32 的像素占比          ≤ 0.01%
  · 改前/改后要更新基线：确认过观感与 A/B 后 `--save-baseline rdXXXX`；否则只 `--check rd5758855`。

用法：
  python scripts/tests/tools/visual_regression_gate.py --save-baseline rd5758855
  python scripts/tests/tools/visual_regression_gate.py --check rd5758855
   （改观感并已读图确认后：换一个新 tag 立基线，例如 --save-baseline rd<新提交>）

产物：build/visual-regression/<tag>/{fit.png,zoom.png,manifest.json}
      build/visual-regression/current-<tag>/{fit.png,zoom.png}（本次）
      build/visual-regression/results/<tag>.json（最近一次判据读数）
      build/visual-regression/results/<tag>-diff.png（差异热图，画布区域）
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.dirname(HERE)
ROOT = os.path.dirname(os.path.dirname(TESTS))
sys.path.insert(0, TESTS)

BASE_DIR = os.path.join(ROOT, 'build', 'visual-regression')
PROJECT_COPY = os.path.join(BASE_DIR, 'project', '测试地图-20261222.sitian')
PROJECT_USER = os.path.expanduser(r'~\Documents\SiTianProjects\测试地图-20261222.sitian')
SHOT = os.path.join(HERE, 'shot_real_project.py')
BASELINE_COMMIT = '5758855'


def arg(name, default):
    a = sys.argv[1:]
    return a[a.index('--' + name) + 1] if ('--' + name) in a and a.index('--' + name) + 1 < len(a) else default


def flag(name):
    return ('--' + name) in sys.argv[1:]


def log(msg):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), msg), flush=True)


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def ensure_project():
    """钉死的项目只读副本：优先用 build/visual-regression/project/ 那份。"""
    os.makedirs(os.path.dirname(PROJECT_COPY), exist_ok=True)
    if not os.path.isfile(PROJECT_COPY):
        if not os.path.isfile(PROJECT_USER):
            raise SystemExit('找不到用户项目：%s' % PROJECT_USER)
        shutil.copyfile(PROJECT_USER, PROJECT_COPY)
        log('已把用户项目复制为只读基线副本 → %s' % os.path.relpath(PROJECT_COPY, ROOT))
    return PROJECT_COPY


def run_shot(project, key, zoom, focus, out, tag):
    cmd = [sys.executable, SHOT, '--project', project, '--key', key,
           '--out', out, '--tag', tag, '--zoom', str(zoom), '--focus', focus]
    log('拍：%s' % ' '.join(cmd[1:]))
    p = subprocess.run(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    out_txt = p.stdout.decode('utf-8', 'replace')
    if p.returncode != 0:
        print(out_txt[-4000:])
        raise SystemExit('shot_real_project.py 退出码 %d' % p.returncode)
    info = {'stdout_tail': out_txt[-1200:]}
    for line in out_txt.splitlines():
        m = re.search(r'适屏：(\{.*\})', line)
        if m:
            try:
                info['fit'] = json.loads(m.group(1))
            except Exception:
                pass
        m = re.search(r'放大：(\{.*\})', line)
        if m:
            try:
                info['zoom'] = json.loads(m.group(1))
            except Exception:
                pass
        m = re.search(r'河流绘制自检：(\{.*\})', line)
        if m:
            try:
                d = json.loads(m.group(1))
                info['canvasRect'] = d.get('rect')
                info['camera'] = d.get('camera')
            except Exception:
                pass
    return info


def image_size(p):
    with Image.open(p) as im:
        return [im.size[0], im.size[1]]


def main():
    save_tag = arg('save-baseline', '')
    check_tag = arg('check', '')
    if not save_tag and not check_tag:
        print(__doc__)
        return 2
    tag = save_tag or check_tag
    key = arg('key', 'sample_land')
    zoom = float(arg('zoom', '2.5'))
    focus = arg('focus', 'center')
    base_dir = os.path.join(BASE_DIR, tag)
    current_dir = os.path.join(BASE_DIR, 'current-' + tag)
    os.makedirs(BASE_DIR, exist_ok=True)
    os.makedirs(current_dir, exist_ok=True)
    project = ensure_project()
    proj_hash = sha256_file(project)
    log('项目 %s（%d 字节 / sha256 %s…）' % (os.path.basename(project), os.path.getsize(project), proj_hash[:16]))

    # 拍当前代码
    info = run_shot(project, key, zoom, focus, current_dir, 'fit')
    cur_fit = os.path.join(current_dir, 'fit.png')
    cur_zoom = os.path.join(current_dir, 'fit-zoom.png')
    if not (os.path.isfile(cur_fit) and os.path.isfile(cur_zoom)):
        raise SystemExit('截图缺失：%s / %s' % (cur_fit, cur_zoom))
    rect = info.get('canvasRect') or {}
    if not rect.get('w') or not rect.get('h'):
        raise SystemExit('拿不到画布区域（canvasRect）—— 不能只比整页')
    log('相机 fit=%s zoom=%s 画布 rect=%s' % (info.get('fit'), info.get('zoom'), rect))

    manifest = {
        'tag': tag,
        'createdAt': time.strftime('%Y-%m-%dT%H:%M:%S%z'),
        'baselineCommit': BASELINE_COMMIT,
        'project': {'file': os.path.basename(project), 'sha256': proj_hash, 'bytes': os.path.getsize(project)},
        'key': key, 'focus': focus, 'zoom': zoom,
        'fit': info.get('fit'), 'zoomInfo': info.get('zoom'),
        'canvasRect': rect, 'camera': info.get('camera'),
        'shots': {
            'fit': {'size': image_size(cur_fit), 'sha256': sha256_file(cur_fit)},
            'zoom': {'size': image_size(cur_zoom), 'sha256': sha256_file(cur_zoom)},
        },
    }

    if save_tag:
        if os.path.isdir(base_dir) and not flag('force'):
            # 已有基线：只允许显式 --force 覆盖，避免手滑把坏画面立成基线
            raise SystemExit('基线 %s 已存在；换 tag 或加 --force（覆盖前先确认/留档）' % tag)
        os.makedirs(base_dir, exist_ok=True)
        shutil.copyfile(cur_fit, os.path.join(base_dir, 'fit.png'))
        shutil.copyfile(cur_zoom, os.path.join(base_dir, 'zoom.png'))
        with open(os.path.join(base_dir, 'manifest.json'), 'w', encoding='utf-8') as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)
        log('✅ 已立基线 %s：%s' % (tag, os.path.relpath(base_dir, ROOT)))
        return 0

    # check 模式
    bmanifest_path = os.path.join(base_dir, 'manifest.json')
    if not os.path.isfile(bmanifest_path):
        raise SystemExit('没有基线 %s（先 --save-baseline %s）' % (tag, tag))
    with open(bmanifest_path, 'r', encoding='utf-8') as f:
        bmanifest = json.load(f)
    fails = []
    if bmanifest.get('project', {}).get('sha256') != proj_hash:
        fails.append(['B0', '项目数据变了：baseline %s / 现在 %s' % (
            str(bmanifest.get('project', {}).get('sha256'))[:12], proj_hash[:12])])
    if bmanifest.get('key') != key or bmanifest.get('focus') != focus or float(bmanifest.get('zoom', 0)) != zoom:
        fails.append(['B0', '机位参数与基线不一致（baseline %s/%s/%s vs 现在 %s/%s/%s）' % (
            bmanifest.get('key'), bmanifest.get('focus'), bmanifest.get('zoom'), key, focus, zoom)])
    brect = bmanifest.get('canvasRect') or {}
    for k in ('left', 'top', 'w', 'h'):
        if k in brect and k in rect and brect[k] != rect[k]:
            fails.append(['B0', '画布区域不一致 %s: baseline %s / 现在 %s（机位/视口变了）' % (k, brect[k], rect[k])])
            break
    if bmanifest.get('camera') != info.get('camera'):
        fails.append(['B0', '相机不一致：baseline %s / 现在 %s' % (bmanifest.get('camera'), info.get('camera'))])

    max_changed_pct = float(arg('max-changed-pct', '0.05'))
    max_gt32_pct = float(arg('max-gt32-pct', '0.01'))
    x0, y0, x1, y1 = int(rect['left']), int(rect['top']), int(rect['left'] + rect['w']), int(rect['top'] + rect['h'])
    shots = {}
    for name, cur_path in (('fit', cur_fit), ('zoom', cur_zoom)):
        base_path = os.path.join(base_dir, name + '.png')
        if not os.path.isfile(base_path):
            raise SystemExit('基线缺少 %s.png' % name)
        ia, ib = Image.open(base_path), Image.open(cur_path)
        if ia.size != ib.size:
            fails.append(['B1', '%s 尺寸不一致：baseline %s / 现在 %s' % (name, ia.size, ib.size)])
            continue
        a = np.asarray(ia.convert('RGB').crop((x0, y0, x1, y1)), dtype=np.int16)
        b = np.asarray(ib.convert('RGB').crop((x0, y0, x1, y1)), dtype=np.int16)
        d = np.abs(a - b)
        ch = d.max(axis=2)
        total = ch.size
        changed = int((ch > 0).sum())
        gt32 = int((ch > 32).sum())
        changed_pct = round(100.0 * changed / total, 4)
        gt32_pct = round(100.0 * gt32 / total, 4)
        m = {
            'canvasPixels': int(total),
            'changedPixels': changed, 'changedPct': changed_pct,
            'pixelsDiffGt32': gt32, 'gt32Pct': gt32_pct,
            'meanChannelDiff': round(float(d.mean()), 4),
            'maxChannelDiff': int(ch.max()),
            'sha256Baseline': sha256_file(base_path),
            'sha256Current': sha256_file(cur_path),
        }
        if changed_pct > max_changed_pct:
            fails.append(['B2', '%s 像素差超阈值：changedPct %.4f%% > %.4f%%（%d px）' % (name, changed_pct, max_changed_pct, changed)])
        if gt32_pct > max_gt32_pct:
            fails.append(['B3', '%s 明显差异超阈值：gt32Pct %.4f%% > %.4f%%（%d px）' % (name, gt32_pct, max_gt32_pct, gt32)])
        shots[name] = m
        # 差异热图（画布区域，B 压暗 + 差异标红）
        heat = (b * 0.25).astype(np.uint8)
        heat[ch > 0] = [255, 40, 40]
        res_dir = os.path.join(BASE_DIR, 'results')
        os.makedirs(res_dir, exist_ok=True)
        Image.fromarray(heat).save(os.path.join(res_dir, '%s-diff-%s.png' % (tag, name)))
        log('%s：changed=%d (%.4f%%) gt32=%d (%.4f%%) maxDiff=%d' % (name, changed, changed_pct, gt32, gt32_pct, m['maxChannelDiff']))

    res = {
        'tag': tag, 'at': time.strftime('%Y-%m-%dT%H:%M:%S%z'),
        'thresholds': {'maxChangedPct': max_changed_pct, 'maxGt32Pct': max_gt32_pct},
        'shots': shots, 'fails': fails, 'ok': len(fails) == 0,
    }
    res_dir = os.path.join(BASE_DIR, 'results')
    os.makedirs(res_dir, exist_ok=True)
    with open(os.path.join(res_dir, tag + '.json'), 'w', encoding='utf-8') as f:
        json.dump(res, f, ensure_ascii=False, indent=2)

    if fails:
        log('❌ 视觉回归闸没过（对照基线 %s）：' % tag)
        for code, msg in fails:
            log('  [%s] %s' % (code, msg))
        return 1
    log('✅ 视觉回归闸通过（对照基线 %s；changedPct ≤ %.4f%% / gt32Pct ≤ %.4f%%）' % (tag, max_changed_pct, max_gt32_pct))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        sys.exit(2)
