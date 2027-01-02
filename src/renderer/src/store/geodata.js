import { defineStore } from 'pinia';
import { ref, computed, toRaw } from 'vue';
import { execute, undo as undoCmd, redo as redoCmd, canUndo as undoCanUndo, canRedo as undoCanRedo, getLastCommandLabel, setHistoryPersistHook } from './undo';
// 单一写闸门（Phase 2）：本文件是“世界观数据落盘”的主要入口，所有 save*/re-extract 必须先过 guardWrite。
// 无项目只读态下这些调用会被拒绝（不写散文件、不写回 Obsidian）。见 store/writeGate.js 的入口清单。
import {
  guardWrite, isReadOnly as gateIsReadOnly, writeMode as gateWriteMode,
  writeModeReason as gateWriteModeReason, WRITE_BLOCKED_HINT,
} from './writeGate';
import { createSearchModule } from './geodataModules/search';
import { createMapDataEditingModule } from './geodataModules/mapDataEditing';
import { createInteriorModule } from './geodataModules/interior';
import { createAreaEditingModule } from './geodataModules/areaEditing';
import { createSpaceEditingModule, normalizeSpaceMarkers, normalizeFleetCards } from './geodataModules/spaceEditing';
import { createScenarioEditingModule } from './geodataModules/scenarioEditing';
import { createProvinceEditingModule } from './geodataModules/provinceEditing';
import { createChannelBrushModule } from './geodataModules/channelBrush';
// 读料桥写口（N3a-3）：节点 ↔ 笔记的稳定绑定 / 解绑 / 候选导入（一条 undo；首行 guardWrite）
import { createLoreBindingModule } from './geodataModules/loreBinding';
// 星图生成器（正式产品路径，2026-12-27；原型 SP-1025 的 generator/topology/metrics 整包移植，2026-11-02）
import { generateGalaxy, presetParams as genPresetParams, toSiTianEntities, generatedSlotOfId } from '../galaxy/generator';
// 势力默认色板（2026-12-31）：新增势力不填色时按名单顺序取色（与生成器同一份色板）
import { FACTION_PALETTE } from '../utils/galaxyLayout';
// 项目文件接线（Phase 2.4）：画布事实源可在“知识库缓存”与“.sitian 项目文件”之间切换。
// 与 projectStore 之间**不互相 import**，只经本注册表通信（防循环依赖，见该文件头注释）。
import { setCanvasAdapter, getProjectSink, setGotoHandler } from './canvasBridge';
// 退出前落盘（数据安全）：注册到中立注册表，App 退出时统一调用（App 不直接碰 store）
import { registerFlush } from './quitFlush';
// 纯函数：实体的规范化构造（保证写进项目文件的实体形状统一；不引入任何 IO）
import { createEntity as createProjectEntity } from '../utils/projectSchema';
// 项目级自定义行星类别（2026-11-25 第六轮）：规范化 + 注册表。注册表在 planetArt，
// 这里只在“装载项目 / 增删类别”两个时刻写它 —— 渲染层读侧一行不改。
import {
  MAX_CUSTOM_PLANET_CLASSES, nextPlanetClassId, normalizePlanetClass,
  normalizePlanetClassList, uniquePlanetClassLabel,
} from '../utils/planetClasses.js';
import { registerPlanetClasses } from '../utils/planetArt.js';
// 剧本集：落盘前收养“剧本引用了、组表里却没有”的组 id —— 否则这条剧本在所有组里都不可见
import { adoptOrphanGroups } from '../utils/scenarioGroups';
// 地点类型枚举单源（A-3）：搜索筛选 / 详情面板 / 项目面板共用一份，组件里不许再抄 `['自然', …]`
import { PLACE_TYPES } from '../utils/placeTypes';
// 手势闸门（第十九修·一）：人在拖的时候自动保存顺延 —— 那一下 519ms 的主线程占住
// 正是"松手后/拖动中卡一顿"的来源。口径与上限见该文件头注释。
import { createSaveDeferrer, SAVE_DEFER_RETRY_MS } from '../utils/interactionGate';
// 聚落 ↔ 场景节点绑定（2026-12-24）：底图 burg.nodeId 是唯一绑定字段；这里只借纯函数造草稿节点。
import { nodeDraftForBurg, nodeIdForBurg } from '../utils/burgBinding';

const AUTO_SAVE_DELAY = 800;

// JSON.stringify 的 TypedArray 兜底：单一事实源已挪到 `utils/projectSchema.js`
// （2026-10-06：项目文件落盘口漏了同一步导致"保存永远失败"，故提升为共享纯函数）。
// 这里**再导出**同一实现，App.vue / test_21 / 本文件内部继续照旧引用，实现只有一份。
import { jsonSafeReplacer } from '../utils/projectSchema';

export { jsonSafeReplacer };

// 层级深度顺序（B1 越级校验用）——与 scripts/extract-data.js 的 LAYER_ORDER 保持同步，
// 两处同步修改；renderer 侧不直接 import 提取脚本（Node 脚本无法进浏览器 bundle）
const LAYER_ORDER = ['world', 'star_domain', 'galaxy', 'star', 'planet', 'moon', 'region', 'city', 'town', 'village', 'building', 'facility', 'location', 'unknown'];

export const useGeodataStore = defineStore('geodata', () => {
  const nodes = ref([]);
  const hyperlanes = ref([]);
  const currentWorld = ref(null);
  const currentDomain = ref(null);
  const currentSystem = ref(null);
  const currentPlanet = ref(null);
  const currentArea = ref(null); // 当前下钻区域（城市/地点节点）
  const currentBuilding = ref(null); // 当前下钻建筑（第三层）

  // ===== 未来视图扩展点预留（批次 B2，仅注释、零副作用）=====
  // 现有 viewLevel: 'world' | 'domain' | 'system_detail' | 'planet' | 'area' | 'interior'
  //   （2026-12-26 问卷 v2 · S1 选 A：域内 2D 的 'system' 层已删，单系 3D 是唯一主视图）
  // 预留三个扩展方向（接入前不要提前建状态/路由，保持零副作用）：
  // 1. 'universe' 宇宙总览 —— 多世界之上的宏观层。接入步骤：
  //    a. App.vue 增加 v-if="store.viewLevel === 'universe'" 路由分支（新组件 UniverseView）
  //    b. 面包屑最左插入“宇宙”段；store 增加 currentUniverse ref
  //    c. layers.js 新增 universe 图层栈（各世界卡片/世界间连线）
  //    d. select 动作：UniverseView 点击世界 → selectWorld（现有链路直接复用）
  // 2. 'timeline' 时间维度 —— 同一地理在不同时代的切片。推荐做成现有视图的横切过滤而非新视图级：
  //    a. store 增加 currentEra ref + geodata/mapdata 增加 era 维度（或独立 timeline 缓存文件）
  //    b. 顶栏加时代切换器；各视图组件按 era 过滤节点/坐标
  //    c. 若确需独立视图：App.vue 路由分支 + TimelineView + layers.js 的 timeline 图层栈
  // 3. 'scene' 场景视图 —— 地点特写（城市场景/室内场景的延伸，比 area 更深一级）：
  //    a. App.vue 增加 v-if="store.viewLevel === 'scene'" 路由分支（新组件 SceneView）
  //    b. 面包屑在 area 段后顺延一段；store 增加 currentScene ref
  //    c. layers.js 新增 scene 图层栈；select 动作：AreaMap 点击场景地点 → selectScene(node)
  const viewLevel = ref('world');
  const selectedNode = ref(null);

  const autoSaveEnabled = ref(true);

  // ===== 边界覆盖持久化 =====
  const domainBorderOverrides = ref({});

  // ===== 地图数据 =====
  const mapData = ref({});

  // ===== 项目级自定义行星类别（2026-11-25 第六轮）=====
  // 与节点上的 `planetClass` / `planetColors` 的关系：
  //   · 本数组是“类别的**定义**”（label/kind/颜色/观感标志），随项目文件走；
  //   · 节点上的 `planetClass = 'cp-xxx'` 是“这颗行星**选了**哪个类别”；
  //   · 注册表（planetArt）拿到本数组的副本供渲染层查询 —— 唯一写入点是下面的 applyPlanetClasses。
  const planetClasses = ref([]);

  // ===== 计算属性 =====
  const canUndo = undoCanUndo;
  const canRedo = undoCanRedo;

  // 获取最近一次操作的 label（用于 tooltip）
  const undoLabel = computed(() => getLastCommandLabel());

  // ===== 领域子模块组装 =====
  // 各模块通过 ctx 拿到所需的 refs/函数引用（ref 传引用保持响应式）
  // 注意：scenarioEditingModule 必须在 searchModule 之前创建（search 需要引用 scenarios）
  // 删除省份要顺带**就地重编号**网格（省掉整表重新栅格化的主线程停顿），但网格属于
  // provinceEditing —— 它在这之后才创建。用一个**延迟注入的槽**接上：槽对象先给 scenarioEditing，
  // 造好 provinceEditing 后再填函数（不做模块间 import，避免循环依赖）。
  const provinceGridOps = {};
  const scenarioEditingModule = createScenarioEditingModule({
    execute, scheduleAutoSave, saveScenarios, scheduleAutoSaveScenarios, mapData, scheduleAutoSaveMap,
    provinceGridOps, nodes,
  });
  // Phase 3：省份“归属标签网格”（笔刷/套索/自动省界）。省份定义表就是 baseMaps[key].terrain，
  // 所以这里只借用 scenarioEditing 的 baseMaps ref，不另建第二套表。
  const provinceEditingModule = createProvinceEditingModule({
    execute, baseMaps: scenarioEditingModule.baseMaps, scheduleAutoSaveScenarios,
    guardWrite, isReadOnly: gateIsReadOnly,
    // 批量铺底（B）要把旧省的**归属 / 易主记录**迁给新省 —— 键就是省份 id，
    // 不迁移就会在 12 个剧本里留下指向不存在省份的孤儿键（画布上看不见却仍参与分组与谱系计算）。
    scenarios: scenarioEditingModule.scenarios,
    // P0-4（2026-10-25）：文化/宗教派生要**同时**写逐格网格（高度图）与省份摘要（terrain），
    // 一条命令里两处都改 —— 高度图读写仍然只经 scenarioEditing 的这两个唯一入口。
    getHeightmapFor: scenarioEditingModule.getHeightmapFor,
    commitHeightmap: scenarioEditingModule.commitHeightmap,
  });
  provinceGridOps.shiftForDelete = provinceEditingModule.shiftProvinceGridForDelete;
  provinceGridOps.restore = provinceEditingModule.restoreProvinceGrid;
  provinceGridOps.stamp = provinceEditingModule.stampProvinceGrid;
  // 生成地形时同一条 undo 里写河（scenarioEditing 调，写口仍在 provinceEditing）
  provinceGridOps.setBaseMapRivers = provinceEditingModule.setBaseMapRivers;
  // 生成地形时同一条 undo 里写地形注记（2026-11-04；与河同一笔，写口在 provinceEditing）
  provinceGridOps.setTerrainLabels = provinceEditingModule.setTerrainLabels;
  const searchModule = createSearchModule({ nodes, scenarios: scenarioEditingModule.scenarios });
  const interiorModule = createInteriorModule({ execute, scheduleAutoSave, nodes, isReadOnly: gateIsReadOnly });
  const areaEditingModule = createAreaEditingModule({ execute, scheduleAutoSave });
  // 太空实体编辑（B6 太空标记 / B7 部队卡片）：扁平数组，坐标系为“相对恒星”的系内偏移
  const spaceEditingModule = createSpaceEditingModule({ execute, scheduleAutoSave });
  const mapDataEditingModule = createMapDataEditingModule({
    mapData, nodes, execute, scheduleAutoSave, scheduleAutoSaveMap,
  });
  // A3（2026-10-08）：高度图**逐格通道笔刷**（文化 / 宗教）—— 行星主编辑器补齐文化/宗教涂抹能力。
  // 走“抬手 diff”模式（见模块头注释），与本仓 provinceEditing 的省份笔刷同一套手感与粒度。
  const channelBrushModule = createChannelBrushModule({ mapData, execute, scheduleAutoSaveMap });

  // 从模块解构常用 state（保持原 store 内引用）
  const {
    searchQuery, searchResults, searchMatchIndex, searchLayerFilter, searchPlaceTypeFilter,
    isFilterOpen, currentMatchNode, clearSearch, performSearch, includeScenarios,
    toggleLayerFilter, togglePlaceTypeFilter, toggleIncludeScenarios,
    cycleSearchMatch, isNodeMatched, isCurrentMatch, isWikilinkMatch,
  } = searchModule;
  const { interiorData, interiorReferenceImages } = interiorModule;
  const { areaZones, areaRoutes, areaMarkers, areaTextLabels, areaReferenceImages } = areaEditingModule;
  const { spaceMarkers, fleetCards } = spaceEditingModule;
  const { scenarios } = scenarioEditingModule; // 转正 id 级联需改写 ownership（省份归属）键

  const worlds = computed(() => nodes.value.filter(n => n.layer === 'world'));
  const starDomains = computed(() => nodes.value.filter(n => n.layer === 'star_domain'));
  const galaxies = computed(() => nodes.value.filter(n => n.layer === 'galaxy'));
  const planets = computed(() => nodes.value.filter(n => n.layer === 'planet'));
  const starNodes = computed(() => nodes.value.filter(n => n.layer === 'star'));
  const locations = computed(() => nodes.value.filter(n => n.layer === 'location' || n.layer === 'city' || n.layer === 'town'));

  // 默认势力颜色表
  const FACTION_COLORS = {
    '蓝镜帝国': '#4A90D9',
    '绿野联邦': '#5CB85C',
    '赤焰王国': '#E74C3C',
    '紫晶商会': '#9B59B6',
    '金辉共和国': '#F39C12',
    '青霜联盟': '#1ABC9C',
    '橙光同盟': '#E67E22',
    '银月帝国': '#95A5A6',
  };

  function getFactionColor(faction) {
    if (!faction) return '#6b5b95';
    if (FACTION_COLORS[faction]) return FACTION_COLORS[faction];
    // 根据 faction 字符串生成确定性颜色
    let hash = 0;
    for (let i = 0; i < faction.length; i++) {
      hash = faction.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue}, 70%, 60%)`;
  }

  const currentWorldDomains = computed(() => {
    if (!currentWorld.value) return [];
    return starDomains.value.filter(d => d.parentId === currentWorld.value.id).map(d => ({
      ...d,
      factionColor: d.factionColor || getFactionColor(d.faction),
    }));
  });

  const currentDomainGalaxies = computed(() => {
    if (!currentDomain.value) return [];
    return galaxies.value.filter(g => g.parentId === currentDomain.value.id);
  });

  const currentSystemPlanets = computed(() => {
    if (!currentSystem.value) return [];
    // 2026-12-26：主恒星节点（layer 'star'）也是星系子节点 —— SystemDetailView 的 systemBodies
    // 本来就按 layer==='star' 拆主恒星/伴星，但这里此前漏了 star 层（生成器产出主恒星后点进系内是空的）。
    return [...planets.value, ...starNodes.value, ...locations.value].filter(p => p.parentId === currentSystem.value.id);
  });

  const currentPlanetPlaces = computed(() => {
    if (!currentPlanet.value) return [];
    // 行星地图只显示聚落（城市/城镇/村庄）+ 地点，不显示设施/区域/地形
    return nodes.value.filter(p =>
      p.parentId === currentPlanet.value.id &&
      ['city', 'town', 'village', 'location'].includes(p.layer)
    );
  });

  // 区域地图（下钻视图）：显示当前区域/聚落的子节点（设施/建筑/小区等）
  const currentAreaPlaces = computed(() => {
    if (!currentArea.value) return [];
    return nodes.value.filter(p => p.parentId === currentArea.value.id);
  });

  // 建筑内部：当前建筑的家具/物品列表
  const currentBuildingFurniture = computed(() => {
    if (!currentBuilding.value) return [];
    const data = interiorData.value[currentBuilding.value.id];
    return data?.floors || [];
  });

  const currentDomainAllGalaxies = computed(() => {
    if (!currentDomain.value) return [];
    const domainGalaxies = galaxies.value.filter(g => g.parentId === currentDomain.value.id);
    return domainGalaxies;
  });

  const getHyperlanesByNode = computed(() => {
    return (nodeId) => hyperlanes.value.filter(h => h.fromId === nodeId || h.toId === nodeId);
  });

  const currentDomainHyperlanes = computed(() => {
    if (!currentDomain.value) return [];
    const domainGalaxyIds = new Set(currentDomainGalaxies.value.map(g => g.id));
    return hyperlanes.value.filter(h => {
      if (domainGalaxyIds.has(h.fromId) && domainGalaxyIds.has(h.toId)) return true;
      return domainGalaxyIds.has(h.fromId) || domainGalaxyIds.has(h.toId);
    });
  });

  const getHyperlanesForNode = computed(() => {
    return (nodeId) => hyperlanes.value.filter(h => h.fromId === nodeId || h.toId === nodeId);
  });

  const isSearching = computed(() => searchQuery.value.trim().length > 0);

  // 当前 vault 中存在的层级类型（用于过滤选项）
  const availableLayers = computed(() => {
    const layers = new Set(nodes.value.map(n => n.layer));
    const order = ['world', 'star_domain', 'galaxy', 'star', 'planet', 'moon', 'region', 'city', 'town', 'village', 'building', 'facility', 'location'];
    return order.filter(l => layers.has(l));
  });

  // 当前 vault 中存在的地点类型（第二维度过滤选项）。
  // 枚举单源 utils/placeTypes.js（A-3）；**枚举外的现存值也放进来** —— 笔记手写的第 9 种类型
  // 若不进筛选选项，用户永远筛不出来（静默不可达，与下拉吞值同族）。
  const availablePlaceTypes = computed(() => {
    const present = [...new Set(nodes.value.map(n => n.placeType).filter(Boolean))];
    const inEnum = PLACE_TYPES.filter(t => present.includes(t));
    const outEnum = present.filter(t => !PLACE_TYPES.includes(t));
    return [...inEnum, ...outEnum];
  });

  const layerLabels = {
    world: '世界', star_domain: '星域', galaxy: '星系', star: '恒星',
    planet: '行星', moon: '卫星', region: '区域', city: '城市',
    town: '城镇', village: '村庄', building: '建筑', facility: '设施', location: '地点', unknown: '未知'
  };

  // 读料桥写口（N3a-3）：绑定 / 解绑 / 候选导入。
  // 位置说明：它要 `layerLabels`（层级中文标签的**唯一**来源）来把候选的层级别名归一到 id，
  // 所以必须在 layerLabels 之后创建（前面的模块块里放会撞上 const 的 TDZ）。
  // 写入一律走既有的 `addNode` / `execute`，本模块不碰磁盘、不写笔记。
  const loreBindingModule = createLoreBindingModule({
    nodes, execute, scheduleAutoSave, addNode, layerLabels,
  });

  const tree = computed(() => {
    const map = new Map();
    nodes.value.forEach(n => map.set(n.id, { ...n, children: [] }));
    const roots = [];
    nodes.value.forEach(n => {
      if (n.parentId && map.has(n.parentId)) {
        map.get(n.parentId).children.push(map.get(n.id));
      } else if (!n.parentId) {
        roots.push(map.get(n.id));
      }
    });
    const layerOrder = ['world', 'star_domain', 'galaxy', 'planet', 'region', 'city', 'town', 'location', 'unknown'];
    const sortByLayer = (node) => {
      if (node.children) {
        node.children.sort((a, b) =>
          layerOrder.indexOf(a.layer) - layerOrder.indexOf(b.layer)
        );
        node.children.forEach(sortByLayer);
      }
    };
    roots.forEach(sortByLayer);
    return roots;
  });

  async function loadGeodata() {
    const result = await window.sitianAPI.getGeodata();
    if (result.success) {
      const validated = validateNodes(result.data.nodes || []);
      nodes.value = validated.nodes;
      hyperlanes.value = result.data.hyperlanes || [];
      domainBorderOverrides.value = result.data.domainBorderOverrides || {};
      interiorData.value = result.data.interiorData || {};
      areaZones.value = result.data.areaZones || {};
      areaRoutes.value = result.data.areaRoutes || {};
      areaMarkers.value = result.data.areaMarkers || {};
      areaTextLabels.value = result.data.areaTextLabels || {};
      areaReferenceImages.value = result.data.areaReferenceImages || {};
      interiorReferenceImages.value = result.data.interiorReferenceImages || {};
      // B6/B7 太空实体：缺字段兼容（无 id/systemId 的脏数据被过滤，类型/数值补默认值）
      spaceMarkers.value = normalizeSpaceMarkers(result.data.spaceMarkers);
      fleetCards.value = normalizeFleetCards(result.data.fleetCards);
    } else {
      console.error('Failed to load geodata:', result.error);
      nodes.value = [];
      hyperlanes.value = [];
      domainBorderOverrides.value = {};
      interiorData.value = {};
      areaZones.value = {};
      areaRoutes.value = {};
      areaMarkers.value = {};
      areaTextLabels.value = {};
      areaReferenceImages.value = {};
      interiorReferenceImages.value = {};
      spaceMarkers.value = [];
      fleetCards.value = [];
    }
  }

  /**
   * 校验并清理节点数据，防止异常坐标导致渲染错误
   * 返回 { nodes: 清理后的节点数组, violations: 层级越级违规数 }（B1）
   *
   * @param {Array} rawNodes 要校验的节点
   * @param {Set<string>} [knownIds] 额外可见的节点 id 集合 —— “增量新增”时必须传：
   *   只校验新增节点时，它们的父级（既有节点）不在 rawNodes 里，会误判为“parentId 不存在”而置空
   *   （实测：项目面板新建的实体在画布上被摘掉父子关系，实体树缩进全变成 0 级）。
   */
  function validateNodes(rawNodes, knownIds = null) {
    const COORD_MIN = -10000;
    const COORD_MAX = 10000;
    const idVisible = (id) => rawNodes.some(n => n.id === id) || (knownIds ? knownIds.has(id) : false);

    const cleaned = rawNodes.map(node => {
      const coord = node.coordinate || {};
      let x = coord.x;
      let y = coord.y;

      // 校验坐标范围
      if (typeof x !== 'number' || !isFinite(x)) x = null;
      if (typeof y !== 'number' || !isFinite(y)) y = null;
      if (x !== null && (x < COORD_MIN || x > COORD_MAX)) {
        console.warn(`[Geodata] 节点 "${node.name}" 的 X 坐标 ${x} 超出范围，已重置`);
        x = null;
      }
      if (y !== null && (y < COORD_MIN || y > COORD_MAX)) {
        console.warn(`[Geodata] 节点 "${node.name}" 的 Y 坐标 ${y} 超出范围，已重置`);
        y = null;
      }

      // 校验 parentId 是否存在
      if (node.parentId && !idVisible(node.parentId)) {
        console.warn(`[Geodata] 节点 "${node.name}" 的 parentId "${node.parentId}" 不存在`);
        node.parentId = null;
      }

      // 自引用父级（parentId 指向自身）视为无效父级：
      // 会造成树构建自嵌套（tree computed 的 children 循环引用），与"parentId 不存在"同类的数据脏污，直接置空
      if (node.parentId && node.parentId === node.id) {
        console.warn(`[Geodata] 节点 "${node.name}" 的 parentId 指向自身，已置空`);
        node.parentId = null;
      }

      return {
        ...node,
        coordinate: { x, y },
        tags: Array.isArray(node.tags) ? node.tags : [],
      };
    });

    // 循环引用检测：A → B → C → A
    detectCycles(cleaned);

    // B1 越级校验：子节点 layer 必须比父节点 layer 在 LAYER_ORDER 更深（严格大于）。
    // 未知层级（indexOf === -1）无法比较，跳过不判。
    const violations = countLayerOrderViolations(cleaned);
    return { nodes: cleaned, violations };
  }

  /**
   * 检测并打破循环引用（A → B → C → A）
   */
  function detectCycles(nodes) {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const visited = new Set();
    const inStack = new Set();
    const cycles = [];

    function dfs(nodeId, path) {
      if (inStack.has(nodeId)) {
        // 发现循环
        const cycleStart = path.indexOf(nodeId);
        const cycle = path.slice(cycleStart).concat(nodeId);
        cycles.push(cycle);
        return;
      }
      if (visited.has(nodeId)) return;
      
      const node = byId.get(nodeId);
      if (!node || !node.parentId) return;

      visited.add(nodeId);
      inStack.add(nodeId);
      path.push(nodeId);
      
      dfs(node.parentId, path);
      
      path.pop();
      inStack.delete(nodeId);
    }

    for (const node of nodes) {
      if (!visited.has(node.id)) {
        dfs(node.id, []);
      }
    }

    // 打破循环：将循环中最后一个节点的 parentId 置空
    for (const cycle of cycles) {
      const breakNodeId = cycle[cycle.length - 2]; // 最后一个边的起点
      const breakNode = byId.get(breakNodeId);
      if (breakNode) {
        console.warn(`[Geodata] 检测到循环引用: ${cycle.map(id => byId.get(id)?.name || id).join(' → ')}，已打破（${breakNode.name} 的 parentId 置空）`);
        breakNode.parentId = null;
      }
    }

    return cycles;
  }

  /**
   * 统计层级越级违规（B1）：console.warn 列出并返回违规数
   */
  function countLayerOrderViolations(cleanedNodes) {
    const byId = new Map(cleanedNodes.map(n => [n.id, n]));
    let violations = 0;
    for (const node of cleanedNodes) {
      if (!node.parentId) continue;
      const parent = byId.get(node.parentId);
      if (!parent) continue;
      const childIdx = LAYER_ORDER.indexOf(node.layer);
      const parentIdx = LAYER_ORDER.indexOf(parent.layer);
      if (childIdx === -1 || parentIdx === -1) continue;
      if (childIdx < parentIdx) {
        violations++;
        console.warn(
          `[Geodata] 越级节点 "${node.name}"(layer=${node.layer}) 的父级 "${parent.name}"(layer=${parent.layer}) 层级不比其更深`
        );
      }
    }
    return violations;
  }

  async function reextract() {
    // 重提取会整库重写 <vault>/.sitian/geodata.json → 属落盘写，只读态必须拒绝
    const gate = guardWrite('重新提取');
    if (!gate.ok) return gate;
    // Phase 2.4：已打开项目时画布的事实源是项目文件 —— 重提取会把知识库数据倒进当前画布，
    // 与“有项目用项目”直接冲突。明确拒绝并给出可行做法（不是静默失败）。
    if (canvasSourceRef.value === 'project') {
      return { ok: false, error: '已打开项目：画布数据来自项目文件，重提取请先关闭项目' };
    }
    const result = await window.sitianAPI.reextractGeodata();
    if (result.success) {
      nodes.value = result.data.nodes || [];
      const autoHyperlanes = result.data.hyperlanes || [];
      const userHyperlanes = hyperlanes.value.filter(h => !h.id.startsWith('auto_'));
      hyperlanes.value = [...autoHyperlanes, ...userHyperlanes];
      // 保留仅存在于缓存中的编辑器数据（提取结果不含这些字段）
      // interiorData / areaZones / areaMarkers 等不受影响，因为它们不走提取
    }
  }

  async function saveGeodata() {
    const gate = guardWrite('保存地理数据');
    if (!gate.ok) return gate;
    // Phase 2.4：已打开项目 → 落盘去向是项目文件（projectStore 是项目文件的唯一写者）
    // ⚠️ 同上：只承诺“已推给 projectStore”，不承诺已落盘（staged/persisted 显式标明）。
    if (canvasSourceRef.value === 'project') {
      const r = syncCanvasToProject('保存地理数据');
      return { success: r.ok !== false, source: 'project', staged: true, persisted: false, reason: r.reason };
    }
    // 深拷贝去除 Vue reactive Proxy，否则 Electron IPC 会报 "An object could not be cloned"
    const data = JSON.parse(JSON.stringify({
      nodes: nodes.value,
      hyperlanes: hyperlanes.value,
      domainBorderOverrides: domainBorderOverrides.value,
      interiorData: interiorData.value,
      areaZones: areaZones.value,
      areaRoutes: areaRoutes.value,
      areaMarkers: areaMarkers.value,
      areaTextLabels: areaTextLabels.value,
      areaReferenceImages: areaReferenceImages.value,
      spaceMarkers: spaceMarkers.value,
      fleetCards: fleetCards.value,
      updatedAt: new Date().toISOString()
    }));
    await window.sitianAPI.saveGeodata(data);
  }

  // ===== 剧本地图持久化（独立文件 scenarios.json）=====
  const saveStatus = ref('idle'); // 'idle' | 'saving' | 'staged' | 'saved' | 'error'

  /**
   * 最近一次保存失败的**原因**（2026-10-09）。
   *
   * 🔴 为什么必须存下来：原来 `saveStatus === 'error'` 只表达"失败了"，原因当场丢掉 ——
   *    用户屏幕上只有四个字“保存失败”，既不知道发生了什么，也不知道该怎么办
   *    （暮雨实测：“保存失败就是保存失败，我没看到其他内容”）。
   *    现在与 `projectStore.lastError` 对齐：失败留下原因，下一次成功保存才清。
   * ⚠️ 同时**取消了 error 的 5s 自动回 idle**：一闪而过的失败提示等于没提示
   *    （projectStore 的 setSaveStatus 注释里早已写明这条，画布侧当时漏了）。
   */
  const lastSaveError = ref('');

  /**
   * 叙事状态变更指纹（2026-09-24）。
   *
   * 🔴 为什么必须显式给信号：`updateNode` 是 `Object.assign(node, updates)` —— **就地改字段**，
   *    既不换 `nodes` 数组引用、也不换节点对象。于是所有“监听数组 / 对象引用”的浅 watch
   *    都不会触发 —— 状态改了，画布上的淡化却不生效（用户只会以为功能没做）。
   *    这里提供一个单调递增的重绘信号，由各画布 watch。
   * ⚠️ undo / redo 也会就地回填 status，所以两处都要 ++，否则**撤销后淡化不还原**。
   */
  const statusRevision = ref(0);
  let saveStatusTimer = null;

  async function saveScenarios() {
    if (!scenarioEditingModule) return;
    const gate = guardWrite('保存剧本');
    if (!gate.ok) return gate;
    // Phase 2.4：已打开项目 → 剧本随项目文件落盘
    // ⚠️ 项目态**不得宣称 'saved'**（2026-09-24 修）：这里只是把改动推给 projectStore，
    //    真正的落盘由 projectStore 的 800ms 防抖自动保存完成（成败由 projectStore.saveStatus 表达）。
    //    旧实现在此直接设 'saved' = **谎报成功**：状态栏说“已保存”时数据还在内存里。
    if (canvasSourceRef.value === 'project') {
      saveStatus.value = 'saving';
      const r = syncCanvasToProject('保存剧本');
      if (r.ok) {
        lastSaveError.value = '';
        saveStatus.value = 'staged';   // staged = 已交给项目，等待落盘
      } else {
        // ⚠️ 这个分支以前把 `r.error` 就地丢掉了 —— 用户只看到“保存失败”四个字
        lastSaveError.value = r.error || '项目接线未就绪（projectStore 未装载）';
        saveStatus.value = 'error';
      }
      // “已交给项目”是瞬时态，3s 后回落；**error 不设 TTL**（见 lastSaveError 说明）
      if (saveStatusTimer) clearTimeout(saveStatusTimer);
      saveStatusTimer = setTimeout(() => {
        if (saveStatus.value === 'staged') saveStatus.value = 'idle';
      }, 3000);
      return r;
    }
    saveStatus.value = 'saving';
    try {
      const data = JSON.parse(JSON.stringify({
        version: 2,
        baseMaps: scenarioEditingModule.baseMaps.value,
        scenarios: scenarioEditingModule.scenarios.value,
        // 切片书签（项目级）：与剧本容器平行，不带上它 = 保存一次就丢书签
        slicePoints: scenarioEditingModule.slicePoints.value,
        // 剧本集（项目级）：不带上它 = 保存一次就把多时间线分组合并回默认组
        groups: adoptOrphanGroups(scenarioEditingModule.scenarioGroups.value, Object.values(scenarioEditingModule.scenarios.value || {})),
        updatedAt: new Date().toISOString()
      }));
      await window.sitianAPI.saveScenarios(data);
      lastSaveError.value = '';
      saveStatus.value = 'saved';
      if (saveStatusTimer) clearTimeout(saveStatusTimer);
      saveStatusTimer = setTimeout(() => {
        if (saveStatus.value === 'saved') saveStatus.value = 'idle';
      }, 3000);
    } catch (err) {
      lastSaveError.value = (err && err.message) || String(err) || '未知原因';
      saveStatus.value = 'error';
      // ⚠️ 刻意**不设 TTL**（2026-10-09 与 projectStore 对齐）：旧实现 5s 后自动回 idle，
      //    失败提示一闪而过。现在常驻，由下一次成功保存来清。
      if (saveStatusTimer) clearTimeout(saveStatusTimer);
    }
  }

  // 防抖保存剧本（笔刷拖拽时避免频繁写盘）
  let scenarioSaveTimer = null;
  // 手势闸门（第十九修·一）：拖笔期间到点的保存一律顺延，抬手 + 静默窗口后再补
  const scenarioSaveDeferrer = createSaveDeferrer();
  function runScenarioAutoSave() {
    scenarioSaveTimer = null;
    if (scenarioSaveDeferrer.check() === 'wait') {
      scenarioSaveTimer = setTimeout(runScenarioAutoSave, SAVE_DEFER_RETRY_MS);
      return;
    }
    saveScenarios();
  }
  function scheduleAutoSaveScenarios() {
    canvasChangeSeq += 1;           // 剧本又改了、还没并进 project（见 canvasChangeSeq）
    if (gateIsReadOnly.value) return;
    if (scenarioSaveTimer) clearTimeout(scenarioSaveTimer);
    scenarioSaveTimer = setTimeout(runScenarioAutoSave, 300);
  }

  // ===== 自动保存 =====
  // 模块级可变状态：自动保存定时器（geodata 域持有，经 ctx 以函数引用方式供各子模块调度）
  let autoSaveTimer = null;
  let autoSaveMapTimer = null;
  // 画布“待同步改动”的单调序号（2026-12-31）：画布上的写入只要还会走防抖（scheduleAutoSave*）就 +1。
  //   谁用它：projectStore.saveProjectNow 的 superseded 守卫 —— 保存 await 期间画布若又变了
  //   （undo/redo 只调度防抖、**不立刻换 project.value**），只比 `project.value !== snapshotOf`
  //   抓不到它，保存完成会把旧 merged 写回内存+画布（test_190 d2“直接调用重生成后 undo 没回到
  //   原态”：undo 后 100ms 内被在途自动保存用重生成态的实体表刷了回去）。
  let canvasChangeSeq = 0;
  // 手势闸门的顺延状态（每链一份：景况不同、上限各自计）
  const autoSaveDeferrer = createSaveDeferrer();
  const mapSaveDeferrer = createSaveDeferrer();
  // 待保存的行星集合：flush 时用它把“还在防抖窗口里”的地图改动真正写掉。
  // 🔴 原 flushSave 只是 clearTimeout —— **清掉定时器等于把改动直接扔掉**（退出/关闭时丢手绘）。
  const pendingMapIds = new Set();

  function scheduleAutoSave() {
    canvasChangeSeq += 1;
    if (!autoSaveEnabled.value) return;
    if (gateIsReadOnly.value) return; // 只读态：不起自动保存定时器（落盘必被拒，省无谓的定时器与报错）
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(runAutoSave, AUTO_SAVE_DELAY);
  }

  // ── B2（2026-11-05）：撤销/重做也要落盘 ─────────────────────────────────
  // 写口自己的保存只覆盖"第一次 execute"；撤销时没人补，于是"改了 → Ctrl+Z → 重开又回来"
  // 会反复出现（事件表 / 标记 / 019 重导都踩过）。这里把两条链都挂到统一钩子上：
  // 剧本层（300ms）+ 画布层（800ms，项目态会 syncCanvasToProject），都是防抖，连按撤销不会写盘风暴。
  // 两条链各自有"只读 / 自动保存关闭 / 手势闸门"的判定，钩子不绕过它们。
  setHistoryPersistHook(() => {
    scheduleAutoSaveScenarios();
    scheduleAutoSave();
  });

  // 手势闸门（第十九修·一）：到点先问"人手还在画布上吗"，在就顺延（上限 5s，见 interactionGate.js）
  function runAutoSave() {
    autoSaveTimer = null;
    if (autoSaveDeferrer.check() === 'wait') {
      autoSaveTimer = setTimeout(runAutoSave, SAVE_DEFER_RETRY_MS);
      return;
    }
    saveGeodata();
  }

  function scheduleAutoSaveMap(planetId) {
    canvasChangeSeq += 1;
    if (!autoSaveEnabled.value) return;
    if (gateIsReadOnly.value) return;
    if (planetId) pendingMapIds.add(planetId);
    if (autoSaveMapTimer) clearTimeout(autoSaveMapTimer);
    autoSaveMapTimer = setTimeout(runAutoSaveMap, AUTO_SAVE_DELAY);
  }

  function runAutoSaveMap() {
    autoSaveMapTimer = null;
    if (mapSaveDeferrer.check() === 'wait') {
      autoSaveMapTimer = setTimeout(runAutoSaveMap, SAVE_DEFER_RETRY_MS);
      return;
    }
    const ids = [...pendingMapIds];
    pendingMapIds.clear();
    for (const id of ids) {
      if (mapData.value[id]) saveMapData(id, mapData.value[id]);
    }
  }

  /**
   * 把“还没落盘的改动”立刻写完（退出 / 关闭项目 / 切库前调用）。
   * ⚠️ 三条链路都要真的保存：地理数据、行星地图（防抖窗口内的）、剧本。
   *    只 clearTimeout 不保存 = 静默丢改动（曾经的实现就是这样，用户手绘时间直接蒸发）。
   */
  async function flushSave() {
    if (scenarioSaveTimer) {
      clearTimeout(scenarioSaveTimer);
      scenarioSaveTimer = null;
      try { await saveScenarios(); } catch (e) { console.warn('[flush] 保存剧本失败:', e); }
    }
    if (autoSaveTimer) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
      await saveGeodata();
    }
    if (autoSaveMapTimer) {
      clearTimeout(autoSaveMapTimer);
      autoSaveMapTimer = null;
    }
    const ids = [...pendingMapIds];
    pendingMapIds.clear();
    for (const id of ids) {
      try {
        if (mapData.value[id]) await saveMapData(id, mapData.value[id]);
      } catch (e) { console.warn('[flush] 保存行星地图失败:', id, e); }
    }
  }

  // 退出前落盘（数据安全承诺）：主进程 quit 前会调 quitFlush.flushAll()，
  // 这里把画布侧未落盘的改动写完（priority 0 = 先于项目落盘执行）。
  registerFlush('geodata', async () => { await flushSave(); return { success: true }; }, 0);

  // ===== 地图数据持久化 =====
  // 多世界坐标缓存隔离（P2-2）：写盘 key = worldId/planetId（如 幻境/乐园星），
  // 防止未来允许跨世界同名时 mapdata.json key 覆盖；内存索引仍用 planetId（全局唯一）
  function getWorldIdForNode(nodeId) {
    const visited = new Set();
    let cur = nodes.value.find(n => n.id === nodeId);
    while (cur && cur.id && !visited.has(cur.id)) {
      visited.add(cur.id);
      if (cur.layer === 'world') return cur.id;
      cur = nodes.value.find(n => n.id === cur.parentId);
    }
    return '';
  }

  function getMapDataKey(planetId) {
    const w = getWorldIdForNode(planetId);
    return w ? `${w}/${planetId}` : planetId;
  }

  async function loadMapData(planetId) {
    try {
      // 内存缓存命中直接返回（批次A3：避免每次进入行星视图都重走 IPC+JSON 解析；
      // 清除坐标缓存时 App 侧会整体重置 mapData，不会供旧数据）
      if (mapData.value[planetId]) return mapData.value[planetId];
      // Phase 2.5：项目模式下**不回退知识库缓存** —— 项目就是唯一事实源。
      // 否则“项目里没有这张行星图”会从知识库缓存回填，下一次保存又把它写进项目文件
      // （静默把知识库数据灌进项目 = 两套事实源混流，正是接线要消灭的形态）。
      // 需要把知识库的行星图带进项目，走“新建项目时以知识库为基底”（projectStore.createProjectFromVault）。
      if (canvasSourceRef.value === 'project') return null;
      const key = getMapDataKey(planetId);
      const result = await window.sitianAPI.getMapData(key);
      let data = result.success ? result.data : null;
      // 兼容迁移：新 key（worldId/planetId）无数据时读旧 key（纯 planetId）并迁移
      if (!data && key !== planetId) {
        const legacy = await window.sitianAPI.getMapData(planetId);
        if (legacy.success && legacy.data) {
          data = legacy.data;
          await saveMapData(planetId, data);
        }
      }
      if (data) {
        migrateReferenceImages(planetId, data);
        // 创建新对象触发 Vue 3 ref 的响应式更新（直接设置嵌套属性在某些情况下不触发 computed）
        mapData.value = { ...mapData.value, [planetId]: data };
        return data;
      }
    } catch (e) {
      console.error('loadMapData failed:', e);
    }
    return null;
  }

  async function saveMapData(planetId, data) {
    const gate = guardWrite('保存行星地图');
    if (!gate.ok) return gate;
    // Phase 2.4：已打开项目 → 地图数据落进项目文件（mapData 已在内存态更新，这里只触发项目侧落盘）
    // ⚠️ 返回值只承诺“已推给 projectStore”，**不承诺已落盘**（落盘由 projectStore 的 800ms 防抖完成）——
    //    旧实现恒返回 `{success:true}`，调用方会误判成“已写入磁盘”（2026-09-24 修）。
    if (canvasSourceRef.value === 'project') {
      const r = syncCanvasToProject(`保存行星地图 ${planetId || ''}`.trim());
      return { success: r.ok !== false, source: 'project', staged: true, persisted: false };
    }
    try {
      // 深拷贝去除 Vue reactive Proxy（仅用于 IPC 传输）。
      // TypedArray 必须显式转普通数组：JSON.stringify(new Float32Array(3)) → {"0":..}
      // （无 length），读回 new Float32Array(obj) 得到空数组 —— 高度图/地形网格曾被静默清空。
      const cloned = JSON.parse(JSON.stringify(data, jsonSafeReplacer));
      const result = await window.sitianAPI.saveMapData(getMapDataKey(planetId), cloned);
      // 注意：不再 mapData.value[planetId] = cloned —— 替换对象会让已入栈的
      // undo/redo 闭包与 selectedProvince 等选中引用全部失效（2026-08-16 修复：
      // autoSave 触发后撤销失灵、选中对象与数据分离的存量根因）
      return result;
    } catch (e) {
      console.error('saveMapData failed:', e);
      return { success: false, error: e.message };
    }
  }

  function saveMapDataImmediate(planetId) {
    if (!mapData.value[planetId]) return;
    // 必须走 saveMapData：它负责 ① 世界前缀化 key（旧实现直写 planetId = 重新制造旧 key）
    // ② TypedArray → 普通数组的 JSON replacer（直传 TypedArray 会被 stringify 成无 length 的对象）
    return saveMapData(planetId, mapData.value[planetId]);
  }

  // 旧单图结构迁移到数组（loadMapData 时调用）
  function migrateReferenceImages(planetId, map) {
    if (!map) return;
    if (map.referenceImage && !Array.isArray(map.referenceImages)) {
      map.referenceImages = [{ ...map.referenceImage, id: `ref_${Date.now()}` }];
      delete map.referenceImage;
    }
    if (!Array.isArray(map.referenceImages)) map.referenceImages = [];
  }

  function updateNodePosition(id, x, y) {
    if (!guardWrite('移动节点').ok) return;
    const node = nodes.value.find(n => n.id === id);
    if (node) {
      node.coordinate.x = x;
      node.coordinate.y = y;
      // 2026-12-26 P1-B：拖动 = 手改坐标（重生成属性级合并时照旧生效）
      if (isGeneratedNode(node)) node.userEdited = { ...(node.userEdited || {}), coordinate: true };
      scheduleAutoSave();
    }
  }

  // 切换节点锁定（锁定后不可拖拽/微调）
  function toggleNodeLock(id) {
    if (!guardWrite('锁定节点').ok) return;
    const node = nodes.value.find(n => n.id === id);
    if (node) {
      node.locked = !node.locked;
      scheduleAutoSave();
    }
  }

  // ===== 节点拖拽撤销支持 =====
  // 模块级可变状态：节点拖拽起始坐标捕获（节点域持有）
  let dragStartCoord = null;
  let dragStartId = null;
  let dragStartUserMoved = false;

  function beginNodePositionCapture(id) {
    const node = nodes.value.find(n => n.id === id);
    if (node) {
      dragStartId = id;
      dragStartCoord = { x: node.coordinate.x, y: node.coordinate.y };
      dragStartUserMoved = !!node.userMoved;   // 撤销要连这个一起还原（见 endNodePositionCapture）
    }
  }

  function endNodePositionCapture() {
    if (!dragStartId || !dragStartCoord) return;
    const node = nodes.value.find(n => n.id === dragStartId);
    if (!node) { dragStartId = null; dragStartCoord = null; return; }
    const endCoord = { x: node.coordinate.x, y: node.coordinate.y };
    const startCoord = { ...dragStartCoord };
    const startUserMoved = dragStartUserMoved;
    const nodeId = dragStartId;
    // 🔴 2026-11-25 第七轮：**没有位移就不是拖拽**。
    //    编辑模式下 mousedown 落在行星上就会 begin 捕获（那是为了真拖拽），但单击也会走到这里。
    //    旧实现无条件 `node.userMoved = true` 并压一条 undo → 单击行星会把它从公式位“瞬移”到
    //    提取器留下的旧坐标（本项目 fixture 实测 y 从 +29 跳到 -200），而且撤销栈里多一条空命令。
    //    属性面板的点击链就是被这一跳打断的：mouseup 时行星已经不在点击位置，hitTest 变成 null。
    if (endCoord.x === startCoord.x && endCoord.y === startCoord.y) {
      dragStartId = null;
      dragStartCoord = null;
      dragStartUserMoved = false;
      return;
    }
    // 标记为用户手动放置的坐标，布局重算时优先保留
    node.userMoved = true;
    execute({
      type: 'move-node',
      label: '移动节点',
      // 🔴 `userMoved` 必须**一起**进 undo/redo（2026-10-18 第十一修）：
      //    它原先写在命令外面 —— 撤销只把坐标还原，`userMoved` 仍是 true，
      //    于是"撤销之后节点跳到那个从没显示过的旧坐标上"（拖动一个从未摆过的节点时最明显：
      //    撤销后它从环形位置瞬移到提取器留下的遗留坐标）。判据见 test_116 f5。
      undo: () => {
        const n = nodes.value.find(nn => nn.id === nodeId);
        if (n) { n.coordinate.x = startCoord.x; n.coordinate.y = startCoord.y; n.userMoved = startUserMoved; }
      },
      redo: () => {
        const n = nodes.value.find(nn => nn.id === nodeId);
        if (n) { n.coordinate.x = endCoord.x; n.coordinate.y = endCoord.y; n.userMoved = true; }
      },
    });
    dragStartId = null;
    dragStartCoord = null;
    dragStartUserMoved = false;
    scheduleAutoSave();
  }

  // ===== 多节点拖拽撤销支持（多选批量移动：一次拖动 = 一个 undo 步骤） =====
  // 模块级可变状态：多节点拖拽起始坐标捕获（节点域持有）
  let dragStartMap = null;

  function beginMultiNodePositionCapture(ids) {
    dragStartMap = new Map();
    for (const id of ids) {
      const node = nodes.value.find(n => n.id === id);
      if (node && node.coordinate && node.coordinate.x !== null && node.coordinate.y !== null) {
        // `userMoved` 一起留底：撤销要回到"拖之前的样子"（否则坐标回去了、布局仍按旧的 userMoved 显示）
        dragStartMap.set(id, { x: node.coordinate.x, y: node.coordinate.y, userMoved: !!node.userMoved });
      }
    }
  }

  function endMultiNodePositionCapture() {
    if (!dragStartMap || dragStartMap.size === 0) return;
    const startMap = dragStartMap;
    const endMap = new Map();
    for (const id of startMap.keys()) {
      const node = nodes.value.find(n => n.id === id);
      if (node && node.coordinate) {
        endMap.set(id, { x: node.coordinate.x, y: node.coordinate.y });
        node.userMoved = true;
      }
    }
    execute({
      type: 'move-nodes',
      label: `移动 ${startMap.size} 个节点`,
      undo: () => {
        for (const [id, coord] of startMap) {
          const n = nodes.value.find(nn => nn.id === id);
          if (n && n.coordinate) { n.coordinate.x = coord.x; n.coordinate.y = coord.y; n.userMoved = !!coord.userMoved; }
        }
      },
      redo: () => {
        for (const [id, coord] of endMap) {
          const n = nodes.value.find(nn => nn.id === id);
          if (n && n.coordinate) { n.coordinate.x = coord.x; n.coordinate.y = coord.y; n.userMoved = true; }
        }
      },
    });
    dragStartMap = null;
    scheduleAutoSave();
  }

  function updateAllCoordinates(updatedNodes) {
    if (!guardWrite('批量移动节点').ok) return;
    updatedNodes.forEach(updated => {
      const node = nodes.value.find(n => n.id === updated.id);
      if (node) {
        node.coordinate.x = updated.coordinate.x;
        node.coordinate.y = updated.coordinate.y;
        node.userMoved = true;
      }
    });
    scheduleAutoSave();
  }

  /**
   * 2026-12-26 P1 编辑器：**批量坐标写口**（旋转 / 镜像 / 间距松弛 / 批量微调 = 一条 undo）。
   * 调用方（GalaxyMap 批量操作区）先拿纯函数算好 after 坐标，再一次性交进来；
   * 这里留 before 快照 → execute 一条命令。与拖拽捕获（begin/endMultiNodePositionCapture）不同：
   * 那个依赖拖拽流程的 start/end 时序，这里是一次性提交。
   * 节点原先没有 coordinate 的（没落过坐标的生成星）也能写：redo 时新建 coordinate 对象。
   * @param {Array<{id:string,x:number,y:number}>} moves
   * @param {string} [label] undo 栈里的名字
   * @returns {number|null} 实际写入的节点数；只读态/空输入返回 null
   */
  function applyNodePositionsBatch(moves, label) {
    if (!guardWrite(label || '批量调整节点坐标').ok) return null;
    const list = Array.isArray(moves) ? moves : [];
    const before = new Map();
    const after = new Map();
    for (const mv of list) {
      if (!mv || !mv.id || !Number.isFinite(mv.x) || !Number.isFinite(mv.y)) continue;
      const node = nodes.value.find(n => n.id === mv.id);
      if (!node) continue;
      before.set(mv.id, {
        coord: node.coordinate ? { x: node.coordinate.x, y: node.coordinate.y } : null,
        userMoved: !!node.userMoved,
        edited: node.userEdited ? { ...node.userEdited } : null,
      });
      after.set(mv.id, { x: mv.x, y: mv.y });
    }
    if (!before.size) return null;
    execute({
      type: 'batch-node-positions',
      label: label || `批量调整 ${before.size} 个节点`,
      category: 'property',
      undo: () => {
        for (const [id, b] of before) {
          const n = nodes.value.find(nn => nn.id === id);
          if (!n) continue;
          if (b.coord) n.coordinate = { ...b.coord }; else delete n.coordinate;
          n.userMoved = b.userMoved;
          if (b.edited) n.userEdited = { ...b.edited }; else delete n.userEdited;
        }
      },
      redo: () => {
        for (const [id, a] of after) {
          const n = nodes.value.find(nn => nn.id === id);
          if (!n) continue;
          n.coordinate = { x: a.x, y: a.y };
          n.userMoved = true;
          if (isGeneratedNode(n)) n.userEdited = { ...(n.userEdited || {}), coordinate: true };
        }
      },
    });
    scheduleAutoSave();
    return before.size;
  }

  /**
   * 2026-12-26 P1 编辑器：**批量改归属 = 一条 undo**（原先逐 node reparentNode = 每颗一条 undo）。
   * 只接受叶子星系换星域这种一层改动（不改 id、不动子节点：子节点按 parentId 跟着走，天然随父）。
   * 校验：目标父节点存在；不能改到自己；不能在目标子树里（循环检测，和 reparentNode 同口径）。
   * @returns {{ ok:boolean, moved?:number, reason?:string }}
   */
  function reparentNodesBatch(nodeIds, newParentId) {
    if (!guardWrite('批量调整归属').ok) return { ok: false, reason: '只读态（打开项目后可编辑）' };
    const ids = Array.isArray(nodeIds) ? [...new Set(nodeIds.filter(Boolean))] : [];
    if (!ids.length) return { ok: false, reason: '没有选中节点' };
    const newParent = nodes.value.find(n => n.id === newParentId);
    if (!newParent) return { ok: false, reason: '目标父节点不存在' };
    const moved = [];
    for (const id of ids) {
      if (id === newParentId) continue;
      const node = nodes.value.find(n => n.id === id);
      if (!node || node.parentId === newParentId) continue;
      // 循环检测：目标不能是当前节点的后代
      let cursor = newParent;
      let cyclic = false;
      while (cursor) {
        if (cursor.id === id) { cyclic = true; break; }
        cursor = cursor.parentId ? nodes.value.find(n => n.id === cursor.parentId) : null;
      }
      if (cyclic) continue;
      moved.push({
        id,
        from: node.parentId === undefined ? null : node.parentId,
        edited: node.userEdited ? { ...node.userEdited } : null,
      });
    }
    if (!moved.length) return { ok: false, reason: '没有可改归属的节点（已在目标星域或非法）' };
    execute({
      type: 'batch-reparent',
      label: `调整 ${moved.length} 个节点的归属`,
      category: 'property',
      undo: () => {
        for (const m of moved) {
          const n = nodes.value.find(nn => nn.id === m.id);
          if (!n) continue;
          n.parentId = m.from;
          if (m.edited) n.userEdited = { ...m.edited }; else delete n.userEdited;
        }
      },
      redo: () => {
        for (const m of moved) {
          const n = nodes.value.find(nn => nn.id === m.id);
          if (!n) continue;
          n.parentId = newParentId;
          if (isGeneratedNode(n)) n.userEdited = { ...(n.userEdited || {}), parentId: true };
        }
      },
    });
    scheduleAutoSave();
    return { ok: true, moved: moved.length };
  }

  // ===== 2026-12-31 星系地图整段重做：势力归属（只记在星系节点上，可空 = 无主）=====
  // 写纪律：每个写口首行 guardWrite；数据修改全部在 execute 的 undo/redo 回调内；一条操作 = 一条 undo。
  // 势力名单/配色存世界节点的 `factionPalette`（{ 势力名: '#rrggbb' }）—— 星系上只记名字，颜色一处定义。
  const FACTION_HEX_RE = /^#[0-9a-fA-F]{6}$/;

  /**
   * 势力笔刷（单颗 / 框选批量 / 拖拽一笔 = 一次调用 = 一条 undo）。faction 为空 = 改回无主（删字段，空值不落盘）。
   * @returns {{ ok:boolean, moved?:number, reason?:string }}
   */
  function setGalaxyFactionBatch(nodeIds, faction) {
    if (!guardWrite('势力笔刷').ok) return { ok: false, reason: '只读态（打开项目后可编辑）' };
    const name = typeof faction === 'string' ? faction.trim() : '';
    const ids = Array.isArray(nodeIds) ? [...new Set(nodeIds.filter(Boolean))] : [];
    if (!ids.length) return { ok: false, reason: '没有选中星系' };
    const changes = [];
    for (const id of ids) {
      const node = nodes.value.find(n => n.id === id);
      if (!node || node.layer !== 'galaxy') continue;
      const prev = typeof node.faction === 'string' ? node.faction : '';
      if (prev === name) continue;
      changes.push({ id, prev, edited: node.userEdited ? { ...node.userEdited } : null });
    }
    if (!changes.length) return { ok: false, reason: '没有需要改势力的星系（已在该势力或无变化）' };
    execute({
      type: 'set-galaxy-faction',
      label: name ? `势力笔刷：${changes.length} 颗星系归“${name}”` : `势力笔刷：${changes.length} 颗星系改回无主`,
      category: 'property',
      undo: () => {
        for (const c of changes) {
          const n = nodes.value.find(nn => nn.id === c.id);
          if (!n) continue;
          if (c.prev) n.faction = c.prev; else delete n.faction;
          if (c.edited) n.userEdited = { ...c.edited }; else delete n.userEdited;
        }
      },
      redo: () => {
        for (const c of changes) {
          const n = nodes.value.find(nn => nn.id === c.id);
          if (!n) continue;
          if (name) n.faction = name; else delete n.faction;
          if (isGeneratedNode(n)) n.userEdited = { ...(n.userEdited || {}), faction: true };
        }
      },
    });
    scheduleAutoSave();
    return { ok: true, moved: changes.length };
  }

  /** 内部：把世界节点的 factionPalette 读出来（{ had, prev }）。 */
  function _factionPaletteTarget(worldId) {
    const w = nodes.value.find(n => n.id === worldId && n.layer === 'world') || null;
    if (!w) return { ok: false, reason: '世界不存在' };
    const raw = w.factionPalette && typeof w.factionPalette === 'object' && !Array.isArray(w.factionPalette) ? w.factionPalette : null;
    return { ok: true, w, had: !!raw, prev: raw ? JSON.parse(JSON.stringify(raw)) : {} };
  }

  /** 新增势力（只进名单；星系归属用势力笔刷涂）。color 省略时按色板顺序取色。 */
  function addFaction(worldId, name, color) {
    if (!guardWrite('新增势力').ok) return { ok: false, reason: '只读态（打开项目后可编辑）' };
    const nm = typeof name === 'string' ? name.trim() : '';
    if (!nm) return { ok: false, reason: '势力名不能为空' };
    if (nm.length > 40) return { ok: false, reason: '势力名太长（≤40 字）' };
    const t = _factionPaletteTarget(worldId);
    if (!t.ok) return t;
    if (Object.prototype.hasOwnProperty.call(t.prev, nm)) return { ok: false, reason: '已有同名势力' };
    let col = typeof color === 'string' ? color.trim() : '';
    if (col && !FACTION_HEX_RE.test(col)) return { ok: false, reason: '颜色须为 #rrggbb' };
    if (!col) col = FACTION_PALETTE[Object.keys(t.prev).length % FACTION_PALETTE.length];
    const next = { ...t.prev, [nm]: col };
    execute({
      type: 'add-faction',
      label: `新增势力“${nm}”`,
      category: 'property',
      undo: () => { const ww = nodes.value.find(n => n.id === worldId); if (!ww) return; if (t.had) ww.factionPalette = JSON.parse(JSON.stringify(t.prev)); else delete ww.factionPalette; },
      redo: () => { const ww = nodes.value.find(n => n.id === worldId); if (ww) ww.factionPalette = { ...next }; },
    });
    scheduleAutoSave();
    return { ok: true, name: nm, color: col };
  }

  /** 改势力色（图例色块 / 工坊调色）：只改 factionPalette 一处，全图同势力星系自动跟色。 */
  function setFactionColor(worldId, name, color) {
    if (!guardWrite('改势力色').ok) return { ok: false, reason: '只读态（打开项目后可编辑）' };
    const nm = typeof name === 'string' ? name.trim() : '';
    const col = typeof color === 'string' ? color.trim() : '';
    if (!FACTION_HEX_RE.test(col)) return { ok: false, reason: '颜色须为 #rrggbb' };
    const t = _factionPaletteTarget(worldId);
    if (!t.ok) return t;
    if (!Object.prototype.hasOwnProperty.call(t.prev, nm)) return { ok: false, reason: '势力不存在' };
    if (t.prev[nm] === col) return { ok: false, reason: '颜色未变' };
    const next = { ...t.prev, [nm]: col };
    execute({
      type: 'set-faction-color',
      label: `势力配色“${nm}”`,
      category: 'property',
      undo: () => { const ww = nodes.value.find(n => n.id === worldId); if (ww) ww.factionPalette = JSON.parse(JSON.stringify(t.prev)); },
      redo: () => { const ww = nodes.value.find(n => n.id === worldId); if (ww) ww.factionPalette = { ...next }; },
    });
    scheduleAutoSave();
    return { ok: true, name: nm, color: col };
  }

  /**
   * 星域边界线颜色（2026-12-31）：星域视图默认中性冰蓝 #8fb8e8；编辑态可按星域自定义。
   * 只写星域节点的 `domainColor`（写默认色 = 删字段，回到统一冰蓝）；一条操作 = 一条 undo。
   */
  function setDomainColor(domainId, color) {
    if (!guardWrite('改星域颜色').ok) return { ok: false, reason: '只读态（打开项目后可编辑）' };
    const node = nodes.value.find(n => n.id === domainId && n.layer === 'star_domain');
    if (!node) return { ok: false, reason: '星域不存在' };
    const col = typeof color === 'string' ? color.trim() : '';
    if (!FACTION_HEX_RE.test(col)) return { ok: false, reason: '颜色须为 #rrggbb' };
    const prev = typeof node.domainColor === 'string' && node.domainColor ? node.domainColor : '';
    const next = col.toLowerCase() === '#8fb8e8' ? '' : col;
    if (prev.toLowerCase() === next.toLowerCase()) return { ok: false, reason: '颜色未变' };
    const edited = node.userEdited ? { ...node.userEdited } : null;
    execute({
      type: 'set-domain-color',
      label: next ? `星域配色“${node.name}”` : `星域配色“${node.name}”恢复默认冰蓝`,
      category: 'property',
      undo: () => {
        const n = nodes.value.find(nn => nn.id === domainId);
        if (!n) return;
        if (prev) n.domainColor = prev; else delete n.domainColor;
        if (edited) n.userEdited = { ...edited }; else delete n.userEdited;
      },
      redo: () => {
        const n = nodes.value.find(nn => nn.id === domainId);
        if (!n) return;
        if (next) n.domainColor = next; else delete n.domainColor;
        if (isGeneratedNode(n)) n.userEdited = { ...(n.userEdited || {}), domainColor: true };
      },
    });
    scheduleAutoSave();
    return { ok: true, domainId, color: next || '#8fb8e8' };
  }

  /** 势力改名：名单键 + 名下星系一起改（一条 undo）。 */
  function renameFaction(worldId, oldName, newName) {
    if (!guardWrite('势力改名').ok) return { ok: false, reason: '只读态（打开项目后可编辑）' };
    const from = typeof oldName === 'string' ? oldName.trim() : '';
    const to = typeof newName === 'string' ? newName.trim() : '';
    if (!to) return { ok: false, reason: '新势力名不能为空' };
    if (to.length > 40) return { ok: false, reason: '势力名太长（≤40 字）' };
    const t = _factionPaletteTarget(worldId);
    if (!t.ok) return t;
    if (!Object.prototype.hasOwnProperty.call(t.prev, from)) return { ok: false, reason: '势力不存在' };
    if (from === to) return { ok: false, reason: '名字未变' };
    if (Object.prototype.hasOwnProperty.call(t.prev, to)) return { ok: false, reason: '已有同名势力' };
    const next = {};
    for (const [k, v] of Object.entries(t.prev)) next[k === from ? to : k] = v;
    const targets = nodes.value.filter(n => n && n.layer === 'galaxy' && n.faction === from).map(n => n.id);
    execute({
      type: 'rename-faction',
      label: `势力“${from}”改名“${to}”`,
      category: 'property',
      undo: () => {
        const ww = nodes.value.find(n => n.id === worldId);
        if (ww) ww.factionPalette = JSON.parse(JSON.stringify(t.prev));
        for (const id of targets) { const n = nodes.value.find(nn => nn.id === id); if (n) n.faction = from; }
      },
      redo: () => {
        const ww = nodes.value.find(n => n.id === worldId);
        if (ww) ww.factionPalette = { ...next };
        for (const id of targets) { const n = nodes.value.find(nn => nn.id === id); if (n) n.faction = to; }
      },
    });
    scheduleAutoSave();
    return { ok: true, moved: targets.length };
  }

  /** 移除势力：从名单删掉，名下星系一并改回无主（一条 undo，可撤）。 */
  function removeFaction(worldId, name) {
    if (!guardWrite('移除势力').ok) return { ok: false, reason: '只读态（打开项目后可编辑）' };
    const nm = typeof name === 'string' ? name.trim() : '';
    const t = _factionPaletteTarget(worldId);
    if (!t.ok) return t;
    const targets = nodes.value.filter(n => n && n.layer === 'galaxy' && n.faction === nm).map(n => ({ id: n.id, edited: n.userEdited ? { ...n.userEdited } : null }));
    if (!Object.prototype.hasOwnProperty.call(t.prev, nm) && !targets.length) return { ok: false, reason: '势力不存在' };
    const next = { ...t.prev };
    delete next[nm];
    execute({
      type: 'remove-faction',
      label: `移除势力“${nm}”（${targets.length} 颗星系改回无主）`,
      category: 'property',
      undo: () => {
        const ww = nodes.value.find(n => n.id === worldId);
        if (ww) ww.factionPalette = JSON.parse(JSON.stringify(t.prev));
        for (const c of targets) { const n = nodes.value.find(nn => nn.id === c.id); if (!n) continue; n.faction = nm; if (c.edited) n.userEdited = { ...c.edited }; else delete n.userEdited; }
      },
      redo: () => {
        const ww = nodes.value.find(n => n.id === worldId);
        if (ww) { if (Object.keys(next).length) ww.factionPalette = { ...next }; else delete ww.factionPalette; }
        for (const c of targets) { const n = nodes.value.find(nn => nn.id === c.id); if (!n) continue; delete n.faction; if (isGeneratedNode(n)) n.userEdited = { ...(n.userEdited || {}), faction: true }; }
      },
    });
    scheduleAutoSave();
    return { ok: true, unowned: targets.length };
  }

  // ===== 工具函数 =====
  function generateUUID() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
      const r = Math.random() * 16 | 0;
      const v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  // ===== 节点 CRUD（使用通用 UndoStore） =====

  /**
   * 节点新增命令的唯一构造点：addNode 自己 execute；聚落新建节点要跟 burg.nodeId 合成一条 undo，
   * 也复用这份命令（不写第二套 nodes.value.push 逻辑）。
   */
  function nodeAddCommand(node) {
    const newNode = {
      ...node,
      tags: Array.isArray(node.tags) ? [...node.tags] : [],
      uuid: node.uuid || generateUUID(),
    };
    return {
      newNode,
      command: {
        type: 'add-node',
        label: '添加节点',
        category: 'property',
        undo: () => {
          nodes.value = nodes.value.filter(n => n.id !== newNode.id);
        },
        redo: () => {
          nodes.value.push(newNode);
        },
      },
    };
  }

  function addNode(node) {
    const { newNode, command } = nodeAddCommand(node);
    // execute() 的 redo 完成首次写入（避免双写）
    execute(command);
    scheduleAutoSave();
    return newNode;
  }

  /**
   * 聚落 ↔ 场景节点绑定（2026-12-24）。
   * 写 `baseMap.burgs[].nodeId`（唯一绑定字段）；nodeId 为空 = 解绑。一条 undo。
   */
  function bindBaseMapBurgToNode(baseMapKey, burgId, nodeId) {
    const gate = guardWrite('绑定聚落节点');
    if (!gate.ok) return { ok: false, rejected: 'readonly', message: gate.message || '只读态不允许绑定聚落节点' };
    const bm = scenarioEditingModule.baseMaps.value[baseMapKey];
    if (!bm) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const burgs = Array.isArray(bm.burgs) ? bm.burgs : [];
    const burg = burgs.find(b => b && String(b.id) === String(burgId));
    if (!burg) return { ok: false, rejected: 'not-found', message: `这个聚落不在这张底图上（id=${burgId}）` };
    const nextNodeId = nodeId === undefined || nodeId === null ? '' : String(nodeId);
    if (nextNodeId) {
      const node = nodes.value.find(n => n && String(n.id) === nextNodeId);
      if (!node) return { ok: false, rejected: 'node-not-found', message: `节点不存在：${nextNodeId}` };
      if (!['city', 'town', 'village'].includes(node.layer)) {
        return { ok: false, rejected: 'not-settlement', message: `“${node.name || nextNodeId}”不是聚落节点（city/town/village）` };
      }
      const conflict = burgs.find(b => b && b !== burg && String(b.nodeId || '') === nextNodeId);
      if (conflict) {
        return { ok: false, rejected: 'node-taken', message: `节点“${node.name || nextNodeId}”已绑定到聚落“${conflict.name || conflict.id}”` };
      }
    }
    const oldNodeId = burg.nodeId;
    if (String(oldNodeId === undefined || oldNodeId === null ? '' : oldNodeId) === nextNodeId) {
      return { ok: true, changed: false, burg };
    }
    const before = bm;
    const patchBurg = (cur, value) => ({
      ...cur,
      burgs: (cur.burgs || []).map(b => (b && String(b.id) === String(burgId) ? { ...b, nodeId: value } : b)),
      updatedAt: new Date().toISOString(),
    });
    execute({
      type: 'bind-burg-node',
      label: nextNodeId ? `绑定聚落节点：${burg.name || burg.id}` : `解除聚落节点绑定：${burg.name || burg.id}`,
      category: 'property',
      undo: () => {
        const cur = scenarioEditingModule.baseMaps.value[baseMapKey] || before;
        scenarioEditingModule.baseMaps.value = {
          ...scenarioEditingModule.baseMaps.value,
          [baseMapKey]: patchBurg(cur, oldNodeId),
        };
      },
      redo: () => {
        const cur = scenarioEditingModule.baseMaps.value[baseMapKey] || before;
        scenarioEditingModule.baseMaps.value = {
          ...scenarioEditingModule.baseMaps.value,
          [baseMapKey]: patchBurg(cur, nextNodeId || undefined),
        };
      },
    });
    scheduleAutoSaveScenarios();
    return { ok: true, changed: true, burg: { ...burg, nodeId: nextNodeId || undefined } };
  }

  /**
   * 从底图聚落新建一个草稿实体节点并绑定（同一条 undo：加节点 + 写 burg.nodeId）。
   * 节点层级按 burg.size / population 落 city/town/village；父节点默认取底图绑定的行星。
   */
  function createNodeForBurg(baseMapKey, burgId, opts = {}) {
    const gate = guardWrite('从聚落新建节点');
    if (!gate.ok) return { ok: false, rejected: 'readonly', message: gate.message || '只读态不允许新建节点' };
    const bm = scenarioEditingModule.baseMaps.value[baseMapKey];
    if (!bm) return { ok: false, rejected: 'no-basemap', message: `底图不存在：${baseMapKey}` };
    const burgs = Array.isArray(bm.burgs) ? bm.burgs : [];
    const burg = burgs.find(b => b && String(b.id) === String(burgId));
    if (!burg) return { ok: false, rejected: 'not-found', message: `这个聚落不在这张底图上（id=${burgId}）` };
    // 悬空 nodeId 不算已绑定（节点被删了）：允许重新建/重绑，不把旧 id 当有效关系。
    if (burg.nodeId && nodes.value.some(n => n && String(n.id) === String(burg.nodeId))) {
      return { ok: false, rejected: 'already-bound', message: '这个聚落已经绑定了节点' };
    }
    const nodeId = nodeIdForBurg(baseMapKey, burgId, nodes.value);
    const draft = nodeDraftForBurg(burg, {
      id: nodeId,
      parentId: opts.parentId || bm.planetId || null,
    });
    const { newNode, command } = nodeAddCommand(draft);
    const before = bm;
    const bindBurg = (cur) => ({
      ...cur,
      burgs: (cur.burgs || []).map(b => (b && String(b.id) === String(burgId) ? { ...b, nodeId } : b)),
      updatedAt: new Date().toISOString(),
    });
    const unbindBurg = (cur) => ({
      ...cur,
      burgs: (cur.burgs || []).map(b => {
        if (!b || String(b.id) !== String(burgId)) return b;
        const next = { ...b };
        delete next.nodeId;
        return next;
      }),
    });
    execute({
      type: 'burg-create-node',
      label: `从聚落新建节点：${burg.name || burg.id}`,
      category: 'property',
      undo: () => {
        command.undo();
        const cur = scenarioEditingModule.baseMaps.value[baseMapKey] || before;
        scenarioEditingModule.baseMaps.value = {
          ...scenarioEditingModule.baseMaps.value,
          [baseMapKey]: unbindBurg(cur),
        };
      },
      redo: () => {
        command.redo();
        const cur = scenarioEditingModule.baseMaps.value[baseMapKey] || before;
        scenarioEditingModule.baseMaps.value = {
          ...scenarioEditingModule.baseMaps.value,
          [baseMapKey]: bindBurg(cur),
        };
      },
    });
    scheduleAutoSave();
    scheduleAutoSaveScenarios();
    return { ok: true, node: newNode };
  }

  function removeNode(nodeId) {
    if (!guardWrite('删除节点').ok) return null;
    const idx = nodes.value.findIndex(n => n.id === nodeId);
    if (idx === -1) return null;

    const removed = nodes.value[idx];
    // 关联航道（指向该节点的全部删除）
    const relatedHyperlanes = hyperlanes.value.filter(h => h.fromId === nodeId || h.toId === nodeId);
    // 直接子节点：暂存原 parentId，删除后置空，避免产生孤立引用
    const childBackup = nodes.value
      .filter(n => n.parentId === nodeId)
      .map(c => ({ id: c.id, parentId: c.parentId }));

    // R7（2026-09-26）：**孤儿数据**——挂在被删节点 id 名下的地图 / 区域级 / 建筑内部 / 边界覆盖 / 参考图。
    // 旧实现只删节点与航道 → 删掉行星后它的 `mapData` 永远留在项目文件里（重建同名 id 的行星会
    // “继承”上一张地图，而且不报错）；删掉区域/建筑同理。这里连同 undo 一起处理。
    // ⚠️ 只按**节点 id 键**清理，不碰 `scenarios[*].ownership`（其键是省份 id，见 idKeyedDataDicts 注释）。
    const orphanDicts = idKeyedDataDicts()
      .filter(d => d && Object.prototype.hasOwnProperty.call(d, nodeId))
      .map(d => ({ dict: d, value: d[nodeId] }));
    const deleteOrphans = () => orphanDicts.forEach(o => { delete o.dict[nodeId]; });
    const restoreOrphans = () => orphanDicts.forEach(o => { o.dict[nodeId] = o.value; });

    nodes.value.splice(idx, 1);
    hyperlanes.value = hyperlanes.value.filter(h => h.fromId !== nodeId && h.toId !== nodeId);
    childBackup.forEach(cb => {
      const child = nodes.value.find(n => n.id === cb.id);
      if (child) child.parentId = null;
    });
    deleteOrphans();

    execute({
      type: 'remove-node',
      label: '删除节点',
      category: 'property',
      undo: () => {
        nodes.value.splice(idx, 0, removed);
        childBackup.forEach(cb => {
          const child = nodes.value.find(n => n.id === cb.id);
          if (child) child.parentId = cb.parentId;
        });
        hyperlanes.value.push(...relatedHyperlanes);
        restoreOrphans();
      },
      redo: () => {
        nodes.value = nodes.value.filter(n => n.id !== nodeId);
        hyperlanes.value = hyperlanes.value.filter(h => h.fromId !== nodeId && h.toId !== nodeId);
        childBackup.forEach(cb => {
          const child = nodes.value.find(n => n.id === cb.id);
          if (child) child.parentId = null;
        });
        deleteOrphans();
      },
    });
    scheduleAutoSave();
    return removed;
  }

  function updateNode(nodeId, updates) {
    if (!guardWrite('编辑节点').ok) return null;
    const node = nodes.value.find(n => n.id === nodeId);
    if (!node) return null;

    // 2026-12-26 P1-B：sample 节点被手改的字段记进 userEdited 账本（重生成属性级合并用）。
    // 放进 updates 里一起走 undo：撤销时 oldState 会把账本一起还原。
    if (isGeneratedNode(node)) {
      const marks = generatedEditMarks(Object.keys(updates));
      if (Object.keys(marks).length) updates = { ...updates, userEdited: { ...(node.userEdited || {}), ...marks } };
    }

    const oldState = {};
    for (const key of Object.keys(updates)) {
      oldState[key] = node[key];
    }
    // 叙事状态变更 → 递增重绘指纹（见 statusRevision 的说明）。
    // undo / redo 都要 ++：两者都是**就地回填**，不会换引用 —— 漏了就会“撤销后淡化不还原”。
    const touchedStatus = Object.prototype.hasOwnProperty.call(updates, 'status');
    const bumpStatus = () => { if (touchedStatus) statusRevision.value++; };

    Object.assign(node, updates);
    execute({
      type: 'update-node',
      label: '编辑节点',
      category: 'property',
      undo: () => {
        Object.assign(node, oldState);
        bumpStatus();
      },
      redo: () => {
        Object.assign(node, updates);
        bumpStatus();
      },
    });
    scheduleAutoSave();
    return node;
  }

  // ===== 项目级自定义行星类别（2026-11-25 第六轮）=====
  // 三个口径（都写进实现里了，别在 UI 侧另判一套）：
  //   ① **唯一写入点**：applyPlanetClasses 是唯一改 planetClasses 的地方，它顺手写注册表；
  //   ② **一条编辑 = 一条 undo**：增/删都走 execute，撤销时注册表跟着回退（2D/3D 立刻换回旧观感）；
  //   ③ **只读态拒绝**：无项目 = 只读（READONLY_WITHOUT_PROJECT），返回可读原因而不是静默失败。
  function applyPlanetClasses(list) {
    const clean = normalizePlanetClassList(list);
    planetClasses.value = clean;
    registerPlanetClasses(clean);
    return clean;
  }

  /** 把“新数组”写成一条可撤销编辑（唯一执行路径） */
  function commitPlanetClasses(after, label) {
    const before = planetClasses.value;
    execute({
      type: 'planet-classes',
      label,
      category: 'property',
      undo: () => { planetClasses.value = before; registerPlanetClasses(before); },
      redo: () => { planetClasses.value = after; registerPlanetClasses(after); },
    });
    scheduleAutoSave();
  }

  /**
   * 新增一个自定义类别。
   *
   * @param {object} raw 类别定义（通常来自 `planetArt.customClassFromPalette`）
   * @returns {{ ok: boolean, reason?: string, def?: object, classes?: Array }}
   */
  function addPlanetClass(raw) {
    if (!guardWrite('新增行星类别').ok) {
      return { ok: false, reason: '只读：还没有打开项目文件，类别不能保存（类别随项目走）' };
    }
    const list = normalizePlanetClassList(planetClasses.value);
    if (list.length >= MAX_CUSTOM_PLANET_CLASSES) {
      return { ok: false, reason: `自定义类别最多 ${MAX_CUSTOM_PLANET_CLASSES} 个（先删掉不用的）` };
    }
    const clean = normalizePlanetClass(raw);
    if (!clean) return { ok: false, reason: '这个类别的内容不合法（配色不完整）' };

    // id 不能撞库里的现有项（createPlanetClass 用时间戳+随机生成，理论上会撞）
    const usedIds = new Set(list.map((c) => c.id));
    let id = clean.id;
    let guard = 0;
    while (usedIds.has(id) && guard < 50) { id = nextPlanetClassId(); guard += 1; }
    if (usedIds.has(id)) return { ok: false, reason: '类别 id 生成失败（请重试）' };

    const def = { ...clean, id, label: uniquePlanetClassLabel(clean.label, list) };
    const after = [...list, def];
    commitPlanetClasses(after, '新增行星类别');
    return { ok: true, def, classes: after };
  }

  /**
   * 删一个自定义类别。
   *
   * 还有天体在用它就**拒绝**（而不是“顺手把那些行星改成别的类型”）：逐颗改色是用户
   * 一颗一颗调的，机器没有资格替他重置。回执里写清还有几个、该怎么办。
   */
  function removePlanetClass(id) {
    if (!guardWrite('删除行星类别').ok) {
      return { ok: false, reason: '只读：还没有打开项目文件，类别不能删除' };
    }
    const list = normalizePlanetClassList(planetClasses.value);
    const def = list.find((c) => c.id === id);
    if (!def) return { ok: false, reason: '没有这个自定义类别' };
    const used = nodes.value.filter((n) => n.planetClass === id);
    if (used.length) {
      return {
        ok: false,
        reason: `还有 ${used.length} 个天体在用“${def.label}”，先把它们改成别的类型再删`,
      };
    }
    const after = list.filter((c) => c.id !== id);
    commitPlanetClasses(after, '删除行星类别');
    return { ok: true, classes: after };
  }

  // ===== 节点层级迁移（含循环检测） =====
  // 安全地将节点迁移到新的父节点下
  // 返回 { success: boolean, reason?: string }
  function reparentNode(nodeId, newParentId) {
    const node = nodes.value.find(n => n.id === nodeId);
    if (!node) return { success: false, reason: '节点不存在' };

    // null 表示移到根层（行星下）
    if (newParentId === null) {
      const oldParentId = node.parentId;
      updateNode(nodeId, { parentId: null });
      return { success: true, oldParentId };
    }

    const newParent = nodes.value.find(n => n.id === newParentId);
    if (!newParent) return { success: false, reason: '目标父节点不存在' };

    // 不能将自己设为自己的父节点
    if (newParentId === nodeId) return { success: false, reason: '不能将节点设为自己的父节点' };

    // 循环检测：新父节点不能是当前节点的后代（避免形成环）
    let cursor = newParent;
    while (cursor) {
      if (cursor.id === nodeId) return { success: false, reason: '不能将节点移到自己的子树下（会形成循环）' };
      cursor = cursor.parentId ? nodes.value.find(n => n.id === cursor.parentId) : null;
    }

    const oldParentId = node.parentId;
    updateNode(nodeId, { parentId: newParentId });
    return { success: true, oldParentId };
  }

  // 批量迁移多个节点到同一父节点
  function reparentNodes(nodeIds, newParentId) {
    const results = [];
    for (const id of nodeIds) {
      const res = reparentNode(id, newParentId);
      results.push({ id, ...res });
    }
    return results;
  }

  // ===== 节点 id 变更（Draft 转正 id 连续性，2026-09-16） =====
  // 转正后节点 id 由随机 id（`node_<ts>_<rand>`）切换为 normalizeId(文件名)，与
  // scripts/extract-data.js 的提取结果对齐 —— 否则重提取会产出第二个节点（新 id），
  // 而子节点的 parentId、地图数据、剧本归属仍指向那张"消失了的脸"（幽灵引用）。
  //
  // ★ 引用清单（新增任何以节点 id 为“值”或为“键”的结构时必须在此登记，漏一处 = 幽灵引用）
  //   值槽（字段值 === 旧 id → 改写为新 id）：
  //     nodes[].parentId                      子节点归属
  //     hyperlanes[].fromId / toId             航道端点
  //     spaceMarkers[].systemId                太空标记所属恒星系（B6）
  //     fleetCards[].systemId                  部队卡片所属恒星系（B7）
  //     mapData[*].planetId                    行星地图自引用字段
  //     mapData[*].{regions,markers,routes,textLabels,places}[].nodeId   地图对象绑定节点
  //     interiorData[*].buildingId             建筑内部自引用字段
  //     areaZones / areaRoutes / areaMarkers / areaTextLabels 内的 nodeId / areaId / buildingId
  //   数组槽（逐元素改写）：
  //     mapData[*].clusters[].memberIds[]      聚簇成员 id 数组
  //   字典键（键 === 旧 id → 改名）：
  //     mapData（行星 id）、domainBorderOverrides（星域 id）
  //     areaZones|areaRoutes|areaMarkers|areaTextLabels|areaReferenceImages（区域 id）
  //     interiorData|interiorReferenceImages（建筑 id）
  //     scenarios[*].ownership（省份/区域归属键）
  //   不参与级联（已知例外，刻意排除）：
  //     scenarios.baseMaps —— 其键语义混用（既可能是行星**名称**又可能是 id，
  //     如真实数据里并存 `示例行星` 与 `desite`），按 id 改名会误伤，故不列入；
  //     底图与节点本就非同源（来自 azgaar 导入），重提取不受影响。
  const ID_REF_VALUE_FIELDS = ['nodeId', 'parentId', 'fromId', 'toId', 'systemId', 'areaId', 'buildingId', 'planetId'];
  const ID_REF_ARRAY_FIELDS = ['memberIds'];
  // 深度遍历跳过的重字段（大数组，不可能承载节点 id 字符串引用）
  const ID_REF_SKIP_KEYS = new Set(['terrainGrid', 'heightmap', 'data', 'points', 'grid']);

  // 深度收集“值槽 / 数组槽”——显式记录旧值，undo 直接回填（不做反向推断）
  function collectIdRefSlots(root, oldId, slots, seen) {
    if (!root || typeof root !== 'object' || seen.has(root)) return;
    seen.add(root);
    if (Array.isArray(root)) {
      for (const item of root) collectIdRefSlots(item, oldId, slots, seen);
      return;
    }
    for (const key of Object.keys(root)) {
      const val = root[key];
      if (ID_REF_VALUE_FIELDS.includes(key)) {
        if (val === oldId) slots.push({ container: root, key, old: oldId });
        continue;
      }
      if (ID_REF_ARRAY_FIELDS.includes(key)) {
        if (Array.isArray(val)) {
          val.forEach((v, i) => { if (v === oldId) slots.push({ container: val, key: i, old: oldId }); });
        }
        continue;
      }
      if (ID_REF_SKIP_KEYS.has(key)) continue;
      collectIdRefSlots(val, oldId, slots, seen);
    }
  }

  // 以节点 id 为“字典键”的容器集合（改名而非改字段值）
  /**
   * “以节点 id 为**字典键**的数据容器”的**唯一清单**（名字 → 取当前 ref 值）。
   * 删节点 / 删实体时要连带清掉它们名下那份数据；名字同时用于“清出来暂存 → 撤销时灌回”。
   *
   * 与 `idRefDicts()` 的区别（**这不是重复清单，是刻意分成两个用途**）：
   *   · 本清单 = **数据容器**，键就是节点 id；
   *   · `idRefDicts()` = 本清单 ∪ `scenarios[*].ownership`，用于**改 id 时的引用级联**。
   * ⚠️ 删除路径**不能**直接用 `idRefDicts()`：`ownership` 的键是**省份 id**（`province_N`），
   *    不是节点 id —— 两者只是恰好都叫 "id"，按节点 id 去删会误删省份归属。
   */
  const ORPHAN_DATA_CONTAINERS = [
    ['mapData', () => mapData.value],
    ['domainBorderOverrides', () => domainBorderOverrides.value],
    ['areaZones', () => areaZones.value],
    ['areaRoutes', () => areaRoutes.value],
    ['areaMarkers', () => areaMarkers.value],
    ['areaTextLabels', () => areaTextLabels.value],
    ['areaReferenceImages', () => areaReferenceImages.value],
    ['interiorData', () => interiorData.value],
    ['interiorReferenceImages', () => interiorReferenceImages.value],
  ];

  function idKeyedDataDicts() {
    return ORPHAN_DATA_CONTAINERS.map(([, get]) => get());
  }

  function idRefDicts() {
    const dicts = idKeyedDataDicts();
    const sc = scenarios.value || {};
    for (const key of Object.keys(sc)) {
      const item = sc[key];
      if (item && item.ownership && typeof item.ownership === 'object') dicts.push(item.ownership);
    }
    return dicts;
  }

  /**
   * R7：清掉这些 id 名下的**孤儿数据**（行星地图 / 区域级数据 / 建筑内部 / 边界覆盖 / 参考图），
   * 并把清掉的内容**原样返回**，供调用方暂存 —— 撤销时用 `mergeOrphanData` 灌回。
   *
   * 供**项目侧**删除实体时调用：项目态下画布才是 `mapData` / `editor` 的**活副本**，
   * 只在项目文件里删是没用的 —— 下一次“画布 → 项目”保存会把画布那份**原样写回去**
   * （表现为“删了行星，地图过一会儿又回来了”）。
   *
   * @returns {Object<string, Object<string, any>>} 形如 `{ mapData: { 行星id: {...} }, interiorData: {…} }`
   */
  function pruneOrphanDataFor(ids) {
    const list = Array.from(new Set((ids || []).filter(Boolean)));
    const removed = {};
    if (!list.length) return removed;
    for (const [name, get] of ORPHAN_DATA_CONTAINERS) {
      const dict = get();
      if (!dict || typeof dict !== 'object') continue;
      for (const id of list) {
        if (Object.prototype.hasOwnProperty.call(dict, id)) {
          if (!removed[name]) removed[name] = {};
          removed[name][id] = dict[id];
          delete dict[id];
        }
      }
    }
    return removed;
  }

  /** R7：把 `pruneOrphanDataFor` 清出来的内容灌回画布（撤销路径）。逐键合并，不整体替换容器对象。 */
  function mergeOrphanData(payload) {
    if (!payload || typeof payload !== 'object') return 0;
    let n = 0;
    for (const [name, get] of ORPHAN_DATA_CONTAINERS) {
      const src = payload[name];
      if (!src || typeof src !== 'object') continue;
      const dict = get();
      if (!dict || typeof dict !== 'object') continue;
      for (const [id, v] of Object.entries(src)) { dict[id] = v; n += 1; }
    }
    return n;
  }

  /**
   * 同步变更节点 id 并级联更新全部引用（入 undo 栈，可撤销/重做）。
   *
   * @param {string} oldId 当前节点 id
   * @param {string} newId 目标 id（通常为 normalizeId(笔记文件名)）
   * @returns {{success: boolean, changed?: boolean, oldId?: string, newId?: string,
   *            reason?: string, collidesWith?: string, refs?: number, dictKeys?: number, warnings?: string[]}}
   *   冲突（目标 id 已存在）时返回 success:false —— 调用方应降级为“只回填 sourcePath，id 不变”，不阻断转正。
   */
  function changeNodeId(oldId, newId) {
    if (!guardWrite('节点 id 变更').ok) return { success: false, reason: '只读：未打开项目文件' };
    const node = nodes.value.find(n => n.id === oldId);
    if (!node) return { success: false, reason: '节点不存在' };
    if (!newId) return { success: false, reason: '目标 id 为空' };
    if (oldId === newId) return { success: true, changed: false, oldId, newId };
    if (nodes.value.some(n => n.id === newId)) {
      return { success: false, reason: '目标 id 已存在', collidesWith: newId };
    }

    // ---- 采集阶段：一次性把所有被修改的位置与旧值记录下来（undo 闭包只做回填） ----
    const seen = new Set();
    const slots = [];
    collectIdRefSlots(nodes.value, oldId, slots, seen);
    collectIdRefSlots(hyperlanes.value, oldId, slots, seen);
    collectIdRefSlots(spaceMarkers.value, oldId, slots, seen);
    collectIdRefSlots(fleetCards.value, oldId, slots, seen);
    collectIdRefSlots(mapData.value, oldId, slots, seen);
    collectIdRefSlots(areaZones.value, oldId, slots, seen);
    collectIdRefSlots(areaRoutes.value, oldId, slots, seen);
    collectIdRefSlots(areaMarkers.value, oldId, slots, seen);
    collectIdRefSlots(areaTextLabels.value, oldId, slots, seen);
    collectIdRefSlots(areaReferenceImages.value, oldId, slots, seen);
    collectIdRefSlots(interiorData.value, oldId, slots, seen);
    collectIdRefSlots(interiorReferenceImages.value, oldId, slots, seen);
    // A1/M1b（2026-09-25）：底图的**绑定字段** `baseMaps[k].planetId` 是“以节点 id 为值”的引用，必须跟随改名 ——
    // 否则行星改名（转正 / 改名）后绑定就会悬空，而绑定迁移时底图侧那份 heightmap 已被 `delete`
    // → 底图表现为“空地图”（数据还在 mapData[旧id] 里，只是没人指得到）。
    // ⚠️ 只采集**值槽**：baseMaps 的**键**刻意不列入（键语义混用，既可能是行星名称又可能是 id，见 idRefDicts 上方注释）。
    if (scenarioEditingModule) {
      collectIdRefSlots(scenarioEditingModule.baseMaps.value, oldId, slots, seen);
    }

    const dicts = idRefDicts();
    const keyHits = dicts.filter(d => d && Object.prototype.hasOwnProperty.call(d, oldId));
    const mapDataRenamed = keyHits.includes(mapData.value);

    const writeValues = (value) => {
      for (const s of slots) s.container[s.key] = value;
    };
    const writeOldValues = () => {
      for (const s of slots) s.container[s.key] = s.old;
    };
    const renameKeys = (from, to) => {
      for (const d of keyHits) {
        if (!Object.prototype.hasOwnProperty.call(d, from)) continue;
        d[to] = d[from];
        delete d[from];
      }
    };

    // 写入全部在 execute 的 redo 内完成（undo 纪律：execute 前不得手动改数据）
    execute({
      type: 'change-node-id',
      label: `同步节点 id（${oldId} → ${newId}）`,
      category: 'property',
      undo: () => {
        renameKeys(newId, oldId);
        writeOldValues();
        node.id = oldId;
      },
      redo: () => {
        renameKeys(oldId, newId);
        writeValues(newId);
        node.id = newId;
      },
    });

    const warnings = [];
    if (mapDataRenamed) {
      // 内存索引与磁盘 key 必须一致：按新 key 重新落盘，旧 key 的缓存文件成为孤儿（不自动删除）
      scheduleAutoSaveMap(newId);
      warnings.push('行星地图已迁移到新 id 的 key，旧 key 的缓存文件为孤儿文件（可手动清理）');
    }
    scheduleAutoSave();
    scheduleAutoSaveScenarios();
    return {
      success: true, changed: true, oldId, newId,
      refs: slots.length, dictKeys: keyHits.length, warnings,
    };
  }

  // ===== 航道 CRUD（使用通用 UndoStore） =====

  function undo() {
    undoCmd();
  }

  function redo() {
    redoCmd();
  }

  // ===== 重生成 = 属性级合并（2026-12-26 · 问卷 sitian-星系编辑器P1-20261226 · S1 选 B）=====
  // 用户手改过的字段记在生成物节点的 `userEdited` 账本里（{ 字段名: true }）；
  // replace 时按“生成槽位”（generatedSlotOfId：…_g12 → 'g12'）把旧节点配到新生成节点上，
  // 只把账本里点到的字段搬过去 —— 拓扑（id / 航道 / 父子）是新的，手改字段照旧生效。
  const GENERATED_EDIT_FIELDS = ['name', 'coordinate', 'parentId', 'starType', 'planetClass', 'planetColors', 'bodyForm', 'faction', 'domainColor'];
  // 正式来源标记 'generated'（2026-12-27）；早先示例数据的旧标签 'sample' 同样认作生成物（不迁移旧项目）。
  function isGeneratedNode(n) {
    return !!(n && Array.isArray(n.tags) && (n.tags.includes('generated') || n.tags.includes('sample')));
  }
  /** 从一批被改的字段名里挑出可合并的手改字段（返回 { 字段: true }） */
  function generatedEditMarks(keys) {
    const marks = {};
    for (const k of keys || []) if (GENERATED_EDIT_FIELDS.includes(k)) marks[k] = true;
    return marks;
  }
  // 随世界节点落库的生成参数（工坊重开回显 / 重生成默认同参）：只收这些纯量字段。
  const GEN_PARAM_KEYS = ['seed', 'nodeCount', 'clusterCount', 'shape', 'arms', 'clusterSpread',
    'minDistance', 'margin', 'edgeRule', 'edgeDegreeCap', 'edgeDensity', 'namingStyle', 'namePrefix',
    'factionCount', 'genVersion'];

  /**
   * 生成世界星图（正式写口 · 2026-12-27）：星图工坊的参数 → 一片星域 / 恒星系 / 主恒星 / 行星 / 航道。
   *
   * 和旧的“示例星系（测试）”是同一个生成器，但这里是正式产品路径：
   *   · 产物带 `tags: ['generated']` + `generatedBy: 'galaxy-workshop'`，重生成靠它认出生成器自己的部分；
   *   · 参数（含命名风格、自填前缀）写在世界节点的 `genParams` 上，随项目保存、重开回显；
   *   · 一条 undo 同时回滚节点 / 航道 / 世界节点的 genParams。
   *
   * ⚠️ 写纪律：首行 guardWrite；数据修改全部在 execute 的 redo 回调内（execute 首次就会调 redo）。
   *
   * @param {{worldId?:string, preset?:string, params?:object, mode?:'replace'|'append', idPrefix?:string, append?:boolean}} [opts]
   *   mode='replace'（默认）：只动生成器自己生成的节点（isGeneratedNode）；手建节点原样保留；
   *     生成物按槽位配对做属性级合并（userEdited 账本），locked 节点及其子树整棵保留。
   *   mode='append'：旧节点一律不动，再追加一份新生成物。
   *
   * dryRun=true（2026-12-29 · G1）：**只算不写** —— 走同一段计算，返回同形的差异摘要
   *   （replaced / mergedEdits / keptLocked / added / keptManual），不碰 store、不进 undo、不落盘。
   *   工坊“重新生成前”的差异摘要就吃这个（`previewWorldGalaxy`），与真正写入的数字必然一致。
   */
  function generateWorldGalaxy(opts = {}) {
    const dryRun = opts.dryRun === true;
    if (!dryRun && !guardWrite('生成星图').ok) {
      return { ok: false, rejected: 'readonly', message: '只读态不能生成（先打开或新建一个项目）' };
    }
    const worldId = opts.worldId || (worlds.value[0] && worlds.value[0].id) || null;
    if (!worldId) {
      return { ok: false, rejected: 'no-world', message: '还没有世界：先在“世界选择”里建一个世界' };
    }
    const worldNode = nodes.value.find(n => n.id === worldId) || null;
    const prevGen = worldNode && worldNode.genParams && typeof worldNode.genParams === 'object' ? worldNode.genParams : null;
    const prevPreset = prevGen && ['A', 'B', 'C', 'D'].includes(prevGen.preset) ? prevGen.preset : null;
    const preset = ['A', 'B', 'C', 'D'].includes(opts.preset) ? opts.preset : (prevPreset || 'A');
    const params = { ...genPresetParams(preset), ...(opts.params || {}) };
    delete params.preset;
    let gen;
    try {
      gen = generateGalaxy(params);
    } catch (e) {
      // “参数无解”是原型就有的合法结局（三次换种子都不达标），如实回给 UI，不吞
      return { ok: false, rejected: 'no-solution', message: (e && e.message) || String(e) };
    }
    // 落库参数：用生成器归一化后的值（命名风格未知 → cn；前缀留空 → cn；种子偏移后 → 实际生效的种子）
    const genParams = { preset };
    for (const k of GEN_PARAM_KEYS) if (gen.params[k] !== undefined) genParams[k] = gen.params[k];
    const ent = toSiTianEntities(gen, {
      worldId,
      idPrefix: opts.idPrefix || `gen_${params.seed}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    });
    const newNodes = [...ent.domains, ...ent.galaxies, ...(ent.stars || []), ...(ent.planets || [])];
    const nodeIds = new Set(newNodes.map(n => n.id));
    const laneIds = new Set(ent.lanes.map(l => l.id));
    const mode = (opts.mode === 'append' || opts.append === true) ? 'append' : 'replace';
    const replacing = mode === 'replace';
    // 势力名单/配色（2026-12-31）：存世界节点 factionPalette；生成器给的新色板只补名单里还没有的势力，
    // 已有势力（含用户手改过的颜色）原样保留；replace 时把已不存在的势力从名单里清掉（防图例出现幽灵势力）。
    const prevPaletteRaw = worldNode && worldNode.factionPalette && typeof worldNode.factionPalette === 'object' && !Array.isArray(worldNode.factionPalette) ? worldNode.factionPalette : null;
    const prevPalette = prevPaletteRaw ? JSON.parse(JSON.stringify(prevPaletteRaw)) : null;
    const genPalette = ent.factionPalette && typeof ent.factionPalette === 'object' ? ent.factionPalette : {};
    let nextPalette = {};
    if (replacing) {
      const names = new Set(ent.galaxies.map(g => g.faction).filter(Boolean));
      for (const nm of names) nextPalette[nm] = (prevPalette && prevPalette[nm]) || genPalette[nm] || '';
    } else {
      nextPalette = { ...(prevPalette || {}) };
      for (const [nm, col] of Object.entries(genPalette)) if (!nextPalette[nm]) nextPalette[nm] = col;
    }
    const prevNodes = replacing ? nodes.value.slice() : null;
    const prevLanes = replacing ? hyperlanes.value.slice() : null;
    // 2026-12-27：replace 只动**本世界**的生成物 —— 同一项目里的别的世界（节点 / 航道 / 锁）一律不碰。
    // 本世界子树 = 世界节点 + 沿 parentId 向下的全部后代（生成物与手建节点都算）。
    const subtree = new Set([worldId]);
    {
      let grew = true;
      while (grew) {
        grew = false;
        for (const n of nodes.value) {
          if (n && n.parentId && subtree.has(n.parentId) && !subtree.has(n.id)) { subtree.add(n.id); grew = true; }
        }
      }
    }
    // 2026-12-26 P1：replace **保留锁定节点**（locked 的子树一起留）—— `node.locked` 原先只防拖动，
    // 这里把它接成“防重生成”的同一把锁：用户锁了的星域/恒星，重生成不会把它抹掉。
    const keptIds = new Set();
    if (replacing) {
      for (const n of nodes.value) if (n && n.locked === true && subtree.has(n.id)) keptIds.add(n.id);
      let grew = keptIds.size > 0;
      while (grew) {
        grew = false;
        for (const n of nodes.value) {
          if (n && n.parentId && keptIds.has(n.parentId) && !keptIds.has(n.id)) { keptIds.add(n.id); grew = true; }
        }
      }
    }
    // 2026-12-26 P1-B（问卷 sitian-星系编辑器P1-20261226 · S1 选 B）：重生成 = **属性级合并**。
    //   ① 旧生成物按“生成槽位”配到新生成节点上；账本 userEdited 里点到的字段搬过去
    //      （名字 / 坐标 / 归属 / 光谱型 / 行星类别·配色）；
    //   ② 挂在旧生成恒星系下的**手建子节点**（用户＋天体 / 新创建的行星）改挂到新恒星系；
    //   ③ 拓扑（id / 航道 / 未手改的父子）一律是新生成的；locked 节点照旧整棵保留（keptIds）。
    let mergedEdits = 0;
    let oldToNewId = null;
    if (replacing) {
      const oldBySlot = new Map();
      for (const n of nodes.value) {
        if (!isGeneratedNode(n) || keptIds.has(n.id) || !subtree.has(n.id)) continue;
        const slot = generatedSlotOfId(n.id);
        if (slot) oldBySlot.set(slot, n);
      }
      const newBySlot = new Map();
      for (const n of newNodes) {
        const slot = generatedSlotOfId(n.id);
        if (slot) newBySlot.set(slot, n);
      }
      oldToNewId = new Map();
      for (const [slot, old] of oldBySlot) {
        const nn = newBySlot.get(slot);
        if (nn) oldToNewId.set(old.id, nn.id);
      }
      for (const [slot, old] of oldBySlot) {
        const nn = newBySlot.get(slot);
        const marks = old.userEdited;
        if (!nn || !marks) continue;
        const keys = Object.keys(marks).filter(k => GENERATED_EDIT_FIELDS.includes(k));
        if (!keys.length) continue;
        for (const k of keys) {
          if (k === 'parentId') {
            // 归属：旧父节点是生成物 → 按槽位换成新父节点；不是生成物（用户自建星域）→ 原样留
            const np = oldToNewId.get(old.parentId);
            nn.parentId = np || old.parentId;
          } else if (k === 'coordinate' && old.coordinate) {
            nn.coordinate = { x: old.coordinate.x, y: old.coordinate.y };
          } else if (k === 'name' && old.name) {
            nn.name = old.name;
          } else if (k === 'starType' && old.starType) {
            nn.starType = old.starType;
          } else if (k === 'bodyForm' && old.bodyForm) {
            // 2027-01-02 非恒星天体：手改过的形态（矮行星/小行星/彗星/星云/星团）随重生成保留
            nn.bodyForm = old.bodyForm;
          } else if (k === 'planetClass' && old.planetClass) {
            nn.planetClass = old.planetClass;
          } else if (k === 'planetColors' && old.planetColors) {
            nn.planetColors = JSON.parse(JSON.stringify(old.planetColors));
          } else if (k === 'faction') {
            // 势力笔刷手改过的归属：重生成照搬（旧节点是“无主”就保持无主）
            if (old.faction) nn.faction = old.faction; else delete nn.faction;
          }
        }
        nn.userEdited = { ...marks };
        mergedEdits++;
      }
    }
    let nextNodes = null;
    if (replacing) {
      const keep = [];
      for (const n of nodes.value) {
        if (!subtree.has(n.id)) { keep.push(n); continue; }   // 别的世界原样保留
        if (isGeneratedNode(n)) {
          if (keptIds.has(n.id)) keep.push(n);
          continue;
        }
        // 非生成物的子节点（用户＋天体）：父节点被新生成取代 → 改挂到新槽位对应的节点上
        const np = oldToNewId && n.parentId ? oldToNewId.get(n.parentId) : null;
        keep.push(np ? { ...n, parentId: np } : n);
      }
      nextNodes = [...keep, ...newNodes];
    }
    const nextLanes = replacing
      ? [...hyperlanes.value.filter(h => !String(h.id || '').startsWith('auto_')
          || !(subtree.has(h.fromId) && subtree.has(h.toId))
          || (keptIds.has(h.fromId) && keptIds.has(h.toId))), ...ent.lanes]
      : null;
    const removedGenerated = replacing
      ? nodes.value.filter(n => subtree.has(n.id) && isGeneratedNode(n) && !keptIds.has(n.id)).length : 0;
    // 手建节点（非生成物）在本次 replace 里原样保留的数量 —— 差异摘要里一起给作者看
    const keptManual = replacing
      ? nodes.value.filter(n => subtree.has(n.id) && !isGeneratedNode(n) && n.id !== worldId && !keptIds.has(n.id)).length : 0;
    if (dryRun) {
      // 只算不写：到这里为止一分 store 都没动（只读过 nodes/hyperlanes），下面直接回摘要
      return {
        ok: true, dryRun: true, worldId, mode, ...ent.summary, keptLocked: keptIds.size, mergedEdits,
        replaced: removedGenerated, added: newNodes.length, keptManual,
        genParams: JSON.parse(JSON.stringify(genParams)),
      };
    }
    const snapGen = prevGen ? JSON.parse(JSON.stringify(prevGen)) : null;
    // 数据修改全部放在 execute 的 redo 回调内（execute() 内部立即调用 redo 完成首次写入）。
    execute({
      type: 'generate-world-galaxy',
      label: `${removedGenerated > 0 ? '重生成' : '生成'}星图：${ent.domains.length} 星域 / ${ent.galaxies.length} 恒星 / ${(ent.planets || []).length} 行星`,
      category: 'property',
      undo: () => {
        if (replacing) { nodes.value = prevNodes; hyperlanes.value = prevLanes; } else {
          nodes.value = nodes.value.filter(n => !nodeIds.has(n.id));
          hyperlanes.value = hyperlanes.value.filter(h => !laneIds.has(h.id));
        }
        const w = nodes.value.find(n => n.id === worldId);
        if (w) {
          if (snapGen) w.genParams = JSON.parse(JSON.stringify(snapGen)); else delete w.genParams;
          if (prevPalette) w.factionPalette = JSON.parse(JSON.stringify(prevPalette)); else delete w.factionPalette;
        }
      },
      redo: () => {
        if (replacing) { nodes.value = nextNodes; hyperlanes.value = nextLanes; } else {
          nodes.value.push(...newNodes);
          hyperlanes.value.push(...ent.lanes);
        }
        const w = nodes.value.find(n => n.id === worldId);
        if (w) {
          w.genParams = JSON.parse(JSON.stringify(genParams));
          if (Object.keys(nextPalette).length) w.factionPalette = JSON.parse(JSON.stringify(nextPalette)); else delete w.factionPalette;
        }
      },
    });
    scheduleAutoSave();
    return {
      ok: true, worldId, mode, ...ent.summary, keptLocked: keptIds.size, mergedEdits,
      replaced: removedGenerated, added: newNodes.length, genParams, factionPalette: nextPalette,
    };
  }

  /**
   * 重生成前的差异摘要（只读预览 · 2026-12-29 · G1）：`generateWorldGalaxy({ ...opts, dryRun: true })`。
   * 工坊“落到现有世界”一栏显示：会替换多少生成物 / 带回多少手改 / 保留多少锁定 / 新生成多少 / 手建保留多少。
   * 只读态也允许调用（它不是写口，不碰 store / undo）。
   */
  function previewWorldGalaxy(opts = {}) {
    return generateWorldGalaxy({ ...opts, dryRun: true });
  }

  function addHyperlane(fromId, toId, type = 'local') {
    const exists = hyperlanes.value.some(h =>
      (h.fromId === fromId && h.toId === toId) ||
      (h.fromId === toId && h.toId === fromId)
    );
    if (exists) return null;

    const id = `hyperlane_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const hyperlane = { id, fromId, toId, type, controlPoints: [] };
    // execute() 的 redo 完成首次写入（避免双写）
    execute({
      type: 'add-hyperlane',
      label: '添加航道',
      undo: () => {
        hyperlanes.value = hyperlanes.value.filter(h => h.id !== id);
      },
      redo: () => {
        hyperlanes.value.push(hyperlane);
      },
    });
    scheduleAutoSave();
    return hyperlane;
  }

  function removeHyperlane(id) {
    // 先改内存后 execute → 必须守函数首行（只守 execute 时，拒绝发生在数组已经 splice 之后）
    if (!guardWrite('删除航道').ok) return;
    const idx = hyperlanes.value.findIndex(h => h.id === id);
    if (idx === -1) return;

    const removed = hyperlanes.value[idx];
    hyperlanes.value.splice(idx, 1);
    execute({
      type: 'remove-hyperlane',
      label: '删除航道',
      undo: () => {
        hyperlanes.value.splice(idx, 0, removed);
      },
      redo: () => {
        hyperlanes.value = hyperlanes.value.filter(h => h.id !== id);
      },
    });
    scheduleAutoSave();
  }

  function updateHyperlane(id, updates) {
    // 先改内存（Object.assign）后 execute → 必须守函数首行
    if (!guardWrite('更新航道').ok) return null;
    const h = hyperlanes.value.find(h => h.id === id);
    if (!h) return null;

    const oldUpdates = {};
    for (const key of Object.keys(updates)) {
      oldUpdates[key] = h[key];
    }
    Object.assign(h, updates);
    execute({
      type: 'update-hyperlane',
      label: '更新航道',
      undo: () => {
        Object.assign(h, oldUpdates);
      },
      redo: () => {
        Object.assign(h, updates);
      },
    });
    scheduleAutoSave();
    return h;
  }

  /**
   * **星域势力边界的覆盖点（唯一写口）**。
   *
   * 为什么必须有它：组件原先直接写 `store.domainBorderOverrides[domainId] = points`
   * （`GalaxyMap.setBorderPoints`）—— **没有闸门、没有 undo**：只读态拖边界顶点会**静默改内存**
   * （改动看起来生效，直到保存时被拒），而且拖完撤不回来。
   * 现在走 `execute()`：一次编辑 = **一条 undo**；撤销回到改动前的覆盖点（原先没有就删键，
   * 而不是留一个空数组 —— 空数组会让 `getBorderPoints` 判为"有覆盖"从而不再走凸包）。
   *
   * @param {string} domainId
   * @param {Array<{x:number,y:number}>|null} points `null` = 清除覆盖（回到自动凸包）
   * @param {{preview?:boolean}} [opts] `preview:true` = **拖动期的起始快照**：只过闸门、**不进 undo 栈**
   *   （否则"拖一个顶点"会变成两条撤销：一条给起始快照、一条给提交，用户按一次撤销看不出变化）。
   *   拖动中的逐帧写落在这次 preview 建立的数组上；抬手时再走一次**非 preview** 的提交（一条 undo）。
   * @returns {Array<{x:number,y:number}>|null} 被采纳的点（被拒时返回 null）
   */
  function setDomainBorderPoints(domainId, points, opts = {}) {
    if (!guardWrite('编辑势力边界').ok) return null;
    if (!domainId) return null;
    const had = Object.prototype.hasOwnProperty.call(domainBorderOverrides.value, domainId);
    const prev = had && Array.isArray(domainBorderOverrides.value[domainId])
      ? domainBorderOverrides.value[domainId].map(p => ({ x: p.x, y: p.y })) : null;
    const next = Array.isArray(points) && points.length
      ? points.map(p => ({ x: p.x, y: p.y })) : null;
    const apply = (val) => {
      if (val) domainBorderOverrides.value[domainId] = val.map(p => ({ ...p }));
      else delete domainBorderOverrides.value[domainId];
    };
    if (opts.preview) {
      // 只写、不压栈：这是"这次拖动的起点"，不是一次编辑（撤销要回到拖动**之前**的覆盖状态）
      apply(next);
      return next;
    }
    apply(next);
    execute({
      type: 'set-domain-border',
      label: '编辑势力边界',
      undo: () => { apply(prev); },
      redo: () => { apply(next); },
    });
    scheduleAutoSave();
    return next;
  }

  function getHyperlaneById(id) {
    return hyperlanes.value.find(h => h.id === id);
  }

  function selectNode(node) {
    selectedNode.value = node;
  }

  function selectPlanetOrNode(node) {
    if (node && node.layer === 'planet') {
      selectPlanet(node);
    } else {
      selectedNode.value = node;
    }
  }

  function clearSelection() {
    selectedNode.value = null;
  }

  function selectWorld(world) {
    currentWorld.value = world;
    currentDomain.value = null;
    currentSystem.value = null;
    viewLevel.value = 'domain';
    selectedNode.value = null;
    clearSearch();
  }

  function selectDomain(domain) {
    currentDomain.value = domain;
    currentSystem.value = null;
    // 2026-12-26（问卷 sitian-域内2D-SystemView-20261226-v2 · S1 选 A）：
    // 域内 2D（SystemView / viewLevel 'system'）已删 → 选星域 = 留在星域地图（GalaxyMap），
    // 想“看这一个星域的全部恒星系”就在星域地图上缩放（原域内 2D 那一屏不再有）
    viewLevel.value = 'domain';
    selectedNode.value = null;
  }

  // 进入单恒星系详情视图（批次 B4：点击恒星系亮点下钻，Stellaris 式单系地图）
  function selectSystem(system) {
    currentSystem.value = system;
    currentPlanet.value = null;
    viewLevel.value = 'system_detail';
    selectedNode.value = null;
  }

  // 从星域地图点击恒星系亮点进入单系视图：顺带补齐 currentDomain（面包屑第三/四段依赖）
  function enterSystemDetail(system) {
    const domain = nodes.value.find(n => n.id === system.parentId && n.layer === 'star_domain');
    if (domain) currentDomain.value = domain;
    selectSystem(system);
  }

  function selectPlanet(planet) {
    currentPlanet.value = planet;
    currentArea.value = null;
    viewLevel.value = 'planet';
    selectedNode.value = null;
  }

  // 进入区域地图（下钻到聚落/地点的子视图）
  function selectArea(areaNode) {
    currentArea.value = areaNode;
    viewLevel.value = 'area';
    selectedNode.value = null;
  }

  // 进入建筑内部（第三层下钻）
  function selectBuilding(buildingNode) {
    currentBuilding.value = buildingNode;
    viewLevel.value = 'interior';
    selectedNode.value = null;
    // 初始化建筑的内部数据结构（如不存在）
    // ⚠️ **只守这一段**：上面的视图导航（currentBuilding / viewLevel）在只读态必须照常工作
    //    （只读 ≠ 看不了），但懒建容器是**写内存** —— 不守就会在只读态留下永不落盘的空楼层容器。
    if (!interiorData.value[buildingNode.id] && guardWrite('初始化建筑内部数据').ok) {
      interiorData.value[buildingNode.id] = {
        buildingId: buildingNode.id,
        floors: [],
      };
    }
  }

  function backToWorld() {
    currentWorld.value = null;
    currentDomain.value = null;
    currentSystem.value = null;
    currentPlanet.value = null;
    currentArea.value = null;
    currentBuilding.value = null;
    viewLevel.value = 'world';
    selectedNode.value = null;
    clearSearch();
  }

  function backToDomain() {
    currentSystem.value = null;
    currentPlanet.value = null;
    currentArea.value = null;
    currentBuilding.value = null;
    viewLevel.value = 'domain';
    selectedNode.value = null;
  }

  // 从建筑内部返回区域地图
  function backToArea() {
    currentBuilding.value = null;
    viewLevel.value = 'area';
    selectedNode.value = null;
  }

  // 从区域地图返回行星地图
  function backToPlanet() {
    currentArea.value = null;
    currentBuilding.value = null;
    viewLevel.value = 'planet';
    selectedNode.value = null;
  }

  // 获取当前区域内的所有建筑（用于建筑间跳转）
  function getBuildingsInArea(areaId) {
    return nodes.value.filter(n => n.parentId === areaId && n.layer === 'building');
  }

  // ===== Vault 监听事件 =====
  // ===== 并发编辑保护 =====
  let isDragging = false;
  let pendingNodeUpdates = [];

  function setDragging(state) {
    isDragging = state;
    if (!state && pendingNodeUpdates.length > 0) {
      // 拖拽结束后应用挂起的更新
      for (const node of pendingNodeUpdates) {
        applyNodeUpdate(node);
      }
      pendingNodeUpdates = [];
    }
  }

  /**
   * 知识库词条更新事件 → 画布。
   *
   * 🔴 项目态必须整条拦掉（2026-09-24 修）：项目打开时画布的**事实源是项目文件**，
   *    知识库的增删改若照常注入画布，就成了两套事实源混流 —— 下一次画布保存会经
   *    `syncCanvasToProject` 把知识库内容写进 `.sitian` 项目文件，并覆盖用户在项目里改过的实体。
   *    主进程 watcher 在项目态**不会停**（打开项目不重启 watcher），所以必须在入口判。
   * @returns {boolean} 是否真的应用到了画布（false = 因项目态被忽略，调用方据此给回音）
   */
  function handleNodeUpdated(node) {
    if (canvasSourceRef.value === 'project') return false;
    if (isDragging) {
      // 拖拽期间暂存更新，避免打断用户操作
      const idx = pendingNodeUpdates.findIndex(n => n.id === node.id);
      if (idx !== -1) pendingNodeUpdates[idx] = node;
      else pendingNodeUpdates.push(node);
      return true;
    }
    applyNodeUpdate(node);
    return true;
  }

  function applyNodeUpdate(node) {
    const idx = nodes.value.findIndex(n => n.id === node.id);
    if (idx !== -1) {
      const existingCoord = nodes.value[idx].coordinate;
      nodes.value[idx] = { ...node, coordinate: existingCoord };
    } else {
      nodes.value.push(node);
    }
  }

  /** 知识库词条删除事件 → 画布。项目态同样整条拦掉（理由见 `handleNodeUpdated`）。 */
  function handleNodeRemoved(nodeId) {
    if (canvasSourceRef.value === 'project') return false;
    nodes.value = nodes.value.filter(n => n.id !== nodeId);
    return true;
  }

  // ===== 项目文件接线（Phase 2.4）=============================================
  // 决策：有项目文件 → 画布的事实源 = 项目文件（实体树 / 航道 / 地图 / 剧本）；
  //       无项目 → 知识库缓存（legacy，行为与接线前一致）。
  // 实现要点：
  //   · geodata 仍是**唯一工作内存** —— 七层视图与全部编辑器一行不改，只切换“装载来源”与“落盘去向”；
  //   · 与 projectStore 之间不互相 import，只经 store/canvasBridge.js 注册表通信（防循环依赖）；
  //   · 打开项目时把打开前的知识库工作态**留底**，关闭项目时原样恢复
  //     （否则用户关掉项目后画布会变空 —— 那是数据看起来"丢了"的最坏观感）。
  const canvasSourceRef = ref('vault');   // 'vault' | 'project'
  let vaultSnapshot = null;                // 打开项目前的知识库工作态留底

  /** 编辑器容器（不进 nodes/hyperlanes，但同样属于世界观数据，必须随事实源一起切换） */
  function readEditorContainers() {
    return {
      domainBorderOverrides: JSON.parse(JSON.stringify(domainBorderOverrides.value, jsonSafeReplacer)),
      interiorData: JSON.parse(JSON.stringify(interiorData.value, jsonSafeReplacer)),
      areaZones: JSON.parse(JSON.stringify(areaZones.value, jsonSafeReplacer)),
      areaRoutes: JSON.parse(JSON.stringify(areaRoutes.value, jsonSafeReplacer)),
      areaMarkers: JSON.parse(JSON.stringify(areaMarkers.value, jsonSafeReplacer)),
      areaTextLabels: JSON.parse(JSON.stringify(areaTextLabels.value, jsonSafeReplacer)),
      areaReferenceImages: JSON.parse(JSON.stringify(areaReferenceImages.value, jsonSafeReplacer)),
      interiorReferenceImages: JSON.parse(JSON.stringify(interiorReferenceImages.value, jsonSafeReplacer)),
      spaceMarkers: normalizeSpaceMarkers(spaceMarkers.value),
      fleetCards: normalizeFleetCards(fleetCards.value),
    };
  }

  function writeEditorContainers(src = {}) {
    domainBorderOverrides.value = src.domainBorderOverrides || {};
    interiorData.value = src.interiorData || {};
    areaZones.value = src.areaZones || {};
    areaRoutes.value = src.areaRoutes || {};
    areaMarkers.value = src.areaMarkers || {};
    areaTextLabels.value = src.areaTextLabels || {};
    areaReferenceImages.value = src.areaReferenceImages || {};
    interiorReferenceImages.value = src.interiorReferenceImages || {};
    spaceMarkers.value = normalizeSpaceMarkers(src.spaceMarkers);
    fleetCards.value = normalizeFleetCards(src.fleetCards);
  }

  function takeVaultSnapshot() {
    return {
      nodes: nodes.value.map(n => ({ ...n })),
      hyperlanes: hyperlanes.value.map(h => ({ ...h })),
      mapData: JSON.parse(JSON.stringify(mapData.value, jsonSafeReplacer)),
      editor: readEditorContainers(),
      scenarios: scenarioEditingModule ? {
        baseMaps: JSON.parse(JSON.stringify(scenarioEditingModule.baseMaps.value, jsonSafeReplacer)),
        scenarios: JSON.parse(JSON.stringify(scenarioEditingModule.scenarios.value, jsonSafeReplacer)),
        slicePoints: JSON.parse(JSON.stringify(scenarioEditingModule.slicePoints.value)),
        groups: JSON.parse(JSON.stringify(adoptOrphanGroups(
          scenarioEditingModule.scenarioGroups.value,
          Object.values(scenarioEditingModule.scenarios.value || {}),
        ))),
      } : null,
    };
  }

  const numOrNull = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

  /** 实体结构的“已知字段”；之外的字段是画布侧的编辑数据，必须随实体一起往返。 */
  const ENTITY_SHAPE_KEYS = new Set([
    'id', 'name', 'layer', 'layerLabel', 'parentId', 'tags', 'coordinate',
    'origin', 'sourcePath', 'uuid', 'createdAt', 'updatedAt',
  ]);

  /**
   * 取出实体上“项目 schema 不认识”的字段（placeType / wikilinks / population / cultureId /
   * sizeScale / locked …）。
   *
   * 🔴 为什么必须显式往返：这些字段丢了**不会报任何错**，只会让项目模式下的能力静默退化 ——
   *   丢 `placeType` → 行星图/区域图上聚落与地点的图标、配色全部退化；
   *   丢 `population` → 聚落图标不按人口分级；丢 `wikilinks` → 搜索的“提及”命中整块消失。
   *   本仓真实数据（示例库 121 节点）里 117 个带 placeType、120 个带 wikilinks，一开项目就全丢。
   */
  function entityExtras(e) {
    const out = {};
    for (const [k, v] of Object.entries(e || {})) {
      if (!ENTITY_SHAPE_KEYS.has(k)) out[k] = v;
    }
    return out;
  }

  /** 项目实体 → 画布节点（GeoNode 同形；项目实体没有 Obsidian 词条 → sourcePath 为空即 draft） */
  function entityToNode(e) {
    const c = (e && e.coordinate) || {};
    return {
      ...entityExtras(e),               // placeType / wikilinks / population …（先铺，后面用标准字段覆盖）
      id: e.id,
      name: e.name,
      layer: e.layer,
      layerLabel: e.layerLabel || layerLabels[e.layer] || e.layer,
      parentId: e.parentId || null,
      tags: Array.isArray(e.tags) ? [...e.tags] : [],
      sourcePath: e.sourcePath || '',
      wikilinks: Array.isArray(e.wikilinks) ? [...e.wikilinks] : [],
      coordinate: { x: numOrNull(c.x), y: numOrNull(c.y) },
      uuid: e.uuid || '',
      origin: e.origin || 'project',
      draft: !e.sourcePath,            // 无词条 = 暂存节点（虚线边框 + 可转正）
      createdAt: e.createdAt || '',
      // 🔴 `updatedAt` 也必须往返（2026-10-11）：漏了它，画布→项目那条路就只剩"现在"一个值可用，
      //    于是每次保存都把全部实体的 `updatedAt` 改写成保存时刻（120 实体 = 每次 120 条无用 diff）。
      //    两个时间戳一起带，`preserveEntityTimestamps` 才有得可比、可沿用。
      updatedAt: e.updatedAt || '',
    };
  }

  /** 画布节点 → 项目实体（走 schema 的 createEntity 保证形状统一；显式传 id/uuid 不重新生成） */
  function nodeToProjectEntity(n, now) {
    const entity = createProjectEntity({
      id: n.id,
      name: n.name,
      layer: n.layer,
      parentId: n.parentId || null,
      tags: n.tags || [],
      coordinate: { x: numOrNull(n.coordinate && n.coordinate.x), y: numOrNull(n.coordinate && n.coordinate.y) },
      origin: 'canvas',
      sourcePath: n.sourcePath || '',
      uuid: n.uuid || '',
      now,
      // 🔴 时间戳随实体往返（2026-10-11）。`createdAt` 缺省才用 now；`updatedAt` 同理 ——
      //    真正的"要不要沿用旧 updatedAt"由 projectStore 的 `mergeCanvasPayload`
      //    （`preserveEntityTimestamps`）判定，那里才同时看得到"项目里的旧值"。
      createdAt: n.createdAt || '',
      updatedAt: n.updatedAt || '',
    });
    // 画布侧的编辑字段原样带走（见 entityExtras 的说明）。`draft` 由 sourcePath 派生，不落库。
    for (const [k, v] of Object.entries(n)) {
      if (k === 'draft' || k in entity) continue;
      entity[k] = v;
    }
    return entity;
  }

  /** 画布 → 项目文件载荷（唯一写者仍是 projectStore；本函数只产出，不落盘） */
  function exportCanvasToProject() {
    return buildProjectPayload({
      nodes: nodes.value,
      hyperlanes: hyperlanes.value,
      mapData: mapData.value,
      planetClasses: planetClasses.value,
      editor: readEditorContainers(),
      scenarios: scenarioEditingModule ? {
        baseMaps: scenarioEditingModule.baseMaps.value,
        scenarios: scenarioEditingModule.scenarios.value,
        slicePoints: scenarioEditingModule.slicePoints.value,
        groups: scenarioEditingModule.scenarioGroups.value,
      } : null,
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 载荷构造：**只换壳，不深拷**（1-b，2026-10-24）
  //
  // 为什么（实测，不是推测；同机 / 真实 200 省底图 / 同一个 mouseup）：
  //   旧实现给 6 个容器各做一次 `JSON.parse(JSON.stringify(x, jsonSafeReplacer))`。
  //   而画布上的容器全是 Vue 的**响应式代理** —— 逐属性读一遍 2.07MB 的代价是 **160ms**
  //   （同一份数据 `toRaw` 之后只要 3.3ms；差别全在代理的 get 陷阱上）。松手那一下
  //   有 106ms 就记在这一笔上（消融实验：把深拷贝架空 → 松手 308ms → 202ms）。
  //
  // 为什么可以不要那份深拷贝（四处去向，没有一处需要"独立副本"）：
  //   · `syncFromCanvas` → 并进 `project.value`：同一份内存里的两份引用，画布本来就是真相；
  //   · 落盘 → `projectStore.saveProject` 里的 `toIpcPlain()` 是**唯一的下真源口**，
  //     `jsonSafeReplacer`（TypedArray → 数组、保留 3 位小数）在那里照旧走一遍 ⇒ 文件内容不变；
  //   · 快照 → `snapshotState` 自己深拷贝，不依赖载荷是不是副本；
  //   · 新建项目 → `createProject` 也过 `toIpcPlain()`（见 projectStore 的注释）。
  //
  // 保留的隔离（**有意为之**）：字典/数组换新壳（`{...}` / `slice()`），所以画布"换容器"式写入
  // （`mapData.value = {...}`、`baseMaps.value = {...}`）不会影响已经并进项目的那一份；
  // 只有**就地改**（`province.points.push(...)`、`ownership[id]=x`）会共享 —— 那正是画布的事实，
  // 下一次保存会照它重写一遍，不会产生"项目里是旧值、磁盘上是新值"的分裂。
  // ══════════════════════════════════════════════════════════════════════════
  /** 取原始值（去 Vue 代理，不深拷）——`toRaw` 对普通对象是恒等 */
  function rawOf(value) {
    return toRaw(value);
  }
  /** 字典换壳：新对象、值直传（隔离"换容器"式写入） */
  function rawShallowDict(value) {
    const raw = rawOf(value);
    return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? { ...raw } : {};
  }
  /** 小对象数组换壳：每个元素也换成原始对象的一份浅拷贝（航道 / 切片书签只有几十条） */
  function rawShallowRows(value) {
    const raw = rawOf(value);
    if (!Array.isArray(raw)) return [];
    return raw.map((row) => (row && typeof row === 'object' ? { ...rawOf(row) } : row));
  }

  /**
   * 由“一组画布状态”构建项目载荷（实体形状与 exportCanvasToProject 完全一致）。
   * 抽成纯函数是为了让**知识库快照**能走同一条构造路径 —— 项目态下画布已被项目内容替换，
   * 知识库内容只存在于 vaultSnapshot，不能靠读 nodes.value 拿到（2026-09-22）。
   */
  function buildProjectPayload(state) {
    const now = new Date().toISOString();
    const entities = {};
    for (const n of (state.nodes || [])) entities[n.id] = nodeToProjectEntity(n, now);
    return {
      entities,
      hyperlanes: rawShallowRows(state.hyperlanes),
      // 项目级自定义行星类别（2026-11-25 第六轮）：小对象数组，跟实体/航道同一条路。
      // 知识库态没有这份东西（只读、也没有“项目”），`rawShallowRows(undefined)` 自然得空表。
      planetClasses: rawShallowRows(state.planetClasses),
      // maps 不进快照（体积），另有整文件备份兜底；editor 放这里也一样（快照回滚不覆盖编辑器容器，
      // 这条限制写在 projectSchema 的头部注释里）
      maps: {
        mapData: rawShallowDict(state.mapData),
        editor: rawShallowDict(state.editor),
      },
      scenarios: state.scenarios ? {
        version: 2,
        baseMaps: rawShallowDict(state.scenarios.baseMaps),
        scenarios: rawShallowDict(state.scenarios.scenarios),
        // 切片书签是**项目级**（与剧本容器平行）—— 不带上它 = 保存一次就把用户建的书签丢了
        slicePoints: rawShallowRows(state.scenarios.slicePoints),
        // 剧本集同理（多时间线分组）—— 不带上它 = 保存一次就全并回默认组
        groups: rawShallowRows(adoptOrphanGroups(
          state.scenarios.groups,
          Object.values(state.scenarios.scenarios || {}),
        )),
      } : undefined,
    };
  }

  /** 快照里的节点列表（项目态下用它推 worldId，不能用 nodes.value —— 那是项目自己的节点） */
  function worldIdInList(list, nodeId) {
    const visited = new Set();
    let cur = (list || []).find(n => n.id === nodeId);
    while (cur && cur.id && !visited.has(cur.id)) {
      visited.add(cur.id);
      if (cur.layer === 'world') return cur.id;
      cur = (list || []).find(n => n.id === cur.parentId);
    }
    return '';
  }

  /**
   * 知识库内容的“项目载荷”——**与当前画布事实源无关**（2026-09-22，用户实测反馈）。
   *
   * 背景：用户新建了一个项目（空的），却发现没有任何入口把知识库的 120 个词条带进来
   * ——“新建并导入知识库内容”只覆盖“新建”这一条路，已存在的项目没有任何入口；
   * 而“重新提取”在项目态被正确拒绝（两套事实源混流），于是用户卡在“项目里空空的”。
   *
   * 做法：项目态下从 `vaultSnapshot`（打开项目时留下的知识库工作态）重建同形载荷；
   * 知识库态下直接用当前画布。`includeMaps` 时按需读知识库**缓存**补齐行星地图
   * —— 这是唯一一处允许项目态读知识库缓存的地方（显式导入 ≠ 静默回退，见 loadMapData 的注解）。
   */
  async function exportVaultPayload({ includeMaps = true } = {}) {
    const inVault = canvasSourceRef.value === 'vault';
    const state = inVault ? {
      nodes: nodes.value,
      hyperlanes: hyperlanes.value,
      mapData: mapData.value,
      // 知识库态没有项目级类别（只读、也没地方存）—— 显式给空表，载荷形状与项目态一致
      planetClasses: [],
      editor: readEditorContainers(),
      scenarios: scenarioEditingModule ? {
        baseMaps: scenarioEditingModule.baseMaps.value,
        scenarios: scenarioEditingModule.scenarios.value,
        slicePoints: scenarioEditingModule.slicePoints.value,
        groups: scenarioEditingModule.scenarioGroups.value,
      } : null,
    } : vaultSnapshot;
    if (!state || !(state.nodes || []).length) return null;

    const payload = buildProjectPayload(state);
    if (!includeMaps) return payload;

    // 补齐行星地图：按快照里的层级关系推 key（worldId/planetId），与 loadMapData 的 key 规则一致
    const targets = (state.nodes || []).filter(n => n.layer === 'planet' || n.layer === 'moon');
    for (const n of targets) {
      if (payload.maps.mapData[n.id]) continue;
      const w = worldIdInList(state.nodes, n.id);
      const key = w ? `${w}/${n.id}` : n.id;
      try {
        let res = await window.sitianAPI.getMapData(key);
        let data = res && res.success ? res.data : null;
        if (!data && key !== n.id) {   // 兼容迁移：旧 key（纯 planetId）
          const legacy = await window.sitianAPI.getMapData(n.id);
          if (legacy && legacy.success && legacy.data) data = legacy.data;
        }
        if (data) payload.maps.mapData[n.id] = JSON.parse(JSON.stringify(data, jsonSafeReplacer));
      } catch (e) {
        console.warn('[Geodata] 导入时读取知识库行星图失败：', n.id, e);
      }
    }
    return payload;
  }

  /**
   * 只读列出**当前磁盘上**知识库里的笔记清单（R15 / A-0 断线检测，2026-09-27）。
   *
   * 与 `exportVaultPayload` 的区别（别混）：
   *   · `exportVaultPayload` = 打开项目那一刻的知识库**留底**（带内容，用于导入）
   *   · 本函数               = 现在库里**有什么笔记**（只有路径/名字，无内容）→ 判断"实体指向的笔记还在不在"
   * 项目态下知识库的 add/unlink 事件被整条拦掉（防两套事实源混流），所以笔记改名只能靠这条主动对账发现。
   *
   * ⚠️ 拿不到 API（纯浏览器 / 单测环境）时**如实回报失败**，绝不静默返回空数组 ——
   *    空数组会让调用方以为"库里一篇笔记都没有"，把全部实体误报成断线。
   */
  async function listVaultNotes() {
    const a = (typeof window !== 'undefined' && window.sitianAPI) ? window.sitianAPI : null;
    if (!a || typeof a.listVaultNotes !== 'function') {
      return { success: false, error: '笔记清单 API 不可用（请用 Electron 运行）', notes: [] };
    }
    try {
      const res = await a.listVaultNotes();
      if (!res || !res.success) {
        return { success: false, error: (res && res.error) || '读取笔记清单失败', notes: [] };
      }
      const notes = Array.isArray(res.notes) ? res.notes : [];
      return { success: true, vault: res.vault || '', notes, count: res.count || notes.length };
    } catch (e) {
      return { success: false, error: String((e && e.message) || e), notes: [] };
    }
  }

  /** 打开/新建项目后调用：把画布切到项目文件 */
  function applyProjectToCanvas(project) {
    if (!project) return { ok: false, error: '没有项目' };
    if (!vaultSnapshot) vaultSnapshot = takeVaultSnapshot();
    const list = Object.values(project.entities || {}).map(entityToNode);
    nodes.value = validateNodes(list).nodes;
    hyperlanes.value = Array.isArray(project.hyperlanes) ? project.hyperlanes.map(h => ({ ...h })) : [];
    mapData.value = (project.maps && project.maps.mapData)
      ? JSON.parse(JSON.stringify(project.maps.mapData, jsonSafeReplacer)) : {};
    // 区域/建筑/太空等编辑器容器（项目文件里存于 maps.editor；老项目没有 → 一律清空）
    writeEditorContainers((project.maps && project.maps.editor) || {});
    // 自定义行星类别：**先装定义、再让视图画**（applyPlanetClasses 顺手写渲染层注册表）。
    // 老项目没有这个字段 → normalize 出空表，registry 清空（不会残留上一个项目的类别）。
    applyPlanetClasses(project.planetClasses);
    if (scenarioEditingModule) {
      const sc = project.scenarios || {};
      // 🔴 一律走 `applyScenarioState`（**唯一的日期迁移入口**）：它会跑 `normalizeScenarioDates`
      //    把旧 `changeYears` 转成 `changeEvents`，并带上切片书签。
      //    在这里自己写 `scenarios.value = sc.scenarios` 就是漏掉迁移的经典写法 ——
      //    症状是“载入旧项目后易主日期全成了推算值”，不报错（纯函数与用例都守不住这条）。
      scenarioEditingModule.applyScenarioState(
        { baseMaps: sc.baseMaps, scenarios: sc.scenarios, slicePoints: sc.slicePoints, groups: sc.groups },
        { fresh: true },
      );
    }
    canvasSourceRef.value = 'project';
    // ⚠️ **不要在这里清 undo 栈**（P3 的清理点在 projectStore 的项目生命周期里，2026-09-25）。
    //    本函数不只服务“打开项目”—— `seedFromPayload`（导入知识库内容）末尾也会调它
    //    “重新装载一次画布”。若在这里 clearHistory()，刚 push 进栈的导入命令会被清掉，
    //    “导入 = 一条可撤销命令”立刻失效（test_50 实测抓到）。
    backToWorld();   // 别停在项目里不存在的节点上
    return { ok: true, source: 'project', nodes: nodes.value.length, hyperlanes: hyperlanes.value.length };
  }

  /**
   * 实体 → 画布节点上“可被项目侧覆盖”的字段集（与 entityToNode 同形，但**不含坐标** —— 坐标以画布为准）。
   */
  function entityNodeFields(e) {
    const fields = entityToNode(e);
    delete fields.coordinate;
    // A21（2026-11-16）：建筑占地同样是**画布算出来的**派生字段，项目里那份只是保存时刻的快照。
    // 若让它跟着实体回写画布，一次在途保存就能把刚撤销的字段改回旧值 —— 真机 drill 抓到过
    // （撤销后 immediateW=924、0.9s 后 fieldW=1224，而墙本身已经回到 924）。
    // 与坐标同一个口径：以画布为准，项目侧的值不回写。
    delete fields.footprint;
    return fields;
  }

  /**
   * 项目侧实体变更 → 同步画布（按 id 双向补齐：项目里改名的更新画布节点、新增的补进画布、
   * 已删除的从画布移除）。**坐标以画布为准**（项目实体里的坐标可能落后于用户刚拖动的值）。
   * 由 projectStore 在 entities 变化时调用（含 undo/redo —— 否则撤销后画布会与项目脱节，
   * 下一次画布保存会把撤销结果覆盖掉）。
   *
   * 🔴 两个不变量，都踩过（症状全是静默的）：
   *   ① **就地更新，绝不重建节点对象**。本函数挂在“项目实体变化”的 watch 上，而**画布每次保存
   *      都会改项目实体** → 调用频率极高。若重建对象，`store.selectedNode` / `currentPlanet` /
   *      AreaMap 的本地选中…… 一切按**对象引用**持有的“当前节点”立刻变成脱离数组的旧对象：
   *      · 详情面板显示陈旧数据（实测：文化下拉选中后色块不出现）；
   *      · 转正按钮更狠 —— `promoteDraft` 里 `changeNodeId(n.id, newId)` 之后写
   *        `updateNode(n.id, {sourcePath})` 靠的是“n 是同一个对象、id 已被就地改掉”，
   *        对象一旦脱钩，`updateNode` 就打在**已不存在的旧 id** 上 → sourcePath 静默没回填。
   *   ② 新增节点才走 `validateNodes`（旧节点进画布时已校验过；重建它们等于放弃 ①）。
   */
  function refreshEntitiesFromProject(entities) {
    const byId = new Map(Object.values(entities || {}).map(e => [e.id, e]));
    const kept = [];
    for (const n of nodes.value) {
      const e = byId.get(n.id);
      if (!e) continue;                     // 项目里已删除 → 画布同步移除
      byId.delete(n.id);
      const next = entityNodeFields(e);
      for (const k of Object.keys(n)) {
        if (k === 'coordinate') continue;   // 坐标以画布为准，本函数不碰（entityNodeFields 已摘掉它）
        // A21：占地同理 —— 画布自己算，实体上那份可能是旧快照（它已不在 next 里，
        // 若不时这里会把它当"实体上已没有的字段"删掉，等于每次保存都清一次字段）
        if (k === 'footprint') continue;
        if (!(k in next)) delete n[k];      // 实体上已没有的字段也要跟着消失（否则留下陈旧值）
      }
      Object.assign(n, next);
      kept.push(n);
    }
    const added = [...byId.values()].map(entityToNode);   // 项目里新增 → 画布补上
    // ⚠️ 新增节点单独校验时必须把既有节点 id 一并告知（knownIds），否则它们的父级“看不见”
    //    会被判成“parentId 不存在”而置空 —— 实体树层级会整片塌成 0 级（实测踩过）。
    const knownIds = new Set([...kept.map(n => n.id), ...added.map(n => n.id)]);
    nodes.value = added.length ? [...kept, ...validateNodes(added, knownIds).nodes] : kept;
    return { ok: true, nodes: nodes.value.length };
  }

  /** 关闭项目后调用：恢复打开前的知识库工作态 */
  function releaseProjectFromCanvas() {
    const snap = vaultSnapshot;
    canvasSourceRef.value = 'vault';
    // 🔴 先清类别注册表：知识库态没有项目级类别，留着会让 `isPlanetClassId` 继续认
    //    上一个项目的 `cp-*`，2D/3D 画出本不该存在的“类型”。（项目文件里那份不受影响。）
    applyPlanetClasses([]);
    if (!snap) return { ok: true, restored: false };
    nodes.value = snap.nodes;
    hyperlanes.value = snap.hyperlanes;
    mapData.value = snap.mapData;
    if (snap.editor) writeEditorContainers(snap.editor);
    if (scenarioEditingModule && snap.scenarios) {
      // 同样走统一装载口：知识库快照里的剧本也可能是**迁移前**的形状
      scenarioEditingModule.applyScenarioState(
        { baseMaps: snap.scenarios.baseMaps, scenarios: snap.scenarios.scenarios, slicePoints: snap.scenarios.slicePoints, groups: snap.scenarios.groups },
        { fresh: true },
      );
    }
    backToWorld();
    return { ok: true, restored: true };
  }

  /** 画布 → 项目（转交 projectStore 落盘；本函数不写磁盘） */
  function syncCanvasToProject(reason = '画布保存') {
    const s = getProjectSink();
    if (!s || typeof s.syncFromCanvas !== 'function') {
      return { ok: false, error: '项目接线未就绪（projectStore 未装载）' };
    }
    s.syncFromCanvas(exportCanvasToProject(), reason);
    return { ok: true, source: 'project' };
  }

  /**
   * “以知识库为基底新建项目”前的地图补齐：行星地图是按需懒加载的，
   * 不补齐的话 `exportCanvasToProject()` 会把空 maps 导出去（新项目里行星图全丢）。
   * 只在知识库态调用（项目态下 loadMapData 不回退知识库缓存）。
   */
  async function loadAllMapDataForExport() {
    if (canvasSourceRef.value === 'project') return { ok: false, error: '画布已是项目态，无需（也不应）从知识库补齐' };
    const targets = nodes.value.filter(n => n.layer === 'planet' || n.layer === 'moon');
    let loaded = 0;
    for (const n of targets) {
      if (mapData.value[n.id]) continue;
      try {
        const d = await loadMapData(n.id);
        if (d) loaded += 1;
      } catch (e) {
        console.warn('[Geodata] 预加载行星地图失败：', n.id, e);
      }
    }
    return { ok: true, planets: targets.length, loaded, maps: Object.keys(mapData.value).length };
  }

  /**
   * 面板 → 画布的“聚焦某实体”（2026-09-21）：把画布切到该实体所在的视图并选中它。
   * 由 `canvasBridge.setGotoHandler` 调用（面板/向导禁止 import geodata）。
   * 视图链：world → domain → system_detail → planet → area → interior。
   */
  const VIEW_LABELS = {
    world: '世界卡片', domain: '星域图', system_detail: '单恒星系',
    planet: '行星表面', area: '区域地图', interior: '建筑内部',
  };

  function focusEntityOnCanvas(nodeId) {
    const n = nodes.value.find(x => x.id === nodeId);
    if (!n) return { ok: false, error: '该实体还不在画布上（项目与画布可能尚未同步）' };
    const byId = new Map(nodes.value.map(x => [x.id, x]));
    const chain = [];
    const seen = new Set();
    let cur = n;
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); chain.unshift(cur); cur = cur.parentId ? byId.get(cur.parentId) : null; }
    const firstOf = (layer) => chain.find(x => x.layer === layer);
    const world = firstOf('world');
    const domain = firstOf('star_domain');
    const system = firstOf('galaxy');
    const planet = n.layer === 'planet' ? n : firstOf('planet');
    const region = firstOf('region');

    if (world) currentWorld.value = world;
    if (domain) currentDomain.value = domain;

    if (n.layer === 'building') {
      if (planet) selectPlanet(planet);
      if (region) selectArea(region);
      selectBuilding(n);
    } else if (region) {
      if (planet) selectPlanet(planet);
      selectArea(region);
      if (n.layer !== 'region') selectedNode.value = n;
    } else if (planet) {
      if (system) currentSystem.value = system;
      selectPlanet(planet);
      if (n.layer !== 'planet') selectedNode.value = n;
    } else if (system) {
      selectSystem(system);
      selectedNode.value = n;
    } else if (domain) {
      selectDomain(domain);
      selectedNode.value = n;
    } else if (world) {
      selectWorld(world);
    } else {
      return { ok: false, error: '该实体没有所属世界，无法在画布上定位' };
    }
    return { ok: true, view: viewLevel.value, viewLabel: VIEW_LABELS[viewLevel.value] || viewLevel.value, name: n.name };
  }

  // 注册适配器：projectStore 在 打开/保存/关闭 项目 时回调这里
  setCanvasAdapter({
    source: () => canvasSourceRef.value,
    // 画布“待同步改动”序号：projectStore 的保存竞态守卫拿它在保存前后做对比（见 canvasChangeSeq）
    canvasChangeSeq: () => canvasChangeSeq,
    applyProject: applyProjectToCanvas,
    releaseProject: releaseProjectFromCanvas,
    refreshEntities: refreshEntitiesFromProject,
    exportCanvas: exportCanvasToProject,
    // R7：项目侧删除实体 → 清掉该 id 名下的孤儿数据（并把内容回传给调用方暂存）；
    // 撤销 → `mergeData` 把暂存内容灌回画布。**两半必须成对**：只清不还 = 撤销后数据消失
    // （而且因为画布是活副本，下一次保存还会把"数据已没了"写进项目文件）。
    pruneData: pruneOrphanDataFor,
    mergeData: mergeOrphanData,
    // 知识库内容载荷（项目态下由 vaultSnapshot 重建）—— “导入知识库内容”的唯一取数口
    exportVaultPayload,
    // R15/A-0：**当前**库里的笔记清单（只读）—— 项目态下知识库事件被拦，笔记改名靠它主动对账
    listVaultNotes,
    // “以知识库为基底新建项目”前的异步准备（补齐懒加载的行星地图）—— 唯一异步适配器方法
    prepareExport: loadAllMapDataForExport,
    describe: () => ({
      attached: true,
      source: canvasSourceRef.value,
      nodes: nodes.value.length,
      hyperlanes: hyperlanes.value.length,
      maps: Object.keys(mapData.value).length,
      hasVaultSnapshot: !!vaultSnapshot,
      // 快照里的知识库规模：面板据此告诉用户“能导入多少”（项目态下 nodes 是项目自己的）
      vaultNodes: vaultSnapshot ? (vaultSnapshot.nodes || []).length : 0,
      vaultHyperlanes: vaultSnapshot ? (vaultSnapshot.hyperlanes || []).length : 0,
      vaultMaps: vaultSnapshot ? Object.keys(vaultSnapshot.mapData || {}).length : 0,
    }),
  });

  // 注册“聚焦实体”实现：项目面板/实体向导的“前往编辑”经此把画布切到对应视图
  setGotoHandler(focusEntityOnCanvas);

  return {
    nodes, hyperlanes, tree, currentWorld, currentDomain, currentSystem, currentPlanet, currentArea, viewLevel,
    // 项目级自定义行星类别（2026-11-25 第六轮）：定义表 + 增删写口
    planetClasses, addPlanetClass, removePlanetClass,
    selectedNode, searchQuery, searchResults, searchMatchIndex, currentMatchNode, isWikilinkMatch,
    worlds, starDomains, galaxies, planets, locations,
    currentWorldDomains, currentDomainGalaxies, currentSystemPlanets, currentPlanetPlaces, currentAreaPlaces, currentDomainAllGalaxies,
    currentDomainHyperlanes, getHyperlanesByNode, getHyperlanesForNode,
    currentBuilding, currentBuildingFurniture,
    isSearching,
    availableLayers, layerLabels, searchLayerFilter,
    availablePlaceTypes, searchPlaceTypeFilter, togglePlaceTypeFilter,
    toggleLayerFilter, isFilterOpen,
    canUndo, canRedo, undoLabel, mapData, domainBorderOverrides,
    // 单一写闸门状态（Phase 2）：UI 侧据此做灰禁与“只读”提示
    isReadOnly: gateIsReadOnly, writeMode: gateWriteMode, readOnlyReason: gateWriteModeReason,
    writeBlockedHint: WRITE_BLOCKED_HINT,
    // 面板 → 画布的聚焦入口（canvasBridge 注册的实现；也直接暴露给测试）
    focusEntityOnCanvas,
    // R7：孤儿数据清理 / 回灌（项目侧删除实体时用；见各自注释）
    pruneOrphanDataFor, mergeOrphanData,
    // R15/A-0：当前知识库笔记清单（只读；断线检测用，也直接暴露给用例）
    listVaultNotes,
    idKeyedDataDicts,
    // 实体“已知形状之外的字段”提取（placeType / wikilinks / population / uuid …）。
    // R6：导出地图配置时用它一次性带走全部编辑侧字段 —— 白名单只有 ENTITY_SHAPE_KEYS 一份，
    // 不再由调用方手抄字段名（手抄必漏，漏了不报错、只让图标配色退化 / 搜索“提及”消失）。
    entityExtras,
    // R6：实体 → 画布节点的**唯一构造入口**（项目装载与“导入地图配置”共用同一份形状定义）
    entityToNode,
    loadGeodata, reextract, saveGeodata, validateNodes, saveScenarios,
    saveStatus,
    lastSaveError,
    statusRevision,
    FACTION_COLORS, getFactionColor,
      updateNodePosition, updateAllCoordinates, applyNodePositionsBatch, reparentNodesBatch,
      // 2026-12-31 星系地图整段重做：势力归属（星系 faction）与势力名单/配色（世界 factionPalette）写口
      setGalaxyFactionBatch, addFaction, setFactionColor, setDomainColor, renameFaction, removeFaction,
      addNode, removeNode, updateNode, changeNodeId, reparentNode, reparentNodes,
      // 聚落 ↔ 场景节点绑定（2026-12-24）：一条 undo；写口登记在 writeGate#MEMORY_WRITE_CALLSITES
      bindBaseMapBurgToNode, createNodeForBurg,
  generateWorldGalaxy,
      previewWorldGalaxy,
      addHyperlane, removeHyperlane, updateHyperlane, getHyperlaneById,
      setDomainBorderPoints,
      selectNode, clearSelection, selectPlanetOrNode,
      performSearch, cycleSearchMatch, clearSearch, isNodeMatched, isCurrentMatch,
      undo, redo,
      selectWorld, selectDomain, selectSystem, enterSystemDetail, selectPlanet, selectArea, selectBuilding, backToWorld, backToDomain, backToPlanet, backToArea,
      handleNodeUpdated, handleNodeRemoved, setDragging,
      scheduleAutoSave, scheduleAutoSaveMap, scheduleAutoSaveScenarios, flushSave, autoSaveEnabled,
      loadMapData, saveMapData, getMapDataKey, saveMapDataImmediate,
      beginNodePositionCapture, endNodePositionCapture, beginMultiNodePositionCapture, endMultiNodePositionCapture, toggleNodeLock,
      getBuildingsInArea,
      // 项目文件接线（Phase 2.4）：画布事实源 + 画布↔项目 同步（测试与 UI 都读这里）
      canvasSource: canvasSourceRef, applyProjectToCanvas, releaseProjectFromCanvas,
      refreshEntitiesFromProject, exportCanvasToProject, exportVaultPayload, syncCanvasToProject,
      loadAllMapDataForExport,
    ...searchModule,
    ...mapDataEditingModule,
    ...channelBrushModule,
    ...interiorModule,
    ...areaEditingModule,
    ...spaceEditingModule,
    ...scenarioEditingModule,
    ...provinceEditingModule,
    // 读料桥（N3a-3）：bindNodeToNote / unbindNodeNote / importVaultCandidate
    // —— 三个都是写口，已登记在 store/writeGate.js#MEMORY_WRITE_CALLSITES（id 12）
    ...loreBindingModule,
  };
});
