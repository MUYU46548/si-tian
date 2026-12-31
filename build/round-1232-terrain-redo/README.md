# 历史剧本救活 · 地形重做原型（2026-12-31）

> 状态：路线已由问卷 `1231-sitian-terrain-route` 拍板 —— **R1=B**（EU4 路线：高清高度 + 地形类别材质 + 法线光照，先 2D）、**R2=A**（数据层 + 材质/法线/3D 网格都放开）。
> 克制版（偏动漫感、颜色方案）已获用户 2026-12-31 20:12 确认；口号：“只要看起来有点山脉和盆地的样子”。
> 本目录是**原型/样图/试验数据**，不改产品源码；大的 `.sitian` 样例不入库（可重生成，见下）。

## 文件

- `sample_terrain_eu4.mjs` —— **主样机**（EU4 路线 2D）
  - 环境变量：`TERRAIN_PROJECT`（.sitian 路径，默认 `build/eu4-scale/bench-p3000-g512.sitian`）、`TERRAIN_TAG`（输出前缀，默认 `eu4`）、`TERRAIN_MODE`（默认克制版；`vivid` = 夸张版）、`TERRAIN_SMOOTH`（默认 1）、`TERRAIN_COAST`（`vector`/`height`，默认 bench=height、其它=vector）。
  - 输出：`<tag>-before-fit.png`（现 height 档口径复刻：HYPSO 7 档 + 6 单位等高线 + 海水收敛）、`<tag>-after-fit.png`（候选）、`<tag>-landmask-fit.png`、`metrics-<tag>.json`。
- `sample_terrain.mjs` —— 早期两版样机（v1 沙盘/沙泥、v2 塑料捏捏；已弃方向，留对比）。
- `measure_hf.py` —— 陆地高频能量（与 `build/look-eu4-probe/compare_ref.py` 同一 PIL 公式；只算陆地；用法 `python measure_hf.py <图.png> [掩膜.png]`）。
- PNG：`scene-*`（验收夹具 `scene-cells.sitian` 2000×1250，绑 biome 的克制度版）、`sample72*`（72 省 400×250 / 800×500，同上）、**`scene2-*` / `sample72c-*`（2026-12-31 20:36 起：地形层不绑气候——底色只用 HYPSO 海拔分层设色 + 轻晕渲，无雪/冰/冻原/海滩）**、`eu4-*`（bench p3000 失败对照）、`after-fit/before-fit/after-fit-v1-sandbox`（早期示例世界 196×122）、`crop-*`/`ref-eu4-land-crop.png`。
- `metrics-*.json`、`*-baseline.json`。
- `.sitian` 试验数据（`sample-72-hires.sitian` / `sample-72-hires2.sitian` / `test-200.sitian`）**不在库里**，按下面命令重生成。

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

# 渲染 72 省克制版（800×500 数据）
TERRAIN_PROJECT=build/round-1232-terrain-redo/sample-72-hires2.sitian TERRAIN_TAG=sample72b \
  node --max-old-space-size=4096 build/round-1232-terrain-redo/sample_terrain_eu4.mjs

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
| `scene-cells.sitian`（2000×1250，biome 16 类） | 3.24 | 2.13（绑 biome）/ **1.81（不绑气候 scene2）** | 6.86 |
| `sample-72-hires2.sitian`（800×500，72 省） | 3.17 | 0.96（绑 biome）/ **0.69（不绑气候 sample72c）** | — |
| `sample-72-hires.sitian`（400×250，太粗） | — | 0.63 | — |
| `sample/示例世界.sitian`（196×122） | 2.18 | — | — |
| bench p3000 512×302（196×122 最近邻 + 均匀合成地形点） | — | 失败对照（条纹/噪点） | — |

- **克制版**（偏动漫感，用户确认）：法线 `K=0.40/p80`；光照 `1+0.26(lam1−0.629)+0.08(lam2−0.501)` 夹 0.84–1.14；谷地 AO ±0.035；**地形层底色只用 `HYPSO_LAND` 海拔分层设色（不绑气候/biome；20:36 用户“地形图不该直接绑气候吧？”）**、封顶 208/封底 96；无雪；岩石仅高海拔/陡坡少量（海拔/坡度限定）；纹理粗糙度常数；微纹理约夸张版 1/4。`TERRAIN_MODE=vivid` 才会混 biome（夸张版）。
- **夸张版**：`TERRAIN_MODE=vivid`（存档 `scene-after-fit-v1-eu4.png` / `metrics-scene-v1-eu4.json`），用户判“夸张/绒布玩具”。
- **extraRings 修复**（用户 20:25 报“山被挖掉留下水洞”）：`terrain` 的省除主环 `points` 还有 `extraRings`（飞地）；只画主环 → 陆地高度点 6.3% 没被省覆盖；算上 `extraRings` → 0.96%。**任何按省多边形做陆地/海岸掩膜的地方都必须带 `extraRings`。**

## 已知问题 / 下一步

1. ~~用户 20:36：“边缘的雪地有点怪（地形图不该直接绑气候吧？）”—— 克制度版底色里混了 `biome`（glacier/tundra/beach 这类气候派生材质）→ 地图边缘出现纯气候雪地/白沙。~~ **已改（`scene2` / `sample72c`）**：地形层底色只用 `HYPSO_LAND` 海拔分层设色，不绑 biome/climate；高海拔/陡坡只做浅岩褐；无雪。用户 20:45 确认“方向对”；下一轮按“画图毛病”（自然度）继续改美术规则。
2. 数据层定档：小图 600×375/800×500 的体积/细节权衡（800×500 38MB 偏大）；3000 省高分辨率大地图未生成。
3. 产品接线：新材质/法线纯模块（克制 preset）→ `ScenarioMap.vue` 地形档；相关单测 + 性能闸（sample/p3000 不劣于 v20261229a）；4096 烘太重则 `spec_propose` 升 WebGL2/worker；不碰 PlanetMap、专题 9 档、人文两档、城市、星系。
4. 矩阵（小图 + 3000 省；适屏/110/314%；有主/无主/多时代 + 选中/播放/切片点）→ 政治档淡明暗 → 收口 → 真实项目 → 打包。

## 依据

- `refs/SOURCES.md` #1 / §三（EU4 heightmap 5632×2048 + terrain 类别贴图 + world_normal 法线光照；https://eu4.paradoxwikis.com/Map_modding）
- `refs/MANIFEST.md` §九（EU4 地形“连片坡向明暗，不是斑点噪声”，同国色块内亮度 MAD 15.75~28.27）/ §十（平原 MAD/中位 0.045）
- Planet Forge 手册（`build/round-1223-planetforge/manual-text.txt` 1019-1030 / 1459-1489：分层设色 + 群系淡彩 + 晕渲 + 地貌符号）
- 卡：`1231-地形路线改判沙盘塑料之后按别人-fcd37028`（进行中）、`1231-历史剧本救活-p1渲染选型---a56eeb1a`；问卷 `1231-sitian-terrain-route`
