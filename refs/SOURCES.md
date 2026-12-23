# 抄源登记处（SOURCES）

> **规矩（2026-12-11 用户拍板）**：任何“要抄的东西”必须先在这里登记一行 ——
> 竞品产品、官方文档、教程、参考图、素材包，都算。
> **没登记 = 不存在**：下一轮的人（或下一个我）找不到它，就等于这一轮没喂过。
>
> 与 `MANIFEST.md` 的分工：
> - **本文件** = 台账：**抄源是谁、在哪、给了什么、吸没吸收**（产品/文档层面）。
> - **MANIFEST.md** = 逐张图的**口径**：要抄的具体事实（数字/色值/画法）+ 判据。
> 新抄源一律先在本文件加一行，再把图/链接喂进 MANIFEST 对应小节。

## 一、已登记的抄源

| # | 抄源 | 类型 | 在哪 | 抄它什么 | 吸收状态 |
|---|---|---|---|---|---|
| 1 | **Europa Universalis IV（EU4）** | 游戏（竞品） | 图：`refs/src/20261027-08/09`、`20261129-01~03`、`20261202-01/02`、`20261210-01~04`、`20261211-01/02`、`20261214-01（平原/草原·超平坦）`、`f38df6c8…`、`e146868…`、`cb29fac…`、`e191007…`、`d55eccc…`、`c6ab2ff…`、`v2-c042…`、`res_7690…`、`ss_4d65…`、`90634c6…`、`2773b00…`<br>文档：[Map modding](https://eu4.paradoxwikis.com/Map_modding)<br>教程：[EU4 全架空地图制作教程](https://www.bilibili.com/opus/972941471336366081) | 政治图配色/地形透出、国界三线夹心、省名与国名三档、海面平涂、标签沿形 | 🟡 大量已吸收（见 MANIFEST §四/§六/§八/§九）；**地形起伏的资产管线未做**（本文件 §三） |
| 2 | **Stellaris（群星）** | 游戏（竞品） | 图：`refs/src/星域视图1~6`、`星链接线1~3`、`cdc2745b1e`、`d132f186e8`、`OIP.webp` | 星域=暗底+极细亮边、航道单色青、帝名小字、边界粗细随缩放分档 | 🟡 部分吸收（见 MANIFEST §〇/§7.5） |
| 3 | **Azgaar / FMG** | 生成器（对标物）；**编辑器交互（2026-12-23 取证）** | 图：`refs/src/099f3d53…png`（世界总览）；源码浅克隆 `build/fmg-probe/`（不进版本视野）：`src/ui/map/viewbox-events.ts`、`src/controllers/economy/routes/route-editor.ts`、`routes-overview.ts`、`src/controllers/context-menu.ts` | 生物群系高饱和、经纬网、山用阴影线符号、海一整片青绿；**编辑器交互**：单击对象即开专属编辑器（openEditor 分派，无需先切工具）；右键=光标下实体菜单（elementsFromPoint 最上层优先）；Route Editor 控制点“拖=改/点=删/点线=加点”+ 状态栏四句提示 + Name/Group/Tags/Length + 锁定/拆分/删除（Delete）；Routes Overview 表格（定位/名称/分组/长度/编辑/锁定/删除 + 搜索 + 全锁/解锁/删未锁 + CSV）；Delete 删选中、Esc 关编辑；`lock` 路线重生成时保留；无全局撤销 | 🟡 观感未吸收（MANIFEST §7.3）；**编辑器交互 P0 已吸收（2026-12-23：AreaMap 统一命中 / 属性条改名删除 / route 控制点三操作 / zone 整块拖，见 `docs/plan/AREA_EDITOR_RESEARCH_20261223.md` §P0 落地）**；总览表 / 锁定 / 右键菜单（P1）未做 |
| 4 | **地理图册（分层设色）** | 纸质/出版地图 | 图：`refs/src/v2-77de83…`、`河流1~4`、`局部行政图参考.jpeg` | 分层设色（0-200 绿/500 黄/1000 橙/2000 棕/4000 深棕/冰盖白）、河树枝状锐角汇入、300 碎片国样本 | ⏳ 未吸收 |
| 5 | **SP-1025** | **自家旧原型**（已删除） | 原图已被用户删除（2026-11-01） | 曾用于星域/恒星系观感；事实已内化进代码 | ✅ 已内化（MANIFEST §二，原图不依赖） |
| 6 | **Cartographer**（Jannchie/cartographer） | 生成器（对标物） | 代码：https://github.com/Jannchie/cartographer ；在线版：https://jannchie.github.io/cartographer/ ；MIT | 聚落生成：张量场流线街道网（等高线/河岸/海岸/环路/基础方向按倍角权重混合）+ 宗地细分（Vanegas 2012：沿街切前缘条带再垂直切地块）+ **人口滑块连续生长且已建建筑不动** + 四文化形态（西方有机港镇/中国里坊/日本城下町/伊斯兰麦地那）+ 地块 hover 详情与职业人口统计 + SVG/PNG 导出 | 🟡 部分吸收（2026-12-14）：**张量场 + Jobard–Lefer 等距流线 + cellSites 已落** `prototype/map-bing-style.html`（`buildField` / `traceStreamlines` / `cellSites` / `joinEnds` / `pairBridges`）+ **`outer.ts` 的 farm/wild/vegetation 郊野规则**（`buildCountry`：杜能圈用地、条田垄向、林地点树、村落与郊野路）+ **`wards.ts` 的 subdivide 宗地细分**（`parcelsOf`：前缘条带 + 垂直切块 + 内院二分），街区由等边五边形蜂窝改为四边形长条、再切到 7482 块沿街宅基地；**人口连续生长已吸收（2026-12-18，P13：`CFG.pop` + `birthOf/lotBirth/formBirth` + `--grow` 八项；抄 `history.ts groupForm/schedule`；当晚修掉纯哈希撒点，改 0.88 位置 + 0.09 沿街连片序号）**、**四文化形态已吸收（2026-12-18，P14：`CFG.culture` + `CULTURE` 倍率表/词表/命名池 + `--cultures` 七项；抄 `packs/classic/{eastern,western,wa,islamic}` + `tensor.ts motifBias`）**、**文化地标形体已吸收（2026-12-18，P15：`landmarkPlan` op 表 + `runLandmarkPlan` + `--cultures` 形体判据：东方院落/西式尖顶+十字/和风鸟居+石垣天守/伊斯兰圆顶+宣礼塔）**、**街坊级结构已吸收（2026-12-18，P16：`assignDistricts` 后贴 `cell.dist` + `drawTeraCell`/`drawSouqCell` + `--cultures` wards 判据：东方 **7 大坊分区/坊名**（**坊墙绘制已撤销**：逐街区套框/断渣/Voronoi 斜切都失败）/和风武家地·町人地·寺町/伊斯兰大清真寺旁巴扎铺位；抄 `eastern/lifang.ts` 分区思想 + `wa/jokamachi.ts` + `islamic/medina.ts`；中轴宫城已于 2026-12-19 抄入：buildPalaceAxis 多坊合并+4进中轴院落，抄 compose/chinese.ts eastCompound/jin/wingFill，判据 --palace）**、**职业人口与 hover 详情已吸收（2026-12-19，P17：`occHousehold`/`peopleStats`/`describeAt` + `--people` 判据；抄 `people.ts` 户-行当-人口模型 + `describe.ts` describeAt 命中序 + 四文化 `people.ts` 的 mix/EXTRA 权重；东方=士农工商兵僧道杂役 7 组，四文化各组互异）**；**`src/settlement/walls.ts` 城郭已吸收（2026-12-14 第二轮）**：`buildWall`（进出水断成 solid / 干道交点设门 / 断口两端塔 + 角塔 + 沿墙补塔）+ `moatOf`（外侧等距偏移、临水段不挖、两头 `toWater` 挖进水里、门外架桥）+ `insetLoop`/`simplifyLoop`/`cleanLoop`；**P2/P3 再吸收**：尽端巷 `blindAlleys`（土城，`prototype: blindAlleys`）、瓮城 `barbican`（`makeBarbican`，外门=干道∩外围、错位）、标注避让/优先级（`render/atlas/svg/displayList.ts renderLabels` → `layoutLabels`，P3）；**棱堡 `bastioned`、城门外接路 `routeGate`/`connectGates` 仍未抄**；**观感二轮（2026-12-16）再吸收**：`landmarkWards.ts`/`compose/chinese.ts` 的中轴院落（门 + 正殿 + 两侧配殿/廊庑、各进院依次收小）→ `prototype/map-bing-style.html: buildLandmarks / drawYamen / drawTemple / drawMarket / drawTower`；`zoning.ts placeLandmarks` 的沿主街选址（候选 = 主街上的点、退到路外一个进深、方向顺街）→ `buildLandmarks`；`civic.ts` 的院落局部坐标摆法（主楼/侧翼/露天场地/院墙）；`parks.ts`/`garden` 的园圃树行 → `drawCellGreen`（分类规则 `classifyCells`）；**观感三轮（2026-12-16）**：`generate.ts` 的 `main`（干道/主街，城内段宽）/`street`（`lane+1` 网格街）/`lane`（巷）三级宽度语义 → `map-bing-style.html: pickArterials / buildCity`（主干=主街子集，宽与间距同序）；`render/settlementMap.ts buildingLayers` 的按类别分组 + 屋顶平涂 + 深色描边 + 影子 → `drawBlocks` 的 `lotRoofRect` / `drawEstate`（矩形屋顶 + 大院街区）；**观感四轮（2026-12-17）**：`generate.ts avenueTrees`（主干两侧 `s+=9m` 种树 + `fronting/onPlaza` 避让）/`wards.ts plantTree`（离水<2 + `occ.hitsPoint(p,r*0.5)` 树冠不压房）→ `map-bing-style.html: buildStreetDetail` 主干行道树（不种主街、避屋顶/地标/水）；`settlementMap.ts treeLayers` 的 `minScale=detail` 层级思想 → 1× 只留稀疏树点；`pal.curb`/`pal.gutter` 路缘石 → `drawCurbs` 主干/主街两侧浅铺装带；**抄源收尾（2026-12-17）**：`walls.ts bastioned` 五角棱堡 → `drawBastion`（替方马面，画法层不动 towers 几何）；`settlementMap.ts roofLines` 四坡顶屋脊/戗脊 → `drawRoofRidges`（只给大院大屋，低倍不成噪声）；`gen/contour` 等距线思想 → `drawWater` 主江岸外两条水位痕（只画陆地侧）；**城门外接路 = `extendCountryRoads`（原型观感二轮已做，接关厢/官道；上游 `routeGate` 的 A* 代价寻路是给内墙/庄园门用的，主城门本就开在干道上，不照搬）** |
  **Maki 图标已吸收（2026-12-20：@mapbox/maki@8.2.0 CC0，22 个 SVG path 原样内嵌 const MAKI，POI 彩色圆标+白图标；图标分流按时代/形制，非现实文明）**；**建筑避让路廊已吸收（2026-12-20：抄 ctx.ts placeable/clearOf，buildRoadCorridor + clipRoofOfRoads 放房前裁路廊、裁不干净不画，撤销 drawBlocksMasked 擦穿，roadCutStats after=0）**；

| 7 | **Watabou MFCG**（Medieval Fantasy City Generator） | 生成器（对标物） | https://watabou.github.io/city.html | 城形 warp 笔刷（改城形而不动街坊）、街区水平（这个量级的地图一张该有多少个街区）、SVG/PNG/JSON 导出、JSON→City Viewer 的 3D | 🟡 水平尺已核（2026-12-17）：原型街区数 499 / 宗地 5039 / 城门 7，量级合理；warp 笔刷属编辑器阶段（观感路线尚未到），JSON→3D 不做 |
| 8 | **Magna Urbis** | 生成器（对标物，AGPL-3.0） | https://github.com/dunkean/magna-urbis ；https://osm-apps.org/?app=1945111793 | 全链 terrain→river→road→street→roof 的分层与数据形状、2D/3D 双出、导入 OSM/Watabou/Azgaar 的接口 | 🟡 **分层思想已读并确认一致（2026-12-17）**：README 六层 relief→water/climate→settlements/roads→towns(quarters/streets/walls/gates/bridges/parcels/roofs)→maps(6 styles)→edit/export，与司天路线「观感>生成器>编辑器」同构；**实现不可抄**：Rust/WASM + WebGL2/WebGPU + 115 文化 + 神经地形，架构级平台不是可搬的函数，且 AGPL-3.0。**结论：作架构对标，不进 HTML 原型** |
| 9 | **Chen 2008 / Vanegas 2012**（论文） | 论文 | https://www2.cs.uh.edu/~chengu/Publications/streetModeling/street_sig08.pdf ；Vanegas 2012 Parcels | 张量场超流线的参数（线距随片区、0.55sep 停线、merge 合并比例）；宗地：沿街切前缘条带（进深=宅深）再垂直切面宽，过长过碎再递归 | 🟡 部分吸收：流线 → `map-bing-style.html: traceStreamlines`；宗地 → `parcelsOf`；**尽端巷已做**（P2 土城 `blindAlleys`，原注记"未做"已过时）；P8 街区几何层改矩形 `rectifyCells`（Chen/Vanegas 的规则地块思想，非直接抄） |
| 10 | **OSM Carto** | 样式（观感抄源，CC0-1.0） | https://github.com/openstreetmap-carto/openstreetmap-carto（landuse 配色表；原链接 OpenStreetMap/OpenStreetMap-Carto 是 404，2026-12-17 更正） | farmland `#eef0d5` / meadow `#cdebb0` / forest `#add19e` 的 landuse 习惯；道路按等级分线宽；label 带白色光晕 | 🟡 部分吸收：`FIELD_COLOR`（农田/林地/牧场）+ `PAL.road/roadCase`；道路等级线宽表已落 `ROAD`（trunk 3.6 / major 2.2 / minor 1.4 / alley 1.1、只有主级以上描边）；**label 白晕（lineWidth 3）+ 避让已按规范做**（`layoutLabels`，P3，互压 1→0）；**观感二轮（2026-12-16）**：`ROAD` 重定层级（主干 4.0/5.8 暖奶油 + 深暖描边对比度 2.29、主街 2.6/3.7、副街 1.15 不描边；官道 3.6/5.3 土黄）、`FIELD_COLOR` 降饱和贴近 farmland/meadow 习惯 + 田垄/树篱/林带纹理 → `prototype/map-bing-style.html: ROAD / drawStreets / drawCountryside`；**观感四轮（2026-12-17）**：`highway=*-with-sidewalk` 两侧铺装 + `crossing=marked` 斑马线 → `drawCurbs` / `buildCrosswalks`（只在主干经过的主路口画，非满城）；**许可**：OSM Carto 为 CC0-1.0（公有领域，无需署名；只借配色/线宽习惯，未复制 CartoCSS 文件），已记 THIRD_PARTY_NOTICES §9 |

| 11 | **OFMP**（Open Fictional Map Pointer, ofoa） | 编辑器（竞品，MIT） | 代码：https://github.com/ofoa/OFMP ；源证 `build/ofmp-probe`（浅克隆，2026-12-19）→ 已搬 `vendor/ofmp/`；成品图 `assets/welcome/map-1~3.png` + `src/building/examples/building-styles-overview.png` | **三模块整目录照搬（2026-12-19 暮雨拍板"能搬的都搬进来，禁止重复发明"）**：`vendor/ofmp/name-generator/`（25 文件 6.8MB：中日汉字 + 6 类拉丁地名生成，多时代词表，数据 CC BY 4.0 / ODbL / CC0）、`vendor/ofmp/building/`（68 文件 35MB：8 风格 OSM 街区模板匹配建筑生成，china/japan/europe/north-america + 4 类 global 商业/办公/工业/混合住宅，数据 ODbL）、`vendor/ofmp/style-presets/`（8 文件 2.6MB：OSM/Gray/Bright/Dark 样式，CC0/Maki/Temaki）。**结论**：司天原型古风是错路（暮雨 2026-12-19），司天是**多时代**；`building/` 8 风格 + `style-presets/` 4 皮肤补多时代建筑/外观。`name-generator/` 是 GeoNames 真实地名统计词库，**不是**"世界观→词表配置层"，帮不上原型里硬编码的 `NAME_A/NAME_B`（那是写死在 HTML 里的两组汉字池，欠账是"从司天世界观配置驱动"，2026-12-19 已在 vendor/README 更正）。编辑器核心（1609 文件/196MB）深度耦合原生 JS+SystemJS，**不搬**（撞 Vue 架构 + 产品只吃自家数据红线）。**未接线**：仅落地为 `vendor/` 源码资产（不进安装包），产品侧消费待下一轮 | 🟡 已搬源码 + 版权声明（见 THIRD_PARTY_NOTICES §10）；产品接线 ⏳；**编辑器交互（2026-12-23 取证：官方 `docs/MAP-TOOLS.md` + `docs/USER-GUIDE.md`）**：Select 点选 / 点对象上的节点进节点编辑、Insert Node、删节点/删对象、右侧属性栏或右键菜单、锁定图层、吸附设置、按编辑事务的 undo/redo + History —— 照抄清单见 `docs/plan/AREA_EDITOR_RESEARCH_20261223.md`；**P0 交互（Select 点选 / 点对象节点进节点编辑 / 属性栏改名删除 / 删节点）已吸收进 AreaMap（2026-12-23）**；**2026-12-23 追加整仓复制 `vendor/ofmp/core/`（1330 文件 / 74MB，MIT，含 `src/editor` 316 文件）+ 两个纯几何模块接线进 `src/renderer/src/utils/ofmp/`（line-math.js 最近线段、simplify.js 控制点简化，已带 MIT 署名，见 THIRD_PARTY_NOTICES §9）** |
| 12 | **trainsworld**（circularsquare） | 游戏（竞品，AGPL-3.0） | 代码：https://github.com/circularsquare/trainsworld ；在线 https://anita.garden/trainsworld/ | 全球地图铁路建造游戏：TS + MapLibre + Preact，Rust/WASM 模拟与需求模型，Python 数据管线（6GB OSM/GHSL/人口/铁路数据，ODbL），地名与城市包 | ⛔ **不抄**：代码 AGPL-3.0（进发布产品会传染为 AGPL），数据 ODbL 且含非商用 EuroGeographics 边界。**仅作产品形态对标**（底图用 OpenFreeMap 无 key 的思路可借鉴） |
| 13 | **B站 toy「交通规划」**（LX-DENG） | 互动 toy（无源码） | https://www.bilibili.com/toy/gru6PNm8otNlwyz2/index.html （1752 次玩过，2026-12-10 更新）；配套视频 BV 三条 | 基于现实路网与地形的交通规划 toy：放车站/线路、拟真人流、可否拆站决策 | ⏳ **无源码、无许可声明**，只能观感参考；与 trainsworld 同为“交通规划”题材，不构成司天多时代地图编辑器的直接抄源 |
| 14 | **Terrace Lab / godot-lowpoly-terrain**（XiaoQiGe7，MIT，Copyright 2026 BugMaker） | 3D 地表景观生成器（竞品，2026-12-23 暮雨抓到） | 代码：https://github.com/XiaoQiGe7/godot-lowpoly-terrain ；源证 `build/lowpoly-probe`（浅克隆）→ **整仓复制 `vendor/lowpoly-terrain/`**（1.5MB / 67 文件，MIT 全文保留） | **13 地形类型 35 布局、12 群系**（地表色板+树冠+林下+岸生植物随群系变，高程/局部水位/湿度驱动）；自然世界 = Voronoi 标签 + 元胞自动机平滑 + 域扭曲 + fBm/ridged；**热力侵蚀 + Priority-Flood 最小堆溢流 + D8 汇流**（汇水面积/坡度定河宽河深）；**植被**：10 树形 + 9 植物、树间距 ≥2.8m、48m 分块 MultiMesh + 95m/85m LOD 滞回 6m、种子锁定（只换森林/山谷/湖泊不动画与水系）；木桥/营地选址（查岸坡）；**运行时地形笔刷**（抬升/降低/平滑/压平、129×129 高度网格、64 步 undo/redo、.lpmap 存完整高度+水位+配方，笔刷后自动刷植被与渡口）；headless 回归与基准 | 🟡 **整仓已复制**（`vendor/lowpoly-terrain/`，见 THIRD_PARTY_NOTICES §11）；**产品已接线（2026-12-23）**：GDScript 逐函数翻成纯 JS `utils/landscape/{terrainGrid,floraSites,hydrology}.js`（MIT 署名保留），接 `AreaLandscape3D.vue`（three 动态加载）+ `AreaMap.vue` 多形态切换，只吃司天 heightmap；**未搬**：树形/灌木几何、木桥营地、.lpmap 与地形笔刷 |

## 二、**未登记 / 我没有资料**（用户提过，但我这边零记录）

| 名称 | 用户提到的形式 | 我掌握的信息 | 需要什么 |
|---|---|---|---|
| **星源** | 竞品（2026-12-11 用户点名） | ❌ **无**：记忆库 494 条 0 命中、卡列表 0 命中、`refs/src` 48 个文件 0 匹配、仓库 grep 0 | 产品名全称 / 官网或安装包 / 截图 / 它做对了什么 |
| **PLANETFORGE** | 竞品（同上） | ❌ **无**（同上三条都查过） | 同上 |

> 写在这里而不是删掉：**“用户提过、我没有资料”是必须留痕的状态**，
> 否则下一轮又会有人以为“没人提过”。

## 三、已知缺口（抄源方向，不是缺图）

1. **EU4 的地形资产管线**：`heightmap.bmp`（→3D 网格）+ `terrain.bmp`/`terrain.txt`（地形类别贴图）
   + `world_normal.bmp`（法线光照）+ `colormap_season.dds`。我们只有格级坡向，**没有法线图与逐像素光照**。
   判据：陆地高频能量 HF 3.2 → ≥6.5（EU4 实测 3.13~8.34，1444 欧洲图 7.14）。
2. **EU4 的地形类别贴图**本身（grassland/forest/desert/mountain 各一套）：属于**素材**，
   我们没有对应资产，只有一条纸色色带。r11 实测：换色带无效（HF +0.1），所以先补分辨率与光照。

## 四、怎么加一行（照抄）

```md
| N | **产品/文档名** | 游戏/生成器/文档/图册 | 图：`refs/src/xxx`；链接：URL | 抄它的①②③（具体到“字号/色值/画法”） | ⏳ 未吸收 / 🟡 部分 / ✅ 已吸收（落到 文件:函数 或 用例名） |
```

- 「吸收状态」落到**代码位置或用例名**才算数；落不到就写 `⏳ 未吸收`。
- 图删了**行不删**，标 `🔻原图已删`（同 MANIFEST 的规矩）。

