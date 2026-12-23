# Third-Party Notices（第三方组件与版权声明）

> 本文件是仓库根的**总清单**；随应用分发的版本是 `src/renderer/public/THIRD_PARTY_NOTICES.txt`
> （打包后在 `dist/THIRD_PARTY_NOTICES.txt`）。逐包完整清单（487 个包，含版权行与许可证全文）
> 由 `scripts/audit-third-party.mjs` 生成到 `src/renderer/public/THIRD_PARTY_LICENSES.txt`；
> 改依赖/字体/移植代码时必须重新生成并同步本文件与 [`版权与许可证.md`](版权与许可证.md)。

## 1. Azgaar Fantasy Map Generator（FMG）— MIT

司天的 **FMG 高度图模板管线**是从 Azgaar 的 MIT 代码移植/重抄的，不是“只看思路”：

| 本仓文件 | 上游来源（Azgaar/Fantasy-Map-Generator @ `67d555b8`） | 性质 |
|---|---|---|
| `src/renderer/src/utils/fmg/generator.js` | `src/model/physical/heightmap-generator.ts` | 逐工具移植；显式 rng、去 DOM 图片模板/logger |
| `src/renderer/src/utils/fmg/templates.js` | `src/data/heightmap-templates.ts` | 14 个模板字符串逐字节原样 |
| `src/renderer/src/utils/fmg/lattice.js` | `src/core/graph/lattice.ts`（square 分支） | 逐行移植 |
| `src/renderer/src/utils/fmg/rivers.js` | FMG 的排水/汇流/河宽口径（`drainWater` / `defineRivers` / `riverWidth`） | 按上游语义重抄 |

```
Copyright 2017-2024 Max Haniyeu (Azgaar)
Licensed under the MIT License.
Source: https://github.com/Azgaar/Fantasy-Map-Generator (commit 67d555b8)
Modifications: explicit RNG instead of global Math.random; DOM/image templates and logger
dropped; square 8-neighbour lattice instead of upstream Voronoi (see each file header).
```

MIT License（全文见第 6 节）；版权声明必须保留。上游的 world/state/province **数据**不进入本仓库。

## 2. Noto Serif SC（OFL-1.1）

- 文件：`src/renderer/src/assets/fonts/NotoSerifSC-VF.ttf`（随包，24MB）
- 版权：`Copyright 2012 Google Inc. All Rights Reserved.`
- 许可：SIL Open Font License 1.1；全文见 `src/renderer/src/assets/fonts/OFL.txt`，
  打包后另在 `fonts/OFL.txt`。
- 未修改原字，保留字体名；不单独售卖字体。

## 3. 运行时依赖

| 组件 | 许可 | 版权 |
|---|---|---|
| Vue 3 | MIT | Copyright (c) 2018-present, Yuxi (Evan) You |
| Pinia | MIT | Copyright (c) 2019-present, Eduardo San Martin Morote |
| chokidar | MIT | Copyright (c) 2012-2023, Paul Miller |
| gray-matter | MIT | Copyright (c) 2014-2023, Jon Schlinkert |
| marked | MIT | Copyright (c) 2018+, MarkedJS / Christopher Jeffrey |
| electron-updater | MIT | Copyright (c) 2015-2026, Samuel Attard / electron-builder |
| electron-log | MIT | Copyright (c) 2016-present, Samuel Attard |
| polygon-clipping | MIT | Copyright (c) 2018 Mike Fogel |
| three.js | MIT | Copyright (c) 2010-2023 three.js authors |
| delaunator | ISC | Copyright (c) 2016, Mapbox |
| perfect-freehand | MIT | Copyright (c) 2021 Steve Ruiz |
| reka-ui | MIT | Copyright (c) 2023-present, Radix Vue / Reka UI Contributors |
| clsx | MIT | Copyright (c) Luke Edwards |
| tailwind-merge | MIT | Copyright (c) 2021-present, Dany Castillo |
| class-variance-authority | Apache-2.0 | Copyright (c) 2022 Joe Bell（全文 `src/renderer/public/licenses/class-variance-authority-LICENSE.txt`） |

## 4. 设计参考（未复制代码）

- [pdx-map-editor](https://github.com/Nianjiujiang/pdx-map-editor)（MIT）：涂色交互与差量撤销的设计参考；
  未复制代码，P 社数据不进入本仓库。
- [OC-Editor](https://github.com/nekibud/OC-editor)（MIT，Copyright (c) Pokanshuu / nekibud）：
  `src/features/map/generator/{climate,biomes}.ts` 是 `utils/heightMath.js` 末尾「二维气候模型」一节
  （盛行风带 / 水汽平流 / 地形雨 / Whittaker 群系）的**结构参考**；按项目口径 S2=C
  「结构照抄、代码自写」，未逐行复制上游代码，上游数据不进入本仓库。
- EU4/Paradox 截图只作**观感参考**，不随包分发（`refs/src` 在 `.gitignore` 中）。

## 5. 数据与素材

- 示例项目 `sample/示例世界.sitian` 为程序自造，不含第三方世界数据。
- 用户导入的 `.map` / 参考图片由用户自行确保授权。

## 6. MIT License（全文）

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## 7. ISC License（delaunator）

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.

## 8. Cartographer（城市地图原型移植）— MIT

`prototype/map-bing-style.html`（城市地图观感原型，见 `docs/plan/MAP_VIEW_ROUTE_20261214.md`）的聚落生成算法大量移植自
[Jannchie/cartographer](https://github.com/Jannchie/cartographer)（MIT）：

| 原型（`prototype/map-bing-style.html`） | 上游（cartographer-src） | 性质 |
|---|---|---|
| `buildField` / `fieldDir` / `traceStreamlines` / `cellSites` / `joinEnds` | `src/settlement/tensor.ts`（buildField / traceStreamlines / cellSites） | 语义移植（TS→JS、坐标/步长换原型口径） |
| `buildWall` / `wallMoat` / `wallTowers` / `makeBarbican` / `drawBastion` | `src/settlement/walls.ts`（wallFromLoop / moatOf / barbican / bastioned） | 语义移植 |
| `buildCountry` / `furlongAngle` | `src/settlement/outer.ts`（farm / wild / vegetation） | 语义移植 |
| `parcelsOf` | `src/settlement/wards.ts` subdivide | 语义移植（Vanegas 2012 思路） |
| `buildLandmarks` / `drawYamen` / `drawTemple` / `drawMarket` / `drawTower` | `src/settlement/landmarkWards.ts`、`compose/chinese.ts`、`zoning.ts` | 语义移植 |
| `drawRoofRidges` / `drawCurbs` / 行道树 | `src/render/settlementMap.ts`（roofLines / pal.curb / treeLayers）、`generate.ts avenueTrees` | 语义移植 |
| `src/renderer/src/utils/provinceGen/plates.js`（2026-12-23） | `src/gen/terrain.ts` 板块段（buildTerrain：扭曲 Voronoi 板块 / 汇聚造山 / 离散裂谷 / 洋中脊 / 陆洋板块偏置 / 最佳候选采样 + Fisher–Yates） | 语义移植（TS→JS；适配司天 cells 0..100 标尺；噪声改用本仓 `provinceGen/noise.js` 的值噪声 fBm） |
| `src/renderer/src/utils/provinceGen/coupledErosion.js`（2026-12-23） | `src/gen/erosion.ts#streamPowerErosion`（填洼 → 最陡下降受水点 → 拓扑序汇水面积 → 隐式解 dh/dt = U − K·A^m·S → 坡面扩散） | 语义移植（TS→JS；在司天 cells 的 Voronoi 邻居图上自写，不是规则栅格；面积/距离按 `REF_SPACING` 归一化并适配 0..100 高度标尺） |
| `src/renderer/src/utils/provinceGen/settlements.js`（2026-12-23） | `src/gen/world.ts#makeLabels` 城市段（宜居度评分 + 最小间距贪心选点：温度/降水/海拔/纬度/河流/海港/湖岸/坡度） | 语义移植（TS→JS；适配司天 cells 与既有省/势力：每势力先落首都再补城镇；纯 JS 自写） |
| `src/renderer/src/utils/provinceGen/roads.js`（2026-12-23） | `src/gen/roads.ts`（陆路通行代价：坡度/海拔/群系/大河 + 最近几城候选 + MST + 绕路捷径 + 已有路打折；跨陆块港口多源 Dijkstra + 陆块 MST） | 语义移植（TS→JS；在司天 cells 的 Voronoi 邻接图上直接做 A*/Dijkstra，不建规则粗网格；输出 baseMap.routes 既有形状） |

```
Copyright (c) 2026 Jianqi Pan
Licensed under the MIT License.
Source: https://github.com/Jannchie/cartographer
Modifications: TypeScript → single-file HTML/JS prototype (city) and JS cells modules (world plates + coupled uplift/stream-power erosion);
explicit hashed RNG (ihash / mulberry32) instead of upstream rng objects; pixel-space step constants;
added SiTian-specific layers (rectified blocks, street furniture, roof ridges) not present upstream.
```

原型**不进应用安装包**（`package.json` 的 `build.files` 不含 `prototype/`），MIT 全文见第 6 节。

## 9. OFMP（整仓 + 两纯几何模块进产品）— MIT + ODbL + CC BY 4.0

2026-12-19 暮雨拍板「能搬的都搬进来，禁止重复发明（还烂）。注意版权声明」；
2026-12-23 暮雨追加「能复制代码的当然要全部复制啊」：
从 [ofoa/OFMP](https://github.com/ofoa/OFMP) 源码（MIT，Copyright (c) 2026 ofoa）
先整目录照搬三个独立模块，再**整仓复制编辑器核心**（`vendor/ofmp/core/`，去掉 `.git` 的 1330 文件 / 74MB，
逐文件保留上游原样与全部 LICENSE / ATTRIBUTION / SOURCES 文件）。
源证浅克隆在 `build/ofmp-probe/`（不进版本视野）；`vendor/` **不在 `package.json#build.files` 白名单，不进安装包**。

| 本仓目录 | 上游来源 | 文件/体积 | 性质 | 数据许可 |
|---|---|---|---|---|
| `vendor/ofmp/name-generator/` | `src/name_generator/` | 25 文件 / 6.8MB | 整目录照搬（中日 + 6 类拉丁地名生成，多时代词表） | 词库 GeoNames **CC BY 4.0**；TGAZ 历史地名 **CC0-1.0**；中文城区 OSM 补充 **ODbL-1.0**；详见 `vendor/ofmp/name-generator/SOURCES.md` |
| `vendor/ofmp/building/` | `src/building/` | 68 文件 / 35MB | 整目录照搬（8 风格 OSM 街区模板匹配建筑生成：china/japan/europe/north-america + global-commercial/office/industrial/mixed-residential） | 模板数据 © OpenStreetMap contributors，**ODbL-1.0**；详见 `vendor/ofmp/building/ATTRIBUTION.md`；vendored polygon-clipping 0.15.7（MIT+splaytree+robust-predicates+Apache-2.0 TS 辅助），许可全文在 `vendor/ofmp/building/src/vendor/` |
| `vendor/ofmp/style-presets/` | `assets/style-presets/` | 8 文件 / 2.6MB | 整目录照搬（OSM/Gray/Bright/Dark 四套样式） | OSM Carto **CC0-1.0** + Maki + Temaki，各自许可全文在同目录 `*-LICENSE.txt` / `*.md` |
| `vendor/ofmp/core/` | OFMP 仓库整仓（不含 `.git`） | 1330 文件 / 74MB | 2026-12-23 整仓照搬（编辑器核心 `src/editor` 316 文件 / 13MB + `src/smart-roads` / `src/geometry-native` / `src/planet` / `assets` / `docs` 等）；内含第三方依赖的各自许可全文（`src/vendor/*-LICENSE*`、`assets/vendor/*/LICENSE` 等） | 主代码 MIT；其中数据/素材沿用各自原始许可，**不随包分发、不进 `src/renderer/`** |
| `src/renderer/src/utils/ofmp/line-math.js` | `vendor/ofmp/core/src/editor/geometry/line-math.js` | 135 行 | 原样复制进产品（纯几何算法，无数据资产）：`AreaMap` 的道路最近线段/加点命中经 `utils/areaHit.js` 复用其 `nearestOnPoints` | **MIT**（文件头已带 Copyright (c) 2026 ofoa 声明） |
| `src/renderer/src/utils/ofmp/simplify.js` | `vendor/ofmp/core/src/editor/geometry/simplify-kernel.js` | 85 行 | 复制进产品（纯 JS 简化算法）；唯一改动：不引上游 WASM 加速入口，改为返回 null 走原文件的纯 JS 回退（结果一致）；用于「简化道路」按钮 | **MIT**（文件头已带 Copyright (c) 2026 ofoa 与改动说明） |
| `vendor/ofmp/LICENSE` | `LICENSE` | MIT 全文 | 主代码许可 | Copyright (c) 2026 ofoa |

```
MIT License

Copyright (c) 2026 ofoa

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

**必须保留的署名（数据层）**：
- `© OpenStreetMap contributors`（ODbL-1.0，建筑模板 + 中文城区名）：<https://www.openstreetmap.org/copyright>
- GeoNames（CC BY 4.0，地名词库）：<https://www.geonames.org/export/>
- Harvard TGAZ（CC0-1.0，历史地名字符）：<https://gis.harvard.edu/temporal-gazetteer>

**边界**：`vendor/ofmp/` 整仓是源码资产，**产品侧只接线两个纯几何 MIT 模块** `src/renderer/src/utils/ofmp/{line-math.js,simplify.js}`
（算法无数据资产，文件头已带 MIT 署名；`vendor/` 本身不进安装包、不被 `src/renderer/` 直接 import）。
其余核心模块（如 `node-edit.js` / `affine-selection.js` / `area-operations.js`）依赖 OFMP 的 `p.nodes` / `p.features` 形状（含 OSM 语义），
要接线进产品需先做「司天自造形状 → 算法入参」的适配层，符合暮雨红线「产品模块只吃本公司代码写出的数据形状」；
ODbL 模板数据继续只留 `vendor/`，不进 `src/renderer/`。

## 10. 观感参考（未复制代码）

- **OSM Carto**（openstreetmap-carto）：CC0 1.0 公有领域；`FIELD_COLOR` / `ROAD` 的配色与线宽习惯参考，未复制其 CartoCSS 文件。
- **Watabou MFCG**：只作量级水平尺，未复制代码。
- **Magna Urbis**（AGPL-3.0）：只读 README 分层思想（架构对标），**未复制代码**（AGPL 不入本仓）。
- **EU4 / Paradox** 截图：只作观感参考，不随包分发（`refs/src` 在 `.gitignore`）。

## 11. Terrace Lab / godot-lowpoly-terrain — MIT

2026-12-23 暮雨抓到的 3D 地表景观竞品，按“能复制代码的全部复制、注意版权声明”整仓复制：
从 [XiaoQiGe7/godot-lowpoly-terrain](https://github.com/XiaoQiGe7/godot-lowpoly-terrain)
复制除 `.git` 外的全部文件到 `vendor/lowpoly-terrain/`（**67 文件 / 1.5MB**，含 `Scripts/` 17 个 GDScript 4061 行、
`Scenes/`、`Shaders/`、`Tests/`、`docs/`、`README.md` / `README.zh-CN.md` / `CHANGELOG.md` / `ROADMAP.md` / `project.godot`）。
上游许可：**MIT License, Copyright (c) 2026 BugMaker**，全文原样保留在 `vendor/lowpoly-terrain/LICENSE`。
源证浅克隆在 `build/lowpoly-probe/`（不进版本视野）。

**边界**：`vendor/` 不在 `package.json#build.files` 白名单，不进安装包，也不被 `src/renderer/` 直接 import。
如后续把其中算法（自然世界 Voronoi+CA、热力侵蚀、Priority-Flood+D8、植被间距/分块 LOD、地形笔刷）移植进产品，
须在移植文件头保留 `Copyright (c) 2026 BugMaker` 的 MIT 声明，且输入只吃司天自造的数据形状（暮雨红线），
不引入 Godot 运行时或上游 `.lpmap` 格式。
