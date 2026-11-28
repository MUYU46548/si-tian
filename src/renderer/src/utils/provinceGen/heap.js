// utils/provinceGen/heap.js — 最小堆（纯函数，零依赖）
//
// 两个消费者都要它：地形填洼（priority-flood，按高程从低到高泛洪）、
// 省生长（多源 Dijkstra，按累计代价从低到高扩展）。
// 自己写而不是引库：只有一个用途（Float64 键 + Int32 值），几十行，Node 直接可测。

/** 二叉最小堆：键 Float64、值 Int32。`pop()` 之后用 `lastKey` / `lastValue` 取值。 */
export class MinHeap {
  constructor(capacity = 1024) {
    const cap = Math.max(16, capacity | 0);
    this.keys = new Float64Array(cap);
    this.vals = new Int32Array(cap);
    this.n = 0;
    this.lastKey = 0;
    this.lastValue = -1;
  }

  get size() { return this.n; }

  clear() { this.n = 0; }

  _grow() {
    const cap = this.keys.length * 2;
    const k = new Float64Array(cap);
    const v = new Int32Array(cap);
    k.set(this.keys);
    v.set(this.vals);
    this.keys = k;
    this.vals = v;
  }

  push(key, value) {
    if (this.n === this.keys.length) this._grow();
    let i = this.n++;
    this.keys[i] = key;
    this.vals[i] = value;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      this._swap(p, i);
      i = p;
    }
  }

  /** 弹出最小键；空堆返回 false。键/值分别落在 `lastKey` / `lastValue`。 */
  pop() {
    if (this.n === 0) return false;
    this.lastKey = this.keys[0];
    this.lastValue = this.vals[0];
    this.n--;
    if (this.n > 0) {
      this.keys[0] = this.keys[this.n];
      this.vals[0] = this.vals[this.n];
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < this.n && this.keys[l] < this.keys[m]) m = l;
        if (r < this.n && this.keys[r] < this.keys[m]) m = r;
        if (m === i) break;
        this._swap(m, i);
        i = m;
      }
    }
    return true;
  }

  _swap(a, b) {
    const k = this.keys[a];
    this.keys[a] = this.keys[b];
    this.keys[b] = k;
    const v = this.vals[a];
    this.vals[a] = this.vals[b];
    this.vals[b] = v;
  }
}
