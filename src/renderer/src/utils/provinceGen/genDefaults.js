// utils/provinceGen/genDefaults.js — cells 生成器的**全部可调参数**（2026-12-11）
//
// 🔴 为什么要有这个文件（用户 2026-12-11 的原话）：
//   「生成器本来就主要是给用户自己调参数，像《我的世界》创存档那样随便玩的，你居然写死，
//     那生成器里写死的东西不知道还有多少，这是极其严重的失误。」
//
// 所以这里把生成链上**每一个会影响观感的常数**收成一个对象：
//   · 原先是散落在 `cells.js` / `terrain.js` / `provinces.js` / `polities.js` / `scenarioEditing.js`
//     里的魔法数字（`0.78`、`1.12`、`0.16`、`26`、`1.25`…），改一个数要在四五个文件里找；
//   · 现在：**默认值只在这里写一次**，各生成器一律 `opts.xxx ?? DEFAULTS.xxx`；
//   · 加参数时只需要来这里加一行 + 在生成器里读一次，**不许**再在画法里写新常数。
//
// 判据：`unit/test_gen_params.js` —— 每个参数改一下，产物必须跟着变（“写了不生效”= 红）。
// 还没接 UI 的参数（`FmgPanel` 只暴露了最常用的几个）在这里标 `ui: false`，
// 表示“能传、但面板还没给控件”，不是“没实现”。

export const CELLS_GEN_DEFAULTS = Object.freeze({
  // ── 规模 ───────────────────────────────────────────────────────────────
  provinces: 5000,            // 省数
  polities: 300,              // 势力数
  cellsPerProvince: 12,       // 每省约多少格（**决定地形精度**：越大=细节越细=越慢）
  minCells: 24000,            // 全图最少格数（再少海深/海岸会糊成色雾）
  seed: 7,

  // ── 陆地轮廓 ───────────────────────────────────────────────────────────
  landRatio: 0.40,            // 陆地占比
  coreAmp: 0.80,              // 大陆核权重（核给大陆）
  detailAmp: 2.4,             // 海岸细节权重（细节给海湾/半岛）
  warpFreq: 2.4,              // 域扭曲频率
  detailFreq: 4.2,            // 海岸细节频率
  edgeClose: 0.10,            // 图幅边缘闭合带宽（占短边比例）
  edgeSink: 4.0,              // 边缘闭合的压深强度（越大 = 越顶不出图幅）
  // 2026-12-19（用户反馈：大世界像被矩形切出来、高纬不碎、局部图陆地应可顶满边界）：
  mapScope: 1,                // 1 = 全球地图（四边留海 + 高纬破碎）；0 = 局部地图（不强制留海，陆地可顶满边界）
  edgeWobble: 0.8,            // 全球图边缘留海带的噪声扰动（0 = 矩形直边带；越大海岸越不像矩形）
  polarFragBand: 0.16,        // 高纬破碎带宽度（占图幅高度比例；上下各一条）
  polarFragAmp: 3,            // 高纬破碎强度（群岛/峡湾程度；0 = 不碎）
  blobCountMin: 3,            // 大陆核个数下限
  blobCountSpan: 3,           // 大陆核个数浮动范围
  blobSizeAmp: 0.12,          // 大陆核半径（占图幅宽度的基数）
  blobSizeSpan: 0.09,         // 大陆核半径浮动
  blobAspect: 0.62,           // 大陆核纵横比基数（1 = 正圆）
  blobAspectSpan: 0.55,       // 大陆核纵横比浮动

  // ── 高度 ───────────────────────────────────────────────────────────────
  relief: 1,                  // 起伏强度（1 = 高度标尺 20..100 拉满）
  heightCurve: 1.25,          // 高度曲线：h = SEA + t^curve × 80（越大 = 低地更平、山地更陡）
  // 2026-12-19（用户看地形图：“海拔明显太低不够崎岖”）：默认 0 = 纯缓坡，cells 新世界的
  // 陆地中位只有 30.7（旧项目 35.1）、p90 50.5（旧 59.4）→ 默认给 32：p50 38.7 / p90 64.2 /
  // std 15.9 / mean|dh| 1.87（旧项目 p90 59.4 / std 15.6）。用户仍可在 FmgPanel「山脊」0~80
  // 自调（0 仍可回到纯缓坡）。
  ridgeAmp: 32,               // **山脊幅度**（0 = 纯缓坡；越大山脉越明显）
  ridgeFreq: 7.5,             // 山脊频率（越大 = 山脊越密）
  ridgeBias: 0.45,            // 山脊偏置（0.5 = 脊谷等宽；越小 = 脊越粗）
  ridgeInlandOnly: 1,         // 1 = 山脊只按大陆核加权生长（海岸不出尖山）

  // ── 板块构造（2026-12-23，结构照 Cartographer MIT 板块段；见 plates.js）──────
  plateCount: 8,              // 板块数（0 = 关；>=3 时按板块构造塑造大陆/造山/裂谷；默认 8 = 有山脉/裂谷/板块偏置）
  plateMountains: 1,          // 汇聚边界造山强度（乘数；0 = 不加山）
  plateRifts: 1,              // 离散边界裂谷强度（乘数；0 = 不刻谷）
  plateBias: 1,               // 大陆/海洋板块偏置强度（0 = 板块只造山、不改海陆分布；1 = 大陆板块吸陆、海洋板块多海）
  plateWarp: 1,               // 板块边界扭曲强度（0 = 直 Voronoi 边）

  // ── 水系 ───────────────────────────────────────────────────────────────
  riverFlux: 20,              // 河源阈值（归一化汇流）
  riverFluxBonus: 90,         // 落库前的额外阈值（与渲染同一份河网实现）
  // 2026-12-23：河网阈值“解耦”（复用 `fmg/rivers.js` 已有的 minDrainageArea / minSourceRise，
  // 不再另写阈值公式）。**默认 140 世界单位²**：≈ 旧 flux 阈值（30+riverFluxBonus=120）在
  // 1600×1000 / 24k 格默认图上的等价物；0 = 回到 flux 阈值（旧口径）。
  // 为什么换：成河阈值按“汇水物理面积”之后，同图三档分辨率（12k/24k/48k）按**物理面积**算的
  // 河密度 0.00116 / 0.00122 / 0.00136 条每单位²（±8%）；旧 flux 口径同口径是 0.00067 / 0.00124 /
  // 0.00219（3.2×漂）—— 探针见 build/round-1223-couple/probe6.mjs。
  riverMinDrainageArea: 140,  // 成河汇水面积阈值（世界单位²；0 = 不用，走 flux 阈值）
  riverMinSourceRise: 0,      // 河源必须高出海面的高度点（0 = 不用）
  // 2026-12-23（P2 侵蚀层接入 cells）：河成侵蚀（复用 utils/terrainErosion.js#erodeTerrain）。
  // 0 = 关（默认，产物与旧版逐字节一致）；>0 才在 terrain.h 上跑 N 轮下切 + V 谷 + 坡面松弛。
  // 实测（验收-20261205 / 23912 格）：2~6 轮会把陆格平均高度降 0.4~1.0、河流更少；扇状度
  // 0.766→0.748（−0.018）、最长源—海路径 1004→761~887（回退）——默认不改，等用户按需开。
  erodeIterations: 0,         // 侵蚀轮数（0..6；terrainErosion 内部夹到 6）
  erodeStrength: 2.8,         // 侵蚀强度（每轮下切幅度；仅 erodeIterations>0 生效）
  // 2026-12-23（P2 第二刀）：**构造抬升 × 河流侵蚀耦合**（`coupledErosion.js`，Cartographer
  // MIT 结构）。与上面 3.5 的“后处理侵蚀”是两层：这一层把板块抬升与河流下切放进同一循环，
  // 填洼→最陡下降→汇水面积→隐式解 dh/dt = U − K·A^m·S→坡面扩散。
  // 2026-12-23 用户拍板：**40 轮转默认**（0 = 关，旧输出逐字节不变）；其余 0.12 / 0.02 / 0.08。
  // 探针读数见 build/round-1223-couple/。只改陆格：海格仍 12、陆地集合不变。
  upliftErosionIterations: 40, // 耦合侵蚀轮数（0 = 关；0..200；默认 40）
  upliftErosionRate: 0.12,    // 每轮抬升量（高度点；板块 uplift 场叠加在基础抬升上）
  upliftErosionK: 0.02,       // 侵蚀系数 K（f = K·A^m / d；越大切得越快、山越低）
  upliftErosionDiffusion: 0.08, // 坡面扩散系数（越大山脊越圆、谷越平）

  // ── 聚落（2026-12-23；Cartographer makeLabels 城市评分 + 最小间距结构）─────
  settlementDensity: 1,       // 城镇密度：城镇目标数 = 陆地格数 / 300 × density；0 = 不生成聚落
  settlementSpacing: 5,       // 城镇最小间距（× 格距）；越大越稀

  // ── 道路 / 航线（2026-12-23；Cartographer roads.ts 结构：A* + 最近城 MST + 捷径 + 海路）──
  roadDensity: 1,             // 陆路密度：0 = 不生成陆路；候选最近城数 = round(4 × density)
  seaLanes: 1,                // 1 = 生成跨陆块 + 同陆块沿海海路；0 = 关

  // ── 省形 ───────────────────────────────────────────────────────────────
  borderNoise: 0.16,          // 省界噪声 = spacing × 该值
  borderSmooth: 2,            // 边界平滑层数

  // ── 海洋分区（2026-12-19，S1=B：海省 = 完整大多边形，不按离岸距离分带）────
  // 每省只标属性 seaKind：coastal（邻陆）/ inland（内水）/ open（开阔洋面）
  seaZoneArea: 6,             // 每个海区约等于几个陆地省的面积（0 = 不生成海区）
  // 2026-12-21（用户：“EU4 中是非常平直的多边形”）：海-海分界的直线化容差 = spacing × 该值
  // （链级 RDP；0 = 不简化，保留格边碎齿）。只作用于海—海内部界，海岸链不动。
  seaBorderStraight: 1.25,
  // 2026-12-31（用户：内陆海区不保留；需要水时用户自己开编辑器画）：
  // 所有不与图幅外海连通的封闭水域都在生成时填成陆地，不再产生 seaKind='inland' 海区。
  // 放在水文（填洼/湖/坡度/汇流/河）全算完之后填：lake/river/flux 逐格不变。
  // 1 = 填（默认）；0 = 保留旧口径的内陆海（仅调试/对照用）。
  fillInlandSeas: 1,
  // 2026-12-31（用户：“高的山太高…平原太平…另外好像目前还没发现负数海拔的盆地”）：
  // 内陆洼地深度（>0）：在远离海岸的内陆低地造一个**低于海平面**的内流盆地
  // （海面 20 → 盆底 20−深度；形如碗，边缘回到海面）。land 掩膜保持陆地、lake 不变，
  // h 是“真实地形”可以低于海面；filled/river/slope 仍按排水面算。0 = 关（旧输出逐字节不变）。
  inlandBasinDepth: 0,

  // ── 势力与配色 ─────────────────────────────────────────────────────────
  strengthBias: 1,            // 1 = 加权生长（少数大国 + 大量小国）；0 = 等速
  unowned: 0,                 // 无主省比例（0 = 全归属）
  colorDim: 0.78,             // 势力色压明度
  colorSat: 1.12,             // 势力色提饱和
});

/** 取参数：`opts` 优先，缺省回落 DEFAULTS；数值型统一走这里，避免各处 `Number(x) || d` 把 0 当空 */
export function genParam(opts, key) {
  const v = opts ? opts[key] : undefined;
  if (Number.isFinite(v)) return Number(v);
  return CELLS_GEN_DEFAULTS[key];
}

/** 一次取一组（给生成器入口用，返回新对象，不共享可变状态） */
export function genParams(opts, keys) {
  const out = {};
  for (const k of keys) out[k] = genParam(opts, k);
  return out;
}

/**
 * 参数面板元数据（2026-12-23 · 用户：“生成器参数尽量全部暴露，用户可以自己随便玩”）。
 * 每个 CELLS_GEN_DEFAULTS 键都在这里有一条（label / group / 范围 / 提示），FmgPanel 的
 * “高级参数（cells 生成省）”按组渲染；`basic: true` = 已在面板主行有控件，不在高级里重复；
 * `auto: true` = 留空时按地图面积/省数自动（provinces / polities）。
 * 判据：scripts/tests/unit/test_gen_params_ui.js —— DEFAULTS 每个键都必须有 meta，且面板全传。
 */
export const GEN_PARAM_META = [
  // 规模
  { key: 'provinces', group: '规模', label: '省数', min: 50, max: 20000, step: 50, auto: true, hint: '留空 = 按地图面积自动（默认）' },
  { key: 'polities', group: '规模', label: '势力数', min: 1, max: 2000, step: 1, auto: true, hint: '留空 = 按省数自动（默认）' },
  { key: 'cellsPerProvince', group: '规模', label: '每省格数', basic: true },
  { key: 'minCells', group: '规模', label: '最少格数', min: 1000, max: 200000, step: 1000, hint: '全图最少格数；太小海岸/海深会糊' },
  { key: 'seed', group: '规模', label: '种子', basic: true },
  // 陆地轮廓
  { key: 'landRatio', group: '陆地轮廓', label: '陆地占比', min: 0.05, max: 0.9, step: 0.01, hint: '海洋/陆地比例' },
  { key: 'coreAmp', group: '陆地轮廓', label: '大陆核权重', min: 0, max: 2, step: 0.05, hint: '核给大陆；越大越成整块大陆' },
  { key: 'detailAmp', group: '陆地轮廓', label: '海岸细节', min: 0, max: 6, step: 0.1, hint: '细节给海湾/半岛；越大越碎' },
  { key: 'warpFreq', group: '陆地轮廓', label: '域扭曲频率', min: 0.2, max: 8, step: 0.1 },
  { key: 'detailFreq', group: '陆地轮廓', label: '海岸细节频率', min: 0.5, max: 10, step: 0.1 },
  { key: 'edgeClose', group: '陆地轮廓', label: '图幅留海带宽', min: 0.02, max: 0.3, step: 0.01, hint: '全球地图四边留海带的宽度（占短边比例）' },
  { key: 'edgeSink', group: '陆地轮廓', label: '边缘压深', min: 0, max: 12, step: 0.5, hint: '越大越顶不出图幅' },
  { key: 'mapScope', group: '陆地轮廓', label: '范围', basic: true },
  { key: 'edgeWobble', group: '陆地轮廓', label: '边缘摆动', min: 0, max: 2, step: 0.05, hint: '0 = 矩形直边带；越大海岸越不像矩形' },
  { key: 'polarFragBand', group: '陆地轮廓', label: '高纬破碎带宽', min: 0, max: 0.4, step: 0.01 },
  { key: 'polarFragAmp', group: '陆地轮廓', label: '高纬破碎强度', min: 0, max: 8, step: 0.5, hint: '群岛/峡湾程度；0 = 不碎' },
  { key: 'blobCountMin', group: '陆地轮廓', label: '大陆核个数下限', min: 1, max: 12, step: 1 },
  { key: 'blobCountSpan', group: '陆地轮廓', label: '大陆核浮动范围', min: 0, max: 12, step: 1 },
  { key: 'blobSizeAmp', group: '陆地轮廓', label: '大陆核半径', min: 0.02, max: 0.4, step: 0.01, hint: '占图幅宽度的基数' },
  { key: 'blobSizeSpan', group: '陆地轮廓', label: '大陆核半径浮动', min: 0, max: 0.3, step: 0.01 },
  { key: 'blobAspect', group: '陆地轮廓', label: '大陆核纵横比', min: 0.1, max: 1, step: 0.02, hint: '1 = 正圆' },
  { key: 'blobAspectSpan', group: '陆地轮廓', label: '纵横比浮动', min: 0, max: 0.8, step: 0.02 },
  // 板块构造（2026-12-23；Cartographer MIT 结构，plates.js）
  { key: 'plateCount', group: '板块构造', label: '板块数', min: 0, max: 24, step: 1, hint: '0 = 关；>=3 按板块构造塑造大陆/造山/裂谷（Cartographer MIT 结构）' },
  { key: 'plateMountains', group: '板块构造', label: '造山强度', min: 0, max: 2, step: 0.05, hint: '汇聚边界造山乘数；0 = 不加山' },
  { key: 'plateRifts', group: '板块构造', label: '裂谷强度', min: 0, max: 2, step: 0.05, hint: '离散边界裂谷乘数；0 = 不刻谷' },
  { key: 'plateBias', group: '板块构造', label: '陆洋板块偏置', min: 0, max: 2, step: 0.05, hint: '大陆/海洋板块偏置强度；0 = 板块只造山、不改海陆分布' },
  { key: 'plateWarp', group: '板块构造', label: '边界扭曲', min: 0, max: 2, step: 0.05, hint: '板块边界扭曲强度；0 = 直 Voronoi 边' },
  // 高度
  { key: 'relief', group: '高度', label: '起伏', basic: true },
  { key: 'heightCurve', group: '高度', label: '高度曲线', min: 0.5, max: 3, step: 0.05, hint: '越大 = 低地更平、山地更陡' },
  { key: 'ridgeAmp', group: '高度', label: '山脊幅度', basic: true },
  { key: 'ridgeFreq', group: '高度', label: '山脊频率', min: 1, max: 20, step: 0.5, hint: '越大山脊越密' },
  { key: 'ridgeBias', group: '高度', label: '山脊偏置', min: 0.1, max: 0.9, step: 0.05, hint: '0.5 = 脊谷等宽；越小脊越粗' },
  { key: 'ridgeInlandOnly', group: '高度', label: '山脊只在内陆', options: [{ v: 1, t: '是' }, { v: 0, t: '否' }], hint: '1 = 只按大陆核加权；海岸不出尖山' },
  // 水系
  { key: 'riverFlux', group: '水系', label: '河源阈值', min: 1, max: 100, step: 1, hint: '归一化汇流阈值；越大河越少' },
  { key: 'riverFluxBonus', group: '水系', label: '落库阈值', min: 0, max: 400, step: 10, hint: '落库前额外阈值（与渲染同一份河网）；仅“成河汇水面积=0”时生效（旧 flux 口径）' },
  { key: 'riverMinDrainageArea', group: '水系', label: '成河汇水面积', min: 0, max: 100000, step: 50, hint: '世界单位²；默认 140（≈旧 flux120 的等价物，换分辨率河密度不漂）；0 = 用 flux 阈值（旧口径）' },
  { key: 'riverMinSourceRise', group: '水系', label: '河源高出海面', min: 0, max: 40, step: 0.5, hint: '高度点；0 = 不限制（海边平地也可起河）' },
  { key: 'erodeIterations', group: '水系', label: '侵蚀轮数', min: 0, max: 6, step: 1, hint: '0 = 关（默认，旧输出逐字节不变）；>0 下切 + V 谷 + 坡面松弛' },
  { key: 'erodeStrength', group: '水系', label: '侵蚀强度', min: 0.5, max: 6, step: 0.1, hint: '仅侵蚀轮数>0 生效' },
  { key: 'upliftErosionIterations', group: '抬升侵蚀耦合', label: '耦合轮数', min: 0, max: 200, step: 1, hint: '默认 40 轮；0 = 关（旧输出逐字节不变）。把板块抬升与河流下切放进同一循环' },
  { key: 'upliftErosionRate', group: '抬升侵蚀耦合', label: '抬升速率', min: 0, max: 0.4, step: 0.01, hint: '每轮抬升量（高度点）；越大山越高、谷越深' },
  { key: 'upliftErosionK', group: '抬升侵蚀耦合', label: '侵蚀系数 K', min: 0.001, max: 0.2, step: 0.001, hint: '越大切得越快、山越低' },
  { key: 'upliftErosionDiffusion', group: '抬升侵蚀耦合', label: '坡面扩散', min: 0, max: 0.4, step: 0.01, hint: '越大山脊越圆、谷越平' },
  // 聚落
  { key: 'settlementDensity', group: '聚落', label: '聚落密度', min: 0, max: 5, step: 0.1, hint: '城镇数 ≈ 陆地格数 / 300 × 密度；0 = 不生成聚落（首都也不生成）' },
  { key: 'settlementSpacing', group: '聚落', label: '聚落最小间距', min: 1, max: 30, step: 0.5, hint: '× 格距；越大城镇越稀' },
  // 道路航线
  { key: 'roadDensity', group: '道路航线', label: '道路密度', min: 0, max: 5, step: 0.1, hint: '候选最近城数 = round(4×密度)；0 = 不生成陆路（A* 最小生成树 + 捷径）' },
  { key: 'seaLanes', group: '道路航线', label: '海路', options: [{ v: 1, t: '生成' }, { v: 0, t: '不生成' }], hint: '跨陆块港口航线 + 同陆块沿海航线（海路比陆路短 ≥10% 才连；港口多源 Dijkstra + 陆块 MST）' },
  // 省形
  { key: 'borderNoise', group: '省形', label: '省界噪声', min: 0, max: 1, step: 0.02, hint: '= 格距 × 该值' },
  { key: 'borderSmooth', group: '省形', label: '边界平滑层数', min: 0, max: 6, step: 1 },
  // 海洋
  { key: 'seaZoneArea', group: '海洋', label: '海区面积倍数', min: 0, max: 20, step: 1, hint: '每个海区约等于几个陆地省的面积；0 = 不生成海区' },
  { key: 'seaBorderStraight', group: '海洋', label: '海界拉直容差', min: 0, max: 5, step: 0.05, hint: '0 = 不简化；只作用海-海内部界，海岸链不动' },
  { key: 'fillInlandSeas', group: '海洋', label: '填平内陆海', min: 0, max: 1, step: 1, hint: '1 = 不与图幅外海连通的内陆水域全部填成陆地（默认；不再生成 inland 海区）；0 = 保留旧口径（仅对照）' },
  { key: 'inlandBasinDepth', group: '海洋', label: '内陆洼地深度', min: 0, max: 12, step: 1, hint: '>0 = 在内陆低地造一个低于海平面的内流盆地（海面 20 → 盆底 20−深度，碗形边缘回海面）；0 = 关（默认）' },
  // 势力与配色
  { key: 'strengthBias', group: '势力配色', label: '势力生长偏置', min: 0, max: 1, step: 0.05, hint: '1 = 加权生长（少数大国+大量小国）；0 = 等速' },
  { key: 'unowned', group: '势力配色', label: '无主比例', basic: true },
  { key: 'colorDim', group: '势力配色', label: '颜色压暗', min: 0.4, max: 1, step: 0.02 },
  { key: 'colorSat', group: '势力配色', label: '颜色提饱和', min: 0.6, max: 1.8, step: 0.02 },
];
