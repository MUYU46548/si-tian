# SiTian (司天)

为世界构建者设计的本地桌面应用（Electron 28）：以 Obsidian 库（默认 `<库根>/`）为事实源之一，用六层视图呈现世界观地理层级；另有自有项目文件 `.sitian`（实体树 + 剧本 + 地图 + 自动快照），可在无知识库时新建/编辑/保存。
**无项目 = 只读**（`READONLY_WITHOUT_PROJECT = true`，写闸门拒绝并给出恢复去处）；项目接线、快照与退出落盘见 [`docs/agents-archive/project-save.md`](docs/agents-archive/project-save.md)。

## 技术栈 (Tech Stack)

- Electron 28 · Vue 3 + Pinia · Vite 5
- 数据格式：Markdown + YAML frontmatter + JSON 缓存（`<库根>/.sitian/`）+ `.sitian` 项目文件
- 画布：原生 Canvas 2D；单系 3D 按需加载 `three@0.128.0`（不进首屏）
- UI 基座：Tailwind CSS 3（只出 utilities 层）+ shadcn-vue 源码组件（`components/ui/`，基于 reka-ui）

## 常用命令 (Common Commands)

> 只留**一行一条**：干什么 / 什么时候用。读数、踩坑与完整演练台账在
> [commands-and-gates](docs/agents-archive/commands-and-gates.md) 与 [redlines-detail](docs/agents-archive/redlines-detail.md)。

### 日常

- `npm install` · `npm run dev`（只前端，端口 **5180**）· `npm run dev:watch`（连 Electron）· `npm run build`
- **打包**：`npm run dist` / `dist:dir` / `dist:publish` —— 产物落仓库根 `release/`（`scripts/lib/distPaths.mjs` 唯一实现，`SITIAN_DIST_ROOT` 可覆盖）；`release*/` 不提交；不许裸调 electron-builder；守门 `unit/test_dist_paths.js`
- `python scripts/gen_architecture_map.py`（`--check` 自检）· `python scripts/icon_check.py` · `python scripts/emoji_audit.py`
- `node scripts/quote-audit.mjs`（直角引号：界面 0 / 代码 0）· `node scripts/fix-quote-marks.mjs [--apply] [--scope src|tests|docs-live|docs]`

### 数据与迁移（默认 dry-run，`--apply` 才写盘；先关掉该项目）

- `npm run extract-data`（vault → 缓存）· `npm run audit-coverage [-- --write-report]`
- `npm run migrate-mapdata-keys` · `npm run migrate-vault-attrs -- --project <f.sitian> [--vault <路径>] [--from-cache]`（只补空，冲突交人，不动笔记）
- `node scripts/migrate-ledger-v2.mjs --project <f.sitian> [--apply]`（写前备份 + 写后读回）· `node scripts/ledger-query.mjs …` · `node scripts/ledger-dryrun.mjs --project <f.sitian>`（只读对拍）
- `node scripts/vault-scan.mjs --vault <库根> --out <库外目录> [--geodata]`（只读，输出目录在库内会被拒）
- `npm run clean-cache-junk` · `npm run prune-backups [-- --keep 5]`（归档不删源）
- `node scripts/rearrange-furniture-sizes.mjs --project <f> [--apply] [--json]` · `node scripts/organic-borders.mjs --project <f> [--apply]`
- `node scripts/privacy-scan.mjs [--signature] [--self-test]`（发布门槛③，必须 0 命中；词表 `scripts/privacy-terms.js`）

### 回归（分层，不是每轮都全量）

- **日常**：只跑改到的 `node scripts/tests/unit/<name>.js` + 相关闸门 + 真机 A/B 截图；**不跑全量**。
- **验收 / 发版点**：`python scripts/tests/run_tests.py` 全量（用例数见下方锚点；自带前置 Node 单测）；必须用系统 Python；`--real-data` 才读真实库；退出码 3 = 环境没起来（不是产品结论，`--retry-env 1` 可重建）；用例判定必须走 `lib/cdp.py` 的 `eval_json()`，防止异常被当成通过。
- 夹具闸：`node scripts/tests/tools/check_accept_fixture.mjs`（默认查 `build/accept-scene/scene-cells.sitian`）；重生成 `make_cells_accept_scene.mjs`（参数取 `genDefaults.js` 单源）；**验收截图只用过闸夹具**，`scene-alpha20` 禁止。

### 真机演练（会开真实窗口 / 独占端口，别和 `run_tests.py` 并行）

| 命令 | 什么时候用 |
|---|---|
| `python scripts/tests/drill_scenario_pixels.py --tag <t> [--compare a b]` | 像素基线对拍；**只在验收 / 发版点重立**（最近 `v20261228a`，明细见归档） |
| `python scripts/tests/tools/shot_real_project.py --zoom N --focus center` | 真实项目只读截图，日常观感 A/B 主力 |
| `python scripts/tests/tools/visual_regression_gate.py --check rd5758855` | 视觉回归闸（超阈值 exit 1）；改地图观感前必跑，推送凭据带 `--visual` |
| `python scripts/tests/tools/probe_scale_frames.py --project <f> --key <k>` | 规模帧时间；加 `--assert build/perf-baseline/v20261229a-<sample\|p3000>.json` 为性能闸 |
| `python scripts/tests/tools/probe_toolbar_row_styles.py [--compare]` | 动工具栏 CSS 前留底、改完对拍 |
| `python scripts/tests/drill_visual_suite.py`（`npm run test:visual`） | 浮雕 / 星域 / 六浮层 / 像素基线一条命令五步 |

**基线政策（2026-12-07 用户拍板）**：像素基线**只在验收 / 发版点重立**；日常观感改动用同机位 A/B 对照图验收（回复里嵌并排图 + 一句该看什么）。同一天内不许出现两个基线 tag。

## 架构速查 (Quick Facts)

> 只放**慢变量**；历史条目在 `docs/agents-archive/`（见文末索引）。

- **六层视图链**：world → domain → system_detail → planet → area → interior，对应 WorldSelector → GalaxyMap → SystemDetail3DView（内嵌 System3DView）→ PlanetMap → AreaMap → InteriorView；城市/城镇/村落仍是 `area` 层，但节点进 CityCanvas（不新增 viewLevel）。
- **store 结构**：`store/geodata.js` 是壳，逻辑在 `store/geodataModules/` 9 个模块（mapDataEditing / areaEditing / scenarioEditing / provinceEditing / interior / search / spaceEditing / channelBrush / loreBinding）；画布写项目只有一个写者 `projectStore`。
- **星图数据（2026-12-31）**：势力归属只记在星系节点 `faction`（可空 = 无主不染色）；势力名单与配色存世界节点 `factionPalette`（一处定义）；星域是行政级别，星域视图边界默认中性冰蓝 `#8fb8e8`，可按星域存 `domainColor`（写口 `setDomainColor`）。
- **剧本集**：`scenario.group` + 项目级 `scenarios.groups`；组判定/选项/计数单源 `utils/scenarioGroups.js`（`test_146` / `unit/test_scenario_groups.js` 守）；删除组不删剧本。
- **undo 纪律**：`store/undo.js` 的 `execute()` 内部立即 `command.redo()` 完成首次写入——数据修改必须放在 redo 回调内，禁止 execute 前手动改数据。
- **图标系统**：`components/Icon.vue` + `utils/canvasIcon.js`；预设存图标名不存 emoji；`python scripts/icon_check.py` 校验。
- **开发规则全集**：60+ 条铁律与踩坑复盘在 Hermes skill `obsidian/sitian-development`，动代码前加载；本文件不复制。
- **交互模式**：pan / move / draw / region / marker / route（Shift+J 自动寻路）/ settle / text / cluster / height / terrain / political / relief（R）/ river（Shift+R）/ culture（Shift+C）/ religion（Shift+G）。
- **文档权威顺序**：代码 > `docs/ARCHITECTURE_MAP.md`（生成部分）> 本文件 > 指南包 > 其余历史；`docs/plan/` 只作参照，冲突以代码与用例为准。
- **动视觉前**：先读 `refs/SOURCES.md` 与 `refs/MANIFEST.md`（未登记 = 不存在；新增参看图必须写“要抄的事实 + 吸收状态”）；动界面先读 `src/renderer/src/showroom/README.md` 与样板 `.vue` 文件头；动工具栏先读 `docs/plan/HANDOFF_20261105_UIUX.md`。

### 当前红线（一行一条；**明细与理由见 [redlines-detail](docs/agents-archive/redlines-detail.md)**）

> 只留“违反时会发生什么 + 谁在守门”。要动某一块先去归档查原文与踩坑。

- **无项目 = 只读**：落盘写过 `guardWrite()`；新增改世界观数据的函数登记进 `store/writeGate.js`（`test_47`/`test_54` 守）。
- **画布 → 项目只有一个写者**（`projectStore`；`test_46` 守）。
- **保存诚实**：`persisted === true` 才说已保存到磁盘（`utils/saveStatusText.js` 唯一实现）。
- **不接入云端 AI**：`utils/disclaimer.js` 的 `LOCAL_ONLY_SUMMARY` 是唯一口径；条款变更须升 `DISCLAIMER_VERSION`。
- **结构不许变成填表门槛**：字段全可选、留空能用；推断不出进“待人工”，不弹窗逼填。
- **按钮必须有名字、文案说人话**：纯图标按钮 = 0；可见文字无工程术语（`test_toolbar_ux*.js` 守）。
- **验收截图只用当前生成器夹具**：`check_accept_fixture.mjs` 过闸；`scene-alpha20` 禁止。
- **改地图观感前过视觉回归闸**：`visual_regression_gate.py --check rd5758855`；推送凭据带 `--visual`。
- **省界平滑单源**：生成器共边链做一次（`provinceGen/borders.js#smoothChain`，落库 `preSmoothed`）；渲染端原样返回存储点（`test_ring_pins.js` 守）。
- **`ScenarioMap.vue` ≤5,762 行**；新东西进 `scenario/panels/` 或 `scenario/{layers,interaction}`；行组件样式必须 `:deep()`（`test_scenario_map_split.js` / `test_scenario_map_slim.js` 守）。
- **改观感就得让人看得见**：收工回复里嵌“改前/改后”对照图 + 一句该看什么；只报 hash / 路径 = 没给证据。
- **栅格只当缓存，不当内容**：决定“看见什么颜色”的不用栅格；只许加速的保留（政治档 c13/c14 守门）。
- **派生字段只许单向**：画布算出的占地 / 坐标以画布为准，不从项目实体写回。
- **分支只有一条真身**：`origin/main` = 已发布段，HEAD = 线末端；禁止 `git branch -f main <开发线>`。
- **同一能力只许一份实现**：两份实现不会报错，只会“改一处另两处不变”。
- **方寸：结论写任务卡，不写执行日志**；日志只读。
- **问之前先查档**：`docs/plan/DECISIONS_20261104.md` / `LICENSE` / `README.md` / 本文件已有拍板的不许再问。
- **直角引号 `「」` 不是中文标点**：新写的代码/文案/注释一律用 “ ”（`test_quote_marks.js` 守）。
- **“涂归属”只改势力归属**，不改省界形状（`test_131`/`test_120` 守）。
- **两本账不双写**：`changeEvents` 只记归属、`timelineEvents` 只记关系（`test_132` 守）。
- **读料必须只读**：扫库一律 `write:false`，产物落库外（`test_vault_classify.js` 守）。
- **库的目录习惯不许写进代码**：`containerDirs` 默认空 = 不猜（`test_import_preflight.js` 守）。
- **重新导入按 `sourcePath` 认亲**，只更新机器字段，保留 `name`/`coordinate`/`uuid`（`test_58` c3 守）。
- **对账 / 重连层（C2）保留**：不许连带删 `vaultRelink.js` / `scanBrokenLinks`。
- **空值不落盘 + 实体上没有完成态字段**（`test_entity_empty_values.js` 守）。
- **判湖要读降水**，别只看几何（`test_lake_climate.js` 守）。
- **动界面前先读样板房**：`src/renderer/src/showroom/README.md` + 样板 `.vue` 文件头（唯一真源）。
- **不要整读大文件**：`ScenarioMap.vue` / `PlanetMap.vue` 先 `grep` 定位再读窗口。

### 索引：历史条目去哪了

`AGENTS.md` 只留**慢变量 + 红线 + 命令清单 + 索引**；每轮“改了什么 / 踩了什么坑 / 判据”按主题原文归档在 `docs/agents-archive/`。**需要细节时只读对应那一份**，不要通读全部：

| 主题 | 什么时候读它 | 文件 |
|---|---|---|
| 命令与演练台账 | 命令读数、踩坑、像素基线 / 规模探针 / 演练与发布门槛 | [commands-and-gates](docs/agents-archive/commands-and-gates.md) |
| 卡顿与性能 | 帧间隔 / 基帧缓存 / 空间索引 / 自动保存 / 测量方法 | [perf-jank](docs/agents-archive/perf-jank.md) |
| 河流与地形 | 河流 / 地形推演 / 高度图 / 海岸线 / 注记 / 缩放分层 | [map-river-terrain](docs/agents-archive/map-river-terrain.md) |
| 省份与顶点 | 省份绘制 / 顶点与共边 / 骨架吸附 / 框选分割 / 省界观感 | [map-province](docs/agents-archive/map-province.md) |
| 底图与导入导出 | .map 导入 / 参考图 / 标记聚落 / 道路 / 导出 / 底图编辑 | [map-basemap](docs/agents-archive/map-basemap.md) |
| 项目文件与保存链 | 写闸门 / 快照 / 落盘恢复 / 只读 / 备份 / git 同步 | [project-save](docs/agents-archive/project-save.md) |
| 剧本与时间轴 | 剧本装载 / 时间切片 / 态势 / 卡片墙 / 标注事件 | [scenario](docs/agents-archive/scenario.md) |
| 视图层 | 星系·星域·行星·区域·室内 / 图层 / 拖拽命中 / 画布单位 | [views](docs/agents-archive/views.md) |
| 知识库与数据 | 提取 / 迁移 / 坐标 / fixture 专名 / 笔记重连 / 实体 id | [vault-data](docs/agents-archive/vault-data.md) |
| UI 与测试工具 | UI 基座 / 免责声明 / 图标配色 / 测试纪律 / 方寸联动 | [ui-tooling](docs/agents-archive/ui-tooling.md) |
| 规划与决策 | 排期定案 / 批次收口 / 阶段性取舍（当时判断，不是现状） | [misc](docs/agents-archive/misc.md) |

> 归档是**历史**；当下口径以代码 + 回归用例为准。检索用 `grep -rn "<关键词>" docs/agents-archive/`，不要整读。

### 锚点（读文档后先核对 2-3 个，不符以代码为准）

| 锚点 | 期望值 | 核对方式 |
|---|---|---|
| 测试用例数 | 190 | `ls scripts/tests/cases/test_*.py \| wc -l` |
| Node 单测文件数 | 270 | `ls scripts/tests/unit/*.js \| wc -l` |
| store 模块数 | 9 | `ls src/renderer/src/store/geodataModules/` |
| App.vue 异步面板 | 27 | `grep -c defineAsyncComponent src/renderer/src/App.vue` |

## 核心原则 (Critical Principles)

1. **Markdown 为唯一事实源**：原始世界观数据只在 Obsidian Markdown；`.sitian/geodata.json` 只是坐标缓存，可删后重提取。
2. **坐标数据不属于世界观**：坐标是编辑器元数据，不写进 Markdown frontmatter，只在 JSON 缓存 / 项目文件。
3. **布局确定性**：初始坐标在提取/生成时确定，渲染循环里禁止随机数。
4. **只渲染需要的层级**：每个视图只画直接相关的节点集合。
5. **世界生成只走 cells**：世界级入口只有 `store.generateWorld` → `generateCellsProvinces`；组件不得直接调 `generateLandmass`（`test_single_world_generator.js` 守）。
6. **浮雕装载期解码**：`reliefCache` 在 `applyScenarioState`（装载期）发起解码，不等画布第一帧。

## 六层视图架构

world→WorldSelector（世界卡片）· domain→GalaxyMap（世界星图，深空风格）· system_detail→SystemDetail3DView（单恒星系 3D 主视图壳，内嵌 System3DView）· planet→PlanetMap（行星表面）· area→AreaMap / CityCanvas（区域 / 城市画布）· interior→InteriorView（楼层 + 家具）。

**两套绘制风格独立维护，禁止互相套用**：GalaxyMap 用 `galaxy/{sky,starArt,labels}.js` + `utils/galaxyLayout.js`（画布与导出共用，`test_117` 守）；3D 用 three（按需加载）；PlanetMap 用 `composables/planetDrawing.js`。层说明见 [views](docs/agents-archive/views.md)。

## 数据模型

`GeoNode` = `{ id, name, layer, layerLabel, parentId, tags[], sourcePath, coordinate{x,y} }`；`layer` 取值 world / star_domain / galaxy / star / planet / moon / region / city / town / village / building / facility / location / unknown。
坐标永远不写进 Markdown frontmatter。
- `mapData[planetId]`：terrain / regions / markers / routes / textLabels / referenceImages（另有 areaZones / areaRoutes / areaMarkers / areaTextLabels 与 `interiorData[buildingId]`）
- `draft: true` = 司天内创建的暂存节点（无词条）

## 重要约束 (Important Constraints)

禁 `render()` 里 `Math.random()`；禁渲染循环改响应式状态；禁前端直读写 Obsidian 文件（走主进程 IPC）；坐标拖拽必须 rAF 节流 + `fastMode`。

## 开发陷阱 (Pitfalls)

Vue 3 嵌套属性直接赋值丢响应式（要 `{...obj, [k]: v}`）；拆 Canvas 绘制函数时样式常量必须一起迁移；**读源码的用例必须先 `.replace(/\r\n/g, '\n')`**（index 是 LF、工作树是 CRLF）。
更多带“当时怎么被发现 + 判据”的坑按主题归档在 `docs/agents-archive/`（例：引用未声明标识符 → [ui-tooling](docs/agents-archive/ui-tooling.md)；项目文件体积 → [project-save](docs/agents-archive/project-save.md)；顶点共边尾差 → [map-province](docs/agents-archive/map-province.md)）。

## 术语表 (Glossary)

世界 → 星域（`star_domain`）→ 恒星系（`galaxy`）→ 恒星（`star`）/ 行星·卫星（`planet`/`moon`）→ 区域（`region`）→ 聚落（`city`/`town`/`village`）→ 建筑（`building`）→ 设施·地点（`facility`/`location`）。**航道**：星系间连接线，同星域实线、跨星域紫色虚线。
