// utils/provinceGen/noise.js — cells 地形/板块共用的值噪声与数学小件（唯一实现）
//
// 2026-12-23 从 terrain.js 抽出：板块场（plates.js）与地形场要读同一套 fBm，
// 各写一份迟早“改一处另一处不变”。纯函数、无 DOM、Node 可直接加载。

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export const smoothstep = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/** 带边界的 smoothstep（Cartographer 的 smoothstep(a, b, x) 同口径：x≤a→0，x≥b→1） */
export const smoothstepEdge = (a, b, x) => {
  if (b === a) return x < a ? 0 : 1;
  return smoothstep((x - a) / (b - a));
};

export function hash2(ix, iy, s) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function vnoise(x, y, s) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = smoothstep(fx);
  const v = smoothstep(fy);
  const a = hash2(ix, iy, s);
  const b = hash2(ix + 1, iy, s);
  const c = hash2(ix, iy + 1, s);
  const d = hash2(ix + 1, iy + 1, s);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

/** fBm（[0,1]，均值约 0.5；不是 simplex —— 与 terrain.js 旧口径逐位一致） */
export function fbm(x, y, s, oct = 5) {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f, y * f, s + i * 131);
    norm += amp;
    amp *= 0.5;
    f *= 2.02;
  }
  return sum / norm;
}

/** fBm 的归一化偏差（实测 std≈0.18；除 0.18 后约 ±1 个标准差） */
export const fbmDev = (v) => (v - 0.5) / 0.18;
