// utils/provinceGen/history.js — cells 世界生成器的**历史层**（2026-12-25）
//
// 依据：方寸问卷 `sitian-history-gen-20261225`（用户已答、已批准）
//   S1=A 默认 3 个时代（每段 200 年：100–300 / 300–500 / 500–700；eras 可改 1–6）
//   S2=B 势力兴衰生灭（会灭亡、也会新建；不写死户口簿，跨代谱系交给既有
//             `utils/scenarioTimeline.js#computeLineage` 按省份重叠度自动匹配）
//   S3=A 战争驱动 + 显式事件（war 结束日割地 → `changeEvents[省id] = [{y,m,d,owner}]`；
//             另生成少量 alliance / friendship，进 `timelineEvents`）
//
// 本模块是**纯函数 + 确定性**（显式 rng），不碰 DOM / store：
//   · 易主日期形状 = `utils/scenarioDates.js` 的口径（m/d 可空，这里统一落到 1 日）；
//   · 事件形状 = `utils/scenarioEventLedger.js` 的 `{ id, type, actors, from, to, title, note, data }`；
//   · 新势力只从大国割 ≤ 一半的省（保证“留下的 ≥ 割走的”→ 自动谱系不会把新国认成旧国延续）。
// 输入只有三样几何/归属产物：省邻接、每省初主（势力下标）、势力表；不重新算地形/省界。

import { cmpDate, normalizeDate } from '../scenarioDates.js';
import {
  DEFAULT_REBEL_TYPES, REBEL_COLOR, normalizeRebelTypes, areRebelTypesHostile,
} from '../rebelFactions.js';

export const HISTORY_DEFAULTS = Object.freeze({
  eras: 3,
  eraStart: 100,
  eraSpan: 200,
  newPolitiesPerEra: 1,
  maxWarsPerEra: 12,
  warsRatio: 0.3,
  targetSmallChance: 0.5,
  maxCessionsPerWar: 5,
  annexSize: 6,
  annexChance: 0.5,
  // 2026-12-26（R2）：每代新爆发的叛军支数 / 每支最多占领几省。
  // 叛军是隐藏虚空势力（black / hidden / rebel / rebelType），事件走既有两本账。
  rebelFactionsPerEra: 2,
  rebelCaptureMax: 2,
});

export const HISTORY_ROMANS = Object.freeze(['I', 'II', 'III', 'IV', 'V', 'VI']);
export const HISTORY_LABELS = Object.freeze(['初', '中', '末', '远', '古', '终']);

const clampInt = (v, a, b) => Math.max(a, Math.min(b, Math.trunc(v)));
const clampNum = (v, a, b) => Math.max(a, Math.min(b, v));
const readOption = (o, key, fallback, lo, hi, integer = false) => {
  const raw = o[key];
  const n = (raw === undefined || raw === null || raw === '') ? fallback : Number(raw);
  const v = Number.isFinite(n) ? n : fallback;
  return integer ? clampInt(v, lo, hi) : clampNum(v, lo, hi);
};
const randIndex = (rng, n) => Math.min(n - 1, Math.max(0, Math.floor(rng.next() * n)));

/** 叛军层独立的确定性 RNG（不消耗主 rng，保证同 seed 的原有历史轨迹不因叛军而漂移） */
function makeLocalRng(seed) {
  let a = (Number(seed) || 0) >>> 0;
  return {
    next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

function dateOf(y, m) {
  const yy = Math.trunc(Number(y) || 0);
  const mm = Number.isFinite(Number(m)) ? Number(m) : 1;
  return { y: yy, m: Math.max(1, Math.min(12, Math.trunc(mm))), d: 1 };
}

function cmpDateSafe(a, b) {
  const na = normalizeDate(a) || { y: 0, m: null, d: null };
  const nb = normalizeDate(b) || { y: 0, m: null, d: null };
  return cmpDate(na, nb);
}

/** 挑 n 个不重复元素（不改原数组） */
function takeRandom(list, n, rng) {
  const pool = list.slice();
  const out = [];
  while (out.length < n && pool.length) {
    out.push(pool.splice(randIndex(rng, pool.length), 1)[0]);
  }
  return out;
}

function makeEvent(type, actors, from, to, title) {
  return { id: '', type, actors: actors.slice(), from: from || null, to: to || null, title, note: '', data: {} };
}

/**
 * 生成多时代历史骨架。
 *
 * @param {object} o
 * @param {number} o.provinceCount 省总数（= owner0.length / adjacency.length）
 * @param {Array<Set<number>>} o.adjacency 省邻接表（下标 = 省号）
 * @param {Int32Array} o.owner0 每省初始势力下标；-1 = 无主 / 不导出
 * @param {Array<{id:string,name:string,color:string,lineage?:string}>} o.polities 势力表（下标 = owner0 的值）
 * @param {(p:number)=>string} o.provIdOf 省号 → 省 id（返回空串 = 该省不导出/不参与）
 * @param {number} [o.eras=3] 时代数（1–6）
 * @param {number} [o.eraStart=100] 第一个时代的起始年（未给 era0Start 时用）
 * @param {number} [o.eraSpan=200] 每个时代的跨度（年）
 * @param {number} [o.era0Start] 第一个时代起年（已有剧本年代；不改用户已填的起点）
 * @param {number} [o.era0End] 第一个时代终年
 * @param {number} [o.newPolitiesPerEra=1] 每代最多新生几个正常势力（0–8；0 = 不新增）
 * @param {number} [o.maxWarsPerEra=12] 每代最多几场战争（0 – 80；0 = 不打仗）
 * @param {number} [o.warsRatio=0.3] 每代参战规模比例（0–1；0 = 不打仗）
 * @param {number} [o.targetSmallChance=0.5] 专门挑最小邻接势力开战的概率（0–1）
 * @param {number} [o.maxCessionsPerWar=5] 每场非灭国战最多割几省（1–20）
 * @param {number} [o.annexSize=6] 败方省份数 ≤ 阈值时可能被整国吞并（0–50）
 * @param {number} [o.annexChance=0.5] 满足灭国规模阈值时整国吞并的概率（0–1）
 * @param {number} [o.rebelFactionsPerEra=2] 每代最多新爆发几支隐藏叛军（0–12；0 = 关）
 * @param {number} [o.rebelCaptureMax=2] 每支叛军最多占领几省（1–8）
 * @param {number} [o.seed=7]
 * @param {{next:()=>number}} [o.rng]
 * @param {string[]} [o.newPolityNames] 新势力名字池（按序取；不够时回落“新势力 N”）
 * @param {(i:number)=>string} [o.newPolityColor] 新势力颜色
 * @returns {{eras:Array<{start:number,end:number,roman:string,label:string,polities:Array,
 *   ownership:Record<string,string>,changeEvents?:Record<string,Array>,
 *   timelineEvents:Array,stats:object}>, stats:object}}
 */
export function buildHistoryEras(o = {}) {
  const P = Math.max(0, Math.trunc(Number(o.provinceCount) || 0));
  const adj = Array.isArray(o.adjacency) ? o.adjacency : [];
  const owner = new Int32Array(P).fill(-1);
  const provIds = new Array(P);
  for (let p = 0; p < P; p++) {
    const id = typeof o.provIdOf === 'function' ? o.provIdOf(p) : '';
    provIds[p] = id || '';
    const ow = o.owner0 ? Number(o.owner0[p]) : -1;
    if (provIds[p] && Number.isFinite(ow) && ow >= 0) owner[p] = Math.trunc(ow);
  }
  if (P === 0) return { eras: [], stats: { eras: 0 } };

  const N = clampInt(Number(o.eras) === undefined ? HISTORY_DEFAULTS.eras : Number(o.eras), 1, 6);
  const span = Math.max(1, Math.trunc(Number(o.eraSpan) || HISTORY_DEFAULTS.eraSpan));
  const newPerEra = readOption(o, 'newPolitiesPerEra', HISTORY_DEFAULTS.newPolitiesPerEra, 0, 8, true);
  const maxWarsPerEra = readOption(o, 'maxWarsPerEra', HISTORY_DEFAULTS.maxWarsPerEra, 0, 80, true);
  const warsRatio = readOption(o, 'warsRatio', HISTORY_DEFAULTS.warsRatio, 0, 1);
  const targetSmallChance = readOption(o, 'targetSmallChance', HISTORY_DEFAULTS.targetSmallChance, 0, 1);
  const maxCessionsPerWar = readOption(o, 'maxCessionsPerWar', HISTORY_DEFAULTS.maxCessionsPerWar, 1, 20, true);
  const annexSize = readOption(o, 'annexSize', HISTORY_DEFAULTS.annexSize, 0, 50, true);
  const annexChance = readOption(o, 'annexChance', HISTORY_DEFAULTS.annexChance, 0, 1);
  const start0 = Number.isFinite(Number(o.era0Start)) ? Number(o.era0Start) : HISTORY_DEFAULTS.eraStart;
  const end0raw = Number.isFinite(Number(o.era0End)) ? Number(o.era0End) : start0 + span;
  const end0 = end0raw > start0 ? end0raw : start0 + span;
  const metas = [];
  let cursor = end0;
  for (let i = 0; i < N; i++) {
    if (i === 0) {
      metas.push({ start: start0, end: end0, roman: HISTORY_ROMANS[0], label: HISTORY_LABELS[0] });
    } else {
      const s = cursor;
      const e = s + span;
      metas.push({ start: s, end: e, roman: HISTORY_ROMANS[i], label: HISTORY_LABELS[i] });
      cursor = e;
    }
  }

  // 与 growPolities / growProvinces 同一口径：必须给显式 rng（`{ next() }`），不在模块里偷偷造随机数
  const rng = o.rng;
  if (!rng || typeof rng.next !== 'function') throw new Error('buildHistoryEras: 需要显式 rng');
  const pols = (Array.isArray(o.polities) ? o.polities : []).map((p, i) => {
    const out = {
      id: String(p && p.id !== undefined ? p.id : `cellpol_${i}`),
      name: String((p && p.name) || `势力 ${i + 1}`),
      color: (p && p.color) || '#8f8470',
    };
    // 2026-12-26：隐藏叛军（以及任何 hidden 虚空势力）的标记必须随输入保留，
    // 否则重生成一代就会把上一代的叛军“洗白”成正常国家。
    if (p && p.hidden === true) out.hidden = true;
    if (p && p.rebel === true) out.rebel = true;
    if (p && p.rebelType) out.rebelType = String(p.rebelType);
    return out;
  });
  const alive = new Array(pols.length).fill(true);
  const sizes = new Array(pols.length).fill(0);
  const hidden = pols.map((p) => p.hidden === true || p.rebel === true);
  for (let p = 0; p < P; p++) if (owner[p] >= 0 && owner[p] < pols.length) sizes[owner[p]] += 1;
  for (let i = 0; i < pols.length; i++) if (sizes[i] <= 0) alive[i] = false;

  const newNames = Array.isArray(o.newPolityNames) ? o.newPolityNames.slice() : [];
  let newNameAt = 0;
  let nextNewId = 0;
  let nextRebelId = 0;
  // 类型池：自定义（场景里的 rebelTypes）在前，默认在后；同 id 自定义优先。
  const rebelTypePool = normalizeRebelTypes([
    ...(Array.isArray(o.rebelTypes) ? o.rebelTypes : []),
    ...DEFAULT_REBEL_TYPES,
  ]);

  const nameOf = (i) => (pols[i] ? pols[i].name : String(i));
  const idOf = (i) => (pols[i] ? pols[i].id : String(i));

  const exportedCount = (() => {
    let n = 0;
    for (let p = 0; p < P; p++) if (provIds[p]) n += 1;
    return n;
  })();

  const eraOut = [];
  const perEraStats = [];

  for (let k = 0; k < N; k++) {
    const meta = metas[k];
    // 本代“登场过的势力”集合：代初在世的 + 本代新建的。
    // 代中被吞并的势力仍留在本代 polities 里（否则它在被吞并前的易主事件会查不到颜色）。
    const eraPolitySet = new Set();
    for (let i = 0; i < pols.length; i++) if (alive[i] && sizes[i] > 0) eraPolitySet.add(i);
    const changeMap = new Map(); // p → [{y,m,d,owner}]
    const addChange = (p, d, ownerIdx, note) => {
      if (!changeMap.has(p)) changeMap.set(p, []);
      changeMap.get(p).push({
        y: d.y, m: d.m, d: d.d, owner: idOf(ownerIdx),
        ...(note ? { note: String(note) } : {}),
      });
    };
    const timeline = [];
    let warCount = 0;
    let cededCount = 0;
    let annexedCount = 0;
    let newCount = 0;
    const warPairs = new Set();
    let evSeq = 0;
    const pushEvent = (type, actors, from, to, title) => {
      evSeq += 1;
      const ev = makeEvent(type, actors, from, to, title);
      ev.id = `ev${evSeq}`;
      timeline.push(ev);
      return ev;
    };

    const liveIdxs = () => {
      const out = [];
      for (let i = 0; i < pols.length; i++) if (alive[i] && sizes[i] > 0) out.push(i);
      return out;
    };
    const normalLiveIdxs = () => {
      const out = [];
      for (let i = 0; i < pols.length; i++) {
        if (!hidden[i] && alive[i] && sizes[i] > 0) out.push(i);
      }
      return out;
    };
    const rebelLiveIdxs = () => {
      const out = [];
      for (let i = 0; i < pols.length; i++) {
        if (hidden[i] && alive[i] && sizes[i] > 0) out.push(i);
      }
      return out;
    };

    // 势力邻接（按当前归属现算；每场战争后归属会变）
    const polityEdges = () => {
      const seen = new Set();
      const edges = [];
      for (let p = 0; p < P; p++) {
        const a = owner[p];
        if (a < 0) continue;
        for (const q of adj[p]) {
          const b = owner[q];
          if (b < 0 || b === a) continue;
          const lo = a < b ? a : b;
          const hi = a < b ? b : a;
          const key = `${lo}|${hi}`;
          if (seen.has(key)) continue;
          seen.add(key);
          edges.push([lo, hi]);
        }
      }
      return edges;
    };

    const borderProvincesOf = (loser, winner) => {
      const out = [];
      for (let p = 0; p < P; p++) {
        if (owner[p] !== loser) continue;
        const nbs = adj[p];
        for (const q of nbs) {
          if (owner[q] === winner) { out.push(p); break; }
        }
      }
      return out;
    };

    // 本代最后一场战争的结束年（新势力诞生要排在其后，否则同省事件按日期排序会倒挂）
    let lastWarEndYear = meta.start - 1;
    // ── 战争（非首代）：战争结束日割地，易主日期 = 战争结束日 ──────────────
    if (k >= 1) {
      const live0 = normalLiveIdxs();
      const wantWars = (maxWarsPerEra <= 0 || warsRatio <= 0) ? 0
        : Math.max(1, Math.min(maxWarsPerEra, Math.round(live0.length * warsRatio)));
      const spanYears = Math.max(1, meta.end - meta.start);
      let lastEventYear = meta.start - 1;
      for (let w = 0; w < wantWars; w++) {
        const edges = polityEdges();
        // 至少败方要有省（两边都有省）
        const usable = edges.filter(([a, b]) => !hidden[a] && !hidden[b]
          && alive[a] && alive[b] && sizes[a] > 0 && sizes[b] > 0);
        if (!usable.length) break;
        // 2026-12-25（300 省/20 势力实测 20→21→22 从无灭亡）：一半的战争专门挑“最小邻接势力”
        // 的边下手 —— 小国才会被反复割到 0；否则每场战争在 20 国里随机滚，谁都不会死。
        let pa, pb;
        if (rng.next() < targetSmallChance) {
          let best = usable[0];
          let bestMin = Infinity;
          for (const e of usable) {
            const m = Math.min(sizes[e[0]], sizes[e[1]]);
            if (m < bestMin) { bestMin = m; best = e; }
          }
          pa = best[0];
          pb = best[1];
        } else {
          const e = usable[randIndex(rng, usable.length)];
          pa = e[0];
          pb = e[1];
        }
        // 大国略占优（6 成），也允许小国翻盘；不写死谁打谁
        let winner = pa, loser = pb;
        if (sizes[pa] < sizes[pb]) {
          if (rng.next() < 0.6) { winner = pb; loser = pa; }
        } else if (rng.next() < 0.6) {
          winner = pa; loser = pb;
        } else {
          winner = pb; loser = pa;
        }
        const border = borderProvincesOf(loser, winner);
        if (!border.length) continue;
        // 战争日期：按场次排在本代内，保证先后有序（不与前一场倒挂）
        const frac = 0.12 + 0.62 * ((w + 0.5) / Math.max(1, wantWars));
        let sy = meta.start + Math.floor(spanYears * frac);
        sy = Math.max(sy, lastEventYear);
        sy = clampInt(sy, meta.start, Math.max(meta.start, meta.end - 1));
        let ey = clampInt(sy + Math.max(1, Math.floor(spanYears * 0.08)), sy + 1, meta.end);
        if (ey <= sy) { sy = Math.max(meta.start, meta.end - 1); ey = meta.end; }
        const sameYear = ey === sy;
        const fromDate = dateOf(sy, sameYear ? 1 + randIndex(rng, 11) : 1 + randIndex(rng, 12));
        const toDate = dateOf(ey, sameYear ? 12 : 1 + randIndex(rng, 12));
        lastEventYear = ey;
        lastWarEndYear = Math.max(lastWarEndYear, ey);
        const loserSize = sizes[loser];
        const cedeWant = 1 + randIndex(rng, maxCessionsPerWar);
        const annex = loserSize <= cedeWant
          || (loserSize <= annexSize && rng.next() < annexChance);
        const cedeProvinces = annex
          ? (() => {
            const all = [];
            for (let p = 0; p < P; p++) if (owner[p] === loser && provIds[p]) all.push(p);
            return all;
          })()
          : takeRandom(border.filter((p) => provIds[p]), cedeWant, rng);
        if (!cedeProvinces.length) continue;
        const warTitle = annex
          ? `${nameOf(winner)} × ${nameOf(loser)}：灭国战`
          : `${nameOf(winner)} × ${nameOf(loser)}：战争`;
        for (const p of cedeProvinces) {
          owner[p] = winner;
          sizes[loser] -= 1;
          sizes[winner] += 1;
          addChange(p, toDate, winner, warTitle);
        }
        cededCount += cedeProvinces.length;
        warCount += 1;
        warPairs.add(`${Math.min(winner, loser)}|${Math.max(winner, loser)}`);
        pushEvent('war', [idOf(winner), idOf(loser)], fromDate, toDate, warTitle);
        if (sizes[loser] <= 0) {
          alive[loser] = false;
          annexedCount += 1;
        }
      }
    }

    // 2026-12-26：叛军层的日期必须晚于本代所有正常事件（否则同省事件排序会把“叛军占领”
    // 排到“新势力诞生”之前，末条 owner 与 ownership 快照对不上）。这里记录本代正常事件
    // 最晚的年份；新势力诞生也会更新它。
    let lastNormalYear = lastWarEndYear;

    // ── 新势力诞生（非首代、每代至多 newPolitiesPerEra）：从大国割出一小块──
    //   首代是“世界初态”，不做分裂（否则初态就没有可回放的基线事件了）。
    if (k >= 1) for (let n = 0; n < newPerEra; n++) {
      const donors = [];
      for (let i = 0; i < pols.length; i++) {
        if (!hidden[i] && alive[i] && sizes[i] >= 4) donors.push(i);
      }
      if (!donors.length) break;
      const donor = donors[randIndex(rng, donors.length)];
      const donorProvs = [];
      for (let p = 0; p < P; p++) if (owner[p] === donor && provIds[p]) donorProvs.push(p);
      if (donorProvs.length < 3) continue;
      // 割出后“留给自己的一半 ≥ 割出去的那块”——否则跨代谱系按重叠度贪心会把新势力误认成旧国延续
      const wantTake = Math.min(2 + randIndex(rng, 2), Math.floor(sizes[donor] / 2));
      if (wantTake < 1) continue;
      const startP = donorProvs[randIndex(rng, donorProvs.length)];
      const picked = [];
      const seen = new Set([startP]);
      const queue = [startP];
      for (let head = 0; head < queue.length && picked.length < wantTake; head++) {
        const p = queue[head];
        picked.push(p);
        for (const q of adj[p]) {
          if (seen.has(q) || owner[q] !== donor || !provIds[q]) continue;
          seen.add(q);
          queue.push(q);
        }
      }
      if (!picked.length) continue;
      const idx = pols.length;
      const id = `cellpol_new_${nextNewId++}`;
      const name = newNameAt < newNames.length ? newNames[newNameAt++] : `新势力 ${nextNewId}`;
      const color = typeof o.newPolityColor === 'function' ? o.newPolityColor(idx) : '#8f8470';
      pols.push({ id, name, color });
      alive.push(true);
      sizes.push(0);
      hidden.push(false);
      eraPolitySet.add(idx);
      // 新势力诞生排在所有战争之后（否则“先被征服、后独立”的日期会倒挂）
      let ry = Math.max(meta.start + Math.floor(Math.max(1, meta.end - meta.start) * 0.9), lastWarEndYear);
      ry = clampInt(ry, meta.start, meta.end);
      lastNormalYear = Math.max(lastNormalYear, ry);
      const rd = dateOf(ry, ry === lastWarEndYear ? 12 : 1 + randIndex(rng, 12));
      const revoltNote = `${name} 自立（脱离 ${nameOf(donor)}）`;
      for (const p of picked) {
        owner[p] = idx;
        sizes[donor] -= 1;
        sizes[idx] += 1;
        addChange(p, rd, idx, revoltNote);
      }
      newCount += 1;
    }

    // ── 少量同盟 / 友好（不改疆域；不动归属）──────────────────────────────
    const liveNow = normalLiveIdxs();
    const dipWant = Math.max(1, Math.round(liveNow.length * 0.05));
    const dipUsed = new Set(warPairs);
    for (let d = 0; d < dipWant; d++) {
      let made = null;
      for (let guard = 0; guard < 40; guard++) {
        if (liveNow.length < 2) break;
        const a = liveNow[randIndex(rng, liveNow.length)];
        const b = liveNow[randIndex(rng, liveNow.length)];
        if (a === b) continue;
        const key = `${Math.min(a, b)}|${Math.max(a, b)}`;
        if (dipUsed.has(key)) continue;
        dipUsed.add(key);
        made = [a, b];
        break;
      }
      if (!made) continue;
      const [a, b] = made;
      const type = d % 2 === 0 ? 'alliance' : 'friendship';
      const spanY = Math.max(1, meta.end - meta.start);
      const y = clampInt(meta.start + randIndex(rng, spanY), meta.start, Math.max(meta.start, meta.end - 1) || meta.end);
      const from = dateOf(y, 1 + randIndex(rng, 12));
      const label = type === 'alliance' ? '同盟' : '友好';
      pushEvent(type, [idOf(a), idOf(b)], from, null, `${nameOf(a)} × ${nameOf(b)}：${label}`);
    }

    // ── 叛军（R2，2026-12-26 · 用户 2026-12-25 口径）────────────────────────
    //   · 叛军是隐藏虚空势力：color #000000 / hidden / rebel / rebelType；
    //   · 类型表 `rebelTypes`（id+name+branch）可任意多，不写死 6 种；
    //   · 账本次序复用既有两本：changeEvents 记归属（爆发/占领/平叛/互斗易手），
    //     timelineEvents 用既有类型记关系（custom 爆发、war 平叛/叛军互斗、rivalry 异类敌对）；
    //   · 不新建军队/围城/进度/要求层（用户明确 R3 等另定）。
    //   · 首代是无事件初态，不生成叛军（与 h2 口径一致）。
    //   · 日期排在本代所有正常事件（战争/新势力）之后，避免同省事件排序倒挂。
    //   · 用独立 rng：主 rng 不因叛军多消耗 → 同一 seed 的原有历史轨迹不漂移。
    let rebelSpawned = 0;
    let rebelSuppressions = 0;
    let rebelWars = 0;
    if (k >= 1 && lastNormalYear < meta.end && rebelTypePool.length) {
      const rebelRng = o.rebelRng && typeof o.rebelRng.next === 'function'
        ? o.rebelRng
        : makeLocalRng((Number.isFinite(Number(o.rebelSeed)) ? Number(o.rebelSeed) : 0x5eed1234) + k * 1009);
      const wanted = (() => {
        const raw = o.rebelFactionsPerEra === undefined
          ? HISTORY_DEFAULTS.rebelFactionsPerEra : Number(o.rebelFactionsPerEra);
        return clampInt(Number.isFinite(raw) ? raw : HISTORY_DEFAULTS.rebelFactionsPerEra, 0, 12);
      })();
      const captureMax = (() => {
        const raw = o.rebelCaptureMax === undefined
          ? HISTORY_DEFAULTS.rebelCaptureMax : Number(o.rebelCaptureMax);
        return Math.max(1, clampInt(Number.isFinite(raw) ? raw : HISTORY_DEFAULTS.rebelCaptureMax, 1, 8));
      })();
      const supYear = clampInt(lastNormalYear + 1, meta.start, meta.end);
      const outYear = clampInt(lastNormalYear + 2, meta.start, meta.end);
      const fightYear = clampInt(lastNormalYear + 3, meta.start, meta.end);
      const supDate = dateOf(supYear, 4);
      const outDate = dateOf(outYear, 7);
      const fightDate = dateOf(fightYear, 10);

      // 本代可见（polities 里会带出去）的隐藏势力用到的类型必须先带着，否则重开项目查不到类型名
      const eraRebelTypes = new Set();
      for (let i = 0; i < pols.length; i++) {
        if (hidden[i] && eraPolitySet.has(i) && pols[i].rebelType) eraRebelTypes.add(String(pols[i].rebelType));
      }

      // ① 平叛：上一代活下来的叛军，本代由邻接的正常势力收复（全收 → 该支叛军退场）
      for (const r of rebelLiveIdxs()) {
        if (!eraPolitySet.has(r)) continue;
        const bordering = new Set();
        for (let p = 0; p < P; p++) {
          if (owner[p] !== r) continue;
          for (const q of adj[p]) {
            const b = owner[q];
            if (b >= 0 && b < pols.length && b !== r && !hidden[b] && alive[b] && sizes[b] > 0) bordering.add(b);
          }
        }
        if (!bordering.size) continue;
        // 最大的邻接正常势力负责平叛（确定性；不抽签）
        let sup = -1;
        for (const b of bordering) {
          if (sup < 0 || sizes[b] > sizes[sup] || (sizes[b] === sizes[sup] && b < sup)) sup = b;
        }
        const provs = [];
        for (let p = 0; p < P; p++) if (owner[p] === r && provIds[p]) provs.push(p);
        if (!provs.length || sup < 0) continue;
        const title = `${nameOf(sup)} × ${nameOf(r)}：平叛`;
        for (const p of provs) {
          owner[p] = sup;
          sizes[r] -= 1;
          sizes[sup] += 1;
          addChange(p, supDate, sup, title);
        }
        if (sizes[r] <= 0) alive[r] = false;
        rebelSuppressions += 1;
        pushEvent('war', [idOf(sup), idOf(r)], dateOf(meta.start, 1), supDate, title);
      }

      // ② 新爆发：从正常势力割出一小块（不把原主割到 0），首支后优先在它旁边再起一支
      const spawned = [];
      const namesUsedThisEra = () => new Set(
        pols.filter((_, i) => eraPolitySet.has(i)).map((p) => p.name)
      );
      for (let n = 0; n < wanted; n++) {
        let typeCandidates = rebelTypePool.filter((t) => !eraRebelTypes.has(t.id));
        if (!typeCandidates.length) typeCandidates = rebelTypePool.slice();
        const type = typeCandidates[randIndex(rebelRng, typeCandidates.length)];
        let startP = -1;
        if (spawned.length) {
          const adjCand = [];
          const prev = spawned[spawned.length - 1].idx;
          for (let p = 0; p < P; p++) {
            if (!provIds[p]) continue;
            const ow = owner[p];
            if (ow < 0 || hidden[ow] || !alive[ow] || sizes[ow] < 2) continue;
            let touch = false;
            for (const q of adj[p]) {
              if (owner[q] === prev) { touch = true; break; }
            }
            if (touch) adjCand.push(p);
          }
          if (adjCand.length) startP = adjCand[randIndex(rebelRng, adjCand.length)];
        }
        if (startP < 0) {
          const donors = normalLiveIdxs().filter((i) => alive[i] && sizes[i] >= 2);
          if (!donors.length) break;
          const donor = donors[randIndex(rebelRng, donors.length)];
          const provs = [];
          for (let p = 0; p < P; p++) if (owner[p] === donor && provIds[p]) provs.push(p);
          if (!provs.length) break;
          startP = provs[randIndex(rebelRng, provs.length)];
        }
        const originOwner = owner[startP];
        if (originOwner < 0 || hidden[originOwner] || !alive[originOwner]) continue;
        const idx = pols.length;
        const id = `cellpol_rebel_${nextRebelId++}`;
        let name = type.name;
        if (namesUsedThisEra().has(name)) {
          let seq = 2;
          while (namesUsedThisEra().has(`${type.name}（${seq}）`)) seq += 1;
          name = `${type.name}（${seq}）`;
        }
        pols.push({
          id, name, color: REBEL_COLOR, hidden: true, rebel: true, rebelType: type.id,
        });
        alive.push(true);
        sizes.push(0);
        hidden.push(true);
        eraPolitySet.add(idx);
        eraRebelTypes.add(type.id);

        let want = 1 + randIndex(rebelRng, captureMax);
        want = Math.max(1, Math.min(want, sizes[originOwner] - 1));
        const captured = [startP];
        const seen = new Set(captured);
        while (captured.length < want) {
          const frontier = [];
          for (const p of captured) {
            for (const q of adj[p]) {
              if (seen.has(q) || !provIds[q]) continue;
              const ow = owner[q];
              if (ow < 0 || hidden[ow] || !alive[ow]) continue;
              seen.add(q);
              frontier.push(q);
            }
          }
          if (!frontier.length) break;
          captured.push(frontier[randIndex(rebelRng, frontier.length)]);
        }
        const note = `${name} 爆发（脱离 ${nameOf(originOwner)}）`;
        for (const p of captured) {
          const old = owner[p];
          if (old < 0 || hidden[old] || !alive[old]) continue;
          owner[p] = idx;
          sizes[old] -= 1;
          sizes[idx] += 1;
          addChange(p, outDate, idx, note);
          if (sizes[old] <= 0) alive[old] = false;
        }
        if (sizes[idx] <= 0) {
          alive[idx] = false;
          continue;
        }
        spawned.push({ idx, type });
        rebelSpawned += 1;
        pushEvent('custom', [id, idOf(originOwner)], outDate, null, `${name} 爆发（${nameOf(originOwner)}）`);
      }

      // ③ 叛军之间：异类默认互相敌对（rivalry）+ 一回合实际互斗（war + 易主）
      const activeRebels = [];
      for (let i = 0; i < pols.length; i++) {
        if (hidden[i] && eraPolitySet.has(i) && alive[i] && sizes[i] > 0) activeRebels.push(i);
      }
      for (let i = 0; i < activeRebels.length; i++) {
        for (let j = i + 1; j < activeRebels.length; j++) {
          const a = activeRebels[i];
          const b = activeRebels[j];
          if (!areRebelTypesHostile(pols[a].rebelType, pols[b].rebelType)) continue;
          const title = `${nameOf(a)} × ${nameOf(b)}：异类叛军互相敌对`;
          pushEvent('rivalry', [idOf(a), idOf(b)], outDate, null, title);
        }
      }
      let fought = false;
      for (let i = 0; i < activeRebels.length && !fought; i++) {
        for (let j = 0; j < activeRebels.length && !fought; j++) {
          if (i === j) continue;
          const a = activeRebels[i];
          const b = activeRebels[j];
          if (!areRebelTypesHostile(pols[a].rebelType, pols[b].rebelType)) continue;
          const border = borderProvincesOf(b, a);
          if (!border.length) continue;
          const p = border[randIndex(rebelRng, border.length)];
          const title = `${nameOf(a)} × ${nameOf(b)}：叛军互斗`;
          owner[p] = a;
          sizes[b] -= 1;
          sizes[a] += 1;
          addChange(p, fightDate, a, title);
          if (sizes[b] <= 0) alive[b] = false;
          pushEvent('war', [idOf(a), idOf(b)], outDate, fightDate, title);
          rebelWars += 1;
          fought = true;
        }
      }
    }

    // ── 导出本代 ────────────────────────────────────────────────────────
    const ownership = {};
    for (let p = 0; p < P; p++) {
      if (!provIds[p]) continue;
      const ow = owner[p];
      if (ow >= 0 && pols[ow]) ownership[provIds[p]] = idOf(ow);
    }
    const outPolities = [];
    for (let i = 0; i < pols.length; i++) {
      if (!eraPolitySet.has(i)) continue;
      const p = pols[i];
      const row = { id: p.id, name: p.name, color: p.color };
      if (hidden[i]) {
        row.hidden = true;
        if (p.rebel) row.rebel = true;
        if (p.rebelType) row.rebelType = String(p.rebelType);
        // 用户口径：叛军颜色是黑色。就算输入/扩展塞了别的颜色，落盘仍以黑为准。
        row.color = REBEL_COLOR;
      }
      outPolities.push(row);
    }
    // 本代可见的隐藏势力用到的类型表（按 outPolities 顺序，确定性；无重复）
    const usedTypeIds = new Set();
    const outRebelTypes = [];
    for (const p of outPolities) {
      if (!p.rebelType || usedTypeIds.has(p.rebelType)) continue;
      usedTypeIds.add(p.rebelType);
      const t = rebelTypePool.find((x) => x.id === p.rebelType);
      if (t) outRebelTypes.push({ ...t });
    }
    let rebelProvinces = 0;
    for (let p = 0; p < P; p++) {
      if (!provIds[p]) continue;
      const ow = owner[p];
      if (ow >= 0 && ow < hidden.length && hidden[ow]) rebelProvinces += 1;
    }
    const changeEvents = {};
    for (const [p, list] of changeMap) {
      if (!provIds[p] || !list.length) continue;
      list.sort(cmpDateSafe);
      changeEvents[provIds[p]] = list;
    }
    timeline.sort((a, b) => cmpDateSafe(a.from, b.from) || String(a.id).localeCompare(String(b.id)));
    const out = {
      start: meta.start,
      end: meta.end,
      roman: meta.roman,
      label: meta.label,
      polities: outPolities,
      ...(outRebelTypes.length ? { rebelTypes: outRebelTypes } : {}),
      ownership,
      timelineEvents: timeline,
      stats: {
        wars: warCount,
        alliances: timeline.filter((e) => e.type === 'alliance').length,
        friendships: timeline.filter((e) => e.type === 'friendship').length,
        cededProvinces: cededCount,
        annexedPolities: annexedCount,
        newPolities: newCount,
        polities: outPolities.filter((p) => !p.hidden).length,
        hiddenPolities: outPolities.filter((p) => p.hidden).length,
        rebelFactions: rebelSpawned,
        rebelSuppressions,
        rebelWars,
        rebelProvinces,
        changedProvinces: changeMap.size,
      },
    };
    if (k >= 1 && Object.keys(changeEvents).length) out.changeEvents = changeEvents;
    eraOut.push(out);
    perEraStats.push({ era: k, start: meta.start, end: meta.end, ...out.stats });
  }

  return {
    eras: eraOut,
    stats: {
      eras: N,
      exportedProvinces: exportedCount,
      polities: pols.length,
      perEra: perEraStats,
    },
  };
}
