// utils/scenarioChronicle.js — 历史剧本「账本年表」的纯函数层（2026-12-25）
//
// 从日志 log_20261224141900_5sxxtf 的待办：`历史剧本账本年表没有产品内视图：需要新面板，
// 复用 queryRelationAt / relationsAt / changeEvents`。
// 这里只做**只读**年表行拼装（不碰 store / DOM）：
//   · 易主事件：取 `timeline.ledger.eras[k].events`（按日期升序；含 note 原因/叙述）；
//     旧主用 initial + 逐条回放得到，显示 `旧主 → 新主`；
//   · 外交/战争事件：取 `scenario.timelineEvents`（`timelineEventsOf` + `sortEvents`），
//     `from ~ to`（to 空 = 至今），标题与参与方名字；
//   · 全部按日期升序（同日期：易主在前、事件在后，保持确定性）。
import { timelineEventsOf, sortEvents, typeLabel } from './scenarioEventLedger';
import { formatDate } from './scenarioDates';

function dateOf(v) {
  if (!v || typeof v !== 'object') return { y: 0, m: null, d: null };
  const y = Number(v.y);
  return {
    y: Number.isFinite(y) ? Math.trunc(y) : 0,
    m: v.m === undefined || v.m === null ? null : Number(v.m),
    d: v.d === undefined || v.d === null ? null : Number(v.d),
  };
}

function cmpRow(a, b) {
  const ka = a.date, kb = b.date;
  return (ka.y - kb.y)
    || ((ka.m || 1) - (kb.m || 1))
    || ((ka.d || 1) - (kb.d || 1))
    || ((a.order || 0) - (b.order || 0))
    || String(a.title || '').localeCompare(String(b.title || ''));
}

/**
 * 生成某一时代的账本年表（只读）。
 *
 * @param {object} timeline `buildTimeline` 产物（scenarios / years / ledger）
 * @param {number} eraIndex 时代下标（0 起；越界夹取）
 * @param {Record<string,string>} [provinceNames] 省 id → 省名
 * @returns {{eraIndex:number, name:string, start:number|null, end:number|null,
 *            rows:Array, counts:{ownership:number, diplomacy:number}}}
 */
export function buildChronicle(timeline, eraIndex = 0, provinceNames = {}) {
  const tl = timeline || {};
  const list = Array.isArray(tl.scenarios) ? tl.scenarios : [];
  if (!list.length) return { eraIndex: 0, name: '', start: null, end: null, rows: [], counts: { ownership: 0, diplomacy: 0 } };
  const k = Math.max(0, Math.min(list.length - 1, Math.trunc(Number(eraIndex) || 0)));
  const sc = list[k] || {};
  const years = Array.isArray(tl.years) ? tl.years[k] : null;
  const yInfo = years || {};
  const start = Number.isFinite(Number(yInfo.start)) ? Number(yInfo.start) : null;
  const end = Number.isFinite(Number(yInfo.end)) ? Number(yInfo.end) : null;
  const names = provinceNames && typeof provinceNames === 'object' ? provinceNames : {};
  const provName = (pid) => names[pid] || String(pid || '');
  const polityById = new Map((Array.isArray(sc.polities) ? sc.polities : [])
    .filter((p) => p && p.id !== undefined && p.id !== null)
    .map((p) => [String(p.id), p]));
  const polityName = (id) => {
    if (id === null || id === undefined || id === '') return '无主';
    const p = polityById.get(String(id));
    return p ? String(p.name || p.id) : String(id);
  };
  const rows = [];
  let order = 0;

  // ① 易主事件（ledger.eras[k].events 已按日期排序；含 note）
  const era = tl.ledger && Array.isArray(tl.ledger.eras) ? tl.ledger.eras[k] : null;
  const ownerNow = era && era.initial && typeof era.initial === 'object' ? { ...era.initial } : {};
  const ownEvents = era && Array.isArray(era.events) ? era.events : [];
  for (const ev of ownEvents) {
    if (!ev) continue;
    const pid = String(ev.provinceId || '');
    const from = ownerNow[pid] === undefined ? null : ownerNow[pid];
    const to = ev.owner === undefined ? null : ev.owner;
    ownerNow[pid] = to;
    const d = dateOf(ev);
    rows.push({
      kind: 'owner',
      type: 'owner',
      date: d,
      dateText: formatDate(d) + (ev.synthesized ? '（推算）' : ''),
      title: `${provName(pid)} 易主`,
      detail: `${polityName(from)} → ${polityName(to)}`,
      note: typeof ev.note === 'string' ? ev.note : '',
      explicit: !ev.synthesized,
      synthesized: !!ev.synthesized,
      provinceId: pid,
      order: order++,
    });
  }

  // ② 外交/战争事件（timelineEvents）
  let tevs = [];
  try { tevs = sortEvents(timelineEventsOf(sc)); } catch (e) { tevs = []; }
  for (const ev of tevs) {
    if (!ev) continue;
    const from = ev.from ? formatDate(ev.from) : '';
    const to = ev.to ? formatDate(ev.to) : '至今';
    const d = dateOf(ev.from);
    rows.push({
      kind: 'diplomacy',
      type: String(ev.type || 'custom'),
      date: d,
      dateText: `${from} ~ ${to}`,
      title: String(ev.title || typeLabel(ev.type) || '事件'),
      detail: (Array.isArray(ev.actors) ? ev.actors : []).map((id) => polityName(id)).join(' × '),
      note: typeof ev.note === 'string' ? ev.note : '',
      actors: (Array.isArray(ev.actors) ? ev.actors : []).slice(),
      order: order++,
    });
  }

  rows.sort(cmpRow);
  return {
    eraIndex: k,
    name: String(sc.name || sc.id || ''),
    start,
    end,
    rows,
    counts: { ownership: ownEvents.length, diplomacy: tevs.length },
  };
}

// ── 账本年表导出（2026-12-25 联动）────────────────────────────────────────
// 口径与 `utils/areaPointsIo.js` 的 CSV 一致：UTF-8 BOM + CRLF（Excel/WPS 直接打开不乱码），
// 单元格 RFC4180 转义（逗号 / 引号 / 换行）。纯函数，无 DOM / IPC。
export const CHRONICLE_CSV_HEADER = ['日期', '类别', '事由', '详情', '原因/叙述'];

function csvCell(v) {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** 年表 → CSV 文本（表头 + 当前时代全部行；空/坏输入只出表头，不抛） */
export function chronicleToCsv(chronicle) {
  const c = chronicle || {};
  const rows = Array.isArray(c.rows) ? c.rows : [];
  const lines = [CHRONICLE_CSV_HEADER.join(',')];
  for (const r of rows) {
    if (!r) continue;
    lines.push([
      csvCell(r.dateText || ''),
      csvCell(r.kind === 'owner' ? '易主' : '事件'),
      csvCell(r.title || ''),
      csvCell(r.detail || ''),
      csvCell(r.note || ''),
    ].join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
