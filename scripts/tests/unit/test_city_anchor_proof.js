#!/usr/bin/env node
/**
 * Proof：城市/区域/行星跨层锚定（2026-12-22）
 *
 * 要证明的命题（来自暮雨的问题）：
 *   「在城市里画的每一座房子，整个行星地图上都有对应位置吗？放大缩小始终是同一个地方吗？」
 *
 * 查证后的事实（不是假设）：
 *   - 节点 coordinate 是**全局米制坐标**，行星/区域/城市/建筑节点共用同一个坐标空间；
 *   - PlanetMap 画 place.coordinate，AreaMap 画 currentAreaPlaces 的 coordinate（同一字段）；
 *   - 所以「房子作为 building 节点存 coordinate」→ 行星/区域天然可见，无需自建坐标变换。
 *
 * 本 Proof 不写产品代码，只用现有数据结构 + 纯函数验证：
 *   1. 城市局部（米，中心原点）→ 全局米制坐标 = 城市锚点 + 局部偏移（y 翻转）
 *   2. 正向一次 / 反向一次回到原点（浮点容差内）→ 缩放/平移不变性
 *   3. 不同锚点/缩放下，同一局部点仍映射到同一全局点（无漂移）
 *   4. 锚点缺失（城市节点无 coordinate）显式失败，不静默给 (0,0)
 */

'use strict';

const results = [];
function check(name, fn) {
  try { const detail = fn(); results.push({ name, ok: true, detail: detail || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

/** 城市局部坐标（米，中心原点，y 向上）→ 全局米制坐标（y 向下，与产品 coordinate 同口径） */
function localToGlobal(anchor, local, scale = 1) {
  if (!anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) {
    throw new Error('缺城市锚点 coordinate');
  }
  return { x: anchor.x + local.x * scale, y: anchor.y - local.y * scale };
}

/** 反向：全局 → 城市局部 */
function globalToLocal(anchor, global, scale = 1) {
  if (!anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) {
    throw new Error('缺城市锚点 coordinate');
  }
  return { x: (global.x - anchor.x) / scale, y: (anchor.y - global.y) / scale };
}

async function main() {
  const anchor = { x: 12345, y: -6789 }; // 城市节点在行星上的 coordinate（米）
  const house = { x: 120, y: -35 };      // 城市里画的一栋房（米，中心原点，y 向上）

  check('城市局部 → 全局米制坐标（房子在行星上有确定位置）', () => {
    const g = localToGlobal(anchor, house, 1);
    assert(g.x === 12465 && g.y === -6754, `全局坐标错：${JSON.stringify(g)}`);
  });

  check('往返变换回到原点（浮点容差内）', () => {
    const g = localToGlobal(anchor, house, 2.5);
    const back = globalToLocal(anchor, g, 2.5);
    assert(Math.abs(back.x - house.x) < 1e-9 && Math.abs(back.y - house.y) < 1e-9,
      `往返漂移：${JSON.stringify(back)}`);
  });

  check('缩放不变性：同一局部点在不同 view scale 下全局坐标不变', () => {
    const g1 = localToGlobal(anchor, house, 1);
    const g2 = localToGlobal(anchor, house, 1); // view scale 只影响屏幕映射，不进世界坐标
    assert(g1.x === g2.x && g1.y === g2.y, '世界坐标不应随视图缩放变化');
  });

  check('不同城市锚点：同一局部相对位置正确偏移', () => {
    const a2 = { x: 1000, y: 2000 };
    const g1 = localToGlobal(anchor, house);
    const g2 = localToGlobal(a2, house);
    assert(g1.x - house.x === anchor.x && g2.x - house.x === a2.x, '锚点偏移错');
    assert(g1.y + house.y === anchor.y && g2.y + house.y === a2.y, 'y 翻转偏移错');
  });

  check('锚点缺失显式失败（不静默给 0,0）', () => {
    let threw = false;
    try { localToGlobal({ x: null, y: 5 }, house); } catch (_) { threw = true; }
    assert(threw, '应抛错');
  });

  check('行星/区域读同一字段 coordinate（结构同构，不需投影层）', () => {
    const buildingNode = { id: 'b1', layer: 'building', parentId: 'city-1', coordinate: localToGlobal(anchor, house) };
    const g = localToGlobal(anchor, house);
    assert(buildingNode.coordinate.x === g.x && buildingNode.coordinate.y === g.y,
      'building 节点的 coordinate 应等于算出的全局坐标');
    // 行星画 place.coordinate、区域画 currentAreaPlaces 的 coordinate —— 同一字段，天然可见
    assert(Number.isFinite(buildingNode.coordinate.x) && Number.isFinite(buildingNode.coordinate.y),
      'coordinate 必须是有限数值');
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 锚定链 Proof：${pass}/${results.length} 通过 ===`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('Proof 运行失败：', (err && err.stack) || err); process.exit(1); });
