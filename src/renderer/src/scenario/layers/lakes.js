// scenario/layers/lakes.js — 矢量湖面层（2026-12-31；用户：“湖面是湖面”）
//
// 背景：`heightmap.lakes` 以前只有格索引，渲染层靠高度图栅格给湖格涂浅蓝 → 用户看到的
// 只是模糊蓝斑，没有湖岸线，“没看见一个湖面”。新生成的湖会带 `rings`（Voronoi 格边界
// 接出的闭合环），这里在省填色之后画平涂湖面 + 一圈湖岸线（与海岸线同一套叠层思路），
// 让湖面成为独立的、可辨认的水面。旧项目没有 `rings` 字段，直接跳过（不迁移）。

const LAKE_FILL = 'rgb(83, 145, 176)';          // 与高度图湖色 oceanDepthColor(0.30) 同值
const LAKE_SHALLOW = 'rgba(122, 158, 182, 0.30)'; // 湖岸外侧浅色光带（与海岸同色系、更窄）
const LAKE_SHORE = 'rgba(24, 52, 72, 0.62)';      // 湖岸线

/**
 * 画 `heightmap.lakes[].rings` 的湖面。画在省填色之上、省界/国界/标签之下。
 * @param {CanvasRenderingContext2D} c 画布（已由主渲染器套好相机变换：世界坐标绘制）
 * @param {object} view 层视图（需 baseMap.heightmap.lakes、px()）
 */
export function drawLakeSurfaces(c, view) {
  if (!c || !view || !view.baseMap) return;
  const hm = view.baseMap.heightmap;
  const lakes = hm && Array.isArray(hm.lakes) ? hm.lakes : null;
  if (!lakes || !lakes.length) return;
  const px = (v) => (typeof view.px === 'function' ? view.px(v) : v);
  let drew = 0;
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  for (const lake of lakes) {
    const rings = lake && Array.isArray(lake.rings) ? lake.rings : null;
    if (!rings || !rings.length) continue;
    let hasRing = false;
    c.beginPath();
    for (const ring of rings) {
      if (!ring || ring.length < 3) continue;
      hasRing = true;
      c.moveTo(Number(ring[0].x), Number(ring[0].y));
      for (let i = 1; i < ring.length; i++) {
        const p = ring[i];
        if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.y))) continue;
        c.lineTo(Number(p.x), Number(p.y));
      }
      c.closePath();
    }
    if (!hasRing) continue;
    c.fillStyle = LAKE_FILL;
    try { c.fill('evenodd'); } catch (_) { c.fill(); }
    // 浅色光带 + 深湖岸线（湖岸在陆地一侧不被省填色盖住，所以画在填色之后）
    c.lineWidth = px(3.2);
    c.strokeStyle = LAKE_SHALLOW;
    c.stroke();
    c.lineWidth = px(1.2);
    c.strokeStyle = LAKE_SHORE;
    c.stroke();
    drew += 1;
  }
  c.restore();
  return drew;
}
