# cityDoc 可编辑数据契约（2026-12-26）

边界：**cityDoc 是城市唯一可编辑源文档**；AreaMap 里 `citydoc-*` 前缀的 zones/routes/markers/texts 只是 `cityDocToArea` 的投影。
以后做城市级编辑器直接读写 cityDoc，不再从投影反推语义。本文只记录已落地的字段与约定（不写没做的能力）。

## 1. 顶层

```
{
  schema: 'sitian.city', version: '1.0.0', id, name, seed,
  units: 'm',
  frame: { w, h, origin: 'center' },      // 文档米制，中心原点，y 向上；w=h=2*extent
  params: { seed, extent, roadSep, pop, era, motif:'proto', water:true, proto:true },
  layers: { water, roads, blocks, parcels, districts, country, walls, landmarks, bridges, pois, labels,
            palace?, suburb?, street? },
  meta: { proto:{ halfPx:640, origin:[820,560], scale:extent/640 }, seedInt, generator, generatorVersion:4,
          curvature, density, rectified:true, pop, era, eraName, stats }
}
```

- `pop ∈ [0.15, 1]`（默认 1）：人口生长（P13 移植）。每户 `birth = 0.03 + 0.88×clamp(ring) + 0.09×h`，
  `h = 0.85×沿街序号 + 0.15×抖动`；宗地几何与 pop 无关，`pop < birth` 的户不出现，已建位置永不随人口增加而移动。
  整片大院走 `formBirth`（salt 1172）。街区字段：`vacant:true`（还没到一户入住 → 渲染成空园地 `#e3e8d4`）、
  `grow:'partial'`（部分建成）。宗地字段 `birth`（千分位取整）记录该户入住人口。
- `era ∈ { stone 砖石城, earth 土城, ruin 残城, open 开城 }`（默认 stone）：时代档（原型 ERA 移植）。
  影响：城墙厚度/塔距/门数/壕宽/壕性/残城断墙（keep 0.42）/开城拆墙、宫城（仅 stone）、主地标时代名（县衙/旧衙/市政厅…）、
  墙/壕/地标屋顶配色。**未移植**：时代专属地标建筑形体（土/残/开城仍用砖石院落 plan）、开城现代平顶楼、街宽倍率 `road`。

坐标换算：`prototype_px → 文档米` 为 `T([x,y]) = [(x-820)*S, -(y-560)*S]`，`S = extent/640`（`meta.proto.scale`）。
角度在文档坐标（y 向上）里已取反，统一按“弧度、逆时针为正”使用。

## 2. 稳定 ID 约定

- 所有生成对象都有 `id`，**由几何位置散列得出**（`cityProto.stableId` / `cityPlaces.sid`，base36），不用数组下标。
- 同 seed + 同参数重生成 → id 逐字节一致；局部增删对象不会让全城 id 顺移（只有撞散列时追加 `-2`）。
- 引用关系：`parcel.blockId → block.id`；`block.districtId → district.id`；`poi.blockId / landmark.blockId → block.id`。
- `cityDocToArea` 投影时统一加 `citydoc-` 前缀（`citydoc-<原 id>`），手画对象不与该前缀冲突。
- 重生成策略（现状）：按 `citydoc-` 前缀整批替换；用户手画对象保留。编辑器的“保留手改”合并策略尚未实现（见 §5 未做）。

## 2.5 可编辑扩展字段（2027-01-02 城市编辑器全卷）

> 新增字段全部**可选**：旧 cityDoc（无这些字段）照常读；`normalizeCityDoc` 原样透传 `style`。

- **样式 `doc.style`（三级样式：主题 → 图层 → 对象）**
  `style = { theme: 'paper' | 'ink' | 'celadon', layers: { <group>: { opacity: 0.2~1, order: number } } }`
  · `theme` 缺省 `paper`（三套统一纸面变体：`paper 素纸` / `ink 墨纸` / `celadon 青纸`，全部时代共用一套纸面画风）；
  · `layers` 的 `<group>` 取 `LAYER_GROUPS_DEFAULT`：`country / blocks / parcels / roads / landmarks / water / walls / bridges / pois / labels`；
  · `opacity` 乘到该组每个图层的 opacity 属性上；`order` 缺省 = 组在 `LAYER_GROUPS_DEFAULT` 的下标（`bg` 永远最底）。
- **对象级时代 `era`**：任何图层对象都可带 `era: 'ancient' | 'modern'`（空 = 跟随整城 `doc.params.era`）。
  纸面样式按对象 `e` 标签出造型：现代路 = 宽路 + 路缘；现代屋顶 = 平顶楼色块；现代 POI/标注照旧。
  生成器仍整城一个 era（不改生成算法）；编辑器新画对象按“新对象风格”写入 `era`，属性面板可逐个改 / 清回“跟随整城”。
- **对象级外观 `look`**：`look = { color?: '#rrggbb', width?: 0.2~6（线宽倍率）, opacity?: 0.05~1, size?: 0.4~4（图标/字号倍率） }`；
  空 = 跟随图层。`cityAncientMap` 里以 `ov:1` + `c/wm/op/sm` 属性进样式表达式。
- **贝塞尔柄**：`handles[i] = { ix, iy, ox, oy }`（相对 `pts[i]` 的偏移，文档米）；`hkind[i] ∈ { smooth, symmetric, corner }`。
  有柄的段走三次贝塞尔；无柄 + `smooth:true` 仍走 Catmull-Rom（与旧文档同形）。
- **街区内部重抽**：`block.rerollSeed`（整数，每次重抽 +1）、`block.seed` 同步；重抽出的宗地 `custom:true`、id `u-parcel-N`；
  锁住的宗地保留，与锁定宗地撞位的跳过；锁定街区拒绝重抽。
- **手画城墙**：`walls[] = { id:'u-wall-N', kind:'wall', era, thick, moatW:0, moatD:0, moatKind:'none', loop, solid[], gates:[], towers:[], moat:[], barbicans:[], waterGates:[], custom:true }`；
  已有生成城墙（非 custom）时 `addWall` 拒绝；手画城墙替换旧的手画城墙。
- **手画过水桥**：`bridges[] = { id:'u-bridge-N', kind:'cross', grade, water:'water', pts, custom:true }`（与生成器 cross 桥同形）。
- **生成器几何修补读数 `meta.geomFix`**：`{ dead:{ extended, trimmed, dropped, left }, bridge:{ added, fixedEnds, cut, runs } }`（`cityGeomFix.fixGeneratedGeometry`，同 seed 同结果）。
- **编辑器纯模块**（`src/renderer/src/utils/`）：`citySnap.js`（吸附：对象默认开 / 角度线·网格默认关 / Alt 暂关）、`cityTransform.js`（包围框 + 平移/旋转/缩放/镜像）、
  `cityEditOps.js`（14 个几何操作：circularize / continue / copy / delete / disconnect / merge / move / orthogonalize / paste / reflect / reverse / rotate / split / straighten；各带 `available` 前置条件）、
  `cityBool.js`（面布尔：union / difference / intersection，polygon-clipping 注入，只做湖 / 绿地 / 手画面）、`cityBlocks.js`（改路局部重算围合街区 + 街区内部重抽）、
  `cityBezier.js`（贝塞尔柄采样/设柄/顶点类型循环）、`cityGeomFix.js`（生成器几何修补）。
- **撤销**：`CityCanvas` 整份快照撤销，默认上限 **50 步**（`undoLimit` 可配），每条带动作名（按钮悬停与抽屉里显示），方向键微移 / 滑杆连按按 1.6s 合并成一条。

## 3. 图层字段

### districts[]（片区肌理，2026-12-26 新增）
`{ id, cx, cy, ang, dens(0.4~1.32), use, poly }`
- `ang`：片区街道主朝向（rad，mod π）；`dens`：密度（核心高、外围低）；`poly`：Voronoi 片区多边形（原型 px → 文档米）。
- `use ∈ { market 商市, res 居住, civic 官署/寺观/园地, craft 仓储作坊, garden 园圃菜地 }` —— 决定街区内用地占比与建筑形态。

### blocks[]（路网围合面 = 街区）
`{ id, poly, center, area, tone(0..3), dens(0.18~1), cover, use, style?, districtId, estate?, estatePlan?, palace?, vacant?, grow?, yardPoly?, trees?, well? }`
- `poly`：路网围合的不规则多边形（边 = 道路中心线），街区之间不重叠。
- `cover ∈ { built, park, orchard, green }`；`palace:true` 时 `cover` 仍为 `built`（渲染器先判 `palace`）。
- `estate:true` + `estatePlan { yardFill, yard, roofs[], trees[[x,y,r]] }`：整块大院（官署/寺观/大宅/仓场），无 parcels。
- `use / style`：`style ∈ { dense 连排密铺, court 围院留芯, sparse 疏落 }`，由 `use + 街区种子` 决定；
  小街区/窄楔形（面积 <560px² 或短边 <2.7×行高）强制 dense 并取消随机留空（不产出“空块 + 孤儿房”）。
- `dens`：街区密度（决定 `gap = dens>0.62?0.7: dens>0.32?0.8:0.9` px × S 与行距/面宽）。
- **2026-12-29 观感/密度修订**：`BUILD_USE` 面宽/行距加大（res 行距 7.4~9.4px、面宽 6.6~9.8px，屋顶 p50≈5.3×4.5m），屋顶在宗地槽内贴到 0.25px 留缝（此前留 0.9px 导致小方块）；
  `court` 围院内芯**封顶**（≤ 两排进深+6px，小街区按 50% 缩），不再让大街区只围一圈房、留出巨大空芯；
  小街区按可用宽度等比收小行高/面宽；沿江带状大块（采样水面 >24%，面积 >1500px²）判 `cover:'park'` 滨水绿带（不再是“空可建街区 + 孤儿房”）；
  garden/civic/craft/墙根/外圈的 park/orchard 概率下调（耕/绿占比降到约 1/3 街区面积，原来近一半）。
  实测（aurelia 520m stone）：parcels 2278→2560，屋顶覆盖率（屋顶面积/建成街区面积）11.6%→26.9%，屋顶像素数 67k→121k（+80%），
  `city_parity` 门禁 roadOnRoof / waterOnRoof / waterOnRoadUnbridged 仍为 0/0/0。
- `vacant:true`：人口生长下还没到入住人口（整块空园地，无 parcels / 无 estatePlan）。
- `grow:'partial'`：部分建成（沿街连片推进的前沿）。
- **2026-12-30 院落绿化（观感）**：`style:'court'` 的围院街区多 `yardPoly`（内院矩形，文档米；渲染时裁在街区里铺浅绿院地 `#dfe8d0`）；
  `trees:[[x,y,r],...]`（文档米，r 为树冠半径）——围院院内 1~3 棵（约 1/4 的院只留草地不种树），排屋缺口 hole 约一半补 ≤2 棵；
  `well:[x,y,r]`（约一半的围院一口井台）。这些点生成时都用已落屋顶盒（多留 0.35px）、路廊、水面、墙线、街区边界逐个避让，
  不压屋顶/不压路/不落水；都是 block 级字段，拖街区时随 `translateObjectInPlace` 一起平移。
  地标院落（衙署/文庙）与宫城 `plan` 在 ops 末尾补了院树（`tree` op）与衙署前庭甬道（`rect` op），plan 词汇不变；
  院落树 `lmTree` 改走 `drawTreeDisc`（与街区树同一套冠形/阴影）。

### parcels[]（宗地 = 屋基矩形）
`{ id, blockId, poly, tone(0..2), court?, courtGreen?, birth }`
- `poly` 为矩形（朝街区 OBB 主轴或转 90°，与街区最长边夹角 < 5°）。
- 渲染屋顶 = `lotRoofRect(poly, gap)`，`gap` 由所属 block.dens 推出（渲染/测试/生成同源）。
  2026-12-29 起每块屋顶加极淡投影（右下 0.5/0.65px×S，rgba(96,86,68,0.13)）+ 四坡屋脊线（`drawRoofRidges`，与地标/大院屋顶同一套画法）；
  屋顶填充色从 `#e0ded7/#dddbd3/#e2e0d9` 压深一档为 `#d9d6cd/#d5d2c8/#dcd9d1`（描边 `#bab8b0` 不变），屋顶与街区底 `#e9e9e4` 分层更清楚。
- `court:true` → 屋顶用浅绿 `roofCourt`（院中绿化）；`courtGreen` 只是色调变化位。
- `birth ∈ (0,1]`：该户入住人口（pop ≥ birth 才出现在 parcels 里）。

### roads[]
`{ id, grade, pts, smooth?, w? }`，`grade ∈ { arterial, main, lane, river, highway, outer }`。
- 主干骨架由 `planArterials` 生成（城门 → 老城小环 / 穿城轴，Catmull-Rom 平滑），其余由片区肌理街道场流线生成。
- `smooth: true`（2026-12-27 续，编辑器可勾“平滑曲线”）：`pts` 当控制点，渲染按 Catmull-Rom → 三次贝塞尔过点平滑曲线画（`cityDocRender.sampleSmooth` / `pathPoly(ctx, pts, false, smooth)`）；河 `water.rivers[].smooth` 同理（`riverPolygon` 细分）。
- 手画对象带 `custom:true`、id 形如 `u-road-N`；`u-bridge-N`（画桥工具，见 bridges）。

### water
`{ rivers:[{id,pts,ws,w}], tributaries:[{id,pts,w0,w1,e0,e1}], lakes:[{id,cx,cy,r,poly,ring,belt?,area?}], morph:{ islands,braids,wetlands,piers } }`

### walls[]
`{ id, kind:'wall', era, thick, moatW, moatD, moatKind:'water'|'dry'|'none', loop, solid[], gates[], towers[], moat[], barbicans[], waterGates[], detail? }`
- `loop` 为城墙内缘闭合环；`gates[].p` 必在 `loop` 上（`planGates`：官道穿墙处 + 环上最远点采样，间距 ≥112px，共 ≤ era.gates 座：stone 8 / earth·ruin 3 / open 8）。
- `era='earth'`：`thick=8.6px×S`、`moatKind:'dry'`、`towers` 为顺墙方木楼、`detail { layers:2, posts:[{x,y,nx,ny}] }` 木栅桩位；无瓮城/无宫城。
- `era='ruin'`：`solid` 按 keep=0.42 断成段；`moatKind:'water'`；渲染器画拆墙遗址路 + 虚线旧址。
- `era='open'`：`thick=0`、`solid` 全灭、`moat:[]`、`towers:[]`、`gates[].pav=null`（旧门留作地名/关厢）；渲染器在 `loop` 上画环城林荫道 + 两侧行道树。

### 其它
- `landmarks[]`：`{ id, kind, name, icon, x, y, cx, cy, ang, side, w, d, poly, plan, compound }`
- `bridges[]`：`kind:'cross'`（道路×水面湿段 → `pts` 沿路中线）或 `kind:'pair'`（`{a,b}` 跨江配对）。
- `pois[]` / `labels[]`：带 `blockId`（POI）与 `presetKey`（标注档位）。
- `country { blocks[], hamlets[] }` / `suburb { lanes, lots, blocks, parks, steles }` / `street { trees, crosswalks, busStops?, channel:{flares,islands} }` / `palace { cx,cy,ang,side,w,d,plan }`。
  `street.busStops`（2026-12-30，现代城）：`[{x,y,ang}]` 公交站，沿主干道折线每 ~58m 左右交替、落在路缘外（half+3.3m）。
  `street.crosswalks`（现代城 2026-12-30）：`[{x,y,ang,half,cls}]` 路口斑马线（同古城字段）；现代城按“实际道路折线”取点、每路口 4 组。
- 小树渲染（2026-12-29，`cityDocRender.drawTreeDisc`）：公园/大院树改成软阴影 + 三瓣错位圆的不规则冠形（冠底 `rgba(76,100,58,0.92)`、树冠 `rgba(104,132,76,0.95)`、冠缘 + 左上受光）。
  **行道树（`street.trees`，613 棵，主干两侧每 13px×S 一棵）不再画在底图层**——1.2px/m 全景里只是直径 3~4px 的绿点，用户反馈“绿色圆点很奇怪，是行道树吗？”；数据保留在 cityDoc 里，留给以后按放大层级单独叠加。

## 4. 生成器版本

- `meta.generatorVersion = 4`（2026-12-26 续）：+ 人口生长（pop）+ 时代档（era：土城/残城/开城）+ 空块治理/围院自适应。
- `meta.generatorVersion = 3`：片区肌理场 + 城门骨架主干 + 双族巷网 + 片区用地/建筑形态分化 + 稳定 ID。
- 旧 v2（下标 ID、无 districts、全城同一街道场）仅历史文档可读，`normalizeCityDoc` 仍兼容。

## 5. 契约里明确“未做”的（别当成已有）

> 2026-12-27 续：城市画布（CityCanvas）已落地；下面“未做”清单按现状更新。

- cityDoc 原生编辑器已做（`CityCanvas.vue` + `cityEdit.js`）：浏览 / 生成 / 编辑三态；路、房屋、标注、POI、街区/绿地、地标、城墙与门、河湖桥均可选/增/删/拖动/改属性；左工具条（含画路/画房/画标注/加 POI/开门/画河/画湖/画绿地/加地标/橡皮）+ 右侧图层/属性抽屉（可收起）+ 底部选中条；撤销/重做（快照 20 步）；可从空白起手（`emptyEditableCityDoc`）。
- 顶点级编辑（2026-12-27 下午接力新增，`cityEdit.js`）：选中道路 / 河流 / 房屋后显示顶点手柄——拖白点改形状（`setVertexInPlace`）；双击线上加点（`nearestEdge` + `insertVertexInPlace`，路/河至少留 2 点、闭合多边形至少 3 点）；Alt+点顶点或选中顶点后按 Delete 删点（`removeVertexInPlace`）；“线型 → 平滑曲线”勾选 = `smooth:true`（弯道）。画桥工具：按住从一岸拖到另一岸 → `bridges[]` 增 `{ id:'u-bridge-N', kind:'pair', a, b, grade, custom:true }`（自动上锁）。
- 2027-01-02 编辑器全卷已做（`CityCanvas.vue` + 上列纯模块）：多选 / Shift 框选（可见层相交即选）；多选包围框（角=缩放、圆点=旋转）与单选顶点白点；吸附（对象默认开，角度线 / 网格底栏开关，Alt 暂关）；
  14 个几何操作条（每项带前置条件，禁用时悬停给原因，每条一条撤销）；面布尔（并 / 差 / 交）；贝塞尔柄（顶点类型循环 + 拖柄）；城墙新画、手画过水桥、手画对象可选古风 / 现代；
  数值属性（X / Y、长度、宽、角度、缩放；多选显示“多个值”）、方向键微移（1m / Shift 5m）、复制粘贴（Ctrl+C/V/D，粘到鼠标处）、对象总览（筛选 / 定位 / 批量锁定·解锁·删除未锁定，显示“共 N 个 / 已选 N 个”，删除前自动备份、一条撤销）、
  街区内部重抽（`prop-reroll`）、改路后局部重算街区（锁住街区留空标橙）、主题 2~3 套 + 图层透明度 / 上下顺序 + 对象外观覆盖、PNG 导出（同 cityDoc、同纸面样式）；撤销 50 步 + 动作名 + 拖拽合并。
- 未做：房屋自由多边形画 / 旋转缩放属性（数值缩放是选区整体缩放）；建筑 L/U 围合单体、地块合并/拆分；跨城剪贴板；SVG / 切片导出。
- 时代档：stone / earth / ruin / open 原有；**2026-12-27 新增 `modern` 现代/未来城**（无墙无壕、宽路大街区、平顶楼/高层、机动车道；`style` 选 8 套 OFMP 模板子集（`ofmpStyles.js`，© OpenStreetMap contributors ODbL-1.0，经 OFMP building 整理）：`china 中式住宅 / north-america 北美住宅 / europe 欧式住宅 / japan 日式町屋 / office 高层办公 / industrial 工业 / commercial 商业街区 / mixed-residential 混合住宅`，`auto` 按街区性格配（居住 5 套混合、market 在 office/commercial 间取、civic→office、craft→industrial）；科幻风格包未接）；土/残/开城专属地标形体仍沿用砖石院落 plan。
  **2026-12-29 现代城路网“去棋盘化”**（`cityModern.js`）：网格 (u,v)→文档坐标那一层加了低频平滑位移场 `warp`（±0.055×extent，缓弯），道路按 12 段折线采样后裁剪、街块四角/宗地顶点都走 `toDoc`（同一套网格拓扑不变）；河道/湖保持原位，建筑避水仍用变形后坐标判；变形后四角越出 frame 的街块整块丢弃（保画幅断言）。
  **2026-12-30 现代城楼群与街道家具**（`cityModern.js` + `cityDocRender.js`）：
  - 修 `eraOfDoc` 不认 `modern` 的 bug（`LM_ROOF_ERAS` 只有 stone/earth/ruin/open → 回落 'stone' → `paintCity` 的 modern=false，现代城一直走古城窄路）：现在真的走 `drawRoadsModern`。
  - **2026-12-30 质量修补**：16m 主干在 300m 全景里像黄胶带劈开画面 → `MODERN_ROAD_W` 收到 arterial 11 / main 7.5 / lane 5 / highway 14，渲染 `MODERN_ROAD_RENDER` 同步 + 主干改浅米黄 `#f1e8cf`、人行道带 case+2.6；街区椭圆从 0.95e×0.9e 放宽到 1.04e×1.0e（配合“四角须落 frame 内”检查）→ 城市铺满画幅；现代地标按 kind 给外接余量（6~14m）采样避路避街边（放不下宁可少一个，不盖马路）；现代 POI 采样 10 次避路面。
  - 生成：`blocks[].trees`（沿街区内侧 2.2~3.6m 每 ~9.5m 一棵；按建筑 8 向 ×1.25r 避让 + 斜向路廊避让；住宅密、商务/工业疏）；`street.crosswalks`（主干/主街交叉口 4 组斑马线，按实际道路折线取点，横条 half=0.80×路半宽）；`street.busStops`（主干道每 ~58m 一座、左右交替、路缘外 half+3.3m，避开河湖与其它路口）。斜向大道（16m）路廊内不再落楼/树（`polyDiagDist` / `nearDiag`）。
  - 渲染：`drawModernBuilding` 楼顶高低错落（≥24 层约六成退台冠顶、其余天线；≥30 层部分直升机坪；8~17 层四成 / 3~7 层三成屋顶设备盒；低层厂房采光带；办公玻璃楼约三成浅灰石材变体）；`drawModernLandmark` 按 kind 造型（civic 圆顶/中庭、station 雨棚栅条、hospital 十字楼 + 红十字、stadium 椭圆看台 + 绿茵场、tower 观光环 + 天线红灯、mall 天窗带、hotel 泳池、park 环园路 + 小池 + 树、dock 栈桥）；`drawRoadsModern` 画 4 条白横条斑马线与淡蓝顶棚公交站（带站牌）。
- 装饰层避让（2026-12-27 下午接力新增，`cityDocRender.layoutCityDecor`）：POI 圆标 / 地名 / 路名按“优先级 → 确定性哈希”做**屏幕像素空间**占位（城名/选中/自建 > 地标 > 坊名 > 路名沿线 > POI 圆标 > POI 小字），相撞的后放置者跳过——全景只露出一部分 POI（520m 石城约 190/480），放大后逐步露出（6px/m 约 400/480）；POI 小字只有 ≥2.0px/m 才出，贴在圆标右侧（不再压在圆标上）；路名沿整条折线按弧长逐字排（支持多段弯路，过急弯不硬排）。选中对象强制可见。导出 PNG 走同一布局。
- 装饰层全景圆标（2026-12-29）：`pxPerM < 1.6` 时 POI 圆标用 6.4px（不画图标、避让半径也按 6.4 算），放大 ≥1.6px/m 恢复 8.2px + 图标；`layoutCityDecor` 返回 `rPx` 供绘制/测试同源。全景露出 POI 192→211（石城）/ 现代城 94，底图屋顶不再被 200 个大圆点盖住。
- 存档量化（2026-12-29）：落盘前 `compactCityDoc(doc)`（`cityDoc.js`）把数值压到 2~3 位小数（坐标 1cm；角/单位向量/密度 3 位；`meta.proto.scale` 与 `seedInt` 原样保留），结构/id/字符串不变；`cityProject.cityRecordForSave` 与 `projectStore.saveCityDoc` 两处落盘入口都走它。默认 520m 石城整份 JSON 1.87MB → 1.01MB（-46%）。运行期内存文档仍是全精度。
- 生成性能（2026-12-29）：街区级预判 `faceGeo { wet, wall }`（`nearWaterBlock` 用精确距水距离，避免大 pad 调格索引漏判）——离水/离墙远的街区跳过逐屋基 `wetPoly`/`clearOfWall`。
  **2026-12-29 二批纯性能优化（生成结果逐字节不变：SHA1 ecc89c4b3a49 前后一致）**：
  `PtHash` 格子表 Map→扁平数组（`near` 占时 210→62ms/4 次）；`buildRoadFacesPx` 边/访问键数值化（不再拼字符串）+ 线段 ts 数组相交才创建 + 共用比较器；`findJunctionsPx` 接触点聚类改 5px 网格邻域（原 O(n²) 全扫）；`buildStreetDetailPx.blockedByRoof` 屋顶盒 24px 网格索引；`nearWaterBlock` 每段包围盒快筛 + 平方距离；`segPolyDist` 去闭包/数组（`pdPoint` 提到模块级）；`makeFieldDistrict` 逐格内联（不再每格建闭包/segDist 对象）。实测（Node，4 次预热后中位）：单次生成 700~950ms → **300~460ms**；`node --cpu-prof` 总耗时 2320→1540ms/4 次。真机 `drill_city_canvas`：重生成 1094→**450ms**（含锁定合并+底图烘焙）、编辑帧 avg 2.27→**0.65ms**、底图烘焙 676→**125ms**。
- 渲染细节二批（2026-12-29）：
  - `drawRoofRidges`：近方形屋顶 `L/2-wid→0` 会把屋脊缩成一个点、4 条戗脊变成“画叉 X” → 屋脊长度给下限 `0.16L`；
  - 地标/殿宇屋顶 `lmRoof` 加淡影（右下 0.55/0.7px×S，rgba(86,78,62,0.16)）；大院 `estatePlan.roofs` 加淡影并按序号分主屋/杂屋三档色（`lmRoofPalOf(doc)` 的 dark/mid/light）；
  - 关厢 `drawSuburb`：后排院落不再画“内缩一圈描边的规整小方框”，改成院地 + 1~2 间带屋脊/淡影小屋（+ 偶尔一棵 drawTreeDisc 树）；沿街铺面（`suburb.lots`）约 87% 改画成小屋顶（屋脊+描边），其余留敞院；关厢公园树改 drawTreeDisc；
  - 桥 `drawBridges`：跨江配对桥加水面落影 + 3 道桥墩横档 + 桥头一对石墩；过水桥栏杆加深（`#948b78` 0.85×S）+ 首尾桥头端柱。
- 渲染细节三批（2026-12-30，郊野 `drawCountry`；纯渲染，`country` 数据与 cityDoc 生成结果不变）：
  - 林地 `forest`：树改 `drawTreeDisc`（冠形/淡影/受光），30 颗/块、大小两档（大冠 26%），不再是一样大的平涂圆点；
  - 果园 `orchard`：保留株行线，行上随机点小树（≤60 个候选、按面内裁剪）；牧场/草甸 `pasture`/`meadow` 各零星 5 棵孤树；
  - 水田 `paddy`：垄线改灰蓝 `rgba(98,134,140,0.32)` + 整块罩 `rgba(176,208,214,0.20)` 淡蓝水光；菜园 `garden` 垄距 1.25→1.0；非条田地块按 `tone` 取两档底色；
  - 树篱：约 58% 田块一道、其中约 4 成再一道；沿边画成轻微横向摆动的双色软绿篱带（深底 2.3×S + 浅芯 1.1×S），不再是一颗颗圆点连成的“绿点线”；
  - 村舍：约一半村落加屋后小池塘（`ellipse`，离村心 21~26px、半径 4.8~6.3px×S）与 2~4 棵村树（避开房屋矩形与池塘，带余量）。
- 锁定（`cityDoc.locks = { layers:[], objects:[], blocks:[] }`）：锁定对象/图层/街区，重生成走 `cityLock.mergeRegenerated` **硬锁**——锁住的不挪不删不改，新结果与锁定街区/对象冲突处丢弃并在 `meta.regen.conflicts` 留空标记（图上橙色斜线“留空”圈）；重生成前自动备份（`CityCanvas` 内存备份，可“恢复备份”）；锁定字段随 cityDoc 落盘。
- 存档（`projectSchema.PROJECT_VERSION = '1.1.0'`，迁移器给旧项目补 `cities:{}`）：`project.cities[cityId] = { params, doc?, locks? }`。
  - 没动过的城：**没有条目（0 字节）**；
  - 生成/改参数但没手改：只存 `params`（**cityDoc 0 字节**；默认参数连条目都不写）；
  - 手改过（或重生成合并了锁定旧物）：整份 cityDoc + locks 存 `project.cities[cityId]`（量化后默认 520m 城约 1.0MB，未量化 1.8MB，均 ≤ 2.5MB 红线）；`cities` 不进项目快照（与 `maps` 同口径），清空/还原用 `clearCityDoc` 回到只存参数。
- 入口修订（对 12-22“城市=AreaMap 生成底稿预设”）：城市 / 城镇 / 村落节点（`city` / `town` / `village`）下钻一律进 **CityCanvas**（`viewLevel` 仍是 `area`，不新增层）；其它区域节点仍走 AreaMap。区域图（AreaMap）**多城简版**（`cityOverview.js`）：每座城画城墙轮廓/外环 + 主干路骨架 + 城名 + 城际路，几何按 `id|layer|seed|era|extent` 缓存、不生成整份 cityDoc、不落盘；双击城简版进 CityCanvas。AreaMap 里旧 `citydoc-*` 投影数据仍按普通区域对象显示（退场/迁移规则仍待定，暂保留旧“城市底稿”面板作兼容入口）。
- 写实标注层：POI 带 `color` 彩色圆标 + Canvas 图标（`cityDocRender.paintCityDecor`）；`labels` 里 `kind:'street'` 带 `roadId`，渲染层沿路逐字排字；现代城/古城都生成 ≥100 条地名与路名；POI 小字做碰撞避让。
- 名字当桥（CityCanvas 浏览/编辑态）：选中地点 → 只读全文搜三源 = Obsidian 知识库（`sitianAPI.vaultNoteSearch`，若可用）+ 司天文字（项目实体描述字段 + 当前城 POI/地标/标注备注）+ 外部文稿（`sitianAPI.ronghuaSearch` 若存在，或本会话只读选择本地文稿文件夹 `.md/.txt/.json`）；结果按来源分组、点一条看原文并高亮，不写回、不导入、不跑 AI。
- 多城/跨城：区域图简版已做（100 城首屏实测 ≤0.2s、缩放不重算）；跨区域真实道路接线/城际几何网络尚未做（城际路目前按最近邻粗连）。
- 未做：SVG/切片/交互图导出（当前仅 PNG，导出含图层可见性、POI 圆标、路名/地名，分辨率 1800px 目标宽）；现代/未来城细形制（高架/轨道/穹顶等科幻元素）与科幻风格包；12-26 未移植项（土/残/开城专属地标形体、开城现代平顶楼、街宽倍率）。
