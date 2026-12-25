// utils/labelStyles.js — 标签样式预设系统（P0-2 Aesthetic Labels）
//
// 目标：把散落在各画布里的“写死字号 + 写死颜色”的文本渲染，收敛成一套可配置的预设：
//   · 6 种内置预设（city / town / village / region / building / custom），视觉上明显区分
//   · 每种预设：字体族 / 字号 / 粗细 / 颜色 / 描边 / 阴影（外发光）/ 背景条 / 是否锁定屏幕像素
//   · 用户改过的预设落盘到 .sitian/config/label-presets.json（经 IPC，不直接碰文件系统）
//   · 支持导出 / 导入 JSON，支持保存当前样式为新预设
//
// 约定（与 AGENTS.md 一致）：
//   · 本模块是纯工具 + 一个响应式预设表，不持有画布状态
//   · 改动预设后广播 sitian:label-styles-changed，各画布监听到后 requestRender（不依赖深度 watch）
import { ref } from 'vue';

// 单一写闸门（writeGate #5）：无项目只读态下 saveToVault 不得写库内 .sitian/config
import { guardWrite } from '../store/writeGate';
// 2026-12-25：字体族只有一份（mapTextStyles.js 的 fontFamilyCss）——画布 `fontString` 与导出共用
import { fontFamilyCss } from './mapTextStyles';

/** 描边默认值（关闭态；开启后由预设补 color/width） */
const NO_STROKE = { enabled: false, color: '#101820', width: 2 };
const NO_SHADOW = { enabled: false, color: 'rgba(0,0,0,0.6)', blur: 6 };
const NO_BG = { enabled: false, color: '#000000', opacity: 0.4, padding: 3 };

/** 6 种内置预设 —— 视觉上刻意拉开差距（提示词“6 种预设可切换，视觉效果明显区分”） */
export const BUILTIN_PRESETS = {
  city: {
    key: 'city',
    name: '城市',
    fontFamily: 'serif',
    fontSize: 15,
    weight: 'bold',
    color: '#F2C94C',
    stroke: { enabled: true, color: '#3A2A00', width: 3 },
    shadow: { enabled: true, color: 'rgba(242,201,76,0.75)', blur: 8 },
    background: { ...NO_BG },
    lockScreenSize: false,
    builtin: true,
  },
  town: {
    key: 'town',
    name: '城镇',
    fontFamily: 'sans-serif',
    fontSize: 13,
    weight: 'bold',
    color: '#FFFFFF',
    stroke: { enabled: true, color: '#1F2933', width: 3 },
    shadow: { ...NO_SHADOW },
    background: { ...NO_BG },
    lockScreenSize: false,
    builtin: true,
  },
  village: {
    key: 'village',
    name: '村庄',
    fontFamily: 'sans-serif',
    fontSize: 11,
    weight: 'normal',
    color: '#B9C4D0',
    stroke: { ...NO_STROKE },
    shadow: { ...NO_SHADOW },
    background: { ...NO_BG },
    lockScreenSize: false,
    builtin: true,
  },
  region: {
    key: 'region',
    name: '区域',
    fontFamily: 'serif',
    fontSize: 16,
    weight: 'normal',
    color: '#F5F0E6',
    stroke: { ...NO_STROKE },
    shadow: { ...NO_SHADOW },
    // 半透明大字 + 背景条（提示词明确要求）
    background: { enabled: true, color: '#000000', opacity: 0.34, padding: 5 },
    lockScreenSize: false,
    builtin: true,
  },
  building: {
    key: 'building',
    name: '建筑/设施',
    fontFamily: 'sans-serif',
    fontSize: 10,
    weight: 'normal',
    color: '#D7DEE8',
    stroke: { ...NO_STROKE },
    shadow: { ...NO_SHADOW },
    background: { ...NO_BG },
    lockScreenSize: false,
    builtin: true,
  },
  custom: {
    key: 'custom',
    name: '自定义',
    fontFamily: 'sans-serif',
    fontSize: 16,
    weight: 'normal',
    color: '#2D3436',
    stroke: { ...NO_STROKE },
    shadow: { ...NO_SHADOW },
    // 浮动文本（textLabels）历史观感：白底深字，保持向后兼容
    background: { enabled: true, color: '#FFFFFF', opacity: 0.75, padding: 6 },
    lockScreenSize: false,
    builtin: true,
  },
};

export const PRESET_KEYS = ['city', 'town', 'village', 'region', 'building', 'custom'];

/** 节点层级 → 预设键（提示词 6 类映射） */
export const LAYER_TO_PRESET = {
  city: 'city',
  town: 'town',
  village: 'village',
  region: 'region',
  building: 'building',
  facility: 'building',
  location: 'building',
  planet: 'region',
  moon: 'village',
  star: 'region',
  unknown: 'custom',
};

export const FONT_FAMILIES = [
  { value: 'serif', label: '衬线 serif' },
  { value: 'sans-serif', label: '无衬线 sans-serif' },
  { value: 'monospace', label: '等宽 mono' },
];

const STORAGE_KEY = 'sitian-label-presets';
const CONFIG_NAME = 'labelPresets';

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function builtinsDeep() {
  const out = {};
  for (const k of Object.keys(BUILTIN_PRESETS)) out[k] = clone(BUILTIN_PRESETS[k]);
  return out;
}

/** 把任意输入规整成合法预设（缺字段回落到 builtin 或 custom） */
export function normalizePreset(raw, key) {
  const base = clone(BUILTIN_PRESETS[key] || BUILTIN_PRESETS.custom);
  if (!raw || typeof raw !== 'object') return base;
  const out = { ...base };
  if (typeof raw.name === 'string' && raw.name.trim()) out.name = raw.name.trim();
  if (FONT_FAMILIES.some(f => f.value === raw.fontFamily)) out.fontFamily = raw.fontFamily;
  if (Number.isFinite(raw.fontSize)) out.fontSize = Math.min(32, Math.max(8, Math.round(raw.fontSize)));
  if (raw.weight === 'bold' || raw.weight === 'normal') out.weight = raw.weight;
  if (typeof raw.color === 'string') out.color = raw.color;
  out.stroke = normalizePart(raw.stroke, base.stroke);
  out.shadow = normalizePart(raw.shadow, base.shadow);
  out.background = normalizePart(raw.background, base.background, 'opacity');
  out.lockScreenSize = !!raw.lockScreenSize;
  out.key = key;
  out.builtin = !!BUILTIN_PRESETS[key];
  return out;
}

function normalizePart(rawPart, basePart, extraNumKey) {
  const out = { ...basePart };
  if (!rawPart || typeof rawPart !== 'object') return out;
  out.enabled = !!rawPart.enabled;
  if (typeof rawPart.color === 'string') out.color = rawPart.color;
  if (Number.isFinite(rawPart.width)) out.width = Math.min(8, Math.max(1, rawPart.width));
  if (Number.isFinite(rawPart.blur)) out.blur = Math.min(24, Math.max(0, rawPart.blur));
  if (Number.isFinite(rawPart.padding)) out.padding = Math.min(16, Math.max(0, rawPart.padding));
  if (extraNumKey && Number.isFinite(rawPart[extraNumKey])) {
    out[extraNumKey] = Math.min(1, Math.max(0, rawPart[extraNumKey]));
  }
  return out;
}

// ===== 响应式预设表（画布每帧读取；设置面板编辑后即时生效） =====
export const labelPresets = ref(builtinsDeep());

/** 取预设（不存在则回落 custom） */
export function getPreset(key) {
  const k = PRESET_KEYS.includes(key) || labelPresets.value[key] ? key : 'custom';
  return labelPresets.value[k] || labelPresets.value.custom || BUILTIN_PRESETS.custom;
}

/** 节点层级 → 预设对象 */
export function getPresetForLayer(layer) {
  return getPreset(LAYER_TO_PRESET[layer] || 'custom');
}

/** 广播样式变更（画布监听后 requestRender） */
export function notifyLabelStylesChanged() {
  window.dispatchEvent(new CustomEvent('sitian:label-styles-changed'));
}

/**
 * 局部更新一个预设（patch 为浅合并；stroke/shadow/background 逐项合并）
 * @param {string} key
 * @param {object} patch
 * @param {{persist?: boolean}} [opts] persist=false 时只更新内存 + 广播（滑块拖动中避免 IPC 风暴），
 *                                     松手（@change）再以 persist=true 落盘
 */
export function updatePreset(key, patch, opts = {}) {
  const { persist = true } = opts;
  const cur = clone(getPreset(key));
  const next = { ...cur, ...patch };
  for (const part of ['stroke', 'shadow', 'background']) {
    if (patch[part]) next[part] = { ...cur[part], ...patch[part] };
  }
  labelPresets.value = { ...labelPresets.value, [key]: normalizePreset(next, key) };
  if (persist) {
    mirrorToLocalStorage();
    saveToVault();
  }
  notifyLabelStylesChanged();
  return labelPresets.value[key];
}

/** 以当前样式另存为新预设（提示词“支持保存当前样式为预设”） */
export function saveAsPreset(name, style) {
  const key = `user-${Date.now().toString(36)}`;
  const preset = normalizePreset({ ...style, name }, key);
  preset.key = key;
  preset.name = String(name || '未命名预设').trim();
  preset.builtin = false;
  labelPresets.value = { ...labelPresets.value, [key]: preset };
  mirrorToLocalStorage();
  saveToVault();
  notifyLabelStylesChanged();
  return preset;
}

export function removePreset(key) {
  if (BUILTIN_PRESETS[key]) {
    // 内置预设不允许删除，只重置
    labelPresets.value = { ...labelPresets.value, [key]: clone(BUILTIN_PRESETS[key]) };
  } else {
    const next = { ...labelPresets.value };
    delete next[key];
    labelPresets.value = next;
  }
  mirrorToLocalStorage();
  saveToVault();
  notifyLabelStylesChanged();
}

export function resetAllPresets() {
  labelPresets.value = builtinsDeep();
  mirrorToLocalStorage();
  saveToVault();
  notifyLabelStylesChanged();
}

// ===== 持久化 =====
function mirrorToLocalStorage() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(labelPresets.value));
  } catch (e) { /* ignore */ }
}

function readLocalStorageMirror() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

/** 从镜像合并预设施加（保留内置键的键集，允许用户新增键） */
function applyLoaded(raw) {
  if (!raw || typeof raw !== 'object') return false;
  const next = builtinsDeep();
  for (const [k, v] of Object.entries(raw)) {
    next[k] = normalizePreset(v, k);
  }
  labelPresets.value = next;
  return true;
}

/** 启动时同步装载：localStorage 镜像 → 异步拉 .sitian/config/label-presets.json 覆盖 */
export function initLabelPresets() {
  const mirror = readLocalStorageMirror();
  if (mirror) applyLoaded(mirror);
  loadFromVault();
}

export async function loadFromVault() {
  try {
    const res = await window.sitianAPI?.getSitianConfig?.(CONFIG_NAME);
    if (res?.success && res.data) {
      applyLoaded(res.data);
      mirrorToLocalStorage();
      notifyLabelStylesChanged();
    }
  } catch (e) { /* 无 IPC / 无文件 → 用内置默认 */ }
}

export async function saveToVault() {
  // 落盘守卫（writeGate #5）：无项目只读态下不得把预设写进 <vault>/.sitian/config
  if (!guardWrite('保存标签样式预设').ok) return;
  try {
    await window.sitianAPI?.setSitianConfig?.(CONFIG_NAME, labelPresets.value);
  } catch (e) { /* 忽略：localStorage 镜像已保底 */ }
}

// ===== 导入 / 导出（JSON） =====
export function exportPresets() {
  return {
    app: 'SiTian',
    type: 'label-presets',
    schema: 1,
    exportedAt: new Date().toISOString(),
    presets: clone(labelPresets.value),
  };
}

/** 只接受白名单字段的预设，避免导入脏数据破坏渲染 */
export function importPresets(raw) {
  const incoming = raw && typeof raw === 'object' && raw.presets && typeof raw.presets === 'object'
    ? raw.presets
    : raw;
  if (!incoming || typeof incoming !== 'object') throw new Error('不是有效的预设文件');
  const keys = Object.keys(incoming).filter(k => incoming[k] && typeof incoming[k] === 'object');
  if (!keys.length) throw new Error('未找到可识别的预设');
  const next = { ...labelPresets.value };
  for (const k of keys) next[k] = normalizePreset(incoming[k], k);
  labelPresets.value = next;
  mirrorToLocalStorage();
  saveToVault();
  notifyLabelStylesChanged();
  return keys;
}

// 2026-12-18（《文本动态显示改进建议》§二A 5）：`drawStyledLabel` 每帧对每行量宽；结果只取决于
//   “字体串 + 字距 + 文本”，没必要每帧重问 layout。按这个键存 Map（上限 8000 条，满了整体清）。
const labelMeasureCache = new Map();
function cachedLabelWidth(ctx, text) {
  const ls = 'letterSpacing' in ctx ? (ctx.letterSpacing || '0px') : '';
  const key = `${ctx.font}\u0001${ls}\u0001${text}`;
  const hit = labelMeasureCache.get(key);
  if (hit !== undefined) return hit;
  const w = ctx.measureText(text).width;
  if (labelMeasureCache.size >= 8000) labelMeasureCache.clear();
  labelMeasureCache.set(key, w);
  return w;
}

// ===== 渲染 =====
/**
 * 组装 CSS font 字符串
 * @param {object} style 预设
 * @param {number} screenScale 画布当前缩放（lockScreenSize 时用于抵消）
 */
export function fontString(style, screenScale = 1) {
  const size = effectiveFontSize(style, screenScale);
  // 2026-12-25 修：旧实现只认 `'serif'` 三个字面量，`polityLabels` 里传的是完整字体栈
  // （`MAP_SERIF_FAMILY`）→ 一路掉进 sans 分支，画布国名/省名实际在渲染雅黑，和导出（思源宋）对不上，
  // 地形注记（`'serif'`）又走衬线 → 同一张图出现两套字。现在统一走 `fontFamilyCss` 这一份。
  return `${style.weight || 'normal'} ${size}px ${fontFamilyCss(style)}`;
}

/** lockScreenSize=true 时把屏幕字号换算回世界坐标字号（画布已被 ctx.scale 缩放） */
export function effectiveFontSize(style, screenScale = 1) {
  const size = Number(style?.fontSize) || 12;
  if (!style?.lockScreenSize) return size;
  const s = Number(screenScale) || 1;
  return size / s;
}

/**
 * 统一标签渲染入口（所有画布共用）
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} x
 * @param {number} y
 * @param {object} style 预设对象
 * @param {object} [opts]
 * @param {string} [opts.align]     默认 center
 * @param {string} [opts.baseline]  默认 middle
 * @param {number} [opts.screenScale] 当前缩放（lockScreenSize 用）
 * @param {boolean} [opts.highlight] 选中态：加金色强调描边
 * @param {number} [opts.alpha]
 * @returns {number} 文本宽度（世界单位）
 */
export function drawStyledLabel(ctx, text, x, y, style, opts = {}) {
  if (!style || text === undefined || text === null || text === '') return 0;
  const {
    align = 'center',
    baseline = 'middle',
    screenScale = 1,
    highlight = false,
    alpha = 1,
  } = opts;

  const fontSize = effectiveFontSize(style, screenScale);
  const pad = (style.background?.padding ?? 3);
  // C2（2026-10-29）：多行 + 旋转。判据（折不折/转不转）在 `utils/labelOrient.js`，
  // 这里只负责"把结论画出来" —— 画布与 SVG 导出各自渲染同一份结论。
  const lines = (Array.isArray(opts.lines) && opts.lines.length)
    ? opts.lines.map((l) => String(l))
    : [String(text)];
  const lineH = fontSize * 1.12;
  const rotate = Number.isFinite(opts.rotate) ? Number(opts.rotate) : 0;

  ctx.save();
  ctx.globalAlpha = alpha;
  // 绕锚点旋转（锚点在屏幕/世界坐标里都等价：缩放不改变角度）
  if (rotate) {
    ctx.translate(x, y);
    ctx.rotate(rotate);
    ctx.translate(-x, -y);
  }
  ctx.font = fontString(style, screenScale);
  // 字距（2026-10-27 EU4 参考图）：国家名是疏排的墨字。Canvas 的 letterSpacing
  // 只有 Chromium 支持；不支持就当没设（不报错、只是紧排）。
  const em = Number(style.letterSpacingEm);
  if ('letterSpacing' in ctx) {
    try { ctx.letterSpacing = em > 0 ? `${Math.round(fontSize * em * 100) / 100}px` : '0px'; } catch (e) { /* 忽略 */ }
  }
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  let width = 0;
  for (const l of lines) width = Math.max(width, cachedLabelWidth(ctx, l));

  // 背景条（半透明底衬）
  if (style.background?.enabled) {
    const padY = pad;
    const padX = pad * 1.4;
    const blockH = fontSize + (lines.length - 1) * lineH;
    let bx = x - width / 2 - padX;
    if (align === 'left') bx = x - padX;
    else if (align === 'right') bx = x - width - padX;
    let by = y - blockH / 2 - padY / 2;
    if (baseline === 'top') by = y - padY / 2;
    else if (baseline === 'bottom') by = y - blockH - padY / 2;
    ctx.save();
    ctx.globalAlpha = alpha * (style.background.opacity ?? 0.35);
    ctx.fillStyle = style.background.color || '#000000';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(bx, by, width + padX * 2, blockH + padY, Math.max(2, fontSize * 0.3));
    } else {
      ctx.rect(bx, by, width + padX * 2, blockH + padY);
    }
    ctx.fill();
    ctx.restore();
  }

  // 阴影 / 外发光
  if (style.shadow?.enabled) {
    ctx.shadowColor = style.shadow.color || 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = style.shadow.blur ?? 6;
  }

  for (let li = 0; li < lines.length; li++) {
    const ly = y + (li - (lines.length - 1) / 2) * lineH;
    // 描边（先描后填，保证文字轮廓清晰）
    if (style.stroke?.enabled) {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      // 🔴 2026-11-29（用户：“有的文字描边消失了”）：lockScreenSize 的标签，画布已按 cameraScale
      // 缩放，字宽/行距都除了 screenScale，**描边宽度也必须除** —— 否则 7.9× 时 1.2px 会画成
      // 9.5px 的奶油边（直排/旋转字），而沿路径的字是除过的（1.2px），两张字看起来像两套样式。
      const strokeScale = style.lockScreenSize ? Math.max(screenScale, 1e-6) : 1;
      ctx.lineWidth = (style.stroke.width || 2) / strokeScale;
      ctx.strokeStyle = style.stroke.color || '#101820';
      ctx.strokeText(lines[li], x, ly);
    }
    if (highlight) {
      ctx.lineJoin = 'round';
      const strokeScale = style.lockScreenSize ? Math.max(screenScale, 1e-6) : 1;
      ctx.lineWidth = ((style.stroke?.width || 2) + 1.5) / strokeScale;
      ctx.strokeStyle = '#FFD700';
      ctx.strokeText(lines[li], x, ly);
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = style.color || '#E6EDF3';
    ctx.fillText(lines[li], x, ly);
  }
  ctx.restore();

  return width;
}

/**
 * **沿路径画字**（2026-10-26）：把 `textOnPath.layoutTextAlongPath` 的结论逐字画出来。
 *
 * 为什么逐字而不是 `fillText` 一次：Canvas 2D 没有"沿路径文字"，只能每个字
 * `translate + rotate + fillText`。描边/填色的顺序与 `drawStyledLabel` 一致
 * （先描后填），否则字会被描边吃掉一半 —— 那是本项目反复出现过的观感缺陷。
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<{ch:string,x:number,y:number,angle:number}>} placed 布局结论（与 ctx 同一坐标系）
 * @param {object} style `drawStyledLabel` 同款样式
 * @param {{screenScale?:number, alpha?:number}} [opts]
 * @returns {number} 实际画出的字数
 */
export function drawTextAlongPath(ctx, placed, style, opts = {}) {
  const list = Array.isArray(placed) ? placed : [];
  if (!ctx || !style || !list.length) return 0;
  const screenScale = Number(opts.screenScale) || 1;
  const alpha = Number.isFinite(opts.alpha) ? opts.alpha : 1;
  const size = effectiveFontSize(style, screenScale);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = fontString(style, screenScale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (style.stroke?.enabled) {
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = (style.stroke.width || 2) / Math.max(screenScale, 1e-6);
    ctx.strokeStyle = style.stroke.color || '#101820';
  }
  let drawn = 0;
  for (const p of list) {
    if (!p || !p.ch) continue;
    ctx.save();
    ctx.translate(p.x, p.y);
    // 旋转角在**屏幕**坐标系里算的；画布已按 cameraScale 缩放，但缩放不改变角度
    ctx.rotate(Number(p.angle) || 0);
    if (style.stroke?.enabled) ctx.strokeText(p.ch, 0, 0);
    ctx.fillStyle = style.color || '#E6EDF3';
    ctx.fillText(p.ch, 0, 0);
    ctx.restore();
    drawn++;
  }
  ctx.restore();
  void size;
  return drawn;
}

/** 生成一行“预览用”的样式摘要（设置面板展示） */
export function describePreset(style) {
  if (!style) return '';
  const bits = [
    style.fontFamily,
    `${style.fontSize}px`,
    style.weight === 'bold' ? '粗体' : '常规',
  ];
  if (style.stroke?.enabled) bits.push('描边');
  if (style.shadow?.enabled) bits.push('外发光');
  if (style.background?.enabled) bits.push('背景条');
  if (style.lockScreenSize) bits.push('锁定屏幕像素');
  return bits.join(' · ');
}

/**
 * 把点列画成**平滑**路径（中点二次曲线）—— 手绘的观感就是曲线，逐点 lineTo 会变成“描点连线”。
 *
 * 2026-12-03 从 ScenarioMap.vue 搬来（SFC 体量闸门 6,120 行）。唯一消费者是
 * scenario/layers/preview.js（经 iew.tracePath 注入），所以放在这里不引入新依赖。
 */
export function traceSmoothPath(c, pts, close) {
  if (!pts || pts.length < 2) return false;
  c.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    c.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const last = pts[pts.length - 1];
  c.lineTo(last.x, last.y);
  if (close) c.closePath();
  return true;
}
