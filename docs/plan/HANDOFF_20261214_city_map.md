# 交接：城市地图原型（`prototype/map-bing-style.html`）

> 写给下一个接手的人/AI。读完这份就该能改、能验、不踩已知坑。
> 落盘日期 2026-12-14（第一版 `5814c29`；同日第二轮加城郭），文件 **1744 行**。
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
  - `?era=stone|earth|ruin` 时代（砖石城 / 土城 / 残城；面板第二行也能切）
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
| 水系 | `RIVER` `RIVER_SAMPLES` `riverWidth` `nearRiver` `TRIBUTARIES` `LAKES` `riverFrame` | 主江 Catmull 采样 260 点；`nearRiver` 返回最近点距/序号/半宽，是全文件最高频的查询 |
| 城形 | `urbanAt` | 沿江椭圆 + 双层低频缺口，0..1；**街区/街道/郊野的边界都靠它** |
| 几何 | `clipHalf` `splitByLine` `insetConvex` `polyArea` `longestEdge` `bands` `dedupe` | 凸多边形半平面裁剪与切条，全文件的地基 |
| 场 | `buildField` `fieldDir` `blurArr` | 张量场：底向摆动 × 老城环向 × 顺江岸，倍角加权取半角 |
| 流线 | `PtHash` `traceStreamlines` `openAt` `joinEnds` | Jobard–Lefer 等距流线；`openAt` 决定"哪里能铺街" |
| 街区 | `cellSites` `voronoi` | 站点放在相邻流线中间 → Voronoi 边界贴着街 |
| 宗地 | `parcelsOf` | 内缩 → 每条临街边切前缘条带 → 垂直切面宽 → 内院二分 |
| 郊野 | `buildCountry` `furlongAngle` `FIELD_COLOR` | 杜能圈用地/条田/林地/村落/郊野路 |
| 桥 | `pairBridges` `riverFrame` | 跨江断头街配对成桥 |
| 时代 | `CFG.era` `ERA` `eraNow` `WALL_PAL` `wallPal` `MOAT_PAL` | 墙形制/壕种类/门数/街宽倍率/完整度（`ERA` 是唯一来源） |
| 城郭 | `urbanWallLoop` `simplifyLoop` `tidyLoop` `offsetLoop` `densifyWall` `wallDry` `wallGates` `wallTowers` `wallMoat` `moatToWater` `buildWall` | 墙基线（射线+滞回）→ 简化/整理 → 进出水断成 `solid` → 门（官道穿墙 + 主干贴墙）→ 角塔/沿墙补塔 → 护城河沿外侧偏移并挖进水里 |
| 城郭绘制 | `drawWall` `drawMoat` `rectAt` `strokeOne` `WALL` `WALL_PAL` | 两遍描（外描边+石色）+ 敌台圆点 + 门洞方墩/穿门路/跨壕桥 |
| 道路 | `ROAD` `drawRoad` `trimRuns` `cleanNetwork` `drawStreets` `drawBridges` | 等级宽度表（唯一来源）→ 剪裁到城区（0.14）→ 并断头/删残段 → 按等级描 → 桥 |
| 顺城街 | `wallSideStreet` | 沿城墙内侧偏移 8.5px 的一圈；不画就会有 16px 秃带（街网停在 0.19、墙在 0.115） |
| 底图 | `drawBase` | 有城郭时城区底按**墙内平涂**；无墙才按 `urbanAt` 渐变 |
| 标注 | `NAME_A/NAME_B` `nameAt` `labelAnchors` `buildLabels` `drawLabels` | 地名生成 + 从真实街区取锚点 + 门名按方位（东南/西北…），同名回退 `nameAt+门` |
| 绘制 | `PAL` `drawBase` `drawTerrain` `drawCountryside` `drawBlocks` `drawStreets` `drawWater` `drawBridges` `drawLabels` | 顺序即层级，见 §3 |
| 缓存 | `bakeStatic` `render` `fit` | 2× 烘焙 + 每帧贴图 |

## 5. 基线数字（改完对一下，差太多就是改坏了）

seed `20261214`、`skel=radial`、`curv .55`、`den 1.0`、`blk 30`：

| 项 | 值 |
|---|---|
| 街区 cells | **1290** |
| 主街 / 副街 / 主干 | **53 / 57 / 24** |
| 宗地 | **7482** |
| 郊野 田 / 村 | **177 / 23** |
| 城郭 城门 / 敌台 / 护城河 | **8 / 27 / 3 段** |
| 生成 / 烘焙 / 帧 | **~235ms / ~137ms / 0ms**（城区底平涂后烘焙快了 ~35ms） |
| 悬空端点（`--streets`） | **4**（并断头+删残段后；副街 0.1/千 px） |

时代三档（判据 `probe_city_proto.mjs --eras`，同一 seed）：

| 档 | 墙厚 | 完整度 | 城门 | 敌台 | 壕 | 街宽 |
|---|---|---|---|---|---|---|
| `stone` 砖石城 | 4.6 | 93% | 8 | 27 | 水壕 3 段 | 1.0 |
| `earth` 土城 | 8.6（夯土+木栅） | 93% | 3 | 28（方木楼） | **干壕** 4 段 | 0.82（窄巷） |
| `ruin` 残城 | 3.4 | 38% | 3 | 17 | 水壕 5 段（随墙断） | 1.0 |

这些数字在状态栏直接打出来。**帧耗时涨到几十 ms 就是烘焙失效了**（有人把地物画回了 `render()`）。
换 seed/骨架这些数字当然会变；要看"有没有改坏"用探针（`--sweep` 的五个闸门），不要死记数字。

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

## 7. 抄源映射（改算法前先看这里，别自己发明）

| 本文件 | 上游（`E:/CODE/CangKu/Temp/cartographer-src`，MIT） | 台账 |
|---|---|---|
| `buildField` / `fieldDir` | `src/settlement/tensor.ts` buildField（倍角场 + 模糊 + 双线性） | SOURCES #6/#9 |
| `traceStreamlines` | 同上 traceStreamlines（Jobard–Lefer，0.55·sep 停线） | #6/#9 |
| `cellSites` | 同上 cellSites（沿主线切段、段中点向两侧量半格） | #6 |
| `parcelsOf` | `src/settlement/wards.ts` subdivide + Vanegas 2012 宗地 | #9 |
| `urbanWallLoop` `simplifyLoop` `tidyLoop` `offsetLoop` `densifyWall` `wallGates` `wallTowers` | `src/settlement/walls.ts`：`wallFromLoop`（进出水断成 solid / 干道交点设门 / 断口两端塔 + 角塔 + 沿墙补塔）+ `insetLoop`/`simplifyLoop`/`cleanLoop`/`bastioned` | #6 |
| `wallMoat` `moatToWater` | 同上 `moatOf`：外侧等距偏移、临水段不挖、两头 `toWater` 挖进水里、门外架桥 | #6 |
| `buildCountry` / `furlongAngle` | `src/settlement/outer.ts` farm / wild / vegetation | #6 |
| `FIELD_COLOR` / `PAL` | OSM Carto 的 landuse 配色与道路描边习惯 | #10 |

**没抄的部分（有明确上游先例）**：瓮城 `barbican`（方形/半圆外堡，外门错位内门）、棱堡 `bastioned`、
城门外接路 `routeGate`/`connectGates`、尽端巷/胡同（`blindAlleys`）、四文化形态（`culture.ts`）、人口连续生长（`history.ts`）。
要做就照上游做，写进 `refs/SOURCES.md` 再动手。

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

1. **城郊过渡带**：城区直接贴农田，缺半城市化的细碎地块。
2. **语义可配置**：`NAME_A/NAME_B` 与 POI 词表现硬编码前现代，应按「世界观/时代 → 词表」抽配置。
3. **水系地理形态**：湖是圆斑、支流是平滑线，缺汊道/湿地/江心洲。
4. label 避让（线宽表已有：`ROAD`；仍缺 OSM Carto 那套 label 碰撞/优先级）。
5. 四条硬指标脚本（四岔口率 / 街区四边率 / 宗地沿街率 / 主街连续度）—— 把"我觉得像"变成"能算"。
   （城郭已经有了五个闸门，这四条是街区/宗地层面的同类脚本，`probe_city_proto.mjs` 可以照抄结构。）

## 10. 不许做的事

- 不许把 `Math.random()` 混进来；不许手动改 `build/` 里的截图当"证据"。
- 不许把拼装用的中间片段（`build/new-*.js` 那种）留在仓库里——直接改进 HTML。
- 不许改 `refs/`（那是抄源台账与参考图，本地证据，gitignore 的）。
- 不许在没有上游出处的情况下"自己发明"几何算法 —— 先查 `refs/SOURCES.md`，没登记就先登记。
- 有城郭时**不许把城区底改回 `urbanAt` 渐变**（会重新出现软边灰斑）。
- 不许跳过「语法校验 + 截图自检」就报完成；也不许**只看截图**就报"城郭好了"——
  墙架在水上、壕断头悬在草地上，1× 根本看不出来，必须过探针那五个闸门。
