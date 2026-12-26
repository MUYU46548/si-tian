/**
 * areaPointsIo.js —— 区域地点表（标记 markers + 文字 texts）批量导入导出
 *
 * 纯函数：无 DOM / store / IPC / Vue；Node 可直接 import（单测 test_area_points_io.js）。
 *
 * 用途（方寸问卷 1225-sitian-city-port-s2：T1=D / T2=C）：
 *   - 导出：整区地点 → JSON（完整字段，程序/AI 读写）与 CSV（Excel/WPS 可改）；
 *   - 导入：AI 整理好的 JSON / 手改的 CSV → 校验通过才交给 store 一条 undo 追加（全有或全无）。
 *
 * 格式（sitian.areaPoints v1.0.0）：
 *   JSON: { schema:'sitian.areaPoints', version:'1.0.0', area:{id,name},
 *           markers:[{ name, icon, x, y, color? }],
 *           texts:  [{ text, x, y, color?, presetKey?, fontSize? }] }
 *         宽松输入也收：顶层数组；{markers,texts}；{points:[{kind:'marker'|'text',...}]}。
 *   CSV : 首行表头 `kind,name,text,icon,x,y,color,presetKey,fontSize`（UTF-8 BOM + CRLF，Excel 直接开）；
 *         kind=marker 用 name/icon，kind=text 用 text；x/y 为世界坐标（与节点 coordinate 同系，米）。
 *   坐标：x/y 必须有限数字（不做猜测/自动落点）；缺名或缺坐标 → 报错且整份不写入。
 *   id  ：导入时由调用方给 idPrefix 重新发号（不信任文件里的 id，避免覆盖已有对象）。
 */

export const AREA_POINTS_SCHEMA = 'sitian.areaPoints';
export const AREA_POINTS_VERSION = '1.0.0';
/** 一次导入的上限（防误选超大文件卡死） */
export const AREA_POINTS_MAX = 5000;
export const AREA_POINTS_CSV_HEADER = ['kind', 'name', 'text', 'icon', 'x', 'y', 'color', 'presetKey', 'fontSize'];

const isNum = (v) => typeof v === 'number' ? Number.isFinite(v) : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
const finiteOrNull = (v) => {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
};

function csvCell(v) {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const fmtNum = (v) => (Number.isFinite(v) ? String(v) : '');

/** 地点 → 纯 JSON 对象（导出用；不带运行时内部字段） */
export function serializeAreaPoints({ areaId = '', areaName = '', markers = [], texts = [] } = {}) {
  const ms = [];
  for (const m of Array.isArray(markers) ? markers : []) {
    if (!m || typeof m !== 'object') continue;
    if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
    const it = { name: String(m.name ?? ''), icon: String(m.icon || 'map-pin'), x: m.x, y: m.y };
    if (m.color) it.color = String(m.color);
    if (m.source) it.source = String(m.source);
    ms.push(it);
  }
  const ts = [];
  for (const t of Array.isArray(texts) ? texts : []) {
    if (!t || typeof t !== 'object') continue;
    if (!Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
    const it = { text: String(t.text ?? ''), x: t.x, y: t.y };
    if (t.color) it.color = String(t.color);
    if (t.presetKey) it.presetKey = String(t.presetKey);
    if (Number.isFinite(t.fontSize)) it.fontSize = t.fontSize;
    ts.push(it);
  }
  return {
    schema: AREA_POINTS_SCHEMA,
    version: AREA_POINTS_VERSION,
    area: { id: String(areaId || ''), name: String(areaName || '') },
    markers: ms,
    texts: ts,
  };
}

/** 导出 JSON 文本（给程序 / AI 整理） */
export function exportAreaPointsJson(payload = {}) {
  return JSON.stringify(serializeAreaPoints(payload), null, 2) + '\n';
}

/** 导出 CSV 文本（UTF-8 BOM + CRLF，Excel/WPS 直接打开不乱码） */
export function exportAreaPointsCsv({ markers = [], texts = [] } = {}) {
  const lines = [AREA_POINTS_CSV_HEADER.join(',')];
  for (const m of Array.isArray(markers) ? markers : []) {
    if (!m || typeof m !== 'object' || !Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
    lines.push([
      'marker', csvCell(m.name), '', csvCell(m.icon || 'map-pin'),
      fmtNum(m.x), fmtNum(m.y), csvCell(m.color), '', '',
    ].join(','));
  }
  for (const t of Array.isArray(texts) ? texts : []) {
    if (!t || typeof t !== 'object' || !Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
    lines.push([
      'text', '', csvCell(t.text), '',
      fmtNum(t.x), fmtNum(t.y), csvCell(t.color), csvCell(t.presetKey),
      Number.isFinite(t.fontSize) ? String(t.fontSize) : '',
    ].join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** RFC4180 风格 CSV 解析（引号/转义双引号/字段内换行/CRLF/LF），返回二维数组 */
export function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQ = false;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      row.push(cur); cur = '';
    } else if (ch === '\r') {
      // 行尾 \r\n 或孤立 \r：交给 \n / 下一个字符收尾；\r 后无 \n 时也算换行
      if (s[i + 1] !== '\n') {
        row.push(cur); rows.push(row); row = []; cur = '';
      }
    } else if (ch === '\n') {
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

function fail(errors) {
  return { ok: false, errors, markers: [], texts: [], counts: { markers: 0, texts: 0 } };
}

/**
 * 解析并校验导入文本（自动识别 JSON / CSV）。
 * @param {string} input 文件文本
 * @param {{idPrefix?:string, max?:number}} [opts] idPrefix 用于生成新 id（默认 'imp'）
 * @returns {{ok:boolean, errors:string[], markers:Array, texts:Array, counts:{markers:number,texts:number}}}
 *   ok=false 时 markers/texts 恒为空（全有或全无，调用方不写入即可）。
 */
export function parseAreaPoints(input, opts = {}) {
  const idPrefix = typeof opts.idPrefix === 'string' && opts.idPrefix ? opts.idPrefix : 'imp';
  const max = Number.isFinite(opts.max) && opts.max > 0 ? opts.max : AREA_POINTS_MAX;
  const raw = String(input ?? '').replace(/^\uFEFF/, '');
  if (!raw.trim()) return fail(['内容为空']);

  const errors = [];
  const rawMarkers = [];
  const rawTexts = [];
  const trimmed = raw.trim();

  if (trimmed[0] === '{' || trimmed[0] === '[') {
    let data;
    try { data = JSON.parse(trimmed); } catch (e) { return fail(['JSON 解析失败：' + (e && e.message ? e.message : e)]); }
    const pushItem = (it) => {
      if (!it || typeof it !== 'object') { errors.push('数组里有非对象条目'); return; }
      const kind = String(it.kind || '').toLowerCase();
      if (kind === 'text' || (kind !== 'marker' && (it.name === undefined || it.name === '') && typeof it.text === 'string')) rawTexts.push(it);
      else rawMarkers.push(it);
    };
    if (Array.isArray(data)) {
      data.forEach(pushItem);
    } else if (data && typeof data === 'object') {
      const hasAny = Array.isArray(data.markers) || Array.isArray(data.texts) || Array.isArray(data.points);
      if (!hasAny) return fail(['JSON 里没有 markers / texts / points 数组']);
      for (const m of Array.isArray(data.markers) ? data.markers : []) rawMarkers.push(m);
      for (const t of Array.isArray(data.texts) ? data.texts : []) rawTexts.push(t);
      for (const it of Array.isArray(data.points) ? data.points : []) pushItem(it);
    } else {
      return fail(['JSON 顶层应为对象或数组']);
    }
  } else {
    const rows = parseCsvRows(raw);
    if (!rows.length) return fail(['CSV 无表头']);
    const header = rows[0].map((h) => String(h).trim().toLowerCase());
    const col = (n) => header.indexOf(n);
    const ix = col('x'), iy = col('y');
    if (ix < 0 || iy < 0) return fail(['CSV 表头缺 x / y 列（需要首行：' + AREA_POINTS_CSV_HEADER.join(',') + '）']);
    for (let r = 1; r < rows.length; r++) {
      const cells = rows[r];
      if (!cells || cells.every((c) => !String(c).trim())) continue;
      const get = (n) => { const k = col(n.toLowerCase()); return k >= 0 && k < cells.length ? String(cells[k]).trim() : ''; };
      let kind = get('kind').toLowerCase();
      const name = get('name');
      const text = get('text');
      if (!kind) kind = (!name && text) ? 'text' : 'marker';
      const obj = {
        name, text, icon: get('icon'), x: get('x'), y: get('y'),
        color: get('color'), presetKey: get('presetKey'), fontSize: get('fontSize'),
      };
      if (kind === 'text') rawTexts.push(obj);
      else rawMarkers.push(obj);
    }
  }

  const markers = [];
  const texts = [];
  rawMarkers.forEach((it, i) => {
    if (!it || typeof it !== 'object') { errors.push(`标记[${i}] 不是对象`); return; }
    const x = finiteOrNull(it.x), y = finiteOrNull(it.y);
    if (x === null || y === null) { errors.push(`标记[${i}] x/y 不是数字（${String(it.x)} / ${String(it.y)}）`); return; }
    const name = String(it.name ?? it.label ?? it.title ?? '').trim();
    if (!name) { errors.push(`标记[${i}] 缺 name（坐标 ${x}, ${y}）`); return; }
    const icon = typeof it.icon === 'string' && it.icon.trim() ? it.icon.trim() : 'map-pin';
    const m = { id: `${idPrefix}m${markers.length}`, name, icon, x, y, source: 'import' };
    if (it.color) m.color = String(it.color);
    markers.push(m);
  });
  rawTexts.forEach((it, i) => {
    if (!it || typeof it !== 'object') { errors.push(`文字[${i}] 不是对象`); return; }
    const x = finiteOrNull(it.x), y = finiteOrNull(it.y);
    if (x === null || y === null) { errors.push(`文字[${i}] x/y 不是数字（${String(it.x)} / ${String(it.y)}）`); return; }
    const txt = String(it.text ?? it.name ?? it.label ?? '').trim();
    if (!txt) { errors.push(`文字[${i}] 缺 text（坐标 ${x}, ${y}）`); return; }
    const t = { id: `${idPrefix}t${texts.length}`, text: txt, x, y };
    if (it.color) t.color = String(it.color);
    if (it.presetKey) t.presetKey = String(it.presetKey);
    if (isNum(it.fontSize)) {
      const fs = finiteOrNull(it.fontSize);
      if (fs !== null && fs > 0) t.fontSize = fs;
    }
    texts.push(t);
  });

  const total = markers.length + texts.length;
  if (total === 0 && errors.length === 0) errors.push('没有可导入的地点');
  if (total > max) errors.push(`一次最多导入 ${max} 个地点，本次 ${total} 个`);
  if (errors.length) return fail(errors);
  return { ok: true, errors: [], markers, texts, counts: { markers: markers.length, texts: texts.length } };
}
