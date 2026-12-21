# 城市文档 cityDoc 数据模型（v1）

> 2026-12-21 · 暮雨拍板「先定数据模型 + 产品接线出静态底稿」
> 背景：城市在产品里是**可交互画布**，编辑器是主资产（用户会花十几小时改）→ 先要有一份**能存盘、能编辑、能重放**的城市文档。

## 1. 为什么要有它

- 原型 `prototype/map-bing-style.html` 是**纯函数生成器**：每次从种子+参数重算全城，没有「用户改过的结果」。
- 产品端 `src/renderer/src/utils/cityPlan.js` 已有街道场→流线→站点→Voronoi 街区（米制、中心原点），但只算不存。
- cityDoc = 生成结果落成一份 JSON：**生成 → 文档 → 画布 → 编辑 → 存盘** 的中间物。

## 2. 模块（都已落地，纯函数 / 无 DOM）

| 文件 | 职责 |
|---|---|
| `src/renderer/src/utils/cityDoc.js` | schema 常量、`emptyCityDoc`、`normalizeCityDoc`、`validateCityDoc`、`cityDocStats`、`generateCityDoc` |
| `src/renderer/src/utils/cityDocRender.js` | `CITY_DOC_PALETTE`、`fitCityDocView`、`drawCityDoc(ctx, doc, view)`（Canvas2D，y 翻转，纯函数） |
| `scripts/gen-city-doc.mjs` | 生成器→文档→校验→落 JSON + 预览页（`build/round-1222-citydoc/`） |
| `scripts/tests/unit/test_city_doc.js` | 10 项：schema / 确定性 / 越界 / 可编辑 / normalize / 坏数据 |
| `scripts/tests/unit/test_city_doc_render.js` | 4 项：取景 / 画调用 / y 翻转 / 空文档 |

## 3. 文档结构（`.sitian` 内的形态）

```jsonc
{
  "schema": "sitian.city",
  "version": "1.0.0",
  "id": "city",                 // 城市 id（对应产品 city 实体或生成 id）
  "name": "",                   // 城名（可空）
  "seed": "aurelia",            // 生成种子（字符串，cityPlan 同口径）
  "units": "m",                 // 坐标单位：米
  "frame": { "w": 600, "h": 600, "origin": "center" },   // 画幅（米），中心为原点
  "params": { "seed": "aurelia", "extent": 300, "motif": "drift",
              "roadSep": 60, "rowSep": 0.8, "rowAlong": 1.2 },   // 生成参数快照
  "layers": {
    "water":     { "rivers": [], "lakes": [] },
    "roads":     [ { "id": "lane-0", "grade": "lane", "pts": [[x, y], ...] } ],
    "blocks":    [ { "id": "ward-0", "poly": [[x, y], ...], "center": [x, y], "area": 123.4, "cover": "built" } ],
    "parcels":   [ { "id": "p-0", "blockId": "ward-0", "poly": [[x, y], ...] } ],
    "landmarks": [ { "id": "lm-0", "kind": "yamen", "x": 0, "y": 0, "w": 40, "d": 30 } ],
    "walls":     [ { "id": "w-0", "kind": "wall", "pts": [[x, y], ...] } ],
    "labels":    [ { "id": "l-0", "text": "…", "x": 0, "y": 0, "kind": "ward" } ],
    "districts": [ { "id": "d-0", "name": "…", "blockIds": ["ward-0"] } ]
  },
  "meta": { "generator": "cityPlan.generateCityBlocks", "generatorVersion": 4 }
}
```

### 约定

- **单位**：米；**坐标**：中心原点、y 向上（渲染时 `cityDocRender` 做 y 翻转）。
- **坐标系来源**：`cityPlan.js`（`CELL=16` / `TRACE_STEP=5` 同为米，1px 原型 ≈ 1m）。
- **grade**：`arterial` 主干 / `main` 主街 / `lane` 巷 / `outer` 郊野路 / `highway` 官道。
  - 当前 `generateCityDoc` 只产出 `lane`（cityPlan `majors`，沿其布站的密族）与 `main`（`minors`，旋转 90° 的疏族）。
  - `arterial` 待迁原型的 `pickArterials`；其余待迁。
- **cover**：`built` / `park` / `garden` / `green`。
- **id**：层内唯一、字符串；`generateCityDoc` 用 `<grade>-<i>` / `ward-<i>`（稳定到"同输入必同 id"）。
  - 编辑器改单个对象时按 id 定位；**重生成会换 id**（整份文档被替换）——「重生成不覆盖手改」留待覆盖层设计（见 §6）。
- **v1 已产出**：`roads`（main+lane）+ `blocks`（Voronoi 多边形 127 块 / 20 条路，seed=aurelia extent=300，压缩后 ~118 KB）。
- **v1 预留（空数组，不删字段）**：`water/rivers`、`parcels`、`landmarks`、`walls`、`labels`、`districts` —— 迁原型对应层时填。

## 4. 两个函数的契约

- `normalizeCityDoc(raw)`：补默认层/默认字段、深拷贝防别名、**幂等**（`normalize(normalize(x)) == normalize(x)`）；不校验语义。
- `validateCityDoc(doc)`：返回 `{ ok, errors }`。查 schema/version/units/frame；各层是数组；id 层内唯一；roads 的 `grade ∈ ROAD_GRADES` 且 `pts` ≥2 个数值点；blocks/parcels 的 `poly` ≥3 个数值点、`cover` 合法。**不查业务**（重叠/连通性由别的守卫管）。
- `cityDocStats(doc)`：`roads` / `roadByGrade` / `blocks` / `parcels` / `landmarks` / `walls` / `labels` / `districts` / `rivers` / `lakes` / `blockArea`。

## 5. 与 cityPlan / 产品的关系（本轮接线到哪）

- **已接**：`cityDoc.js` 消费 `cityPlan.generateCityBlocks`；`cityDocRender.js` 只吃文档（不依赖 cityPlan）；`scripts/gen-city-doc.mjs` 跑通「生成 → 校验 → JSON → Canvas 预览」（`build/round-1222-citydoc/preview.png` 人眼确认）。
- **还没接**：产品 Vue 视图（新 `CityMap.vue` 或 AreaMap 下钻）· store 容器 · `.sitian` 落盘 · 七层链上的城市入口。
- **落盘规划（下轮）**：`.sitian` 顶层加 `cities: { [cityId]: cityDoc }`（与 `maps` 同级，MB 级 → 走整文件备份，不进快照 diff）；打开项目时写进 geodata 容器，关闭时随项目恢复（`canvasBridge` / `readEditorContainers` 同款）。
- **原型 vs 产品生成器**：原型那套完整生成链（场/流线/站点/街区/宗地/城郭/地标/郊野/标注）**还没迁**；产品 `cityPlan.js` 目前只到「街道场 + Voronoi 街区」。迁的时候按层填 cityDoc 的预留层，接口不变。

## 6. 编辑器接下来怎么用它（路线预告，不在本轮）

1. **选择/命中**：按 `layers.<layer>[].id` 命中；对象不可变替换（`doc = {...doc, layers: {...}}`），与产品 `store/undo.js` 的 `execute()` 纪律同款。
2. **数据保障**：undo 栈 + 自动存（.sitian）+ 整文件备份；文档体量 118 KB~MB，按整份 JSON 快照即可。
3. **重生成与手改的关系**：生成器 = 底稿；手改 = 文档写入。重生成要么提示并整体替换，要么做「覆盖层」（保留手改的 id 集合）。**这个要先定再写编辑器**。

## 7. 复验

```bash
node scripts/tests/unit/test_city_doc.js        # 10/10
node scripts/tests/unit/test_city_doc_render.js # 4/4
node scripts/tests/unit/test_city_plan.js       # 20/20（未动）
node scripts/gen-city-doc.mjs                   # → build/round-1222-citydoc/{city-doc.json,preview.html}
```
