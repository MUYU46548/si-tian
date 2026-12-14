# 交接：城市地图原型（`prototype/map-bing-style.html`）

> 写给下一个接手的人/AI。读完这份就该能改、能验、不踩已知坑。
> 落盘日期 2026-12-14，对应提交 `5814c29`，文件 1296 行。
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
- 改完必做两件事：`node -e "new Function(script)"` 语法校验 + 截一张图**自己看**（别信"应该没问题"）。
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
       └─ buildLabels(cells)                    → 城名/坊/POI/水名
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
| 标注 | `NAME_A/NAME_B` `nameAt` `labelAnchors` `buildLabels` `drawLabels` | 地名生成 + 从真实街区取锚点 |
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
| 生成 / 烘焙 / 帧 | **~230ms / ~170ms / 0ms** |

这些数字在状态栏直接打出来。**帧耗时涨到几十 ms 就是烘焙失效了**（有人把地物画回了 `render()`）。

## 6. 六个坑（都踩过，别再踩）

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

## 7. 抄源映射（改算法前先看这里，别自己发明）

| 本文件 | 上游（`E:/CODE/CangKu/Temp/cartographer-src`，MIT） | 台账 |
|---|---|---|
| `buildField` / `fieldDir` | `src/settlement/tensor.ts` buildField（倍角场 + 模糊 + 双线性） | SOURCES #6/#9 |
| `traceStreamlines` | 同上 traceStreamlines（Jobard–Lefer，0.55·sep 停线） | #6/#9 |
| `cellSites` | 同上 cellSites（沿主线切段、段中点向两侧量半格） | #6 |
| `parcelsOf` | `src/settlement/wards.ts` subdivide + Vanegas 2012 宗地 | #9 |
| `buildCountry` / `furlongAngle` | `src/settlement/outer.ts` farm / wild / vegetation | #6 |
| `FIELD_COLOR` / `PAL` | OSM Carto 的 landuse 配色与道路描边习惯 | #10 |

**没抄的部分（有明确上游先例）**：尽端巷/胡同（`blindAlleys`）、四文化形态（`culture.ts`）、人口连续生长（`history.ts`）。要做就照上游做，写进 `refs/SOURCES.md` 再动手。

## 8. 与产品的关系（别做错方向）

- 产品里 `src/renderer/src/utils/cityPlan.js` 已移植**场 + 流线**，但**没有站点/街区/宗地**；引用它的是两个离线脚本（`gen-city-map.mjs` 出静态 SVG、`gen-street-field.mjs`）和单测 `test_city_plan.js`，**没有任何 UI 组件用**。改它要顺手把这单测跑绿。
- 本原型是完整一套（场→流线→站点→街区→宗地→郊野）。
- 按路线 A，**生成器阶段**才做接线：把 `cellSites`/`parcelsOf`/`buildCountry` 迁进 `cityPlan.js`，并把坐标从 px 换成米（产品里 CELL=16m、STEP=5m）。
- **不要**在原型里改产品语义、也不要在产品里发明算法。

## 9. 没做完的（按价值排）

1. **城郭**：城墙 / 城门 / 护城河 —— 古代城市最强识别物，缺它不像"一座城"。
2. **语义可配置**：`NAME_A/NAME_B` 与 POI 词表现硬编码前现代，应按「世界观/时代 → 词表」抽配置。
3. **城郊过渡带**：城区直接贴农田，缺半城市化的细碎地块。
4. **水系地理形态**：湖是圆斑、支流是平滑线，缺汊道/湿地/江心洲。
5. 道路等级线宽表 + label 避让（OSM Carto 规范，现在是手调）。
6. 四条硬指标脚本（四岔口率 / 街区四边率 / 宗地沿街率 / 主街连续度）—— 把"我觉得像"变成"能算"。

## 10. 不许做的事

- 不许把 `Math.random()` 混进来；不许手动改 `build/` 里的截图当"证据"。
- 不许把拼装用的中间片段（`build/new-*.js` 那种）留在仓库里——直接改进 HTML。
- 不许改 `refs/`（那是抄源台账与参考图，本地证据，gitignore 的）。
- 不许在没有上游出处的情况下"自己发明"几何算法 —— 先查 `refs/SOURCES.md`，没登记就先登记。
- 不许跳过「语法校验 + 截图自检」就报完成。
