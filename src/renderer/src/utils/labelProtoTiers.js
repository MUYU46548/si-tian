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
 * 2026-12-19（用户：8000 省视野里也只有一两百个，性能账不该无限增长）：
 * 省名档原型不做整图 plan，只给**当前视口**外扩一圈的窗口建 plan。
 * 窗口尺寸随屏幕大小与当前档位缩放变化，与总省数无关；窗口外扩 margin（≥0.5）后
 * 按窗口尺寸的 1/4 对齐网格，平移未跨格时 key 不变、继续复用同一份 plan。
 */
export const PROTO_VIEW_MARGIN = 0.5;
/** 允许调用方收紧到的最小外扩：0.25 时窗口仍能盖住可见矩形（step=rw/4，rw=1.5×视口）。 */
export const PROTO_VIEW_MARGIN_MIN = 0.25;

/**
 * 视口窗口（世界坐标）：以当前视口世界中心为中心，覆盖 visible * (1 + 2*margin)。
 * 返回 { minX, minY, maxX, maxY, w, h, key }；尺寸只取决于屏幕尺寸与档首缩放。
 * @param {number} screenW @param {number} screenH
 * @param {number} centerX @param {number} centerY 世界中心
 * @param {number} canonicalScale 档首 cameraScale
 * @param {number} [margin=0.5]
 */
export function protoWindowFor(screenW, screenH, centerX, centerY, canonicalScale, margin = PROTO_VIEW_MARGIN) {
  const w0 = Number(screenW);
  const h0 = Number(screenH);
  const S = Number(canonicalScale);
  const cx = Number(centerX);
  const cy = Number(centerY);
  if (!(w0 > 0) || !(h0 > 0) || !(S > 0) || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  const m = Math.max(PROTO_VIEW_MARGIN_MIN, Number.isFinite(Number(margin)) ? Number(margin) : PROTO_VIEW_MARGIN);
  const vw = w0 / S;
  const vh = h0 / S;
  const rw = vw * (1 + 2 * m);
  const rh = vh * (1 + 2 * m);
  // 网格步长必须 ≤ m*vw（窗口相对中心最多偏一个 step），否则收紧 margin 后
  // 会出现“窗口没盖住可见矩形”的洞。m=0.5 时 k=4（旧口径），m=0.25 时 k=6。
  const k = Math.max(4, Math.ceil(2 + 1 / m));
  const stepX = rw / k;
  const stepY = rh / k;
  const minX = Math.floor((cx - rw / 2) / stepX) * stepX;
  const minY = Math.floor((cy - rh / 2) / stepY) * stepY;
  const maxX = minX + rw;
  const maxY = minY + rh;
  const q = (v) => Math.round(v * 1000) / 1000;
  return { minX, minY, maxX, maxY, w: rw, h: rh, key: `r${q(minX)}:${q(minY)}:${q(maxX)}:${q(maxY)}` };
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
