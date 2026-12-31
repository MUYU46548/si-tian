# 历史剧本救活 · 地形重做原型（2026-12-31）

> 状态：路线已由问卷 `1231-sitian-terrain-route` 拍板 —— **R1=B**（EU4 路线：高清高度 + 地形类别材质 + 法线光照，先 2D）、**R2=A**（数据层 + 材质/法线/3D 网格都放开）。
> 克制版（偏动漫感、颜色方案）已获用户 2026-12-31 20:12 确认；口号：“只要看起来有点山脉和盆地的样子”。
> 本目录是**原型/样图/试验数据**；本轮另外动了**产品数据层**（`provinceGen/terrain.js`、`genDefaults.js`、`scenario.js`、`scenarioEditing.js`，见文末“数据层改动”）。大的 `.sitian` 样例不入库（可重生成，见下）。

## 文件

- `sample_terrain_eu4.mjs` —— **主样机**（EU4 路线 2D）
  - 环境变量：`TERRAIN_PROJECT`（.sitian 路径，默认 `build/eu4-scale/bench-p3000-g512.sitian`）、`TERRAIN_TAG`（输出前缀，默认 `eu4`）、`TERRAIN_MODE`（默认克制版；`vivid` = 夸张版）、`TERRAIN_SMOOTH`（默认 1）、`TERRAIN_COAST`（`vector`/`height`，默认 bench=height、其它=vector）。
  - 输出：`<tag>-before-fit.png`（现 height 档口径复刻：HYPSO 7 档 + 6 单位等高线 + 海水收敛）、`<tag>-after-fit.png`（候选）、`<tag>-landmask-fit.png`、`metrics-<tag>.json`。
- `sample_terrain.mjs` —— 早期两版样机（v1 沙盘/沙泥、v2 塑料捏捏；已弃方向，留对比）。
- `measure_hf.py` —— 陆地高频能量（与 `build/look-eu4-probe/compare_ref.py` 同一 PIL 公式；只算陆地；用法 `python measure_hf.py <图.png> [掩膜.png]`）。
- PNG：`scene-*`（验收夹具 `scene-cells.sitian` 2000×1250，绑 biome 的克制度版）、`sample72*`（72 省 400×250 / 800×500，同上）、`scene2-*` / `sample72c-*`（20:36：地形层不绑气候——底色只用 HYPSO 海拔分层设色）、`scene3-*` / `sample72d-*`（20:57 画图打磨：连续软过渡色带 + 多尺度明暗（大坡面主光 ±0.27 / 细沟 ±0.09）+ 曲率谷绿/脊浅岩 + 平海去光晕 + 湖用平色）、`scene4-*` / `sample72e-*`（21:10：高海拔压缩 `tC=t/(1+0.30t)` + 高海拔明暗衰减 `1−0.30t` + 低地宽缓丘陵 fbm）、`scene5-*` / `sample72f-*`（21:23：高峰软化 + 湖平色 `LAKE_COL=[82,118,140]`）、**`sample72g/h/i-*`（21:4x 数据层新数据：平滑封顶 + 负海拔盆地；g=hires4（旧 100 仍在）、h=hires5（153 格小盆）、i=hires6（911 格大盆））与 `map3000*`（3000 省大地图，i->map3000b）**、`eu4-*`（bench p3000 失败对照）、`after-fit/before-fit/after-fit-v1-sandbox`（早期示例世界 196×122）、`crop-*`/`ref-eu4-land-crop.png`。
- `metrics-*.json`、`*-baseline.json`。
- `.sitian` 试验数据（`sample-72-hires*.sitian` / `map-3000*.sitian` / `test-200.sitian`）**不在库里**，按下面命令重生成。

## 重生成命令

```bash
# 72 省高分辨率 @spacing 4（400×250，约 10.6MB / 4.4s）
node scripts/tests/tools/make_cells_accept_scene.mjs --provinces 72 --polities 12 \
  --w 1600 --h 1000 --spacing 4 --seed 7 \
  --out build/round-1232-terrain-redo/sample-72-hires.sitian

# 72 省高分辨率 @spacing 2（800×500，约 38.1MB / 36s）
node scripts/tests/tools/make_cells_accept_scene.mjs --provinces 72 --polities 12 \
  --w 1600 --h 1000 --spacing 2 --seed 7 \
  --out build/round-1232-terrain-redo/sample-72-hires2.sitian

# 72 省高分 + 新数据层（平滑封顶 + 负海拔盆地 depth=8；800×500，40.9MB / 47s）
node scripts/tests/tools/make_cells_accept_scene.mjs --provinces 72 --polities 12 \
  --w 1600 --h 1000 --spacing 2 --seed 7 --inland-basin-depth 8 \
  --out build/round-1232-terrain-redo/sample-72-hires6.sitian

# 3000 省大地图（1200×750 = 900k 格；3569 省 / 137.2MB / 182s）
node scripts/tests/tools/make_cells_accept_scene.mjs --provinces 3000 --polities 300 \
  --w 48000 --h 30000 --spacing 40 --seed 7 --inland-basin-depth 8 \
  --out build/round-1232-terrain-redo/map-3000b.sitian

# 渲染 72 省克制版（800×500 数据）
TERRAIN_PROJECT=build/round-1232-terrain-redo/sample-72-hires2.sitian TERRAIN_TAG=sample72b \
  node --max-old-space-size=4096 build/round-1232-terrain-redo/sample_terrain_eu4.mjs

# 渲染新数据层（小图 / 3000 省图）
TERRAIN_PROJECT=build/round-1232-terrain-redo/sample-72-hires6.sitian TERRAIN_TAG=sample72i \
  node --max-old-space-size=4096 build/round-1232-terrain-redo/sample_terrain_eu4.mjs
TERRAIN_PROJECT=build/round-1232-terrain-redo/map-3000b.sitian TERRAIN_TAG=map3000b \
  node --max-old-space-size=8192 build/round-1232-terrain-redo/sample_terrain_eu4.mjs

# 渲染 scene-cells 克制版（2000×1250 数据）
TERRAIN_PROJECT=build/accept-scene/scene-cells.sitian TERRAIN_TAG=scene \
  node --max-old-space-size=8192 build/round-1232-terrain-redo/sample_terrain_eu4.mjs

# 量陆地高频能量
python build/round-1232-terrain-redo/measure_hf.py \
  build/round-1232-terrain-redo/scene-after-fit.png build/round-1232-terrain-redo/scene-landmask-fit.png
```

（bash 环境；PowerShell 用 `$env:TERRAIN_PROJECT='...'` 再 `node ...`，跑完 `Remove-Item Env:...`。）

## 关键读数（2026-12-31）

| 数据 / 口径 | 改前 HF | 克制版 HF | 夸张版 HF |
|---|---|---|---|
| `scene-cells.sitian`（2000×1250，biome 16 类） | 3.24 | 2.13（绑 biome）/ 1.81（scene2）/ 2.03（scene3）/ 3.99（scene4）/ **3.95（高峰软化+湖色 scene5）** | 6.86 |
| `sample-72-hires2.sitian`（800×500，72 省） | 3.17 | 0.96（绑 biome）/ 0.69（sample72c）/ 0.84（sample72d）/ 0.88（sample72e）/ **0.92（sample72f）** | — |
| `sample-72-hires.sitian`（400×250，太粗） | — | 0.63 | — |
| `sample-72-hires6.sitian`（800×500，新数据层：封顶 99.5 + 负海拔盆地 911 格） | 3.16 | **0.96（sample72i）** | — |
| `map-3000b.sitian`（1200×750，3000 省，新数据层：盆地 2120 格） | 3.19 | **3.65（map3000b）** | — |
| `sample/示例世界.sitian`（196×122） | 2.18 | — | — |
| bench p3000 512×302（196×122 最近邻 + 均匀合成地形点） | — | 失败对照（条纹/噪点） | — |

- **克制版**（偏动漫感，用户确认）：法线 `K=0.40/p80`；光照 `1+0.26(lam1−0.629)+0.08(lam2−0.501)` 夹 0.84–1.14；谷地 AO ±0.035；**地形层底色只用 `HYPSO_LAND` 海拔分层设色（不绑气候/biome；20:36 用户“地形图不该直接绑气候吧？”）**、封顶 208/封底 96；无雪；岩石仅高海拔/陡坡少量（海拔/坡度限定）；纹理粗糙度常数；微纹理约夸张版 1/4。`TERRAIN_MODE=vivid` 才会混 biome（夸张版）。
- **画图打磨（20:57，用户 20:45：“图本身画得挺丑…是画图的毛病”）**：① 明暗改多尺度——大坡面（h 再高斯 3 遍）做主光 `±0.27`，细沟只留 `±0.09`；② 底色硬分带改 `sampleRamp` 连续软过渡（色相仍是 HYPSO）；③ 非气候地貌色：曲率正→谷底偏绿、曲率负→脊线偏浅岩（只从 h 算）；④ 岩石按坡度（陡坡→浅岩褐 [160,152,140]）+ 高海拔少量；⑤ 海面改 `restrainedSeaColor`（很窄近岸色 → 平海 `#24455f`，去掉宽亮光晕）；⑥ 湖/内陆水用平海色（不再浅蓝光晕）。`scene3` HF 2.03 / `sample72d` HF 0.84。
- **画图打磨二（21:10，用户：“高的山太高，有种刻意的高。平原太平，看不见丘陵。另外好像目前还没发现负数海拔的盆地”）**：① `tC = t/(1+0.30t)` 压缩高海拔（上限 1→0.77，色带不走到深褐）+ 高海拔明暗衰减 `1−0.30t` + 岩石阈值改 `tC>0.66`；② 低地（t<0.1→0.45）叠宽缓丘陵 `fbm(wx/32,wy/32,211,3)+0.45*fbm(wx/13,wy/13,223,2)` × 1.9 高度单位，只进大坡面高度场（改变明暗，不改颜色、不绑气候）；③ **负数海拔盆地：数据层空缺**——`buildTerrain` 的陆地高程 `h = seaLevel + t^curve*80（t≥0）`，海面是 20，陆地永远 ≥20；要要低于海平面的内陆盆地需生成器新增“内流洼地”参数（保留 land 掩膜，h 允许 <seaLevel），渲染端再加“低于海平面”色带（盐滩/浅洼），留数据层下一轮。
- **画图打磨三（21:23，用户：“左上角那个三角形山还是忍俊不禁…别再给我搞出一堆里海，湖泊就是湖泊，甚至没让你区分时令湖”）**：① 高峰软化：`hSmPeak = 8遍高斯`，t>0.45→0.8 混入大坡面高度场（三角山源头见下：不是画法）；② 湖泊：按 `hm.lakes` 格集双线性求值 → 平涂 `LAKE_COL=[82,118,140]`，不按海面/咸淡/季节分类、不加浅滩光晕；③ **三角山诊断**：scene-cells 最高峰 h=96–100 连成一大片（生成器高度硬截 100 的平顶高原），形状呈三角；渲染削顶只能减轻，根治在生成器（不要硬截 100 / 峰顶平滑）；④ **里海诊断**：scene-cells 中央大片水是 **terrain 的 `kind:'sea'` 内陆海区**（云溟 / 云近汐），不是 `hm.lakes`；`hm.lakes` 另有 6 湖（最大 1776×912 世界单位）。数据层计划：矩阵新图不再造内陆海区（里海），湖泊限制大小/数量，湖=平色湖、不做时令湖分类。
- **夸张版**：`TERRAIN_MODE=vivid`（存档 `scene-after-fit-v1-eu4.png` / `metrics-scene-v1-eu4.json`），用户判“夸张/绒布玩具”。
- **extraRings 修复**（用户 20:25 报“山被挖掉留下水洞”）：`terrain` 的省除主环 `points` 还有 `extraRings`（飞地）；只画主环 → 陆地高度点 6.3% 没被省覆盖；算上 `extraRings` → 0.96%。**任何按省多边形做陆地/海岸掩膜的地方都必须带 `extraRings`。**

## 数据层改动（2026-12-31 21:30–21:55）

- **高度平滑封顶**（`provinceGen/terrain.js#softHeightCeiling`）：旧 `clamp(hh,20,100)` 把 hh>100 的格硬切成 100 的平顶高原 → 三角山（旧 scene-cells 实测 4053 格 = 100）。改成 `92..本图最高点` 线性压到 `92..99.5`；耦合侵蚀层内部 `maxEAllowed=100−SEA_LEVEL` 会重新抬回 100（实测 sample-72-hires4 仍有 306 格），所以在耦合侵蚀后再压一次。新图 `max h = 99.50`、`==100` 的格 = 0。
- **负海拔内流盆地**（新参数 `inlandBasinDepth`，0..12，默认 0 = 关、旧输出不变；`GEN_PARAM_META` 海洋组有控件、`scenarioEditing` 透传、CLI `--inland-basin-depth`）：
  - 只在**远离海岸的内陆低地**挑一处（海岸 BFS 距离 ≥ 最大 60%）造碗形洼地：盆底 `20−depth`，边缘回海面；`r = 0.03×min(cellsX,cellsY)`（800×500→15 格 / 1200×750→22 格）。
  - 只改“真实地形”`h`；`land` 掩膜保持陆地、`lake` 不动、`filled/flowTo/river/slope` 逐格不变（有单测）。
  - `scenario.js`：派生（气候/群系/文化/人口）时把盆底高度临时夹回 `seaLevel+1`（否则 `h<20` 会被当成海洋 → biome=ocean）；落盘 `heightmap.h` 仍保留负海拔；新增 `heightmap.depression` 掩膜（只在开参数时出现）。
  - 实测：`sample-72-hires6` 盆地 911 格、`map-3000b` 2120 格，盆底 12；`biome` 不是 ocean。
- **里海 / 湖泊**：`genDefaults.fillInlandSeas = 1`（2026-12-31 早先改）已经保证新图不造 `seaKind='inland'` 海区：`sample-72-hires6` / `map-3000b` 实测 `seaZones inland = 0`；湖泊只来自 `hm.lakes`（8 / 11 个，最大 341 / 717 格），渲染端平色湖、不区分咸淡/时令（`saline` 字段仍在数据里，但只给专题用）。
- **样机**：`cellLand` 格级陆地掩膜（vector 模式按陆地多边形栅格化、含 `extraRings`；height 模式用 `h≥20` + `depression`）；陆侧高度不再 `max(h,20)`（旧写法会抹平盆底）。低于海平面的陆格用浅灰沙色带（`[216,211,182]→[198,198,170]`，从海面起 1.2 高度单位平滑过渡），只在 `h` 与海面差上着色，不绑气候。
- **单测**：新增 `scripts/tests/unit/test_inland_basins.js`（b1 封顶、b2 不动水文、b3 盆地/depth=0、b4 盆底 biome≠ocean、b5 确定性）；`test_coupled_erosion` c1 的 h 锚点随有意改动更新（103470749 → 3310692069）；已跑 15 个 terrain 相关单测全绿。
- **留待产品接线**：旧 `heightmapRaster.js` 的 height 档仍以 `h<20` 判海（有盆地的世界在旧 height 档会把盆底画成海色）；新地形模块用陆地多边形掩膜不受影响。若用户在旧档也要看到盆地，需后续把 `depression` 通道接进 `heightmapRaster`。

## 已知问题 / 下一步

1. ~~20:36 边缘雪地（绑气候）~~ → 已改（`scene2`/`sample72c`）；20:45 用户：“方向对，图本身画得挺丑，不够自然不像真实地形…是画图的毛病。非气候的地表变化真的能实现？会不会太难了？” → 已答：能从 h(+河流) 算坡度/坡向/曲率/汇流（非气候），不难；20:57 已出画图打磨版 `scene3`/`sample72d`（多尺度明暗 + 连续色带 + 曲率谷/脊 + 平海去光晕），待用户看。
2. ~~数据层定档~~：小图 800×500（40.9MB/47s）、3000 省图 1200×750（137.2MB/182s，3569 省）已生成；`scene-cells` 验收夹具仍是旧数据（4053 格=100、有 inland 海区），如需矩阵用旧夹具要重生成/换用新图（待用户拍板）。
3. 产品接线：新材质/法线纯模块（克制 preset）→ `ScenarioMap.vue` 地形档；相关单测 + 性能闸（sample/p3000 不劣于 v20261229a）；4096 烘太重则 `spec_propose` 升 WebGL2/worker；不碰 PlanetMap、专题 9 档、人文两档、城市、星系。
4. 矩阵（小图 + 3000 省；适屏/110/314%；有主/无主/多时代 + 选中/播放/切片点）→ 政治档淡明暗 → 收口 → 真实项目 → 打包。

## 依据

- `refs/SOURCES.md` #1 / §三（EU4 heightmap 5632×2048 + terrain 类别贴图 + world_normal 法线光照；https://eu4.paradoxwikis.com/Map_modding）
- `refs/MANIFEST.md` §九（EU4 地形“连片坡向明暗，不是斑点噪声”，同国色块内亮度 MAD 15.75~28.27）/ §十（平原 MAD/中位 0.045）
- Planet Forge 手册（`build/round-1223-planetforge/manual-text.txt` 1019-1030 / 1459-1489：分层设色 + 群系淡彩 + 晕渲 + 地貌符号）
- 卡：`1231-地形路线改判沙盘塑料之后按别人-fcd37028`（进行中）、`1231-历史剧本救活-p1渲染选型---a56eeb1a`；问卷 `1231-sitian-terrain-route`
