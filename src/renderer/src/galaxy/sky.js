// galaxy/sky.js —— 银河背景美术资产（2026-12-26 按群星 `星域视图1` 重做）
//
// 旧版（吸收自 SP-1025 原型）是“深空渐变 → 大团紫/蓝星云 → 柔团拼的旋臂 → 均匀星场”。
// 12-25 重拍对照群星参考图后确认病根：
//   · 星云太大太亮（满屏紫雾），群星的深空**接近纯黑**，星云极淡；
//   · 旋臂是十几个柔团拼的雾带，看不出对数螺线的走向；亮核只有一小团、被雾压住；
//   · 盘面没有“密星铺成的旋臂”——群星的旋臂是**几千颗细星 + 暗尘带**读出来的。
// 这一版：
//   ① 深空近黑（#02030a），星云只留 2~3 团极淡的底（alpha ≤ 0.05）；
//   ② 3 条对数螺线旋臂：每条 = 柔光底 + 几百颗细星（带高斯散布）+ 内侧暗尘带；
//   ③ 中心暖白亮核（半径 ~0.045S）+ 压扁的暖色核球光晕；盘面压扁 0.72（斜看的盘）；
//   ④ 盘内均匀细星 + 核球密星 + 盘外稀疏背景星 + 远处星系抹痕；四角收进纯黑，方形资产无缝融入视口。
//
// 口径：
//   · 纯计算 `galaxySkySpec(seed)` 与绘制 `paintSkyAsset(px, seed)` 分离 → 同 seed 必然同一片天（可测）；
//   · 资产按（像素边长 × 种子）缓存，只在种子/档位变化时重画；
//   · `paintGalaxySky(ctx, rect, { seed, frame })` 画布与“导出 PNG(全图)”**共用这一份**（同源红线）：
//     `frame = { cx, cy, radius }` 来自 `galaxy/territory.js#galaxyFrame`，银河盘跟着布局走。
//
// ⚠️ 这里的星点只是**背景装饰**，半径 ≤ 1.6 世界单位：回归用例（test_117）靠
//    “arc 半径 ≥ 5 才算节点圆”把星点排除在外，**别把星点画大**（资产里按 S 缩放后仍远小于 5 世界单位）。

/** 星域视图的固定世界矩形（兼容旧导出/测试；新画法用 `frame` 定位银河盘） */
export const GALAXY_SKY_RECT = { x: -1600, y: -1600, w: 3200, h: 3200 };

/** 没有世界可依时用的种子（= 2026-11-01 内化原型时的原值，老截图/老基线认得它） */
export const DEFAULT_SKY_SEED = 20261031;

/** 深空底色（画布 / 导出 / 资产四角共用同一色，资产边缘才无缝） */
export const SKY_BASE_COLOR = '#02030a';

/**
 * 世界 id → 背景种子（FNV-1a 32 位；纯函数、无状态、不碰 `Math.random`）。
 * 同一世界恒同一片天、换世界换一片、空 id 回落默认（test_galaxy_sky_seed 守）。
 */
export function skySeedFor(key) {
  const s = String(key == null ? '' : key);
  if (!s) return DEFAULT_SKY_SEED;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h = h >>> 0;
  return h || DEFAULT_SKY_SEED;
}

/** 确定性伪随机（mulberry32，与 FMG/原型同族；不碰全局 Math.random） */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box–Muller 高斯（确定性：只吃注入的 rng） */
function gauss(r) {
  const u = Math.max(1e-9, r());
  const v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307179586 * v);
}

const NEBULA_TINTS = ['#3d5a8c', '#2e5f68', '#4a3d78'];
const STAR_TINTS = ['#ffffff', '#e6eeff', '#cfdcff', '#fff1d6', '#ffd9a8', '#ffc9b0', '#b9d8ff'];
const ARM_TINTS = ['#dfe8ff', '#cfdcff', '#ffffff', '#e8f0ff', '#ffe9c8'];

/** 银河盘压扁系数（斜看的盘：y 方向压到 0.72） */
export const DISC_FLATTEN = 0.72;

/** 盘内归一化半径（0.5 = 资产半边长；旋臂/盘面都画到这个半径内） */
const DISC_R = 0.43;

/**
 * 纯函数：种子 → 背景构图（星场 / 旋臂 / 亮核 / 尘带 / 星云）。同 seed 恒定。
 * 2026-12-30 V5：opts.shape / opts.arms —— 背景盘随生成器形态变（默认 spiral 与旧版同构）。
 */
export function galaxySkySpec(seed = DEFAULT_SKY_SEED, opts = {}) {
  const shape = String((opts && opts.shape) || 'spiral');
  const wantArms = Number.isInteger(opts && opts.arms) && opts.arms > 0 ? opts.arms : 0;
  const r = rng((seed ^ 0x9e3779b9) >>> 0);
  const range = (a, b) => a + r() * (b - a);
  const int = (n) => Math.floor(r() * n);

  // ── 盘外背景星（均匀铺满方形，稀疏、暗）──
  const bgStars = [];
  for (let i = 0; i < 220; i++) {
    bgStars.push({
      x: r(), y: r(),
      r: range(0.3, 0.95),
      alpha: range(0.10, 0.45),
      tint: STAR_TINTS[int(STAR_TINTS.length)],
    });
  }

  // ── 极淡星云（2~3 团，只在盘缘外侧，alpha ≤ 0.05）──
  const nebulas = [];
  const nebulaCount = 2 + int(2);
  for (let i = 0; i < nebulaCount; i++) {
    const blobs = [];
    const sub = 4 + int(4);
    for (let k = 0; k < sub; k++) {
      const ang = range(0, Math.PI * 2);
      const d = range(0, 0.5);
      blobs.push({ dx: Math.cos(ang) * d, dy: Math.sin(ang) * d, rr: range(0.4, 0.8) });
    }
    nebulas.push({
      x: range(0.10, 0.90), y: range(0.10, 0.90),
      radius: range(0.10, 0.17),
      tint: NEBULA_TINTS[int(NEBULA_TINTS.length)],
      alpha: range(0.022, 0.045),
      blobs,
    });
  }

  // ── 远处星系抹痕 ──
  const galaxies = [];
  const galaxyCount = 3 + int(3);
  for (let i = 0; i < galaxyCount; i++) {
    galaxies.push({
      x: range(0.05, 0.95), y: range(0.05, 0.95),
      rx: range(0.007, 0.015), ry: range(0.0018, 0.0042),
      angle: range(0, Math.PI), alpha: range(0.06, 0.14),
    });
  }

  // ── 亮核（资产正中 = 画幅中心）+ 压扁的核球光晕 ──
  const core = {
    x: 0.5, y: 0.5,
    // 2026-12-30 V5：亮核收小、核球光晕收扁（原来 0.17×0.122 在 1.6× 读成一颗米色行星）
    radius: 0.048,                                    // 亮核半径（占资产边长）
    rx: 0.115, ry: 0.082,                             // 核球椭圆光晕（rx > ry）
    halo: '#748dd0', tint: '#ffe8b8',
  };

  // ── 旋臂 / 环带 / 辐条（V5：随形态变；默认 spiral 的 rng 消费顺序与旧版完全一致）──
  const arms = [];
  const pushSpiralArm = (phase, twist, startR = 0.045, starN = 680) => {
    const thetaAt = (t) => phase + twist * Math.log(1 + 5.2 * t);
    const radiusAt = (t) => startR + (DISC_R - startR) * Math.pow(t, 0.9);
    const blobs = [];
    const n = 34;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const rr = radiusAt(t);
      const ang = thetaAt(t) + range(-0.05, 0.05);
      blobs.push({
        x: 0.5 + Math.cos(ang) * rr,
        y: 0.5 + Math.sin(ang) * rr * DISC_FLATTEN,
        r: 0.016 + 0.036 * t + range(-0.004, 0.004),
        // V5 复测：0.045~0.085 → 0.07~0.13 —— 领土填充盖掉四成后旋臂仍要读得出
        alpha: range(0.07, 0.13) * (1 - 0.30 * t),
      });
    }
    const stars = [];
    const m = starN;
    for (let i = 0; i < m; i++) {
      const t = (i + r()) / m;
      const rr = radiusAt(t) + gauss(r) * (0.010 + 0.017 * t);
      const ang = thetaAt(t) + gauss(r) * (0.055 + 0.075 * t);
      const bright = r();
      stars.push({
        x: 0.5 + Math.cos(ang) * rr,
        y: 0.5 + Math.sin(ang) * rr * DISC_FLATTEN,
        r: 0.40 + Math.pow(r(), 2.2) * 1.05 + (bright > 0.975 ? 0.85 : 0),
        alpha: range(0.52, 0.98),
        tint: ARM_TINTS[int(ARM_TINTS.length)],
        flare: bright > 0.982,
      });
    }
    const dust = [];
    const dn = 26;
    for (let i = 0; i < dn; i++) {
      const t = (i + 0.5) / dn;
      const rr = radiusAt(t) * (0.985 - 0.02 * t);
      const ang = thetaAt(t) - 0.17 + range(-0.05, 0.05);
      dust.push({
        x: 0.5 + Math.cos(ang) * rr,
        y: 0.5 + Math.sin(ang) * rr * DISC_FLATTEN,
        r: 0.014 + 0.030 * t + range(-0.004, 0.004),
        alpha: range(0.20, 0.36),
      });
    }
    arms.push({ phase, blobs, stars, dust });
  };
  // 一条“带”：place(t) 给 0..1 的归一化坐标（0.5 = 盘心），沿带撒柔团 + 细星
  const pushBand = (place, starN, blobN) => {
    const blobs = [];
    for (let i = 0; i < blobN; i++) {
      const t = (i + 0.5) / blobN;
      const p = place(t);
      blobs.push({
        x: p.x + range(-0.008, 0.008),
        y: p.y + range(-0.008, 0.008),
        r: 0.014 + 0.022 * r() + range(-0.004, 0.004),
        alpha: range(0.10, 0.17),
      });
    }
    const stars = [];
    for (let i = 0; i < starN; i++) {
      const t = (i + r()) / starN;
      const p = place(t);
      const bright = r();
      stars.push({
        x: p.x + gauss(r) * 0.016,
        y: p.y + gauss(r) * 0.016,
        r: 0.40 + Math.pow(r(), 2.2) * 1.05 + (bright > 0.975 ? 0.85 : 0),
        alpha: range(0.62, 1.0),
        tint: ARM_TINTS[int(ARM_TINTS.length)],
        flare: bright > 0.982,
      });
    }
    arms.push({ phase: 0, blobs, stars, dust: [] });
  };
  const ringPlace = (t, rad) => {
    const a = t * Math.PI * 2;
    const rr = rad + 0.035 * Math.sin(a * 3 + 0.7);
    return { x: 0.5 + Math.cos(a) * rr, y: 0.5 + Math.sin(a) * rr * DISC_FLATTEN };
  };
  const spokePlace = (k, n, r0, r1) => (t) => {
    const a = (k / n) * Math.PI * 2 + 0.35;
    const rr = r0 + (r1 - r0) * t;
    return { x: 0.5 + Math.cos(a) * rr, y: 0.5 + Math.sin(a) * rr * DISC_FLATTEN };
  };
  if (shape === 'spiral') {
    const armCount = wantArms || (2 + int(2));
    const armPhase0 = range(0, Math.PI * 2);
    for (let a = 0; a < armCount; a++) {
      const phase = armPhase0 + (a * Math.PI * 2) / armCount + range(-0.12, 0.12);
      const twist = range(2.7, 3.15);
      pushSpiralArm(phase, twist);
    }
  } else if (shape === 'barred') {
    const armPhase0 = range(0, Math.PI * 2);
    pushBand((t) => ({
      x: 0.5 + (t - 0.5) * 0.56,
      y: 0.5 + (r() - 0.5) * 0.045,
    }), 300, 18);
    for (let a = 0; a < 2; a++) {
      const phase = (a ? Math.PI : 0) + armPhase0 * 0.05;
      const twist = range(2.3, 2.6);
      pushSpiralArm(phase, twist, 0.10, 420);
    }
  } else if (shape === 'ring') {
    pushBand((t) => ringPlace(t, 0.30), 700, 44);
  } else if (shape === 'wheel') {
    pushBand((t) => ringPlace(t, 0.31), 620, 40);
    for (let k = 0; k < 4; k++) pushBand(spokePlace(k, 4, 0.12, 0.30), 130, 8);
  } else if (shape === 'spokes') {
    for (let k = 0; k < 5; k++) pushBand(spokePlace(k, 5, 0.05, 0.40), 240, 10);
  } else if (shape === 'starburst') {
    for (let k = 0; k < 5; k++) {
      pushBand((t) => {
        const a = (k / 5) * Math.PI * 2 + 0.2;
        const rr = 0.04 + Math.pow(t, 1.05) * 0.38;
        return { x: 0.5 + Math.cos(a) * rr, y: 0.5 + Math.sin(a) * rr * DISC_FLATTEN };
      }, 250, 12);
    }
  }
  // elliptical / disc / 其它未知形态：无旋臂（椭圆在下面 discStars 压扁 y），纯盘 + 核球

  // ── 盘内均匀细星（旋臂之间不空）+ 核球密星 ──
  const discStars = [];
  for (let i = 0; i < 760; i++) {
    const rr = Math.sqrt(r()) * DISC_R;
    const ang = r() * Math.PI * 2;
    discStars.push({
      x: 0.5 + Math.cos(ang) * rr,
      y: 0.5 + Math.sin(ang) * rr * DISC_FLATTEN,
      r: 0.30 + Math.pow(r(), 2.0) * 0.74,
      alpha: range(0.12, 0.40),
      tint: STAR_TINTS[int(STAR_TINTS.length)],
    });
  }
  if (shape === 'elliptical') {
    // 椭圆星系：盘内细星压扁成椭圆（无旋臂）
    for (const s of discStars) s.y = 0.5 + (s.y - 0.5) * 0.58;
  }
  const bulgeStars = [];
  // V5：核球改密星核（460 颗 / 半径 0.105），亮核收小后靠星点密度撑住“核”
  for (let i = 0; i < 460; i++) {
    const rr = Math.pow(r(), 1.8) * 0.105;
    const ang = r() * Math.PI * 2;
    bulgeStars.push({
      x: 0.5 + Math.cos(ang) * rr,
      y: 0.5 + Math.sin(ang) * rr * DISC_FLATTEN,
      r: 0.30 + r() * 0.55,
      alpha: range(0.35, 0.85),
      tint: r() < 0.7 ? '#fff2d8' : '#ffe0b0',
    });
  }

  return { bgStars, nebulas, galaxies, core, arms, discStars, bulgeStars };
}

/** 资产缓存：key = 像素边长 + 种子 */
const _cache = new Map();

function hexAlpha(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function drawTinyStar(ctx, x, y, rr, tint, alpha) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = tint;
  ctx.beginPath();
  ctx.arc(x, y, rr, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * 画一张背景资产（离屏 canvas，不透明方形）。**只在种子/尺寸/形态变化时调用一次**。
 * 四角收进 `SKY_BASE_COLOR`（纯黑深空），铺到视口上时方形边界不可见。
 * @param {number} px 资产边长（像素）
 * @param {number} seed
 * @param {{shape?:string, arms?:number}} [opts] 2026-12-30 V5：形态决定背景盘长什么样
 */
export function paintSkyAsset(px = 1024, seed = DEFAULT_SKY_SEED, opts = {}) {
  const shape = String((opts && opts.shape) || 'spiral');
  const arms = Number.isInteger(opts && opts.arms) && opts.arms > 0 ? opts.arms : 0;
  const key = `${px}:${seed}:${shape}:${arms}`;
  const hit = _cache.get(key);
  if (hit) return hit;

  const spec = galaxySkySpec(seed, { shape, arms });
  const c = document.createElement('canvas');
  c.width = px;
  c.height = px;
  const ctx = c.getContext('2d');
  const S = px;
  const cx = S * 0.5;
  const cy = S * 0.5;

  // 1) 深空底色（近黑，中心略亮一丝）
  const base = ctx.createRadialGradient(cx, cy, 0, cx, cy, S * 0.72);
  base.addColorStop(0, '#04060e');
  base.addColorStop(0.55, '#03040b');
  base.addColorStop(1, SKY_BASE_COLOR);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, S, S);

  // 2) 极淡星云（screen 叠加，只在盘缘外侧）
  ctx.globalCompositeOperation = 'screen';
  for (const nb of spec.nebulas) {
    const ncx = nb.x * S, ncy = nb.y * S, R = nb.radius * S;
    for (const b of nb.blobs) {
      const bx = ncx + b.dx * R, by = ncy + b.dy * R, br = b.rr * R;
      const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
      g.addColorStop(0, hexAlpha(nb.tint, nb.alpha));
      g.addColorStop(0.55, hexAlpha(nb.tint, nb.alpha * 0.42));
      g.addColorStop(1, hexAlpha(nb.tint, 0));
      ctx.fillStyle = g;
      ctx.fillRect(bx - br, by - br, br * 2, br * 2);
    }
  }

  // 3) 盘外背景星
  ctx.globalCompositeOperation = 'source-over';
  for (const s of spec.bgStars) drawTinyStar(ctx, s.x * S, s.y * S, Math.max(0.4, s.r), s.tint, s.alpha);

  // 4) 银河盘：淡蓝盘光 → 旋臂柔光 → 核球光晕 → 旋臂细星 → 盘内/核球星 → 尘带 → 亮核
  if (spec.core && Array.isArray(spec.arms)) {
    const gc = spec.core;
    ctx.save();
    ctx.translate(gc.x * S, gc.y * S);

    // 4a) 盘面底光（压扁椭圆，极淡；让旋臂之间有一点“盘”的体积）
    ctx.save();
    ctx.scale(1, gc.ry / gc.rx);
    const dg = ctx.createRadialGradient(0, 0, 0, 0, 0, DISC_R * S * 1.06);
    dg.addColorStop(0, hexAlpha('#8ea4e0', 0.20));
    dg.addColorStop(0.5, hexAlpha('#6f88c8', 0.10));
    dg.addColorStop(1, hexAlpha('#4d64a0', 0));
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.arc(0, 0, DISC_R * S * 1.06, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 4b) 旋臂柔光底（低 alpha 的团，给旋臂一点连续感）
    ctx.globalCompositeOperation = 'screen';
    for (const arm of spec.arms) {
      for (const b of arm.blobs) {
        const bx = (b.x - gc.x) * S, by = (b.y - gc.y) * S, br = b.r * S;
        const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
        g.addColorStop(0, hexAlpha('#b9ccff', b.alpha));
        g.addColorStop(0.5, hexAlpha('#8fa9e8', b.alpha * 0.42));
        g.addColorStop(1, hexAlpha('#8fa9e8', 0));
        ctx.fillStyle = g;
        ctx.fillRect(bx - br, by - br, br * 2, br * 2);
      }
    }
    ctx.globalCompositeOperation = 'source-over';

    // 4c) 核球椭圆光晕（暖色；别太亮太大 —— 只做亮核外一圈柔和过渡）
    ctx.save();
    ctx.scale(1, gc.ry / gc.rx);
    const hg = ctx.createRadialGradient(0, 0, 0, 0, 0, gc.rx * S);
    hg.addColorStop(0, hexAlpha('#fff0cf', 0.38));
    hg.addColorStop(0.35, hexAlpha('#ffdca4', 0.16));
    hg.addColorStop(0.72, hexAlpha(gc.halo, 0.05));
    hg.addColorStop(1, hexAlpha(gc.halo, 0));
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(0, 0, gc.rx * S, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 4d) 盘内细星 + 核球密星（星点半径按**资产像素**给，不随 S 缩放：资产选档≈屏幕尺寸时 1px≈1px）
    for (const s of spec.discStars) {
      drawTinyStar(ctx, (s.x - gc.x) * S, (s.y - gc.y) * S, Math.max(0.4, s.r), s.tint, s.alpha);
    }
    for (const s of spec.bulgeStars) {
      drawTinyStar(ctx, (s.x - gc.x) * S, (s.y - gc.y) * S, Math.max(0.4, s.r), s.tint, s.alpha);
    }

    // 4e) 旋臂细星（主角：几百颗细星沿对数螺线铺出走向）
    for (const arm of spec.arms) {
      for (const s of arm.stars) {
        const sx = (s.x - gc.x) * S, sy = (s.y - gc.y) * S;
        const sr = Math.max(0.45, s.r);
        if (s.flare) {
          ctx.globalAlpha = s.alpha * 0.55;
          ctx.fillStyle = s.tint;
          ctx.fillRect(sx - sr * 3.2, sy - 0.5, sr * 6.4, 1.0);
          ctx.fillRect(sx - 0.5, sy - sr * 3.2, 1.0, sr * 6.4);
        }
        drawTinyStar(ctx, sx, sy, sr, s.tint, s.alpha);
      }
    }

    // 4f) 暗尘带（压在旋臂内侧：群星的旋臂靠明暗对比才读得出螺旋）
    for (const arm of spec.arms) {
      for (const d of arm.dust) {
        const bx = (d.x - gc.x) * S, by = (d.y - gc.y) * S, br = d.r * S;
        const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
        g.addColorStop(0, `rgba(2,3,8,${d.alpha})`);
        g.addColorStop(0.6, `rgba(2,3,8,${d.alpha * 0.45})`);
        g.addColorStop(1, 'rgba(2,3,8,0)');
        ctx.fillStyle = g;
        ctx.fillRect(bx - br, by - br, br * 2, br * 2);
      }
    }

    // 4g) 亮核（暖白，中心最亮；半径与领土亮核空洞同量级）
    const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, gc.radius * S);
    cg.addColorStop(0, 'rgba(255,252,244,1)');
    cg.addColorStop(0.22, 'rgba(255,242,212,0.90)');
    cg.addColorStop(0.55, hexAlpha('#ffd68e', 0.38));
    cg.addColorStop(1, hexAlpha('#ffc470', 0));
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, gc.radius * S, 0, Math.PI * 2);
    ctx.fill();
    const hot = ctx.createRadialGradient(0, 0, 0, 0, 0, gc.radius * S * 0.42);
    hot.addColorStop(0, 'rgba(255,255,255,0.96)');
    hot.addColorStop(1, 'rgba(255,246,224,0)');
    ctx.fillStyle = hot;
    ctx.beginPath();
    ctx.arc(0, 0, gc.radius * S * 0.42, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  // 5) 远处星系抹痕（极淡斜椭圆）
  for (const g0 of spec.galaxies) {
    ctx.save();
    ctx.translate(g0.x * S, g0.y * S);
    ctx.rotate(g0.angle);
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, g0.rx * S);
    grad.addColorStop(0, `rgba(222,232,255,${g0.alpha})`);
    grad.addColorStop(1, 'rgba(222,232,255,0)');
    ctx.fillStyle = grad;
    ctx.scale(1, Math.max(0.15, g0.ry / g0.rx));
    ctx.beginPath();
    ctx.arc(0, 0, g0.rx * S, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 6) 暗角：四角收进纯深空色（与视口底色一致 → 资产方形边界不可见）
  const vig = ctx.createRadialGradient(cx, cy, S * 0.40, cx, cy, S * 0.74);
  vig.addColorStop(0, 'rgba(2,3,10,0)');
  vig.addColorStop(0.72, 'rgba(2,3,10,0.55)');
  vig.addColorStop(1, 'rgba(2,3,10,1)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, S, S);

  _cache.set(key, c);
  return c;
}

/**
 * 把深空 + 银河铺到视口（画布与导出**都调它**，同源）。
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x:number,y:number,w:number,h:number}} rect 视口世界矩形（先铺纯深空底色）
 * @param {{seed?:number, frame?:{cx:number,cy:number,radius:number}, px?:number, maxPx?:number, shape?:string, arms?:number, dim?:number}} [opts]
 */
export function paintGalaxySky(ctx, rect, opts = {}) {
  ctx.save();
  // 1) 深空底色铺满视口（银河盘外是纯黑深空）
  ctx.fillStyle = SKY_BASE_COLOR;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  // 2) 银河资产画到 frame 方形（没给 frame 就用整块 rect，兼容旧调用）
  const f = opts.frame;
  const drawRect = f && Number.isFinite(f.cx) && Number.isFinite(f.radius) && f.radius > 0
    ? { x: f.cx - f.radius, y: f.cy - f.radius, w: f.radius * 2, h: f.radius * 2 }
    : rect;

  let px = opts.px || 0;
  if (!px) {
    let scale = 1;
    try {
      const m = ctx.getTransform ? ctx.getTransform() : null;
      if (m && Number.isFinite(m.a)) scale = Math.hypot(m.a, m.b) || 1;
    } catch (e) { scale = 1; }
    const need = Math.min(Math.abs(drawRect.w), Math.abs(drawRect.h)) * scale;
    // 资产边长选档 ≈ 屏幕实际尺寸（1 资产像素≈1 屏幕像素，星点才不会被缩成亚像素隐掉）
    px = need > 1500 ? 2048 : need > 1050 ? 1536 : need > 700 ? 1024 : need > 420 ? 768 : 512;
    if (opts.maxPx) px = Math.min(px, opts.maxPx);
  }
  const asset = paintSkyAsset(px, opts.seed || DEFAULT_SKY_SEED, { shape: opts.shape, arms: opts.arms });
  ctx.imageSmoothingEnabled = true;
  // 近景压暗底图（`dim` 0.3~1）：放大后背景密星会变成一屏抢眼的斑点，群星近景的深空近乎纯黑
  const dim = Number.isFinite(opts.dim) ? Math.max(0.2, Math.min(1, opts.dim)) : 1;
  ctx.globalAlpha = dim;
  ctx.drawImage(asset, drawRect.x, drawRect.y, drawRect.w, drawRect.h);
  ctx.globalAlpha = 1;
  // 压暗底图时单独补一层亮核（近景深空变暗，但盘心亮核仍应是暖白亮斑，而不是一坨暗黄）
  if (f && dim < 1 && Number.isFinite(f.cx)) {
    const rCore = f.radius * 0.078;
    const glow = 1 - dim * 0.55;
    const cg2 = ctx.createRadialGradient(f.cx, f.cy, 0, f.cx, f.cy, rCore);
    cg2.addColorStop(0, `rgba(255,249,232,${(0.64 * glow).toFixed(3)})`);
    cg2.addColorStop(0.42, `rgba(255,228,176,${(0.22 * glow).toFixed(3)})`);
    cg2.addColorStop(1, 'rgba(255,210,140,0)');
    ctx.fillStyle = cg2;
    ctx.beginPath();
    ctx.arc(f.cx, f.cy, rCore, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ── 星图星云（G4）：盘内可读的星云团 ──────────────────────────────────────────
// 背景资产里那几团“极淡星云”是氛围（alpha ≤ 0.05）；这一层是**能读出来的星云**：
// 画在星盘里、星点之下，1~2 团。位置 / 大小 / 色 / 团块都由 seed 派生（纯函数，
// 走独立 rng 流，不消费 galaxySkySpec 的流 → 背景资产逐字节不变）。
const CLOUD_TINTS = ['#7b5cff', '#4aa8ff', '#ff6fa8', '#48d6c2', '#ffb45c'];

/** 纯函数：seed → 1~2 团盘内星云（坐标归一化到 frame 方形 0..1，0.5 = 盘心）。同 seed 恒同。 */
export function galaxyNebulaClouds(seed = DEFAULT_SKY_SEED) {
  const r = rng((seed ^ 0x5bd1e995) >>> 0);
  const range = (a, b) => a + r() * (b - a);
  const count = 1 + Math.floor(r() * 2);
  const out = [];
  for (let i = 0; i < count; i++) {
    const ang = range(0, Math.PI * 2);
    const dist = range(0.10, 0.30);           // 距盘心（占 frame 半径）
    const blobs = [];
    const sub = 4 + Math.floor(r() * 3);
    for (let k = 0; k < sub; k++) {
      const ba = range(0, Math.PI * 2);
      const bd = range(0, 0.5);
      blobs.push({ dx: Math.cos(ba) * bd, dy: Math.sin(ba) * bd, rr: range(0.45, 0.85) });
    }
    out.push({
      nx: 0.5 + Math.cos(ang) * dist * 0.5,
      ny: 0.5 + Math.sin(ang) * dist * 0.5,
      radius: range(0.10, 0.17),              // 占 frame 半径
      tint: CLOUD_TINTS[Math.floor(r() * CLOUD_TINTS.length)],
      // V5：0.07~0.13 → 0.12~0.20（挪到领土填充之上后要压得住势力色底，但仍要透得出边界）
      alpha: range(0.12, 0.20),
      blobs,
    });
  }
  return out;
}

/**
 * 把星云层画到视口（星图与工坊预览共用）。没有 frame 直接返回 0。
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x:number,y:number,w:number,h:number}|null} rect 视口世界矩形（整团在视口外则跳过）
 * @param {{seed?:number, frame?:{cx:number,cy:number,radius:number}, dim?:number}} [opts]
 * @returns {number} 画了几团
 */
export function paintGalaxyNebulas(ctx, rect, opts = {}) {
  const f = opts.frame;
  if (!f || !Number.isFinite(f.cx) || !Number.isFinite(f.cy) || !(f.radius > 0)) return 0;
  const clouds = galaxyNebulaClouds(opts.seed || DEFAULT_SKY_SEED);
  const dim = Number.isFinite(opts.dim) ? Math.max(0.2, Math.min(1, opts.dim)) : 1;
  let painted = 0;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (const c of clouds) {
    const cx = f.cx + (c.nx - 0.5) * 2 * f.radius;
    const cy = f.cy + (c.ny - 0.5) * 2 * f.radius;
    const R = c.radius * f.radius;
    if (rect && (cx + R < rect.x || cx - R > rect.x + rect.w || cy + R < rect.y || cy - R > rect.y + rect.h)) continue;
    for (const b of c.blobs) {
      const bx = cx + b.dx * R;
      const by = cy + b.dy * R;
      const br = b.rr * R;
      const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
      g.addColorStop(0, hexAlpha(c.tint, c.alpha * dim));
      g.addColorStop(0.55, hexAlpha(c.tint, c.alpha * 0.42 * dim));
      g.addColorStop(1, hexAlpha(c.tint, 0));
      ctx.fillStyle = g;
      // ⚠️ 用 fillRect（不是 arc）：test_117 插桩 arc 半径 ≥ 5 当“节点圆”，星云不能用 arc
      ctx.fillRect(bx - br, by - br, br * 2, br * 2);
    }
    painted++;
  }
  ctx.restore();
  return painted;
}

/** 测试/主题切换用：清掉资产缓存 */
export function __clearSkyCache() {
  _cache.clear();
}
