# 城市编辑器 spike 8 项（2027-01-02）

> 卷次：城市编辑器（CityCanvas 上做全 + 统一纸面画风 + 对象级时代积木）第 2 步“spike 8 项”。
> 机检用例：`node scripts/tests/unit/test_city_editor_spike.js`（8/8 通过）。
> 结论：8 项**全部可行**，没有换实现（每项两轮上限未用完）；下面注明各自最小原型与落地的正式实现。

| # | spike 项 | 最小原型结论（可机检） | 正式实现（文件） |
|---|---|---|---|
| ① | 多选 / 框选 | `pickInBox(doc, box, {hidden})` 可见层相交即选：点（POI/标注/城门）、线（路/河/桥/城墙）、面（房屋/街区/地标/湖）都中；框 353 个对象；隐藏层不选；空框 = 空 | `utils/cityEdit.js: pickInBox`；`CityCanvas.vue`（Shift+拖框选、Shift+点加选、多选包围框） |
| ② | 吸附 | `citySnap.js`：顶点 / 线段 / 交点吸附；45° 角度参考线（给锚点）；网格步长 5；`enabled:false`（Alt）= 原样返回；`snapMoveDelta` 拖动吸附 | `utils/citySnap.js`；底栏 `city-snap-bar`（吸附对象默认开、角度线/网格默认关） |
| ③ | 变换 | `selectionBounds` 多选包围框（40×10）；`translateSelectionInPlace` / `rotateSelectionInPlace`（保长保面积）/ `scaleSelectionInPlace` / `reflectSelectionInPlace` 覆盖全图层几何（含街区子几何、城墙、湖、桥、标注/POI/门） | `utils/cityTransform.js`；多选包围框角=缩放、顶圆点=旋转 |
| ④ | 面布尔 | polygon-clipping（MIT，注入）并 600 / 差 200 / 交 200 面积可核；湖并集成 1 块；只做湖 / 绿地 / 手画面，不碰建成街区与线 | `utils/cityBool.js`（`BOOL_OPS` / `boolAvailable` / `applyBool`）；操作条 `bool-union/difference/intersection` |
| ⑤ | 贝塞尔柄 | 顶点一对控制柄（`symmetric` / `smooth` / `corner` 三态）；无柄 + `smooth` 行为不变（Catmull-Rom）；采样同源（渲染 / 命中 / 导出） | `utils/cityBezier.js`；`cityDocRender.pathPoly` 接柄；`CityCanvas` 橙柄点 + `prop-vkind` |
| ⑥ | 街区局部重算 + 内部重抽 | 改路后 `recomputeBlocksNearRoads`：updated=2 / created=2 / 锁定街区冲突 4 处标橙；`rerollBlock` 重抽（按原栋数匹配临街面宽；spike 夹具 7 栋；锁定宗地保留、锁定街区拒绝） | `utils/cityBlocks.js`；`CityCanvas` 拖路/改顶点/删路后自动重算，`prop-reroll` |
| ⑦ | 对象级时代混搭 | 同一份 doc 里古/现道路、房屋、POI 同图；全部对象可带 `era`；一份 doc 两套造型积木（样式层双全） | `cityAncientMap.js`（`e` 标签 / 现代宽路层 / 平顶楼色块）；`cityEdit.*`（add* / updateObject 收 `era`） |
| ⑧ | 统一纸面画风 + 主题 | 现代城也走纸面样式（底 #f8f4f0）；3 套主题（paper / ink / celadon）；MapLibre style-spec 校验 0 错；最多 89 层；图层透明度/重排表达式生效 | `cityAncientMap.js`（`CITY_THEMES` / `buildAncientStyle` / `applyLayerStyleToLayers`）；`CityCanvas` 主题按钮 + 图层样式 |

## 复现

```
node scripts/tests/unit/test_city_editor_spike.js
```

## 备注

- spike 期间修掉的坑：MapLibre style-spec 报 `zoom expression may only be used as input to a top-level step/interpolate`（`icon-size` 里的 `zoom` 必须顶在 interpolate 上）→ 改成逐档 `['*', k, ['coalesce', ['get','sm'], 1]]`。
- `polygon-clipping` 不直接 import 裸模块（Node 单测里裸 import 会走 extensionless 解析失败）：`cityBool.js` 由调用方注入 `clip`，`CityCanvas.vue` 动态 `import('polygon-clipping')`。
