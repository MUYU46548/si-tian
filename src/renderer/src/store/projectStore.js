// store/projectStore.js — `.sitian` 项目级 store（Phase 1：独立运行基础）
//
// 与 `store/geodata.js` 的关系（**Phase 1 刻意不接线**，避免改坏现有 Obsidian 链路）：
//   geodata  = 从 Obsidian 库提取的节点/坐标（现有唯一事实源，本阶段不动）
//   project  = 司天自己的项目文件（新建），Phase 2 才把七层视图切到它上面
// 本阶段任何组件都不 import 本 store，所以新增它对现有运行路径零影响。
//
// 纪律：
//   · 所有数据修改走 `undo.js` 的 execute()（redo 内写入，防双写铁律）
//   · 结构解释只走 `utils/projectSchema.js`（本文件不重复实现校验/快照算法）
//   · 磁盘 I/O 只走 `window.sitianAPI.project*`（主进程 projectHandler）

import { ref, computed, watch, toRaw } from 'vue';
import { defineStore } from 'pinia';
import { execute, clearHistory } from './undo';
// 单一写闸门（Phase 2）：打开项目 = 切到 'project' 写模式；关闭 = 回到无项目默认模式
import { setWriteMode, resetWriteMode, guardWrite } from './writeGate';
// 画布接线（Phase 2.4）：打开/保存/关闭项目时驱动 geodata 侧切换事实源。
// 反向依赖也是经本注册表（geodata 不 import 本文件），无循环。
import { getCanvasAdapter, setProjectSink, setImportHandler } from './canvasBridge';
// 退出前落盘（数据安全）：注册到中立注册表（App 只跟注册表打交道，不 import 本 store）
import { registerFlush } from './quitFlush';
// B5（2026-09-24）：保存状态同步到底部**常驻**状态栏 —— 项目面板可能是关着的，
// 用户不能只在打开面板时才知道落盘失败。
// 2026-10-17 补：还要同步“有改动未落盘”（`dirty`）与最后落盘时间 ——
// 只有 saveState 时，界面上看不出"上次保存成功之后又改了半小时"这件事。
import { setSaveState, setSavePending, setSavedAt, setAutoSaveInterval } from '../composables/useStatusBar';
// R15/A-0（2026-09-27）：笔记改名断线检测与重连 —— 纯函数与候选打分在 utils/vaultRelink.js
import { detectBrokenLinks, normalizeRelPath, baseNameOf } from '../utils/vaultRelink';
// 手势闸门（第十九修·一）：人在拖的时候自动保存顺延（这条链正是那 519ms 的主因）
import { createSaveDeferrer, SAVE_DEFER_RETRY_MS } from '../utils/interactionGate';
// 2026-12-21：openProject 的 IPC 返回值把高度图通道放在单独的二进制字段里（见 projectHandler.readProjectForOpen）
import { attachProjectHeightmapChannels } from '../utils/heightmapAccess';
// 2026-12-29：城市手改稿落盘前做坐标量化（1cm；默认 520m 石城整份 JSON 1.87MB → 1.01MB，约 -46%）
import { compactCityDoc } from '../utils/cityDoc';
import {
  createEmptyProject,
  createEntity as createEntityShape,
  validateProject,
  migrateProject,
  pushSnapshotWithState,
  snapshotStateChunked,
  projectTooLargeForAutoSave,
  toIpcJsonChunked,
  restoreSnapshot as restoreSnapshotState,
  snapshotSummaries,
  snapshotState,
  snapshotStateWithHeavy,
  projectStats,
  entityIdFromName,
  forbiddenParentIds,
  // 2026-10-11 体积/时间戳：画布实体表合并时保住 createdAt/updatedAt（否则每次保存
  // 都把 120 个实体标脏 → 快照全是噪音，见该函数注释）
  preserveEntityTimestamps,
  // 2026-11-08 数据层判据①：落盘前剥掉实体上的空值（内存形状不变，读侧 validateProject 补回）
  stripEmptyEntityValues,
  LAYER_LABELS,
  LAYER_ORDER,
  SNAPSHOT_DIFF_KEYS,
  // 跨 IPC 载荷的统一下载口（去 Vue 代理 / TypedArray 兜底）—— 见下方 saveProject 注释
  // 跨 IPC / 落盘载荷的统一下载口（`toIpcPlain` = 对象版，`toIpcJson` = 文本版，同一口径）
  toIpcPlain,
  // 分块版（2026-11-05）：同一份文本，块之间让出事件循环 —— 连按撤销不再把主线程占满
} from '../utils/projectSchema';

const AUTO_SAVE_DELAY = 800;
// 超大项目（terrain > 7000）保存一次要十几到二十秒；自动保存改成**周期**而不是每次编辑后都触发，
// 并且不随连续编辑顺延（和 EU4 的自动存档同理：低频、每次明显慢、状态栏明确告知）。
// 普通项目仍是 800ms 防抖，不承担这个代价。
const AUTO_SAVE_HUGE_INTERVAL_MS = 5 * 60 * 1000;
// 保存看门狗：超过这个秒数还没落完，就把失败摆到界面上（`__SITIAN_SAVE_LOG__` 里有分段读数）。
// 8MB 真实项目一次保存实测 200~400ms；20s 只可能是"卡住"，不是"慢"。
const SAVE_WATCHDOG_SEC = 20;
const API_MISSING = '项目文件 API 不可用（请用 Electron 运行：npm run dev:watch）';

export const useProjectStore = defineStore('project', () => {
  // ===== 状态 =====
  const project = ref(null);          // 当前项目（schema 见 utils/projectSchema.js）
  const filePath = ref('');           // 项目文件绝对路径（'' = 尚未落盘/未打开）
  const projectDir = ref('');         // 项目所在目录（创建/列表用）
  const availableProjects = ref([]);  // 目录下的 .sitian 文件列表
  const saveStatus = ref('idle');     // 'idle' | 'saving' | 'saved' | 'error'
  const lastSavedAt = ref('');
  const lastError = ref('');
  const dirty = ref(false);
  // 打开/新建项目的**加载遮罩**（2026-11-08，用户：“打开时就不该白屏，应该有加载画面”）。
  // `active` 期间 `ProjectLoadingOverlay` 盖住整页；`text` 说清当前阶段（打开 → 读数据 → 绘制）。
  // ⚠️ 关键不是“有没有这个状态”，而是**它得先画出来再做重活** —— 见 `nextPaint()` 的注释。
  const openProgress = ref({ active: false, text: '', startedAt: 0 });
  /**
   * 最近一次删除（2026-11-24）：`{ filePath, label, entryId, trashDir, at }` 或 null。
   * 为什么要有它：删完要给一条**就在手边的"撤回"**。用户原话
   * “还原没做，因为司天内根本没还原按钮。你难道指望用户去回收站自己找（可能有几千个文件）？”
   */
  const lastDeleted = ref(null);

  // ===== 计算属性 =====
  const isOpen = computed(() => !!project.value);
  const meta = computed(() => (project.value && project.value.meta) || null);
  const entities = computed(() => (project.value && project.value.entities) || {});
  const entityCount = computed(() => Object.keys(entities.value).length);
  const snapshots = computed(() => snapshotSummaries(project.value));
  const stats = computed(() => projectStats(project.value));

  // 实体列表（层级序 → 名称序）
  const entityList = computed(() => Object.values(entities.value).sort((a, b) => {
    const d = LAYER_ORDER.indexOf(a.layer) - LAYER_ORDER.indexOf(b.layer);
    if (d !== 0) return d;
    return String(a.name).localeCompare(String(b.name), 'zh-Hans-CN');
  }));

  // 实体树（Phase 2 的实体浏览器直接用）
  const entityTree = computed(() => {
    const all = entities.value;
    const wrap = new Map();
    for (const e of Object.values(all)) wrap.set(e.id, { ...e, children: [] });
    const roots = [];
    for (const e of Object.values(all)) {
      const node = wrap.get(e.id);
      if (e.parentId && wrap.has(e.parentId)) wrap.get(e.parentId).children.push(node);
      else roots.push(node);
    }
    const sortRec = (list) => {
      list.sort((a, b) => {
        const d = LAYER_ORDER.indexOf(a.layer) - LAYER_ORDER.indexOf(b.layer);
        return d !== 0 ? d : String(a.name).localeCompare(String(b.name), 'zh-Hans-CN');
      });
      list.forEach(n => sortRec(n.children));
    };
    sortRec(roots);
    return roots;
  });

  // ===== 内部工具 =====
  // 实体集变更 → 同步画布（唯一集中点）：
  //   面板侧的新建/改名/删除/移动、以及 undo/redo 都会替换 `entities` 对象 → 这里统一推给画布。
  //   若不作这一步，画布会与项目脱节，而画布下一次保存又会以画布为准写回项目（撤销被静默覆盖）。
  watch(entities, (list) => {
    const a = getCanvasAdapter();
    if (!a || typeof a.refreshEntities !== 'function') return;
    // ⚠️ 只在画布确实处于项目态时推：关闭项目会先 releaseProject（画布已还原知识库工作态）
    //    再清空 project.value —— 若此时还推一次空实体集，会把刚还原的 121 个知识库节点清成 0。
    if (typeof a.source === 'function' && a.source() !== 'project') return;
    try { a.refreshEntities(list); } catch (err) { console.warn('[project] 同步画布失败:', err); }
  }, { flush: 'sync' });   // 🔴 必须同步：默认 'pre' 是异步的 → 面板刚建好的实体还没推给画布时，
                           //    一次画布保存就会以"还没有它"的画布状态覆盖项目（真实数据丢失路径）

  // 注册“画布 → 项目”入水口（geodata 的 saveGeodata/saveMapData/saveScenarios 会调它）
  setProjectSink({ syncFromCanvas });

  // 注册“把知识库内容导入当前项目”实现（canvasBridge 第四条注册口）：
  // App.vue / 面板 只发请求，不 import 本 store（App 有静态闸门守这条）
  setImportHandler(importFromVault);

  function api() {
    return (typeof window !== 'undefined' && window.sitianAPI) ? window.sitianAPI : null;
  }

  // 保存状态 → 状态栏文案（B5）。'idle' 表示无待显示信息。
  // 2026-10-17：文案改成分得清“已落盘 / 已交给项目 / 有改动待写入”三种 ——
  //   旧的 `已保存` 与 `已交给项目，待写入` 混用了同一个“保存”词，用户没法判断数据在不在磁盘上。
  const SAVE_STATE_TEXT = {
    saving: { kind: 'busy', text: '正在写入磁盘…' },
    saved: { kind: 'ok', text: '已保存到磁盘' },
    staged: { kind: 'warn', text: '已交给项目，待写入磁盘…' },
    error: { kind: 'err', text: '保存失败' },
  };

  /**
   * 更新保存状态。
   * 🔴 同时同步到**底部常驻状态栏**（B5，2026-09-24）：项目面板可能关着，
   *    用户在行星图里连着画几小时时完全看不出落盘失败。
   * ⚠️ `error` **不自动消失**（旧实现给 5s TTL，失败提示一闪而过等于没提示）——
   *    由下一次成功保存（'saved'/'idle'）来清。
   */
  function setSaveStatus(status, ttl = 0) {
    saveStatus.value = status;
    try {
      const s = SAVE_STATE_TEXT[status];
      const errText = String(lastError.value || '未知原因');
      setSaveState(s
        ? {
          ...s,
          // 🔴 失败原因必须**写进文字**，不能只放在 title（2026-10-09，暮雨实测：
          //    “保存失败就是保存失败，我没看到其他内容”）—— 底部状态栏只显示 4 个字，
          //    而浏览器原生 tooltip 要悬停 1 秒才出，等于没有。
          text: status === 'error'
            ? `保存失败：${errText.length > 60 ? errText.slice(0, 60) + '…' : errText}`
            : s.text,
          title: status === 'error'
            ? errText
            : (lastSavedAt.value ? `最后保存：${lastSavedAt.value}` : ''),
        }
        : null);
    } catch (e) { /* 非浏览器环境（Node 单测）忽略 */ }
    if (ttl > 0) {
      setTimeout(() => {
        if (saveStatus.value !== status) return;
        saveStatus.value = 'idle';
        // 🔴 必须**同步清全局 saveState**（2026-10-09）：旧实现只改 ref，而 `setSaveState`
        //    只在 setSaveStatus 里调 —— TTL 到期这条路径不经过它。结果底部状态栏**永远停在
        //    “已保存”**（陈旧绿标）：用户以为"刚存过"，其实早过了 3 秒，此后任何视图看到的
        //    都是一个与真实 saveStatus 不符的状态。
        try { setSaveState(null); } catch (e) { /* 非浏览器环境（Node 单测）忽略 */ }
      }, ttl);
    }
  }

  // ===== “有改动未落盘”与“最后落盘时间”→ 常驻状态栏（2026-10-17）=====
  // 🔴 为什么不能只靠 setSaveStatus：它只在**某次保存尝试**时被调用。用户改完最后一个字之后的
  //    800ms 窗口里、以及"改了但自动保存还没触发"的整段时间里，状态栏会停在**上一次的绿标**
  //    “已保存到磁盘”—— 而那批改动根本还没进磁盘（正是“保存诚实”要消掉的那种乐观）。
  //    `dirty` 是这件事唯一的真相，所以直接跟随它。
  watch(dirty, (d) => { try { setSavePending(!!d); } catch (e) { /* Node 单测环境忽略 */ } }, { immediate: true });
  watch(lastSavedAt, (t) => { try { setSavedAt(t || ''); } catch (e) { /* 同上 */ } }, { immediate: true });

  // 从主进程返回值装载项目（统一做“迁移 → 校验 → 装载”）
  function adopt(payload) {
    // 2026-12-21：payload.project 是 IPC 返回值 / 新建草稿的独占副本（调用方不再引用它），
    // 这里直接接管，跳过一次整份深拷（openProject 路径实测省 200–400ms）。migrateProject
    // 的默认仍是 clone=true，保护其它直接调用方。
    const migrated = migrateProject(payload.project, { clone: false });
    if (!migrated.ok) {
      return { success: false, error: (migrated.problems || []).join('；') || '项目文件无法识别' };
    }
    project.value = migrated.project;
    filePath.value = payload.filePath || '';
    if (payload.dir) projectDir.value = payload.dir;
    else if (payload.filePath) projectDir.value = String(payload.filePath).replace(/[\\/][^\\/]+$/, '');
    dirty.value = false;
    lastSavedAt.value = migrated.project.meta.updated || '';
    lastError.value = '';
    // 有项目 → 允许写（写进项目文件）
    setWriteMode('project', `已打开项目：${migrated.project.meta.name}`);
    // 🔴 P3（2026-09-25）：**接管项目时清空 undo 栈**。
    //    undo 命令的 undo/redo 闭包捕获的是“它当时操作的那个数据对象”（上一个项目 / 知识库态的
    //    `nodes.value`、`baseMaps.value`…）。不清栈就会出现“在新项目里按 Ctrl+Z，把上一个项目
    //    （或知识库工作态）的形状回滚进来”—— 而画布此刻画的是新项目的数据，用户看到的是一次
    //    无法解释的改动（文档 P3 记的正是这条）。
    //    ⚠️ 只放在这里，**不要**下沉到 geodata 的 `applyProjectToCanvas`：那个函数还被
    //    `seedFromPayload`（导入知识库内容）复用来“重新装载一次画布”，放在那里会把刚入栈的
    //    导入命令一起清掉 —— “导入 = 一条 undo”立刻失效（test_50 实测抓到）。
    clearHistory();
    // Phase 2.4 接线：画布切到项目文件（实体树/航道/地图/剧本），并保留关闭时的回退留底
    const adapter = getCanvasAdapter();
    if (adapter && typeof adapter.applyProject === 'function') {
      adapter.applyProject(project.value);
    }
    // 🔴 主进程的告警必须传出来（2026-09-24）：典型是“会话基线未能创建”——
    //    静默吞掉会让用户以为有回滚点。App.vue 不能 import 本 store（静态闸门），
    //    所以经全局事件转达（沿用 sitian:label-styles-changed 那套）。
    if (payload.baselineWarning) {
      try {
        window.dispatchEvent(new CustomEvent('sitian:project-warning', {
          detail: { message: payload.baselineWarning },
        }));
      } catch (e) { /* 非浏览器环境（Node 单测）忽略 */ }
    }
    return { success: true, problems: migrated.problems, steps: migrated.steps, baselineWarning: payload.baselineWarning || null };
  }

  /** 让画布重新装载当前项目（maps / 剧本 / 编辑器容器不在 watch(entities) 的同步范围内） */
  function applyProjectToCanvasNow() {
    const adapter = getCanvasAdapter();
    if (adapter && typeof adapter.applyProject === 'function') adapter.applyProject(project.value);
  }

  /**
   * 把知识库载荷**合并**进项目。
   * 与 seedFromPayload 的区别：seedFromPayload 是“以载荷为基底重建”（新建项目时用），
   * 本函数是“往已有项目里补/更新”—— 直接用 seedFromPayload 会把用户已经画好的内容清掉。
   *
   * 🔴 **读优先级（2026-11-08 改口径，取代 A-2/2026-09-27 的“机器属性一律以项目为准”）**：
   *    - 按 **`sourcePath`** 认亲：同一篇笔记 → 同一条实体（不是按名字，名字会撞/会改）；
   *    - 认亲成功 → **只更新机器字段**（`layer` / `layerLabel` / `parentId` / `placeType` /
   *      `tags` / `wikilinks` / `status`），其余一律保留项目里的版本；
   *    - 认亲失败（新笔记）→ 新增；
   *    - 项目里有、载荷里没有 → **不动**（笔记删了，项目里那条还在，这是刻意的：不替你删东西）。
   *
   * ⚠️ **保留的东西为什么不能一起刷**：
   *    - `name`：你在司天里改过的显示名，重导一次就被笔记名顶掉，等于把编辑成果吞了；
   *    - `coordinate`：画布上拖的位置是编辑成果，笔记里没有（坐标不写进 frontmatter，见核心原则 2）；
   *    - `uuid` / `createdAt` / `updatedAt`：身份与时间戳，跟着笔记走会让快照全变噪音。
   *
   * ⚠️ 仍**不是**“字段级先查新、缺失回落旧”—— 那会让旧值在新值缺失时静默顶替（A1/M1b 的坑）。
   *    这里是“整条笔记认亲成功才更新白名单里的字段”，缺失即缺失，不回落到项目值。
   *
   * ⚠️ “新笔记的首次进料”必须继续读字段 + 目录/后缀推断 —— 报告 ⑤“发现机制照旧”.
   *
   * @returns {{next: object, merged: object}}
   */
  const MACHINE_FIELDS = ['layer', 'layerLabel', 'parentId', 'placeType', 'tags', 'wikilinks', 'status'];

  function mergeVaultPayload(base, payload = {}) {
    const next = { ...base };

    const entities = { ...(base.entities || {}) };
    // sourcePath → 已有实体 id（认亲索引；空路径的实体不参与，它们不是从笔记来的）
    const byPath = new Map();
    for (const [id, e] of Object.entries(entities)) {
      const p = e && typeof e.sourcePath === 'string' ? e.sourcePath : '';
      if (p) byPath.set(p, id);
    }

    let addedEntities = 0;
    let updatedEntities = 0;
    const touched = new Set();
    for (const [id, e] of Object.entries(payload.entities || {})) {
      if (!e) continue;
      const incomingPath = typeof e.sourcePath === 'string' ? e.sourcePath : '';
      // ① 先按路径认亲（同一篇笔记，名字可能不同）
      let targetId = incomingPath ? byPath.get(incomingPath) : '';
      // ② 路径认不到，再看 id 是否已存在（老项目没有 sourcePath 时靠这条兜住）
      if (!targetId && entities[id]) targetId = id;
      if (targetId && entities[targetId]) {
        const cur = entities[targetId];
        let changed = false;
        const mergedEntity = { ...cur };
        for (const k of MACHINE_FIELDS) {
          if (e[k] === undefined) continue;
          const a = JSON.stringify(cur[k] === undefined ? null : cur[k]);
          const b = JSON.stringify(e[k]);
          if (a === b) continue;
          mergedEntity[k] = Array.isArray(e[k]) ? [...e[k]] : e[k];
          changed = true;
        }
        if (changed) {
          entities[targetId] = mergedEntity;
          updatedEntities += 1;
          touched.add(targetId);
        }
        continue;
      }
      entities[id] = e;
      addedEntities += 1;
      if (incomingPath) byPath.set(incomingPath, id);
    }

    // 父级可能指向还没进项目的 id：收口一次，别留悬空（读档时 validateProject 也会清，但那是下次打开的事）
    // ⚠️ 必须**换对象**而不是就地改 `e.parentId`：`entities` 只是 `base.entities` 的浅拷贝，
    //    就地改会把调用方（当前项目 / 纯函数用例的 before）一起改掉 —— 这条函数是纯函数。
    let reparented = 0;
    for (const [eid, e] of Object.entries(entities)) {
      if (e && e.parentId && !entities[e.parentId]) {
        entities[eid] = { ...e, parentId: null };
        reparented += 1;
      }
    }

    next.entities = entities;

    const lanes = [...(base.hyperlanes || [])];
    const seenLane = new Set(lanes.map(l => l && l.id));
    let addedLanes = 0;
    for (const l of (payload.hyperlanes || [])) {
      if (!l || seenLane.has(l.id)) continue;
      lanes.push(l); seenLane.add(l.id); addedLanes += 1;
    }
    next.hyperlanes = lanes;

    const maps = { ...(base.maps || {}) };
    const md = { ...(maps.mapData || {}) };
    let addedMaps = 0;
    for (const [k, v] of Object.entries((payload.maps && payload.maps.mapData) || {})) {
      if (md[k]) continue;                        // 项目里已有这张行星图 → 不动
      md[k] = v; addedMaps += 1;
    }
    maps.mapData = md;
    const ed = { ...(maps.editor || {}) };
    for (const [k, v] of Object.entries((payload.maps && payload.maps.editor) || {})) {
      if (ed[k] === undefined) ed[k] = v;
    }
    maps.editor = ed;
    next.maps = maps;

    const cur = base.scenarios || { version: 2, baseMaps: {}, scenarios: {} };
    const ps = payload.scenarios || {};
    const baseMaps = { ...(cur.baseMaps || {}) };
    let addedBaseMaps = 0;
    for (const [k, v] of Object.entries(ps.baseMaps || {})) {
      if (!baseMaps[k]) { baseMaps[k] = v; addedBaseMaps += 1; }
    }
    const scenarios = { ...(cur.scenarios || {}) };
    let addedScenarios = 0;
    for (const [k, v] of Object.entries(ps.scenarios || {})) {
      if (!scenarios[k]) { scenarios[k] = v; addedScenarios += 1; }
    }
    next.scenarios = { version: 2, baseMaps, scenarios };

    return { next, merged: { entities: addedEntities, updated: updatedEntities, reparented, hyperlanes: addedLanes, maps: addedMaps, baseMaps: addedBaseMaps, scenarios: addedScenarios } };
  }

  /**
   * “导入知识库内容”（2026-09-22，用户实测反馈）：
   * 用户新建了空项目后**没有任何入口**把知识库既有内容带进来 —— “新建并导入知识库内容”只覆盖新建那条路，
   * 而“重新提取”在项目态被正确拒绝（两套事实源混流）。本函数补上唯一的缺口：
   * 项目态下从打开项目时的知识库留底（`vaultSnapshot`，经适配器 `exportVaultPayload`）取数，
   * **新增 + 按 sourcePath 更新机器字段**（见 `mergeVaultPayload` 的读优先级），一条 undo，导入后立刻把项目重新装载到画布。
   */
  async function importFromVault({ includeMaps = true } = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const adapter = getCanvasAdapter();
    if (!adapter || typeof adapter.exportVaultPayload !== 'function') {
      return { success: false, error: '画布桥未就绪，无法读取知识库内容' };
    }
    let payload = null;
    try {
      payload = await adapter.exportVaultPayload({ includeMaps });
    } catch (err) {
      return { success: false, error: `读取知识库内容失败：${(err && err.message) || err}` };
    }
    if (!payload) {
      return { success: false, error: '取不到知识库内容（打开项目时知识库里没有数据）：请先关闭项目、确认知识库能正常显示，再重开项目' };
    }
    const { next, merged } = mergeVaultPayload(project.value, payload);
    // 2026-11-08：更新也算“有活要干” —— 只改了笔记里的上层、没有新笔记时，不能报 nothingNew。
    const total = merged.entities + (merged.updated || 0) + merged.hyperlanes + merged.maps;
    if (total === 0) return { success: true, merged, nothingNew: true };

    const before = project.value;
    const parts = [];
    if (merged.entities) parts.push(`新增 ${merged.entities}`);
    if (merged.updated) parts.push(`更新 ${merged.updated}`);
    execute({
      type: 'project-import-from-vault',
      label: `导入知识库内容（${parts.join(' / ') || '无变化'} 个词条）`,
      category: 'property',
      undo: () => { project.value = before; dirty.value = true; applyProjectToCanvasNow(); scheduleAutoSave(); },
      redo: () => { project.value = next; dirty.value = true; applyProjectToCanvasNow(); scheduleAutoSave(); },
    });
    return { success: true, merged };
  }

  /**
   * 检测“笔记改名 / 移动”造成的断线（R15 / A-0，2026-09-27）。**只读，不改任何数据。**
   *
   * 为什么项目态必须主动检测：项目打开后，知识库的 add/unlink 事件在渲染层被整条拦掉
   * （防两套事实源混流，见 geodata 的 `handleNodeUpdated`）→ 用户在 Obsidian 里改名，
   * 司天既不知道、也不提示；下次“导入知识库内容”就把新名当新实体补进来、旧实体成孤儿。
   * 这条检测把那个洞显式化：**断线清单 + 可解释的候选**（理由由 utils/vaultRelink.js 给出）。
   *
   * @returns {Promise<{success:boolean, checked?:number, dangling?:Array, unclaimed?:Array,
   *                    suggestions?:Object, clean?:boolean, error?:string}>}
   */
  async function scanBrokenLinks() {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const adapter = getCanvasAdapter();
    if (!adapter || typeof adapter.listVaultNotes !== 'function') {
      return { success: false, error: '画布桥未就绪，读不到知识库笔记清单' };
    }
    const res = await adapter.listVaultNotes();
    if (!res || !res.success) {
      return { success: false, error: (res && res.error) || '读取知识库笔记清单失败' };
    }
    const result = detectBrokenLinks({
      entities: Object.values(project.value.entities || {}),
      notes: res.notes || [],
    });
    return { success: true, vault: res.vault || '', ...result };
  }

  /**
   * 重连：把断线实体的**来源笔记**改指到新路径（R15 / A-0）。**id 保持不变。**
   *
   * 🔴 为什么 id 必须不变：坐标 `coordinate`、`mapData[planetId]`、`areaZones[regionId]`、
   *    `interiorData[buildingId]` …这些编辑成果**全部按 id 索引**。改 id 就得走 `changeNodeId`
   *    做级联迁移（9 个容器 + 4 个字典键，任一处漏登记就是幽灵引用）；而重连的语义本来就是
   *    “同一个地点，换了篇笔记在写它”—— **身份没变**，所以只改来源、不动身份，编辑成果天然全保留。
   *
   * 与 `renameEntity` 的区别：那个改的是司天里**显示的名字**，这个改的是**认亲依据**。
   * 与本函数配套的另一半是“加回来”：被改名的旧路径若还留着笔记，它只会出现在“无主”清单里，
   * 由用户决定是重连回去还是当新笔记导入 —— 机器不替人做这个决定。
   */
  function relinkEntity(id, { sourcePath = '', name = '' } = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const before = entities.value[id];
    if (!before) return { success: false, error: `实体“${id}”不存在` };
    const nextPath = normalizeRelPath(sourcePath);
    if (!nextPath) return { success: false, error: '缺少目标笔记路径' };
    if (normalizeRelPath(before.sourcePath) === nextPath) {
      return { success: false, error: '这篇笔记就是它当前的来源，无需重连' };
    }
    // 目标已被别的实体占用 → 拒绝（保持一对一；否则两个实体指向同一篇笔记，下次导入必然又乱）
    const holder = Object.values(entities.value).find(
      (e) => e.id !== id && normalizeRelPath(e.sourcePath) === nextPath,
    );
    if (holder) {
      return { success: false, error: `该笔记已经连到“${holder.name}”`, conflictId: holder.id };
    }
    const nextName = String(name || '').trim() || baseNameOf(nextPath) || before.name;
    const from = { ...before };
    // ⚠️ `id: before.id` 是**刻意显式写出来**的（虽然 `...before` 已含 id）：
    //    重连最容易被误改成"顺手把 id 也换成新名字派生的 id"，而那样做就要级联迁移全部编辑成果。
    //    test_75 的 f0 守卫据此断言“重连不改 id”。
    const to = { ...before, id: before.id, sourcePath: nextPath, name: nextName, origin: 'obsidian', updatedAt: new Date().toISOString() };
    // ⚠️ 只改 `project.value.entities` —— 画布同步由本 store 的 `watch(entities)` 统一推送
    //    （既有的 sync flush 通道）。这里**不要**调 `applyProjectToCanvasNow()`：
    //    那会整体重装画布并 `backToWorld()`，把正在行星图上干活的用户踢回世界选择页。
    const write = (fields) => {
      project.value = { ...project.value, entities: { ...project.value.entities, [id]: fields } };
      dirty.value = true;
      scheduleAutoSave();
    };
    execute({
      type: 'relink-note',
      label: `重连笔记“${nextName}”`,
      category: 'property',
      undo: () => write(from),
      redo: () => write(to),
    });
    return { success: true, id, name: nextName, from: from.sourcePath, to: nextPath };
  }

  /**
   * 画布 → 项目：把 geodata 导出的载荷并进项目态（**不直接落盘**，交给 scheduleAutoSave）。
   * 由 geodata 的 saveGeodata/saveMapData/saveScenarios 在 project 模式下调用。
   */
  function syncFromCanvas(payload = {}, reason = '') {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    project.value = mergeCanvasPayload(project.value, payload);
    dirty.value = true;
    scheduleAutoSave();
    return { success: true, reason, entities: Object.keys(payload.entities || {}).length };
  }

  /** 把画布载荷并进项目对象（纯函数式合并：返回新对象，保持响应式替换语义） */
  function mergeCanvasPayload(project, payload = {}) {
    if (!payload || (!payload.entities && !payload.hyperlanes && !payload.maps && !payload.scenarios
      && !payload.planetClasses)) return project;
    // 🔴 2026-10-24（1-b）：**先 toRaw 再展开**。
    //    `{ ...project.value }` 走的是 Vue 代理的 get 陷阱 → 取回来的每个值又是**代理**，
    //    于是这份合并结果里种满了代理：落盘时 `toIpcPlain` 逐属性读一遍 3.6MB = 237ms，
    //    `pushSnapshot` 的 `deepClone` 又因为代理让 `structuredClone` 抛错、退化成 JSON 往返 = 129ms。
    //    改成先取原始对象：合并结果里全是原始值，落盘/快照重新量到 60ms / 29ms（同机同数据）。
    //    ⚠️ 这不改变语义：`project.value` 仍是**新对象**（响应式替换照旧触发），
    //       只是它的内部值不再是"代理套代理"。
    const raw = toRaw(project) || project;
    const next = { ...raw };
    // 🔴 实体表**不能直接替换**（2026-10-11）：画布导出的实体带的是"导出时刻"的时间戳，
    //    整体替换 = 每次保存把 120 个实体的 createdAt/updatedAt 全改一遍（实测每次 240 条 diff）。
    //    `preserveEntityTimestamps` 只在内容真的变了时才接受新时间戳。
    if (payload.entities) next.entities = preserveEntityTimestamps(raw.entities, payload.entities);
    if (payload.hyperlanes) next.hyperlanes = payload.hyperlanes;
    // 项目级自定义行星类别（2026-11-25 第六轮）：整表替换（定义表很小，且写口一律换引用）
    if (payload.planetClasses) next.planetClasses = payload.planetClasses;
    if (payload.maps) next.maps = { ...(toRaw(raw.maps) || {}), ...payload.maps };   // mapData + editor 逐键合并
    if (payload.scenarios) next.scenarios = payload.scenarios;
    return next;
  }

  // ===== 项目级 CRUD =====
  async function createProject({ name = '未命名项目', dir = '' } = {}) {
    const a = api();
    if (!a || !a.projectCreate) return { success: false, error: API_MISSING };
    const draft = createEmptyProject({ name });
    // 🔴 2026-10-24（1-b）：过**唯一的下真源口**再进 IPC。
    //    画布载荷自 1-b 起是"原始对象直传"（不再在 `buildProjectPayload` 里 JSON 往返），
    //    所以这一步既要保证没有 Vue 代理跨进程（V8 遇到代理必抛 "An object could not be cloned."，
    //    2026-10-06 T2 那次的根因），也要让 TypedArray 按 `jsonSafeReplacer` 变成普通数组
    //    —— 主进程写盘是 `JSON.stringify(project)`，TypedArray 会变成 `{"0":..}`（丢 length）。
    const res = await a.projectCreate({ name, dir, project: toIpcPlain(draft) });
    if (!res || !res.success) return { success: false, error: (res && res.error) || '创建项目失败' };
    // 主进程会回显项目正文；旧版/第三方主进程不回显时用本地 draft 兜底（否则新建必然失败）
    return adopt(res.project ? res : { ...res, project: draft });
  }

  /**
   * 以当前知识库工作态为基底新建项目（“从知识库导入”）—— 终态下把既有内容带进项目文件的唯一路径。
   *
   * 🔴 顺序不能反：载荷必须在 `createProject` **之前**取。`adopt()` 会立刻
   * `adapter.applyProject()` 把画布换成空项目，之后画布上就导不出知识库内容了。
   * 顺带先跑 `prepareExport()` 补齐懒加载的行星地图（否则导出的 maps 是空的）。
   */
  async function createProjectFromVault({ name = '未命名项目', dir = '' } = {}) {
    const adapter = getCanvasAdapter();
    if (!adapter || adapter.source() !== 'vault' || typeof adapter.exportCanvas !== 'function') {
      return { success: false, error: '当前画布不是知识库状态（已打开项目？）——先关闭项目再导入' };
    }
    if (typeof adapter.prepareExport === 'function') {
      try {
        await adapter.prepareExport();
      } catch (err) {
        console.warn('[project] 导入前预加载行星地图失败（继续，maps 可能不全）:', err);
      }
    }
    const payload = adapter.exportCanvas();
    const created = await createProject({ name, dir });
    if (!created.success) return created;
    const seeded = seedFromPayload(payload);
    if (!seeded.success) return { ...created, success: false, error: seeded.error };
    return { ...created, seeded: seeded.counts };
  }

  /** 把一个画布载荷并进当前项目（实体树 / 航道 / 地图 / 编辑器容器 / 剧本），一条 undo。不落盘。 */
  function seedFromPayload(payload = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const before = project.value;
    const base = {
      ...project.value,
      entities: {},
      hyperlanes: [],
      maps: {},
      scenarios: { version: 2, baseMaps: {}, scenarios: {} },
    };
    const after = mergeCanvasPayload(base, payload);
    execute({
      type: 'project-import-from-vault',
      label: '从知识库导入',
      category: 'property',
      undo: () => { project.value = before; dirty.value = true; scheduleAutoSave(); },
      redo: () => { project.value = after; dirty.value = true; scheduleAutoSave(); },
    });
    // 地图 / 剧本 / 编辑器容器不在 watch(entities) 的同步范围内 → 显式让画布重新装载一次
    const adapter = getCanvasAdapter();
    if (adapter && typeof adapter.applyProject === 'function') adapter.applyProject(project.value);
    return {
      success: true,
      counts: {
        entities: Object.keys((after && after.entities) || {}).length,
        hyperlanes: ((after && after.hyperlanes) || []).length,
        maps: Object.keys(((after && after.maps) || {}).mapData || {}).length,
      },
    };
  }

  /**
   * 启动时恢复上次打开的项目（B4，2026-09-24）。
   *
   * 背景：每次启动都从“无项目 = 只读”开始，老用户每天第一件事都是去项目面板开项目。
   * ⚠️ 这里**只负责尝试**：没有记录 / 文件已被删除或移动 / 解析失败，一律返回失败，
   *    由调用方静默回落到只读 —— **绝不阻塞启动**（启动期报错是最糟的用户体验）。
   */
  async function restoreLastProject() {
    const a = api();
    if (!a || !a.projectGetLastPath) return { success: false, reason: 'no-api' };
    let p = '';
    try {
      const r = await a.projectGetLastPath();
      p = (r && r.success && r.path) || '';
      if (!p) return { success: false, reason: (r && r.missing) ? 'missing' : 'none' };
    } catch (e) {
      return { success: false, reason: 'ipc-failed' };
    }
    const res = await openProject(p);
    if (res && res.success) return { success: true, path: p };
    return { success: false, reason: (res && res.error) || 'open-failed', path: p };
  }

  /**
   * 让浏览器**真的画一帧**再继续。
   *
   * 为什么需要：加载遮罩的意义是“重活之前先看见它”。可是 Vue 的 DOM 更新是异步的
   * （微任务），如果紧接着同步跑 `adopt()`（解析 20MB 项目 + 建索引）和首帧栅格化，
   * 那一帧永远画不出来 —— 用户看到的还是白屏，只是现在多了一个“理论上存在”的遮罩。
   * 两帧 rAF 的含义：第一帧把遮罩刷到屏幕上，第二帧确认它已经在合成器里。
   * Node 单测里没有 rAF → 直接 resolve，逻辑完全不变。
   */
  function nextPaint(fallbackMs = 250) {
    return new Promise((resolve) => {
      if (typeof requestAnimationFrame !== 'function') { resolve(); return; }
      let done = false;
      const finish = () => { if (done) return; done = true; resolve(); };
      requestAnimationFrame(() => requestAnimationFrame(finish));
      // 2026-12-18（窗口被遮住/最小化时 restoreLastProject 永不返回 —— 本会话实测）：
      //   窗口被遮挡时 Chromium 停发 rAF，而 openProject 在两次 nextPaint 上 await 到永久。
      //   兜底定时器让加载在 rAF 不触发时也能继续（可见时 rAF 仍在 16~32ms 先到，行为不变）。
      setTimeout(finish, fallbackMs);
    });
  }

  function beginOpen(text) {
    openProgress.value = { active: true, text: String(text || '正在打开项目…'), startedAt: Date.now() };
  }
  function stepOpen(text) {
    if (!openProgress.value.active) return;
    openProgress.value = { active: true, text: String(text || ''), startedAt: openProgress.value.startedAt };
  }
  function endOpen() {
    openProgress.value = { active: false, text: '', startedAt: 0 };
  }

  /**
   * 把 `project-open` 的 IPC 返回值还原成 adopt() 认识的形态（2026-12-21，卡：openProject 主线程长任务）。
   *
   * 主进程现在把底图高度图通道归一成 typed array 后**单独**放在 `heightmapChannels`（按二进制传），
   * 项目本体在 `projectText`（字符串只拷字节，不再把 30 万格的对象形通道经 structured clone 灌进
   * 渲染进程主线程 —— 实测原来卡 1.4s）。这里 JSON.parse 一次项目文本，再把通道原样挂回。
   * 旧形态（`res.project` 对象，例如 headless mock / 第三方主进程）原样返回。
   */
  function materializeOpenResult(res) {
    if (!res || typeof res.projectText !== 'string') return res;
    const project = JSON.parse(res.projectText);
    const channels = Array.isArray(res.heightmapChannels) ? res.heightmapChannels : [];
    if (channels.length) attachProjectHeightmapChannels(project, channels);
    const { projectText: _text, heightmapChannels: _channels, ...meta } = res;
    return { ...meta, project };
  }

  async function openProject(path = '') {
    const a = api();
    if (!a || !a.projectOpen) return { success: false, error: API_MISSING };
    beginOpen('正在打开项目文件…');
    await nextPaint();                     // 先把遮罩画出来，再开始重活（否则它会跟重活一起被冻在队列里）
    try {
      const res = await a.projectOpen(path);
      if (!res) return { success: false, error: '打开项目失败' };
      if (res.canceled) return { success: false, canceled: true };
      if (!res.success) return { success: false, error: res.error || '打开项目失败' };
      stepOpen('正在载入地图与剧本…');
      await nextPaint();
      const out = adopt(materializeOpenResult(res));
      // 地图的第一帧很贵（大图实测几秒），所以这一句要**在**重绘之前出现，
      // 而不是等重绘完了再说“正在绘制” —— 那时用户已经卡完了。
      stepOpen('正在绘制地图…（图越大越久，请稍候）');
      await nextPaint();
      return out;
    } finally {
      endOpen();
    }
  }

  /**
   * 打开安装包自带的示例项目（2026-11-05，发布门槛②）。
   *
   * 两件事：主进程把 `sample/示例世界.sitian` **复制到文档目录**（asar 只读，就地打开
   * 会变成“保存不了”），然后走同一条 `openProject`。
   *
   * 🔴 为什么放在 store 里而不是面板里各写一遍：
   *   ① `test_48` 的静态约定是“面板不许直接调 sitianAPI，一律经 projectStore”——
   *      两个入口（世界选择页 / 项目面板）各自调 IPC 就是 2 份实现，当场被判红（2026-11-05 真踩）；
   *   ② 同一能力只许一份实现（本仓红线）—— 复制+打开的顺序与报错口径只该写一次。
   */
  async function openSampleProject() {
    const a = api();
    if (!a || !a.sampleProjectOpen) return { success: false, error: API_MISSING };
    let r = null;
    try {
      r = await a.sampleProjectOpen();
    } catch (e) {
      return { success: false, error: (e && e.message) || String(e) };
    }
    if (!r || !r.ok) return { success: false, error: (r && r.error) || '示例项目不可用' };
    const res = await openProject(r.path);
    return { ...(res || { success: false, error: '打开项目失败' }), path: r.path };
  }

  /**
   * 保存失败必须**看得见**（2026-10-06，T2 真机定位）。
   *
   * 旧实现只写 `lastError` + 状态栏 —— 但 `StatusBar.vue` 的根节点是 `v-if="state.visible"`，
   * **世界选择页（没有画布）里那条"保存失败"根本不在 DOM 中**。于是“导入过 → 看着有内容 →
   * 重开是空的”这套观感里，用户从头到尾**看不到任何报错**。
   * 这里复用 App.vue 已监听的全局告警通道（`sitian:project-warning`，与“会话基线未能创建”同路），
   * 任何视图下都能提示。同时落一条 `console.error`：真机演练/诊断脚本的日志里能直接抓到。
   */
  function reportSaveFailure(message) {
    const text = String(message || '未知原因');
    try { console.error('[project] 保存失败:', text); } catch (e) { /* 非浏览器环境忽略 */ }
    try {
      window.dispatchEvent(new CustomEvent('sitian:project-warning', {
        detail: { message: `项目保存失败：${text} —— 改动仍在内存里，未写入磁盘；请先解决再关闭窗口` },
      }));
    } catch (e) { /* 非浏览器环境（Node 单测）忽略 */ }
  }

  // ── 保存流水线（2026-11-05，卡“撤销连按被保存链拖住”）──────────────────────
  // `saveChain`：同一时刻只允许一条保存流水线在跑（连按撤销时以前会叠成两三份同时在跑）。
  let saveChain = Promise.resolve();
  // ── 失败重试（2026-12-01，drill_cells_electron e6「undo 后磁盘没回」）────────
  // 现场：保存链把 tmp 文件 rename 到项目文件那一秒，恰好有外部读者（演练轮询 / 杀软 / 网盘同步）
  // 拿着目标文件 → Windows 返回 `EPERM: operation not permitted, rename ...`。
  // 旧行为：`catch` 只报错、**不重排保存** —— 磁盘停在旧值，直到用户下一次编辑才再试；
  // 用户看到的就是“我按了 Ctrl+Z，内存回退了，可重开还是新数据”。
  // 现在：只对**瞬时**错误（锁/占用/克隆）有限次退避重试；成功或新编辑会重置计数。
  const SAVE_RETRY_DELAY_MS = 1000;
  const SAVE_RETRY_MAX = 5;
  let saveRetryTimer = null;
  let saveRetryCount = 0;
  function isTransientSaveError(msg) {
    return /EPERM|EBUSY|EACCES|ENOTEMPTY|operation not permitted|resource busy|could not be cloned|timed out|timeout/i
      .test(String(msg || ''));
  }
  function scheduleSaveRetry() {
    if (saveRetryTimer || saveRetryCount >= SAVE_RETRY_MAX) return;
    saveRetryCount += 1;
    const delay = SAVE_RETRY_DELAY_MS * saveRetryCount;   // 1s / 2s / 3s / 4s / 5s，退避
    saveRetryTimer = setTimeout(() => {
      saveRetryTimer = null;
      if (project.value && dirty.value) saveProject({ label: '自动重试' });
    }, delay);
  }
  function clearSaveRetry() {
    if (saveRetryTimer) { clearTimeout(saveRetryTimer); saveRetryTimer = null; }
    saveRetryCount = 0;
  }
  /** 单调时钟（性能口径一律用它，不用 Date.now —— 后者会被系统校时扰动） */
  function nowMs() {
    try {
      if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
        return performance.now();
      }
    } catch (e) { /* 忽略 */ }
    return Date.now();
  }
  /**
   * 保存读数留痕（真机演练 `drill_undo_latency.py` / `diag_t2_save.py` 直接读它）：
   * 每段耗时一眼看到，下次再"连按卡住"就能指到是哪一段，而不是只知道"这一段里有个长任务"。
   * 只在浏览器环境挂；Node 单测下静默跳过。
   */
  function recordSaveRun(entry) {
    try {
      if (typeof window === 'undefined' || !window) return;
      const log = window.__SITIAN_SAVE_LOG__ || (window.__SITIAN_SAVE_LOG__ = []);
      log.unshift({ at: new Date().toISOString(), ...entry });
      if (log.length > 80) log.length = 80;
    } catch (e) { /* 非浏览器 / 冻结环境忽略 */ }
  }

  /** 保存项目（普通项目先追加一份快照；超大项目按 D-681 不追加；主进程另存整文件备份） */
  async function saveProject({ label = '', keep } = {}) {
    // 🔴 2026-11-05（卡“撤销连按被保存链拖住”）：**串行化**，同一时刻只允许一条保存流水线。
    //    以前没有这道闸：连按 Ctrl+Z 时（剧本层 300ms + 项目层 800ms 两层防抖交错）
    //    会出现两份保存同时在跑 —— 一份在 `await IPC`、另一份已经开始快照/序列化，
    //    主线程上的同步段就首尾相接。真机 3 秒窗口里一帧都没有，就是这么来的。
    const run = () => saveProjectNow({ label, keep });
    const p = saveChain.then(run, run);
    saveChain = p.then(() => {}, () => {});
    return p;
  }

  async function saveProjectNow({ label = '', keep } = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const a = api();
    if (!a || !a.projectSave) {
      // ⚠️ 旧实现这里**直接 return**（既不设 error 状态、也不提示）—— 属于静默失败，一并补上回音
      lastError.value = API_MISSING;
      setSaveStatus('error');
      reportSaveFailure(lastError.value);
      return { success: false, error: API_MISSING };
    }
    const slowProject = projectTooLargeForAutoSave(project.value);
    // 状态栏的保存提示用这条：大项目 pending/busy 时要说清楚“自动保存约每 5 分钟”，
    // 不能还沿用普通项目“约 1 秒内”的承诺（utils/saveStatusText.js）。
    setAutoSaveInterval(slowProject ? AUTO_SAVE_HUGE_INTERVAL_MS : 0);
    setSaveStatus('saving');
    // 分段计时（真机演练把这份读数打进 result.json：快了/慢了都能指到是哪一段）
    const stages = {};
    let markAt = nowMs();
    const lap = (name) => { const t = nowMs(); stages[name] = +(t - markAt).toFixed(1); markAt = t; };
    const startedAt = markAt;
    let bytes = 0;
    let snapshotSkipped = false;
    // 🔴 看门狗（2026-11-05）：保存链改成"分块 + 让出一拍"之后，任何一环**挂住**都会表现成
    //    `saveStatus = 'saving'` 永远不动、`dirty` 一直为 true，而用户看不到任何报错 ——
    //    这正是第一版（让出一拍没返回）的形状：页面里 `saveProject()` 永不 resolve，改的东西
    //    一个字节都没落盘，却没有任何提示。这里兜住这一类：超时就把失败**说出来**。
    //    不取消流水线（它可能只是慢）：真跑完了会照旧把状态写成 `saved`。
    // 2026-12-26（8000 省）：整份 115MB 的项目保存本身要 15~24s，20s 看门狗会先报假失败；
    //    大项目把看门狗放宽到 120s（自动保存已降为 5 分钟一次，见 scheduleAutoSave）。
    const watchdogSec = slowProject ? 120 : SAVE_WATCHDOG_SEC;
    let watchdogFired = false;
    const watchdog = setTimeout(() => {
      watchdogFired = true;
      const why = `保存超过 ${watchdogSec} 秒未完成（内部卡住）`;
      lastError.value = why;
      setSaveStatus('error');
      reportSaveFailure(why);
      recordSaveRun({ label, stages, ok: false, error: why, total: +(nowMs() - startedAt).toFixed(1) });
    }, watchdogSec * 1000);
    try {
      // Phase 2.4：落盘前把画布当前状态并进项目（画布是用户看到的真相，项目文件必须与之一致）
      const adapter = getCanvasAdapter();
      const merged = (adapter && typeof adapter.exportCanvas === 'function')
        ? mergeCanvasPayload(project.value, adapter.exportCanvas())
        : project.value;
      // 🔴 竞态守卫的“保存开始时”引用必须**紧跟 merged 捕获**（2026-12-01，cells undo 偶发不落盘）：
      //    旧写法把 `snapshotOf` 记在 `snapshotStateChunked` 的 await **之后** —— 若 await 期间
      //    undo / syncFromCanvas 把 `project.value` 换成“已回退”的新对象，守卫拿到的却是**新引用**，
      //    会误判“保存期间没人改过”，保存完成时又把 `merged`（旧状态）写回内存+磁盘：
      //    表象就是「undo 后内存已回、磁盘还是生成后的值」，60s 轮询也等不到。
      //    提前到第一个 await 之前捕获，任何 await 期间的项目替换都会走 superseded 分支重排保存。
      const snapshotOf = project.value;
      // 2026-12-31：还要记下“画布待同步改动序号”。undo/redo 这类写口只调度防抖（800ms 后才
      // syncCanvasToProject），保存 await 的这几十~几百毫秒里画布变了、project.value 却还是同一个
      // 引用 —— 光比 snapshotOf 抓不到，保存完成会把旧 merged 写回去（test_190 d2 的实测形状：
      // undo 立即生效，100ms 内被在途自动保存用“重生成后”的实体表刷回）。序号变了同样走 superseded。
      const canvasSeqOf = typeof adapter.canvasChangeSeq === 'function' ? adapter.canvasChangeSeq : null;
      const canvasSeq0 = canvasSeqOf ? canvasSeqOf() : null;
      // 2026-12-01 诊断（test_58「改名被保存写回旧值」）：保存载荷与内存项目对同一 id 的
      // 显示名不一致时记一笔。正常情况下 `watch(entities)`（flush:'sync'）已把项目侧改名推给
      // 画布，`exportCanvas()` 不会给出旧名；若这里命中，说明画布导出落后于项目，
      // 而后面的 `project.value = withSnapshot` 会把旧名写回内存/磁盘。
      try {
        if (typeof window !== 'undefined') {
          for (const [eid, me] of Object.entries((merged && merged.entities) || {})) {
            const cur = project.value && project.value.entities ? project.value.entities[eid] : null;
            if (me && cur && me.name !== cur.name) {
              const log = window.__SITIAN_SAVE_LOG__ || (window.__SITIAN_SAVE_LOG__ = []);
              log.unshift({
                at: new Date().toISOString(), ev: 'save-merge-name-mismatch',
                id: eid, mergedName: me.name, projectName: cur.name, label: label || '',
              });
              if (log.length > 80) log.length = 80;
              break;   // 一条就够：同一时刻两边名字不一致即已构成“会写回旧值”的条件
            }
          }
          // 2026-12-01 诊断（cells undo 偶发不落盘）：保存载荷与内存项目的**剧本体积**不一致时记一笔。
          // 若 merged 的 baseMaps.terrain 还是生成后的 300、project 已是 72，说明画布导出落后于项目；
          // 这种保存一旦通过 superseded 守卫，就会把 300 写回内存/磁盘（e6 失败的确切形状）。
          const sizesOf = (o) => {
            const out = {};
            const bm = o && o.baseMaps;
            if (bm) {
              for (const k of Object.keys(bm).slice(0, 3)) {
                out['bm:' + k] = ((bm[k] && bm[k].terrain) || []).length;
              }
            }
            const sc = o && o.scenarios;
            if (sc) {
              for (const k of Object.keys(sc).slice(0, 3)) {
                out['sc:' + k] = ((sc[k] && sc[k].polities) || []).length;
              }
            }
            return out;
          };
          const ms = sizesOf(merged);
          const ps = sizesOf(project.value);
          if (JSON.stringify(ms) !== JSON.stringify(ps)) {
            const log = window.__SITIAN_SAVE_LOG__ || (window.__SITIAN_SAVE_LOG__ = []);
            log.unshift({ at: new Date().toISOString(), ev: 'save-merge-state-mismatch', merged: ms, project: ps, label: label || '' });
            if (log.length > 80) log.length = 80;
          }
        }
      } catch (e) { /* 诊断本身不许影响保存 */ }
      lap('exportCanvas');
      // 快照状态改成**分块深拷**（键与键之间让出一拍）：以前是同步 55ms 一整段。
      // 2026-12-26（8000 省，决策 D-681）：超大项目的保存**不再追加项目快照**（手动保存也一样）。
      // 自有快照会把 scenarios.baseMaps 的完整几何再写进 .sitian（实测约 +100MB），而整份
      // 115MB 的项目文件本身就已经很大；回滚交给 .backups 的整文件备份。普通项目不动。
      let withSnapshot;
      if (projectTooLargeForAutoSave(merged)) {
        snapshotSkipped = true;
        withSnapshot = merged;
        lap('snapshotState');
        lap('pushSnapshot');
      } else {
        const state = await snapshotStateChunked(merged, SNAPSHOT_DIFF_KEYS);
        lap('snapshotState');
        withSnapshot = pushSnapshotWithState(merged, state, { label, keep });
        lap('pushSnapshot');
      }
      // 🔴 竞态守卫（2026-09-24）：`await` 期间用户可能继续编辑 —— `syncFromCanvas` 会把
      //    `project.value` 换成**新对象**并置 `dirty = true`。若返回后无条件回写 `withSnapshot`
      //    并清 dirty，那批新编辑会被旧快照覆盖、且此后 `scheduleAutoSave` 看到 dirty=false 不再保存
      //    = 静默丢数据（画布突然回退到保存前）。所以先记下“落盘时的项目引用”（已提前到 merged
      //    捕获之后，见上），返回后只在**未被改动**时才确认；已改动则保留新态、维持 dirty 并重排保存。
      // 🔴 IPC 边界（2026-10-06 真机定位，T2）：**不能直接传 `project.value`**。
      //    `project.value` 是 Vue 的深响应式代理，`ipcRenderer.invoke` 用 V8 ValueSerializer，
      //    **遇 Proxy 一律抛 "An object could not be cloned."** → 每一次保存都失败（连空项目也存不下），
      //    于是 `.sitian` 文件永远停在新建时的空壳，用户重开当然是空的。
      //    同一坑在 `saveGeodata`/`saveMapData`/`saveScenarios` 早已处理，**只有这条路漏了**。
      // 🔴 2026-10-24（收落盘 380ms）：**传字符串**而不是对象。
      //    旧写法 `project: toIpcPlain(withSnapshot)` = 渲染侧 stringify+parse 一次、V8 把 3.6MB 对象图
      //    克隆一遍、主进程再 stringify 一遍写盘 —— 三份开销。现在只 old 一份序列化：
      //    `toIpcJson` 出文本 → 主进程直接写（见 projectHandler 的 atomicWriteText）。
      //    ⚠️ 两种形态必须**逐字节同形**：都过 `unwrapRaw` + `jsonSafeReplacer`（同一份实现）。
      // 2026-11-05：改成**分块序列化**（同一份文本，逐字节与 `toIpcJson` 相同；块之间让出一拍）。
      // 2026-11-08：序列化前剥掉实体上的空值（`sourcePath:''` / `parentId:null` / `tags:[]` /
      //   空坐标）—— 只改磁盘形态：`withSnapshot` 本身不动，内存里仍是完整形状；
      //   载入时 `validateProject` 会把默认值补回来，读侧一行不用改。
      const projectJson = await toIpcJsonChunked(stripEmptyEntityValues(withSnapshot));
      lap('serialize');
      const res = await a.projectSave({ filePath: filePath.value, projectJson });
      lap('ipc');
      if (!res || !res.success) throw new Error((res && res.error) || '写入失败');
      bytes = projectJson.length;
      lastSavedAt.value = new Date().toISOString();
      recordSaveRun({ label, stages, bytes, ok: true, total: +(nowMs() - startedAt).toFixed(1), snapshotSkipped });
      const canvasMoved = !!(canvasSeqOf && canvasSeqOf() !== canvasSeq0);
      if (project.value !== snapshotOf || canvasMoved) {
        // 保存期间有新编辑：以内存为准，稍后再落一次盘（本次写入的内容已成为历史）
        dirty.value = true;
        setSaveStatus('saving');
        scheduleAutoSave();
        return { success: true, bytes: res.bytes, backupPath: res.backupPath, superseded: true };
      }
      project.value = withSnapshot;
      dirty.value = false;
      clearSaveRetry();          // 成功落盘 → 之前的失败重试计数归零
      setSaveStatus('saved', 3000);
      return { success: true, bytes: res.bytes, backupPath: res.backupPath };
    } catch (err) {
      lastError.value = err.message || String(err);
      setSaveStatus('error');   // B5：失败态不自动消失，由下次成功保存来清
      reportSaveFailure(lastError.value);
      recordSaveRun({ label, stages, bytes, ok: false, error: lastError.value, total: +(nowMs() - startedAt).toFixed(1) });
      // 2026-12-01：瞬时错误（文件被占用 / 杀软 / 网盘同步 / 克隆失败）→ 退避重试。
      // 不重试的话磁盘会一直停在旧值（用户看到“撤销了但没落盘”），直到下一次编辑。
      if (dirty.value && isTransientSaveError(lastError.value)) scheduleSaveRetry();
      return { success: false, error: lastError.value };
    } finally {
      clearTimeout(watchdog);
      if (watchdogFired) {
        try { console.warn('[project] 保存看门狗触发过（上次读数见 __SITIAN_SAVE_LOG__）'); } catch (e) { /* 忽略 */ }
      }
    }
  }

  let autoSaveTimer = null;
  let autoSaveTimerSlow = false;
  // 手势闸门（第十九修·一）：这条链是那 519ms 的主因（buildProjectPayload 187ms + 快照 diff
  // + toIpcPlain + IPC 克隆）。人在拖的时候一律顺延，抬手后立刻补 —— 见 utils/interactionGate.js
  const autoSaveDeferrer = createSaveDeferrer();
  function runProjectAutoSave() {
    autoSaveTimer = null;
    autoSaveTimerSlow = false;
    if (!dirty.value) { autoSaveDeferrer.reset(); return; }
    if (autoSaveDeferrer.check() === 'wait') {
      autoSaveTimer = setTimeout(runProjectAutoSave, SAVE_DEFER_RETRY_MS);
      autoSaveTimerSlow = projectTooLargeForAutoSave(project.value);
      return;
    }
    saveProject({ label: '自动保存' });
  }
  function scheduleAutoSave() {
    if (!project.value) return;
    const slow = projectTooLargeForAutoSave(project.value);
    setAutoSaveInterval(slow ? AUTO_SAVE_HUGE_INTERVAL_MS : 0);
    if (autoSaveTimer) {
      // 大项目的自动保存是**周期性**的：连续编辑不顺延（否则一直编辑就永远不存）。
      // 普通项目仍是每次编辑重新 800ms 防抖。
      if (slow && autoSaveTimerSlow) return;
      clearTimeout(autoSaveTimer);
    }
    autoSaveTimerSlow = slow;
    autoSaveTimer = setTimeout(runProjectAutoSave, slow ? AUTO_SAVE_HUGE_INTERVAL_MS : AUTO_SAVE_DELAY);
  }

  async function flushSave() {
    if (autoSaveTimer) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
    autoSaveTimerSlow = false;
    if (dirty.value) return saveProject({ label: '退出前保存' });
    return { success: true, skipped: true };
  }

  /**
   * 关闭项目。**先落盘、再还原**（2026-09-21 数据安全加固）。
   *
   * 原实现直接 `releaseProject() + 清空` —— 若此刻 `dirty`（保存失败、或正处在 800ms 自动保存窗口里），
   * 未落盘的手绘改动被**静默丢弃**：画布回到知识库态，用户看不出刚刚那些编辑去哪了。
   * 现在：dirty → 先 flush；**保存失败则拒绝关闭**（项目保持打开、内存数据不丢），由调用方提示去处。
   * `{ force: true }` 供确知可丢弃的场景（如切库）使用。
   */
  async function closeProject({ force = false } = {}) {
    let saved = false;
    if (!force && project.value && dirty.value) {
      const res = await flushSave();
      if (!res || res.success !== true) {
        const why = (res && res.error) || lastError.value || '未知错误';
        lastError.value = why;
        setSaveStatus('error');   // B5：失败态不自动消失，由下次成功保存来清
        return {
          success: false,
          error: `还有未保存的改动，且保存失败（${why}）—— 项目**未关闭**，数据仍在内存里；请重试保存（工具栏“项目”→ 保存）或先“备份”再关`,
        };
      }
      saved = true;
    }
    // Phase 2.4：先让画布回到知识库工作态（恢复打开项目前的留底），再清项目内存态
    const adapter = getCanvasAdapter();
    if (adapter && typeof adapter.releaseProject === 'function') {
      try { adapter.releaseProject(); } catch (err) { console.warn('[project] 恢复画布失败:', err); }
    }
    project.value = null;
    filePath.value = '';
    dirty.value = false;
    lastError.value = '';
    setSaveStatus('idle');
    // 回到“无项目”默认模式：READONLY_WITHOUT_PROJECT=true 时即切换为只读（决策 1）
    resetWriteMode('项目已关闭');
    // P3（2026-09-25）：关闭项目后“撤销”不该回退到项目内的编辑 —— 那些闭包指向已下线的数据对象
    clearHistory();
    // E6（2026-10-29）：3D 行星纹理缓存（18 张 canvas）**跨开关常驻**是收益（二次打开瞬时），
    // 但项目都关了还留着就是纯占内存 —— 在"项目生命周期"这一层释放，而不是每次关 3D 就清。
    try {
      const mod = await import('../utils/planetArt.js');
      if (mod && typeof mod.__clearTextureCache === 'function') mod.__clearTextureCache();
    } catch (err) { /* 纹理库加载失败不该影响关项目 */ }
    return { success: true, saved };
  }

  // 退出前落盘（数据安全承诺）：只有项目处于 dirty 才写（priority 10 = 排在画布之后）。
  registerFlush('project', async () => {
    if (!project.value || !dirty.value) return { success: true, skipped: true };
    return flushSave();
  }, 10);

  // ===== 文件系统侧（列表 / 目录 / 备份 / 定位）=====
  async function refreshProjectList(dir = '') {
    const a = api();
    if (!a || !a.projectList) return { success: false, error: API_MISSING };
    const res = await a.projectList(dir || projectDir.value);
    if (res && res.success) {
      availableProjects.value = res.items || [];
      if (res.dir) projectDir.value = res.dir;
    }
    return res || { success: false, error: '列出项目失败' };
  }

  async function chooseProjectDir() {
    const a = api();
    if (!a || !a.projectPickDir) return { success: false, error: API_MISSING };
    const res = await a.projectPickDir();
    if (!res || !res.success) return res || { success: false, error: '选择目录失败' };
    projectDir.value = res.dir;
    await refreshProjectList(res.dir);
    return res;
  }

  async function revealProject() {
    const a = api();
    if (!a || !a.projectReveal || !filePath.value) return { success: false, error: '没有可定位的项目文件' };
    return a.projectReveal(filePath.value);
  }

  /**
   * 🔴 删除项目文件（默认进回收站）—— 2026-11-24 用户拍板：
   *   “'删除项目'这个功能必须要有，默认移到回收站，否则整个软件都不完整。”
   *
   * 两条口径，都是为了避免"删了又回来 / 删了还在"：
   *   ① **先关项目，再删文件**：内存里还开着的话，下一次自动保存（800ms 防抖）
   *      会把刚删掉的文件重新写出来 —— 用户看到的就是"删不掉"。
   *      所以这里**自己负责关**（而不是要求调用方记得），关不掉就不删。
   *   ② 关掉之后**刷新目录列表**：`availableProjects` 里那条不该还留着。
   *
   * `opts.keepBackups = true` 只删当前项目文件、留下 `.backups/` 历史留底。
   *
   * ⚠️ 目标可以是**没打开的那个项目**（列表里右键删一个别处的项目）—— 那时不需要关，
   *    但要保证关的是"正在开的那个"，且别把当前项目误关。
   *
   * @param {string} target 目标项目路径（默认 = 当前打开的项目）
   * @param {{keepBackups?: boolean}} opts
   */
  async function deleteProject(target = '', opts = {}) {
    const a = api();
    if (!a || !a.projectDelete) return { success: false, error: API_MISSING };
    const path0 = target || filePath.value;
    if (!path0) return { success: false, error: '没有要删除的项目文件' };
    const isCurrent = filePath.value && path0 === filePath.value;
    if (isCurrent) {
      // 关不掉（保存失败等）→ 不删。宁可报错，也不能让用户以为删了、实际下一拍又写回来。
      const closed = await closeProject();
      if (!closed || closed.success !== true) {
        return { success: false, error: `项目没能关闭（${(closed && closed.error) || '未知原因'}），为安全起见**没有删除**：请先处理保存问题` };
      }
    }
    const res = await a.projectDelete({ filePath: path0, keepBackups: opts.keepBackups === true });
    if (res && res.success) {
      try { await refreshProjectList(); } catch (e) { /* 列表刷新失败不影响删除结果 */ }
      // 记一下"刚删了什么"，撤回提示要用（用户原话：指望用户去回收站自己找？）
      lastDeleted.value = {
        filePath: path0,
        label: (res && res.label) || path0.split(/[\\/]/).pop(),
        entryId: (res && res.entryId) || '',
        trashDir: (res && res.trashDir) || '',
        at: new Date().toISOString(),
      };
    }
    return res || { success: false, error: '删除失败' };
  }

  /**
   * **撤回最近一次删除**（2026-11-24 用户拍板）：
   * “还原没做，因为司天内根本没还原按钮。你难道指望用户去回收站自己找（可能有几千个文件）？”
   *
   * 删除已经改成进**应用自有回收站**（`<项目目录>/.sitian-trash/<时间戳>/`），
   * 所以撤回也在应用里点 —— 不需要离开软件、不需要在系统回收站里翻。
   *
   * @param {string} filePath 目标项目**原本**的路径（默认 = 刚删的那个）
   */
  async function restoreDeletedProject(filePath = '') {
    const a = api();
    if (!a || !a.projectRestoreDeleted) return { success: false, error: API_MISSING };
    const target = filePath || (lastDeleted.value && lastDeleted.value.filePath) || '';
    if (!target) return { success: false, error: '不知道要撤回哪一个（没有最近删除记录）' };
    const res = await a.projectRestoreDeleted({ filePath: target });
    if (res && res.success) {
      lastDeleted.value = null;
      try { await refreshProjectList(); } catch (e) { /* 列表刷新失败不影响撤回结果 */ }
    }
    return res || { success: false, error: '撤回失败' };
  }

  /** 列出回收站里有什么（UI 上给"最近删除的 N 个"，否则用户不知道能撤回什么） */
  async function listDeletedProjects(dir = '') {
    const a = api();
    if (!a || !a.projectListDeleted) return { success: false, error: API_MISSING };
    return a.projectListDeleted({ dir: dir || projectDir.value });
  }

  async function backupNow() {
    const a = api();
    if (!a || !a.projectBackupNow || !filePath.value) return { success: false, error: '没有可备份的项目文件' };
    return a.projectBackupNow(filePath.value);
  }

  async function gitSnapshot(message = '司天快照') {
    const a = api();
    if (!a || !a.projectGitSnapshot || !filePath.value) return { success: false, error: '没有可提交的项目文件' };
    return a.projectGitSnapshot({ filePath: filePath.value, message });
  }

  /** 回滚到第 index 份快照（走 undo，可撤销） */
  function restoreProjectSnapshot(index, { includeMaps = false } = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const res = restoreSnapshotState(project.value, index);
    if (!res.ok) return res;
    const keys = includeMaps ? [...SNAPSHOT_DIFF_KEYS, 'maps'] : SNAPSHOT_DIFF_KEYS;
    // ⚠️ before 必须用**含重字段**的那份：快照不管理高度图/参考图（体积），
    //    若这里用裁剪过的 snapshotState，一次“回滚 + 撤销”就会把地形吃掉。
    const before = snapshotStateWithHeavy(project.value, keys);
    const after = { ...before, ...res.state };
    execute({
      type: 'project-restore-snapshot',
      label: `回滚到快照 ${index + 1}`,
      category: 'property',
      undo: () => { project.value = { ...project.value, ...before }; dirty.value = true; scheduleAutoSave(); },
      redo: () => { project.value = { ...project.value, ...after }; dirty.value = true; scheduleAutoSave(); },
    });
    return { success: true, at: res.at, label: res.label };
  }

  // ===== 实体 CRUD =====
  function getEntity(id) {
    return entities.value[id] || null;
  }

  function descendantsOf(id) {
    const out = [];
    const stack = [id];
    const all = entities.value;
    while (stack.length) {
      const cur = stack.pop();
      for (const e of Object.values(all)) {
        if (e.parentId === cur) { out.push(e.id); stack.push(e.id); }
      }
    }
    return out;
  }

  function childrenOf(id) {
    return Object.values(entities.value).filter(e => e.parentId === id);
  }

  /** 可作为某实体父级的候选（排除自身与后代 —— 防循环） */
  function parentCandidates(id = '') {
    if (!id) return entityList.value;
    const banned = new Set(forbiddenParentIds(entities.value, id));
    return entityList.value.filter(e => !banned.has(e.id));
  }

  function createEntity(input = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const entity = createEntityShape({
      ...input,
      existingIds: Object.keys(entities.value),
    });
    if (input.id && entities.value[input.id]) {
      return { success: false, error: `实体 id“${input.id}”已存在` };
    }
    if (entity.parentId && !entities.value[entity.parentId]) {
      return { success: false, error: `父实体“${entity.parentId}”不存在` };
    }
    execute({
      type: 'project-add-entity',
      label: `新建实体“${entity.name}”`,
      category: 'property',
      undo: () => {
        const { [entity.id]: _dropped, ...rest } = project.value.entities;
        project.value = { ...project.value, entities: rest };
        dirty.value = true; scheduleAutoSave();
      },
      redo: () => {
        project.value = { ...project.value, entities: { ...project.value.entities, [entity.id]: entity } };
        dirty.value = true; scheduleAutoSave();
      },
    });
    return { success: true, entity };
  }

  /**
   * 批量创建实体（B7，2026-09-24）—— **一条 undo**。
   *
   * 为什么必须批量化：`createEntity` 逐条调会生成 N 条 undo 记录 ——
   * 用户粘 30 个城市名，要按 30 次 Ctrl+Z 才能撤回；而真实建世界观本来就是“一次建一批”。
   * 语义：**每行一个名称**；空行忽略；与已有实体同名的**跳过并回报**（不静默吞掉）。
   * @param {string[]} names
   * @param {{parentId?: string|null, layer?: string}} opts
   */
  function createEntities(names = [], { parentId = null, layer = '' } = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const wanted = (Array.isArray(names) ? names : []).map(n => String(n || '').trim()).filter(Boolean);
    if (!wanted.length) return { success: false, error: '没有可创建的名称（每行一个）' };
    if (!layer) return { success: false, error: '请先选择层级' };
    if (parentId && !entities.value[parentId]) return { success: false, error: `父实体“${parentId}”不存在` };

    const existingIds = Object.keys(entities.value);
    const usedNames = new Set(Object.values(entities.value).map(e => e.name));
    const created = [];
    const skipped = [];
    for (const nm of wanted) {
      if (usedNames.has(nm)) { skipped.push(`${nm}（同名已存在）`); continue; }
      const entity = createEntityShape({ name: nm, layer, parentId, existingIds });
      existingIds.push(entity.id);
      usedNames.add(nm);
      created.push(entity);
    }
    if (!created.length) return { success: true, created, skipped, nothingNew: true };

    execute({
      type: 'project-add-entities',
      label: `批量新建 ${created.length} 个实体`,
      category: 'property',
      undo: () => {
        const ids = new Set(created.map(c => c.id));
        const rest = {};
        Object.entries(project.value.entities).forEach(([k, v]) => { if (!ids.has(k)) rest[k] = v; });
        project.value = { ...project.value, entities: rest };
        dirty.value = true; scheduleAutoSave();
      },
      redo: () => {
        const next = { ...project.value.entities };
        created.forEach(c => { next[c.id] = c; });
        project.value = { ...project.value, entities: next };
        dirty.value = true; scheduleAutoSave();
      },
    });
    return { success: true, created, skipped };
  }

  function updateEntity(id, patch = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const before = entities.value[id];
    if (!before) return { success: false, error: `实体“${id}”不存在` };
    if (patch.parentId !== undefined && patch.parentId) {
      if (!entities.value[patch.parentId]) return { success: false, error: `目标父实体“${patch.parentId}”不存在` };
      if (forbiddenParentIds(entities.value, id).includes(patch.parentId)) {
        return { success: false, error: '不能把实体移到自己或自己的后代下（会形成循环）' };
      }
    }
    const next = { ...before, ...patch, id: before.id, updatedAt: new Date().toISOString() };
    if (patch.layer && patch.layer !== before.layer) next.layerLabel = LAYER_LABELS[patch.layer] || patch.layer;
    const prevCopy = { ...before };
    execute({
      type: 'project-update-entity',
      label: `修改实体“${before.name}”`,
      category: 'property',
      undo: () => { project.value = { ...project.value, entities: { ...project.value.entities, [id]: prevCopy } }; dirty.value = true; scheduleAutoSave(); },
      redo: () => { project.value = { ...project.value, entities: { ...project.value.entities, [id]: next } }; dirty.value = true; scheduleAutoSave(); },
    });
    return { success: true, entity: next };
  }

  /** 重命名：**不改 id**（id 是身份，改名不得级联引用） */
  function renameEntity(id, name) {
    if (!name || !String(name).trim()) return { success: false, error: '名称不能为空' };
    return updateEntity(id, { name: String(name).trim() });
  }

  /** 删除实体（默认连带后代，一条 undo 整体恢复） */
  function deleteEntity(id, { cascade = true } = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    if (!entities.value[id]) return { success: false, error: `实体“${id}”不存在` };
    const doomed = cascade ? [id, ...descendantsOf(id)] : [id];
    const doomedSet = new Set(doomed);
    // 不连带时，子实体上提到被删实体的父级，避免产生悬空 parentId
    const before = {};
    for (const eid of doomed) before[eid] = entities.value[eid];
    const orphans = cascade ? [] : Object.values(entities.value)
      .filter(e => e.parentId === id)
      .map(e => ({ id: e.id, prev: { ...e }, next: { ...e, parentId: before[id].parentId || null } }));
    const make = () => {
      const rest = { ...project.value.entities };
      for (const eid of doomed) delete rest[eid];
      for (const o of orphans) rest[o.id] = o.next;
      // 悬空航道一并清除（否则校验会丢弃它们，用户会觉得"撤销没恢复"）
      const hyperlanes = (project.value.hyperlanes || []).filter(h => !doomedSet.has(h.fromId) && !doomedSet.has(h.toId));
      return { entities: rest, hyperlanes };
    };
    const after = make();
    const prevEntities = { ...project.value.entities };
    const prevHyper = project.value.hyperlanes || [];

    // ── R7（2026-09-26）：孤儿数据 ─────────────────────────────────────────
    // 项目态下**画布才是 `mapData` / `editor` 的活副本** → 只删项目文件里的没用，
    // 下一次“画布 → 项目”保存会把画布那份原样写回去（症状：“删了行星，地图过一会儿又回来了”）。
    // 所以：redo 时让画布**清掉**这些 id 名下的数据，并把清出来的内容**暂存在本命令的闭包里**；
    // undo 时原样灌回。两半成对，撤销后数据不丢。
    const adapter = getCanvasAdapter();
    let stashedOrphanData = null;
    const pruneOrphanData = () => {
      stashedOrphanData = (adapter && typeof adapter.pruneData === 'function')
        ? adapter.pruneData(doomed) : null;
    };
    const restoreOrphanData = () => {
      if (stashedOrphanData && adapter && typeof adapter.mergeData === 'function') {
        adapter.mergeData(stashedOrphanData);
      }
      stashedOrphanData = null;
    };

    execute({
      type: 'project-delete-entity',
      label: `删除实体“${before[id].name}”${doomed.length > 1 ? `（含 ${doomed.length - 1} 个子实体）` : ''}`,
      category: 'property',
      undo: () => {
        project.value = { ...project.value, entities: prevEntities, hyperlanes: prevHyper };
        restoreOrphanData();
        dirty.value = true; scheduleAutoSave();
      },
      redo: () => {
        project.value = { ...project.value, entities: after.entities, hyperlanes: after.hyperlanes };
        pruneOrphanData();
        dirty.value = true; scheduleAutoSave();
      },
    });
    // 命令的首次执行 = redo（execute 内部会调）→ 此刻暂存内容已就位，报告清理了几份
    const cleaned = stashedOrphanData
      ? Object.entries(stashedOrphanData).reduce((n, [, v]) => n + Object.keys(v).length, 0) : 0;
    return { success: true, deleted: doomed, orphaned: orphans.map(o => o.id), cleanedData: cleaned };
  }

  function moveEntity(id, newParentId) {
    return updateEntity(id, { parentId: newParentId || null });
  }

  /**
   * 批量改父级（**一条** undo）：把多个实体挂到同一父级下。
   * 用途：把散落在行星下的设施/地点一次性归入城市或区域（用户反馈“建筑物散落在行星图上”）。
   * 校验：目标父级存在；不得把实体移到自己或自己的后代下（防循环）；已在目标下的实体跳过。
   * @returns {{ success: boolean, moved?: string[], unchanged?: string[], error?: string }}
   */
  function moveEntities(ids, newParentId) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const list = Array.from(new Set((ids || []).filter(Boolean)));
    if (!list.length) return { success: false, error: '没有选中实体' };
    const target = newParentId || null;
    if (target && !entities.value[target]) return { success: false, error: `目标父实体“${target}”不存在` };

    const unchanged = [];
    for (const id of list) {
      const e = entities.value[id];
      if (!e) return { success: false, error: `实体“${id}”不存在` };
      if ((e.parentId || null) === target) { unchanged.push(id); continue; }
      if (target && (target === id || forbiddenParentIds(entities.value, id).includes(target))) {
        return { success: false, error: `不能把“${e.name}”移到自己或自己的后代下（会形成循环）` };
      }
    }
    const moved = list.filter(id => !unchanged.includes(id));
    if (!moved.length) return { success: true, moved: [], unchanged };

    const before = { ...project.value.entities };
    const after = { ...project.value.entities };
    const stamp = new Date().toISOString();
    for (const id of moved) after[id] = { ...after[id], parentId: target, updatedAt: stamp };
    execute({
      type: 'project-move-entities',
      label: `批量改父级（${moved.length} 个实体 → ${target ? before[target].name : '顶层'}）`,
      category: 'property',
      undo: () => { project.value = { ...project.value, entities: before }; dirty.value = true; scheduleAutoSave(); },
      redo: () => { project.value = { ...project.value, entities: after }; dirty.value = true; scheduleAutoSave(); },
    });
    return { success: true, moved, unchanged };
  }

  function setEntityCoordinate(id, x, y) {
    const nx = (typeof x === 'number' && isFinite(x)) ? x : null;
    const ny = (typeof y === 'number' && isFinite(y)) ? y : null;
    return updateEntity(id, { coordinate: { x: nx, y: ny } });
  }

  // ===== 航道 CRUD（项目内，与 geodata 的航道同形）=====
  function addHyperlane(fromId, toId, type = 'local') {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    if (!entities.value[fromId] || !entities.value[toId]) return { success: false, error: '航道端点实体不存在' };
    const lane = { id: `lane_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4).toString(36)}`, fromId, toId, type };
    execute({
      type: 'project-add-hyperlane',
      label: '新建航道',
      category: 'property',
      undo: () => { project.value = { ...project.value, hyperlanes: project.value.hyperlanes.filter(h => h.id !== lane.id) }; dirty.value = true; scheduleAutoSave(); },
      redo: () => { project.value = { ...project.value, hyperlanes: [...project.value.hyperlanes, lane] }; dirty.value = true; scheduleAutoSave(); },
    });
    return { success: true, hyperlane: lane };
  }

  function removeHyperlane(id) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const lane = (project.value.hyperlanes || []).find(h => h.id === id);
    if (!lane) return { success: false, error: '航道不存在' };
    // 走 execute 并在 redo 内写入（位移式重建，保持顺序稳定）
    const before = project.value.hyperlanes || [];
    const after = before.filter(h => h.id !== id);
    execute({
      type: 'project-remove-hyperlane',
      label: '删除航道',
      category: 'property',
      undo: () => { project.value = { ...project.value, hyperlanes: before }; dirty.value = true; scheduleAutoSave(); },
      redo: () => { project.value = { ...project.value, hyperlanes: after }; dirty.value = true; scheduleAutoSave(); },
    });
    return { success: true };
  }

  // ===== 导入/导出（Phase 1 只提供“装载外部实体列表”入口，供 Phase 2 的提取结果接入）=====
  /** 用一组“已校验的实体”替换/合并进当前项目（Phase 2 接 geodata 时调用） */
  function importEntities(list, { mode = 'merge' } = {}) {
    if (!project.value) return { success: false, error: '没有打开的项目' };
    const incoming = {};
    for (const raw of (list || [])) {
      const e = createEntityShape({ ...raw, existingIds: Object.keys(entities.value) });
      // schema 之外的编辑字段（placeType / wikilinks / population …）一并保留 ——
      // 导入知识库实体时丢掉它们同样不报错，只会让图标/搜索“提及”静默退化（见 geodata 的 entityExtras）
      for (const [k, v] of Object.entries(raw || {})) {
        if (k === 'draft' || k in e) continue;
        e[k] = v;
      }
      incoming[e.id] = e;
    }
    const before = { ...project.value.entities };
    const after = mode === 'replace' ? incoming : { ...project.value.entities, ...incoming };
    execute({
      type: 'project-import-entities',
      label: `导入 ${Object.keys(incoming).length} 个实体`,
      category: 'property',
      undo: () => { project.value = { ...project.value, entities: before }; dirty.value = true; scheduleAutoSave(); },
      redo: () => { project.value = { ...project.value, entities: after }; dirty.value = true; scheduleAutoSave(); },
    });
    return { success: true, imported: Object.keys(incoming).length, mode };
  }

  // 实体 id 推导（UI 预览用：输入名称即时看到 id）
  function previewEntityId(name) {
    return entityIdFromName(name, Object.keys(entities.value));
  }

  // ===== 城市画布存档（2026-12-27，project.cities）=====
  // 没手改的城只存 params（doc 缺省 → cityDoc 0 字节）；手改过才存整份 doc；未动过的城没有条目。
  // 不走全局 undo 栈（城市画布有自己的撤销/重做 + 重生成备份）；每次写入都置 dirty 并排自动保存。
  function getCityEntry(cityId) {
    const cities = (project.value && project.value.cities) || {};
    return cities[cityId] || null;
  }
  /** 只存参数（保留已有 doc / locks） */
  function saveCityParams(cityId, params) {
    const g = guardWrite('保存城市参数');
    if (!g.ok) return { success: false, error: g.error };
    if (!project.value || !cityId) return { success: false, error: '没有打开的项目' };
    const cities = { ...(project.value.cities || {}) };
    const prev = cities[cityId] || {};
    cities[cityId] = { ...prev, params };
    project.value = { ...project.value, cities };
    dirty.value = true; scheduleAutoSave();
    return { success: true };
  }
  /** 存手改后的整份 cityDoc（顺便带上 locks；params 保留） */
  function saveCityDoc(cityId, doc, locks) {
    const g = guardWrite('保存城市手改');
    if (!g.ok) return { success: false, error: g.error };
    if (!project.value || !cityId) return { success: false, error: '没有打开的项目' };
    const cities = { ...(project.value.cities || {}) };
    const prev = cities[cityId] || {};
    const next = { ...prev, doc: compactCityDoc(doc) };
    if (locks) next.locks = locks;
    cities[cityId] = next;
    project.value = { ...project.value, cities };
    dirty.value = true; scheduleAutoSave();
    return { success: true };
  }
  /** 存锁定（即使还没手改也要持久化；不写 doc → 0 字节 cityDoc） */
  function saveCityLocks(cityId, locks) {
    const g = guardWrite('保存城市锁定');
    if (!g.ok) return { success: false, error: g.error };
    if (!project.value || !cityId) return { success: false, error: '没有打开的项目' };
    const cities = { ...(project.value.cities || {}) };
    const prev = cities[cityId] || {};
    cities[cityId] = { ...prev, locks };
    project.value = { ...project.value, cities };
    dirty.value = true; scheduleAutoSave();
    return { success: true };
  }
  /** 丢掉手改 cityDoc → 回到“只存参数”（重新打开按参数现算） */
  function clearCityDoc(cityId) {
    const g = guardWrite('还原城市为生成底稿');
    if (!g.ok) return { success: false, error: g.error };
    if (!project.value || !cityId) return { success: false, error: '没有打开的项目' };
    const cities = { ...(project.value.cities || {}) };
    const prev = cities[cityId];
    if (!prev) return { success: true };
    const next = { ...prev };
    delete next.doc;
    cities[cityId] = next;
    project.value = { ...project.value, cities };
    dirty.value = true; scheduleAutoSave();
    return { success: true };
  }
  /** 删除整条城市记录（城市实体被删时调用） */
  function deleteCityEntry(cityId) {
    const g = guardWrite('删除城市记录');
    if (!g.ok) return { success: false, error: g.error };
    if (!project.value || !project.value.cities || !project.value.cities[cityId]) return { success: true };
    const cities = { ...project.value.cities };
    delete cities[cityId];
    project.value = { ...project.value, cities };
    dirty.value = true; scheduleAutoSave();
    return { success: true };
  }

  return {
    // state
    project, filePath, projectDir, availableProjects, saveStatus, lastSavedAt, lastError, dirty,
    lastDeleted,
    openProgress,
    restoreLastProject,
    createEntities,
    // computed
    isOpen, meta, entities, entityList, entityTree, entityCount, snapshots, stats,
    // project CRUD
    createProject, createProjectFromVault, seedFromPayload, openProject, openSampleProject, saveProject, scheduleAutoSave, flushSave, closeProject,
    importFromVault, mergeVaultPayload,
    // R15/A-0：笔记改名断线检测 + 重连（id 不变 → 编辑成果保留）
    scanBrokenLinks, relinkEntity,
    refreshProjectList, chooseProjectDir, revealProject, deleteProject, restoreDeletedProject, listDeletedProjects,
    backupNow, gitSnapshot, restoreProjectSnapshot,
    // entity CRUD
    getEntity, childrenOf, descendantsOf, parentCandidates, createEntity, updateEntity,
    renameEntity, deleteEntity, moveEntity, moveEntities, setEntityCoordinate, previewEntityId, importEntities,
    // 画布接线（Phase 2.4）：geodata 在 project 模式下把画布状态同步进来
    syncFromCanvas, mergeCanvasPayload,
    // 城市画布存档（project.cities）
    getCityEntry, saveCityParams, saveCityDoc, saveCityLocks, clearCityDoc, deleteCityEntry,
    // hyperlanes
    addHyperlane, removeHyperlane,
    // constants
    LAYER_LABELS, LAYER_ORDER,
  };
});
