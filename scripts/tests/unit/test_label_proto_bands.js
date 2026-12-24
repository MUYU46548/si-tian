#!/usr/bin/env node
/**
 * Node 单元测试：省名档原型档位表（src/renderer/src/utils/labelProtoTiers.js）
 *
 * 口径（问卷 1218-label-tier-v2 T1 选 C，2026-12-18）：
 *   · 同一档内 [lo, hi)：显示集/字号/世界锚点按档首 lo 算一次 → 档内缩放不换档；
 *   · 跨档才换档（canonical 改变 → 显示集/字号可换）；
 *   · 1.2 与 4.0 必须是下界（120% / 400% 验收点各自是新档首）；
 *   · 不到省名档（scale < sMin）返回 null（原型不接管，旧路径照旧）。
 *
 * 用法：node scripts/tests/unit/test_label_proto_bands.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'labelProtoTiers.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }
function eq(a, b, l) { if (a !== b) throw new Error(`${l}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }

async function main() {
  const mod = await import(pathToFileURL(SRC).href);
  const {
    PROTO_BAND_EDGES, PROTO_MAX_SCALE, PROTO_VIEW_MARGIN, PROTO_VIEW_MARGIN_MIN,
    protoBandEdges, protoBandForScale, protoWindowFor,
  } = mod;
  const S_MIN = 0.8712; // 本机 300 省验收项目：40 / 45.9156

  check('b1 边界表单调递增且含 1.2 / 4.0（120% 与 400% 是档位下界）', () => {
    const edges = protoBandEdges(S_MIN);
    for (let i = 1; i < edges.length; i++) assert(edges[i] > edges[i - 1], `非递增: ${edges[i - 1]} -> ${edges[i]}`);
    eq(edges[0], S_MIN, '首档下界=省名档起点');
    assert(edges.includes(1.2), '边界表必须含 1.2');
    assert(edges.includes(4.0), '边界表必须含 4.0');
    assert(PROTO_BAND_EDGES.every((e) => e > 0), '边界必须为正');
    return `edges=${edges.length} 条（${S_MIN} … ${PROTO_MAX_SCALE}）`;
  });

  check('b2 120% / 130% 同档且 canonical=1.2；150% 跨档 canonical=1.5', () => {
    const a = protoBandForScale(1.2, S_MIN);
    const b = protoBandForScale(1.3, S_MIN);
    const c = protoBandForScale(1.49, S_MIN);
    const d = protoBandForScale(1.5, S_MIN);
    eq(a.canonical, 1.2, '120% 档首');
    eq(a.id, b.id, '120%/130% 应同档');
    eq(a.id, c.id, '120%/149% 应同档');
    eq(a.lo, 1.2, '同一档 lo');
    assert(d.id !== a.id, '150% 应跨档');
    eq(d.canonical, 1.5, '150% 档首');
    return `120/130/149 → ${a.id}；150 → ${d.id}`;
  });

  check('b3 400% / 420% 同档且 canonical=4.0；跨 5.0 换档', () => {
    const a = protoBandForScale(4.0, S_MIN);
    const b = protoBandForScale(4.2, S_MIN);
    const c = protoBandForScale(4.99, S_MIN);
    const d = protoBandForScale(5.0, S_MIN);
    eq(a.canonical, 4.0, '400% 档首');
    eq(a.id, b.id, '400%/420% 应同档');
    eq(a.id, c.id, '400%/499% 应同档');
    assert(d.id !== a.id, '500% 应跨档');
    eq(d.canonical, 5.0, '500% 档首');
    return `400/420/499 → ${a.id}；500 → ${d.id}`;
  });

  check('b4 低于省名档起点 → null（原型不接管）；0/NaN 也 null', () => {
    eq(protoBandForScale(0.86, S_MIN), null, '0.86 < sMin');
    eq(protoBandForScale(0.5, S_MIN), null, '0.5 < sMin');
    eq(protoBandForScale(0, S_MIN), null, '0');
    eq(protoBandForScale(NaN, S_MIN), null, 'NaN');
    const e = protoBandForScale(0.8712, S_MIN);
    assert(e && e.canonical === S_MIN, '正好 sMin 应进首档');
    return `sMin=${S_MIN} 首档 canonical=${S_MIN}`;
  });

  check('b5 无 1.2/4.0 的数据：自动过滤小于 sMin 的边界，不产生倒档', () => {
    const edges = protoBandEdges(2.5);
    eq(edges[0], 2.5, '首档下界');
    assert(edges.every((e) => e >= 2.5), '所有边界 ≥ sMin');
    const a = protoBandForScale(2.5, 2.5);
    eq(a.canonical, 2.5, '2.5 为档首');
    const b = protoBandForScale(3.5, 2.5);
    eq(b.canonical, 3.2, '3.5 落在 [3.2,4.0)');
    return `edges=${edges.slice(0, 6).join(',')}…`;
  });

  check('b6 档高 > 0 且相邻档不重叠（lo/hi 首尾相接）', () => {
    const edges = protoBandEdges(S_MIN);
    for (let i = 0; i < edges.length; i++) {
      const b = protoBandForScale(edges[i], S_MIN);
      assert(b, `边界 ${edges[i]} 应命中档`);
      eq(b.lo, edges[i], `边界 ${edges[i]} 应为 lo`);
      assert(b.hi > b.lo, `hi 必须 > lo: ${b.hi} vs ${b.lo}`);
      const just = protoBandForScale(b.hi - 1e-6, S_MIN);
      eq(just.id, b.id, `hi 前一点应仍在本档 ${b.id}`);
      if (i + 1 < edges.length) {
        eq(b.hi, edges[i + 1], 'hi 与下一档 lo 相接');
        assert(protoBandForScale(b.hi, S_MIN).id !== b.id, 'hi 点应换下一档');
      }
    }
    return `${edges.length} 档无重叠、无缝隙`;
  });

  check('b7 视口窗口：尺寸只随视口与档首缩放变（不随总省数变），且始终盖住可见矩形', () => {
    const W = 1704, H = 616;
    const S = 5;
    const cx = 694.92, cy = 423.18;
    const a = protoWindowFor(W, H, cx, cy, S);
    assert(a, '窗口不能为空');
    assert(PROTO_VIEW_MARGIN === 0.5, `默认外扩应为 0.5，实际 ${PROTO_VIEW_MARGIN}`);
    assert(Math.abs(a.w - 2 * (W / S)) < 1e-6, `窗口宽应为视口世界宽的 2 倍，实际 ${a.w}`);
    assert(Math.abs(a.h - 2 * (H / S)) < 1e-6, `窗口高应为视口世界高的 2 倍，实际 ${a.h}`);
    const visW = W / S, visH = H / S;
    assert(a.minX <= cx - visW / 2 + 1e-6 && a.maxX >= cx + visW / 2 - 1e-6, '窗口没盖住可见宽度');
    assert(a.minY <= cy - visH / 2 + 1e-6 && a.maxY >= cy + visH / 2 - 1e-6, '窗口没盖住可见高度');
    // 同一网格内小幅平移 → key 不变（复用同一份 plan）；跨格才换窗口
    const stepX = a.w / 4, stepY = a.h / 4;
    const cellX = (a.minX + a.maxX) / 2, cellY = (a.minY + a.maxY) / 2;
    const b = protoWindowFor(W, H, cellX + stepX * 0.1, cellY + stepY * 0.1, S);
    eq(b.key, a.key, '同网格内平移应复用');
    const c = protoWindowFor(W, H, cellX + stepX * 2.1, cellY, S);
    assert(c.key !== a.key, '跨网格应换窗口');
    // 任意中心/档位都盖住可见矩形
    const scales = [0.8712, 1.2, 4.0, 5.0, 11];
    for (let i = 0; i < 40; i++) {
      const s = scales[i % scales.length];
      const x = i * 137.3 - 900, y = i * 83.1 - 500;
      const w = protoWindowFor(W, H, x, y, s);
      assert(w, `窗口为空 i=${i}`);
      const vw2 = W / s / 2, vh2 = H / s / 2;
      assert(w.minX <= x - vw2 + 1e-6 && w.maxX >= x + vw2 - 1e-6, `窗口未盖住可见宽度 i=${i}`);
      assert(w.minY <= y - vh2 + 1e-6 && w.maxY >= y + vh2 - 1e-6, `窗口未盖住可见高度 i=${i}`);
    }
    return `窗口=${a.w.toFixed(1)}×${a.h.toFixed(1)}（4× 视口面积），40 个中心/档位全覆盖`;
  });

  check('b8 收紧窗口（margin 0.25）：1.5× 视口面积，仍始终盖住可见矩形', () => {
    const W = 1704, H = 616, S = 5;
    const cx = 694.92, cy = 423.18;
    const a = protoWindowFor(W, H, cx, cy, S, 0.25);
    assert(a, '窗口不能为空');
    assert(PROTO_VIEW_MARGIN_MIN === 0.25, `最小外扩应为 0.25，实际 ${PROTO_VIEW_MARGIN_MIN}`);
    assert(Math.abs(a.w - 1.5 * (W / S)) < 1e-6, `窗口宽应为视口世界宽的 1.5 倍，实际 ${a.w}`);
    assert(Math.abs(a.h - 1.5 * (H / S)) < 1e-6, `窗口高应为视口世界高的 1.5 倍，实际 ${a.h}`);
    const scales = [5, 6.5, 8.5, 11, 20];
    for (let i = 0; i < 50; i++) {
      const s = scales[i % scales.length];
      const x = i * 137.3 - 900, y = i * 83.1 - 500;
      const w = protoWindowFor(W, H, x, y, s, 0.25);
      assert(w, `窗口为空 i=${i}`);
      const vw2 = W / s / 2, vh2 = H / s / 2;
      assert(w.minX <= x - vw2 + 1e-6 && w.maxX >= x + vw2 - 1e-6, `窗口未盖住可见宽度 i=${i}`);
      assert(w.minY <= y - vh2 + 1e-6 && w.maxY >= y + vh2 - 1e-6, `窗口未盖住可见高度 i=${i}`);
    }
    return `窗口=${a.w.toFixed(1)}×${a.h.toFixed(1)}（2.25× 视口面积），50 个中心/高档全覆盖`;
  });

  let bad = 0;
  for (const r of results) {
    if (!r.ok) bad++;
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - bad}/${results.length} 通过`);
  process.exitCode = bad ? 1 : 0;
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
