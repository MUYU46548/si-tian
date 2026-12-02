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
