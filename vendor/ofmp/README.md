# OFMP 源码资产（vendor）

> **搬入日期**：2026-12-19 ｜ **来源**：[ofoa/OFMP](https://github.com/ofoa/OFMP)（MIT，Copyright (c) 2026 ofoa）
> **搬入决定**：暮雨 2026-12-19「司天原型古风就错了，司天多时代。能搬的都搬进来，禁止重复发明（还烂）。注意版权声明。」
> **源证**：浅克隆在 `build/ofmp-probe/`（`build/` 不进版本视野）。本目录进版本视野，**不进安装包**
> （`package.json#build.files` 白名单不含 `vendor/`）。

## 目录（整仓 + 三个独立模块，整目录照搬）

| 目录 | 上游 | 内容 | 数据许可 |
|---|---|---|---|
| `core/` | OFMP 仓库整仓（去掉 `.git`） | 1330 文件 / 74MB（2026-12-23 暮雨「能复制代码的当然要全部复制啊」）：`src/editor/` 316 文件 / 13MB（选择/吸附/节点编辑/简化/平滑/自由变换/面布尔/复制粘贴/图层/历史）、`src/smart-roads/`、`src/geometry-native/`、`src/planet/`、`assets/`、`docs/`、`native/`、`electron/`、`android/`、`scripts/`；逐文件保留上游原样与全部许可证 | 主代码 MIT（见 `core/LICENSE`）；内含第三方依赖各自许可全文（`core/src/vendor/*-LICENSE*`、`core/assets/vendor/*/LICENSE` 等） |

| 目录 | 上游 | 内容 | 数据许可 |
|---|---|---|---|
| `name-generator/` | `src/name_generator/` | 25 文件 / 6.8MB。中日汉字 + 6 类拉丁地名生成，多时代词表。双击 `index.html` 可独立运行 | GeoNames **CC BY 4.0** / 部分 TGAZ **CC0-1.0** / 中文城区 OSM **ODbL-1.0**（详见该目录 `SOURCES.md`） |
| `building/` | `src/building/` | 68 文件 / 35MB。8 风格 OSM 街区模板匹配建筑生成（china/japan/europe/north-america + global-commercial/office/industrial/mixed-residential） | 模板数据 © OpenStreetMap contributors **ODbL-1.0**（详见 `ATTRIBUTION.md`）；vendored polygon-clipping 0.15.7 及其依赖许可在 `src/vendor/` |
| `style-presets/` | `assets/style-presets/` | 8 文件 / 2.6MB。OSM/Gray/Bright/Dark 四套样式 | OSM Carto **CC0-1.0** + Maki + Temaki，各自许可全文在同目录 |

主代码 MIT 全文：`LICENSE`。

## 为什么先搬这三个、后来又整仓搬

2026-12-19 先搬三个自包含模块（`:name-generator/`、`:building/`、`:style-presets/`）；
2026-12-23 核查上游 `src/editor/` 后发现**编辑器源码是标准 ES modules、MIT 许可**，并非此前误判的「不可搬」，
于是按暮雨「能复制代码的当然要全部复制啊」整仓复制进 `core/`。
`core/` 作为源码资产保留（不进安装包、不被 `src/renderer/` 直接 import）；
其中**纯几何、不依赖 OSM 数据形状**的两个模块已原样复制进产品并接线：
`src/renderer/src/utils/ofmp/line-math.js`（道路最近线段命中）与 `simplify.js`（道路控制点简化，纯 JS 回退）。
其余依赖 `p.nodes` / `p.features`（OSM 语义）的模块需先做司天自造形状的适配层再接，避免撞红线「产品模块只吃本公司代码写出的数据形状」。

- **多时代**：`building/` 8 风格 + `style-presets/` 四套皮肤 —— 时代差异来自**数据模板**，不是绘制层换色。
- **地名（有限）**：`name-generator/` 是 GeoNames 真实地名的统计词库（中日 + 6 类拉丁），**不是**"世界观→词表配置层"。原型里 `NAME_A/NAME_B` 是写死在 HTML 的两组汉字池（`临清望安…` + `安宁和兴…`），欠账是"从司天世界观配置驱动"，本模块**不自动解决**它；只在需要"更像真实地名"时可借用词素权重。

## 边界（必须守住）

1. **未接线**：本目录目前只是源码资产，`src/renderer/` 不读这里任何文件。
2. **接线前绿灯**：一旦要进 `src/renderer/`（随包分发），必须先
   ① 把下方署名提到随包 `THIRD_PARTY_NOTICES.txt` 与 `版权与许可证.md`；
   ② 确认 ODbL 数据形状不违反红线 —— 把 OSM 模板转成司天自造形状，或只保留算法、不分发原始数据。
3. **整仓已搬入 `core/`，但只把两个纯几何 MIT 模块接线进产品**：`core/` 不进安装包、不被 `src/renderer/` 直接 import；
   依赖 OSM 数据形状的核心模块（如 `node-edit.js` / `affine-selection.js`）需先做适配层。

## 必须保留的署名（数据层）

- `© OpenStreetMap contributors`（ODbL-1.0，建筑模板 + 中文城区名）— <https://www.openstreetmap.org/copyright>
- GeoNames（CC BY 4.0，地名词库）— <https://www.geonames.org/export/>
- Harvard TGAZ（CC0-1.0，历史地名字符）— <https://gis.harvard.edu/temporal-gazetteer>

## 台账登记

- 抄源台账：`refs/SOURCES.md` #11
- 逐图口径：`refs/MANIFEST.md` §十一
- 版权声明：`THIRD_PARTY_NOTICES.md` §9、`版权与许可证.md` 三、设计参考与代码移植
- 竞品判定：`refs/SOURCES.md` #12 trainsworld（AGPL 不抄）、#13 B站 toy（无源码）
