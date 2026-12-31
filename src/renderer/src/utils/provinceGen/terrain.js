// utils/provinceGen/terrain.js — cell 上的地形场（P1，2026-11-28）
//
// 口径（与 M1=A / S1=C 一致）：
//   cells 是唯一底座 → 地形必须**逐格**给出，而不是先画一张栅格再去采样。
//   本模块只做四件纯函数的事：噪声高程 → 海平面 → 填洼 → 坡度/流向/汇流。
//   侵蚀与河网渲染在后续步骤接（`terrainErosion` 与 P1.3），这里先把"地形骨架"定下来。
//
// 结构参照 Azgaar FMG：cells 上有 h（0..100、海平面 20）、洼地填平、按高程降序累计汇流。
// **代码自写**：噪声用值噪声 fBm（不是 simplex）、填洼用 priority-flood 最小堆、
// 汇流用"降序累加 + 最陡下降"，没有复制上游实现。
//
// 输出的 `filled` 与 `h` 刻意分开：
//   · h 是"真实地形"（有洼地，湖会积水）；
//   · filled 是"填平后的排水面"（保证每条河都能走出去）；
//   渲染与省生长用 h，汇流/河用 filled —— 与 FMG 的 cells.h / 排水面的分工同型。

import { MinHeap } from './heap.js';
import { genParam } from './genDefaults.js';
import { erodeTerrain } from '../terrainErosion.js';
import { coupledErosion } from './coupledErosion.js';
import { clamp, smoothstep, hash2, fbm, fbmDev } from './noise.js';
import { buildPlateField } from './plates.js';
import { detectBasinLakes } from '../lakes.js';

/** 海平面（与司天既有高度标尺一致：0..100，海平面 20） */
export const SEA_LEVEL = 20;

/** 高度上封顶：高段线性压缩、只到 99.5（2026-12-31，用户：“左上角那个三角形山还是忍俊不禁”） */
// 旧版 `h[i] = clamp(hh, SEA_LEVEL, 100)` 把 hh>100 的整片格硬切成 100 的平顶高原 →
// 峰顶形状像一个三角形（scene-cells 实测 4053 格卡在 100）。改成**按本图实际最高点做线性压缩**：
// 92 以下原样，92..maxRaw 线性映射到 92..99.5。为什么不用 `u/(1+u)` 渐近 100：渐近线附近
// 一堆 99.99x 被 store 的 `Math.round(h*100)/100` 抬回 100.00，实测仍有 335 格卡 100（sample-72-hires3）。
const HEIGHT_TOP = 99.5;
const HEIGHT_KNEE = 92;
export function softHeightCeiling(v, maxRaw = HEIGHT_KNEE + 1) {
  const x = Math.max(SEA_LEVEL, Number(v) || 0);
  if (x <= HEIGHT_KNEE) return x;
  const hi = Math.max(HEIGHT_KNEE + 1e-6, Number(maxRaw) || 0);
  const u = Math.min(1, (x - HEIGHT_KNEE) / (hi - HEIGHT_KNEE));
  return HEIGHT_KNEE + (HEIGHT_TOP - HEIGHT_KNEE) * u;
}

/**
 * 在 cells 上生成地形骨架。
 *
 * @param {object} cells `buildCells` 的产物
 * @param {object} [o]
 * @param {number|string} [o.seed=1]
 * @param {number} [o.landRatio=0.35] 目标陆地占比（按分位数命中，不靠平移）
 * @param {number} [o.relief=1] 陆地起伏强度（1 = 100 标尺拉满）
 * @param {number} [o.riverFlux=20] 河源阈值（归一化汇流量）
 * @param {number} [o.fillInlandSeas=1] 1 = 不贴图幅边的封闭水域全部填成陆地（不保留 inland 海区）；0 = 旧口径
 * @returns {{h:Float32Array, filled:Float32Array, land:Uint8Array, slope:Float32Array,
 *   flux:Float64Array, fluxUnits:Float32Array, flowTo:Int32Array, lake:Uint8Array, river:Uint8Array,
 *   seaLevel:number, stats:object}}
 */
export function buildTerrain(cells, o = {}) {
  const t0 = Date.now();
  const n = cells.count;
  if (!n) throw new Error('buildTerrain: cells 为空');
  const width = cells.width;
  const height = cells.height;
  const spacing = cells.spacing;
  const seed = o.seed == null ? 1 : o.seed;
  const landRatio = clamp(Number(o.landRatio) || 0.35, 0.02, 0.95);
  const relief = Number.isFinite(o.relief) ? Number(o.relief) : 1;
  const riverFlux = Number.isFinite(o.riverFlux) ? Number(o.riverFlux) : 20;
  // 2026-12-11：以下全部来自 `genDefaults.js`（用户：「生成器本来就主要是给用户自己调参数，
  // 像《我的世界》创存档那样随便玩的，你居然写死」—— 所以这些数一个都不许留在画法里）
  const coreAmp = genParam(o, 'coreAmp');
  const detailAmp = genParam(o, 'detailAmp');
  const warpFreq = genParam(o, 'warpFreq');
  const detailFreq = genParam(o, 'detailFreq');
  const edgeClose = Math.max(0.02, genParam(o, 'edgeClose'));
  const edgeSink = genParam(o, 'edgeSink');
  // 2026-12-19（用户：陆地有明显矩形框 / 高纬应破碎 / 局部图陆地直接顶满边界）
  const mapScope = genParam(o, 'mapScope') ? 1 : 0;    // 1 = 全球，0 = 局部
  const edgeWobble = genParam(o, 'edgeWobble');
  const polarFragBand = Math.max(0, genParam(o, 'polarFragBand'));
  const polarFragAmp = Math.max(0, genParam(o, 'polarFragAmp'));
  const blobCountMin = Math.max(1, Math.round(genParam(o, 'blobCountMin')));
  const blobCountSpan = Math.max(0, Math.round(genParam(o, 'blobCountSpan')));
  const blobSizeAmp = genParam(o, 'blobSizeAmp');
  const blobSizeSpan = genParam(o, 'blobSizeSpan');
  const blobAspect = genParam(o, 'blobAspect');
  const blobAspectSpan = genParam(o, 'blobAspectSpan');
  const heightCurve = Math.max(0.2, genParam(o, 'heightCurve'));
  const ridgeAmp = genParam(o, 'ridgeAmp');
  const ridgeFreq = Math.max(0.5, genParam(o, 'ridgeFreq'));
  const ridgeBias = genParam(o, 'ridgeBias');
  const ridgeInlandOnly = genParam(o, 'ridgeInlandOnly') ? 1 : 0;
  // ── 板块构造（2026-12-23；默认见 genDefaults.plateCount）────────────────────
  // 结构参照 Cartographer（MIT）板块段；`plateCount <= 0` 时 buildPlateField 返回 null，
  // 后面的 score/h 一个点都不动 → 关掉 = 旧输出逐字节一致（见 unit/test_plate_tectonics.js）。
  const plateCount = Math.round(genParam(o, 'plateCount'));
  const plateWarp = genParam(o, 'plateWarp');
  const plateBias = genParam(o, 'plateBias');
  const plateMountains = genParam(o, 'plateMountains');
  const plateRifts = genParam(o, 'plateRifts');
  const PLATE_BIAS_SCALE = 1.5;
  const PLATE_UPLIFT_SCALE = 36;
  const PLATE_RIFT_SCALE = 14;

  const px = (i) => cells.points[i * 2];
  const py = (i) => cells.points[i * 2 + 1];

  // ── 1. 大陆核（椭圆）+ 域扭曲细节 + 覆盖率校准 + 边缘乘性闭合 ──────────
  // 三次原型的教训（2026-11-28，别再来一遍）：
  //   ① 只用噪声 + 边缘衰减 → 海岸贴着图幅方框（等值线成了矩形）；
  //   ② 只用椭圆核 + 核外噪声 → 核覆盖率不足时，分位阈值落到 0，"核外"也判成陆；
  //   ③ 边缘只减常数 → 高噪声区仍能顶穿边界。
  // 现在：核决定大陆、噪声只做海岸细节、**先把核放大到覆盖率足够**、边缘用乘性闭合。
  const seedN = typeof seed === 'number' ? seed : 1;
  const hash01 = (k) => hash2(k, 0, seedN);
  const plates = plateCount > 0
    ? buildPlateField(cells, { seed: seedN, plateCount, landRatio, plateWarp })
    : null;
  const blobCount = blobCountMin + Math.floor(hash01(101) * (blobCountSpan + 1));
  const blobs = [];
  for (let k = 0; k < blobCount; k++) {
    for (let tryIdx = 0; tryIdx < 40; tryIdx++) {
      const u = hash01(200 + k * 40 + tryIdx * 3);
      const v = hash01(201 + k * 40 + tryIdx * 3);
      const s = hash01(202 + k * 40 + tryIdx * 3);
      const rx = width * (blobSizeAmp + blobSizeSpan * s);
      const ry = rx * (blobAspect + blobAspectSpan * hash01(203 + k * 40 + tryIdx * 3));
      const cx = width * (0.16 + 0.68 * u);
      const cy = height * (0.16 + 0.68 * v);
      let ok = true;
      for (const b of blobs) {
        const d = Math.hypot(cx - b.cx, cy - b.cy);
        if (d < Math.min(rx, ry) + Math.min(b.rx, b.ry) * 0.35) { ok = false; break; }
      }
      if (!ok) continue;
      blobs.push({ cx, cy, rx, ry });
      break;
    }
  }
  const maskAt = (x, y) => {
    let m = 0;
    for (let b = 0; b < blobs.length; b++) {
      const bl = blobs[b];
      const dx = (x - bl.cx) / bl.rx;
      const dy = (y - bl.cy) / bl.ry;
      const d2 = dx * dx + dy * dy;
      if (d2 < 1) {
        const g = 1 - d2;
        if (g > m) m = g;
      }
    }
    return m;
  };
  // 覆盖率校准：核至少覆盖 1.35×目标陆地占比（否则阈值会落到 0）
  for (let pass = 0; pass < 3; pass++) {
    let cover = 0;
    for (let i = 0; i < n; i++) if (maskAt(px(i), py(i)) > 0) cover++;
    const ratio = cover / n;
    if (ratio >= landRatio * 1.12 || !blobs.length) break;
    const scale = Math.min(1.35, Math.sqrt((landRatio * 1.2) / Math.max(1e-6, ratio)));
    for (const b of blobs) { b.rx *= scale; b.ry *= scale; }
  }

  const score = new Float64Array(n);
  const maskArr = new Float32Array(n);
  let maxScore = -Infinity;
  let minScore = Infinity;
  for (let i = 0; i < n; i++) {
    const x = px(i);
    const y = py(i);
    const nx = x / width;
    const ny = y / height;
    const wx = fbm(nx * warpFreq + 11.3, ny * warpFreq + 3.7, seedN + 1, 4) - 0.5;
    const wy = fbm(nx * warpFreq + 7.9, ny * warpFreq + 19.2, seedN + 2, 4) - 0.5;
    const detail = fbm(nx * detailFreq + wx * 0.9, ny * detailFreq + wy * 0.9, seedN + 3, 5) - 0.5;
    const mask = maskAt(x, y);
    maskArr[i] = mask;
    // 海岸由两者共同决定：核给大陆，细节给海湾/半岛。细节必须放大到与核同量级，
    // 否则 fBm 的方差太小（±0.1），海岸仍是一圈光滑椭圆（2026-11-28 前两版就是这样）。
    let v = mask * coreAmp + detail * detailAmp;
    if (plates) {
      // 板块偏置在高纬破碎带里淡出（2026-12-23）：否则板块把陆地吸成整块、高纬群岛/峡湾被压没
      // （test_map_scope m3 实测带内陆块 7→5）；海洋性高纬破碎由 polarFrag 自己管，两者别互相抵消。
      const latDist = Math.min(y, height - y) / height;
      const biasFade = (mapScope && polarFragBand > 0)
        ? smoothstep((latDist - polarFragBand) / Math.max(1e-6, polarFragBand)) : 1;
      v += plates.bias[i] * plateBias * PLATE_BIAS_SCALE * biasFade;
    }
    if (mapScope) {
      // 全球图（2026-12-19 返工）：原来 edgeDist 无噪声 → 四边永远留一圈等宽海带，
      // 陆地被切出一个明显矩形框（实测顶陆 y p25/p50/p75 = 76.9/81.6/86.2）。
      // 现在：岸线离图幅的距离沿图幅摆动（帧边处 wobbleScale=0 → 仍强制是海，不会顶穿），
      // 往内才放开；越靠极点越碎（高纬群岛/峡湾，见下）。
      const edgeDist = Math.min(x, width - x, y, height - y) / Math.min(width, height);
      // 两个尺度叠加：低频决定哪一段海岸离图幅远、哪一段近；中频出小海湾/岬角
      const edgeNoise = fbmDev(fbm(nx * 2.6 + 11.3, ny * 2.6 + 19.7, seedN + 17, 4)) * 0.65
        + fbmDev(fbm(nx * 6.5 + 3.1, ny * 6.5 + 8.3, seedN + 19, 3)) * 0.5;
      const wobbleScale = smoothstep(edgeDist / Math.max(1e-6, edgeClose * 0.6));
      const edgeDistW = Math.max(0, edgeDist + edgeNoise * edgeWobble * edgeClose * wobbleScale);
      const edgeK = smoothstep(edgeDistW / edgeClose);
      v = v * edgeK - (1 - edgeK) * edgeSink;   // 边缘乘性闭合：再高的噪声也顶不出去
      // 高纬破碎（2026-12-19，用户：真实地图里高纬度是破碎的）：
      // 上下 `polarFragBand` 带里把陆地分打下去 + 叠高频噪声：靠极点一侧满强度、
      // 内缘平滑衰减到 0 → 带内只剩峰顶露出水面，被打成群岛/峡湾。
      if (polarFragAmp > 0 && polarFragBand > 0) {
        const latDist = Math.min(y, height - y) / height;
        // 破碎带的内缘沿经度摆动（否则会出现一条横贯全图的直线海沟/直线岛链）
        const warp = fbmDev(fbm(nx * 3.3 + 5.7, ny * 3.3 + 1.9, seedN + 37, 4));
        const latW = latDist + warp * polarFragBand * 0.28;
        if (latW < polarFragBand) {
          const pk = smoothstep((polarFragBand - latW) / Math.max(1e-6, polarFragBand * 0.35));
          const pf = fbmDev(fbm(nx * detailFreq * 2.1 + 2.3, ny * detailFreq * 2.1 + 8.7, seedN + 23, 4));
          const pf2 = fbmDev(fbm(nx * detailFreq * 4.7 + 5.1, ny * detailFreq * 4.7 + 1.3, seedN + 29, 3));
          v += ((pf * 0.8 + pf2 * 0.5) - 1.0) * polarFragAmp * pk;
        }
      }
    }
    // 局部图（mapScope=0）：不做边缘闭合、不做极地破碎 —— 陆地按分位阈值可直接顶满图幅边界。
    score[i] = v;
    if (v > maxScore) maxScore = v;
    if (v < minScore) minScore = v;
  }

  // ── 2. 分位数定海平面（双峰分布下平移命中不了目标占比）───────────────
  const sorted = Float64Array.from(score).sort();
  const thrIdx = clamp(Math.floor((1 - landRatio) * n), 0, n - 1);
  const thr = sorted[thrIdx];

  // ── 3. 高度：陆上 20..100，海里 0..20 ─────────────────────────────────
  //
  // 🔴 2026-12-11：陆上高度**再加一层山脊细节**（用户 S02=A「现在补高度图细节」）。
  //   改之前只有“核 + fBm 起伏”，整片大陆是同一种缓坡 → 政治档上乘子 85% 顶在钳位上、
  //   MAD/mean 只有 0.0171（`probe_terrain_detail.mjs --seed 7`），屏幕上就是“没有山”。
  //
  //   · 用 **ridged** 噪声（`1-|2n-1|`，尖脊）而不是再叠一层 fBm —— 后者只会让缓坡更像缓坡；
  //   · 只加在**阈值之上**的陆格、且不改 `score`：海岸线由 `score` 的分位阈值决定，
  //     动 `h` 不动 `score` → **海岸轮廓一个像素都不变**，只涨内陆起伏（改生成器最怕顺手改了轮廓）；
  //   · 按 `maskArr`（大陆核）加权：越靠内陆越强，海岸线与飞地不会突然冒出尖山。
  const h = new Float32Array(n);
  const land = new Uint8Array(n);
  let maxRawH = SEA_LEVEL;
  const span = Math.max(1e-6, maxScore - thr);
  const seaSpan = Math.max(1e-6, thr - minScore);
  for (let i = 0; i < n; i++) {
    if (score[i] >= thr) {
      const t = clamp((score[i] - thr) / span, 0, 1);
      let hh = SEA_LEVEL + Math.pow(t, heightCurve) * (100 - SEA_LEVEL) * relief;
      const nx = px(i) / width;
      const ny = py(i) / height;
      const rn = fbm(nx * ridgeFreq + 3.1, ny * ridgeFreq + 5.7, seedN + 5, 4);
      const ridge = 1 - Math.abs(2 * rn - 1);          // 0..1，尖脊
      const mk = ridgeInlandOnly ? maskArr[i] : 1;
      hh += mk * mk * (ridge - ridgeBias) * 2 * ridgeAmp * relief;
      if (plates) {
        hh += plates.uplift[i] * plateMountains * PLATE_UPLIFT_SCALE;
        hh -= plates.rift[i] * plateRifts * PLATE_RIFT_SCALE;
      }
      const hv = Math.max(SEA_LEVEL, hh);
      h[i] = hv;
      if (hv > maxRawH) maxRawH = hv;
      land[i] = 1;
    } else {
      // 2026-12-19（用户：“海上淡色和深色又是什么？看着怪”）：海格高度统一成 12（= SEA_LEVEL-8，
      // 与旧项目一致）。原来按 score 给 0..19 的“假海深”：buildSeaDepth 看到海高起伏 >1.5 就当
      // 真海深 —— 噪声分数被画成随机浅/深斑。统一后由渲染期 `buildSeaDepth` 按**离岸距离**推导
      // 海深（浅海贴岸、深海在外），与旧项目同一条干净的大陆架。
      h[i] = SEA_LEVEL - 8;
      land[i] = 0;
    }
  }
  // 峰顶软压缩（见 softHeightCeiling 注释）：按本图实际最高点把 92..maxRaw 映射到 92..99.5
  if (maxRawH > HEIGHT_KNEE) {
    for (let i = 0; i < n; i++) {
      if (land[i] === 1 && h[i] > HEIGHT_KNEE) h[i] = softHeightCeiling(h[i], maxRawH);
    }
  }

  // ── 3.4 构造抬升 × 河流侵蚀耦合（可选；2026-12-23）────────────────────────────
  // 与 3.5 的“后处理式侵蚀”不同：这一层把**板块抬升**和**河流下切**放进同一个迭代循环
  // （填洼 → 最陡下降 → 拓扑序汇水面积 → 隐式解 dh/dt = U − K·A^m·S → 坡面扩散），
  // 结构照 Cartographer（MIT）`src/gen/erosion.ts#streamPowerErosion`，实现是本仓
  // `coupledErosion.js` 的 cells 图版本。默认 40 轮（2026-12-23 用户拍板；0 = 关、旧输出逐字节不变）。
  // 只改陆格：海格仍 12、陆地集合/格数不变（下面的填洼/湖/坡/汇流按新 h 重算）。
  const upliftErosionIterations = Math.max(0, Math.min(200, Math.round(genParam(o, 'upliftErosionIterations'))));
  const upliftErosionRate = genParam(o, 'upliftErosionRate');
  const upliftErosionK = genParam(o, 'upliftErosionK');
  const upliftErosionDiffusion = genParam(o, 'upliftErosionDiffusion');
  let coupled = null;
  if (upliftErosionIterations > 0) {
    coupled = coupledErosion(cells, h, {
      seaLevel: SEA_LEVEL,
      iterations: upliftErosionIterations,
      upliftRate: upliftErosionRate,
      kf: upliftErosionK,
      diffusion: upliftErosionDiffusion,
      uplift: plates ? plates.uplift : null,
    });
    // 2026-12-31：耦合侵蚀内部 `maxEAllowed = 100 − SEA_LEVEL` 会把峰顶抬/压回 100（round 后是 100.00
    //   平顶，实测 sample-72-hires4 仍有 306 格 = 100）→ 再按本图最高点压一次，保证软封顶不被侵蚀层破坏。
    let maxC = SEA_LEVEL;
    for (let i = 0; i < n; i++) if (land[i] === 1 && h[i] > maxC) maxC = h[i];
    if (maxC > HEIGHT_KNEE) {
      for (let i = 0; i < n; i++) if (land[i] === 1 && h[i] > HEIGHT_KNEE) h[i] = softHeightCeiling(h[i], maxC);
    }
  }

  // ── 3.5 河成侵蚀（可选；2026-12-23 P2 接入 cells）────────────────────────────
  // 默认 `erodeIterations: 0` → 一个点都不动，输出与旧版逐字节一致。
  // 开启时复用唯一实现 `terrainErosion.js#erodeTerrain`（stream-power 下切 + V 谷 + 坡面松弛），
  // 只改陆地格（海格保持 SEA_LEVEL-8，海岸线/陆地占比不动）；随后填洼/湖/坡/汇流都按新 h 重算。
  // ⚠️ 实测（验收-20261205 / 23912 格）：2~6 轮扇状度只降 0.018、最长源—海路径反而回退，
  //    所以默认保持 0，是否开启由用户/后续验收决定（详见卡 `底图程序化生成…`）。
  const erodeIterations = Math.max(0, Math.min(6, Math.round(genParam(o, 'erodeIterations'))));
  const erodeStrength = genParam(o, 'erodeStrength');
  let erosion = null;
  if (erodeIterations > 0) {
    const gridPoints = Array.from({ length: n }, (_, i) => [px(i), py(i)]);
    const hm = {
      h: Array.from(h),
      grid: { points: gridPoints, cellsX: cells.cellsX, cellsY: cells.cellsY, spacing },
    };
    erosion = erodeTerrain(hm, { seaLevel: SEA_LEVEL, iterations: erodeIterations, strength: erodeStrength });
    for (let i = 0; i < n; i++) {
      if (land[i] !== 1) continue;
      h[i] = clamp(hm.h[i], SEA_LEVEL, HEIGHT_TOP);
    }
  }

  // ── 4. 填洼（priority-flood）：从海与图幅边界向内泛洪 ─────────────────
  const filled = Float32Array.from(h);
  const visited = new Uint8Array(n);
  const heap = new MinHeap(Math.max(1024, Math.min(n, 1 << 16)));
  for (let i = 0; i < n; i++) {
    if (h[i] < SEA_LEVEL) {
      visited[i] = 1;
      heap.push(h[i], i);
    }
  }
  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const x = px(i);
    const y = py(i);
    if (x < spacing * 1.5 || y < spacing * 1.5 || x > width - spacing * 1.5 || y > height - spacing * 1.5) {
      visited[i] = 1;
      heap.push(h[i], i);
    }
  }
  while (heap.pop()) {
    const level = heap.lastKey;
    const c = heap.lastValue;
    const nb = cells.neighbors[c];
    for (let k = 0; k < nb.length; k++) {
      const j = nb[k];
      if (visited[j]) continue;
      visited[j] = 1;
      const raised = Math.max(h[j], level + 1e-4);
      filled[j] = raised;
      heap.push(raised, j);
    }
  }

  // ── 5. 湖：填洼抬高了的地（积水），只记标记不动高度 ──────────────────
  // 2026-12-31：湖格只记**真正成湖**的那批（与 `lakes.js#detectBasinLakes` 同一口径，
  // 默认 minArea=8）。以前只按 “filled > h+0.5” 逐格标，会把 <minArea 的 2–4 格小洼地
  // 也标成 lake → 省生成把它抠掉，但 `heightmap.lakes` 从不收这条湖 → 省里留一个
  // 无主洞，画布海色（36,69,95）露出来（旧图 441 格未覆盖的主要来源之一）。
  // 现在只有成湖的格才是 lake；小洼地保持 land，由省正常覆盖。
  const lake = new Uint8Array(n);
  let lakeCells = 0;
  {
    const basins = [];
    for (let i = 0; i < n; i++) {
      if (land[i] === 1 && filled[i] > h[i] + 0.5) basins.push({ i, before: h[i], after: filled[i] });
    }
    const detected = detectBasinLakes(filled, basins, cells.cellsX, cells.cellsY, {});
    for (const lk of detected) {
      for (const c of lk.cells) {
        if (lake[c] === 0) { lake[c] = 1; lakeCells++; }
      }
    }
  }

  // ── 6. 坡度（最陡下降 / 距离；归一化到 0..1）─────────────────────────
  const slope = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const nb = cells.neighbors[i];
    let best = 0;
    for (let k = 0; k < nb.length; k++) {
      const j = nb[k];
      const dx = px(j) - px(i);
      const dy = py(j) - py(i);
      const dist = Math.max(0.5, Math.hypot(dx, dy));
      const drop = (filled[i] - filled[j]) / dist;
      if (drop > best) best = drop;
    }
    slope[i] = clamp(best / 2.2, 0, 1);      // 2.2 ≈ 陡崖一档，超出按 1 计
  }

  // ── 7. 汇流：按 filled 降序累加（上游先处理）──────────────────────────
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => filled[b] - filled[a]);
  const flux = new Float64Array(n);
  // 2026-12-24：最陡下降流向单独留一份（Pop/专题的流域归属直接用它，
  // 不再从汇流结果反推，也不在 popThemes.js 里重写第二套流向判据）。
  const flowTo = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) flux[i] = cells.area[i] > 0 ? cells.area[i] : 1;
  for (let k = 0; k < order.length; k++) {
    const c = order[k];
    if (land[c] !== 1) continue;
    const nb = cells.neighbors[c];
    let best = -1;
    let bestDrop = 1e-6;
    for (let m = 0; m < nb.length; m++) {
      const j = nb[m];
      const drop = filled[c] - filled[j];
      if (drop > bestDrop) { bestDrop = drop; best = j; }
    }
    if (best >= 0) { flowTo[c] = best; flux[best] += flux[c]; }
  }
  const areas = Array.from(cells.area).filter((a) => a > 0).sort((a, b) => a - b);
  const medianArea = areas.length ? areas[(areas.length / 2) | 0] : 1;
  const fluxUnits = new Float32Array(n);
  for (let i = 0; i < n; i++) fluxUnits[i] = flux[i] / Math.max(1e-9, medianArea);

  // ── 8. 河：陆上、非湖、汇流量过阈 ─────────────────────────────────────
  const river = new Uint8Array(n);
  let riverCells = 0;
  for (let i = 0; i < n; i++) {
    if (land[i] === 1 && lake[i] === 0 && fluxUnits[i] >= riverFlux) {
      river[i] = 1;
      riverCells++;
    }
  }

  // ── 8b. 内陆海区不保留：所有封闭水域填成陆地（2026-12-31；用户拍板）────────────
  // 用户原话：“内陆海区不保留，免得生成1万张图9999张都是残次品。用户有需要会自己
  // 开编辑器画。” 约定：凡是 `land===0` 且所在 4-连通水域**不贴图幅边**（不与图外
  // 海连通）的格，全部填成陆地；不再由 seaZones 生成 `seaKind='inland'` 海区。
  // 不按面积/格数设上限——大块内陆海同样不保留。需要内海水体的用户自己在编辑器里画。
  // 🔴 必须在第 8 步（河流标记）之后再做——实测 `build/round-1231-seapocket/exp_hydrology.json`：
  //   填洼前填 → 凭空多出 5~67 个新湖、流向改 12~111 格；填洼后/湖区前填 → 新增 1~4 个河格。
  //   放在水文全算完后：lake / river / flux 逐格一个不变（用户 12-31：“别搞坏湖泊和河流”），
  //   只改被填格自己的 land / h / filled / flowTo（抬到最低邻格排水面上方 0.4 → 不积水、接回排水路）。
  const fillInlandSeas = genParam(o, 'fillInlandSeas') > 0;
  let pocketCellsFilled = 0;
  if (fillInlandSeas) {
    const seen = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      if (land[s] === 1 || seen[s]) continue;
      const comp = [s];
      seen[s] = 1;
      let touchesBorder = false;
      for (let q = 0; q < comp.length; q++) {
        const c = comp[q];
        const cx = px(c);
        const cy = py(c);
        if (cx < spacing * 1.5 || cy < spacing * 1.5 || cx > width - spacing * 1.5 || cy > height - spacing * 1.5) touchesBorder = true;
        const nb = cells.neighbors[c];
        for (let k = 0; k < nb.length; k++) {
          const j = nb[k];
          if (land[j] !== 1 && !seen[j]) { seen[j] = 1; comp.push(j); }
        }
      }
      if (touchesBorder) continue;
      // 先记下每格的最低邻陆排水面，再统一填（不依赖遍历顺序，逐格确定性）
      const lows = new Float32Array(comp.length);
      const lowJs = new Int32Array(comp.length);
      for (let q = 0; q < comp.length; q++) {
        const c = comp[q];
        let low = Infinity;
        let lowJ = -1;
        const nb = cells.neighbors[c];
        for (let k = 0; k < nb.length; k++) {
          const j = nb[k];
          if (land[j] !== 1) continue;
          if (filled[j] < low) { low = filled[j]; lowJ = j; }
        }
        lows[q] = low;
        lowJs[q] = lowJ;
      }
      for (let q = 0; q < comp.length; q++) {
        const c = comp[q];
        land[c] = 1;
        lake[c] = 0;
        river[c] = 0;
        if (lowJs[q] >= 0) {
          h[c] = Math.max(SEA_LEVEL + 0.5, lows[q] + 0.4);
          filled[c] = h[c];
          flowTo[c] = lowJs[q];
        } else {
          h[c] = Math.max(SEA_LEVEL + 0.5, h[c]);
          filled[c] = Math.max(filled[c], h[c]);
        }
        pocketCellsFilled++;
      }
    }
  }

  // ── 8c. 内陆洼地：低于海平面的内流盆地（可选；2026-12-31 用户：“还没发现负数海拔的盆地”）──
  // 口径：只在**远离海岸的内陆低地**挑一处，把盆底 h 压到海平面以下（海面 20 → 盆底 20−depth）。
  //   · land 掩膜保持陆地（省照常覆盖）、lake 不动（否则会被当成湖抠掉）；
  //   · filled / flowTo / river / slope 一个都不动（水文仍按排水面算；这里改的是“真实地形” h）；
  //   · 默认 inlandBasinDepth=0 → 这段不执行，旧输出逐字节不变。
  const inlandBasinDepth = Math.max(0, Math.min(12, Math.round(genParam(o, 'inlandBasinDepth') || 0)));
  const depression = new Uint8Array(n);
  let depressionCells = 0;
  let depressionMin = SEA_LEVEL;
  if (inlandBasinDepth > 0) {
    // 海岸距离：海格（land=0）与贴图幅边的陆格记为 0，沿 cells 邻居 BFS 求“离海多少格”
    const dist = new Int32Array(n).fill(-1);
    const q = new Int32Array(n);
    let qh = 0, qt = 0;
    for (let i = 0; i < n; i++) {
      const x = px(i), y = py(i);
      const edge = x < spacing * 1.5 || y < spacing * 1.5 || x > width - spacing * 1.5 || y > height - spacing * 1.5;
      if (land[i] === 0 || edge) { dist[i] = 0; q[qt++] = i; }
    }
    while (qh < qt) {
      const c = q[qh++];
      const nb = cells.neighbors[c];
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        if (dist[j] !== -1) continue;
        if (land[j] !== 1) { dist[j] = 0; q[qt++] = j; continue; }
        dist[j] = dist[c] + 1;
        q[qt++] = j;
      }
    }
    let maxDist = 0;
    for (let i = 0; i < n; i++) if (land[i] === 1 && dist[i] > maxDist) maxDist = dist[i];
    // 候选：内陆（离海岸 ≥ 最大距离的 60%）且非湖的陆格；取 h 最低处（同分取下标小 → 确定性）
    const minDist = Math.max(2, Math.floor(maxDist * 0.6));
    let center = -1, bestH = Infinity;
    for (let i = 0; i < n; i++) {
      if (land[i] !== 1 || lake[i] === 1 || dist[i] < minDist) continue;
      if (h[i] < bestH) { bestH = h[i]; center = i; }
    }
    if (center >= 0) {
      // 盆地范围：以 center 为心沿陆格（跳过湖）BFS 半径 r 格；r 随图幅大小取
      // （2026-12-31 实测：0.012 时 800×500 图只有 6 格半径、153 格，3 遍平滑后看不出“盆”；
      //   改 0.03 → 15 格（小图）/ 22 格（3000 省图），洼地读得出）
      const r = Math.max(2, Math.min(32, Math.round(Math.min(cells.cellsX, cells.cellsY) * 0.03)));
      const region = [];
      const seen = new Uint8Array(n);
      const dc = new Int32Array(n).fill(-1);
      region.push(center);
      seen[center] = 1;
      dc[center] = 0;
      for (let qi = 0; qi < region.length; qi++) {
        const c = region[qi];
        if (dc[c] >= r) continue;
        const nb = cells.neighbors[c];
        for (let k = 0; k < nb.length; k++) {
          const j = nb[k];
          if (seen[j] || land[j] !== 1 || lake[j] === 1) continue;
          seen[j] = 1;
          dc[j] = dc[c] + 1;
          region.push(j);
        }
      }
      // 碗形：中心最深（20−depth），边缘回到海面附近；只往下压，不抬山
      for (const c of region) {
        const u = Math.min(1, dc[c] / (r + 1));
        const floor = SEA_LEVEL - inlandBasinDepth * (1 - u * u);
        const low = Math.round(Math.min(h[c], floor) * 100) / 100;
        h[c] = low;
        depression[c] = 1;
        depressionCells++;
        if (low < depressionMin) depressionMin = low;
      }
    }
  }

  let landCells = 0;
  for (let i = 0; i < n; i++) landCells += land[i];
  let maxFluxUnits = 0;
  for (let i = 0; i < n; i++) if (fluxUnits[i] > maxFluxUnits) maxFluxUnits = fluxUnits[i];
  let landOnContinental = 0;
  if (plates) {
    for (let i = 0; i < n; i++) {
      if (land[i] === 1 && plates.plates[plates.plateId[i]].continental) landOnContinental++;
    }
  }

  return {
    h,
    filled,
    land,
    slope,
    flux,
    fluxUnits,
    flowTo,
    lake,
    river,
    ...(inlandBasinDepth > 0 ? { depression } : {}),
    seaLevel: SEA_LEVEL,
    stats: {
      landCells,
      landRatio: landCells / n,
      lakeCells,
      riverCells,
      // 兼容旧消费者：pocketCellsFilled 现在等于被填平的内陆水域格数；新增别名清晰些。
      pocketCellsFilled,
      inlandSeaCellsFilled: pocketCellsFilled,
      maxFluxUnits,
      ...(inlandBasinDepth > 0 ? { inlandBasin: { depth: inlandBasinDepth, cells: depressionCells, minHeight: depressionMin } } : {}),
      ...(coupled ? {
        coupledErosion: {
          iterations: coupled.iterations,
          meanBefore: coupled.meanBefore,
          meanAfter: coupled.meanAfter,
          carved: coupled.carved,
          raised: coupled.raised,
          erodedCells: coupled.erodedCells,
          ms: coupled.ms,
        },
      } : {}),
      ...(erosion ? {
        erosion: {
          iterations: erosion.iterations,
          carved: Math.round((erosion.carved || 0) * 100) / 100,
          widenCells: erosion.widenCells || 0,
          relaxCells: erosion.relaxCells || 0,
          brokenRivers: erosion.brokenRivers || 0,
          repaired: erosion.repaired || 0,
          ms: erosion.ms || 0,
        },
      } : {}),
      ...(plates ? {
        plates: {
          ...plates.stats,
          landOnContinental,
          landContFrac: landOnContinental / Math.max(1, landCells),
        },
      } : {}),
      elapsedMs: Date.now() - t0,
    },
  };
}
