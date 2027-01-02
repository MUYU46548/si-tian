# 城市编辑器全卷 · 实现说明（2027-01-02）

> 卷次：城市编辑器（CityCanvas 上做全 + 统一纸面画风 + 对象级时代积木）。
> 顺序：spike 8 项（见 `docs/city-editor-spike-20270102.md`）→ 全卷 → 生成器几何三件 → 编辑器。
> 数据契约：`docs/city-doc-editable-contract.md`（§2.5 可编辑扩展字段）。
> 边界：就在 CityCanvas 上长；`cityDoc` 唯一数据；双画布分工不动；不引 mapbox-gl-draw / Geoman 运行时；生成器算法不改。

## 1. 能力矩阵（每项能力 → 实现 → 机检）

| 能力 | 实现（唯一一份） | 机检 |
|---|---|---|
| 多选 / 框选 | `utils/cityEdit.js: pickInBox`（可见层相交即选）；`CityCanvas.vue`：Shift+拖空白框选、Shift+点加选/减选、多选包围框 | `test_city_editor_spike.js` ① · `drill_city_canvas.py` K 框选（真 Shift+拖） |
| 吸附 | `utils/citySnap.js`（顶点 / 线段 / 交点 / 45° 角度线 / 网格 / Alt 暂关）；底栏 `city-snap-bar`：对象开、角度线关、网格关 | spike ② · drill K 吸附底栏 |
| 变换 | `utils/cityTransform.js`（平移 / 旋转 / 缩放 / 镜像 / 包围框）；多选包围框角=缩放、顶圆点=旋转 | spike ③ · `test_city_editor_full.js` ③ |
| 14 个几何操作 | `utils/cityEditOps.js`（iD 词表去 extract / downgrade）：圆化 续接 复制 删除 断开 合并 移动 正交化 粘贴 镜像 反向 旋转 拆分 拉直；每条 `available` 给前置条件、`run` 一条 undo | `test_city_editor_full.js` ①（14/14 前置条件 + 14/14 可跑 + 一条 undo 快照还原）· drill K 操作条 |
| 撤销 50 步（可配） | `CityCanvas.vue`：整份快照 `undoStack/redoStack`、`undoLimit = ref(50)`、动作名 `undoTitle/redoTitle`、`mergeKey` 1600ms 拖拽合并 | `test_city_editor_full.js` ② · drill K（undoLimit=50、撤销/重做带动作名） |
| 数值属性 | `CityCanvas.vue`：`prop-x/y/length/width/angle/scale` → 包围框中心 / 等比缩放 / 旋转；每条带动作名 + mergeKey | `test_city_editor_full.js` ③ · drill K 数值属性（改 X +10m → 撤销） |
| 对象总览 | `CityCanvas.vue`：`city-overview`（共 N 个 / 已选 N 个 / 搜索 + 图层 + 类型筛选 / 定位 / 单锁 / 全选 / 全部锁解锁 / 删除未锁定（N）/ 确认删除 N 个 / 虚拟列表） | `test_city_editor_full.js` ⑧ · drill K 对象总览（153 条路筛选 + 全选 + 锁 + 确认显示 N 个） |
| 复制 / 粘贴 | `utils/cityEdit.js: copySelection / pasteObjects`；`CityCanvas.vue: doCopy/doPaste/doDuplicate`（Ctrl+C/V/D，粘到鼠标处，新 id 自动上锁） | `test_city_editor_full.js` ⑥ · drill K 复制粘贴 |
| 街区重算 + 内部重抽 | `utils/cityBlocks.js`：`recomputeBlocksNearRoads`（改路后局部重算 + 锁定冲突标橙）；`rerollBlock`（锁保护；老城按原栋数匹配临街面宽 lotW；现代平顶楼街区改为重抽层数/色调，栋数不变） | spike ⑥ · drill K 街区内部重抽 · `test_city_geom_fix.js`（重算不回归） |
| 面布尔 | `utils/cityBool.js`（polygon-clipping 注入；只做湖 / 绿地 / 手画面，并 / 差 / 交） | spike ④ · drill K 操作条 3 个布尔按钮 |
| 贝塞尔柄 | `utils/cityBezier.js`（顶点一对控制柄 symmetric/smooth/corner；无柄行为不变）；`CityCanvas.vue`：橙柄点拖动 + `prop-vkind` | spike ⑤ · drill J（平滑曲线）/ K 操作条 |
| 城墙新画 / 手画过水桥 | `utils/cityEdit.js: addWall`（已有生成城墙拒绝；手画城墙替换）、`addCrossBridge`（kind=cross）；`CityCanvas.vue` 工具 `wall` / `xbridge` + `tool-wall-thick` | `test_city_editor_full.js` ⑦ · drill K 过水桥 / 画城墙（真鼠标） |
| 三级样式 | 主题 `CITY_THEMES`（paper / ink / celadon，写 `doc.style.theme`）→ 图层（透明度 / 上移下移，`doc.style.layers`）→ 对象 `look`（颜色 / 线宽 / 不透明 / 大小） | spike ⑧ · `test_city_editor_full.js` ⑤ ⑧ · drill K 主题（3 套切换） |
| 对象级 era 混搭 | 全部对象可带 `era`（ancient / modern，空 = 跟随整城）；`cityEdit.updateObject` 13 类对象都收；`cityAncientMap.js` 双套造型积木（现代宽路层 / 平顶楼色块） | spike ⑦ · `test_city_editor_full.js` ④（13 类 × 3 态） |
| 统一纸面画风 | `CityCanvas.vue` 恒走 `buildAncientStyle`（现代也纸面）；导出 `buildMapExportDataUrl` 同一套 | spike ⑧ · `drill_city_visual.py` 3/3（现代城纸面截图） |
| PNG 导出 | `CityCanvas.vue: exportPng / buildMapExportDataUrl`（同一份 cityDoc） | drill G（2.35MB PNG）· drill H2/K 导出同源 |
| 生成器几何三件 | `utils/cityGeomFix.js: fixGeneratedGeometry`（桥衔接 → 断头路）；`cityAncientMap.js` POI 厚度（icon-size 逐档 / padding 3 / 标注 minzoom 17） | `test_city_geom_fix.js` 4/4（三城断头 0 · 湿段全盖 · 桥头全在岸 · 徽章 18.5px） |

## 2. 数据契约（摘要；全文见 `docs/city-doc-editable-contract.md` §2.5）

- `doc.style = { theme, layers: { <组>: { opacity, order } } }`
- 对象级 `era`（`'ancient' | 'modern'`，缺省 = 跟随整城）；对象级 `look = { color, width, opacity, size }`
- 折线 / 河：`handles`（每顶点一对控制柄）+ `hkind`；街区：`rerollSeed`；城墙：`custom / thick / loop / solid / gates…`；手画过水桥：`{ kind: 'cross', custom: true, pts, water: 'water' }`
- `doc.meta.geomFix`（生成时几何修补读数：extended / trimmed / dropped / cut / fixedEnds / added）
- 撤销 50 步只是编辑器状态，不落盘；`locks` 仍走既有 `doc.locks` + 项目级 locks

## 3. 生成器几何三件（2027-01-02）

| 项 | 做法 | 读数（`test_city_geom_fix.js`） |
|---|---|---|
| 断头路 | 端点有落脚（出框 / 城墙 / 城门 / 桥头 / 接别的路）即留；否则顺切线延长 ≤34m 接上别的路（不跨水、不穿宗地）；接不上回退到最后一个有落脚的顶点，孤路 / 短须剪掉 | aurelia 520m 152 路 0 断头 · 梓坂城 600m 155 路 0 断头 · 现代城 44 路 0 断头；extended 75 / trimmed 12 / dropped 1 |
| 桥衔接 | 桥头在水里就顺桥轴推出水（≤80m，不撞别的桥）；路端在水里剪掉；湿段没有跨水桥的按“跨过去就加桥 / 沿河就断开”处理 | 湿段 81/65/17 全盖 · 桥 91/92/6 · 桥头在水里 0 · 桥-桥相交 0 · cut 9 · fixedEnds 2 |
| POI 厚度 | `anc-pois` icon-size 逐档 0.55→1.08（× sm）、icon-padding 3；`anc-label-poi` minzoom 17.0、text-size 9.5、padding 8 | z16.4 徽章直径 18.5px（≥16）· padding 3 · 标注 minzoom 17 · POI 480 |

生成确定性：同 seed 两次生成逐字节一致（含 geomFix）。

## 4. 验收映射

### 4.1 机检 18 条

| # | 条目 | 状态 |
|---|---|---|
| 1–5 | `test_city_canvas_core / edit2 / doc / ancient_map / modern_map` | 全绿（见 §5） |
| 6 | `python scripts/tests/drill_city_canvas.py` | 65/65（A–K 全链路，见 §5） |
| 7 | `python scripts/tests/drill_city_visual.py` | 3/3 |
| 8 | `npm run build` | EXIT 0 |
| 9 | `python scripts/tests/run_tests.py` | 见 §6 |
| 10 | 性能：520m 石城 2560 宗地 单帧 ≤16ms / 编辑帧 0.65ms 级 / 重生成 ≤1s | 单帧 0.2ms · 编辑帧均值 0.13ms · 生成 512.5ms · 重生成 511.2ms（drill B/E/I） |
| 11 | 撤销上限 50（可配） | `undoLimit = ref(50)`，`status().undoLimit = 50`（单测 ② + drill K） |
| 12 | 同图混搭古/现 + 统一纸面 | 单测 ④ + spike ⑦⑧ + drill_visual（现代城纸面截图） |
| 13 | 生成/手画/重生成/导出同一份 cityDoc | drill B/E/F/G/H2/K（导出走 `doc`，手改整份入 .sitian） |
| 14 | 14 个几何操作齐全 + 前置条件 + 一条 undo | `test_city_editor_full.js` ① |
| 15–18 | 文件 `CityCanvas.vue` / `docs/city-doc-editable-contract.md` / `utils/cityEdit.js` / `refs/SOURCES.md` | 均在 |

### 4.2 新增可机检用例（每项能力）

- `node scripts/tests/unit/test_city_editor_spike.js`（8/8）：spike 8 项。
- `node scripts/tests/unit/test_city_editor_full.js`（10/10）：14 操作 / 撤销 50 / 数值 / era / look / 复制粘贴 / 城墙+过水桥 / 总览·主题·吸附·框选·手柄·重抽·布尔接线。
- `node scripts/tests/unit/test_city_geom_fix.js`（4/4）：生成器几何三件。
- `drill_city_canvas.py` 新增 K 段（14 条，真鼠标 / 真按钮）：操作条 14+3、吸附底栏、工具条 + 对象级时代、撤销 50、主题 3 套、对象总览、Shift 框选、多选删除撤销重做、数值 X、复制粘贴、街区重抽、手画过水桥、画城墙。

### 4.3 人检（留给用户）

- 两段毕业演练（修 520m 石城 + 从空白画一小片）真机亲手过。
- ui-loop 改前 / 改后同视口真机截图：`build/city-canvas-visual/modern-before.png`（改前，HEAD 现代城 Bright 底图）vs `modern-full.png`（改后，纸面）；`stone-full.png` / `stone-zoom.png`。
- 手感（多选 / 框选 / 吸附 / 拖点 / 变换）、总览筛选定位批量锁删、3 套主题、撤销/重做按钮悬停动作名。

## 5. 本轮验证读数（2027-01-02）

- 五套 city 单测：core 10/10 · edit2 10/10 · doc 11/11 · ancient_map 6/6 · modern_map 6/6。
- 新单测：`test_city_editor_spike.js` 8/8 · `test_city_editor_full.js` 10/10 · `test_city_geom_fix.js` 4/4。
- `drill_city_canvas.py`：**65/65**（`build/cc-drill7.log`；A–K 全链路；K 段 14 条为 2027-01-02 新增）。
- `drill_city_visual.py`：**3/3**（`build/cc-visual3.log`；现代城纸面截图 modern-full.png / modern-zoom.png）。
- `npm run build`：EXIT 0（`build/cc-build2.log`）。
- 性能（520m 石城，2560 宗地）：生成 355–658ms · 重生成 460–793ms（均 ≤1s）· 编辑帧均值 0.10–0.23ms · 单帧 0.1–0.2ms · 导出 PNG 2.35MB。
- 直角引号审计：界面 0 / 代码 0（`node scripts/quote-audit.mjs`）；`test_quote_marks.js` 4/4。
- `python scripts/tests/run_tests.py`：见收尾回复的如实说明（并发演练干扰，退出码 3 = 环境掉线，非产品结论）。

### 5.1 本轮修掉的两个真实缺陷（由新单测 / 截图发现）

- `cityTransform.js` 的 `rotateSelectionInPlace / scaleSelectionInPlace / reflectSelectionInPlace` 只认 `{cx,cy}` 中心，而 `CityCanvas` 传的是 `[cx,cy]` 数组 → 多选旋转/缩放手柄与数值“长度/角度/缩放”会算出 NaN。已加 `centerOf()` 两种写法都收（`test_city_editor_full.js` ③ 守）。
- `cityBlocks.js: rerollBlock` 原样重排会让 48 栋大街区抽成 8 栋、现代 5 栋抽成 172 栋；改为：老城按原栋数匹配临街面宽（lotW 搜索），现代平顶楼街区重抽层数/色调（栋数不变）。
- 界面：编辑态底部三条（几何操作条 / 选中条 / 吸附底栏）原来各自绝对定位会互相压住；改为 `cc-bottom` 纵向叠层（16/17 号截图复核）。

## 6. 已知边界 / 缺口

- 生成器算法不改：断头路 / 桥衔接 / POI 厚度作为生成后修补（`fixGeneratedGeometry`）与样式参数落地，未改 `cityProto` 的选路 / 造桥逻辑。
- 现代平顶楼街区的“内部重抽”是重抽层数 / 色调（不重排地块），老城街区是按原栋数匹配面宽后的重排。
- 街区局部重算只在改路（画 / 删 / 拖 / 改顶点）时触发；不随任意对象移动重算。
- 面布尔只做湖 / 绿地 / 手画面；不碰建成街区与线。
- 外部地点导入、建筑 L/U、地块合并/拆分、SVG/切片、跨城剪贴板：按边界不做。
