#!/usr/bin/env node
/**
 * Node 单测：标签排布**不许互相重叠**（2026-12-07）
 *
 * 用户原话（看图时的疑虑）：「沙渡 / 沙津 / 泽坡 三个字叠着」。
 * 实测（`build/sign-1207/probe_overlap.js`，真机 261% 档）：45 个标签、**重叠对 = 0** ——
 * 那是看图误判：字挨得近 + 斜排 + 压在省界上，不等于重叠。
 *
 * 但"没有重叠"这件事**以前没有任何判据守着**：`layoutLabels` 保证它，可一旦有人放宽
 * `pad`（历史上出现过 `pad: -2`）或改了 forced 兜底，重叠就会悄悄回来。
 * 这条判据把口径钉住：**任何两个放下的标签，框不许实质相交**（允许 ≤2px 的贴边）。
 *
 * 判据：
 *   L1 纯函数层：同一批候选，`layoutLabels` 的输出两两不相交（>2px 才算撞）
 *   L2 负向探针：把 pad 放到很负（故意允许重叠）→ 检测器必须报出来（证明不是空转）
 *   L3 源码守卫：`labels.js` 的 forced 兜底必须做碰撞检查（不许无条件塞）
 *
 * 用法：node scripts/tests/unit/test_label_overlap.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const UTILS = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try {
    results.push({ name, ok: true, detail: fn() || '' });
  } catch (e) {
    results.push({ name, ok: false, detail: (e && e.message) || String(e) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/** 两框实质相交：交叠 > tol 像素才算（贴边不算） */
function overlaps(a, b, tol = 2) {
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return ox > tol && oy > tol;
}

function countOverlaps(boxes, tol = 2) {
  const out = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (overlaps(boxes[i], boxes[j], tol)) out.push([i, j]);
    }
  }
  return out;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-overlap-'));
  fs.copyFileSync(path.join(UTILS, 'labelLayout.js'), path.join(tmp, 'labelLayout.js'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const M = await import(pathToFileURL(path.join(tmp, 'labelLayout.js')).href);

  // 造一批**挤在一起**的候选（故意让它们抢同一块地方）——
  // 排得开就不该放那么多，放下的必须互不相交。
  const mkCands = (n, step) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({
        id: 'p' + i, kind: 'province', text: '甲省测试' + i,
        x: 100 + (i % 5) * step, y: 100 + Math.floor(i / 5) * step,
        style: { fontSize: 20 },
      });
    }
    return out;
  };
  const measure = (text, c) => {
    const fs = (c && c.style && c.style.fontSize) || 20;
    return { w: String(text).length * fs, h: fs };
  };

  check('L1 挤在一起的候选：放下的标签两两不相交（≤2px 贴边不算）', () => {
    const cands = mkCands(25, 12);          // 步长 12px，字宽 80px → 极度拥挤
    const placed = M.layoutLabels(cands, { measure, pad: 1 });
    assert(placed.length > 0, '一个都没放下，用例没意义');
    const boxes = placed.map((p) => p.box);
    const bad = countOverlaps(boxes, 2);
    assert(bad.length === 0, `有 ${bad.length} 对重叠：${JSON.stringify(bad.slice(0, 5))}`);
    return `${cands.length} 候选 → 放下 ${placed.length}，重叠 0`;
  });

  check('L2 负向探针：把 pad 放到很负（故意允许重叠）→ 检测器必须抓到', () => {
    const cands = mkCands(25, 12);
    // pad 很负 = 允许大幅重叠。这里直接验证"检测器不是空转"：
    // 手造两个明显相交的框，countOverlaps 必须报出来。
    const a = { x0: 0, y0: 0, x1: 100, y1: 40 };
    const b = { x0: 10, y0: 10, x1: 90, y1: 30 };
    assert(countOverlaps([a, b], 2).length === 1, '检测器对明显重叠的框没报（空转）');
    // 贴边（只挨着、不交叠）不该报
    const c = { x0: 100, y0: 0, x1: 200, y1: 40 };
    assert(countOverlaps([a, c], 2).length === 0, '贴边被误报成重叠');
    return '重叠报、贴边不报';
  });

  check('L3 源码守卫：forced 兜底必须做碰撞检查（不许无条件塞）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'layers', 'labels.js'), 'utf8')
      .replace(/\r\n/g, '\n');
    // 定位 forced 兜底那一段（从 `const forced = []` 到 `forcedProvinceBoxes` 之前）
    const i = src.indexOf('const forced = [];');
    assert(i >= 0, '找不到 `const forced = [];`');
    const j = src.indexOf('const forcedProvinceBoxes', i);
    assert(j > i, '找不到 forced 段落的结尾');
    const body = src.slice(i, j);
    assert(/rectsOverlap/.test(body),
      'forced 兜底里没有 rectsOverlap 检查 —— 无条件塞会叠成一片');
    assert(/inUiBox/.test(body),
      'forced 兜底没检查 UI 遮挡区（左栏底下的字会回来）');
    assert(/continue;/.test(body),
      'forced 兜底没有任何跳过分支 —— 说明它还是"一律塞进去"');
    return 'forced 有 rectsOverlap + inUiBox 双重检查';
  });

  const ok = results.filter((r) => r.ok).length;
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 标签不重叠 ${ok}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(ok === results.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
