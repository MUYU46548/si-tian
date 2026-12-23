// scenario/layers/autoRivers.js — 自动河（树枝状河网 + 代表路径）绘制（2026-12-23 从 ScenarioMap 搬出）
//
// 行为与搬家前逐字一致；搬出是为了给静态层缓存接线腾出 ScenarioMap 行数（≤5,762 棘轮）。
// 口径（原注释保留）：
//   · 河网（树枝状）优先：它才是“河”的观感本体；
//   · 与地图自带河流对齐：同色（BASEMAP_RIVER_COLOR）、同一条线宽公式、同样单遍实线；
//   · 宽度走屏幕像素（widthPx），否则放大后自动河会比自带河粗一倍以上；
//   · 几何按数据引用缓存（autoRiverPartsFor）：闸门 / 剪枝 / 成链 / 抽稀 / 裁岸线都与相机无关。
import { smoothPolyline, TRACE_SMOOTH_ITERATIONS } from '../../utils/riverTrace';
import { buildRiverPolyline, strokeRiver, BASEMAP_RIVER_COLOR } from '../../utils/riverRender';
import { RIVER_NET_CURVE_SUBDIV } from '../riverTuning';

/**
 * @param {CanvasRenderingContext2D} c
 * @param {object} a 依赖（组件当前值）
 *   net/partsFor/terrain/segMax/strokeNet/minPx/rivers/spacing/toPx
 */
export function drawAutoRiversLayer(c, a) {
  const net = a.net;
  c.save();
  if (net && net.length) {
    const netParts = a.partsFor(net, a.terrain, a.segMax);
    if (netParts.length) {
      a.strokeNet(c, netParts, {
        toPx: a.toPx,
        maxFlow: a.segMax,
        color: BASEMAP_RIVER_COLOR,
        minPx: a.minPx,
        subdiv: RIVER_NET_CURVE_SUBDIV,
      });
    }
  }
  // 代表路径照旧画（它是“命名/分级”的对象；没有段数据时它就是唯一的东西）
  if (!net || !net.length) {
    const drawList = (a.rivers || [])
      .map((river, idx) => ({ river, idx, flow: (river && river.flow) || 0 }))
      .sort((p, q) => (p.flow - q.flow) || (p.idx - q.idx));
    for (const item of drawList) {
      const river = item.river;
      const raw = Array.isArray(river) ? river : (river && river.points);
      if (!raw || raw.length < 2) continue;
      const sm = smoothPolyline(raw, TRACE_SMOOTH_ITERATIONS);
      const poly = buildRiverPolyline(
        { points: sm, flows: river && river.flows, flow: item.flow, width: river && river.width },
        { spacing: a.spacing, maxFlow: a.segMax });
      if (!poly) continue;
      strokeRiver(c, poly, { toPx: a.toPx });
    }
  }
  c.restore();
}
