// utils/labelProtoTiers.js — C 单档原型：省名档的缩放档位表（纯函数；2026-12-18）
//
// 口径（问卷 1218-label-tier-v2 T1 用户 12-18 19:54 选 C）：
//   · 把连续 cameraScale 切成固定档位（`scale ∈ [lo, hi)` → 一个档）；
//   · 同一档内：省名标签的世界锚点/路径、显示集、字号全部按档首（canonical = lo）算一次，档内不变；
//   · 跨档才换档重算。
//   · 原型只用于“省名档”（`polityLabelTier === 'province'`），以 1.2 与 4.0 为档位下界
//     （对应验收的 120% / 400% 两个同机位点）。
//
// 纯函数，不碰 DOM / store；Node 直接测（`scripts/tests/unit/test_label_proto_bands.js`）。

/** 全档位边界（cameraScale）；只列 > 省名档起点 sMin 的。1.2 / 4.0 必须是下界。 */
export const PROTO_BAND_EDGES = Object.freeze([
  0.96, 1.08, 1.2, 1.5, 2.0, 2.6, 3.2, 4.0, 5.0, 6.5, 8.5, 11, 15, 20, 27, 36,
]);

/** 与相机上限一致（ScenarioMap 的 cameraScale 夹在 0.1..50）。 */
export const PROTO_MAX_SCALE = 50;

/**
 * 2026-12-19（A 默认启用原型）：数据规模保护。
 * 已实测：300 省验收项目。未验：415 省孤本 / 1 万省；超过上限走旧路径，不拿大数据赌新布局。
 */
export const PROTO_MAX_LAND_PROVINCES = 400;

/** 陆地省数量是否在原型已验规模内（海省不计；0/NaN 不算）。 */
export function protoSupportsLandCount(n) {
  return Number.isFinite(n) && n > 0 && n <= PROTO_MAX_LAND_PROVINCES;
}

/**
 * 档位边界表（含省名档起点 sMin 作为首档下界）。
 * @param {number} sMin 省名档起点（平均省宽 × cameraScale ≥ 40px 的 cameraScale）
 * @returns {number[]} 递增边界（长度 ≥ 2）
 */
export function protoBandEdges(sMin) {
  const lo = Number.isFinite(sMin) && sMin > 0 ? sMin : 0.87;
  const edges = [lo];
  for (const e of PROTO_BAND_EDGES) if (e > lo + 1e-6) edges.push(e);
  return edges;
}

/**
 * cameraScale → 档位（含档首 canonical = lo）。
 * 小于 sMin 时返回 null（还没到省名档 → 原型不接管）。
 * @param {number} scale
 * @param {number} sMin
 * @returns {{id:string, idx:number, lo:number, hi:number, canonical:number}|null}
 */
export function protoBandForScale(scale, sMin) {
  const s = Number(scale);
  if (!(s > 0)) return null;
  const lo0 = Number.isFinite(sMin) && sMin > 0 ? sMin : 0.87;
  const edges = protoBandEdges(lo0);
  if (s < lo0 - 1e-9) return null;
  let i = 0;
  for (let k = 1; k < edges.length; k++) {
    if (edges[k] <= s + 1e-9) i = k;
    else break;
  }
  const lo = edges[i];
  const hi = i + 1 < edges.length ? edges[i + 1] : PROTO_MAX_SCALE;
  return { id: `band-${i}-${lo.toFixed(4)}`, idx: i, lo, hi, canonical: lo };
}
