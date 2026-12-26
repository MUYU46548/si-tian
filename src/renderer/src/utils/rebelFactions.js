// utils/rebelFactions.js — 隐藏叛军（EU4 式虚空势力）的纯函数层（2026-12-26）
//
// 用户 2026-12-25 口径（方寸卡 `1225-叛军eu4-式叛军虚空势力---e117ae73`）：
//   · 叛军是**单独一个虚空势力**：不是正常国家，正常列表/谱系/外交矩阵/图例/地图标签默认看不见；
//   · 颜色**黑色**（EU4 原版 Rebels.txt 的 RGB(30,30,30) = `#1e1e1e`；近似黑，按原版抄）；
//     占领表现见 scenarioTimeline.js / provinces.js 的 EU4 斜线占领（不整省涂黑）；
//   · 所属派系 = **叛军类型**，类型可注册极多（宗教叛军、贵族叛军又各有几十种分支，只是名字不同）；
//   · 不同叛军类型默认互相敌对，叛军之间会互相打（先在数据/事件账本里表达）；
//   · **军队/围城数据层暂时不做**（R3 等用户另定）。
//
// 数据形状（不另起第三本账，叛军就是带隐藏标记的 polity）：
//   scenario.rebelTypes = [{ id, name, branch }]   // 类型表，无数量上限；branch = 分支/家族
//   scenario.polities[] += { id, name, color:'#1e1e1e', hidden:true, rebel:true, rebelType:'<type id>' }
//   scenario.ownership[provinceId] = '<rebel id>'   // 归属照旧走 ownership/changeEvents
//   scenario.timelineEvents[] 里的叛军事件照旧用现有事件类型（war / rivalry / custom）
//
// 为什么把叛军放进 `polities` 而不是另开数组：ownership 的值就是 polityId，账本、时间轴、
// 取色、标签全要按 id 查对象。放进同一张表，既有查表不用改；只在“列给用户看”的地方统一走
// `isHiddenPolity` / `visiblePolities` 过滤——一份判据，不在每个组件各写一遍 `p.hidden`。

/**
 * 叛军固定颜色。
 * 用户口径是“颜色是黑色”；EU4 原版 `common/countries/Rebels.txt` 的实际值是
 * RGB(30,30,30)（`#1e1e1e`，近似黑），占领时以斜线叠在原拥有者底色上。
 * 这里按“自己去抄”用原版数值；取色口也以此兜底（不信任脏数据）。
 */
export const REBEL_COLOR = '#1e1e1e';

/**
 * 默认叛军类型池（只是“开箱样例”，不是白名单）。
 *
 * 用户说类型可以有几万种：宗教叛军几十种分支、贵族叛军又有几十种分支，只是名字不同。
 * 所以这里给的是 7 个家族 × 24 个分支作种子；`rebelTypes` 字段和
 * `normalizeRebelTypes` 不设上限，场景里注册的自定义类型优先（同 id 覆盖默认）。
 */
export const DEFAULT_REBEL_TYPES = Object.freeze([
  { id: 'religious_lollard', name: '罗拉德派叛军', branch: '宗教叛军' },
  { id: 'religious_hussite', name: '胡斯派叛军', branch: '宗教叛军' },
  { id: 'religious_anabaptist', name: '再洗礼派叛军', branch: '宗教叛军' },
  { id: 'religious_old_believer', name: '旧礼仪派叛军', branch: '宗教叛军' },
  { id: 'religious_iconoclast', name: '圣像破坏派叛军', branch: '宗教叛军' },
  { id: 'religious_millenarian', name: '千禧年派叛军', branch: '宗教叛军' },
  { id: 'noble_royalist', name: '王党贵族叛军', branch: '贵族叛军' },
  { id: 'noble_marcher', name: '边地领主叛军', branch: '贵族叛军' },
  { id: 'noble_landless', name: '失地贵族叛军', branch: '贵族叛军' },
  { id: 'noble_bastard', name: '私生王子叛军', branch: '贵族叛军' },
  { id: 'noble_council', name: '御前会议叛军', branch: '贵族叛军' },
  { id: 'peasant_tax', name: '抗税农民叛军', branch: '农民叛军' },
  { id: 'peasant_famine', name: '饥民叛军', branch: '农民叛军' },
  { id: 'peasant_roaming', name: '流民叛军', branch: '农民叛军' },
  { id: 'separatist_border', name: '边省分离派叛军', branch: '分裂主义者' },
  { id: 'separatist_olddynasty', name: '旧王朝复辟派叛军', branch: '分裂主义者' },
  { id: 'separatist_national', name: '民族主义叛军', branch: '分裂主义者' },
  { id: 'particularist_city', name: '排外市民叛军', branch: '排他主义者' },
  { id: 'particularist_purge', name: '异端清算派叛军', branch: '排他主义者' },
  { id: 'pretender_claimant', name: '王位觊觎者叛军', branch: '篡权者' },
  { id: 'pretender_clan', name: '宗室夺位派叛军', branch: '篡权者' },
  { id: 'pretender_regent', name: '摄政派叛军', branch: '篡权者' },
  { id: 'tribal_clan', name: '部族叛军', branch: '部落叛军' },
  { id: 'tribal_raider', name: '边地掠夺者叛军', branch: '部落叛军' },
]);

/** 是否隐藏（叛军 / 虚空势力）：正常 UI 一律按这个判据过滤。 */
export function isHiddenPolity(p) {
  return !!(p && (p.hidden === true || p.rebel === true));
}

/** 是否是叛军（隐藏势力里的叛军；普通隐藏实体不算）。 */
export function isRebelPolity(p) {
  return !!(p && (p.rebel === true || (typeof p.rebelType === 'string' && p.rebelType)));
}

/** 正常 UI 可见的势力表（不修改原数组；空值/脏行丢掉）。 */
export function visiblePolities(list) {
  return (Array.isArray(list) ? list : []).filter((p) => p && !isHiddenPolity(p));
}

/** 隐藏势力表（诊断/测试/账本用；正常列表不要拿它渲染）。 */
export function hiddenPolities(list) {
  return (Array.isArray(list) ? list : []).filter((p) => p && isHiddenPolity(p));
}

/** 规整一条叛军类型：id + name 必填，branch 可空；多余字段丢掉（防脏字段落盘）。 */
export function normalizeRebelType(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id == null ? '' : raw.id).trim();
  const name = String(raw.name == null ? '' : raw.name).trim();
  if (!id || !name) return null;
  return {
    id,
    name,
    branch: String(raw.branch == null ? '' : raw.branch).trim(),
  };
}

/**
 * 规整类型表（任意长度，不设上限；同 id 只留第一条 —— 调用方把自定义放前面即可覆盖默认）。
 * 返回值是全新数组/对象，不改入参。
 */
export function normalizeRebelTypes(list) {
  const out = [];
  const seen = new Set();
  for (const raw of (Array.isArray(list) ? list : [])) {
    const t = normalizeRebelType(raw);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

/**
 * 默认 + 自定义合并后的类型池（自定义优先；不覆盖默认表）。
 * 类型可无限扩展：内存/场景里能装多少就注册多少，这里不做截断。
 */
export function rebelTypePool(extra) {
  return normalizeRebelTypes([
    ...(Array.isArray(extra) ? extra : []),
    ...DEFAULT_REBEL_TYPES,
  ]);
}

/** 从场景或类型表里按 id 找类型（找不到返回 null）。 */
export function findRebelType(scenarioOrTypes, id) {
  const list = Array.isArray(scenarioOrTypes)
    ? scenarioOrTypes
    : (scenarioOrTypes && Array.isArray(scenarioOrTypes.rebelTypes) ? scenarioOrTypes.rebelTypes : []);
  const want = String(id == null ? '' : id);
  return normalizeRebelTypes(list).find((t) => t.id === want) || null;
}

/**
 * 造一条隐藏叛军势力记录（纯数据，不落盘）。
 *
 * @param {{ id?: string, name?: string, type?: object, typeId?: string }} o
 * @returns {object|null} `{ id, name, color:'#1e1e1e', hidden:true, rebel:true, rebelType }`
 */
export function makeRebelPolity(o = {}) {
  const typeId = String(
    (o.type && o.type.id) || o.typeId || ''
  ).trim();
  if (!typeId) return null;
  const rawId = String(o.id == null ? '' : o.id).trim();
  const id = rawId || `rebel_${typeId}`;
  const name = String(
    o.name != null && o.name !== '' ? o.name : ((o.type && o.type.name) || typeId)
  ).trim();
  if (!name) return null;
  return {
    id,
    name,
    color: REBEL_COLOR,
    hidden: true,
    rebel: true,
    rebelType: typeId,
  };
}

/**
 * 不同叛军类型默认互相敌对（同类型不算互相敌对）。
 * 传类型 id 或 `{id}` 对象都行；空/脏值返回 false。
 */
export function areRebelTypesHostile(a, b) {
  const ida = String(a && typeof a === 'object' ? a.id : (a == null ? '' : a)).trim();
  const idb = String(b && typeof b === 'object' ? b.id : (b == null ? '' : b)).trim();
  return !!ida && !!idb && ida !== idb;
}

/** 两支叛军势力是否默认互相敌对（都必须确实是叛军/隐藏势力）。 */
export function areRebelFactionsHostile(a, b) {
  return isHiddenPolity(a) && isHiddenPolity(b)
    && areRebelTypesHostile(a.rebelType, b.rebelType);
}
