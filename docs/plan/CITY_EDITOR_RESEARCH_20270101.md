# 城市编辑器预规划：同类取证与抄源对齐（2027-01-01）

> 用途：正式跑方寸规划之前的资料底账。本轮**不改代码、不开施工单、不写问卷/决策**。
> 现状按 2027-01-01 工作区实查（HEAD `c5bc4d8`，城市线最后提交 `0c44724`）；外部事实按文末链接当日核对。
> 已定口径没变：**生成底稿 + 少量编辑 + 导出**（2026-12-14 路线）；**“画起来手感比 Windows 画图强……画出来的东西和生成的东西不能是两套不同的东西……落笔就是数据，停笔就是地图”**（2026-12-07 毕业判据 Q2 原话）。

## 0. 我的判断（先说结论）

1. **不另起炉灶：编辑器在 CityCanvas 上长。** 它已是 cityDoc 的原生编辑器（浏览/生成/编辑三态、12 个工具、顶点编辑、锁定、20 步快照撤销），这一轮缺的是“长时间干活”的基本盘，不是重写。
2. **数据只认 cityDoc。** 生成、手画、重生成、导出同一份数据：`cityEdit.js` 纯函数改 doc；“手改”靠 `locks`（图层/对象/街区）与 `cityLock.mergeRegenerated` 硬锁保护；MapLibre 的 source 只是渲染投影。
3. **双画布分工不动。** MapLibre 是画纸，Canvas2D 透明叠层是手（`CityCanvas.vue:1661` 起注释；地图 `interactive:false`、`preserveDrawingBuffer:true`；指针事件全由叠层画布接管，再把 view 同步成 MapLibre 相机）。**抄 mapbox-gl-draw / Geoman 的交互，不抄它们的运行时**——它们自己管 GeoJSON source，会把 cityDoc、锁、undo、重生成合并拆成两套状态。
4. **先“选择模型”，再谈新工具。** 单击选对象（已有）→ Shift 加选 / 空白框选（缺）→ 选中即出属性与操作（已有）→ 拖白点改形（已有）→ 再加几何操作。
5. **几何操作照 iD 抄，不发明词。** split / merge / continue / straighten / orthogonalize / rotate / scale / reflect / reverse / copy·paste / delete——这是“编辑体验不弱于绘图软件”的地基。
6. **吸附是手感第一杠杆。** 顶点/线段/交点吸附（QGIS 三种有各自的图标）+ 角度参考线 + 网格可关 + Alt 暂关（iD）。
7. **管理与安全跟上。** 多选批量、对象总览/筛选定位、图层透明度与重排、每动作一条 undo（带动作名）、破坏性确认、重生成保护锁定——同类都有现成做法。
8. **不碰观感、不碰生成器。** 底图和样式仍然是那条线的账；编辑器负责“选得中、改得动、看得懂”。生成器几何（断头路/桥衔接/POI 厚度）仍排在编辑器大动之前。

### 0.1 建议优先级（不是施工单）

| 序 | 能力 | 为什么（同类依据） | 主要落点 |
|---|---|---|---|
| P0-1 | 多选 + 框选 + 批量删除/锁定 | mapbox-gl-draw `boxSelect` 默认开、Shift 加选；iD Shift-click；FMG 总览批量锁/删 | `CityCanvas` 选择集从单个 `selected` 扩为 `selected[]`；`cityEdit` 加 `pickInBox` |
| P0-2 | 撤销/重做带动作名（并把历史上限和存法定下来） | 现在 20 步整份 `JSON.stringify` 快照；iD 有撤销重做；FMG 无全局 undo——别抄 FMG | `pushUndoSnap(label)` 已带 label，UI 没显示 |
| P0-3 | 变换手柄：多选框、旋转、缩放、镜像 | Geoman rotate/scale；iD rotate/scale/reflect；OFMP `object-transform-controls`（含长宽比/翻转/旋转方向） | 新纯函数 `transformObjects`；手柄画在叠层 |
| P0-4 | 吸附 + 角度参考线 + Alt 暂关 | QGIS vertex/segment/intersection 三态与图标；Geoman snapping；iD Alt 禁用吸附 | 新 `citySnap.js`（纯函数，可单测） |
| P0-5 | 几何操作第一批：拆分/合并/续接/拉直/正交化/简化 | iD `modules/operations/*` 16 个词；每个操作带前置条件 | `cityEditOps.js`，每操作一条 undo |
| P1-1 | 数值属性（坐标/长度/角度/宽度）+ 方向键微移 | iD nudge（Shift+方向键）；OFMP property-panels | 右抽屉 + 输入框 |
| P1-2 | 对象总览/按层筛选/定位/全选同类/批量 | FMG Routes/Zones Overview；OFMP `object-search.js` | 一个抽屉浮层 |
| P1-3 | 图层透明度、重排、隐藏即不可选、按层全选 | Maputnik 三栏（左图层列表→选中层属性）；OFMP `layer-opacity/reorder/search` | 现有图层行扩列 |
| P1-4 | 复制/粘贴/原位重复 | iD ⌘C/V；地图编辑器通行 | 顶层剪贴板一份对象 JSON |
| P2-1 | 贝塞尔手柄、自由多边形、河湖布尔裁剪 | 合同 §5 未做；Geoman Pro 的 cut/split/union/difference 只做参照 | 另开，不在首批 |
| P2-2 | 选区局部重生成 / 街区围合面重算 | 现有整份替换 + 硬锁已能兜住；局部重算牵动生成器 | 先不做，等用户拍板 |
| P2-3 | 样式编辑（线宽/色/符号） | Maputnik 那种样式编辑器是另一类工具 | 不动本轮 |

## 1. 现状（2027-01-01 实查）

### 1.1 已经有的

| 项 | 现状（代码/文档证据） |
|---|---|
| 底图与叠层 | 古城四档 + 现代城都走 MapLibre 底图；`map-wrap` 与 `canvas` 叠层；`modernMapOptions` 里 `interactive:false`、`preserveDrawingBuffer:true`；`syncModernCamera()` 同步相机、`syncMapSources()` 用 14 个源 `setData`；MapLibre 起不来时回退 Canvas2D 烘焙（`CityCanvas.vue:1661` 起） |
| 三态 | 浏览 / 生成 / 编辑（`city-mode-browse/generate/edit`） |
| 左工具条 12 个 | 选择/移动、画道路、画房屋、加标注、加 POI、开门、画河、画桥、画湖、画绿地、加地标、橡皮（`CityCanvas.vue:395-408`） |
| 选中即改 | 右侧“图层与属性”抽屉：改名/改文字/改种类/改图标色/改等级/改层数/改用地/改线型；底部选中条；锁定；删除；“名字当桥”只读三源全文搜 |
| 顶点编辑 | 选中道路/河流/房屋出顶点手柄；拖白点 `setVertexInPlace`；双击线上加点 `nearestEdge + insertVertexInPlace`；Alt+点顶点或选顶点后 Delete 删点 `removeVertexInPlace`；`smooth` 平滑线（过点 Catmull-Rom） |
| 变换 | 只有拖拽平移（对象/POI/标注/顶点）；**无旋转、缩放、镜像、数值输入** |
| 多选 / 框选 | **无**（`boxDraft` 只是画房屋/绿地时的拖框） |
| 吸附 | **无**（`snap` 变量全是“快照”别名，不是几何吸附） |
| 撤销/重做 | `pushUndoSnap` 整份 `JSON.stringify(doc)`，上限 20 步，Ctrl+Z / Ctrl+Shift+Z；有 `label` 但按钮只写“撤销/重做” |
| 锁定 / 重生成 | `cityLock`：图层/对象/街区三种锁；重生成走 `mergeRegenerated` 硬锁，冲突位置留空并标橙斜线；重生成前内存备份可“恢复备份” |
| 图层 | 显隐 + 锁 + 计数；**无**透明度、排序、按层全选、隐藏即不可选（待确认） |
| 搜索 | 顶栏按名搜（地名/店铺/路名）；**无**对象清单/按类型筛选/批量 |
| 文档与性能 | 520m 石城 `parcels` ≈2560、落盘量化后 ≈1.0MB（≤2.5MB 红线）；生成 0.45~0.95s；编辑帧 0.65ms（据 `docs/city-doc-editable-contract.md`） |
| 本轮实跑单测 | `test_city_canvas_core` 10/10、`test_city_canvas_edit2` 10/10、`test_city_doc` 11/11、`test_city_ancient_map` 6/6、`test_city_modern_map` 6/6 |
| 真机 | `drill_city_canvas` 51/52（唯一红是 `storedVersion=1.1.0` 硬编码，属星系会话账）；`drill_city_visual` 3/3；打包字形演练 8/8（据 12-31 收尾卡） |

### 1.2 合同里写明“未做”的（`docs/city-doc-editable-contract.md` §5）

贝塞尔手柄（自由控制柄）；房屋旋转/缩放；自由多边形画；城墙新画；河/湖布尔裁剪；桥的类型除 `pair` 外的手画过水桥；街区局部重算围合面；建筑 L/U 围合单体；地块合并/拆分。

### 1.3 顺带记住的结构位

- `CityCanvas.vue` 1974 行、`cityEdit.js` 670 行（纯函数：`hitTestCity` / 12 个 add* / `translateObjectInPlace` / `setVertexInPlace` / `insertVertexInPlace` / `removeVertexInPlace` / `addBridge` / `updateObject` / `deleteObject`）。
- 再加功能前，**先把新交互抽成纯函数模块**（如 `citySnap.js` / `cityEditOps.js` / `cityTransform.js`），组件只做事件与渲染——别再养出一个 5000 行的 `ScenarioMap`。

## 2. 外部抄源（本轮新登记，`refs/SOURCES.md` #18–#25）

> 许可逐条写在 `refs/SOURCES.md`。总原则不变：**宽松许可（MIT/ISC）可考虑依赖，但本轮都只借行为；GPL/商业软件只借行为不碰代码；素材不搬**。

### 2.1 #18 mapbox-gl-draw（ISC）

- 在哪：<https://github.com/mapbox/mapbox-gl-draw>，API 文档 `docs/API.md`；2027-01-01 核对（push 2026-12-28）。
- 要抄的事实：
  - **两段式选择状态机**：默认 `simple_select`（选/删/拖 **feature**）；在 simple_select 里点已选对象进 `direct_select`（选/删/拖 **vertex**）；画完自动回 simple_select；direct_select 里点空白回 simple_select。
  - **框选**：`boxSelect` 默认 true，Shift+click 加选。
  - **命中**：`getFeatureIdsAt(x, y)` 用**像素坐标**取该点上的要素（最上层优先）；`clickBuffer` 默认 2px。
  - **删除按模式分派**：`trash()` 在 simple_select 删要素、direct_select 删顶点、画图模式取消当前过程。
  - **合并/拆开**：`combineFeatures()` / `uncombineFeatures()` 只允许**同几何类型**合并成 Multi*，类型不匹配不动。
  - **事件**：`draw.update` 的 `action` 区分 `move`（移动要素）与 `change_coordinates`（移动/增删顶点）；`changeMode('simple_select', {featureIds})` / `('direct_select', {featureId})` 可预选。
- 对 CityCanvas 的用法：这是“选择状态机”的对照面。我们已有“选中对象即显顶点手柄”，要补的正是**多选/框选**与“每个动作一个语义事件”（供 undo 标签、测试断言用）。**不引依赖**。

### 2.2 #19 MapLibre-Geoman（免费 MIT + Pro 付费）

- 在哪：<https://github.com/geoman-io/maplibre-geoman>；文档 <https://geoman.io/docs/maplibre>；功能与价格 <https://geoman.io/llms-full.txt>；`@geoman-io/maplibre-geoman-free` 0.10.x（MIT）；2027-01-01 核对。
- 要抄的事实（官方 17 项工具 + 免费/Pro 边界）：
  - **Free**：Drawing Tools（marker/polyline/polygon/rectangle/circle/freehand）、Edit Mode（改顶点）、Dragging、Rotate Shapes、Scale Mode（中心或等比缩放）、Text Layers、Removal Mode、Snapping。
  - **Pro**：Cut、Split、Union、Difference、Pinning Vertices、Measurements、Snap Guides（正交 90° 参考线）、Auto Tracing、Performance Mode（10,000+ 要素）。
  - 价格：Internal **EUR 999/年/座**（≥1 座）；Commercial **EUR 1,499/年/座**（≥3 座）；Enterprise 定制。
  - 它跑在 MapLibre GL JS 上，是 MapLibre 生态里最接近“现成编辑插件”的东西。
- 对 CityCanvas 的用法：**交互词表 + 吸附/旋转/缩放语义的抄源**；它的模式是“插件自己去改地图 source 里的 GeoJSON”，我们不改数据流——**不买 Pro、不引 Free**。如果将来要“5 分钟接上通用编辑”，它是唯一的候选，但那是另一条路。

### 2.3 #20 OpenStreetMap iD editor（ISC）

- 在哪：<https://github.com/openstreetmap/iD>；操作表 `modules/operations/index.ts`；快捷键表 `data/shortcuts.json`；2027-01-01 核对（push 2026-12-31）。
- 要抄的事实：
  - **操作词表（16 个）**：`circularize` 圆化、`continue` 续接、`copy`、`delete`、`disconnect` 断开、`downgrade`、`extract`、`merge` 合并、`move`、`orthogonalize` 正交化、`paste`、`reflect`（短轴/长轴镜像）、`reverse` 反向、`rotate` 旋转、`split` 拆分、`straighten` 拉直。
  - **每个操作有前置条件**：例如 `split.ts` 的可用性 = 选中的顶点数 >0 且 `顶点数 + 选中的 way 数 == 选中总数`；按钮不是永远可点，不可用时给出条件。
  - **快捷键**（`data/shortcuts.json`）：`1` 点 / `2` 线 / `3` 面；**Alt 暂关吸附**；`⌘/Ctrl+Z` 撤销、`Shift+Z` 重做；`Shift+方向键` 微移；`Shift +/−` 缩放；`⌘/Ctrl+C/V` 复制粘贴；`⌘/Ctrl+S` 保存；Esc/Enter 停止画线。
  - 操作名就是 UI 文案词表（iD 本地化键 `operations.*`）。
- 对 CityCanvas 的用法：**照抄“操作词表 + 前置条件 + 快捷键表”这三样**，中文按司天说人话（“拉直”“正交化”“拆开”“续接”）。`extract` / `downgrade` 是 OSM 关系语义，城市里对应物待拍板，不硬搬。

### 2.4 #21 Inkscape Node Tool（GPL，仅行为）

- 在哪：<https://inkscape.org/doc/advanced/tutorial-advanced.html>；1.4 说明 <https://inkscape.org/doc/release_notes/1.4/Inkscape_1.4.html>。
- 要抄的事实：双击路径段加节点；`Del` 或 `Ctrl+Alt+click` 删节点；删节点时尽量保形；`Shift+A` 自动平滑节点；`Ctrl+K` 合并 / `Ctrl+Shift+K` 拆分路径；1.4 把“曲改直”从 Ctrl+click 改为 Alt+双击。
- 对 CityCanvas 的用法：**确认我们现有手势（双击边加点、Alt+点删点）是行业惯例**；补“删点保形”（直线兜底）与“节点平滑/尖角”切换的参照。GPL 只借行为。

### 2.5 #22 QGIS 捕捉（GPL，仅行为）

- 在哪：<https://docs.qgis.org/3.44/en/docs/user_manual/working_with_vector/editing_geometry_attributes.html>。
- 要抄的事实：捕捉模式分 **vertex 顶点 / segment 线段 / intersection 交点**，三种图标不同（方框 / 沙漏 / 十字）；有**捕捉容差**（像素或地图单位）；可限 **scale range**；可开 **self-snapping**；可吸 **custom grid**；**topological editing** 在捕捉处补顶点；新多边形默认 **avoid intersections**；另有 auto tracing。
- 对 CityCanvas 的用法：**吸附三态 + 可见的捕捉提示图标 + 容差 + Alt 暂关**的完整口径。城市最常用：道路顶点/线段、城墙环、水岸、街区边、地标外框。**“避让相交”可留作检查器，不默认强制。**

### 2.6 #23 Inkarnate（商业，仅行为）

- 在哪：<https://next.inkarnate.com/>；更新日志 <https://inkarnate.com/updates/>（2027-01-01 读）。
- 要抄的事实：地图类型把 **Cities** 与 Regions / Worlds / Battlemaps / Sci-Fi 并列；有 **Line & Shape Tools**；导出最高 **8K**；2026-11-19 更新加入 **Isometric & Hex Grid Snapping**、**Arrow Keys 移选区**、笔刷撤销性能优化；2026-11-27 的 Base 档含 **Fantasy Battlemaps / Fantasy World / Watercolor Cities** 三类风格；早期版本日志提到 2.0 custom layers system（Custom Layers/Path→Line，见更新页）。
- 对 CityCanvas 的用法：商业侧证据——“城市”可以是一款工具里的**一级地图类型**；线/形是**可编辑对象**而不是画笔；网格吸附也要有。**不抄它的素材/付费素材体系**。

### 2.7 #24 Wonderdraft（商业，仅行为）

- 在哪：<https://www.wonderdraft.net/>（首页特性，2027-01-01 读）。
- 要抄的事实（官网原话要点）：笔刷画陆地并**自动美化海岸线**；几笔画出河/路；成组放树/山符号；内置主题；标签预设；画幅 512–8192px；离线、DRM-free、无订阅、一次买断 $29.99；支持手写板。
- 对 CityCanvas 的用法：同类桌面竞品的“**笔刷出大形、符号成组、主题预设、尺寸上限清晰**”口径；我们的城市编辑器以对象为中心，但这些点解释了为什么用户会嫌“画起来手感差”。

### 2.8 #25 Maputnik（MIT）

- 在哪：<https://github.com/maplibre/maputnik>；MapLibre 文档把它指向为 visual style editor。
- 要抄的事实：开源的可视化 **MapLibre/Mapbox GL style** 编辑器；读 style JSON（sources + layers）；典型布局是**中间地图视口 + 左栏图层列表 + 选中层的属性面板**（使用教程所见：左栏列出 layers，点一层改该层的 layout/paint 属性；有 Add Layer）。
- 对 CityCanvas 的用法：**仅当以后要开放“样式/图层编辑”时**抄它的三栏信息架构；本轮编辑器**不动样式**。

### 2.9 旧抄源里还没吃透的（城市编辑器相关，不新登记）

| 旧 # | 抄源 | 已吸收到哪 | 城市编辑器还没吃的 |
|---|---|---|---|
| #3 | Azgaar/FMG | AreaMap：单击即开编辑器、右键实体菜单、route 控制点三操作、总览表（P0 部分） | 总览表（Routes/Zones Overview 的列：定位/名称/分组/长度/编辑/锁定/删除 + 搜索 + 全锁/解锁/删未锁）、Omnibar 搜对象、锁定防重生成（城市已有锁，但“全部锁/全部解锁”类批量没有） |
| #11 | OFMP（MIT，已 vendor） | AreaMap P0；`utils/ofmp/line-math.js`、`simplify.js` 已接 | 它的编辑器 UI 有：`selection-tools.js`、`object-transform-controls.js`（长宽比/翻转/旋转方向）、`simplify-controls.js`（最大偏差）、`operation-hints.js`（快捷键提示）、`layer-opacity/reorder/search`、`object-search.js`、`property-panels.js`、history 系列（`state/history-*.js`）。**城市一个都还没接** |
| #7 | Watabou MFCG | 只核了水平尺 | **warp 笔刷**（改城形不动街坊）——原注“属编辑器阶段”，现在到了该评估的时候（P2） |
| #15 | Planet Forge | 专题图吸收；创作台未吸收 | E1–E4 创作台：11 支地形笔刷、草稿控制条（暂存/应用/撤销重做）——笔刷类编辑的信息架构参照 |
| #14 | lowpoly-terrain | 地形笔刷 + 64 步 undo 已接（AreaLandscape3D） | “运行时地形笔刷 + 64 步 undo/redo + 预览”的司天先例，说明 snapshots 式撤销在本仓可行 |

## 3. 留给方寸规划拍板的问题（本轮不代答）

1. **范围**：这一轮只补“选择/多选/变换/吸附/几何操作/总览”的基本盘，还是连局部重生成、街区重算、布尔裁剪一起上？（我的意见：只做基本盘。）
2. **多选交互**：Shift 加选 + 空白拖矩形框选 + 点空白清空，这条默认路径可不可以？要不要框选带阈值/按层过滤？
3. **撤销模型**：继续 20 步整份 JSON 快照，还是升到 50 步/改成命令式？1MB 文档 ×20 份内存快照的代价可接受，但要不要上限可配？
4. **吸附默认**：默认开还是默认关？吸附对象包含哪些层（道路/城墙/水岸/街区边/地标）？角度步进取 15°/45°/90° 哪几档？网格吸附还要不要（AreaMap 有 100 单位网格）？
5. **几何操作首批**：我推荐 `split` / `continue` / `merge` / `straighten` / `orthogonalize` 五个先上，`simplify` 次之；**街区的合并/拆分**（会牵动围合面重算）算不算这轮？
6. **手改 vs 生成物要不要在 UI 上可辨**：`custom:true` 数据已有，是否在总览/列表加“来源”列与筛选？颜色上分不分？
7. **局部重生成**：现有“整份替换 + 锁定硬锁”已成立（`cityLock`）；要不要现在做“选中范围重生成”？（我的意见：先不做。）
8. **样式编辑**：线宽/颜色/图标这类“画风”要不要开放进编辑器？（我的意见：本轮不动，那是渲染线的账。）
9. **快捷键**：要不要学 iD 给 1/2/3 这类数字键/组合键？还是只做 `?` 帮助面板列举现成键？
10. **批量导入**：你 2026-12-25 答过“自己有一堆散在 Obsidian 的地点设定，大概率由 AI 整理成 JSON”。编辑器要不要给一个 JSON/CSV 导入口？口径按 cityDoc 层结构还是独立表？
11. **性能预算**：城市对象规模的目标（520m 石城 2560 宗地是当前样本）；多选/吸附/变换的编辑帧预算是不是继续按 0.65ms 级、不超 16ms 掉帧算？

## 4. 本轮没登记 / 证据不足的

- **City Designer 3（ProFantasy）**：搜索只得到二手评价与别名下载站，没找到可引用的官方功能页 → 不登记、不引用。
- **nebula.gl**（deck.gl 编辑层）：GitHub API 显示 `uber/nebula.gl` 的 license 为 NOASSERTION、最后 push 2024-05；npm `@nebula.gl/edit-modes` 标 MIT → 许可两说，本轮不登记。
- **Excalidraw / Figma / Illustrator**：本轮没读到可核对的官方交互条款，不登记（多选/变换的通用手法已由 mapbox-gl-draw、Geoman、OFMP 覆盖）。
- **tldraw**：仓规已列“水印协议禁入”，不碰。
- **Cities: Skylines / Townscaper / Tiny Glade**：只有“直接操纵/笔刷”的产品印象，没有可核对条款，不登记。

## 5. 参考链接（2027-01-01 核对）

- mapbox-gl-draw API：<https://github.com/mapbox/mapbox-gl-draw/blob/main/docs/API.md>（另见 unpkg 0.16 的 API.md 全文）
- MapLibre-Geoman：<https://github.com/geoman-io/maplibre-geoman> · <https://geoman.io/docs/maplibre> · <https://geoman.io/llms-full.txt>
- iD：<https://github.com/openstreetmap/iD> · 操作表 `modules/operations/index.ts` · 快捷键 `data/shortcuts.json`
- Inkscape：<https://inkscape.org/doc/advanced/tutorial-advanced.html> · <https://inkscape.org/doc/release_notes/1.4/Inkscape_1.4.html>
- QGIS 编辑/捕捉：<https://docs.qgis.org/3.44/en/docs/user_manual/working_with_vector/editing_geometry_attributes.html>
- Inkarnate：<https://next.inkarnate.com/> · <https://inkarnate.com/updates/>
- Wonderdraft：<https://www.wonderdraft.net/>
- Maputnik：<https://github.com/maplibre/maputnik>

> 对应登记行：`refs/SOURCES.md` #18 mapbox-gl-draw、#19 MapLibre-Geoman、#20 OSM iD、#21 Inkscape Node Tool、#22 QGIS 捕捉、#23 Inkarnate、#24 Wonderdraft、#25 Maputnik。图：本轮无新图，`refs/MANIFEST.md` 未增行。
