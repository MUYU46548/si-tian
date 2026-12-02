#!/usr/bin/env node
/**
 * Node 单元测试：二维气候模型（`heightMath.js` 末尾：盛行风/水汽平流/地形雨/群系）+ `deriveLayers` 接线
 *
 * 守的是 2026-12-02 这轮（抄写清单 A3/A4）的三件事：
 *   ① **风向真的有方向**：同纬度同高度，迎风坡必须比背风坡湿；把纬度换到另一风带，
 *      迎风侧跟着换 —— 只调一个标量做不到这件事。
 *   ② **老路径逐字节不变**：`deriveLayers(h, pts, null, null)` 仍按旧口径
 *      （temperatureAtIndex / precipitationAtIndex / classifyBiome）逐格相等。
 *   ③ **群系编码稳定**：BIOME_KEYS 前 13 个顺序不动（wetland 仍是 12，test_21 的笔刷判据在用），
 *      新增 mediterranean / alpine / beach 只追加在末尾；三档都能被造出来。
 *
 * 用法：node scripts/tests/unit/test_climate_biomes.js
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

/** 造一份「一维高度 profile × N 行」的网格（行恒定纬度，列宽一致） */
function makeGrid(cols, rows, profile, latOfRow) {
  const n = cols * rows;
  const h = new Array(n);
  const points = new Array(n);
  const lat = new Array(n);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      points[k] = [i * 10, j * 10];
      h[k] = profile(i, j);
      lat[k] = latOfRow(j);
    }
  }
  return { cols, rows, n, h, points, lat };
}

/** 对称山脊：x = center 最高，两侧同高（用来比迎风/背风） */
function ridgeProfile(cols) {
  const center = (cols - 1) / 2;
  return (x) => {
    const d = Math.abs(x - center);
    return 22 + 30 * Math.exp(-(d * d) / 12);
  };
}

async function main() {
  const root = (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Temp')) || os.tmpdir();
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-climate-'));
  for (const f of ['heightMath.js']) {
    fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const HM = await import(pathToFileURL(path.join(tmp, 'heightMath.js')).href);

  // ── 1. 风向三带 ──────────────────────────────────────────────
  check('w1 盛行风三带：<30° 自东向西 / 30–60° 自西向东 / >60° 自东向西，南北对称', () => {
    assert(HM.windDirectionAtLatitude(0) === -1, '赤道应为信风（自东向西）');
    assert(HM.windDirectionAtLatitude(29) === -1, '29° 仍应是信风');
    assert(HM.windDirectionAtLatitude(30) === 1, '30° 应切到西风带');
    assert(HM.windDirectionAtLatitude(59) === 1, '59° 仍应是西风');
    assert(HM.windDirectionAtLatitude(60) === -1, '60° 应切到极地东风');
    assert(HM.windDirectionAtLatitude(-45) === HM.windDirectionAtLatitude(45), '南北不对称');
    return '−1 / +1 / −1';
  });

  // ── 2. 行还原 ───────────────────────────────────────────────
  check('w2 行还原：按行恒定纬度 → 行数/行宽正确；行宽不齐 → null（回落旧口径）', () => {
    const g = makeGrid(6, 3, () => 22, (j) => 40 - j * 20);
    const grouped = HM.groupRowsByLatitude(g.n, g.points, (_p, i) => g.lat[i]);
    assert(grouped, '标准网格应还原得出来');
    assert(grouped.rows.length === 3 && grouped.width === 6, `实际 ${grouped.rows.length} 行 × ${grouped.width}`);
    // 破掉行宽：第 1 行多 1 格 → 应当拒绝
    const n2 = 6 * 3 + 1;
    const pts2 = new Array(n2);
    const lat2 = new Array(n2);
    for (let i = 0; i < n2; i++) { pts2[i] = [i, 0]; lat2[i] = i < 7 ? 20 : (i < 13 ? 0 : -20); }
    assert(HM.groupRowsByLatitude(n2, pts2, (_p, i) => lat2[i]) === null, '行宽不齐必须返回 null');
    return '3×6 / 不齐 → null';
  });

  // ── 3. 雨影（西风带）───────────────────────────────────────
  check('w3 西风带雨影：同一座对称山脊，西坡（迎风）必须比东坡（背风）湿', () => {
    const cols = 41, rows = 9;
    const g = makeGrid(cols, rows, ridgeProfile(cols), (j) => 44 + j * 0.25);
    const out = HM.deriveLayers(g.h, g.points, (_p, i) => g.lat[i], () => 20);
    const mid = 4 * cols;
    const windward = out.precipitation[mid + 17];
    const leeward = out.precipitation[mid + 23];
    assert(windward > leeward + 5, `迎风 ${windward.toFixed(1)} vs 背风 ${leeward.toFixed(1)}（差不够）`);
    return `迎风 ${windward.toFixed(1)} / 背风 ${leeward.toFixed(1)}`;
  });

  // ── 4. 换风带，迎风侧跟着换 ────────────────────────────────
  check('w4 信风带：同一座山脊把纬度换到 10°，迎风侧必须换成东侧', () => {
    const cols = 41, rows = 9;
    const g = makeGrid(cols, rows, ridgeProfile(cols), (j) => 9 + j * 0.25);
    const out = HM.deriveLayers(g.h, g.points, (_p, i) => g.lat[i], () => 20);
    const mid = 4 * cols;
    const east = out.precipitation[mid + 23];
    const west = out.precipitation[mid + 17];
    assert(east > west + 5, `东侧 ${east.toFixed(1)} vs 西侧 ${west.toFixed(1)}（信风没有从东往西）`);
    return `东 ${east.toFixed(1)} / 西 ${west.toFixed(1)}`;
  });

  // ── 5. 离岸距离 ────────────────────────────────────────────
  check('w5 离岸距离：同纬度平地，靠海比内陆湿；且没有 Math.random', () => {
    const cols = 41, rows = 5;
    const h = new Array(cols * rows).fill(22);
    const points = new Array(cols * rows);
    const lat = new Array(cols * rows);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        points[k] = [i * 10, j * 10];
        lat[k] = -1 + j * 0.5;
      }
    }
    const coast = HM.deriveLayers(h, points, (_p, i) => lat[i], () => 1);
    const inland = HM.deriveLayers(h, points, (_p, i) => lat[i], () => 80);
    assert(coast.precipitation[0] > inland.precipitation[0] + 20,
      `沿海 ${coast.precipitation[0].toFixed(1)} vs 内陆 ${inland.precipitation[0].toFixed(1)}（离岸距离没生效）`);
    const src = fs.readFileSync(path.join(SRC_DIR, 'heightMath.js'), 'utf8');
    assert(!/Math\.random\s*\(/.test(src), 'heightMath.js 里出现 Math.random —— 不可复现');
    return `沿海 ${coast.precipitation[0].toFixed(1)} / 内陆 ${inland.precipitation[0].toFixed(1)}`;
  });

  // ── 6. 老路径逐字节不变 ────────────────────────────────────
  check('w6 老路径：deriveLayers(...,null,null) 与旧口径（温度/降水/群系）逐格相等', () => {
    const cols = 12, rows = 6;
    const g = makeGrid(cols, rows, (i) => (i < 6 ? 10 : 40), (j) => 0);
    const legacy = HM.deriveLayers(g.h, g.points, null, null);
    let bad = 0;
    for (let i = 0; i < g.n; i++) {
      const t = HM.temperatureAtIndex(g.h[i], 0);
      const p = HM.precipitationAtIndex(t, 100, 0);
      const b = g.h[i] < HM.SEA_LEVEL ? 0 : HM.biomeIndex(g.h[i], t, p);
      if (legacy.temperature[i] !== t || legacy.precipitation[i] !== p || legacy.biome[i] !== b) bad += 1;
    }
    assert(bad === 0, `${bad}/${g.n} 格与旧口径不一致 —— null,null 路径被改了`);
    assert(!('moisture' in legacy), '老路径不该凭空多出 moisture 字段');
    return `${g.n}/${g.n} 格一致`;
  });

  // ── 7. 编码稳定 ────────────────────────────────────────────
  check('w7 BIOME_KEYS：前 13 个顺序一个字不动（wetland=12），新三档只追加在末尾', () => {
    const want = ['ocean', 'hot_desert', 'cold_desert', 'savanna', 'grassland',
      'tropical_seasonal', 'temperate_deciduous', 'tropical_rainforest',
      'temperate_rainforest', 'taiga', 'tundra', 'glacier', 'wetland'];
    assert(HM.BIOME_KEYS.length === 16, `BIOME_KEYS 应为 16，实际 ${HM.BIOME_KEYS.length}`);
    for (let i = 0; i < want.length; i++) assert(HM.BIOME_KEYS[i] === want[i], `第 ${i} 位从 ${want[i]} 变成了 ${HM.BIOME_KEYS[i]}`);
    assert(HM.BIOME_KEYS[12] === 'wetland', 'wetland 必须仍是 12（test_21 笔刷判据在用）');
    assert(HM.BIOME_KEYS.slice(13).join(',') === 'mediterranean,alpine,beach', `新增档位不对：${HM.BIOME_KEYS.slice(13)}`);
    return `13 个旧档位不变 + ${HM.BIOME_KEYS.slice(13).join('/')}`;
  });

  // ── 8. 新分类器：三档可达 + 热荒漠/雨林仍在 ─────────────────
  check('w8 群系分类：beach / wetland / alpine / mediterranean 可达，且热荒漠/热带雨林没被吃掉', () => {
    const at = (h, t, m, d) => HM.classifyBiomeModel(h, t, m, d, { seaLevel: 20 });
    assert(at(20.1, 22, 0.4, 1) === 'beach', `沙滩：${at(20.1, 22, 0.4, 1)}`);
    assert(at(20.5, 22, 0.8, 3) === 'wetland', `湿地：${at(20.5, 22, 0.8, 3)}`);
    assert(at(65, 6, 0.4, 30) === 'alpine', `高山：${at(65, 6, 0.4, 30)}`);
    assert(at(25, 17, 0.3, 20) === 'mediterranean', `地中海：${at(25, 17, 0.3, 20)}`);
    assert(at(25, 25, 0.1, 60) === 'hot_desert', `热荒漠：${at(25, 25, 0.1, 60)}`);
    assert(at(24, 25, 0.8, 10) === 'tropical_rainforest', `热带雨林：${at(24, 25, 0.8, 10)}`);
    return 'beach/wetland/alpine/mediterranean/hot_desert/tropical_rainforest';
  });

  // ── 9. 真实生成图：不止两三种，且热荒漠/稀树草原可达 ────────
  check('w9 端到端生成图：≥6 种群系，含 hot_desert 与 savanna（不是只由高度决定）', () => {
    const cols = 60, rows = 30;
    const h = new Array(cols * rows);
    const points = new Array(cols * rows);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        points[k] = [i * 10, j * 10];
        const coastX = Math.min(i - 8, 51 - i); // 中间 8..51 是陆地，两侧海
        if (coastX <= 0) { h[k] = 12; continue; }
        const ridge = 26 * Math.exp(-Math.pow((j - 15) / 4, 2)) * Math.exp(-Math.pow((i - 30) / 12, 2));
        h[k] = 21 + Math.min(40, ridge + 2 + (j % 5));
      }
    }
    const grid = { points, cellsX: cols, cellsY: rows, spacing: 10 };
    const climate = HM.buildClimateInputs(h, grid, { latitudeSpanDeg: 120 });
    const out = HM.deriveLayers(h, points, (_p, i) => climate.lat[i], (_p, i) => climate.ocean[i]);
    const kinds = new Map();
    for (let i = 0; i < h.length; i++) {
      const key = HM.BIOME_KEYS[out.biome[i]];
      kinds.set(key, (kinds.get(key) || 0) + 1);
    }
    const land = [...kinds.keys()].filter((k) => k !== 'ocean');
    assert(land.length >= 6, `只有 ${land.length} 种群系：${land.join(',')}（气候没有起作用？）`);
    assert(kinds.has('hot_desert'), `没有 hot_desert —— 副热带荒漠带没造出来：${land.join(',')}`);
    assert(kinds.has('savanna'), `没有 savanna：${land.join(',')}`);
    const gen = HM.classifyBiomeModel(25, 25, 0.3, 20, { seaLevel: 20 });
    assert(gen === 'savanna', `分类器直判稀树草原失败：${gen}`);
    return `${land.length} 种：${land.join('/')}`;
  });

  // ── 10. 确定性 + 字段形状 ──────────────────────────────────
  check('w10 确定性：同一输入两次逐元素相同；moisture 是 0..1 的 Float32Array', () => {
    const cols = 20, rows = 8;
    const g = makeGrid(cols, rows, ridgeProfile(cols), (j) => 30 - j * 8);
    const a = HM.deriveLayers(g.h, g.points, (_p, i) => g.lat[i], () => 10);
    const b = HM.deriveLayers(g.h, g.points, (_p, i) => g.lat[i], () => 10);
    assert(a.moisture instanceof Float32Array, 'moisture 不是 Float32Array');
    for (let i = 0; i < g.n; i++) {
      assert(a.temperature[i] === b.temperature[i], `温度不确定 @${i}`);
      assert(a.precipitation[i] === b.precipitation[i], `降水不确定 @${i}`);
      assert(a.moisture[i] === b.moisture[i], `湿度不确定 @${i}`);
      assert(a.biome[i] === b.biome[i], `群系不确定 @${i}`);
      assert(a.moisture[i] >= 0 && a.moisture[i] <= 1, `湿度越界 ${a.moisture[i]}`);
    }
    return `${g.n} 格 × 4 字段一致`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error('FATAL', err && err.stack ? err.stack : err);
  process.exit(1);
});
