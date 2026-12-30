# SiTian (司天)

为世界构建者设计的本地桌面应用（Electron 28），以 Obsidian 库（默认 `<库根>/`）为事实源之一，通过六层视图呈现世界观地理层级，为 Markdown 附加可编辑的坐标元数据，实现画布与笔记的双向同步。

> **独立运行化（Phase 1 已落地 2026-09-18；Phase 2.4 接线 + 终态翻开 2026-09-20）**：司天另有一套自有项目文件（`.sitian`，JSON 单文件：实体树 + 剧本 + 地图 + 自动快照），目标是脱离知识库也能新建/编辑/保存世界观。
> 接线已完成：**打开项目 → 画布事实源切到项目文件；关闭项目 → 还原打开前的知识库工作态**（`store/canvasBridge.js` 是唯一接线点）；**无项目 = 只读**（`READONLY_WITHOUT_PROJECT = true`，UI 已灰禁且灰禁带能力说明）。细节（写闸门 / 接线 / 快照 / 退出落盘）见 [`docs/agents-archive/project-save.md`](docs/agents-archive/project-save.md)。

## 技术栈 (Tech Stack)

- 桌面壳: Electron 28
- UI 框架: Vue 3 + Pinia
- 构建工具: Vite 5
- 数据格式: Markdown + YAML frontmatter + JSON 缓存层（`<库根>/.sitian/`）+ `.sitian` 项目文件
- 前端画布: 原生 Canvas 2D（无外部渲染库）；**星系 3D 观景**按需加载 `three@0.128.0`（动态 import，不进首屏，见 views 归档）
- UI 基座（2026-10-06 试点）: Tailwind CSS 3（**只出 utilities 层**）+ shadcn-vue 源码组件（`components/ui/`，基于 reka-ui）

## 常用命令 (Common Commands)

> 一行一条：**干什么 / 什么时候用**。读数、踩过的坑、判据细节**不在这里** —— 2026-11-29 版的整节原文
> （67 KB / 558 行）搬到了 [commands-and-gates](docs/agents-archive/commands-and-gates.md)，
> 需要细节时 `grep -n "<关键词>"` 那一份，别通读。

### 日常

- `npm install` · `npm run dev`（只前端，端口 **5180**）· `npm run dev:watch`（连 Electron）· `npm run build`
- **打包**：`npm run dist` / `dist:dir` / `dist:publish` —— 产物落**仓库根 `release/`**（`scripts/lib/distPaths.mjs`
  是唯一实现，`SITIAN_DIST_ROOT` 可覆盖）。`release*/` 在 `.gitignore` 里 = **不提交、不推送**；
  **不许**裸调 electron-builder、**不许**再开 `release-xxx/`（历史攒过 10 个目录 / 3.9 GB）；
  验包脚本问同一个模块，守门 `unit/test_dist_paths.js`。
- `python scripts/gen_architecture_map.py`：再生成 `docs/ARCHITECTURE_MAP.md`（`--check` 自检）
- `python scripts/icon_check.py`：图标名引用一致性 · `python scripts/emoji_audit.py [--detail] [--file <p>]`：emoji 审计

### 数据与迁移（**默认 dry-run，`--apply` 才写盘；`--apply` 前先在司天里关掉该项目**）

- `npm run extract-data`：vault → `.sitian` 缓存
- `npm run audit-coverage [-- --write-report]`：提取覆盖率（只读）
- `npm run migrate-mapdata-keys`：mapdata 旧 key 清理
- `npm run migrate-vault-attrs -- --project <f.sitian> [--vault <路径>] [--from-cache]`：机器属性搬进项目文件
  （只补空 / 冲突交人 / **不动笔记**）
- `node scripts/migrate-ledger-v2.mjs --project <f.sitian> [--apply]`：剧本账本 v2（写前备份 + 写后读回校验）
- `node scripts/ledger-query.mjs --project <f> --at <年> --a <甲> --b <乙>`：某年两方什么关系
  （`--list` 清点；`--add @事件.json --apply` 录入）
- `node scripts/ledger-dryrun.mjs --project <f.sitian>`：**只读**回放 + 与落盘 `ownership` 逐省对拍（有冲突非 0 退出）
- `node scripts/vault-scan.mjs --vault <库根> --out <库外目录> [--geodata]`：**只读**归类
  （产物 `scan-report.json` + `待人工.md`；输出目录在库内会被拒绝）
- `npm run clean-cache-junk`：清 `.sitian` 缓存垃圾（删前自检引用 / 包围盒 / 子节点，备份落 `backups/cleanup-<ts>/`）
- `npm run prune-backups [-- --keep 5]`：备份轮转（留最近 3 份，超出的"复制 → 校验 → 删源"移到归档盘，**不删**）
- `node scripts/rearrange-furniture-sizes.mjs --project <f.sitian> [--apply] [--json]`：家具尺寸重排
  （只动家具、保持中心点、容差内不动、缺尺寸不猜）
- `node scripts/organic-borders.mjs --project <f.sitian> [--apply]`：**省界有机化**（默认 dry-run；
  只动相邻两省共用边界，先焊接交汇点再按链重建；写前备份 + 写后读回校验；打印"共享边界近直段占比"前后值）
- `node scripts/privacy-scan.mjs [--signature] [--self-test]`：隐私与署名扫描（发布门槛③，**必须 0 命中**；
  词表在 `scripts/privacy-terms.js`，明文不落库）
- `node scripts/quote-audit.mjs`（直角引号：界面 0 / 代码 0）·
  `node scripts/fix-quote-marks.mjs [--apply] [--scope src|tests|docs-live|docs]`

### 回归（**分层，不是每轮都全量**）

**日常（改一处代码）**：只跑 `node scripts/tests/unit/<改到的那个>.js` + 相关闸门（秒级）+
真机 A/B 截图。**不跑全量。**
**验收 / 发版点**：`python scripts/tests/run_tests.py` 全量 **189 用例**（用户 2026-12-07 拍板：
“全量全绿几万回都没用，该烂还是烂……浪费的大量时间和钱甚至能占总消耗的 30% 以上”）。

- 全量跑法：`python scripts/tests/run_tests.py [test_47 …]`，必须用系统 Python（Hermes 自带 venv 缺
  `websocket-client`）；它会先跑 `scripts/tests/unit/*.js`（**263 个**），失败计 1 个失败用例
  - 数据源默认是仓库内合成 fixture（用户改自己的世界观数据不会让用例变红）；对真实库跑加 `--real-data`
  - **退出码 3 = 环境没起来**（`store.nodes` 恒 0 / 页面被关掉 / 基线项目打不开），整轮中止并印横幅，
    不是产品结论；`--retry-env 1` 让它自己重建浏览器重来一次
  - 🔴 用例判定必须走 `lib/cdp.py` 的 `eval_json()`：`cdp.eval` 在 JS 抛异常时返回 `{'__err__':…}`，
    写成"没有 `fails` 字段就算通过"会**静默假绿**（真踩过，掩盖过生产缺陷）
- 单个 Node 单测：`node scripts/tests/unit/<name>.js`
- **验收夹具闸**：`node scripts/tests/tools/check_accept_fixture.mjs`（默认查 `build/accept-scene/scene-cells.sitian`：
  A1 每个环 `preSmoothed` 全量 / A2 省环数对 baseline / A3 内容指纹 / A4 `genDefaults` 没漂 / A5 `scene-alpha20` 禁止）。
  夹具重生成：`node scripts/tests/tools/make_cells_accept_scene.mjs`（省形参数取 `genDefaults.js` 单源；
  **验收截图只许用过了闸的夹具**，旧夹具 `scene-alpha20` 禁止再当验收证据）。

### 真机演练（**都会开真实窗口 / 独占端口，别和 `run_tests.py` 并行**）

> 完整清单（33 个演练 + 每个的判据与踩坑）见 [commands-and-gates](docs/agents-archive/commands-and-gates.md)
> 与 [redlines-detail](docs/agents-archive/redlines-detail.md)。这里只留**日常最常用**的几个。

| 命令 | 什么时候用 |
|---|---|
| `python scripts/tests/drill_scenario_pixels.py --tag <t> [--compare a b]` | 像素基线对拍。**只在验收/发版点重立**（见下「基线政策」）。**最近一次 = `v20261228a`**（`hash db5bb5c1` / `hashNoLabels 5947255d` / `riverHash cd38b1d4`；2026-12-28 发版点重立：UI 迁移落地后同机位重拍，主帧 1080×421 / 河层 1080×461，riverCount 1290）。作废：`v20261227a`（12-28，并行 UI 改布局失配）/ `v20261219a` / `v20261216a` / `v20261210a` / `v20261207d` / `v20261207c` / `v20261207a` / `v20261206f` 及更早。 |
| `python scripts/tests/tools/shot_real_project.py --zoom N --focus center` | 真实项目截图（只读）。**日常观感验收的主力**：同机位拍改前/改后两串，自己 `read_image` 看 |
| `python scripts/tests/tools/visual_regression_gate.py --check rd5758855` | **视觉回归闸**（2026-12-30 首立）：同项目（`测试地图-20261222.sitian` 只读副本）、同机位（fit + 2.5×），只比画布区域；对照 5758855（0.5.35 地图基线）基线，`changedPct > 0.05%` 或 `gt32Pct > 0.01%` → exit 1。立基线 `--save-baseline rd5758855`；改观感并读图确认后换新 tag，别原地覆盖。地图观感文件改动推送时凭据要带 `--visual rd5758855`（分支真身闸 P8 守） |
| `python scripts/tests/tools/probe_scale_frames.py --project <f> --key <k>` | 规模帧时间（开图 / 暖帧 / 平移 / 放大），性能账唯一入口 |
| `python scripts/tests/tools/probe_scale_frames.py --project <f> --key <k> --assert build/perf-baseline/v20261229a-<sample\|p3000>.json` | **性能闸**（2026-12-29 首立）：超基线 25%+2ms 或页面错误即退出码 1；改了渲染热路径 / 验收点必跑。基线 tag **v20261229a**（sample 360 省 / p3000 3000 省）；`--tolerance 0.25` 可调；重立只在验收/发版点。热路径改动推送时凭据要带 `--perf v20261229a`（分支真身闸 P7 守） |
| `python scripts/tests/tools/probe_toolbar_row_styles.py [--compare]` | 动工具栏 CSS 前留底、改完对拍（84 个按钮 computedStyle） |
| `python scripts/tests/drill_visual_suite.py`（= `npm run test:visual`） | 浮雕 / 星域 / 六浮层 / 像素基线，验收点一条命令五步 |

**基线政策（2026-12-07 用户拍板，取代旧口径）**：像素基线**只在验收 / 发版点重立**；日常观感改动用
**同机位 A/B 对照图**验收（`shot_real_project.py` 拍两串，回复里嵌并排图 + 一句该看什么）。
基线一天变几次等于没有基线 —— 同一天内不许出现两个基线 tag。


## 架构速查 (Quick Facts)

> 只放**慢变量**（几个月才变一次的事实）。历史条目在 `docs/agents-archive/`（见文末索引）。

- **六层视图链**（2026-12-26 删 domain 内的 system 层；单系 2D 详情已删，单系 3D 当唯一主视图）: world → domain → system_detail → planet → area → interior，对应组件 WorldSelector → GalaxyMap → SystemDetail3DView（3D 主视图壳，内嵌 System3DView）→ PlanetMap → AreaMap → InteriorView

- **store 结构**: `store/geodata.js` 是壳（defineStore + 装配），真实逻辑在 `store/geodataModules/` 9 个模块：mapDataEditing（最大）/ areaEditing / scenarioEditing / provinceEditing（省份归属标签网格）/ interior / search / spaceEditing / channelBrush（文化·宗教逐格通道笔刷）/ loreBinding（笔记↔节点稳定绑定，2026-11-02）

- **剧本集（2026-10-25）**: `scenario.group` + 项目级 `scenarios.groups`；一组 = 一条独立时间线，左栏/时间轴/播放/切片「全部剧本」都只取当前组；组判定/选项/计数单源 = `utils/scenarioGroups.js`（`test_146` / `unit/test_scenario_groups.js` 守）。删除组不删剧本，组内剧本退回默认组。
- **undo 纪律**: `store/undo.js` 的 `execute()` 内部立即调用 `command.redo()` 完成首次写入——数据修改必须放在 redo 回调内，禁止在 execute 之前手动改数据（会造成双写）

- **图标系统**: `src/renderer/src/components/Icon.vue`（152 个内联 SVG 图标）+ `src/renderer/src/utils/canvasIcon.js`（Canvas 矢量绘制适配），已替换全部 emoji（含 ScenarioMap 的 15 个地貌/标记预设：**预设里存图标名，不存 emoji 字面量**，双端各自渲染；旧数据里的 emoji 仍由 `drawIconOrEmoji` 的 fillText 兜底）；`python scripts/icon_check.py` 校验引用名均有定义

- **开发规则全集**: 60+ 条铁律与踩坑复盘（composable 接线、getState ref 解包、SFC 结构标签、发布验收等）在 Hermes skill `obsidian/sitian-development`，动代码前先加载；本文件不复制规则，防双源漂移

- **交互模式全集**: pan / move / draw / region / marker / route（含自动寻路=道路编辑器，Shift+J）/ settle / text / cluster / height / terrain / political / **relief（R）** / **river（Shift+R）** / **culture（Shift+C）** / **religion（Shift+G）**

- **文档权威顺序**: 代码 > `docs/ARCHITECTURE_MAP.md`（脚本生成部分）> 本文件 > `docs/guides/20261023/00-…`（指南包）> `docs/plan/SITIAN_GUIDE_DIGEST_20261023.md`（仓内对账）> 其余（历史，在 `docs/archive/`）

- **施工依据与断点**（`docs/plan/` 才有效；[`docs/archive/`](docs/archive/) 里的 14 份规划/交接件只作证据，别当施工令）：
  总入口 `docs/plan/PLAN_AUDIT_20261030.md`（阶段门 + 判据 + 已拍板）；接手按顺序读
  `docs/plan/BREAKPOINT_20261102.md`（当前断点）→ `docs/plan/STATUS_20261103.md`（现状一页纸）→
  `docs/plan/TEST_CHECKLIST_20261103.md`（逐项怎么测）。
- **动工具栏 / 面板按钮之前**先读 `docs/plan/HANDOFF_20261105_UIUX.md`（用户四条硬要求 + 十个真机坑）；
  工具栏怎么拆已定：`docs/plan/DECISION_TOOLBAR_SPLIT_20261106.md`。
- **动任何视觉之前**先读 `refs/SOURCES.md`（**抄源登记处**：产品/文档/图册级的台账，未登记 = 不存在）与 `refs/MANIFEST.md`（逐张图的**口径**：要抄的事实 + 吸收状态；只有 README/MANIFEST/SOURCES 入库，**图片一律 gitignore**；
  新增参看图必须写「要抄的事实 + 吸收状态」，否则下一轮等于没喂过）。
- 参照件（不是施工令）：`docs/guides/20261023/00-…`、`docs/plan/SITIAN_GUIDE_DIGEST_20261023.md`、
  `docs/plan/CHASSIS_BASELINE_20261023.md`、`docs/plan/INTEGRATION_AUDIT_20261030.md`。
- 415 省孤本 `<用户目录>\Documents\SiTianProjects\示例项目.sitian`（6.5MB / 415 省 / 13 剧本），施工前后各留底一份。


### 当前红线（一行一条；**明细与理由见 [redlines-detail](docs/agents-archive/redlines-detail.md)**）

> 这里只留「违反时会发生什么 + 谁在守门」。要动某一块时，先去归档查那一块的原文与踩坑记录。

- **无项目 = 只读**：落盘写必须过 `guardWrite()`；新增改世界观数据的函数要登记进 `store/writeGate.js`（`test_47`/`test_54` 守）。
- **画布 → 项目只有一个写者**（`projectStore`；`test_46` 守）。
- **保存诚实**：`persisted === true` 才说已保存到磁盘（`utils/saveStatusText.js` 唯一实现）。
- **不接入任何云端 AI**（硬承诺 2026-11-07）：`utils/disclaimer.js` 的 `LOCAL_ONLY_SUMMARY` 是唯一口径；条款变更须升 `DISCLAIMER_VERSION`（`test_disclaimer_copy.js` 守）。
- **结构不许变成填表门槛**：字段全可选、留空能用；推断不出进「待人工」，不许弹窗逼填。
- **按钮必须有名字、文案说人话**：纯图标按钮 = 0；可见文字里没有工程术语（`test_toolbar_ux*.js` 守）。
- **验收截图只许用当前生成器产出的夹具**：`check_accept_fixture.mjs` 过闸才当证据；`scene-alpha20` 禁止（A1/A5 守）。
- **改地图观感前先过视觉回归闸**：`visual_regression_gate.py --check rd5758855`（超阈值 exit 1）；推送凭据带 `--visual`（P8 守）。
- **省界平滑单源**（2026-12-30）：环的平滑只在生成器共边链做一次（`provinceGen/borders.js#smoothChain`，落库写 `preSmoothed`）；渲染端 `ringPointsForRender` 原样返回存储点，不再按点数（n≥64）/`fromGrid` 猜要不要再平滑（`test_ring_pins.js` 守）。
- **`ScenarioMap.vue` ≤5,762 行**（2026-12-08 瘦身后棘轮下调：6,120 → 5,762）；新东西进 `scenario/panels/` 或 `scenario/{layers,interaction}`；行组件样式必须 `:deep()`（`test_scenario_map_split.js` m1/m8、`test_scenario_map_slim.js` s1/s2 守）。
- **改观感就得让人看得见**：收工回复里嵌「改前/改后」对照图 + 一句该看什么；只报 hash / 只列路径 = 没给证据。
- **栅格只当缓存，不当内容**：决定“你看见什么颜色”的别用栅格（浮雕底 / 海深云状 / 湖面 / 立体阴影都要先问是否必要）；只许加速的（视口块 / 省色块位图 / 底图烘焙）保留。政治档已有 c13/c14 守门，其余档未立（见归档 §〇）。
- **派生字段只许单向**：画布算出来的（占地 / 坐标）以画布为准，不许从项目实体写回（见归档 §四）。
- **分支只有一条真身**：`origin/main` = 已发布段，HEAD = 线末端；禁止 `git branch -f main <开发线>`（`check-branch-state.mjs` / `test_branch_truth.js` 守）。
- **同一能力只许一份实现**：两份实现不会报错，只会“改一处另两处不变”。
- **方寸：结论写任务卡，不写执行日志**；日志只读。
- **问之前先查档**：`docs/plan/DECISIONS_20261104.md` / `LICENSE` / `README.md` / 本文件里已有拍板的不许再问。
- **直角引号 `「」` 不是中文标点**：新写的代码/文案/注释一律用 `“ ”`（`test_quote_marks.js` 直接跑 audit 断言 0/0）。
- **「涂归属」只改势力归属**，不改省界形状（`test_131`/`test_120` 守）。
- **两本账不双写**：`changeEvents` 只记归属、`timelineEvents` 只记关系（`test_132` 守）。
- **读料必须只读**：扫库一律 `write:false`，产物落库外（`test_vault_classify.js` 守）。
- **库的目录习惯不许写进代码**：`containerDirs` 默认空 = 不猜（`test_import_preflight.js` 守）。
- **重新导入按 `sourcePath` 认亲**，只更新机器字段，保留 `name`/`coordinate`/`uuid`（`test_58` c3 守）。
- **对账 / 重连层（C2）保留**：砍联动时不许连带删 `vaultRelink.js` / `scanBrokenLinks`（见归档 §六）。
- **空值不落盘 + 实体上没有完成态字段**（`test_entity_empty_values.js` 守）。
- **判湖要读降水**，别只看几何（`test_lake_climate.js` 守）。
- **动界面前先读样板房**：先读 `src/renderer/src/showroom/README.md`（含“并行施工边界”：共享基座冻结、模块会话只改自己卡上的文件、用 `--scan` 自检），再读对应样板 `.vue` 的文件头（唯一真源），以样板为准；旧 `docs/plan/UI_BASE_20261227.md` 只作历史。
- **不要整读大文件**：`ScenarioMap.vue` / `PlanetMap.vue` 先 `grep` 定位再读窗口。

### 索引：历史条目去哪了

`AGENTS.md` 只留**慢变量 + 红线 + 命令清单 + 索引**；每一轮的"改了什么 / 踩了什么坑 / 判据是什么"
按主题归档在 `docs/agents-archive/`（**原文未改**）。**需要细节时只读对应那一份**，不要通读全部：

| 主题 | 什么时候读它 | 文件 |
|---|---|---|
| 命令与演练台账 | 某个命令 / 演练的读数、踩过的坑、判据细节（像素基线、规模探针、各真机演练、发布门槛） | [commands-and-gates](docs/agents-archive/commands-and-gates.md)（2026-11-29 版原文，67 KB） |
| 卡顿与性能 | 帧间隔 / 基帧缓存 / 空间索引 / 自动保存占住主线程 / 测量方法 | [perf-jank](docs/agents-archive/perf-jank.md)（3 条） |
| 河流与地形 | 河流画法与橡皮 / 河网路由 / 地形推演 / 高度图与笔刷 / 海岸线 / 地形注记与沿路径排字 / 缩放分层 / 汇流台阶 / 粗格图等深线 | [map-river-terrain](docs/agents-archive/map-river-terrain.md)（31 条） |
| 省份与顶点 | 省份绘制与布尔 / 顶点与共边 / 骨架吸附 / 框选与分割 / 省界观感 | [map-province](docs/agents-archive/map-province.md)（11 条） |
| 底图与导入导出 | .map 导入 / 参考图 / 标记与聚落 / 道路 / 导出 / 底图编辑模式 / 导出地形底图 | [map-basemap](docs/agents-archive/map-basemap.md)（8 条） |
| 项目文件与保存链 | 写闸门 / 快照 / 落盘与恢复 / 只读 / 备份 / 退出落盘 / git 同步 | [project-save](docs/agents-archive/project-save.md)（12 条） |
| 剧本与时间轴 | 剧本装载语义 / 时间切片 / 态势 / 卡片墙 / 标注与事件 | [scenario](docs/agents-archive/scenario.md)（12 条） |
| 视图层 | 星系·星域·行星·区域·室内 / 图层开关 / 拖拽与命中 / 画布单位与淡出 / **星系 3D 观景（three 动态加载）** | [views](docs/agents-archive/views.md)（8 条） |
| 知识库与数据 | 提取 / 迁移 / 坐标 / fixture 专名 / 笔记重连 / 实体 id | [vault-data](docs/agents-archive/vault-data.md)（10 条） |
| UI 与测试工具 | UI 基座 / 免责声明 / 图标与配色 / 测试纪律 / 演练 / 方寸联动 | [ui-tooling](docs/agents-archive/ui-tooling.md)（11 条） |
| 规划与决策 | 排期定案 / 批次收口 / 阶段性取舍（当时的判断，不是现状） | [misc](docs/agents-archive/misc.md)（2 条） |

> 归档是**历史**（"当时为什么这么做"）；当下口径以代码 + 回归用例为准（下面「锚点」就是为此）。
> 检索用 `grep -rn "<关键词>" docs/agents-archive/`，不要整读。

### 锚点（读文档后先核对 2-3 个，不符以代码为准）

| 锚点 | 期望值 | 核对方式 |
|---|---|---|
| 测试用例数 | 189 | `ls scripts/tests/cases/test_*.py \| wc -l` |
| Node 单测文件数 | 263 | `ls scripts/tests/unit/*.js \| wc -l` |
| store 模块数 | 9 | `ls src/renderer/src/store/geodataModules/` |
| App.vue 异步面板 | 27 | `grep -c defineAsyncComponent src/renderer/src/App.vue` |
| IPC handle 数 | 51 | `grep -c "ipcMain.handle" src/main/index.js` |

> 其余锚点（项目文件 IPC 10 / 同步 IPC 7 / 六层视图 6 / AGENTS 体积闸）见
> [commands-and-gates](docs/agents-archive/commands-and-gates.md)。


## 核心原则 (Critical Principles)

1. **Markdown 为唯一事实源**: 所有原始世界观数据仅存于 Obsidian 库的 Markdown 文件中。`.sitian/geodata.json` 仅作为坐标缓存加速编辑，可删除后重新提取。
2. **坐标数据不属于世界观**: 坐标是编辑器元数据，永远不写入原始 Markdown frontmatter，仅存在于 JSON 缓存层。
3. **布局确定性**: 画布节点的初始坐标必须在提取脚本中一次性确定（同心圆/网格算法），绝不在渲染循环中使用随机数。
4. **只渲染需要的层级**: 每个视图级别只绘制其直接相关的节点集合。
5. **世界生成只走 cells**（2026-12-03 用户拍板）：世界级入口只有 `store.generateWorld` → `generateCellsProvinces`；`generateLandmass` 只留 store 内部做局部重切，组件不得直接调（`test_single_world_generator.js` 4/4 守）。
6. **浮雕装载期解码**：`baseMaps[key].reliefCache` 的双档图在 `applyScenarioState`（装载期）就发起解码，不等画布第一帧；开图整幅浮雕烘焙应为 0 条（实测小档 17ms / 清晰版 20ms；退回“第一帧才解码”= 1568ms 起）。

## 六层视图架构

world→WorldSelector（世界卡片）· domain→GalaxyMap（星域，深空风格）·
system_detail→SystemDetail3DView（单恒星系，3D 主视图壳；内嵌 System3DView）·
planet→PlanetMap（行星表面，GIS 风格 `#1a2a3a`）·
area→AreaMap（区域多边形/道路/标记/建筑）· interior→InteriorView（楼层+家具）。

**两套绘制风格独立维护，禁止互相套用**：GalaxyMap 用 `galaxy/{sky,starArt,labels}.js` + `utils/galaxyLayout.js`
（画布与导出共用同一份，`test_117` 守）；SystemDetail3DView / System3DView 用 three（`spec3d`，按需动态加载 three@0.128.0）；
PlanetMap 用 `composables/planetDrawing.js`。层说明见 [views](docs/agents-archive/views.md)。

## 数据模型

`GeoNode` = `{ id（文件名标准化，UUID 稳定身份）, name, layer, layerLabel, parentId, tags[], sourcePath, coordinate{x,y} }`。
`layer` 取值：world / star_domain / galaxy / star / planet / moon / region / city / town / village /
building / facility / location / unknown。
坐标是编辑器元数据，**永远不写进 Markdown frontmatter**，只在 `.sitian` 的 JSON 层。

- `mapData[planetId]`: terrain / regions / markers / routes / textLabels / referenceImages（另有
  `areaZons`/`areaRoutes`/`areaMarkers`/`areaTextLabels` 与 `interiorData[buildingId]` 楼层+家具）
- `draft: true` = 司天内创建的暂存节点（无词条，虚线边框）

## 重要约束 (Important Constraints)

禁 `render()` 里 `Math.random()`（拖拽时节点乱动）；禁渲染循环改响应式状态（无限重渲染）；
禁前端直读写 Obsidian 文件（必须走主进程 IPC）；坐标拖拽必须 rAF 节流 + `fastMode`。

## 开发陷阱 (Pitfalls)

Vue 3 嵌套属性直接赋值丢响应式（要 `{...obj, [k]: v}`）；拆分 Canvas 绘制函数时样式常量必须一起迁移
（否则运行时 ReferenceError 断管线）；**读源码的用例必须先 `.replace(/\r\n/g, '\n')`**
（index 是 LF、工作树是 CRLF —— 2026-11-03 `test_simple_mode_contract` d3 真踩：切片匹配不到 → 空 →
判据假红，代码其实没坏）。

> 具体的坑（每条都带"当时怎么被发现的 + 判据"）按主题归档在 `docs/agents-archive/`：
> 例："引用未声明标识符"整类缺陷 → [ui-tooling](docs/agents-archive/ui-tooling.md)；
> 项目文件体积三个来源 → [project-save](docs/agents-archive/project-save.md)；
> 顶点共边的真实数据尾差 → [map-province](docs/agents-archive/map-province.md)。
> 其余 60+ 条铁律与踩坑复盘（composable 接线、getState 解包、SFC 结构标签、发布验收等）
> 在 Hermes skill `obsidian/sitian-development`，动代码前先加载；本文件不复制规则，防双源漂移。

## 术语表 (Glossary)

世界 → 星域（`star_domain`，虚线边界圆）→ 恒星系（`galaxy`，金色恒星标记）→ 恒星（`star`）/
行星·卫星（`planet`/`moon`）→ 区域（`region`，半透明色域）→ 聚落（`city`/`town`/`village`，实心图标）→
建筑（`building`，可下钻）→ 设施·地点（`facility`/`location`）。**航道**：星系间连接线，同星域实线、跨星域紫色虚线。
