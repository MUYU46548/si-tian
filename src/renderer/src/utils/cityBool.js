/**
 * cityBool.js —— 面布尔（并 / 差 / 交）：只做湖 / 绿地 / 手画面
 *
 * 引擎：polygon-clipping（MIT，司天已有依赖）由调用方注入（clip = { union, difference, intersection }），
 *       本模块不 import 裸模块 —— Node 单测可直接 import('polygon-clipping') 注进来。
 * 口径（筹划 q16 B）：操作数第一个是“主体”，其余是“对象”；只做面-面，不含街区/宗地/线/河。
 * 结果：主体更新为首块；并/差出来的额外块新建为同类对象（u-lake-N / u-block-N）；操作数对象删除。
 *       结果里的洞（内环）暂不保留（数据模型只有外环），会在 message 里如实说明。
 */
import { polyCentroid } from './cityLock.js';
import { nextObjectId } from './cityEdit.js';

/**
 * 带兜底的布尔（同 polygonBool.robustOp 口径，但本模块不依赖它，避免拖进整套省界几何）：
 * polygon-clipping 在退化几何上会抛错 → 把坐标吸附到 1e-3 再算一次，并在结果里如实标 snapped。
 */
function snapMulti(mp, q = 1e-3) {
  const sr = (ring) => (ring || []).map((p) => [Math.round(p[0] / q) * q, Math.round(p[1] / q) * q]);
  return (mp || []).map((poly) => (poly || []).map(sr));
}
export function robustOp(clip, op, ...args) {
  try {
    return { multi: clip[op](...args), snapped: false };
  } catch (e) {
    const first = (e && e.message) || String(e);
    try {
      return { multi: clip[op](...args.map((m) => (Array.isArray(m) ? snapMulti(m) : m))), snapped: true, error: first };
    } catch (e2) {
      return { multi: null, snapped: true, error: `${first} → 吸附后仍失败：${(e2 && e2.message) || e2}` };
    }
  }
}

export const BOOL_OPS = [
  { id: 'union', label: '并集', hint: '把选中的湖/绿地合成一块' },
  { id: 'difference', label: '差集', hint: '第一个减去后面的（从主体里挖掉）' },
  { id: 'intersection', label: '交集', hint: '只保留公共重叠的部分' },
];

const r2 = (v) => Math.round(v * 100) / 100;
const clone = (v) => JSON.parse(JSON.stringify(v));

function getShape(doc, layer, id) {
  if (!doc || !doc.layers) return null;
  if (layer === 'lake') {
    const lk = ((doc.layers.water && doc.layers.water.lakes) || []).find((x) => x && x.id === id);
    return lk && Array.isArray(lk.poly) && lk.poly.length >= 3 ? { obj: lk, poly: lk.poly, layer } : null;
  }
  if (layer === 'block' || layer === 'green') {
    const b = (doc.layers.blocks || []).find((x) => x && x.id === id);
    if (!b || !Array.isArray(b.poly) || b.poly.length < 3) return null;
    const cover = b.cover || 'built';
    if (cover === 'built' && !b.custom) return null;   // 只做湖 / 绿地 / 手画面（不动建成街区）
    return { obj: b, poly: b.poly, layer: 'block' };
  }
  return null;
}

function toMulti(poly) {
  const ring = [];
  for (const p of poly) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const q = [p[0], p[1]];
    const last = ring[ring.length - 1];
    if (last && last[0] === q[0] && last[1] === q[1]) continue;
    ring.push(q);
  }
  if (ring.length < 3) return null;
  if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push([ring[0][0], ring[0][1]]);
  return [[ring]];
}

/** 可用性：返回 true 或原因 */
export function boolAvailable(doc, op, items) {
  if (!BOOL_OPS.some((o) => o.id === op)) return '未知的布尔运算';
  if (!Array.isArray(items) || items.length < 2) return '至少选两个面（第一个是主体）';
  const shapes = [];
  for (const it of items) {
    const s = it && getShape(doc, it.layer || it.kind, it.id);
    if (!s) return '只能对湖 / 绿地 / 手画面做布尔（不含街区、宗地、线）';
    if (!toMulti(s.poly)) return '选中的面顶点不合法';
    shapes.push(s);
  }
  if (op === 'intersection' && shapes.length < 2) return '交集至少两个面';
  return true;
}

function ringToPts(ring) {
  const pts = [];
  for (const p of ring || []) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const q = [r2(p[0]), r2(p[1])];
    const last = pts[pts.length - 1];
    if (last && last[0] === q[0] && last[1] === q[1]) continue;
    pts.push(q);
  }
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  return pts;
}

function syncLake(lk, poly) {
  const c = polyCentroid(poly);
  let area = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
  area = Math.abs(area) / 2;
  lk.cx = r2(c[0]); lk.cy = r2(c[1]); lk.r = r2(Math.sqrt(Math.max(1, area) / Math.PI));
  lk.poly = poly;
}
function syncBlock(b, poly) {
  const c = polyCentroid(poly);
  let area = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
  b.poly = poly;
  b.center = [r2(c[0]), r2(c[1])];
  b.area = Math.round(Math.abs(area) / 2);
}

/**
 * 执行布尔。items[0] 是主体。clip 是 polygon-clipping 模块。
 * @returns {{doc, select, message, snapped?:boolean}} | null
 */
export function applyBool(doc, op, items, clip) {
  const ok = boolAvailable(doc, op, items);
  if (ok !== true || !clip || typeof clip[op] !== 'function') return null;
  const shapes = items.map((it) => getShape(doc, it.layer || it.kind, it.id));
  const multis = shapes.map((s) => toMulti(s.poly));
  const res = op === 'union'
    ? robustOp(clip, 'union', ...multis)
    : op === 'difference'
      ? robustOp(clip, 'difference', multis[0], ...multis.slice(1))
      : robustOp(clip, 'intersection', ...multis);
  if (!res.multi) return null;
  const polys = (res.multi || []).map((poly) => ({ outer: ringToPts((poly || [])[0]), holes: Math.max(0, (poly || []).length - 1) }))
    .filter((p) => p.outer.length >= 3);
  let holes = polys.reduce((s, p) => s + (p.holes > 0 ? 1 : 0), 0);

  const next = clone(doc);
  const subject = shapes[0];
  const subLayer = subject.layer;
  const subId = subject.obj.id;
  const dropIds = new Set(shapes.slice(1).map((s) => s.obj.id));
  const dropArr = (arr) => (Array.isArray(arr) ? arr.filter((x) => !(x && dropIds.has(x.id))) : arr);

  let select = [];
  if (subLayer === 'lake') {
    next.layers.water = next.layers.water || { rivers: [], lakes: [], tributaries: [] };
    next.layers.water.lakes = dropArr(next.layers.water.lakes || []);
  } else {
    next.layers.blocks = dropArr(next.layers.blocks || []);
  }
  if (!polys.length) {
    // 结果为空：主体也删掉
    if (subLayer === 'lake') next.layers.water.lakes = (next.layers.water.lakes || []).filter((x) => x && x.id !== subId);
    else next.layers.blocks = (next.layers.blocks || []).filter((x) => x && x.id !== subId);
    return { doc: next, select: [], message: '布尔结果为空：已移除选中的面', snapped: res.snapped };
  }
  for (let i = 0; i < polys.length; i++) {
    const poly = polys[i].outer;
    if (i === 0) {
      if (subLayer === 'lake') {
        const lk = (next.layers.water.lakes || []).find((x) => x && x.id === subId);
        if (lk) { syncLake(lk, poly); select.push({ layer: 'lake', id: subId }); }
      } else {
        const b = (next.layers.blocks || []).find((x) => x && x.id === subId);
        if (b) {
          syncBlock(b, poly);
          delete b.estatePlan; delete b.yardPoly; delete b.trees; delete b.well;
          select.push({ layer: 'block', id: subId });
        }
      }
    } else {
      const nid = nextObjectId(next, subLayer === 'lake' ? 'u-lake' : 'u-block');
      const src = JSON.parse(JSON.stringify(subject.obj));
      src.id = nid; src.custom = true;
      delete src.estatePlan; delete src.yardPoly; delete src.trees; delete src.well;
      if (subLayer === 'lake') { syncLake(src, poly); next.layers.water.lakes.push(src); select.push({ layer: 'lake', id: nid }); }
      else { syncBlock(src, poly); next.layers.blocks.push(src); select.push({ layer: 'block', id: nid }); }
    }
  }
  const label = (BOOL_OPS.find((o) => o.id === op) || {}).label || op;
  let msg = `已${label}：得到 ${polys.length} 块`;
  if (holes) msg += `（${holes} 块含内洞，当前数据只保留外轮廓）`;
  if (res.snapped) msg += '（几何退化，已吸附重算）';
  return { doc: next, select, message: msg, snapped: res.snapped, holes };
}
