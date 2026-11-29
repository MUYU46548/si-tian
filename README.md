# SiTian（司天）

本项目**在开发阶段使用 AI 辅助制作**；成品**不含任何 AI 功能、不接入任何云端 AI**（见下文「免责声明」）。

一个为世界构建者设计的**本地桌面应用**（Electron），用于可视化、编辑和迭代多层级的科幻 / 奇幻世界观地理设定。

它以 Obsidian 知识库为唯一事实源，通过**七层下钻视图**呈现地理层级，为 Markdown 附加可编辑的坐标元数据；画布为自研 Canvas 2D 渲染（不依赖外部地图库）。

> **双轨数据已接线（Phase 2.4）**：除知识库缓存外，司天还有一套**自有项目文件**（`.sitian`：实体树 + 剧本 + 地图 + 自动快照）。
> **打开项目 = 画布事实源切到项目文件**（实体树/航道/地图/剧本都读写项目文件，七层视图与全部编辑器照旧使用同一套工作内存）；**关闭项目 = 回到知识库工作态**（关闭前的状态原样恢复，不会"关掉项目画布就空了"）。
> **没有打开项目时是只读的**（`READONLY_WITHOUT_PROJECT = true`，2026-09-20 起）：画布照常浏览知识库数据，但一切落盘写与内存编辑都会被写闸门拒绝，界面上对应入口灰禁并写明去处（"新建或打开项目后即可继续编辑"）。

## 特性

- **七层下钻视图**：世界卡片 → 星域（GalaxyMap）→ 恒星系（SystemView）→ 单恒星系详情（SystemDetailView）→ 行星表面（PlanetMap）→ 区域（AreaMap）→ 建筑内部（InteriorView）
- **背景风格双轨**：星域图走深空风（渐变 + 星云 + 发光节点，可选 3D 观景按需加载 `three`）；行星表面走 GIS 工具风（纯色底 `#1a2a3a`，无星云无发光）——两套绘制逻辑独立维护
- **行星表面编辑器**：地形多边形、区域色域、聚落 / 地点 / 标记、道路与河流、文本标注、参考图校准、多选与批量排列、撤销栈历史面板
- **数据驱动编辑（v2 方向）**：高度笔刷 → 温度 / 降水 / 生物群系自动派生、河流生成、智能聚落选址（空间哈希 + 二叉堆，避开海洋高山）
- **地形生成（自建底图不必靠外部软件）**：按画好的陆地轮廓**推演**一份地形（多频段起伏 + 山脉走向 + 高原面 + 裂谷 + 洼地填平），同一笔里一起生成**分级河网 / 丘陵 / 湖 / 地形注记**并按真实纬度派生气候；另有**造陆**（圆润 / 长条 / 群岛预设）、**批量铺底**（Voronoi 无缝）、**折线切割**、分辨率升降与平滑。推演是起点，之后手改保留（同 seed 重生成会把你的手绘搬回去）
- **历史剧本（ScenarioMap）**：底图省份编辑（绘制 / 顶点 / 拆分 / 合并 / 油漆桶 / 笔刷建省）、势力色板、**势力谱系匹配 + 时间轴**（按年比例 / 等宽双轴向、EU4 式斜线占领变化图层、播放、**320ms 颜色过渡**，导出永不带过渡）、导出 SVG / PNG / 逐年切片 / `scenarios.json`
- **剧本集（多时间线）**：一个项目可有多条独立时间线（剧本集），左栏 / 时间轴 / 播放 / 切片都只取当前集；另有**跨集只读总览**（别组的剧本只看不改，要编辑要显式"切到这一组"）
- **两本账（归属与关系分开记）**：`changeEvents` 只记"某省某日归谁"、`timelineEvents` 只记"谁和谁、什么事、起止"；账本可回放、可查询（`scripts/ledger-query.mjs`："1350 年甲与乙什么关系"），**外交关系表**在剧本视图里可直接录入（起止颠倒会被整条拒绝，一条撤销退回）
- **Azgaar FMG 底图导入**（可选）：导入 `.map` 后可在行星地图叠加政治实体边界、自然区划轮廓、海岸线 / 山脊、文化 / 宗教区域作为绘画参考；不导入也能使用全部核心功能。重导时若出现并省冲突，**逐条三选一**（取某个旧省 / 合并 / 都不要），一条都不选就整单拒绝且零写入
- **项目文件（`.sitian`）**：项目面板（新建 / 打开 / 保存 / 备份 / 定位 / 关闭）+ 实体树（改名 / 删除 / 拖动改父级）+ 实体创建向导（按层级自动过滤层级、创建后给出结果卡片）+ 快照回滚（1 份基准 + ≤50 份增量 diff）；**打开项目即切换画布事实源**，项目侧与画布侧双向同步（**撤销 / 重做同样同步、同样落盘**）
- **读料桥（知识库 ↔ 项目）**：按标记 / 剧本名在库里搜笔记并绑定（笔记改名或移走后能检测断线并给可读的推荐候选，重连时 id 不变）；候选导入会先建成草稿节点，一条撤销收回
- **简易模式（四步画出第一张图）**：新建项目 → 选 / 造底图 → 画省份 → 导出，每一步只走既有入口，随时切回完整模式
- **数据安全**：知识库缓存自动备份（同一时间戳算一批，保留最近 3 批）、项目文件磁盘备份（同一目录，保留最近 3 份，开项目时另存一份会话基线）、退出 / 关项目 / 显式保存先落盘（失败会留在窗口并说明去处）、撤销 / 重做栈、写前完整性校验
- **系统集成**：系统托盘（最小化到托盘 / 单实例锁）、亮色 / 暗色主题、可配置动画 / FPS / 纹理、可选 Git 同步（快照 + 令牌加密保管）、自动更新（GitHub Releases）
- **发布与排障**：一键导出**诊断包**（版本 / 环境 / 配置摘要 / 最近日志 / 最近错误 / 项目计数 / **保存链分段耗时**，不含任何世界观正文，路径只留盘符）；仓内自带**示例项目**（72 省 / 4 势力 / 两段时代，复制到文档目录再打开，安装包目录只读）
- **免责声明（13 节）**：首次启动强制阅读并确认（滚动到底才可勾选、Esc 与点遮罩都关不掉、可「不同意并退出」）；条款声明了本软件的联网范围（仅「检查更新」与用户自配的 Git 同步两处）与数据安全边界，并**如实写明内置的自动保存 / 写前备份 / 会话基线 / 原子写盘等机制均不构成「数据不会丢」的保证**。随时可在「关于（F1）→ 免责声明」或「设置 → 通用 → 免责声明」重看；条款升版本后会再次要求确认
- **UI 基座（试点）**：Tailwind CSS 3（只出 utilities 层，不引 preflight） + shadcn-vue 组件源码（Button / Dialog / Card，基于 reka-ui），配色映射到司天主题 token；首个落地用例就是免责声明弹窗（真锁模态：焦点陷阱 + `aria-modal`）

## 技术栈

| 层 | 技术 |
|----|------|
| 桌面壳 | Electron 28 |
| UI 框架 | Vue 3 + Pinia |
| 构建工具 | Vite 5 |
| 前端画布 | 原生 Canvas 2D（无外部渲染库） |
| 数据格式 | Markdown + YAML frontmatter + JSON 缓存层（`.sitian/`） |
| 图标 | 内联 SVG 组件（`Icon.vue`）+ Canvas 矢量适配（`canvasIcon.js`），无 emoji |
| UI 基座 | Tailwind CSS 3（utilities-only，**不引 preflight**）+ shadcn-vue 源码组件（`components/ui/`，基于 reka-ui） |

## 快速开始

### 前置要求

- Node.js 18+ 与 npm
- **Microsoft Edge**（仅回归测试需要，headless 驱动）
- **系统 Python 3.10+**（仅回归测试需要，需 `websocket-client`；Hermes 等自带 venv 可能缺此包）
- 一个 Obsidian 知识库（含地理系统笔记与 `地理系统索引.md`）

### 安装与运行

司天现已支持开箱即用的**桌面端**，您可以直接从Release中下载最新版。

安装包未做代码签名，Windows SmartScreen可能提示"未知发布者"，选“仍要运行”即可。为了您的设备安全，强烈建议只从官方供应渠道下载本应用，并核对哈希值，使用可靠杀毒软件进行安全扫描。

[GitHub下载](https://github.com/MUYU46548/si-tian/releases/latest)

```bash
npm install

npm run dev          # 仅前端，端口 5180（浏览器里可用只读数据 + mock 写入）
npm run dev:watch    # 完整 Electron（推荐；有真实文件系统与持久化）
```

> 浏览器模式（`npm run dev`）下没有 Electron preload，写入一律返回失败、不落盘——它只用来调界面，不要用它判断"保存是否成功"。

### 常用命令

| 命令 | 说明 |
|------|------|
| `npm run dev` | 仅前端开发服务器（5180） |
| `npm run dev:watch` | 前端 + Electron（真实应用） |
| `npm run build` | 构建生产前端到 `dist/` |
| `npm run dist` / `dist:dir` | 打 Windows 安装包 / 仅解压目录（输出到**仓库外**：`%LOCALAPPDATA%\sitian-build\release`，脚本会打印路径；可用 `SITIAN_DIST_ROOT` 改） |
| `npm run extract-data` | 从知识库提取地理节点到 `<vault>/.sitian/geodata.json` |
| `npm run audit-coverage` | 提取覆盖率审计（只读；`-- --write-report` 落报告） |
| `npm run audit-project-size` | **项目体积审计（只读）**：正文 / 各顶层键 / 快照 / `.backups` 各占多少，并点名"哪条路径被重复存了很多份"（默认挑默认目录里最大的 `.sitian`；`-- --all` 列全部） |
| `npm run migrate-mapdata-keys` | 清理 mapdata 旧 key（默认 dry-run，`-- --apply` 才写盘） |
| `npm run migrate-vault-attrs` | 存量笔记的机器属性（层级 / 上层挂靠 / 地点类型）搬进项目文件（默认 dry-run 出清点表，`-- --apply` 才写盘；**只补空、不覆盖**，跑前请先关闭该项目） |
| `npm run clean-cache-junk` | 清理 `.sitian` 缓存垃圾（空名地形 / 空壳底图 / 测试残留节点；默认 dry-run，删前自检引用与包围盒） |
| `npm run test` | 回归测试（102 个 CDP 用例 + 26 个 Node 单元测试，见下） |
| `python scripts/gen_architecture_map.py` | 再生成 `docs/ARCHITECTURE_MAP.md` 的清单节（`--check` 自检） |
| `python scripts/emoji_audit.py` / `python scripts/icon_check.py` | emoji 审计 / 图标名一致性校验 |
| `python scripts/tests/drill_quit_flush.py` | **真机演练**：P1~P3 退出前落盘（强杀 / Ctrl+Q / 点 ×）＋ **P4 剧本基础操作**（建省 / 拖边界 / 右键删省 / 剧本增改删，每步读盘核对）；起真实应用与真实项目，会短暂开一个真实窗口。⚠️ P1~P3 要求**空项目**，有内容的项目请用 `--phase p4` |
| `python scripts/tests/drill_package_smoke.py` | **打包产物冒烟**：在打包出来的 `win-unpacked/resources/app.asar`（安装包里的同一份代码）上走「进历史剧本 → 返回世界选择」，断言卸载钩子不抛错（0.2.3 的 `provinceGridTimer` 崩溃只在卸载时发生）。带阳性对照（故意抛错验证探测器真的会响）；userData 隔离到临时目录，真实项目与日志零改动。先 `npm run dist:dir` |

### 首次启动

1. 启动应用 → **设置面板**（工具栏齿轮，或托盘图标右键）配置 Obsidian 知识库路径
2. 应用会提取地理数据并生成画布布局（缓存写进 `<vault>/.sitian/`）
3. 想脱库使用：工具栏「项目」→ 新建 `.sitian` 项目文件

> 第一次启动会先弹出**免责声明**（13 节）：需要向下滚动读完、勾选同意后才能进入。
> 点「不同意并退出」会关闭窗口。同意后可随时在「关于（F1）」或「设置 → 通用」里重看。

## 项目文件（`.sitian`）

司天的自有数据格式：**单文件 JSON**（实体树 + 航道 + 剧本 + 地图 + 快照），默认存放于「用户文档 / `SiTianProjects`」。

- **项目面板**：新建 / 打开 / 保存 / 备份 / 定位文件 / 关闭；列出目录内所有 `.sitian`；显示最近 5 份快照并可一键回滚（回滚走撤销栈）
- **实体树**：按父子缩进显示，支持**改名**（双击或行内铅笔）、**删除**（两段式确认，默认连带子实体）、**拖动改父级**（拖到某行 = 挂到它脚下，拖到顶部投放条 = 回到顶层；拖到自己或自己的后代会被拒绝）
- **实体创建向导**：填「名称 / 层级 / 父级」，层级下拉会**按父级自动过滤**（如父级是「世界」时只能建「星域」）；创建完成后给出**结果卡片**（该层级的下一步流程 + 「前往编辑」）
- **快照机制**：1 份基准 + ≤50 份增量 diff，**份数与体积双上限**（50 份 且 3 MB，超了从最旧的丢、最新那份永远保留；`maps` 不入快照，另有磁盘整文件备份 10 份兜底）

> **阶段说明**：项目文件与画布**已接线**——打开项目后画布上的增删改直接写进项目文件，实体树与画布是同一套数据；关闭项目即恢复打开前的知识库工作态。
> **无项目 = 只读已经翻开**（`READONLY_WITHOUT_PROJECT = true`）：11 条落盘入口全部带守卫 + 只读态 UI 灰禁（带能力说明），内存编辑也经 `undo.execute` / geodata 函数首行收口。把库内容带进项目的**唯一**路径是项目面板的「新建并导入知识库内容」；「从 Obsidian 重新提取」在任何可达状态下都不生效（无项目时被只读拦、项目态下是两套事实源混流）。

## 底图与剧本数据（Azgaar FMG，可选）

司天支持导入 [Azgaar Fantasy Map Generator](https://azgaar.github.io/Fantasy-Map-Generator/) 导出的 `.map` 文件：

| 图层 | 说明 | 显示方式 |
|------|------|----------|
| 政治实体边界 | 国家 / 省份边界 | 半透明虚线（`political` 模式下可点击编辑） |
| 自然区划轮廓 | 生物群系之间的边界 | 白色细线（marching squares 提取） |
| 海岸线 / 山脊 | 海平面等值线 + 高度梯度大的边 | 蓝色实线（海岸）+ 橙色虚线（山脊） |
| 文化 / 宗教区域 | 文化 / 宗教分布 | 半透明色块叠加 |

导入入口在剧本地图（ScenarioMap）工具栏；导入的省份 / 高度数据会同步到对应行星地图（`mapData[planetId]`）。

> ⚠️ FMG 的角色是「借海陆分布与现成轮廓」，省份 / 区域 / 文化最终仍以司天自己的编辑工具产出为准。

## 项目结构

```
src/
├── main/                    # Electron 主进程
│   ├── index.js             # IPC 路由、窗口管理、缓存备份
│   ├── config.js            # 配置（库路径 / 窗口模式 / 当前底图键 / 最近项目）
│   ├── tray.js              # 系统托盘
│   ├── updater.js           # 自动更新
│   ├── vault-watcher.js     # 知识库文件监听
│   └── handlers/            # 独立 handler（projectHandler：.sitian 文件 I/O，顶层不依赖 electron 以便单测）
├── preload/                 # 预加载脚本（暴露 window.sitianAPI）
└── renderer/                # Vue 3 前端
    └── src/
        ├── components/      # 视图与面板（七层视图、编辑面板、项目面板…）
        ├── composables/     # Canvas 绘制 / 交互逻辑
        ├── store/           # Pinia（geodata 壳 + geodataModules/ 模块、projectStore、writeGate、undo）
        ├── utils/           # 纯函数（几何、样式、schema、导出…）
        ├── workers/         # 派生计算 worker
        └── App.vue          # 视图路由与工具栏
scripts/
├── extract-data.js          # 知识库 → geodata.json
├── audit-coverage.js        # 提取覆盖率审计
├── migrate-mapdata-keys.js  # 缓存旧 key 清理
├── gen_architecture_map.py  # 架构地图再生成
└── tests/                   # 回归测试（cases/ CDP 用例 + unit/ Node 单元测试 + lib/ 客户端）
build/                       # 应用图标资源
docs/                        # 架构地图与设计文档（ARCHITECTURE_MAP.md 权威）
```

## 核心原则

1. **Markdown 为唯一事实源**：世界观原始数据只存在于知识库的 Markdown 文件
2. **坐标不属于世界观**：坐标是编辑器元数据，只进 JSON 缓存层，不写入笔记 frontmatter
3. **布局确定性**：画布节点初始坐标在提取脚本里一次性确定，渲染循环内不使用随机数
4. **只渲染需要的层级**：每个视图只绘制其直接相关的节点集合
5. **外部数据可选**：Azgaar `.map` 等第三方数据只是绘画参考，不导入也能用全部核心功能
6. **写操作单一闸门**：世界观数据的落盘写统一经 `store/writeGate.js` 判定（项目模式 / 知识库回退 / 只读）

## 快捷键

| 操作 | 快捷键 |
|------|--------|
| 搜索 | `Ctrl/Cmd + F` |
| 返回上层 | `←` 或 `Backspace` |
| 撤销 / 重做 | `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z` |
| 删除选中 | `Delete` |
| 关于面板 | `F1` |
| 设置面板 | `Ctrl/Cmd + ,` |
| 快捷键速查 | `Ctrl/Cmd + ?` |
| 拖拽画布 | `空格 + 拖动` |

编辑模式下还有大量单键工具（选择 / 绘制 / 顶点 / 拆分 / 合并 / 油漆桶 / 各类笔刷 / 河流 / 道路 / 标记…），完整列表见应用内 **快捷键速查** 面板。行星地图编辑态另有 `Shift + C`（文化笔刷）与 `Shift + G`（宗教笔刷）—— 涂抹期间滚轮调半径、`Shift + 滚轮` 调硬度，一次拖动等于一条撤销。

## 开发

### 回归测试

```bash
npm run test                      # 需要系统 Python（含 websocket-client）+ Microsoft Edge
python scripts/tests/run_tests.py test_48    # 只跑某个用例
```

两层基线，缺一不可：

1. **Node 单元测试**（`scripts/tests/unit/*.js`，跑在 CDP 用例之前）：主进程真实文件 I/O（`.sitian` 原子写 / 备份轮转 / 路径守卫 / **紧凑落盘**）、主进程模块接线不变式，以及**纯函数与静态守卫**（矢量布尔、Voronoi、省份压叠、快照体积与实体时间戳、免责声明、**全仓「引用未声明标识符」扫描**、**应用内手册骨架**）。CDP 用例里 `window.sitianAPI` 是 mock，**主进程落盘在 CDP 层零覆盖**，所以这层必须存在。
2. **CDP 用例**（`scripts/tests/cases/test_*.py`，Edge headless 驱动真实 Vite dev server + mock 数据）：导航、编辑、面板、渲染性能、剧本时间轴、项目文件、**项目↔画布接线**、**顶点压叠闸门与剧本清理**、**底图数据刷新与河流/道路落盘**等端到端行为。

判定口径：**CDP 用例全绿（当前 123 个）+ Node 单元测试（当前 39 个文件）全通过 = 基线完整**。

> 回归测试的 mock 会在页面加载前写入「已确认免责声明」的 ack（键名与版本号从
> `utils/disclaimer.js` 解析注入），否则首启阻断层会盖住整个界面、几十个用例一起变红。
> `test_83_disclaimer` 用 `sessionStorage` 的跳过开关清掉该 ack 并重载，专门验证阻断行为。

> 用例断言纪律：`cdp.eval` 在 JS 抛异常时返回 `{'__err__': …}`，判定一律走 `lib/cdp.py` 的 `eval_json()`；「没有报错字段就算通过」会造成静默假绿。

### 代码风格

- Vue 3 Composition API（`<script setup>`）
- Canvas 绘制函数与组件分离（`composables/`、`utils/`）
- 状态集中在 Pinia；世界观数据修改一律走 `store/undo.js` 的 `execute()`（首次写入放在 `redo` 内，防双写）
- 前端不直接读写磁盘：一切文件操作经 Electron IPC
- 测试选择器用 `title` / `data-testid` / class，**不用 emoji 文本**

## 致谢

- **[Azgaar Fantasy Map Generator](https://azgaar.github.io/Fantasy-Map-Generator/)** — `.map` 格式解析与海陆 / 轮廓数据的来源；**FMG 高度图生成器 / 14 套模板 / 格网 / 河网**按 MIT 移植（© Max Haniyeu / Azgaar），版权与许可见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)
- **[pdx-map-editor](https://github.com/Nianjiujiang/pdx-map-editor)**（永夜廿九，MIT）— 地图涂色交互的**设计参考**：「吸管取色 → 涂色刷」的键位模型，以及撤销栈按**差量 patch** 入栈、回放后重算派生集合的思路。
  ⚠️ **仅借鉴设计思路，未复制任何代码**；上游的 P 社地图数据与世界内容一律不进入本仓库（数据版权归 Paradox Interactive）。详见 [`版权与许可证.md`](版权与许可证.md) 「设计参考」一节
- **[Vue.js](https://vuejs.org/)** / **[Electron](https://www.electronjs.org/)** / **[Pinia](https://pinia.vuejs.org/)** / **[Vite](https://vitejs.dev/)** — 前端与桌面壳
- **[Noto Serif SC](https://fonts.google.com/noto/specimen/Noto+Serif+SC)**（Google，OFL-1.1）— 剧本地图衬线；完整许可证见 [`OFL.txt`](src/renderer/src/assets/fonts/OFL.txt)

## 免责声明

应用内提供**完整的 13 节免责声明**（文案单一事实源：`src/renderer/src/utils/disclaimer.js`）。

- **首启强制确认**：滚动到底才可勾选 → 才能点「同意并继续」；Esc 与点击遮罩都不会关闭；
  另有「不同意并退出」。这是「知情同意」真正有证据力的部分。
- **随时可查**：关于面板（F1）→ 免责声明；设置 → 通用 → 免责声明。
- **版本化**：条款实质变更时提升 `DISCLAIMER_VERSION`，下次启动全员重新确认
  （刻意不使用应用版本号 —— 发版 ≠ 条款变更）。
- **诚实口径**：第 2 节写明本软件**默认不联网、不接入任何云端 AI**：
  “司天默认不联网、没有账号、没有遥测，也不做用户行为统计，**不接入任何云端 AI**；
  联网只发生在你主动触发的地方（检查更新、你自己配置的 Git 同步）。”
  **没有任何 AI 功能**（没有 AI 助手、不接任何大语言模型、无后台自动调用）——
  这一条是硬承诺，不是“将来可选”；想加 AI 必须先重新拍板并升条款版本。
  （见 `src/renderer/src/utils/disclaimer.js` 的 `LOCAL_ONLY_SUMMARY`，
  `unit/test_disclaimer_copy.js` 守着这几处说法一致）；第 6 节如实列出内置的数据保护机制，
  并明确**这些都不构成“数据不会丢失或损坏”的保证**，同时给出风险清单与自行备份建议。

> 第 12 节（适用法律与争议解决）**保留占位符** `【待定：司法辖区】` —— 在填写完成前，
> 该条不构成对争议解决方式的有效约定。

## 许可证

[MIT License](LICENSE) © 2026 暮雨

随附第三方组件：**Noto Serif SC** 字体（OFL-1.1，完整许可证见 [`src/renderer/src/assets/fonts/OFL.txt`](src/renderer/src/assets/fonts/OFL.txt)）；
其余运行时/构建依赖清单见 [`版权与许可证.md`](版权与许可证.md)。打包分发时随包另附
`THIRD_PARTY_NOTICES.txt`、`THIRD_PARTY_LICENSES.txt`（逐包 487 个组件）、`LICENSE.txt` 与 `版权与许可证.md`。
清单由 `node scripts/audit-third-party.mjs` 生成，改依赖后必须重跑。

## 欢迎赞助

如果喜欢司天，欢迎来[爱发电](https://afdian.com/a/muyu46548B?utm_source=copylink&utm_medium=link)支持作者！

您也可以在爱发电获取示例项目相关资讯或部分作品资料。
