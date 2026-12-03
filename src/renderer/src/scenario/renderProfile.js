// scenario/renderProfile.js — 渲染分层计时口（2026-11-08，2026-12-03 扩到整帧所有段）
//
// 为什么要有它：用户问“整图重绘 105ms 到底花在哪”，靠猜是不行的。以前只有
// `window.__SITIAN_FRAME_LOG__` 的**整帧**耗时（知道慢，不知道慢在哪一层）。
// 这里给注册表里的每一层单独计时，并把本帧总耗时挂在同一条记录上，
// 于是“层内 / 层外（河流、注记、小地图）”当场能对账。
//
// 2026-12-03 扩展（开图那 1.4 秒的判决书）：
//   · 以前只给**注册表那 6 层**计时（底图/栅格/海岸/等深线/群系/省填），
//     而开图的首帧里还有省界、河、标签、小地图、基帧构建 —— 那些全是“层外”，
//     所以 `__SITIAN_RENDER_STAGES__` 加起来离整帧差一大截，谁也不敢下手。
//   · 现在 `renderFrame` 的**每一段**都过 `profStart/profEnd`（默认 prof 为 null →
//     只有一次布尔判断，行为与没有它时一字不差）。
//   · 帧上限可用 `window.__SITIAN_RENDER_PROFILE_MAX__` 临时放宽（默认 8，上限 240）：
//     开图那几帧会被后续帧挤出环形缓冲，不放宽就永远读不到它们。
//
// 用法（真机）：
//   window.__SITIAN_RENDER_PROFILE__ = true
//   window.__SITIAN_RENDER_PROFILE_MAX__ = 120   // 可选：开图/冷启时要留全量帧
//   ……触发一次重绘……
//   window.__SITIAN_RENDER_STAGES__   // [{ t, px, build, blitted, layers:{段id:ms}, total }]
//
// 纪律：
//   · 默认关（`__SITIAN_RENDER_PROFILE__` 未设）→ 返回 null，调用方不传 hooks，
//     注册表那条路径不取时间、不分配对象，行为与没有它时**一字不差**；
//   · 有界（默认最近 8 帧，最长 240），不参与渲染语义；
//   · 不改任何绘制结果。

const DEFAULT_MAX_FRAMES = 8;
const HARD_MAX_FRAMES = 240;

function clock() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

function maxFrames() {
  const raw = Number(window && window.__SITIAN_RENDER_PROFILE_MAX__);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_MAX_FRAMES;
  return Math.min(HARD_MAX_FRAMES, Math.max(1, Math.round(raw)));
}

/** 开一个计时器；没开排障口就返回 null（调用方据此跳过一切额外工作） */
export function renderProfiler() {
  if (typeof window === 'undefined' || !window || !window.__SITIAN_RENDER_PROFILE__) return null;
  const layers = {};
  const ticks = {};
  const prof = {
    /** 记一段耗时（毫秒）；同 id 多次记 = 累加（一帧里同一段被画两遍时不会互相覆盖） */
    layer(id, ms) {
      const prev = layers[id] || 0;
      layers[id] = Math.round((prev + ms) * 10) / 10;
    },
    /** 计数型读数（`view.calls` 这类：不耗时，但要知道一帧干了几次） */
    tick(id) { ticks[id] = (ticks[id] || 0) + 1; },
    /** 给 `scenarioRenderLayers.run(ctx, view, state, hooks)` 用 */
    hooks: {
      onLayer: (id, ms) => prof.layer(id, ms),
    },
    /** 本帧结束：落一条（像素尺寸随画布变化，出问题时要能看出是不是尺寸惹的） */
    flush(px, extra) {
      const log = (window.__SITIAN_RENDER_STAGES__ = window.__SITIAN_RENDER_STAGES__ || []);
      const rec = { t: Math.round(clock()), px, layers };
      if (Object.keys(ticks).length) rec.calls = ticks;
      if (extra) Object.assign(rec, extra);
      log.push(rec);
      const cap = maxFrames();
      if (log.length > cap) log.splice(0, log.length - cap);
    },
  };
  return prof;
}

/** 段计时起点：prof 为 null 时返回 0（调用方直接把它交给 profEnd，不做判断） */
export function profStart(prof) {
  return prof ? clock() : 0;
}

/** 段计时收口：prof 为 null 时什么也不做 */
export function profEnd(prof, id, t0) {
  if (!prof) return;
  prof.layer(id, clock() - t0);
}

/**
 * 包一段同步绘制并计时（本文件给 `renderFrame` 用）。
 * prof 为 null 时**只是把函数调一下**，返回值原样透传 —— 与没有它时行为一致。
 */
export function profRun(prof, id, fn) {
  if (!prof) return fn();
  const t0 = clock();
  try {
    return fn();
  } finally {
    prof.layer(id, clock() - t0);
  }
}

/** 帧日志那侧算完总耗时后调它，把 `total` 挂到最近一条记录上（层内 + 层外 = 整帧） */
export function attachFrameTotal(totalMs) {
  if (typeof window === 'undefined' || !window || !window.__SITIAN_RENDER_PROFILE__) return;
  const log = window.__SITIAN_RENDER_STAGES__;
  if (!Array.isArray(log) || !log.length) return;
  log[log.length - 1].total = Math.round(Number(totalMs) * 10) / 10;
}

// ── 帧日志（`__SITIAN_FRAME_LOG__`）─────────────────────────────────────────
// 为什么需要（2026-11-04 第十九修）：用户 12 倍截图里有 X 交叉，而同一帧导出的折线逐段
// 算交叉 = 0；两张证据对不上时，唯一能定案的是“屏幕上那层到底由哪一帧画的”。
// 每帧记一行：帧号 / 耗时 / 是否贴基帧 / 正在建基帧 / 相机 / 本帧的河流几何版本。
// 只留最近 120 帧（有界，不参与渲染语义）。
//
// 2026-12-03 从 `ScenarioMap.vue` 搬到这里：它和 `attachFrameTotal` 写的是同一条记录，
// 而那个 SFC 有 6,120 行的体量闸门（`test_scenario_map_split.js` m1）。
// 调用方式：组件里 `const recordFrameProbe = createFrameProbe({ getCamera, getDpr, getSize, isBuilding })`。
const FRAME_PROBE_MAX = 120;

export function createFrameProbe(deps) {
  let seq = 0;
  return function recordFrameProbe(blitted, t0) {
    if (typeof window === 'undefined') return;
    seq += 1;
    const d = window.__RIVER_DRAW__ || null;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    let log = window.__SITIAN_FRAME_LOG__;
    if (!Array.isArray(log)) log = window.__SITIAN_FRAME_LOG__ = [];
    const cam = deps.getCamera();
    const px = deps.getSize();
    log.push({
      n: seq,
      t: Math.round(now),
      ms: Math.round((now - t0) * 10) / 10,
      blitted: !!blitted,
      building: !!deps.isBuilding(),
      cam: [Math.round(cam.x), Math.round(cam.y), Math.round(cam.s * 1000) / 1000],
      riverVer: d ? d.ver : null,
      jobs: d ? d.jobs : null,
      cuts: d ? d.cuts : null,
      dpr: deps.getDpr(),
      px,
    });
    if (log.length > FRAME_PROBE_MAX) log.splice(0, log.length - FRAME_PROBE_MAX);
    // 分层计时开着时，把本帧总耗时挂到最近一条 stages 上（层内 + 层外 = 整帧）
    attachFrameTotal(now - t0);
  };
}
