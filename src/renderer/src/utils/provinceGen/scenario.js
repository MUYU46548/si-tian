// utils/provinceGen/scenario.js — cells 产物 → 产品数据形态（P5-a，2026-11-28）
//
// 为什么单独一层：cells 管线（cells/terrain/provinces/borders）是纯函数，
// 产品的省对象是 `{id, name, points:[{x,y}], kind, color}`、势力是 `{id,name,color}`、
// 高度图是 `{h, grid:{points,cellsX,cellsY,spacing}, shoreline}`。
// 直接把 cells 塞进 store 会让渲染层出现"第二套几何"（M1 明令禁止）；
// 这里把 cells 的几何**一次转成产品已有的形状**，渲染/编辑/导出照旧读产品形状，
// cells 只作为生成源与重生成凭据（`meta`）。
//
// 口径：
//   · 每个省 = 主环 points + 其余环 extraRings（洞/飞地）；
//   · 只导出"有格子的省"（种子被吃掉/空省不出现）；
//   · 归属 ownership 只写有主的省；海格不导出。
//
// 🔴 2026-12-09（用户：“没数据说明生成器没做”）：`heightmap` 不再只有 `{h, grid, shoreline}` ——
//    **气候（temp/prec/biome）与湖（lakes）必须在生成这一笔里一起产出**。
//    否则 cells 世界（我们真正在用的生成器）永远是“气温/降水/群系三档空白、河网与降水无关”。
//    实现一律复用既有单源：`utils/heightMath.js`（气候）与 `utils/lakes.js`（判湖 + 气候分档）。

import { buildClimateInputs, deriveLayers } from '../heightMath';
import { detectBasinLakes, classifyLakesByClimate } from '../lakes';
import { deriveCultureLayers } from '../cultureDerive';
import { buildPopThemes } from './popThemes.js';
import { computeProvinceAttributes } from './provinceAttributes.js';
import { lakeBoundaryRings } from './lakeRings.js';

/** 环面积绝对值（海区环排序用：外环最大，其余是岛屿/飞地洞） */
function ringAbsArea(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    if (!a || !b) continue;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/**
 * @param {object} o
 * @param {object} o.cells `buildCells` 产物
 * @param {object} o.terrain `buildTerrain` 产物
 * @param {object} o.provinces `growProvinces` 产物
 * @param {object} o.polities `growPolities` 产物
 * @param {object} o.rings `buildProvinceRings` 产物
 * @param {(i:number)=>string} o.provinceNameOf
 * @param {(k:number)=>string} o.polityNameOf
 * @param {(i:number)=>string} o.colorOfProvince
 * @param {(k:number)=>string} o.colorOfPolity
 * @param {object} [o.sea] `growSeaZones` 产物（2026-12-19：EU4 式海区：近海/远海）
 * @param {object} [o.seaRings] `buildSeaZoneGeometry` 的 `rings`（每海区多环）
 * @param {(k:number)=>string} [o.seaNameOf] 海区名（缺省“海域 N”）
 * @returns {{heightmap:object, terrain:Array, polities:Array, ownership:object, meta:object}}
 */
export function buildScenarioPayload(o) {
  const { cells, terrain, provinces, polities, rings } = o;
  if (!cells || !terrain || !provinces || !polities || !rings) {
    throw new Error('buildScenarioPayload: 缺少 cells/terrain/provinces/polities/rings');
  }
  const nameOfProv = o.provinceNameOf || ((i) => `新省 ${i + 1}`);
  const nameOfPol = o.polityNameOf || ((k) => `势力 ${k + 1}`);
  const colorOfProv = o.colorOfProvince || (() => '#8a8175');
  const colorOfPol = o.colorOfPolity || (() => '#9a5b4f');

  const outTerrain = [];
  const ownership = {};
  for (let p = 0; p < provinces.count; p++) {
    const rs = rings.rings[p];
    if (!rs || !rs.length) continue;                 // 空省不导出
    const main = rs[0];
    if (!main || main.length < 3) continue;
    const extraRings = rs.slice(1).filter((r) => r && r.length >= 3).map((r) => ({ points: r.slice(), preSmoothed: true }));
    const prov = {
      id: `cellprov_${p}`,
      name: nameOfProv(p),
      points: main.slice(),
      // 2026-12-10（用户：“线都跑出两条了，边界应该永远唯一”）：`rings` 来自 P2 的
      // “共边 → 接链 → 每条链只平滑一次 → 各省环由链拼出来”，两侧已经是同一串点；
      // 渲染端若再逐环 Chaikin，会把共边拆成两条。标记 preSmoothed，渲染端原样使用。
      preSmoothed: true,
      kind: 'land',
      color: colorOfProv(p),
    };
    if (extraRings.length) prov.extraRings = extraRings;
    outTerrain.push(prov);
    const pol = polities.polityOf[p];
    if (pol >= 0) ownership[prov.id] = `cellpol_${pol}`;
  }

  // ── 海区（2026-12-19，用户：“EU4 式的海洋省份（近海和远海等）”）──────────
  // 在陆地省之后追加 `kind:'sea'` 的省对象：id `cellsea_N`、`seaKind: 'coastal'|'deep'`。
  // 不进 ownership（海不是谁的领土）。环按面积从大到小排：第 1 环 = 外环（含图幅边），
  // 其余 = 岛屿/陆地造成的洞（evenodd 填色时真空）。
  const sea = o.sea && o.sea.count > 0 ? o.sea : null;
  const seaZoneIds = [];
  let seaCoastalZones = 0;
  let seaInlandZones = 0;
  let seaOpenZones = 0;
  if (sea && o.seaRings && Array.isArray(o.seaRings.rings)) {
    const nameOfSea = o.seaNameOf || ((k) => `海域 ${k + 1}`);
    for (let k = 0; k < sea.count; k++) {
      const rs = (o.seaRings.rings[k] || []).filter((r) => Array.isArray(r) && r.length >= 3);
      if (!rs.length) continue;
      rs.sort((a, b) => ringAbsArea(b) - ringAbsArea(a));
      const main = rs[0];
      const extraRings = rs.slice(1).map((r) => ({
        points: r.map((q) => ({ x: q.x, y: q.y })),
        preSmoothed: true,
      }));
      const sk = sea.kinds ? sea.kinds[k] : '';
      const prov = {
        id: `cellsea_${k}`,
        name: nameOfSea(k),
        points: main.map((q) => ({ x: q.x, y: q.y })),
        preSmoothed: true,
        kind: 'sea',
        // 属性三选一（2026-12-19 S1=B，不再有“离岸距离带”概念）
        seaKind: sk === 'coastal' || sk === 'inland' ? sk : 'open',
      };
      if (extraRings.length) prov.extraRings = extraRings;
      outTerrain.push(prov);
      seaZoneIds.push(prov.id);
      if (prov.seaKind === 'coastal') seaCoastalZones++;
      else if (prov.seaKind === 'inland') seaInlandZones++;
      else seaOpenZones++;
    }
  }

  const outPolities = [];
  for (let k = 0; k < polities.count; k++) {
    if (!polities.sizes || polities.sizes[k] <= 0) continue;
    outPolities.push({
      id: `cellpol_${k}`,
      name: nameOfPol(k),
      color: colorOfPol(k),
    });
  }

  const grid = {
    points: Array.from({ length: cells.count }, (_, i) => [cells.points[i * 2], cells.points[i * 2 + 1]]),
    cellsX: cells.cellsX,
    cellsY: cells.cellsY,
    spacing: cells.spacing,
  };
  // ── 气候与湖：**生成器必须一起产出**（2026-12-09 用户：“没数据说明生成器没做”）──────────
  // 旧口径这里只写 `{h, grid, shoreline}`，于是 cells 世界（也就是我们**真正在用的**那条生成器）
  // 生成出来永远没有气温 / 降水 / 群系 / 湖：
  //   · 画布上「气温 / 降水 / 卫星影像」三档是**空白**；
  //   · `buildRiverNetwork` 拿到的 `temp/prec/biome` 全是 undefined → 河网与气候无关
  //     （`generateCellsProvinces` 里那行传参早就写好了，只是一直拿到 undefined）。
  // 现在把这三样在同一份地形上算出来（唯一实现 = `utils/heightMath.js`，与 Voronoi 那条路同一个函数），
  // 湖则复用 `utils/lakes.js`（判定 + 气候分档同一份，别在这里另写一套）。
  // 2026-12-31：负海拔内流盆地（terrain.depression）—— 原始 h 低于海平面，但它在 land 掩膜里是
  // 陆地（省份照常覆盖）。气候/群系/文化/人口这些派生层都按“h < SEA_LEVEL = 海”判陆海，
  // 所以派生时把盆地格的高度临时夹回海平面之上（+1），否则盆底会被判成海洋（biome=ocean）。
  // 落盘的 `heightmap.h` 仍是原始（带负海拔）那份。
  const basinMask = terrain.depression || null;
  let climateH = terrain.h;
  if (basinMask) {
    climateH = Float32Array.from(terrain.h);
    for (let i = 0; i < climateH.length; i++) {
      if (basinMask[i]) climateH[i] = Math.max(climateH[i], terrain.seaLevel + 1);
    }
  }
  const climate = buildClimateInputs(climateH, grid, {
    latitudeSpanDeg: Number.isFinite(o.latitudeSpanDeg) ? o.latitudeSpanDeg : undefined,
  });
  const derived = deriveLayers(
    climateH,
    grid.points,
    climate.lat ? (_pt, i) => climate.lat[i] : null,
    climate.ocean ? (_pt, i) => climate.ocean[i] : null,
  );
  // 湖：`buildTerrain` 已经把“被填平抬起来”的格标成 `lake=1`（判据 `filled > h + 0.5`），
  // 这里把它还原成 `detectBasinLakes` 要的 basins 形状，连通块/面积/水位仍由那一份实现决定。
  const basins = [];
  for (let i = 0; i < terrain.h.length; i++) {
    if (terrain.lake && terrain.lake[i]) {
      basins.push({ i, before: terrain.h[i], after: terrain.filled[i] });
    }
  }
  const rawLakes = detectBasinLakes(terrain.filled, basins, cells.cellsX, cells.cellsY, {});
  const lakeClimate = classifyLakesByClimate(rawLakes, derived.precipitation, {
    temp: derived.temperature,
  });
  // 2026-12-31（用户：“湖面是湖面”）：气候分类只用于盐湖/淡水标记，**不再丢湖**——
  // 省生成已按 terrain.lake 抠掉湖格；若这里把湖丢掉，那些格就变成无主的画布海色洞。
  // rawLakes 全部保留（climate 只把留下的湖标 saline）；湖面几何由 lakeBoundaryRings 给出。
  const climateByCells = new Map(lakeClimate.lakes.map((l) => [l.cells, l]));
  const lakesForMap = rawLakes.map((l) => climateByCells.get(l.cells) || l);
  // ── Pop/专题（2026-12-24）：土壤 / 流域 / 农业潜力 / 宜居度 + 人口承载 ──────────
  // 与气候、湖同一笔产出（手册 A5–A8）；数据层落盘到 heightmap，渲染层按同一份数组取色。
  // 生成路径有 terrain/cells（坡度、河流、湖、flowTo 最完整），重算路径只给 heightmap。
  const pop = buildPopThemes({
    cells, terrain: basinMask ? { ...terrain, h: climateH } : terrain,
    temp: derived.temperature,
    prec: derived.precipitation,
    moisture: derived.moisture,
    biome: derived.biome,
    lakes: lakesForMap,
    latitudeSpanDeg: climate.latitudeSpanDeg,
    seed: Number.isFinite(o.seed) ? o.seed : 7,
  });
  // ── 文化 / 宗教：**同一笔产出**（2026-12-09，用户：“没数据说明生成器没做”）──────────
  // 旧口径里这两层连“生成”这一步都没有：`utils/cultureDerive.js#deriveCultureLayers` 早就写好了
  // （纯函数、确定性、同一 seed 同结果），但**没有任何地方调用它** ——
  // 于是自建世界永远是“文化/宗教两档空白、省份没有文化、势力派生只能拿到 cultureId=0”。
  // 这里把它接在生成链路里：逐格通道 + 元数据 + 每省的文化/宗教摘要，一次算完。
  const culture = deriveCultureLayers({
    grid,
    h: climateH,
    seaLevel: terrain.seaLevel,
    terrain: outTerrain,
    params: {
      seed: Number.isFinite(o.seed) ? o.seed : 7,
      cultureCount: Number.isFinite(o.cultureCount) ? o.cultureCount : 6,
      religionCount: Number.isFinite(o.religionCount) ? o.religionCount : 4,
    },
  });
  // 2026-12-19：**写盘形状必须是普通数组** —— JSON.stringify(Float32Array) 会写成
  // {"0":…} 对象；重新打开后 base-map 工具的 `new Float32Array(hm.h)` 会得到长度 0
  // （一次涂抹清空整张高度图）。装载口另有 normalizeHeightmapChannels 兜底旧文件。
  const plain = (v) => (ArrayBuffer.isView(v) ? Array.from(v) : v);
  const heightmap = {
    h: plain(terrain.h),
    grid,
    shoreline: terrain.seaLevel,
    // 2026-12-19：地图范围（1 全球 / 0 局部）—— 渲染端据此决定是否把上下边标成南北极；
    // 缺字段的旧项目按“范围未知”处理（只画图框，不标极点）。
    mapScope: o.mapScope === 0 ? 0 : 1,
    // 🔴 三样都与高度同源同尺寸：画布按 kind 取色、河网按它算权重、群系档按它上图
    temp: plain(derived.temperature),
    prec: plain(derived.precipitation),
    biome: plain(derived.biome),
    // 文化 / 宗教：逐格通道（0 = 无主）+ 元数据列表（下标 1 起 = 列表位置，见 `heightmapChannels.js`）
    culture: plain(culture.cultureGrid),
    religion: plain(culture.religionGrid),
    cultures: culture.cultures,
    religions: culture.religions,
    // Pop/专题：土壤类型 / 肥力 / 流域编号与摘要 / 农业潜力 / 宜居度 / 人口承载
    soil: plain(pop.soil),
    soilFertility: plain(pop.soilFertility),
    // 河流掩膜随高度图落盘：重算派生时冲积土/农业/宜居仍能读到同一条河（不然重算一次河全“消失”）
    river: plain(terrain.river),
    // 2026-12-31：负海拔内流盆地掩膜（只有开了 inlandBasinDepth 才有这个键）：1 = 低于海平面的陆格
    ...(basinMask ? { depression: plain(basinMask) } : {}),
    basin: plain(pop.basin),
    basinCount: pop.basinCount,
    basinInfo: pop.basinInfo,
    agri: plain(pop.agri),
    habitability: plain(pop.habitability),
    popCapacity: plain(pop.popCapacity),
    // 2026-12-25（手册 A3/A9）：柯本气候带（下标 = KOPPEN_TYPES）与植被覆盖 0..100
    koppen: plain(pop.koppen),
    veg: plain(pop.veg),
    // 纬度跨度随这份高度图落盘：之后“重算派生图层”按同一个跨度算，
    // 否则“生成时 ±60°、重算时 ±90°”会让用户以为地形自己变了（静默不一致）。
    climateSpec: { latitudeSpanDeg: climate.latitudeSpanDeg },
  };
  // 分类后的湖只在**有条目**时才写这个键：空了就与“没有湖”同形状（老载荷不因此多一个空数组）
  // 每个湖附 `rings`（Voronoi 格边界接环）供矢量湖面 + 湖岸线绘制；旧项目没有此字段，
  // 仍走旧栅格渲染（不迁移）。
  if (lakesForMap.length) {
    heightmap.lakes = lakesForMap.map((lk) => {
      const rings = lakeBoundaryRings(cells, lk);
      return rings.length ? { ...lk, rings } : lk;
    });
  }
  // 每省的文化/宗教摘要（省份属性面板与“按文化分组建势力”都读这几个字段）
  for (const prov of outTerrain) {
    const pc = culture.provinceCulture[prov.id];
    if (!pc) continue;
    prov.cultureId = pc.cultureId;
    prov.culture = pc.culture;
    prov.cultureColor = pc.cultureColor;
    prov.religionId = pc.religionId;
    prov.religion = pc.religion;
    prov.religionColor = pc.religionColor;
  }
  // ── 省口径汇总（2026-12-24，问卷 S1=A / S2=A）──────────────────────────────
  // 省是玩法/统计的唯一单位；这里按 provinces.labels 把逐格自然地理汇总到省对象，
  // 并留下 provinceOf 供「重算派生图层」按同一份映射重算。不新建几何。
  const provAttrs = computeProvinceAttributes({
    labels: provinces.labels,
    heightmap,
    land: terrain.land,
    lake: terrain.lake,
    burgs: o.burgs || [],
  });
  heightmap.provinceOf = plain(provAttrs.provinceOf);
  for (const prov of outTerrain) {
    const a = provAttrs.attributes[prov.id];
    if (a) Object.assign(prov, a);
  }

  let landCells = 0;
  for (let i = 0; i < cells.count; i++) landCells += terrain.land[i];
  // 海岸环（来自同一批 cell 边）：产品用它画海岸描边/海深掩膜，
  // 与省界同源才不会出现「蓝线跟陆地轮廓各过各的」。
  const landFeatures = (o.coastRings || [])
    .filter((r) => r && r.length >= 3)
    .map((r) => ({ points: r.map((q) => ({ x: q.x, y: q.y })) }));
  return {
    heightmap,
    terrain: outTerrain,
    polities: outPolities,
    ownership,
    landFeatures,
    meta: {
      generator: 'cells',
      cells: cells.count,
      provinces: outTerrain.length,
      polities: outPolities.length,
      coastRings: landFeatures.length,
      landCells,
      seaZones: sea ? {
        total: seaZoneIds.length,
        coastal: seaCoastalZones,
        inland: seaInlandZones,
        open: seaOpenZones,
      } : null,
      width: cells.width,
      height: cells.height,
      spacing: cells.spacing,
      popThemes: pop.stats,
    },
  };
}
