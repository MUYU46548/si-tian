/**
 * hydrology.js —— 热力侵蚀 + Priority-Flood + D8 汇流（纯函数，无 DOM / 无 three）
 *
 * 逐函数移植自 Terrace Lab (XiaoQiGe7/godot-lowpoly-terrain)：
 *   MIT License, Copyright (c) 2026 BugMaker
 *   上游出处：vendor/lowpoly-terrain/Scripts/World/WorldHydrology.gd
 *   （上游吃 Godot PackedVector3Array；此处改为司天 heightmap 的 Float32Array 网格）
 *
 * 输入只吃司天自造的 region（见 terrainGrid.js）；不修改输入数组，返回新数组。
 */

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

/** 按 spill 高度为键的二叉最小堆（抄 _push/_pop） */
class MinHeap {
  constructor(spill) { this.spill = spill; this.a = []; }
  get size() { return this.a.length; }
  push(k) {
    const a = this.a, spill = this.spill;
    let i = a.length;
    a.push(k);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (spill[a[parent]] <= spill[k]) break;
      a[i] = a[parent];
      i = parent;
    }
    a[i] = k;
  }
  pop() {
    const a = this.a, spill = this.spill;
    const first = a[0];
    const end = a.length - 1;
    const last = a.pop();
    if (end === 0) return first;
    let i = 0;
    while (2 * i + 1 < end) {
      let child = 2 * i + 1;
      if (child + 1 < end && spill[a[child + 1]] < spill[a[child]]) child += 1;
      if (spill[last] <= spill[a[child]]) break;
      a[i] = a[child];
      i = child;
    }
    a[i] = last;
    return first;
  }
}

/**
 * @param {object} region sampleHeightmapRegion 的结果
 * @param {{thermal?:number, runoff?:number, channelStrength?:number}} [opts]
 *   thermal 热力侵蚀遍数（默认 3，抄上游）；runoff 径流强度 0..100（默认 50，0 = 不生成河道）
 * @returns {{surface:Float32Array, downstream:Int32Array, flow:Int32Array,
 *            spill:Float32Array, order:Int32Array, elevation:Float32Array,
 *            incision:Float32Array, threshold:number}}
 */
export function computeHydrology(region, opts = {}) {
  if (!region || !region.h) return null;
  const { cols: side, rows, spacing, seaLevel } = region;
  const n = colsRows(side, rows);
  const thermal = Math.max(0, Math.min(8, Math.floor(num(opts.thermal, 3))));
  const runoff = Math.max(0, Math.min(100, num(opts.runoff, 50)));
  const strength = Math.max(0, num(opts.channelStrength, 1));
  const elevation = Float32Array.from(region.h);
  const surface = new Float32Array(n).fill(seaLevel);
  const downstream = new Int32Array(n).fill(-1);
  const flow = new Int32Array(n).fill(1);
  const spill = new Float32Array(n).fill(Infinity);
  const incision = new Float32Array(n);
  const order = [];
  const heap = new MinHeap(spill);
  const dist = (k, m) => {
    const dx = Math.abs((k % side) - (m % side));
    const dy = Math.abs(Math.floor(k / side) - Math.floor(m / side));
    return spacing * Math.hypot(dx, dy);
  };
  const neighborOffsets = [-side - 1, -side, -side + 1, -1, 1, side - 1, side, side + 1];
  const valid = (k, offset) => {
    const m = k + offset;
    if (m < 0 || m >= n) return -1;
    const row = Math.floor(m / side), col = m % side;
    if (row < 0 || row >= rows || col < 0 || col >= side) return -1;
    if (Math.abs((row - Math.floor(k / side))) > 1 || Math.abs(col - (k % side)) > 1) return -1;
    return m;
  };

  // 热力侵蚀：坡度超过休止角(0.72)的边交换一次物质，用上一遍的 delta 同步写回
  for (let step = 0; step < thermal; step++) {
    const delta = new Float32Array(n);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < side; c++) {
        const k = r * side + c;
        for (const offset of [1, side]) {
          const m = valid(k, offset);
          if (m < 0) continue;
          const slope = elevation[k] - elevation[m];
          const transfer = Math.sign(slope) * Math.max(0, Math.abs(slope) - 0.72 * dist(k, m)) * 0.2;
          delta[k] -= transfer;
          delta[m] += transfer;
        }
      }
    }
    for (let k = 0; k < n; k++) elevation[k] += delta[k];
  }

  if (runoff > 0) {
    // Priority-Flood：海平面以下及四周外圈为出水口，按 spill 最小堆推进
    for (let k = 0; k < n; k++) {
      const r = Math.floor(k / side), c = k % side;
      if (elevation[k] <= seaLevel || r === 0 || r === rows - 1 || c === 0 || c === side - 1) {
        spill[k] = Math.max(seaLevel, elevation[k]);
        heap.push(k);
      }
    }
    while (heap.size) {
      const k = heap.pop();
      order.push(k);
      for (const offset of neighborOffsets) {
        const m = valid(k, offset);
        if (m < 0 || spill[m] !== Infinity) continue;
        spill[m] = Math.max(elevation[m], spill[k]);
        downstream[m] = k;
        heap.push(m);
      }
    }
    // D8 汇流：按溢流顺序逆序，选坡度最陡的下游累加流量
    for (let i = order.length - 1; i >= 0; i--) {
      const k = order[i];
      if (downstream[k] < 0) continue;
      let best = 0;
      for (const offset of neighborOffsets) {
        const m = valid(k, offset);
        if (m < 0 || spill[m] >= spill[k]) continue;
        const grade = (spill[k] - spill[m]) / dist(k, m);
        if (grade > best) { best = grade; downstream[k] = m; }
      }
      flow[downstream[k]] += flow[k];
    }
    // 河道下切：汇水面积定河宽、坡度定河深（抄 _channels 的 stream-power 近似）
    const threshold = Math.max(2, Math.round(480 * Math.pow(0.05, runoff * 0.01)));
    for (let k = 0; k < n; k++) {
      if (spill[k] > elevation[k]) surface[k] = spill[k];
      if (flow[k] < threshold || elevation[k] < seaLevel) continue;
      const m = downstream[k];
      let grade = 0;
      if (m >= 0) grade = (spill[k] - spill[m]) / dist(k, m);
      const discharge = Math.min(3, Math.sqrt(flow[k] / threshold)) * strength;
      const depth = 0.22 + discharge * (0.24 + 0.38 * Math.min(1, grade));
      const radius = 1 + 0.64 * discharge;
      surface[k] = spill[k];
      if (elevation[k] === spill[k]) incision[k] = Math.max(incision[k], depth);
      if (elevation[k] < spill[k]) continue;
      const r0 = Math.floor(k / side), c0 = k % side;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const r = r0 + dz, c = c0 + dx;
          if (r < 0 || r >= rows || c < 0 || c >= side) continue;
          const bank = r * side + c;
          if (flow[bank] >= threshold) continue;
          const d = dist(k, bank);
          if (d >= radius || elevation[bank] < spill[bank]) continue;
          const cut = depth * (1 - d * d / (radius * radius));
          if (cut <= incision[bank]) continue;
          incision[bank] = cut;
          surface[bank] = Math.min(spill[k], elevation[bank]);
        }
      }
    }
    // 对角连接补齐（抄上游对 NE-SW 跨步的处理）
    for (let k = 0; k < n; k++) {
      const m = downstream[k];
      if (m < 0 || flow[k] < threshold || Math.abs(m - k) !== side - 1) continue;
      const sign = Math.sign(m - k);
      const a = k + sign * side;
      const b = m - sign * side;
      if (a < 0 || a >= n || b < 0 || b >= n) continue;
      const mid = elevation[a] < elevation[b] ? a : b;
      if (flow[mid] >= threshold || elevation[mid] < spill[mid]) continue;
      surface[mid] = Math.max(spill[m], Math.min(spill[k], Math.max(spill[m], elevation[mid])));
      incision[mid] = Math.max(incision[mid], elevation[mid] - surface[mid] + 0.32);
    }
    for (let k = 0; k < n; k++) elevation[k] -= incision[k];
    // 干岸水面微微延展，避免抬升河道在低倍下断成点
    for (let k = 0; k < n; k++) {
      if (surface[k] > elevation[k]) continue;
      let bank = seaLevel;
      for (const offset of neighborOffsets) {
        const m = valid(k, offset);
        if (m < 0 || surface[m] <= elevation[m]) continue;
        if (Math.abs((m % side) - (k % side)) > 1) continue;
        bank = Math.max(bank, Math.min(surface[m], elevation[k] - 0.38));
      }
      surface[k] = bank;
    }
    return { surface, downstream, flow, spill, order: Int32Array.from(order), elevation, incision, threshold };
  }
  return { surface, downstream, flow, spill, order: new Int32Array(0), elevation, incision, threshold: Infinity };
}

function colsRows(cols, rows) { return cols * rows; }
