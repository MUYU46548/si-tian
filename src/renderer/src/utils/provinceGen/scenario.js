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
    const extraRings = rs.slice(1).filter((r) => r && r.length >= 3).map((r) => ({ points: r.slice() }));
    const prov = {
      id: `cellprov_${p}`,
      name: nameOfProv(p),
      points: main.slice(),
      kind: 'land',
      color: colorOfProv(p),
    };
    if (extraRings.length) prov.extraRings = extraRings;
    outTerrain.push(prov);
    const pol = polities.polityOf[p];
    if (pol >= 0) ownership[prov.id] = `cellpol_${pol}`;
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
  const heightmap = {
    h: terrain.h,
    grid,
    shoreline: terrain.seaLevel,
  };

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
      width: cells.width,
      height: cells.height,
      spacing: cells.spacing,
    },
  };
}
