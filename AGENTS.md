# SiTian (司天)

为世界构建者设计的本地桌面应用（Electron 28），以 Obsidian 库（默认 `<库根>/`）为事实源之一，通过七层视图呈现世界观地理层级，为 Markdown 附加可编辑的坐标元数据，实现画布与笔记的双向同步。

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
- **打包**：`npm run dist` / `dist:dir` / `dist:publish` —— 产物落**仓库外**（`scripts/lib/distPaths.mjs` 是唯一实现，
  `SITIAN_DIST_ROOT` 可覆盖）。**不许**写进仓库、**不许**裸调 electron-builder、**不许**再开 `release-xxx/`
  （历史攒过 10 个目录 / 3.9 GB）；验包脚本问同一个模块，守门 `unit/test_dist_paths.js`。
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

### 回归

- `python scripts/tests/run_tests.py [test_47 …]` —— **185 用例**，必须用系统 Python（Hermes 自带 venv 缺
  `websocket-client`）；它会先跑 `scripts/tests/unit/*.js`（**168 个**），失败计 1 个失败用例
  - 数据源默认是仓库内合成 fixture（用户改自己的世界观数据不会让用例变红）；对真实库跑加 `--real-data`
  - **退出码 3 = 环境没起来**（`store.nodes` 恒 0 / 页面被关掉 / 基线项目打不开），整轮中止并印横幅，
    不是产品结论；`--retry-env 1` 让它自己重建浏览器重来一次
  - 🔴 用例判定必须走 `lib/cdp.py` 的 `eval_json()`：`cdp.eval` 在 JS 抛异常时返回 `{'__err__':…}`，
    写成"没有 `fails` 字段就算通过"会**静默假绿**（真踩过，掩盖过生产缺陷）
- 单个 Node 单测：`node scripts/tests/unit/<name>.js`

### 真机演练与闸门（**都会开真实窗口 / 独占端口，别和 `run_tests.py` 并行**）

| 命令 | 干什么 / 判据 |
|---|---|
| `python scripts/tests/drill_scenario_pixels.py --tag <t> [--compare <a> <b>]` | N1 像素基线：拍 / 对拍三枚指纹（整图 + 关标注 + 河层）。**改观感必须重立**并在这里写新 tag；当前 = **`v20261207c`**（`hash f3d33f58` / `hashNoLabels 2bb9844` / `riverHash d3ce2a38`，2026-12-07 立：**政治档默认平涂** —— 浮雕栅格不再默认叠在国色下面（`scenario/reliefMode.js` 是唯一判据，图层里勾“地形浮雕”才叠），A/B 16.8% 像素变、陆地饱和度中位 0.5472→0.6211；河层指纹随之变）。上一版 `v20261207a`（`665161b8 / 80efcf24 / c966d5ac`，近岸浅滩带 3px→6px）作废；再前 `v20261206f`（`5613d025 / ee79b940 / c966d5ac`，国名上限 30→52 + 默认水洗配色）作废；`v20261206e` 是**可选的实色+灰度浮雕 multiply** 风格（默认关，排障口 `window.__SITIAN_COUNTRY_SHADE__=true`），切换功能留大后期。旧的 `v20261206f` / `v20261206e` / `v20261206d` / `v20261206c` / `v20261206b` / `v20261206a` / `v20261204d` / `v20261204c` / `v20261204b` / `v20261204a` / `v20261203f` / `v20261203e` / `v20261203a` / `v20261129d` 作废（仅作历史对照，不作当前基线） |
| `python scripts/tests/tools/probe_scale_frames.py --project <f> --key <k> [--profile] [--profile-open]` | 规模帧时间（开图 / 暖帧 / 平移 / 放大），**性能账唯一入口** |
| `node scripts/tests/tools/make_bench_project.mjs --provinces N --grid G` | 造压测项目（1 万 / 2 万省） |
| `node scripts/tests/tools/probe_snapshot_depth.mjs` | 快照能退几步（**只读**真实项目，逐份 restore 核对内容） |
| `python scripts/tests/drill_visual_suite.py`（= `npm run test:visual`） | 浮雕 / 星域 / 六浮层 / 像素基线，一条命令五步 |
| `python scripts/tests/drill_scenario_overlays_visual.py`（= `npm run test:overlays`） | 六块浮层逐块 9 条视觉判据 + 截图 |
| `python scripts/tests/tools/shot_real_project.py --zoom 6 --focus longest` | 真实项目截图（**只读**；`--set` / `--dump-rivers` 排障口） |
| `python scripts/tests/tools/shot_planet_ux.py [--view area]` | 行星 / 区域工具栏真机（文字有没有被裁、坞宽、不横向压住画布） |
| `python scripts/tests/tools/shot_settings_panel.py [--view header]` | 设置面板 / 顶栏真机几何与溢出 |
| `python scripts/tests/tools/probe_toolbar_row_styles.py [--compare]` | 工具栏 84 个按钮 computedStyle 留底 / 对拍 |
| `python scripts/tests/drill_moved_panels_visual.py` + `tools/diff_panel_shots.py` | 面板搬家留影 + 搬前/搬后逐像素判 |
| `python scripts/tests/drill_quit_flush.py [--phase p1|p2|p3|p4|all]` | 退出落盘真机（p4 = 剧本专用；纯 UI 驱动 + 读盘核对） |
| `python scripts/tests/diag_t2_save.py` | 保存链诊断（能读 `dirty/saveStatus/lastError`；工作副本） |
| `python scripts/tests/drill_reimport_019.py` | 019 重导真机（冲突拒绝 / id 直配 / 一次 undo 回基线） |
| `node scripts/audit-reimport-019.mjs` | 019 数据侧**只读**审计（映射 / 归属 / 事件守恒） |
| `python scripts/tests/drill_final_acceptance.py` | 终验自测链（副本制 + 三步齐 + 手感五件，产物 `build/final-acceptance/`） |
| `python scripts/tests/drill_room_materials.py` | 房间材质 / 吊顶（2D + 3D，20 条判据） |
| `python scripts/tests/drill_diplomacy_overlay.py` | 外交浮层直判（必须在 DOM、收起“更多”后仍在） |
| `python scripts/tests/drill_diplomacy_write.py`（= `npm run test:diplomacy-write`） | 外交关系可写端到端（面板 → 磁盘 → Ctrl+Z 回基线） |
| `python scripts/tests/drill_note_binding.py`（= `npm run test:note-binding`） | 标记 ↔ 资料笔记绑定（含"找不到了"反向探针） |
| `python scripts/tests/drill_era_smooth.py`（= `npm run test:era-smooth`） | 演变过渡（中间色 / 末样本 / 关掉过渡的负向探针） |
| `python scripts/tests/drill_owner_latency.py`（= `npm run test:owner-latency`） | 一笔涂归属的时延（松手同步段 + 到下一帧 + 中心像素真变了） |
| `python scripts/tests/drill_undo_latency.py`（= `npm run test:undo-latency`） | 撤销 / 重做的端到端时延 |
| `python scripts/tests/drill_sample_project.py` | 示例项目验收（副本 72 省 / 仓里原件 sha256 不变） |
| `python scripts/tests/tools/make_sample_world.py --provinces 72` | 重生成示例（真实 Electron + 隔离 profile；日志落 `build/sample-gen/`） |
| `python scripts/tests/drill_packaged_app.py`（= `npm run test:packaged`） | **验包**（asar 静态段 + 7za 取安装包 sha256 对拍 + 打包版真机） |
| `python scripts/tests/drill_diag_package.py` | 诊断包真机（真实解压核对两条目 / 无绝对路径） |
| `python scripts/tests/drill_sample_galaxy.py`（= `npm run test:sample-galaxy`） | 示例星系验收（自建临时世界） |

**源码 / 可读性闸门是单测，随回归一起跑**：`unit/test_toolbar_ux*.js`（剧本 / 行星 / 区域 / 20 个面板）、
`unit/test_icon_buttons.js`（全仓纯图标 = 0，基线棘轮）、`unit/test_quote_marks.js`（直角引号 0/0）、
`unit/test_scenario_map_split.js`（`ScenarioMap.vue` ≤6,120 行 + 浮层 / 样式单源）、
`unit/test_disclaimer_copy.js`（AI 条款口径）、`unit/test_privacy_scan.js`、
`unit/test_agents_md_budget.js`（**本文件 ≤ 48 KB**）、`node scripts/tests/tools/audit-undo-persist.js`（撤销落盘清点）。

## 架构速查 (Quick Facts)

> 只放**慢变量**（几个月才变一次的事实）。历史条目在 `docs/agents-archive/`（见文末索引）。

- **七层视图链**（全部已实现）: world → domain → system → system_detail → planet → area → interior，对应组件 WorldSelector → GalaxyMap → SystemView → SystemDetailView → PlanetMap → AreaMap → InteriorView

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
- **动任何视觉之前**先读 `refs/MANIFEST.md`（本地参照图库；只有 README + MANIFEST 入库，**图片一律 gitignore**；
  新增参看图必须写「要抄的事实 + 吸收状态」，否则下一轮等于没喂过）。
- 参照件（不是施工令）：`docs/guides/20261023/00-…`、`docs/plan/SITIAN_GUIDE_DIGEST_20261023.md`、
  `docs/plan/CHASSIS_BASELINE_20261023.md`、`docs/plan/INTEGRATION_AUDIT_20261030.md`。
- 415 省孤本 `<用户目录>\Documents\SiTianProjects\示例项目.sitian`（6.5MB / 415 省 / 13 剧本），施工前后各留底一份。


### 当前红线（跨模块、动手之前必须知道）

- **无项目 = 只读**：一切落盘写必须过 `guardWrite()`；新增"直接改世界观数据"的函数必须登记进
  `store/writeGate.js` 的 `MEMORY_WRITE_CALLSITES`（`test_47`/`test_54` 读源码反查）。
- **画布 → 项目只有一个写者**（`projectStore`）：`geodata` 只产出载荷、不碰磁盘、不 import projectStore
  （经 `store/canvasBridge.js` 通信，`test_46` 守）。
- **保存诚实**：`persisted === true` 才说「已保存到磁盘」；项目态只到 `staged`
  （`utils/saveStatusText.js` 是唯一实现）。
- **数据安全优先于手感**：退出 / 关项目 / 显式保存一律绕过自动保存的手势闸门（`utils/interactionGate.js` 口径①）。
- **不接入任何云端 AI（硬承诺，2026-11-07 拍板，推翻 2026-11-05 的“可选 AI”口径）**：
  `utils/disclaimer.js` 的 `LOCAL_ONLY_SUMMARY` 是**唯一口径**（默认不联网 / 无账号 / 无遥测 /
  只有“检查更新 + 自配 Git 同步”两处联网 / **不接入任何云端 AI**）。`AI_STANCE` 已删除，
  **不许再写“将来若提供可选 AI”/“显式开启”/“自带密钥”这类留回头路的话** —— 想加 AI 必须重新拍板 + 升条款版本。
  条款实质变更必须升 `DISCLAIMER_VERSION`（当前 **1.2.0 / 2026-11-07**，老 ack 才会失效）。
  守门：`unit/test_disclaimer_copy.js`（7 条 + 三条负向探针，**判据方向与 1.1.0 那一版相反**）。
  理由记在方寸卡：当初让路的唯一理由是“没 AI 想不出怎么提取设定”，而自动提取已被砍（2026-11-07）。
- **不许把结构变成填表门槛**（2026-11-07 用户提醒；读料 / 模板 / 分类类工作的红线）：
  模板、字段、类型**一律可选**，留空必须能用 —— 缺 `层级` 靠路径与文件名兜底，缺 `上层区域` 靠双链/路径推断，
  推断不出进“待人工”清单交人补；**不许弹窗逼填，不许“字段不全就不能保存 / 不能入树”**。
  新建条目允许“先有名字、后补字段”；读料（`vault-scan` / `vaultClassify`）的产物同样只是**候选**，
  确认权在人。理由：同类产品（World Anvil 的 Autolinker + to-do、Novelcrafter 的 Codex 提及识别）
  走的都是“先写，再连，缺口交给人”，不是“先填表再进世界”。
  **未写引用不算待人工**（2026-11-07 用户：“那个词条是我根本没空写，等我全写完要三年”）：
  frontmatter 指向库里还没有的条目时，按 **Obsidian 未解析链接**对待 —— 单列“未写引用”
  （`report.unwritten`，`geo` 行带 `parentUnwritten`），**不进 `needsHuman`、不弹窗、不挡任何操作**。
  待人工只放“机器判不了、要人给一句话”的（分类信号全无 / 坏 YAML），不混入“人还没写”。
  读料桥本来就会按索引文件造出世界节点（例：`粘土世界` 在 `01 索引/地理系统索引.md` 里，
  4 个星域挂在它下面），所以**结构不缺，缺的是内容**。
- **按钮必须有名字、文案必须说人话**（2026-11-05 用户拍板：“不要再让我看到一大堆乱七八糟的按钮和
  根本看不懂的文字”）：① 工具栏/面板里的按钮**不许只有图标**（只有 `title` 不算 —— 要悬停才知道，
  用户实测“找了五分钟没找到”）；② 用户可见文字里不许出现**工程内部术语**
  （`provenance` / `落库` / `单源` / `格距` / `回执` / `幂等` / `N3a` / `φ`），第三方产品名
  （Azgaar / FMG）只在**导入向导这类确实需要指路**的地方保留。守门：`unit/test_toolbar_ux.js`（剧本视图）、
  `unit/test_toolbar_ux_planet.js`（行星）、`unit/test_toolbar_ux_area.js`（区域）、
  `unit/test_toolbar_ux_panels.js`（面板类 **20 个**组件：对象列表 / 节点详情 / 地点簇 / 缩放 / 小地图 /
  设置 / 项目 / 建筑内部 / 派生 / FMG 模板 / 造陆 / 图层 / **剧本视图整页 + 七个拆出来的子视图**
  （含省份/标记属性面板），另含“行内操作不许退回悬停才出现”——口径是
  **任何 `*-row-actions`**，不许只写 `.row-actions`，那样 `.pp-row-actions` 同病却全绿；术语白名单
  `jargonAllow` 只给 FmgPanel 放 `FMG`/`Azgaar`、给 ScenarioMap 放 `Azgaar`（.map 导入指路），别顺手扩大）；
  **`ScenarioMap.vue` 的行数闸门 = ≤6,120**（`unit/test_scenario_map_split.js` m1；历史 8,554 → 6,625 → 6,611 → 6,301 → **6,106 行**，2026-11-07 工具栏九步拆分收口）：
  往里加东西之前先想“能不能放进 `scenario/panels/` 或 `scenario/{layers,interaction}`”；
  拆出去的浮层**样式跟着组件走**（m7 守着双源，唯一例外是 `.scenario-map-container.xxx ...` 这种
  容器级规则 —— 它靠父 scope id 命中子组件根节点，搬走反而失效）；
  **两个组件共用一套样式就写一份 `.css` 让两边 `<style scoped src>`**（省份/标记面板的 `props-panel.css`），
  别各抄一份；**跨组件抓 DOM 会静默拿到 null**（父组件的 `ref` 指向子组件里的 `<input>` 时），
  要用 `defineExpose({ focusName })` 让子组件自己负责；
  子视图统一放 `src/renderer/src/scenario/panels/`，`scripts/tests/lib/rsrc.py` 会把该目录并进
  “渲染层源码”，不并进去源码闸门会在搬家当天假红；**闸门跟着代码走但不许放宽**：
  组件里拿到的是 prop（`readOnly` / `baseMaps`）时，源码闸门除了认新写法，
  还要反查“父组件确实把 `store.isReadOnly` / `store.baseMaps` 传进来了”；
  真机两张：`tools/shot_planet_ux.py`（18/18，工具坞 + 对象面板「文字有没有被裁」）与
  `tools/shot_planet_ux.py --view area`（10/10，区域工具栏 + 截图）；
  **搬家后的视觉留影**：`drill_moved_panels_visual.py`（7 块面板逐一打开 + 按元素裁切截图）+
  `tools/diff_panel_shots.py`（搬前/搬后逐像素判 `identical / text-only / layout-shift`）——
  改 ScenarioMap 的浮层/面板时必须留这一组证据（scoped 样式搬家只在屏幕上现形）；
  **工具栏怎么拆已决断**：见 `docs/plan/DECISION_TOOLBAR_SPLIT_20261106.md`
  （按行拆 + 显式 props；**不用** `provide/inject`、**不把**状态搬进 store）；
  工具栏各行**共用** `scenario-map.css` 的 `.toolbar-row/.tool-group`，`m7` 的"老 class 不许留在主表"
  不适用于它们 —— 别再给工具栏行抄一份 CSS；改其它视图时照此扩一张「每个按钮都有文字」的判据。
  **2026-11-07 九步已全部落地**：`scenario/panels/toolbar/` 下 15 个行组件 + `settings/` 下 14 个设置组，
  每步都留了“搬前/搬后真机 computedStyle 对拍 0 差异”的读数（累计 12 档 / 250 条）。
  🔴 **但共用样式必须写成 `:deep(类)`**（2026-11-07 真机抓到）：`<style scoped>` 的父 scope id
  **只贴在子组件根节点上**，行拆进 `scenario/panels/toolbar/*.vue` 后，根**里面**的
  `<button>`/`<label>`/`.tool-group` 一条父表规则都拿不到 —— 试点那 3 个按钮当场退回浏览器默认样式
  （h=23px / Arial / 白底），而源码闸门与浮层视觉演练**全都看不见**。两条硬规矩：
  ① 写 `:deep(类)`（编译成 `[data-v-父] 类`，与原 `.类[data-v-父]` 等权重）；
  ② **`:deep()` 前不加 `.scenario-toolbar` 之类的前缀**（多一个 class 会改变优先关系，
     实测把 `.back-btn` 的 padding 顶掉了；唯一例外是 `.scenario-toolbar :deep(button)`，不加限定会命中整个视图）。
  守门 = `unit/test_scenario_map_split.js` 的 m8/m8b（负向探针验过）；
  **动工具栏 CSS 一律先跑 `tools/probe_toolbar_row_styles.py` 留底、改完 `--compare` 对拍**
  （84 个按钮的 computedStyle + 尺寸，别靠"看起来一样"）。
- **改观感就得让人看得见**（2026-11-08 用户：“所以你的截图呢？我这边一张图都看不到”）：
  像素基线 / 侵蚀 / 河流 / 地形 / 工具栏这类**图形**改动，收工回复必须**把对照图嵌进消息**
  （`![说明](<build/xxx.png>)`）+ 一句“这张图里该看什么”；落盘的图放 `build/<主题>/`（已 gitignore）。
  **只报 hash、只列文件路径 = 没给证据** —— hash 证明的是“没变”，证明不了“变好了”；
  对照图要**并排/上下**放，单张“好看的新图”看不出改了什么。看图之后要写下“图里我确认了什么、
  没确认什么”（例：侵蚀那张图能看到河更长，但看不到平行条纹变好 —— 与扇状度 0.893→0.899 一致）。
- **画布算出来的派生字段只许单向**（2026-11-16，A21 建筑占地 `footprint`）：由画布算出的字段
  （占地 / 坐标）以**画布为准**；项目实体里那份只是保存时刻的快照，`entityNodeFields` /
  `refreshEntitiesFromProject` **不许把它写回画布**（`watch(entities)` 是 `flush:'sync'`，
  一次在途保存就能把刚撤销的值改回去 —— 真机实测：撤销瞬间字段 924、0.9s 后变回 1224，
  而墙已经回到 924，界面靠 `readFootprint` 兜底才没显示错数）。派生字段若要带缓存，
  必须同时有**指纹**（几何算出来的 stamp）+ **唯一刷新点** + **读侧现算兜底**，三条缺一条就会陈旧。
- **分支只有一条真身**（2026-12-07 用户原话：「我需要再次确认，能不能保证以后不再出现乱改分支分不清情况的现象」）：
  `origin/main` 是**已发布**的那一段，HEAD 是**线的末端**；任何本地分支要么 = HEAD、要么是它的祖先；
  旁支只能进 `scripts/lib/branchTruth.mjs` 的白名单（并在旁边写理由）。**禁止 `git branch -f main <开发线>`**
  —— 历史上 `main` 被这样硬指过 11 次，于是「main 已同步」只对本地成立、没人说得出哪条是真的。
  闸门：`node scripts/check-branch-state.mjs`（开工/收工看一眼）；`--publish` 是推送前的闸
  （要求 `build/release/verified.json` 与 HEAD **同 sha**、有回归读数、有像素基线 tag、隐私 0 命中，
  即「推出去的就是跑过的那一份」）；`.githooks/pre-push` 会在 `git push` 时自动跑它
  （装一次：`node scripts/install-git-hooks.mjs`）。守门：`unit/test_branch_truth.js` 13 条
  （负向探针验过：第二条真身 / main 指别处 / 本地分叉 / 凭据对不上 都会红）。
- **同一能力只许一份实现**（画河几何、河宽换算、导出参考图、保存文案、`.map` 导入…）：
  两份实现不会报错，只会"改一处另两处不变"。
- **方寸：过程与结论写任务卡，不写执行日志**（2026-11-04 用户拍板）：`create_log` 的条目是**用户自己调度**用的，
  agent 写进去会把工作台搅乱（原话：“分不清哪个派了哪个做完了”）。做完事的留痕 = `update_task` 补正文 + `move_status`；
  新问题 = `create_task`。日志默认**只读**（除非用户明确要求）。
- **问之前先查档**（2026-11-04 用户拍板）：任何“要不要做 X / 选哪一档”的问题，先 `grep` 决策档
  （[docs/plan/DECISIONS_20261104.md](docs/plan/DECISIONS_20261104.md)、`LICENSE`、`README.md`、本文件）与代码，
  **已有拍板的不许再问**（2026-11-04 我把“免费开源”和“没有示例世界”两条写错，LICENSE 与 `sampleData.js` 都在仓里）。
  问卷/裁决题里的【现状】必须带一条本仓证据（grep 结果或文件路径）贴在题上。
- **直角引号 `「」` 不是中文标点**（2026-11-02 用户拍板）：界面文案、回执、注释都不许拿它当引用/强调，
  该用中文双引号 `“ ”` 与单引号 `‘ ’`（代码里的英文引号除外）。**新写的代码/文案一律不许再用**。
  **2026-11-03 已清完 product + 用例 + docs 非归档区**：`src/` + `scripts/` 共 **10,269 处 / 498 文件**、
  `docs/`（除归档）**864 处 / 21 文件**；`node scripts/quote-audit.mjs` 的「界面 0 / 代码 0」。
  清理器 `node scripts/fix-quote-marks.mjs`（默认 dry-run，`--apply` 才写，
  `--scope src|tests|docs-live|docs`，正则字面量行自动跳过交人工）。
  **红线有守门**：`unit/test_quote_marks.js` 直接跑 audit 并断言 0/0（负向探针验过：塞一个就红）。
  只剩 **docs 归档 1,559 处**（`agents-archive` 写着"原文一字未改"，按历史证据保留；要清用
  `--scope docs`，会一起改掉"未改"的承诺，先想清楚）。
- **「涂归属」只改势力归属**（2026-10-20）：日常行的 `ownerBrush` = 给碰到的省改 `ownership`
  （一笔一条 undo），**绝不碰省界多边形**；改省界形状是「底图编辑 → 改省界」（`provinceBrush`）。
  两个同名按钮曾让用户以为在"生造省份"——不要再合并回去（`test_131` / `test_120` 守）。
- **两本账不双写**（2026-10-22）：`scenario.changeEvents` 只记「某省某日归谁」，
  `scenario.timelineEvents` 只记「谁和谁、什么事、起止」。查归属走 `initialOwnership + changeEvents`，
  查关系走 `utils/scenarioEventLedger.js`；**不许**把归属复制进事件表（或反过来）——
  两份真值迟早漂移，且归属回放会被无关事件拖慢（`test_132` / `unit/test_scenario_event_ledger.js` 守）。
- **读料必须只读**（2026-10-22）：扫知识库（`vaultIndex.buildIndex` / `vault-scan.mjs` / `vault-classify-report`）一律 `write:false` / `writeCache:false`，**连 `.sitian` 都不碰**；要产物就写 `--out` 指定的库外目录。归类/推断只有一份实现（`scripts/lib/vaultClassify.js`），认不出就进「待人工」，不许默认成地点（`unit/test_vault_classify.js` 用库指纹快照守）。
- **库的目录习惯不许写进代码**（2026-11-08，用户原话：“这样永远只能我一个人用，不是通用的”）：
  “哪个目录算地名容器”是**每个库自己的习惯**，不许硬编码（上一版把 `02 场景地点` / `11 地理系统` /
  `杂项` / `移动设施` 写进代码，只有这台机器能用，已删）。规则是参数：
  `dirParentCandidate(path, { containerDirs, skipDirNames })`，**默认空 = 不猜**；给一次配置才生效
  （`config.json` 的 `geoContainerDirs` / `vault-scan --container`）；拿不到配置时只打印
  “建议当容器”的目录（`report.containerSuggestions`），**不许自动应用**。内置的只有语言层面的
  层级词（世界/星域/星系…）与占位名（待补充/未命名…）。
  守门：`unit/test_import_preflight.js` 第九条（不配置就不许猜）+ `test_124`（面板只填不保存）。
- **重新导入按 `sourcePath` 更新机器字段**（2026-11-08 用户选 A，**取代 2026-09-27 的 A-2**）：
  `mergeVaultPayload` 按源路径认亲 → 只更新 `layer` / `layerLabel` / `parentId` / `placeType` /
  `tags` / `wikilinks` / `status`；**保留** `name`（司天里改过的显示名）、`coordinate`、`uuid`、时间戳；
  载荷里没有的条目一个字段都不许动。别再按“机器属性一律以项目为准”改回去（`test_58` c3 段守着）。
- **对账 / 重连层（C2）保留，砍联动时不许连带删**（2026-11-08 裁决，依据
  [docs/plan/ANALYSIS_20261108_LORE_BRIDGE.md](docs/plan/ANALYSIS_20261108_LORE_BRIDGE.md) §九）：
  `utils/vaultRelink.js`（`detectBrokenLinks` / `scoreCandidate`）与
  `projectStore.scanBrokenLinks` / `relinkEntity` **留**。B/D 层（全库索引、内置阅读器、跳转、绑定 UI）
  将来要砍时，**它不是同一批东西** —— 搬家之后库一改名/一删笔记，只有它会把“项目里那条对不上库了”
  说出来；砍了它，“140 个实体搬进来”就变成“搬进来那天的快照，之后库怎么改司天都不知道”。
  守门：`unit/test_vault_relink.js` + `test_75_broken_link_relink`（改 tombstone / 候选打分别放宽）。
- **数据层两条判据：空值不落盘 + 没有完成态**（2026-11-08，报告 §3-2 / §3-3）：
  ① 实体落盘前过 `stripEmptyEntityValues()`（`utils/projectSchema.js`）—— `sourcePath: ''` /
  `parentId: null` / `tags: []` / 空坐标**不写进文件**；它只改磁盘形态，内存仍是完整形状，
  载入时 `validateProject` 把默认值补回来，所以读侧一行不用改。② 实体上**不许有**
  `complete` / `progress` / `missing` 这类完成度字段（“不许把结构变成填表门槛”的落地）。
  守门：`unit/test_entity_empty_values.js`（11 条，含“y=0 不是空值”与“塞 progress 必须红”两条探针）。
- **判湖要读降水，别只看几何**（2026-11-08）：`detectBasinLakes`（`utils/lakes.js`）只按面积/深度判湖，
  它不知道“水从哪来”—— 于是雨林里一个浅坑成湖、沙漠里一个更深的盆地反而不成湖。现在生成链在
  **气候刚算出来**的位置过一遍 `classifyLakesByClimate(lakes, prec)`（同一份 `lakes.js`）：
  降水 ≥ `minPrec`（默认 40 / FMG 0…100 标尺）→ 淡水湖**原样不动**（连字段都不加）；
  更干 → 面积门槛按缺水量放大（`minArea × minPrec/meanPrec`，封顶 `salineAreaFactor`），
  过不了门槛就丢掉，过了就标 `saline: true`，渲染层用咸青色 `SALT_LAKE_COLOR`
  （`ctx.salineLakes` 只在读地形的档上叠）。**只降级、不新建**；拿不到 `prec` 时行为一字不变。
  ⚠️ 默认值故意落在“常规地形什么都不改”的位置（暖和的地方降水恒 ≥60，只有寒冷内陆/高山湖区才低于 40
  —— 那正是现实里盐湖最密的地方），所以**不重立像素基线**；改 `LAKE_CLIMATE` 就要重拍。
  守门：`unit/test_lake_climate.js`（13 条，含“淡水湖同一个引用”“不给 prec 原样返回”“陆地格守恒”三条负向）。
- **不要整读大文件**：`ScenarioMap.vue`（**6,106 行**，2026-11-03 把 1,649 行样式搬到
  `scenario-map.css`，原来 8,554 行）/ `PlanetMap.vue`（4,559 行）是全仓最大的两个 SFC —— 先 `grep` 定位再读窗口
  （行数以 `docs/ARCHITECTURE_MAP.md` 为准；这条也是 token 成本的纪律）。
  `ScenarioMap` 的体量与浮层落点有闸门：`unit/test_scenario_map_split.js`（≤6,120 行 + 六个浮层各恰好一次 +
  模板 AST 祖先链里不许出现 `v-if="moreOpen"`，带负向探针）。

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
| 测试用例数 | 185 | `ls scripts/tests/cases/test_*.py \| wc -l` |
| Node 单测文件数 | 168 | `ls scripts/tests/unit/*.js \| wc -l` |
| store 模块数 | 9 | `ls src/renderer/src/store/geodataModules/` |
| App.vue 异步面板 | 25 | `grep -c defineAsyncComponent src/renderer/src/App.vue` |
| IPC handle 数 | 49 | `grep -c "ipcMain.handle" src/main/index.js` |
| 项目文件 IPC 通道数 | 10 | `grep -c "ipcMain.handle('project-" src/main/handlers/projectHandler.js` |
| 同步 IPC 通道数 | 7 | `grep -c "ipcMain.handle('git-sync-" src/main/handlers/gitSyncHandler.js` |
| 七层视图组件 | 7 个齐全 | `ls src/renderer/src/components/` |
| AGENTS.md 体积 | ≤ 48 KB（49152 字节） | `node scripts/tests/unit/test_agents_md_budget.js` |

## 核心原则 (Critical Principles)

1. **Markdown 为唯一事实源**: 所有原始世界观数据仅存于 Obsidian 库的 Markdown 文件中。`.sitian/geodata.json` 仅作为坐标缓存加速编辑，可删除后重新提取。
2. **坐标数据不属于世界观**: 坐标是编辑器元数据，永远不写入原始 Markdown frontmatter，仅存在于 JSON 缓存层。
3. **布局确定性**: 画布节点的初始坐标必须在提取脚本中一次性确定（同心圆/网格算法），绝不在渲染循环中使用随机数。
4. **只渲染需要的层级**: 每个视图级别只绘制其直接相关的节点集合。

## 七层视图架构

| 视图级别 | 组件 | 显示内容 |
|---|---|---|
| world | WorldSelector | 世界卡片选择 |
| domain | GalaxyMap | 星域总览：边界圆、星系聚簇、跨星域航道（**深空风格**：渐变+星云+发光节点） |
| system | SystemView | 域内恒星系聚合视图（读真 hyperlanes 数据，无假航道） |
| system_detail | SystemDetailView | 单恒星系：恒星居中 + 行星轨道 + 邻系箭头 |
| planet | PlanetMap | 行星表面：地形背景 + 聚落/地点（**GIS 工具风格**：纯色底 `#1a2a3a`，无星云无发光） |
| area | AreaMap | 区域地图：区域多边形、道路、标记、文本、建筑入口 |
| interior | InteriorView | 建筑内部：楼层切换 + 家具放置 |

> 两套绘制风格独立维护：GalaxyMap 用 `galaxy/{sky,starArt,labels}.js`（2026-11-01 内化自 SP-1025 原型，**画布与「导出 PNG(全图)」共用同一份**，`test_117` 守）+ `utils/galaxyLayout.js`（布局/配色/航道的唯一实现）；SystemView / SystemDetailView 用 `composables/spaceBackground.js`；PlanetMap 用 `composables/planetDrawing.js`。禁止互相套用。

## 数据模型

```typescript
interface GeoNode {
  id: string;             // 文件名标准化（UUID 稳定身份，重提取不变）
  name: string;           // 显示名称
  layer: string;          // world | star_domain | galaxy | star | planet | moon | region | city | town | village | building | facility | location | unknown
  layerLabel: string;     // 中文标签
  parentId: string | null;
  tags: string[];
  sourcePath: string;     // Obsidian vault 相对路径
  coordinate: { x: number | null; y: number | null };
}
```

- `mapData[planetId]`: terrain / regions / markers / routes / textLabels / referenceImages
- `areaZons`/`areaRoutes`/`areaMarkers`/`areaTextLabels`: 区域级编辑数据（mapdata.json）
- `interiorData[buildingId]`: 楼层 + 家具
- `draft: true`: 司天内创建的暂存节点（无 Obsidian 词条，虚线边框）

## 重要约束 (Important Constraints)

- **禁止**在 `render()` 函数内使用 `Math.random()`——会导致拖拽时节点乱动
- **禁止**在渲染循环中修改响应式状态——Vue 会触发无限重渲染
- **禁止**在前端直接读写 Obsidian 文件——必须通过 Electron 主进程 IPC
- **坐标拖拽**必须使用 rAF 节流 + `fastMode`（拖拽时跳过光晕、渐变、标签渲染）

## 开发陷阱 (Pitfalls)

- Vue 3 ref 嵌套属性直接赋值（`obj[key]=value`）会丢失响应式，必须创建新对象（`{...obj, [key]: value}`）
- Canvas 绘制函数拆分时，辅助函数和样式常量必须随函数一起迁移，否则运行时 ReferenceError 导致渲染管线断裂
- **读源码的用例必须先归一化换行**：本仓 index 是 LF、工作树是 CRLF（git autocrlf），用 `'\n}\n'` 之类
  切片会**匹配不到 → 切片为空 → 判据假红**（2026-11-03 `test_simple_mode_contract` d3 真踩：一次 `git checkout`
  把文件还原成 CRLF 就红了，代码其实没改坏）。读文件后一律 `.replace(/\r\n/g, '\n')` 再做字符串判据。

> 具体的坑（每条都带"当时怎么被发现的 + 判据"）按主题归档在 `docs/agents-archive/`：
> 例："引用未声明标识符"整类缺陷 → [ui-tooling](docs/agents-archive/ui-tooling.md)；
> 项目文件体积三个来源 → [project-save](docs/agents-archive/project-save.md)；
> 顶点共边的真实数据尾差 → [map-province](docs/agents-archive/map-province.md)。
> 其余 60+ 条铁律与踩坑复盘（composable 接线、getState 解包、SFC 结构标签、发布验收等）
> 在 Hermes skill `obsidian/sitian-development`，动代码前先加载；本文件不复制规则，防双源漂移。

## 术语表 (Glossary)

- **世界**: 顶层容器，`layer: "world"`
- **星域**: 世界下宏观区域，`layer: "star_domain"`，虚线边界圆
- **恒星系**: `layer: "galaxy"`，金色恒星标记
- **恒星**: `layer: "star"`（system_detail 层中心天体）
- **行星/卫星**: `layer: "planet"` / `"moon"`
- **区域**: `layer: "region"`，行星表面半透明色域
- **聚落**: 城市/城镇/村庄，`layer: "city" / "town" / "village"`，实心图标
- **建筑**: `layer: "building"`，可下钻进入建筑内部
- **设施/地点**: `layer: "facility" / "location"`
- **航道**: 星系间连接线，同星域实线，跨星域紫色虚线
