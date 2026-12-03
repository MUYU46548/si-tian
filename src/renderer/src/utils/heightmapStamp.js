// utils/heightmapStamp.js — **高度图内容指纹**（2026-12-03）
//
// 为什么要它：浮雕整幅栅格的缓存键原来是"高度图对象引用"，于是同一份数据只要换了对象
// （打开项目时的 adopt/规范化、撤销后重放、绑定行星来回切）就白烘一遍整幅图 ——
// 实测开图时同一份 23912 格的高度图被烘了两张（1152×683 / 1024×499）。
//
// 指纹取"格数 + 高度长度 + 抽样校验和 + 海岸线点数 + 格距"：
//   · 便宜（每 97 格抽一个，24k 格 ≈ 250 次加法）；
//   · 同一份数据永远同一个值；改一格高度也会变（单测 `test_relief_bake_key.js` a2 守）。
//
// 本文件**不 import 任何东西**（纯函数、可在 Node 里单测）—— 别把渲染依赖带进来。

/**
 * 高度图内容指纹。
 *
 * 🔴 求和用**整数**（每格 ×1000 取整）：同一份数据在"刚生成时是普通数组、存盘再读回来是
 * Float32Array"两种情况下，浮点求和的尾数会差（实测 572800.6295641974 vs 572800.636），
 * 指纹就永远对不上、缓存永远不命中。量化到 1e-3 之后两边都是同一个整数。
 *
 * @param {{h?:ArrayLike<number>, grid?:{cellsX?:number, cellsY?:number, spacing?:number}, shoreline?:Array}} hm
 * @returns {string} 指纹（空高度图返回 ''）
 */
export function heightmapStamp(hm) {
  if (!hm) return '';
  const grid = hm.grid || {};
  const h = hm.h || [];
  const n = h.length | 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = Number(h[i]);
    if (Number.isFinite(v)) sum += Math.round(v * 1000);
  }
  const shore = hm.shoreline && hm.shoreline.length ? hm.shoreline.length : 0;
  return `${grid.cellsX | 0}x${grid.cellsY | 0}|${n}|${sum}|${shore}|${Number(grid.spacing) || 0}`;
}
