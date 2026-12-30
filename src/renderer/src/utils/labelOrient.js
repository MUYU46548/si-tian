// utils/labelOrient.js — 导演字号**走向与折行**的纯函数层（C2，2026-10-29）
//
// ── 为什么需要 ────────────────────────────────────────────────────────────────
// 超大国名横排时会横穿省界/整片海洋：真实 415 省项目里“甲午王朝”这类 4 字名还好，
// 一旦是“西境联合总督区”这种长名，整行字就压过好几个省。而国名的天然走向是**领土主轴**
// （EU4/Vic 的国家名要么横着、要么顺着国土长轴），从来不该是"永远水平"。
//
// ── 两条判据（都在这里，画布与导出共用）──────────────────────────────────────
//   ① **主轴旋转**：领土的形状主成分方向（面积加权的第二阶矩）。只有**明显细长**才转
//      （elongation ≥ 1.6），且夹在 ±30° —— 转太多字会"倒着读"，人也认不出那是国名。
//   ② **超宽折行**：一行字的估算宽度超过领土近似宽度时折成两行（CJK 按字、拉丁按空格）。
//      估算不 measureText：这一层是纯函数（Node 可测、SVG 导出也能用），
//      字宽用"CJK ≈ 1em / 其它 ≈ 0.55em"的经验值 —— 只用来决定"折不折"，不用来排版。
//
// 不碰 Vue / DOM / store；`unit/test_label_orient.js` 守。

const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;

/** 单字宽度估计（em）：CJK 方块字按 1.0，西文按 0.55（只用于"要不要折行"的判断） */
export function charWidthEm(ch) {
  return CJK_RE.test(ch) ? 1 : 0.55;
}

function pointXY(p) {
  return {
    x: Array.isArray(p) ? Number(p[0]) : Number(p && p.x),
    y: Array.isArray(p) ? Number(p[1]) : Number(p && p.y),
  };
}

/** 折线长度（局部实现：本模块不依赖 textOnPath，避免画布侧循环引用） */
function polylineLength(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return total;
}

/**
 * 环的有向包围盒（OBB）：沿主轴的 **长 (length)** 与 **厚 (thickness)**，世界单位。
 *
 * 2026-11-29（用户 12:42）：字号不能用 `sqrt(包围盒面积)` —— 细长/凹陷的省会被估成
 * "平均厚度"，碎省又被硬顶压住，于是同一张图里有的太大有的太小。
 * 唯一稳定的量是**省在当前屏幕上的厚度**：`thickness * cameraScale` → 字号。
 *
 * @param {Array} points 环顶点（[x,y] 或 {x,y}）
 * @returns {{angle:number, length:number, thickness:number}}
 */
export function obbOf(points) {
  const pts = (Array.isArray(points) ? points : []).map(pointXY)
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 3) return { angle: 0, length: 0, thickness: 0 };
  const { angle } = principalAxisAngle(pts);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const p of pts) {
    const u = p.x * ca + p.y * sa;
    const v = -p.x * sa + p.y * ca;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  return { angle, length: Math.max(0, maxU - minU), thickness: Math.max(0, maxV - minV) };
}

/** 点是否在环内（射线法；边界上算里） */
export function pointInRing(x, y, points) {
  const pts = (Array.isArray(points) ? points : []).map(pointXY)
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * 扁平环版 `pointInRing`（2026-12-01，省名 fit 提速）：
 * `boxMargin`/`bestBoxAnchor` 一次 fit 里会对**同一个环**做几千次“点在环内”判断，
 * 旧 `pointInRing` 每次都 `map(pointXY).filter(...)` 重新解码 + 分配新数组 ——
 * 实测这是 fitMs（62 候选 ~29ms）的主项。口径与 `pointInRing` 完全一致（边界算里）。
 */
export function pointInRingFlat(x, y, flat) {
  const n = flat ? flat.length >> 1 : 0;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = flat[i * 2], yi = flat[i * 2 + 1];
    const xj = flat[j * 2], yj = flat[j * 2 + 1];
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
  }
  return inside;
}

/** 点到线段的最短距离 */
function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

/** 点到环各边的最短距离（世界单位） */
export function distanceToRing(x, y, points) {
  const pts = (Array.isArray(points) ? points : []).map(pointXY)
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 3) return 0;
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const d = distanceToSegment(x, y, a.x, a.y, b.x, b.y);
    if (d < best) best = d;
  }
  return Number.isFinite(best) ? best : 0;
}

/**
 * 2026-11-29（提速）：把环压成 `[x0,y0,x1,y1,...]` 的扁平数组 —— 一次解码，后面
 * 上万个 `boxMargin`/`bestBoxAnchor` 采样不再每次 `map(pointXY).filter(...)` 分配新数组。
 */
export function ringFlat(points) {
  const src = Array.isArray(points) ? points : [];
  const out = [];
  for (const p of src) {
    const x = Array.isArray(p) ? Number(p[0]) : Number(p && p.x);
    const y = Array.isArray(p) ? Number(p[1]) : Number(p && p.y);
    if (Number.isFinite(x) && Number.isFinite(y)) out.push(x, y);
  }
  return out;
}

/**
 * 点相对环的**有符号距离**（一次扫描：内部 + 最近边距离）。
 * 正 = 在环内，负 = 在环外 —— 与 `pointInRing ? distanceToRing : -distanceToRing` 同口径。
 */
export function ringSignedDistanceFlat(x, y, flat) {
  const n = flat.length >> 1;
  if (n < 3) return 0;
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = flat[i * 2], yi = flat[i * 2 + 1];
    const xj = flat[j * 2], yj = flat[j * 2 + 1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
    const dx = xj - xi, dy = yj - yi;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((x - xi) * dx + (y - yi) * dy) / l2 : 0;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    const px = xi + t * dx, py = yi + t * dy;
    const ex = x - px, ey = y - py;
    const d2 = ex * ex + ey * ey;
    if (d2 < best) best = d2;
  }
  const d = Math.sqrt(best);
  return inside ? d : -d;
}

/**
 * 省名的落点 + **内切半径**（2026-11-29，用户「个别省名偏大、错位」）：
 * 在包围盒里做 9×9 采样，取"离边界最远的内部点"（pole of inaccessibility 的近似）。
 *
 * 为什么不用面积形心：凹形/回旋形省的面积形心可能落在省外或边界上 → 名字错位；
 * 而 OBB 厚度对凹形会高估 → 字偏大。这个点一定在省内，`r*2` 就是这个位置的局部厚度。
 *
 * @returns {{x:number, y:number, r:number}} `r` = 到最近边的距离
 */
export function provinceAnchor(points, opts = {}) {
  const pts = (Array.isArray(points) ? points : []).map(pointXY)
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 3) return { x: 0, y: 0, r: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const n = Math.max(3, Math.min(15, Math.floor(Number(opts.grid) || 9)));
  // 2026-12-17（标签首进/新视口卡顿）：9×9 网格里旧实现对每个采样点调用
  //   pointInRing + distanceToRing，两者每次都会 map/filter 700 点环，且距离再扫一遍 →
  //   单省 ~16ms、63 省 ~1.0s 同步卡在首帧 plan。这里压平一次，用已有的一次扫描带符号距离
  //   （内部为正 = 原 pointInRing 为真且 distanceToRing 为正），口径不变。
  const flat = ringFlat(pts);
  let best = null;
  for (let i = 0; i < n; i++) {
    const x = minX + ((maxX - minX) * (i + 0.5)) / n;
    for (let j = 0; j < n; j++) {
      const y = minY + ((maxY - minY) * (j + 0.5)) / n;
      const r = ringSignedDistanceFlat(x, y, flat);
      if (r > 0 && (!best || r > best.r)) best = { x, y, r };
    }
  }
  return best || { x: (minX + maxX) / 2, y: (minY + maxY) / 2, r: 0 };
}

const provinceGeometryCache = new WeakMap();

/**
 * 省名几何的一次性结果（OBB / 落点 / 脊线）。按**顶点数组引用**缓存：
 * 编辑一律换新数组（项目纪律）→ 自动失效；同一张图平移/缩放不重复采样。
 */
export function provinceGeometry(points) {
  if (Array.isArray(points)) {
    const hit = provinceGeometryCache.get(points);
    if (hit) return hit;
  }
  const obb = obbOf(points);
  const spine = obb.length > 0 && obb.thickness > 0 && obb.length / obb.thickness >= 1.35
    ? provinceSpine(points) : null;
  let anchor = provinceAnchor(points);
  // 细条省（窄到 9×9 网格采不到内部点）→ 退到脊线中点（一定在省内）
  if (!(anchor.r > 0) && spine && spine.length) {
    const mid = spine[Math.floor(spine.length / 2)];
    const r = distanceToRing(mid.x, mid.y, points);
    if (r > 0) anchor = { x: mid.x, y: mid.y, r };
  }
  const geom = { obb, anchor, spine };
  if (Array.isArray(points)) provinceGeometryCache.set(points, geom);
  return geom;
}

/**
 * 省的**脊线**：沿主轴等距取 n 条垂线，与省界求交，取**最长弦的中点**连成折线。
 * 2026-11-29（P2「会转弯」）：把这条折线喂给 `layoutTextAlongPath`，省名就能逐字转弯。
 *
 * 对凸/微凹省稳；L 形/多腔省会退化成一条偏直的线 —— 调用方用"直不直"判断，
 * 不够弯就退回直线旋转（`planProvinceShape`），不硬弯。
 *
 * @param {Array} points 环顶点
 * @param {{samples?:number}} [opts]
 * @returns {Array<{x:number,y:number}>} 世界坐标点列（已平滑）；退化时返回 []
 */
export function provinceSpine(points, opts = {}) {
  const pts = (Array.isArray(points) ? points : []).map(pointXY)
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 3) return [];
  const { angle } = principalAxisAngle(pts);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const uv = pts.map((p) => ({ u: p.x * ca + p.y * sa, v: -p.x * sa + p.y * ca }));
  let minU = Infinity, maxU = -Infinity;
  for (const p of uv) {
    if (p.u < minU) minU = p.u;
    if (p.u > maxU) maxU = p.u;
  }
  const span = maxU - minU;
  if (!(span > 0)) return [];
  const n = Math.max(3, Math.min(9, Math.floor(Number(opts.samples) || 7)));
  const mids = [];
  for (let i = 0; i < n; i++) {
    const u = minU + (span * (i + 0.5)) / n;
    const vs = [];
    for (let j = 0; j < uv.length; j++) {
      const a = uv[j], b = uv[(j + 1) % uv.length];
      if (Math.abs(b.u - a.u) < 1e-9) continue;
      if ((a.u - u) * (b.u - u) > 0) continue;
      const t = (u - a.u) / (b.u - a.u);
      if (t >= 0 && t <= 1) vs.push(a.v + (b.v - a.v) * t);
    }
    if (vs.length < 2) continue;
    vs.sort((a, b) => a - b);
    // 偶数交点两两成弦；取**最长**那段的中点（多腔省不至于跟到小碎段里）
    let best = null;
    for (let k = 0; k + 1 < vs.length; k += 2) {
      const seg = vs[k + 1] - vs[k];
      if (!(seg > 0)) continue;
      if (!best || seg > best.seg) best = { seg, mid: (vs[k] + vs[k + 1]) / 2 };
    }
    if (best) mids.push({ u, v: best.mid });
  }
  if (mids.length < 3) return [];
  // Chaikin 一次（开放折线，端点不动）
  const smooth = [mids[0]];
  for (let i = 0; i < mids.length - 1; i++) {
    const a = mids[i], b = mids[i + 1];
    smooth.push({ u: a.u * 0.75 + b.u * 0.25, v: a.v * 0.75 + b.v * 0.25 });
    smooth.push({ u: a.u * 0.25 + b.u * 0.75, v: a.v * 0.25 + b.v * 0.75 });
  }
  smooth.push(mids[mids.length - 1]);
  return smooth.map((p) => ({ x: p.u * ca - p.v * sa, y: p.u * sa + p.v * ca }));
}

/** 折线"直不直"：净位移 / 弧长（1 = 直线） */
export function spineStraightness(points) {
  const pts = (Array.isArray(points) ? points : []).map(pointXY)
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 2) return 1;
  const total = polylineLength(pts);
  if (!(total > 0)) return 1;
  const net = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y);
  return net / total;
}

/** 文本估算宽度（px） */
export function estimateTextWidth(text, fontSize) {
  const s = String(text == null ? '' : text);
  const fs = Number(fontSize) > 0 ? Number(fontSize) : 12;
  let em = 0;
  for (const ch of s) em += charWidthEm(ch);
  return em * fs;
}

/**
 * 协方差 → 主轴角与细长比（`principalAxisAngle` 与 `aggregateTerritories` 共用一份数学）。
 * @param {number} vxx Σ(x-cx)² 的加权平均
 * @param {number} vyy Σ(y-cy)² 的加权平均
 * @param {number} vxy Σ(x-cx)(y-cy) 的加权平均
 * @returns {{angle:number, elongation:number}}
 */
export function axisFromMoments(vxx, vyy, vxy) {
  const a = Number(vxx) || 0, b = Number(vyy) || 0, c = Number(vxy) || 0;
  const tr = a + b;
  const det = a * b - c * c;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc;
  const l2 = Math.max(1e-9, tr / 2 - disc);
  const elongation = Math.sqrt(Math.max(1, l1 / l2));
  // 主轴角：cov 矩阵最大特征向量的方向；atan2 给出 (-90°,90°]，正好不会倒写字
  let angle = 0.5 * Math.atan2(2 * c, a - b);
  if (angle > Math.PI / 2) angle -= Math.PI;
  if (angle <= -Math.PI / 2) angle += Math.PI;
  return { angle, elongation };
}

/**
 * 形状主轴：面积加权的第二阶矩 → 主轴角（弧度，规范到 (-90°, 90°]，保证字不倒着写）。
 * @param {Array<{x:number,y:number}|[number,number]>} points 环顶点
 * @returns {{angle:number, elongation:number}} `elongation` = 长轴/短轴比（≥1，圆的 ≈1）
 */
export function principalAxisAngle(points) {
  const pts = Array.isArray(points) ? points : [];
  const n = pts.length;
  if (n < 3) return { angle: 0, elongation: 1 };
  let sx = 0, sy = 0, cnt = 0;
  for (const p of pts) {
    const x = Array.isArray(p) ? Number(p[0]) : Number(p && p.x);
    const y = Array.isArray(p) ? Number(p[1]) : Number(p && p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    sx += x; sy += y; cnt += 1;
  }
  if (cnt < 3) return { angle: 0, elongation: 1 };
  const mx = sx / cnt, my = sy / cnt;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) {
    const x = (Array.isArray(p) ? Number(p[0]) : Number(p && p.x)) - mx;
    const y = (Array.isArray(p) ? Number(p[1]) : Number(p && p.y)) - my;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    sxx += x * x; syy += y * y; sxy += x * y;
  }
  return axisFromMoments(sxx / cnt, syy / cnt, sxy / cnt);
}

/**
 * 折行：把文本切成最多 `maxLines` 行，使每行估算宽度 ≤ `maxWidthPx`。
 * · 有空格 → 优先在空格处断（英文名不会被切在词中间）；
 * · 全是 CJK → 按字断（字与字之间没有空格可断）；
 * · 实在放不下 → 返回能放下的行（不硬塞第三行：国名变成一段话比横穿更糟）。
 * @param {string} text
 * @param {number} maxWidthPx
 * @param {number} fontSize
 * @param {{maxLines?:number}} [opts]
 * @returns {string[]}
 */
export function splitLabelLines(text, maxWidthPx, fontSize, opts = {}) {
  const s = String(text == null ? '' : text).trim();
  const maxLines = Math.max(1, Math.min(3, Math.floor(Number(opts.maxLines) || 2)));
  const limit = Number(maxWidthPx);
  if (!s) return [];
  if (!(limit > 0) || estimateTextWidth(s, fontSize) <= limit) return [s];
  if (maxLines === 1) return [s];

  // 先按"词"分组：有空格就词组，否则单字
  const words = s.includes(' ') ? s.split(/\s+/) : Array.from(s);
  const sep = s.includes(' ') ? ' ' : '';
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur}${sep}${w}` : w;
    if (cur && estimateTextWidth(next, fontSize) > limit && lines.length < maxLines - 1) {
      lines.push(cur);
      cur = w;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** 旋转夹持：±45°（2026-12-30 问卷 1230-国名排布-EU4口径 S1=A：EU4 一省国名贴形斜放） */
export const POLITY_MAX_ROTATE = Math.PI / 4;
/** 转不转的判据：细长比 ≥ 1.5 才认为“有走向”（原 2.0；EU4 小国也随形斜放，与省名同档） */
export const POLITY_ROTATE_ELONGATION = 1.5;

/**
 * 省名形状决策（2026-11-29，节点二 + 参考图 refs/src/20261129-01-eu4-近档省名.png）：
 *   · **竖排**：省明显"高瘦"（高/宽 ≥ 1.6）且横排放不下、字数 ≤ 6 → 每字一行；
 *   · **旋转**：省有走向（细长比 ≥ 1.5）→ 沿主轴倾斜（夹 ±45°）；EU4 的省名是随省形斜的；
 *   · **两行**：横排放不下就按字断成两行；
 *   · 否则一行。
 *
 * @param {{text:string, fontSize:number, widthPx?:number, heightPx?:number, axis?:number, elongation?:number}} o
 *        `widthPx`/`heightPx` = 省包围盒的**屏幕**尺寸；`axis`/`elongation` = `principalAxisAngle` 的结果
 * @returns {{lines:string[], vertical:boolean, rotate:number, widthPx:number}}
 */
export function planProvinceShape(o = {}) {
  const text = String((o && o.text) || '').trim();
  const fontSize = Number(o && o.fontSize) > 0 ? Number(o.fontSize) : 12;
  const chars = Array.from(text);
  if (!chars.length) return { lines: [], vertical: false, rotate: 0, widthPx: 0 };
  const wPx = Number(o && o.widthPx);
  const hPx = Number(o && o.heightPx);
  const fits = Number.isFinite(wPx) && wPx > 0 ? wPx * 0.92 : Infinity;
  const oneLine = estimateTextWidth(text, fontSize);
  if (Number.isFinite(wPx) && Number.isFinite(hPx)
    && hPx > wPx * PROVINCE_VERTICAL_RATIO && oneLine > fits && chars.length <= 6) {
    return { lines: chars, vertical: true, rotate: 0, widthPx: fontSize };
  }
  const lines = splitLabelLines(text, fits, fontSize, { maxLines: 2 });
  let widthPx = 0;
  for (const l of lines) widthPx = Math.max(widthPx, estimateTextWidth(l, fontSize));
  // 沿省的长轴倾斜；接近竖直（>60°）的交给竖排/不转 —— CJK 横躺 90° 比斜 30° 难读得多
  const angle = Number(o && o.axis);
  const elongation = Number(o && o.elongation);
  let rotate = 0;
  if (Number.isFinite(angle) && Number.isFinite(elongation)
    && elongation >= 1.5 && Math.abs(angle) <= Math.PI / 3) {
    rotate = Math.max(-PROVINCE_MAX_ROTATE, Math.min(PROVINCE_MAX_ROTATE, angle));
  }
  return { lines: lines.length ? lines : [text], vertical: false, rotate, widthPx };
}

/** 省名旋转上限：±45°（EU4 参考图里最斜的约 35°） */
export const PROVINCE_MAX_ROTATE = Math.PI / 4;

/** 省名竖排判据：省包围盒高/宽 ≥ 这个值才认为"高瘦" */
export const PROVINCE_VERTICAL_RATIO = 1.6;

/**
 * 导演字号**形状决策**（画布与导出共用）：
 * @param {{text:string, fontSize:number, maxWidthPx:number, axis?:number, elongation?:number}} o
 * @returns {{lines:string[], rotate:number, widthPx:number}}
 *          `widthPx` = 折行后**最长一行**的估算宽度（调用方按它算排布盒子）
 */
export function planPolityShape(o) {
  const text = String((o && o.text) || '').trim();
  const fontSize = Number(o && o.fontSize) > 0 ? Number(o.fontSize) : 22;
  const maxWidthPx = Number(o && o.maxWidthPx);
  const elongation = Number(o && o.elongation);
  const axis = Number(o && o.axis);
  const chars = Array.from(text);
  // 2026-11-29（参考图 refs/src/20261129-03-eu4-远档国名.png）：高瘦国土的国名是**竖排**的
  //（法兰西那种：字一个一个往下摞），不是把整行字横着转 90°。
  if (chars.length > 0 && chars.length <= 5
    && Number.isFinite(elongation) && elongation >= 2.2
    && Number.isFinite(axis) && Math.abs(axis) >= Math.PI / 3) {
    return { lines: chars, rotate: 0, vertical: true, widthPx: fontSize };
  }
  const rotate = (Number.isFinite(elongation) && elongation >= POLITY_ROTATE_ELONGATION && Number.isFinite(axis))
    ? Math.max(-POLITY_MAX_ROTATE, Math.min(POLITY_MAX_ROTATE, axis))
    : 0;
  const lines = splitLabelLines(text, maxWidthPx, fontSize, { maxLines: 2 });
  let widthPx = 0;
  for (const l of lines) widthPx = Math.max(widthPx, estimateTextWidth(l, fontSize));
  return { lines: lines.length ? lines : [text], rotate, vertical: false, widthPx };
}
