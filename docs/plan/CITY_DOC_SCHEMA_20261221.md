# 城市文档 cityDoc 数据模型（v1）

> 2026-12-21 · 暮雨拍板“先定数据模型 + 产品接线出静态底稿”
> 背景：城市在产品里是**可交互画布**，编辑器是主资产（用户会花十几小时改）→ 先要有一份**能存盘、能编辑、能重放**的城市文档。

## 1. 为什么要有它

- 原型 `prototype/map-bing-style.html` 是**纯函数生成器**：每次从种子+参数重算全城，没有“用户改过的结果”。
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
- **grade**：`arterial` 主干 / `main` 主街 / `lane` 巷 / `river` 滨河路（2026-12-25 加，原型 `ROAD.river`，有河时两岸各 1 条）/ `outer` 郊野路 / `highway` 官道。
  - 当前 `generateCityDoc`（原型整链移植）产出 `lane` / `main` / `arterial` / `river`（滨河路）/ `highway`（官道）/ `outer`（郊野路）六档全部。
- **cover**：`built` / `park` / `garden` / `green`。
- **id**：层内唯一、字符串；`generateCityDoc` 用 `<grade>-<i>` / `ward-<i>`（稳定到"同输入必同 id"）。
  - 编辑器改单个对象时按 id 定位；**重生成会换 id**（整份文档被替换）。已拍板走“整份替换”策略（见 §6），故重生成前必须有破坏性确认 + 整文件备份，手改靠备份回滚。
- **v1 已产出**：`roads`（main+lane）+ `blocks`（**2026-12-25 起 = 矩形街区**，原型 `rectifyCells` 同式；127 块 / 20 条路，seed=aurelia extent=300）+ `parcels`（宗地，原型 `parcelsOf` 同式，同 seed 2200 块 / 内院 88；`court:true` 标内院）。
- **v1 已产出（2026-12-25 续）**：`landmarks`（40 重点地标，≤50）、`pois`（120–480 带图标 POI，300m 城 305 个）、`labels`（城名/坊名/街名/地标名/POI 抽样，300m 城 137 条）由 `cityPlaces.js` 确定性生成；`cityDocToArea` 把 landmarks+pois 转成 `citydoc-` markers、labels 转成 `citydoc-` texts。
- **v1 已产出（2026-12-25 再续，原型整链移植 `cityProto.js`）**：生成链改为原型 `prototype/map-bing-style.html` 的 `buildCity()` 移植（见 `MAP_VIEW_ROUTE_20261214.md` 末节）：
  - `water`：`rivers = [{ id:'river-0', pts, ws(每点河宽), w }]`（原型固定江形，变宽 46~90px 等比）+ `tributaries = [{ id, pts, w0, w1, edge }]`（5 条）+ `lakes = [{ id, cx, cy, r, poly, ring, belt }]`（8 个湖：水面/步道环/湖岸绿带）；城市自带、不靠行星底图。
  - `country`（新层，对象）：`{ blocks:[{id, kind( crop/meadow/pasture/orchard/garden/paddy/forest/scrub ), tone, ang, cx, cy, poly, strips}], hamlets:[{x,y,houses}] }`（城外郊野田块/条田/村舍）。
  - `walls`：`[ { id:'wall-0', kind:'wall', era:'stone', thick, moatW, moatD, loop, solid, gates:[{x,y,ang,nx,ny,bridge,pav}], towers:[{x,y,nx,ny,ang,protrude}], moat:[[pts]...], barbicans:[{loop, gate:{x,y,ang,dir,k,pav}, inner, hw, d, round, center}], waterGates } ]`（城墙实/断段 + 城门 + 敌台 + 护城河 + 瓮城（月城）+ 水门，2026-12-26 补 barbicans）。
  - `landmarks`：40 个标记里衙署/文庙/市集/鼓楼 4 个为占地大院（`compound:true, cx, cy, ang, w, d, poly, plan`；plan 为院墙/屋顶/树等 op 列表，已转成文档米制局部坐标）。
  - `bridges`（新层数组）：`kind:'pair'` 跨江配对桥 `{a,b}`；`kind:'cross'` 过水桥 `{pts, grade, water}`（扫「输出道路×渲染水面」全覆盖：主江/支流/真实湖岸多边形/护城河，2026-12-26 重做）。
  - `street`（新层，对象，2026-12-26）：`{ trees:[{x,y,r}], crosswalks:[{x,y,ang,half,cls}], channel:{ flares:[{x,y,dx,dy,cls,flare}], islands:[{x,y,tip,ang,len}] } }`（原型街道细节层：行道树/斑马线/路口渠化；路缘石不落盘，渲染器按 main/arterial 路现画）。
  - `palace`（宫城 plan）、`suburb`（关厢：lanes/lots/blocks/parks/steles）、`water.morph`（江心洲/汊道/湿地/渡口码头）均已在原型整链移植中产出。
  - `blocks`：`cover ∈ built/park/orchard/green`（`green` = 贴墙绿带 belt）；`parcels` 只在 built 街区；`estate+estatePlan` 为大院街区（2026-12-26 概率调到核心 24%/外肩 46%，成片约 60~80 座，且大屋不切/不歪）。
- **v1 预留（空数组，不删字段）**：`districts`（原型区属 FORM.district：和风武家地/寺町、伊斯兰巴扎等，尚未迁）。

## 4. 两个函数的契约

- `normalizeCityDoc(raw)`：补默认层/默认字段、深拷贝防别名、**幂等**（`normalize(normalize(x)) == normalize(x)`）；不校验语义。
- `validateCityDoc(doc)`：返回 `{ ok, errors }`。查 schema/version/units/frame；各层是数组；id 层内唯一；roads 的 `grade ∈ ROAD_GRADES` 且 `pts` ≥2 个数值点；blocks/parcels 的 `poly` ≥3 个数值点、`cover` 合法。**不查业务**（重叠/连通性由别的守卫管）。
- `cityDocStats(doc)`：`roads` / `roadByGrade` / `blocks` / `parcels` / `landmarks` / `walls` / `labels` / `districts` / `rivers` / `lakes` / `blockArea`。

## 5. 与 cityPlan / 产品的关系（本轮接线到哪）

- **已接**：`cityDoc.js` 消费 `cityPlan.generateCityBlocks`；`cityDocRender.js` 只吃文档（不依赖 cityPlan）；`scripts/gen-city-doc.mjs` 跑通“生成 → 校验 → JSON → Canvas 预览”（`build/round-1222-citydoc/preview.png` 人眼确认）。
- **参数化（2026-12-23）**：`extent` / `roadSep` / `seed` 已从 AreaMap“城市底稿”按钮里的写死值（300 / 60 / 区域 id）改为浮层面板可调；参数只在视图会话内按区域记、不写盘（不扩 `.sitian` schema）。详见 `MAP_VIEW_ROUTE_20261214.md` §七“城市底稿参数化”。
- **还没接**：见下方 12-22 修正——城市 = 区域地图的**一种**底稿预设（密集城市档），**不**新建视图/store 容器/顶层落盘；野外自然/空白手画是另外的预设，本生成器不冒充。
- **~~落盘规划（2026-12-22 修订：多形态容器）~~ 已作废（12-22 晚）**：`.sitian` 顶层加 `cities: { [cityId]: cityVariantSet }` 的设想已撤回。原因：城市节点下钻进的是现有 `area` 层（不是新视图级），cityDoc 的结构与 AreaMap 的 zones/routes/markers/labels 同构——生成结果应转成现有容器，不另建顶层。下面的 cityVariantSet 描述保留作历史痕迹，**勿照做**。
  - **cityVariantSet**（一城多形态，暮雨 12-22 拍板）：
    ```jsonc
    {
      "id": "city-1", "name": "",
      "activeView": "terrain",          // 视图模式，纯渲染开关，不进 cityDoc：terrain/political/population/culture
      "variants": [
        { "key": "ortho@stone", "form": "ortho", "era": "stone",
          "params": { "seed": "…", "extent": 300, "roadSep": 60, "…": "…" },
          "doc": null },                 // null = 未手改，按 params 懒生成；非 null = 手改过的完整 cityDoc
        { "key": "woven@open", "form": "woven", "era": "open",
          "params": { "…": "…" }, "doc": { "schema": "sitian.city", "…": "…" } }
      ]
    }
    ```
  - **存参数 + 懒生成**：`form`/`era` 是生成参数（几十字节），不是独立资产；`doc` 仅当用户手改过该 variant 才落盘（那时按 §6.3“整份替换”写入）。未手改的 variant 打开时按 params 重算，不占体积——避免 4 形态 × 4 时代 = 16 份全量 doc 把 `.sitian` 撑爆。
  - **key 稳定**：`<form>@<era>`，与 `variantIndex` 一一对应；切形态/时代 = 切 active variant，不是新建 doc。
- **原型 vs 产品生成器**：`generateCityDoc` → `cityProto.generateProtoCity`（原型 buildCity 整链移植：field/流线/加权 Voronoi/矩形化/宗地/郊野/城郭/地标大院/江支流湖/桥，坐标 原型 px 1280 方窗 → 文档米制 ±extent，`meta.proto.scale = extent/640`）；`cityPlaces.js` 补 POI/地名；`cityParcels.js` 提供宗地切分 + 路廊精确裁剪（`clipPolyOutOfCorridor`/`clipRoofOfRoads`，误差 ≤0.03m）；`cityPlan.js` 保留几何小件（clipHalf/dedupe/polyArea）。**12-26 已补**：关厢/宫城、街道细节（行道树/斑马线/渠化/路缘）、水观感形态（江心洲/汊道/湿地/渡口）、瓮城/水门细纹；水面与渲染同源避水、过水桥扫输出道路×渲染水面。
**12-26 架构重做（制图风格不变，生成架构变）**：`blocks` 不再是矩形化的 Voronoi 街区，而是**路网（lane/main/arterial + 城墙闭合圈 + 主江中线）围合出的平面图面**（`buildRoadFacesPx` 节点合并/交点切分/半边遍历取面 + 去共线简化）；不规则街区天然由道路边界围合、互不相交。`parcels` 只在街区 OBB 网格里摆矩形屋顶（外扩 1.1px 仍全在街区内，离路廊/人行道/城墙/地标/水面留空），从几何上保证不压路/不被切/不歪/不互压，不再依赖绘制层 `clipRoofOfRoads` 事后修补；大院仍按 60~70 量级概率筛街区、只在街区内摆完整大屋。原 `rectifyCells` 街区只保留作土地利用定性采样（built/park/orchard/belt/palace），不再决定街区几何。旧「矩形街区+裁屋顶」链已废弃。
**仍未迁**：时代/形态档（stone/ortho 以外：土城/残城/开城）、人口生长（pop 出生）、区属 FORM.district（`districts`）、`drawLabels` 不参与静态对拍（产品由地点层/标注层负责）；`cityWater.js` 的旧正弦河已被原型江替代（模块暂留，不再被 generateCityDoc 调用）。
- **容器模块已落地但暂缓接入（2026-12-22）**：`utils/cityVariantSet.js`（`empty/normalize` 幂等深拷贝 / `validate` / `getVariant` / `setVariant` 不可变 / `resolveVariant` 懒生成 / `stats`）+ 单测 `test_city_variant_set.js` 15/15。因确认城市=AreaMap 底稿、不需要新容器，本模块**暂无消费者**；保留代码（纯函数、无副作用、已过测），不接产品。形态档/时代若要做，落为生成参数（生成时选 form/era），不必落盘成 variant。
- **跨层坐标 Proof（2026-12-22）**：`scripts/tests/unit/test_city_anchor_proof.js` 6/6——节点 `coordinate` 是全局米制、三层共用同一坐标空间，往返稳定/缩放无关/锚点必填；行星地图按 layer 过滤不显示 building（尺度设计，非缺陷）。细节见 `MAP_VIEW_ROUTE_20261214.md` §七 12-22 修正段。

## 6. 编辑器接下来怎么用它（路线预告，不在本轮）

1. **选择/命中**：按 `layers.<layer>[].id` 命中；对象不可变替换（`doc = {...doc, layers: {...}}`），与产品 `store/undo.js` 的 `execute()` 纪律同款。
2. **数据保障**：undo 栈 + 自动存（.sitian）+ 整文件备份；文档体量 118 KB~MB，按整份 JSON 快照即可。
3. **重生成与手改的关系（2026-12-22 暮雨拍板：整份替换）**：生成器 = 底稿；手改 = 文档写入。重生成 = **整份覆盖 cityDoc**，前置破坏性确认（列明会丢什么）+ `.sitian` 整文件备份，手改靠备份回滚。
   - **schema 不加 `rev` / `origin` / `protected` / `overrides` 等覆盖层字段**，`meta` 里预留位置但不写值；`id` 允许重生成时变化（本就按输入确定性生成）。
   - **取舍理由**：同类产品三条路线——① 整份替换（Vastways `region-edit-consistency`、Azgaar heightmap 的 Erase 模式）；② 覆盖层保护手改（Vista 3.3 Terrain Seal、维也纳理工城市布局论文 `protected=true` + anchored assignments）；③ 差异存储（天美地形 PCG 明确否定：差异复用价值模糊、出错难察觉）。选①因当前产品 `cityPlan.js` 只到街道场+街区、完整生成链未迁，覆盖层等于给没成型的生成器配保护壳；且 cityDoc 的 id 是序号、重生成换 id，覆盖层按 id 匹配不可靠，须先做稳定 id/锚点（大工程）。
   - **升级条件（何时重开覆盖层）**：完整生成链迁入 + 编辑器上线暴露真实痛点（用户高频重生成且手改被冲）后，再按 anchored assignments 路线做稳定锚点 + 覆盖层，届时升 version 并在 `normalizeCityDoc` 补迁移。
4. **一城多形态（2026-12-22 暮雨拍板；12-22 晚修正落点）**：城市这一级同时支持三种正交维度——① 形态档并存（规整/同心/山脊/编织）② 时代切片（石/土/残/开城）③ 多视图模式（地貌/政治/人口/文化）。
   - **修正后的落点**：①② 是**生成参数**（生成时选 form/era，结果转成 AreaMap 容器），不再落盘成 `cityVariantSet` 容器；③ 是 AreaMap 渲染层的显示开关，不进数据。
   - **③ 的前置**：cityDoc 当前只有 roads+blocks，无政治/人口/文化数据，三种视图要等生成链补全对应层才接，否则是假视图。
   - **与 §6.3 的关系**：整份替换 = 单份生成结果被手改后的重写规则；多形态 = 生成时选哪套参数。两者正交。

## 7. 复验

```bash
node scripts/tests/unit/test_city_doc.js        # 10/10
node scripts/tests/unit/test_city_doc_render.js # 4/4
node scripts/tests/unit/test_city_plan.js       # 20/20（未动）
node scripts/gen-city-doc.mjs                   # → build/round-1222-citydoc/{city-doc.json,preview.html}
```
