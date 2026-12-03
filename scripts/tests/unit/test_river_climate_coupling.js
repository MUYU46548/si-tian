#!/usr/bin/env node
/**
 * Node 单测：气候 → 河网（降水当汇流权重）的**接线**（2026-12-03）
 *
 * 用户原话："气候和地形都做完了吗？河流不应该跟那些东西联动吗？"
 * 事实：`utils/fmg/rivers.js#buildRiverNetwork` 早就把 `hm.prec` 当 flux 权重
 * （每格贡献 `prec / cellModifier`，见该文件 ① 汇流量那段），但**生产调用点**
 * `store/geodataModules/scenarioEditing.js` 生成地形时只传了 `{ grid, h, lakes }`
 * —— 气候刚在同一函数里算出来、就躺在 `payload.prec`，却漏传了。
 * 后果（sample 实测）：656 条河的 width 与沿线降水的相关 corr=0.022（= 没关系），
 * 干湿两半的河格覆盖 36.8% / 47.7%（几乎一样）。
 * 同一份地形喂上 prec 后：干区 25.4% / 湿区 64.4%。
 *
 * 判据：
 *   a1 同一份地形，喂 prec 后：湿区起河变多、干区起河变少（两个方向都要动）
 *   a2 负向探针：降水改成"处处相同"时两半仍然均衡 —— 差别来自降水**分布**，不是"传了 prec"
 *   a3 生产接线点必须把气候传进去（读源码断言 `prec: payload.prec` 在 buildRiverNetwork 实参里）
 *   a4 全 0 的 prec（还没派生气候）必须退回"均匀降雨"，结果与不传一致
 *   a5 反向探针：把 a3 断言的 `prec: payload.prec` 从源码里删掉后，a3 的判据确实会红
 *
 * 用法：node scripts/tests/unit/test_river_climate_coupling.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (e) {
    results.push({ name, ok: false, detail: (e && e.message) || String(e) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// 合成世界：48×32 / 格距 10，南低北高（下半入海），左半湿 90 / 右半干 20
function makeWorld(mode = 'split') {
  const cols = 48, rows = 32, sp = 10;
  const h = new Float32Array(cols * rows);
  const prec = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      h[i] = 60 + 14 * Math.sin(c / 4.2) + 6 * Math.sin(c / 1.7 + r / 3) - r * 1.9;
      if (mode === 'split') prec[i] = c < cols / 2 ? 90 : 20;
      else if (mode === 'uniform') prec[i] = 50;
      else prec[i] = 0;                       // 'zero' = 还没派生气候
    }
  }
  const pts = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) pts.push([c * sp, r * sp]);   // ⚠️ 必须是 [x,y]
  return { cols, rows, sp, h, prec, grid: { cellsX: cols, cellsY: rows, spacing: sp, points: pts } };
}

function countByHalf(net, w) {
  let wet = 0, dry = 0;
  for (const r of net.rivers || []) {
    if (!r.points || r.points.length < 2) continue;
    let s = 0, n = 0;
    for (const p of r.points) {
      const c = Math.round(p.x / w.sp), rr = Math.round(p.y / w.sp);
      const i = rr * w.cols + c;
      if (i >= 0 && i < w.prec.length) { s += w.prec[i]; n++; }
    }
    if (!n) continue;
    if (s / n > 55) wet++; else dry++;
  }
  return { wet, dry, total: wet + dry };
}

(async () => {
  const { buildRiverNetwork } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'fmg', 'rivers.js')).href
  );
  const w = makeWorld('split');
  const run = (prec) => buildRiverNetwork({ grid: w.grid, h: w.h, lakes: [], prec }, { minFlux: 80, seaLevel: 20 });
  const noPrec = run(null);
  const withPrec = run(w.prec);
  const base = countByHalf(noPrec, w);
  const fed = countByHalf(withPrec, w);

  check('a1 喂气候后：湿区起河变多、干区起河变少', () => {
    assert(base.wet > 0 && base.dry > 0, `基线没长出两半的河：${JSON.stringify(base)}`);
    assert(fed.wet > base.wet * 1.15, `湿区没变多：${base.wet} → ${fed.wet}`);
    assert(fed.dry < base.dry * 0.85, `干区没变少：${base.dry} → ${fed.dry}`);
    return `湿区 ${base.wet}→${fed.wet}，干区 ${base.dry}→${fed.dry}`;
  });

  check('a2 负向探针：降水处处相同时两半仍均衡（差别来自分布）', () => {
    const u = countByHalf(run(makeWorld('uniform').prec), w);
    const skew = Math.abs(u.wet - u.dry) / Math.max(1, u.total);
    assert(skew < 0.15, `均匀降水下两半竟然不均：${JSON.stringify(u)}`);
    return `均匀降水：湿 ${u.wet} / 干 ${u.dry}（偏斜 ${(skew * 100).toFixed(0)}%）`;
  });

  check('a3 生产接线点把气候传进河网（源码断言）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/renderer/src/store/geodataModules/scenarioEditing.js'), 'utf8')
      .replace(/\r\n/g, '\n');
    const from = src.indexOf('buildRiverNetwork(');
    assert(from >= 0, '找不到 buildRiverNetwork( 调用');
    const args = src.slice(from, src.indexOf(');', from));
    for (const key of ['grid: payload.grid', 'h: payload.h', 'prec: payload.prec']) {
      assert(args.includes(key), `实参里缺 ${key}（气候没接进河网）`);
    }
    return 'grid / h / prec 都在实参里';
  });

  check('a4 全 0 的 prec（未派生气候）退回均匀降雨', () => {
    const zero = countByHalf(run(new Float32Array(w.prec.length)), w);
    assert(zero.wet === base.wet && zero.dry === base.dry,
      `全 0 prec 与不传 prec 应完全一致：${JSON.stringify(zero)} vs ${JSON.stringify(base)}`);
    return `与不传一致：湿 ${zero.wet} / 干 ${zero.dry}`;
  });

  check('a5 反向探针：删掉 prec 实参后 a3 的判据确实会红', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/renderer/src/store/geodataModules/scenarioEditing.js'), 'utf8');
    const broken = src.replace('prec: payload.prec,', '');
    const from = broken.indexOf('buildRiverNetwork(');
    const args = from >= 0 ? broken.slice(from, broken.indexOf(');', from)) : '';
    assert(!args.includes('prec: payload.prec'), '探针失败：删掉以后居然还匹配得到');
    return '探针红得正确（这正是 2026-12-03 修掉的那一行）';
  });

  const ok = results.filter((r) => r.ok).length;
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}  — ${r.detail}`);
  console.log(`\n${ok}/${results.length} 通过`);
  if (ok !== results.length) process.exit(1);
})();
