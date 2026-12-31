# 黑裂缝根因结论（古城 MapLibre Bright 迁移 · 2026-12-31）

## 一句话结论

已复现、已定位、已修复、已双通道验证。根因是 2bd8ea8 把古城支流改成 LineString 后塞进了 `anc-water` 源，而 `anc-water` 的 **fill 层没有几何类型过滤**：MapLibre 的填充三角化会把折线链当作多边形环处理，加上这些线要素没有 `c` 属性（`['get','c']` 缺省即黑色），在画面上形成横跨街区/水面/田野、带长直斜边的纯黑楔形裂缝。

## 定位到文件行

- 引入点：`src/renderer/src/utils/cityAncientMap.js`（HEAD 版）
  - :230-235 支流改单线并进 `anc-water` 源（`lineFeat(t.pts, { kind: 'stream' })`，2bd8ea8 改动）；
  - :489 `anc-water` fill 层 `push({ id: 'anc-water', type: 'fill', source: 'anc-water', paint: { 'fill-color': ['get','c'], ... } })` 无 `filter`。
- 次级隐患（加固项）：同文件 `lineOf/ringOf`（:102-111）原样透传生成器的连续重复顶点（aurelia·520：道路 7 处、城墙 loop 4 处、路名线 2 处；lanxi·520：14 处），零长度段在个别 WebGL 通道可产生 NaN 顶点。

## 复现与排除步骤（全部留图/留数字）

1. 隔离原型页四通道基线（srcset=base，即 4f6e1c5 原样式，支流还是多边形）：
   - swiftshader：地图区纯黑 0；d3d11：0；d3d11+DPR2：0 —— 说明 4f6e1c5 本身不出缝（当年 4f6e1c5 演练图也是 0）。
2. 隔离原型页换 HEAD 样式（`tag=bisect-headstyle`，stone·aurelia·520m，含 2bd8ea8 支流单线）：
   - 视口纯黑 **8728**，bake 纯黑 8728，放大格最高 38206 —— 黑缝形态与失败现场 `build/city-canvas-visual/dark-crop1.png`（纯黑 4731，细长直边楔形、跨要素覆盖）一致。**复现成功**。
3. 逐图层二分（`bisect_layers.py`，out/bisect-aurelia|bisect-water）：
   - 只开 water 组 → 9215；只开 `anc-water` fill → 10548；outline/stream/moat/其余组 → 0。
4. 机制诊断：
   - fill-color 换字面量色 → 纯黑 0；从源里剔除 LineString → 纯黑 0。证明黑楔形来自“fill 层吃进线要素 + 缺属性色默认黑”。
5. 真机复现（git worktree `E:/CODE/CangKu/wt-sitian-4f6e1c5`，真实 Electron 窗口跑 drill_city_visual）：
   - 4f6e1c5：stone-full 纯黑 0；
   - 2bd8ea8（未修复）：stone-full 纯黑 **4857**、stone-zoom **7952**（与当年读数 4971 同量级同形态，图 `out/realdevice/stone-*-prefix-2bd8ea8.png`）；
   - 2bd8ea8 + 本次修复：stone-full 纯黑 **0**、stone-zoom **0**（图 `out/realdevice/stone-*-fixed-2bd8ea8.png`）。

## 修复内容（只在隔离副本，主程序零改动）

1. `anc-water`、`anc-water-land` fill 层加 `filter: ['==', ['geometry-type'], 'Polygon']`（支流仍由 `anc-water-stream` 线层正常绘制）。
2. `ringOf/lineOf` 统一去重连续重复顶点、剔除非有限坐标、闭合环去尾重（防 NaN 零长度段）。

patch 见 `patch/`：`my-fix-vs-HEAD.diff`（仅本次修复，可直接合向产品）、`fix-vs-2bd8ea8.diff`（真机验证用最小版）、`cityAncientMap-vs-4f6e1c5.patch`（含 2bd8ea8 中间改动的全量对照）。

## 两粒子验证结果

- stone·aurelia·520（失败现场组合）：修复后视口+bake、整城+4 放大、swiftshader+d3d11 全通道纯黑 0、近黑（lum<16）0。
- stone·lanxi·520（新种子）：同样全通道纯黑 0、近黑 0。
- 机检数字：`out/proto-aurelia/metrics.json`、`out/proto-lanxi/metrics.json`、`out/repro-*`、`out/bisect-*`。
