#!/usr/bin/env node
// 从 vendor/ofmp/building 的 8 套 ODbL 建筑模板里抽出产品用的小子集
// （中式住宅 china / 北美住宅 north-america / 欧式住宅 europe / 日式町屋 japan /
//   高层办公 global-office / 工业 global-industrial / 商业街区 global-commercial / 混合住宅 global-mixed-residential）。
// 输出：src/renderer/src/utils/ofmpStyles.js（纯数据 + 署名，不进包体积大头）。
// 运行：node scripts/extract-ofmp-templates.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'vendor', 'ofmp', 'building', 'runtime-data');
const OUT = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'ofmpStyles.js');

const STYLES = [
  { key: 'china', label: '中式住宅', dir: 'china', pick: (t) => t.nb >= 3 && t.nb <= 14, max: 5 },
  { key: 'north-america', label: '北美住宅', dir: 'north-america', pick: (t) => t.nb >= 5 && t.nb <= 16, max: 5 },
  { key: 'europe', label: '欧式住宅', dir: 'europe', pick: (t) => t.nb >= 3 && t.nb <= 16, max: 5 },
  { key: 'japan', label: '日式町屋', dir: 'japan', pick: (t) => t.nb >= 3 && t.nb <= 14, max: 5 },
  { key: 'office', label: '高层办公', dir: 'global-office', pick: (t) => t.nb >= 2 && t.nb <= 8 && t.maxH >= 30, max: 5 },
  { key: 'industrial', label: '工业', dir: 'global-industrial', pick: (t) => t.nb >= 2 && t.nb <= 8, max: 5 },
  { key: 'commercial', label: '商业街区', dir: 'global-commercial', pick: (t) => t.nb >= 2 && t.nb <= 12, max: 5 },
  { key: 'mixed-residential', label: '混合住宅', dir: 'global-mixed-residential', pick: (t) => t.nb >= 3 && t.nb <= 16, max: 5 },
];

function ringArea(r) {
  let s = 0;
  for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}
function bbox(rings) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return { x0, y0, x1, y1 };
}
function numTag(tags, k, d) { const v = tags && tags[k]; if (v === undefined) return d; const n = parseFloat(v); return Number.isFinite(n) ? n : d; }
function strTag(tags, k) { return tags && typeof tags[k] === 'string' ? tags[k] : ''; }
function simplifyRing(r, tol) {
  // 去掉近共线点（保形），坐标为米；ring 首尾可能重复
  const pts = r.slice();
  if (pts.length > 2) {
    const a = pts[0], b = pts[pts.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) pts.pop();
  }
  if (pts.length <= 4) return pts;
  const out = [];
  const t2 = tol * tol;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[(i - 1 + pts.length) % pts.length], v = pts[i], q = pts[(i + 1) % pts.length];
    const ax = v[0] - p[0], ay = v[1] - p[1], bx = q[0] - v[0], by = q[1] - v[1];
    const l1 = Math.hypot(ax, ay) || 1, l2 = Math.hypot(bx, by) || 1;
    const cross = (ax * by - ay * bx) / (l1 * l2 || 1);
    const dot = (ax * bx + ay * by) / (l1 * l2 || 1);
    if (Math.abs(cross) < 0.08 && dot > 0) continue; // 近共线
    out.push(v);
  }
  return out.length >= 3 ? out : pts;
}

const out = { generatedAt: new Date().toISOString(), license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors (ODbL-1.0)，经 OFMP building 模板整理', styles: {} };

for (const st of STYLES) {
  const gz = path.join(SRC, st.dir, 'templates-v1.json.gz');
  const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8'));
  const scale = 1 / (j.unitsPerMeter || 10); // 分米 → 米
  const cands = [];
  for (const t of j.templates || []) {
    const bs = Array.isArray(t.buildings) ? t.buildings : [];
    if (!bs.length || !Array.isArray(t.ring_dm) || t.ring_dm.length < 4) continue;
    const levels = bs.map((b) => numTag(b.tags, 'building:levels', 0));
    const heights = bs.map((b) => numTag(b.tags, 'height', 0));
    const maxH = Math.max(...heights, ...levels.map((l) => l * 3));
    const bb = bbox([t.ring_dm]);
    const w = (bb.x1 - bb.x0) * scale, h = (bb.y1 - bb.y0) * scale;
    if (w < 8 || h < 8 || w > 600 || h > 600) continue;
    const area = ringArea(t.ring_dm) * scale * scale;
    if (area < 120 || area > 90000) continue;
    cands.push({ t, bs, nb: bs.length, maxH, w, h, area });
  }
  // 多样取样：按面积排序后均匀取 max 个，优先楼多的/中间体量
  cands.sort((a, b) => Math.abs(a.area - 2500) - Math.abs(b.area - 2500));
  const picked = [];
  for (const c of cands) {
    if (picked.length >= st.max) break;
    if (!st.pick(c)) continue;
    // 避免与已选太像（面积/栋数差）
    if (picked.some((p) => Math.abs(p.area - c.area) / Math.max(1, c.area) < 0.12 && p.nb === c.nb)) continue;
    picked.push(c);
  }
  if (!picked.length) {
    for (const c of cands) { if (picked.length >= 4) break; picked.push(c); }
  }
  out.styles[st.key] = {
    label: st.label,
    source: `vendor/ofmp/building/runtime-data/${st.dir}`,
    templates: picked.map((c, ti) => {
      const bb = bbox([c.t.ring_dm, ...c.bs.map((b) => b.ring_dm)]);
      const cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
      const half = Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) / 2 || 1;
      const norm = (ring) => {
        const pts = simplifyRing(ring, 1.2).map((p) => [
          Math.round(((p[0] - cx) / half) * 100) / 100,
          Math.round(((p[1] - cy) / half) * 100) / 100,
        ]);
        return pts;
      };
      const buildings = c.bs.map((b) => {
        const tags = b.tags || {};
        const lv = numTag(tags, 'building:levels', 0);
        const ht = numTag(tags, 'height', 0);
        return {
          ring: norm(b.ring_dm),
          levels: lv > 0 ? Math.min(80, Math.round(lv)) : (ht > 0 ? Math.min(80, Math.max(1, Math.round(ht / 3))) : 0),
          height: ht > 0 ? Math.round(ht * 10) / 10 : 0,
          kind: strTag(tags, 'building') || 'yes',
          colour: strTag(tags, 'building:colour') || '',
          material: strTag(tags, 'building:material') || '',
        };
      });
      return {
        id: `${st.key}-${ti}`,
        nb: buildings.length,
        aspect: Math.round((c.w / c.h) * 100) / 100,
        buildings,
      };
    }),
  };
  console.log(st.key, 'picked', picked.length, picked.map((p) => `${p.nb}b/${Math.round(p.w)}x${Math.round(p.h)}m`).join(' '));
}

const js = `/**
 * ofmpStyles.js —— 8 套 OFMP 建筑模板的紧凑子集（生成器用）
 *
 * 来源：vendor/ofmp/building/runtime-data/{china,north-america,europe,japan,global-office,global-industrial,global-commercial,global-mixed-residential}
 * 许可：${out.attribution}
 * 生成：node scripts/extract-ofmp-templates.mjs（不要手改；要换模板改脚本重跑）
 *
 * 坐标：模板局部单位盒 [-1, 1] × [-1, 1]（y 向上），每个模板含若干建筑多边形 ring（已去掉近共线点）。
 * 每栋建筑带 levels/height/kind/colour/material（OSM 标签；0 表示未知，由生成器按风格补默认层数）。
 */
export const OFMP_STYLE_TEMPLATES = ${JSON.stringify(out.styles, null, 2)};

export const OFMP_STYLE_KEYS = Object.keys(OFMP_STYLE_TEMPLATES);
export const OFMP_STYLE_LABELS = Object.fromEntries(
  Object.entries(OFMP_STYLE_TEMPLATES).map(([k, v]) => [k, v.label]),
);
`;
fs.writeFileSync(OUT, js, 'utf8');
console.log('written', OUT, (fs.statSync(OUT).size / 1024).toFixed(1) + ' KB');
