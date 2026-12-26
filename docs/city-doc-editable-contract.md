# cityDoc 可编辑数据契约（2026-12-26）

边界：**cityDoc 是城市唯一可编辑源文档**；AreaMap 里 `citydoc-*` 前缀的 zones/routes/markers/texts 只是 `cityDocToArea` 的投影。
以后做城市级编辑器直接读写 cityDoc，不再从投影反推语义。本文只记录已落地的字段与约定（不写没做的能力）。

## 1. 顶层

```
{
  schema: 'sitian.city', version: '1.0.0', id, name, seed,
  units: 'm',
  frame: { w, h, origin: 'center' },      // 文档米制，中心原点，y 向上；w=h=2*extent
  params: { seed, extent, roadSep, pop, era, motif:'proto', water:true, proto:true },
  layers: { water, roads, blocks, parcels, districts, country, walls, landmarks, bridges, pois, labels,
            palace?, suburb?, street? },
  meta: { proto:{ halfPx:640, origin:[820,560], scale:extent/640 }, seedInt, generator, generatorVersion:4,
          curvature, density, rectified:true, pop, era, eraName, stats }
}
```

- `pop ∈ [0.15, 1]`（默认 1）：人口生长（P13 移植）。每户 `birth = 0.03 + 0.88×clamp(ring) + 0.09×h`，
  `h = 0.85×沿街序号 + 0.15×抖动`；宗地几何与 pop 无关，`pop < birth` 的户不出现，已建位置永不随人口增加而移动。
  整片大院走 `formBirth`（salt 1172）。街区字段：`vacant:true`（还没到一户入住 → 渲染成空园地 `#e3e8d4`）、
  `grow:'partial'`（部分建成）。宗地字段 `birth`（千分位取整）记录该户入住人口。
- `era ∈ { stone 砖石城, earth 土城, ruin 残城, open 开城 }`（默认 stone）：时代档（原型 ERA 移植）。
  影响：城墙厚度/塔距/门数/壕宽/壕性/残城断墙（keep 0.42）/开城拆墙、宫城（仅 stone）、主地标时代名（县衙/旧衙/市政厅…）、
  墙/壕/地标屋顶配色。**未移植**：时代专属地标建筑形体（土/残/开城仍用砖石院落 plan）、开城现代平顶楼、街宽倍率 `road`。

坐标换算：`prototype_px → 文档米` 为 `T([x,y]) = [(x-820)*S, -(y-560)*S]`，`S = extent/640`（`meta.proto.scale`）。
角度在文档坐标（y 向上）里已取反，统一按“弧度、逆时针为正”使用。

## 2. 稳定 ID 约定

- 所有生成对象都有 `id`，**由几何位置散列得出**（`cityProto.stableId` / `cityPlaces.sid`，base36），不用数组下标。
- 同 seed + 同参数重生成 → id 逐字节一致；局部增删对象不会让全城 id 顺移（只有撞散列时追加 `-2`）。
- 引用关系：`parcel.blockId → block.id`；`block.districtId → district.id`；`poi.blockId / landmark.blockId → block.id`。
- `cityDocToArea` 投影时统一加 `citydoc-` 前缀（`citydoc-<原 id>`），手画对象不与该前缀冲突。
- 重生成策略（现状）：按 `citydoc-` 前缀整批替换；用户手画对象保留。编辑器的“保留手改”合并策略尚未实现（见 §5 未做）。

## 3. 图层字段

### districts[]（片区肌理，2026-12-26 新增）
`{ id, cx, cy, ang, dens(0.4~1.32), use, poly }`
- `ang`：片区街道主朝向（rad，mod π）；`dens`：密度（核心高、外围低）；`poly`：Voronoi 片区多边形（原型 px → 文档米）。
- `use ∈ { market 商市, res 居住, civic 官署/寺观/园地, craft 仓储作坊, garden 园圃菜地 }` —— 决定街区内用地占比与建筑形态。

### blocks[]（路网围合面 = 街区）
`{ id, poly, center, area, tone(0..3), dens(0.18~1), cover, use, style?, districtId, estate?, estatePlan?, palace?, vacant?, grow? }`
- `poly`：路网围合的不规则多边形（边 = 道路中心线），街区之间不重叠。
- `cover ∈ { built, park, orchard, green }`；`palace:true` 时 `cover` 仍为 `built`（渲染器先判 `palace`）。
- `estate:true` + `estatePlan { yardFill, yard, roofs[], trees[[x,y,r]] }`：整块大院（官署/寺观/大宅/仓场），无 parcels。
- `use / style`：`style ∈ { dense 连排密铺, court 围院留芯, sparse 疏落 }`，由 `use + 街区种子` 决定；
  小街区/窄楔形（面积 <560px² 或短边 <2.7×行高）强制 dense 并取消随机留空（不产出“空块 + 孤儿房”）。
- `dens`：街区密度（决定 `gap = dens>0.62?0.7: dens>0.32?0.8:0.9` px × S 与行距/面宽）。
- `vacant:true`：人口生长下还没到入住人口（整块空园地，无 parcels / 无 estatePlan）。
- `grow:'partial'`：部分建成（沿街连片推进的前沿）。

### parcels[]（宗地 = 屋基矩形）
`{ id, blockId, poly, tone(0..2), court?, courtGreen?, birth }`
- `poly` 为矩形（朝街区 OBB 主轴或转 90°，与街区最长边夹角 < 5°）。
- 渲染屋顶 = `lotRoofRect(poly, gap)`，`gap` 由所属 block.dens 推出（渲染/测试/生成同源）。
- `court:true` → 屋顶用浅绿 `roofCourt`（院中绿化）；`courtGreen` 只是色调变化位。
- `birth ∈ (0,1]`：该户入住人口（pop ≥ birth 才出现在 parcels 里）。

### roads[]
`{ id, grade, pts }`，`grade ∈ { arterial, main, lane, river, highway, outer }`。
- 主干骨架由 `planArterials` 生成（城门 → 老城小环 / 穿城轴，Catmull-Rom 平滑），其余由片区肌理街道场流线生成。

### water
`{ rivers:[{id,pts,ws,w}], tributaries:[{id,pts,w0,w1,e0,e1}], lakes:[{id,cx,cy,r,poly,ring,belt?,area?}], morph:{ islands,braids,wetlands,piers } }`

### walls[]
`{ id, kind:'wall', era, thick, moatW, moatD, moatKind:'water'|'dry'|'none', loop, solid[], gates[], towers[], moat[], barbicans[], waterGates[], detail? }`
- `loop` 为城墙内缘闭合环；`gates[].p` 必在 `loop` 上（`planGates`：官道穿墙处 + 环上最远点采样，间距 ≥112px，共 ≤ era.gates 座：stone 8 / earth·ruin 3 / open 8）。
- `era='earth'`：`thick=8.6px×S`、`moatKind:'dry'`、`towers` 为顺墙方木楼、`detail { layers:2, posts:[{x,y,nx,ny}] }` 木栅桩位；无瓮城/无宫城。
- `era='ruin'`：`solid` 按 keep=0.42 断成段；`moatKind:'water'`；渲染器画拆墙遗址路 + 虚线旧址。
- `era='open'`：`thick=0`、`solid` 全灭、`moat:[]`、`towers:[]`、`gates[].pav=null`（旧门留作地名/关厢）；渲染器在 `loop` 上画环城林荫道 + 两侧行道树。

### 其它
- `landmarks[]`：`{ id, kind, name, icon, x, y, cx, cy, ang, side, w, d, poly, plan, compound }`
- `bridges[]`：`kind:'cross'`（道路×水面湿段 → `pts` 沿路中线）或 `kind:'pair'`（`{a,b}` 跨江配对）。
- `pois[]` / `labels[]`：带 `blockId`（POI）与 `presetKey`（标注档位）。
- `country { blocks[], hamlets[] }` / `suburb { lanes, lots, blocks, parks, steles }` / `street { trees, crosswalks, channel:{flares,islands} }` / `palace { cx,cy,ang,side,w,d,plan }`。

## 4. 生成器版本

- `meta.generatorVersion = 4`（2026-12-26 续）：+ 人口生长（pop）+ 时代档（era：土城/残城/开城）+ 空块治理/围院自适应。
- `meta.generatorVersion = 3`：片区肌理场 + 城门骨架主干 + 双族巷网 + 片区用地/建筑形态分化 + 稳定 ID。
- 旧 v2（下标 ID、无 districts、全城同一街道场）仅历史文档可读，`normalizeCityDoc` 仍兼容。

## 5. 契约里明确“未做”的（别当成已有）

- 没有 cityDoc 原生编辑器（选/画曲线/画桥/画绿地/画房屋/局部重算围合面）；AreaMap 现有折线道路/描边区域只是投影层。
- 没有编辑合并策略（用户改过的 citydoc 对象重生成会被覆盖）；没有城市级 undo/redo 与图层显隐。
- 建筑仍是一宗地一矩形屋顶（没有 L/U 围合单体、没有合并/拆分地块）。
- 时代档只换了城郭/壕/塔/门/宫城有无/时代地名/配色；**时代专属地标建筑形体、开城现代楼、街宽时代倍率**尚未移植。
- 多城/跨城（跨区域道路、跨边界裁剪、城际连通）尚未做。
