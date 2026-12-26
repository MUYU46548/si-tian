// scenarioAutoAnnotations.js — 生成器写入场景的“自动标注”纯函数（2026-12-26）
//
// 口径（用户 2026-12-26 选 A）：自动生成的场景 markers / 手放 labels 只在省名档
// （polityLabelTier === 'province'）画；整图/势力名档保持干净（与 12-25“首都到省名档
// 才显示、整图只留海名”一致）。导出的固定成品图仍全画（导出不经过这里的可见性判断）。
//
// 生成内容：
//   · labels：非首都、且未被选作都城座位的城镇（人口从高到低，cap 50）；
//   · markers：当前时代每个存活且非隐藏势力的都城座位（优先原首都，没有则取
//     领土内人口最高的 burg；新势力也能有），cap 80（按领土省数从多到少）；
//   · 两者都带 auto:true + autoTier:'province'。旧数据（.map 导入/用户手放）没有
//     autoTier，不受档位闸影响。
//
// 纯函数、无 Vue/DOM/store 依赖：画布、生成器与 Node 单测共用这一份。

export const AUTO_ANNOTATION_TIER = 'province';
export const AUTO_LABEL_LIMIT = 50;
export const AUTO_MARKER_LIMIT = 80;

function isCapital(b) {
  return !!(b && (b.capital === 1 || b.capital === true || b.group === 'capital'));
}

function populationOf(b) {
  const n = Number(b && b.population);
  return Number.isFinite(n) ? n : 0;
}

function validBurg(b) {
  return !!(b && b.name && Number.isFinite(Number(b.x)) && Number.isFinite(Number(b.y)));
}

/** 同势力的都城候选：原首都优先，其次人口高的，最后按名字/id 稳定排序 */
function betterSeat(a, b) {
  const ca = isCapital(a) ? 1 : 0;
  const cb = isCapital(b) ? 1 : 0;
  if (ca !== cb) return ca > cb;
  const pa = populationOf(a);
  const pb = populationOf(b);
  if (pa !== pb) return pa > pb;
  const byName = String(a.name).localeCompare(String(b.name), 'zh');
  if (byName) return byName < 0;
  return String(a.id).localeCompare(String(b.id)) < 0;
}

/**
 * 某条标注在当前视图档位下应不应该画。
 * 只拦带 autoTier 的自动生成条目；手放/导入条目（无 autoTier）恒显示。
 * 视图没给 polityLabelTier（旧夹具 / 导出快照）时按“显示”兜底，避免误伤。
 */
export function autoAnnotationVisible(view, item) {
  if (!item || item.autoTier !== AUTO_ANNOTATION_TIER) return true;
  if (!view || view.polityLabelTier == null) return true;
  return view.polityLabelTier === AUTO_ANNOTATION_TIER;
}

/**
 * 生成器 → 场景的自动 labels/markers。
 * @param {Array} burgs `baseMap.burgs`（聚落）
 * @param {{polities?:Array, ownership?:object, labelLimit?:number, markerLimit?:number}} o
 * @returns {{labels:Array, markers:Array}}
 */
export function buildAutoScenarioAnnotations(burgs, {
  polities = [], ownership = {},
  labelLimit = AUTO_LABEL_LIMIT, markerLimit = AUTO_MARKER_LIMIT,
} = {}) {
  const list = (Array.isArray(burgs) ? burgs : []).filter(validBurg);
  const polById = new Map();
  for (const p of (Array.isArray(polities) ? polities : [])) {
    if (p && p.id != null) polById.set(String(p.id), p);
  }
  const owners = new Map();
  for (const pid of Object.values(ownership || {})) {
    if (pid == null || pid === '') continue;
    owners.set(String(pid), (owners.get(String(pid)) || 0) + 1);
  }

  // 每个现存势力选一个都城座位：burg.province 是省下标，ownership 的 key 是
  // `cellprov_<下标>`。新势力没有 baseMap 首都字段，也能按领土选出来。
  const seatByPolity = new Map();
  for (const b of list) {
    const provIdx = Number(b.province);
    if (!Number.isInteger(provIdx) || provIdx < 0) continue;
    const pid = ownership ? String(ownership[`cellprov_${provIdx}`] || '') : '';
    if (!pid) continue;
    const pol = polById.get(pid);
    if (!pol || pol.hidden) continue;
    if (owners.size && !owners.has(pid)) continue;
    const cur = seatByPolity.get(pid);
    if (!cur || betterSeat(b, cur)) seatByPolity.set(pid, b);
  }
  const seats = [...seatByPolity.entries()]
    .map(([pid, b]) => ({ pid, b, count: owners.get(pid) || 0 }))
    .sort((a, b) => (b.count - a.count)
      || String(a.b.name).localeCompare(String(b.b.name), 'zh')
      || String(a.pid).localeCompare(String(b.pid)));
  const chosen = seats.slice(0, Math.max(0, Number(markerLimit) || 0));
  const seatIds = new Set(chosen.map((x) => x.b.id));
  const markers = chosen.map(({ b }) => ({
    id: `auto:capital:${b.id}`,
    x: Number(b.x),
    y: Number(b.y),
    name: String(b.name),
    type: 'capital',
    icon: 'castle',
    color: '#f6c453',
    auto: true,
    autoTier: AUTO_ANNOTATION_TIER,
  }));

  const labels = list
    .filter((b) => !isCapital(b) && !seatIds.has(b.id))
    .slice()
    .sort((a, b) => (populationOf(b) - populationOf(a))
      || String(a.name).localeCompare(String(b.name), 'zh')
      || String(a.id).localeCompare(String(b.id)))
    .slice(0, Math.max(0, Number(labelLimit) || 0))
    .map((b) => ({
      id: `auto:town:${b.id}`,
      x: Number(b.x),
      y: Number(b.y),
      text: String(b.name),
      auto: true,
      autoTier: AUTO_ANNOTATION_TIER,
    }));

  return { labels, markers };
}
