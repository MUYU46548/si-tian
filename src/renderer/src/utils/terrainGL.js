// utils/terrainGL.js — 地形档 WebGL2 逐像素渲染（2027-01-02，问卷 `1232-sitian-terrain-vector-render` S1=A）
//
// 解决的事（用户原话：“整张图的地形都是模糊的”“所有丑的东西必和栅格有关”）：旧地形档是
// **一张固定宽的烘焙位图**（`scenario/rasterRefine.js#bakeWidthFor` 视口块开时封顶 1152），
// 屏幕放大 110%/314% 时只是把这张图拉伸 1.5×~4.4× —— 所以“越放大越糊、一大片块影”。
// 这不是参数问题，是“位图当内容”。
//
// 现在（S1=A）：
//   · 与分辨率无关的场在 CPU 算一次（`utils/terrainRaster.js` 的 terrainGL* 导出，共用同一份
//     `getGridPrep`：平滑 1/3/8 遍高度、海深、湖格、陆地掩膜、坡度 p80）→ 数据纹理；
//   · 片元着色器按**屏幕设备像素**逐像素：海拔分层设色 + 多尺度法线晕渲（同一套 LIGHT_1/2、
//     altGain、软钳制口径）+ 谷/脊/岩 + 微纹理（同一份 hashBits/perlin/fbm）+ 湖/海；
//   · 两段：pass1 算 `HB/Hf/HfM` + 微纹理（屏幕尺寸 RGBA32F RT）→ pass2 用 RT 的 ±1 像素邻域
//     做梯度/曲率 + 取色光照 → 默认帧缓冲；再 `drawImage` 进 2D 主画布（1:1 设备像素，不缩放）。
//   · 无 WebGL2 / 无 `EXT_color_buffer_float` / 着色器或运行出错 → 返回 false，调用方退回旧
//     Canvas2D 烘焙（`scenario/terrainLayerRaster.js`）；排障口 `window.__SITIAN_TERRAIN_WEBGL__ = false`
//     强制回退（同机位 A/B）。
//   · 排障口 `window.__SITIAN_TERRAIN_GL__`：{ ok, reason, renderer, frames, lastMs, dataMs, pass1Ms, pass2Ms, blitMs }
//
// 依赖（都是 utils 内纯模块；不碰 Vue/store/canvas 组件）。

import {
  terrainGLPrep, terrainGLRect, terrainGLMask, terrainGLSlope, terrainGLPalette, terrainGLGrad, lightSoftW,
} from './terrainRaster';

const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/** 排障口对象（QA 读它；新帧覆盖字段，不新分配对象） */
export const terrainGLInfo = {
  ok: null, reason: '', renderer: '', vendor: '',
  frames: 0, lastMs: 0, dataMs: 0, pass1Ms: 0, pass2Ms: 0, blitMs: 0, size: [0, 0],
};
if (typeof window !== 'undefined' && window) window.__SITIAN_TERRAIN_GL__ = terrainGLInfo;

/** 排障开关：`false` = 强制回退旧 Canvas2D（A/B）。无 DOM / 无 WebGL2 也回 false */
export function terrainWebGLEnabled() {
  if (typeof window !== 'undefined' && window && window.__SITIAN_TERRAIN_WEBGL__ === false) return false;
  if (typeof document === 'undefined' || !document) return false;
  return typeof WebGL2RenderingContext !== 'undefined';
}

const VERT_SRC = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

// ── pass1：分辨率无关场 → 屏幕像素的 HB/Hf/HfM + 微纹理 ─────────────────────────────────
const FRAG_FIELD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform vec2  uCam;          // 主画布设备像素里的相机偏移（camX*dpr, camY*dpr）
uniform float uScale;        // 设备像素 / 世界单位（cameraScale*dpr）
uniform vec2  uSize;         // 设备像素宽高（gl_FragCoord 的 y 自下而上 → 这里翻转）
uniform vec2  uGridOrigin;   // 高度格点原点 (ox, oy)
uniform float uSpacing;
uniform vec2  uGridSize;     // (cols, rows)
uniform float uDetail;       // 数据撑得住的细噪声比例（格距 2 世界 = 1；3000 图 40 = 0.05）
uniform vec2  uRange;        // (lo, spanInv)
uniform float uSeaLevel;
uniform int   uUseRings;
uniform vec4  uMaskRect;     // (minX, minY, 1/worldW, 1/worldH)
uniform sampler2D uField;    // RGBA32F cols×rows: (hSm, hSm2, hSmPeak, 0)
uniform sampler2D uMask;     // R8 省并集环掩膜（LINEAR）
uniform sampler2D uMaskH;    // R32F 无环时的平滑高度掩膜
uniform sampler2D uGrad;     // RG32F 1024×1 梯度方向表

layout(location = 0) out vec4 oRT0;   // (HB, Hf, HfM, landAlpha)
layout(location = 1) out vec4 oRT1;   // (微纹理基准, ridged, 0, 0)

uint hashBits(int ix, int iy, int seed) {
  uint n = uint(ix) * 374761393u ^ uint(iy) * 668265263u ^ uint(seed) * 1442695040u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  n = n ^ (n >> 16u);
  return n;
}
vec2 gradAt(int h) { return texelFetch(uGrad, ivec2(h & 1023, 0), 0).rg; }
float perlin(float x, float y, int seed) {
  float fx0 = floor(x), fy0 = floor(y);
  int ix = int(fx0), iy = int(fy0);
  float fx = x - fx0, fy = y - fy0;
  float ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
  float uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);
  vec2 g00 = gradAt(int((hashBits(ix, iy, seed) >> 22u) & 1023u));
  vec2 g10 = gradAt(int((hashBits(ix + 1, iy, seed) >> 22u) & 1023u));
  vec2 g01 = gradAt(int((hashBits(ix, iy + 1, seed) >> 22u) & 1023u));
  vec2 g11 = gradAt(int((hashBits(ix + 1, iy + 1, seed) >> 22u) & 1023u));
  float n00 = g00.x * fx + g00.y * fy;
  float n10 = g10.x * (fx - 1.0) + g10.y * fy;
  float n01 = g01.x * fx + g01.y * (fy - 1.0);
  float n11 = g11.x * (fx - 1.0) + g11.y * (fy - 1.0);
  float a = n00 + (n10 - n00) * ux;
  float b = n01 + (n11 - n01) * ux;
  return (a + (b - a) * uy) * 1.4;
}
float fbm(float x, float y, int seed, int oct) {
  float sum = 0.0, amp = 1.0, norm = 0.0;
  float px = x, py = y;
  for (int o = 0; o < 4; o++) {
    if (o >= oct) break;
    sum += amp * perlin(px, py, seed + o * 131);
    norm += amp;
    amp *= 0.5;
    float nx = 0.8 * px - 0.6 * py;
    float ny = 0.6 * px + 0.8 * py;
    px = nx * 2.03;
    py = ny * 2.03;
  }
  return sum / norm;
}
vec3 fieldAt(vec2 w) {
  vec2 f = (w - uGridOrigin) / uSpacing - 0.5;
  vec2 c = floor(f);
  vec2 t = f - c;
  float tx = t.x, ty = t.y;
  float tx2 = tx * tx, tx3 = tx2 * tx, ty2 = ty * ty, ty3 = ty2 * ty;
  float wx0 = (-tx + 2.0 * tx2 - tx3) * 0.5;
  float wx1 = (2.0 - 5.0 * tx2 + 3.0 * tx3) * 0.5;
  float wx2 = (tx + 4.0 * tx2 - 3.0 * tx3) * 0.5;
  float wx3 = (-tx2 + tx3) * 0.5;
  float wy0 = (-ty + 2.0 * ty2 - ty3) * 0.5;
  float wy1 = (2.0 - 5.0 * ty2 + 3.0 * ty3) * 0.5;
  float wy2 = (ty + 4.0 * ty2 - 3.0 * ty3) * 0.5;
  float wy3 = (-ty2 + ty3) * 0.5;
  ivec2 ci = ivec2(int(c.x), int(c.y));
  ivec2 mx = ivec2(int(uGridSize.x) - 1, int(uGridSize.y) - 1);
  vec3 acc = vec3(0.0);
  for (int j = 0; j < 4; j++) {
    int iy = clamp(ci.y - 1 + j, 0, mx.y);
    float wj = (j == 0) ? wy0 : ((j == 1) ? wy1 : ((j == 2) ? wy2 : wy3));
    vec3 rowv = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      int ix = clamp(ci.x - 1 + i, 0, mx.x);
      float wi = (i == 0) ? wx0 : ((i == 1) ? wx1 : ((i == 2) ? wx2 : wx3));
      rowv += texelFetch(uField, ivec2(ix, iy), 0).rgb * wi;
    }
    acc += rowv * wj;
  }
  return acc;
}
float landAlphaAt(vec2 w) {
  if (uUseRings == 1) {
    vec2 uv = (w - uMaskRect.xy) * uMaskRect.zw;
    return texture(uMask, uv).r;
  }
  float gx = (w.x - uGridOrigin.x) / uSpacing - 0.5;
  float gy = (w.y - uGridOrigin.y) / uSpacing - 0.5;
  ivec2 p0 = ivec2(floor(gx), floor(gy));
  vec2 fr = vec2(gx - float(p0.x), gy - float(p0.y));
  ivec2 mx = ivec2(int(uGridSize.x) - 1, int(uGridSize.y) - 1);
  ivec2 p1 = clamp(p0 + ivec2(1), ivec2(0), mx);
  p0 = clamp(p0, ivec2(0), mx);
  float v00 = texelFetch(uMaskH, p0, 0).r;
  float v10 = texelFetch(uMaskH, ivec2(p1.x, p0.y), 0).r;
  float v01 = texelFetch(uMaskH, ivec2(p0.x, p1.y), 0).r;
  float v11 = texelFetch(uMaskH, p1, 0).r;
  float v = mix(mix(v00, v10, fr.x), mix(v01, v11, fr.x), fr.y);
  return smoothstep(0.0, 1.0, clamp((v - uSeaLevel + 0.35) / 1.1, 0.0, 1.0));
}
void main() {
  vec2 dev = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 w = (dev - uCam) / uScale;
  vec3 fld = fieldAt(w);
  float HB = fld.x, hb2 = fld.y, hp = fld.z;
  float t = clamp((HB - uRange.x) * uRange.y, 0.0, 1.0);
  float reliefAmp = 0.735 * (0.35 + 0.65 * t);
  float wxw = w.x + 2.2 * fbm(w.x / 22.0, w.y / 22.0, 3, 2);
  float wyw = w.y + 2.2 * fbm(w.x / 22.0 + 11.7, w.y / 22.0 - 5.1, 5, 2);
  float d1 = fbm(wxw / 7.5, wyw / 7.5, 23, 3);
  float d2 = fbm(wxw / 2.8, wyw / 2.8, 37, 2);
  float Hf = HB + uDetail * (0.35 * d1 + 0.10 * d2) * reliefAmp;
  float low = 1.0 - smoothstep(0.0, 1.0, (t - 0.10) / 0.35);
  float hill = fbm(w.x / 32.0, w.y / 32.0, 211, 3) + 0.45 * fbm(w.x / 13.0, w.y / 13.0, 223, 2);
  float hiW = smoothstep(0.0, 1.0, (t - 0.45) / 0.35);
  float HfM = hb2 + (hp - hb2) * hiW + uDetail * low * 1.9 * hill;
  float la = landAlphaAt(w);
  float texA = fbm(w.x / 5.0, w.y / 5.0, 101, 3);
  float texB = fbm(w.x / 1.9, w.y / 1.9, 131, 2);
  float rid = (1.0 - abs(fbm(w.x / 3.2, w.y / 3.2, 151, 2))) - 0.35;
  oRT0 = vec4(HB, Hf, HfM, la);
  oRT1 = vec4(uDetail * (0.04 * texA + 0.02 * texB) * 0.7, uDetail * rid, 0.0, 0.0);
}`;

// ── pass2：邻域梯度/曲率 + 取色 + 光照（与 CPU `createTerrainJob` 逐项同口径）─────────────
const FRAG_COLOR = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform vec2  uCam;
uniform float uScale;
uniform vec2  uSize;
uniform vec2  uGridOrigin;
uniform float uSpacing;
uniform vec2  uGridSize;
uniform vec2  uRange;        // (lo, spanInv)
uniform float uSeaLevel;
uniform vec4  uRect;         // (minX, minY, worldW, worldH)
uniform int   uFlatSea;      // 政治档垫图：海 = 平色，不画近岸浅带
uniform float uLightGain;    // 1 + 0.7 * shade
uniform float uLitLo;
uniform float uLitHi;
uniform float uK, uKM, uP80;
uniform float uSoftW, uSoftK;
uniform vec3  uLight1, uLight2;
uniform vec3  uHypso[7];
uniform vec3  uLake, uRock, uNearSea, uFlat;
uniform sampler2D uRT0, uRT1, uLakeMap, uSeaT;

out vec4 outColor;

float softDot(float d) { return (uSoftW > 0.0) ? 0.5 * (d + sqrt(d * d + uSoftK * uSoftK)) : max(d, 0.0); }
float softClamp(float x) {
  if (uSoftW <= 0.0) return clamp(x, uLitLo, uLitHi);
  if (x < uLitLo) return uLitLo - uSoftW * tanh((uLitLo - x) / uSoftW);
  if (x > uLitHi) return uLitHi + uSoftW * tanh((x - uLitHi) / uSoftW);
  return x;
}
float texAt(sampler2D tex, float gx, float gy) {
  ivec2 p0 = ivec2(floor(gx), floor(gy));
  vec2 fr = vec2(gx - float(p0.x), gy - float(p0.y));
  ivec2 mx = ivec2(int(uGridSize.x) - 1, int(uGridSize.y) - 1);
  ivec2 p1 = clamp(p0 + ivec2(1), ivec2(0), mx);
  p0 = clamp(p0, ivec2(0), mx);
  float v00 = texelFetch(tex, p0, 0).r;
  float v10 = texelFetch(tex, ivec2(p1.x, p0.y), 0).r;
  float v01 = texelFetch(tex, ivec2(p0.x, p1.y), 0).r;
  float v11 = texelFetch(tex, p1, 0).r;
  return mix(mix(v00, v10, fr.x), mix(v01, v11, fr.x), fr.y);
}
void main() {
  vec2 dev = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 w = (dev - uCam) / uScale;
  vec2 rel = w - uRect.xy;
  bool inside = rel.x >= 0.0 && rel.y >= 0.0 && rel.x <= uRect.z && rel.y <= uRect.w;
  int W = int(uSize.x), H = int(uSize.y);
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c0 = texelFetch(uRT0, p, 0);
  float HB = c0.r, HfC = c0.g, HfMC = c0.b, la = c0.a;
  vec4 nL = c0, nR = c0, nU = c0, nD = c0;
  if (p.x > 0) nL = texelFetch(uRT0, ivec2(p.x - 1, p.y), 0);
  if (p.x < W - 1) nR = texelFetch(uRT0, ivec2(p.x + 1, p.y), 0);
  if (p.y < H - 1) nU = texelFetch(uRT0, ivec2(p.x, p.y + 1), 0);
  if (p.y > 0) nD = texelFetch(uRT0, ivec2(p.x, p.y - 1), 0);
  bool landL = p.x > 0 && nL.a > 0.5;
  bool landR = p.x < W - 1 && nR.a > 0.5;
  bool landU = p.y < H - 1 && nU.a > 0.5;
  bool landD = p.y > 0 && nD.a > 0.5;
  float HfL = landL ? nL.g : HfC, HfR = landR ? nR.g : HfC;
  float HfU = landU ? nU.g : HfC, HfD = landD ? nD.g : HfC;
  float HfML = landL ? nL.b : HfMC, HfMR = landR ? nR.b : HfMC;
  float HfMU = landU ? nU.b : HfMC, HfMD = landD ? nD.b : HfMC;
  float denX = (landL && landR) ? 2.0 : ((landL || landR) ? 1.0 : 0.0);
  float denY = (landU && landD) ? 2.0 : ((landU || landD) ? 1.0 : 0.0);
  float gx = denX > 0.0 ? (HfR - HfL) / (denX / uScale) : 0.0;
  float gy = denY > 0.0 ? (HfD - HfU) / (denY / uScale) : 0.0;
  float gxM = denX > 0.0 ? (HfMR - HfML) / (denX / uScale) : 0.0;
  float gyM = denY > 0.0 ? (HfMD - HfMU) / (denY / uScale) : 0.0;
  bool interior = p.x > 0 && p.x < W - 1 && p.y > 0 && p.y < H - 1;
  float lapM = 0.0;
  if (interior) lapM = nL.b + nR.b + nU.b + nD.b - 4.0 * HfMC;
  float cN = clamp(lapM * 0.10, -1.0, 1.0);
  float t = clamp((HB - uRange.x) * uRange.y, 0.0, 1.0);
  float depth = HB < uSeaLevel ? uSeaLevel - HB : 0.0;
  float tC = t / (1.0 + 0.30 * t);
  float f = clamp(tC, 0.0, 1.0) * 6.0;
  int ii = int(min(floor(f), 5.0));
  float kk = clamp(f - float(ii), 0.0, 1.0);
  vec3 base = mix(uHypso[ii], uHypso[min(ii + 1, 6)], kk);
  if (depth > 0.0) {
    float dd = clamp(depth / 8.0, 0.0, 1.0);
    float aa = smoothstep(0.0, 1.0, depth / 1.2);
    base.r = mix(base.r, mix(216.0, 198.0, dd), aa);
    base.g = mix(base.g, mix(211.0, 198.0, dd), aa);
    base.b = mix(base.b, mix(182.0, 170.0, dd), aa);
  }
  base = clamp(base, 96.0, 208.0);
  float valley = cN > 0.0 ? cN : 0.0;
  float ridge = cN < 0.0 ? -cN : 0.0;
  if (valley > 0.0) base = mix(base, vec3(138.0, 166.0, 116.0), 0.18 * valley);
  if (ridge > 0.0) base = mix(base, vec3(188.0, 182.0, 168.0), 0.22 * ridge);
  float rockHigh = smoothstep(0.0, 1.0, (tC - 0.66) / 0.10) * 0.22;
  float slopeN = sqrt(gx * gx + gy * gy) / max(1e-6, uP80);
  float rock = min(0.7, rockHigh + 0.42 * smoothstep(0.0, 1.0, (slopeN - 1.30) / 1.1) + 0.12 * (cN < 0.0 ? -cN : 0.0));
  if (rock > 0.0) base = mix(base, uRock, rock);
  vec4 m1 = texelFetch(uRT1, p, 0);
  float texMul = 1.0 + m1.r + 0.02 * rock * m1.g;
  float nx = -gx * uK, ny = -gy * uK;
  float nl = sqrt(nx * nx + ny * ny + 1.0);
  float lam1 = softDot((nx * uLight1.x + ny * uLight1.y + uLight1.z) / nl);
  float lx = -gxM * uKM, ly = -gyM * uKM;
  float ll = sqrt(lx * lx + ly * ly + 1.0);
  float lm1 = softDot((lx * uLight1.x + ly * uLight1.y + uLight1.z) / ll);
  float lm2 = softDot((lx * uLight2.x + ly * uLight2.y + uLight2.z) / ll);
  float base1 = softDot(uLight1.z);
  float base2 = softDot(uLight2.z);
  float altGain = 0.55 + 0.55 * smoothstep(0.0, 1.0, (t - 0.15) / 0.45);
  float lit = 1.0 + altGain * (uLightGain * (0.62 * (lm1 - base1) + 0.06 * (lm2 - base2) + 0.05 * (lam1 - base1)));
  lit *= 0.99 + 0.02 * t;
  if (interior) lit *= 1.0 + clamp(lapM * 0.03, -0.04, 0.03);
  lit = softClamp(lit);
  vec3 col = base * texMul * lit;
  float gxl = (w.x - uGridOrigin.x) / uSpacing - 0.5;
  float gyl = (w.y - uGridOrigin.y) / uSpacing - 0.5;
  float lakeV = texAt(uLakeMap, gxl, gyl);
  float lakeA = smoothstep(0.0, 1.0, clamp((lakeV - 0.25) / 0.5, 0.0, 1.0));
  vec3 sea = uFlat;
  if (uFlatSea == 0) {
    float seaU = texAt(uSeaT, gxl, gyl);
    float deep = smoothstep(0.0, 1.0, clamp(clamp(seaU, 0.0, 1.0) / 0.20, 0.0, 1.0));
    sea = mix(uNearSea, uFlat, deep);
  }
  vec3 outC;
  if (la <= 0.0) {
    outC = mix(sea, uLake, lakeA);
  } else {
    vec3 mixed = mix(col, uLake, lakeA);
    outC = mix(sea, mixed, la);
  }
  outC = floor(clamp(outC, 0.0, 255.0)) / 255.0;
  float outA = inside ? 1.0 : 0.0;
  outColor = vec4(outC * outA, outA);
}`;

// ── GL 状态（单例；无 GPU / 编译失败就记住失败，走回退）──────────────────────────────────
let ST = null;
let ST_BROKEN = false;
const PGL = new WeakMap();     // prep 对象 → 数据纹理（字段/湖/海深/掩膜/梯度表）
const LIVE = [];               // 已建的 prep 纹理（>6 个删最旧，防改省界反复上传泄漏）

function note(ok, reason) {
  terrainGLInfo.ok = ok;
  terrainGLInfo.reason = reason || '';
}

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = String(gl.getShaderInfoLog(s) || '').slice(0, 600);
    gl.deleteShader(s);
    throw new Error('shader compile: ' + log);
  }
  return s;
}
function makeProgram(gl, vsSrc, fsSrc) {
  const p = gl.createProgram();
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = String(gl.getProgramInfoLog(p) || '').slice(0, 600);
    gl.deleteProgram(p);
    throw new Error('program link: ' + log);
  }
  const locs = new Map();
  return {
    p,
    loc(name) {
      if (!locs.has(name)) locs.set(name, gl.getUniformLocation(p, name));
      return locs.get(name);
    },
  };
}

function uploadFloatTex(gl, w, h, channels, data) {
  const fmt = channels === 4 ? gl.RGBA : (channels === 2 ? gl.RG : gl.RED);
  const ifmt = channels === 4 ? gl.RGBA32F : (channels === 2 ? gl.RG32F : gl.R32F);
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, gl.FLOAT, data);
  return t;
}
function uploadMaskTex(gl, mask) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, mask.w, mask.h, 0, gl.RED, gl.UNSIGNED_BYTE, mask.data);
  return t;
}
function uploadR8Const(gl, v) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([v]));
  return t;
}

function createState() {
  let canvas;
  let gl;
  try {
    canvas = document.createElement('canvas');
    gl = canvas.getContext('webgl2', {
      alpha: true, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance',
    });
  } catch (e) { note(false, 'ctx: ' + ((e && e.message) || e)); return null; }
  if (!gl) { note(false, 'no-webgl2'); return null; }
  if (!gl.getExtension('EXT_color_buffer_float')) { note(false, 'no-float-rt'); return null; }
  let field;
  let color;
  try {
    field = makeProgram(gl, VERT_SRC, FRAG_FIELD);
    color = makeProgram(gl, VERT_SRC, FRAG_COLOR);
  } catch (e) { note(false, String((e && e.message) || e)); return null; }
  let dbg = null;
  try { dbg = gl.getExtension('WEBGL_debug_renderer_info'); } catch (e) { dbg = null; }
  terrainGLInfo.renderer = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '').slice(0, 160);
  terrainGLInfo.vendor = String(gl.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR) || '').slice(0, 120);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const grad = uploadFloatTex(gl, 1024, 1, 2, terrainGLGrad());
  const dummyR8 = uploadR8Const(gl, 1);

  // 共用色板常量（Float32 数组，uniform3fv 用）
  const pal = terrainGLPalette();
  const hypsoFlat = new Float32Array(21);
  for (let i = 0; i < 7; i++) { hypsoFlat[i * 3] = pal.hypso[i][0]; hypsoFlat[i * 3 + 1] = pal.hypso[i][1]; hypsoFlat[i * 3 + 2] = pal.hypso[i][2]; }

  const st = {
    canvas, gl, field, color, vao, grad, dummyR8, pal, hypsoFlat,
    bw: 0, bh: 0, fbo: null, rt0: null, rt1: null,
    resize(bw, bh) {
      st.bw = bw; st.bh = bh;
      canvas.width = bw; canvas.height = bh;
      if (st.fbo) { gl.deleteFramebuffer(st.fbo); st.fbo = null; }
      if (st.rt0) gl.deleteTexture(st.rt0);
      if (st.rt1) gl.deleteTexture(st.rt1);
      const mk = () => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, bw, bh, 0, gl.RGBA, gl.FLOAT, null);
        return t;
      };
      st.rt0 = mk();
      st.rt1 = mk();
      st.fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, st.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, st.rt0, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, st.rt1, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('fbo status ' + status);
    },
  };
  return st;
}

function ensureState() {
  if (ST) return ST;
  if (ST_BROKEN || !terrainWebGLEnabled()) return null;
  try {
    const s = createState();
    if (!s) { ST_BROKEN = true; return null; }
    ST = s;
    return ST;
  } catch (e) {
    ST_BROKEN = true;
    note(false, String((e && e.message) || e).slice(0, 400));
    return null;
  }
}

function prepTextures(st, prep, mask) {
  const gl = st.gl;
  let e = PGL.get(prep);
  if (!e) {
    const n = prep.cols * prep.rows;
    const fieldData = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      fieldData[i * 4] = prep.hSm[i] || 0;
      fieldData[i * 4 + 1] = prep.hSm2[i] || 0;
      fieldData[i * 4 + 2] = prep.hSmPeak[i] || 0;
      fieldData[i * 4 + 3] = 0;
    }
    e = {
      field: uploadFloatTex(gl, prep.cols, prep.rows, 4, fieldData),
      lake: prep.lakeCell ? uploadFloatTex(gl, prep.cols, prep.rows, 1, prep.lakeCell) : uploadFloatTex(gl, 1, 1, 1, new Float32Array(1)),
      sea: prep.seaT ? uploadFloatTex(gl, prep.cols, prep.rows, 1, prep.seaT) : uploadFloatTex(gl, 1, 1, 1, new Float32Array(1)),
      maskH: prep.maskH ? uploadFloatTex(gl, prep.cols, prep.rows, 1, prep.maskH) : uploadFloatTex(gl, 1, 1, 1, new Float32Array(1)),
      maskKey: '', maskTex: null,
    };
    PGL.set(prep, e);
    LIVE.push(e);
    while (LIVE.length > 6) {
      const old = LIVE.shift();
      try { gl.deleteTexture(old.field); gl.deleteTexture(old.lake); gl.deleteTexture(old.sea); gl.deleteTexture(old.maskH); if (old.maskTex) gl.deleteTexture(old.maskTex); } catch (e2) { /* 忽略清理失败 */ }
    }
  }
  if (mask && e.maskKey !== mask.key) {
    if (e.maskTex) gl.deleteTexture(e.maskTex);
    e.maskTex = uploadMaskTex(gl, mask);
    e.maskKey = mask.key;
  }
  return e;
}

/**
 * 画一帧地形到 2D 画布 `c`（屏幕设备像素 1:1）。返回 true = 已画（调用方不要再画旧烘焙）；
 * false = 用不了 GL（无 DOM / 无 WebGL2 / 无浮点 RT / 出错 / 排障口关）→ 调用方回旧路。
 *
 * @param {CanvasRenderingContext2D} c 主画布的 2D ctx（任意当前变换；本函数自己 save/restore）
 * @param {object} o { hm, glOpts:{seaLevel,landRings,landKey}, flatSea, shade,
 *                     camX, camY, camScale, dpr, bw, bh }
 */
export function drawTerrainGL(c, o) {
  if (!c || !o || !(o.bw > 0) || !(o.bh > 0)) return false;
  const st = ensureState();
  if (!st) return false;
  const gl = st.gl;
  try {
    const t0 = nowMs();
    const opts = o.glOpts || {};
    const prep = terrainGLPrep(o.hm, opts);
    if (!prep) return false;
    const rect = terrainGLRect(o.hm, opts);
    if (!rect) return false;
    const camScale = Number(o.camScale) || 0;
    const dpr = Number(o.dpr) || 1;
    const scaleDev = camScale * dpr;
    if (!(scaleDev > 0)) return false;
    const bw = o.bw | 0, bh = o.bh | 0;
    const mask = terrainGLMask(o.hm, opts);
    const tex = prepTextures(st, prep, mask);
    const slope = terrainGLSlope(o.hm, opts, scaleDev);
    const dataMs = nowMs() - t0;
    if (st.bw !== bw || st.bh !== bh) st.resize(bw, bh);

    const shade = Number(o.shade) > 0 ? Number(o.shade) : 0;
    const lightGain = 1 + 0.7 * shade;
    const litLo = Math.max(0.68, 0.72 - 0.05 * shade);
    const litHi = Math.min(1.32, 1.28 + 0.05 * shade);
    const softW = lightSoftW();
    const camX = Number(o.camX) || 0, camY = Number(o.camY) || 0;

    gl.bindVertexArray(st.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // ── pass1：字段 + 微纹理 ────────────────────────────────────────────────────────────
    const t1 = nowMs();
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fbo);
    gl.viewport(0, 0, bw, bh);
    gl.useProgram(st.field.p);
    const bind = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };
    bind(0, tex.field); gl.uniform1i(st.field.loc('uField'), 0);
    bind(1, tex.maskTex || st.dummyR8); gl.uniform1i(st.field.loc('uMask'), 1);
    bind(2, tex.maskH); gl.uniform1i(st.field.loc('uMaskH'), 2);
    bind(3, st.grad); gl.uniform1i(st.field.loc('uGrad'), 3);
    gl.uniform2f(st.field.loc('uCam'), camX * dpr, camY * dpr);
    gl.uniform1f(st.field.loc('uScale'), scaleDev);
    gl.uniform2f(st.field.loc('uSize'), bw, bh);
    gl.uniform2f(st.field.loc('uGridOrigin'), prep.ox, prep.oy);
    gl.uniform1f(st.field.loc('uSpacing'), prep.spacing);
    gl.uniform2f(st.field.loc('uGridSize'), prep.cols, prep.rows);
    gl.uniform1f(st.field.loc('uDetail'), prep.detail == null ? 1 : prep.detail);
    gl.uniform2f(st.field.loc('uRange'), prep.lo, prep.spanInv);
    gl.uniform1f(st.field.loc('uSeaLevel'), prep.seaLevel);
    gl.uniform1i(st.field.loc('uUseRings'), tex.maskTex ? 1 : 0);
    gl.uniform4f(st.field.loc('uMaskRect'), rect.minX, rect.minY, 1 / Math.max(1e-6, rect.w), 1 / Math.max(1e-6, rect.h));
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    const pass1Ms = nowMs() - t1;

    // ── pass2：梯度/曲率 + 取色 + 光照 → 默认帧缓冲（1 像素 = 1 设备像素）─────────────
    const t2 = nowMs();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, bw, bh);
    gl.useProgram(st.color.p);
    bind(0, st.rt0); gl.uniform1i(st.color.loc('uRT0'), 0);
    bind(1, st.rt1); gl.uniform1i(st.color.loc('uRT1'), 1);
    bind(2, tex.lake); gl.uniform1i(st.color.loc('uLakeMap'), 2);
    bind(3, tex.sea); gl.uniform1i(st.color.loc('uSeaT'), 3);
    gl.uniform2f(st.color.loc('uCam'), camX * dpr, camY * dpr);
    gl.uniform1f(st.color.loc('uScale'), scaleDev);
    gl.uniform2f(st.color.loc('uSize'), bw, bh);
    gl.uniform2f(st.color.loc('uGridOrigin'), prep.ox, prep.oy);
    gl.uniform1f(st.color.loc('uSpacing'), prep.spacing);
    gl.uniform2f(st.color.loc('uGridSize'), prep.cols, prep.rows);
    gl.uniform2f(st.color.loc('uRange'), prep.lo, prep.spanInv);
    gl.uniform1f(st.color.loc('uSeaLevel'), prep.seaLevel);
    gl.uniform4f(st.color.loc('uRect'), rect.minX, rect.minY, rect.w, rect.h);
    gl.uniform1i(st.color.loc('uFlatSea'), o.flatSea ? 1 : 0);
    gl.uniform1f(st.color.loc('uLightGain'), lightGain);
    gl.uniform1f(st.color.loc('uLitLo'), litLo);
    gl.uniform1f(st.color.loc('uLitHi'), litHi);
    gl.uniform1f(st.color.loc('uK'), slope.K);
    gl.uniform1f(st.color.loc('uKM'), slope.KM);
    gl.uniform1f(st.color.loc('uP80'), slope.p80);
    gl.uniform1f(st.color.loc('uSoftW'), softW);
    gl.uniform1f(st.color.loc('uSoftK'), 0.08);
    gl.uniform3f(st.color.loc('uLight1'), st.pal.light1[0], st.pal.light1[1], st.pal.light1[2]);
    gl.uniform3f(st.color.loc('uLight2'), st.pal.light2[0], st.pal.light2[1], st.pal.light2[2]);
    gl.uniform3fv(st.color.loc('uHypso[0]'), st.hypsoFlat);
    gl.uniform3f(st.color.loc('uLake'), st.pal.lake[0], st.pal.lake[1], st.pal.lake[2]);
    gl.uniform3f(st.color.loc('uRock'), st.pal.rock[0], st.pal.rock[1], st.pal.rock[2]);
    gl.uniform3f(st.color.loc('uNearSea'), st.pal.nearSea[0], st.pal.nearSea[1], st.pal.nearSea[2]);
    gl.uniform3f(st.color.loc('uFlat'), st.pal.flatSea[0], st.pal.flatSea[1], st.pal.flatSea[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    const pass2Ms = nowMs() - t2;

    // ── 贴进 2D 主画布：1 源像素 = 1 设备像素 ──────────────────────────────────────────
    const t3 = nowMs();
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.imageSmoothingEnabled = false;
    c.drawImage(st.canvas, 0, 0, bw, bh);
    c.restore();
    const blitMs = nowMs() - t3;

    terrainGLInfo.ok = true;
    terrainGLInfo.reason = '';
    terrainGLInfo.frames += 1;
    terrainGLInfo.lastMs = Math.round((nowMs() - t0) * 10) / 10;
    terrainGLInfo.dataMs = Math.round(dataMs * 10) / 10;
    terrainGLInfo.pass1Ms = Math.round(pass1Ms * 10) / 10;
    terrainGLInfo.pass2Ms = Math.round(pass2Ms * 10) / 10;
    terrainGLInfo.blitMs = Math.round(blitMs * 10) / 10;
    terrainGLInfo.size = [bw, bh];
    return true;
  } catch (e) {
    note(false, String((e && e.message) || e).slice(0, 400));
    try { if (typeof console !== 'undefined' && console.error) console.error('[terrainGL] 失败，回退旧烘焙：', e && e.stack ? e.stack : e); } catch (e2) { /* 日志不能影响主渲染 */ }
    return false;
  }
}
