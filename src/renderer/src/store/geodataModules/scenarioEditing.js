// store/geodataModules/scenarioEditing.js — 剧本地图 store 模块
// ctx: { execute, scheduleAutoSave, saveScenarios }
// 所有 mutation 走 execute（redo 内写入，防双写铁律）


import { ref, toRaw, markRaw } from 'vue';
// 内存编辑闸门：本模块有 2 个“不走 execute()”的直接写（剧本导入 / .map 图层同步），只读态必须同样拦
import { normalizeNotePath } from '../../utils/noteBinding';
import { guardWrite } from '../writeGate';
import { buildCells } from '../../utils/provinceGen/cells';
import { buildTerrain } from '../../utils/provinceGen/terrain';
import { growProvinces } from '../../utils/provinceGen/provinces';
import { buildProvinceBorders, buildProvinceRings, buildCoastRings } from '../../utils/provinceGen/borders';
import { growSeaZones, buildSeaZoneGeometry } from '../../utils/provinceGen/seaZones';
import { provinceAdjacency, growPolities } from '../../utils/provinceGen/polities';
import { buildScenarioPayload } from '../../utils/provinceGen/scenario';
import { generateNames } from '../../utils/provinceGen/names';
import { generateSettlements } from '../../utils/provinceGen/settlements';
import { generateRoads } from '../../utils/provinceGen/roads';
import { buildPopThemes } from '../../utils/provinceGen/popThemes';
import { computeProvinceAttributes } from '../../utils/provinceGen/provinceAttributes';
import { createFmgRandom } from '../../utils/fmg/rng';
import { makeRebelPolity, normalizeRebelTypes, rebelTypePool } from '../../utils/rebelFactions';
// 浮雕底图（2026-12-03，"底图画完就直接存"）：生成/保存世界时顺手把**那张图**烘出来存进项目，
// 开图直接贴 → 不再是每次打开都花 0.9s 现算。取色与渲染层同一份（`heightmapRaster` + `RELIEF_BAKE_OPTS`），
// 不另写第二套口径。
import { buildHeightmapRaster, reliefStyleKey } from '../../utils/heightmapRaster';
import { RELIEF_BAKE_OPTS, reliefLandRingsFor, warmReliefFromProject } from '../../scenario/reliefRasterSlot';
import { reliefMaskSource } from '../../utils/reliefLandMask';
import { genParam } from '../../utils/provinceGen/genDefaults';
import { heightmapStamp } from '../../utils/heightmapStamp';

// ── A1/M1（2026-09-24）：高度图归属访问 ──────────────────────────────────────
// 规则与理由见 utils/heightmapAccess.js 与 docs/A1_DATA_MODEL_DECISION.md。
// ⚠️ 纪律：本模块内**任何**高度图读写都必须经 getHeightmapFor / commitHeightmap ——
//    直接摸 `baseMaps.value[k].heightmap` 在底图绑定行星后会读到/写到一份**没人看的数据**（静默分裂）。
import {
  boundPlanetId, resolveHeightmap, hasGrid,
  planBindBaseMapToPlanet, planUnbindBaseMap, buildGridFromTerrain, normalizeHeightmapChannels,
} from '../../utils/heightmapAccess';
import {
  brushFalloff, deriveLayers, SEA_LEVEL, buildClimateInputs, lakeHeightForWeight,
} from '../../utils/heightMath';
// 气候判湖（2026-11-08）：湖的几何判定在 utils/lakes.js，**按降水分档（淡水/盐湖）也在那儿** ——
// store 只负责把它接在“气候已经算出来”之后（生成链路里气候与高度是同一笔）。
import { classifyLakesByClimate } from '../../utils/lakes';
// 地形特征级锁定（2026-10-27）：纯函数在 utils/handEdits.js（Node 可测）
import { mergeHandEdits, activeHandEdits, reapplyHandEdits, transferHandEdits } from '../../utils/handEdits';
// B 阶段 2（2026-10-29）：FMG 模板高度图（纯函数层，Node 有单测 `test_fmg_heightmap.js`）
import { generateHeightmap, toSitianHeightmap, TEMPLATE_IDS, HEIGHT_TEMPLATES } from '../../utils/fmg/index';
import {
  scheduleDerive, isWorkerAvailable, getAsyncThreshold, getDeriveStats,
} from '../../utils/deriveClient';
// 参考图层映射（provinces/states/cultures/religions → azgaar*）的唯一实现：
// 行星视图的 `.map` 导入也用它，两处各写一份会让同一个 .map 在两处得到不同的 id 口径。
import { buildAzgaarReferenceLayers } from '../../utils/planetMapBundle';
// 新建省份的压叠度量（纯函数，Node 有单测）—— 判定单源，store 只做策略
import { measureProvinceOverlap, describeOverlap } from '../../utils/provinceOverlap';
// ── 019 底图重导（2026-10-25）：指纹 / 旧省→新省映射 / 剧本归属重映射（纯函数，Node 有单测）──
import {
  stampBasemapSource, mapProvinces, remapScenariosForReimport,
  // B3（2026-11-05）：并省冲突逐条裁决 —— 三选一（保留某个旧省 / 合并 / 丢弃）
  unresolvedConflicts, applyConflictChoices, describeConflicts,
} from '../../utils/basemapIdentity';
// ── 剧本集（2026-10-25）：组判定/规整/计数**只有一份实现**（utils/scenarioGroups.js）──
// 左栏、时间轴、切片、管理对话框、导入导出都从这里取；store 只做 CRUD 与落盘。
import {
  DEFAULT_SCENARIO_GROUP, scenarioGroupIdOf, sanitizeScenarioGroups,
  nextScenarioGroupId, filterScenariosByGroup, adoptOrphanGroups,
} from '../../utils/scenarioGroups';
import { buildAutoScenarioAnnotations } from '../../utils/scenarioAutoAnnotations';
// ── 月日精度（2026-10-05）：易主日期的规整 / 比较 / 校验 ──────────────────────
// 🔴 `changeYears[pid] = 1993` → `changeEvents[pid] = [{y,m,d,owner}, …]` 的迁移**唯一实现**
//    在 `utils/scenarioDates.js`。本模块只做“何时搬”与“搬到哪”，绝不自己写第二套日期逻辑：
//    自己写一份 `m || 1` 就会出现“入库 1-1、比较按 null”这类只在边界暴露的静默不一致。
import {
  normalizeScenarioDict, normalizeDate, cmpDate, dateKey,
} from '../../utils/scenarioDates';
import { validateChangeDateInRange } from '../../utils/scenarioSlices';
// 账本 v2（2026-10-21）：装载口把 `ownership` 从 `initialOwnership + changeEvents` 派生。
import { normalizeLedgerDict } from '../../utils/scenarioLedgerV2';
// 账本引擎（2026-10-24，第 4 件接线点）：归属笔落**事件流**（一笔一组），v2 字段仍是缓存。
// 🔴 纯数据层、不反向依赖 store —— 桥的方向与 canvasBridge 同一条纪律。
import {
  fromV2Scenario, projectOwnership, diffOwnership, makeOwnerChanged, dayOfDate,
  toV2Projection, removeGroup, insertGroup,
  remapScenarioOwnership, replaceProvinceEvents, setLedgerBaselineOwner,
} from '../../../../ledger/index';
// 事件账本（2026-10-22，三刀序列·第一刀）：`scenario.timelineEvents` 的纯函数层。
// 🔴 校验 / 排序 / 关系查询 / 冲突检出**只有一份**（`utils/scenarioEventLedger.js`），
//    本模块只做“走 undo 写进哪个剧本”—— 在这里再写一遍日期窗口比较，就是第二套真值。
import {
  appendEvent, replaceEvent, removeEvent, timelineEventsOf,
  relationBetween, describeRelation, findConflicts,
} from '../../utils/scenarioEventLedger';
// ── 自动河流（2026-10-14 重写）──────────────────────────────────────────────
// 🔴 算法与口径的**单一实现**在 `utils/riverTrace.js`（纯函数 + Node 单测）。
//    本模块只做“取哪份高度图 / 把不算数的情况变成可读回执”——
//    在这里再写一遍追踪逻辑，就是本项目反复踩的"两条实现慢慢不一样且不报错"。
import { traceRivers } from '../../utils/riverTrace';
// 陆地掩膜（省份多边形 → 射线法判定）：画布侧裁导入河、store 侧挡"海边起步"的源头都用它。
// ⚠️ 掩膜按 terrain **引用**缓存 —— 真实底图 415 个环 / 24018 个顶点，每次点按钮重建一次
//    就是白花的几十毫秒；而 terrain 一改就换引用，缓存不会陈旧。
import { buildLandMask } from '../../utils/coastline';
// 🔴 2026-10-17 第八修·改向（暮雨：“司天自身的编辑能力必须过硬，不要指望靠用户导出
//    高度数据地图来救河流生成”）：**按陆地轮廓推演地形** —— 自建底图没有高度图时，
//    自动河流不再直接拒绝，而是用这条推演结果当输入（只读、不写数据）。
import { synthesizeTerrain } from '../../utils/terrainPipeline';
// 生成阶段顺带把河做出来（同一份引擎；见 synthesizeTerrainInto）
import { buildRiverNetwork, toStoredRivers, MIN_FLUX_TO_FORM_RIVER } from '../../utils/fmg/rivers';
// 生成阶段顺带把地形注记（山系/海域/平原名）做出来（只补空；见 synthesizeTerrainInto）
import { buildAutoTerrainLabels, mergeAutoTerrainLabels } from '../../utils/terrainLabels';
// 2026-12-25：cells 世界生成器的历史层（多时代 / 兴衰生灭 / 战争驱动易主 + 事件；纯函数）
import {
  buildHistoryEras, HISTORY_DEFAULTS, HISTORY_ROMANS, HISTORY_LABELS,
} from '../../utils/provinceGen/history';
// 2026-12-25（问卷 S4=B）：生成的聚落自动建草稿节点并绑定（唯一形状在 burgBinding.js）
import { nodeDraftForBurg, nodeIdForBurg } from '../../utils/burgBinding';
// ── 地形生成参数（P0-1，2026-10-25）──────────────────────────────────────────
// 🔴 参数的字段/范围/默认值/夹取/中文摘要**只有 `utils/terrainParams.js` 一份**。
//    本模块只做“归一化 → 映射成推演 opts → 走 undo 落库”，绝不在这里另抄一组数字
//    （否则面板拖到 1.4、算法读到的还是 1.0，而且两边都不报错）。
import {
  normalizeTerrainParams, toSynthesisOptions, toClimateOptions, toRiverOptions,
  describeTerrainParams, candidateSeed,
  normalizeCultureParams,
} from '../../utils/terrainParams';
// P0-4（2026-10-25）：势力方案（按文化区分组）—— 纯函数层
import { planPolities } from '../../utils/cultureDerive';
// ── 高度图分辨率（2026-10-14）───────────────────────────────────────────────
// 🔴 “地形模模糊糊”的**唯一**解药是把格子变密（每格有自己的高度），而这件事的算法、
//    性能护栏、内存估算全在 `utils/heightmapResample.js`（纯函数 + Node 单测）。
//    本模块只做“走 undo 落盘 + 回执”。**绝不**在这里现写一份插值。
import {
  resampleHeightmap, smoothHeightmapGrid, estimateResampleCost, fmtBytes,
} from '../../utils/heightmapResample';
// N3a-1（2026-11-02）**生成即录账本**：地形推演也要留下"用什么参数生成的"。
// 记录与高度图写在**同一条 undo**（见 `synthesizeTerrainInto` 的 undo/redo）——
// 一次 Ctrl+Z 数据与账一起退回。摘要只收格数/格距，绝不把高度图塞进账（`summaryOf` 会抛）。
import { makeGenRecord, appendGenRecord, terrainSummary, isValidBBox } from '../../utils/genProvenance';

/**
 * 高度图 → 标 raw（2026-12-07 从 `wip/grid-pipeline-20261128` 回收；原型 2026-11-16）。
 *
 * 实测（1 万省 `bench-p10000-g768`，`probe_scale_frames.py --profile --profile-open`）：开图段 7.4s 里
 * **Vue 响应式占 1.48s**（`get` 844ms / `isRef` 214ms / `createReactiveObject` 419ms）—— 34.8 万个格点
 * 每个都被包了一层 Proxy，而画布每帧读它是“读数据”，不是“读响应式”。
 *
 * 为什么可以标 raw：本仓高度图**一律整体替换**（`commitHeightmap` 每次都是新对象
 * `{ ...bm, heightmap: next }`），层级追踪只需要“引用变了”这个信号。
 * ⚠️ 反过来说：**就地改**（`hm.h[i] = …`）标 raw 之后会**静默不重绘** —— 那本来是本仓禁区；
 *    行星视图的高度笔刷是就地改 + 自己 `requestRender()`，不走这条链路。
 * ⚠️ `terrain`（省界多边形）暂不标 raw：wip 2026-11-28 二分时 p4 演练出现“新建省份未落盘”，
 *    先只保留高度图这一半（烘焙受益最大），确认无关再放开。
 */
function rawHeightmap(hm) {
  if (!hm || typeof hm !== 'object') return hm;
  // 必须先 toRaw：装载口拿到的可能是已被代理过的高度图；对 Proxy 调 markRaw 只会把 __v_skip
  // 定义到 target 上、返回的仍是那个 Proxy。
  return markRaw(toRaw(hm));
}

/** 底图表里每张底图**自持**的高度图标 raw（绑定行星的底图没有 heightmap 字段，不影响） */
function rawBaseMaps(map) {
  if (!map || typeof map !== 'object') return map;
  for (const bm of Object.values(map)) {
    if (bm && typeof bm === 'object' && bm.heightmap) {
      // 2026-12-19：JSON 把 typed array 写成对象 —— cells 生成的高度图重新打开后
      // h.length 为 undefined（判“无地形”），一次高度/群系笔刷会把通道清空（25000→0）。
      normalizeHeightmapChannels(bm.heightmap);
      rawHeightmap(bm.heightmap);
    }
  }
  return map;
}


export function createScenarioEditingModule(ctx) {
  const {
    execute, scheduleAutoSave, saveScenarios, scheduleAutoSaveScenarios, mapData, scheduleAutoSaveMap,
    // 省份网格联动的**延迟注入槽**（geodata.js 在 provinceEditing 造好之后填进来 ——
    // 两个模块的创建顺序是 scenario 先、province 后，不能直接互相 import，否则就是循环依赖）
    provinceGridOps,
    // 2026-12-25：实体节点表（geodata.js 的 ref）—— 生成世界时自动给聚落建节点并绑定
    nodes,
  } = ctx;

  const baseMaps = ref({});
  const scenarios = ref({});
  /**
   * 剧本集表（2026-10-25）：`[{ id, name, order }]`，**只存自定义组**。
   * “默认”是虚拟组（`DEFAULT_SCENARIO_GROUP`），不在表里 —— 旧项目零迁移。
   * 归属写在 `scenario.group`（空/缺省 = 默认组）。
   */
  const scenarioGroups = ref([]);

  // P2-4：派生计算世代号。异步派生回来时必须确认“这仍是当前这条命令的结果”，
  // 否则会把旧 h 的派生值写到新 h 上（脏写）。
  const deriveEpoch = {};

  // 底图级笔刷的 merge 谓词必须带上 baseMapKey —— 否则在两张底图上交替涂抹会被合并成
  // 同一条命令（merge 无 key 判定），撤销时按"最旧那条的 undo"回滚，把另一张底图的
  // 高度图一起改掉。test_39-e 用交叉涂抹复现过这个坑。

  // ============================================================
  // BaseMaps CRUD（全走 execute，undo 支持）
  // ============================================================
  
  // ══ 高度图归属访问（A1/M1，2026-09-24）══════════════════════════════════════
  // 决策：**以行星的高度图为单一真源，剧本底图按 planetId 绑定"代理"过去**（不复制）。
  // 未绑定 → 用底图自己那份（自建底图 / 旧项目，行为与从前完全一致）。

  /** 取该底图**实际使用**的高度图（绑定行星 → 行星那份；否则 → 底图自己那份）。 */
  function getHeightmapFor(baseMapKey) {
    return resolveHeightmap(baseMaps.value[baseMapKey], mapData.value).heightmap;
  }

  /** 该底图绑定到的行星 id（没绑定 → null）。 */
  function getBoundPlanetId(baseMapKey) {
    return boundPlanetId(baseMaps.value[baseMapKey]);
  }

  /**
   * **哪些底图正绑定到这颗行星**（A1/R4，2026-09-25）。
   *
   * 用途：行星侧在高度图损坏时会用“地形多边形的 `elevation` 估值”**重建**它
   * （`usePlanetHeightBrush.ensureHeightmap`）。绑定之后那份数据是**共享的** ——
   * 重建不是行星自己的私事，它会把共用这份地形的剧本一起改掉。
   * 所以重建的提示必须点名受影响的底图，否则用户只会看到“剧本的地形怎么变了”。
   */
  function getBaseMapsBoundToPlanet(planetId) {
    if (!planetId) return [];
    const out = [];
    for (const [key, bm] of Object.entries(baseMaps.value || {})) {
      if (bm && boundPlanetId(bm) === planetId) out.push({ key, name: bm.name || key });
    }
    return out;
  }

  /**
   * 写入该底图的高度图 —— **绑定了行星就写行星那份**。
   *
   * 🔴 为什么必须有这个函数：底图侧原来的写入模式是“整体替换 baseMap 对象”
   *    （`{ ...baseMap, heightmap: {...} }`），**天然与"共享引用"冲突** —— 一写就把引用换掉了。
   *    绑定之后若还这么写，就会写到一份**无人读取的副本**上（静默分裂：用户以为改了，画布不变）。
   *    所以：绑定后的读与写都必须落在行星那份上，二者必须**同时**走本模块。
   *
   * 注：底图侧（self）不在此处排自动保存 —— 由调用方的 `saveScenarios()` 负责（保持原行为）。
   */
  function commitHeightmap(baseMapKey, nextHeightmap, { touch = true } = {}) {
    const bm = baseMaps.value[baseMapKey];
    if (!bm) return { owner: 'none' };
    const pid = boundPlanetId(bm);
    // `touch=false` 供 undo 使用：撤销回填不打时间戳 —— 与 M1b 之前“undo 闭包里不写 updatedAt”逐字段一致。
    const stamp = touch ? { updatedAt: new Date().toISOString() } : {};
    if (pid) {
      const planet = mapData.value[pid];
      if (planet) {
        mapData.value[pid] = { ...planet, heightmap: nextHeightmap, ...stamp };
        scheduleAutoSaveMap(pid);   // 绑定后落盘归行星侧管
        return { owner: 'planet', planetId: pid, dangling: false };
      }
      // 🔴 **悬空绑定**（行星已被删除 / 改名而未级联）：与 `resolveHeightmap` 的 dangling 口径保持一致 ——
      //    回落到底图自身写入。**绝不静默 return**：那等于把用户刚涂的一笔直接丢掉，且没有任何反馈
      //    （底图侧那份在绑定期被 delete 掉了，所以必须在这里把 newHeightmap 落到底图侧）。
      baseMaps.value = { ...baseMaps.value, [baseMapKey]: { ...bm, heightmap: nextHeightmap, ...stamp } };
      return { owner: 'self', planetId: pid, dangling: true };
    }
    baseMaps.value = { ...baseMaps.value, [baseMapKey]: { ...bm, heightmap: nextHeightmap, ...stamp } };
    return { owner: 'self', planetId: null, dangling: false };
  }

  /**
   * 为底图创建高度图网格 —— **未绑定行星时的"从零开始画"入口**（A1，2026-09-24）。
   *
   * 🔴 为什么必须有这个入口：底图的高度图此前**只有 `.map` 导入一条来源**
   *    （全仓 `ScenarioMap.vue` / 本文件里没有任何创建 heightmap 的代码）。
   *    后果是：用户新建一张底图后，高度笔刷 / 群系 / 文化 / 宗教 / 一键派生**全部**因为
   *    `!hasGrid(hm)` 而直接 return —— 表现为“工具点了没反应”，而且几乎没有反馈。
   *    这也正是“剧情上已毁灭、不打算再建行星的星球”唯一可走的路径：
   *    **不绑定行星，底图自己持有一份高度图**（不是兼容兜底，是一等场景）。
   *
   * 范围：优先按底图已有地形的包围盒外扩；空底图给一个默认方框（之后用笔刷涂即可）。
   */
  function createBaseMapHeightmap(baseMapKey, { spacing, margin } = {}) {
    if (!guardWrite('创建底图高度图').ok) return { ok: false, error: '只读：未打开项目' };
    const bm = baseMaps.value[baseMapKey];
    if (!bm) return { ok: false, error: '底图不存在' };
    if (boundPlanetId(bm)) {
      return { ok: false, error: '该底图已绑定行星 —— 高度图由行星侧提供，请到行星地图里编辑（或先解绑）' };
    }
    if (hasGrid(getHeightmapFor(baseMapKey))) return { ok: false, error: '该底图已有高度图了' };

    const grid = buildGridFromTerrain(bm.terrain || [], spacing || 14.4, margin == null ? 2 : margin);
    const count = grid.points.length;
    const before = bm.heightmap || null;
    const after = {
      grid,
      h: new Float32Array(count),
      temp: new Float32Array(count),
      prec: new Float32Array(count),
      biome: new Uint8Array(count),
    };

    execute({
      type: 'create-basemap-heightmap',
      label: `为底图创建高度图（${grid.cellsX}×${grid.cellsY}）`,
      undo: () => { commitHeightmap(baseMapKey, before); },
      redo: () => { commitHeightmap(baseMapKey, after); },
    });
    saveScenarios();
    return { ok: true, cells: count, cellsX: grid.cellsX, cellsY: grid.cellsY };
  }

  /**
   * 把底图绑定到行星（A1/M1）。含**一次性迁移**；两边都有高度图时**拒绝**并回报冲突
   * （绝不静默选一边丢掉另一边 —— 那可能是用户几小时的手工地形）。
   */
  function bindBaseMapToPlanet(baseMapKey, planetId) {
    if (!guardWrite('绑定底图到行星').ok) return { ok: false, error: '只读：未打开项目' };
    const bm = baseMaps.value[baseMapKey];
    const plan = planBindBaseMapToPlanet(bm, planetId, mapData.value, baseMaps.value);
    if (!plan.ok) return plan;
    const migratePid = plan.migrate ? plan.migrate.planetId : null;
    execute({
      type: 'bind-basemap-planet',
      label: '底图绑定到行星',
      undo: () => {
        if (migratePid && mapData.value[migratePid]) {
          const { heightmap: _dropped, ...rest } = mapData.value[migratePid];
          mapData.value[migratePid] = rest;   // 迁移的那份退回底图侧
        }
        baseMaps.value = { ...baseMaps.value, [baseMapKey]: bm };
      },
      redo: () => {
        if (migratePid && mapData.value[migratePid]) {
          mapData.value[migratePid] = {
            ...mapData.value[migratePid],
            heightmap: plan.migrate.heightmap,
            updatedAt: new Date().toISOString(),
          };
        }
        baseMaps.value = { ...baseMaps.value, [baseMapKey]: plan.nextBaseMap };
      },
    });
    saveScenarios();
    if (migratePid) scheduleAutoSaveMap(migratePid);
    return { ok: true, migrated: !!plan.migrate };
  }

  /** 解绑（行星侧那份保持不动；底图侧从"没有高度图"开始，由 ensure 懒创建） */
  function unbindBaseMap(baseMapKey) {
    if (!guardWrite('解除底图与行星的绑定').ok) return { ok: false, error: '只读：未打开项目' };
    const bm = baseMaps.value[baseMapKey];
    if (!bm) return { ok: false, error: '底图不存在' };
    const plan = planUnbindBaseMap(bm);
    execute({
      type: 'unbind-basemap-planet',
      label: '解除底图与行星的绑定',
      undo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: bm }; },
      redo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: plan.nextBaseMap }; },
    });
    saveScenarios();
    return { ok: true };
  }

  // ══ M1c“导入并冻结”（2026-09-25）══════════════════════════════════════════
  // 🔴 为什么必须有这条路径（而不是让大家都用“跟随行星”）：
  //    “跟随”= 共用同一份数据 → 行星后来怎么改，剧本跟着变。这对**正在与行星同步构建的
  //    当代地图**是对的；但对**历史存档剧本**是灾难 —— 存档要的就是“冻住”。
  //    A1 文档最初否掉“复制”方案，理由是“复制即双源、漂移必然回归”；那条判断在**同步构建**
  //    场景下成立，在**存档**场景下恰恰相反：漂移才是要防的，冻结才是目的。
  //    用户决策（2026-09-25）：**两种模式并存，冻结为默认，跟随需显式选择。**

  /**
   * 深拷贝一份高度图（冻结导入用）。
   *
   * ⚠️ 必须逐数组复制：直接引用会让“副本”与行星那份共享同一个 TypedArray ——
   *    之后在剧本里涂山照样会改到行星（看起来像绑定了，却没有任何绑定的提示）。
   * ⚠️ 不复制 `_spatialIndex`（运行期缓存，与 grid 绑定，用时会按需重建）。
   */
  function cloneHeightmapForFreeze(hm) {
    const n = hm.h ? hm.h.length : 0;
    const out = {
      grid: JSON.parse(JSON.stringify(hm.grid)),
      h: new Float32Array(hm.h || new Float32Array(n)),
      temp: new Float32Array((hm.temp && hm.temp.length === n) ? hm.temp : new Float32Array(n)),
      prec: new Float32Array((hm.prec && hm.prec.length === n) ? hm.prec : new Float32Array(n)),
      biome: new Uint8Array((hm.biome && hm.biome.length === n) ? hm.biome : new Uint8Array(n)),
    };
    if (hm.culture && hm.culture.length === n) out.culture = new Uint8Array(hm.culture);
    if (hm.religion && hm.religion.length === n) out.religion = new Uint8Array(hm.religion);
    return out;
  }

  /** 删除底图自持的 heightmap 字段（冻结导入的 undo 用：原本没有就该回到“没有”，而不是留个 null） */
  function dropHeightmap(baseMapKey) {
    const bm = baseMaps.value[baseMapKey];
    if (!bm) return;
    const next = { ...bm };
    delete next.heightmap;
    baseMaps.value = { ...baseMaps.value, [baseMapKey]: next };
  }

  /** 写/清“这份地形冻结自行星 X”的**标注**（纯展示，不是真相、不是引用 —— 真相只有 planetId） */
  function setFrozenNotice(baseMapKey, frozen) {
    const bm = baseMaps.value[baseMapKey];
    if (!bm) return;
    const next = { ...bm };
    if (frozen) next.terrainFrozenFrom = frozen;
    else delete next.terrainFrozenFrom;
    baseMaps.value = { ...baseMaps.value, [baseMapKey]: next };
  }

  /**
   * 把行星当前的高度图**复制**一份到底图 —— M1c 的“导入并冻结”。
   *
   * @param {string} baseMapKey
   * @param {string} planetId
   * @param {{ force?: boolean, planetName?: string }} [opts]
   *   `force`：底图已有地形时是否确认覆盖（默认 false → 返回 conflict 由 UI 问一次）
   *   `planetName`：仅用于展示标注（UI 侧本来就有行星列表，不必让 store 反查节点）
   */
  function importHeightmapFromPlanet(baseMapKey, planetId, { force = false, planetName = '' } = {}) {
    if (!guardWrite('导入行星地形（冻结）').ok) return { ok: false, error: '只读：未打开项目' };
    const bm = baseMaps.value[baseMapKey];
    if (!bm) return { ok: false, error: '底图不存在' };
    if (!planetId) return { ok: false, error: '没有指定要导入的行星' };
    if (boundPlanetId(bm)) {
      return {
        ok: false,
        error: '该底图正在“跟随”行星 —— 已经是同一份地形了，不需要再导入；'
             + '想改成独立副本，请先“解绑”再导入',
      };
    }
    const planet = mapData.value[planetId];
    if (!planet || !hasGrid(planet.heightmap)) {
      return { ok: false, error: `行星“${planetName || planetId}”还没有地形可导入（先到行星地图里画一张或导入）` };
    }
    if (hasGrid(bm.heightmap) && !force) {
      return {
        ok: false,
        conflict: true,
        conflictKind: 'basemap-has-terrain',
        error: '这张底图已经有自己的地形了 —— 导入会把它**覆盖**成行星的副本（原地形将丢失）。确认覆盖吗？',
      };
    }

    const before = bm.heightmap || null;
    const beforeNotice = bm.terrainFrozenFrom || null;
    const after = cloneHeightmapForFreeze(planet.heightmap);
    const afterNotice = { name: planetName || planetId, at: new Date().toISOString() };

    execute({
      type: 'import-planet-terrain',
      label: '从行星导入地形（冻结）',
      undo: () => {
        if (before) commitHeightmap(baseMapKey, before, { touch: false });
        else dropHeightmap(baseMapKey);
        setFrozenNotice(baseMapKey, beforeNotice);
      },
      redo: () => {
        commitHeightmap(baseMapKey, after);
        setFrozenNotice(baseMapKey, afterNotice);
      },
    });
    saveScenarios();
    return {
      ok: true,
      cells: after.grid.count,
      cellsX: after.grid.cellsX,
      cellsY: after.grid.cellsY,
      frozenFrom: afterNotice.name,
    };
  }

  /** 这份底图的“地形来源”状态（UI 显示用；真相仍是 `planetId` 与 `heightmap`） */
  function describeBaseMapTerrain(baseMapKey) {
    const bm = baseMaps.value[baseMapKey];
    if (!bm) return { mode: 'none' };
    const pid = boundPlanetId(bm);
    if (pid) {
      // 悬空绑定（行星已不存在）要点出来 —— 否则用户只看到“地形空了”，不知道是绑定失效
      const dangling = !mapData.value[pid];
      return { mode: 'following', planetId: pid, dangling };
    }
    if (hasGrid(bm.heightmap)) {
      return { mode: 'frozen', from: bm.terrainFrozenFrom || null };
    }
    return { mode: 'empty' };
  }

  function addBaseMap(baseMapKey, baseMap) {
    const newMap = {
      id: baseMapKey,
      name: baseMap.name || baseMapKey,
      terrain: [],
      referenceImages: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...baseMap,
    };
    
    execute({
      type: 'add-basemap',
      label: '新建底图',
      undo: () => {
        const { [baseMapKey]: _, ...rest } = baseMaps.value;
        baseMaps.value = rest;
      },
      redo: () => {
        baseMaps.value = { ...baseMaps.value, [baseMapKey]: newMap };
      },
    });
    
    saveScenarios();
  }

  function removeBaseMap(baseMapKey) {
    const oldMap = baseMaps.value[baseMapKey];
    if (!oldMap) return;
    
    const associatedScenarios = Object.fromEntries(
      Object.entries(scenarios.value).filter(([_, s]) => s.ownerKey === baseMapKey)
    );
    
    execute({
      type: 'remove-basemap',
      label: '删除底图',
      undo: () => {
        baseMaps.value = { ...baseMaps.value, [baseMapKey]: oldMap };
        scenarios.value = { ...scenarios.value, ...associatedScenarios };
      },
      redo: () => {
        const { [baseMapKey]: _, ...rest } = baseMaps.value;
        baseMaps.value = rest;
        scenarios.value = Object.fromEntries(
          Object.entries(scenarios.value).filter(([_, s]) => s.ownerKey !== baseMapKey)
        );
      },
    });
    
    saveScenarios();
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 底图数据刷新（B2，2026-10-11）：把 FMG `.map` 里的**底图级数据**补进一张已存在的底图
  //
  // 为什么需要它（真实事故，不是设想）：暮雨的 `desite` 底图是 **2026-09-10** 那次导入建的，
  // 而当时那版解析器**只会读 SVG 里的省份多边形**（`git show d07c1d1`：返回对象只有
  // terrain / polities / ownership / labels / markers）—— 高度图、河流、道路、城镇
  // **根本没有被读出来**（parser 直到 `1c2a4d2` 才具备网格数据能力）。
  // 于是那份底图里 `heightmap` 从来没有存在过：地图是纯色扁平图、"沿山脊精修"无从下手、
  // 河流道路一条都没有 —— 而**今天的解析器完全能读出这些**（实测 desite.map：
  // 9975 格高度、98 种取值、160 条河流、496 条道路）。
  //
  // 所以问题不是"数据丢了"，而是**没有路把新数据补进一张已经在用的底图**：
  // `.map` 导入走的 `applyScenarioState` 是“同 key 整体替换”，会把用户攒下的省份边界、
  // 归属、易主记录一起覆盖掉 —— 那条路绝不能用来"补数据"。
  //
  // 🔴 三条不许违反：
  //   ① **绝不动 `terrain` / `provinceLabels` / `planetId`** —— 已切好的省份（`desite` 现在
  //      415 块）与归属是用户几小时的活，刷新只加不改；这一点是本函数存在的全部理由。
  //   ② **只补缺**：目标底图已有的字段（哪怕是一份旧高度图）不覆盖；要换高度图是另一个
  //      显式动作（`importHeightmapFromPlanet({force:true})` / 重切），不藏在"刷新"里。
  //   ③ **绑定了行星的底图不许写底图侧高度图** —— 高度图的家在行星侧（A1/M1b），
  //      在底图侧再写一份就是"读行星那份 / 写自己那份"的静默分裂。此时**明确拒绝**并指路。
  //
  // @param {string} baseMapKey 目标底图
  // @param {object} bundle      FMG 产物（`buildScenariosJson(json).baseMaps[名字]` 那个对象）
  // @param {{groups?:string[], sourceNote?:string}} [opts] groups 缺省 = 全部可补项
  // @returns {{ok:true,...}|{ok:false,rejected:string,message:string}}
  // ══════════════════════════════════════════════════════════════════════════

  /** 河流归一：画布 `drawRivers` 读的是 `{ points:[{x,y}], width, discharge }` */
  function normalizeBaseMapRivers(list, startAt = 0) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach((r, i) => {
      if (!r) return;
      const pts = (r.points || r.nodes || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
      if (pts.length < 2) return;
      const rw = Number(r.width);
      out.push({
        id: String(r.id || `river_fmg_${startAt + i}`),
        name: r.name || '',
        points: pts.map((p) => ({ x: p.x, y: p.y })),
        // ⚠️ `undefined` 会让 `drawRivers` 的 `(r.width || 0.2)` 走默认值；写 null 也一样。
        width: Number.isFinite(rw) ? rw : undefined,
        discharge: Number.isFinite(Number(r.discharge)) ? Number(r.discharge) : undefined,
      });
    });
    return out;
  }

  /** 道路归一：`drawRoutes` 读 `{ points:[{x,y}], group, color, width, dash }` */
  function normalizeBaseMapRoutes(list, startAt = 0) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach((r, i) => {
      if (!r) return;
      const pts = (r.points || r.nodes || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
      if (pts.length < 2) return;
      const w = Number(r.width);
      out.push({
        id: String(r.id || `route_fmg_${startAt + i}`),
        group: r.group || 'roads',
        name: r.name || '',
        points: pts.map((p) => ({ x: p.x, y: p.y })),
        ...(r.color ? { color: r.color } : {}),
        ...(Number.isFinite(w) ? { width: w } : {}),
        ...(Array.isArray(r.dash) ? { dash: r.dash } : {}),
      });
    });
    return out;
  }

  /**
   * 空底图上直接把 FMG 数据装成一张新底图（.map 导入的"该走"，与 refresh 的"补数据"分开）。
   * 只有 `terrain` 来自 bundle —— 那正是"新底图"的省份。
   */
  function buildBaseMapFromBundle(baseMapKey, bundle, name) {
    const now = new Date().toISOString();
    const b = bundle || {};
    return {
      id: baseMapKey,
      name: name || baseMapKey,
      terrain: Array.isArray(b.terrain) ? b.terrain : [],
      landFeatures: Array.isArray(b.landFeatures) ? b.landFeatures : [],
      burgs: Array.isArray(b.burgs) ? b.burgs : [],
      rivers: normalizeBaseMapRivers(b.rivers),
      routes: normalizeBaseMapRoutes(b.routes),
      ...((b.heightmap && (b.heightmap.h || []).length) ? { heightmap: b.heightmap } : {}),
      referenceImages: [],
      ...(b.source ? { source: b.source } : {}),
      createdAt: now,
      updatedAt: now,
    };
  }

  function updateBaseMapData(baseMapKey, bundle, opts = {}) {
    if (!guardWrite('刷新底图数据').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许写入' };
    const target = baseMaps.value[baseMapKey];
    if (!target) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    if (!bundle || typeof bundle !== 'object') return { ok: false, rejected: 'no-source', message: '没有可刷新的数据源' };

    const has = (k) => target[k] !== undefined && target[k] !== null;
    const src = {
      heightmap: bundle.heightmap || null,
      rivers: normalizeBaseMapRivers(bundle.rivers, 0),
      routes: normalizeBaseMapRoutes(bundle.routes, 0),
      burgs: Array.isArray(bundle.burgs) ? bundle.burgs : [],
      source: bundle.source || null,
      landFeatures: Array.isArray(bundle.landFeatures) ? bundle.landFeatures : [],
    };

    // 底图级"可补项"：只补缺（②）
    const plan = {
      heightmap: !!(src.heightmap && !has('heightmap')),
      rivers: !!(src.rivers.length && !(target.rivers || []).length),
      routes: !!(src.routes.length && !(target.routes || []).length),
      burgs: !!(src.burgs.length && !(target.burgs || []).length),
      landFeatures: !!(src.landFeatures.length && !(target.landFeatures || []).length),
    };
    // 纯信息字段（合并语义，不进"可补组"清单）
    const metaAdd = {};
    if (src.source && !has('source')) metaAdd.source = src.source;
    if (Array.isArray(bundle.referenceImages) && bundle.referenceImages.length && !(target.referenceImages || []).length) {
      // 刻意不搬参考图：那是一张被用户校准过的图，不属于"底图数据"
    }

    const requested = Array.isArray(opts.groups) && opts.groups.length ? opts.groups : Object.keys(plan);
    const blocked = [];
    if (requested.includes('heightmap') && plan.heightmap) {
      const bound = getBoundPlanetId(baseMapKey);
      if (bound) {
        plan.heightmap = false;
        blocked.push({
          group: 'heightmap',
          reason: 'basemap-bound-to-planet',
          message: `这张底图绑定了行星“${bound}”，高度图的家在行星侧 —— 刷新底图数据不会往底图写第二份。`
            + '要地形请用“地形：跟随该行星”或“冻结导入”（工具栏“更多 → 地形”）。',
        });
      }
    }

    const metaAddable = Object.keys(metaAdd);
    const anyPlan = Object.keys(plan).some((k) => plan[k]) || metaAddable.length > 0 || blocked.length > 0;
    if (!anyPlan) {
      return {
        ok: true,
        changed: false,
        baseMapKey,
        added: { heightmap: false, rivers: 0, routes: 0, burgs: 0, landFeatures: 0 },
        skipped: { rivers: src.rivers.length, routes: src.routes.length, burgs: src.burgs.length },
        blocked: [],
        message: '这张底图的底图级数据已经齐了（高度图 / 河流 / 道路 / 城镇都已有），无需刷新',
      };
    }

    const after = { ...target };
    if (plan.heightmap) after.heightmap = src.heightmap;
    if (plan.rivers) after.rivers = src.rivers;
    if (plan.routes) after.routes = src.routes;
    if (plan.burgs) after.burgs = src.burgs;
    if (plan.landFeatures) after.landFeatures = src.landFeatures;
    for (const k of metaAddable) after[k] = metaAdd[k];
    after.updatedAt = new Date().toISOString();

    const added = {
      heightmap: plan.heightmap,
      rivers: plan.rivers ? src.rivers.length : 0,
      routes: plan.routes ? src.routes.length : 0,
      burgs: plan.burgs ? src.burgs.length : 0,
      landFeatures: plan.landFeatures ? src.landFeatures.length : 0,
    };

    execute({
      type: 'refresh-basemap-data',
      label: `刷新底图数据：${baseMapKey}`,
      undo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: target }; },
      redo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: after }; },
    });

    saveScenarios();
    return {
      ok: true,
      changed: true,
      baseMapKey,
      added,
      // 如实交代"源里有、但没补进去"的部分（目标已有 → 刻意不覆盖）
      skipped: {
        rivers: plan.rivers ? 0 : src.rivers.length,
        routes: plan.routes ? 0 : src.routes.length,
        burgs: plan.burgs ? 0 : src.burgs.length,
      },
      kept: {
        terrain: (target.terrain || []).length,
        provinceLabels: !!target.provinceLabels,
        planetId: target.planetId || null,
      },
      blocked,
      message: `已刷新“${baseMapKey}”的底图数据：`
        + [
          added.heightmap ? '高度图' : '',
          added.rivers ? `${added.rivers} 条河流` : '',
          added.routes ? `${added.routes} 条道路` : '',
          added.burgs ? `${added.burgs} 个城镇` : '',
        ].filter(Boolean).join(' / ')
        + `（省份边界 ${(target.terrain || []).length} 块一字未动）`,
    };
  }

  /**
   * 019 预检（只读）：不写任何数据，只算“旧省→新省”统计与冲突，供重导对话框展示。
   * 判据与 `reimportBasemapAsNew` 共用 `mapProvinces`，不会出现"对话框说能导、实际冲突"。
   */
  function previewReimportBasemap(oldKey, bundle) {
    const old = baseMaps.value[oldKey];
    if (!old) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${oldKey}` };
    if (!bundle || !Array.isArray(bundle.terrain) || !bundle.terrain.length) {
      return { ok: false, rejected: 'no-terrain', message: '新 .map 里没有省份多边形' };
    }
    const mapping = mapProvinces(old.terrain || [], bundle.terrain || []);
    // B3：冲突要能**逐条判** —— 只给 id 用户看不懂（真实数据里是 prov_batch_xxx），
    // 所以这里把省名与“这个旧省在各剧本里归谁”一并算好交给对话框（纯展示，不写任何数据）。
    const oldById = new Map((old.terrain || []).map((p) => [p.id, p]));
    const newById = new Map((bundle.terrain || []).map((p) => [p.id, p]));
    const nameOfOld = (id) => (oldById.get(id) || {}).name || id;
    const nameOfNew = (id) => (newById.get(id) || {}).name || id;
    const ownerSummaryOf = (pid) => {
      const out = [];
      for (const s of Object.values(scenarios.value || {})) {
        if (!s || s.ownerKey !== oldKey) continue;
        const owner = s.ownership && s.ownership[pid];
        if (!owner) continue;
        const pol = (s.polities || []).find((p) => p.id === owner);
        out.push({ scenario: s.name || s.id, ownerId: owner, owner: pol ? (pol.name || owner) : owner });
      }
      return out;
    };
    const conflictDetails = describeConflicts(mapping.conflicts, nameOfOld, nameOfNew).map((c) => ({
      ...c,
      candidates: c.candidates.map((x) => ({ ...x, owners: ownerSummaryOf(x.id) })),
    }));
    return {
      ok: true,
      oldKey,
      oldName: old.name || oldKey,
      totalOld: (old.terrain || []).length,
      totalNew: (bundle.terrain || []).length,
      exact: mapping.exact.length,
      conflicts: mapping.conflicts,
      conflictDetails,
      // 未映射清单也给人话（用户要判断“丢的是哪些地”）
      unmappedOld: mapping.unmappedOld,
      unmappedOldNames: mapping.unmappedOld.map(nameOfOld),
      unmappedNew: mapping.unmappedNew,
      canApply: mapping.conflicts.length === 0,
    };
  }

  /**
   * 019：把一份新 `.map` 作为**新底图**导入，并把旧底图的剧本/归属迁过去。
   *
   * 语义（暮雨 2026-10-25）：换新 .map = 新底图 + 旧归属迁过去；同一底图只补数据仅限一笔未改
   * （那条路仍走 `updateBaseMapData`，本函数不碰）。旧底图**保留归档**，新 key 绝不覆盖。
   *
   * 并省冲突（多个旧省 → 同一新省）默认**阻止**：不替用户选，返回冲突清单。
   * 拆省（一个旧省 → 多个新省）允许：归属/事件复制到每个新省。
   *
   * @param {string} oldKey 旧底图 key
   * @param {object} bundle 新 .map 解析结果（terrain/heightmap/rivers/routes/burgs/source…）
   * @param {{name?:string, copyReferenceImages?:boolean}} opts
   */
  function reimportBasemapAsNew(oldKey, bundle, opts = {}) {
    // 只读态由 `execute` 的总闸门拒绝（本函数在 execute 之前只读/算映射，不改内存）；
    // 因此不登记进 MEMORY_WRITE_CALLSITES（那里只收"直接改内存/先改后 execute"的函数）。
    const old = baseMaps.value[oldKey];
    if (!old) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${oldKey}` };
    if (!bundle || !Array.isArray(bundle.terrain) || !bundle.terrain.length) {
      return { ok: false, rejected: 'no-terrain', message: '新 .map 里没有省份多边形' };
    }

    const mapping0 = mapProvinces(old.terrain || [], bundle.terrain || []);
    // B3（2026-11-05）：冲突不再只能“整单放弃” —— 调用方可以带逐条裁决（conflictChoices）。
    // 默认（不传）仍是拒绝：不替用户选，这是数据安全那条线。
    const choices = (opts && opts.conflictChoices) || {};
    const pending = unresolvedConflicts(mapping0, choices);
    if (pending.length) {
      return {
        ok: false,
        rejected: 'merge-conflicts',
        conflicts: mapping0.conflicts,
        unresolved: pending,
        message: pending.length === mapping0.conflicts.length
          ? `有 ${mapping0.conflicts.length} 处“多个旧省并成一个新省”的冲突，未写入任何数据 —— 请先逐条选归属`
          : `还有 ${pending.length} 处并省冲突没选，未写入任何数据`,
      };
    }
    const mapping = mapping0.conflicts.length ? applyConflictChoices(mapping0, choices) : mapping0;

    const now = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stampText = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-`
      + `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
    let newKey = `${oldKey}__reimport_${stampText}`;
    let n = 2;
    while (baseMaps.value[newKey]) { newKey = `${oldKey}__reimport_${stampText}_${n++}`; }
    const newName = opts.name || `${old.name || oldKey}（重导 ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}）`;

    let nextBm = buildBaseMapFromBundle(newKey, bundle, newName);
    if (opts.copyReferenceImages && (old.referenceImages || []).length) {
      nextBm.referenceImages = JSON.parse(JSON.stringify(old.referenceImages));
    }
    nextBm = stampBasemapSource(nextBm, {
      file: (bundle.source && (bundle.source.file || bundle.source.name)) || '',
      at: now.toISOString(),
    });
    const oldNext = { ...old, archived: true, updatedAt: now.toISOString() };

    const remap = remapScenariosForReimport(scenarios.value, oldKey, newKey, mapping);
    const prevMaps = baseMaps.value;
    const prevScen = scenarios.value;
    const nextMaps = { ...prevMaps, [oldKey]: oldNext, [newKey]: nextBm };

    const gate = execute({
      type: 'reimport-basemap-as-new',
      label: `重导底图：${old.name || oldKey} → ${newName}`,
      // 🔴 2026-10-25 真机演练抓到：**撤销 / 重做必须自己安排落盘**。
      //    命令的 undo/redo 只替换 baseMaps / scenarios 两个 ref，不像 `commitHeightmap`
      //    那样内部会 scheduleAutoSave —— 而 App 的全局 Ctrl+Z 只调 `store.undo()`，
      //    不补保存。结果是“内存里撤了、磁盘还是重导后的样子”，强杀/断电就会带着迁移后的街。
      //    真机判据：`scripts/tests/drill_reimport_019.py`（Ctrl+Z 后读盘回基线）。
      undo: () => { baseMaps.value = prevMaps; scenarios.value = prevScen; saveScenarios(); },
      redo: () => { baseMaps.value = nextMaps; scenarios.value = remap.scenarios; saveScenarios(); },
    });
    if (gate && gate.ok === false) return { ok: false, rejected: 'blocked', message: gate.error };

    return {
      ok: true,
      changed: true,
      oldKey,
      newKey,
      newName,
      movedScenarios: remap.moved.length,
      movedScenarioIds: remap.moved,
      totalOld: (old.terrain || []).length,
      totalNew: (bundle.terrain || []).length,
      exact: mapping.exact.length,
      conflicts: [],
      unmappedOld: mapping.unmappedOld,
      unmappedNew: mapping.unmappedNew,
      droppedOldProvinces: remap.droppedOldProvinces,
      message: `已重导为新底图“${newName}”：迁 ${remap.moved.length} 条剧本 / `
        + `${mapping.exact.length} 个省按 id 直配；未映射旧省 ${mapping.unmappedOld.length} 个、新省 ${mapping.unmappedNew.length} 个`,
    };
  }

  /**
   * 压叠**预检**（只读，不写任何数据）—— 给“顶点编辑”用（2026-10-11）。
   *
   * 为什么放在 store 而不是组件里直接调度量函数：
   *   本仓有一条硬纪律（`test_79` f0 源码守卫会判红）—— **判定必须在 store / 纯函数层单源**，
   *   `ScenarioMap.vue` 里连 `measureProvinceOverlap` 这个函数名都不许出现。组件只负责"问人"。
   * 顶点编辑与新建省份的差别只在**时机**：新建是"先量后建"，顶点是"拖完了、还没落库时量一次"。
   *
   * @param {string} baseMapKey
   * @param {object} province 候选省份（可以是还没落库的 `{...prov, ...patch}`）
   * @param {{ skipId?: string, ratio?: number }} [opts] `skipId` 必须传被编辑省份自己的 id
   *        —— 不排除自己 = 自己压自己 100%，那样每次拖顶点都会被拦。
   * @returns {object|null} 度量结果（`utils/provinceOverlap.measureProvinceOverlap` 的形状）
   */
  function previewProvinceOverlap(baseMapKey, province, opts = {}) {
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap || !province) return null;
    try {
      return measureProvinceOverlap(province, baseMap.terrain || [], {
        ratio: opts.ratio,
        skipId: opts.skipId,
      });
    } catch (e) {
      return null;                  // 度量失败绝不能挡住用户的编辑（宁可不判也不误拒）
    }
  }

  /**
   * 新建省份。
   *
   * 🔴 **压叠闸门（2026-10-02）**：省份之间没有任何排他约束，画一个压住邻居的新省完全合法，
   *    而画布按 terrain 数组序依次 fill → 数组靠后的盖在上面。后果是三重的：命中口径与
   *    视觉不一致（“点中的是被压在下面的那个”，命中侧另修 `findProvinceAt` 自顶向下）、
   *    归属上色看不出谁是谁、势力标签的面积加权质心被拽到别人的地界里。
   *
   * 判定在纯函数层 `utils/provinceOverlap.js`（Node 可测），这里只做**策略**：
   *   · 默认度量，超过阈值 → 返回 `{success:false, rejected:'overlap', …}` 且**零副作用**
   *     （与点击填充的面积闸门同一协议：`{rejected, message}` + 不动数据）；
   *   · 用户确认后由调用方带 `{ allowOverlap: true }` 重试（UI 负责弹确认）；
   *   · 批量/程序化路径（导入、复制省份、`addBrushProvince`）显式 `{ checkOverlap: false }`。
   *
   * @returns {{success:true,id:string,overlap?:object}|{success:false,rejected:string,message:string}}
   */
  function addBaseProvince(baseMapKey, province, opts = {}) {
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap) return { success: false, rejected: 'no-basemap', message: '底图不存在' };

    const newProv = {
      id: province.id || `prov_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: province.name || 'New Province',
      type: 'polygon',
      points: province.points || province.d || [],
      biome: province.biome || 'temperate',
      culture: province.culture || '未分类',
      coast: province.coast ?? true,
      ...province,
    };

    let overlap = null;
    if (opts.checkOverlap !== false && !opts.allowOverlap) {
      if (typeof window !== 'undefined' && window.__SITIAN_PERF__) { try { performance.mark('land:ov:0'); } catch (e) {} }
      try {
        overlap = measureProvinceOverlap(newProv, baseMap.terrain || [], {
          ratio: opts.overlapShare,
          skipId: newProv.id,
        });
      } catch (e) {
        overlap = null;              // 度量失败绝不能挡住建省（宁可不判也不误拒）
      }
      if (typeof window !== 'undefined' && window.__SITIAN_PERF__) {
        try {
          performance.mark('land:ov:1');
          performance.measure('重叠度量', 'land:ov:0', 'land:ov:1');
          const list = performance.getEntriesByName('重叠度量');
          (window.__LAND_PERF__ || (window.__LAND_PERF__ = [])).unshift({ label: '重叠度量', ms: +(list[list.length - 1].duration).toFixed(1) });
        } catch (e) {}
      }
      if (overlap && overlap.blocked) {
        return {
          success: false, rejected: 'overlap', overlap,
          ratio: overlap.ratio, offenders: overlap.offenders,
          message: describeOverlap(overlap),
        };
      }
    }

    const _perf = typeof window !== 'undefined' && window.__SITIAN_PERF__;
    if (_perf) { try { performance.mark('land:exec:0'); } catch (e) {} }
    execute({
      type: 'add-province',
      label: '绘制省份',
      undo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            terrain: baseMaps.value[baseMapKey].terrain.filter(p => p.id !== newProv.id),
          },
        };
      },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            terrain: [...baseMaps.value[baseMapKey].terrain, newProv],
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    if (_perf) {
      try {
        performance.mark('land:exec:1');
        performance.measure('execute', 'land:exec:0', 'land:exec:1');
        const l = performance.getEntriesByName('execute');
        (window.__LAND_PERF__ || (window.__LAND_PERF__ = [])).unshift({ label: 'execute', ms: +(l[l.length - 1].duration).toFixed(1) });
        performance.mark('land:save:0');
      } catch (e) {}
    }

    saveScenarios();
    if (_perf) {
      try {
        performance.mark('land:save:1');
        performance.measure('saveScenarios(同步段)', 'land:save:0', 'land:save:1');
        const l = performance.getEntriesByName('saveScenarios(同步段)');
        (window.__LAND_PERF__ || (window.__LAND_PERF__ = [])).unshift({ label: 'saveScenarios(同步段)', ms: +(l[l.length - 1].duration).toFixed(1) });
      } catch (e) {}
    }
    return { success: true, id: newProv.id, overlap: overlap && overlap.total ? overlap : null };
  }

  function updateBaseProvince(baseMapKey, provinceId, updates) {
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap) return;
    
    const oldProv = baseMap.terrain.find(p => p.id === provinceId);
    if (!oldProv) return;
    
    execute({
      type: 'update-province',
      label: '编辑省份',
      undo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            terrain: baseMaps.value[baseMapKey].terrain.map(p =>
              p.id === provinceId ? oldProv : p
            ),
          },
        };
      },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            terrain: baseMaps.value[baseMapKey].terrain.map(p =>
              p.id === provinceId ? { ...p, ...updates } : p
            ),
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    
    saveScenarios();
  }

  function removeBaseProvince(baseMapKey, provinceId) {
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap) return;
    
    const oldProv = baseMap.terrain.find(p => p.id === provinceId);
    if (!oldProv) return;

    // 🔴 级联（2026-10-01，2026-10-05 随月日精度改名）：`scenarios[*].ownership` 的**键就是省份 id**
    //    （不是节点 id —— 见 `idRefDicts()` 的注释），`changeEvents` 同理。删省不摘这两个键 =
    //    留下指向不存在省份的孤儿键：画布上看不见（渲染按 `terrain` 遍历），却仍参与 `groupMap`
    //    分组、`summarizeLineages` 的省列表与谱系继承的重叠度计算 → 观感是“势力继承
    //    关系莫名断裂/粘连”。与 R7“删节点清孤儿数据”同一条纪律：**级联必须同一条 undo**。
    const cascadeBefore = {};
    for (const [scId, sc] of Object.entries(scenarios.value || {})) {
      if (!sc || sc.ownerKey !== baseMapKey) continue;
      const own = sc.ownership || {};
      const ev = sc.changeEvents || {};
      const hasOwner = Object.prototype.hasOwnProperty.call(own, provinceId);
      const hasEV = Object.prototype.hasOwnProperty.call(ev, provinceId);
      const hasInitial = !!(sc.initialOwnership && Object.prototype.hasOwnProperty.call(sc.initialOwnership, provinceId));
      if (hasOwner || hasEV || hasInitial) {
        cascadeBefore[scId] = {
          hasOwner, owner: own[provinceId],
          hasEV,
          events: hasEV ? JSON.parse(JSON.stringify(ev[provinceId])) : undefined,
          hasInitial, initialOwner: hasInitial ? sc.initialOwnership[provinceId] : undefined,
          ledger: sc.ledger || null,
        };
      }
    }
    const applyCascade = (mode) => {
      const ids = Object.keys(cascadeBefore);
      if (!ids.length) return;
      const next = { ...scenarios.value };
      for (const scId of ids) {
        const sc = next[scId];
        if (!sc) continue;
        const rec = cascadeBefore[scId];
        if (mode === 'remove') {
          // 账本/基线也跟着摘（只删 ownership/changeEvents 会让投影里这个省永不消失）
          const remapped = remapScenarioOwnership(sc, { provinceRemove: [provinceId] });
          const nextSc = { ...sc, ownership: remapped.ownership || {}, changeEvents: remapped.changeEvents || {} };
          if (remapped.initialOwnership === undefined) delete nextSc.initialOwnership;
          else nextSc.initialOwnership = remapped.initialOwnership;
          if (remapped.ledger === undefined) delete nextSc.ledger;
          else nextSc.ledger = remapped.ledger;
          next[scId] = nextSc;
          continue;
        }
        const ownership = { ...(sc.ownership || {}) };
        const changeEvents = { ...(sc.changeEvents || {}) };
        if (rec.hasOwner) ownership[provinceId] = rec.owner;
        if (rec.hasEV) changeEvents[provinceId] = rec.events;
        const nextSc = { ...sc, ownership, changeEvents };
        if (rec.hasInitial) nextSc.initialOwnership = { ...(sc.initialOwnership || {}), [provinceId]: rec.initialOwner };
        if (rec.ledger === null) delete nextSc.ledger;
        else if (rec.ledger !== undefined) nextSc.ledger = rec.ledger;
        next[scId] = nextSc;
      }
      scenarios.value = next;
    };

    // 删除时的**序号**：撤销要放回原位（不是追加到表尾）。
    //   🔴 为什么必须原位：归属标签网格的序号 = terrain 下标 + 1。网格的重编号/回灌按序号对齐，
    //   把省份挪到表尾会让“回灌的标签”指向别的省份（几何集合虽相同，语义全错）。
    //   顺带也让 `terrain` 顺序在 undo 后与删除前逐项一致。
    const idx = (baseMap.terrain || []).findIndex(p => p.id === provinceId);
    const removeTerrain = (terrain) => ({
      ...baseMaps.value,
      [baseMapKey]: {
        ...baseMaps.value[baseMapKey],
        terrain,
        updatedAt: new Date().toISOString(),
      },
    });
    const insertAt = (terrain, prov, at) => {
      const next = terrain.slice();
      next.splice(at < 0 ? next.length : at, 0, prov);
      return next;
    };
    // 网格：删除后**就地重编号**（省掉整表重新栅格化）；撤销时把整表快照灌回去。
    //   不 execute —— 这一步必须和上面的 terrain/级联同属**一条** undo（test_77 f2）。
    const gridOps = provinceGridOps || {};
    let gridSnapshot = null;

    execute({
      type: 'remove-province',
      label: '删除省份',
      undo: () => {
        const cur = baseMaps.value[baseMapKey];
        if (!cur) return;
        baseMaps.value = removeTerrain(insertAt(cur.terrain || [], oldProv, idx));
        applyCascade('restore');
        if (gridSnapshot && typeof gridOps.restore === 'function') {
          try { gridOps.restore(baseMapKey, gridSnapshot); } catch (e) { /* 网格是派生数据：失败只影响性能，不阻断撤销 */ }
        }
      },
      redo: () => {
        const cur = baseMaps.value[baseMapKey];
        if (!cur) return;
        // ① **先**按旧 terrain 校验并重编号网格（签名此刻仍相符），② 再换 terrain，
        //    ③ 最后盖上与新 terrain 相符的签名 —— 顺序错了就会判成 stale（白作废一次网格）。
        if (typeof gridOps.shiftForDelete === 'function') {
          try {
            const g = gridOps.shiftForDelete(baseMapKey, idx);
            gridSnapshot = (g && g.snapshot) ? g.snapshot : null;
          } catch (e) { gridSnapshot = null; }
        }
        baseMaps.value = removeTerrain((cur.terrain || []).filter(p => p.id !== provinceId));
        applyCascade('remove');
        if (gridSnapshot && typeof gridOps.stamp === 'function') {
          try { gridOps.stamp(baseMapKey); } catch (e) { /* 网格是派生数据：失败只影响性能 */ }
        }
      },
    });

    saveScenarios();
    return {
      success: true,
      cascadedScenarios: Object.keys(cascadeBefore).length,
      gridShifted: !!gridSnapshot,
    };
  }

  function splitBaseProvince(baseMapKey, originalId, poly1, poly2) {
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap) return;
    
    const original = baseMap.terrain.find(p => p.id === originalId);
    if (!original) return;
    
    const newProv1 = { ...original, id: poly1.id || `prov_${Date.now()}_a`, name: poly1.name || original.name + ' A', points: poly1.points || poly1.d, area: poly1.area };
    const newProv2 = { ...original, id: poly2.id || `prov_${Date.now()}_b`, name: poly2.name || original.name + ' B', points: poly2.points || poly2.d, area: poly2.area };
    
    execute({
      type: 'split-province',
      label: '拆分省份',
      undo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            terrain: baseMaps.value[baseMapKey].terrain
              .filter(p => p.id !== newProv1.id && p.id !== newProv2.id)
              .concat([original]),
          },
        };
      },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            terrain: baseMaps.value[baseMapKey].terrain
              .filter(p => p.id !== originalId)
              .concat([newProv1, newProv2]),
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    
    saveScenarios();
  }

  function mergeBaseProvinces(baseMapKey, provinceIds, mergedProvince) {
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap) return;
    
    const oldProvinces = baseMap.terrain.filter(p => provinceIds.includes(p.id));
    if (oldProvinces.length === 0) return;
    
    const merged = {
      id: mergedProvince.id || `prov_${Date.now()}`,
      name: mergedProvince.name || 'Merged Province',
      type: 'polygon',
      points: mergedProvince.points || mergedProvince.d || [],
      biome: mergedProvince.biome || 'temperate',
      culture: mergedProvince.culture || '未分类',
      coast: mergedProvince.coast ?? true,
      area: mergedProvince.area || 0,
    };
    
    execute({
      type: 'merge-provinces',
      label: '合并省份',
      undo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            terrain: baseMaps.value[baseMapKey].terrain
              .filter(p => p.id !== merged.id)
              .concat(oldProvinces),
          },
        };
      },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            terrain: baseMaps.value[baseMapKey].terrain
              .filter(p => !provinceIds.includes(p.id))
              .concat([merged]),
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    
    saveScenarios();
  }

  function addBaseReferenceImage(baseMapKey, refImage) {
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap) return;
    
    const newRef = {
      id: refImage.id || `ref_${Date.now()}`,
      name: refImage.name || 'Reference',
      dataUrl: refImage.dataUrl || '',
      opacity: refImage.opacity ?? 0.5,
      locked: refImage.locked ?? false,
      offsetX: refImage.offsetX ?? 0,
      offsetY: refImage.offsetY ?? 0,
      scale: refImage.scale ?? 1,
      rotation: refImage.rotation ?? 0,
      flipH: refImage.flipH ?? false,
      width: refImage.width || 0,
      height: refImage.height || 0,
      ppm: refImage.ppm || 0,
      calibrated: refImage.calibrated ?? false,
    };
    
    execute({
      type: 'add-refimage',
      label: '添加参考图',
      undo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            referenceImages: baseMaps.value[baseMapKey].referenceImages.filter(r => r.id !== newRef.id),
          },
        };
      },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            referenceImages: [...(baseMaps.value[baseMapKey].referenceImages || []), newRef],
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    
    saveScenarios();
  }

  function updateBaseReferenceImage(baseMapKey, refId, updates) {
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap) return;
    
    const oldRef = (baseMap.referenceImages || []).find(r => r.id === refId);
    if (!oldRef) return;
    
    execute({
      type: 'update-refimage',
      label: '编辑参考图',
      undo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            referenceImages: baseMaps.value[baseMapKey].referenceImages.map(r =>
              r.id === refId ? oldRef : r
            ),
          },
        };
      },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            referenceImages: baseMaps.value[baseMapKey].referenceImages.map(r =>
              r.id === refId ? { ...r, ...updates } : r
            ),
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    
    saveScenarios();
  }

  function removeBaseReferenceImage(baseMapKey, refId) {
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap) return;
    
    const oldRef = (baseMap.referenceImages || []).find(r => r.id === refId);
    if (!oldRef) return;
    
    execute({
      type: 'remove-refimage',
      label: '删除参考图',
      undo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            referenceImages: [...(baseMaps.value[baseMapKey].referenceImages || []), oldRef],
          },
        };
      },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMaps.value[baseMapKey],
            referenceImages: (baseMaps.value[baseMapKey].referenceImages || []).filter(r => r.id !== refId),
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    
    saveScenarios();
  }

  // ============================================================
  // Scenarios CRUD
  // ============================================================
  
  function createScenario(scenarioId, scenario) {
    const now = new Date().toISOString();
    const newScenario = {
      id: scenarioId,
      ownerKey: scenario.ownerKey,
      name: scenario.name || 'New Scenario',
      era: scenario.era || { roman: '', label: '', startYear: '', endYear: '' },
      order: scenario.order || Object.keys(scenarios.value).length + 1,
      // 剧本集（2026-10-25）：缺省 = 默认组（旧调用点一行不改）
      group: scenarioGroupIdOf(scenario),
      description: scenario.description || '',
      // hook = 卡片墙的钩子文案（1-2 句，ScenarioPicker 卡片上两行截断显示）。
      // 与 description 分工：description 是长注记（编辑器属性区），hook 是给"选剧本"那一屏看的。
      hook: scenario.hook || '',
      sourceNote: scenario.sourceNote || '',
      polities: scenario.polities || [],
      ownership: scenario.ownership || {},
      labels: scenario.labels || [],
      markers: scenario.markers || [],
      createdAt: now,
      updatedAt: now,
      ...scenario,
    };
    
    execute({
      type: 'create-scenario',
      label: '创建剧本',
      undo: () => {
        const { [scenarioId]: _, ...rest } = scenarios.value;
        scenarios.value = rest;
      },
      redo: () => {
        scenarios.value = { ...scenarios.value, [scenarioId]: newScenario };
      },
    });
    
    saveScenarios();
  }

  function updateScenario(scenarioId, updates) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return;
    
    const gate = execute({
      type: 'update-scenario',
      label: '编辑剧本',
      undo: () => {
        scenarios.value = { ...scenarios.value, [scenarioId]: scenario };
      },
      redo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: { ...scenario, ...updates, updatedAt: new Date().toISOString() },
        };
      },
    });
    
    saveScenarios();
    return gate;
  }

  /**
   * 剧本绑定一篇笔记（**一条 undo**，B1 2026-11-05）。
   *
   * 为什么单开一个写口而不是走 `updateScenario(updates)`：那个是**无白名单**的整体覆盖，
   * 谁拿到都能顺手续写任意字段。绑定只该改 `notePath` 一个键 —— 空串 = 解绑（键一起摘掉，
   * 不留空指针），非字符串整条拒绝。与标记侧的 `updateScenarioMarker` 同一口径。
   *
   * @param {string} scenarioId
   * @param {string|null} notePath 库内相对路径（`null` / `''` = 解绑）
   * @returns {{ok:true, notePath:string, unchanged?:true} | {ok:false, reason:string}}
   */
  function setScenarioNotePath(scenarioId, notePath) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario' };
    if (notePath !== null && notePath !== undefined && typeof notePath !== 'string') {
      return { ok: false, reason: 'bad-note-path' };
    }
    const p = normalizeNotePath(notePath);
    const before = normalizeNotePath(scenario.notePath || '');
    if (before === p) return { ok: true, notePath: p, unchanged: true };
    const put = (val) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const next = { ...cur };
      if (val) next.notePath = val; else delete next.notePath;
      next.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: next };
    };
    execute({
      type: 'set-scenario-note',
      label: p ? '绑定剧本笔记' : '解绑剧本笔记',
      undo: () => put(before),
      redo: () => put(p),
    });
    // 与事件表同一条防抖（撤销也落盘；8MB 项目一次同步导出 100ms+，不值得为绑一篇笔记卡一下）
    scheduleAutoSaveScenarios();
    return { ok: true, notePath: p };
  }

  function removeScenario(scenarioId) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return;
    
    execute({
      type: 'remove-scenario',
      label: '删除剧本',
      undo: () => {
        scenarios.value = { ...scenarios.value, [scenarioId]: scenario };
      },
      redo: () => {
        const { [scenarioId]: _, ...rest } = scenarios.value;
        scenarios.value = rest;
      },
    });
    
    saveScenarios();
  }

  function inheritScenario(newScenarioId, baseScenarioId, overrides = {}) {
    const base = scenarios.value[baseScenarioId];
    const now = new Date().toISOString();

    // ⚠️ 刻意**不**继承 `changeEvents`（2026-10-02 定，2026-10-05 随月日精度维持原行为）：
    //    易主日期的语义是“该省在**本剧本年代区间内**哪一天换的主”。继承来的日期一律落在
    //    **上一个**剧本的区间里，对新剧本而言按定义就是越界数据
    //    （`utils/scenarioSlices.js#changeDateStats` 会把它标出来）。
    //    与其造一批越界日期，不如让新剧本走自动推算，由用户在“势力谱系管理 → 易主日期”里录真值。
    const newScenario = {
      id: newScenarioId,
      ownerKey: base?.ownerKey || overrides.ownerKey,
      name: overrides.name || 'New Era',
      era: overrides.era || { roman: '', label: '', startYear: '', endYear: '' },
      order: (base?.order || 0) + 1,
      description: overrides.description || '',
      sourceNote: overrides.sourceNote || '',
      polities: overrides.polities || JSON.parse(JSON.stringify(base?.polities || [])),
      ownership: JSON.parse(JSON.stringify(base?.ownership || {})),
      labels: JSON.parse(JSON.stringify(base?.labels || [])),
      markers: JSON.parse(JSON.stringify(base?.markers || [])),
      // 2026-12-19（用户：基于上个剧本的节点拷贝做下一个时间节点）：外交/好感账本也随“继承上一时代”
      // 整份深拷贝（绝对年份照旧；上一代到期的事件自然失效）。changeEvents 仍不继承（日期落在上一代
      // 区间，见上一条注释）。polities 也改成深拷贝 —— 旧实现与上一剧本共用同一数组引用。
      ...(Array.isArray(base?.timelineEvents) && base.timelineEvents.length
        ? { timelineEvents: JSON.parse(JSON.stringify(base.timelineEvents)) }
        : {}),
      ...(Array.isArray(base?.rebelTypes) && base.rebelTypes.length
        ? { rebelTypes: JSON.parse(JSON.stringify(base.rebelTypes)) }
        : {}),
      createdAt: now,
      updatedAt: now,
      ...overrides,
      // 放**最后**：overrides.group 显式给了就用它，否则继承 base 的组
      // （放在 spread 之前会被 `group: undefined` 顶掉，于是继承出来的剧本全落默认组）
      group: scenarioGroupIdOf({ group: overrides.group || base?.group }),
    };
    
    execute({
      type: 'inherit-scenario',
      label: '继承剧本',
      undo: () => {
        const { [newScenarioId]: _, ...rest } = scenarios.value;
        scenarios.value = rest;
      },
      redo: () => {
        scenarios.value = { ...scenarios.value, [newScenarioId]: newScenario };
      },
    });
    
    saveScenarios();
  }

  // ============================================================
  // 剧本集（2026-10-25）—— 一组 = 一条独立时间线
  // ============================================================
  //
  // 语义：`scenario.group` 决定它属于哪一条时间线；左栏 / 时间轴 / 播放 /
  // 切片导出的“全部剧本”都只取**当前组**。组本身只存 名字 + 顺序，不承载剧本内容。
  // “默认”是虚拟组（不在 `scenarioGroups` 里）—— 旧项目打开即默认组，零迁移。

  /** 新建剧本集（返回新组；调用方据此切过去） */
  function addScenarioGroup({ name, id } = {}) {
    const gid = id || nextScenarioGroupId(scenarioGroups.value);
    const row = {
      id: gid,
      name: String(name || '').trim() || `剧本集 ${scenarioGroups.value.length + 1}`,
      order: scenarioGroups.value.length + 1,
    };
    const prev = scenarioGroups.value;
    const next = sanitizeScenarioGroups([...prev, row]);
    // 只读态由 execute 的写闸门统一拒绝；这里把拒绝原样回报（调用方据此不切换当前组）
    const gate = execute({
      type: 'add-scenario-group',
      label: '新建剧本集',
      undo: () => { scenarioGroups.value = prev; },
      redo: () => { scenarioGroups.value = next; },
    });
    if (gate && gate.ok === false) return { success: false, error: gate.error };
    saveScenarios();
    return { success: true, group: row };
  }

  function renameScenarioGroup(groupId, name) {
    const id = String(groupId || '');
    if (!id || id === DEFAULT_SCENARIO_GROUP) return { success: false, error: '默认剧本集不能改名' };
    const prev = scenarioGroups.value;
    const hit = (prev || []).find(g => g.id === id);
    if (!hit) return { success: false, error: '剧本集不存在' };
    const nextName = String(name || '').trim();
    if (!nextName) return { success: false, error: '名称不能为空' };
    const next = prev.map(g => (g.id === id ? { ...g, name: nextName } : g));
    const gate = execute({
      type: 'rename-scenario-group',
      label: '重命名剧本集',
      undo: () => { scenarioGroups.value = prev; },
      redo: () => { scenarioGroups.value = next; },
    });
    if (gate && gate.ok === false) return { success: false, error: gate.error };
    saveScenarios();
    return { success: true };
  }

  /**
   * 删除剧本集：**不删剧本**，组内剧本全部退回默认组（一条 undo）。
   * 这是“删文件夹”而不是“删内容”—— 剧本是真数据，删组只是取消分类。
   */
  function removeScenarioGroup(groupId) {
    const id = String(groupId || '');
    if (!id || id === DEFAULT_SCENARIO_GROUP) return { success: false, error: '默认剧本集不能删除' };
    const hit = (scenarioGroups.value || []).find(g => g.id === id);
    if (!hit) return { success: false, error: '剧本集不存在' };
    const prevGroups = scenarioGroups.value;
    const prevScenarios = scenarios.value;
    const affected = Object.keys(prevScenarios || {}).filter((k) => scenarioGroupIdOf(prevScenarios[k]) === id);
    const nextGroups = prevGroups.filter(g => g.id !== id);
    const nextScenarios = { ...prevScenarios };
    for (const k of affected) nextScenarios[k] = { ...nextScenarios[k], group: DEFAULT_SCENARIO_GROUP };
    const gate = execute({
      type: 'remove-scenario-group',
      label: '删除剧本集',
      undo: () => { scenarioGroups.value = prevGroups; scenarios.value = prevScenarios; },
      redo: () => { scenarioGroups.value = nextGroups; scenarios.value = nextScenarios; },
    });
    if (gate && gate.ok === false) return { success: false, error: gate.error };
    saveScenarios();
    return { success: true, moved: affected.length };
  }

  /** 把一条剧本移进某组（组不存在 / 与当前相同 → 不动） */
  function setScenarioGroup(scenarioId, groupId) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, error: '剧本不存在' };
    const gid = scenarioGroupIdOf({ group: groupId });
    if (gid !== DEFAULT_SCENARIO_GROUP && !(scenarioGroups.value || []).some(g => g.id === gid)) {
      return { success: false, error: '剧本集不存在' };
    }
    if (scenarioGroupIdOf(scenario) === gid) return { success: true, unchanged: true };
    const gate = updateScenario(scenarioId, { group: gid });
    if (gate && gate.ok === false) return { success: false, error: gate.error };
    return { success: true };
  }

  /** 把一批剧本移进某组（一条 undo；批量整理用） */
  function setScenariosGroup(scenarioIds, groupId) {
    const ids = Array.isArray(scenarioIds) ? scenarioIds.filter(id => scenarios.value[id]) : [];
    if (!ids.length) return { success: false, error: '没有要移动的剧本' };
    const gid = scenarioGroupIdOf({ group: groupId });
    if (gid !== DEFAULT_SCENARIO_GROUP && !(scenarioGroups.value || []).some(g => g.id === gid)) {
      return { success: false, error: '剧本集不存在' };
    }
    const prev = scenarios.value;
    const next = { ...prev };
    for (const id of ids) next[id] = { ...next[id], group: gid, updatedAt: new Date().toISOString() };
    const gate = execute({
      type: 'set-scenarios-group',
      label: '移动剧本集',
      undo: () => { scenarios.value = prev; },
      redo: () => { scenarios.value = next; },
    });
    if (gate && gate.ok === false) return { success: false, error: gate.error };
    saveScenarios();
    return { success: true, moved: ids.length };
  }

  /** 当前底图下、某组里的剧本（UI 唯一取数口；过滤实现仍在纯函数层） */
  function getScenariosForGroup(ownerKey, groupId) {
    return filterScenariosByGroup(getScenariosByOwner(ownerKey), groupId);
  }
  //
  // 数据形状（现行）：
  //   `scenario.ownership[pid]`   = 该省在本剧本快照里的归属（= 本剧本**结束**时的状态）
  //   `scenario.changeEvents[pid]`= [{ y, m, d, owner }, …]（**按日期升序**，同省同年可多条）
  // m/d 为 null 语义 = 该年 1 月 1 日。旧键 `changeYears` 由 `normalizeScenarioDates` 迁移。

  /**
   * 该省在本剧本内的易主事件（升序副本）。**没有**时返回空数组（不写空键）。
   * 所有写入口都走它 —— “读一份、改、写回”三处各写一遍 = 迟早有一处忘排序。
   */
  function eventsOf(scenario, provinceId) {
    const raw = scenario?.changeEvents?.[provinceId];
    return Array.isArray(raw) ? raw.map(e => {
      const note = (e && typeof e.note === 'string') ? e.note.trim() : '';
      return { y: e.y, m: e.m ?? null, d: e.d ?? null, owner: e.owner ?? null, ...(note ? { note } : {}) };
    }) : [];
  }

  /** 把事件列表塞回剧本（空数组 = 删键，不留空壳） */
  function putEvents(changeEvents, provinceId, list) {
    if (Array.isArray(list) && list.length) changeEvents[provinceId] = list;
    else delete changeEvents[provinceId];
  }

  /** 在某省的易主列表里按**日期**定位（月日精度：同日即同一条） */
  function findEventIndex(list, date) {
    const k = dateKey(date);
    return list.findIndex(e => dateKey(e) === k);
  }

  /** 当前剧本的年代区间（数字）；缺失/非法时返回 null（调用方据此跳过校验，宁可少判不误拒） */
  function eraRangeOf(scenario) {
    const a = Number(scenario?.era?.startYear);
    const b = Number(scenario?.era?.endYear);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return { start: a, end: b };
  }

  /** 日期合法性（校验实现单源在 scenarioSlices；区间取自剧本自身） */
  function checkDateInEra(scenario, date) {
    const r = eraRangeOf(scenario);
    if (!r) return { ok: true };                       // 区间缺失 → 不拦（宁可不判也不误拒）
    return validateChangeDateInRange(date, r.start, r.end);
  }

  // ============================================================
  // 归属写口（第 4 件第二刀，2026-10-24）—— **唯一落库口** + 渐进反转
  // ============================================================
  //
  // 口径（digest §3-①）：`scenario.ledger` 的事件流是**真源**，
  // `ownership` / `changeEvents` / `initialOwnership` 是**投影缓存**（`toV2Projection` 现算）。
  // 三个写口（油漆桶 / 属性面板 `setOwnership`、清归属 `clearOwnership`、笔刷与批量条
  // `batchSetOwnership`）全部走 `ownershipCommand()` —— 归属写入只有这一份实现。
  //
  // ⚠️ **反转是渐进的**（本刀的实现取舍，不是半途而废）：
  //   · 账本能解释缓存（`project(base) === 缓存`）→ 编辑后缓存**全部由投影重算**（真源反转）；
  //   · 解释不了 → 退回"手算缓存 + 投影对拍上了才带账本"（与第一刀逐字段一致）。
  //     为什么解释不了：① 改省界 / 合并 / 批量铺底会把归属**迁移到新省 id** 却不写账本
  //     （`provinceEditing.buildOwnershipAfter`，本刀不接线）；② 无日期的编辑只写缓存。
  //     这时若硬拿投影覆盖缓存，就会**悄悄丢掉**那些写口的编辑 —— 宁可这一笔不入账。
  //
  // 撤销（第 4 件第二刀）：一条归属编辑 = 一条 undo，但**数据栈是账本** ——
  //   undo = `removeGroup(groupId)`（整笔摘下）→ 缓存按投影重算；redo = `insertGroup` 插回原位。
  //   几何 / 河流 / 道路仍走 `store/undo.js` 的快照栈。两种条目共用**一条操作时序**
  //   （digest 的"按最后一次操作属于哪个栈分派"，落码时是"每条历史条目自带所属栈"——
  //   两个独立栈指针无法还原交织顺序，见 CHASSIS_BASELINE §十八）。

  let _ownershipSeq = 0;
  /** 一次归属编辑的 groupId（调用方没给 strokeId 时；只求同会话内唯一，不用随机数） */
  function nextOwnershipGroupId() {
    _ownershipSeq += 1;
    return `own-${Date.now().toString(36)}-${_ownershipSeq}`;
  }

  /**
   * 账本基线：已有账本用现成的；没有就从 v2 缓存迁一份（同一剧本只做一次，之后账本常驻）。
   *
   * 🔴 **自愈**（第 4 件第二刀续，2026-10-24）：如果手里的账本**解释不了**当前缓存
   * （改省界/合并/铺底迁移了省 id、删势力/删省、易主日期面板、`.map` 导入……都可能），
   * 就按 v2 事实**重建**一本，而不是继续拿一份落后的账往下走 ——
   * 否则这个剧本会永远停在降级分支：不写假账，但**也再进不了账**。
   * 重建的代价是旧的 groupId 失效（历史里那些条目撤销时会退回缓存快照并 warn），换来的是"账继续长"。
   */
  function ownershipLedgerBase(scenario, scenarioId) {
    const cur = scenario.ledger;
    if (cur && Array.isArray(cur.events) && cur.events.length) {
      if (diffOwnership(projectOwnership(cur), scenario.ownership || {}).same) return cur;
      console.warn('[scenario] 账本解释不了缓存 —— 按 v2 事实重建账本（旧分组身份会失效）');
    }
    return fromV2Scenario(scenario, { epochId: scenario.id || scenarioId }).ledger;
  }

  /**
   * 归属编辑 → 一条 undo 命令（**唯一写口**）。
   *
   * @param {object} p
   * @param {string} p.scenarioId
   * @param {Array<{provinceId:string, toPolityId:string|null}>} p.changes 已确认"真有变动"的省
   * @param {object|number|null} [p.date] `{y,m,d}` / 裸年份；假值 = 无日期（只写缓存，不入账）
   * @param {string} [p.groupId] 这一笔的身份（笔刷传 strokeId）；缺省自动生成
   * @param {string} [p.provenance] 'brush' | 'ui'（缺省 ui）
   * @param {string} [p.label] 历史面板的文案
   * @returns {object|null} 交给 `execute()` 的命令；`null` = 剧本不在 / 没有真变动
   */
  function ownershipCommand({ scenarioId, changes, date: rawDate, groupId, provenance = 'ui', label }) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario || !Array.isArray(changes) || !changes.length) return null;

    const base = ownershipLedgerBase(scenario, scenarioId);
    const explained = diffOwnership(projectOwnership(base), scenario.ownership || {}).same;
    const date = normalizeDate(rawDate);
    const gid = String(groupId || nextOwnershipGroupId());
    const epochId = String(scenario.id || scenarioId);

    const beforeOwnership = { ...(scenario.ownership || {}) };
    const beforeChangeEvents = { ...(scenario.changeEvents || {}) };
    const beforeLedger = scenario.ledger || null;
    const hadInitial = !!scenario.initialOwnership;
    const beforeInitial = hadInitial ? { ...scenario.initialOwnership } : null;

    // ── 账本候选（**有日期才写**：账本是"按日回放"的事实源，编不出日期就不写）──
    let ledgerNext = null;
    if (date) {
      const day = dayOfDate({ y: date.y, m: date.m, d: date.d }, base.calendar);
      const ids = new Set(base.events.map((e) => e && e.id).filter(Boolean));
      const events = [];
      for (const c of changes) {
        // ⚠️ 必须逐条把新 id 记进 `ids`：`makeEventId` 是按"已用集合大小"递增的，
        //    一次性 map 会让这一笔的每个省拿到**同一个 id**（形状不报错、审计时才露馅）。
        // 2026-12-27：同日重涂归属时保留原事件的原因/叙述（note），不让一次日期修正抹掉它。
        const oldList = Array.isArray(beforeChangeEvents[c.provinceId]) ? beforeChangeEvents[c.provinceId] : [];
        const oldAt = findEventIndex(oldList, date);
        const oldNote = oldAt >= 0 && oldList[oldAt] && typeof oldList[oldAt].note === 'string'
          ? oldList[oldAt].note.trim() : '';
        const ev = makeOwnerChanged({
          worldId: base.worldId,
          epochId,
          day,
          date: { y: date.y, m: date.m, d: date.d },
          provinceId: c.provinceId,
          fromPolityId: beforeOwnership[c.provinceId] === undefined ? null : beforeOwnership[c.provinceId],
          toPolityId: c.toPolityId === undefined ? null : c.toPolityId,
          groupId: gid,
          provenance,
          calendar: base.calendar,
          existingIds: ids,
          ...(oldNote ? { note: oldNote } : {}),
        });
        ids.add(ev.id);
        events.push(ev);
      }
      ledgerNext = { ...base, events: base.events.concat(events) };
    }

    // ── 缓存：降级模式手算；账本模式由投影重算（下面 writeLedger）──
    const nextOwnership = { ...beforeOwnership };
    const nextChangeEvents = { ...beforeChangeEvents };
    for (const c of changes) {
      const pid = c.provinceId;
      const cleared = (c.toPolityId === null || c.toPolityId === undefined);
      if (cleared) delete nextOwnership[pid];
      else nextOwnership[pid] = c.toPolityId;
      if (date) {
        const list = Array.isArray(nextChangeEvents[pid]) ? nextChangeEvents[pid].map((e) => ({ ...e })) : [];
        const at = findEventIndex(list, date);
        const oldNote = at >= 0 && list[at] && typeof list[at].note === 'string' ? list[at].note.trim() : '';
        const rec = { y: date.y, m: date.m, d: date.d, owner: cleared ? null : c.toPolityId, ...(oldNote ? { note: oldNote } : {}) };
        if (at >= 0) list[at] = rec; else list.push(rec);
        list.sort(cmpDate);
        putEvents(nextChangeEvents, pid, list);
      } else if (cleared) {
        delete nextChangeEvents[pid];
      }
    }

    const ledgerMode = !!(explained && ledgerNext);
    // 降级模式：投影与手算缓存一致才把账本带上（一致 = 账本没有少算这一笔）
    let ledgerForCache = beforeLedger;
    if (!ledgerMode) {
      ledgerForCache = (ledgerNext && diffOwnership(projectOwnership(ledgerNext), nextOwnership).same)
        ? ledgerNext : beforeLedger;
      if (ledgerNext && ledgerForCache === beforeLedger) {
        console.warn('[scenario] 账本投影与缓存不一致 —— 这一笔只写缓存、不入账');
      }
    }

    /** 账本模式：账本换新 + 缓存按投影重算（**写入的唯一点**，undo/redo 都走它） */
    const writeLedger = (ledger, touch) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const cache = toV2Projection(ledger);
      const next = { ...cur, ledger, ownership: cache.ownership, changeEvents: cache.changeEvents };
      // 撤销回到"当时还没有账本"的状态：只剩基线时**把账本键也摘掉**，
      // 否则撤销后内存里多出一本空账（语义一样，但"撤销 = 逐字段回到原样"这条纪律要守住）。
      if (beforeLedger === null && !ledger.events.some((e) => e && e.type !== 'epoch.baseline')) {
        delete next.ledger;
      }
      // 🔴 新剧本（v1 形状）**不主动长出** `initialOwnership`：装载口的账本派生规则
      //    （`normalizeLedgerDict`）一见到它就会用"基线 + 事件"覆盖 ownership，
      //    那会把无日期的缓存编辑当成漂移悄悄盖掉。已有 v2 的剧本照旧维护它。
      if (hadInitial) next.initialOwnership = cache.initialOwnership;
      if (touch) next.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: next };
      scheduleAutoSaveScenarios();   // 撤销/重做也要落盘（`execute` 的 undo 本身不落盘）
    };
    /** 降级模式：缓存快照（与第一刀前逐字段一致；`null` = 删掉该键） */
    const writeCache = (ownership, changeEvents, ledger, initial, touch) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const next = { ...cur, ownership, changeEvents };
      if (ledger === null) delete next.ledger;
      else if (ledger !== undefined) next.ledger = ledger;
      if (initial === null) delete next.initialOwnership;
      else if (initial !== undefined) next.initialOwnership = initial;
      if (touch) next.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: next };
      scheduleAutoSaveScenarios();
    };

    let removed = null;        // 账本模式：摘下来的整组（redo 用它的位置）
    if (ledgerMode) {
      return {
        type: 'ownership',
        stack: 'ledger',
        label: label || '指派势力',
        undo: () => {
          const cur = scenarios.value[scenarioId];
          const r = removeGroup(cur && cur.ledger, gid);
          removed = r.removed;
          if (r.removed) {
            writeLedger(r.ledger, false);
          } else {
            // 账本已被外部重建（重载/迁移）—— 组身份不在了，退回缓存快照（不静默）
            console.warn('[scenario] 撤销时找不到账本组，退回缓存快照：', gid);
            writeCache(beforeOwnership, beforeChangeEvents, beforeLedger, beforeInitial, false);
          }
        },
        redo: () => {
          if (!removed) { writeLedger(ledgerNext, true); return; }
          const cur = scenarios.value[scenarioId];
          const curLedger = (cur && cur.ledger && Array.isArray(cur.ledger.events)) ? cur.ledger : null;
          // 撤销时把整本账摘掉了（"当时还没有账本"）→ 重做直接用准备好的那一份，
          // 不能拿空账再插一遍（那会把这一组事件复制成两份）。
          if (!curLedger) { writeLedger(ledgerNext, true); return; }
          writeLedger(insertGroup(curLedger, removed), true);
        },
      };
    }
    return {
      type: 'ownership',
      stack: 'snapshot',       // 没入账（无日期 / 账本解释不了）→ 仍走缓存快照
      label: label || '指派势力',
      undo: () => writeCache(beforeOwnership, beforeChangeEvents, beforeLedger, beforeInitial, false),
      redo: () => writeCache(nextOwnership, nextChangeEvents, ledgerForCache, beforeInitial, true),
    };
  }

  /**
   * 指派势力。可选 `changeDate`（`{y,m,d}` 或裸年份）：把“易主日期”一并记为显式值 ——
   * 这是日期最自然的录入路径：把游标拖到某日再上色 = 该日易主。
   *
   * 语义（月日精度后明确下来）：
   *   · 该日**已有**事件 → 只更新它的 owner（同一时刻不会有两个主人）；
   *   · 没有 → 追加一条（同省同年多次易主因此天然成立）。
   */
  /**
   * 易主日期（v2 事件表）的**唯一落库口**：把“某省的显式事件整列表替换”落成账本事件。
   *
   * 为什么它也必须走账本（第 4 件第二刀续）：`changeEvents` 是**投影缓存**，
   * 面板只改缓存不改账本 → 下一次归属编辑按投影重算缓存时，**用户刚录的日期会被抹掉**。
   *
   * 口径：
   *   · 账本解释得了缓存 → 账本真源：先摘掉该省全部 `province.owner.changed`，再按新表追加；
   *     空列表 = 回到"只有基线"——同时把基线里这一省改成**当前归属**（v2 的语义正是
   *     "没有显式事件的省，本代开始时就是这个主人"，时间轴回落到按谱系推算）；
   *   · 解释不了 → 只写 v2 缓存（与以前逐字段一致），不写假账。
   * 撤销：整本账的**引用快照**（不是组撤 —— 这一刀改的是"这一省的历史整段"，不是追加一笔）。
   *
   * @param {object} p
   * @param {string} p.scenarioId
   * @param {Record<string, Array>} p.lists 省 id → 新事件列表（`[]` = 清掉显式事件）
   * @param {string} [p.label]
   * @returns {object|null} execute 的命令
   */
  function changeEventsCommand({ scenarioId, lists, label }) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario || !lists || !Object.keys(lists).length) return null;
    const base = ownershipLedgerBase(scenario, scenarioId);
    const explained = diffOwnership(projectOwnership(base), scenario.ownership || {}).same;
    const hadInitial = !!scenario.initialOwnership;
    const before = {
      changeEvents: { ...(scenario.changeEvents || {}) },
      ownership: { ...(scenario.ownership || {}) },
      initialOwnership: hadInitial ? { ...scenario.initialOwnership } : null,
      ledger: scenario.ledger || null,
    };
    const gid = nextOwnershipGroupId();

    // v2 缓存（降级模式 / 账本模式都由它兜底成回执里的"改了几条"）
    const nextChangeEvents = { ...before.changeEvents };
    for (const [pid, list] of Object.entries(lists)) {
      const cleaned = Array.isArray(list) ? list.map((e) => ({ ...e })) : [];
      if (cleaned.length) nextChangeEvents[pid] = cleaned;
      else delete nextChangeEvents[pid];
    }

    let ledgerNext = null;
    if (explained) {
      let L = base;
      for (const [pid, list] of Object.entries(lists)) {
        const cleaned = Array.isArray(list) ? list : [];
        L = replaceProvinceEvents(L, pid, cleaned, {
          groupId: gid, provenance: 'ui', calendar: base.calendar,
        }).ledger;
        if (!cleaned.length) {
          // 空表 = 这个省本代"没有显式易主"：基线记成当前归属（否则投影会掉回上一代的主人）
          L = setLedgerBaselineOwner(L, pid, before.ownership[pid] === undefined ? null : before.ownership[pid]);
        }
      }
      ledgerNext = L;
    }

    const write = (state, touch) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const next = { ...cur, changeEvents: state.changeEvents, ownership: state.ownership };
      if (state.initialOwnership === null) delete next.initialOwnership;
      else if (state.initialOwnership !== undefined) next.initialOwnership = state.initialOwnership;
      if (state.ledger === null) delete next.ledger;
      else if (state.ledger !== undefined) next.ledger = state.ledger;
      if (touch) next.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: next };
      scheduleAutoSaveScenarios();
    };

    if (ledgerNext) {
      const cache = toV2Projection(ledgerNext);
      const next = {
        changeEvents: cache.changeEvents,
        ownership: cache.ownership,
        initialOwnership: hadInitial ? cache.initialOwnership : null,
        ledger: ledgerNext,
      };
      return {
        type: 'set-change-events',
        stack: 'ledger',
        label: label || '设置易主日期',
        undo: () => write(before, false),
        redo: () => write(next, true),
      };
    }
    return {
      type: 'set-change-events',
      stack: 'snapshot',
      label: label || '设置易主日期',
      undo: () => write(before, false),
      redo: () => write({
        changeEvents: nextChangeEvents,
        ownership: before.ownership,
        initialOwnership: hadInitial ? before.initialOwnership : null,
        ledger: before.ledger,
      }, true),
    };
  }

  function setOwnership(scenarioId, provinceId, polityId, changeDate) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };

    // 🔴 越界日期**写不进库**（与面板内联提示同一份判定）：用户拖到剧本区间外再上色
    //    会造出一条必然 outOfRange 的显式事件 —— 切片对话框会把它当“数据该修”列出来。
    //    宁可这次不记日期（并回报原因），也不要写一条自己都知道是错的数据。
    const date = normalizeDate(changeDate);
    if (changeDate !== undefined && changeDate !== null && changeDate !== '' && !date) {
      return { success: false, reason: '日期无法识别（需要年份）' };
    }
    if (date) {
      const chk = checkDateInEra(scenario, date);
      if (!chk.ok) return { success: false, reason: chk.reason };
    }

    const oldOwner = scenario.ownership?.[provinceId] || null;
    const sameOwner = oldOwner === (polityId ?? null);
    // 真没变就不压栈（与 batchSetOwnership 的 alreadySame 同口径）—— 原来这里照样压一条空 undo
    if (sameOwner) {
      if (!date) return { success: true, noop: true, reason: 'no-change' };
      const at = findEventIndex(eventsOf(scenario, provinceId), date);
      if (at >= 0 && eventsOf(scenario, provinceId)[at].owner === (polityId ?? null)) {
        return { success: true, noop: true, reason: 'no-change' };
      }
    }

    const cmd = ownershipCommand({
      scenarioId,
      changes: [{ provinceId, toPolityId: polityId ?? null }],
      date,
      label: date ? '指派势力（含易主日期）' : '指派势力',
      provenance: 'ui',
    });
    if (!cmd) return { success: false, reason: 'no-change' };
    execute(cmd);

    // 2026-10-20：与 batchSetOwnership 同口径 —— 油漆桶单击不再同步导出整份画布载荷
    scheduleAutoSaveScenarios();
    return { success: true, ledger: cmd.stack === 'ledger' };
  }

  function clearOwnership(scenarioId, provinceId, changeDate) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return;

    const oldOwner = scenario.ownership?.[provinceId];
    if (!oldOwner) return;

    const date = normalizeDate(changeDate);
    const cmd = ownershipCommand({
      scenarioId,
      changes: [{ provinceId, toPolityId: null }],
      date,
      label: date ? '清除归属（含易主日期）' : '清除归属',
      provenance: 'ui',
    });
    if (!cmd) return;
    execute(cmd);

    // 2026-10-20：同 batchSetOwnership —— 清归属也不再同步导出整份画布载荷
    scheduleAutoSaveScenarios();
  }

  /**
   * 批量指派 / 批量清归属（**一条 undo**）—— 省份多选的落库口（2026-10-02 接活）。
   *
   * 此前这里是**零调用的死入口**，且有三处语义不完整（都已补齐，逐条都有回归断言）：
   *   ① `polityId` 为假值时旧实现写 `ownership[id] = null` —— **留键**。而 `clearOwnership` 是
   *      `delete` 真删键，`groupMap` / 谱系重叠度判的是“键在不在”，于是"清空"会留下
   *      一堆指向 `null` 的孤儿键（画布看不出、谱系统计却算进去）。现在统一成**真删键**，
   *      并连带清该省的 `changeEvents`（与 `clearOwnership` 同口径）。
   *   ② **海域必须跳过**：单省油漆桶在 UI 侧拒 sea（海不参与势力归属、不进时间轴/谱系），
   *      批量若照写就会出现“有些海莫名其妙有了归属”。跳过并回报数量。
   *   ③ 空 / 无改动时**不压栈**（旧实现照样 execute + save = 无操作噪音）。
   * 另加**回执**（`changed` / `cleared` / `skippedSea` / `skippedMissing`）供 UI 点名。
   *
   * @param {string} scenarioId
   * @param {string[]} provinceIds 省份 id 列表（自动去重；不存在的 id 计入 skippedMissing）
   * @param {string|null} polityId 假值 = 清归属（删键）
   * @param {object|number} [changeDate] `{y,m,d}`（或裸年份）才写显式易主日期
   * @returns {{success:boolean, changed?:number, cleared?:number, skippedSea?:number,
   *            skippedMissing?:number, noop?:boolean, affected?:number, reason?:string}}
   */
  function batchSetOwnership(scenarioId, provinceIds, polityId, changeDate, opts = {}) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };

    // 省份表：用来判“存在”与“是不是海域”（ownerKey → baseMaps[key].terrain）
    const terrain = baseMaps.value?.[scenario.ownerKey]?.terrain || [];
    const byId = new Map(terrain.map(p => [p.id, p]));

    const beforeOwnership = { ...(scenario.ownership || {}) };
    // 🔴 2026-10-20：**不再整表深拷 `changeEvents`**。真实 415 省项目里这个对象
    //    序列化后是 MB 级，JSON.parse(JSON.stringify(...)) 一次要 100ms+ ——
    //    用户按一下油漆桶/涂一笔就卡一下，卡的就是这一行。
    //    这里只读（判 alreadySame），真正的写入在 `ownershipCommand` 里按需克隆被碰到的省。
    const beforeChangeEvents = { ...(scenario.changeEvents || {}) };

    const clearing = !polityId;
    const date = normalizeDate(changeDate);
    const writeDate = !!date;
    const seen = new Set();
    const changedIds = [];          // 真改动的省（账本要逐省一条事件）
    let changed = 0;
    let cleared = 0;
    let skippedSea = 0;
    let skippedMissing = 0;

    for (const rawId of (provinceIds || [])) {
      if (!rawId || seen.has(rawId)) continue;
      seen.add(rawId);
      const prov = byId.get(rawId);
      if (!prov) { skippedMissing++; continue; }
      if (prov.kind === 'sea') { skippedSea++; continue; }
      const had = Object.prototype.hasOwnProperty.call(beforeOwnership, rawId);
      if (clearing) {
        if (!had) continue;                       // 本来就没归属 → 不算改动
        changedIds.push(rawId);
        cleared++;
      } else {
        const list = Array.isArray(beforeChangeEvents[rawId]) ? beforeChangeEvents[rawId] : [];
        const at = writeDate ? findEventIndex(list, date) : -1;
        const alreadySame = beforeOwnership[rawId] === polityId
          && (!writeDate || (at >= 0 && list[at].owner === polityId));
        if (alreadySame) continue;                // 值没变 → 不算改动
        changedIds.push(rawId);
        changed++;
      }
    }

    if (!changed && !cleared) {
      return {
        success: true, changed: 0, cleared: 0, skippedSea, skippedMissing,
        noop: true, affected: 0,
      };
    }

    // ── 落库（第 4 件第二刀）：三个归属写口共用 `ownershipCommand` ──────────────
    // 它负责：账本事件（一笔一组 / provenance）、缓存（账本解释得了就按投影重算，
    // 否则退回手算 + 对拍）、以及"一条 undo"的两种数据栈（账本组撤 / 缓存快照）。
    // 笔刷传 `strokeId`（= 这一笔的 groupId）；批量条不传 → 自动生成一组的 id。
    const cmd = ownershipCommand({
      scenarioId,
      changes: changedIds.map((pid) => ({ provinceId: pid, toPolityId: clearing ? null : polityId })),
      date,
      groupId: opts.strokeId,
      provenance: opts.provenance || (opts.strokeId ? 'brush' : 'ui'),
      label: clearing ? `批量清除归属（${cleared} 省）` : `批量指派（${changed} 省）`,
    });
    if (!cmd) return { success: false, reason: 'no-change' };
    execute(cmd);

    // 2026-10-20：走 300ms 合并的自动保存（与其它写口同一条路），而不是同步 saveScenarios()。
    // 项目态下 saveScenarios → syncCanvasToProject 要导出并合并整份画布载荷，
    // 415 省实测 **一次 100ms+** —— 每点一下油漆桶就卡一下，卡的就是这一下。
    // 退出/显式保存仍走 flushSave（它会先把 scenarioSaveTimer 落掉），不丢改动。
    scheduleAutoSaveScenarios();
    return {
      success: true, changed, cleared, skippedSea, skippedMissing,
      affected: changed + cleared, polityId: polityId || null,
      date: date ? { y: date.y, m: date.m, d: date.d } : null,
    };
  }

  // ============================================================
  // 势力谱系（P2：时间轴的人工纠正入口）
  // ============================================================

  /**
   * 设置势力的谱系信息（走 undo）。
   * successorOf: 承自某**前代势力**的 polity id（语义最自然，推荐）
   * lineage:     显式谱系标签（同名即同谱系）
   * 传空字符串 / null 表示清除该项。
   */
  function setPolityLineage(scenarioId, polityId, { successorOf, lineage } = {}) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return;
    const idx = (scenario.polities || []).findIndex(p => p.id === polityId);
    if (idx < 0) return;

    const oldPolities = JSON.parse(JSON.stringify(scenario.polities));
    const next = scenario.polities.map(p => {
      if (p.id !== polityId) return p;
      const np = { ...p };
      if (successorOf !== undefined) {
        if (successorOf) np.successorOf = successorOf; else delete np.successorOf;
      }
      if (lineage !== undefined) {
        if (lineage) np.lineage = lineage; else delete np.lineage;
      }
      return np;
    });

    execute({
      type: 'set-polity-lineage',
      label: '设置势力谱系',
      undo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: { ...scenarios.value[scenarioId], polities: oldPolities },
        };
      },
      redo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: { ...scenarios.value[scenarioId], polities: next, updatedAt: new Date().toISOString() },
        };
      },
    });

    saveScenarios();
  }

  /**
   * 修改势力的显示信息（`name` / `abbr` / `color`），走 undo。
   *
   * A8（2026-09-26 暮雨定案）：“自定义显示的势力名称”的**唯一写入口**。
   * `abbr` = 可选简称 —— 缩小到只画势力名时优先用它；没填回落全名。
   * **绝不自动截断**：机器截断会造出“大明帝国 → 大明”这类看着合理、实则臆造的名字。
   *
   * ⚠️ 走 `execute()` 而非裸写 —— `execute` 就是内存写的总闸门（只读态拒绝在这里生效）。
   *    所以本函数**不需要**补 `guardWrite`、也**不该**登记进 `MEMORY_WRITE_CALLSITES`
   *    （该表只收“自己改内存”与“先改内存后 execute”两类，见 `writeGate.js` 注释）。
   * ⚠️ 撤销必须**显式回填旧值**（照采集期记录的对象整体写回），不做反向推断 —— 与
   *    `changeNodeId` 同一条纪律：改名的补丁不可逆，推断必然漏。
   */
  function updatePolity(scenarioId, polityId, patch = {}) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };
    const list = scenario.polities || [];
    const idx = list.findIndex(p => p.id === polityId);
    if (idx < 0) return { success: false, reason: 'no-polity' };

    const before = { ...list[idx] };
    const next = { ...before };
    for (const k of ['name', 'abbr', 'color']) {
      if (patch[k] === undefined) continue;
      const raw = patch[k];
      const v = typeof raw === 'string' ? raw.trim() : raw;
      // name 是必填：清空视为“没输入”，保留原名（不留无名势力 → 标签整条消失且无法解释）
      if (k === 'name' && (v === '' || v === null)) continue;
      if (v === '' || v === null) { delete next[k]; continue; }
      next[k] = v;
    }

    const changed = ['name', 'abbr', 'color'].some((k) => before[k] !== next[k]);
    if (!changed) return { success: true, changed: false };

    const apply = (target, touch) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const arr = (cur.polities || []).slice();
      const at = arr.findIndex(p => p.id === polityId);
      if (at < 0) return;
      arr[at] = target;
      const nextSc = { ...cur, polities: arr };
      if (touch) nextSc.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: nextSc };
    };

    execute({
      type: 'update-polity',
      label: '修改势力名称',
      undo: () => apply(before, false),   // touch=false：撤销不打 updatedAt（与改动前逐字段一致）
      redo: () => apply(next, true),
    });

    saveScenarios();
    return { success: true, changed: true };
  }

  // ── 势力的增删（2026-10-01）──────────────────────────────────────────────
  // 此前这条链只有 `updatePolity`（改名/简称）一个写入口，`polities` **只能由 Azgaar .map
  // 导入带进来**（`azgaar-parser.js` 的 states → polities，id = FMG 的 state 序号）。
  // 后果：自建底图 + 自建剧本 = `polities: []` → 势力色板空空、油漆桶点了什么都不发生
  // （旧实现里那个分支没有 else，属于**静默无反应**）。删除同样没有 → 错导入的 FMG
  // 国名永久留在地图与谱系里，唯一的"取消"手段是逐省用别的势力盖掉。
  //
  // 纪律（与本文件其余写入口一致）：走 `execute()`（= 内存写总闸门，只读态自动拒绝），
  // **撤销显式回填旧值**、不做反向推断；删势力必须**连带清反向索引**（见 `removePolity`）。
  let politySeq = 0;
  /** polity id 只需**本剧本内**唯一（跨剧本 id 本来就不通用，见 scenarioTimeline 头部注释） */
  function makePolityId() {
    politySeq += 1;
    return `pol_${Date.now().toString(36)}_${politySeq}`;
  }
  /** 新建势力的默认配色（FMG 导入的势力自带 color，自建时按序轮转，避免撞色成一片） */
  const POLITY_PALETTE = ['#c94f4f', '#4f7fc9', '#4fa96b', '#c9a24f', '#8a5fc9', '#4fb3c9', '#c95f9e', '#7f8c8d'];

  function addPolity(scenarioId, { name = '', color = '', abbr = '' } = {}) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };
    const list = scenario.polities || [];
    const id = makePolityId();
    const finalName = String(name || '').trim() || `势力 ${list.length + 1}`;
    const finalColor = color || POLITY_PALETTE[list.length % POLITY_PALETTE.length];
    const polity = { id, name: finalName, color: finalColor };
    if (String(abbr || '').trim()) polity.abbr = String(abbr).trim();

    const before = JSON.parse(JSON.stringify(list));
    const next = [...list, polity];

    const apply = (arr, touch) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const nextSc = { ...cur, polities: arr };
      if (touch) nextSc.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: nextSc };
    };

    execute({
      type: 'add-polity',
      label: `新建势力：${finalName}`,
      undo: () => apply(before, false),
      redo: () => apply(next, true),
    });

    saveScenarios();
    return { success: true, id, name: finalName, color: finalColor };
  }

  // ── 叛军（2026-12-26，R1）────────────────────────────────────────────────
  // 用户 2026-12-25 口径：叛军是隐藏虚空势力（黑色 / hidden / rebel / rebelType）；
  // “所属派系”= 叛军类型，类型可注册极多（id + name + branch），不是固定 6 种。
  // 这两个写口只管数据；军队/围城/战斗（R3）不做。正常 UI 列表统一用 visiblePolities 过滤。
  /**
   * 注册一条自定义叛军类型（一条 undo）。重复 id 不覆盖（返回已有）——避免悄悄改历史。
   */
  function addRebelType(scenarioId, input = {}) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };
    const t = normalizeRebelTypes([input])[0];
    if (!t) return { success: false, reason: 'invalid-rebel-type' };
    const before = JSON.parse(JSON.stringify(scenario.rebelTypes || []));
    if (before.some((x) => x && x.id === t.id)) {
      return { success: true, existing: true, id: t.id, name: t.name, branch: t.branch };
    }
    const next = [...before, t];
    const apply = (types, touch) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const nextSc = { ...cur, rebelTypes: types };
      if (touch) nextSc.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: nextSc };
    };
    execute({
      type: 'add-rebel-type',
      label: `新增叛军类型：${t.name}`,
      undo: () => apply(before, false),
      redo: () => apply(next, true),
    });
    saveScenarios();
    return { success: true, existing: false, id: t.id, name: t.name, branch: t.branch };
  }

  /**
   * 新建一支隐藏叛军势力（一条 undo）。
   * @param {string} scenarioId
   * @param {{ id?: string, name?: string, typeId?: string, type?: object }} opts
   *   type 可带自定义类型对象；没注册过的类型会一并写进 scenario.rebelTypes。
   *   只建势力，不改 ownership（归属仍由生成器/账本写口负责）。
   */
  function addRebelFaction(scenarioId, opts = {}) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };
    const existingTypes = normalizeRebelTypes(scenario.rebelTypes || []);
    const rawType = normalizeRebelTypes([opts.type])[0] || null;
    const typeId = String(opts.typeId || (rawType && rawType.id) || '').trim();
    if (!typeId) return { success: false, reason: 'missing-rebel-type' };
    const typeDef = rebelTypePool([
      ...existingTypes,
      ...(rawType ? [rawType] : []),
    ]).find((x) => x.id === typeId) || null;
    if (!typeDef) return { success: false, reason: 'unknown-rebel-type' };
    const typeList = normalizeRebelTypes([
      ...existingTypes,
      ...(rawType ? [rawType] : []),
      typeDef,
    ]);
    const list = scenario.polities || [];
    let finalId = String(opts.id || '').trim();
    if (!finalId) {
      let n = 1;
      do { finalId = `rebel_${typeDef.id}_${n++}`; } while (list.some((p) => p && String(p.id) === finalId));
    } else if (list.some((p) => p && String(p.id) === finalId)) {
      return { success: false, reason: 'duplicate-id' };
    }
    const polity = makeRebelPolity({ id: finalId, name: opts.name, type: typeDef, typeId: typeDef.id });
    if (!polity) return { success: false, reason: 'invalid-rebel-faction' };
    const before = JSON.parse(JSON.stringify(list));
    const beforeTypes = JSON.parse(JSON.stringify(scenario.rebelTypes || []));
    const next = [...list, polity];
    const apply = (arr, types, touch) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const nextSc = { ...cur, polities: arr, rebelTypes: types };
      if (touch) nextSc.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: nextSc };
    };
    execute({
      type: 'add-rebel-faction',
      label: `新建叛军：${polity.name}`,
      undo: () => apply(before, beforeTypes, false),
      redo: () => apply(next, typeList, true),
    });
    saveScenarios();
    return {
      success: true,
      id: polity.id,
      name: polity.name,
      color: polity.color,
      hidden: true,
      rebel: true,
      rebelType: polity.rebelType,
    };
  }

  /**
   * 删除势力（走 undo）。
   *
   * 🔴 **必须连带清反向索引**：`ownership` 的值就是 polityId（键是省份 id），
   *    `changeEvents` 同理按省份 id 记显式易主日期。只把 polity 从数组里摘掉，
   *    那些省的归属会指向一个不存在的势力 —— 画布上回落 `#4a5568` 灰、
   *    标签因 `labelTextFor(null) === ''` 被**静默跳过**（一片没名字的灰块），
   *    而时间轴 / 谱系照样给它留槽位。与 R7“删节点清孤儿数据”同一条纪律。
   *
   * 返回 `affected`（受影响的省数）供 UI 二次确认时点名。
   */
  function removePolity(scenarioId, polityId) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };
    const list = scenario.polities || [];
    const target = list.find(p => p.id === polityId);
    if (!target) return { success: false, reason: 'no-polity' };

    const beforePolities = JSON.parse(JSON.stringify(list));
    const beforeOwnership = JSON.parse(JSON.stringify(scenario.ownership || {}));
    const beforeChangeEvents = JSON.parse(JSON.stringify(scenario.changeEvents || {}));
    const beforeInitial = scenario.initialOwnership || null;
    const beforeLedger = scenario.ledger || null;
    const nextPolities = list.filter(p => p.id !== polityId);

    const affected = Object.entries(beforeOwnership)
      .filter(([, pid]) => pid === polityId)
      .map(([provId]) => provId);
    // 🔴 键迁移必须**同时**改四处（ownership / initialOwnership / changeEvents / 账本）：
    //    只删前两个，基线里还留着这些省 → 重开项目它们会"复活"，且账本投影再也对不上缓存。
    const remapped = remapScenarioOwnership(scenario, { provinceRemove: affected });
    const nextOwnership = remapped.ownership || {};
    const nextChangeEvents = remapped.changeEvents || {};

    // 事件账本级联（2026-10-22）：势力的战争/同盟事件里若出现被删势力，那条事件就**不成立**了
    // （参与方缺一个，`EVENT_TYPES` 的 minActors 校验会红）。与 ownership/changeEvents 同一条纪律：
    // 删势力 = 把它在剧本里的所有痕迹一起清掉，**一条 undo 全部还原**，并把条数回报给 UI。
    const beforeTimelineEvents = timelineEventsOf(scenario).slice();
    const nextTimelineEvents = beforeTimelineEvents.filter((ev) => {
      const actors = ev && Array.isArray(ev.actors) ? ev.actors : [];
      return !actors.some((a) => String(a) === String(polityId));
    });
    const affectedEvents = beforeTimelineEvents.length - nextTimelineEvents.length;

    const apply = (polities, ownership, changeEvents, timelineEvents, touch, initial, ledger) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const nextSc = { ...cur, polities, ownership, changeEvents, timelineEvents };
      if (initial === null) delete nextSc.initialOwnership;
      else if (initial !== undefined) nextSc.initialOwnership = initial;
      if (ledger === null) delete nextSc.ledger;
      else if (ledger !== undefined) nextSc.ledger = ledger;
      if (touch) nextSc.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: nextSc };
    };

    execute({
      type: 'remove-polity',
      label: `删除势力：${target.name || polityId}`,
      undo: () => apply(beforePolities, beforeOwnership, beforeChangeEvents, beforeTimelineEvents,
        false, beforeInitial, beforeLedger),
      redo: () => apply(nextPolities, nextOwnership, nextChangeEvents, nextTimelineEvents,
        true, remapped.initialOwnership, remapped.ledger),
    });

    saveScenarios();
    return {
      success: true,
      affected: affected.length,
      affectedProvinceIds: affected,
      affectedEvents,
      name: target.name || polityId,
    };
  }

  /**
   * 显式设置 / 清除某省的易主**日期列表**（走 undo）—— 易主日期面板的单省入口。
   *
   * @param {Array|null} list 完整的事件列表（`[{y,m,d,owner}]`）；null/空数组 = **删除显式值**
   *                          （该省回到“按谱系变化推算”的合成日期）
   * 为什么整列表替换而不是“逐条增删”：面板上用户可能一次改日期 + 改归属，
   * 拆成多条命令会让“一条 undo 撤回这次编辑”失效。列表本身是个位数，整表快照不心疼。
   */
  function setChangeEvents(scenarioId, provinceId, list) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };

    const old = eventsOf(scenario, provinceId);

    const cleaned = [];
    for (const raw of (Array.isArray(list) ? list : [])) {
      if (raw === null || raw === undefined) continue;
      const n = normalizeDate(raw);
      if (!n) return { success: false, reason: '日期无法识别（需要年份）' };
      const chk = checkDateInEra(scenario, n);
      if (!chk.ok) return { success: false, reason: chk.reason };
      const owner = (raw && raw.owner !== undefined && raw.owner !== null) ? String(raw.owner) : null;
      // 2026-12-27：保留事件里的原因/叙述（note）；空/非字符串不落字段。
      const note = (raw && typeof raw.note === 'string') ? raw.note.trim() : '';
      const at = findEventIndex(cleaned, n);
      const rec = { y: n.y, m: n.m, d: n.d, owner, ...(note ? { note } : {}) };
      if (at >= 0) cleaned[at] = rec; else cleaned.push(rec);
    }
    cleaned.sort(cmpDate);

    const same = JSON.stringify(old) === JSON.stringify(cleaned);
    if (same) return { success: true, changed: 0, removed: 0, noop: true };

    // 🔴 落库口在 `changeEventsCommand`（第 4 件第二刀续）：账本解释得了缓存就走账本真源，
    //    否则退回只写 v2 缓存 —— 绝不能让面板改过的事件在下一次归属编辑时被投影抹掉。
    const cmd = changeEventsCommand({
      scenarioId,
      lists: { [provinceId]: cleaned },
      label: cleaned.length ? `设置易主日期（${cleaned.length} 条）` : '清除易主日期（回到自动推算）',
    });
    if (!cmd) return { success: false, reason: 'no-change' };
    execute(cmd);

    saveScenarios();
    return { success: true, changed: cleaned.length, removed: old.length };
  }

  /**
   * 批量写 / 清易主日期（**一条 undo**）—— 日期录入的批量入口。
   *
   * 为什么必须有批量口：`computeEraChanges` 在缺显式值时会在区间内**均匀铺开**一个合成日期。
   * 一个一个改（`setChangeEvents`）会出现：① N 个省 = N 条 undo（`MAX_HISTORY=100`
   * 会把更早的几何操作静默挤出栈）；② “把这一代都定在某日”这类操作要写 N 遍。
   *
   * @param {string} scenarioId
   * @param {Record<string, object|number|Array|null>} patch 省 id → 日期（`{y,m,d}` / 裸年份 /
   *        事件数组）；null = **删除**显式值（回到自动推算）
   * @returns {{success:boolean, changed?:number, cleared?:number, noop?:boolean, reason?:string}}
   */
  function setChangeEventsBulk(scenarioId, patch) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };

    const before = JSON.parse(JSON.stringify(scenario.changeEvents || {}));
    const next = JSON.parse(JSON.stringify(before));
    const lists = {};              // 省 id → 新事件列表（[] = 清掉显式事件）—— 交给账本落库口
    let changed = 0;
    let cleared = 0;
    const rejected = [];
    for (const [pid, raw] of Object.entries(patch || {})) {
      const had = Object.prototype.hasOwnProperty.call(before, pid);
      if (raw === null || raw === undefined) {
        if (!had) continue;                   // 本来就没有显式值 → 没什么可清
        delete next[pid];
        lists[pid] = [];
        cleared++;
        continue;
      }
      // 允许 {y,m,d} / 裸年份 / 数组（数组 = 整列表替换，支持同省多条）
      const list = Array.isArray(raw) ? raw : [raw];
      const cleaned = [];
      let bad = '';
      for (const item of list) {
        const n = normalizeDate(item);
        if (!n) { bad = '日期无法识别（需要年份）'; break; }
        const chk = checkDateInEra(scenario, n);
        if (!chk.ok) { bad = chk.reason; break; }
        const owner = (item && item.owner !== undefined && item.owner !== null) ? String(item.owner) : null;
        // 2026-12-27：同上，批量改日期不抹掉原因/叙述。
        const note = (item && typeof item.note === 'string') ? item.note.trim() : '';
        const at = findEventIndex(cleaned, n);
        const rec = { y: n.y, m: n.m, d: n.d, owner, ...(note ? { note } : {}) };
        if (at >= 0) cleaned[at] = rec; else cleaned.push(rec);
      }
      if (bad) { rejected.push({ provinceId: pid, reason: bad }); continue; }
      cleaned.sort(cmpDate);
      if (JSON.stringify(before[pid] || null) === JSON.stringify(cleaned.length ? cleaned : null)) continue;
      putEvents(next, pid, cleaned);
      lists[pid] = cleaned;
      changed++;
    }
    if (!changed && !cleared) {
      return { success: true, changed: 0, cleared: 0, noop: true, rejected };
    }

    // 落库口：与单省面板同一个 `changeEventsCommand`（账本解释得了就走账本，否则只写缓存）
    const cmd = changeEventsCommand({
      scenarioId,
      lists,
      label: `批量设置易主日期（改 ${changed} / 清 ${cleared} 省）`,
    });
    if (!cmd) return { success: false, reason: 'no-change' };
    execute(cmd);

    saveScenarios();
    return { success: true, changed, cleared, rejected };
  }

  /**
   * 设置 / 清除某省某条易主事件的“原因 / 叙述”（note，2026-12-27）。
   *
   * 语义：
   *   · 该日期已有显式事件 → 只改它的 note（日期 / 归属不动）；空 note = 摘掉字段，不留空串。
   *   · 该日期是自动推算（没有显式事件）→ 按面板传来的日期/新主**固化为显式事件**再写 note；
   *     日期不合法或没有 note 就不造显式事件（空 note 无可写）。
   *   · 一条 undo，落库仍走唯一 `changeEventsCommand()`（账本解释得了走账本，否则写 v2 缓存）。
   *
   * @param {string} scenarioId
   * @param {string} provinceId
   * @param {{y:number, m?:number|null, d?:number|null, owner?:string|null}} target 面板当前显示的那条日期
   * @param {string} note 去首尾空白；空串 = 清除
   * @returns {{success:boolean, changed?:number, created?:boolean, noop?:boolean, note?:string, reason?:string}}
   */
  function setChangeEventNote(scenarioId, provinceId, target, note) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { success: false, reason: 'no-scenario' };
    const n = normalizeDate(target);
    if (!n) return { success: false, reason: '日期无法识别（需要年份）' };
    const clean = typeof note === 'string' ? note.trim() : '';
    const old = eventsOf(scenario, provinceId);
    const at = findEventIndex(old, n);
    const list = old.map((e) => ({ ...e }));
    let created = false;
    if (at >= 0) {
      const cur = list[at];
      if ((cur.note || '') === clean) return { success: true, changed: 0, created: false, noop: true };
      list[at] = {
        y: cur.y, m: cur.m, d: cur.d, owner: cur.owner,
        ...(clean ? { note: clean } : {}),
      };
    } else {
      // 自动推算行：用户写了原因 → 把面板当前显示的日期固化成本代显式事件
      if (!clean) return { success: true, changed: 0, created: false, noop: true };
      const chk = checkDateInEra(scenario, n);
      if (!chk.ok) return { success: false, reason: chk.reason };
      const rawOwner = (target && target.owner !== undefined)
        ? target.owner : (scenario.ownership ? scenario.ownership[provinceId] : null);
      const owner = (rawOwner === undefined || rawOwner === null) ? null : String(rawOwner);
      list.push({ y: n.y, m: n.m, d: n.d, owner, note: clean });
      list.sort(cmpDate);
      created = true;
    }

    const cmd = changeEventsCommand({
      scenarioId,
      lists: { [provinceId]: list },
      label: clean ? '设置易主原因' : '清除易主原因',
    });
    if (!cmd) return { success: false, reason: 'no-change' };
    execute(cmd);
    saveScenarios();
    return { success: true, changed: 1, created, note: clean };
  }

  // ============================================================
  // 事件账本（timelineEvents）—— 谁和谁 / 什么事 / 起止（2026-10-22）
  // ============================================================
  //
  // 为什么是**第二张表**而不是塞进 changeEvents：
  //   `changeEvents[provinceId]` 是“这块地归谁”（每省一本小账）；外交/战争/同盟的主体是
  //   **势力对**，语义与键都不同。混在一起，归属回放要把非归属事件全过滤一遍，
  //   两边的校验也会互相误伤。两本账各管一件事，查询时按需合读，绝不双写。
  //
  // 纪律（与本文件其它写口一致）：
  //   · 全部走 `execute()` —— 只读态拒绝、Ctrl+Z 可回滚、落盘由 `saveScenarios()` 调度；
  //   · 因此**不需要** `guardWrite`，也**不登记** `MEMORY_WRITE_CALLSITES`（execute 是内存写总闸门）。
  //   · 校验/排序/关系计算全在 `utils/scenarioEventLedger.js`（唯一实现），这里只搬数据。

  /**
   * 把一张新的事件表写回剧本（供 undo/redo 共用；`touch=false` 时不动 updatedAt）。
   *
   * 🔴 落盘调度**放在这里**（2026-11-05，A1）：以前只在录入/删除之后同步 `saveScenarios()`，
   *    undo/redo 回调里没有 —— 于是"录了一条 → Ctrl+Z 撤回 → 关掉重开，事件又回来了"。
   *    撤销也是一次真实改动，必须与写入走同一条防抖；`scheduleAutoSaveScenarios()` 是幂等的，
   *    redo（execute 内部首次调用）与 undo 都从这里过，只有一处要说清。
   */
  function applyTimelineEvents(scenarioId, events, touch = true) {
    const cur = scenarios.value[scenarioId];
    if (!cur) return;
    const nextSc = { ...cur, timelineEvents: events };
    if (touch) nextSc.updatedAt = new Date().toISOString();
    scenarios.value = { ...scenarios.value, [scenarioId]: nextSc };
    scheduleAutoSaveScenarios();
  }

  /** 本剧本的势力名解析（默认标题 / 查询文案用；找不到就原样显示 id，不编名字） */
  function polityNameOf(scenario, id) {
    const hit = (scenario.polities || []).find((p) => String(p.id) === String(id));
    return (hit && hit.name) || String(id);
  }

  /**
   * 录入一条历史事件（**一条 undo**）。
   *
   * @param {string} scenarioId
   * @param {object} draft `{ type, actors, from, to, title, note, data }`
   *        `from`/`to` 可以是 `{y,m,d}`、裸年份、或 `'1348-06-01'` 文本
   * @returns {{ok:boolean, event?:object, events?:Array, errors?:string[], warnings?:string[]}}
   *   校验不过 = `ok:false` + 逐条中文原因（**不静默丢弃**，也不写半条）
   */
  function addTimelineEvent(scenarioId, draft) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, errors: ['剧本不存在'], warnings: [] };
    // `.slice()`：undo 存的是**当时那份快照**，不能存活数组的引用（以后谁改成就地 push 就回滚错）
    const before = timelineEventsOf(scenario).slice();
    const r = appendEvent(scenario, draft, {
      polities: scenario.polities || [],
      era: scenario.era || {},
      nameOf: (id) => polityNameOf(scenario, id),
    });
    if (!r.ok) return { ok: false, errors: r.errors, warnings: r.warnings || [] };

    execute({
      type: 'add-timeline-event',
      label: `录入事件：${r.event.title}`,
      undo: () => applyTimelineEvents(scenarioId, before, false),
      redo: () => applyTimelineEvents(scenarioId, r.events, true),
    });

    // 落盘由 applyTimelineEvents 统一调度（undo / redo 同一条防抖）——这里不再同步 saveScenarios()：
    // 8MB 项目一次同步导出要 100ms+，录入一条事件不该卡一下（与涂归属 2026-10-20 的口径一致）。
    return { ok: true, event: r.event, events: r.events, warnings: r.warnings || [] };
  }

  /**
   * 批量录入多条历史事件（**一条 undo**；2026-12-19 外交视图“批量编辑关系”）。
   * 全有或全无：任何一条校验不过就整体拒绝并逐条点名（半批写进去比不写更难查）。
   * 一条 `execute` → 撤销/保存同走 `applyTimelineEvents`（与单条录入同一落盘链）。
   */
  function addTimelineEvents(scenarioId, drafts) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, errors: ['剧本不存在'], warnings: [] };
    const list = Array.isArray(drafts) ? drafts : [];
    if (!list.length) return { ok: false, errors: ['没有要录入的事件'], warnings: [] };
    const before = timelineEventsOf(scenario).slice();
    let working = { ...scenario, timelineEvents: before };
    const created = [];
    const errors = [];
    const warnings = [];
    for (let i = 0; i < list.length; i++) {
      const r = appendEvent(working, list[i], {
        polities: scenario.polities || [],
        era: scenario.era || {},
        nameOf: (id) => polityNameOf(scenario, id),
      });
      if (!r.ok) {
        errors.push(`第 ${i + 1} 条：${(r.errors || []).join('；')}`);
        continue;
      }
      working = { ...working, timelineEvents: r.events };
      created.push(r.event);
      for (const w of (r.warnings || [])) warnings.push(`第 ${i + 1} 条：${w}`);
    }
    if (errors.length) return { ok: false, errors, warnings };
    execute({
      type: 'add-timeline-events',
      label: `批量录入事件（${created.length} 条）`,
      undo: () => applyTimelineEvents(scenarioId, before, false),
      redo: () => applyTimelineEvents(scenarioId, working.timelineEvents, true),
    });
    return { ok: true, events: working.timelineEvents, added: created, warnings };
  }

  /**
   * 修改一条事件（按 id；返回新数组，**一条 undo**）。
   * 找不到 id = `ok:false, reason:'missing'`（绝不静默新建一条）。
   */
  function updateTimelineEvent(scenarioId, eventId, patch = {}) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario', errors: ['剧本不存在'] };
    // `.slice()`：undo 存的是**当时那份快照**，不能存活数组的引用（以后谁改成就地 push 就回滚错）
    const before = timelineEventsOf(scenario).slice();
    const r = replaceEvent(scenario, eventId, patch, {
      polities: scenario.polities || [],
      era: scenario.era || {},
      nameOf: (id) => polityNameOf(scenario, id),
    });
    if (!r.ok) {
      return { ok: false, reason: r.reason || 'invalid', errors: r.errors || [], warnings: r.warnings || [] };
    }

    execute({
      type: 'update-timeline-event',
      label: `修改事件：${r.event.title}`,
      undo: () => applyTimelineEvents(scenarioId, before, false),
      redo: () => applyTimelineEvents(scenarioId, r.events, true),
    });

    // 落盘由 applyTimelineEvents 统一调度（undo / redo 同一条防抖）——这里不再同步 saveScenarios()：
    // 8MB 项目一次同步导出要 100ms+，录入一条事件不该卡一下（与涂归属 2026-10-20 的口径一致）。
    return { ok: true, event: r.event, events: r.events, warnings: r.warnings || [] };
  }

  /** 删除一条事件（按 id；**一条 undo**） */
  function removeTimelineEvent(scenarioId, eventId) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario' };
    // `.slice()`：undo 存的是**当时那份快照**，不能存活数组的引用（以后谁改成就地 push 就回滚错）
    const before = timelineEventsOf(scenario).slice();
    const r = removeEvent(scenario, eventId);
    if (!r.ok) return { ok: false, reason: 'missing' };

    execute({
      type: 'remove-timeline-event',
      label: '删除事件',
      undo: () => applyTimelineEvents(scenarioId, before, false),
      redo: () => applyTimelineEvents(scenarioId, r.events, true),
    });

    // 落盘同 applyTimelineEvents（删除也是一次真实改动）
    return { ok: true, events: r.events, removed: before.length - r.events.length };
  }

  /**
   * 整表替换（导入剧本包 / 批量录入用）。**全有或全无**：
   * 任何一条不合规就整体拒绝并逐条点名 —— 半批写进去比不写更难查。
   * 传入的 id 保留（导入要能对齐外部引用）；没 id 的按现有表递增分配。
   */
  function setTimelineEvents(scenarioId, drafts) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario' };
    // `.slice()`：undo 存的是**当时那份快照**，不能存活数组的引用（以后谁改成就地 push 就回滚错）
    const before = timelineEventsOf(scenario).slice();
    const events = [];
    const errors = [];
    const warnings = [];
    const usedIds = new Set(before.map((ev) => (ev && ev.id !== undefined ? String(ev.id) : '')));
    for (let i = 0; i < (Array.isArray(drafts) ? drafts.length : 0); i++) {
      const made = appendEvent({ timelineEvents: events }, drafts[i], {
        polities: scenario.polities || [],
        era: scenario.era || {},
        nameOf: (id) => polityNameOf(scenario, id),
      });
      if (!made.ok) {
        errors.push(`第 ${i + 1} 条：${(made.errors || []).join('；')}`);
        continue;
      }
      const id = String(made.event.id);
      if (usedIds.has(id)) {
        errors.push(`第 ${i + 1} 条：事件 id“${id}”与已有事件重复`);
        continue;
      }
      usedIds.add(id);
      events.push(made.event);
      for (const w of (made.warnings || [])) warnings.push(`第 ${i + 1} 条：${w}`);
    }
    if (errors.length) return { ok: false, errors, warnings };
    execute({
      type: 'set-timeline-events',
      label: `设置事件表（${events.length} 条）`,
      undo: () => applyTimelineEvents(scenarioId, before, false),
      redo: () => applyTimelineEvents(scenarioId, events, true),
    });
    // 落盘同 applyTimelineEvents（整表替换同样要能在撤销后落回基线）
    return { ok: true, events, warnings };
  }

  /**
   * 只读查询：“`at` 这一刻，a 与 b 是什么关系”（命令行 / 面板共用同一实现）。
   * @returns {{ok:boolean, relation?:string, label?:string, text?:string, since?:object,
   *            until?:object, eventId?:string|null, title?:string, type?:string|null}}
   */
  function queryRelationAt(scenarioId, a, b, at) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario' };
    const events = timelineEventsOf(scenario);
    const names = {};
    for (const p of (scenario.polities || [])) names[p.id] = p.name || p.id;
    const r = relationBetween(events, a, b, at);
    return {
      ok: true,
      ...r,
      text: describeRelation(events, a, b, at, { names }),
    };
  }

  /** 只读体检：本剧本事件表的冲突/可疑清单（导入后、落盘前给人看） */
  function auditTimelineEvents(scenarioId) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario' };
    const r = findConflicts(timelineEventsOf(scenario), {
      polities: scenario.polities || [],
      era: scenario.era || {},
    });
    return { ok: true, errors: r.errors, warnings: r.warnings, total: timelineEventsOf(scenario).length };
  }

  // ============================================================
  // 切片书签（slicePoints）—— 项目级“人指定的时间点”（2026-10-05）
  // ============================================================
  //
  // 为什么放在这里而不是新建一个 store：书签是**时间轴上的点**，与剧本同一份语义
  // （日期、区间归属都由 scenarioTimeline/scenarioDates 判定）。
  // 🔴 区间归属**不落盘**（运行时由 `eraIndexOfYear` 判），避免“剧本边界改了、书签上的
  //    区间却还是旧的”这种静默不一致。
  //
  // 存储位置：`slicePoints` 是**顶层 ref**（不进 scenarios 字典）—— 因为 scenarios 字典
  // 的键是“底图 key/剧本名”，把书签混进去会被画布与导出链当成一个剧本遍历。
  // 落盘由 geodata 的载荷构造带上（见 `exportCanvasToProject`）。

  const slicePoints = ref([]);

  /** 规整并写回（脏值/乱序一律在这一处收口） */
  function sanitizeSlicePoints(list) {
    const out = [];
    const seen = new Set();
    for (const p of (Array.isArray(list) ? list : [])) {
      if (!p || typeof p !== 'object') continue;
      const n = normalizeDate(p.date && typeof p.date === 'object' ? p.date : { y: p.y ?? p.year, m: p.m, d: p.d });
      if (!n) continue;
      const id = String(p.id || '');
      if (id && seen.has(id)) continue;                 // 同 id 只留第一条
      if (id) seen.add(id);
      out.push({
        id,
        label: typeof p.label === 'string' ? p.label : '',
        y: n.y, m: n.m, d: n.d,
      });
    }
    out.sort((a, b) => cmpDate(a, b) || String(a.id).localeCompare(String(b.id)));
    return out;
  }

  function nextSlicePointId() {
    // 与 makeId 同法：时间戳 + 模块内计数器（同毫秒连续两次也撞不上）
    return `sp_${Date.now().toString(36)}_${(slicePointSeq++).toString(36)}`;
  }
  let slicePointSeq = 0;

  /** 替换整表（走 undo）—— 所有增删改都经它，保证“一条 undo 撤回一次编辑” */
  function commitSlicePoints(next, label) {
    const before = JSON.parse(JSON.stringify(slicePoints.value || []));
    const after = sanitizeSlicePoints(next);
    if (JSON.stringify(before) === JSON.stringify(after)) {
      return { success: true, noop: true, count: after.length };
    }
    execute({
      type: 'slice-points',
      label,
      undo: () => { slicePoints.value = JSON.parse(JSON.stringify(before)); },
      redo: () => { slicePoints.value = JSON.parse(JSON.stringify(after)); },
    });
    saveScenarios();
    return { success: true, count: after.length };
  }

  /**
   * 新增切片点。`date` 可给 `{y,m,d}` 或裸年份；`label` 空则显示时退回日期文本。
   * @returns {{success:boolean, id?:string, reason?:string}}
   */
  function addSlicePoint(date, label = '') {
    if (!guardWrite('新增切片点').ok) return { success: false, reason: 'readonly' };
    const n = normalizeDate(date);
    if (!n) return { success: false, reason: '日期无法识别（需要年份）' };
    const id = nextSlicePointId();
    const next = [...(slicePoints.value || []), { id, label: String(label || ''), y: n.y, m: n.m, d: n.d }];
    const r = commitSlicePoints(next, `新增切片点${label ? '：' + label : ''}`);
    return { ...r, id };
  }

  /** 改名（日期不动）。空 label = 退回显示日期文本 */
  function renameSlicePoint(id, label) {
    if (!guardWrite('重命名切片点').ok) return { success: false, reason: 'readonly' };
    const key = String(id || '');
    if (!key) return { success: false, reason: 'no-id' };
    const list = slicePoints.value || [];
    if (!list.some(p => p.id === key)) return { success: false, reason: 'not-found' };
    const next = list.map(p => (p.id === key ? { ...p, label: String(label || '') } : p));
    return commitSlicePoints(next, `重命名切片点：${label || '（改回日期）'}`);
  }

  /** 改日期（走它就必须重新校验：区间归属是运行时判的，越界日期要让用户看见） */
  function updateSlicePoint(id, date) {
    if (!guardWrite('修改切片点日期').ok) return { success: false, reason: 'readonly' };
    const key = String(id || '');
    const n = normalizeDate(date);
    if (!key) return { success: false, reason: 'no-id' };
    if (!n) return { success: false, reason: '日期无法识别（需要年份）' };
    const list = slicePoints.value || [];
    if (!list.some(p => p.id === key)) return { success: false, reason: 'not-found' };
    const next = list.map(p => (p.id === key ? { ...p, y: n.y, m: n.m, d: n.d } : p));
    return commitSlicePoints(next, '修改切片点日期');
  }

  function removeSlicePoint(id) {
    if (!guardWrite('删除切片点').ok) return { success: false, reason: 'readonly' };
    const key = String(id || '');
    const list = slicePoints.value || [];
    const target = list.find(p => p.id === key);
    if (!target) return { success: false, reason: 'not-found' };
    const next = list.filter(p => p.id !== key);
    const r = commitSlicePoints(next, `删除切片点：${target.label || '（未命名）'}`);
    return { ...r, label: target.label || '' };
  }

  // ============================================================
  // 导出 / 导入（P0）
  // ============================================================

  /**
   * 导出为 .sitian/scenarios.json 同构的载荷。
   * ownerKey 为空则导出全部底图与剧本。
   */
  function exportScenariosPayload(ownerKey = null) {
    if (!ownerKey) {
      return {
        version: 1,
        baseMaps: JSON.parse(JSON.stringify(baseMaps.value || {})),
        scenarios: JSON.parse(JSON.stringify(scenarios.value || {})),
        // 剧本集随包走（否则“导到另一个项目”会全部落回默认组，多时间线语义丢失）
        groups: JSON.parse(JSON.stringify(adoptOrphanGroups(scenarioGroups.value, scenarios.value))),
        updatedAt: new Date().toISOString(),
      };
    }
    const bm = {};
    if (baseMaps.value?.[ownerKey]) bm[ownerKey] = JSON.parse(JSON.stringify(baseMaps.value[ownerKey]));
    const sc = {};
    for (const [k, v] of Object.entries(scenarios.value || {})) {
      if (v?.ownerKey === ownerKey || String(k).startsWith(ownerKey + '/')) {
        sc[k] = JSON.parse(JSON.stringify(v));
      }
    }
    // 只带**这批判剧本实际用到**的组（不把别的底图的时间线一起塞进单底图导出包）
    const used = new Set(Object.values(sc).map(s => scenarioGroupIdOf(s)));
    const groups = adoptOrphanGroups(scenarioGroups.value, sc)
      .filter(g => used.has(g.id)).map(g => ({ ...g }));
    return { version: 1, baseMaps: bm, scenarios: sc, groups, updatedAt: new Date().toISOString() };
  }

  /** 导出前体检：返回给人看的警告清单 */
  function auditScenariosPayload(payload) {
    const warns = [];
    const scen = payload?.scenarios || {};
    const maps = payload?.baseMaps || {};
    const groupIds = new Set((payload?.groups || []).map(g => g.id));
    const keys = Object.keys(scen);
    if (!keys.length) warns.push('没有任何剧本');
    if (!Object.keys(maps).length) warns.push('没有任何底图（剧本将没有省份可渲染）');
    for (const [k, s] of Object.entries(scen)) {
      const owner = s?.ownerKey;
      if (!owner) { warns.push(`剧本“${s?.name || k}”缺 ownerKey`); continue; }
      if (!maps[owner]) warns.push(`剧本“${s?.name || k}”指向的底图“${owner}”不在导出范围内`);
      if (!Array.isArray(s?.polities) || !s.polities.length) warns.push(`剧本“${s?.name || k}”没有势力`);
      const own = Object.keys(s?.ownership || {}).length;
      if (!own) warns.push(`剧本“${s?.name || k}”没有省份归属`);
      if (s?.era?.startYear === undefined || s?.era?.startYear === '') warns.push(`剧本“${s?.name || k}”缺起始年份`);
      // 组引用悬空 = 导入后它会静默落回默认组（分组语义丢失，且不报错）
      if (s?.group && s.group !== DEFAULT_SCENARIO_GROUP && !groupIds.has(s.group)) {
        warns.push(`剧本“${s?.name || k}”指向的剧本集“${s.group}”不在导出范围内`);
      }
    }
    return warns;
  }

  /**
   * 导入 scenarios.json 载荷。
   * mode='merge'（默认）按 key 合并；mode='replace' 整体替换 baseMaps/scenarios。
   * 整个导入是**一条 undo**（快照 + 整体替换，见铁律 #108）。
   */
  function importScenariosPayload(data, { mode = 'merge' } = {}) {
    if (!data || typeof data !== 'object') return { success: false, error: '不是合法的 JSON 对象' };
    const inMaps = data.baseMaps && typeof data.baseMaps === 'object' ? data.baseMaps : null;
    const inScen = data.scenarios && typeof data.scenarios === 'object' ? data.scenarios : null;
    if (!inMaps && !inScen) return { success: false, error: '缺少 baseMaps / scenarios 字段' };

    const snapMaps = JSON.parse(JSON.stringify(baseMaps.value || {}));
    const snapScen = JSON.parse(JSON.stringify(scenarios.value || {}));
    const snapPts = JSON.parse(JSON.stringify(slicePoints.value || []));
    const snapGroups = JSON.parse(JSON.stringify(scenarioGroups.value || []));
    // 🔴 导入的剧本可能是**旧格式**（外部包/老备份）→ 必须过迁移，否则这份数据一进来
    //    就被当成“没有显式日期”，全部退回合成值。
    const inScenMigrated = inScen ? normalizeScenarioDatesDict(JSON.parse(JSON.stringify(inScen))) : null;
    const nextMaps = mode === 'replace'
      ? JSON.parse(JSON.stringify(inMaps || {}))
      : { ...snapMaps, ...JSON.parse(JSON.stringify(inMaps || {})) };
    const nextScen = mode === 'replace'
      ? JSON.parse(JSON.stringify(inScenMigrated || {}))
      : { ...snapScen, ...JSON.parse(JSON.stringify(inScenMigrated || {})) };
    // 剧本集随包往返：替换 = 用包里的（没有就清空，剧本全落默认组）；
    // 合并 = 按 id 合并，同 id 以**包里**的名字/顺序为准（“同 key 覆盖”与底图/剧本同一口径）
    const inGroups = data.groups !== undefined ? sanitizeScenarioGroups(data.groups) : null;
    const nextGroups = mode === 'replace'
      ? (inGroups || [])
      : (() => {
        const byId = new Map(snapGroups.map(g => [g.id, g]));
        for (const g of (inGroups || [])) byId.set(g.id, g);
        return sanitizeScenarioGroups([...byId.values()]);
      })();
    // 导入包可能只带 `scenario.group`、没带组表 → 收编成同名组，避免剧本"无处可见"
    const nextGroupsAdopted = adoptOrphanGroups(nextGroups, nextScen);
    // 书签随包往返：替换 = 用包里的（没有就清空）；合并 = 追加去重
    const inPts = Array.isArray(data.slicePoints) ? data.slicePoints : null;
    const nextPts = mode === 'replace'
      ? sanitizeSlicePoints(inPts || [])
      : sanitizeSlicePoints([...snapPts, ...(inPts || [])]);

    const addedMaps = Object.keys(nextMaps).filter(k => !snapMaps[k]).length;
    const addedScen = Object.keys(nextScen).filter(k => !snapScen[k]).length;

    const gate = execute({
      type: 'import-scenarios',
      label: mode === 'replace' ? '导入剧本（替换）' : '导入剧本（合并）',
      undo: () => {
        baseMaps.value = snapMaps;
        scenarios.value = snapScen;
        slicePoints.value = snapPts;
        scenarioGroups.value = snapGroups;
      },
      redo: () => {
        baseMaps.value = nextMaps;
        scenarios.value = nextScen;
        slicePoints.value = nextPts;
        scenarioGroups.value = nextGroupsAdopted;
      },
    });
    // 只读态：execute 被闸门拒绝 → 绝不回报“导入成功”（否则用户看到“导入完成”却什么都没进来）
    if (gate && gate.ok === false) return { success: false, error: gate.error };

    saveScenarios();
    return {
      success: true,
      mode,
      baseMaps: Object.keys(nextMaps).length,
      scenarios: Object.keys(nextScen).length,
      slicePoints: nextPts.length,
      groups: nextGroupsAdopted.length,
      addedMaps,
      addedScenarios: addedScen,
    };
  }

  /** 清空全部剧本（保留底图）—— 替换式导入前的显式动作 */
  function removeAllScenarios() {
    const snap = JSON.parse(JSON.stringify(scenarios.value || {}));
    execute({
      type: 'remove-all-scenarios',
      label: '清空剧本',
      undo: () => { scenarios.value = snap; },
      redo: () => { scenarios.value = {}; },
    });
    saveScenarios();
  }

  // ============================================================
  // Labels & Markers
  // ============================================================
  
  function addScenarioLabel(scenarioId, label) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return;
    
    const newLabel = {
      id: label.id || `label_${Date.now()}`,
      x: label.x,
      y: label.y,
      text: label.text || '',
      size: label.size || 12,
      color: label.color || '#3c4150',
    };
    
    execute({
      type: 'add-label',
      label: '添加地名',
      undo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: {
            ...scenarios.value[scenarioId],
            labels: scenarios.value[scenarioId].labels.filter(l => l.id !== newLabel.id),
          },
        };
      },
      redo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: {
            ...scenarios.value[scenarioId],
            labels: [...(scenarios.value[scenarioId].labels || []), newLabel],
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    
    saveScenarios();
  }

  /**
   * 2026-12-11（用户：“只能靠人工标注”）：面状标签手工覆盖。
   * key = `polity:<era>|<owner>` 或 `province:<省 id>`；placement = { x, y, rotate }（世界坐标）。
   * 自动排布只做默认值；这里存的是用户拖到的位置，渲染层优先用。
   * 一条 undo；落盘走 scenarios 的常规保存链（不另开写口）。
   */
  function setScenarioLabelOverride(scenarioId, key, placement) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario || !key || !placement) return { ok: false, reason: 'bad-args' };
    const prev = scenario.labelOverrides || null;
    const next = {
      ...(prev || {}),
      [key]: {
        x: Number(placement.x) || 0,
        y: Number(placement.y) || 0,
        // 没给角度就存 null（渲染层保留自动算的走向；给 0 才是“强制横排”）
        rotate: Number.isFinite(Number(placement.rotate)) ? Number(placement.rotate) : null,
      },
    };
    execute({
      type: 'label-override',
      label: '调整地名位置',
      undo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: { ...scenarios.value[scenarioId], labelOverrides: prev },
        };
      },
      redo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: { ...scenarios.value[scenarioId], labelOverrides: next },
        };
      },
    });
    saveScenarios();
    return { ok: true };
  }

  /** 恢复某个地名到自动位置（删掉它的手工覆盖；一条 undo） */
  function clearScenarioLabelOverride(scenarioId, key) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario || !key || !scenario.labelOverrides || !scenario.labelOverrides[key]) {
      return { ok: false, reason: 'no-override' };
    }
    const prev = scenario.labelOverrides;
    const next = { ...prev };
    delete next[key];
    execute({
      type: 'label-override-clear',
      label: '恢复地名自动位置',
      undo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: { ...scenarios.value[scenarioId], labelOverrides: prev },
        };
      },
      redo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: { ...scenarios.value[scenarioId], labelOverrides: next },
        };
      },
    });
    saveScenarios();
    return { ok: true };
  }

  /**
   * 更新剧本地名（2026-12-22，底图编辑实测补的写口）：只认 `text` 一个字段，
   * 口径与 `updateScenarioMarker` 同：一条 undo、按下标原位替换、undo/redo 都排落盘。
   * `labelRef` 可以是 id（司天新建的条目）或数字下标（FMG `.map` 导入的地名没有 id）。
   * 空 / 非字符串拒绝（不把地名改成空串或对象）。
   */
  function updateScenarioLabel(scenarioId, labelRef, patch) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario' };
    const list = scenario.labels || [];
    const idx = typeof labelRef === 'number' ? labelRef : list.findIndex(l => l.id === labelRef);
    if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) return { ok: false, reason: 'no-target' };
    const oldLabel = list[idx];
    if (!oldLabel || typeof oldLabel !== 'object') return { ok: false, reason: 'no-target' };

    const next = { ...oldLabel };
    if (patch && patch.text !== undefined) {
      if (typeof patch.text !== 'string') return { ok: false, reason: 'bad-text' };
      const text = patch.text.trim();
      if (!text) return { ok: false, reason: 'empty-text' };
      next.text = text;
    }
    if (next.text === oldLabel.text) return { ok: true, label: oldLabel, unchanged: true };

    const put = (val) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const arr = [...(cur.labels || [])];
      const at = arr.indexOf(oldLabel);
      const pos = at >= 0 ? at : idx;
      if (pos < 0 || pos >= arr.length) return;
      arr[pos] = val;
      scenarios.value = {
        ...scenarios.value,
        [scenarioId]: { ...cur, labels: arr, updatedAt: new Date().toISOString() },
      };
      scheduleAutoSaveScenarios();
    };
    execute({
      type: 'update-label',
      label: '编辑地名',
      undo: () => { put(oldLabel); },
      redo: () => { put(next); },
    });
    return { ok: true, label: next };
  }

  function removeScenarioLabel(scenarioId, labelRef) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario' };
    const list = scenario.labels || [];
    // 🔴 2026-10-07：`labelRef` 可以是 **id**（司天新建的条目都带 id）或 **下标**。
    //    为什么必须有下标这条路：FMG `.map` 导入的标签只有 `{x,y,text,size,color}` ——
    //    **没有 id**（见 `utils/azgaar-parser.js` 的 labels 构造）。按 id 匹配时
    //    `undefined === undefined` 会命中的是**任意第一条无 id 的标签** → 点第 3 条删掉第 1 条，
    //    而且不报错。这是本项目最讨厌的一类静默错删，故此处显式分派。
    const idx = typeof labelRef === 'number' ? labelRef : list.findIndex(l => l.id === labelRef);
    if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) return { ok: false, reason: 'no-target' };
    const oldLabel = list[idx];
    // 撤销必须**放回原位**（`splice` 到 idx，不是 push 到表尾）：标签顺序就是渲染层叠顺序，
    // 追加到末尾会让"撤销后这一条压到别人上面"，与改动前不逐字段一致。
    const spliceBack = () => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const arr = [...(cur.labels || [])];
      arr.splice(Math.min(idx, arr.length), 0, oldLabel);
      scenarios.value = { ...scenarios.value, [scenarioId]: { ...cur, labels: arr } };
    };
    execute({
      type: 'remove-label',
      label: '删除地名',
      undo: () => { spliceBack(); },
      redo: () => {
        const cur = scenarios.value[scenarioId];
        if (!cur) return;
        const arr = [...(cur.labels || [])];
        const at = arr.indexOf(oldLabel);
        if (at >= 0) arr.splice(at, 1);
        else if (arr[idx] === oldLabel) arr.splice(idx, 1);
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: { ...cur, labels: arr, updatedAt: new Date().toISOString() },
        };
      },
    });

    saveScenarios();
    return { ok: true, removed: oldLabel };
  }

  function addScenarioMarker(scenarioId, marker) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return;
    
    const newMarker = {
      id: marker.id || `marker_${Date.now()}`,
      x: marker.x,
      y: marker.y,
      name: marker.name || '',
      type: marker.type || 'default',
      // 🔴 icon / color 必须带上：ScenarioMap 放置标记时按“预设类型”取图标与颜色，
      //    而画布用 m.icon / m.color 渲染 —— 只存 type 的话图标与颜色全部落回兜底值，
      //    用户看到的永远是同一个图标（"选了类型但没变化"，2026-09-22 修）。
      icon: marker.icon || '',
      color: marker.color || '',
      // B1（2026-11-05）：放标记时可以顺带绑一篇笔记（库内相对路径，空 = 不绑）。
      //   只收字符串；别的一律当"没给"（不往数据里塞对象）。
      ...(typeof marker.notePath === 'string' && normalizeNotePath(marker.notePath)
        ? { notePath: normalizeNotePath(marker.notePath) } : {}),
    };
    
    execute({
      type: 'add-marker',
      label: '添加标记',
      undo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: {
            ...scenarios.value[scenarioId],
            markers: scenarios.value[scenarioId].markers.filter(m => m.id !== newMarker.id),
          },
        };
        scheduleAutoSaveScenarios();   // 撤销也落盘（B1 2026-11-05：否则撤了重开又回来）
      },
      redo: () => {
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: {
            ...scenarios.value[scenarioId],
            markers: [...(scenarios.value[scenarioId].markers || []), newMarker],
            updatedAt: new Date().toISOString(),
          },
        };
        scheduleAutoSaveScenarios();
      },
    });
    
    // 走 300ms 防抖（与涂归属/事件表同口径）：标记增删是高频小编辑，不必同步导出整份剧本
    scheduleAutoSaveScenarios();
  }

  /**
   * 更新剧本标记（名字 / 类型 / 图标 / 颜色 / 坐标 / 笔记）—— **一条 undo**，不碰别的字段。
   *
   * 2026-10-24（第 5 件补“点标记”）：标记面板之前不存在，于是"改标记"也没有写口 ——
   * 组件里直改 `m.name = …` 会绕开 `execute()`（只读态照改内存、撤销把新值当旧值还原），
   * 与省份面板 2026-10-01 那次修复是同一类缺陷。这里就是把那条路堵上：
   *   · 只认白名单字段（`name/type/icon/color/x/y`），别的键一律不写；
   *   · 值没变就返回 `unchanged`，**不落一条空 undo**（否则 100 条上限会被空操作挤掉）；
   *   · 坐标必须是有限数（历史数据里有 `null` / 字符串坐标，写进去会变成"看不见的标记"）。
   *
   * @param {string} scenarioId
   * @param {string|number} markerRef id 或下标（FMG 导入的标记没有 id）
   * @param {object} patch
   * @returns {{ok:true, marker:object, unchanged?:true}|{ok:false, reason:string}}
   */
  function updateScenarioMarker(scenarioId, markerRef, patch) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario' };
    const list = scenario.markers || [];
    const idx = typeof markerRef === 'number' ? markerRef : list.findIndex(m => m.id === markerRef);
    if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) return { ok: false, reason: 'no-target' };
    const oldMarker = list[idx];
    if (!oldMarker || typeof oldMarker !== 'object') return { ok: false, reason: 'no-target' };

    const next = { ...oldMarker };
    for (const k of ['name', 'type', 'icon', 'color']) {
      if (patch && patch[k] !== undefined) next[k] = patch[k];
    }
    // B1（2026-11-05）：标记 ↔ 笔记绑定。只认 `notePath` 一个字段：
    //   空串 / 空白 = 解绑（键一起摘掉，不留空指针）；非字符串一律拒绝（不把对象塞进数据）。
    if (patch && patch.notePath !== undefined) {
      const raw = patch.notePath;
      if (raw !== null && typeof raw !== 'string') return { ok: false, reason: 'bad-note-path' };
      const p = normalizeNotePath(raw);
      if (p) next.notePath = p; else delete next.notePath;
    }
    for (const k of ['x', 'y']) {
      if (patch && patch[k] !== undefined) {
        const n = Number(patch[k]);
        if (!Number.isFinite(n)) return { ok: false, reason: 'bad-coord' };
        next[k] = n;
      }
    }
    const KEYS = ['name', 'type', 'icon', 'color', 'x', 'y', 'notePath'];
    if (KEYS.every(k => next[k] === oldMarker[k])) return { ok: true, marker: oldMarker, unchanged: true };

    // 按下标替换：撤销/重做都放回**原位**（标记顺序 = 绘制层叠顺序，追加到末尾会改变压叠）
    // 🔴 落盘挂在 put 里（2026-11-05，B1 真机抓到的）：以前只有 execute 之后那一句排保存，
    //    **撤销回调里没有** —— 改了标记再 Ctrl+Z，内存回去了、磁盘上还是新值，重开又回来。
    const put = (val) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const arr = [...(cur.markers || [])];
      const at = arr.indexOf(oldMarker);
      const pos = at >= 0 ? at : idx;
      if (pos < 0 || pos >= arr.length) return;
      arr[pos] = val;
      scenarios.value = {
        ...scenarios.value,
        [scenarioId]: { ...cur, markers: arr, updatedAt: new Date().toISOString() },
      };
      scheduleAutoSaveScenarios();
    };
    execute({
      type: 'update-marker',
      label: '编辑标记',
      undo: () => { put(oldMarker); },
      redo: () => { put(next); },
    });

    // 落盘由 put（undo/redo 共用）调度 —— 这里不再重复
    return { ok: true, marker: next };
  }

  function removeScenarioMarker(scenarioId, markerRef) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario' };
    const list = scenario.markers || [];
    // `markerRef` = id 或下标 —— 理由同 `removeScenarioLabel`：FMG 导入的 markers
    // 只有 `{x,y,name,type}`，**没有 id**，按 id 匹配会误删第一条无 id 的标记。
    const idx = typeof markerRef === 'number' ? markerRef : list.findIndex(m => m.id === markerRef);
    if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) return { ok: false, reason: 'no-target' };
    const oldMarker = list[idx];
    // 撤销放回**原位**（标记顺序 = 绘制层叠顺序）
    const spliceBack = () => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const arr = [...(cur.markers || [])];
      arr.splice(Math.min(idx, arr.length), 0, oldMarker);
      scenarios.value = { ...scenarios.value, [scenarioId]: { ...cur, markers: arr } };
      scheduleAutoSaveScenarios();     // 撤销也落盘（B1 2026-11-05）
    };
    execute({
      type: 'remove-marker',
      label: '删除标记',
      undo: () => { spliceBack(); },
      redo: () => {
        const cur = scenarios.value[scenarioId];
        if (!cur) return;
        const arr = [...(cur.markers || [])];
        const at = arr.indexOf(oldMarker);
        if (at >= 0) arr.splice(at, 1);
        else if (arr[idx] === oldMarker) arr.splice(idx, 1);
        scenarios.value = {
          ...scenarios.value,
          [scenarioId]: { ...cur, markers: arr, updatedAt: new Date().toISOString() },
        };
        scheduleAutoSaveScenarios();
      },
    });

    // 落盘已由 undo/redo 各自调度（同一条防抖）——不在这里再同步导出一次
    return { ok: true, removed: oldMarker };
  }

  // ============================================================
  // Import/Load
  // ============================================================
  
  /**
   * 剧本数据 → 画布（外部 `.json` 与知识库缓存两条来源共用）。
   * @param {object} data
   * @param {{fillMissingOnly?:boolean}} opts 见 `applyScenarioState`。
   *   🔴 **隐式**载入（进入“历史剧本”时读知识库缓存）必须传 `true`：
   *      默认的“新值赢”合并会覆盖项目里已有的剧本与底图（静默丢编辑）。
   */
  function importFromScenariosJson(data, opts = {}) {
    if (!guardWrite('导入剧本').ok) return null;
    // 外部 .json 可能是旧格式 → 走统一装载口（内部已含迁移）
    const r = applyScenarioState(data, { fresh: false, ...opts });
    // 只有真的改了内存才排保存：隐式载入在“无事可补”时是纯 no-op，
    // 不该把项目标脏、更不该触发一次写盘 + 备份轮转。
    if (r && r.ok && r.changed !== false) saveScenarios();
    return r;
  }

  /**
   * 将 Azgaar .map 中的政治/文化/宗教数据同步到指定行星的 mapData
   * 供 PlanetMap 渲染参考图层使用
   *
   * ⚠️ 字段映射（provinces → azgaarProvinces 等）在 `utils/planetMapBundle.buildAzgaarReferenceLayers`
   *    —— 行星视图的 `.map` 导入也要同一份口径，两处各写一份就会“同一个 .map 在两处导出不同 id”。
   */
  function importPlanetLayerData(planetId, data) {
    if (!guardWrite('导入 .map 图层').ok) return;
    if (!planetId || !data) return;
    const map = mapData.value?.[planetId];
    if (!map) return;

    const layers = buildAzgaarReferenceLayers(data);
    for (const [k, v] of Object.entries(layers)) map[k] = v;

    // 触发响应式更新
    mapData.value = { ...mapData.value, [planetId]: { ...map } };
    scheduleAutoSaveMap(planetId);
  }

  function loadScenarioState(data) {
    if (!data || typeof data !== 'object') return;
    if (data.baseMaps) baseMaps.value = data.baseMaps;
    if (data.scenarios) scenarios.value = normalizeScenarioDatesDict(data.scenarios);
    // 剧本集随容器一起装载；没有该字段 = 旧数据 → 清空（全部落默认组）
    if (data.groups !== undefined) scenarioGroups.value = sanitizeScenarioGroups(data.groups);
  }

  // ============================================================
  // 装载口（**唯一的日期迁移入口**）
  // ============================================================
  //
  // 🔴 为什么必须有这个函数：`changeYears` → `changeEvents` 的兼容是**读时迁移**，
  //    于是“要不要迁移”取决于**入口有没有想起来**。入口有三类，各自最容易漏：
  //      ① 打开项目（geodata.applyProjectToCanvas）
  //      ② 快照回滚 / 知识库快照还原（vaultSnapshot 里存的是旧格式）
  //      ③ 撤销栈回放（旧命令闭包捕获的是迁移**之前**的对象）
  //    漏掉任何一处，症状都是同一句：“我明明录过易主日期，时间轴上却全是合成值”（不报错）。
  //    所以装载一律走这里，而不是在各处各写一遍 normalize。
  //
  // ⚠️ `list` 可能是**数组**（时间轴）也可能是**字典**（项目文件里的 scenarios）——
  //    `normalizeScenarioDict` 保持同形往返。无改动的条目**保持原引用**
  //    （避免整表换新对象 → 触发无谓重渲染 / 让“就地改字段”的纪律失效）。

  /** 剧本字典/数组 → 迁移后的同形结果（带迁移点名） */
  function normalizeScenarioDatesDict(list) {
    // 2026-10-21（B v2）：装载口同时做**账本派生** —— `initialOwnership + changeEvents`
    // 是事实源，`ownership` 只是缓存；缓存不一致时按账本覆盖并留一条 warn（不静默）。
    // 2026-10-24（第 4 件第二刀续）：**`scenario.ledger` 优先** —— 否则"真源"只在写口成立，
    // 重开一次就会被一份陈旧缓存盖回去（手改文件 / 半途迁移 / 旧版本写盘都能造出这种文件）。
    const dated = normalizeScenarioDict(list).scenarios;
    const led = normalizeLedgerDict(dated);
    if (led.mismatched) {
      console.warn(`[ledger] ${led.mismatched} 个剧本的 ownership 与账本派生不一致，已按账本覆盖：`,
        led.mismatchIds.slice(0, 5));
    }
    if (led.ledgerMismatched) {
      console.warn(`[ledger] ${led.ledgerMismatched} 个剧本的缓存与**账本事件流**不一致，已按账本重算：`,
        led.ledgerMismatchIds.slice(0, 5));
    }
    return led.dict;
  }

  /**
   * 装载整份剧本状态（底图 + 剧本 + 切片书签）—— **所有剧本数据的唯一装载口**。
   *
   * @param {{baseMaps?:object, scenarios?:object, slicePoints?:Array}} data
   * @param {{fresh?:boolean, fillMissingOnly?:boolean}} opts 三种语义，**必须显式选一种**：
   *   · `fresh:true`      —— 整体替换（打开项目 / 知识库快照还原）。内存被入参完全接管。
   *   · `fillMissingOnly` —— **内存里已有的优先，只补缺**（知识库 → 画布的**隐式**载入）。
   *   · 两者都不给         —— 合并且**新值赢**（`{...旧, ...新}`）。这是**显式**导入
   *     外部剧本包（`.json`）的既有语义，按钮 title 就写着“合并：同 key 覆盖”。
   *
   * 🔴 `fillMissingOnly` 的存在理由（2026-10-06 修的**真缺陷**，不是洁癖）：
   *   `App.enterScenarioMode()` 在打开“历史剧本”时会从**知识库缓存**
   *   （`<库>/.sitian/scenarios.json`）载入并走合并。项目态下画布事实源是**项目文件**，
   *   而那条路径用的是“新值赢”的合并 → 库里同名的剧本与底图会**整体替换**项目里那一份，
   *   紧接着 `saveScenarios()` 把覆盖结果推给项目并落盘 =
   *   **用户一进“历史剧本”就把自己的剧本/底图编辑静默回退**（每次启动后第一次进入都会回退一次）。
   *   隐式载入的语义只能是“补缺”；要覆盖必须由用户在剧本工具栏**明确按下**导入按钮。
   *
   * ⚠️ 无改动时**保持原引用**（`fillMissingOnly` 分支无事可补就不换对象）——
   *    调用方据此判断“要不要排一次保存”，避免每次进“历史剧本”都把项目标脏 + 触发写盘与备份轮转。
   */
  function applyScenarioState(data, { fresh = false, fillMissingOnly = false } = {}) {
    if (!data || typeof data !== 'object') return { ok: false, error: '没有剧本数据' };
    const prevBaseMaps = baseMaps.value;
    const prevScenarios = scenarios.value;
    const prevSlicePoints = slicePoints.value;
    const prevGroups = scenarioGroups.value;
    // 剧本集（2026-10-25）：
    //  · fresh（打开项目 / 快照回滚）= 整体替换；没有该字段的旧项目 → 清空（= 全部落默认组）
    //  · merge（显式导入外部包）= 按 id 合并，同 id 以包里的名字为准
    //  · fillMissingOnly（知识库隐式载入）**一律不碰** —— 组是项目侧语义，知识库缓存里没有
    if (!fillMissingOnly) {
      if (data.groups !== undefined) {
        const incoming = sanitizeScenarioGroups(data.groups);
        if (fresh) {
          scenarioGroups.value = incoming;
        } else {
          const byId = new Map((scenarioGroups.value || []).map(g => [g.id, g]));
          for (const g of incoming) byId.set(g.id, g);
          scenarioGroups.value = sanitizeScenarioGroups([...byId.values()]);
        }
      } else if (fresh) {
        scenarioGroups.value = [];
      }
      // 孤儿组收编：剧本引用了组表里没有的 id → 补一个同名组（否则这条剧本在**所有组**里都不可见）
      scenarioGroups.value = adoptOrphanGroups(scenarioGroups.value, scenarios.value);
    }

    if (data.baseMaps) {
      if (fresh) {
        baseMaps.value = rawBaseMaps(data.baseMaps);
        // 🔴 浮雕底图**在装载这一秒就开始解码**（2026-12-03 实测）：放到画布第一帧再解码，
      //    回调一定排在"画省界/标签"那 1.5s 之后（39KB 的图也要 1568ms 才回来）——
      //    不是解码慢，是主线程没空。这里比第一帧早 1 秒以上，解码才来得及。
        try {
          for (const [k, bm] of Object.entries(data.baseMaps || {})) {
            if (bm && bm.reliefCache) warmReliefFromProject({ ...bm, heightmap: bm.heightmap || null });
          }
        } catch (e) { /* 预热失败不影响装载 */ }
      } else if (fillMissingOnly) {
        const missing = Object.keys(data.baseMaps).filter((k) => !(k in (baseMaps.value || {})));
        if (missing.length) {
          baseMaps.value = {
            ...baseMaps.value,
            ...rawBaseMaps(Object.fromEntries(missing.map((k) => [k, data.baseMaps[k]]))),
          };
        }
      } else {
        baseMaps.value = { ...baseMaps.value, ...rawBaseMaps(data.baseMaps) };
      }
    }
    if (data.scenarios) {
      const migrated = normalizeScenarioDatesDict(data.scenarios);
      if (fresh) {
        scenarios.value = migrated;
      } else if (fillMissingOnly) {
        const missing = Object.keys(migrated).filter((k) => !(k in (scenarios.value || {})));
        if (missing.length) {
          scenarios.value = { ...scenarios.value, ...Object.fromEntries(missing.map((k) => [k, migrated[k]])) };
        }
      } else {
        scenarios.value = { ...scenarios.value, ...migrated };
      }
    }
    // 切片点是**项目级**：
    //  · 整体替换语义下必须跟着走（否则切项目会串味）；没有该字段则清空；
    //  · 合并语义下追加（显式导入外部剧本包时把对方书签也带进来，UI 会显示数量）；
    //  · `fillMissingOnly`（知识库隐式载入）**一律不碰** —— 书签的家是项目文件，不是知识库缓存。
    if (!fillMissingOnly) {
      if (data.slicePoints !== undefined) {
        const pts = sanitizeSlicePoints(data.slicePoints);
        slicePoints.value = fresh ? pts : sanitizeSlicePoints([...(slicePoints.value || []), ...pts]);
      } else if (fresh) {
        slicePoints.value = [];
      }
    }
    return {
      ok: true,
      // 调用方用它决定“要不要排一次保存”：只有引用变了才算真的改了内存
      changed: baseMaps.value !== prevBaseMaps
        || scenarios.value !== prevScenarios
        || slicePoints.value !== prevSlicePoints
        || scenarioGroups.value !== prevGroups,
      baseMaps: Object.keys(baseMaps.value || {}).length,
      scenarios: Object.keys(scenarios.value || {}).length,
      slicePoints: (slicePoints.value || []).length,
      groups: (scenarioGroups.value || []).length,
    };
  }

  // ============================================================
  // Height Map Brush (v2 data-driven editing)
  // ============================================================

  // 手绘地形登记 / 重生成写回的纯函数在 `utils/handEdits.js`
  // （`handEditKey` / `mergeHandEdits` / `activeHandEdits` / `reapplyHandEdits`）——
  // 按世界坐标记，不按 grid 下标；Node 单测在 `unit/test_hand_edits.js`。

  function applyHeightBrush(baseMapKey, cx, cy, radius, strength, mode) {
    // ⚠️ 本函数**先改内存、后 execute**（涂抹期直接写 baseMaps）→ 只读态必须守函数首行，
    //    否则“拒绝”发生在数据已经改完之后（改了不落盘 = 静默丢数据）
    if (!guardWrite('高度笔刷').ok) return;
    if (!hasGrid(getHeightmapFor(baseMapKey))) return;

    const hm = getHeightmapFor(baseMapKey);
    const grid = hm.grid;
    // 热循环去响应式（2026-09-24）：`pts` 来自 baseMaps 的响应式对象，逐点读 `.x/.y`
    // 每次都要过 proxy trap；smooth 模式还会对每个命中格再全量扫一遍 pts（O(n²) 读）。
    // toRaw 只影响**读**的路径，写入仍走本地的 `newH` 副本 + 后续响应式赋值，语义不变。
    const pts = toRaw(grid.points);
    const spacing = grid.spacing || 14.4;
    const newH = new Float32Array(hm.h);
    const touched = [];

    // 性能优化：空间索引（构建一次，复用多次）
    if (!hm._spatialIndex) {
      const cellSize = spacing * 2;
      let minX = Infinity, minY = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const px = Array.isArray(pts[i]) ? pts[i][0] : pts[i].x;
        const py = Array.isArray(pts[i]) ? pts[i][1] : pts[i].y;
        if (px < minX) minX = px;
        if (py < minY) minY = py;
      }
      const cellMap = new Map();
      for (let i = 0; i < pts.length; i++) {
        const px = Array.isArray(pts[i]) ? pts[i][0] : pts[i].x;
        const py = Array.isArray(pts[i]) ? pts[i][1] : pts[i].y;
        const cxi = Math.floor((px - minX) / cellSize);
        const cyi = Math.floor((py - minY) / cellSize);
        const key = `${cxi},${cyi}`;
        if (!cellMap.has(key)) cellMap.set(key, []);
        cellMap.get(key).push(i);
      }
      hm._spatialIndex = { cellSize, minX, minY, cellMap };
    }

    const idx = hm._spatialIndex;
    const minCx = Math.floor((cx - radius - idx.minX) / idx.cellSize);
    const maxCx = Math.floor((cx + radius - idx.minX) / idx.cellSize);
    const minCy = Math.floor((cy - radius - idx.minY) / idx.cellSize);
    const maxCy = Math.floor((cy + radius - idx.minY) / idx.cellSize);

    for (let ci = minCx; ci <= maxCx; ci++) {
      for (let cj = minCy; cj <= maxCy; cj++) {
        const cell = idx.cellMap.get(`${ci},${cj}`);
        if (!cell) continue;
        for (const i of cell) {
          const px = Array.isArray(pts[i]) ? pts[i][0] : pts[i].x;
          const py = Array.isArray(pts[i]) ? pts[i][1] : pts[i].y;
          const dx = px - cx;
          const dy = py - cy;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist >= radius) continue;

          const falloff = brushFalloff(radius, dist);
          const delta = strength * falloff;

          if (mode === 'raise') {
            newH[i] = Math.min(100, newH[i] + delta);
          } else if (mode === 'lower') {
            newH[i] = Math.max(0, newH[i] - delta);
          } else if (mode === 'smooth') {
            let sum = 0, count = 0;
            for (let j = 0; j < pts.length; j++) {
              const qx = Array.isArray(pts[j]) ? pts[j][0] : pts[j].x;
              const qy = Array.isArray(pts[j]) ? pts[j][1] : pts[j].y;
              const ddx = qx - px, ddy = qy - py;
              if (Math.abs(ddx) < spacing * 1.5 && Math.abs(ddy) < spacing * 1.5) {
                sum += hm.h[j];
                count++;
              }
            }
            newH[i] = count > 0 ? sum / count : newH[i];
          } else if (mode === 'lake') {
            // 湖泊（2026-10-27，SP-1025 语义）：真实湖面是平的 —— 触及格统一压到 18/19
            // 两档（权重只定盆底/浅缘），松手后按 h 重标海陆；不触边的洼地自然成湖。
            newH[i] = lakeHeightForWeight(falloff);
          }
          if (newH[i] !== hm.h[i]) touched.push({ x: px, y: py, h: newH[i] });
        }
      }
    }

    // 重新派生温度/降水/生物群系
    // P2-4：小网格同步（一次 postMessage 往返的开销 ≥ 计算量本身），大网格把派生挪到 Worker。
    // 大网格时本帧先复用“上一条命令的派生数组”（派生是 h 的纯函数，短时陈旧无害），
    // 真值由 redo 里的 scheduleDerive 在 300ms 防抖后回写，主线程不再被 O(n) 循环占住。
    const canDefer = newH.length > getAsyncThreshold()
      && isWorkerAvailable()
      && !!(hm.temp && hm.prec && hm.biome)
      && hm.temp.length === newH.length
      && hm.prec.length === newH.length
      && hm.biome.length === newH.length;
    const derived = canDefer
      ? { temperature: hm.temp, precipitation: hm.prec, biome: hm.biome }
      : deriveLayers(newH, pts, null, null);
    const oldH = new Float32Array(hm.h);
    const oldTemp = hm.temp ? new Float32Array(hm.temp) : null;
    const oldPrec = hm.prec ? new Float32Array(hm.prec) : null;
    const oldBiome = hm.biome ? new Uint8Array(hm.biome) : null;
    // 手绘登记随笔画一起进 undo：撤销后 `handEdits` 也回到上一代
    const oldHand = Array.isArray(hm.handEdits) ? hm.handEdits : [];
    const newHand = mergeHandEdits(oldHand, touched);

    const cmd = {
      type: 'height-brush',
      baseMapKey,
      mode,
      label: mode === 'raise' ? '抬高地形' : mode === 'lower' ? '降低地形'
        : mode === 'lake' ? '挖湖泊' : '平滑地形',
      merge: (prev) => prev.type === 'height-brush' && prev.mode === mode && prev.baseMapKey === baseMapKey,
      undo: () => {
        // A1/M1b：改走 commitHeightmap —— 绑定行星时写行星那份，未绑定时写底图自己那份（与原表达式等价）。
        // touch:false 与改动前一致（原 undo 不打 updatedAt）
        commitHeightmap(baseMapKey, { ...hm, h: oldH, temp: oldTemp, prec: oldPrec, biome: oldBiome, handEdits: oldHand }, { touch: false });
      },
      redo: () => {
        commitHeightmap(baseMapKey, {
          ...hm,
          h: new Float32Array(newH),
          temp: derived.temperature,
          prec: derived.precipitation,
          biome: derived.biome,
          handEdits: newHand,
        });
        // P2-4：异步派生挂在 redo 内 —— execute() 首帧与后续 redo 都会走到，
        // 所以“撤销后再重做”同样能拿回正确派生值（否则重做会留下陈旧图层）。
        if (canDefer) {
          const epoch = (deriveEpoch[baseMapKey] = (deriveEpoch[baseMapKey] || 0) + 1);
          scheduleDerive(newH, (res) => {
            if (!res || deriveEpoch[baseMapKey] !== epoch) return; // 已被更新的命令取代
            const cur = getHeightmapFor(baseMapKey);
            if (!cur || !cur.h || cur.h.length !== res.n) return;
            // 派生数组直接回写（不进 undo 栈：它是 h 的纯函数、可随时重算；
            // undo/redo 闭包里各自持有自己那一代的值，回写只影响"当前"这一代）
            cur.temp = res.temperature;
            cur.prec = res.precipitation;
            cur.biome = res.biome;
            // R5：落盘通道必须按归属分流 —— 绑定行星后这份数据住在 mapData[pid]，
            //    排剧本保存等于没保存（行星侧要等下一次别的写动作才落盘 → 派生图层静默丢失）
            const ownerPid = boundPlanetId(baseMaps.value[baseMapKey]);
            if (ownerPid) scheduleAutoSaveMap(ownerPid);
            else scheduleAutoSaveScenarios();
          });
        }
      },
    };
    execute(cmd);

    scheduleAutoSaveScenarios();
  }

  // 生物群系 key → Uint8 编码
  const BIOME_KEY_INDEX = {
    ocean: 0, hot_desert: 1, cold_desert: 2, savanna: 3, grassland: 4,
    tropical_seasonal: 5, temperate_deciduous: 6, tropical_rainforest: 7,
    temperate_rainforest: 8, taiga: 9, tundra: 10, glacier: 11, wetland: 12,
  };

  function applyBiomeBrush(baseMapKey, cx, cy, radius, biomeKey) {
    // ⚠️ 本函数**先改内存、后 execute**（涂抹期直接写 baseMaps）→ 只读态必须守函数首行，
    //    否则“拒绝”发生在数据已经改完之后（改了不落盘 = 静默丢数据）
    if (!guardWrite('生物群系笔刷').ok) return;
    if (!hasGrid(getHeightmapFor(baseMapKey))) return;

    const hm = getHeightmapFor(baseMapKey);
    // 这里的循环是**全量遍历** pts（每次涂抹 O(n) 次 proxy 读）→ toRaw 收益最明显（2026-09-24）
    const pts = toRaw(hm.grid.points);
    const oldBiome = hm.biome ? new Uint8Array(hm.biome) : new Uint8Array(pts.length);
    const newBiome = new Uint8Array(oldBiome);
    const idx = BIOME_KEY_INDEX[biomeKey] ?? 0;

    for (let i = 0; i < pts.length; i++) {
      const px = Array.isArray(pts[i]) ? pts[i][0] : pts[i].x;
      const py = Array.isArray(pts[i]) ? pts[i][1] : pts[i].y;
      const dist = Math.sqrt((px - cx) ** 2 + (py - cy) ** 2);
      if (dist >= radius) continue;
      const falloff = brushFalloff(radius, dist);
      if (falloff < 0.1) continue;
      newBiome[i] = idx;
    }

    const cmd = {
      type: 'biome-brush',
      baseMapKey,
      biomeKey,
      label: '生物群系笔刷',
      merge: (prev) => prev.type === 'biome-brush' && prev.biomeKey === biomeKey && prev.baseMapKey === baseMapKey,
      undo: () => { commitHeightmap(baseMapKey, { ...hm, biome: oldBiome }, { touch: false }); },
      redo: () => { commitHeightmap(baseMapKey, { ...hm, biome: new Uint8Array(newBiome) }); },
    };
    execute(cmd);

    saveScenarios();
  }



  // ============================================================
  // Getters
  // ============================================================
  
  function getBaseMap(baseMapKey) { return baseMaps.value[baseMapKey]; }
  function getScenario(scenarioId) { return scenarios.value[scenarioId]; }
  function getScenariosByOwner(ownerKey) { return Object.values(scenarios.value).filter(s => s.ownerKey === ownerKey); }
  function getBaseMapsList() { return Object.values(baseMaps.value); }
  function getAllScenarios() { return Object.values(scenarios.value); }

  // ── 高度查询：取最近网格点 ──
  function addBaseMapBurg(baseMapKey, burg) {
    // 2026-10-08（B0）：补首行守卫 + 登记契约（此前是未登记写口）
    if (!guardWrite('放置聚落').ok) return;
    const baseMap = baseMaps.value[baseMapKey];
    if (!baseMap) return;

    execute({
      type: 'add-burg',
      label: '放置聚落',
      undo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMap,
            burgs: (baseMap.burgs || []).filter(b => b.id !== burg.id),
          },
        };
      },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...baseMap,
            burgs: [...(baseMap.burgs || []), burg],
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    // 🔴 2026-10-17 暮雨实测“点一下卡一下”：这里原来是**同步** `saveScenarios()` ——
    //    每画/删一条河都全量 `JSON.parse(JSON.stringify(整个项目载荷))`（真实项目 415 省 +
    //    2.7 万点 + 高度图 → 一次几百 ms 主线程阻塞）。高频小编辑一律走 300ms 防抖
    //    （`scheduleAutoSaveScenarios`），退出前 `flushSave()` 会兜底真正落盘。
    scheduleAutoSaveScenarios();
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 底图侧的河流 / 道路 CRUD（D，2026-10-11）
  //
  // 为什么必须补这一层（都是实测出来的，不是"顺手重构"）：
  //   ① **手画的河从来没落过盘**：组件里 `finishRiverDraft` 只把路径 push 进一个**组件本地数组**
  //      (`riverPaths`)，全仓没有任何一处把它写进 store —— 重开应用河就没了，还不报错。
  //   ② **手画的路绕过了 undo 与自动保存**：组件直接 `store.baseMaps = {...}`（手搓替换），
  //      这既不在撤销栈里，也不触发 `scheduleAutoSaveScenarios`，只能"碰巧"赶上别的保存。
  //   ③ 底图侧原本只有 `addBaseMapBurg` 一个"非省份"写口；河流/道路是同一类数据，该同一套规矩。
  //
  // 🔴 纪律：与省份编辑同源 —— 全部经 `execute()`（redo 内写、undo 回滚），首行 `guardWrite`。
  //    这样只读态被拦、Ctrl+Z 生效、落盘由 `saveScenarios()` 统一调度。
  // ══════════════════════════════════════════════════════════════════════════

  /** 往底图加一条河流（points 为世界坐标点列；至少 2 点） */
  function addBaseMapRiver(baseMapKey, river) {
    if (!guardWrite('绘制河流').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许写入河流' };
    const bm0 = baseMaps.value[baseMapKey];
    if (!bm0) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const pts = ((river && river.points) || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    if (pts.length < 2) return { ok: false, rejected: 'too-few-points', message: '河流至少要 2 个点' };
    const list = bm0.rivers || [];
    const item = {
      id: (river && river.id) || `river_${Date.now().toString(36)}_${list.length}`,
      name: (river && river.name) || `河流 ${list.length + 1}`,
      points: pts.map((p) => ({ x: p.x, y: p.y })),
      ...(Number.isFinite(Number(river && river.width)) ? { width: Number(river.width) } : {}),
      ...(Number.isFinite(Number(river && river.discharge)) ? { discharge: Number(river.discharge) } : {}),
      // T7/H2：速度→宽度因子（可选数组，与 points 等长；导入河/自动河没有）
      ...(Array.isArray(river && river.widthFactors)
        ? { widthFactors: river.widthFactors.filter((x) => Number.isFinite(Number(x))).slice(0, 4000) }
        : {}),
    };
    const before = bm0;
    execute({
      type: 'add-basemap-river',
      label: item.name,
      undo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: before }; },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: { ...before, rivers: [...(before.rivers || []), item], updatedAt: new Date().toISOString() },
        };
      },
    });
    scheduleAutoSaveScenarios();   // 防抖（高频小编辑；同 addBaseMapBurg 的注释）
    return { ok: true, id: item.id, count: list.length + 1 };
  }

  /** 删一条河流（按 id；找不到 → 明确回执，不静默） */
  function removeBaseMapRiver(baseMapKey, riverId) {
    if (!guardWrite('删除河流').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许改河流' };
    const bm0 = baseMaps.value[baseMapKey];
    if (!bm0) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const list = bm0.rivers || [];
    const idx = list.findIndex((r) => r && r.id === riverId);
    if (idx < 0) {
      return { ok: false, rejected: 'not-found', message: `这条河流不在这张底图上（id=${riverId}）—— 列表可能已经变了，请刷新后重试` };
    }
    const removed = list[idx];
    execute({
      type: 'remove-basemap-river',
      label: `删除${removed.name || '河流'}`,
      undo: () => {
        const cur = baseMaps.value[baseMapKey] || {};
        const next = [...(cur.rivers || [])];
        next.splice(Math.min(idx, next.length), 0, removed);      // 放回**原位**（渲染层叠顺序）
        baseMaps.value = { ...baseMaps.value, [baseMapKey]: { ...cur, rivers: next } };
      },
      redo: () => {
        const cur = baseMaps.value[baseMapKey] || {};
        if (!cur.rivers || !cur.rivers.some((r) => r && r.id === riverId)) return;   // 幂等：已不在则不动
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: { ...cur, rivers: cur.rivers.filter((r) => !(r && r.id === riverId)), updatedAt: new Date().toISOString() },
        };
      },
    });
    scheduleAutoSaveScenarios();   // 防抖 —— 连删多条时只做一次全量序列化（暮雨实测的卡顿源）
    return { ok: true, removed: removed.name || riverId };
  }

  /**
   * **批量**删河（框选 / 多选之后一次删掉）—— 与 `removeBaseMapRiver` 同一条口径，
   * 区别只有一个：**整批 = 一条撤销**（用户的心理模型是"我删了这次选中的 5 条"，
   * 不是"5 步操作"；分成 5 条 undo 的话要按 5 次 Ctrl+Z 才能回来）。
   *
   * @param {string} baseMapKey
   * @param {string[]} riverIds
   * @returns {{ok:true,count:number,removed:string[],missing:string[]}|{ok:false,rejected:string,message:string}}
   */
  function removeBaseMapRivers(baseMapKey, riverIds) {
    if (!guardWrite('删除河流').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许改河流' };
    const bm0 = baseMaps.value[baseMapKey];
    if (!bm0) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const ids = [...new Set((riverIds || []).filter((x) => typeof x === 'string' && x))];
    if (!ids.length) return { ok: false, rejected: 'no-ids', message: '没有要删的河流（先框选或点选几条）' };
    const list0 = bm0.rivers || [];
    const wanted = new Set(ids);
    const removed = list0.filter((r) => r && wanted.has(r.id));
    const missing = ids.filter((id) => !list0.some((r) => r && r.id === id));
    if (!removed.length) {
      return { ok: false, rejected: 'not-found', message: '选中的河流都不在这张底图上（列表可能已经变了）' };
    }
    const before = bm0;
    const removedIds = new Set(removed.map((r) => r.id));
    execute({
      type: 'remove-basemap-rivers',
      label: `删除 ${removed.length} 条河流`,
      undo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: before }; },
      redo: () => {
        const cur = baseMaps.value[baseMapKey] || {};
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...cur,
            // 保序：按原列表顺序过滤（渲染层叠顺序 = 数组顺序，不能靠 Set 重排）
            rivers: (cur.rivers || []).filter((r) => !(r && removedIds.has(r.id))),
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    scheduleAutoSaveScenarios();
    return { ok: true, count: removed.length, removed: removed.map((r) => r.name || r.id), missing };
  }

  /**
   * **批量**改河（一次撤销）：`patches = [{ id, patch }]` —— 裁海岸线这类"一次动作改多条"用它。
   * 语义与逐条 `updateBaseMapRiver` 一致（同样只认 `points`，同样走 `execute`），
   * 但**整批一条 undo**，且 `changed` 为 false 时**一条栈都不压**（空操作不污染撤销栈）。
   *
   * @returns {{ok:true,changed:number,ids:string[]}|{ok:false,rejected:string,message:string}}
   */
  function applyBaseMapRiverPatches(baseMapKey, patches) {
    if (!guardWrite('编辑河流').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许改河流' };
    const bm0 = baseMaps.value[baseMapKey];
    if (!bm0) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const list0 = bm0.rivers || [];
    const byId = new Map(list0.filter((r) => r && r.id).map((r) => [r.id, r]));
    const applied = [];
    for (const p of patches || []) {
      const old = p && byId.get(p.id);
      if (!old) continue;
      const next = { ...old, ...(p.patch || {}), id: old.id };
      if (next.points && !Array.isArray(next.points)) continue;
      if (next.points && next.points.length < 2) continue;      // 河至少要 2 点（与 add 同一口径）
      applied.push({ id: old.id, before: old, after: next });
    }
    if (!applied.length) return { ok: true, changed: 0, ids: [] };
    const before = bm0;
    const appliedById = new Map(applied.map((a) => [a.id, a.after]));
    execute({
      type: 'patch-basemap-rivers',
      label: `编辑 ${applied.length} 条河流`,
      undo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: before }; },
      redo: () => {
        const cur = baseMaps.value[baseMapKey] || {};
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...cur,
            rivers: (cur.rivers || []).map((r) => (r && appliedById.has(r.id) ? appliedById.get(r.id) : r)),
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    scheduleAutoSaveScenarios();
    return { ok: true, changed: applied.length, ids: applied.map((a) => a.id) };
  }

  /**
   * **一次动作 = 一条撤销**的河流批量写口（改 / 加 / 删三样一起，原子）。
   *
   * 🔴 2026-10-18 第十八修·三补这个口，是为了两件**产品里真的发生**的事：
   *   ① **河流橡皮**：擦断一条河 = “改这条（留下的第一段）+ 加几条（其余段）+ 删掉没被擦到的…
   *      不，是被擦干净的那些”。三个动作必须同进同退 —— 分成 3 条 undo 的话，用户按一次
   *      Ctrl+Z 只回一半，画面变成"半擦"的怪状态（本仓在 `applyBaseMapRiverPatches` 的注释里
   *      已经写明过这条心理模型：“我做了**一次**擦除”）。
   *   ② **画支流**：此前是 `addBaseMapRiver` + `updateBaseMapRiver` **两条 undo**
   *      （代码里诚实记着"要在数据层做成一条 undo 得加批量写口 —— 本轮没做"）。现在做了。
   *
   * 语义与逐条写口**逐字一致**（只认 `points`、`points` 少于 2 点不成立、`changed=0` 不压栈），
   * 顺序也钉死：**先删 → 再改 → 最后加**（同一条河被擦断时，剩下的段使用原 id，
   * 新段排到列表末尾；渲染层叠顺序 = 数组顺序，所以这个顺序是可见的，不能随意换）。
   *
   * @param {string} baseMapKey
   * @param {{patches?:Array<{id:string,patch:object}>, adds?:Array<object>, removes?:string[]}} edit
   * @returns {{ok:true,changed:number,updated:string[],added:string[],removed:string[]}
   *          |{ok:false,rejected:string,message:string}}
   */
  function applyBaseMapRiverEdit(baseMapKey, edit = {}) {
    if (!guardWrite('编辑河流').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许改河流' };
    const bm0 = baseMaps.value[baseMapKey];
    if (!bm0) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const list0 = bm0.rivers || [];
    const byId = new Map(list0.filter((r) => r && r.id).map((r) => [r.id, r]));
    const removeIds = [...new Set((edit.removes || []).filter((x) => typeof x === 'string' && byId.has(x)))];
    const removeSet = new Set(removeIds);
    const applied = [];
    for (const p of edit.patches || []) {
      const old = p && byId.get(p.id);
      if (!old || removeSet.has(old.id)) continue;               // 同一条既删又改 → 删赢（避免僵尸）
      const next = { ...old, ...(p.patch || {}), id: old.id };
      if (next.points && !Array.isArray(next.points)) continue;
      if (next.points && next.points.length < 2) continue;       // 与 add 同一口径：河至少 2 点
      applied.push({ id: old.id, after: next });
    }
    const stamp = Date.now().toString(36);
    const adds = [];
    let n = 0;
    for (const a of edit.adds || []) {
      const pts = ((a && a.points) || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
      if (pts.length < 2) continue;
      n += 1;
      adds.push({
        id: (a && a.id) || `river_${stamp}_${list0.length + n}`,
        name: (a && a.name) || `河流 ${list0.length + n}`,
        points: pts.map((p) => ({ x: p.x, y: p.y })),
        ...(Number.isFinite(Number(a && a.width)) ? { width: Number(a.width) } : {}),
        ...(Number.isFinite(Number(a && a.discharge)) ? { discharge: Number(a.discharge) } : {}),
        ...(Array.isArray(a && a.widthFactors)
          ? { widthFactors: a.widthFactors.filter((x) => Number.isFinite(Number(x))).slice(0, 4000) }
          : {}),
      });
    }
    const changed = removeIds.length + applied.length + adds.length;
    if (!changed) return { ok: true, changed: 0, updated: [], added: [], removed: [] };
    const before = bm0;
    const appliedById = new Map(applied.map((x) => [x.id, x.after]));
    execute({
      type: 'edit-basemap-rivers',
      label: removeIds.length && !adds.length ? `擦除 ${removeIds.length + applied.length} 处河流` : `编辑 ${changed} 条河流`,
      undo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: before }; },
      redo: () => {
        const cur = baseMaps.value[baseMapKey] || {};
        const kept = (cur.rivers || []).filter((r) => !(r && removeSet.has(r.id)));
        const mapped = kept
          .map((r) => (r && appliedById.has(r.id) ? appliedById.get(r.id) : r))
          .filter((r) => !(r && removeSet.has(r.id)));
        // 幂等：已加过的（同 id）不重复加 —— redo 可能被连续调用
        const have = new Set(mapped.filter((r) => r && r.id).map((r) => r.id));
        const toAdd = adds.filter((a) => !have.has(a.id));
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...cur,
            // 保序：删除/替换按原序过滤，新段追加在末尾（渲染层叠顺序 = 数组顺序）
            rivers: [...mapped, ...toAdd],
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    scheduleAutoSaveScenarios();
    return {
      ok: true,
      changed,
      updated: applied.map((x) => x.id),
      added: adds.map((x) => x.id),
      removed: removeIds,
    };
  }

  /**
   * 改一条**已有**的手画河（节点移动 / 加拐点 / 删单个节点 / 改宽·名）。
   *
   * 🔴 2026-10-17 补这个写口的原因（与 `insertNodeBetween` 那次同源，属同一个缺口）：
   *    底图侧此前只有 `add` 与 `remove` —— **没有 update**。于是“画完之后想微调”
   *    在数据层根本没有出口：拖节点、加拐点、删一个点，全都只能“删掉整条重画”，
   *    而重画会换 id/名字、丢掉调好的 width（这就是行星图早就有的 `updateRiver`）。
   *
   * 入口只有一条（`opts.removeNodeAt` 与 `patch.nodes` 互斥，见下方），
   * 全部走 `execute()`：一次编辑 = 一条 undo，`undo` 恢复 `before` 整份河流列表快照。
   *
   * @param {string} baseMapKey
   * @param {string} riverId
   * @param {object} patch           要改的字段（**`points`** / width / name …）
   * @param {{removeNodeAt?:number}} [opts]
   * @returns {{ok:true,changed:boolean,nodeCount?:number}|{ok:false,rejected:string,message:string}}
   *
   * ⚠️ **字段名是 `points` 不是 `nodes`**：底图河的唯一载荷口径由
   *    `normalizeBaseMapRivers` / `addBaseMapRiver` / `drawRiverPaths` 三方共同约定为
   *    `{ points:[{x,y}], width?, discharge? }`（行星图那边才叫 `nodes`）。
   *    传错的后果很隐蔽：**数据确实改了、画布一动不动**（渲染读的是 points）——
   *    本函数因此显式把 `nodes` 归一到 `points`，两个名字进来都能用。
   */
  function updateBaseMapRiver(baseMapKey, riverId, patch, opts = {}) {
    if (!guardWrite('编辑河流').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许改河流' };
    const bm0 = baseMaps.value[baseMapKey];
    if (!bm0) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const list0 = bm0.rivers || [];
    const idx = list0.findIndex((r) => r && r.id === riverId);
    if (idx < 0) {
      return { ok: false, rejected: 'not-found', message: `这条河流不在这张底图上（id=${riverId}）—— 列表可能已经变了，请刷新后重试` };
    }
    const old = list0[idx];
    const next = { ...old, ...(patch || {}), id: old.id };
    // 归一口径：进来的 `nodes` 一律落到 `points`（并抹掉另一个名字，避免"两份点列"）
    if (next.nodes && !next.points) next.points = next.nodes;
    delete next.nodes;
    if (next.points && !Array.isArray(next.points)) {
      return { ok: false, rejected: 'bad-points', message: 'points 必须是数组' };
    }

    // ── 删单个节点：与 patch.points 互斥（以 removeNodeAt 为准）────────────────
    // 为什么删点要在 store 内算：删点必须**从当前点列算起**。组件侧若自己先算再传 points，
    // 同一份数据就有两条算路（本项目反复踩过：改一处、另一处不变，且不报错）。
    const removeAt = Number(opts && opts.removeNodeAt);
    let removedPoint = null;
    if (Number.isInteger(removeAt) && removeAt >= 0) {
      const clean = (arr) => (arr || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
      const cur = clean(next.points || old.points);
      const clamped = Math.min(removeAt, cur.length - 1);
      removedPoint = cur[clamped];
      const kept = cur.filter((_, i) => i !== clamped);
      if (kept.length < 2) {
        return { ok: false, rejected: 'too-few-points', message: '这条河只剩 2 个点了 —— 再删就不成一条河，请直接删整条（Delete）' };
      }
      next.points = kept;
      // 线宽按**点数**分级（与 `addBaseMapRiver` 落库时同一口径）——
      // 否则删点会让“越长越宽”悄悄失真
      next.width = Math.max(0.4, Math.min(1.6, 0.3 + kept.length * 0.05));
    }

    if (JSON.stringify(next) === JSON.stringify(old)) return { ok: true, changed: false };

    // 整份河流列表快照当撤销档：与 `updateBaseMapBurg` 同款 ——
    // “就地只改这一条”在 undo 时无法还原**位置**（数组顺序 = 渲染层叠顺序）
    const before = bm0;
    execute({
      type: removeAt >= 0 ? 'remove-basemap-river-node' : 'update-basemap-river',
      label: next.name || old.name || '编辑河流',
      undo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: before }; },
      redo: () => {
        const cur = baseMaps.value[baseMapKey] || before;
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: {
            ...cur,
            rivers: (cur.rivers || []).map((r) => (r && r.id === riverId ? next : r)),
            updatedAt: new Date().toISOString(),
          },
        };
      },
    });
    scheduleAutoSaveScenarios();   // 防抖 —— 拖节点松手也是高频动作
    return {
      ok: true,
      changed: true,
      nodeCount: Array.isArray(next.points) ? next.points.length : undefined,
      ...(removedPoint ? { removed: { x: removedPoint.x, y: removedPoint.y } } : {}),
    };
  }

  /** 往底图加一条道路（样式由调用方给：color / width / dash / group） */
  function addBaseMapRoute(baseMapKey, route) {
    if (!guardWrite('绘制道路').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许写入道路' };
    const bm0 = baseMaps.value[baseMapKey];
    if (!bm0) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const pts = ((route && route.points) || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    if (pts.length < 2) return { ok: false, rejected: 'too-few-points', message: '道路至少要 2 个点' };
    const list = bm0.routes || [];
    const item = {
      id: (route && route.id) || `road_${Date.now().toString(36)}_${list.length}`,
      group: (route && route.group) || 'roads',
      name: (route && route.name) || `道路 ${list.length + 1}`,
      points: pts.map((p) => ({ x: p.x, y: p.y })),
      ...(route && route.style ? { style: route.style } : {}),
      ...(route && route.color ? { color: route.color } : {}),
      ...(Number.isFinite(Number(route && route.width)) ? { width: Number(route.width) } : {}),
      ...(route && Array.isArray(route.dash) ? { dash: route.dash } : {}),
    };
    const before = bm0;
    execute({
      type: 'add-basemap-route',
      label: item.name,
      undo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: before }; },
      redo: () => {
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: { ...before, routes: [...(before.routes || []), item], updatedAt: new Date().toISOString() },
        };
      },
    });
    scheduleAutoSaveScenarios();   // 防抖（同上）
    return { ok: true, id: item.id, count: list.length + 1 };
  }

  /** 删一条道路（按 id；找不到 → 明确回执） */
  function removeBaseMapRoute(baseMapKey, routeId) {
    if (!guardWrite('删除道路').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许改道路' };
    const bm0 = baseMaps.value[baseMapKey];
    if (!bm0) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const list = bm0.routes || [];
    const idx = list.findIndex((r) => r && r.id === routeId);
    if (idx < 0) {
      return { ok: false, rejected: 'not-found', message: `这条道路不在这张底图上（id=${routeId}）` };
    }
    const removed = list[idx];
    execute({
      type: 'remove-basemap-route',
      label: `删除${removed.name || '道路'}`,
      undo: () => {
        const cur = baseMaps.value[baseMapKey] || {};
        const next = [...(cur.routes || [])];
        next.splice(Math.min(idx, next.length), 0, removed);
        baseMaps.value = { ...baseMaps.value, [baseMapKey]: { ...cur, routes: next } };
      },
      redo: () => {
        const cur = baseMaps.value[baseMapKey] || {};
        if (!cur.routes || !cur.routes.some((r) => r && r.id === routeId)) return;
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: { ...cur, routes: cur.routes.filter((r) => !(r && r.id === routeId)), updatedAt: new Date().toISOString() },
        };
      },
    });
    scheduleAutoSaveScenarios();   // 防抖（同上）
    return { ok: true, removed: removed.name || routeId };
  }

  /**
   * 改一个聚落（D 同批补口：聚落编辑此前也是组件直改 store，绕开撤销与落盘调度）
   *
   * @param {object} [opts]
   * @param {Array} [opts.materialize] 这个 id 在底图上**还不存在**时，先把这批聚落落进来再改
   *   （2026-10-13“旧数据里的聚落”）。为什么需要：早期 `.map` 导入只把首都写进**剧本 markers**，
   *   底图侧根本没有 `burgs`，组件于是把 markers 派生出来当城镇**显示** —— 用户看得见、点得开编辑器，
   *   一按保存却报“这个聚落不在这张底图上”，等于**改不了**（2026-10-11 轮 1 留下的尾巴）。
   *
   *   🔴 与编辑**同一条 undo**：拆成两次 `execute` 后 Ctrl+Z 只退一半 —— 名字回退了、
   *      多出来的城镇还在（"半吊子状态"比不做更坏）。所以登记与改写在同一个 redo 里。
   */
  function updateBaseMapBurg(baseMapKey, burgId, patch, opts = {}) {
    if (!guardWrite('编辑聚落').ok) return { ok: false, rejected: 'readonly', message: '只读态不允许改聚落' };
    const bm0 = baseMaps.value[baseMapKey];
    if (!bm0) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const list = bm0.burgs || [];
    const idx = list.findIndex((b) => b && b.id === burgId);
    if (idx < 0) {
      const seeds = (Array.isArray(opts.materialize) ? opts.materialize : []).filter((b) => b && b.id);
      if (!seeds.length) return { ok: false, rejected: 'not-found', message: `这个聚落不在这张底图上（id=${burgId}）` };
      const ids = new Set(seeds.map((b) => String(b.id)));
      const patched = seeds.map((b) => (String(b.id) === String(burgId)
        ? { ...b, ...(patch || {}), id: b.id }
        : { ...b }));
      const mkAfter = () => {
        const cur = baseMaps.value[baseMapKey] || bm0;
        // 幂等：同名 id 先剔除再追加（重复点保存不会越攒越多）
        const kept = (cur.burgs || []).filter((b) => b && !ids.has(String(b.id)));
        return { ...cur, burgs: [...kept, ...patched], updatedAt: new Date().toISOString() };
      };
      execute({
        type: 'promote-legacy-burgs',
        label: `登记旧数据里的 ${seeds.length} 个聚落`,
        undo: () => {
          const cur = baseMaps.value[baseMapKey] || bm0;
          baseMaps.value = {
            ...baseMaps.value,
            [baseMapKey]: { ...cur, burgs: (cur.burgs || []).filter((b) => !(b && ids.has(String(b.id)))) },
          };
        },
        redo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: mkAfter() }; },
      });
      scheduleAutoSaveScenarios();   // 防抖（同上）
      return { ok: true, changed: true, materialized: seeds.length };
    }
    const old = list[idx];
    const next = { ...old, ...(patch || {}), id: old.id };
    if (JSON.stringify(next) === JSON.stringify(old)) return { ok: true, changed: false };
    const before = bm0;
    const mkAfter = () => {
      const cur = baseMaps.value[baseMapKey] || before;
      return {
        ...cur,
        burgs: (cur.burgs || []).map((b) => (b && b.id === burgId ? next : b)),
        updatedAt: new Date().toISOString(),
      };
    };
    execute({
      type: 'update-burg',
      label: `编辑聚落 ${old.name || ''}`.trim(),
      undo: () => {
        const cur = baseMaps.value[baseMapKey] || before;
        baseMaps.value = {
          ...baseMaps.value,
          [baseMapKey]: { ...cur, burgs: (cur.burgs || []).map((b) => (b && b.id === burgId ? old : b)) },
        };
      },
      redo: () => { baseMaps.value = { ...baseMaps.value, [baseMapKey]: mkAfter() }; },
    });
    scheduleAutoSaveScenarios();   // 防抖（同上）
    return { ok: true, changed: true };
  }

  function applyCultureBrush(baseMapKey, cx, cy, radius, cultureKey) {
    // ⚠️ 2026-10-08（B0）：本函数此前**既没有首行守卫、也没登记进写口契约** ——
    //    它是靠 `execute()` 的总闸门兜住的（功能没坏，但契约表看不见它，属结构性漏网）。
    //    补首行守卫的理由与 applyHeightBrush 一致：涂抹期的准备动作不该发生在拒绝之后。
    if (!guardWrite('文化笔刷').ok) return;
    const hm = getHeightmapFor(baseMapKey);
    if (!hasGrid(hm)) return;

    const pts = hm.grid.points;
    const oldCultures = hm.culture ? new Uint8Array(hm.culture) : new Uint8Array(pts.length);
    const newCultures = new Uint8Array(oldCultures);
    const idx = parseInt(cultureKey, 10) || 0;

    for (let i = 0; i < pts.length; i++) {
      const px = Array.isArray(pts[i]) ? pts[i][0] : pts[i].x;
      const py = Array.isArray(pts[i]) ? pts[i][1] : pts[i].y;
      const dist = Math.hypot(px - cx, py - cy);
      if (dist >= radius) continue;
      const falloff = brushFalloff(radius, dist);
      if (falloff < 0.1) continue;
      newCultures[i] = idx;
    }

    execute({
      type: 'culture-brush',
      baseMapKey,
      cultureKey,
      label: '文化笔刷',
      merge: (prev) => prev.type === 'culture-brush' && prev.cultureKey === cultureKey && prev.baseMapKey === baseMapKey,
      undo: () => { commitHeightmap(baseMapKey, { ...hm, culture: oldCultures }, { touch: false }); },
      redo: () => { commitHeightmap(baseMapKey, { ...hm, culture: new Uint8Array(newCultures) }); },
    });
    saveScenarios();
  }

  function applyReligionBrush(baseMapKey, cx, cy, radius, religionKey) {
    if (!guardWrite('宗教笔刷').ok) return;   // 同上（2026-10-08，B0）
    const hm = getHeightmapFor(baseMapKey);
    if (!hasGrid(hm)) return;

    const pts = hm.grid.points;
    const oldReligions = hm.religion ? new Uint8Array(hm.religion) : new Uint8Array(pts.length);
    const newReligions = new Uint8Array(oldReligions);
    const idx = parseInt(religionKey, 10) || 0;

    for (let i = 0; i < pts.length; i++) {
      const px = Array.isArray(pts[i]) ? pts[i][0] : pts[i].x;
      const py = Array.isArray(pts[i]) ? pts[i][1] : pts[i].y;
      const dist = Math.hypot(px - cx, py - cy);
      if (dist >= radius) continue;
      const falloff = brushFalloff(radius, dist);
      if (falloff < 0.1) continue;
      newReligions[i] = idx;
    }

    execute({
      type: 'religion-brush',
      baseMapKey,
      religionKey,
      label: '宗教笔刷',
      merge: (prev) => prev.type === 'religion-brush' && prev.religionKey === religionKey && prev.baseMapKey === baseMapKey,
      undo: () => { commitHeightmap(baseMapKey, { ...hm, religion: oldReligions }, { touch: false }); },
      redo: () => { commitHeightmap(baseMapKey, { ...hm, religion: new Uint8Array(newReligions) }); },
    });
    saveScenarios();
  }

  function getHeightAt(baseMapKey, worldX, worldY) {
    // 🐞 旧实现漏了 `pts` 的定义就直接 `pts[i]` —— 一旦本函数被调用即 ReferenceError
    //    （而且没有任何 UI 回执）。这里补上定义，并加网格存在性防御（2026-09-24 修）。
    const hmSelf = getHeightmapFor(baseMapKey);
    const grid = hmSelf?.grid;
    const pts = grid?.points;
    if (!Array.isArray(pts) || pts.length === 0) return null;
    const spacing = grid.spacing || 14.4;
    const h = hmSelf.h;
    let bestI = -1;
    let bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const px = Array.isArray(pts[i]) ? pts[i][0] : pts[i].x;
      const py = Array.isArray(pts[i]) ? pts[i][1] : pts[i].y;
      const d = Math.hypot(px - worldX, py - worldY);
      if (d < bestD) { bestD = d; bestI = i; }
    }
    if (bestI < 0 || bestD > spacing) return null;
    return {
      h: h[bestI],
      temp: hmSelf.temp?.[bestI],
      prec: hmSelf.prec?.[bestI],
      biome: hmSelf.biome?.[bestI],
    };
  }

  // ============================================================
  // River Generation (v2)
  // ============================================================

  /** 陆地掩膜缓存（按 terrain 引用；同一份省集不可能"内容变了引用没变"） */
  let landMaskCacheRef = null;
  let landMaskCache = null;
  function landMaskFor(terrain) {
    if (landMaskCacheRef === terrain && landMaskCache) return landMaskCache;
    landMaskCache = buildLandMask(terrain);
    landMaskCacheRef = terrain;
    return landMaskCache;
  }

  function generateRivers(baseMapKey, opts = {}) {
    // 🔴 2026-10-14 重写：旧实现是“每个源头格全表扫描找最低邻居”= O(源头 × 格数 × 步数)。
    //    真实底图实测量级（desite 9975 格 / 399 源头；行星 26910 格 / 281 源头，
    //    单点全表 7.46 ms）→ **分钟级**，而它是同步跑的：点下按钮主线程就不再响应，
    //    用户看到"毫无征兆直接卡住"。算法与口径全部搬到纯函数层 `utils/riverTrace.js`
    //    （有独立的 Node 单测），这里只负责“取哪份高度图 + 注入陆地判定”。
    //
    // 🔴 2026-10-14 第二修（用户实测“河流依旧随机出海”）：把**陆地判定**注入追踪器，
    //    源头必须离海 ≥ 2 格。高程是格心采样，海岸线从格子里穿过 → 一批泡在水里的格子
    //    高度 ≥ 20，够高时就被当源头，河道从海边起步直接射进大洋。判定用省份多边形
    //    （= 画布上真正画出来的陆地；`utils/coastline.js` 的同一份实现，掩膜按 terrain
    //    引用缓存，不会每次点按钮都重建 415 个环的索引）。
    const hm = getHeightmapFor(baseMapKey);
    let hmForTrace = hm;
    let synthesized = null;
    if (!hasGrid(hm)) {
      // 🔴 2026-10-17 第八修·改向（暮雨原话：“司天自身的编辑能力必须过硬，
      //    **不要指望靠用户导出高度数据地图来救河流生成**”）。
      //    旧行为：`!hasGrid(hm)` → 直接 `no-heightmap` 拒绝。
      //    后果：用户在司天里自己画了一块大陆（有省份多边形 = 有陆地），点“自动河流”
      //    却被告知"没有地形"—— 等于核心能力只对**外部导入**的地图可用。
      //    现在：**按陆地轮廓推演一份地形**（`utils/terrainSynthesis.js`）当作追踪输入。
      //    ⚠️ 只读推演、**不写数据**（不碰 commitHeightmap / undo 栈）—— 用户没要求造地形，
      //       就不该悄悄改他的底图；回执里如实说明"这是按轮廓推的"。
      //    ⚠️ 想真正落库（进 undo、能被笔刷再编辑），走下面独立的
      //       `synthesizeBaseMapTerrain()`，那是**显式**动作。
      const terrain = baseMaps.value[baseMapKey]?.terrain;
      const mask = Array.isArray(terrain) && terrain.length ? landMaskFor(terrain) : null;
      synthesized = synthesizeTerrain(terrain, toSynthesisOptions({}, {
        isLand: mask ? mask.lookup : undefined,
      }));
      if (!synthesized) {
        return {
          rivers: [], ok: false, reason: 'no-terrain',
          message: '这张底图既没有地形高度图、也没有画好的陆地 —— 自动河流不知道从哪里流起。'
            + ' 先用“自由绘制 / 套索”画出一块大陆，再点自动河流。',
        };
      }
      hmForTrace = synthesized;
    }
    const passed = { ...opts };
    if (!passed.isLand) {
      const terrain = baseMaps.value[baseMapKey]?.terrain;
      if (Array.isArray(terrain) && terrain.length) passed.isLand = landMaskFor(terrain).lookup;
    }
    const r = traceRivers(hmForTrace, passed);
    // `synthesized` 透传给 UI：回执必须说清"地形是按轮廓推的"，不能让人以为数据里有地形
    return { ...r, ok: true, ...(synthesized ? { synthesized } : {}) };
  }

  /**
   * **按陆地轮廓生成并落库一份地形高度图**（2026-10-17 第八修·改向；2026-10-25 P0-1 参数化）。
   *
   * 与 `generateRivers` 里那次"临时推演"的区别：这是**显式动作**，结果写进底图
   * （走 `commitHeightmap` = 一条 undo），此后：
   *   · “底图图层 → 地形高度 / 陆海底色”能看见地形；
   *   · 地形笔刷 / 平滑 / 分辨率调整 / 自动河流全都正常工作；
   *   · 用户可以在推演结果上继续手改（推演只是个**起点**，不是最终答案）。
   *
   * 为什么需要它（暮雨 2026-10-17）：“不要指望靠用户导出高度数据地图来救河流生成”——
   * 自建底图必须有本地起点：画完大陆 → 一键有地形 → 有河 → 再手调。
   *
   * P0-1（2026-10-25）三处变化，都是把"只能撞运气"变成"能调、能复现"：
   *   ① `opts.params` 从参数面板进来（种子/起伏/山脉/高原/裂谷/精度），**唯一映射口**
   *      是 `toSynthesisOptions()`。**不传 = 0.4.0 的硬编码行为逐字节不变**
   *      （`test_terrain_params.js` 用改版前抓的 sha256 黄金值守）。
   *   ② **气候同一笔落库**（P0-3）：推演完立刻用真实纬度 + 离岸距离派生 temp/prec/biome，
   *      不再是"生成完还要另点一次重算，而那次传的是 null, null"（群系只由高度决定）。
   *   ③ 回执带参数摘要：用户看不到"这次是什么种子"，就无法复现，也无法判断该不该留。
   *
   * @returns {{ok:boolean, reason?:string, message:string, cellCount?:number, spacing?:number}}
   */
  /**
   * **地形目标**（A6，2026-10-29）：同一套“按轮廓推演地形”要能用在**两种容器**上 ——
   * 剧本底图（`baseMaps[key]`）与行星（`mapData[planetId]`）。
   *
   * 两者的差别只有三处：轮廓多边形从哪读、高度图从哪读/写、保存排给谁。
   * 把这三处收进本函数，其余（陆地掩膜 / 推演 / 手绘搬移 / 气候派生 / 一条 undo / 回执文案）
   * **只有一份实现**（`synthesizeTerrainInto`）—— 复制第二份的下场是"改一处另一处不变"。
   *
   * @param {{kind:'basemap',key:string}|{kind:'planet',planetId:string}} target
   * @returns {{ok:true, kind, id, subject, writeLabel, commandType, commandLabel,
   *            terrain, heightmap, save()}|{ok:false, reason, message}}
   *          ⚠️ 写入不在这里（`commitHeightmap` 这个写口只能出现在**有守卫**的函数体内，
   *          否则 writeGate 的反向扫描会把"只做解析"的函数当成写口）。
   */
  function resolveTerrainTarget(target) {
    const t = typeof target === 'string' ? { kind: 'basemap', key: target } : (target || {});
    if (t.kind === 'planet') {
      const pid = String(t.planetId || '');
      const md = pid ? mapData.value[pid] : null;
      if (!md) {
        return { ok: false, reason: 'no-planet', message: '先打开一颗有地图数据的行星（没有可写的目标）' };
      }
      return {
        ok: true,
        kind: 'planet',
        id: pid,
        subject: '这颗行星',
        writeLabel: '按轮廓生成行星地形',
        commandType: 'synthesize-planet-terrain',
        commandLabel: '按轮廓生成地形（行星）',
        terrain: md.terrain,
        heightmap: md.heightmap || null,
        // 行星侧不走"底图 → 绑定行星"的代理写口；写到行星自己那份上（写入实现在
        // `synthesizeTerrainInto` 里统一分派 —— 这样写口的字面量只出现在有守卫的函数体内，
        // 不会让 writeGate 的反向扫描把一个"只做解析"的函数当成写口）。
        save: () => scheduleAutoSaveMap(pid),
      };
    }
    const key = String(t.key || '');
    const bm = baseMaps.value[key];
    if (!bm) return { ok: false, reason: 'no-basemap', message: '先选一张底图' };
    return {
      ok: true,
      kind: 'basemap',
      id: key,
      subject: '这张底图',
      writeLabel: '按轮廓生成地形',
      commandType: 'synthesize-terrain',
      commandLabel: '按轮廓生成地形',
      terrain: bm.terrain,
      // 绑定行星时读的是行星那份；写也经 `commitHeightmap` 写回真值那一侧（A1 的唯一写口）
      heightmap: getHeightmapFor(key),
      save: () => saveScenarios(),
    };
  }

  function synthesizeBaseMapTerrain(baseMapKey, opts = {}) {
    const t = resolveTerrainTarget({ kind: 'basemap', key: baseMapKey });
    if (t.ok === false) return { ok: false, reason: t.reason, message: t.message };
    return synthesizeTerrainInto(t, opts);
  }

  /**
   * **行星侧“按轮廓生成地形”**（A6，2026-10-29）：与底图侧**同一个**推演/手绘/气候实现。
   *
   * 为什么需要它：行星侧一直**有** `mapData[planetId].heightmap`（高度笔刷 / 群系 / 通道笔刷都在用），
   * 但**没有"从轮廓推演一份"的入口** —— 只有 `usePlanetHeightBrush.ensureHeightmap`（按多边形
   * elevation 估个底稿，只在损坏/首次时跑）。于是行星地图永远只能靠导入 `.map` 才有地形，
   * “地形生成参数面板”那套（种子/山脉/高原/裂谷 + 候选缩略图）在行星侧完全够不着。
   */
  function synthesizePlanetTerrain(planetId, opts = {}) {
    const t = resolveTerrainTarget({ kind: 'planet', planetId });
    if (t.ok === false) return { ok: false, reason: t.reason, message: t.message };
    return synthesizeTerrainInto(t, opts);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // N3a-1（2026-11-02）：生成账本 —— 容器“取 / 写”各一份实现
  //   底图 → `baseMaps[key].provenance`；行星 → `mapData[pid].provenance`
  //   （两种容器都必须能存：A6 之后同一条推演链服务两个目标，账本不能只记一半）。
  //   ⚠️ 只在这里拼容器对象：散落的 `{...bm, provenance}` 写两处，改一处另一处就不变。
  //   ⚠️ 记录本身仍是**标量**（见 utils/genProvenance.js），不存高度图/省份数组。
  // ══════════════════════════════════════════════════════════════════════════

  /** 读该目标的账本数组（**只读**；没有就返回空数组，不写任何东西） */
  function genProvenanceOf(t) {
    const bag = t.kind === 'planet' ? mapData.value[t.id] : baseMaps.value[t.id];
    return (bag && Array.isArray(bag.provenance)) ? bag.provenance : [];
  }

  /** 写该目标的账本数组（不加 undo；undo/redo 各调一次） */
  function writeGenProvenance(t, list) {
    const next = Array.isArray(list) ? list : [];
    if (t.kind === 'planet') {
      const cur = mapData.value[t.id];
      if (!cur) return;
      mapData.value[t.id] = { ...cur, provenance: next };
      scheduleAutoSaveMap(t.id);
      return;
    }
    const cur = baseMaps.value[t.id];
    if (!cur) return;
    baseMaps.value = { ...baseMaps.value, [t.id]: { ...cur, provenance: next } };
  }

  /** 账本记录里的 `key`：底图用底图键，行星加前缀（`planet:<id>`）——同一份账里看得清容器 */
  const provenanceKeyOf = (t) => (t.kind === 'planet' ? `planet:${t.id}` : String(t.id));

  /**
   * 推演 + 落库（**唯一实现**，写口在这里，`guardWrite` 守首行）。
   * @param {object} t `resolveTerrainTarget` 的产物（`ok:true` 那份）
   */
  function synthesizeTerrainInto(t, opts = {}) {
    if (!guardWrite(t.writeLabel).ok) return { ok: false, reason: 'readonly', message: '只读：未打开项目' };
    // 写入分派：底图走 `commitHeightmap`（绑定行星时自动写行星那份）；行星直接写自己那份。
    // 两种目标**同样进 undo**（`execute` 的 undo/redo 只调这一个函数）。
    const writeHeightmap = (hm, meta = {}) => {
      if (t.kind === 'planet') {
        const cur = mapData.value[t.id];
        if (!cur) return;
        mapData.value[t.id] = {
          ...cur,
          heightmap: hm,
          ...(meta.touch === false ? {} : { updatedAt: new Date().toISOString() }),
        };
        scheduleAutoSaveMap(t.id);
        return;
      }
      commitHeightmap(t.id, hm, meta);
    };
    if (hasGrid(t.heightmap) && !opts.force) {
      return {
        ok: false, reason: 'has-terrain',
        message: `${t.subject}已经有地形高度图了 —— 再生成会覆盖它（想覆盖请显式确认）。`
          + ' 想从零重来，先检查现有地形，或新建一张地图。',
      };
    }
    const terrain = t.terrain;
    const mask = Array.isArray(terrain) && terrain.length ? landMaskFor(terrain) : null;
    const norm = normalizeTerrainParams(opts.params || {});
    // 河网阈值（2026-11-08）：默认 0 = 空对象（一个键都不传 → 老行为逐字节不变）。
    // 河构建与回执共用这一份（别在回执里另算一遍，否则“说的”和“用的”会漂）。
    const riverOpts = toRiverOptions(norm.params);
    // B 阶段 2（2026-10-29）：`opts.heightmap` = **已经生成好的**高度图（FMG 模板管线）。
    // 给了它就不再"按轮廓推演"，但**后面整条链路完全一样**（手绘搬移 / 气候同一笔 / 一条 undo）——
    // 这样 FMG 只是"另一个源头"，不是一个新写口。
    const provided = (opts.heightmap && hasGrid(opts.heightmap)) ? opts.heightmap : null;
    const syn = provided || synthesizeTerrain(terrain, toSynthesisOptions(norm.params, {
      isLand: mask ? mask.lookup : undefined,
      cellSize: opts.cellSize,
    }));
    if (!syn) {
      return {
        ok: false, reason: 'no-terrain',
        message: `${t.subject}还没有画好的陆地 —— 先画出轮廓再生成地形。`,
      };
    }
    // ── 地形特征级锁定（2026-10-27，SP-1025 语义）────────────────────────────
    // 同 seed 重生成 → 把手绘格按坐标写回新底稿；换 seed = 全新世界，手绘如实丢弃。
    const prev = t.heightmap;
    const prevHand = activeHandEdits(prev);
    const genSeed = opts.genSeed == null ? norm.params.seed : opts.genSeed;
    const sameSeed = !prev || !Number.isFinite(prev.genSeed) || prev.genSeed === genSeed;
    // “重生成保留手绘”开关（2026-10-28，补 §3.2 欠账）：默认开；关掉 = 按用户明确选择丢弃手绘。
    // 之前这里恒开 —— 用户想"彻底重来"时只能先把地形笔刷涂回去，等于没有出口。
    const keepHand = opts.keepHandEdits !== false;
    let handKept = [];
    if (keepHand && prevHand.length && sameSeed) {
      // 网格是否同一张：按轮廓推演是"同一张网格"（逐点同坐标）；FMG 是**整张换掉**（图幅/格距都变）
      // → 走图幅相对位置搬（与造陆同一条 `transferHandEdits`）。
      handKept = provided
        ? transferHandEdits(syn, prev, prevHand, { seaLevel: SEA_LEVEL }).kept
        : reapplyHandEdits(syn, prevHand).kept;
    }
    syn.handEdits = handKept;
    syn.genSeed = genSeed;
    // 记图幅（FMG 分支）：下次重生成沿用同一框，手绘的相对位置才稳定
    if (opts.genBBox && ['minX', 'minY', 'maxX', 'maxY'].every((k) => Number.isFinite(opts.genBBox[k]))) {
      syn.genBBox = { ...opts.genBBox };
    }
    if (opts.selection) syn.fmg = { ...opts.selection };
    // ── P0-3：气候与高度**同一笔**写进 undo ──────────────────────────────────
    // 只改高度、把气候留给"重算派生图层"是旧链路的坑：那一步传的是 null,null，
    // 于是同一份地形上"寒带针叶林"和"热带雨林"可以出现在同一纬度（群系只由高度决定）。
    const climate = buildClimateInputs(syn.h, syn.grid, toClimateOptions(norm.params));
    const derivedLayers = deriveLayers(
      syn.h,
      syn.grid.points,
      climate.lat ? (_pt, i) => climate.lat[i] : null,
      climate.ocean ? (_pt, i) => climate.ocean[i] : null,
    );
    // ── 气候判湖（2026-11-08，卡「干旱盆地（playa/盐湖）：判湖要读降水」）───────────────
    // 几何判定（面积 + 深度）不知道“水从哪来”：雨林里一个浅坑成湖、沙漠里一个更深的盆地反而不成湖。
    // 这里在**气候刚算出来**的位置按降水 + 温度把湖分档（唯一实现在 `utils/lakes.js`）：
    //   淡水湖原样保留；**又热又干**的湖要么标 `saline`（面积门槛按缺水量放大），要么丢掉。
    //   ⚠️ 温度必传：本项目的降水口径让高寒区天生“降水低”，只按降水判会把高原湖删光。
    // **只降级、不新建**；`prec` 拿不到时行为一字不变。
    const lakeClimate = classifyLakesByClimate(syn.lakes, derivedLayers.precipitation, {
      temp: derivedLayers.temperature,
    });
    const payload = {
      ...syn,
      temp: derivedLayers.temperature,
      prec: derivedLayers.precipitation,
      biome: derivedLayers.biome,
      // 纬度跨度随这份高度图落盘：之后“重算派生图层”按同一个跨度算，
      // 否则"生成时 ±60°、重算时 ±90°"会让用户以为地形自己变了（静默不一致）。
      climateSpec: { latitudeSpanDeg: climate.latitudeSpanDeg },
    };
    // 分类后的湖只在**有条目**时才写这个键：空了就与“没有湖”同形状（老载荷不因此多一个空数组）
    if (lakeClimate.lakes.length) payload.lakes = lakeClimate.lakes;
    else delete payload.lakes;
    const had = hasGrid(prev);
    // 🔴 2026-10-17 第八修·再修（用户实测：“现在地图上的改动全都无法撤销，撤销是灰色的”）：
    //    第一版我在这里**直接调 `commitHeightmap`**，没有套 `execute()` ——
    //    那是本项目明令禁止的写法（`undo.js` 的契约：数据修改必须发生在 redo 回调里）。
    //    后果：这次写盘**不进 undo 栈**，而且它与 undo 栈里记录的"旧高度图"对不上，
    //    用户随后就发现“撤销灰了、什么都没法撤”。
    //    现在按 `smoothBaseMapHeightmap` 的同一套写法收口：
    //      · `undo` 把**原来那份**（可能是 null）填回去，`touch:false` 不打时间戳；
    //      · `redo` 写入推演结果；
    //      · 之后 `saveScenarios()`。
    // ── N3a-1（2026-11-02）：**生成即录账本**（与高度图同一条命令）─────────────────
    // 旧值必须在 `execute` 之前抓（execute 内部立刻调 redo → 一切写入都发生在之后）。
    // ── 生成阶段把**河**一起做掉（2026-11-04；暮雨：“编辑器只做少量精修，生成阶段要搞定绝大部分”）──
    // 以前：生成地形只写高度图，河要用户再点一次“自动河流”，而且那只是**叠加层、不落盘** ——
    // 重开项目就没了。现在同一个 undo 命令里同时写 heightmap + rivers：
    //   撤销 → 高度图与河一起回到生成前；重做 → 一起写回。
    // 阈值与面板“河源汇流 60”同口径：MIN_FLUX_TO_FORM_RIVER(30) + 60×1.5 = 120。
    let riversAfter = null;
    if (t.kind !== 'planet' && opts.rivers !== false) {
      try {
        const net = buildRiverNetwork(
          // 🔴 2026-12-03 修（用户："气候和地形都做完了吗？河流不应该跟那些东西联动吗？"）：
          //    这里原来只传 `{ grid, h, lakes }` —— 气候刚在上面算出来、就躺在 `payload` 里，
          //    却**没交给河网生成器**。`buildRiverNetwork` 的口径是"降水当 flux 权重"
          //    （`hm.prec` 全 0 时按均匀降雨兜底），所以生成出来的 656 条河**与降水无关**：
          //    实测 sample 落库数据 corr(width, 沿线降水) = 0.022，干湿两半的河格覆盖
          //    36.8% / 47.7%（几乎一样）。同一份地形喂上 prec 后：干区 25.4%、湿区 64.4%，
          //    全干区起河的条数 214 → 141。这一行就是"气候→河流"的唯一接线点。
          { grid: payload.grid, h: payload.h, lakes: payload.lakes, temp: payload.temp, prec: payload.prec, biome: payload.biome },
          // 河网阈值（2026-11-08）：面板上那两个可选门槛 —— **默认 0 时一个键都不传**，
          // 所以“老参数重新生成”仍然逐字节一致（`toRiverOptions` 的注释里写了为什么）。
          { minFlux: MIN_FLUX_TO_FORM_RIVER + 90, ...riverOpts },
        );
        // 2026-11-05：落库前裁到海岸线（掩膜与渲染同一个 `landMaskFor`，避免两套陆地定义）
        riversAfter = toStoredRivers(net, { isLand: mask ? mask.lookup : undefined });
      } catch (e) {
        riversAfter = null;
      }
    }
    const riversBefore = (baseMaps.value[t.id] && baseMaps.value[t.id].rivers) || [];
    // ── 生成阶段把**地形注记**一起做掉（2026-11-04，与河同一笔）────────────────────
    // 只补空：某种注记（山系 / 海域 / 平原）只要已有条目，这一种就一条都不加 ——
    // 用户给三条山脉起过名，说明“这一带的山他自己认过”，再塞自动名字只会让他再删一遍。
    // 行星侧没有 terrainLabels 容器（注记只属于剧本底图）→ 跳过。
    let labelsAfter = null;
    let labelsBefore = [];
    if (t.kind !== 'planet' && opts.labels !== false) {
      labelsBefore = (baseMaps.value[t.id] && Array.isArray(baseMaps.value[t.id].terrainLabels))
        ? baseMaps.value[t.id].terrainLabels : [];
      try {
        const gen = buildAutoTerrainLabels(payload, { seed: genSeed, seaLevel: SEA_LEVEL });
        const merged = mergeAutoTerrainLabels(labelsBefore, gen.labels);
        // 没有新增就不进 undo（否则一次“生成”会多出一条空注记命令）
        labelsAfter = JSON.stringify(merged) !== JSON.stringify(labelsBefore) ? merged : null;
      } catch (e) {
        labelsAfter = null;
      }
    }
    const provenanceBefore = genProvenanceOf(t);
    const genRecord = makeGenRecord({
      kind: 'terrain',
      key: provenanceKeyOf(t),
      params: {
        ...norm.params,
        // 图幅是推演的独立入参（FMG 分支整张换网格）→ 不记就重放不出同一张地形
        ...(opts.genBBox && isValidBBox(opts.genBBox) ? { bbox: { ...opts.genBBox } } : {}),
        // 源头也要记：`contour` = 按轮廓推演，`fmg` = 模板高度图（同一条落库链，两种来源）
        source: provided ? 'fmg' : 'contour',
        ...(provided && opts.selection ? { fmg: { ...opts.selection } } : {}),
      },
      seed: genSeed,
      result: terrainSummary(syn),
    });
    const provenanceAfter = appendGenRecord(provenanceBefore, genRecord);
    execute({
      type: t.commandType,
      label: t.commandLabel,
      undo: () => {
        writeHeightmap(had ? prev : null, { touch: false });
        if (riversAfter) provinceGridOps.setBaseMapRivers(t.id, riversBefore);
        if (labelsAfter) provinceGridOps.setTerrainLabels(t.id, labelsBefore);
        writeGenProvenance(t, provenanceBefore);
      },
      redo: () => {
        writeHeightmap(payload);
        if (riversAfter) provinceGridOps.setBaseMapRivers(t.id, riversAfter);
        if (labelsAfter) provinceGridOps.setTerrainLabels(t.id, labelsAfter);
        writeGenProvenance(t, provenanceAfter);
      },
    });
    t.save();
    // 回执要把**结构**也说清：v2 起推演地形不再是"坡面 + 噪声"，而是带山脉走向 / 高原面 / 裂谷。
    // 用户看不到这句就会以为"还是老样子"（而这三样正是他点名要的）。
    const st = syn.structure
      ? `，含山脉走向 ${syn.structure.rangeAxisDeg}° / 裂谷 ${syn.structure.rifts} 条 / 高原面 ${syn.structure.plateauCells} 格`
      : '';
    // FMG 分支的高度图没有 `cellCount/effectiveCellSize/maxInlandCells`（那是 `terrainSynthesis` 的字段）
    // → 从 grid 现算，回执口径对用户来说一致（格数 / 格距）。
    const cellCount = Number.isFinite(syn.cellCount) ? syn.cellCount : (syn.h ? syn.h.length : 0);
    const spacing = Number.isFinite(syn.effectiveCellSize)
      ? syn.effectiveCellSize
      : Math.round((Number(syn.grid && syn.grid.spacing) || 0) * 1000) / 1000;
    const inlandText = Number.isFinite(syn.maxInlandCells) ? `（最内陆 ${syn.maxInlandCells} 格）` : '';
    const fmgNote = provided && syn.fmg
      ? `FMG 模板 ${syn.fmg.template} / 种子 ${syn.fmg.seed} / 陆地 ${(Number(syn.fmg.landRatio) * 100).toFixed(1)}%；`
      : '';
    return {
      ok: true,
      owner: t.kind,
      ownerId: t.id,
      cellCount,
      spacing,
      had,
      structure: syn.structure || null,
      params: norm.params,
      paramWarnings: norm.warnings,
      // 账本记录 id（确定性）：同参数同图幅再生成一次是同一个 id，可用来对拍
      recordId: genRecord.id,
      handKept: handKept.length,
      handDropped: keepHand ? 0 : prevHand.length,
      // 地形注记（只补空）：`labels` = 生成后总数；`labelsAdded` = 这一次新增了几条
      labels: labelsAfter ? labelsAfter.length : labelsBefore.length,
      labelsAdded: labelsAfter ? labelsAfter.length - labelsBefore.length : 0,
      // 气候判湖的读数（2026-11-08）：湖在几何上是几条 / 淡水几条 / 盐湖几条 / 太干太小丢掉几条。
      // 只在**返回值**里给（不落进高度图载荷），排障与会话回执要能说出“湖为什么少了一条”。
      lakes: {
        total: lakeClimate.lakes.length,
        fresh: lakeClimate.fresh,
        saline: lakeClimate.saline,
        dropped: lakeClimate.dropped,
      },
      // 这一轮真正用上的河网门槛（空对象 = 用的老口径）。回执里要能说出来 ——
      // 用户拖了滑杆却没看到河变少时，第一件事是确认“到底用没用上”。
      riverThresholds: { ...riverOpts },
      climate: { latitudeSpanDeg: climate.latitudeSpanDeg, maxOceanCells: climate.maxOceanCells },
      message: `${provided ? '已按 FMG 模板生成地形' : '已按陆地轮廓生成地形'}：${cellCount} 格 / 格距 ${spacing}`
        + `${inlandText}${st} —— ${describeTerrainParams(norm.params)}；`
        + (fmgNote ? `${fmgNote}` : '')
        + (handKept.length
          ? `已保留 ${handKept.length} 格手绘地形；`
          : (!keepHand && prevHand.length
            ? `按你的选择未保留 ${prevHand.length} 格手绘地形；`
            : (prevHand.length && !sameSeed ? '换 seed = 全新世界，手绘地形未保留；' : '')))
        + (Object.keys(riverOpts).length
          ? `河网门槛：${[
            Number.isFinite(riverOpts.minSourceRise) ? `河源海拔 ≥ ${riverOpts.minSourceRise}` : '',
            Number.isFinite(riverOpts.minDrainageArea) ? `汇水面积 ≥ ${riverOpts.minDrainageArea}` : '',
          ].filter(Boolean).join(' / ')}；`
          : '')
        + `气候已按纬度 ±${Math.round(climate.latitudeSpanDeg / 2)}° 与离岸距离派生；`
        + (labelsAfter
          ? `地形注记已自动起名 ${labelsAfter.length} 条（只补空，可在地形注记面板改）；`
          : '')
        + '可用 Ctrl+Z 撤回，也可以拿地形笔刷继续改。',
    };
  }

  /**
   * **地形候选预览（只读，P0-1）**：同一组参数生成 1~3 张不同种子的候选，给面板画缩略图。
   *
   * 三条纪律：
   *   ① **绝不写数据**（不碰 baseMaps / undo 栈 / 磁盘）—— 预览只是"看一眼"；
   *   ② **候选 id 稳定**（`tgen-<基准种子>-<序号>`）：同参数永远同三张，
   *      否则"选中的那张"在应用时就算不出来了（预览→应用对不上）；
   *   ③ **预览用粗网格**（默认 56 格）：应用才按用户选的精度重算 —— 否则拖一次滑杆
   *      就要在主线程上跑三遍 7000 格推演（卡顿的直接来源）。
   *
   * @param {string} baseMapKey
   * @param {object} paramsIn 参数（见 utils/terrainParams.js；缺省 = 默认参数）
   * @param {{count?:number, previewCells?:number}} [opts]
   */
  function previewTerrainSynthesis(baseMapKey, paramsIn = {}, opts = {}) {
    const t = resolveTerrainTarget({ kind: 'basemap', key: baseMapKey });
    if (t.ok === false) return { ok: false, reason: t.reason, message: t.message, candidates: [] };
    return previewTerrainFrom(t, paramsIn, opts);
  }

  /** 行星侧候选预览（A6）：与底图侧**同一个** `previewTerrainFrom`，只是目标不同 */
  function previewPlanetTerrainSynthesis(planetId, paramsIn = {}, opts = {}) {
    const t = resolveTerrainTarget({ kind: 'planet', planetId });
    if (t.ok === false) return { ok: false, reason: t.reason, message: t.message, candidates: [] };
    return previewTerrainFrom(t, paramsIn, opts);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // B 阶段 2（2026-10-29）：**FMG 模板高度图**
  // 生成本体在 `utils/fmg/`（纯函数、Node 测）；这里只做三件事：
  //   ① 定图幅（已有高度图就沿用它的框，否则用轮廓包围盒，再否则 1600×1000）；
  //   ② 调 `generateHeightmap`；
  //   ③ 落库 —— **走 `synthesizeTerrainInto` 的 `opts.heightmap` 分支**（同一条写口、同一条 undo、
  //      同一份气候派生），**不新开写口**（所以这两个入口不需要进 writeGate 契约：
  //      守卫在 `synthesizeTerrainInto` 里）。
  // ══════════════════════════════════════════════════════════════════════════

  /** 点集包围盒（认 `[x,y]` 与 `{x,y}` 两种形态） */
  function fmPointsBBox(points) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of (points || [])) {
      const x = Array.isArray(p) ? Number(p[0]) : Number(p && p.x);
      const y = Array.isArray(p) ? Number(p[1]) : Number(p && p.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!Number.isFinite(minX) || maxX - minX <= 10 || maxY - minY <= 10) return null;
    return { minX, minY, maxX, maxY };
  }

  /**
   * FMG 的**图幅**：优先沿用已有高度图的框（记在 `genBBox` 上）→ 高度图点集 → 轮廓点集 → 默认 1600×1000。
   * 沿用同一框是"重跑同 seed 逐格同网格"的前提（与造陆的 `recordedLandBBox` 同一口径）。
   */
  function fmgFrameFor(t) {
    const hm = t.heightmap;
    const rec = hm && hm.genBBox;
    if (rec && ['minX', 'minY', 'maxX', 'maxY'].every((k) => Number.isFinite(rec[k]))
      && rec.maxX - rec.minX > 10 && rec.maxY - rec.minY > 10) {
      return { minX: rec.minX, minY: rec.minY, maxX: rec.maxX, maxY: rec.maxY };
    }
    const fromHm = hm && hm.grid && Array.isArray(hm.grid.points) ? fmPointsBBox(hm.grid.points) : null;
    if (fromHm) return fromHm;
    const pts = [];
    for (const poly of (Array.isArray(t.terrain) ? t.terrain : [])) {
      const ring = poly && (poly.points || (Array.isArray(poly.rings) ? poly.rings[0] : null));
      if (Array.isArray(ring)) pts.push(...ring);
    }
    return fmPointsBBox(pts) || { minX: -800, minY: -500, maxX: 800, maxY: 500 };
  }

  /** FMG 参数归一（模板 id / 种子 / 覆盖率 / 崎岖度 / 格数） */
  function normalizeFmgParams(raw = {}) {
    const template = TEMPLATE_IDS.indexOf(raw.template) >= 0 ? raw.template : 'continents';
    const seedNum = Number(raw.seed);
    return {
      template,
      seed: Number.isFinite(seedNum) ? Math.abs(Math.floor(seedNum)) : 7,
      coverage: Math.max(0.05, Math.min(0.9, Number.isFinite(Number(raw.coverage)) ? Number(raw.coverage) : 0.35)),
      roughness: Math.max(0, Math.min(100, Number.isFinite(Number(raw.roughness)) ? Number(raw.roughness) : 0)),
      cells: Math.max(500, Math.min(40000, Number.isFinite(Number(raw.cells)) ? Math.floor(Number(raw.cells)) : 8000)),
    };
  }

  /**
   * **只读**：出 1~4 张 FMG 候选（粗网格给面板画缩略图）。
   * 候选 id 稳定（`fmg-<种子>-<序号>`）—— 同参数永远同一批，选中哪张应用的就是哪张。
   */
  function previewFmgTerrain(target, paramsIn = {}, opts = {}) {
    const t = resolveTerrainTarget(target);
    if (t.ok === false) return { ok: false, reason: t.reason, message: t.message, candidates: [] };
    const p = normalizeFmgParams(paramsIn);
    const frame = fmgFrameFor(t);
    const width = frame.maxX - frame.minX;
    const height = frame.maxY - frame.minY;
    const count = Math.max(1, Math.min(4, Math.floor(Number(opts.count) || 3)));
    const previewCells = Math.max(800, Math.min(6000, Math.floor(Number(opts.cells) || 2500)));
    const candidates = [];
    for (let i = 0; i < count; i++) {
      const seed = p.seed + i;
      const r = generateHeightmap({
        seed, width, height, cellsDesired: previewCells,
        templateId: p.template, coverage: p.coverage, roughness: p.roughness,
      });
      candidates.push({
        id: `fmg-${p.seed}-${i}`,
        index: i,
        seed,
        template: p.template,
        cols: r.cellsX,
        rows: r.cellsY,
        cells: r.h.length,
        landRatio: r.landRatio,
        elapsedMs: r.elapsedMs,
        h: Float32Array.from(r.h),
      });
    }
    return {
      ok: true,
      params: p,
      frame,
      previewCells,
      candidates,
      message: `已出 ${candidates.length} 张 FMG 候选（${p.template}，粗网格 ${previewCells} 格）—— 选一张再应用`,
    };
  }

  /**
   * **应用 FMG 模板高度图**：生成 → 走 `synthesizeTerrainInto`（同一条 undo + 气候 + 手绘搬移）。
   * @param {{kind:'basemap',key:string}|{kind:'planet',planetId:string}} target
   * @param {object} paramsIn 见 `normalizeFmgParams`
   * @param {{force?:boolean, keepHandEdits?:boolean}} [opts]
   */
  function applyFmgTerrain(target, paramsIn = {}, opts = {}) {
    const t = resolveTerrainTarget(target);
    if (t.ok === false) return { ok: false, reason: t.reason, message: t.message };
    const p = normalizeFmgParams(paramsIn);
    const frame = fmgFrameFor(t);
    const width = frame.maxX - frame.minX;
    const height = frame.maxY - frame.minY;
    const gen = generateHeightmap({
      seed: p.seed, width, height, cellsDesired: p.cells,
      templateId: p.template, coverage: p.coverage, roughness: p.roughness,
    });
    const hm = toSitianHeightmap(gen, { originX: frame.minX, originY: frame.minY });
    const r = synthesizeTerrainInto(t, {
      ...opts,
      heightmap: hm,
      force: true,                  // 面板已经问过"要覆盖吗"
      genSeed: p.seed,
      genBBox: { ...frame },
      selection: p,
    });
    if (!r || r.ok === false) return r || { ok: false, reason: 'fmg-failed', message: 'FMG 生成失败' };
    return {
      ...r,
      fmg: {
        template: p.template,
        templateName: (HEIGHT_TEMPLATES[p.template] || {}).name || p.template,
        seed: p.seed,
        coverage: p.coverage,
        roughness: p.roughness,
        cells: gen.h.length,
        landRatio: gen.landRatio,
        genMs: gen.elapsedMs,
        frame,
      },
    };
  }

  function previewTerrainFrom(t, paramsIn, opts) {    const terrain = t.terrain;
    if (!Array.isArray(terrain) || !terrain.length) {
      return {
        ok: false, reason: 'no-terrain',
        message: `${t.subject}还没有画好的陆地 —— 先画出轮廓再预览地形。`,
        candidates: [],
      };
    }
    const count = Math.max(1, Math.min(4, Math.floor(Number(opts.count) || 3)));
    const previewCells = Math.max(24, Math.min(96, Math.floor(Number(opts.previewCells) || 56)));
    const norm = normalizeTerrainParams(paramsIn);
    const mask = landMaskFor(terrain);
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const candidates = [];
    for (let i = 0; i < count; i++) {
      // 候选参数 = 用户参数 + 换种子；**精度保留用户选择**（缩略图另用 previewCells）
      const params = { ...norm.params, seed: candidateSeed(norm.params.seed, i) };
      const syn = synthesizeTerrain(terrain, toSynthesisOptions(params, {
        isLand: mask.lookup,
        cellsAcross: previewCells,
      }));
      if (!syn) continue;
      candidates.push({
        id: `tgen-${norm.params.seed}-${i}`,
        index: i,
        seed: params.seed,
        params,
        cols: syn.grid.cellsX,
        rows: syn.grid.cellsY,
        cells: syn.cellCount,
        axis: syn.structure ? syn.structure.rangeAxisDeg : null,
        rifts: syn.structure ? syn.structure.rifts : 0,
        h: Float32Array.from(syn.h),
      });
    }
    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (!candidates.length) {
      return { ok: false, reason: 'synthesize-failed', message: '候选生成失败（陆地掩膜为空？）', candidates: [] };
    }
    return {
      ok: true,
      previewCells,
      params: norm.params,
      paramWarnings: norm.warnings,
      candidates,
      elapsedMs: Math.round(t1 - t0),
      message: `已出 ${candidates.length} 张候选（粗网格 ${previewCells} 格预览，${Math.round(t1 - t0)} ms）—— 选一张再应用`,
    };
  }

  /**
   * 🔴 **高度图分辨率**（P5，2026-10-14）—— 用户实测第 5、2 条：
   *    “地形模模糊糊”/“高度图分辨率帮我调整。注意性能”。
   *
   * 为什么必须做：真实底图的源网格是 **133×75 / spacing 14.4**（FMG 生成的），画到
   * 1900×1080 上**每格约 3.6 屏幕像素**，放大到 400% 时一格占满一屏。渲染侧其实已经在做
   * 子格双线性（`heightmapRaster` 平滑档），但**每一格的颜色是固定的** → 放大就是马赛克。
   * 唯一能真正改善的做法是让格子变密，即本函数。
   *
   * 三条纪律：
   *   ① **走 `commitHeightmap`**（绑定行星时写行星那份）—— 直接替换 `baseMaps[k].heightmap`
   *      就会在绑定态下"写进一份没人读的副本"（A1 的静默分裂，本项目踩过）；
   *   ② **一条 undo**，且撤销打 `touch:false`（不把 `updatedAt` 改脏 —— 与撤销语义一致）；
   *   ③ **先算账再动手**（`preview` 先给格数/内存/耗时档），超上限**拒绝**并给可行的倍数，
   *      绝不"先分配 60MB 再说"。
   *
   * ⚠️ **分辨率不增加信息**：双线性放大只是让同一片地形被更细地表达（海岸线不再沿格子走
   *    方块，河流追踪也能走得更细）。实测：1→2→4 倍时河条数 57→287→1089，而**最长河的世界
   *    长度几乎不变（111→120→110）**。要真正"更长的大河"，只能换更高分辨率的**源数据**。
   *
   * @param {string} baseMapKey
   * @param {number} factor 放大倍数（2~8）
   * @param {{dryRun?:boolean}} [opts]
   */
  function resampleBaseMapHeightmap(baseMapKey, factor, opts = {}) {
    const f = Math.round(Number(factor) || 0);
    const hm = getHeightmapFor(baseMapKey);
    if (!hasGrid(hm)) {
      return { ok: false, reason: 'no-heightmap', message: '这张底图还没有地形高度图 —— 没有东西可以放大分辨率' };
    }
    const cost = estimateResampleCost(hm, f);
    if (!cost.ok) return { ok: false, reason: 'cost', message: cost.message, cost };
    if (opts.dryRun) return { ok: true, dryRun: true, cost, message: cost.message };

    if (!guardWrite('调整高度图分辨率').ok) return { ok: false, reason: 'readonly', message: '只读：未打开项目' };
    const rr = resampleHeightmap(hm, f);
    if (!rr.ok) return { ok: false, reason: rr.reason, message: rr.message, cost };

    // 绑定行星时，引用会换 → 画布侧的陆地掩膜/空间索引缓存必须自己认出"引用变了"
    // （它们都按引用缓存，这里不需要额外做失效）。
    execute({
      type: 'resample-heightmap',
      label: `高度图分辨率 ×${f}（${fmtBytes(cost.dstBytes)}）`,
      undo: () => { commitHeightmap(baseMapKey, hm, { touch: false }); },
      redo: () => { commitHeightmap(baseMapKey, rr.heightmap); },
    });
    saveScenarios();
    return {
      ok: true,
      factor: f,
      cells: rr.stats.dstCells,
      cellsX: rr.heightmap.grid.cellsX,
      cellsY: rr.heightmap.grid.cellsY,
      spacing: rr.heightmap.grid.spacing,
      bytes: cost.dstBytes,
      message: `分辨率已改为 ${rr.heightmap.grid.cellsX}×${rr.heightmap.grid.cellsY}`
        + `（${rr.stats.dstCells} 格 / 格距 ${rr.heightmap.grid.spacing.toFixed(2)} 世界单位，约 ${fmtBytes(cost.dstBytes)}）`,
    };
  }

  /**
   * 地形平滑（P5 配套）—— “地形模模糊糊、一块一块”的另一半。
   *
   * ⚠️ 只平滑 `h`；`temp/prec/biome` 是**派生量**，平滑完地形应让用户自己点“重算派生图层”。
   *    在这里顺手改气候/群系，会让"平滑地形"变成一次静默的气候改动（本项目最忌讳的那类）。
   * ⚠️ “双击平滑”那条老路径（`heightMath.smoothHeightmap`）是 O(n²) 且**零调用** ——
   *    本轮不接它，接的是 `heightmapResample.smoothHeightmapGrid`（分离式盒滤波，O(n·半径)）。
   */
  function smoothBaseMapHeightmap(baseMapKey, { radius = 1, passes = 1 } = {}) {
    if (!guardWrite('平滑地形').ok) return { ok: false, reason: 'readonly', message: '只读：未打开项目' };
    const hm = getHeightmapFor(baseMapKey);
    if (!hasGrid(hm)) return { ok: false, reason: 'no-heightmap', message: '这张底图还没有地形高度图' };
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const rr = smoothHeightmapGrid(hm, { radius, passes });
    if (!rr.ok) return { ok: false, reason: rr.reason, message: rr.message };
    execute({
      type: 'smooth-heightmap',
      label: `平滑地形（半径 ${rr.stats.radius} × ${rr.stats.passes} 次）`,
      undo: () => { commitHeightmap(baseMapKey, hm, { touch: false }); },
      redo: () => { commitHeightmap(baseMapKey, rr.heightmap); },
    });
    saveScenarios();
    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    return {
      ok: true,
      cells: rr.stats.cells,
      elapsedMs: Math.round(t1 - t0),
      message: `已平滑地形（半径 ${rr.stats.radius} 格 × ${rr.stats.passes} 次，${rr.stats.cells} 格，${Math.round(t1 - t0)} ms）`
        + ` —— 气候/群系是派生量，需要的话请点“重算派生图层”`,
    };
  }

  /**
   * **势力派生（只补空）**（P0-4，2026-10-25）。
   *
   * 语义边界（重要）：这里只给**还没有任何归属/易主记录**的省铺初始归属
   * （写 `initialOwnership` + `ownership`，**不写 `changeEvents`**）。
   * 为什么不覆盖已有归属：归属是两本账里"按日回放"的那本 —— 用一个**没有日期**的铺底
   * 去改已有历史，要么得编一个日期（等于伪造历史），要么清空事件（等于删历史）。
   * 想改朝换代请用“涂归属”笔刷/批量指派（它们会按选定日期记事件）。
   *
   * 势力按文化区分组（省上的 `cultureId` 来自文化派生）：一组一个势力；势力多于文化时
   * 同一文化按形心 x 再切。所有新省的归属与势力**同一条命令**，一次 Ctrl+Z 全退回。
   */
  function applyPolityDerive(scenarioId, paramsIn = {}) {
    const scenario = scenarios.value[scenarioId];
    if (!scenario) return { ok: false, reason: 'no-scenario', message: '先选一个剧本' };
    if (!guardWrite('派生势力').ok) return { ok: false, reason: 'readonly', message: '只读：未打开项目' };
    const terrain = (baseMaps.value[scenario.ownerKey] || {}).terrain || [];
    if (!terrain.length) {
      return { ok: false, reason: 'no-province', message: '这张底图还没有省份 —— 先用“造陆”或画省' };
    }
    const norm = normalizeCultureParams(paramsIn);
    // 省上的文化摘要（没有文化派生时全部落进 cultureId=0 一组，仍能生成一个势力）
    const provinceCulture = {};
    for (const p of terrain) provinceCulture[p.id] = { cultureId: p.cultureId || 0 };
    const plan = planPolities(terrain, provinceCulture, norm.params);
    if (!plan.polities.length) {
      return { ok: false, reason: 'no-plan', message: '没有生成出任何势力方案（省份几何为空？）' };
    }
    const own = scenario.ownership || {};
    const ev = scenario.changeEvents || {};
    const eligible = Object.keys(plan.ownerByProvince)
      .filter((pid) => !own[pid] && !(ev[pid] && ev[pid].length));
    const existingIds = new Set((scenario.polities || []).map((p) => p && p.id));
    const addPolities = plan.polities.filter((p) => p && !existingIds.has(p.id));
    if (!eligible.length) {
      return {
        ok: true, changed: false, noop: true,
        message: `所有可分配的省都已经有归属了（只补空；想改朝换代请用“涂归属”）—— 候选势力 ${plan.polities.length} 个`,
      };
    }
    const nextPolities = [...(scenario.polities || []), ...addPolities];
    const nextOwn = { ...own };
    const nextInit = { ...(scenario.initialOwnership || {}) };
    for (const pid of eligible) {
      const owner = plan.ownerByProvince[pid];
      nextOwn[pid] = owner;
      nextInit[pid] = owner;
    }
    const beforePolities = scenario.polities || [];
    const beforeOwn = scenario.ownership || {};
    const beforeInit = scenario.initialOwnership || null;

    const apply = (polities, ownership, initialOwnership) => {
      const cur = scenarios.value[scenarioId];
      if (!cur) return;
      const next = { ...cur, polities };
      if (ownership) next.ownership = ownership; else delete next.ownership;
      if (initialOwnership) next.initialOwnership = initialOwnership; else delete next.initialOwnership;
      next.updatedAt = new Date().toISOString();
      scenarios.value = { ...scenarios.value, [scenarioId]: next };
    };

    execute({
      type: 'derive-polity',
      label: `补空派生势力：${addPolities.length} 个 / ${eligible.length} 省`,
      undo: () => { apply(beforePolities, beforeOwn, beforeInit); scheduleAutoSaveScenarios(); },
      redo: () => { apply(nextPolities, nextOwn, nextInit); scheduleAutoSaveScenarios(); },
    });
    saveScenarios();
    return {
      ok: true,
      changed: true,
      polities: addPolities.length,
      assigned: eligible.length,
      skipped: Object.keys(plan.ownerByProvince).length - eligible.length,
      params: norm.params,
      message: `已补空派生势力：新建 ${addPolities.length} 个势力，给 ${eligible.length} 个无主省铺了初始归属`
        + (Object.keys(plan.ownerByProvince).length - eligible.length > 0
          ? `（${Object.keys(plan.ownerByProvince).length - eligible.length} 个省已有历史，未动）` : '')
        + ' —— 一次 Ctrl+Z 可整体退回',
    };
  }

  function deriveAllLayers(baseMapKey) {
    if (!guardWrite('重算派生图层').ok) return null;   // 2026-10-08（B0）：补首行守卫 + 登记契约
    if (!hasGrid(getHeightmapFor(baseMapKey))) return null;
    const hm = getHeightmapFor(baseMapKey);
    const pts = hm.grid.points;
    const oldTemp = hm.temp ? new Float32Array(hm.temp) : null;
    const oldPrec = hm.prec ? new Float32Array(hm.prec) : null;
    const oldBiome = hm.biome ? new Uint8Array(hm.biome) : null;
    // Pop/专题：旧值一并进 undo（老项目可能没有这些字段 → 撤销后仍保持“没有”）
    const oldPop = {
      soil: hm.soil, soilFertility: hm.soilFertility,
      basin: hm.basin, basinCount: hm.basinCount, basinInfo: hm.basinInfo,
      agri: hm.agri, habitability: hm.habitability, popCapacity: hm.popCapacity,
      koppen: hm.koppen, veg: hm.veg,
    };
    // ── P0-3（2026-10-25）：这里以前是 `deriveLayers(hm.h, pts, null, null)` ─────────
    // 后果：这次“重算派生图层”把纬度当 0、离岸距离当 100 → 温度只剩赤道基准 + 海拔惩罚，
    // 群系几乎只由高度决定（同一纬度上寒带针叶林与热带雨林并存）。现在补真实输入：
    //   纬度 = 行号线性（北为上，跨度取 `hm.climateSpec.latitudeSpanDeg`，缺省 ±60°）；
    //   离岸距离 = 海格到陆格的 8 邻域 BFS 格数（降水按它吃海洋奖励）。
    // 两者都是网格的确定性函数 → 同一高度图重复重算结果一致（P0-3 验收项）。
    const spanDeg = hm.climateSpec && Number.isFinite(hm.climateSpec.latitudeSpanDeg)
      ? hm.climateSpec.latitudeSpanDeg
      : undefined;
    const climate = buildClimateInputs(hm.h, hm.grid, { latitudeSpanDeg: spanDeg });
    const derived = deriveLayers(
      hm.h,
      pts,
      climate.lat ? (_pt, i) => climate.lat[i] : null,
      climate.ocean ? (_pt, i) => climate.ocean[i] : null,
    );
    // Pop/专题（2026-12-24）：气候变了，土壤/农业/宜居/流域一起重算 —— 否则“重算派生图层”
    // 只换温度降水、专题图仍是旧值，用户会看到两张互相打架的图。
    const pop = buildPopThemes({
      h: hm.h, grid: hm.grid,
      temp: derived.temperature, prec: derived.precipitation, moisture: derived.moisture,
      biome: derived.biome,
      lakes: hm.lakes, river: hm.river,
      latitudeSpanDeg: climate.latitudeSpanDeg,
    });
    const plainPop = (v) => (ArrayBuffer.isView(v) ? Array.from(v) : v);
    const popFields = {
      soil: plainPop(pop.soil), soilFertility: plainPop(pop.soilFertility),
      basin: plainPop(pop.basin), basinCount: pop.basinCount, basinInfo: pop.basinInfo,
      agri: plainPop(pop.agri), habitability: plainPop(pop.habitability),
      popCapacity: plainPop(pop.popCapacity),
      koppen: plainPop(pop.koppen), veg: plainPop(pop.veg),
    };
    // 省口径汇总：有 provinceOf 才重算（老项目没有就保持原样，不伪造省字段）。
    const bmNow = baseMaps.value[baseMapKey];
    const terrainBefore = bmNow && Array.isArray(bmNow.terrain) ? bmNow.terrain : null;
    const burgsNow = bmNow && Array.isArray(bmNow.burgs) ? bmNow.burgs : [];
    let terrainAfter = null;
    if (terrainBefore && Array.isArray(hm.provinceOf) && hm.provinceOf.length) {
      const nextHm = {
        ...hm, temp: derived.temperature, prec: derived.precipitation, biome: derived.biome, ...popFields,
      };
      const attrs = computeProvinceAttributes({ labels: hm.provinceOf, heightmap: nextHm, burgs: burgsNow });
      terrainAfter = terrainBefore.map((p) => {
        const a = p && attrs.attributes[p.id];
        return a ? { ...p, ...a } : p;
      });
    }

    execute({
      type: 'derive-layers',
      label: '重算派生图层',
      undo: () => {
        commitHeightmap(baseMapKey, { ...hm, temp: oldTemp, prec: oldPrec, biome: oldBiome, ...oldPop }, { touch: false });
        if (terrainBefore) {
          baseMaps.value = { ...baseMaps.value, [baseMapKey]: { ...baseMaps.value[baseMapKey], terrain: terrainBefore } };
        }
      },
      redo: () => {
        commitHeightmap(baseMapKey, {
          ...hm, temp: derived.temperature, prec: derived.precipitation, biome: derived.biome,
          ...popFields,
          climateSpec: { ...(hm.climateSpec || {}), latitudeSpanDeg: climate.latitudeSpanDeg },
        });
        if (terrainAfter) {
          baseMaps.value = { ...baseMaps.value, [baseMapKey]: { ...baseMaps.value[baseMapKey], terrain: terrainAfter } };
        }
      },
    });
    saveScenarios();
    return { ...derived, popThemes: pop.stats, climate: { latitudeSpanDeg: climate.latitudeSpanDeg, maxOceanCells: climate.maxOceanCells }, reason: climate.reason };
  }

  /**
   * 生成省（cells 引擎，P5-b，2026-11-28）—— 把 D-275 的 cells 管线接进产品。
   *
   * 一条 undo 同写两处：
   *   · 底图：`heightmap` + `terrain`（省 = cells 生成的环，产品原有形状）；
   *   · 剧本：`polities` + `ownership`（势力与归属）。
   * 撤销 → 底图与剧本一起回到生成前；重做 → 一起写回。
   *
   * 口径（与卡片一致）：
   *   · 已有省且未显式 `force` → 拒绝（不静默覆盖手改省界）；
   *   · 图幅：优先 opts.width/height，其次已有省包围盒，最后 1600×1000；
   *   · 命名/配色是**占位**（`新省 N` / `势力 N`），等标签/配色阶段再换。
   *
   * @param {string} baseMapKey
   * @param {{provinces?:number, polities?:number, seed?:number, spacing?:number,
   *   landRatio?:number, width?:number, height?:number, scenarioId?:string, force?:boolean}} [opts]
   */
  function generateCellsProvinces(baseMapKey, opts = {}) {
    const gate = guardWrite('生成省（cells）');
    if (!gate.ok) return { ok: false, reason: 'readonly', message: '只读：未打开项目' };
    const bm = baseMaps.value[baseMapKey];
    if (!bm) return { ok: false, reason: 'no-basemap', message: `没有这张底图：${baseMapKey}` };
    const scenarioId = opts.scenarioId || Object.keys(scenarios.value)[0];
    const sc = scenarioId ? scenarios.value[scenarioId] : null;
    if (!sc) {
      return { ok: false, reason: 'no-scenario', message: '当前没有剧本 —— 先生成一个剧本，再生成省。' };
    }
    if ((bm.terrain || []).length && !opts.force) {
      return {
        ok: false,
        reason: 'has-provinces',
        message: `这张底图已有 ${bm.terrain.length} 块省 —— 再生成会覆盖它们（想覆盖请显式 force）。`,
      };
    }

    // 图幅：显式参数 > 已有省包围盒 > 默认
    let width = Number(opts.width) || 0;
    let height = Number(opts.height) || 0;
    if (!(width > 0 && height > 0)) {
      let maxX = 0;
      let maxY = 0;
      for (const p of bm.terrain || []) {
        for (const q of p.points || []) {
          if (Number(q.x) > maxX) maxX = Number(q.x);
          if (Number(q.y) > maxY) maxY = Number(q.y);
        }
      }
      width = maxX > 0 ? maxX : 1600;
      height = maxY > 0 ? maxY : 1000;
    }
    const provinceCount = Math.max(2, Math.floor(Number(opts.provinces) || 5000));
    const polityCount = Math.max(1, Math.floor(Number(opts.polities) || 300));
    const seed = Number.isFinite(opts.seed) ? Number(opts.seed) : 7;
    // 格距：省数决定"每省多少格"，但**地形/海深/浮雕是拿高度图渲染的** ——
    // 只按省数给会让 300 省变成 78×46 的粗网格，海深渐变被插值放大成大片色雾
    //（用户实测："颜色出界，像一张图套了好几种渲染"）。所以再按"至少 24k 格"兜底。
    const cellsPerProvince = Math.max(1, genParam(opts, 'cellsPerProvince'));
    const minCells = Math.max(1000, genParam(opts, 'minCells'));
    const byProvince = Math.sqrt((width * height) / Math.max(1, provinceCount * cellsPerProvince));
    const byCells = Math.sqrt((width * height) / minCells);
    const spacing = Number(opts.spacing) > 0
      ? Number(opts.spacing)
      : Math.min(byProvince, byCells);

    const cells = buildCells({
      width, height, spacing,
      jitter: Number.isFinite(opts.jitter) ? opts.jitter : 0.9,
      rng: createFmgRandom(seed),
    });
    // 地形参数**整组透传**（用户 2026-12-11：生成器是给人调参的，不许写死）：
    // 每一项都覆盖 `genDefaults.js` 的默认值，缺省才回落。
    const terrain = buildTerrain(cells, {
      seed,
      landRatio: genParam(opts, 'landRatio'),
      provinceCount,
      fillInlandSeas: genParam(opts, 'fillInlandSeas'),
      inlandBasinDepth: genParam(opts, 'inlandBasinDepth'),
      relief: genParam(opts, 'relief'),
      coreAmp: genParam(opts, 'coreAmp'),
      detailAmp: genParam(opts, 'detailAmp'),
      warpFreq: genParam(opts, 'warpFreq'),
      detailFreq: genParam(opts, 'detailFreq'),
      edgeClose: genParam(opts, 'edgeClose'),
      edgeSink: genParam(opts, 'edgeSink'),
      blobCountMin: genParam(opts, 'blobCountMin'),
      blobCountSpan: genParam(opts, 'blobCountSpan'),
      blobSizeAmp: genParam(opts, 'blobSizeAmp'),
      blobSizeSpan: genParam(opts, 'blobSizeSpan'),
      blobAspect: genParam(opts, 'blobAspect'),
      blobAspectSpan: genParam(opts, 'blobAspectSpan'),
      heightCurve: genParam(opts, 'heightCurve'),
      ridgeAmp: genParam(opts, 'ridgeAmp'),
      ridgeFreq: genParam(opts, 'ridgeFreq'),
      ridgeBias: genParam(opts, 'ridgeBias'),
      ridgeInlandOnly: genParam(opts, 'ridgeInlandOnly'),
      riverFlux: genParam(opts, 'riverFlux'),
      // 2026-12-19：地图范围（全球/局部）+ 边缘摆动 + 高纬破碎（全部走 genDefaults）
      mapScope: genParam(opts, 'mapScope'),
      edgeWobble: genParam(opts, 'edgeWobble'),
      polarFragBand: genParam(opts, 'polarFragBand'),
      polarFragAmp: genParam(opts, 'polarFragAmp'),
      erodeIterations: genParam(opts, 'erodeIterations'),
      erodeStrength: genParam(opts, 'erodeStrength'),
      // 2026-12-23：板块构造 5 项 + 抬升侵蚀耦合 4 项（FmgPanel 高级参数里都有控件；
      // 这里必须逐项透传 —— 不传时 buildTerrain 会静默回落 genDefaults 的默认值，用户调了等于没调）
      plateCount: genParam(opts, 'plateCount'),
      plateMountains: genParam(opts, 'plateMountains'),
      plateRifts: genParam(opts, 'plateRifts'),
      plateBias: genParam(opts, 'plateBias'),
      plateWarp: genParam(opts, 'plateWarp'),
      upliftErosionIterations: genParam(opts, 'upliftErosionIterations'),
      upliftErosionRate: genParam(opts, 'upliftErosionRate'),
      upliftErosionK: genParam(opts, 'upliftErosionK'),
      upliftErosionDiffusion: genParam(opts, 'upliftErosionDiffusion'),
    });
    const provinces = growProvinces(cells, terrain, { count: provinceCount, rng: createFmgRandom(seed + 1) });
    // 省界观感（2026-12-03 用户批注 2「锯齿感太强、恐怖恶心」）：
    //   边界噪声原来给 spacing×0.35（8.16 单位格距 → ±2.9 单位抖动）+ 2 层平滑，
    //   屏幕上是一圈毛刺。现在降到 ×0.16、平滑保持 2 层（3 层会把顶点翻倍，示例文件 20.7→41MB） —— 形状本身已经由 cell 链决定，
    //   不需要再靠大噪声"造碎感"。
    const borderNoise = spacing * genParam(opts, 'borderNoise');
    const borderSmooth = Math.max(0, Math.round(genParam(opts, 'borderSmooth')));
    const borders = buildProvinceBorders(cells, provinces.labels, { smoothIters: borderSmooth, noiseAmp: borderNoise });
    const rings = buildProvinceRings(cells, provinces.labels, borders);
    // 海岸环：同一批 cell 边（陆地↔海），给产品的海岸描边/海深掩膜用
    const coastRings = buildCoastRings(cells, provinces.labels, { smoothIters: borderSmooth, noiseAmp: borderNoise });
    // 海洋分区（2026-12-19 返工，S1=B：陆省不动；海省 = 完整大多边形，不按离岸距离分带）：
    // 与陆地省同一批 cells 共边、同一套平滑参数；`seaZoneArea: 0` 可整档关掉。
    const sea = growSeaZones(cells, terrain, {
      zoneArea: genParam(opts, 'seaZoneArea'),
      provinceCount: provinces.count,
      rng: createFmgRandom(seed + 5),
    });
    // 2026-12-21（用户：“EU4 中是非常平直的多边形”）：海-海分界走直线化档（容差 = spacing × seaBorderStraight），
    // 海岸链仍与陆地省同一套平滑；`seaBorderStraight: 0` 可关掉简化回到旧碎齿。
    const seaBorderRdp = Math.max(0, genParam(opts, 'seaBorderStraight')) * spacing;
    const seaGeo = buildSeaZoneGeometry(cells, sea, {
      smoothIters: borderSmooth,
      noiseAmp: borderNoise,
      innerRdpEps: seaBorderRdp,
    });
    const padj = provinceAdjacency(cells, provinces.labels, provinces.count);
    // 2026-12-02：加权生长 —— 少数大国 + 大量小国（旧 BFS 等速，300 势力一样大）
    // 2026-12-11（用户 S03）：「无主」是**生成时的可选参数**，不写死。默认 0（向后兼容
    // 老行为：生成出来全归属）；传 0.1 就留 10% 连片荒野。
    const unownedRatio = Math.max(0, Math.min(0.9, Number(opts.unowned) || 0));
    const polities = growPolities(padj, {
      count: polityCount, rng: createFmgRandom(seed + 2),
      strengthBias: genParam(opts, 'strengthBias'), unowned: unownedRatio,
    });
    // 2026-12-02：一省势力（孤岛/孤省）不单独成国 —— 并到最近的多省势力。
    // 否则 292 省会冒出 45 个势力（18 个种子 + 27 个一省岛国），面板写 18、图上 45。
    // 注意：多省小岛上的省彼此相邻，`padj[p].size` 不为 0，所以不能按“孤立省”判。
    for (let p = 0; p < provinces.count; p++) {
      const k = polities.polityOf[p];
      if (k < 0 || polities.sizes[k] !== 1) continue;
      if (k < polities.seeds.length) continue;   // 种子即使只有 1 省也保留（面板请求数）
      const px = provinces.centroids[p * 2] || 0;
      const py = provinces.centroids[p * 2 + 1] || 0;
      let best = -1, bestD = Infinity;
      for (let q = 0; q < provinces.count; q++) {
        if (q === p) continue;
        const kq = polities.polityOf[q];
        if (kq < 0 || polities.sizes[kq] <= 1) continue;
        const dx = (provinces.centroids[q * 2] || 0) - px;
        const dy = (provinces.centroids[q * 2 + 1] || 0) - py;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = q; }
      }
      if (best >= 0) {
        polities.sizes[k] -= 1;
        polities.polityOf[p] = polities.polityOf[best];
        polities.sizes[polities.polityOf[best]] += 1;
      }
    }
    // 节点二（2026-11-29）：真地名，不再用「新省 N / 势力 N」占位名。
    // 确定性：同一 seed 同一批名字；数量按**实际长出来的**省/势力算（空省种子/孤立省会多出势力）。
    const provinceNames = generateNames({ count: provinces.count, seed: seed + 3, kind: 'province' });
    const polityNames = generateNames({ count: polities.count, seed: seed + 4, kind: 'polity' });
    const seaNames = generateNames({ count: sea.count, seed: seed + 5, kind: 'sea' });

    const PROV_COLORS = ['#b9776b', '#c79a5f', '#c9bf6d', '#8fae7b', '#6fa79a', '#6f8dbf',
      '#8a7dbf', '#b0799f', '#8f8470', '#7fb0c2', '#a8b56b'];
    // 势力色板（2026-11-29 用户选 D 组）：16 色；2026-12-02 按“太粉”反馈统一压明度 0.78、
    // 提饱和 1.12（与 `proto_landform.mjs` 的验收场景同一口径），读起来是国家块面而不是粉彩。
    const POL_COLORS = ['#c4544a', '#cf7a3e', '#cfa843', '#9aab4f', '#6fa556', '#4f9484',
      '#4a80ad', '#5a6fae', '#7669ae', '#9a5f96', '#b5637e', '#a87a5a',
      '#7f8f9e', '#8a9a63', '#c9a05a', '#8f6f9a'].map((hex) => {
      const n = parseInt(hex.slice(1), 16);
      let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      const colorSat = genParam(opts, 'colorSat');
      const colorDim = genParam(opts, 'colorDim');
      const sat = (v) => Math.max(0, Math.min(255, Math.round(gray + (v - gray) * colorSat)));
      r = Math.round(sat(r) * colorDim); g = Math.round(sat(g) * colorDim); b = Math.round(sat(b) * colorDim);
      return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    });
    const payload = buildScenarioPayload({
      cells, terrain, provinces, polities, rings,
      seed,
      coastRings,
      sea,
      seaRings: seaGeo.rings,
      seaNameOf: (i) => seaNames[i] || `海域 ${i + 1}`,
      mapScope: genParam(opts, 'mapScope'),
      provinceNameOf: (i) => provinceNames[i] || `新省 ${i + 1}`,
      polityNameOf: (k) => polityNames[k] || `势力 ${k + 1}`,
      colorOfProvince: (i) => PROV_COLORS[i % PROV_COLORS.length],
      colorOfPolity: (k) => POL_COLORS[k % POL_COLORS.length],
    });

    // ── 地形注记（2026-12-25）：cells 这条世界生成路径原来写死 `terrainLabels: []`，
    // 而地形推演那条路（synthesizeTerrainInto）早已在同一笔里用 `buildAutoTerrainLabels` 生成
    // 山系 / 海域 / 平原注记 —— 于是真正在用的生成器产出的世界永远没有地名注记。
    // 这里复用**同一份实现**、同一份“只补空”口径（`mergeAutoTerrainLabels`）：
    // 用户认过的注记原样保留并占住那一种，旧地形留下的自动注记让位给这一版地形。
    // 写进下面的 `afterBm` → 与地形/省/河同一条 undo 一起回退；`labels:false` = 旧行为空表。
    let terrainLabelsAfter = [];
    if (opts.labels !== false) {
      try {
        const beforeLabels = Array.isArray(bm.terrainLabels) ? bm.terrainLabels : [];
        const gen = buildAutoTerrainLabels(payload.heightmap, {
          seed,
          seaLevel: Number(payload.heightmap.shoreline) || SEA_LEVEL,
        });
        terrainLabelsAfter = mergeAutoTerrainLabels(beforeLabels, gen.labels);
      } catch (e) {
        terrainLabelsAfter = [];
      }
    }

    // ── 河网（2026-12-03，用户："把 cells 作为唯一生成器" 的第一步）────────────────
    // 旧代码这里写 `rivers: []`，注释是"河网从 cells 地形重生成是后续一刀"—— 那一刀一直没落地，
    // 于是 cells 世界**一条河都没有**（示例实测：0 条，而 Voronoi 世界 949 条）。
    // 现在用**同一份高度图 + 同一个** `buildRiverNetwork`（与 Voronoi 地形那条路同一实现，
    // 不新写第二套），落库前裁到海岸线（`landMaskFor`，与渲染同一个陆地定义）。
    let riversAfter = [];
    try {
      const hm = payload.heightmap || {};
      const mask = landMaskFor(payload.terrain || []);
      const net = buildRiverNetwork(
        { grid: hm.grid, h: hm.h, lakes: hm.lakes, temp: hm.temp, prec: hm.prec, biome: hm.biome },
        {
          minFlux: MIN_FLUX_TO_FORM_RIVER + genParam(opts, 'riverFluxBonus'),
          // 2026-12-23：阈值解耦入口（0 = 旧 flux 口径，行为不变）
          ...(genParam(opts, 'riverMinDrainageArea') > 0
            ? { minDrainageArea: genParam(opts, 'riverMinDrainageArea') } : {}),
          ...(genParam(opts, 'riverMinSourceRise') > 0
            ? { minSourceRise: genParam(opts, 'riverMinSourceRise') } : {}),
        },
      );
      riversAfter = toStoredRivers(net, { isLand: mask ? mask.lookup : undefined });
    } catch (e) {
      riversAfter = [];
    }
    // ── 聚落（2026-12-23；Cartographer makeLabels「宜居度评分 + 最小间距」结构）─────────
    // 先给每个有可居陆地的势力落一座首都，再按 settlementDensity 补城镇；
    // 写进 baseMap.burgs —— 与 .map 导入的城镇同一消费链（画布、标注、导出都已接）。
    let settlementBurgs = [];
    let settlementStats = null;
    try {
      const sm = generateSettlements({
        cells, terrain, provinces, polities,
        temp: payload.heightmap.temp, prec: payload.heightmap.prec, biome: payload.heightmap.biome,
        latitudeSpanDeg: payload.heightmap.climateSpec ? payload.heightmap.climateSpec.latitudeSpanDeg : undefined,
        seed,
        density: genParam(opts, 'settlementDensity'),
        spacingMul: genParam(opts, 'settlementSpacing'),
        excludeNames: [...provinceNames, ...polityNames, ...seaNames],
      });
      settlementBurgs = sm.burgs;
      settlementStats = sm.stats;
    } catch (e) {
      settlementBurgs = [];
      settlementStats = { error: String((e && e.message) || e) };
    }
    // 省口径（2026-12-24）：聚落生成后把 burg 人口并进省人口；农村承载在 buildScenarioPayload 已算。
    // 省字段是玩法唯一落点，但只贴到陆省对象；海区原样不动。
    if (payload.heightmap && Array.isArray(payload.heightmap.provinceOf)) {
      const provAttrs = computeProvinceAttributes({
        labels: provinces.labels,
        heightmap: payload.heightmap,
        land: terrain.land,
        lake: terrain.lake,
        burgs: settlementBurgs,
      });
      for (const prov of payload.terrain) {
        const a = provAttrs.attributes[prov.id];
        if (a) Object.assign(prov, a);
      }
    }
    // ── 道路 / 航线（2026-12-23；Cartographer roads.ts 结构：A* + 最近城 MST + 捷径 + 海路）──
    // 写进 baseMap.routes —— 与 .map 导入/画布 drawRoutesLayer / 导出同一消费链。
    let settlementRoutes = [];
    let roadStats = null;
    try {
      const rd = generateRoads({
        cells, terrain, biome: payload.heightmap.biome, burgs: settlementBurgs,
        density: genParam(opts, 'roadDensity'),
        seaLanes: genParam(opts, 'seaLanes'),
      });
      settlementRoutes = rd.routes;
      roadStats = rd.stats;
    } catch (e) {
      settlementRoutes = [];
      roadStats = { error: String((e && e.message) || e) };
    }
    const now = new Date().toISOString();
    const beforeBm = bm;
    const beforeSc = sc;

    // ══════════════════════════════════════════════════════════════════════
    // 历史层（2026-12-25，问卷 sitian-history-gen-20261225：S1=A / S2=B / S3=A）
    //   · 默认 3 个时代（100–300 / 300–500 / 500–700；`eras` 可改 1–6，`eraSpan` 可改跨度）
    //   · 势力兴衰生灭（灭亡会从 polities 消失；新势力从大国割出，lineage 显式保谱系）
    //   · 战争结束日割地 → 显式 `changeEvents[省id] = [{y,m,d,owner}]`；另生成 alliance/friendship
    //   · 多出来的时代剧本与 baseMap 在同一条 undo 里写/撤（beforeScMap/afterScMap）
    // ══════════════════════════════════════════════════════════════════════
    const eraCount = (() => {
      const raw = (opts.eras === undefined || opts.eras === null || opts.eras === '')
        ? HISTORY_DEFAULTS.eras : Number(opts.eras);
      return Math.max(1, Math.min(6, Math.floor(Number.isFinite(raw) ? raw : HISTORY_DEFAULTS.eras)));
    })();
    const eraSpan = (() => {
      const n = Number(opts.eraSpan);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : HISTORY_DEFAULTS.eraSpan;
    })();
    const era0Start = Number(sc && sc.era && sc.era.startYear);
    const era0End = Number(sc && sc.era && sc.era.endYear);
    const aliveIndex = new Array(polities.count).fill(-1);
    const historyPolities = [];
    for (let k = 0; k < polities.count; k++) {
      if (!(polities.sizes && polities.sizes[k] > 0)) continue;
      aliveIndex[k] = historyPolities.length;
      historyPolities.push({
        id: `cellpol_${k}`,
        name: polityNames[k] || `势力 ${k + 1}`,
        color: POL_COLORS[k % POL_COLORS.length],
      });
    }
    const provIdByIndex = new Array(provinces.count).fill('');
    for (const prov of payload.terrain) {
      const pid = String(prov && prov.id);
      if (!pid.startsWith('cellprov_')) continue;
      const idx = Number(pid.slice('cellprov_'.length));
      if (Number.isInteger(idx) && idx >= 0 && idx < provinces.count) provIdByIndex[idx] = pid;
    }
    const owner0 = new Int32Array(provinces.count).fill(-1);
    for (let p = 0; p < provinces.count; p++) {
      if (!provIdByIndex[p]) continue;
      const k = polities.polityOf[p];
      if (k >= 0 && aliveIndex[k] >= 0) owner0[p] = aliveIndex[k];
    }
    let history = null;
    try {
      history = buildHistoryEras({
        provinceCount: provinces.count,
        adjacency: padj,
        owner0,
        polities: historyPolities,
        provIdOf: (p) => provIdByIndex[p] || '',
        eras: eraCount,
        eraSpan,
        ...(Number.isFinite(era0Start) ? { era0Start } : {}),
        ...(Number.isFinite(era0End) ? { era0End } : {}),
        ...(opts.newPolitiesPerEra !== undefined ? { newPolitiesPerEra: opts.newPolitiesPerEra } : {}),
        ...(opts.maxWarsPerEra !== undefined ? { maxWarsPerEra: opts.maxWarsPerEra } : {}),
        ...(opts.warsRatio !== undefined ? { warsRatio: opts.warsRatio } : {}),
        ...(opts.targetSmallChance !== undefined ? { targetSmallChance: opts.targetSmallChance } : {}),
        ...(opts.maxCessionsPerWar !== undefined ? { maxCessionsPerWar: opts.maxCessionsPerWar } : {}),
        ...(opts.annexSize !== undefined ? { annexSize: opts.annexSize } : {}),
        ...(opts.annexChance !== undefined ? { annexChance: opts.annexChance } : {}),
        rng: createFmgRandom(seed + 13),
        newPolityNames: generateNames({
          count: Math.max(4, eraCount * 2 + 2), seed: seed + 4, kind: 'polity', exclude: polityNames,
        }),
        newPolityColor: (i) => POL_COLORS[(historyPolities.length + i) % POL_COLORS.length],
        // 2026-12-26（R2）：叛军类型/种子透传；类型表自定义优先，默认在 history 里兜底
        rebelTypes: Array.isArray(sc?.rebelTypes) ? sc.rebelTypes : [],
        rebelSeed: seed + 29,
        ...(opts.rebelFactionsPerEra !== undefined ? { rebelFactionsPerEra: opts.rebelFactionsPerEra } : {}),
        ...(opts.rebelCaptureMax !== undefined ? { rebelCaptureMax: opts.rebelCaptureMax } : {}),
      });
    } catch (e) {
      history = null;
    }
    if (!history || !Array.isArray(history.eras) || !history.eras.length) {
      // 历史层失败的兜底：至少别丢地形/省——退回单时代（payload 原样的势力与归属）
      history = {
        eras: [{
          start: Number.isFinite(era0Start) ? era0Start : HISTORY_DEFAULTS.eraStart,
          end: Number.isFinite(era0End) ? era0End : HISTORY_DEFAULTS.eraStart + eraSpan,
          polities: payload.polities, ownership: payload.ownership,
          timelineEvents: [], stats: {},
        }],
        stats: { fallback: true },
      };
    }

    // 时代剧本命名：`示例时代一` → `示例时代二/三`；没有中文尾号 → `<名> 续` / `<名> 续 2`
    const CN_NUMS = ['一', '二', '三', '四', '五', '六'];
    const nextEraName = (baseName, step) => {
      const name = String(baseName || '示例时代');
      const m = name.match(/^(.*?)([一二三四五六])$/);
      if (m) {
        const cur = Math.max(0, CN_NUMS.indexOf(m[2]));
        return `${m[1]}${CN_NUMS[Math.min(CN_NUMS.length - 1, cur + step)]}`;
      }
      return step === 1 ? `${name} 续` : `${name} 续 ${step}`;
    };
    const landProvinceCount = payload.meta.provinces - ((payload.meta.seaZones && payload.meta.seaZones.total) || 0);
    const autoHookOf = (era, i) => {
      const st = era.stats || {};
      if (i === 0) return `${st.polities || (era.polities || []).length} 个势力割据 ${landProvinceCount} 个省。`;
      return `${st.wars || 0} 场战争、${st.newPolities || 0} 个新势力，${st.changedProvinces || 0} 个省易主。`;
    };
    const autoDescOf = (era, i) => {
      const start = Number.isFinite(era.start) ? era.start : '';
      const end = Number.isFinite(era.end) ? era.end : '';
      return `由 cells 生成器生成的多时代历史第 ${i + 1} 段（${start}–${end} 年）。`;
    };
    // 2026-12-26：每个时代剧本都带自己的叛军类型表（自定义 + 上一代 + 本代用到的）
    const rebelTypesOfEra = (era, prev) => normalizeRebelTypes([
      ...(Array.isArray(sc?.rebelTypes) ? sc.rebelTypes : []),
      ...(prev && Array.isArray(prev.rebelTypes) ? prev.rebelTypes : []),
      ...(era && Array.isArray(era.rebelTypes) ? era.rebelTypes : []),
    ]);
    const baseGroup = scenarioGroupIdOf(sc);
    const baseOrder = Number.isFinite(Number(sc.order)) ? Number(sc.order) : 1;
    const eraScenarios = [];
    const era0 = history.eras[0];
    // 2026-12-26（用户选 A）：自动场景标注只补空，保留用户手放条目。
    // 画布是否画由 labels.js / features.js 的 autoTier 档位闸控制（省名档才画）；导出仍全画。
    const autoAnnotationsOf = (era) => buildAutoScenarioAnnotations(settlementBurgs, {
      polities: (era && Array.isArray(era.polities)) ? era.polities : [],
      ownership: (era && era.ownership) || {},
    });
    const era0Auto = autoAnnotationsOf(era0);
    const afterSc0 = {
      ...sc,
      polities: era0.polities,
      ownership: era0.ownership,
      labels: (Array.isArray(sc.labels) && sc.labels.length) ? sc.labels : era0Auto.labels,
      markers: (Array.isArray(sc.markers) && sc.markers.length) ? sc.markers : era0Auto.markers,
      // 用户已有事件账本时不覆盖（别一生成就抹掉手录的历史）；空则写入本代生出来的同盟/友好
      ...(Array.isArray(sc.timelineEvents) && sc.timelineEvents.length
        ? {} : ((era0.timelineEvents && era0.timelineEvents.length) ? { timelineEvents: era0.timelineEvents } : {})),
      ...(sc.hook ? {} : { hook: autoHookOf(era0, 0) }),
      ...(sc.description ? {} : { description: autoDescOf(era0, 0) }),
      updatedAt: now,
    };
    eraScenarios.push({ id: scenarioId, before: sc, after: afterSc0 });
    {
      const known = { ...(scenarios.value || {}) };
      for (let i = 1; i < history.eras.length; i++) {
        const era = history.eras[i];
        const eraAuto = autoAnnotationsOf(era);
        let name = nextEraName(sc.name, i);
        let id = `${baseMapKey}/${name}`;
        let bump = 2;
        while (known[id] && known[id].autoHistory !== true && bump < 20) {
          name = `${nextEraName(sc.name, i)} ${bump++}`;
          id = `${baseMapKey}/${name}`;
        }
        const prev = known[id] || null;
        const eraRebelTypes = rebelTypesOfEra(era, prev);
        const after = {
          id,
          ownerKey: baseMapKey,
          name,
          era: {
            roman: HISTORY_ROMANS[i] || '',
            label: HISTORY_LABELS[i] || '',
            startYear: String(Number.isFinite(era.start) ? era.start : ''),
            endYear: String(Number.isFinite(era.end) ? era.end : ''),
          },
          order: baseOrder + i,
          group: baseGroup,
          description: (prev && prev.description) || autoDescOf(era, i),
          hook: (prev && prev.hook) || autoHookOf(era, i),
          sourceNote: (prev && prev.sourceNote) || '',
          polities: era.polities,
          ownership: era.ownership,
          ...(eraRebelTypes.length ? { rebelTypes: eraRebelTypes } : {}),
          ...(era.changeEvents && Object.keys(era.changeEvents).length ? { changeEvents: era.changeEvents } : {}),
          timelineEvents: era.timelineEvents || [],
          labels: (prev && Array.isArray(prev.labels) && prev.labels.length) ? prev.labels : eraAuto.labels,
          markers: (prev && Array.isArray(prev.markers) && prev.markers.length) ? prev.markers : eraAuto.markers,
          autoHistory: true,
          createdAt: (prev && prev.createdAt) || now,
          updatedAt: now,
        };
        eraScenarios.push({ id, before: prev, after });
        known[id] = after;
      }
    }

    // ── 聚落 → 实体节点（2026-12-25，问卷 S4=B：全部聚落自动建草稿节点并绑定）──
    // 复用 12-24 的 `nodeDraftForBurg` / `nodeIdForBurg`（唯一形状）；节点与 burg.nodeId
    // 写进同一条 undo/redo。同 id 的旧节点（重生成）复用，不造 `-2` 副本。
    const nodesRef = nodes && Array.isArray(nodes.value) ? nodes : null;
    const existingNodeIds = new Set(nodesRef ? nodesRef.value.map((n) => String(n && n.id)) : []);
    const claimedNodeIds = new Set();
    const newNodes = [];
    const burgsWithNodes = [];
    for (const b of (settlementBurgs || [])) {
      if (!b) { burgsWithNodes.push(b); continue; }
      const boundId = b.nodeId ? String(b.nodeId) : '';
      if (boundId && existingNodeIds.has(boundId) && !claimedNodeIds.has(boundId)) {
        claimedNodeIds.add(boundId);
        burgsWithNodes.push(b);
        continue;
      }
      if (!nodesRef) { burgsWithNodes.push(b); continue; }
      const baseId = `burg-${String(baseMapKey)}-${String(b.id)}`;
      let nodeId = '';
      if (existingNodeIds.has(baseId) && !claimedNodeIds.has(baseId)) {
        nodeId = baseId;   // 复用上次生成留下的同 id 节点（不重复造）
      } else {
        nodeId = nodeIdForBurg(baseMapKey, b.id, nodesRef.value.concat(newNodes));
      }
      claimedNodeIds.add(nodeId);
      if (!existingNodeIds.has(nodeId)) {
        const draft = nodeDraftForBurg(b, { id: nodeId, parentId: bm.planetId || null });
        newNodes.push(draft);
        existingNodeIds.add(nodeId);
      }
      burgsWithNodes.push({ ...b, nodeId });
    }
    const settledBurgs = burgsWithNodes.length ? burgsWithNodes : settlementBurgs;
    // ── 浮雕底图：**画完就存**（2026-12-03 用户："底图画完就直接存了吗？"）──────────
    // 高度图/省界/河都在项目里，唯独"由高度图算出来的那张浮雕"没存 → 每次开图重算 0.9s。
    // 这里在**生成世界这一笔**里把那张图烘好（1152 宽，与渲染层同一份取色/掩膜口径），
    // 存进 `baseMaps[key].reliefCache`，下次开图直接解码贴图。
    // 存不下（图 > ~1.5MB base64）就不存：宁可不存，也不让项目文件变成相册。
    const reliefCache = bakeReliefCache(payload.heightmap, payload.landFeatures, payload.terrain);
    const afterBm = {
      ...bm,
      heightmap: payload.heightmap,
      terrain: payload.terrain,
      // 河与地形同一笔：撤销时一起回退（`buildRiverNetwork` 的输入就是上面那份高度图）
      rivers: riversAfter,
      reliefCache: reliefCache || null,
      // 地形注记与地形同一笔（山系/海域/平原；只补空，旧 auto 注记随地形一起换）
      terrainLabels: terrainLabelsAfter,
      // 🔴 旧海岸环（landFeatures）是"高精度海岸"的唯一来源，新地图上叠着旧海岸 =
      //    「一张图套了好几种渲染」。城镇坐标同理，按新地形重算（不再留旧世界的坐标）。
      //    新海岸环来自同一批 cell 边（与省界同源），不再用高度图等值线。
      landFeatures: payload.landFeatures,
      burgs: settledBurgs,
      routes: settlementRoutes,
      updatedAt: now,
    };
    const beforeScMap = {};
    const afterScMap = {};
    for (const es of eraScenarios) {
      beforeScMap[es.id] = es.before || null;
      afterScMap[es.id] = es.after;
    }
    const applyScenarioMap = (map) => {
      const next = { ...scenarios.value };
      for (const es of eraScenarios) {
        const v = map[es.id];
        if (v) next[es.id] = v;
        else delete next[es.id];
      }
      scenarios.value = next;
    };
    execute({
      type: 'generate-cells-provinces',
      label: `生成省（cells）：${payload.meta.provinces} 省 / ${payload.meta.polities} 势力`
        + (eraScenarios.length > 1 ? ` / ${eraScenarios.length} 个时代` : ''),
      undo: () => {
        baseMaps.value = { ...baseMaps.value, [baseMapKey]: beforeBm };
        applyScenarioMap(beforeScMap);
        if (nodesRef && newNodes.length) {
          const drop = new Set(newNodes.map((n) => String(n.id)));
          nodesRef.value = nodesRef.value.filter((n) => !n || !drop.has(String(n.id)));
        }
      },
      redo: () => {
        baseMaps.value = { ...baseMaps.value, [baseMapKey]: afterBm };
        applyScenarioMap(afterScMap);
        if (nodesRef && newNodes.length) {
          const add = new Set(newNodes.map((n) => String(n.id)));
          nodesRef.value = [...nodesRef.value.filter((n) => !n || !add.has(String(n.id))), ...newNodes];
        }
      },
    });
    saveScenarios();
    if (typeof scheduleAutoSave === 'function' && newNodes.length) scheduleAutoSave();
    // 新地图换了图幅/省数：通知画布重新适屏（ScenarioMap 里监听；省数变化本身不再自动适屏）
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('sitian:map-generated', { detail: { baseMapKey } }));
    }
    return {
      ok: true,
      baseMapKey,
      scenarioId,
      stats: {
        ...payload.meta,
        settlements: settlementStats,
        roads: roadStats,
        terrainLabels: terrainLabelsAfter.length,
        eras: eraScenarios.length,
        history: history.stats || null,
        autoNodes: newNodes.length,
      },
      message: `已生成 ${payload.meta.provinces - ((payload.meta.seaZones && payload.meta.seaZones.total) || 0)} 省`
        + `${payload.meta.seaZones && payload.meta.seaZones.total ? ` + ${payload.meta.seaZones.total} 海区（近海 ${payload.meta.seaZones.coastal} / 内海 ${payload.meta.seaZones.inland} / 远海 ${payload.meta.seaZones.open}）` : ''}`
        + ` / ${payload.meta.polities} 势力`
        + `${eraScenarios.length > 1 ? ` / ${eraScenarios.length} 个时代（多时代易主与事件已写入）` : ''}`
        + `${newNodes.length ? ` / 聚落节点 ${newNodes.length} 个` : ''}`
        + `${terrainLabelsAfter.length ? ` / 地形注记 ${terrainLabelsAfter.length} 条` : ''}`
        + `（一条 Ctrl+Z 可撤回）`,
    };
  }

  /**
   * 烘一张浮雕底图（存进项目用）。返回 `{ key, width, minX, minY, w, h, dataUrl }` 或 null。
   *
   * 口径与渲染层**同一份**：`buildHeightmapRaster(hm,'relief', ...)` + `RELIEF_BAKE_OPTS` +
   * 掩膜（`landFeatures`，与画出来的海岸线对齐）。宽度固定 1152（= `bakeWidthFor` 的上限），
   * 所以开图时"需要宽度"永远 ≤ 存进去的宽度 → 直接命中。
   */
  function bakeReliefCache(hm, landFeatures, terrain) {
    try {
      if (!hm || !hm.grid || !Array.isArray(hm.grid.points) || !hm.grid.points.length) return null;
      const stamp = heightmapStamp(hm);
      if (!stamp) return null;
      const styleKey = reliefStyleKey(reliefMaskSource({ terrain, landFeatures }));
      const width = 1152;
      // 掩膜口径与渲染层**同一份函数**（`reliefLandRingsFor({landFeatures})`）：只传数组
      // 会绕过 `__SITIAN_RELIEF_MASK__` 开关，烘出来的图跟屏幕上那张对不上。
      const landRings = reliefLandRingsFor({ terrain, landFeatures });
      const bakeAt = (w) => {
        const b = buildHeightmapRaster(hm, 'relief', { ...RELIEF_BAKE_OPTS, bakeWidth: w, landRings });
        if (!b || !b.canvas || typeof b.canvas.toDataURL !== 'function') return null;
        const d = b.canvas.toDataURL('image/png');
        if (!d || d.length < 512) return null;
        return { width: w, minX: b.minX, minY: b.minY, w: b.w, h: b.h, dataUrl: d };
      };
      const full = bakeAt(width);
      // 1.5MB 的 base64 大约 800KB 的图：超过就不塞进项目文件（宁可不存，不把项目变相册）
      if (!full || full.dataUrl.length > 1_500_000) return null;
      // 小档（288 宽，约 20~40KB）：开图第一帧先贴它 —— 解码只要几十毫秒，
      // 屏幕上不会出现"先空一帧再出地形"，清晰版解好再替换（2026-12-03 用户选这条路）。
      const thumb = bakeAt(288);
      return {
        key: `${stamp}|${styleKey}`,
        width,
        minX: full.minX, minY: full.minY, w: full.w, h: full.h,
        dataUrl: full.dataUrl,
        thumb: thumb ? { width: 288, minX: thumb.minX, minY: thumb.minY, w: thumb.w, h: thumb.h, dataUrl: thumb.dataUrl } : null,
      };
    } catch (e) {
      return null;
    }
  }

  /**
   * 把烘好的浮雕图写回底图（**不进 undo**：它是派生物，不是用户编辑）。
   * 保存时随项目一起落盘；开图时 `reliefRasterSlot` 直接拿它，不再现烘。
   */
  function setBaseMapReliefCache(baseMapKey, cache) {
    const cur = baseMaps.value[baseMapKey];
    if (!cur) return false;
    baseMaps.value = { ...baseMaps.value, [baseMapKey]: { ...cur, reliefCache: cache || null } };
    if (typeof scheduleAutoSave === 'function') scheduleAutoSave();
    return true;
  }

  /**
   * **唯一的世界生成入口**（2026-12-03 用户拍板："把 cells 作为唯一生成器"）。
   *
   * 为什么需要这一层：产品原先有两条"一键生成整个世界"的路 ——
   *   · `generateLandmass`（Voronoi 凸块铺底 + 地形推演）
   *   · `generateCellsProvinces`（cells 格点 → 沿格生长 → 共享边链）
   * 两者都写 `baseMaps[key].terrain` 与剧本归属，产出物却不是同一种东西（凸细胞 vs 非凸生长省），
   * 用户看到的"生成器不唯一"就是这个。现在**世界级生成只走 cells**：
   * `generateLandmass` 降级为"旧形状铺底 / 局部重切"（`LandmassPanel` 里那条显式旧工具），
   * 默认流程（简易模式「一键生成」等）一律调这里。
   *
   * @param {string} baseMapKey
   * @param {{provinces?:number, polities?:number, seed?:number, scenarioId?:string,
   *          scenarioName?:string, force?:boolean}} [opts]
   */
  function generateWorld(baseMapKey, opts = {}) {
    if (!baseMaps.value[baseMapKey]) {
      return { ok: false, reason: 'no-basemap', message: '先选一张底图' };
    }
    let scenarioId = opts.scenarioId || Object.keys(scenarios.value)[0] || '';
    if (!scenarioId) {
      scenarioId = `${baseMapKey}/示例时代一`;
      createScenario(scenarioId, {
        ownerKey: baseMapKey,
        name: opts.scenarioName || '示例时代一',
        order: 1,
        era: { roman: 'I', label: '初', startYear: '100', endYear: '300' },
        polities: [],
        ownership: {},
      });
      if (!scenarios.value[scenarioId]) {
        return { ok: false, reason: 'no-scenario', message: '剧本没建出来（项目可能是只读）' };
      }
    }
    return generateCellsProvinces(baseMapKey, {
      ...opts,                    // 2026-12-19：生成器参数全部透传（不在这里白名单写死）
      scenarioId,
      force: opts.force !== false,
    });
  }

  return {
    baseMaps,
    getHeightmapFor,
    commitHeightmap,
    createBaseMapHeightmap,
    getBoundPlanetId,
    getBaseMapsBoundToPlanet,
    bindBaseMapToPlanet,
    unbindBaseMap,
    importHeightmapFromPlanet,
    describeBaseMapTerrain, scenarios,
    addBaseMap, removeBaseMap, addBaseProvince, updateBaseProvince, removeBaseProvince,
    // 底图级数据（高度图 / 河流 / 道路 / 城镇）的装载与**只补缺刷新**（B2，2026-10-11）
    buildBaseMapFromBundle, updateBaseMapData,
    // 019 重导：新底图 + 旧归属迁移（同图只补数据仍走 updateBaseMapData）
    previewReimportBasemap, reimportBasemapAsNew,
    // 底图侧河流 / 道路 CRUD（D，2026-10-11）：此前手画的河从不落盘、手画的路绕过 undo
    addBaseMapRiver, removeBaseMapRiver, updateBaseMapRiver,
    removeBaseMapRivers, applyBaseMapRiverPatches, applyBaseMapRiverEdit,
    addBaseMapRoute, removeBaseMapRoute,
    updateBaseMapBurg,
    // 压叠预检（只读）：顶点编辑在**落库前**量一次，判定单源仍在纯函数层
    previewProvinceOverlap,
    splitBaseProvince, mergeBaseProvinces,
    addBaseReferenceImage, updateBaseReferenceImage, removeBaseReferenceImage,
    createScenario, updateScenario, removeScenario, inheritScenario,
    // 剧本集（2026-10-25）：组表 + CRUD；组内剧本取数走 getScenariosForGroup（过滤单源）
    scenarioGroups, addScenarioGroup, renameScenarioGroup, removeScenarioGroup,
    setScenarioGroup, setScenariosGroup, getScenariosForGroup,
    setOwnership, clearOwnership, batchSetOwnership,
    // P0-4（2026-10-25）：势力派生（只给无主省铺初始归属；不写 changeEvents，见函数注释）
    applyPolityDerive,
    setPolityLineage, setChangeEvents, setChangeEventsBulk, setChangeEventNote, updatePolity, addPolity, removePolity,
    addRebelType, addRebelFaction,
    // 事件账本（2026-10-22，三刀序列·第一刀）：外交/战争/同盟的录入、修改、删除与只读查询
    // （全部一条 undo；校验/排序/关系计算在 utils/scenarioEventLedger.js）
    addTimelineEvent, updateTimelineEvent, removeTimelineEvent, setTimelineEvents,
    addTimelineEvents,
    queryRelationAt, auditTimelineEvents,
    // 切片书签（项目级时间点）：CRUD 各走一条 undo；区间归属运行时判定、不落盘
    slicePoints, sanitizeSlicePoints,
    addSlicePoint, renameSlicePoint, updateSlicePoint, removeSlicePoint,
    // 项目装载/快照回放/导入的**统一迁移口**（内部已带 normalizeScenarioDates，绝不要另写一份）
    applyScenarioState,
    exportScenariosPayload, auditScenariosPayload, importScenariosPayload, removeAllScenarios,
    addScenarioLabel, updateScenarioLabel, removeScenarioLabel, addScenarioMarker, removeScenarioMarker,
    // 2026-12-11（手工标签）：把国名/省名拖到指定位置 / 恢复自动位置（各一条 undo）
    setScenarioLabelOverride, clearScenarioLabelOverride,
    // 2026-10-24（第 5 件补“点标记”）：标记面板的唯一写口（一条 undo；只认白名单字段）
    updateScenarioMarker,
    // B1（2026-11-05）：剧本 ↔ 笔记绑定（只认 notePath 一个字段，一条 undo）
    setScenarioNotePath,
    importFromScenariosJson, importPlanetLayerData, loadScenarioState,
    applyHeightBrush, applyBiomeBrush, getHeightAt, generateRivers, deriveAllLayers,
    // 2026-10-17 第八修·改向：自建底图的**本地地形起点**（按陆地轮廓生成，落库进 undo）
    synthesizeBaseMapTerrain,
    generateCellsProvinces,
    generateWorld,
    setBaseMapReliefCache,
    // A6（2026-10-29）：行星侧同一个实现（目标只是"容器不同"，推演/手绘/气候不复制）
    synthesizePlanetTerrain,
    // 2026-10-25（P0-1）：参数化预览（**只读**，返回 1~4 张候选给面板画缩略图；不写任何数据）
    previewTerrainSynthesis,
    previewPlanetTerrainSynthesis,
    // B 阶段 2（2026-10-29）：FMG 模板高度图（生成在 utils/fmg，落库复用 `synthesizeTerrainInto`）
    previewFmgTerrain, applyFmgTerrain, normalizeFmgParams,
    // P5（2026-10-14）：高度图分辨率与平滑 —— “地形模模糊糊”的入口
    resampleBaseMapHeightmap, smoothBaseMapHeightmap, estimateResampleCost,
    getDeriveStats,
    addBaseMapBurg, applyCultureBrush, applyReligionBrush,
    getBaseMap, getScenario, getScenariosByOwner, getBaseMapsList, getAllScenarios,
  };
}
