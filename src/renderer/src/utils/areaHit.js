/**
 * areaHit.js —— 区域地图对象命中与几何测量纯函数（2026-12-23）
 *
 * 纯函数模块：无 DOM / 无 store（Node 可直接 import）。
 * 交互约定见 docs/plan/AREA_EDITOR_RESEARCH_20261223.md（FMG / OFMP 的做法）。
 *   - 道路选中后：拖控制点改线 / 点已有点删点 / 点线本身加控制点（线段最近点 = 新点位置）
 *   - 文本标签按估算包围盒命中（CJK 1em、其余 0.56em；字号是地图世界单位）
 *
 * 线段最近点复用 OFMP 的 MIT 纯函数 nearestOnPoints（src/renderer/src/utils/ofmp/line-math.js），
 * 不自己写第二份投影算法。
 */

import { nearestOnPoints } from './ofmp/line-math.js';

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

/**
 * 点到线段的距离与最近点（复用 OFMP nearestOnPoints）。
 * @returns {{dist:number, t:number, x:number, y:number}} t∈[0,1] 为投影参数，x/y 为最近点
 */
export function distPointToSegment(wx, wy, ax, ay, bx, by) {
  const hit = nearestOnPoints([{ x: ax, y: ay }, { x: bx, y: by }], { x: wx, y: wy });
  if (!hit) return { dist: Math.hypot(wx - ax, wy - ay), t: 0, x: ax, y: ay };
  return { dist: hit.d, t: hit.t, x: hit.x, y: hit.y };
}

/**
 * 折线上离 (wx,wy) 最近的线段（复用 OFMP nearestOnPoints；超出 maxDist 的不算）。
 * 返回的 index 是线段起点下标（加点时插到 index+1）。
 * @returns {{index:number, t:number, x:number, y:number, dist:number} | null}
 */
export function nearestPolylineSegment(points, wx, wy, maxDist = Infinity) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const pts = [];
  for (const p of points) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    pts.push({ x: p.x, y: p.y });
  }
  const hit = nearestOnPoints(pts, { x: wx, y: wy });
  if (!hit || hit.d > maxDist) return null;
  return { index: hit.index, t: hit.t, x: hit.x, y: hit.y, dist: hit.d };
}

/**
 * 折线顶点命中：返回距离 ≤ radius 的最近顶点 { index, dist }；没有返回 null。
 * 稠密折线（如 cityPlan 生成的街道，采样间隔约 5 个世界单位）按相邻间距封顶：
 *   每个顶点的有效半径 = min(radius, 0.45 × 到相邻顶点的最短距离)
 *   —— 否则 10 屏幕像素的命中圈会把整条线吃掉，“点线本身加控制点”永远触发不了（只会删点）。
 */
export function hitPolylineVertex(points, wx, wy, radius) {
  if (!Array.isArray(points) || !points.length) return null;
  const r = num(radius, 0);
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const d = Math.hypot(wx - p.x, wy - p.y);
    if (d > r) continue;
    const prev = points[i - 1];
    const next = points[i + 1];
    let gap = Infinity;
    if (prev && Number.isFinite(prev.x) && Number.isFinite(prev.y)) gap = Math.min(gap, Math.hypot(p.x - prev.x, p.y - prev.y));
    if (next && Number.isFinite(next.x) && Number.isFinite(next.y)) gap = Math.min(gap, Math.hypot(next.x - p.x, next.y - p.y));
    const cap = Number.isFinite(gap) ? Math.min(r, gap * 0.45) : r;
    if (d <= cap && d < bestD) { bestD = d; best = i; }
  }
  return best >= 0 ? { index: best, dist: bestD } : null;
}

/** 文本宽度估值（世界单位，字号同为世界单位）：CJK 按 1em，其余按 0.56em */
export function estimateTextWidth(text, fontSize = 16) {
  const s = String(text == null ? '' : text);
  const fz = Number(fontSize) || 16;
  let em = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) || 0;
    em += cp >= 0x2e80 ? 1 : 0.56;
  }
  return em * fz;
}

/** 文本标签命中：以 (x,y) 为中心的估算包围盒（pad 为世界单位外扩） */
export function hitTextLabel(label, wx, wy, pad = 0) {
  if (!label) return false;
  const fz = Number(label.fontSize) || 16;
  const halfW = estimateTextWidth(label.text, fz) / 2 + num(pad, 0);
  const halfH = fz * 0.6 + num(pad, 0);
  return Math.abs(wx - num(label.x, 0)) <= halfW && Math.abs(wy - num(label.y, 0)) <= halfH;
}
