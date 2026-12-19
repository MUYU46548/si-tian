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
  blobCountMin: 3,            // 大陆核个数下限
  blobCountSpan: 3,           // 大陆核个数浮动范围
  blobSizeAmp: 0.12,          // 大陆核半径（占图幅宽度的基数）
  blobSizeSpan: 0.09,         // 大陆核半径浮动
  blobAspect: 0.62,           // 大陆核纵横比基数（1 = 正圆）
  blobAspectSpan: 0.55,       // 大陆核纵横比浮动

  // ── 高度 ───────────────────────────────────────────────────────────────
  relief: 1,                  // 起伏强度（1 = 高度标尺 20..100 拉满）
  heightCurve: 1.25,          // 高度曲线：h = SEA + t^curve × 80（越大 = 低地更平、山地更陡）
  ridgeAmp: 0,                // **山脊幅度**（0 = 纯缓坡、与旧世界完全一致；调大才长山脉）
  ridgeFreq: 7.5,             // 山脊频率（越大 = 山脊越密）
  ridgeBias: 0.45,            // 山脊偏置（0.5 = 脊谷等宽；越小 = 脊越粗）
  ridgeInlandOnly: 1,         // 1 = 山脊只按大陆核加权生长（海岸不出尖山）

  // ── 水系 ───────────────────────────────────────────────────────────────
  riverFlux: 20,              // 河源阈值（归一化汇流）
  riverFluxBonus: 90,         // 落库前的额外阈值（与渲染同一份河网实现）

  // ── 省形 ───────────────────────────────────────────────────────────────
  borderNoise: 0.16,          // 省界噪声 = spacing × 该值
  borderSmooth: 2,            // 边界平滑层数

  // ── 海洋分区（2026-12-19：EU4 式海省 —— 近海 / 远海）──────────────────
  seaCoastalDepth: 3,         // 离岸多少格以内算“近海”（BFS 步数；其余 = 远海）
  seaZoneArea: 18,            // 每个海区约等于几个陆地省的面积（0 = 不生成海区）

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
