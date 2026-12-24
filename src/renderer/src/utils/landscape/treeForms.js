/**
 * treeForms.js —— 树种低多边形几何（纯函数，产出 triangle soup，无 DOM / 无 three）
 *
 * 逐函数移植自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain)：
 *   MIT License, Copyright (c) 2026 BugMaker
 *   上游出处：vendor/lowpoly-terrain/Scripts/Vegetation/TreeForms.gd
 *             vendor/lowpoly-terrain/Scripts/Vegetation/LandscapePlants.gd
 *             vendor/lowpoly-terrain/Scripts/Common/MeshBatch.gd
 *   （上游为 Godot GDScript；此处重写为纯 JS，输出 positions/colors/normals 三角形数组，
 *    由 3D 组件装进 THREE.BufferGeometry，不引 Godot 运行时）
 *
 * 几何单位：米级（橡树 9m 高）——与司天区域世界单位 1:1 匹配，调用方按站点 scale 缩放。
 * 输出：{ positions: Float32Array, normals: Float32Array, colors: Float32Array, tris: number }
 */

// ── 向量 / 颜色工具（Godot Vector3 / Color 的最小等价实现）──────────────
const U = { x: 0, y: 1, z: 0 };
const X = { x: 1, y: 0, z: 0 };
const Z = { x: 0, y: 0, z: 1 };
const V = (x = 0, y = 0, z = 0) => ({ x, y, z });
const add = (a, b) => V(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a, s) => V(a.x * s, a.y * s, a.z * s);
const addM = (a, b, s) => V(a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
const lerpV = (a, b, t) => V(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
const cross = (a, b) => V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const lenV = (a) => Math.hypot(a.x, a.y, a.z);
const normV = (a) => { const l = lenV(a) || 1; return V(a.x / l, a.y / l, a.z / l); };
/** 绕单位轴旋转（Rodrigues；Godot Vector3.rotated） */
function rotAxis(v, axis, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const k = dot(axis, v) * (1 - c);
  const cr = cross(axis, v);
  return V(
    v.x * c + cr.x * s + axis.x * k,
    v.y * c + cr.y * s + axis.y * k,
    v.z * c + cr.z * s + axis.z * k,
  );
}
const rotU = (v, angle) => rotAxis(v, U, angle);
/** 沿平面滑动：v - n·dot(v,n)（Godot Vector3.slide） */
const slideV = (v, n) => sub(v, mul(n, dot(v, n)));

function hexColor(hex) {
  const h = hex.replace('#', '');
  return {
    r: parseInt(h.slice(0, 2), 16) / 255,
    g: parseInt(h.slice(2, 4), 16) / 255,
    b: parseInt(h.slice(4, 6), 16) / 255,
  };
}
/** Godot Color.darkened / lightened：向黑 / 向白插值 */
const darken = (c, amount) => {
  const t = Math.max(0, Math.min(1, amount));
  return { r: c.r * (1 - t), g: c.g * (1 - t), b: c.b * (1 - t) };
};
const lighten = (c, amount) => {
  const t = Math.max(0, Math.min(1, amount));
  return { r: c.r + (1 - c.r) * t, g: c.g + (1 - c.g) * t, b: c.b + (1 - c.b) * t };
};
const mixColor = (a, b, t) => ({
  r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t,
});

/** 确定性 RNG（mulberry32；支持 state 快照/恢复，对应 Godot rng.state 用法） */
function makeRng(seed) {
  let s = (seed | 0) || 1;
  const next = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    range: (a, b) => a + (b - a) * next(),
    state: () => s,
    set: (v) => { s = v | 0; },
  };
}

/** 三角形汤构建器（对应 Godot MeshBatch.gd 的 SurfaceTool 薄封装） */
function makeBuilder() {
  const pos = [], nor = [], col = [];
  const tri = (a, b, c, tint) => {
    // Godot tri(): normal = (c-a).cross(b-a).normalized()
    const n = normV(cross(sub(c, a), sub(b, a)));
    for (const p of [a, b, c]) {
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      col.push(tint.r, tint.g, tint.b);
    }
  };
  const quad = (a, b, c, d, tint) => { tri(a, b, c, tint); tri(a, c, d, tint); };
  return { pos, nor, col, tri, quad };
}

// ── 树种表（照抄 TreeForms.gd 的 NAMES / SIZE / COLORS / LIMBS）──────────
export const TREE_KINDS = Object.freeze([
  'oak', 'broadleaf', 'pine', 'birch', 'willow', 'maple', 'gold', 'dead', 'elder', 'young',
]);
const OAK = 0, BROAD = 1, PINE = 2, BIRCH = 3, WILLOW = 4, MAPLE = 5, GOLD = 6, DEAD = 7, ELDER = 8, YOUNG = 9;
// Height, trunk radius, radial reach of the first limbs (metres)
const SIZE = [
  [9, 0.44, 3.15], [7, 0.25, 1.98], [11, 0.29, 2.3], [9, 0.16, 1.43], [8, 0.46, 2.84],
  [7, 0.29, 2.36], [8, 0.22, 1.91], [6, 0.3, 1.78], [10, 0.7, 4.25], [2.5, 0.07, 0.6],
];
const COLORS = ['#819843', '#589052', '#345e4b', '#e4ba44', '#9bb546', '#dc4929',
  '#ffa914', '#000000', '#70803a', '#c2cb54'].map(hexColor);
const LIMBS = [10, 8, 9, 11, 10, 9, 9, 7, 11, 6];

const KIND_INDEX = Object.freeze(Object.fromEntries(TREE_KINDS.map((k, i) => [k, i])));

/**
 * 生成一棵树的几何。
 * @param {string} species TREE_KINDS 之一（额外物种见 EXTRA_KINDS：palm/cactus/acacia/cherry/jungle/olive）
 * @param {{seed?:number, lod?:0|1|2, height?:number, width?:number, crown?:number,
 *          density?:number, branches?:number}} [opts]
 * @returns {{positions:Float32Array, normals:Float32Array, colors:Float32Array, tris:number}}
 */
export function buildTreeGeometry(species, opts = {}) {
  const lod = Math.max(0, Math.min(2, Math.floor(opts.lod == null ? 0 : opts.lod)));
  const seed = Math.floor(opts.seed == null ? 1 : opts.seed) >>> 0;
  if (EXTRA_KINDS[species]) return buildExtra(species, { ...opts, lod, seed });

  const kind = KIND_INDEX[species] != null ? KIND_INDEX[species] : BROAD;
  const rng = makeRng((seed ^ (kind * 2654435761)) >>> 0);
  const rand = (a, b) => rng.range(a, b);
  const b = makeBuilder();
  const [sH, sR, sReach] = SIZE[kind];
  const height = sH * (opts.height == null ? 1 : opts.height);
  const radius = sR * (opts.width == null ? 1 : opts.width);
  const reach = sReach * (opts.crown == null ? 1 : opts.crown);
  const density = opts.density == null ? 1 : opts.density;
  const count = Math.max(1, Math.round(LIMBS[kind] * (opts.branches == null ? 1 : opts.branches)));
  let bark = kind === BIRCH ? hexColor('#ede1c9') : darken(hexColor('#664336'), rand(0, 0.24));
  if (kind === DEAD) bark = hexColor('#867169');
  const leaf = COLORS[kind];
  const spine = [];
  const radii = [];

  // _stem：沿路径挤环（相邻段共享环，不裂口；树皮色随方位微变）
  function stem(points, widths, sides, tint) {
    const axis = normV(sub(points[points.length - 1], points[0]));
    let arm = normV(cross(axis, Math.abs(axis.z) < 0.85 ? Z : X));
    let last = [];
    for (let j = 0; j < points.length; j++) {
      const a = points[Math.min(j + 1, points.length - 1)];
      const c = points[Math.max(j - 1, 0)];
      const normal = normV(sub(a, c));
      arm = normV(slideV(arm, normal));
      const ring = [];
      for (let i = 0; i < sides; i++) {
        ring.push(add(points[j], mul(rotAxis(arm, normal, (Math.PI * 2 * i) / sides), widths[j])));
      }
      if (j > 0) {
        for (let i = 0; i < sides; i++) {
          const im = (i + sides - 1) % sides;
          const shade = darken(tint, 0.05 * ((i * 3) % 5));
          b.quad(last[im], ring[im], ring[i], last[i], shade);
          if (kind === BIRCH && sides === 9 && j < 6) birchMark(last[im], ring[im], ring[i], last[i], i, j);
          if (j === points.length - 1) b.tri(points[j], ring[i], ring[im], tint);
        }
      }
      last = ring;
    }
  }

  function birchMark(a, bPt, c, d, i, j) {
    const t = 0.12 + 0.75 * (((i * 0.618 + j * 0.343) % 1) + 1) % 1;
    const offset = mul(normV(cross(sub(c, a), sub(bPt, a))), 0.003);
    const left = add(lerpV(a, bPt, t), offset);
    const right = add(lerpV(d, c, t + 0.01), offset);
    const p = lerpV(left, right, 0.37);
    const h = mul(sub(bPt, a), 0.011);
    b.quad(left, add(p, h), right, sub(p, h), { r: 0.26, g: 0.2, b: 0.18 });
  }

  // _trunk：弯曲主干 + 根部外扩 + 8 根板根
  function trunk() {
    let crooked = 0.055;
    if (kind === ELDER || kind === DEAD || kind === WILLOW) crooked = 0.124;
    if (kind === PINE || kind === BIRCH) crooked = 0.021;
    const direction = rotU(X, rand(0, Math.PI * 2));
    const top = kind === PINE || kind === DEAD ? 1.0 : 0.86;
    for (const t of [-0.018, 0.08, 0.26, 0.43, 0.6, 0.74, top]) {
      const bend = mul(
        rotU(direction, rand(-0.95, 0.95)),
        height * crooked * Math.max(0, t) * rand(0.7, 1.6),
      );
      spine.push(add(mul(U, height * t), bend));
      radii.push(radius * (t < 0 ? 1.6 : 1.05 - t / top));
    }
    stem(spine, radii, 9 - lod * 3, bark);
    const state = rng.state();
    if (lod < 2) {
      const n = lod === 0 ? 8 : 4;
      for (let i = 0; i < n; i++) {
        const ray = rotU(X, i * 2.4);
        const elbow = mul(add(mul(ray, rand(1.1, 2.2)), mul(U, 0.6)), radius);
        const end = mul(sub(mul(rotU(ray, rand(-0.42, 0.42)), rand(3.6, 5.2)), mul(U, 0.37)), radius);
        stem([mul(U, radius * 1.93), elbow, end], [radius * 0.73, radius * 0.52, radius * 0.09], 5 - lod, bark);
      }
    }
    rng.set(state);
  }

  // _crown：树冠团块 + 折叠叶簇（lod 2 为 5 面锥）
  function crown(p, size, ray) {
    const color = darken(leaf, Math.max(0, Math.min(0.36, 0.42 - (p.y / height) * 0.48 + rand(-0.06, 0.08))));
    if (lod === 2) {
      const scale = mul(size, 1.26);
      for (let i = 0; i < 5; i++) {
        const a = add(p, rotU(X, (Math.PI * 2 * i) / 5));
        const bq = add(p, rotU(X, (Math.PI * 2 * (i + 1)) / 5));
        const av = add(p, { x: (a.x - p.x) * scale.x, y: 0, z: (a.z - p.z) * scale.z });
        const bv = add(p, { x: (bq.x - p.x) * scale.x, y: 0, z: (bq.z - p.z) * scale.z });
        b.tri(av, add(p, mul(U, scale.y)), bv, color);
        b.tri(bv, sub(p, mul(U, scale.y)), av, darken(color, 0.18));
      }
      return;
    }
    clump(p, size, color);
    if (lod === 1) return;
    for (let i = 0; i < 6; i++) {
      const axis = rotU(ray, i * 2.4);
      const offset = add(mul(axis, rand(0.52, 0.87)), mul(U, rand(-0.42, 0.55)));
      const baseP = add(p, V(offset.x * size.x, offset.y * size.y, offset.z * size.z));
      let tint = darken(lighten(color, rand(0, 0.1)), Math.max(0, -offset.y * 0.34));
      clump(baseP, mul(size, rand(0.39, 0.64)), tint);
      const sprays = Math.round(11 * density);
      for (let j = 0; j < sprays; j++) {
        const v = rotU(axis, rand(-1.32, 1.32));
        const start = add(baseP, V(
          (v.x * rand(0.18, 0.52) + U.x * rand(-0.4, 0.38)) * size.x,
          (v.y * rand(0.18, 0.52) + rand(-0.4, 0.38)) * size.y,
          (v.z * rand(0.18, 0.52) + U.z * rand(-0.4, 0.38)) * size.z,
        ));
        const length = rand(0.095, 0.22) * size.y;
        const end = add(start, mul(add(v, mul(U, rand(-1.2, 0.75))), length));
        const side = mul(cross(v, U), length * 0.45);
        const mid = add(add(lerpV(start, end, 0.44), mul(U, length * 0.24)), V());
        b.quad(start, sub(mid, side), end, add(mid, side), lighten(tint, rand(0.01, 0.17)));
      }
    }
  }

  function clump(p, size, tint) {
    const lo = [], hi = [];
    for (let i = 0; i < 8; i++) {
      const ray = rotU(X, (-Math.PI * 2 * i) / 8);
      // lo = p + size*(ray*rand - U*rand)；hi = p + size*(ray.rotated(U,-0.32)*rand + U*rand)
      const loR = rand(0.77, 1.12), loD = rand(0.06, 0.42);
      lo.push(add(p, V(ray.x * loR * size.x, -loD * size.y, ray.z * loR * size.z)));
      const r2 = rotU(ray, -0.32), hiR = rand(0.56, 0.92), hiU = rand(0.24, 0.72);
      hi.push(add(p, V(r2.x * hiR * size.x, hiU * size.y, r2.z * hiR * size.z)));
    }
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      b.quad(lo[i], lo[j], hi[j], hi[i], darken(tint, rand(0.01, 0.16)));
      b.tri(hi[i], hi[j], add(p, mul(U, size.y)), lighten(tint, rand(0.01, 0.12)));
      b.tri(lo[j], lo[i], sub(p, mul(U, size.y * 0.74)), darken(tint, 0.33));
    }
  }

  // _curtain：垂柳帘
  function curtain(p, ray, size) {
    const counts = [22, 9, 4];
    for (let i = 0; i < counts[lod]; i++) {
      const v = rotU(ray, rand(-1.45, 1.45));
      const a = add(p, V(v.x * size.x * rand(0.32, 0.8), v.y * size.y * rand(0.32, 0.8), v.z * size.z * rand(0.32, 0.8)));
      const bPt = add(add(a, mul(v, 0.38)), mul(U, -height * 0.18));
      const cPt = sub(add(bPt, mul(U, -height * rand(0.08, 0.25))), mul(v, 0.14));
      const width = mul(cross(v, U), size.x * rand(0.03, 0.095) * (1 + lod));
      const tint = darken(leaf, rand(0.05, 0.41));
      b.quad(sub(a, width), add(a, width), add(bPt, width), sub(bPt, width), tint);
      b.tri(sub(bPt, width), add(bPt, width), cPt, lighten(tint, 0.085));
      if (lod === 0) {
        for (let j = 0; j < 8; j++) {
          const tip = lerpV(bPt, cPt, j * 0.12);
          const far = mul(width, j % 2 ? 2 : -2);
          b.tri(sub(tip, width), add(tip, width), sub(add(tip, far), mul(U, 0.31)), tint);
        }
      }
    }
  }

  // _branches：枝 + 树冠
  function branches() {
    const phase = rand(0, Math.PI * 2);
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const along = 2.0 + t * 3.34;
      const j = Math.floor(along);
      const a = lerpV(spine[j], spine[j + 1], along - j);
      const ray = rotU(X, phase + i * 2.4 + rand(-0.25, 0.25));
      const spread = reach * (1.0 - 0.55 * t * t) * rand(0.77, 1.12);
      const center = add(
        add(a, mul(ray, spread * 0.49)),
        mul(U, height * rand(0.065, 0.18) * (1 - t * 0.6)),
      );
      const tip = add(a, mul(rotU(ray, rand(-0.32, 0.32)), spread));
      tip.y = height * (0.54 + t * 0.35 + rand(-0.055, 0.047));
      const fork = add(
        add(center, mul(rotU(ray, 1.0), spread * 0.52)),
        mul(U, (tip.y - center.y) * 0.68),
      );
      const r = radius * (0.49 - t * 0.29);
      const state = rng.state();
      if (lod < 2 || kind === DEAD) {
        stem([a, center, tip], [r, r * 0.61, r * 0.1], lod < 2 ? 6 - lod * 2 : 3, bark);
      }
      if (lod === 0 || (kind === DEAD && lod === 1)) {
        stem([center, fork], [r * 0.53, r * 0.09], 4, bark);
        const twig = lerpV(tip, center, 0.44);
        stem([twig, add(add(twig, mul(rotU(ray, -1.1), spread * 0.27)), mul(U, height * 0.092))], [r * 0.26, r * 0.04], 3, bark);
      }
      if (kind !== DEAD) {
        const size = V(reach * 0.54, height * 0.14, reach * 0.49);
        const sz = mul(size, Math.sqrt(density));
        if (kind === OAK || kind === ELDER || kind === WILLOW) sz.y *= 0.84;
        crown(tip, sz, ray);
        if (lod < 2) crown(fork, mul(sz, 0.79), mul(ray, -1));
        if (kind === WILLOW) curtain(tip, ray, sz);
      }
      rng.set(state);
    }
    if (kind !== DEAD) {
      crown(spine[spine.length - 1], mul(V(reach * 0.65, height * 0.15, reach * 0.65), Math.sqrt(density)), X);
    }
  }

  // _fir：松树层叠轮生
  function fir() {
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const apex = mul(U, height * (0.45 + 0.55 * i / Math.max(1, count - 1)));
      const spread = reach * (1.0 - 0.83 * t) * Math.sqrt(density);
      const color = lighten(leaf, t * 0.11);
      const n = [15, 10, 6][lod];
      const rim = [];
      for (let j = 0; j < n; j++) {
        const ray = rotU(X, (Math.PI * 2 * j) / n + 2.4 * i);
        rim.push(sub(add(apex, mul(ray, spread * rand(0.74, 1.11))), mul(U, height * rand(0.15, 0.23))));
      }
      for (let j = 0; j < n; j++) {
        const jm = (j + n - 1) % n;
        b.tri(rim[jm], apex, rim[j], color);
        b.tri(rim[j], sub(apex, mul(U, height * 0.17)), rim[jm], darken(color, 0.35));
        if (lod === 0) {
          const end = rim[j];
          const shoulder = lerpV(apex, end, 0.57);
          const side = mul(normV(cross(end, U)), spread * 0.2);
          const ridge = add(shoulder, mul(U, 0.31));
          const tip = sub(V(end.x * 1.13, end.y, end.z * 1.13), mul(U, 0.17));
          b.quad(sub(shoulder, side), ridge, add(shoulder, side), tip, lighten(color, rand(0.02, 0.13)));
        }
      }
    }
  }

  trunk();
  if (kind === PINE) fir();
  else branches();

  return finish(b);
}

function finish(b) {
  return {
    positions: Float32Array.from(b.pos),
    normals: Float32Array.from(b.nor),
    colors: Float32Array.from(b.col),
    tris: b.pos.length / 9,
  };
}

// ── LandscapePlants.gd：palm / cactus / acacia / cherry / jungle ──────────
// （extra 物种按上游的 Kind 参数走 _palm / _cactus / _broadleaf(kind)）
const EXTRA_KINDS = Object.freeze({
  palm: 'palm', cactus: 'cactus', acacia: 'acacia', cherry: 'cherry', jungle: 'jungle',
  agave: 'agave', fern: 'fern', blossoms: 'blossoms', dry_grass: 'dry_grass',
});

function buildExtra(species, opts) {
  const rng = makeRng(((opts.seed || 1) ^ 0x9e3779b9) >>> 0);
  const rand = (a, b) => rng.range(a, b);
  const b = makeBuilder();
  const lod = opts.lod == null ? 0 : opts.lod;
  const far = lod >= 2;
  const spread = 1;

  function tube(a, bPt, r, endR, tint, n = 6) {
    const axis = normV(sub(bPt, a));
    const arm = normV(cross(axis, Math.abs(axis.z) < 0.9 ? Z : X));
    for (let i = 0; i < n; i++) {
      const v = rotAxis(arm, axis, (Math.PI * 2 * i) / n);
      const w = rotAxis(arm, axis, (Math.PI * 2 * (i + 1)) / n);
      b.quad(add(a, mul(v, r)), add(bPt, mul(v, endR)), add(bPt, mul(w, endR)), add(a, mul(w, r)), darken(tint, 0.04 * (i % 3)));
      b.tri(bPt, add(bPt, mul(w, endR)), add(bPt, mul(v, endR)), lighten(tint, 0.09));
    }
  }

  function clump(p, size, tint) {
    const lo = [], hi = [];
    for (let i = 0; i < 8; i++) {
      const ray = rotU(X, (-Math.PI * 2 * i) / 8);
      const loR = rand(0.77, 1.12), loD = rand(0.06, 0.42);
      lo.push(add(p, V(ray.x * loR * size.x, -loD * size.y, ray.z * loR * size.z)));
      const r2 = rotU(ray, -0.32), hiR = rand(0.56, 0.92), hiU = rand(0.24, 0.72);
      hi.push(add(p, V(r2.x * hiR * size.x, hiU * size.y, r2.z * hiR * size.z)));
    }
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      b.quad(lo[i], lo[j], hi[j], hi[i], darken(tint, rand(0.01, 0.16)));
      b.tri(hi[i], hi[j], add(p, mul(U, size.y)), lighten(tint, rand(0.01, 0.12)));
      b.tri(lo[j], lo[i], sub(p, mul(U, size.y * 0.74)), darken(tint, 0.33));
    }
  }

  // _blade / _shoot：LandscapePlants.gd 的叶刃与嫩芽（蕨/龙舌兰/枯草共用）
  function blade(base, ridge, tip, wing, tint) {
    const edge = sub(ridge, mul(U, lenV(wing) * 0.36));
    b.tri(base, ridge, add(edge, wing), tint);
    b.tri(ridge, tip, add(edge, wing), lighten(tint, 0.08));
    b.tri(ridge, base, sub(edge, wing), darken(tint, 0.14));
    b.tri(tip, ridge, sub(edge, wing), tint);
  }
  function shoot(base, elbow, tip, side, tint) {
    b.quad(sub(base, side), sub(elbow, mul(side, 0.6)), add(elbow, mul(side, 0.6)), add(base, side), tint);
    b.tri(sub(elbow, mul(side, 0.6)), tip, add(elbow, mul(side, 0.6)), lighten(tint, 0.13));
  }

  function canopy(p, width, depth, tint) {
    if (!far) { const st = rng.state(); clump(p, V(width, depth, width), tint); rng.set(st); return; }
    const top = add(p, mul(U, depth));
    const bottom = sub(p, mul(U, depth * 0.76));
    let a = add(p, mul(X, width));
    for (let i = 0; i < 6; i++) {
      const bq = sub(p, mul(rotU(X, (-Math.PI * 2 * (i + 1)) / 6), width));
      b.tri(a, bq, top, tint);
      b.tri(bq, a, bottom, darken(tint, 0.26));
      a = bq;
    }
  }

  function stem(points, widths, tint, sides) {
    const axis = normV(sub(points[points.length - 1], points[0]));
    let arm = normV(cross(axis, Math.abs(axis.z) < 0.85 ? Z : X));
    let last = [];
    for (let j = 0; j < points.length; j++) {
      const a = points[Math.min(j + 1, points.length - 1)];
      const c = points[Math.max(j - 1, 0)];
      const normal = normV(sub(a, c));
      arm = normV(slideV(arm, normal));
      const ring = [];
      for (let i = 0; i < sides; i++) {
        ring.push(add(points[j], mul(rotAxis(arm, normal, (Math.PI * 2 * i) / sides), widths[j])));
      }
      if (j > 0) {
        for (let i = 0; i < sides; i++) {
          const im = (i + sides - 1) % sides;
          b.quad(last[im], ring[im], ring[i], last[i], darken(tint, 0.045 * ((i + j) % 3)));
          if (j === points.length - 1) b.tri(points[j], ring[i], ring[im], lighten(tint, 0.08));
        }
      }
      last = ring;
    }
  }

  if (species === 'agave') {
    const phase = rand(0, Math.PI * 2);
    const count = far ? 7 : 12;
    for (let i = 0; i < count; i++) {
      const ray = rotU(X, phase + i * 2.4);
      const tier = i / (count - 1);
      const reach = mul(ray, (0.59 - 0.49 * tier) * rand(0.86, 1.1));
      const rise = mul(U, 0.23 + 0.62 * tier);
      const ridge = add(add(mul(reach, 0.46), mul(rise, 0.35)), mul(U, 0.065));
      const blue = mixColor(hexColor('#28736a'), hexColor('#a9ce79'), tier);
      blade(V(0, 0, 0), ridge, add(reach, rise), mul(cross(ray, U), 0.105 - 0.046 * tier), blue);
    }
    return finish(b);
  }

  if (species === 'fern') {
    const phase = rand(0, Math.PI * 2);
    const count = far ? 4 : 5;
    const pairs = far ? 2 : 3;
    for (let i = 0; i < count; i++) {
      const ray = rotU(X, phase + (Math.PI * 2 * i) / count);
      const side = cross(ray, U);
      const elbow = add(mul(ray, 0.26), mul(U, rand(0.28, 0.51)));
      const tip = sub(add(elbow, mul(ray, rand(0.26, 0.4))), mul(U, 0.12));
      const green = darken(hexColor('#68a544'), rand(0, 0.22));
      shoot(V(0, 0, 0), elbow, tip, mul(side, 0.024), green);
      for (let j = 0; j < pairs; j++) {
        const t = j / pairs;
        const a = lerpV(elbow, tip, t);
        const bq = lerpV(elbow, tip, t + 0.9 / pairs);
        const edge = add(add(bq, mul(ray, 0.045)), mul(U, 0.03));
        const wing = mul(side, 0.145 - 0.09 * t);
        b.tri(a, bq, add(edge, wing), green);
        b.tri(bq, a, sub(edge, wing), lighten(green, 0.12));
      }
    }
    return finish(b);
  }

  if (species === 'blossoms') {
    const phase = rand(0, Math.PI * 2);
    const count = far ? 3 : 4;
    for (let i = 0; i < count; i++) {
      const ray = rotU(X, phase + (Math.PI * 2 * i) / count);
      const side = cross(ray, U);
      const base = mul(ray, 0.048);
      const bud = add(mul(ray, rand(0.11, 0.2)), mul(U, rand(0.31, 0.55)));
      const stem = hexColor('#528642');
      b.quad(sub(base, mul(side, 0.012)), sub(bud, mul(side, 0.008)), add(bud, mul(side, 0.008)), add(base, mul(side, 0.012)), stem);
      b.tri(base, lerpV(base, bud, 0.45), add(mul(ray, 0.25), mul(U, 0.18)), stem);
      b.tri(base, add(mul(side, 0.19), mul(U, 0.22)), lerpV(base, bud, 0.41), lighten(stem, 0.19));
      const pink = lighten(hexColor('#ed578e'), rand(0, 0.35));
      for (let j = 0; j < 5; j++) {
        const petal = rotU(ray, (-Math.PI * 2 * j) / 5);
        const rim = add(add(bud, mul(petal, 0.077)), mul(U, 0.034));
        const half = mul(cross(petal, U), 0.046);
        b.tri(bud, sub(rim, half), add(rim, half), lighten(pink, 0.06 * (j % 2)));
      }
      const heart = add(bud, mul(U, 0.015));
      b.tri(sub(sub(heart, mul(X, 0.026)), mul(Z, 0.014)), sub(add(heart, mul(X, 0.026)), mul(Z, 0.014)),
        add(heart, mul(Z, 0.028)), hexColor('#ffcf51'));
    }
    return finish(b);
  }

  if (species === 'dry_grass') {
    const phase = rand(0, Math.PI * 2);
    const n = far ? 8 : 14;
    for (let i = 0; i < n; i++) {
      const ray = rotU(X, phase + i * 2.4);
      const side = cross(ray, U);
      const straw = mixColor(hexColor('#b7803d'), hexColor('#f2d687'), rand(0, 1));
      const base = mul(ray, rand(0.01, 0.09));
      const h = i < 4 ? rand(0.59, 0.79) : rand(0.24, 0.53);
      const elbow = add(add(base, mul(ray, 0.06)), mul(U, h * 0.61));
      const tip = add(add(base, mul(ray, rand(0.13, 0.32))), mul(U, h));
      shoot(base, elbow, tip, mul(side, rand(0.014, 0.03)), straw);
      if (i < 4 && !far) {
        const grain = mul(normV(sub(tip, elbow)), 0.072);
        b.quad(sub(tip, grain), sub(tip, mul(side, 0.025)), add(tip, grain), add(tip, mul(side, 0.025)), hexColor('#e6b960'));
      }
    }
    return finish(b);
  }

  if (species === 'cactus') {
    const h = rand(4.3, 6.6), r = h * 0.059;
    const skin = darken(hexColor('#47845b'), rand(0, 0.13));
    stem([V(0, -0.15, 0), mul(U, h - r), mul(U, h)], [r, r, r * 0.51], skin, far ? 6 : 14);
    const phase = rand(0, Math.PI * 2);
    const arms = 3 + Math.floor(rand(0, 1.999));
    for (let i = 0; i < arms; i++) {
      const ray = rotU(X, phase + i * 2.4);
      const joint = mul(U, h * (0.25 + 0.085 * i));
      const reach = mul(ray, rand(1.18, 1.62) * spread);
      const elbow = add(add(joint, reach), mul(U, r * 1.25));
      const tip = add(reach, mul(U, h * rand(0.69, 0.94)));
      const width = r * rand(0.56, 0.71);
      if (far) stem([joint, elbow, tip], [width, width, width * 0.84], skin, 4);
      else {
        stem([joint, add(joint, mul(reach, 0.66)), elbow, sub(tip, mul(U, width)), tip],
          [width, width, width, width, width * 0.48], skin, 10);
        if (i % 2 === 0) clump(tip, V(0.14, 0.16, 0.14), hexColor('#ed6550'));
      }
    }
    return finish(b);
  }

  if (species === 'palm') {
    const h = rand(5.1, 7.9);
    const lean = mul(rotU(X, rand(0, Math.PI * 2)), h * rand(0.16, 0.31));
    const neck = add(mul(U, h), lean);
    const bend = add(mul(U, h * 0.52), mul(lean, 0.75));
    const bark = hexColor('#91603b');
    if (far) stem([V(0, -0.15, 0), bend, neck], [0.29 * spread, 0.18 * spread, 0.13 * spread], bark, 5);
    else {
      stem([V(0, -0.15, 0), add(mul(U, h * 0.22), mul(lean, 0.38)), bend, add(mul(U, h * 0.8), mul(lean, 0.97)), neck],
        [0.32 * spread, 0.215 * spread, 0.18 * spread, 0.14 * spread, 0.17 * spread], bark, 8);
    }
    const phase = rand(0, Math.PI * 2);
    for (let i = 0; i < 12; i++) {
      const ray = rotU(X, phase + i * 2.4);
      const tier = i / 11;
      const length = (3.05 - tier * 1.45) * spread * rand(0.88, 1.12);
      const lift = 0.48 + tier * 0.9;
      const drop = rand(1.05, 1.45) - tier * 2.05;
      const green = mixColor(hexColor('#397532'), hexColor('#9dbd3c'), tier);
      const tip = sub(add(neck, mul(ray, length)), mul(U, drop));
      const wing = mul(cross(ray, U), 0.42 * spread);
      if (far) {
        const mid = add(add(neck, mul(ray, length * 0.52)), mul(U, lift - drop * 0.5));
        b.tri(neck, mid, add(tip, add(wing, mul(U, 0))), green);
        b.tri(neck, mid, sub(tip, wing), darken(green, 0.12));
        continue;
      }
      let p = neck;
      for (let j = 0; j < 7; j++) {
        const t = (j + 1) / 7;
        const q = add(lerpV(neck, tip, t), mul(U, 4.0 * t * (1 - t) * lift));
        const width = Math.sin(Math.PI * (t - 0.07));
        const edge = add(add(lerpV(p, q, 0.35), mul(ray, length * 0.11)), mul(U, -0.15 * width));
        const end = add(q, mul(add(mul(ray, length * 0.045), mul(U, -0.23 * width)), 1));
        const side = mul(wing, width);
        void end;
        b.quad(p, q, add(end, mul(side, 0.82)), add(edge, side), green);
        b.quad(q, p, sub(edge, side), sub(end, mul(side, 0.82)), darken(green, 0.12));
        p = q;
      }
    }
    if (!far) {
      for (let i = 0; i < 3; i++) {
        const fruit = sub(add(neck, mul(rotU(X, phase + (i * Math.PI * 2) / 3), 0.17)), mul(U, 0.17));
        clump(fruit, V(0.15, 0.2, 0.15), hexColor('#80602b'));
      }
    }
    return finish(b);
  }

  // _broadleaf(kind)：acacia / cherry / jungle
  const isCherry = species === 'cherry';
  const isJungle = species === 'jungle';
  const isAcacia = species === 'acacia';
  const phase = rand(0, Math.PI * 2);
  const ray = rotU(X, phase);
  let h = rand(4.8, 6.4);
  let fork = 0.39, radius = 0.28, reach = 2.4, depth = 0.55, count = 6;
  let bark = hexColor('#654432');
  let leaf = hexColor('#91a438');
  if (isCherry) { fork = 0.3; reach = 1.72; depth = 1.21; bark = hexColor('#513135'); leaf = hexColor('#f793b1'); count = 7; }
  else if (isJungle) { h = rand(7.6, 9.7); fork = 0.58; radius = 0.51; reach = 2.55; depth = 1.85; bark = hexColor('#624738'); leaf = hexColor('#38814a'); count = 8; }
  reach *= spread;
  const crotch = add(mul(U, h * fork), mul(ray, rand(0.24, 0.58)));
  const center = sub(mul(U, h - depth), mul(ray, 0.22));
  stem([V(0, -0.15, 0), crotch, center], [radius * 1.36, radius * 0.82, radius * 0.32], bark, far ? 5 : 8);
  canopy(center, reach * 0.93, depth, lighten(leaf, 0.09));
  for (let i = 0; i < count; i++) {
    const direction = rotU(ray, (Math.PI * 2 * i) / count + rand(-0.19, 0.19));
    const offset = mul(direction, reach * rand(0.8, 1.12));
    const drop = isAcacia ? rand(0.02, 0.19) : depth * rand(0.24, 0.96);
    const pad = sub(add(center, offset), mul(U, drop));
    const start = lerpV(crotch, center, rand(0, 0.34));
    const knee = add(lerpV(start, pad, 0.48), mul(cross(direction, U), reach * rand(-0.16, 0.16)));
    knee.y -= isCherry ? 0.42 : 0.15;
    const tint = darken(leaf, rand(0, 0.16));
    if (far) tube(start, pad, radius * 0.52, 0.06, bark, 3);
    else stem([start, knee, pad], [radius * 0.53, radius * 0.36, 0.05], bark, 5);
    canopy(pad, reach * 0.76, depth, tint);
    if (far) continue;
    const twig = sub(add(pad, mul(rotU(direction, 0.91), reach * 0.45)), mul(U, depth * 0.32));
    tube(knee, twig, radius * 0.27, 0.035, bark, 4);
    canopy(twig, reach * 0.43, depth * 0.68, lighten(tint, 0.14));
    if (isJungle) {
      const anchor = add(pad, mul(offset, 0.32));
      const low = sub(add(anchor, mul(direction, 0.28)), mul(U, 2.6 + 0.23 * i));
      tube(anchor, low, 0.052, 0.019, hexColor('#457339'), 3);
      const foot = add(V(0, -0.15, 0), mul(direction, 1.32));
      const ridge = add(mul(U, 0.42), mul(direction, 0.81));
      const side = mul(cross(direction, U), 0.24);
      const high = lerpV(V(0, -0.15, 0), crotch, 0.46);
      b.quad(sub(V(0, -0.15, 0), side), high, ridge, foot, bark);
      b.quad(foot, ridge, high, add(V(0, -0.15, 0), side), darken(bark, 0.14));
    }
  }
  return finish(b);
}

/** 站点物种名（floraSites）→ 几何物种名（未知回落 broadleaf，olive 用 oak） */
export function resolveTreeKind(species) {
  if (KIND_INDEX[species] != null) return species;
  if (EXTRA_KINDS[species]) return species;
  if (species === 'olive') return 'oak';
  return 'broadleaf';
}
