// utils/projectSchema.js — `.sitian` 项目文件的结构定义 / 校验修复 / 版本迁移 / 就地快照
//
// ⚠️ 纯函数模块：无 DOM、无 IPC、无 Pinia 依赖（Node 侧也能读；测试用例直接 dynamic import）。
//
// Phase 1（独立运行基础）的**单一真值来源**：
//   主进程 `src/main/handlers/projectHandler.js` 只负责文件读写，不解释内容；
//   渲染进程 `src/renderer/src/store/projectStore.js` 只调用本模块。
//   改项目文件结构 → 只改这里（+ 升 PROJECT_VERSION + 补 MIGRATIONS）。
//
// `.sitian` 文件结构（version 1.0.0）：
//   {
//     version: '1.0.0',
//     meta:      { id, name, created, updated },          // 项目元信息
//     entities:  { [entityId]: Entity },                  // 实体树（与 GeoNode 同形，见下）
//     hyperlanes:[ { id, fromId, toId, type } ],          // 星系间航道
//     planetClasses: [ { id, label, kind, base, … } ],    // 项目级自定义行星类别（2026-11-25，随项目共享）
//     scenarios: { version: 2, baseMaps, scenarios, groups?, slicePoints? },  // 历史剧本（groups = 剧本集，2026-10-25）
//     maps:      { [planetId]: { …mapData } },            // 每行星地图数据（Phase 2 从 .sitian/mapdata.json 迁入）
//     snapshots: [ { at, label, base?, patch, changes } ] // 自动备份环形缓冲（最近 50 份）
//   }
//
// Entity 与 `GeoNode`（AGENTS.md）同形，额外两个字段：
//   origin: 'project' | 'obsidian'   —— 该实体是司天内创建的，还是从 Obsidian 词条导入的
//   sourcePath: string               —— origin='obsidian' 时的库内相对路径（导出来源，只读回溯用）
//
// 🔴 实体上还有一批**本模块不登记、但必须原样往返**的字段（此前头注释只登记了上面的标准字段，
//    与实体真实形态不符 —— 注释欠账，2026-09-20 补齐）：
//   · 提取器写入：`wikilinks`（本仓真实数据 120/121 带）、`placeType`（117/121 带）、`draft`（1/121）
//   · 七层编辑器写入：`population` / `cultureId` / `sizeScale` / `locked` / `description` …
//   这些是**画布侧的编辑数据**，不属于项目结构契约，但丢了**一个字都不会报错、能力静默退化**：
//   丢 placeType → 聚落/地点图标与配色退化；丢 wikilinks → 搜索“提及”整块消失；
//   丢 population → 聚落图标不按人口分级。
//   契约边界（改动前先读这两条）：
//     · 本模块天然透传 —— `validateProject` 用 `{ ...value, … }` 展开，未知字段一律原样保留。
//       **禁止**把它改成白名单挑拣，否则一打开项目就静默丢数据。
//     · 唯一的"已知字段"判定点在 `store/geodata.js`：`ENTITY_SHAPE_KEYS` 白名单 + `entityExtras()`。
//       新增此类字段**不需要动本模块**，只需确认它没被加进 `ENTITY_SHAPE_KEYS`。
//     · 例外：`draft` 由 `sourcePath` 派生，不随实体往返（见 `entityToNode`）。
//
// 为什么快照用“就地 diff 环形缓冲”而不是整份 JSON 拷贝：
//   地图数据是 MB 级（实测 mapdata.json ~2MB）。50 份整拷贝 = 100MB 级别，不可接受。
//   所以 snapshots 只存 SNAPSHOT_DIFF_KEYS（entities/scenarios/hyperlanes/meta，KB 级）的差异：
//     第 0 份存完整 base（= 快照时刻的状态），第 i 份存 patch_i = diff(state_{i-1}, state_i)。
//     恢复第 i 份 = base 依次应用 patch_1..patch_i。
//     缓冲溢出丢最旧的 1 份时，把它的 patch 折进新 base（state_1 = apply(base_0, p_1)），
//     所以缓冲恒定是“1 份 base + ≤keep 份 diff”。
//   重量级 `maps` **不进快照** —— 它另有兜底：projectHandler 每次落盘的整文件备份（保留 10 份）。
//   需要把 maps 也纳入快照时，调用方显式传 keys（并自行承担体积）。
//
// 🔴 2026-09-25 修正（A1/R1）：“entities/scenarios 是 KB 级”这个假设**是错的**。
//   `diffWalk` 对数组是**整体替换**，而 `scenarios.baseMaps[*].heightmap` 里躺着四个
//   26910 长度的数组（实测单份 1263 KB）→ **每涂一笔就有 1.26 MB 进 patch**，满 50 份 = **38.23 MB**
//   （实测；同期项目正文才 1.33 MB）。所以现在：
//     · `snapshotState` 剔除 `SNAPSHOT_HEAVY_FIELDS`（heightmap / terrainGrid / referenceImages）→ 满 50 份 ≈ 10 KB；
//     · `restoreSnapshot` 回滚时把它们从**当前项目**补回（不补 = 回滚删数据）；
//     · 这些字段的保护交给 projectHandler 的**整文件备份 10 份**（含完整内容，实测足够）。
//   副作用（有意为之）：快照回滚**不再恢复**地形/参考图 —— 这在绑定行星前后**行为一致**，
//   不会出现“绑定了就突然不能回滚地形”这种状态相关的意外。

import { normalizeId } from './normalizeId';
// 自定义行星类别（2026-11-25 第六轮）：项目文件里的 `planetClasses: []` 与实体同级。
// 规范化放在 utils/planetClasses.js（纯函数）—— 渲染层与这里共用同一份判定，
// 不在 schema 里另写一套“宽松版校验”（那样文件里读得进、渲染时会静默回落，最难看）。
import { normalizePlanetClassList } from './planetClasses.js';

// 2026-12-27（城市画布）：1.0.0 → 1.1.0 —— 新增顶层 `cities`（城市参数/手改 cityDoc/锁定），迁移器补空表。
// 旧 1.0.0 项目照常打开（migrateProject：1.0.0 → 1.1.0 自动补 cities:{}）；cities 不进快照（与 maps 同口径，
// 单城整份 1.87MB，快照只存 diff，避免把快照撑爆）。
// 2026-12-31（星系地图整段重做）：1.1.0 → 1.2.0 —— 势力归属从星域下沉到星系：
//   · 只迁移**填过势力名**（star_domain.faction 非空）的星域：其下星系 `faction` = 该名（同名天然合并）；
//   · 没填的星域下星系保持无主（不写 faction 字段）；
//   · 旧星域色 `factionColor` 不当势力色（一并从星域实体上移除）；星域只作行政区。
//   · 磁盘旧文件在保存前不动（内存迁移），保存时主进程先备份旧文件 → 可回退。
export const PROJECT_VERSION = '1.2.0';
export const PROJECT_EXT = '.sitian';
export const SNAPSHOT_KEEP = 50;

// 快照环形缓冲的**体积上限**（2026-10-11 体积裁剪）。
//
// 为什么只限份数不够：`diffWalk` 对数组是**整体替换**，而 `scenarios.baseMaps[*].terrain`
//   是上万点的省份多边形数组 —— 动一个省 = 约 700 KB 进 patch。实测暮雨的项目：
//   25 份快照 = 7.68 MB，占整个项目正文（10.3 MB 紧凑）的 **75%**；正文另加缩进后 39.9 MB。
//   份数上限 50 在这种量级下等于没有上限（50 × 700 KB = 35 MB）。
// 判据：保留份数的同时，总字节超上限就**从最旧的丢**（折进 base，见 dropOldestSnapshot，
//   “1 份 base + N 份 diff”的不变式不破）。**最新那一份永远保留** —— 丢它等于丢当前状态。
// 代价（如实写在这里）：极致连切几百块时，能回滚的**地形**步数会少于 50 份（可能只剩个位数）。
//   项目的另一条恢复路径（关闭司天后用 `.backups/` 里的整文件备份覆盖）不受此限。
//
// 🔴 2026-11-15（D01）：3 MB → **6 MB**。415 省那份真实项目当时已经用到 2.99 MB。
//   ⚠️ 那天记的“改一个省就把余量吃掉、快照只能退 4 步”是 **2026-10-29 之前的旧账**：
//   数组按 id 局部化（`diffIdArray`，commit cf3020b）落地后，改一个省 / 改一条河 / 涂一笔归属
//   的补丁已经只有 11 KB / 10 KB / 367 B。实测（`scripts/tests/tools/probe_snapshot_depth.mjs`，
//   415 省 / 7.87 MB 的真实项目，逐份 restore 核对过内容）：6 MB 上限下这三类**各自能退满 50 步**
//   （份数上限），3 MB 时代也够。
//   真正吃体积的只剩“整表重算地形”（点一次生成地形 = 全省变色 + 全河位移，394 KB/笔）：
//   6 MB 下留 **14 步**、3 MB 下只剩 **3 步** —— 上限翻倍的意义就在这里。
//   另：补丁里的 `#id` / `@order` 是新格式，**旧版司天读不了新补丁**（跨版本回滚会失效），
//   这是既有事实，不改本文件的语义，动格式前先想清楚兼容。
//   单测 `test_project_size.js` 守着“上限不许大到形同虚设”（≤ 8 MB），
//   `test_snapshot_depth.js` 守着“能退几步 + 逐份回滚内容对不对”。
export const SNAPSHOT_MAX_BYTES = 6 * 1024 * 1024;

// 快照覆盖的顶层键（不含 maps：MB 级，另有磁盘整文件备份兜底）
export const SNAPSHOT_DIFF_KEYS = ['meta', 'entities', 'hyperlanes', 'scenarios'];

// 实体层级 → 中文标签。与 `store/geodata.js` 的 layerLabels（约 209 行）保持一致：
// 两处都是“层级 → 显示名”的只读映射，新增层级时两处都要加（有测试用例守）。
export const LAYER_LABELS = {
  world: '世界', star_domain: '星域', galaxy: '星系', star: '恒星',
  planet: '行星', moon: '卫星', region: '区域', city: '城市',
  town: '城镇', village: '村庄', building: '建筑', facility: '设施',
  location: '地点', unknown: '未知',
};

// 层级深度顺序（父子合法性校验 / 树排序用）。
// 与 `store/geodata.js` 的 LAYER_ORDER、`scripts/extract-data.js` 的 LAYER_ORDER 语义一致。
export const LAYER_ORDER = [
  'world', 'star_domain', 'galaxy', 'star', 'planet', 'moon',
  'region', 'city', 'town', 'village', 'building', 'facility', 'location', 'unknown',
];

// 版本号比较：a > b → 1，a === b → 0，a < b → -1（只按数字段，忽略非数字尾缀）
export function compareVersion(a, b) {
  const pa = String(a || '0').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

// 版本迁移表：目标版本 → (project) => project。
// 1.1.0（2026-12-27）：新增顶层 cities（城市参数/手改 cityDoc/锁定）；旧项目补空表。
// 1.2.0（2026-12-31）：星系地图整段重做 —— 只把“填过势力名的星域”的势力下沉到其下星系（同名合并），
//   没填过的星域/星系保持无主；旧星域色不当势力色；星域实体上的 faction / factionColor 清掉。
const MIGRATIONS = {
  '1.1.0': (p) => ({
    ...p,
    cities: (p && p.cities && typeof p.cities === 'object' && !Array.isArray(p.cities)) ? p.cities : {},
  }),
  '1.2.0': (p) => {
    if (!isPlainObject(p) || !isPlainObject(p.entities)) return { ...p, version: '1.2.0' };
    const src = p.entities;
    const next = {};
    const domainFaction = new Map();
    for (const [id, e] of Object.entries(src)) {
      if (!isPlainObject(e)) { next[id] = e; continue; }
      if (e.layer === 'star_domain') {
        const name = typeof e.faction === 'string' ? e.faction.trim() : '';
        if (name) domainFaction.set(id, name);
        if (Object.prototype.hasOwnProperty.call(e, 'faction')
          || Object.prototype.hasOwnProperty.call(e, 'factionColor')) {
          const { faction, factionColor, ...rest } = e;
          next[id] = rest;
          continue;
        }
      }
      next[id] = e;
    }
    if (domainFaction.size) {
      for (const [id, e] of Object.entries(next)) {
        if (!isPlainObject(e) || e.layer !== 'galaxy') continue;
        const inherited = domainFaction.get(e.parentId);
        if (!inherited) continue;                       // 没填势力名的星域 → 星系保持无主
        const own = typeof e.faction === 'string' ? e.faction.trim() : '';
        if (own === inherited) continue;
        next[id] = { ...e, faction: own || inherited };
      }
    }
    return { ...p, version: '1.2.0', entities: next };
  },
};

const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * 取 Vue 响应式代理底下的**原始对象**（2026-10-24，1-b）。
 *
 * 为什么不 import `vue`：本模块的契约是“纯函数、无 DOM / 无 IPC / Node 侧可读”，
 * 而 Vue 的 `reactive()` 代理自带 `__v_raw`（`ReactiveFlags.RAW`）—— 读一个可选属性就够了。
 * 对普通对象是恒等（读到 `undefined` 立即停），所以可以无脑先过一遍。
 *
 * 🔴 为什么非要去代理：`JSON.stringify` / `structuredClone` 走代理时，每个属性都要过 get 陷阱，
 *    3.6MB 的项目正文实测 **237ms**（原始对象只要 60ms）；`structuredClone` 遇到代理还会直接抛错
 *    （于是 `deepClone` 每次都落到 JSON 往返，129ms vs 29ms）。差别全在这里，不在数据量上。
 */
function unwrapRaw(value) {
  let cur = value;
  for (let i = 0; i < 16 && cur && typeof cur === 'object'; i += 1) {
    const raw = cur.__v_raw;
    if (raw === undefined || raw === cur) break;
    cur = raw;
  }
  return cur;
}

/**
 * JSON.stringify 的 TypedArray 兜底（**单一事实源**）。
 *
 * 🔴 为什么必须（两条独立的坑，都在真机上吃过）：
 *   ① `ipcRenderer.invoke` 用 V8 ValueSerializer 序列化载荷，**遇到 Vue 的 reactive 代理一律抛
 *      "An object could not be cloned."**（而 `JSON.stringify` 会正常读穿代理）。
 *      所以任何跨 IPC 的载荷都必须先过一遍 JSON 往返。
 *      本项目最严重的一次数据事故（2026-10-06 真机定位，T2）正是漏了这一步：`projectStore.saveProject`
 *      直接传 `project.value`（Vue 深响应式代理）→ **每一次项目保存都失败，连空项目都存不下**，
 *      失败只写进 `lastError`，而那条提示在世界选择页根本不在 DOM 里 → 表现为
 *      “导入过、看着有内容、重开是空的”。`saveGeodata`/`saveMapData`/`saveScenarios` 早就这么做了
 *      （见 `store/geodata.js` 的注释），**只有“项目文件”这一条落盘路漏了**。
 *   ② 结构化克隆/深拷贝之后 `Float32Array` 会退化成 `{"0":..}`（无 length），读回
 *      `new Float32Array(obj)` 即空数组 → 高度图 / 地形网格静默丢失。浮点保留 3 位小数以控体积。
 *
 * ⚠️ `store/geodata.js` 现在从这里**再导出**同一个实现（App.vue 与 test_21 仍从 geodata 取）。
 *    不许在别处再抄一份 —— 抄一份必然出现"改一处、另几处不变"的静默分裂。
 */
export function jsonSafeReplacer(key, value) {
  if (ArrayBuffer.isView(value) && typeof value.length === 'number') {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      const n = value[i];
      out[i] = typeof n === 'number' ? Math.round(n * 1000) / 1000 : n;
    }
    return out;
  }
  return value;
}

/**
 * 把任意（可能含 Vue 代理的）值降级为**可跨 IPC / 可落盘**的纯 JSON 值。
 * 见 `jsonSafeReplacer` 的长注释 —— 这是所有跨进程载荷的统一下载口。
 * 注意 `undefined`/`null` 会归一成 `{}`（`JSON.stringify(undefined)` 返回 undefined，
 * 直接 `JSON.parse` 会抛）。
 *
 * 2026-10-24（收落盘 380ms）：实现改成 `JSON.parse(toIpcJson(value))` —— **序列化口径只有一份**。
 * 落盘那条路（`saveProject`）现在直接要字符串（见 `toIpcJson`），这里只是它的对象版。
 */
export function toIpcPlain(value) {
  return JSON.parse(toIpcJson(value));
}

/**
 * 跨 IPC 的**字符串**出口（2026-10-24，收落盘 380ms 的第一刀）。
 *
 * 为什么落盘要传字符串而不是对象：`ipcRenderer.invoke` 用 V8 ValueSerializer 把 3.6MB 项目正文
 * 完整克隆一遍（几十毫秒 + 一次大分配），到主进程再 `JSON.stringify` 一遍（又一次几十毫秒）；
 * 而主进程写盘只需要**文本**。于是渲染侧序列化一次、把字符串递过去、主进程直接写
 * —— 克隆变成一次字符串拷贝（便宜且不产生对象图）。
 *
 * 与 `toIpcPlain` **同一口径**（去代理 + `jsonSafeReplacer`），所以两种形态落到磁盘上逐字节同形。
 */
export function toIpcJson(value) {
  if (value === undefined || value === null) return '{}';
  // 先去代理再序列化（见 unwrapRaw 的注释：3.6MB 正文 237ms → 60ms）
  return JSON.stringify(unwrapRaw(value), jsonSafeReplacer);
}

// ═══════════════════════════════════════════════════════════════════════════
// 分块序列化（2026-11-05，卡“撤销连按被保存链拖住：主线程占满 1~3 秒”）
//
// 病灶（真机 + CPU 样本）：8.2MB 项目一次落盘 = `exportCanvas` + `snapshotState` +
//   `pushSnapshot`（重放 + diff + 逐份数体积）+ `toIpcJson`（88ms 一整段）。连按 Ctrl+Z
//   时两层防抖交错，几段几百毫秒的同步工作**首尾相接** → 3 秒窗口里 rAF 一帧都没有。
//
// 修法不是"把这些工作变快"（它本来就该有这些字节要处理），而是**把它切成小块**：
//   · 每个叶子块用原生 `JSON.stringify` 序列化（不改口径，JSON 转义/数字格式全交给原生）；
//   · 块之间 `await yieldToEventLoop()` 让出一拍，浏览器就能插进一次渲染。
// 判据（`drill_undo_latency.py` D 段）：连按 5 次撤销，任一段 ≤200ms 且每次都能出帧。
//
// 为什么切在"结构边界"而不是写个流式序列化器：切边界之后每块仍是**原生 stringify**，
// 出来的文本与 `toIpcJson(整份)` **逐字节相同**（单测 `test_save_chain_chunked.js` 守着）；
// 自己写一遍 JSON 转义规则迟早和原生漂移（孤代理对、控制字符、数字格式都是坑）。
// ═══════════════════════════════════════════════════════════════════════════
const JSON_SPLIT_RULES = {
  '': 'keys',
  scenarios: 'keys',
  'scenarios.baseMaps': 'keys',
  'scenarios.baseMaps.*': 'keys',
  // 高度图是 baseMap 里仅次于 terrain/rivers 的大对象；先按字段切开，字段里的数组再走下面的
  // 大数组自动分块（否则 8.8MB 高度图会整块 JSON.stringify）。
  'scenarios.baseMaps.*.heightmap': 'keys',
  'scenarios.baseMaps.*.reliefCache': 'keys',
  maps: 'keys',
  'maps.mapData': 'keys',
  'maps.editor': 'keys',
  snapshots: 'array',
};

/** 这一层要不要再切（返回 'keys' / 'array' / null=整块序列化） */
function splitModeFor(path) {
  if (!path.length) return JSON_SPLIT_RULES[''] || null;
  const exact = JSON_SPLIT_RULES[path.join('.')];
  if (exact) return exact;
  // 通配符可以在任意段（'scenarios.baseMaps.*.heightmap' 这类规则不能只替换最后一段）。
  for (const rule of Object.keys(JSON_SPLIT_RULES)) {
    if (!rule.includes('*')) continue;
    const segs = rule.split('.');
    if (segs.length !== path.length) continue;
    let ok = true;
    for (let i = 0; i < segs.length; i += 1) {
      if (segs[i] !== '*' && segs[i] !== path[i]) { ok = false; break; }
    }
    if (ok) return JSON_SPLIT_RULES[rule];
  }
  return null;
}

/**
 * 让出一拍给事件循环（保存链分块的落点）。
 *
 * 为什么不是 `await Promise.resolve()`：微任务不会让浏览器插进一次渲染 —— 连按撤销时
 * 那 900ms 的连续占用照旧一帧都不出。必须是**宏任务**。
 * 为什么优先 MessageChannel：`setTimeout(0)` 在嵌套 5 层之后被夹到 4ms，一次保存分十来块
 * 就白多几十毫秒；MessageChannel 是 0.1ms 级，且同样是一个宏任务（渲染照样能插进来）。
 *
 * 🔴 两个真机踩过的坑（2026-11-05，第一版把**保存彻底卡死**了，页面里 `saveProject` 永不返回）：
 *   ① **必须 `onmessage` + 显式 `start()`**：用 `addEventListener('message', …)` 在这台 Electron 的
 *      渲染进程里**收不到**消息（实测 race 3s 超时；同一条通道换成 `onmessage` 立刻 0ms 返回）；
 *   ② **这一拍绝不允许"不返回"**：加一条墙钟兜底（8ms），消息通道万一不投递也照样醒过来 ——
 *      保存链上任何一环挂住 = 用户改了东西永远落不了盘，比卡顿严重得多。连续三次走兜底就
 *      认定通道在这台机器上不可用，永久改用 `setTimeout(0)`。
 */
const YIELD_FALLBACK_MS = 8;
const YIELD_BROKEN = 'broken';
let yieldChannel = null;
let yieldSeq = 0;
let yieldFallbacks = 0;

export function yieldToEventLoop() {
  if (yieldChannel === YIELD_BROKEN || typeof MessageChannel !== 'function') {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (!yieldChannel) {
    try {
      yieldChannel = new MessageChannel();
    } catch (e) {
      yieldChannel = YIELD_BROKEN;
      return new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  const { port1, port2 } = yieldChannel;
  const token = ++yieldSeq;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (viaFallback) => {
      if (settled) return;
      settled = true;
      try { port1.onmessage = null; } catch (e) { /* 端口已关 */ }
      clearTimeout(timer);
      if (viaFallback) {
        yieldFallbacks += 1;
        if (yieldFallbacks >= 3) yieldChannel = YIELD_BROKEN;   // 这台机器不投递 → 永久退 setTimeout
      } else {
        yieldFallbacks = 0;
      }
      resolve();
    };
    // 兜底（见上面 ②）：先挂墙钟，再走通道
    const timer = setTimeout(() => finish(true), YIELD_FALLBACK_MS);
    port1.onmessage = (ev) => {
      // 迟到的旧 token（上一次的兜底已经结算过）不许把这一拍提前叫醒
      if (ev && ev.data && ev.data.__sitianYield !== token) return;
      finish(false);
    };
    try { port1.start?.(); } catch (e) { /* 已 start 过 */ }
    port2.postMessage({ __sitianYield: token });
  });
}

async function buildJsonNode(nodeRaw, path, yieldFn, onPiece) {
  // 先去代理（见 unwrapRaw：走代理序列化 3.6MB 是 237ms，原始对象 60ms）
  const node = unwrapRaw(nodeRaw);
  const mode = splitModeFor(path);
  // 大数组兜底（2026-12-26，8000 省）：前一轮只切到基座图字段，terrain 的 10001 块、rivers 的
  // 7261 条仍是**一整块** JSON.stringify（实测 15~24s 的主块）。这里对没有专门规则的大数组
  // 也切片，每片仍是原生 JSON.stringify，拼起来与整份字节一致（test_save_chain_chunked 守）。
  // 只对已经进入分块树的数组生效；叶子对象里的数组不递归拆，免得为每个 {x,y} 点让出一拍。
  const autoArray = !mode && Array.isArray(node) && node.length >= 256;
  if (autoArray) {
    await yieldFn(path);
    const firstObj = node.find((v) => v !== null && typeof v === 'object');
    const step = firstObj ? 32 : 4096;
    const pieces = [];
    for (let i = 0; i < node.length; i += step) {
      await yieldFn([...path, `[${i}]`]);
      const text = JSON.stringify(node.slice(i, i + step), jsonSafeReplacer);
      const inner = text.slice(1, -1);
      pieces.push(inner);
      if (typeof onPiece === 'function') onPiece([...path, `[${i}]`], inner);
    }
    return `[${pieces.join(',')}]`;
  }
  const isBranch = mode
    && node !== null && typeof node === 'object'
    && !ArrayBuffer.isView(node)
    && typeof node.toJSON !== 'function'
    && (mode === 'array' ? Array.isArray(node) : !Array.isArray(node));
  if (!isBranch) {
    await yieldFn(path);
    const text = JSON.stringify(node, jsonSafeReplacer);
    if (typeof onPiece === 'function') onPiece(path, text);
    return text;
  }
  await yieldFn(path);
  const parts = [];
  if (mode === 'array') {
    for (let i = 0; i < node.length; i += 1) {
      const text = await buildJsonNode(node[i], [...path, String(i)], yieldFn, onPiece);
      parts.push(text === undefined ? 'null' : text);   // 数组里的 undefined → null（与原生一致）
    }
    return `[${parts.join(',')}]`;
  }
  for (const key of Object.keys(node)) {
    const child = node[key];
    // 对象里 undefined / 函数 / symbol 一律**整个键省略**（与原生一致）
    if (child === undefined || typeof child === 'function' || typeof child === 'symbol') continue;
    const text = await buildJsonNode(child, [...path, key], yieldFn, onPiece);
    if (text === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${text}`);
  }
  return `{${parts.join(',')}}`;
}

/**
 * `toIpcJson` 的**分块版**：同一份文本（逐字节相同），但块与块之间让出事件循环。
 * @param {any} value
 * @param {{ yieldFn?: (path: string[]) => Promise<void>|void, onPiece?: (path: string[], text: string) => void }} [opts]
 * @returns {Promise<string>}
 */
export async function toIpcJsonChunked(value, opts = {}) {
  const { yieldFn = yieldToEventLoop, onPiece } = opts;
  const root = unwrapRaw(value);
  if (root === undefined || root === null) return '{}';
  if (typeof root !== 'object' || ArrayBuffer.isView(root) || typeof root.toJSON === 'function') {
    return JSON.stringify(root, jsonSafeReplacer) ?? '{}';
  }
  const text = await buildJsonNode(root, [], yieldFn, onPiece);
  return text === undefined ? '{}' : text;
}

// 深拷贝（项目数据只含 JSON-safe 值；structuredClone 优先，退化 JSON 往返）
// ⚠️ 注意：`project.value` 里全是 Vue 代理 → `structuredClone` 分支**必然抛错**再退 JSON
//    （见 deepClone 的 catch）。这里保留 structuredClone 是为了保住 TypedArray 的原生类型
//    （JSON 往返会把 Float32Array 变成普通对象），所以**不要**图省事改成纯 JSON。
// 2026-10-24（1-b）：先 `unwrapRaw` —— 原始对象进 structuredClone 就不会抛错，
//    快照那 129ms 的"抛错 + JSON 降级"变成 29ms 的正常路径。
export function deepClone(value) {
  if (value === undefined) return undefined;
  const plain = unwrapRaw(value);
  try {
    if (typeof structuredClone === 'function') return structuredClone(plain);
  } catch (e) { /* 含不可克隆值 → 退 JSON */ }
  return JSON.parse(JSON.stringify(plain));
}

// 随机 id（不用 crypto.randomUUID：file:// 非安全上下文下可能缺失）
export function randomId(rand = Math.random) {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (rand() * 16) | 0;
    const v = c === 'x' ? r : ((r & 0x3) | 0x8);
    return v.toString(16);
  });
}

/**
 * 由“实体名”推导实体 id。
 * 复用 normalizeId（与提取器同一实现），并做**同项目内去重**（重名 → name_2 / name_3）。
 * @param {string} name 实体显示名
 * @param {Iterable<string>} [existingIds] 已占用的 id 集合
 */
export function entityIdFromName(name, existingIds = []) {
  const base = normalizeId(name);
  const used = new Set(existingIds);
  if (!used.has(base)) return base;
  let i = 2;
  while (used.has(`${base}_${i}`)) i += 1;
  return `${base}_${i}`;
}

/** 创建空项目 */
export function createEmptyProject({ name = '未命名项目', id = '', now = '' } = {}) {
  const ts = now || new Date().toISOString();
  return {
    version: PROJECT_VERSION,
    meta: { id: id || randomId(), name: String(name || '未命名项目'), created: ts, updated: ts },
    entities: {},
    hyperlanes: [],
    // 项目级自定义行星类别（2026-11-25 第六轮）：随项目文件走，与用户自己的配色库
    // （localStorage）是两件事 —— 这条是**世界事实**，换台机器打开同一个项目也要在。
    planetClasses: [],
    scenarios: { version: 2, baseMaps: {}, scenarios: {}, groups: [] },
    maps: {},
    cities: {},
    snapshots: [],
  };
}

/**
 * 创建实体（与 GeoNode 同形）。
 * @param {{ id?: string, name: string, layer?: string, parentId?: string|null,
 *           tags?: string[], coordinate?: {x:number|null,y:number|null},
 *           origin?: string, sourcePath?: string, existingIds?: Iterable<string>,
 *           now?: string, uuid?: string }} input
 */
export function createEntity(input = {}) {
  const {
    id, name, layer = 'unknown', parentId = null, tags = [], coordinate = null,
    origin = 'project', sourcePath = '', existingIds = [], now = '', uuid = '',
    // 🔴 `createdAt` / `updatedAt` 必须**可以传入**（2026-10-11）：画布→项目这条路上
    //    `nodeToProjectEntity` 原来只传 `now`，于是**每一次保存**都把全部实体的
    //    `createdAt` 改写成"现在"（暮雨的项目：项目建于 2026-09-22，120 个实体的 createdAt
    //    却全是保存那一刻）。这不只是"看着不对" —— 它让每次自动保存都产出 240 条 diff
    //    （120 实体 × 两个时间戳），快照里全是噪音、也把真正有用的地形快照挤出去。
    createdAt = '', updatedAt = '',
  } = input;
  const ts = now || new Date().toISOString();
  const x = coordinate && typeof coordinate.x === 'number' && isFinite(coordinate.x) ? coordinate.x : null;
  const y = coordinate && typeof coordinate.y === 'number' && isFinite(coordinate.y) ? coordinate.y : null;
  // ⚠️ 必须先归一化 layer，再用归一化后的值取 layerLabel。
  //    直接用入参 layer 会让未知层级写出 `layerLabel: 'nope'`（实测被 test_46 抓到）。
  const normLayer = LAYER_ORDER.includes(layer) ? layer : 'unknown';
  return {
    id: id || entityIdFromName(name, existingIds),
    name: String(name || '未命名'),
    layer: normLayer,
    layerLabel: LAYER_LABELS[normLayer] || normLayer,
    parentId: parentId || null,
    tags: Array.isArray(tags) ? tags.map(String) : [],
    coordinate: { x, y },
    origin,
    sourcePath: sourcePath || '',
    uuid: uuid || randomId(),
    createdAt: createdAt || ts,
    updatedAt: updatedAt || ts,
  };
}

/**
 * 落盘前把实体上的**空值**剥掉（2026-11-08，数据层判据① / 报告 §3-2）。
 *
 * 依据：`docs/plan/ANALYSIS_20261108_LORE_BRIDGE.md` §六-7 —— 项目文件里不许出现
 * `sourcePath: ''` / `parentId: null` / `tags: []` / `coordinate: {x:null,y:null}` 这种
 * “没填也写一遍”的占位值。它们不携带信息，却会 ① 把文件撑大、② 读起来像“已经填过了”、
 * ③ 让快照与 diff 里全是噪音。
 *
 * 两条口径必须同时为真：
 *   · **只改磁盘形态**：返回新对象，入参与内存里的项目一个字不动（仍是完整形状）；
 *   · **读侧默认不变**：`validateProject()` 载入时照旧把这些键补成默认值
 *     （`parentId: null` / `tags: []` / `coordinate: {x:null,y:null}` / `sourcePath: ''`），
 *     所以界面、渲染层、125 处 `sourcePath` 消费者一行不用改。
 *
 * 只剥这四类空值。`id` / `name` / `layer` / `origin` 这类**带默认语义**的字段照旧写 ——
 * 缺了它们读侧只能靠猜，不归本函数管。
 *
 * @param {object} project 项目对象
 * @returns {object} 新项目（`entities` 里四条空值已去掉）；入参不是项目对象时原样返回
 */
export function stripEmptyEntityValues(project) {
  if (!isPlainObject(project) || !isPlainObject(project.entities)) return project;
  const entities = {};
  for (const [id, entity] of Object.entries(project.entities)) {
    if (!isPlainObject(entity)) { entities[id] = entity; continue; }
    const out = { ...entity };
    if (!out.parentId) delete out.parentId;
    if (Array.isArray(out.tags) && out.tags.length === 0) delete out.tags;
    const c = out.coordinate;
    const noX = c === undefined || c === null || c.x === null || c.x === undefined;
    const noY = c === undefined || c === null || c.y === null || c.y === undefined;
    if (isPlainObject(c) && noX && noY) delete out.coordinate;
    if (out.sourcePath === '') delete out.sourcePath;
    // A21（2026-11-16）：建筑占地是**派生字段**（由墙算出来）。没有墙就没有尺寸，
    // 任何“宽度取不到/为 0”的形态都不该占一行 —— 读取侧会现算，留着只会让文件里
    // 多出一串没人能验证的数字。
    const fp = out.footprint;
    if (fp !== undefined) {
      const w = Number(fp && fp.w);
      const h = Number(fp && fp.h);
      if (!isPlainObject(fp) || !(w > 0) || !(h > 0) || typeof fp.stamp !== 'string' || !fp.stamp) {
        delete out.footprint;
      }
    }
    entities[id] = out;
  }
  return { ...project, entities };
}

/**
 * 实体是否可作为 `parentId` 目标的候选（排除自身与后代 —— 防循环的 UI 侧入口）。
 * @returns {string[]} 不允许作为父级的 id 列表
 */
export function forbiddenParentIds(entities, entityId) {
  const out = new Set([entityId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of Object.values(entities || {})) {
      if (e && e.parentId && out.has(e.parentId) && !out.has(e.id)) {
        out.add(e.id);
        grew = true;
      }
    }
  }
  return [...out];
}

/**
 * 合并“画布导出的实体表”时**保住时间戳**（2026-10-11）。
 *
 * 背景（真事故）：`mergeCanvasPayload` 是整体替换 `entities`，而画布侧的实体由
 * `nodeToProjectEntity(n, now)` 生成 —— 它原来只传 `now`，于是**每次保存**都把所有实体的
 * `createdAt` / `updatedAt` 改写成保存那一刻。暮雨的项目实测：项目建于 2026-09-22，
 * 120 个实体的 `createdAt` 全变成 2026-10-11；同时每次自动保存都产出 **240 条 diff**
 * （快照里全是噪音，还把有用的地形快照挤出 50 份窗口）。
 *
 * 语义（两条分开，别混）：
 *   · `createdAt` 是**事实**：只要旧实体有值，一律沿用（画布不携带它时更不该被"现在"覆盖）。
 *   · `updatedAt` 是**推断**：除时间戳外的内容逐字段一致 ⇒ 这次导出没有真的改动它 ⇒ 沿用旧值；
 *     内容真的变了 ⇒ 用新值（= 导出时刻）。
 *
 * @param {object} prev 项目里已有的实体表
 * @param {object} next 画布导出的实体表
 * @returns {object} 合并后的实体表（新对象，不改入参）
 */
export function preserveEntityTimestamps(prev, next) {
  const before = isPlainObject(prev) ? prev : {};
  const out = {};
  for (const [id, e] of Object.entries(next || {})) {
    const old = before[id];
    if (!isPlainObject(old) || !isPlainObject(e)) { out[id] = e; continue; }
    const merged = { ...e };
    if (old.createdAt) merged.createdAt = old.createdAt;
    if (old.updatedAt && entityContentEqual(old, e)) merged.updatedAt = old.updatedAt;
    out[id] = merged;
  }
  return out;
}

/** 两个实体在“除两个时间戳之外”是否逐字段一致（preserveEntityTimestamps 的判据） */
function entityContentEqual(a, b) {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    if (k === 'createdAt' || k === 'updatedAt') continue;
    if (!deepEqual(a ? a[k] : undefined, b ? b[k] : undefined)) return false;
  }
  return true;
}

/**
 * 校验并**就地修复**项目对象（不抛异常，问题全部收集进 problems）。
 * 修复原则：能确定语义的自动修（缺键补默认、悬空 parentId 置空、自引用置空、循环打破），
 * 不能确定的丢弃该条目并记问题（缺 id 的实体、类型完全不对的容器）。
 * @returns {{ ok: boolean, project: object|null, problems: string[] }}
 */
export function validateProject(raw) {
  const problems = [];
  if (!isPlainObject(raw)) {
    return { ok: false, project: null, problems: ['项目内容不是对象'] };
  }

  const version = typeof raw.version === 'string' && raw.version ? raw.version : PROJECT_VERSION;
  if (version !== raw.version) problems.push(`缺少 version，按 ${PROJECT_VERSION} 处理`);
  if (compareVersion(version, PROJECT_VERSION) > 0) {
    return { ok: false, project: null, problems: [`项目文件版本 ${version} 高于当前支持的 ${PROJECT_VERSION}（请升级司天）`] };
  }

  const now = new Date().toISOString();
  const meta = isPlainObject(raw.meta) ? { ...raw.meta } : {};
  if (!meta.id) { meta.id = randomId(); problems.push('meta.id 缺失，已补写'); }
  if (!meta.name) { meta.name = '未命名项目'; problems.push('meta.name 缺失，已补写'); }
  if (!meta.created) meta.created = now;
  if (!meta.updated) meta.updated = meta.created;

  // ---- entities ----
  const entities = {};
  const srcEntities = isPlainObject(raw.entities)
    ? raw.entities
    : (Array.isArray(raw.entities) ? Object.fromEntries(raw.entities.filter(e => e && e.id).map(e => [e.id, e])) : {});
  if (!isPlainObject(raw.entities) && !Array.isArray(raw.entities)) {
    problems.push('entities 不是对象/数组，已重置为空');
  }
  for (const [key, value] of Object.entries(srcEntities)) {
    if (!isPlainObject(value)) { problems.push(`实体 ${key} 不是对象，已丢弃`); continue; }
    const id = typeof value.id === 'string' && value.id ? value.id : key;
    if (typeof id !== 'string' || !id) { problems.push('存在缺 id 的实体，已丢弃'); continue; }
    const layer = LAYER_ORDER.includes(value.layer) ? value.layer : 'unknown';
    if (layer !== value.layer) problems.push(`实体 ${id} 的 layer“${value.layer}”未知，已按 unknown 处理`);
    const coord = isPlainObject(value.coordinate) ? value.coordinate : {};
    entities[id] = {
      ...value,
      id,
      name: typeof value.name === 'string' && value.name ? value.name : id,
      layer,
      layerLabel: LAYER_LABELS[layer] || layer,
      parentId: typeof value.parentId === 'string' && value.parentId ? value.parentId : null,
      tags: Array.isArray(value.tags) ? value.tags.map(String) : [],
      coordinate: {
        x: typeof coord.x === 'number' && isFinite(coord.x) ? coord.x : null,
        y: typeof coord.y === 'number' && isFinite(coord.y) ? coord.y : null,
      },
      origin: value.origin === 'obsidian' ? 'obsidian' : 'project',
      sourcePath: typeof value.sourcePath === 'string' ? value.sourcePath : '',
    };
    // A21（2026-11-16）：建筑占地是派生字段。形状不对（缺 stamp / 宽高不是正数）就丢掉并记一条 ——
    // 读取侧 `readFootprint` 会按墙现算，丢掉它不会让界面少任何信息，留着坏数据反而
    // 会出现“地图上 9 米、信息条上 0 米”。
    if (entities[id].footprint !== undefined) {
      const fp = entities[id].footprint;
      const w = Number(fp && fp.w);
      const h = Number(fp && fp.h);
      if (!isPlainObject(fp) || !(w > 0) || !(h > 0) || typeof fp.stamp !== 'string' || !fp.stamp) {
        delete entities[id].footprint;
        problems.push(`实体 ${id} 的 footprint 形状不合法，已丢弃（打开建筑内部时按墙重算）`);
      } else {
        entities[id].footprint = {
          w: Math.round(w * 10) / 10,
          h: Math.round(h * 10) / 10,
          area: Math.max(0, Math.round(Number(fp.area) || 0)),
          stamp: fp.stamp,
        };
      }
    }
  }
  // 悬空 / 自引用 parentId
  for (const e of Object.values(entities)) {
    if (e.parentId && !entities[e.parentId]) {
      problems.push(`实体 ${e.id} 的 parentId“${e.parentId}”不存在，已置空`);
      e.parentId = null;
    }
    if (e.parentId === e.id) {
      problems.push(`实体 ${e.id} 的 parentId 指向自身，已置空`);
      e.parentId = null;
    }
  }
  // 循环（A→B→A）：把环上最后一条边的起点置空（与 store.detectCycles 同策略）
  {
    const state = new Map(); // id -> 0 未访问 / 1 在栈 / 2 完成
    const visit = (id) => {
      if (state.get(id) === 1) return id;      // 环起点
      if (state.get(id) === 2) return null;
      state.set(id, 1);
      const parent = entities[id].parentId;
      const hit = parent ? visit(parent) : null;
      state.set(id, 2);
      return hit;
    };
    for (const id of Object.keys(entities)) {
      if (state.has(id)) continue;
      const cyc = visit(id);
      if (cyc && entities[cyc]) {
        problems.push(`实体 ${cyc} 处于父子循环中，parentId 已置空`);
        entities[cyc].parentId = null;
      }
    }
  }

  // ---- hyperlanes ----
  let hyperlanes = [];
  if (Array.isArray(raw.hyperlanes)) {
    hyperlanes = raw.hyperlanes.filter(h => {
      if (!isPlainObject(h)) return false;
      if (typeof h.id !== 'string' || !h.id) { problems.push('存在缺 id 的航道，已丢弃'); return false; }
      if (!h.fromId || !h.toId) { problems.push(`航道 ${h.id} 端点缺失，已丢弃`); return false; }
      if (!entities[h.fromId] || !entities[h.toId]) { problems.push(`航道 ${h.id} 端点实体不存在，已丢弃`); return false; }
      return true;
    }).map(h => ({ ...h, type: h.type || 'local' }));
  } else if (raw.hyperlanes !== undefined) {
    problems.push('hyperlanes 不是数组，已重置为空');
  }

  // ---- planetClasses（项目级自定义类别；2026-11-25 第六轮）----
  // 旧项目没有这个字段 → 空表（不报问题：缺字段是正常的历史形态，不是损坏）。
  // 有但坏掉 → 丢弃坏条目并**记一条问题**（不让它静默消失）。
  let planetClasses = [];
  if (Array.isArray(raw.planetClasses)) {
    planetClasses = normalizePlanetClassList(raw.planetClasses);
    const dropped = raw.planetClasses.length - planetClasses.length;
    if (dropped > 0) problems.push(`自定义行星类别有 ${dropped} 条不合法或重复，已丢弃`);
  } else if (raw.planetClasses !== undefined) {
    problems.push('planetClasses 不是数组，已重置为空');
  }

  // ---- scenarios（沿用既有 version 2 结构；这里只保证容器形状，内容由 scenarioEditing 负责）----
  let scenarios;
  if (isPlainObject(raw.scenarios) && isPlainObject(raw.scenarios.baseMaps) && isPlainObject(raw.scenarios.scenarios)) {
    // `groups` 是 2026-10-25 新增的剧本集表；旧项目没有该字段 → 给空表（剧本全落默认组）
    scenarios = {
      version: raw.scenarios.version || 2,
      ...raw.scenarios,
      groups: Array.isArray(raw.scenarios.groups) ? raw.scenarios.groups : [],
    };
  } else {
    if (raw.scenarios !== undefined) problems.push('scenarios 结构不完整，已重置为空白剧本容器');
    scenarios = { version: 2, baseMaps: {}, scenarios: {}, groups: [] };
  }

  // ---- maps ----
  let maps = {};
  if (isPlainObject(raw.maps)) maps = raw.maps;
  else if (raw.maps !== undefined) problems.push('maps 不是对象，已重置为空');

  // ---- cities（2026-12-27 城市画布）----
  // 每座城：{ params:{seed,extent,roadSep,era,pop,style}, doc?:cityDoc, locks?:{layers,objects,blocks} }。
  // 没手改的城只有 params（doc 缺省）；未动过的城没有条目。结构只做容器级校验（cityDoc 细节由 cityDoc 模块负责）。
  let cities = {};
  if (isPlainObject(raw.cities)) {
    for (const [cid, rec0] of Object.entries(raw.cities)) {
      if (!isPlainObject(rec0)) { problems.push(`城市 ${cid} 记录不是对象，已丢弃`); continue; }
      const rec = { ...rec0 };
      if (rec.params !== undefined && !isPlainObject(rec.params)) { delete rec.params; problems.push(`城市 ${cid} 的 params 不是对象，已丢弃`); }
      if (rec.doc !== undefined && rec.doc !== null && !isPlainObject(rec.doc)) { delete rec.doc; problems.push(`城市 ${cid} 的 doc 不是对象，已丢弃`); }
      if (rec.locks !== undefined && !isPlainObject(rec.locks)) { delete rec.locks; problems.push(`城市 ${cid} 的 locks 不是对象，已丢弃`); }
      cities[cid] = rec;
    }
  } else if (raw.cities !== undefined) {
    problems.push('cities 不是对象，已重置为空');
  }

  // ---- snapshots ----
  const snapshots = [];
  if (Array.isArray(raw.snapshots)) {
    for (const s of raw.snapshots) {
      if (!isPlainObject(s) || !isPlainObject(s.patch)) { problems.push('存在损坏的快照条目，已丢弃'); continue; }
      snapshots.push({
        at: typeof s.at === 'string' ? s.at : now,
        label: typeof s.label === 'string' ? s.label : '',
        changes: typeof s.changes === 'number' ? s.changes : 0,
        ...(s.base !== undefined ? { base: s.base } : {}),
        patch: { set: Array.isArray(s.patch.set) ? s.patch.set : [], del: Array.isArray(s.patch.del) ? s.patch.del : [] },
      });
    }
    while (snapshots.length > SNAPSHOT_KEEP) dropOldestSnapshot(snapshots);
    // 第 0 份必须带 base，否则无法回放
    if (snapshots.length && snapshots[0].base === undefined) {
      problems.push('快照缓冲缺少基准（base），已整体丢弃');
      snapshots.length = 0;
    }
  } else if (raw.snapshots !== undefined) {
    problems.push('snapshots 不是数组，已重置为空');
  }

  return {
    ok: true,
    project: { version: PROJECT_VERSION, meta, entities, hyperlanes, planetClasses, scenarios, maps, cities, snapshots },
    problems,
  };
}

/**
 * 版本迁移：把任意可识别的旧版本项目升到 PROJECT_VERSION。
 * 当前只有 1.0.0（无迁移步骤），函数保留以便将来“只改 MIGRATIONS、不动调用方”。
 *
 * @param {object} raw
 * @param {{clone?: boolean}} [opts] clone=false 只在调用方**独占入参**时使用（例如 openProject 收到的
 *   IPC 返回值 / 新建项目的本地对象）：跳过一次整份 structuredClone（大项目 200–400ms）。
 *   直接调用方（测试、外部导入）保持默认 clone=true，不改入参。
 * @returns {{ ok: boolean, project: object|null, from: string, to: string, steps: string[], problems: string[] }}
 */
export function migrateProject(raw, opts = {}) {
  const clone = opts.clone !== false;
  const from = (isPlainObject(raw) && typeof raw.version === 'string') ? raw.version : PROJECT_VERSION;
  const steps = [];
  if (compareVersion(from, PROJECT_VERSION) > 0) {
    return { ok: false, project: null, from, to: PROJECT_VERSION, steps, problems: [`项目文件版本 ${from} 高于当前支持的 ${PROJECT_VERSION}`] };
  }
  // 🔴 迁移/校验**任何一步抛错都必须变成“拒绝加载”，绝不能让异常冒泡上去：
  //    异常冒出去 = 加载中断 = 画布空 = 用户以为文件坏了（更糟：接着一存就覆盖磁盘上的好数据）。
  //    拒绝加载时磁盘文件一个字节都不动，用户随时能用备份/基线回退。
  let cur = null;
  try {
    cur = clone ? deepClone(raw) : raw;
  } catch (err) {
    return { ok: false, project: null, from, to: PROJECT_VERSION, steps, problems: [`项目文件无法解析（${(err && err.message) || err}）`] };
  }
  if (compareVersion(from, PROJECT_VERSION) < 0) {
    for (const ver of Object.keys(MIGRATIONS).sort(compareVersion)) {
      if (compareVersion(ver, from) <= 0) continue;
      try {
        cur = MIGRATIONS[ver](cur);
      } catch (err) {
        return {
          ok: false, project: null, from, to: PROJECT_VERSION, steps,
          problems: [`从 ${from} 迁移到 ${ver} 失败：${(err && err.message) || err}（已拒绝加载，磁盘文件未被改动）`],
        };
      }
      cur.version = ver;
      steps.push(`迁移至 ${ver}`);
    }
  }
  let validated = null;
  try {
    validated = validateProject(cur);
  } catch (err) {
    return { ok: false, project: null, from, to: PROJECT_VERSION, steps, problems: [`项目内容校验异常：${(err && err.message) || err}（已拒绝加载，磁盘文件未被改动）`] };
  }
  return { ok: validated.ok, project: validated.project, from, to: PROJECT_VERSION, steps, problems: validated.problems };
}

// ============================================================
// 就地 diff / 回放 / 快照环形缓冲
// ============================================================

// 快照**不管理**的重字段（体积考量；A1/R1，2026-09-25）
//   “编辑器密集型产物”：一次涂抹 / 换图就是整份重写，进快照会让**每一份 patch 都带上一整份**。
//   实测：单个行星的高度图 1263 KB（h/temp/prec/biome 各 26910 个元素 + grid.points）——
//   而 `diffWalk` 对数组是**整体替换**，所以“涂一笔”= 整份数组进 patch，满 50 份 = 38.23 MB。
export const SNAPSHOT_HEAVY_FIELDS = ['heightmap', 'terrainGrid', 'referenceImages'];

// 2026-12-26（8000 省规模）：场景底图的地形数组也参与快照深拷。8000 省档一次自动保存的
// `snapshotStateChunked` 要把整个 `scenarios.baseMaps` 深拷一遍（实测卡住主线程数十秒）。
// 自动保存（含退出前补存）在这种规模下跳过项目快照，改由 projectHandler 每次落盘的
// 整文件备份（保留 10 份）兜底；手动保存仍然完整追加快照，口径不变。
// 同时在 projectStore.runProjectAutoSave 里**暂停周期性自动落盘**（整份 115MB 的 `toIpcJsonChunked`
// 实测 15~24s，会连着几拍占住主线程）；手动保存 / 退出前 save 仍走完整保存。
// 判据用 terrain 条目数（含海区）：真实 415 省项目 ≈ 415，5000 省档 6254，8000 省档 10001。
export const AUTO_SAVE_MAX_TERRAIN = 7000;

export function snapshotTerrainCount(project) {
  const baseMaps = project && project.scenarios && project.scenarios.baseMaps;
  if (!baseMaps || typeof baseMaps !== 'object') return 0;
  let n = 0;
  for (const key of Object.keys(baseMaps)) {
    const terrain = baseMaps[key] && baseMaps[key].terrain;
    if (Array.isArray(terrain)) n += terrain.length;
    if (n > AUTO_SAVE_MAX_TERRAIN) break;
  }
  return n;
}

export function projectTooLargeForAutoSave(project) {
  return snapshotTerrainCount(project) > AUTO_SAVE_MAX_TERRAIN;
}

/**
 * 快照方向：从 `scenarios` 里剔除重字段（返回新对象，不改入参）。
 * 只处理 `scenarios.baseMaps[*]` —— 顶层其它键（entities/hyperlanes/meta）没有这类字段，
 * 而 `maps` 本来就不在 SNAPSHOT_DIFF_KEYS 里。
 */
function stripHeavyFromValue(key, value) {
  if (key !== 'scenarios' || !isPlainObject(value) || !isPlainObject(value.baseMaps)) return value;
  const baseMaps = {};
  for (const [k, bm] of Object.entries(value.baseMaps)) {
    if (!isPlainObject(bm)) { baseMaps[k] = bm; continue; }
    const clean = { ...bm };
    for (const f of SNAPSHOT_HEAVY_FIELDS) delete clean[f];
    baseMaps[k] = clean;
  }
  return { ...value, baseMaps };
}

/**
 * `stripHeavyFromValue` 的**浅拷贝版**（不深拷，只换壳 + 去重字段）—— 给"先剔、再深拷"用。
 *
 * 🔴 2026-11-05：旧顺序是 `deepClone(...)` 之后才剔重字段 —— 等于把 1.2MB 的高度图
 *    （`Float32Array`）**拷一遍再扔掉**。真机分段读数里 `snapshotState` 因此是 150ms
 *    （离屏基准只要 55ms）。顺序反过来，输出逐字节完全一样（单测 c 守着）。
 */
function stripHeavyForClone(key, value) {
  const raw = unwrapRaw(value);
  if (key !== 'scenarios' || !isPlainObject(raw)) return raw;
  const rawBaseMaps = unwrapRaw(raw.baseMaps);
  if (!isPlainObject(rawBaseMaps)) return raw;
  return stripHeavyFromValue('scenarios', { ...raw, baseMaps: rawBaseMaps });
}

/**
 * 回滚方向：把**当前项目**里的重字段补回快照结果。
 *
 * 🔴 这是本机制最容易写错的一步：快照既然不含这些字段，回滚自然也不恢复它们 ——
 *    但 `restoreProjectSnapshot` 是**整体替换** `scenarios` 键，不补回来就等于“回滚删数据”
 *    （用户的几小时地形会在一瞬间消失，且没有任何报错）。有 test_46 守卫。
 */
function carryHeavyIntoValue(key, restored, current) {
  if (key !== 'scenarios' || !isPlainObject(restored)) return restored;
  const cur = (isPlainObject(current) && isPlainObject(current.baseMaps)) ? current.baseMaps : {};
  const baseMaps = {};
  for (const [k, bm] of Object.entries(restored.baseMaps || {})) {
    const curBm = isPlainObject(cur[k]) ? cur[k] : null;
    if (!isPlainObject(bm) || !curBm) { baseMaps[k] = bm; continue; }
    const merged = { ...bm };
    for (const f of SNAPSHOT_HEAVY_FIELDS) {
      if (merged[f] === undefined && curBm[f] !== undefined) merged[f] = curBm[f];
    }
    baseMaps[k] = merged;
  }
  return { ...restored, baseMaps };
}

// 取出项目中被快照覆盖的那部分状态（**已剔除重字段**，见 SNAPSHOT_HEAVY_FIELDS）
export function snapshotState(project, keys = SNAPSHOT_DIFF_KEYS) {
  const out = {};
  for (const k of keys) out[k] = deepClone(stripHeavyForClone(k, project ? project[k] : undefined));
  return out;
}

/**
 * `snapshotState` 的分块版（2026-11-05，保存链不再一次占住主线程）。
 *
 * 逐键深拷，键与键之间让出一拍 —— 真实 415 省项目上一次 55ms 的深拷被切成
 * `scenarios`（大头）+ 三个小键，最大一块约 30ms。
 */
export async function snapshotStateChunked(project, keys = SNAPSHOT_DIFF_KEYS, opts = {}) {
  const { yieldFn = yieldToEventLoop } = opts;
  const out = {};
  for (const k of keys) {
    await yieldFn(['snapshot', k]);
    out[k] = deepClone(stripHeavyForClone(k, project ? project[k] : undefined));
  }
  return out;
}

/**
 * 取“**含**重字段”的当前状态 —— 专门给回滚的 `before` 用。
 * undo 闭包必须能原样还原当时的项目（包括快照不管理的那些字段），否则一次“回滚 + 撤销”
 * 就会把地形吃掉。
 */
export function snapshotStateWithHeavy(project, keys = SNAPSHOT_DIFF_KEYS) {
  const out = {};
  for (const k of keys) out[k] = deepClone(project ? project[k] : undefined);
  return out;
}

// 深比较（导出给 `preserveEntityTimestamps` 与 store 侧复用 —— 单一实现，别再写第二份）
export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (typeof a !== 'object') return false;
  const aArr = Array.isArray(a);
  const bArr = Array.isArray(b);
  if (aArr !== bArr) return false;
  if (aArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

/**
 * **id 数组**（F 工程债，2026-10-29）：数组里全是带唯一 `id` 的对象 → 可以按 id 局部化 diff。
 * 判据刻意严格：非空、每个元素是普通对象、`id` 是**非空字符串**、且**不重复**
 * （重复 id 就没法当键，宁可整表替换也不能错位）。
 */
function isIdArray(arr) {
  if (!Array.isArray(arr) || !arr.length) return false;
  const seen = new Set();
  for (const it of arr) {
    if (!isPlainObject(it)) return false;
    const id = it.id;
    if (typeof id !== 'string' || !id || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

/**
 * id 数组的局部化 diff：`#<id>` 定位元素、`@order` 记顺序。
 *
 * 为什么值得为它破"数组整体替换"的规矩：真实 415 省项目里 `baseMaps[*].terrain` 是 839 KB 的
 * 省数组，改**一个省的颜色**会让整表进 patch —— 快照体积（占项目 41.8%）与保存耗时（一次改一个省
 * 1.6s）两个问题都由它喂大。按 id 局部化之后，同一改动是"一条 path + 一个颜色值"，
 * 再加一份 id 顺序表（415 个 id ≈ 4KB）。
 *
 * 兼容性：**只新增路径段形态**（`#id` / `@order`），老的补丁（数字下标 / 整表替换）在
 * `applyPatchInPlace` 里照旧能应用 —— 旧 `.sitian` 不需要迁移。
 */
function diffIdArray(prev, next, path, set, del) {
  const prevMap = new Map(prev.map((x) => [x.id, x]));
  const nextMap = new Map(next.map((x) => [x.id, x]));
  const before = set.length + del.length;
  for (const id of prevMap.keys()) {
    if (!nextMap.has(id)) del.push({ path: [...path, `#${id}`] });
  }
  for (const [id, item] of nextMap) {
    const old = prevMap.get(id);
    if (!old) { set.push({ path: [...path, `#${id}`], value: deepClone(item) }); continue; }
    diffWalk(old, item, [...path, `#${id}`], set, del);
  }
  // 顺序变了（插入到中间 / 重排）才记一次 id 表；纯 append 也能被 push 复现，但记上更稳
  if (set.length + del.length > before) set.push({ path: [...path, '@order'], value: next.map((x) => x.id) });
}

// 递归 diff：对象递归到键级；**带 id 的对象数组**按 id 局部化（见 `diffIdArray`）；
// 其它数组/原始值整体替换（路径式 diff 不索引普通数组，否则“数组插入一项”会产出几十条索引位移改动）
function diffWalk(prev, next, path, set, del) {
  if (deepEqual(prev, next)) return;
  if (isPlainObject(prev) && isPlainObject(next)) {
    const pk = Object.keys(prev);
    const nk = new Set(Object.keys(next));
    for (const k of Object.keys(next)) {
      diffWalk(prev[k], next[k], [...path, k], set, del);
    }
    for (const k of pk) {
      if (!nk.has(k)) del.push({ path: [...path, k] });
    }
    return;
  }
  if (isIdArray(prev) && isIdArray(next)) {
    diffIdArray(prev, next, path, set, del);
    return;
  }
  set.push({ path, value: deepClone(next) });
}

/**
 * 计算两个状态之间的补丁。
 * @param {object} prev @param {object} next
 * @param {string[]} [keys] 参与比较的顶层键（默认 SNAPSHOT_DIFF_KEYS）
 * @returns {{ set: {path:string[],value:any}[], del: {path:string[]}[] }}
 */
export function diffStates(prev, next, keys = SNAPSHOT_DIFF_KEYS) {
  const set = [];
  const del = [];
  const all = new Set([...Object.keys(prev || {}), ...Object.keys(next || {})]);
  const scope = keys && keys.length ? keys : [...all];
  for (const k of scope) {
    const inPrev = prev && Object.prototype.hasOwnProperty.call(prev, k);
    const inNext = next && Object.prototype.hasOwnProperty.call(next, k);
    if (!inNext) { if (inPrev) del.push({ path: [k] }); continue; }
    diffWalk(inPrev ? prev[k] : undefined, next[k], [k], set, del);
  }
  return { set, del };
}

/** 把补丁应用到状态上（返回新对象，不改入参） */
export function applyPatch(base, patch) {
  const out = deepClone(base || {});
  applyPatchInPlace(out, patch);
  return out;
}

/**
 * 把补丁**就地**应用到一份"已经属于调用方的"状态上（F 工程债，2026-10-29）。
 *
 * 为什么要拆出这一层：`applyPatch` 每次都会 `deepClone(base)`，而 `replayTo` 要按快照链
 * 逐份应用补丁 —— 真实 415 省项目（7.3MB / 13 份快照）实测 `pushSnapshot` **422ms（无改动）/
 * 1610ms（改一个省）**，绝大部分花在"每应用一份补丁就把整份状态深拷一遍"上。
 * 拆开后：`replayTo` 只深拷 **1 次** base，之后逐份就地合并（被 set 的值仍然 `deepClone`，
 * 所以补丁里的数据不会与外面共享引用）。
 *
 * ⚠️ 只给内部/已明确拥有该对象所有权的调用方用；对外仍用 `applyPatch`（它返回新对象）。
 */
function applyPatchInPlace(target, patch) {
  const out = target || {};
  const { set = [], del = [] } = patch || {};

  /** 取一个路径段指向的子节点（`#id` = 数组里按 id 找；数字 = 数组下标；其它 = 对象键） */
  const childOf = (container, seg) => {
    if (container == null) return null;
    if (typeof seg === 'string' && seg.charAt(0) === '#') {
      if (!Array.isArray(container)) return null;
      const id = seg.slice(1);
      const idx = container.findIndex((x) => isPlainObject(x) && x.id === id);
      return idx < 0 ? null : { node: container, child: container[idx], idx };
    }
    if (Array.isArray(container)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= container.length) return null;
      return { node: container, child: container[idx], idx };
    }
    if (isPlainObject(container)) {
      if (!Object.prototype.hasOwnProperty.call(container, seg)) return { node: container, child: undefined };
      return { node: container, child: container[seg] };
    }
    return null;
  };

  /** 走到 path 的父节点（沿途缺普通对象就补一个；缺数组元素 / 找不到 id → 放弃这一条） */
  const parentOf = (root, path) => {
    let node = root;
    for (let i = 0; i < path.length - 1; i++) {
      const seg = path[i];
      const hit = childOf(node, seg);
      if (!hit) return null;
      if (hit.child === undefined && isPlainObject(hit.node)) {
        hit.node[seg] = {};
        node = hit.node[seg];
      } else {
        node = hit.child;
      }
      if (node == null || (!isPlainObject(node) && !Array.isArray(node))) return null;
    }
    return node;
  };

  for (const { path } of del) {
    if (!Array.isArray(path) || !path.length) continue;
    const parent = parentOf(out, path);
    if (!parent) continue;
    const last = path[path.length - 1];
    if (typeof last === 'string' && last.charAt(0) === '#') {
      if (!Array.isArray(parent)) continue;
      const id = last.slice(1);
      const idx = parent.findIndex((x) => isPlainObject(x) && x.id === id);
      if (idx >= 0) parent.splice(idx, 1);
      continue;
    }
    if (Array.isArray(parent)) {
      const idx = Number(last);
      if (Number.isInteger(idx) && idx >= 0 && idx < parent.length) parent.splice(idx, 1);
      continue;
    }
    if (isPlainObject(parent)) delete parent[last];
  }

  for (const { path, value } of set) {
    if (!Array.isArray(path) || !path.length) continue;
    const parent = parentOf(out, path);
    if (!parent) continue;
    const last = path[path.length - 1];
    // ① 顺序表（`@order`）：按 id 重排，未列出的保序接在后面
    if (last === '@order') {
      if (!Array.isArray(parent) || !Array.isArray(value)) continue;
      const byId = new Map();
      for (const item of parent) if (isPlainObject(item) && item.id) byId.set(item.id, item);
      const ordered = [];
      for (const id of value) {
        const item = byId.get(id);
        if (item) { ordered.push(item); byId.delete(id); }
      }
      for (const item of byId.values()) ordered.push(item);
      parent.length = 0;
      parent.push(...ordered);
      continue;
    }
    // ② 按 id 定位的元素：找到就替换，找不到就**追加**（新增项走这条）
    if (typeof last === 'string' && last.charAt(0) === '#') {
      if (!Array.isArray(parent)) continue;
      const id = last.slice(1);
      const idx = parent.findIndex((x) => isPlainObject(x) && x.id === id);
      if (idx >= 0) parent[idx] = deepClone(value);
      else parent.push(deepClone(value));
      continue;
    }
    // ③ 老格式：数字下标 / 普通键
    if (Array.isArray(parent)) {
      const idx = Number(last);
      if (Number.isInteger(idx) && idx >= 0) parent[idx] = deepClone(value);
      continue;
    }
    if (isPlainObject(parent)) parent[last] = deepClone(value);
  }
  return out;
}

// 快照缓冲：重放第 i 份快照对应的状态
// ⚠️ 只深拷 **1 次** base，之后逐份就地合并（旧实现每份都 `applyPatch` → 整份深拷一遍，
//    真实项目上 13 份 = 十几次 4MB 的深拷，`pushSnapshot` 因此 400ms~1.6s）。
function replayTo(snapshots, index) {
  let state = deepClone(snapshots[0].base || {});
  for (let i = 1; i <= index; i++) applyPatchInPlace(state, snapshots[i].patch);
  return state;
}

// 缓冲溢出：丢弃最旧的 1 份，把它的状态折进新的第 0 份（保持“1 base + N diff”不变式）
function dropOldestSnapshot(snapshots) {
  if (snapshots.length < 2) { snapshots.shift(); return; }
  // ⚠️ 这里只深拷一次（旧写法 `applyPatch(deepClone(...))` 会在 applyPatch 里**再拷一遍**）
  const base = deepClone(snapshots[0].base || {});
  applyPatchInPlace(base, snapshots[1].patch);
  snapshots.shift();
  snapshots[0] = { ...snapshots[0], base, patch: { set: [], del: [] } };
}

/**
 * 快照计数（顶层键级）：用于 UI 展示“本份快照改了多少东西”
 */
export function countChanges(patch) {
  return ((patch && patch.set) ? patch.set.length : 0) + ((patch && patch.del) ? patch.del.length : 0);
}

/**
 * 快照缓冲的**实际字节数**（紧凑 JSON 口径，与落盘一致）。
 * UI / 审计脚本 / 用例共用这一处口径，别各自 `JSON.stringify` 一遍。
 */
export function snapshotBytes(snapshots) {
  // 2026-10-24（1-b）：与落盘**同一口径**（`jsonSafeReplacer`）。
  //   `deepClone` 现在能走 structuredClone，快照里可能保留 TypedArray（旧路径总是退化成 JSON 对象，
  //   反而"看起来小"）。不带 replacer 数出来的字节会虚高（`{"0":..}` 逐元素展开），
  //   会让体积上限提前触发、把还能留的快照丢掉。
  return JSON.stringify(Array.isArray(snapshots) ? snapshots : [], jsonSafeReplacer).length;
}

/**
 * 每份快照序列化后的**字节数**缓存（2026-11-05）。
 *
 * 旧写法每次 push 都 `snapshots.map(sizeOf)` —— 最多 50 份、合计 6MB 上限，
 * 真机样本里这一项自成一个 **45ms** 的忙段（每存一次盘就数一遍全部快照）。
 * 快照条目是不可变的（push 只 push / shift / 换第 0 份的引用，从不改内容），
 * 所以“一份量一次”就够：`WeakMap` 以条目对象为键，丢掉的份自然被回收。
 */
const snapshotSizeCache = new WeakMap();
function snapshotSizeOf(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return JSON.stringify(snapshot, jsonSafeReplacer).length;
  const cached = snapshotSizeCache.get(snapshot);
  if (cached !== undefined) return cached;
  const bytes = JSON.stringify(snapshot, jsonSafeReplacer).length;
  snapshotSizeCache.set(snapshot, bytes);
  return bytes;
}

/**
 * 上一份快照状态的缓存（2026-11-05）：免掉每次保存都 `replayTo` 整条补丁链。
 *
 * `replayTo` 第一件事是 `deepClone(base)`（真实项目 3.6MB 级，真机样本里 70ms/次）。
 * 但顺序保存时“上一份快照的状态”**就是上一次刚算出来的 state** —— 没必要重放。
 * 只在同时满足两条时才复用（否则老实重放，宁可慢也不能错）：
 *   ① `project.snapshots` 仍是上次返回的那个数组（引用相等 —— 回滚/重开/外部改动都会换数组）；
 *   ② 该数组的最后一份仍是上次我们推入的那份（引用相等）。
 */
let lastSnapshotStateCache = null;

/**
 * 追加一份快照（返回新 project，不改入参）。落盘前调用。
 *
 * 两条 2026-10-11 的裁剪纪律（都是为了"体积"这个真实瓶颈）：
 *   ① **空补丁不留快照**：与上一份逐字段一致 ⇒ 直接返回**原对象**（调用方可用引用相等判断"没动"）。
 *      否则每次自动保存都堆一份只有时间戳变化的快照，把 50 份窗口用光（见 preserveEntityTimestamps）。
 *   ② **份数 + 字节双上限**：超过 `maxBytes` 就从最旧的丢（折进 base），但**永远保留最新那一份**。
 *
 * @param {object} project
 * @param {{ label?: string, at?: string, keep?: number, keys?: string[], maxBytes?: number }} [opts]
 */
export function pushSnapshot(project, opts = {}) {
  const { keys = SNAPSHOT_DIFF_KEYS } = opts;
  return pushSnapshotWithState(project, snapshotState(project, keys), opts);
}

/**
 * 同上，但状态由调用方给 —— 保存链用这条：状态由 `snapshotStateChunked` **分块**算好，
 * 不再在一个同步函数里一次深拷。口径与 `pushSnapshot` 完全一致（单测逐份对拍）。
 *
 * @param {object} project
 * @param {object} state `snapshotState(...)` 的结果
 * @param {{ label?: string, at?: string, keep?: number, keys?: string[], maxBytes?: number }} [opts]
 */
export function pushSnapshotWithState(project, state, opts = {}) {
  const {
    label = '', at = '', keep = SNAPSHOT_KEEP, keys = SNAPSHOT_DIFF_KEYS,
    maxBytes = SNAPSHOT_MAX_BYTES,
  } = opts;
  const prevSnapshots = project.snapshots || [];
  // ⚠️ `slice()` 而不是 `map(s => ({ ...s }))`：快照条目本身**不会被改**（只 push / shift /
  //    换第 0 份的引用），共享条目对象才能让字节缓存命中；旧写法每存一次盘就把全部条目
  //    重新克隆一遍，WeakMap 缓存等于永远 miss。
  const snapshots = prevSnapshots.slice();
  const ts = at || new Date().toISOString();

  if (!snapshots.length) {
    snapshots.push({ at: ts, label, base: state, patch: { set: [], del: [] }, changes: 0 });
    lastSnapshotStateCache = { snapshots, lastEntry: snapshots[snapshots.length - 1], state };
  } else {
    const lastEntry = snapshots[snapshots.length - 1];
    const cached = lastSnapshotStateCache;
    // 顺序保存（99% 的情况）→ 直接复用上次算出的状态，跳过 replayTo 的整份深拷
    const prevState = (cached && cached.snapshots === prevSnapshots && cached.lastEntry === lastEntry)
      ? cached.state
      : replayTo(snapshots, snapshots.length - 1);
    const patch = diffStates(prevState, state, keys);
    // ① 没有任何改动 → 不留空快照（原对象返回，引用不变）
    if (!patch.set.length && !patch.del.length) {
      // 缓存仍然有效（“上一份的状态”没变），留着它，下次照样免重放
      lastSnapshotStateCache = { snapshots: prevSnapshots, lastEntry, state: prevState };
      return project;
    }
    snapshots.push({ at: ts, label, patch, changes: countChanges(patch) });
    lastSnapshotStateCache = { snapshots, lastEntry: snapshots[snapshots.length - 1], state };
  }

  while (snapshots.length > Math.max(1, keep)) dropOldestSnapshot(snapshots);
  // ② 体积上限（`> 1` 保证最新那份不会被丢）
  if (maxBytes > 0) {
    // 🔴 2026-10-29（F 实测）：旧写法是“每丢一份就 `snapshotBytes(整串)` 重算一遍”= O(n²)。
    //   真实 415 省项目上一次"改一个省"（补丁里带整张 839KB 的省表）会连续丢 12 份 →
    //   光是数体积就 1.2s。改成**增量记账**：先各份量一次，之后每丢一份只重算新的第 0 份。
    const sizeOf = snapshotSizeOf;
    const sizes = snapshots.map(sizeOf);
    let total = sizes.reduce((a, b) => a + b, 0);
    while (snapshots.length > 1 && total > maxBytes) {
      const dropped = sizes.shift();
      const folded = sizes[0];
      dropOldestSnapshot(snapshots);
      sizes[0] = sizeOf(snapshots[0]);
      total = total - dropped - folded + sizes[0];
    }
  }
  return { ...project, snapshots };
}

/**
 * 恢复到第 index 份快照的状态（只返回被快照覆盖的那部分键，由调用方合并进 project）。
 * @returns {{ ok: boolean, state?: object, at?: string, label?: string, error?: string }}
 */
export function restoreSnapshot(project, index) {
  const snapshots = project.snapshots || [];
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= snapshots.length) {
    return { ok: false, error: `快照下标越界：${index}（共 ${snapshots.length} 份）` };
  }
  const replayed = replayTo(snapshots, i);
  // 把快照**不管理**的重字段（高度图等）从当前项目补回来 —— 见 carryHeavyIntoValue 的说明。
  const state = {};
  for (const k of Object.keys(replayed)) {
    state[k] = carryHeavyIntoValue(k, replayed[k], project ? project[k] : undefined);
  }
  return {
    ok: true,
    state,
    at: snapshots[i].at,
    label: snapshots[i].label,
  };
}

/** 快照摘要（UI 列表用；不含 base/patch 正文） */
export function snapshotSummaries(project) {
  return (project.snapshots || []).map((s, index) => ({
    index,
    at: s.at,
    label: s.label,
    changes: s.changes || 0,
    hasBase: s.base !== undefined,
  }));
}

/**
 * 统计（UI 标题栏 / 测试断言用）
 */
export function projectStats(project) {
  const entities = project && isPlainObject(project.entities) ? project.entities : {};
  const byLayer = {};
  for (const e of Object.values(entities)) byLayer[e.layer] = (byLayer[e.layer] || 0) + 1;
  return {
    entities: Object.keys(entities).length,
    hyperlanes: Array.isArray(project && project.hyperlanes) ? project.hyperlanes.length : 0,
    scenarios: Object.keys((project && project.scenarios && project.scenarios.scenarios) || {}).length,
    maps: Object.keys((project && project.maps) || {}).length,
    snapshots: Array.isArray(project && project.snapshots) ? project.snapshots.length : 0,
    byLayer,
  };
}

/** 序列化（**紧凑**：与主进程落盘口径一致 —— 缩进会占 74% 体积，见 projectHandler.atomicWriteJson） */
export function serializeProject(project) {
  return JSON.stringify(project);
}
