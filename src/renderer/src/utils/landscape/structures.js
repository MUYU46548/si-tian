/**
 * structures.js —— 木桥 / 营地 / 木平台几何（纯函数，产出 triangle soup，无 DOM / 无 three）
 *
 * 逐函数移植自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain)：
 *   MIT License, Copyright (c) 2026 BugMaker
 *   上游出处：vendor/lowpoly-terrain/Scripts/Structures/Footbridge.gd
 *             vendor/lowpoly-terrain/Scripts/Structures/Camp.gd
 *             vendor/lowpoly-terrain/Scripts/Structures/LandscapeCrossing.gd（camp 平台段）
 *             vendor/lowpoly-terrain/Scripts/Common/MeshBatch.gd（plank / beam / tube / clump）
 *   （上游为 Godot GDScript；此处重写为纯 JS；几何尺寸为米级，桥长 9.5m）
 */

const UP = { x: 0, y: 1, z: 0 };
const RX = { x: 1, y: 0, z: 0 };
const RY = { x: 0, y: 1, z: 0 };
const RZ = { x: 0, y: 0, z: 1 };
const V = (x = 0, y = 0, z = 0) => ({ x, y, z });
const add = (a, b) => V(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a, s) => V(a.x * s, a.y * s, a.z * s);
const lerpV = (a, b, t) => V(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
const cross = (a, b) => V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const lenV = (a) => Math.hypot(a.x, a.y, a.z);
const normV = (a) => { const l = lenV(a) || 1; return V(a.x / l, a.y / l, a.z / l); };
function rotAxis(v, axis, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const k = (axis.x * v.x + axis.y * v.y + axis.z * v.z) * (1 - c);
  const cr = cross(axis, v);
  return V(v.x * c + cr.x * s + axis.x * k, v.y * c + cr.y * s + axis.y * k, v.z * c + cr.z * s + axis.z * k);
}
const rotU = (v, a) => rotAxis(v, UP, a);

function hexColor(hex) {
  const h = hex.replace('#', '');
  return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255 };
}
const darken = (c, t) => ({ r: c.r * (1 - t), g: c.g * (1 - t), b: c.b * (1 - t) });
const lighten = (c, t) => ({ r: c.r + (1 - c.r) * t, g: c.g + (1 - c.g) * t, b: c.b + (1 - c.b) * t });

function makeRng(seed) {
  let s = (seed | 0) || 1;
  const next = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { range: (a, b) => a + (b - a) * next() };
}

// ── 网格构建器（对应 Godot MeshBatch.gd）──────────────────────────────────
const BASIS_ID = { x: RX, y: RY, z: RZ };
function basisFromAxis(axis, angle) {
  return { x: rotAxis(RX, axis, angle), y: rotAxis(RY, axis, angle), z: rotAxis(RZ, axis, angle) };
}
function makeBuilder() {
  const pos = [], nor = [], col = [];
  const tri = (a, b, c, tint) => {
    const n = normV(cross(sub(c, a), sub(b, a)));
    for (const p of [a, b, c]) { pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); col.push(tint.r, tint.g, tint.b); }
  };
  const quad = (a, b, c, d, tint) => { tri(a, b, c, tint); tri(a, c, d, tint); };
  /** plank(p, size, tint, axes)：三轴基拼六面盒（双面） */
  const plank = (p, size, tint, axes = BASIS_ID) => {
    const a = mul(axes.x, size.x / 2), bb = mul(axes.y, size.y / 2), c = mul(axes.z, size.z / 2);
    for (const sign of [-1, 1]) {
      const x = mul(a, sign), z = mul(c, sign);
      quad(add(sub(sub(p, x), bb), z), add(sub(add(p, x), bb), z), add(add(add(p, x), bb), z), add(sub(add(p, x), bb), z), tint);
      quad(add(sub(add(p, x), bb), z), add(add(add(p, x), bb), z), sub(add(add(p, x), bb), z), sub(add(sub(add(p, x), bb), z), mul(z, 2)), tint);
      const y = mul(bb, sign);
      quad(sub(add(add(p, mul(a, -1)), y), z), sub(add(add(p, a), y), z), add(add(add(p, a), y), z), add(sub(add(p, mul(a, -1)), y), z), tint);
    }
  };
  /** beam(a, b, width, tint) */
  const beam = (a, bPt, width, tint) => {
    const axis = normV(sub(bPt, a));
    const side = normV(cross(axis, Math.abs(axis.z) < 0.9 ? RZ : RX));
    plank(lerpV(a, bPt, 0.5), V(width, lenV(sub(bPt, a)), width), tint,
      { x: side, y: axis, z: cross(side, axis) });
  };
  const tube = (a, bPt, r, endR, tint, n = 6) => {
    const axis = normV(sub(bPt, a));
    const arm = normV(cross(axis, Math.abs(axis.z) < 0.9 ? RZ : RX));
    for (let i = 0; i < n; i++) {
      const v = rotAxis(arm, axis, (Math.PI * 2 * i) / n);
      const w = rotAxis(arm, axis, (Math.PI * 2 * (i + 1)) / n);
      quad(add(a, mul(v, r)), add(bPt, mul(v, endR)), add(bPt, mul(w, endR)), add(a, mul(w, r)), darken(tint, 0.04 * (i % 3)));
      tri(bPt, add(bPt, mul(w, endR)), add(bPt, mul(v, endR)), lighten(tint, 0.09));
    }
  };
  const clump = (p, size, tint, rand) => {
    const lo = [], hi = [];
    for (let i = 0; i < 8; i++) {
      const ray = rotU(RX, (-Math.PI * 2 * i) / 8);
      const loR = rand(0.77, 1.12), loD = rand(0.06, 0.42);
      lo.push(add(p, V(ray.x * loR * size.x, -loD * size.y, ray.z * loR * size.z)));
      const r2 = rotU(ray, -0.32), hiR = rand(0.56, 0.92), hiU = rand(0.24, 0.72);
      hi.push(add(p, V(r2.x * hiR * size.x, hiU * size.y, r2.z * hiR * size.z)));
    }
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      quad(lo[i], lo[j], hi[j], hi[i], darken(tint, rand(0.01, 0.16)));
      tri(hi[i], hi[j], add(p, mul(UP, size.y)), lighten(tint, rand(0.01, 0.12)));
      tri(lo[j], lo[i], sub(p, mul(UP, size.y * 0.74)), darken(tint, 0.33));
    }
  };
  const finish = () => ({
    positions: Float32Array.from(pos), normals: Float32Array.from(nor),
    colors: Float32Array.from(col), tris: pos.length / 9,
  });
  return { tri, quad, plank, beam, tube, clump, finish };
}

/** Footbridge.gd: deck(x) = 1.24 - 0.021 x^2（拱高） */
export function bridgeDeck(x) { return 1.24 - 0.021 * x * x; }

/**
 * 木桥几何（桥长 9.5m、宽约 2.4–2.5m，中央拱起；两端柱在 x=±4.47 处落脚 -0.38）。
 * 上游 Footbridge.gd 的 bridge()：33 块桥板 + 铁钉 + 两侧栏杆柱/横梁/扶手 + 两盏灯笼。
 */
export function buildFootbridgeGeometry(seed = 425) {
  const m = makeBuilder();
  const paper = makeBuilder();
  const rng = makeRng(seed);
  const rand = (a, b) => rng.range(a, b);
  const BARK = hexColor('#623b2b'), OAK = hexColor('#915035'), IRON = hexColor('#3b3031');
  for (let i = -16; i <= 16; i++) {
    const x = i * 0.29;
    const tint = darken(hexColor('#bb7642'), rand(0, 0.28));
    const axes = basisFromAxis(RZ, Math.atan(-0.042 * x));
    m.plank(V(x, bridgeDeck(x) - 0.055, rand(-0.035, 0.035)), V(0.278, 0.12, rand(2.35, 2.52)), tint, axes);
    for (const side of [-0.8, 0.8]) {
      m.plank(V(x, bridgeDeck(x) + 0.01, side), V(0.038, 0.016, 0.038), IRON, axes);
    }
  }
  for (const side of [-1.0, 1.0]) {
    let last = V(0, 0, 0);
    for (let i = -3; i <= 3; i++) {
      const x = 1.49 * i;
      const p = V(x, bridgeDeck(x), side);
      const tall = Math.abs(i) === 3 && x * side < 0;
      const h = tall ? 2.26 : 1.02;
      const foot = (Math.abs(i) === 1 || Math.abs(i) === 2) ? -0.39 : p.y - 0.38;
      m.beam(V(x, foot, side), add(p, mul(UP, h)), 0.18, BARK);
      m.plank(add(p, mul(UP, h)), V(0.24, 0.075, 0.24), OAK);
      for (let k = 0; k < 2; k++) {
        m.plank(add(p, mul(UP, 0.7 + 0.055 * k)), V(0.205, 0.037, 0.205), hexColor('#c89458'));
      }
      if (i > -3) {
        m.beam(sub(last, mul(UP, 0.2)), sub(p, mul(UP, 0.2)), 0.24, BARK);
        m.beam(add(last, mul(UP, 0.86)), add(p, mul(UP, 0.86)), 0.125, OAK);
        m.beam(add(last, mul(UP, 0.36)), add(p, mul(UP, 0.36)), 0.068, BARK);
      }
      if (Math.abs(i) === 1) {
        for (const dx of [-0.86, 0.86]) {
          m.beam(sub(p, mul(UP, 0.98)), sub(add(p, mul(RX, dx)), mul(UP, 0.21)), 0.13, OAK);
        }
      }
      if (tall) {
        const top = add(p, mul(UP, 2.08));
        m.beam(sub(top, mul(RX, 0.62)), add(top, mul(RX, 0.62)), 0.105, BARK);
        const center = sub(add(top, mul(RX, side * 0.43)), mul(UP, 0.44));
        m.tube(center, add(center, mul(UP, 0.43)), 0.02, 0.02, IRON);
        paper.tube(sub(center, mul(UP, 0.21)), add(center, mul(UP, 0.21)), 0.168, 0.168, hexColor('#ffcb63'), 8);
        for (const cap of [-1, 1]) {
          m.tube(add(center, mul(UP, cap * 0.19)), add(center, mul(UP, cap * 0.26)), 0.215, 0.154, IRON, 8);
        }
        for (let j = 0; j < 4; j++) {
          const rail = add(center, mul(rotU(RX, Math.PI * 0.5 * j), 0.167));
          m.beam(sub(rail, mul(UP, 0.19)), add(rail, mul(UP, 0.19)), 0.021, BARK);
        }
      }
      last = p;
    }
  }
  // 灯笼并入同一几何（上游是 unlit 材质；司天侧一起用顶点色渲染）
  const main = m.finish();
  const glow = paper.finish();
  return mergeGeometries([main, glow]);
}

function mergeGeometries(list) {
  let n = 0;
  for (const g of list) n += g.positions.length;
  const positions = new Float32Array(n), normals = new Float32Array(n), colors = new Float32Array(n);
  let o = 0;
  for (const g of list) {
    positions.set(g.positions, o); normals.set(g.normals, o); colors.set(g.colors, o);
    o += g.positions.length;
  }
  return { positions, normals, colors, tris: n / 9 };
}

/**
 * 营地构件：帐篷（_tent）+ 火堆（_hearth），抄 Camp.gd。
 */
export function buildCampGeometry(seed = 713) {
  const m = makeBuilder();
  const rng = makeRng(seed);
  const rand = (a, b) => rng.range(a, b);
  const BARK = hexColor('#633b2b'), OAK = hexColor('#ab6839'), CUT = hexColor('#e5ac65');
  const CORD = hexColor('#ffe3a4'), IRON = hexColor('#42383a'), STONE = hexColor('#a59988');
  const CANVAS = hexColor('#edaa2d'), RUST = hexColor('#ba482b'), TEAL = hexColor('#30746b');

  // _tent(p = (-0.45, 0, -0.92))
  {
    const p = V(-0.45, 0, -0.92);
    const axes = basisFromAxis(UP, 0.26);
    const side = axes.x;
    const front = mul(axes.z, 1.43);
    const peak = add(p, mul(UP, 2.12));
    m.beam(sub(peak, mul(front, 1.13)), add(peak, mul(front, 1.13)), 0.09, BARK);
    m.tri(sub(sub(p, front), mul(side, 1.32)), add(sub(p, front), mul(side, 1.32)), sub(peak, front), darken(CANVAS, 0.22));
    m.plank(add(add(p, mul(front, 0.43)), mul(UP, 0.02)), V(1.4, 0.04, 2.35), RUST, axes);
    for (let i = 0; i < 3; i++) {
      m.beam(add(sub(add(p, mul(front, 1.04 + i * 0.08)), mul(side, 0.69)), mul(UP, 0.043)),
        add(add(add(p, mul(front, 1.04 + i * 0.08)), mul(side, 0.69)), mul(UP, 0.043)), 0.024, CORD);
    }
    m.tube(add(sub(p, mul(side, 0.63)), mul(UP, 0.2)), add(add(p, mul(side, 0.63)), mul(UP, 0.2)), 0.18, 0.18, TEAL, 9);
    for (const s of [-1, 1]) {
      const foot = add(p, mul(side, s * 1.32));
      const end = mul(front, s);
      m.quad(sub(peak, end), sub(foot, end), add(foot, end), add(peak, end), CANVAS);
      m.beam(sub(foot, front), add(foot, front), 0.095, RUST);
      m.beam(sub(foot, front), sub(peak, front), 0.065, OAK);
      m.beam(add(foot, front), add(peak, front), 0.08, CORD);
      const tie = add(add(lerpV(foot, peak, 0.27), front), mul(axes.z, 0.1));
      m.tri(add(peak, front), add(foot, front), tie, CANVAS);
      m.tri(add(peak, front), tie, add(add(p, front), mul(side, s * 0.74)), hexColor('#ffca59'));
      m.tri(add(foot, front), tie, add(add(p, front), mul(side, s * 0.74)), OAK);
      m.beam(add(peak, front), tie, 0.05, CORD);
      for (const t of [-1, 1]) {
        const peg = add(add(foot, mul(side, s * 0.48)), mul(front, t * 0.8));
        m.beam(peg, add(peg, mul(UP, 0.22)), 0.07, BARK);
        m.beam(add(peg, mul(UP, 0.16)), add(lerpV(foot, peak, 0.46), mul(front, t * 0.84)), 0.021, CORD);
      }
    }
  }
  // _hearth(p = (1.28, 0, 1.64))
  {
    const p = V(1.28, 0, 1.64);
    m.tube(p, add(p, mul(UP, 0.04)), 0.56, 0.54, IRON, 12);
    for (let i = 0; i < 12; i++) {
      const ray = rotU(RX, (i * Math.PI * 2) / 12);
      m.clump(add(add(p, mul(ray, 0.59)), mul(UP, 0.08)), V(0.2, rand(0.14, 0.23), 0.2), darken(STONE, rand(0, 0.32)), rand);
    }
    for (let i = 0; i < 3; i++) {
      const arm = mul(rotU(RX, (i * Math.PI) / 3), 0.44);
      const c = add(p, mul(UP, 0.12 + i * 0.08));
      m.tube(sub(c, arm), add(c, arm), 0.09, 0.08, BARK);
      m.tube(add(c, arm), mul(add(c, arm), 1.02), 0.065, 0.065, CUT);
      const coal = add(add(p, mul(arm, 0.34)), mul(UP, 0.24));
      m.tube(coal, sub(add(coal, mul(UP, 0.52 - i * 0.1)), mul(RX, 0.08)), 0.15, 0.01, hexColor('#ff7623'));
      m.clump(add(coal, mul(UP, 0.06)), V(0.13, 0.23, 0.13), hexColor('#ffcf41'), rand);
    }
  }
  return m.finish();
}

/**
 * 营地木平台（LandscapeCrossing.camp 的 deck 段）：18 块板 + 9 根立柱。
 * 以平台中心为原点，上表面 y=0；立柱高度 = 0.8（上游按落地点到平台面算，司天侧用固定高）。
 */
export function buildPlatformGeometry(seed = 180) {
  const m = makeBuilder();
  const rng = makeRng(seed);
  for (let j = 0; j < 18; j++) {
    m.plank(V(0, -0.09, (j - 8.5) * 0.32), V(5.8, 0.18, 0.31), darken(hexColor('#986440'), rng.range(0, 0.23)));
  }
  for (const dx of [-2.6, 0, 2.6]) {
    for (const dz of [-2.6, 0, 2.6]) {
      m.beam(V(dx, -0.8, dz), V(dx, 0, dz), 0.23, hexColor('#603c29'));
    }
  }
  return m.finish();
}
