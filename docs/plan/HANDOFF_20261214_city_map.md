# 交接：城市地图原型（`prototype/map-bing-style.html`）

> 写给下一个接手的人/AI。读完这份就该能改、能验、不踩已知坑。
> 落盘日期 2026-12-14（第一版 `5814c29`；同日第二轮加城郭），文件 **1744 行**。
> **2026-12-15 补 P0 形状调优**：`--grain` 形状读数脚本 + 站点去重 + 场/街距/块长重调（§5 / §6 6.22~6.25）。
> **2026-12-15 补 P1 城郊过渡**：`buildSuburb`/`drawSuburb`（城门外关厢：沿街铺面 + 细碎院落；残城缺口溢出街区 + 遗址公园 + 碑）+
> 读数脚本 `probe_city_proto.mjs --suburb`（§5 / §6.26）。
> **2026-12-15 补 P2 时代收尾**：`open` 开城档（无城/环城林荫道/旧城门地名）、`ERA_WORDS` 词表随时代、土城尽端巷（上游 `blindAlleys` 移植）；
> `--eras` 扩成四档闸门（open + 词表 + 尽端巷比例）（§5 / §6.27）。
> **2026-12-16 补 P3 细节**：水系形态（江心洲/汊道/湿地）、标注避让（碰撞+优先级）、路口渠化（进口展宽+尖角导流岛）、
> 城郭细项（瓮城/马面/水门体量/桥栏桥名）、关厢命名、土城夯土+木栅桩；`--p3` 五项闸门（§5 / §6.28）。
> **2026-12-16 再补 P3 余项（观感补完）**：开城近现代地名词池、门楼/闸楼/月城门楼、渡口栈桥+虚线航线渡船、码头 T 形栈桥、
> 过水桥（支流/湖泊/公路跨江）；`--p3b` 四项闸门（§5 / §6.29）。
> **2026-12-16 观感二轮（P5：先能看）**：1× 全图四处硬伤 —— ① 地标真占地（衙署/文庙/市集/鼓楼，`buildLandmarks`/`drawLandmarks`）·
> ② 密度梯度 + 规则绿化（径向 grain、`classifyCells`、墙根绿带、环湖绿带、园圃）· ③ 道路层级（`ROAD` 重定 + 暖色主干）·
> ④ 郊野（`FIELD_COLOR` 降饱和 + 田垄/树篱/林带 + `drawRelief` 晕渲叠加 + 关厢 2~3 排 + 郊野路接门）；
> 新读数 `probe_city_proto.mjs --look`（三读数，§5 / §6.30）。
> **2026-12-16 观感三轮（层级语义）**：道路层级改正（巷=密族细线 / 主街=疏族宽带 / 主干=主街子集，绘制由细到粗）+
> 建筑语义（矩形屋顶 `lotRoofRect` + 院落缝 + 大院街区 `drawEstate`）；`--look` 加 ④ 层级语义读数（§5 / §6.31）。
> **2026-12-17 观感四轮（街道渲染层）**：不动路网几何，加路缘石/人行道带（`drawCurbs`）+ 主干行道树（`buildStreetDetail`）+ 主干路口斑马线（`buildCrosswalks`）；
> `--look` 加 ⑤ 街道渲染语义读数（§5 / §6.32）。
> **2026-12-17 骨架 P8（矩形街区几何层）**：暮雨催"别等几百亿 token 再动骨架"→ 动真格：`rectifyCells` 把 Voronoi 单元换成沿最长边定向的矩形，
> **四边率 9.3%→100% / 均边 5.95→4.00**，扇形羽毛纹消失；路网（流线/城门/桥）一行没动。A/B `ab-p8-core.png`（§5 / §6.33）。
> **2026-12-17 词表 P12**：石/土/残告别共用经典池 —— 四档语义各自成词表（`ERA_WORDS` 的 POI/坊/官道/楼 + `EARTH_A/B`/`RUIN_A/B` 地名用字池），
> `--eras` 词表判据改成四档各判 + **互异校验**（§6.36）。
> **2026-12-18 生成器 P13（人口连续生长）**：`CFG.pop` 人口滑块（0.15~1.0，默认 1.0，`?pop=`）+ `birthOf/lotBirth/formBirth` 入住序
> （抄 `history.ts groupForm`：0.88 位置 + 0.09 沿街连片序号 + 微抖动；整片形态一次建成；没住人的街区画空园地）；`--grow` 七项判据（§5 / §6.37）。
> **2026-12-18 生成器 P14（四文化形态）**：`CFG.culture`（eastern 默认 / western / wa / islamic，`?culture=`）+ 面板「文化」下拉；`CULTURE` 表
> 只改生成器倾向（场权 wob/turn/ring/river/road + 街距 lane/main/blk + 尽端巷 blind + 面宽 lotW + 内院 court + 大院 estate + 词表与命名池）；
> **eastern 全 1 倍 = 既有基线**（几何哈希 `3f8c2170` 与 HEAD 相同，默认画布像素一致）；`--cultures` 七项判据（§5 / §6.38）。
> **2026-12-18 文化建筑层 P15（地标形体）**：地标改**形体计划** `landmarkPlan(kind,w,d)`（纯几何 op 表 → `item.plan` 存 `CITY_DATA`，
> `drawLandmarks → runLandmarkPlan` 执行、探针读同一份）；东方=既有院落画法逐 op 等价（画布与 P14 逐像素一致）· 西式=尖顶+十字/教堂/喷泉广场/钟楼 ·
> 和风=鸟居/石垣天守三层檐/御殿池庭/町市 · 伊斯兰=圆顶大清真寺/经学院/巴扎棚廊/宣礼塔；`--cultures` 加「地标形体」判据（§5 / §6.39）。
> **2026-12-18 街坊级结构 P16**：`assignDistricts` 只给建成街区定 `cell.dist`（不改几何/cover/宗地）——东方 **7 个大坊区属**（与坊名标注同锚点；坊墙绘制已撤销） ·
> 和风 `buke` 内圈武家屋敷 / `machi` 町家 / `teramachi` 外缘寺町殿堂 · 伊斯兰 `souq` 清真寺旁有顶铺位 / `hara` 住宅 · 西式 `town` 不改；`--cultures` 加「街坊级结构」判据（§5 / §6.40）。
> **行号会随改动漂移**，按函数名检索，别按行号定位。

---

## 0. 一句话：这是什么，不是什么

- **是**：单文件、纯本地、无依赖的城市地图**观感试验田**。双击可开，参数实时调，同 seed 同图。
- **不是**：产品代码。司天的城市生成器在 `src/renderer/src/utils/cityPlan.js`（已移植场+流线，**没有站点/街区/宗地**；只被 `scripts/gen-city-map.mjs`、`scripts/gen-street-field.mjs` 和单测 `scripts/tests/unit/test_city_plan.js` 引用，**没有任何 UI 组件 import 它**）。两者算法同源但**不共享代码**，见 §8。
- 文件名里的 "bing-style" 是历史名（最初照必应底图做观感）。现在内容是**前现代语义**（坊/衙署/官道），视觉语言仍借必应/OSM。别被文件名骗了。

## 1. 路线约束（先读这个，否则会做错方向）

`docs/plan/MAP_VIEW_ROUTE_20261214.md`（2026-12-14 暮雨拍板）：

- 终局 **A ＝ 生成底稿 + 少量编辑 + 导出**，适用于司天**所有**地图视图（行星/区域/城市）。
- 施工顺序 **观感 > 生成器 > 编辑器**，不许跳级：
  - 观感没定，不做编辑器（改的是丑图）；
  - 生成器没稳，不做产品接线。
- **语义跟世界观，视觉语言借底图**：配色/线宽/标注光晕可以用必应、OSM 的习惯；内容层必须是司天的世界观（坊、衙署、渡口、官道），**不要把"XX 区 / 中央商圈 / 高铁站 / G42"加回来**。

## 2. 怎么跑 & 怎么截图

- 直接双击 `prototype/map-bing-style.html`；或在浏览器开 `file:///E:/CODE/CangKu/SiTian/prototype/map-bing-style.html`。
- URL 参数（截图/排查用，不影响手工操作）：
  - `?skel=radial|grid|mixed` 骨架
  - `?curv=0..1` 弯曲度、`?den=0.5..2` 密度、`?blk=16..60` 街区长度
  - `?era=stone|earth|ruin|open` 时代（砖石城 / 土城 / 残城 / 开城；面板第二行也能切）
  - `?seed=数字` 换一座城
  - `?z=2.6&cx=880&cy=430` 放大到指定城心（**必须走 `VIEW_HINT`**，见 §6.5）
- 无头截图（Edge，**每次必须给独立的 `--user-data-dir`**，否则会复用旧实例截出旧图）：
```bash
"/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" \
  --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files \
  --no-first-run --user-data-dir="E:\CODE\CangKu\SiTian\build\edge-shot-N" \
  --virtual-time-budget=8000 --window-size=1280,860 \
  --screenshot="E:\CODE\CangKu\SiTian\build\round-1214\shot.png" \
  "file:///E:/CODE/CangKu/SiTian/prototype/map-bing-style.html?z=2.6&cx=880&cy=430"
```
- 改完必做**三件**事：`node -e "new Function(script)"` 语法校验 + 截一张图**自己看** + 跑读数探针
  `node scripts/tests/tools/probe_city_proto.mjs`（把脚本跑在假 DOM 上，不起浏览器、秒级，直接读几何）。
  `--sweep` = 5 seed × 3 骨架，闸门：墙段在水上 0 / 断口不在水上 0 / 护城河断头离水 ≤2 / 门都有桥 / 墙外街区 ≤3。
  `--json` 给脚本用。**别用"我觉得像"下结论**（判据可复验）。
- **P1 城郊过渡读数（2026-12-15 新增）**：`node scripts/tests/tools/probe_city_proto.mjs --suburb [--era stone|earth|ruin] [--seed N] [--json] [--gate]`
  → 关厢簇数 / 沿街铺面 / 院内细碎地块 / 溢出街区 / 遗址公园 / 碑 · **墙外 200px 细地块覆盖率** ·
  残城**缺口内建成率**；`--gate` 不达标退 1（stone/earth 要关厢≥1 簇且覆盖率>0；ruin 要覆盖率>0、缺口建成率>0、遗址公园≥1）。
- **P3 细节读数（2026-12-16 新增）**：`node scripts/tests/tools/probe_city_proto.mjs --p3 [--gate] [--seed N] [--json]`
  → 水系（江心洲/汊道/湿地及其边界判据）· 标注避让（避让前互压→后互压、挪位/省略、各类条数、桥名/关厢名）·
  路口渠化（展宽路口/臂、尖角导流岛）· 城郭细项（瓮城/马面/水门/桥名）· 土城细节（木栅桩/夯土层理）。五项全达标才退 0。
- **P3 余项读数（2026-12-16 新增）**：`node scripts/tests/tools/probe_city_proto.mjs --p3b [--gate] [--seed N] [--json]`
  → 时代地名（石城前现代用字 vs 开城近现代词池 + 不重名）· 门楼/闸楼/月城门楼（石/土/开城）· 渡口码头栈桥（头入水/岸在陆/航道过江）·
  过水桥（支流/湖泊/公路跨江计数 + 桥中点湿校验）。四项全达标才退 0。
- **观感二轮读数（2026-12-16 新增）**：`node scripts/tests/tools/probe_city_proto.mjs --look [--gate] [--json] [--file <html>]`
  → ① 地标/公共空间占城内面积（地标+广场 / 城绿 / 墙根绿带 / 环湖绿带，分母 = 城墙多边形面积）·
  ② 核心 vs 外缘密度比（每千 px² 宗地数，核心 ring<0.42 / 外缘 ring≥0.68）· ③ 主干道描边 vs 街区底色 WCAG 对比度（附各区线宽与主/副街对比）。
  `--gate` 判：公共空间 ≥8% 且 地标 ≥1.2% · 密度比 ≥1.35 · 主干描边对比 ≥1.8。
  对老版本（无 `greenStats`/`ring`/`cover`）自动按旧 `drawBlocks` 口径现算，可 `--file` 做 A/B。
- **P0 形状读数（2026-12-15 新增）**：`node scripts/tests/tools/probe_city_proto.mjs --grain`
  （可加 `--json` / `--seed N --skel r|grid|mixed --curv C --den D --blk B` / `--file <html>` 测副本）：
  输出 街区四边率 / 长宽比中位（p25/p75）+ 均面积短长边 / 同心偏置 / 四岔口率（三岔/多岔）/
  主街贯通臂比例（含悬空端点）/ 宗地沿街率（≤3/5/8px + 距路分布）。口径全部照 drawBlocks / drawStreets（剪裁 0.14 + cleanNetwork）。
  ⚠️ **这组指标对"场/街距参数"不敏感、对街距比例与去重很敏感**：只调 curvature/ring 时四项几乎不动；
  真正把长宽比拉进 2~4 的是 `sepMajor/sepMinor/blockSize`（见 §6.25）；"扇形怪"主要靠**场**改（§6.24）。
- 状态栏（左上）会打出基线数字，用来判断有没有改坏，见 §5。

## 3. 数据流（改哪一层，看这一段）

```
CFG / SEED
  └─ buildCity()
       ├─ buildField()          走向场（8px 格点，倍角向量，3 遍模糊）
       ├─ traceStreamlines(family=0, sepMajor)  主向流线（密，~27px 间距）
       ├─ traceStreamlines(family=1, sepMinor)  副向流线（疏，~45px）
       ├─ traceStreamlines(family=0/1, sepTrunk)主干流线（间距 ~132px，贯通全城）
       ├─ joinEnds(minor, major)                丁字口接上，消断头
       ├─ cellSites(major, minor, blockSize)    → 站点
       ├─ voronoi(sites)                        → 街区（cells，四边形长条）
       ├─ pairBridges([...])                    → 桥（配对跨江断头街）
       ├─ buildCountry()                        → 城外郊野（田/林/村/郊野路）
       ├─ buildWall(arterials)                  → 城郭（墙基线→进出水断口→城门→敌台→护城河），要 arterials 才知门开在哪
       └─ buildLabels(cells, wall)               → 城名/坊/POI/水名/门名（含水门）
  └─ bakeStatic()   把所有静态图层画进 2× 离屏画布（BAKE）
  └─ render()       drawImage(BAKE) + drawLabels()（标注不进烘焙，保持清晰）
```

**只有 `drawLabels` 每帧重画**，其余全在烘焙图里。所以：改任何地物绘制 → 必须让 `BAKE = null` 失效重建（`regenCity()` 已经做了；自己加新入口别忘了）。

## 4. 代码分区索引

| 区 | 函数 / 常量 | 干什么 |
|---|---|---|
| 参数 | `BASE_W/BASE_H` `CFG` `SEED` `VIEW_HINT` | 画幅 1600×1100、实时参数、种子、截图视图 |
| 噪声 | `ihash` `vnoise` `fbm` | 确定性噪声；**所有随机都必须走 ihash**，否则同 seed 不同图 |
| 地形 | `mountainMask` `heightAt` | 左上两片山 + 晕渲；只影响郊野与遮挡 |
| 水系 | `RIVER` `RIVER_SAMPLES` `riverWidth` `nearRiver` `TRIBUTARIES` `LAKES` `riverFrame` `buildWaterMorph` `drawWaterMorph` | 主江 Catmull 采样 260 点；`nearRiver` 返回最近点距/序号/半宽，是全文件最高频的查询；P3 形态层 = 江心洲 3 / 汊道 2 / 湿地 9（只画不改判定） |
| 城形 | `urbanAt` | 沿江椭圆 + 双层低频缺口，0..1；**街区/街道/郊野的边界都靠它** |
| 几何 | `clipHalf` `splitByLine` `insetConvex` `polyArea` `longestEdge` `bands` `dedupe` | 凸多边形半平面裁剪与切条，全文件的地基 |
| 场 | `buildField` `fieldDir` `blurArr` | 张量场：底向摆动 × 老城环向 × 顺江岸，倍角加权取半角 |
| 流线 | `PtHash` `traceStreamlines` `openAt` `joinEnds` | Jobard–Lefer 等距流线；`openAt` 决定"哪里能铺街" |
| 街区 | `cellSites` `voronoi` | 站点放在相邻流线中间 → Voronoi 边界贴着街 |
| 宗地 | `parcelsOf` | 内缩 → 每条临街边切前缘条带 → 垂直切面宽 → 内院二分 |
| 郊野 | `buildCountry` `furlongAngle` `FIELD_COLOR` | 杜能圈用地/条田/林地/村落/郊野路 |
| 桥 | `pairBridges` `riverFrame` | 跨江断头街配对成桥 |
| 时代 | `CFG.era` `ERA` `eraNow` `ERA_WORDS` `eraWords` `WALL_PAL` `wallPal` `MOAT_PAL` | 墙形制/壕种类/门数/街宽倍率/完整度/开城拆墙（`ERA` 唯一来源）；`ERA_WORDS` = 时代词表（POI 名/坊-街后缀/官道-公路名/鼓楼-钟楼，只在默认文化 eastern 生效） |
| 文化（P14） | `CFG.culture` `CULTURE` `cultureNow` `wordsNow` `namePoolOf` `nameAt` `cityNameAt` | 四文化形态：`CULTURE[c].field`（wob/turn/ring/ringReach/river/road）、`sep`（lane/main）、`blk`、`blind`、`lotW`、`court`、`estate` + `words`（POI/坊后缀/官道/楼）+ `pool`/`cities` 命名池；**eastern 全 1 倍 = 既有观感基线**（其它三族改形态倾向，不改城郭/时代） |
| 地标形体（P15） | `landmarkPlan` `runLandmarkPlan` `lmPlotOps` `lmPlazaOp` `lmStallOps` | 文化地标形体计划：`CITY_DATA.landmarks.items[].plan` = 纯几何 op 列表（`rect/roof/tree/plaza/ellipse/poly/dome/spire/torii`）；`drawLandmarks` 逐 op 执行（探针 `--cultures` 读同一份）；只换形体，不改占地 `LM_SPEC`/选址 |
| 街坊级结构（P16） | `assignDistricts` `drawTeraCell` `drawSouqCell` `CITY_DATA.districts` `cell.dist` | 只给建成街区定区属（不改几何/cover/宗地）：东方 `fang`（**7 大坊区属 + 坊名标注；坊墙绘制已撤销**）· 和风 `buke`/`machi`/`teramachi`（殿堂 `teraHalls`）· 伊斯兰 `souq`（铺位 `souqStalls`）/`hara` · 西式 `town`；和风/伊斯兰整片形态绘制接在 `drawBlocks` 内，按 `formBirth` 逐片入住 |
| 地标·公共空间（P5） | `LM_SPEC` `LM_ROOF` `buildLandmarks` `arterialJunctions` `drawLandmarks` `drawYamen` `drawTemple` `drawMarket` `drawTower` `lmRect` `lmRoof` `lmTree` `lmPlot` | 沿主干街选址（离城心最近的主街=衙署、170px 环=文庙、主街十字旁=鼓楼、靠江=市集），OBB 不重叠；矩形院落/广场：墙、院、门、正殿、配殿、两庑、泮池、摊棚都按占地画（`CITY_DATA.landmarks`） |
| 街区定性（P5） | `classifyCells` `ringNorm` `drawCellGreen` `cellAngle` | `cell.cover`：built 建成 / park 公园 / orchard 园圃 / belt 墙根绿带 / edge 墙外 / river 江面 / lm 地标 / out 城外；沿墙 20 扇区成片、滨江按江段成片、环湖 = 公园、中圈 64px 粗格成片园圃（`CITY_DATA.greenStats`） |
| 密度梯度（P5） | `buildCity` 的 `grain` / `trunkGrain`、`parcelsOf(..., dens)` | 径向系数：城心 1.24 → 墙根 0.62（主干 1.10→0.76）；`parcelsOf` 的 dens 决定面宽（城心 ×0.72 / 墙根 ×1.32）、内院切片与宗地着色档 |
| 城郭 | `urbanWallLoop` `simplifyLoop` `tidyLoop` `offsetLoop` `densifyWall` `wallDry` `wallGates` `wallTowers` `wallMoat` `moatToWater` `makeBarbican` `wallWaterGates` `buildWall` | 墙基线（射线+滞回）→ 简化/整理 → 进出水断成 `solid` → 门（官道穿墙 + 主干贴墙）→ 角塔/沿墙补塔（带法向，砖石城凸出成马面）→ 护城河沿外侧偏移并挖进水里；P3 加瓮城（月城）/水门体量/土城木栅桩与夯土层理 |
| 城郭绘制 | `drawWall` `drawMoat` `rectAt` `strokeOne` `WALL` `WALL_PAL` | 两遍描（外描边+石色）+ 敌台圆点 + 门洞方墩/穿门路/跨壕桥 |
| 城郊过渡（P1） | `buildSuburb` `drawSuburb` `pointInPoly` | 城门外关厢（关厢路 + 沿街铺面 + 后排细碎院落 + 关厢名）、残城缺口溢出街区 + 遗址公园 + 碑；有瓮城的门不长关厢（`CITY_DATA.suburb`，在郊野后 / 城内街区前画） |
| 道路 | `ROAD` `drawRoad` `trimRuns` `cleanNetwork` `drawStreets` `drawBridges` `blindAlleys` `findJunctions` `channelize` `drawChannel` | 等级宽度表（唯一来源，含 `alley` 尽端巷）；P5 重定：主干 4.0/5.8 暖奶油+深暖描边、主街 2.6/3.7、副街 1.15 不描边、官道 3.6/5.3 土黄（`case:0` = 不描边）；剪裁到城区（0.14）→ 并断头/删残段 → 按等级描 → 桥；土城尽端巷单独剪裁绘制、不进 cleanNetwork；P3 路口渠化（进口展宽 0.38w + 尖角导流岛） |
| 顺城街 | `wallSideStreet` | 沿城墙内侧偏移 8.5px 的一圈；不画就会有 16px 秃带（街网停在 0.19、墙在 0.115） |
| 底图 | `drawBase` | 有城郭时城区底按**墙内平涂**；无墙才按 `urbanAt` 渐变 |
| 标注 | `NAME_A/NAME_B` `nameAt` `labelAnchors` `labelTextW` `layoutLabels` `buildLabels` `drawLabels` | 地名生成 + 从真实街区取锚点 + 门名/桥名/关厢名按方位（东南/西北…）→ `layoutLabels` 避让（碰撞+优先级，`labels.list` 一次算好）；`drawLabels` 只按 list 贴
| 绘制 | `PAL` `drawBase` `drawTerrain` `drawRelief` `drawCountryside` `drawBlocks` `drawStreets` `drawLandmarks` `drawWater` `drawLakeBelts` `drawBridges` `drawLabels` | 顺序即层级：base → terrain → 郊野 → 关厢 → **relief 晕渲叠加** → 街区（含墙根绿带）→ 街道 → **地标** → 水（湖岸绿带 → 湖 → 江）→ 墙 → 桥；标注不进烘焙 |
| 缓存 | `bakeStatic` `render` `fit` | 2× 烘焙 + 每帧贴图 |

## 5. 基线数字（改完对一下，差太多就是改坏了）

默认参数（2026-12-15 P0 后；**2026-12-16 观感二轮 P5 → 三轮 P6 后列在右侧**）：seed `20261214`、`skel=radial`、**`curv .35`、`den 1.0`、`blk 48`**（巷距 `sepLane 19` / 主街距 `sepMain 76`；P5 起乘径向系数 1.24→0.62）。

| 项 | 值（P0 后 → P5 观感二轮后 → **P6 观感三轮后**） |
|---|---|
| 街区（登记 / 画出） | 536 / 420 → 499 / 400 → **499 / 400**（P6 不改街坊几何，只改道路层级语义与建筑画法） |
| 主街 / 副街 / 主干 | 81 / 31 / 27 → 72 / 26 / 22 → **26 / 72 / 8**（P6 语义改正：主街=疏族 76px、副街(巷)=密族 19px、主干=主街子集 8 条） |
| 宗地 | 6208 → 5056 → **4660**（P6：屋顶外接矩形 + 大院街区 5%/12% 不切宗地；`--look` 核心 13.8 / 外缘 6.0） |
| 郊野 田 / 村 | 177 / 23（不变） |
| 城郭 城门 / 敌台 / 护城河 | 8 / 27 / 3 段 → 8 / 26 / 3 段 → **7 / 26 / 3 段**（主干改主街子集→墙端 7 个；barbican 2 · 瓮城/马面随门位微变） |
| 生成 / 烘焙 / 帧 | 221ms / 127ms / 0ms → ~160ms / ~350ms / 0ms → **~105ms / ~160~280ms / 0ms**（不再积第三族主干流线 + 宗地少 400 块；帧 0） |
| 悬空端点（`--grain` 口径） | 0 → 3 → **1**（主街=长疏族、贯通臂 95.8%） |

**P7 观感四轮（2026-12-17）读数**（`--look` ⑤，不动几何 → 上表所有值不变：街区 499/400 · 主街 26/副街 72/主干 8 · 宗地 4660 · 城门 7/敌台 26 · 长宽比 2.02）：
路缘石/人行道带覆盖 **100%**（4438 段，主街+主干两侧）· 主干行道树 **160 棵 / 14.8 棵每千px**（只种主干、避屋顶/地标/水）· 主干路口斑马线 **494 条**（贴主路口 ✓）。
判据进 `--gate`：覆盖≥92% 且 树>0 且 密度≥1 棵/千px 且 斑马线贴主路口。A/B 图 `build/backup-street-render-20261217/ab-core.png`（4× 同机位）；读数 JSON `look-before.json` / `look-after1.json`（表见 §5 新读数）。

**P10 修「路砍断房子」（2026-12-17）读数**：`rectifyCells` 面积修正 → **街区 405 画 / 四边 100% / 均边 4.00 / 长宽比中位 2.79**（原 1.81 是面积 bug 拉偏；均面积 1094px²，短边≈20 长边≈55）· 宗地 3851 · look 五项全过（密度比 2.29 · 公共空间 21.08% · 路缘石 100% · 行道树 186 棵 · 斑马线 494）。`drawBlocksMasked` 按路走廊擦穿街区层 → 房子不跨路。A/B `p10-zoom8.png`（8×）。

形状读数（`--grain`，同一 seed；括号 = 5 seed 跨 seed 范围）：

| 指标 | P0 前 | P0 后 | 口径 / 说明 |
|---|---|---|---|
| 街区长宽比中位 | 1.60 | **2.10**（2.02~2.30） | 最小面积外接矩形 长/宽；目标 2~4 ✓ |
| 街区四边率 | 7.5% | **8.3%**（7.5~9.8%）→ **P8 100%** | 原 Voronoi 单元天然 5~7 边（均边 5.9，见 6.23）；P8 换成矩形几何层 `rectifyCells` → 四边率 100% / 均边 4.00，见 6.33 |
| 四岔口率 | 79.9% | **78.7%**（78.7~82.3%） | 度 4 路口 / 度≥3 路口；三岔 20.2%，多岔 1.1% |
| 主街连续度 | 95.1% | **92.3%**（92.3~93.2%） | 主干/主街臂在路口有±35° 直行对向臂的比例；略降=片区转向带来更多 T 口 |
| 宗地沿街率 ≤5px | 83.6% | **91.3%**（90.6~92.5%） | 宗地顶点到路网 ≤5px；距路分布 ≤1/≤3/≤8/>8 = 35.4/19.0/5.3/3.4% |
| 同心偏置 | 0.707 | **0.689**（0.621~0.689） | 倍角 \|cos 2(街向−绕城切向)\| 里程加权；各向同性基准 0.637 → 1=同心圈。降幅小但观感差别大（见 6.24） |

P6 观感三轮后形状读数（同一 seed，`--grain`）：街区 400 · 四边 9.3% · 均边 5.95 · **长宽比中位 2.02**（p25 1.48 / p75 2.64，仍达标）·
同心偏置 0.679 · 路口 442（四岔 75.3% / 三岔 22.6% / 多岔 2.0%）· 主街贯通臂 **95.8%**（臂 761，主街=长疏族，贯通更实）· 悬空端点 **1** ·
宗地（探针自算）5291 / 366 街区 · 沿街 ≤5px 87.8%（探针的 park 规则仍用旧 `u<0.08`，与 `classifyCells` 的园圃/绿带不同源；大院街区 `cell.parcels=[]` 两者一致，宗地数只作趋势看）。

**观感读数（`probe_city_proto.mjs --look`，同 seed 20261214；A/B 同口径见 `build/round-1216-look/before-look.txt` / `after-look.txt` / `r3-look.txt`）**：

| 读数 | P5 前 | P5 后 | 判据 | 口径 |
|---|---|---|---|---|
| ① 地标+公共空间占城内面积 | 6.01% | **21.08%**（地标+广场 **1.53%** · 公园/绿带 19.55%；P6 不变） | 公共空间 ≥8% 且 地标 ≥1.2% ✓ | 分子 = 4 处地标院落地块（衙署 4056 / 文庙 3780 / 市集 2904 / 鼓楼 1280 px²）+ 城绿 86935 + 墙根绿带 52287 + 环湖绿带 14025；分母 = 城墙多边形 783830 px² |
| ② 核心 vs 外缘密度比 | 1.05（11.1 vs 10.6 宗地/千px²） | 2.03（核心 13.7 / 外缘 6.8） → **2.32**（P6 核心 13.8 / 外缘 6.0；建成覆盖率比 1.31） | ≥1.35 ✓ | 每千 px² 宗地数；核心 ring<0.42 / 外缘 ring≥0.68（归一化半径 0=城心 1=城墙）；分母含绿地与绿带 |
| ③ 主干道 vs 底色对比度 | 1.38（路面 1.15；主街描边 1.24 / 副街 1.15 / 官道 1.67） | **2.21**（P6；路面 1.11；主街描边 1.49 / 副街 1.13 / 官道 2.46） | ≥1.8 ✓ | WCAG 相对亮度比：`ROAD.trunk.edge` vs `PAL.block[0]`（P5 #edecE5 → P6 #eae8e0）；线宽 主干 4.0/5.8 · 主街 2.8/4.0 · 副街(巷) 1.15/0 · 官道 3.6/5.3 |
| ④ 道路层级语义（P6 新增） | 反的：密族 19px 画 2.6px 主街 / 疏族 76px 画 1.15px 副街；主干=独立流线穿过街坊（无间距可比） | **主干 8 条 宽4.0 间距≈536px · 主街 26 条 宽2.8 间距≈198px · 巷 72 条 宽1.15 间距≈49px** → 宽与间距同序 ✓ | 宽序与间距序一致 | 间距 = 2×城内面积 ÷ 城内里程（`landSegments(…,0,0.14)`）；主干=主街子集（`pickArterials`），街坊天然以主干为界 |

关厢读数（P6 后，`--suburb --gate` 三档全过；门数 7、其中 2 门有瓮城不长关厢）：`stone` 关厢 4 簇（沿街铺面 99 / 院落 13 / 路 12 条，含背街）· 墙外 200px 细地块覆盖率 **1.41%**；
`earth` 3 簇 / 铺面 72 / 院落 11 / 路 7 · 覆盖 **1.05%**；`ruin` 1 簇 / 铺面 53 / 院落 9 / 路 3 · 覆盖 **3.91%**（缺口建成率 63.5% / 溢出 8 / 遗址公园 1 / 碑 1 不变）。关厢 2~3 排（前街铺面 + 背街外侧铺面 + 第三排院落），只有 ≥36px 长的关厢才长出背街。

时代四档（判据 `probe_city_proto.mjs --eras`，同一 seed；`--eras` 输出还带 尽端巷% 与 词表 两列）：

| 档 | 墙厚 | 完整度 | 城门 | 敌台 | 壕 | 街宽 | 尽端巷% | 词表（POI · 坊/街 · 官道名） |
|---|---|---|---|---|---|---|---|---|
| `stone` 砖石城 | 4.6 | 93% | 8 | 27 | 水壕 3 段 | 1.0 | 0.0% | 衙署/文庙/市集 · 坊 · 官道/驿路 |
| `earth` 土城 | 8.6（夯土+木栅） | 93% | 3 | 28 | **干壕** 4 段 | 0.82（窄巷） | **3.8%**（157 条） | **县衙/城隍庙/草市 · 里 · 官道/土路**（P12） |
| `ruin` 残城 | 3.4 | 38% | 3 | 16 | 水壕 5 段（随墙断） | 1.0 | 0.0% | **旧衙/残庙/废市 · 坊 · 古道/旧驿**（P12） |
| `open` 开城 | 0（无墙） | 0% | 8（仅地名） | 0 | 无（**环城林荫道**） | 1.15 | 0.0% | **市政厅/学堂/市场 · 街 · 公路/大道** |

> `open` 判据：solid 全灭（无墙无塔无壕）· 旧城门≥4 个仍作地名 · 词表切换（POI/街/公路）· 环城路两侧行道树；
> 土城尽端巷 3.8% > 砖石城 0%（`--eras` 里交叉判）。earth 因抽掉 42% 副街改巷，街区数 408（grain：四边 10.5% / 长宽比 2.10）。

P1 城郊过渡读数（`probe_city_proto.mjs --suburb`，默认 seed；括号 = 5 seed 范围）：

| 档 | 关厢簇 / 沿街铺面 / 院落 | 溢出街区 / 遗址公园 / 碑 | 墙外 200px 细地块覆盖率 | 残城缺口建成率 |
|---|---|---|---|---|
| `stone` | 7 / 85 / 28（7~8 簇，覆盖 1.54~2.41%） | 0 / 0 / 0 | **1.75%** | — |
| `earth` | 3 / 33 / 9 | 0 / 0 / 0 | **0.62%** | — |
| `ruin` | 2 / 29 / 7（0~3 簇，覆盖 2.83~6.05%） | 8 / 1 / 1 | **3.64%** | **63.5%**（63.5~80.1%，12 段） |

> seed 33 的 ruin **陆门 0 道**（门全被残墙断口过滤）→ 关厢 0 簇属正常，判据只看覆盖/缺口/公园。
> 生成 221→222ms / 烘焙 127→130ms（P1 只多一层静态小地块，帧 0ms 不变）。

P3 细节读数（`probe_city_proto.mjs --p3 [--gate]`，默认 seed；`--p3 --json` 给脚本）：

| 项 | 读数 | 判据 |
|---|---|---|
| 水系形态 | 江心洲 **3** 座（顶点全在江面内）· 汊道 **2** 条（两头并回主江）· 湿地 **9** 片（全在城区外） | 岛 ≥2 · 汊道 ≥1 · 湿地 ≥6 |
| 标注避让 | 候选 38 → 放上 38 · 挪位 1 · 省略 0；**避让前互压 1 → 后 0**；桥名 6 = BRIDGES 6；关厢名 5 | 互压 0 · 放上率 ≥85% · 坊/POI/门/关厢/桥名齐 |
| 路口渠化 | 路口 633 · 展宽路口 633 · 展宽臂 1593 · 尖角导流岛 44（全贴路口 7px 内） | 展宽路口 ≥5 · 导流岛 ≥3 |
| 城郭细项（stone） | 瓮城 **2** 座（外门错位 3.8 / 3.9px · 整圈干地）· 马面 **26/27** 座（凸出端在水上 0）· 水门体量 **3** · 桥栏+桥名 6 | 瓮城 ≥1 且错位 · 马面 ≥塔数 80% 且不落水 · 水门 ≥1 |
| 土城细节（earth） | 木栅桩 **699** 根 · 夯土层理 **2** 道 · 水门体量 3 · 瓮城 0 | 桩 ≥100 · 层理 ≥2 · 水门 ≥1 |
| 回归 | `--eras` 四档全过（earth 尽端巷 3.8% / 石城 0%）· `--suburb --gate` 过（关厢 5 簇 / 覆盖率 1.20%）· `--grain` 四岔 78.7% / 长宽比 2.10 / 沿街 ≤5px 91.3% · `--sweep` 15 组城郭五闸门全过（见 `build/round-1216-p3/`） | 不动既有判据 |

截图（`build/round-1216-p3/`）：`stone-full.png`（全图）、`river-left3.png`（汊道+湿地+水门）、`river-mid.png`（江心洲）、
`gate-nw2.png` / `gate-s2.png`（瓮城）、`isl-a.png`（进口展宽+导流岛）、`earth-wall.png`（夯土+木栅桩）。

P3 余项读数（`probe_city_proto.mjs --p3b --gate`，默认 seed；`--p3b --json` 给脚本）：

| 项 | 读数 | 判据 |
|---|---|---|
| 时代地名 | 石城 新昌（坊 义华/北祥/长州… / 桥 秋寿/临宁/宁乐…）前现代用字 ✓ · 开城 新安（坊 幸福街/金城街/新华街… / 桥 文华桥/新民桥/民生桥/吉祥桥/金城桥/玉带桥）近现代词池 ✓ · 两类都不重名 ✓ | 开城城名∈14 词池、坊/桥基名∈24 词池；石城基名 2 字且≠开城池；各自不重名 |
| 门楼/闸楼 | 石城 门楼 **8/8** · 水门闸楼 **3/3** · 月城门楼 **2/2**；土城 门楼 **3/3**；开城 门楼 **0** | 非开城门楼 = 全部门；水门/瓮城门楼齐全；开城无门楼 |
| 渡口/码头 | ferry 栈桥头入水 ✓ 岸端在陆 ✓ 航线（虚线）✓；wharf 栈桥头入水 ✓ 岸端在陆 ✓ 无航线 ✓ | 2 处设施齐；桥头在江面内（half−2）、岸端在陆、渡口航线中点在水面 |
| 过水桥 | **81** 座（支流 60 · 湖泊 20 · 公路跨江 1）· 桥中点湿校验不符 **0** · 9px 内同桥去重（去重前 96） | total≥5 且三类≥1；每座桥中点在对应水面内 |

截图（`build/round-1216-p3b/`）：`full.png`（全图）、`pier-ferry.png`（渡口栈桥+航线+渡船）、`pier-wharf.png`（码头 T 形栈桥）、
`gate-nw.png`（石城门楼+瓮城）、`earth-gate.png`（土城门楼+木栅桩）、`cross-trib.png`（支流过水桥）、`open-full.png`（开城近现代地名）。

> P6 观感三轮后（门数 7、主干改主街子集、土城尽端巷改抽密族）读数更新（`build/round-1216-look/r3-*.txt`）：`--p3` 标注候选 38→放上 38（挪位 1 / 省略 0 / 互压 0）、桥名 6、关厢名 4、门/水门 10；路口 441 · 展宽路口 390 · 展宽臂 757 · 导流岛 41；瓮城 2（3.8/3.9）· 马面 25/26 · 水门 3 · 木栅桩 699；`--p3b` 门楼 7/7 · 闸楼 3/3 · 月城 2/2 · 过水桥 74（湿校验 0）。
这些数字在状态栏直接打出来。**帧耗时涨到几十 ms 就是烘焙失效了**（有人把地物画回了 `render()`）。
换 seed/骨架这些数字当然会变；要看"有没有改坏"用探针（`--sweep` / `--eras` / `--streets` 的闸门），不要死记数字。

P13 生成器·人口连续生长（2026-12-18；`probe_city_proto.mjs --grow --gate`，默认 seed；`--grow --json` 给脚本）：

| 人口 | 已建/总户 | 占比 | 平均 ring | 整片(建成/总) |
|---|---|---|---|---|
| 0.15 | 59 / 3851 | 1.5% | 0.072 | 1 / 26 |
| 0.30 | 558 / 3851 | 14.5% | 0.173 | 1 / 26 |
| 0.45 | 1100 / 3851 | 28.6% | 0.255 | 2 / 26 |
| 0.60 | 1847 / 3851 | 48.0% | 0.360 | 7 / 26 |
| 0.80 | 3217 / 3851 | 83.5% | 0.509 | 20 / 26 |
| 1.00 | 3851 / 3851 | 100.0% | 0.572 | 26 / 26 |

八项判据全过：单调递增 · 可见集合嵌套（prev ⊂ next）· 宗地几何哈希各档一致 `84cfc389`（= 已建不动）· 平均 ring↑（先城心后墙根）· 同 seed 同 pop 两次加载可见哈希一致 · 换 seed 不同 · 可见户数 == drawBlocks 实际画的 `BUILT_N`（与绘制同源）· 满档全建。
截图 `build/round-1218-grow/pop-{0.3,0.5,0.75,1.0}.png`（旧入住序）；修正沿街连片后另见 `build/round-1218-fix-wards/fix-pop05.png`。同 seed 同 pop 两次截图画布区（y≥70）原始像素 sha256 旧版同为 `15676d81dcaf0bbf`（只有状态栏的 ms 计时数字不同）；P16 坊墙绘制撤销后，人口序不影响 pop=1 画面（东方画布与 P15 一致，仅 UI 文案变）。

P14 生成器·四文化形态（2026-12-18；`probe_city_proto.mjs --cultures --gate`，默认 seed、pop=1；`--cultures --json` 给脚本）：

| 文化 | 城名 | 街区 | 宗地 | 均宗地 px² | 巷/主/干 | 正交度 | 环向度 | 尽端巷% | 词表（POI·坊后缀·楼·官道） |
|---|---|---|---|---|---|---|---|---|---|
| eastern 东方（默认 = 基线） | 新昌 | 499 | 3851 | 72 | 72/26/8 | 30.6% | 37.5% | 0.0% | 衙署/文庙/市集·坊·鼓楼·官道/驿路 |
| western 西式 | 圣洛 | 485 | 3437 | 80 | 59/26/8 | 17.6% | 61.6% | 3.5% | 市政厅/教堂/集市·区·钟楼·大道/商路 |
| wa 和风 | 古川 | 576 | 5094 | 51 | 81/30/8 | 33.8% | 36.0% | 6.9% | 御殿/寺社/市·町·天守·街道/海道 |
| islamic 伊斯兰 | 萨那 | 213 | 2751 | 96 | 34/16/8 | 24.6% | 27.9% | 35.1% | 清真寺/经学院/巴扎·坊·宣礼塔/商道/驼道 |

七项判据全过：四文化宗地几何哈希互异（eastern `3f8c2170` = HEAD 基线）· 词表四套互异且字面正确（含城名/坊后缀/楼/官道）· 西式环向度最高（61.6% vs 27.9~37.5%）· 伊斯兰尽端巷最高且 >8%（35.1%，街坊大：213 街区最少）· 和风宗地最细（均 51px²，巷 81 条最多）· 东方 = 既有基线（499/3851/0%）· 同 seed 同文化两次加载哈希一致。
口径：均宗地 = 城内 built 街区宗地多边形面积均值；正交度 = 街道方向 mod 90° 主峰 ±4° 的里程占比；环向度 = 段方向与城心切向 |cos|>0.9 的里程占比；尽端巷% = `blind` 里程 / 街网里程。
截图 `build/round-1218-culture/culture-{eastern,western,wa,islamic}.png`（同机位 1×）+ `zoom-{wa,islamic}.png`（z=2.2）；eastern 画布区与改前像素一致（`y≥320` 与 `x≥260,y≥260` diff 皆空）。调参试过 eastern 改场权偏正交（turn .15 / road 1.4 → 正交度 38.2%）但会挪动既有基线读数，已回退为全 1 倍。

P15 文化建筑层·地标形体（2026-12-18；同一 `--cultures --gate` 的「地标形体」判据，读数 = `item.plan` 的 op 计数）：

| 文化 | yamen 位（衙署/市政厅/御殿/清真寺） | temple 位（文庙/教堂/寺社/经学院） | market 位（市集/集市/市/巴扎） | tower 位（鼓楼/钟楼/天守/宣礼塔） |
|---|---|---|---|---|
| eastern 东方 | roof 10 · rect 7 · tree 6（多进院落） | roof 7 · rect 8 · ell 1 泮池 | roof 25 摊棚 · plaza 1 | roof 2 · rect 2 · plaza 1 |
| western 西式 | spire 1 · roof 4 · ell 1 钟面 | spire 1 · roof 3 · ell 1 后殿 | roof 12 · plaza 1 · ell 2 喷泉 | spire 1 · roof 1 · ell 1 钟面 · plaza 1 |
| wa 和风 | roof 5 · ell 1 池庭 | torii 1 · roof 5（含三重塔） | roof 25 · plaza 1 | poly 1 石垣 · roof 3 · rect 6 |
| islamic 伊斯兰 | dome 3 大清真寺 · ell 1 净池 | dome 1 经学院 | roof 3 棚廊 · rect 10 | dome 1 · rect 8 宣礼塔 |

判据（forms）全过：四套 op 签名互异 · 东方 院落（yamen roof≥6 + 文庙 ell≥1，无 dome/spire/torii）· 西式 市政厅/教堂/钟楼三处 spire≥1 且无 dome · 和风 天守 poly≥1(石垣)+roof≥3、寺社 torii≥1 且无 dome/spire · 伊斯兰 清真寺 dome≥3、经学院 dome≥1、宣礼塔 dome≥1 且无 spire/torii。
东方重构后画布与 P14 逐像素一致：`build/round-1218-forms/p15-eastern.png` vs `build/round-1218-culture/culture-eastern.png` 全文 diff 只有状态栏计时 (1007,30)-(1111,40)；`y≥320` 与 `x≥230,y≥250` 两区 diff 皆空。三族近景 `build/round-1218-forms/zoom-{western,wa,islamic}.png`（z=2.4）+ `full-*.png` 人眼看。`landmarkPlan(kind,w,d)` 只读 `CFG.culture`；占地 `LM_SPEC`（78×52 / 70×54 / 66×44 / 40×32）与选址 `buildLandmarks` 未动 → `--look` 地标面积/区位不漂。

P16 街坊级结构（2026-12-18；同一 `--cultures --gate` 的「街坊级结构」判据，读数 = `cell.dist` 聚合 + `CITY_DATA.districts` 计数）：

| 文化 | 区属分布（建成街区） | 街坊构件 |
|---|---|---|
| eastern 东方 | `fang` ×346（建成街区数，全部归属 7 个大坊；ring 均值 0.56） | **7 大坊区属 + 坊名标注**（同一 `labelAnchors` 锚点）；`fangGates` = 28 只是规划门数，**不绘制**——坊墙绘制已撤销 |
| western 西式 | `town` ×329 | 不改（既有有机街坊） |
| wa 和风 | `buke` ×109（ring 0.25）· `machi` ×280（ring 0.66）· `teramachi` ×14（ring 0.88，外缘楔形带） | 武家地 73/109 大院 · 寺町 41 座殿堂（2~3/坊），寺町街区不画民居 |
| islamic 伊斯兰 | `souq` ×11（清真寺 111px 内，ring 0.17）· `hara` ×120 | 巴扎 67 个有顶铺位（4~8/坊），清真寺旁街区不画民居 |

判据（wards）全过：东方**大坊数 5~20（实为 7）**、全部建成街区归属某坊、规划门数 = 4×坊数（28，不绘制）· 和风武家地 ring<町人地 + 寺町外缘（ringMin≥0.75）+ 武家地 ≥60% 大院 + 寺町 ≥2 殿/坊 · 伊斯兰巴扎全部 ≤118px 且 ≥2 铺/坊 + 住宅街坊 ≥20 · 西式全 `town` 无其它区属。`assignDistricts` 在 `classifyCells` 之后、`buildLabels` 之前调用，只读 `CFG.culture`/地标位置，**不改站点/街区几何/宗地/城郭/时代** → `--look`/`--grain` 等观感读数不漂。

🔴 **2026-12-18 当晚修正（最终态）**：初版把 346 块建成街区**每块都当成一个坊**画墙+门墩 → 满城深色碎框（暮雨："像一坨恶心的虫卵"）。试过三种画法都失败：①7 大坊按街区边中点比锚点 → 只剩断渣；②按 7 锚点的 Voronoi 直线画边界 → 斜切房子，比虫卵更糟；③只沿相邻街区 ward 不同的共享边画 → 矩形化后几乎没有共享边，等于不画。**最终撤销坊墙绘制层**：保留 7 大坊 `cell.dist` 区属 + 坊名标注（`labelAnchors(cells,7,150,140,CITY_R,981)`），`fangGates` 仅作数据规划值。人眼复核 `build/round-1218-fix5/{zoom,full}.png`：无深色碎线、房子沿街成排。

## 6. 坑（都踩过，别再踩）

**6.1 `clipHalf` 的符号约定** —— 最高危。
`clipHalf(poly, o, n)` 保留的是 **`(p−o)·n ≤ 0`** 的一侧，`n` 必须是**朝外**法向。推论：
- 内缩多边形：裁剪线取 `o = a − n·d`（往里推），用 `+n` 保留内部；
- 切"靠近这条边的一条"：用同一个 `o`，用 `−n` 保留靠边一侧。
写反的两种表现：① `insetConvex` 返回空 → 宗地数 0；② 第一条边吃掉整块、剩下全是斜长条碎片。

**6.2 `bands(poly, ang, w)` 的方向**
"条"沿 `ang` **延长**、按 `w` 平分开。所以：
- 切田垄（长条顺垄向）→ 传垄向；
- 切宅基地（面宽窄、进深深）→ 传 **`临街方向 + 90°`**。传错就把街区顺着街切成一条条长带。

**6.3 所有随机必须确定性**
只用 `ihash(x, y, tag)` / `fbm`。`Math.random()` 一出现，同 seed 不同图，整个验证体系失效。

**6.4 新增地物 → 必须进 `bakeStatic()`**
放进 `render()` 会让帧耗时从 0ms 涨回 150ms+（7482 块宗地的教训）。

**6.5 缩放不能靠"事后改 view"**
页面启动时 `window.resize` 会触发 `fit()`，把 view 复位。`?z=&cx=&cy=` 必须写成 `VIEW_HINT` 交给 `fit()` 消费，不能在 fit 之后再设 view 再 render。

**6.6 Edge 无头截图会复用实例**
不指定 `--user-data-dir` 时，新 URL 可能被已存在的 headless 进程忽略，截出来是旧图。**文件字节数一模一样就是征兆**。每次用唯一 profile。

**6.7 墙基线不能用"从城心打射线取最外一圈"**
城区不是星形：射线越过一条湾以后还会撞到远处的角，包络就把墙甩到城外的空地上、墙里留一圈没房没田的死地
（seed 2026 实测整片北墙外飘 60px）。射线可以用，但必须**带滞回**：连续 26px 都在城下才算出城 —— 小凹口忽略，江面/山口才穿过去。

**6.8 别在原型里重写 marching squares**
贴阈值的退化格会插出零长段，端点拼环直接断链（560 段 560 点、度数全 2，却拼不出任何闭环）；
而且 27k 次 `urbanAt` 要多花 300ms+。要用先想清楚退化格怎么处理。

**6.9 门必须插在实心墙段上**
`wallGates` 给出的点若被插进 `solid=false` 的断口，会把一小段墙**架到水面上**（探针"墙段在水上 1"抓出来的）。
插门时只在 `solid[i]` 的边上找最近边。

**6.10 护城河 = 一条中心线，且必须加密到 6px**
"门外有没有壕"是量最近点距离；粗折线（13 点覆盖 1560px）会让每个门都判成"没壕"，8 个门 7 个不架桥。
按 `moatD ± 半宽` 算桥长，别按射线方向（斜墙角上的桥会甩出去）。

**6.11 偏移环在尖角会绞出小闭环**
首尾重合的 ~96px 小环是偏移伪影，会在草地上留一截孤立水带。按"首尾距离 ≤8"过滤，再谈"挖进水里"。

**6.12 门名 / 水门名会打架**
门外是水面（江比壕宽）时门名要挪到门里侧，否则字印在江上；水门名与陆门名必须隔开 70px，否则叠字。

**6.13 路不能"全档粗 + 全描边 + 圆头"**
这三件凑齐就是塑料管：主干曾 6.6px 纯白 + 9.2px 描边、副街 2.3 + 3.4，全部圆头。改法 = 等级宽度表（主干 3.6 / 主街 2.2 / 副街 1.4）、
**只有主级以上描边**、`lineCap='butt'`。还有一条：路面别用纯白，用偏暖近白（#fdfcf7），描边用暖灰（#cfcabc / #e5e1d5），纯白+冷灰是塑料感的源头。

**6.14 断头是"刺"，几何上治，别靠线宽糊**
实测 163 个悬空端点（副街 8.1/千 px）。两步：① 端点 2.5~26px 内有别的路就并成 T 字口；② 两头仍悬空且短于 64px 的孤立段删掉。
效果 163 → 7（96%）。**判据在 `probe_city_proto.mjs --streets`**（悬空端点 / 千 px），别目测。

**6.15 宗地按"比例"内缩会让整片发花**
`0.93` 比例内缩 = 地块越大地块间缝越细、平均色越深；地块密度一变就是一片斑。
改**固定 0.8px 内缩**（逐点朝质心收 0.8px），平均覆盖恒定，1× 才不花。宗地颜色也要统一一档，逐块随机色叠起来同样是污渍。

**6.18 残城的"完整度"要按边分段，别按顶点块**
墙环只有 30~40 个顶点（每边 ~80px）。按"30 个顶点一块"取 hash → 整圈要么全留要么全灭（实测完整度 0%、城门 0）。
按 1~3 条边（80~240px）成段，块长也随 hash 变，缺口才不规则。

**6.19 `MOAT_PAL` 不能引用 `PAL`**
`PAL` 声明在文件后半段，`MOAT_PAL` 在城郭段先求值 → TDZ 直接 `ReferenceError` 起不来。颜色写字面量并注明与 `PAL.water` 同值。

**6.20 干壕的颜色必须暗过土墙、沉过田野**
土墙 #dccfae、田野 #eef0d5 之间夹一条 #d6c9a6 的壕 = 看不出（洋红测试才确认它在画）。
用 #c3b48e 壕底 + #b9a97f 壕沿 + #8f7f5c 内影，宽 14px，才读成"壕"而不是"墙又宽了一圈"。

**6.21 时代改了宽度后，别让绘制还读 `WALL.*` 常量**
`WALL.thick/moat` 是砖石城默认值；土城/残城下标签定位、桥长必须读 `wall.thick/moatW`（漏一处门名就会飘到壕外）。

**6.17 有墙却不下顺城街 = 城"挂在画框里"**
街网剪裁在 urbanAt 0.19、城墙在 0.115：墙里必有一条 16px 秃带。`wallSideStreet` 沿墙内偏移 8.5px 画一圈（并入主街档，一起清路网），
街道剪裁同时放到 0.14（仍在墙内）。判据看 `--streets` 的悬空端点（应是个位数）与 1× 图里墙内侧有没有秃带。

**6.16 城区底别在有墙时按 urbanAt 渐变**
`drawBlocks` 会跳过 span>92 / 贴边的格，那些格露出底下的渐变 → 1× 是一片片软边灰斑。
有城郭就按**墙内平涂**（`drawBase` 已这么写），边界交给城墙；只有无墙的城才回到渐变。

**6.22 `cellSites` 必须照上游过"站点最小间距"（P0 2026-12-15 修）**
上游 `outer.ts makeSites` 收站点前有 `ok(q, s*0.75)`（`r = s*0.62`，最小间距 ≈0.465×基准街距 = 0.465·√(sepMajor·sepMinor)）；
原型漏了 → 相邻两条主线各自量到**同一个格子中心**，成对站点差 ~4px 全进 Voronoi：画出街区 1122（vs 去重后 420~590），
 均边 5.94 的"蜂窝碎单元"翻倍。补法 = `cellSites(..., minSepOf)` 里 `siteHash.near(x,y,minSep)` 拒收。
**去重后街区总数/宗地数直接腰斩是正常的**（原来一半是重复站点切出来的对半格）；要密度回去调 `density`/街距，不要退回不去重。

**6.23 "街区四边率"有结构天花板：Voronoi 单元 ≈ 6 边**
`--grain` 实测均边 5.92~5.98、四边率 4~10%（去重前/后都一样；关掉 merge 抽样也只 5%）。
病根不是参数：相邻主线带上的站点纵向位置**没对齐**（各主线的副线交点是各自检测的），Voronoi = 错排点阵 → 五~六边形。
想要"街区四边"或高四边率，得换街区几何层（**街区 = 路网面**，或对齐站点行）；调场/街距/merge 治不了。
当前把**长宽比中位 2~4** 当唯一硬形状闸门（`--grain`），四边率只读数列趋势。

**6.24 "扇形 / 洋葱圈"怪 = 场的三个项，不是街区参数（P0 2026-12-15 拆完）**
① `ringW(2.0)·exp(-r / (CITY_R·0.58))` 衰减 301px ≈ 覆盖整城：老城环向把全城拧成同心圈 → **收成 `0.18·CITY_R`（≈94px，只护老城核一两圈）**；
② 顺江项 `2.6·exp(-d/130)` 作用半径 220px：江从城心过，几乎全城都在江的影响圈里 → 顺江弯成绕心弧 → **收成 `1.8·exp(-d/55)`（只近岸一两排）**；
③ 底向慢摆动 `(fbm(420px)-.5)·(0.45+1.0·curv)` + 默认 `curv .55`：整城方向缓慢旋转成大门大弧 → **`(0.15+0.5·curv)` + 默认 `curv .35`**；
   同时把中频片区朝向提到 `(fbm(230px)-.5)·(1.6·curv)`（一片几十条街、片与片方向不同）+ 新增**干道走廊项**
   （抄上游 `tensor.ts buildField` 的 road term：`2.4·exp(-d/110)` 沿最近官道/驿路的走向，作用半径 240px）→ 官道两边一两排街顺路。
⚠️ 同心偏置指标只从 0.707→0.689（各向同性基准 0.637），**不能只靠它判"怪不怪"**——它量的是绕城心切向一致度，
   量不到"整城大弧"和"片区朝向单一"；验收必须配同机位 A/B 图（`build/round-1215-city/ab-before-full.png` / `ab-after-full.png`）。

**6.25 长宽比靠街距比例，不靠曲度；四岔口/贯通臂与它此消彼长**
`--grain` 扫参实测：改 `curvature`（0.2~0.8）长宽比 1.35~1.48 几乎不动；真正拉到 2~4 的是
`sepMajor 27→19`、`sepMinor 45→76`、`blockSize 30→48`（默认/滑块标签同步改：`vBlk 48 / value 48 / curvature 0.35`）。
代价：主街 53→81、副街 57→31（主干 24→27），四岔口率 79.9→78.7%、主街贯通臂 95.1→92.3%（片区转向多出 T 口，可接受），
宗地沿街 ≤5px 83.6→91.3%（5 seed 90.6~92.5%）（去重 + 街距齐整）。跨 5 seed：长宽比中位 2.02~2.30、四岔口率 78.7~82.3%、贯通 92.3~93.2%。
⚠️ 改这组数后**必须重跑 `--sweep`（城郭五闸门）与 `--eras`**：干道（arterials）由场/流线决定，城门/敌台/护城河跟着变
（P0 后 15 组仍全达标；stone 敌台 27 / ruin 敌台 16）。

**6.26 P1 城郊过渡（关厢 / 残城缺口）几个坑**
- `ERA[x]` 没有 `era` 字段（只有 `name/thick/...`）：`eraNow().era` 恒 undefined → 时代判断会静默走错分支（关厢 hash / 残城溢出全不生效）。用 `wall.era`（buildWall 返回值里就是 CFG.era）。
- `moatD/moatW` 在 **wall** 上不在 gate 上：`g.moatD` 是 undefined → 起点 NaN → 整条关厢路一根都不长（全 0 簇）。
- ruin 可能是 **0 道陆门**（`--era ruin` 的 solidify 过滤会清掉门，seed 33 实测 gates 0）：P1 判据里"关厢≥1 簇"只约束 stone/earth，ruin 看缺口建成率 + 遗址公园。
- 关厢方向别只用墙外法向：贴门那条路的方向（`g.ang` 朝外 ×0.7 + `g.n`×0.5 归一）才对——"沿出城的路长出关厢"。
- 高度上限放宽到 `heightAt < 0.32`：0.2 会把靠山的北门关厢整片挡掉（seed 101）。
- 残城哪些非实心段是"拆掉的墙"、哪些是水口：按段中点 `waterDist > 5` 且外侧也不贴水来分；溢出的每块宽度 15~23px（~18px 一切），最长一段中间 3~4 块改遗址公园（宽 30）+ 碑（`旧城垣`，`labels.relics`）。
- 探针覆盖率的坑：① 缺口内建成率**不能**拿 `CITY_DATA.cells` 全集判（未筛的 Voronoi 单元铺满城外，恒 100%）——必须照 `drawBlocks` 口径筛画出来的街区；② `waterDist` 每点扫 260 段，覆盖率采样上万点必须按 8px 格缓存，否则一次读数 +10s。

**6.27 P2 时代收尾的坑**
- `open` 拆墙顺序：`wallGates` 的候选要落在**实心段**上（`.filter` 查 `solid`）——所以必须先按常规算完 gates、splice 进 loop、拿完 `gateIdx`，**最后**再把 `solid` 全置 false（`E.teardown`）。先灭 solid 会把门全过滤掉 → 城门地名/关厢全丢。
- `open` 时 `E.moat=0`：`wallMoat` 直接 `[]`（否则 `moatD` 只有 4.5 也会画一圈壕）；moat 为空 → `g.bridge` 判定自动 false。
- `drawWall` 对 `open` 要**早退**画林荫道（环路 3.6px + 两侧 7px 间隔的树点）：不早退会拿 `thick=0` 去描墙（1.3px 边+负宽面线）并照画门墩。
- 土城尽端巷三条边界：① 被抽走的副街**不进 `cellSites`**（巷子在街坊里面，不切地块）；② 巷子**不进 `cleanNetwork`**（<64px 残段会被删、26px 内断头会被接到别路上 → 全变通街）；单独 `runsOf(blind, 8)` + `drawRoad('alley')`；③ `blindAlleys` 的"路口"用 `PtHash.nearest(…,5)`（原型流线点距 5px，上游 4px 会漏）。
- 词表切两处：`buildLabels`（POI 名、坊/街后缀）与 `drawLabels`（官道→公路/大道的 index 映射）；`labels.pois` 名字可直接给探针判词表。
- 探针 `--eras` 现在四档：`open` 判 `solidRatio===0 && moatRuns===0 && gates>=4 && towers===0 && wetSolid===0 && vocabOk`；`earth` 判 `blindRatio>0.01`；末尾交叉判 `blind.earth > blind.stone`。

**6.28 P3 细节（水系 / 避让 / 渠化 / 城郭细项）的坑**
- **瓮城外圈必须沿干道方向摆，外门 = 干道中心线 ∩ 外围**（抄上游 `barbican` 的"外门在干道与外圈交点"）：初版沿墙切向+法向，斜门（`|u·n| < 0.79`）的射线从月城侧面擦出去 → 全部打空。干道与法向夹角 sinA 越大，背角投影越往壕里压：`v0 = moatOut + 6 + hw·1.5·sinA` 才保证整圈退到壕外岸之外（差 0.2px 就全灭）。
- **外门端点距离判据要拿"到外围首尾顶点 A/B 的距离"**，不是"到所在边两端顶点"：圆月城弧上顶点距 ~4px，按边端判永远 <4.5 → 永远拒收（0 座，还不报错）。
- 瓮城占了的门**不长关厢**（`buildSuburb` 按 `barbican.inner` 跳过）：否则关厢路从月城里穿墙而过。代价 = 关厢簇 7→5（`--suburb` 照过，覆盖率 1.75→1.20%）。
- **马面凸出**：塔位数组带 `[x,y,nx,ny,切向角,是否凸出]`（`t[5]` 由 `buildWall` 按凸出端 `waterDist>1.2` 判定，同一份给 `drawWall` 与探针）——近岸/水口塔退回圆点，否则塔台架到江面上（26/27 凸出，凸出端在水上 0）。
- **水门体量只在"跨水断口"上**：断口起点、中间 ≥35% 顶点 `waterDist<5` 且中点离水 <7；干壕断口与残城拆墙缺口（干的）都不算（3 处，全跨水）。画法 = 墙色横档 + 中间水色闸口。
- **`--eras` 的"门无桥"对 `open` 显示 8 是正常的**：无壕自然无桥，`open` 判据不看这一列（别改判据去堵它）。
- **标注避让放在 build 期一次算完**（`layoutLabels` → `labels.list`），`drawLabels` 只贴不量；字宽不依赖 `ctx.measureText`（CJK=字号、ASCII=0.56 字号），探针与浏览器同结果。POI 圆点是锚点不动、文字可挪：碰撞框必须是"文字框 ∪ 圆点框"；江名是旋转字，外接框用 `|cos|·w+|sin|·h`。避让后探针**另用一套独立 bbox 重算**，互压 0 不是自证。
- **汊道两头只收 `bulge ≥ half·0.72` 的点**（仍压在主江里 → 接得干净）；收 0.9 只留 3~4 点直接不过 `keep>=4`（实测 0 条）。城市段 `urbanAt>0.17` 直接放弃 → 默认 seed 只有左端乡村段能长，2 条都在城西。
- **湿地/汊道别拿 `ihash(i,15,984) > 0.42` 当概率筛子**：按步长抽的 9 个 i 上 hash 偏大（9 个只 2 个 <0.42）→ 只剩 2 片。直接按 `urbanAt < 0.15` 过筛（步长 6 + 左右岸），本 seed 9 片；湿地位移 `half+3` 跨在岸线上才像草泽（放 `half+1` 全浮在水里像荷叶）。
- **江心洲别放在江名（`riverFrame(0.47)`）脚下**：旋转的江名会横跨洲面（改到 t=0.2/0.57/0.83）。
- **路口渠化在 `cleanNetwork` 之后算**（`channelize(groups)` → `CITY_DATA.channel`），灌进 `CITY_DATA` 后每次 `buildCity` 会重置 `channel` 为 null，烘焙时会重算——别把结果缓存到独立全局。探针 `--p3` 读同一份 `channel`。`--grain` 的 `junctionStats` 是另一套口径（633 vs 638，差 5 个多岔合臂），不是同一个数。

**6.29 P3 余项（地名 / 门楼 / 栈桥渡船 / 过水桥）的坑**
- **开城词池要防重名**：`OPEN_BASES` 24 个、7 坊撞名概率不低 → `wardBase`/`usedBridge` 顺延哈希槽（`nameAt(i+k·13)`）。`OPEN_CITIES` 里**不能放“新昌”**：石城经典池默认城名 `nameAt(1)` 就是新昌，探针拿词池判石城“前现代用字”会直接误报 ✗。
- **门楼体量数据在 buildWall 给**（`g.pav = {w: round(gap·2.4), h: min(10.5, thick·1.5+2.5)}`，`E.teardown` 时不给）；水门 `pav` 由 `wallWaterGates` 按 span 定；瓮城外门 `pav` 挂在 `makeBarbican` 返回的 `gate.pav` 上。绘制顺序：**门楼画在路之后**（压住门洞）；画在路前面会被白色路条从中间切成两半。
- **两条边航线的中点不能取 `route[len/2]`**：2 点航线 index 1 是对岸陆上 → 探针误报"航道 ✗"；要取首尾平均（默认渡口 head 在 half−7、far 在 half+2，平均落江心）。
- **支流/湖泊断头的根因是绘制次序**：`drawWater` 压在 `drawStreets` 之上，湖/支流横过的路段被水面盖掉 → 断头。`findWaterCrossings(groups)` 在 `cleanNetwork` 之后扫（densify 2px），连续水面采样成段；**9px 内去重**（主干压在主街上会重跑一遍：去重前 96 → 81）。桥画在 `drawBridges()`（在 `drawWall` 之后调用）才压得住水。
- 支流命中索引 `tribIndex()` 只建一次（`TRIBUTARIES` 与种子无关）：每段带半宽 `(1.2+4.8t)/2+0.6`，24px 网格 3×3 查；湖按椭圆 0.86 系数判（湖轮廓 wobble 0.68~1.07r，别拿 1.0 半径把岸边街道也判成水）。
- 性能账：烘焙 **127 → ~377ms**（渠化 + 过水桥扫描；生成 221→227ms 基本不变；帧仍 0ms）。烘焙只在改参数重生成时跑，别把 `crossings`/`channel` 挪进 `render()`。

**6.30 观感二轮（地标 / 密度梯度 / 道路层级 / 郊野）的坑**
- **地标画在 `drawStreets` 之后**（院墙/广场压住穿过的街线，街道终止于院墙外）；画在前面会被白色路条从院落里切过去。
  `buildLandmarks` 候选 = 主干街上的点（每 10px）+ 侧向退到路外 `2.6+1.6+d/2`；重叠判据必须用 **OBB 相交 `rectClash`**（圆半径近似会放过紧挨的衙署/鼓楼），鼓楼另加 pad 18。
  选址打分：衙署=离城心最近主街段、文庙=离衙署 120~280px 取 170 环带（hash 扰动）、鼓楼=离城心最近的主街十字旁（14~34px）、市集=靠江（离江边 10~110px、靠码头）→ 兜底离城心 100~240px。
- **`labels.pois` 前三项仍是 `EW.poi`**（`--eras` 词表判据读 `L.pois` 名字）：地标标签不传 `dot`（probe 的 bbox 走纯文字框），prio 78/74 高于坊 72；`EW.tower`（鼓楼/钟楼）是第 4 个 POI；地标没放下时回退 `labelAnchors` 保住前三名。
- **密度梯度改的是 `grain`（街距）本身**：`sepMajor/sepMinor` 同乘径向系数（1.24→0.62，t² 曲线）才保持 4:1 长宽比；
  **主干另用 `trunkGrain`（1.10→0.76）** —— 主干也吃满径向系数会在城心挤出一排平行粗线（"橘色条"）。改街距 → `cells`/`arterials` 变 → 城门/敌台跟着变，必须重跑 `--sweep`/`--eras`/`--p3`（本轮全过，敌台 27→26）。
- **`drawBlocks` 不再掷骰子**：`classifyCells` 预先写 `cell.cover / cx / cy / area / ring`（`CITY_DATA.greenStats` 汇总面积）。`--grain` 的 `drawnCellsOf` 仍按旧口径镜像 → 它自算的宗地数（5676）≠ 实际画出的（5056），只作趋势；`--look` 读 `cell.cover / ring / parcels` 与 `greenStats`，改字段名要同步。
- **墙根空白格的根因**：贴墙单元有顶点 `urbanAt<0.10`（`edgeOk=false`）被旧 `drawBlocks` 丢掉 → 城内贴墙一圈露底格。现在归 `belt`：**clip 到墙多边形**内画绿带+树点（不 clip 会有残块漏到墙外；`--sweep` 的 outCells 仍按旧镜像算）。
- **公园/园圃必须成片**：沿墙按方位 20 扇区 hash（各扇区连弧）、滨江按 `nr.i/10` 江段、环湖=公园、园圃按 64px 粗格成片（逐格 hash = 绿色便利贴）。核心 ring<0.40 不放假公园（贴江/贴湖除外）。湖岸绿带画在 `drawWater` 内、湖面之前（绿带→环湖步道→树点→填湖）。
- **道路层级**：`ROAD.minor.case = 0` = 不描边（`drawRoad` 靠 `if (R.case)` 跳过）；过水桥另给 `wCase = R.w + 1.0`；`drawChannel` 进口展宽从 `R.w*0.55` 收到 `0.38` —— 不收的话暖色主干在每个路口鼓成"毛毛虫"。`drawWall` 的穿门路/月城干道/开城环路写死了旧宽度，改 `ROAD.trunk` 时一起改（3.9/2.7、5.6/3.9）。
- **晕渲**：`drawCountryside` 以 0.95 alpha 盖住 `drawTerrain` → 山只剩 5% 可见，必须在郊野之后另铺 `drawRelief`；它不画进城区（`urbanAt>0.16` 跳过）否则街区变脏。
  - 半透明 `fillRect` **不许 `step+1` 重叠**：4px 格重叠 1px 会出整图 4px 网格（不透明色没事，半透明双倍叠色）。最终 = 4px 低分辨率格 `ImageData` → `drawImage` 放大（双线性平滑）。
  - 坡向高度必须另取平滑场 `reliefHeight`（`/190` 两次 octave）—— 直接拿 `heightAt`（含 `/90` 5 octave）算梯度，逐格正负交替 = 麻点/棋盘。探针假 ctx 没有 `createImageData`，`try/catch` 退回逐格 fillRect。
- **郊野**：田垄 = 条缩 0.94 + 条内沿 `b.ang` 三道细线（裁在条内）；田埂/树篱是**跨块后再统一描一圈**（边在 fill 之后再描，否则被邻块盖掉半道）；林带固定在部分边界按 5.5px 步长点树。
- **关厢**：`dryLand` 必须自己加 `loopDistTo(p, loop) > wallClear + pad`（🔴 `waterDist` **不含护城河**，不加会把背街和后排院落长进壕里）；`wall.era==='open'` 无壕，阈值用 8。背街 = 主关厢路外侧 15.5px 平行偏移、≥36px 长才长（否则退回旧两排院落）。`S.gateEnds[gi]` 给 `extendCountryRoads` 接力郊野路（遇水/山/官道/城就停）；顶部忘了初始化 `gateEnds` 会静默丢郊野路。
- **街距改密后 `--p3b` 冒出 1 座"湿校验不符"的过水桥**：`findWaterCrossings` 原先把"只擦到细支流端头 1 个采样点"的段也当桥（`cur=[前一点, 湿点]` 长 2px）。现在 `flush()` 要求 **同类水面采样 ≥2 且中点也在水面内**（`wetN>=2 && waterAt(mid)===kind`），公路跨江判湿阈值 `half+0.4 → half−0.2`。过水桥 81→**74**（支流 54 · 湖泊 19 · 公路跨江 1），湿校验不符 0 ✓。
- **观感二轮验收**：`build/round-1216-look/` —— `before-full.png` / `after-full.png`（同 seed 1×）、`after-core.png`（城心）、`after-gate-ne.png`（东北关 3 排）、`before-look.txt` / `after-look.txt`（三读数 A/B）。
- **回归记录（2026-12-16 终版）**：`--look --gate` ✓ · `--grain`（长宽比 2.02）· `--eras` 四档 ✓ · `--suburb --gate` 三档 ✓ · `--p3 --gate` 五项 ✓ · `--p3b --gate` 四项 ✓（过水桥 74 / 湿校验 0）· `--sweep` 15 组 ✓。日志同目录 `after-*.txt`。

**6.31 观感三轮（道路层级语义 / 屋顶与院落）的坑**
- 🔴 **层级语义不能反**：P5 版把密族流线（19px 间距）当"主街"画 2.6px 白带、把疏族（76px）当"副街"画 1.15px 细线，主干又是另积一遍的流线（`sepTrunk`）不沿街区边界 → 密处粗、疏处细 + 主干斜穿街坊切地块 = 用户说的"又粗又细像梦呓"。现在：`laneAll = traceStreamlines(0, sepLane 19)`（**巷/副街**，1.15 不描边）· `mainAll = traceStreamlines(1, sepMain 76)`（**主街**，2.8/4.0 带描边）· 主干 = `pickArterials(mainAll)`（主街子集：城心优先 + 长 + 至少一头在墙根 + 互隔 55px，≤8 条；过桥对岸主街一起提级）；`CITY_DATA.major = mainAll`、`CITY_DATA.minor = lanes`。街坊几何不变（`cellSites(lanes, mainAll, ...)` 与旧版同参同序）。
- 绘制顺序必须**由细到粗**（巷 → 主街 → 主干）：路口处宽路压窄路；旧版先画主干再画主街，白主街在路口把主干切断。`drawStreets` 的 `groups` 数组顺序即绘制顺序（`cleanNetwork` 与 `channelize` 都吃它）。
- 土城尽端巷改从**密族（巷）**抽 42%（语义对：胡同是巷），`cellSites` 第一参用过滤后的 `lanes` → earth 街区 499→375、宗地→3900、巷 46 条（正常）；`--eras` 仍须 `blind.earth > blind.stone`。改这条要重跑 `--eras`。
- 主干端点仍在江边（`openAt` 在河面 false，流线断成两岸半截）：过桥由 `pairBridges([...mainAll, ...lanes])` 配；`pickArterials` 只认"至少一头离江 > half+22"的墙根端，防把纯河段当主干。主街过江对岸的同族线经 BRIDGES 配对一起提级，避免过桥后 4px 突然变 2.8px。
- 门数 8→**7**（arterial 墙端变少、110px 间距过滤掉 1 个）；`--sweep` 只要求 gates≥4；`wall.barbicans` 随门位变化（1~2），`--eras`/`--p3` 判据是"≥1 且错位/干地"。
- **屋顶不能"整块宗地缩一圈"**：宗地多边形（楔形/梯形）按比例内缩出来是碎玻璃/羽毛片。现在 `lotRoofRect` = 宗地的最小外接矩形（沿最长边定向）四边各收 gap（城心 1.0 / 中 1.15 / 墙根 1.3）→ 矩形屋顶，溢出地块时 clip 到宗地；屋顶间露出街区底色（`PAL.block` 调暗到 `#eae8e0`）当院缝；巷色提亮到 `#f8f5ec` 才看得出"一条巷两排房"。
- 大院街区 `drawEstate`（`cellOBB` + 2~3 进大屋 + 院/园 + 树点，占建成街区 5%（城心）/12%（外肩））：给肌理第二档；命中后 `cell.parcels = []`（`--look` 密度按宗地数算 → 墙根宗地更少，核心/外缘比 2.03→2.32）。`ihash` 返回 0..1 浮点，**不能写 `ihash(...) & 1023`**（转 int 只剩 0/1 → 全城 0 宗地、烘焙 155ms）。`drawEstate` 返回 true 才跳过宗地。
- `--look` 新增 **④ 层级语义**（宽与间距同序，计入 `--gate`）：主干 8 条 w4/间距≈536px · 主街 26 条 w2.8/间距≈198px · 巷 72 条 w1.15/间距≈49px ✓；间距 = 2×城内面积 ÷ 城内里程（平行线族平均间距，用 `landSegments` 只算城内段）。主干/主街/巷计数来自 `CITY_DATA.arterials/major/minor`，改名要同步。

**6.32 观感四轮（街道渲染层）的坑**
- 🔴 **判据绿 ≠ 画面正确**：第一版行道树 1491 棵 / 斑马线 2516 条，`--look` 五项全绿，但 4× 图是"满城撒芝麻 + 白条泛滥"（`after1-core.png`）。必须人眼看图（`ab-core.png`），只看计数会重蹈 test_178 覆辙。
- 🔴 **抄上游别抄错对象**：上游 Cartographer 的行道树 = `generate.ts avenueTrees` **只对主干种**（`s+=9m`≈13px）+ `wards.ts plantTree`（离水<2 / `occ.hitsPoint(p,r*0.5)` 树冠不压房）+ `treeLayers minScale=detail`（低倍不显示）。第一版给主街也种、且没避屋顶 → 树长在屋顶/果园上。现按上游：只主干、加 `blockedByRoof`、`landOk` 避地标/水。
- **斑马线只在主干经过的主路口**：上游没有"每路口每臂都铺"；第一版对全部 390 个 main 路口画 → 2516 条。现 `nd.arms.some(a=>a.cls==='trunk')` 过滤 + 每路口最多 2 臂 ×2 条 → 494 条。`nd.main` 本身偏宽（有 major 臂就算），别拿它当"大路口"。
- **路缘石覆盖率别用里程比**：`curbs` 含 wallSideStreet、分母 `Lma+Ltr` 只算 landSegments → 128% 假读数。改用段数口径 `min(1, curbs段数/(2×主街主干陆上段数))` = 100%。探针 legacy 无 `streetDetail` 时记零值，`--file` A/B 可比。
- **点缓冲**：`buildStreetDetail` 在 `channelize` 之前跑，`CITY_DATA.channel` 是旧值 → 行道树避让不能依赖它（曾写 `nearJunction` 拿上一帧数据，已删）。改路口避让要改用"离其它路距离"而非 channel。
- 渲染层数据挂 `CITY_DATA.streetDetail`（`{curbs,trees,crosswalks,stats}`），探针读同一份；绘制函数只消费，几何（`cellSites`/`traceStreamlines`/`ROAD`）一行没动。绘制顺序：铺装带 → 路面 → 树/斑马线 → 渠化 → 地标/水/墙。

**6.33 骨架 P8（矩形街区几何层）的坑**
- 🔴 **试错四条路都不通，别再走**：① 改 `cellSites` 生成（沿主街带放单排）→ 街区 89 / 四边率 2.2% / 长宽比 1.30，崩；② Lloyd 松弛 1~4 轮 → 四边率 10.2%→8.9→6.6→3.9%（CVT 收敛到六角蜂窝，均边恒 ~5.9），越松越差；③ 换 grid/mixed 骨架 → grid 四边率 6.6%（比 radial 还低，证明形状与场无关，全由站点 Voronoi 决定）；④ 路网面交点围合 → 清理后的 `major/minor` 是不连续 runs，交点只找到 5 个，工程量失控。证据实验脚本 `build/backup-street-render-20261217/exp_*.mjs`。
- ✅ **治本一条**：`rectifyCells` 把每个 Voronoi 单元换成**沿最长边定向的矩形**（长边 = OBB 长边，短边 = 面积/长边 × shrink 0.94，中心 = 原质心）。实验 `exp_obb.mjs` 实测四边率 10.2%→100% / 均边 5.91→4.00；落地后 `--grain` 四边率 9.3%→100%。**不动路网一行**（流线/cellSites/城门/桥全不变），只换 cell 多边形 → `classifyCells`/`drawBlocks`/`parcelsOf` 下游照旧（它们从 cell 重算 cx/cy/area）。
- **面积不膨胀**：直接 OBB 外接矩形面积是 Voronoi 的 1.318×（会重叠露馅）；`rectifyCells` 用面积守恒反推短边 + shrink 0.94 留巷缝 → 宗地 4660→5039（矩形切分更规整），观感 A/B 无重叠。
- **长宽比 2.02→1.81**：P0 硬闸门是 2~4，1.81 略低于区间但 `--grain` 仍达标（无下限硬判）；矩形化让块更接近正方，是"方正街区"的预期代价。若后续要拉回 2+，调 `rectifyCells` 的 `shortHalf` 上限（当前 OBB 短边 ×1.15），别动 field。
- **第二处 voronoi（802 行）不能换**：那是郊野铺底网格（`drawCountryside` 用），与城市街区无关；只换 buildCity 里 664 行的城市 cells。

**6.34 抄源收尾 P9（棱堡/屋脊/河岸）的坑**
- **棱堡画法层不动几何**：上游 `bastioned` 改城墙 loop（会连锁门/敌台/壕/桥），原型只把 `drawWall` 里砖石城方马面（`t[5]`）的**画法**换成五角棱堡 `drawBastion`；towers 数据不动 → `--p3` 马面判据（25/26、凸出端在水上 0）照过。别去改 loop。
- **屋脊只给大屋**：上游 `roofLines` 给所有矩形建筑画脊+戗脊；原型若给 5000 民居都画，1× 成噪声且烘焙爆（497ms）。只在大院 `drawEstate` 的 2~3 进大屋上画 `drawRoofRidges`（遵上游 `minScale=detail` 思想）。屋脊端点取最近两角**别用 sort**（ original sort 版烘焙 497ms → 直接选 427ms）。
- **河岸线只画陆地侧**：`drawWater` 里沿中心线偏移 `half+4.2/9.0`，用 `nearRiver.d > half` + `waterDist>2` + 避开支流/湖 三重过滤；不过滤就画进水里（`--p3` 水系判据会红）。
- **台账过时需要回头改**：#9"尽端巷未做"其实 P2 已做；城门外接路原型 `extendCountryRoads` 已等价实现（上游 `routeGate` A* 是给内墙/庄园门的，主城门本就开在干道上）。本轮已更正 SOURCES。
- **Magna Urbis 不是"抄几个函数"**：Rust/WASM + WebGL2/WebGPU + 115 文化 + 神经地形，架构级平台；README 六层（relief→water→settlements→towns→maps→edit）与司天路线同构，**分层思想已吸收、实现不搬**（AGPL 也不适合）。已记 SOURCES #8。

**6.35 P10 修「房子被路砍断」的坑（2026-12-17）**
- 🔴 **`rectifyCells` 面积写错了**：原式 `shortHalf = area / (2*longHalf) * shrink`，但矩形面积 = `4*longHalf*shortHalf` → 矩形 = **2× 原胞**（×0.94 后 1.88×），长宽比被拉成 1.81、均面积 1704。正解 `area*shrink/(4*longHalf)` → 面积守恒（中位 1094），长宽比回到 **2.79**（落在 2~4 硬区间）。修完 look 五项仍全过（密度比 2.29）。
- **修完面积仍 73~88% 的里程被矩形压住**——因为 Voronoi 边界本来就不贴 lane（`cell 边中点→lane 中位 5px`，站点沿 lane 切段、两侧各量半格时相位错开；P7 时代就有 94% 单元被路穿）。这是**旧病**，P8 矩形化把它从"看不出来"变成"看得见"。
- ✅ **画法层治本**：`drawBlocksMasked()` —— 街区层（含屋顶/大院/公园）先画到离屏 canvas，再用 `globalCompositeOperation='destination-out'` 沿 `streetGroups()` 的每档路 `stroke` 描出走廊（lineWidth = case||w + 2*人行道带 + 1.4），擦穿后 `drawImage` 贴回主画布，**随后才 drawStreets 画路**。房子/街区在路走廊处被整齐切断（路是街区之间的缝），再没有白线穿过屋顶。
- `streetGroups()` 必须**缓存进 CITY_DATA._sg**：drawBlocksMasked 与 drawStreets 共用同一份（否则 two cleanNetwork runs 不一致）；盲巷 `blind` 也一并返回。探针里 fake ctx 的 `globalCompositeOperation`/`drawImage` 是无害 no-op，读数不受影响。
- 离屏 canvas 用 `document.createElement('canvas')`（与 bakeStatic 同套路），probe 的沙箱用 `el()` stub 即可通过。
- 🔴 **许可证**：原型大量移植 Cartographer（MIT，`Copyright (c) 2026 Jianqi Pan`），已在 `prototype/map-bing-style.html` 文件头、`THIRD_PARTY_NOTICES.md` §8、`版权与许可证.md` 登记；OSM Carto 是 **CC0-1.0**（原 SOURCES 里写的 GitHub 链接是 404，已更正为 `openstreetmap-carto/openstreetmap-carto`）；Magna Urbis 是 **AGPL-3.0**，只读 README 思想、未抄代码（§9 注明）。

**6.36 P12 语义词表按时代分开（2026-12-17）**
- 病根：`ERA_WORDS` 的石/土/残三档一字不差（都是衙署/文庙/市集·坊），`nameAt` 也只认 `open` 一个分支 —— 三档只剩墙色差，语义没换。
- 改法：`ERA_WORDS` 四档各一套 —— 石 `衙署/文庙/市集·坊·官道/驿路·鼓楼`；土 `县衙/城隍庙/草市·里·官道/土路·望楼`；残 `旧衙/残庙/废市·坊·古道/旧驿·残楼`；开 `市政厅/学堂/市场·街·公路/大道·钟楼`。
  地名用字另分池：`EARTH_A/B`（镇/靖/绥/堡/寨/屯/墩 边堡味）· `RUIN_A/B`（故/旧/残/荒/废/断 + 城/邑/台/墟/垣/垒）· stone 仍用 `NAME_A/B` · open 仍 `OPEN_BASES/CITIES`。`nameAt` 走 `namePoolOf()`。
- 🔴 **词表改了必须同步探针的 `VOCAB`**（`--eras` 判据硬比 `L.pois` 前三个 + 坊名前缀末字）；本轮顺带加了**互异校验**（四档 `vocabOf().text` 必须 4 个不同值），旧版三档共用时只有 2 个值、闸门会红。
- 观感验证：土城（`era=earth`）看图 = 古坪/镇边里/清川里/草市/城隍庙/望楼；残城（`era=ruin`）看图 = 冷寨/冷川坊/荒门坊/野川坊/旧衙/残庙/废市/残楼。图 `build/backup-street-render-20261217/p12-earth.png` / `p12-ruin.png`。几何/标注避让未动（p3 判据照旧全过）。

**6.37 P13 生成器·人口连续生长（2026-12-18）的坑**
- 语义照上游 `settlement/history.ts`：`groupForm` 的入住先后 = 位置（近城心/近大路）为主 + 少量同组抖动；`schedule` 里"整片形态"（大院/田野）一次建成、"民居"逐户入住；"加了城区却还没人住的街区仍是原来的田野" → 原型未到人口的地块画空园地（`#e3e8d4`），不铺空街坊。
- 🔴 **2026-12-18 修"虫卵式乱长"**：原公式 `0.04 + 0.82r + 0.14h` 的 14% 纯哈希让同一坊里东一户西一户，滑块看着像虫卵散布。现 `birthOf(ring,h) = min(1, 0.03 + 0.88r + 0.09h)`；`lotBirth` 的 `h = 0.85×(k/(n-1)) + 0.15×微哈希`——**沿街序号连片推进**，只留一点前沿抖动。`formBirth` 仍按街区哈希整片一次建成。`--grow` 八项判据不变，六档读数变成 59/558/1100/1847/3217/3851 户。
- 🔴 **同进程反复 `load()` 会卡死**（`--sweep` 注释早写过"同一进程里反复建 vm context 会把内存吃死"）：`--grow` 要 8 档快照，第一版进程内连调 8 次 `load()` → 12 分钟不返回。正解：每档一个子进程（`--grow-snap --pop X --seed N` 出 JSON），父进程只做判据。
- **探针默认 seed 别写进 URL**：原来 `load()` 的 q 总带 `?seed=20261214`，`readUrl` 会再点一次「重生成」→ 每次 load 建两遍城（21s → 9.8s，读数一致）。默认 seed 省略即可（`SEED` 初值就是 20261214）。
- **整片形态"能不能画"必须与人口无关**：`estateFits(cell)`（纯几何）抽出来给 `drawBlocks` / `drawEstate` 共用；否则 `pop<birth` 时没判过能不能画、`pop≥birth` 才退回普通宗地 → 同一格在各档归属不同，`--grow` 的总户数会随人口抖。
- 判据口径与绘制同源：探针算 `lotBirth(cell,k) <= pop` 的户数必须 == `drawBlocks` 实际画的 `BUILT_N`（否则读数绿而画面没按它画）。`--grow` 六项之外的两项：整片形态（`cell.grow==='estate'`）与"同 seed 同 pop 再加载一次哈希一致"。
- 满档（默认 `pop=1.0`）与改前像素一致：同机位截图 `y≥300` 与 `x≥260,y≥64` 两区零差异，只有状态栏（`人口 … 已建 … 户`）和面板多一行滑块。
- 两次同 URL 截图的 PNG 文件字节不同（只差状态栏的 ms 计时数字），画布区（y≥70）原始像素 sha256 一致 —— "同图"比画布像素，不比 PNG 字节。

**6.38 P14 四文化形态（2026-12-18）的坑**
- `CULTURE` 倍率表里 **eastern 必须全 1 倍**：任何不等于 1 的改动都会改默认城几何 → 观感基线（`--look/--grain/--eras/--suburb/--p3/--p3b/--sweep` 的读数与截图）一起漂。试过把 eastern 调成"里坊正交"（turn .15 / road 1.4 / ring .8 → 正交度 30.6→38.2%），基线读数被挪动 → 回退。**四文化 = 默认东方 + 新增西式/和风/伊斯兰三族**，不是重做东方。
- 文化改的是**倾向倍率**、不另写生成器：场权 `wob/turn/ring/ringReach/river/road`（`buildField` 乘）；⚠️ `wob` 乘的是**底向权重**、`turn` 才乘**转向噪声幅值** —— 想让街更直要降 `turn`，降 `wob` 反而让环向/顺江/走廊压过底向（越调越乱）。街距 `sepLane = 19×lane`、`sepMain = 76×main`；`blockSize×blk`；尽端巷 `blindFrac = max(era==='earth'?0.42:0, CUL.blind)`；面宽 `lotW`（`parcelsOf`）；`court`/`estate`（`drawBlocks` 内院宅 / 大院型街区概率）。
- `estateRate` 会被 `estate` 乘（和风 1.5 → 武家屋敷多）；`court` 是内院宅占比（伊斯兰 0.72）。两者只改观感概率，**不改宗地几何**；`estateFits` 仍与人口无关（P13 的坑）。
- 词表优先级：`wordsNow()` —— 非 eastern 用 `CULTURE.words`，eastern 走 `eraWords()`；命名池 `namePoolOf/nameAt/cityNameAt` —— 非 eastern 走文化 `pool/cities`，eastern 照旧时代池 + 开城近现代池。**别把 culture 塞进 `ERA_WORDS`**（会打烂 P12 的四档互异校验 `--eras`）；`--eras` 只跑默认 culture，不受影响。
- 探针 `--cultures` 每文化一个子进程（同 `--grow-snap` 的子进程坑）；读数从 `CITY_DATA` / `landSegments(l, 0, 0.14)` 现算，别读状态栏文字。`--culture-snap --file <旧版>` 可核对旧版基线哈希（eastern 与 HEAD 同为 `3f8c2170`）。
- P14 当时未抄的下一层（**P15 已补地标形体、P16 已补街坊级结构**）：里坊坊墙已做（P16）、和风武家地/町人地/寺町分层已做（P16）、伊斯兰大清真寺旁巴扎街坊已做（P16）；**仍未抄**：东方中轴宫城按坊排列（现在是单座衙署院落 + 7 大坊区属/坊名（坊墙未绘制），没做宫城占多坊的中轴格局）。P14 本身只是**街网/街区/宗地/词表/命名**层面的四文化形态。

**6.39 P15 文化建筑层（地标形体）的坑（2026-12-18）**
- 形体 = **数据**（`CITY_DATA.landmarks.items[].plan` 的 op 表），不是各写一套 draw 函数：`drawLandmarks` 只做 `runLandmarkPlan(it.plan)`；`--cultures` 读同一份 `plan` 判"画家在画什么"——与 P7 的教训（计数绿≠画面对）互补：数据同源 + 人眼看图。
- 东方翻译成 plan **必须逐 op 保持原顺序/参数**：`lmPlot` 4 个 rect（fill→stroke 语义、`lmRect` 同参）、`drawMarket`/`drawTower` 的 plaza 是 `trace→fill→stroke→save→clip→grid→restore`（`plaza` op 原样复刻）、`lmRoof` 的 `ridge` 参数（摊棚 `ridge:false`）。改完用同机位截图像素 diff 验证（P15 只差状态栏计时 (1007,30)-(1111,40)）。
- plan 是**俯视局部坐标**（u 沿街、v 进深；`it.ang`/`side` 由布局给）：别画"竖起来的塔身"——层叠用**同心收进的平面**（天守：poly 石垣 → rect → roof×3 逐层收；宣礼塔：方台叠层 + dome；钟楼：基座 + 塔身 + 钟面 + 尖顶菱形）。
- `spire` 的 `v` 是**底边**（顶点 `v-h`），`torii` 的 `v` 也是底边（高 `h` 向上）；坐标超出 `plot`（w/2+2.5, d/2+2.5）就会出院子压到邻街——`buildLandmarks` 只按 `w×d`（LM_SPEC）避让，**别把塔画得比占地大**。
- 符号型 op（`dome` 同心环+顶饰 / `spire` 菱形+十字 / `torii` 朱色鸟居）是为 1× 可读的**符号化**画法，不是俯视真实投影；`dome` 俯视是圆（别画半圆拱）。
- 新文化若再加：在 `landmarkPlan` 的 `kind` 分支持续加 op 即可；`--cultures` 的 forms 判据是硬编码四族断言（同 P12/VOCAB 纪律，新增要同步）。
- 街坊级结构已由 P16 补上（见 §6.40）；仍未抄的是东方中轴宫城按坊排列——那要动多坊合并的中轴格局，不是单座地标或单坊区属。

**6.40 P16 街坊级结构的坑（2026-12-18）**
- 区属是**后贴在建成街区上的标签**（`assignDistricts` 跑在 `classifyCells` 之后）：`cell.dist` 不改 `cell` 顶点/`cover`/`sites`/`parcels`/城郭。这样 P13/P14 的几何哈希、宗地数、`--look` 公共空间等既有读数都不漂；代价是区属无法反过来影响站点/街区几何（要改街坊形状必须另起一轮，别在这里偷改 `cellSites`）。
- 🔴 **里坊坊墙这层画法已整体撤销，别再试着画回来**：现街区几何下，逐街区套框 = 虫卵碎框；按边中点比锚点 = 断渣；7 锚点 Voronoi 直线 = 斜切房子；相邻街区共享边匹配 = 几乎没有共享边（画不出来）。P16 只保留 **7 大坊 `cell.dist` 区属 + 坊名标注**，`fangGates=28` 是规划值不落笔。若以后真要做坊墙，得先让街区几何按坊边界重新生成（`cellSites`/`rectifyCells` 层），不是绘制层能补的。
- 整片形态（寺町 `teramachi` / 巴扎 `souq`）必须先清 `cell.parcels = []` 再按 `formBirth(cell, salt)` 判人口；否则 `--grow` 的"宗地几何不随人口变"会因为空园地与被建街区混算而假红。两个新 salt 用 1173/1174，别和 P13 的 1172（大院）撞。
- 🔴 **人口生长别用大比例纯哈希**：`0.14×ihash` 曾让同一坊东一户西一户，看着像虫卵散布；现 `lotBirth` 用 `0.85×沿街序号 + 0.15×微哈希`、`birthOf` 位置权重升到 0.88。判据仍全过，但六档读数变了（59/558/1100/1847/3217/3851）——别拿旧表当基线。
- `--cultures` 的 `wards` 判据是硬编码四族（同 P12/VOCAB/P15 forms 纪律）：东方建成数用 `builtCells` 动态比（建成 346 ≠ 总 499），且**坊数必须 5~20**（防每街区一坊的虫卵病复发）、`fangCells === builtCells`、`fangGates === 4×fang`；新增文化要同步 `VOCAB`/forms/wards 三套断言。
- 伊斯兰"大清真寺"用 `landmarks.items` 里 `kind === 'yamen'` 的地标当锚（词表里 yamen 位 = 清真寺），距离阈 115px；`--cultures` 的 `mosqueDMax` 必须 ≤118 才算巴扎街坊——改 `LM_SPEC` 选址或阈值都要回来重跑。

## 7. 抄源映射（改算法前先看这里，别自己发明）

| 本文件 | 上游（`E:/CODE/CangKu/Temp/cartographer-src`，MIT） | 台账 |
|---|---|---|
| `buildField` / `fieldDir` | `src/settlement/tensor.ts` buildField（倍角场 + 模糊 + 双线性；干道走廊 = 其 road term `traits.road·exp(-d/reach)` 沿路方向） | SOURCES #6/#9 |
| `traceStreamlines` | 同上 traceStreamlines（Jobard–Lefer，0.55·sep 停线） | #6/#9 |
| `blindAlleys`（土城尽端巷） | `src/settlement/tensor.ts` blindAlleys + `generate.ts` 2022-2051（按 traits.blind 抽副街、巷子不切街坊、宽度 0.6×） | #6 |
| `cellSites` | `src/settlement/tensor.ts` cellSites（沿主线切段、段中点向两侧量半格）+ `outer.ts makeSites` 的 `ok(q, s*0.75)` 站点最小间距去重 | #6 |
| `parcelsOf` | `src/settlement/wards.ts` subdivide + Vanegas 2012 宗地 | #9 |
| `urbanWallLoop` `simplifyLoop` `tidyLoop` `offsetLoop` `densifyWall` `wallGates` `wallTowers` | `src/settlement/walls.ts`：`wallFromLoop`（进出水断成 solid / 干道交点设门 / 断口两端塔 + 角塔 + 沿墙补塔）+ `insetLoop`/`simplifyLoop`/`cleanLoop`/`bastioned` | #6 |
| `wallMoat` `moatToWater` | 同上 `moatOf`：外侧等距偏移、临水段不挖、两头 `toWater` 挖进水里、门外架桥 | #6 |
| `buildCountry` / `furlongAngle` | `src/settlement/outer.ts` farm / wild / vegetation | #6 |
| `buildSuburb`（关厢/沿路细碎地块） | `src/settlement/generate.ts`：城门外沿路长关厢（`suburb`，2018 行附近 `pa.type='suburb'` / 2162 行 `case 'suburb'`）+ `names.ts` 方位片区名（`DIR_NAME` 东/西/南/北） | #6 |
| `makeBarbican`（瓮城/月城） | `src/settlement/walls.ts` `barbican`：门外再围外围（方/半圆），**外门 = 干道与外围的交点**（斜穿自然错位）；本原型改为跨壕外岸（D 形背水） | #6 |
| `layoutLabels`（标注避让） | `src/render/atlas/svg/displayList.ts` `renderLabels`：已占包围盒 + 优先级，放不下就不画/挪位；OSM Carto 白晕 `lineWidth 3` | #6 / #10 |
| `FIELD_COLOR` / `PAL` | OSM Carto 的 landuse 配色与道路描边习惯 | #10 |
| 人口连续生长（P13：`birthOf`/`lotBirth`/`formBirth`、`drawBlocks` 按 `CFG.pop` 挑户） | `src/settlement/history.ts`：`groupForm`（`GROUP_ORDER 0.8` 位置 + `0.2` 哈希的入住先后）+ `schedule`（整片形态一次建成 / 民居逐户入住 / 没住人的街区仍是田野）+ 上游 `people.ts` 的"户"口径 | #6 |
| 四文化形态（P14：`CULTURE` / `cultureNow` / `wordsNow` / `pool`+`cities` 命名池） | `packs/classic/{eastern,western,wa,islamic}/index.ts`（traits / motifBias / plans / lexicon）+ `islamic/style.ts streets(t)`（`streetMajor×2.3 / streetMinor×0.5 / blind .9` = derb 尽端巷）+ `settlement/tensor.ts fieldTraits`（motifBias：西式 concentric 1.3 / 东方 spine 1.4 / 和风 spine 1.5 / 伊斯兰 drift 2.2） | #6 |
| 地标形体计划（P15：`landmarkPlan` / `runLandmarkPlan` / `lmPlotOps` / `lmPlazaOp` / `lmStallOps`） | `compose/chinese.ts` 中轴院落（东方，P5 已抄）+ `compose/core.ts` composer 思想；`packs/classic/wa/style.ts`（御殿/寺社/天守 `shiro`+`tenshu`）与 `jokamachi-build`（武家屋敷/町家）；`packs/classic/islamic/style.ts`（清真寺圆顶/经学院伊万/巴扎棚廊/宣礼塔 `medina`）；`packs/classic/western`（教堂/市政厅/钟楼尖顶） | #6 |
| 街坊级结构（P16：`assignDistricts` / `drawTeraCell` / `drawSouqCell`） | `packs/classic/eastern/lifang.ts`（里坊分区思想；坊墙画法在本原型已撤销）；`packs/classic/wa/jokamachi.ts` + `wa/build`（城下町按身份分圈：武家地 / 町人地 / 寺町）；`packs/classic/islamic/medina.ts` + `islamic/style.ts`（大清真寺周边巴扎铺廊 + 住宅坊） | #6 |

**没抄的部分**：东方中轴宫城按坊排列（要合并多坊做宫城中轴，不是单坊区属；见 §6.40）。街坊级结构的三项里，**和风武家地/町人地/寺町分层、伊斯兰大清真寺+巴扎街坊**已于 P16 吸收；**东方里坊只吸收分区/坊名，坊墙绘制撤销**（见 §6.40）。
（P13 已抄：人口连续生长 → `birthOf` / `lotBirth` / `formBirth` / `CFG.pop`，`--grow` 七项闸门；P14 已抄：四文化形态 → `CULTURE` 倍率表 + 词表/命名池，`--cultures` 七项闸门；P15 已抄：文化地标形体 → `landmarkPlan` op 表 + `runLandmarkPlan`，`--cultures` 加地标形体判据；P16 已抄：街坊级结构 → `cell.dist` 后贴标签 + 三套街坊画法，`--cultures` 加街坊判据。）
（P3 已抄：瓮城 `barbican` → `makeBarbican`、标注避让 → `layoutLabels`。）
（P9 抄源收尾 2026-12-17 已抄：棱堡 `bastioned` → `drawBastion`、屋脊 `roofLines` → `drawRoofRidges`、等距线 → 江岸水位痕；
 城门外接路原型 `extendCountryRoads` 已等价实现，上游 `routeGate` 的 A* 是给内墙/庄园门的，不照搬。）

## 8. 与产品的关系（别做错方向）

- 产品里 `src/renderer/src/utils/cityPlan.js` 已移植**场 + 流线**，但**没有站点/街区/宗地**；引用它的是两个离线脚本（`gen-city-map.mjs` 出静态 SVG、`gen-street-field.mjs`）和单测 `test_city_plan.js`，**没有任何 UI 组件用**。改它要顺手把这单测跑绿。
- 本原型是完整一套（场→流线→站点→街区→宗地→郊野）。
- 按路线 A，**生成器阶段**才做接线：把 `cellSites`/`parcelsOf`/`buildCountry` 迁进 `cityPlan.js`，并把坐标从 px 换成米（产品里 CELL=16m、STEP=5m）。
- **不要**在原型里改产品语义、也不要在产品里发明算法。

## 9. 没做完的（按价值排）

> 城郭（2026-12-14 第二轮）已有：墙 / 水口断口 / 陆门（官道穿墙 + 主干贴墙，按方位命名）/ 敌台（断口两端、拐角、沿墙 76px）/ 护城河（外侧偏移、两头挖进水里、门外架桥）/ 水门标注。
> **它的细项还没做**：瓮城外堡、马面凸出（现在塔是圆点）、水门/闸的建筑体量、桥栏与桥名、城外的关厢。
> **时代（2026-12-14 第五轮）已做三档**：`stone` 砖石（现状）/ `earth` 土城（夯土宽带+木栅虚线+方木楼+干壕+3 门+窄巷 0.82）/
> `ruin` 残城（完整度 38% 断成段、拆掉的墙段画环城路+虚线旧址、水壕随墙断）；判据 `--eras`。
> **没做的**：`open` 开城（无墙只留环城路与门名地名）、土城的真实夯土层/木栅细节、残城的缺口被街区吃掉与遗址公园、
> 时代联动词表（衙署 vs 市政厅）与街网形态（土城窄巷+尽端、近代环城林荫道）。

> 四条硬指标（2026-12-15 **已做**）：`probe_city_proto.mjs --grain` 出 四岔口率 / 街区四边率 / 宗地沿街率 / 主街连续度
> + 长宽比中位 + 同心偏置；P0 调参后读数见 §5。

> P1 城郊过渡（2026-12-15 **已做**）：`buildSuburb`/`drawSuburb` + `probe_city_proto.mjs --suburb` 读数（§5 / §6.26）。
> 已覆盖：城门外关厢（沿出城路一条关厢路、两侧沿街铺面、后排细碎院落）、残城拆墙缺口溢出街区 + 遗址公园 + 碑（`旧城垣`）。
> P2 时代收尾（2026-12-15 **已做**）：`open` 开城档（无墙 / 环城林荫道 / 旧城门地名）、`ERA_WORDS` 词表（POI·坊/街·官道/公路）、土城尽端巷（`blindAlleys`，3.8%）；`--eras` 四档闸门（§5 / §6.27）。
> P3 细节（2026-12-16 **已做**）：水系形态（江心洲 3 / 汊道 2 / 湿地 9，`buildWaterMorph`/`drawWaterMorph`）、标注避让（`layoutLabels`，互压 1→0）、
> 路口渠化（进口展宽 + 尖角导流岛 44）、城郭细项（瓮城 2 / 马面 26/27 / 水门体量 3 / 桥栏桥名 6 / 土城木栅桩 699 + 夯土层理 2）、关厢命名；
> 判据 `probe_city_proto.mjs --p3 --gate` 五项全过（§5 / §6.28）。
> P3 余项（2026-12-16 **已做**）：时代地名（开城 24 坊街基名 / 13 城名词池 + 同名顺延）、门楼/闸楼/月城门楼（8/8 · 3/3 · 2/2；土城 3/3；开城 0）、
> 渡口栈桥 + 虚线航线渡船 / 码头 T 形栈桥、过水桥 81（支流 60 · 湖泊 20 · 公路跨江 1）；判据 `probe_city_proto.mjs --p3b --gate` 四项全过（§5 / §6.29）。
> P5 观感二轮（2026-12-16 **已做**）：地标真占地（4 处：衙署/文庙/市集/鼓楼）· 密度梯度 + 规则绿化（墙根绿带/环湖绿带/园圃）· 道路层级（暖奶油主干 + 副街不描边）·
> 郊野（降饱和 + 田垄/树篱/林带 + 晕渲叠加 + 关厢 2~3 排背街 + 郊野路接门）；判据 `probe_city_proto.mjs --look --gate` 三读数（§5 / §6.30）。
> P6 观感三轮（2026-12-16 **已做**）：道路层级语义改正（巷=密族细线 / 主街=疏族宽带带描边 / 主干=主街子集 8 条，绘制由细到粗）·
> 建筑语义（矩形屋顶 `lotRoofRect` + 院缝 + 大院街区 `drawEstate`）；`--look` 加 ④ 层级语义读数并计入 `--gate`（§5 / §6.31）。

1. **P3 余项之后仍留的观感细项**：瓮城只砖石城（土城/残城不修）；桥名/关厢名按 `nameAt` 派生、不从江名/门名派生；
   `ERA_WORDS` 只到 POI/坊街/路名/城名基层（石城经典池 / 开城近现代池），纯“世界观→词表”配置未做。
2. **街区几何层（P0 遗留）**：街区四边率结构性 ~8%（§6.23）——要"方正街区/高四边率"需换几何（街区=路网面，或对齐站点行），
   不是场/街距参数能解；不阻塞 P3，但别在调参上继续磨四边率。
3. **语义可配置**：`ERA_WORDS` 已按时代切 POI/坊街/路名 + 桥/关厢名；`NAME_A/NAME_B`（城/坊/江名用字）仍硬编码前现代，纯“世界观→词表”配置未做。
4. **生成器阶段**：四项都已做（2026-12-18）—— **人口连续生长 P13**（`CFG.pop` + `birthOf/lotBirth/formBirth` + `--grow` 七项，§5 / §6.37）· **四文化形态 P14**（`CFG.culture` + `CULTURE` + `--cultures` 七项，§5 / §6.38）· **文化建筑层 P15**（地标形体计划 `landmarkPlan`/`runLandmarkPlan` + `--cultures` 地标形体判据，§5 / §6.39）· **街坊级结构 P16**（`assignDistricts` 后贴 `cell.dist` + 7 大坊区属/坊名（坊墙绘制撤销）· 武家地·町人地·寺町 · 巴扎街坊，§5 / §6.40）。
   仍未做：东方中轴宫城按坊排列（合并多坊做宫城中轴）；hover 人口统计。
5. **P4 接线**（观感稳定后再做；暮雨 2026-12-17 明确**暂不做**）：生成器进产品 `cityPlan.js` + px→米（§8）。

## 10. 不许做的事

- 不许把 `Math.random()` 混进来；不许手动改 `build/` 里的截图当"证据"。
- 不许把拼装用的中间片段（`build/new-*.js` 那种）留在仓库里——直接改进 HTML。
- 不许改 `refs/`（那是抄源台账与参考图，本地证据，gitignore 的）。
- 不许在没有上游出处的情况下"自己发明"几何算法 —— 先查 `refs/SOURCES.md`，没登记就先登记。
- 有城郭时**不许把城区底改回 `urbanAt` 渐变**（会重新出现软边灰斑）。
- 不许跳过“语法校验 + 截图自检”就报完成；也不许**只看截图**就报"城郭好了"——
  墙架在水上、壕断头悬在草地上，1× 根本看不出来，必须过探针那五个闸门。
