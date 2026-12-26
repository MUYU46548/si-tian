import {
  aggregateTerritories, ringAreaCentroid, labelTextFor, labelFitsOnScreen, LABEL_MIN_AREA_PX,
  isPlaceholderProvinceName,
} from './polityLabels';
// 2026-11-29（P1/P2）：OBB 的“厚”给字号、脊线给“转弯”；主轴数学与国名共用
import { principalAxisAngle, provinceGeometry } from './labelOrient';

/**
 * 剧本标签的**唯一判定**（2026-10-01）—— 回答“该写哪些字、写在哪个坐标、多大档位”，
 * 不碰任何渲染 API。因此画布（Canvas `fillText`）与 SVG 导出（`<text>`）能共用同一份结论。
 *
 * 为什么需要它：A8 的势力标注此前只在画布上实现（`ScenarioMap.drawPolityLabels`），
 * SVG 导出链**完全没有**它 —— 于是“导出图里一个字都没有”（真实数据 21 个省份名里 20 个是
 * FMG 的 `Province N`、会被导出链按"无意义名"跳过）。而势力名恰恰是历史剧本的主要读物。
 * test_73 的 f0 守卫已经在守“分级判定的单源 + 两处渲染入口都要接”，本模块是把
 * **第三条路径（导出）**也接上同一份判定的落点。
 *
 * 输入刻意做成"渲染端已经准备好的环顶点"（调用方各自决定要不要平滑、裁不裁视口）：
 * @param {object}   o
 * @param {Array}    o.provinces  [{ id, name, rings:[{kind, points}] }]（rings 已按渲染口径给出）
 * @param {'province'|'polity'|'abbr'} o.tier 档位（由 `polityLabelTier(visibleRatio)` 给出）
 * @param {number}   o.scale      当前缩放（屏幕像素/世界单位）；用于最小可见面积门槛
 * @param {Function} o.ownerRefOf (provinceId) => { owner, era } | null
 * @param {Function} o.polityOfEra (era, ownerId) => polity | null
 * @param {string?}  o.highlightOwnerId 选中势力（画布高亮用；导出不传）
 * @returns {Array<{kind:'province'|'polity', text:string, x:number, y:number, owner:(string|null), era:number, highlight:boolean}>}
 */

/** 只取**主环**算面积与形心：多环省份里洞/飞地面积很小，算进来反而把名字往边界推 */
function mainRing(prov) {
  const r = prov && Array.isArray(prov.rings) ? prov.rings[0] : null;
  if (!r || !Array.isArray(r.points) || r.points.length < 3) return null;
  return r;
}

/** 主环包围盒（世界单位）—— 省名竖排/折行要知道这块地"高瘦"还是"扁宽"（2026-11-29） */
function ringBox(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    const x = Array.isArray(p) ? Number(p[0]) : Number(p && p.x);
    const y = Array.isArray(p) ? Number(p[1]) : Number(p && p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0, w: 0, h: 0 };
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

// 2026-11-29（5000 省 collect 提速）：世界空间 bbox/面积按**渲染环顶点数组引用**缓存。
// 这些量与相机无关；5000 省每帧重扫 40 点 × 2 是 collect 约 8ms 的主要来源。
const ringWorldInfoCache = new WeakMap();

export function ringWorldInfo(points) {
  if (Array.isArray(points)) {
    const hit = ringWorldInfoCache.get(points);
    if (hit) return hit;
  }
  const box = ringBox(points || []);
  const { area, cx, cy } = ringAreaCentroid(points || []);
  const info = { box, area, cx, cy };
  if (Array.isArray(points)) ringWorldInfoCache.set(points, info);
  return info;
}

export function collectScenarioLabels({
  provinces, tier, scale, ownerRefOf, polityOfEra, highlightOwnerId = null,
  minAreaPx = LABEL_MIN_AREA_PX,
  // 2026-11-29（P1）：只看视口内的省 —— 5000 省时全图 3104 个候选，绝大多数在屏外，
  // 白白占排布预算，还会把"密度上限"用在屏外的省上。
  rect = null,
  // C3（2026-10-29）：只显示**已命名**的省。判据（`isPlaceholderProvinceName`）本来就只有一份，
  // 之前只有导出链在用；画布这边加个开关，用户才能在 415 个“新省份 N”里看清自己起过名的那些。
  skipPlaceholderProvinces = false,
  // 2026-12-06：国名保底只在**地图基本铺满视口**时启用（由 labels.js 按可见比例算好传入）。
  // 缩到 13% 那种“地图只有指甲盖大”的档位，保底会把十几个国名挤在小地图上 —— 比只剩一个还糟。
  polityNameFloor = false,
  // 2026-12-17（首进/缩放卡顿）：省名几何（OBB/内切落点/脊线）计算贵，交给 labels 的
  //   分帧生成器逐省算；这里只先做视口/面积筛选，返回 ringPoints 与 area。
  lazyProvinceGeometry = false,
}) {
  const out = [];
  if (!Array.isArray(provinces) || !provinces.length) return out;

  // ── 势力名 / 简称：**只在非省名档画**（2026-11-29 用户定）──────────────────
  // 🟢 EU4 的分档是**互斥**的：缩小只看见势力名，放大只看见省名。
  // ⚠️ 这里以前写的是“每一档都画”（2026-10-27 把“放大后看不到省名、也看不到势力名”
  //    读成了“国家名不该消失”）。用户 2026-11-29 更正：放大档就不该有势力名 ——
  //    省名档的可见性靠省名自己保证（真地名 + 面积门槛），不靠势力名兜底。
  if (tier !== 'province') {
    const polityTier = tier;                       // 'polity' | 'abbr'
    const items = [];
    // 2026-12-11：势力名要放在“自己的地”里（用户画的参考图：字必须在每个区域的形状内部）。
    // 把每个势力的省环引用带上去，标签层用它做“文字盒 9 点是否都在领土内”的判定；
    // 只是引用，不复制点。
    const ringsByOwner = new Map();
    // 2026-12-19：国名/简称档不再把整张图的几千个外省环都塞进 containment 判定
    // （8000 省时每个国名 fit 一次要 clip/pointInRing 全部 2000 个环 → 首屏 ~4s）。
    // 只在视口内的环才参与“字盒在领土内”判定；面积/形心仍用全量省环聚合（国家大小不能只看可见块）。
    const ringInView = (points) => {
      if (!rect) return true;
      const b = ringBox(points);
      return !(b.maxX < rect.minX || b.minX > rect.maxX
        || b.maxY < rect.minY || b.minY > rect.maxY);
    };
    // 2026-12-17（验收退回图 01：国名一大一小同名两处）：
    //   原 key = `era|owner`，而 `currentOwnerRef` 在同一帧里会因“事件未落定”返回上一代
    //   的 ownerRef（era=k-1），其余省返回 era=k。两份剧本复用同一批 polity id 时（示例世界
    //   的 示例时代一/二 都是 cellpol_*），同一个国家就落进两个桶 → 按各自那部分省的面积
    //   画出两个同名国名，字号还一大一小（HANDOFF 已确认数据里每个名字只有一条）。
    //   现在按“解析到的势力身份”聚合；bucket 里留最早的 era|owner 作落库 key，
    //   另带 keyAliases 供手工标签覆盖兼容旧 key（例如 project 里已存的 polity:0|cellpol_2）。
    const groupMeta = new Map();
    for (const prov of provinces) {
      if (!prov) continue;
      const ref = ownerRefOf ? ownerRefOf(prov.id) : null;
      if (!ref || !ref.owner) continue;
      const ring = mainRing(prov);
      if (!ring || ring.kind === 'sea') continue;   // 海不是谁的领土
      const eraN = Number(ref.era);
      const pol = polityOfEra ? polityOfEra(ref.era, ref.owner) : null;
      const key = `polity:${pol && pol.id != null ? pol.id : `${ref.era}|${ref.owner}`}`;
      const rawKey = `${ref.era}|${ref.owner}`;
      let meta = groupMeta.get(key);
      if (!meta) {
        meta = { era: eraN, owner: ref.owner, keys: new Set([rawKey]) };
        groupMeta.set(key, meta);
      } else {
        meta.keys.add(rawKey);
        // 代表 key 取最小 era（示例世界的手工覆盖以 era 0 落库，仍要能命中）
        if (eraN < meta.era || (eraN === meta.era && String(ref.owner) < String(meta.owner))) {
          meta.era = eraN;
          meta.owner = ref.owner;
        }
      }
      items.push({ key, points: ring.points });
      if (!ringInView(ring.points)) continue;
      const arr = ringsByOwner.get(key);
      if (arr) arr.push(ring.points);
      else ringsByOwner.set(key, [ring.points]);
    }
    const agg = aggregateTerritories(items, (it) => it.key);
    const cands = [];
    for (const [key, st] of agg) {
      const meta = groupMeta.get(key) || { era: 0, owner: '', keys: new Set() };
      const era = meta.era;
      const owner = meta.owner;
      const text = labelTextFor(polityOfEra ? polityOfEra(era, owner) : null, polityTier);
      if (!text) continue;                          // 查不到势力 → 静默跳过（绝不画 id 上去）
      cands.push({
        kind: 'polity', text, x: st.cx, y: st.cy, owner, era,
        // 2026-12-11：稳定 key —— 手工标签覆盖（拖到哪存哪）按它落库
        key: `polity:${era}|${owner}`,
        keyAliases: [...meta.keys].map((k) => `polity:${k}`),
        // 领土**世界面积**（2026-10-27）：画布按它给字号（EU4 的大国名/小国名层次）
        area: st.area,
        // 2026-12-07（用户批注「文字越界」）：国名可用宽度要用**真实包围盒**，不能用 sqrt(面积) 估 ——
        // 方形国土（金原）会被估小 → 两个字被误判要折行 → 折完更高、反而越界。
        // 2026-12-11：补左上角原点 —— 标签层要用它判断“夹回画布后是不是还在自己的国土上”。
        bboxX: st.bboxX,
        bboxY: st.bboxY,
        bboxW: st.bboxW,
        bboxH: st.bboxH,
        // 领土的省环引用（标签层做“文字盒是否都在自己的地里”的判定）
        rings: ringsByOwner.get(key) || null,
        // C2（2026-10-29）：领土主轴与细长比 —— 超大国名要沿走向排 / 超宽要折行
        axis: st.axis,
        elongation: st.elongation,
        highlight: !!highlightOwnerId && highlightOwnerId === owner,
      });
    }
    // 2026-11-27（5000 省 / 300 势力，recover 2026-12-06）：整幅档每个势力只有几百 px²，
    // 面积门槛会把**全部**国名滤掉 → 世界图只剩色块（“修好的国名又没了”）。
    // 保底取最大的 24 个：缩得再小，也要读得出哪几个是大国；小邦等放大再由面积门槛接管。
    // 注意只在“几乎全被滤掉”（<4 个）时启用，正常档位一个字节不变。
    let chosen = cands.filter((c) => labelFitsOnScreen(c.area, scale, minAreaPx.polity));
    if (polityNameFloor && chosen.length < 4) {
      chosen = cands.slice().sort((a, b) => b.area - a.area).slice(0, 24);
    }
    out.push(...chosen);
  }

  // ── 最详档：再叠一层省名 ───────────────────────────────────────────────
  // 2026-12-26（用户口径 B）：海区（`kind:'sea'` 的 `cellsea_*` 省）只在省名档上屏，
  //   与陆省同一套排布/避让；中档不画海区名（大海洋名仍由 terrainLabels 负责）。
  //   命中/覆盖 key 保持 `province:<id>`，marker `sea:true` 只用于标签层换海名样式。
  if (tier === 'province') {
    for (const prov of provinces) {
      if (!prov) continue;
      const name = String(prov.name || '').trim();
      if (!name) continue;
      if (skipPlaceholderProvinces && isPlaceholderProvinceName(name)) continue;
      const ring = mainRing(prov);
      if (!ring) continue;
      const isSea = !!prov.sea || ring.kind === 'sea';
      const info = ringWorldInfo(ring.points);
      const { area, cx, cy } = info;
      const box = info.box;
      // 2026-11-29（5.2× 丢字）：视口按**包围盒相交**判，不再要求形心在屏内 ——
      // 边缘省只露一半时形心常在屏外，会被整条漏掉（玉丘那种）。
      if (rect && (box.maxX < rect.minX || box.minX > rect.maxX
        || box.maxY < rect.minY || box.minY > rect.maxY)) continue;
      if (!labelFitsOnScreen(area, scale, minAreaPx.province)) continue;
      if (lazyProvinceGeometry) {
        out.push({
          kind: 'province', text: name, key: 'province:' + prov.id,
          ringPoints: ring.points, area, lazy: true, sea: isSea,
        });
        continue;
      }
      const shape = principalAxisAngle(ring.points);
      // 2026-11-29（用户「个别省名偏大、错位」）：落点用**内切点**（一定在省内），
      // 有效厚度 = min(OBB 厚度, 2×内切半径) —— 凹形省不再被 OBB 高估成大字。
      const geom = provinceGeometry(ring.points);
      const obb = geom.obb;
      const anchor = geom.anchor;
      out.push({
        kind: 'province', text: name, x: anchor.x, y: anchor.y, owner: null, era: -1, highlight: false,
        // 2026-12-11：稳定 key —— 手工标签覆盖（拖到哪存哪）按它落库
        key: 'province:' + prov.id,
        sea: isSea,
        // 2026-11-29（节点二）：省名的竖排/折行要看包围盒，倾斜要看主轴（屏幕尺寸由调用方乘 scale）
        // 2026-12-11：补左上角原点（同上，标签层判断“夹完还在不在自己省内”用）
        bboxX: box.minX, bboxY: box.minY,
        bboxW: box.w, bboxH: box.h,
        area,
        axis: shape.angle, elongation: shape.elongation,
        obbLength: obb.length, obbThickness: obb.thickness,
        innerRadius: anchor.r,
        // 2026-11-29（用户「又太小了」）：内切半径太保守（凹形省普遍只有 OBB 的一半），
        // 放宽 1.8× 再取 min —— 只裁掉"真的比局部厚度大很多"的极端值，不让整批字缩水。
        effThickness: Math.min(obb.thickness, anchor.r * 2 * 1.8),
        ringPoints: ring.points,
        spine: geom.spine,
      });
    }
  }
  return out;
}
