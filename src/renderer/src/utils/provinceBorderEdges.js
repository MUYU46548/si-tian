// utils/provinceBorderEdges.js — 从共边索引里挑“**省-省**省界”（纯函数，Node 可测；2026-12-14）
//
// ── 它解决什么（用户 2026-12-14：「所有省份和海岸（湖泊）交接的边是不是还有些奇怪？」）──
// 旧实现（`provinces.js#drawProvinceBordersLayer`）把**每个省多边形的整圈**描一遍，
// 于是海岸线/湖岸也被当成“省界”描了一条深线（EU4 里海陆边归海岸层，省界只出现在省与省之间），
// 而且省界描边居中在折线上 → 一半压进水里。
//
// 判据（现成的数据，不新算几何）：`renderEdgeIndexFor(terrain)` 的每条边带 `provs`：
//   · `provs.length >= 2` → 两个省共用这条边 → **省界**，要画；
//   · `provs.length === 1` → 只有一家 → 海岸/湖岸 → **不画**（留给 `coast.js`）。
// 海域省按 `skipSea` 处理：`landsea` 档整层不画海省边（否则整片海变成六边形格纸，见 2026-12-02 注释）。
//
// 纯函数、不碰 canvas / Vue / store：栅格化与描边仍在 `provinces.js`。

/**
 * @param {Map<string, {a:{x:number,y:number}, b:{x:number,y:number}, provs:number[]}>} index
 *        `renderEdgeIndexFor(terrain)` 的结果
 * @param {Array<{kind?:string}>} terrain `baseMap.terrain`
 * @param {{skipSea?:boolean, seaOnly?:boolean}} [opts]
 *        `skipSea` = landsea 档（海省边不画）；
 *        `seaOnly` = 只取**海-海共边**（2026-12-19：政治档的 EU4 式海区线单独一条淡线，
 *        与陆省界分开描；陆-海与海-陆仍归海岸层）
 * @returns {Array<{a:{x:number,y:number}, b:{x:number,y:number}, provs:number[]}>}
 */
export function pickProvinceBorderEdges(index, terrain, opts = {}) {
  const skipSea = opts.skipSea === true;
  const seaOnly = opts.seaOnly === true;
  const out = [];
  if (!index || typeof index.values !== 'function') return out;
  const list = Array.isArray(terrain) ? terrain : [];
  for (const e of index.values()) {
    if (!e || !e.a || !e.b || !Array.isArray(e.provs) || e.provs.length < 2) continue;
    let allLand = true;
    let allSea = true;
    for (const pi of e.provs) {
      const p = list[pi];
      if (!p || p.kind === 'sea') allLand = false;
      else allSea = false;
    }
    if (seaOnly) {
      // 2026-12-19：只要海-海共边（政治档海区线）；陆-海/陆-陆都不算
      if (allSea) out.push(e);
      continue;
    }
    // 陆-陆：省界（要画）
    // 海-海：只有非 landsea 档才画（与旧口径一致）
    // 陆-海：海岸线 → 不画
    if (allLand || (allSea && !skipSea)) out.push(e);
  }
  return out;
}
