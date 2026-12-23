# 区域编辑器交互：同类取证与照抄清单（2026-12-23）

> 缘起：暮雨看区域地图截图后追问“编辑体验还不如 windows 画图真是要炸了”，并指示“查同类怎么做的，别自己瞎搞”。
> **一句话结论**：同类（Azgaar FMG、OFMP）已把编辑交互做得非常统一——**点到什么选什么 → 选中即出属性/编辑面板 → 线与面可改控制点 → Delete 删、操作可撤**。AreaMap 目前只做到“zone 点中拖顶点”，route/marker/text 点都点不中、删除也没有；照抄即可，不需要发明。

## 取证来源

| 来源 | 类型 | 取证方式 / 证据 |
|---|---|---|
| **Azgaar FMG**（Azgaar/Fantasy-Map-Generator） | 开源世界观地图编辑器 | 浅克隆 `build/fmg-probe/`（不进版本视野）：`src/ui/map/viewbox-events.ts`、`src/controllers/economy/routes/route-editor.ts`、`routes-overview.ts`、`src/controllers/context-menu.ts`、`src/controllers/political/zones-editor.ts`；官方 wiki 页 Hotkeys |
| **OFMP**（ofoa/OFMP，MIT） | 开源架空地图编辑器（已 vendor 三个模块） | 官方 `docs/MAP-TOOLS.md`（逐项工具手册）、`docs/USER-GUIDE.md`（User Guide），2026-12-23 通读 |
| **Inkarnate**（商业） | 商业线上地图编辑器 | 中文教程（较早版本）：选中对象 → 右上小菜单：删除 / 图层前后 / 备注 |
| **Wonderdraft**（商业） | 商业地图绘制软件 | 官方页只有功能列表，**无公开手册** → 缺口，未取证 |

> 只抄行为与交互约定，不复制代码；FMG 是外部项目，本仓不引入其代码。

## 同类怎么做（逐条取证）

### 1. 命中与进入编辑：单击对象就是编辑入口
- **FMG**：`viewbox-events.ts` 的 `onClick → openEditor(target)`；靠图层 id / 分组名分派到各对象专属编辑器（route→RouteEditor、marker→MarkersEditor、burg→BurgEditor、label→LabelsEditor…）。**不需要先切选择工具**。同一个对象点第二次才开它的标签编辑器（第一次先开 burg/state 编辑器）。
- **FMG 右键**：`context-menu.ts` 打开光标下实体菜单——先用 `document.elementsFromPoint`（画在最上面的优先），再用该 cell 内的实体按尺寸补全；列表项 = 名称 + 类型，点一项定位/打开；隐藏层的置灰。
- **OFMP**：`Select` 工具点选对象；**再点对象上的节点即进入节点编辑**；有追加选择修饰键与框选（框选范围可选形状/对象/节点）。

### 2. 选中后的编辑面板（属性）
- **FMG Route Editor**（`route-editor.ts`）：字段 **Name**（带改名按钮）、**Group**（下拉 + 编辑分组 + 编辑样式）、**Tags**、**Length**；底部动作条：新建路线、Join、Split（点控制点在此拆开）、海拔剖面、注记、**锁定**、**删除**（`data-shortcut="Delete"`）。编辑时自动显示 cells 图层并高亮所在单元格。
- **OFMP**：选中对象 → 桌面右侧**属性栏**或**右键菜单**：改名称、插入节点、切换图层、设置线路区段等。
- **Inkarnate**：选中对象右上角小菜单：删除 / 图层前后 / 备注。

### 3. 线/面顶点编辑（原话）
- **FMG Route Editor 状态栏常驻四句提示**（`StatusLine.pin`）：
  1. `Drag control points to change the route`（拖控制点改线）
  2. `Click on point to remove it`（点控制点删掉它）
  3. `Click on the route to add additional control point`（点线本身加一个控制点）
  4. `For major changes please create a new route instead`（大改就新建一条）
  - 硬约束：`if (route.points.length < 3) return;` —— 点数不足 3 不允许删点。
- **OFMP**：Insert Node（在路径上点位置插入）；删节点（节点操作栏/菜单）；Simplify Nodes（最大允许偏差、预览后确认）；Smooth Geometry；Disconnect Nodes；Merge and Join；Reverse a Path。
  - 硬约束：闭合面至少 3 个有效顶点（A closed area needs at least three valid vertices）。

### 4. 删除
- **FMG**：Hotkeys 页 `Delete - remove selected element`；对象编辑器底部垃圾桶按钮标注 `Delete` 快捷键；`Esc` 关闭所有编辑界面。
- **OFMP**：删节点（节点操作栏或菜单）/ 选中对象删除（整对象）。
- **Inkarnate**：选中后菜单里有删除。

### 5. 对象一多：总览表
- **FMG Routes Overview**：表格列 = 定位（缩放+高亮）/ 名称 / 分组 / 长度（可排序）/ 编辑 / 锁定 / 删除；搜索过滤；显示“当前页 of 总数”与平均长度；工具栏 = 刷新 / 新建 / 导出 CSV / 全部锁定 / 全部解锁 / 删除全部未锁定。
- **FMG Zones Editor**：同款表格（描述 / 类型 / 格数 / 面积 / 人口 / 标签 / 备注 / 排序 / 聚焦 / 通过 / 可见性 / 删除），带搜索与列显隐。
- **FMG Omnibar**：Space 打开搜索，能搜任何对象（名字命中即列出）→ 选中直接开编辑器或定位高亮。

### 6. 锁定：防重生成冲掉手改
- **FMG**：路线有 `lock`；重新生成路线时**只把 `lock===true` 的路线作为输入保留**，其余重算（`routes-generator`）。总览支持“全部锁定 / 全部解锁 / 删除全部未锁定”。
- **OFMP**：图层可锁定——保留视觉参照的同时防止误改（Lock a layer to keep it visible while protecting it from edits）。

### 7. 撤销（这条不照抄）
- **FMG**：**没有全局撤销**，只有 Heightmap / Paint / Notes / Routes Overview / Transform 等少数编辑器有 undo/redo，官方建议每 30 分钟存一次 `.map`。
- **OFMP**：按“编辑事务”的 undo/redo + History 面板可跳步；回到历史状态后继续编辑 = 新序列。
- **司天**：已有全局 `store/undo.js`（每条操作一条 undo）——比 FMG 强，**保留并让每个新动作都接一条**。

### 8. 吸附
- **OFMP**：Selection & Snapping 设置；落点前光标指示将要吸附的节点/线段；必要时可暂时关吸附；Orthogonal Drawing 正交方向。司天现有 100 单位网格吸附可当基础版。

## 现状 vs 同类（12-23 代码实查）

| 交互 | 同类都有 | AreaMap 现状 |
|---|---|---|
| 点选 zone | ✓ | ✓（面命中；选中可拖顶点 P2-1） |
| 点选 route / marker / text | ✓ | ✗（`hitTest()` 只测节点/建筑；`handleCanvasClick()` 只兜 zone） |
| 选中后属性/改名/改色 | ✓ | ✗（zone 无属性面板；`updateAreaZone` 仅顶点拖拽 1 处调用） |
| 删除 zone/route/marker/text | ✓ | ✗（store 有 8 个 `removeArea*/updateArea*` 接口，AreaMap **0 处调用**；Delete 键只删节点） |
| 整对象移动（zone/route） | ✓ | ✗（只有节点/建筑能拖；zone 只能逐顶点拖） |
| route 加点/删点/拖点 | ✓ | ✗（route 只能新画） |
| 对象总览/列表 | ✓ | ✗ |
| 锁定防重生成 | ✓ | ✗（重生成 = 整份替换 `citydoc-*`） |
| 右键实体菜单 | ✓（FMG） | ✗ |
| 全局 undo | 部分（OFMP 事务撤销；FMG 无） | ✓（优势，保留） |

## 照抄清单（按优先级；做法与出处）

**P0——没有就谈不上编辑**
1. **点谁选谁**：统一命中——route 按线段距离（阈值沿用顶点命中 10px 折算世界半径）、marker/text 按点距/包围盒；zone 沿用面命中。单击选中并高亮（现有 `isSelected` 画法），点空白取消，Esc 取消。出处：FMG `openEditor` 分派；OFMP Select。
2. **选中即能改**：选中对象出属性条（名称输入 + 删除按钮）；Delete 键删选中对象（保留 confirm）；改名 / 删除 / 整块拖动各一条 undo。出处：FMG 对象编辑器字段（Name + trash 带 Delete 快捷键）；OFMP 属性栏/右键菜单。
3. **route 控制点三操作**（照抄 FMG Route Editor）：拖点=移动；点线=加控制点；点已有点=删点（≥3 才允许删，只剩 2 点保留）；选中路线时状态栏常驻四句中文提示。出处：`route-editor.ts` 207-247、`StatusLine.pin`。
4. **zone 整块拖 + 删除 + 改名**：拖 zone 内部（非顶点）= 平移整块；顶点仍可单独拖（现有）；Delete 删 zone（confirm）；属性条改名。

**P1——对象一多就要**
5. **对象总览浮层**：一张表（类型 / 名称 / 定位 / 编辑 / 删除），搜索过滤；先做 zone + route 两类。出处：FMG Routes Overview / Zones Editor 的列与工具栏。
6. **锁定**：zone/route 加 lock；城市底稿重生成只替换未锁定的 `citydoc-` 对象（对应 FMG 重生成保留 `lock` 路线）。
7. **右键实体菜单**：光标下多实体按“最上层优先 + 同点按尺寸”列出（FMG `context-menu.ts` 做法）；点一项选中。

**P2——有余力**
8. 框选 / 多选追加（OFMP / Inkarnate）；9. 对象搜索（FMG Omnibar 简化版）；10. 吸附设置（OFMP Selection & Snapping）。

**明确不抄**：FMG 的“无全局撤销”（司天全局 undo 更好，每个新动作都接一条）；cell 笔刷式省界（司天是矢量多边形，不走那条路）。

## 验收口径
- 每个 P0 配一条真机 drill：点得中（`elementFromPoint` + 状态可读）→ 拖得动 → 删得掉 → 一条 undo 回得来。
- 源码守卫：`hitTest` / `handleCanvasClick` 覆盖 zone/route/marker/text 四类；`removeArea*` 不再是零调用。

## P0 落地（2026-12-23 晚）

**做了（照着上面的清单，自写实现，未复制 FMG/OFMP 代码）**
1. **点谁选谁**：`AreaMap.vue` 新增 `pickAreaObjectAt()`（文本 → 标记 → 道路 → 区域，按绘制顺序自上而下）+ `selectAreaObject()`；四类选中 ref（`selectedRoute/selectedMarker/selectedText/selectedZone`）同一时间只选一个；点空白 / Esc 取消。命中几何抽纯函数 `utils/areaHit.js`（`distPointToSegment` / `nearestPolylineSegment` / `hitPolylineVertex` / `estimateTextWidth` / `hitTextLabel`）。
2. **选中即能改**：画布上方浮动属性条（`data-testid="area-object-bar"`：类型 + 名称/文本输入 +“删除”+“×”）—— 改名走 `store.updateAreaZone/updateAreaRoute/updateAreaMarker/updateAreaTextLabel`，删除走 `store.removeAreaZone/removeAreaRoute/removeAreaMarker/removeAreaTextLabel`（各一条 undo，带 confirm）；`Delete` 键同效；toolbar“删除”按钮同时作用于选中对象。
3. **route 控制点三操作**：`handleSelectedRouteClick()` —— 点已有点=删点（**<3 点不许删**）、点线=在最近线段处插控制点；拖控制点 = 改线（拖前快照 → 松手一条 undo）。选中路线时画白心控制点；属性条常驻四句提示“拖控制点改线 · 点线加控制点 · 点已有点删点 · 大改请新建道路”。
4. **zone 整块拖 + 改名 + 删除**：拖选中区域内部（非顶点）= 平移整块（一条 undo）；顶点仍可单独拖（P2-1 原样）。
5. **store 小改**：`areaEditing.updateAreaRoute()` 加可选 `oldSnapshot`（口径同 `updateAreaZone`）——拖控制点时对象被就地改写，undo 要靠拖前快照。

**追加：整仓复制 OFMP 与纯几何接线（2026-12-23 暮雨“能复制代码的当然要全部复制啊”）**
- 此前把 OFMP 编辑器核心判为“搬不了”是误判：`src/editor/` 实为标准 ES modules（316 文件 / 13MB，MIT），不是不可拆的 SystemJS 整包。
- 已把 OFMP 整仓（不含 `.git`）复制到 `vendor/ofmp/core/`（1330 文件 / 74MB，逐文件保留上游与第三方许可全文；`vendor/` 不进安装包）。
- 已把两个**纯几何、不吃 OSM 数据形状**的 MIT 模块接线进产品：`src/renderer/src/utils/ofmp/line-math.js`（原样，`areaHit.js` 的最近线段/加点命中复用其 `nearestOnPoints`）、`src/renderer/src/utils/ofmp/simplify.js`（上游 `simplify-kernel.js`，不引 WASM 走原文件纯 JS 回退；属性条新增“简化”按钮，一条 undo）。文件头保留 MIT 署名，总量登记见 `THIRD_PARTY_NOTICES.md` §9。
- 其余依赖 `p.nodes`/`p.features`（OSM 语义）的核心模块留在 `core/` 作源码资产，接线前需加司天自造形状的适配层。

**两处工程适配（不是抄偏，记录理由）**
- **稠密折线的顶点命中封顶**：cityPlan 生成的街道采样点距约 5 个世界单位，10 屏幕像素的顶点命中圈会把整条线吞掉（点线永远变成删点）。`hitPolylineVertex` 给每个顶点有效半径 = `min(radius, 0.45×相邻顶点距)`；绘制控制点半径也按间距封顶（否则低缩放糊成白链）。FMG 的控制点稀疏，没这个问题。
- **Esc 顺序**：有选中对象时 Esc 先取消选择（再按一次才退出编辑模式）；原来是 Esc 直接退出编辑。

**验证**
- 新单测：`test_area_hit.js` 10/10（含稠密封顶）；`test_area_edit_wiring.js` 8/8（源码守卫：四类命中 / 8 个 store 接口不再零调用 / 属性条与提示 / Delete/Esc / 拖拽快照提交 + 负向探针）。
- 真机 `drill_area_edit_basics.py` 全过（副本 roundtrip → 乐园星 → 丰竹镇 → 城市底稿 → 编辑模式，T1–T9：zone 选/改名/整块拖/顶点拖/删，route 选/加点/删点/拖点/删，marker 放/选/改名/删，text 放/选/删，Esc 与点空白取消；每步都验 undo 回读）。截图 `build/verify-area-edit-1223/`（人眼看过）。
- 回归：areaHit/接线 10+8、city 六单测、area 相关闸门（interaction 12 / river 7 / sea 17 / label 6）、toolbar_ux_area 4、undefined 9、quote 4 全绿。

**没做（P1）**：对象总览表、`lock` 防重生成、右键实体菜单；P2：框选多选、对象搜索、吸附设置。
