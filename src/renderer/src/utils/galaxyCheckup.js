// 星图体检（2026-12-29 · 其他建议卡 ③）
//
// 把星图工坊那 8 格指标的口径（重叠对 / 平均度 / 最大度 / 连通分量）用到**已建成的星图**上，
// 再给三条点名项：孤立星 / 无主星域 / 重叠（＋空星域）。
// 纯函数：只读 domains / galaxies / hyperlanes，不改数据 —— 画布只负责显示，
// 单测（scripts/tests/unit/test_galaxy_checkup.js）直接调它。
//
// 口径与 galaxy/generator.js#computeMetrics 对齐：
//   · 度 = 与它相连的「两端都是本星图恒星」的航道数（悬空航道不算）；
//   · 重叠对 = 两颗恒星距离 < minDistance（缺省 30，与工坊预设同值；世界有 genParams.minDistance 时优先用它）；
//   · 连通分量 = 并查集（孤立星自己算 1 个分量）。
//
// 输入：{ domains, galaxies, hyperlanes, planetCount?, minDistance? }
// 输出：{ domainCount, starCount, planetCount, laneCount, avgDegree, maxDegree, components,
//         overlapPairs, isolatedCount, emptyDomainCount, ownerlessDomainCount, issues }

export const CHECKUP_MIN_DISTANCE = 30;

export function computeGalaxyCheckup({
  domains = [],
  galaxies = [],
  hyperlanes = [],
  planetCount = 0,
  minDistance,
} = {}) {
  const doms = (domains || []).filter(Boolean);
  const stars = (galaxies || []).filter(Boolean);
  const ids = new Set(stars.map((g) => g.id));
  const lanes = (hyperlanes || []).filter((h) => h && ids.has(h.fromId) && ids.has(h.toId));

  // 度
  const deg = new Map(stars.map((g) => [g.id, 0]));
  for (const h of lanes) {
    deg.set(h.fromId, (deg.get(h.fromId) || 0) + 1);
    deg.set(h.toId, (deg.get(h.toId) || 0) + 1);
  }
  let maxDegree = 0;
  let sum = 0;
  for (const v of deg.values()) { if (v > maxDegree) maxDegree = v; sum += v; }
  const avgDegree = stars.length ? sum / stars.length : 0;

  // 连通分量（并查集）
  const parent = new Map(stars.map((g) => [g.id, g.id]));
  const find = (a) => {
    let r = a;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(a) !== r) { const n = parent.get(a); parent.set(a, r); a = n; }
    return r;
  };
  for (const h of lanes) {
    const ra = find(h.fromId);
    const rb = find(h.toId);
    if (ra !== rb) parent.set(ra, rb);
  }
  const components = stars.length ? new Set(stars.map((g) => find(g.id))).size : 0;

  // 重叠对：格子分桶（同 computeMetrics 的口径，O(n)）
  const minDist = Math.max(Number(minDistance) || CHECKUP_MIN_DISTANCE, 1e-9);
  const cell = Math.max(minDist, 8);
  // 位置：布局后的 galaxyNodes 带 x/y（画布真正画的地方）；只有原始节点时退到 coordinate。
  const pos = (g) => {
    if (Number.isFinite(g.x) && Number.isFinite(g.y)) return { x: g.x, y: g.y };
    if (g.coordinate && Number.isFinite(g.coordinate.x) && Number.isFinite(g.coordinate.y)) return g.coordinate;
    return null;
  };
  const buckets = new Map();
  for (const g of stars) {
    const p = pos(g);
    if (!p) continue;
    const k = `${Math.floor(p.x / cell)}:${Math.floor(p.y / cell)}`;
    const arr = buckets.get(k);
    if (arr) arr.push(g); else buckets.set(k, [g]);
  }
  const overlapList = [];
  const seen = new Set();
  for (const g of stars) {
    const p = pos(g);
    if (!p) continue;
    const bx = Math.floor(p.x / cell);
    const by = Math.floor(p.y / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const arr = buckets.get(`${bx + dx}:${by + dy}`);
        if (!arr) continue;
        for (const m of arr) {
          if (m === g) continue;
          const key = g.id < m.id ? `${g.id}|${m.id}` : `${m.id}|${g.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const q = pos(m);
          if (!q) continue;
          const d = Math.hypot(p.x - q.x, p.y - q.y);
          if (d < minDist) overlapList.push({ a: g.name || g.id, b: m.name || m.id, dist: Math.round(d * 10) / 10 });
        }
      }
    }
  }

  // 三条点名项
  const isolated = stars.filter((g) => (deg.get(g.id) || 0) === 0);
  const perDomain = new Map();
  for (const g of stars) perDomain.set(g.parentId, (perDomain.get(g.parentId) || 0) + 1);
  const emptyDomains = doms.filter((d) => (perDomain.get(d.id) || 0) === 0);
  const ownerlessDomains = doms.filter((d) => !String(d.faction || '').trim());

  const issues = [];
  for (const g of isolated) issues.push({ kind: 'isolated', id: g.id, text: `孤立星：${g.name || g.id}（没有航道）` });
  for (const d of emptyDomains) issues.push({ kind: 'empty-domain', id: d.id, text: `空星域：${d.name || d.id}（没有恒星）` });
  for (const d of ownerlessDomains) issues.push({ kind: 'ownerless-domain', id: d.id, text: `无主星域：${d.name || d.id}（未归属势力）` });
  for (const o of overlapList) issues.push({ kind: 'overlap', id: '', text: `重叠：${o.a} ↔ ${o.b}（相距 ${o.dist}）` });

  return {
    domainCount: doms.length,
    starCount: stars.length,
    planetCount: Number(planetCount) || 0,
    laneCount: lanes.length,
    avgDegree,
    maxDegree,
    components,
    overlapPairs: overlapList.length,
    isolatedCount: isolated.length,
    emptyDomainCount: emptyDomains.length,
    ownerlessDomainCount: ownerlessDomains.length,
    issues,
  };
}
