// utils/polityLabels.js — 历史剧本“势力标注”纯函数层（A8，2026-09-26）
//
// 为什么需要独立一层：**势力名与省名是同一批数据的两种呈现，取舍只由缩放决定**。
// 画布渲染 / 导出 / 命中提示若各写一套 if，就是又一个“改一处另两处不变”的双源
// （与 `terrainRepresentation.js` 同类问题，且同样**不会报错**）。
//
// 分级依据刻意**不用绝对缩放值**，而用“视口可见世界宽度 ÷ 地图世界宽度”：
// 绝对 scale 依赖数据量纲（FMG 导入 ≈ 1.0 量级、合成 fixture ≈ 0.2 量级），
// 换一份数据阈值就整体失准；比例则与量纲无关 —— 同一个“看得到地图的几成”在任何数据下同档。
//
// 参考实现：EU4 —— 放大看省名，缩小只留势力名（可简称），全名只在点开省份详情时给。
//
// 本模块是纯函数（不碰 store / DOM / 响应式），Node 侧可直接测。

// C2（2026-10-29）：领土主轴的数学与"折行/旋转"判据在 `labelOrient.js`（画布与导出共用）
import { axisFromMoments } from './labelOrient.js';
// 2026-12-25：衬线字体栈收口到 `mapTextStyles.js`（唯一一份；这里再导出给旧 import 用）
import { MAP_SERIF_FAMILY } from './mapTextStyles.js';
// 2026-12-26：隐藏叛军（虚空势力）不出地图标签 —— 判据只在 rebelFactions.js 一份
import { isHiddenPolity } from './rebelFactions.js';
export { MAP_SERIF_FAMILY };

/**
 * 档位阈值。`visibleRatio = 视口可见世界宽度 / 地图世界宽度`。
 * ≤0.55 → 放大（看得到一半左右的地图以内）→ 省名
 * ≤1.2  → 中档（大致整图 ~ 略超整图）    → 势力名
 * >1.2  → 缩小（地图只占视口一小块）      → 势力简称
 *
 * ⚠️ 2026-11-29（参考图 `20261129-02`：区域档就是省名）：省名阈值 0.35 → **0.55**。
 * 0.35 太晚 —— 5.2×（ratio 0.43）还是国名，而参考图同档已经全是省名。
 * `labelZoom` 的 close 档（0.35，管城镇/河流细节）**故意不跟**：省名先出、细节后出。
 */
export const POLITY_LABEL_THRESHOLDS = Object.freeze({
  provinceVisibleRatio: 0.55,
  polityVisibleRatio: 1.2,
});

/** 屏上面积门槛（px²）：比这更小的省份/势力不挂标签，否则碎块会把画布糊满 */
export const LABEL_MIN_AREA_PX = Object.freeze({
  province: 900,
  polity: 2500,
});

export const LABEL_TIERS = Object.freeze(['province', 'polity', 'abbr']);

/**
 * 国名保底（2026-12-06）的启用条件：只有**地图基本铺满视口**时才补国名。
 *
 * ratio = 视口世界宽 / 地图世界宽（1.0 ≈ 整幅）。5000 省世界的整幅档 ratio≈1，
 * 面积门槛会把 300 个国名全滤掉 → 这时才取最大的 24 个；缩到 ratio≈4 的档位不补，
 * 否则十几个国名会挤在指甲盖大的地图上（比只剩色块还糟）。
 * 阈值放在这里（`test_73` f0 要求档位判定单源），组件里不许再写裸阈值比较。
 */
export const POLITY_NAME_FLOOR_MAX_RATIO = 1.6;

export function polityNameFloorFor(mapFillRatio) {
  const r = Number(mapFillRatio);
  return Number.isFinite(r) && r > 0 && r <= POLITY_NAME_FLOOR_MAX_RATIO;
}

/**
 * 2026-11-29（EU4 口径，用户拍板改档位）：EU4 的省名不是按“地图占比”切，而是
 * `PROVINCE_NAME_DRAW_DISTANCE = 500` —— 相机距离超过 500 就不画省名（国名仍在）。
 * 换算到 2D 画布，等价判据是**省的屏幕宽度**：≥40px 画省名；12~40px 势力名；<12px 简称。
 * 40px 取自参考图 03（远档国名）里省约 20~40px 时省名消失。
 */
// 2026-12-17（验收退回图 02：都放大到这么大了还不显示省名？）：
//   12-10 把边界从 40 抬到 80，理由是 EU4 印度图 50px 的省仍标国名；
//   实测 300 省验收图平均省宽约 46 世界单位：80px 要 scale≥1.75 才出省名，
//   用户 3× 左右看局部时省厚已 ~150px、屏上清清楚楚是省，却还只剩一个国名。
//   恢复 40px（放大到能分辨省界时即进入省名档）；国名变字号上限也回到 30（见 labels.js）。
export const PROVINCE_NAME_MIN_SCREEN_WIDTH = 40;
export const ABBR_NAME_MAX_SCREEN_WIDTH = 12;

export function polityLabelTierByProvinceWidth(widthPx) {
  const w = Number(widthPx);
  if (!Number.isFinite(w) || w <= 0) return 'polity';
  if (w >= PROVINCE_NAME_MIN_SCREEN_WIDTH) return 'province';
  if (w >= ABBR_NAME_MAX_SCREEN_WIDTH) return 'polity';
  return 'abbr';
}

// 地形总面积缓存（按 terrain 数组**引用**失效；编辑一律替换数组）
const terrainAreaCache = new WeakMap();

/**
 * 给定地形与相机缩放，按“省的平均屏幕宽度”判档。
 * @param {Array} terrain 底图省表（`kind==='sea'` 跳过）
 * @param {number} scale 相机缩放
 */
export function provinceLabelTierFor(terrain, scale) {
  const list = Array.isArray(terrain) ? terrain : null;
  if (!list || !list.length) return 'polity';
  let hit = terrainAreaCache.get(list);
  if (!hit) {
    let area = 0, n = 0;
    for (const p of list) {
      if (!p || p.kind === 'sea') continue;
      const pts = Array.isArray(p.points) ? p.points : null;
      if (!pts || pts.length < 3) continue;
      const a = Math.abs(ringAreaCentroid(pts).area);
      if (!Number.isFinite(a) || a <= 0) continue;
      area += a; n += 1;
    }
    hit = { area, n };
    terrainAreaCache.set(list, hit);
  }
  const s = Number(scale);
  if (!(hit.area > 0) || !(hit.n > 0) || !(s > 0)) return 'province';
  return polityLabelTierByProvinceWidth(Math.sqrt(hit.area / hit.n) * s);
}

/**
 * 视口比例 → 标签档位。
 * @param {number} visibleRatio 视口可见世界宽度 ÷ 地图世界宽度
 * @param {{provinceVisibleRatio:number, polityVisibleRatio:number}} [th]
 * @returns {'province'|'polity'|'abbr'}
 */
export function polityLabelTier(visibleRatio, th = POLITY_LABEL_THRESHOLDS) {
  const r = Number(visibleRatio);
  const v = Number.isFinite(r) && r > 0 ? r : 1;
  if (v <= th.provinceVisibleRatio) return 'province';
  if (v <= th.polityVisibleRatio) return 'polity';
  return 'abbr';
}

const px = (p) => (Array.isArray(p) ? Number(p[0]) : Number(p && p.x));
const py = (p) => (Array.isArray(p) ? Number(p[1]) : Number(p && p.y));

/**
 * 环（点集）的面积与形心。
 * · 面积用鞋带公式（绝对值，与绕向无关）；
 * · 形心用面积加权形心 `Σ(x_i+x_j)·cross / (3·Σcross)` —— 有向面积在分子分母同时变号，
 *   所以顺时针环也得到同一结果；
 * · 退化（< 3 点 / 面积≈0 / 含非有限值）→ `area = 0`、形心回落为点均值。
 *   **不能返回 NaN**：NaN 坐标会让 `fillText` 静默不画（不报错），
 *   表现为“有些势力的名字凭空消失”—— 最难查的那种。
 * @returns {{area:number, cx:number, cy:number}}
 */
export function ringAreaCentroid(points) {
  // 🔴 2026-10-21：按**顶点数组引用**缓存。标签每帧对 415 个省重算面积+形心
  //    （CPU 采样 22ms/帧），而几何只在改省界时换数组 —— 引用没变就不可能变。
  //    ⚠️ 依赖“几何编辑换新数组”的纪律（store 的写口一直是换数组）。
  if (Array.isArray(points)) {
    const hit = ringAreaCache.get(points);
    if (hit) return hit;
  }
  const res = computeRingAreaCentroid(points);
  if (Array.isArray(points)) ringAreaCache.set(points, res);
  return res;
}

const ringAreaCache = new WeakMap();

function computeRingAreaCentroid(points) {
  const pts = Array.isArray(points) ? points.filter((p) => Number.isFinite(px(p)) && Number.isFinite(py(p))) : [];
  const n = pts.length;
  if (!n) return { area: 0, cx: 0, cy: 0 };
  if (n < 3) {
    let sx = 0, sy = 0;
    for (const p of pts) { sx += px(p); sy += py(p); }
    return { area: 0, cx: sx / n, cy: sy / n };
  }
  let a2 = 0, cx = 0, cy = 0;
  for (let i = 0; i < n; i++) {
    const x0 = px(pts[i]), y0 = py(pts[i]);
    const x1 = px(pts[(i + 1) % n]), y1 = py(pts[(i + 1) % n]);
    const cross = x0 * y1 - x1 * y0;
    a2 += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  const area = Math.abs(a2) / 2;
  if (area < 1e-9 || Math.abs(a2) < 1e-9) {
    let sx = 0, sy = 0;
    for (const p of pts) { sx += px(p); sy += py(p); }
    return { area: 0, cx: sx / n, cy: sy / n };
  }
  return { area, cx: cx / (3 * a2), cy: cy / (3 * a2) };
}

/**
 * 省份集合 → 按 key 聚合的领土统计（**面积加权质心**）。
 *
 * 为什么必须面积加权：不加权时，一个势力的标签会被“数量多的小碎省”拽到边境线上，
 * 而它的实际重心在大省那边 —— 标签跑到别的势力地界里去（EU4 里也会被骂的那种）。
 *
 * @param {Array<{points:Array}>} items 每个元素 = 一个已解析的省份（须带 `points`）
 * @param {(item:any)=>string|null|undefined} keyOf 取聚合键；返回假值则跳过该省
 * @returns {Map<string, {count:number, area:number, cx:number, cy:number}>}
 */
export function aggregateTerritories(items, keyOf = (it) => it && it.owner) {
  // C2（2026-10-29）：同时累计二阶矩 —— 国名要沿**领土主轴**排（`labelOrient.axisFromMoments`）。
  // 用"每省形心 + 面积权"做点集：省数量级几十~几百，足够看出国土走向；
  // 单省势力自然退化成 elongation=1（不转），不会因为形状未知就乱转。
  const acc = new Map();
  for (const it of items || []) {
    if (!it) continue;
    const key = keyOf(it);
    if (!key) continue;
    const { area, cx, cy } = ringAreaCentroid(it.points);
    const cur = acc.get(key) || {
      count: 0, area: 0, sx: 0, sy: 0, wsum: 0, mxx: 0, myy: 0, mxy: 0,
      // 2026-12-07（用户批注「文字越界 / 金原反而写不下」）：累计**真实包围盒**。
      // 国名可用宽度原来拿 sqrt(面积) 估，对方形国土偏小 —— 「金原」两个字被误判要折行，
      // 折完两行高度翻倍，反而越出国土。包围盒宽度才是"这块地有多宽"的正确答案。
      minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity,
    };
    cur.count += 1;
    cur.area += area;
    // 逐省外环顶点喂包围盒（省份数量级几十~几百，代价可忽略）
    const rings = Array.isArray(it.points) ? [it.points] : [];
    for (const ring of rings) {
      for (const p of ring || []) {
        const x = Array.isArray(p) ? p[0] : p.x;
        const y = Array.isArray(p) ? p[1] : p.y;
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < cur.minX) cur.minX = x;
        if (y < cur.minY) cur.minY = y;
        if (x > cur.maxX) cur.maxX = x;
        if (y > cur.maxY) cur.maxY = y;
      }
    }
    // 面积为 0（退化环）时用权 1，保证它至少能贡献一个位置，而不是把质心拉向 (0,0)
    const w = area > 0 ? area : 1;
    cur.sx += cx * w;
    cur.sy += cy * w;
    cur.wsum += w;
    cur.mxx += w * cx * cx;
    cur.myy += w * cy * cy;
    cur.mxy += w * cx * cy;
    acc.set(key, cur);
  }
  const out = new Map();
  for (const [k, a] of acc) {
    const mx = a.wsum ? a.sx / a.wsum : 0;
    const my = a.wsum ? a.sy / a.wsum : 0;
    // 方差 = E[x²] − (E[x])²（面积加权），再交给共享的主轴数学
    const vxx = a.wsum ? a.mxx / a.wsum - mx * mx : 0;
    const vyy = a.wsum ? a.myy / a.wsum - my * my : 0;
    const vxy = a.wsum ? a.mxy / a.wsum - mx * my : 0;
    const { angle, elongation } = axisFromMoments(vxx, vyy, vxy);
    out.set(k, {
      count: a.count,
      area: a.area,
      cx: mx,
      cy: my,
      axis: angle,
      elongation,
      // 真实包围盒（世界单位）；没有有效顶点时留 0，调用方按 0 处理（回退 sqrt(area)）
      // 2026-12-11：补上左上角原点 —— 标签层要拿“自己领土的屏幕包围盒”判断
      // “这个字被夹回画布之后是不是还落在自己的国土上”（用户：文字别飞到画布边上）。
      bboxX: Number.isFinite(a.minX) ? a.minX : 0,
      bboxY: Number.isFinite(a.minY) ? a.minY : 0,
      bboxW: Number.isFinite(a.maxX) ? Math.max(0, a.maxX - a.minX) : 0,
      bboxH: Number.isFinite(a.maxY) ? Math.max(0, a.maxY - a.minY) : 0,
    });
  }
  return out;
}

/**
 * 档位 → 势力标签文本。
 * · `'province'` 档不画势力标签（那一档看的是省名）→ 返回 `''`
 * · `'abbr'` 档优先用用户自定义的 `abbr`；**没填就回落全名**，绝不自动截断
 *   （截断会造出“大明帝国 → 大明”这类看似合理、实则是机器臆造的名字）
 * @param {{name?:string, abbr?:string}} polity
 * @param {'province'|'polity'|'abbr'} tier
 */
export function labelTextFor(polity, tier) {
  if (!polity || tier === 'province' || isHiddenPolity(polity)) return '';
  const name = String(polity.name || '').trim();
  const abbr = String(polity.abbr || '').trim();
  if (tier === 'abbr') return abbr || name;
  return name;
}

/**
 * 占位省名判据（2026-10-25）：程序自动起的名字，没有信息量。
 *
 * 用法分工（同一份判据，不是两套实现）：
 *   · **导出成品图** → 跳过（真实 415 省项目 415 个名字全是“新省份 35”，
 *     旧导出链只过滤 `Province N` / `feature_`，于是成品图上糊了 415 条灰字）；
 *   · **画布** → 保留（编辑时它是"这块还没起名"的线索，改名时也好定位）。
 */
const PLACEHOLDER_NAME_RE = /^(?:新省份\s*\d*|Province\s*\d*|未命名(?:省份)?|\(未命名\))$/i;

export function isPlaceholderProvinceName(name) {
  const s = String(name == null ? '' : name).trim();
  if (!s) return true;
  return PLACEHOLDER_NAME_RE.test(s) || /^feature_/i.test(s);
}

/**
 * 世界面积 × 缩放 → 屏幕面积是否够大，值得挂标签。
 * @param {number} areaWorld 世界单位²
 * @param {number} scale 画布缩放
 * @param {number} minAreaPx 屏幕 px² 门槛
 */
export function labelFitsOnScreen(areaWorld, scale, minAreaPx) {
  const a = Number(areaWorld);
  const s = Number(scale);
  if (!Number.isFinite(a) || a <= 0) return false;
  if (!Number.isFinite(s) || s <= 0) return false;
  return a * s * s >= minAreaPx;
}

/**
 * 地图标签的衬线族。**不要写裸 `serif`**（2026-11-29 用户：字和参考图差远了，
 * 中文衬线辨识度差）：Chrome 的裸 `serif` 在 Windows 上落到 **SimSun（宋体）**，
 * 小字号 + 合成粗体时横细竖粗、笔画会断，正是“随机丢字/描边消失”的观感来源。
 * 本机装了 **Noto Serif SC（思源宋体，OFL）**，参考图的字形就是这一路。
 * 没装的机器按 Source Han → STSong → SimSun 降级。
 */
/** 两个本地样式：与用户预设解耦（预设被调成全透明时“势力名整片消失”是查不出来的） */
export const POLITY_LABEL_STYLE = Object.freeze({
  key: 'polity-name',
  name: '势力名',
  fontFamily: MAP_SERIF_FAMILY,
  // 🔴 2026-10-27 第三轮（用户附 EU4 截图：“直接抄别人的美术”）：
  //    EU4 的国家名是**大号墨字**、无底框、字距疏、随领土面积变大。
  //    旧样式（15px 白字 + 深色圆角底框）看起来像 tooltip，不像地图注记。
  //    字号不再写死：`getLabelPlan` 按领土屏幕面积给 22~64px（见 `collectScenarioLabels.area`）。
  fontSize: 22,
  // 2026-11-29：思源宋 VF 只有 400/700 两档（500 会落 400、600 落 700）；参考图是粗宋 → 700
  weight: 'bold',
  color: 'rgba(28, 22, 15, 0.88)',
  // 🔴 2026-12-07 更正（用户批注：「势力名的文字描边全部离奇消失，又是一次退化」）：
  //    11-29 我照 `refs/src/20261129-03-eu4-远档国名.png` 判定"EU4 国名是纯墨字、没有描边"，
  //    并把 stroke 关掉了（提交 3ef92ac）。**这个判断是错的。**
  //    重新看那张参考图：不列颠、法兰西、挪威、瑞典、波兰、立陶宛的国名**都有一圈浅色描边** ——
  //    字压在深色地形（山脉/森林）上仍然读得清，靠的正是这圈边。
  //    我当初把"没有白色粗光晕"误读成"没有描边"，把婴儿和洗澡水一起倒了。
  //
  //    现在按参考图实测重定：**浅米色、1.6px、不透明度 0.55** ——
  //    比旧口径（0.75/2px，会在深色国土上读成一圈白框）更细更淡，
  //    目的是"在任何底图上都能读"，不是"套个白框"。
  // 2026-12-10 撤回上一刀的误判：EU4 国名**有描边**（用户：“本来EU4里的就有描边”），
  // 我把蒙古参考图里“黑墨字”读成“无描边”又退化了一次。恢复 2.4/0.72（用户此前定过“太细”后的值）。
  color: 'rgba(20, 14, 8, 0.94)',
  stroke: { enabled: true, color: 'rgba(246, 240, 226, 0.72)', width: 2.4 },
  shadow: { enabled: false, color: 'rgba(0,0,0,0.55)', blur: 6 },
  background: { enabled: false, color: '#000000', opacity: 0.32, padding: 4 },
  letterSpacingEm: 0.16,
  lockScreenSize: true,
});

export const PROVINCE_LABEL_STYLE = Object.freeze({
  key: 'province-name',
  name: '省名',
  // 2026-11-29（参考图 refs/src/20261129-01-eu4-近档省名.png）：EU4 的省名是**衬线字**
  //（宋/楷类），与国名同一族；此前用 sans-serif，笔画没有顿笔，和参考差得一眼能看出。
  fontFamily: MAP_SERIF_FAMILY,
  // L2（2026-11-28 问卷 D-293 S1：A）→ 2026-11-29 用户二次定调：**黑字、无 halo**
  //（EU4 根本没有那玩意，也不需要）。两拍试过 2.2px/0.62 与 1.1px/0.32，12px 下都会读成浅底块。
  fontSize: 12,
  // 2026-11-29：与国名同族、粗宋（700）
  weight: 'bold',
  // 2026-11-29 用户实测：「文字没了白边看上去更不清楚，很难辨认；省名字太小太细」。
  // 12px 细宋在彩底上确实读不清 —— 参考图里省名是**粗衬线**。两条一起改：
  //   ① 字重 bold、字号按省的大小给（见 `labels.js`，15~32px），不再恒定 12px；
  //   ② 保留一圈**细**亮边（1.2px/0.5）：12px 时它会糊成浅底药丸，20px+ 粗体下只是分离边。
  color: 'rgba(20, 16, 12, 0.95)',
  // 2026-12-17（验收退回图 03 + 老图 `存档1205.png`；用户：“描边太细”×N）：
  //   12-03 把省名描边从 1.6/0.72 收到 1.0/0.45 后，30px 粗宋的轮廓在彩底上几乎消失；
  //   老图里省名是米白描边（alpha 0.72）清晰包住黑字。恢复旧值 1.6/0.72。
  stroke: { enabled: true, color: 'rgba(250, 246, 235, 0.72)', width: 1.6 },
  shadow: { enabled: false, color: 'rgba(0,0,0,0.6)', blur: 6 },
  background: { enabled: false, color: '#000000', opacity: 0.4, padding: 3 },
  lockScreenSize: true,
});
