#!/usr/bin/env node
/**
 * Node 单元测试：湖格不归省（湖留自己的水面，2026-12-15）
 *
 * 用户 2026-12-14：「即便是湖也应该留湖本身的水段，而不是又来两套几何甚至三套几何」。
 * 旧口径：`growProvinces` 把湖格当陆地（只靠 `lakeCost` 让“过湖很贵”）→ 湖还是会被某个省吃进去，
 * 省填色盖住湖面、河又照旧画过去 = 湖在画面上不存在。
 * 现在：湖格与海同一档 —— 种子不落湖、扩张不穿湖、孤岛补省也不碰湖；湖格 labels=-1。
 * 省环里因此多出**洞**（主环 + extraRings；绕向相反，nonzero 填色 = 洞）。
 *
 * 用法：node scripts/tests/unit/test_province_lake_hole.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TMP = path.join(ROOT, 'build', '_unit-tmp', `lakehole-${process.pid}-${Date.now()}`);

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(c, m) { if (!c) throw new Error(m); }

function mulberry32(seed) {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

function signedArea(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    s += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  }
  return s / 2;
}

async function main() {
  fs.mkdirSync(path.join(TMP, 'provinceGen'), { recursive: true });
  fs.mkdirSync(path.join(TMP, 'fmg'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen')).filter((x) => x.endsWith('.js'))) {
    fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen', f),
      path.join(TMP, 'provinceGen', f));
  }
  // 2026-12-23：terrain.js 现在 import '../terrainErosion.js'（可选侵蚀层）—— 逐文件列名单会漏，
  // 改为把 utils 下的 product modules 全部搬进 TMP，并按 test_cell_scenario 的口径补 .js。
  const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
  for (const f of fs.readdirSync(path.join(SRC, 'fmg'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, 'fmg', f), path.join(TMP, 'fmg', f));
  }
  for (const f of fs.readdirSync(SRC)) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(SRC, f), path.join(TMP, f));
  }
  const fixSpec = (s) => s.replace(/from '(\.{1,2}\/[^']+)'/g,
    (m, p) => (p.endsWith('.js') ? m : `from '${p}.js'`));
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) fs.writeFileSync(p, fixSpec(fs.readFileSync(p, 'utf8')));
    }
  };
  walk(TMP);
  fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'module' }));
  const mod = (f) => import(pathToFileURL(path.join(TMP, 'provinceGen', f)).href);
  const { buildCells } = await mod('cells.js');
  const { buildTerrain } = await mod('terrain.js');
  const { growProvinces } = await mod('provinces.js');
  const { buildProvinceBorders, buildProvinceRings } = await mod('borders.js');

  const cells = buildCells({ width: 260, height: 180, spacing: 10, jitter: 0.4, rng: mulberry32(3) });
  const terrain = buildTerrain(cells, { seed: 3, landRatio: 0.62 });
  // 在陆地中央挖一片“湖格”
  const lakeCells = [];
  for (let i = 0; i < cells.count; i++) {
    const x = cells.points[i * 2];
    const y = cells.points[i * 2 + 1];
    if (terrain.land[i] !== 1) continue;
    if (Math.abs(x - 130) < 22 && Math.abs(y - 90) < 18) {
      terrain.lake[i] = 1;
      lakeCells.push(i);
    }
  }

  check('① 构造：中央真的有一片湖格（否则后面的断言是空跑）', () => {
    assert(lakeCells.length >= 8, `湖格只有 ${lakeCells.length} 格，fixture 没造出湖`);
    return `${lakeCells.length} 格`;
  });

  const res = growProvinces(cells, terrain, { count: 8, rng: mulberry32(11) });

  check('② 湖格不归任何省（labels = -1）', () => {
    const bad = lakeCells.filter((i) => res.labels[i] >= 0);
    assert(bad.length === 0, `${bad.length} 个湖格被划进了省（第一个 ${bad[0]}）`);
    return `${lakeCells.length} 格全部 -1`;
  });

  check('③ 其余陆地格仍然都有主（湖不归省不等于漏格）', () => {
    let left = 0;
    for (let i = 0; i < cells.count; i++) {
      if (terrain.land[i] === 1 && !terrain.lake[i] && res.labels[i] < 0) left++;
    }
    assert(left === 0, `${left} 个陆地格没主`);
    assert(res.stats.unassignedLand === 0, `stats.unassignedLand=${res.stats.unassignedLand}`);
    return 'unassignedLand=0';
  });

  check('④ 省环不覆盖湖：按绕数（nonzero）判，没有任何湖格落在省里', () => {
    const borders = buildProvinceBorders(cells, res.labels, { smoothIters: 1 });
    const rings = buildProvinceRings(cells, res.labels, borders);
    // 绕数：环按它自己的走向累加；省若把湖包住，外边环 + 反向的洞环会抵消（= 不在省里）
    const winding = (provRings, x, y) => {
      let w = 0;
      for (const ring of provRings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const a = ring[j], b = ring[i];
          if (a.y <= y) {
            if (b.y > y && (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y) > 0) w++;
          } else if (b.y <= y && (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y) < 0) w--;
        }
      }
      return w;
    };
    let covered = 0;
    for (const c of lakeCells) {
      const x = cells.points[c * 2], y = cells.points[c * 2 + 1];
      for (let p = 0; p < rings.rings.length; p++) {
        if (winding(rings.rings[p] || [], x, y) !== 0) { covered++; break; }
      }
    }
    assert(covered === 0, `${covered}/${lakeCells.length} 个湖格被省环绕数覆盖（填色会盖住湖面）`);
    return `${lakeCells.length} 个湖格全部在省外（绕数 0）`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n=== 湖格不归省（留湖自己的水面） ${results.length - failed.length}/${results.length} 通过 ===`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
