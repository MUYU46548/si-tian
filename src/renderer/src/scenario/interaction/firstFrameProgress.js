// scenario/interaction/firstFrameProgress.js — 首进大场景的“分帧渲染”调度器（2026-12-20）
//
// 为什么需要它：2500 省验收场景首进“历史剧本”时，`renderFrame` 一次同步把静态层/省界/国界/标签
// 全画完，主线程长任务 1.6–1.9s（心跳空洞）。拆帧的口径（卡 `1219-结构换代2500-省验收基线--6c88399c`）：
//   · 同一份渲染顺序（`renderFrameSteps` 生成器），只是段与段之间让出 rAF；
//   · 一帧内最多跑 `budgetMs` 的连续段（重段仍独占一帧，但不再叠在一起）；
//   · 相同输入的重复 render 请求（watcher / 布局 settle）被吸收；相机/尺寸/数据变了 → 取消重来；
//   · 取消时把生成器留在半途的 `ctx.save()` 栈恢复（`onCancel`）。
// 不改变最终画面：所有层仍按原顺序画在同一张主画布上。

function sameSig(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function createFirstFrameProgress(o) {
  let job = null;
  let queued = false;
  let queuedId = null;
  let queuedKind = null;
  let pumping = false;
  let deferred = false;
  function clearPending(j) {
    if (j.pending == null) return;
    try {
      if (j.pendingKind === 'task') { if (typeof o.cancelTask === 'function') o.cancelTask(j.pending); }
      else if (typeof o.cancelFrame === 'function') o.cancelFrame(j.pending);
    } catch (_) { /* noop */ }
    j.pending = null;
    j.pendingKind = null;
  }
  /** 普通续跑让给任务队列（给输入/心跳定时器留出插入机会）；`yield 'frame'` 用 rAF 确保画布已呈现 */
  function schedule(j, fn, forceFrame) {
    clearPending(j);
    if (!forceFrame && typeof o.requestTask === 'function') {
      j.pendingKind = 'task';
      j.pending = o.requestTask(() => {
        j.pending = null; j.pendingKind = null;
        if (job === j && !j.cancelled) fn();
      });
      return;
    }
    j.pendingKind = 'raf';
    j.pending = o.requestFrame(() => {
      j.pending = null; j.pendingKind = null;
      if (job === j && !j.cancelled) fn();
    });
  }
  // 只读排障口：探测脚本可先建 `window.__SITIAN_FIRSTFRAME_LOG__ = []`
  const diag = (ev) => {
    if (typeof window !== 'undefined' && Array.isArray(window.__SITIAN_FIRSTFRAME_LOG__)) {
      window.__SITIAN_FIRSTFRAME_LOG__.push(Object.assign({ t: Math.round(o.now()) }, ev));
    }
  };

  function cancelJob(keepActive = false) {
    if (!job) return;
    const j = job;
    job = null;
    j.cancelled = true;
    diag({ phase: 'cancel' });
    clearPending(j);
    try { o.onCancel(j); } catch (_) { /* noop */ }
    if (!keepActive && typeof o.onActive === 'function') o.onActive(false);
  }

  function pump(j) {
    if (job !== j || j.cancelled) return;
    if (typeof o.shouldStop === 'function' && o.shouldStop()) { cancelJob(); return; }
    const t0 = o.now();
    diag({ phase: 'pumpStart' });
    let step = { done: true };
    pumping = true;
    try {
      step = j.it.next();
      while (!step.done) {
        if (step.value === 'frame') break;              // 强制让一帧（等拿到已呈现的画布）
        if (typeof step.value === 'string' && step.value.indexOf('polityBorders.') < 0) diag({ phase: 'seg', id: step.value, ms: Math.round(o.now() - t0) });
        if (o.now() - t0 >= o.budgetMs) break;
        step = j.it.next();
      }
    } catch (e) {
      job = null;
      diag({ phase: 'error', msg: String(e && e.message) });
      try { o.onCancel(j); } catch (_) { /* noop */ }
      try { o.onError(e); } catch (_) { /* noop */ }
      // 与同步 render 的 3 帧护栏对齐：单次抛错后再试，连续 3 次才由 onError 暂停并出横幅。
      if (!(typeof o.shouldStop === 'function' && o.shouldStop())) scheduleStart();
      else if (typeof o.onActive === 'function') o.onActive(false);
      return;
    } finally {
      pumping = false;
    }
    // 生成器步进期间若有同步 render 请求（如标签 plan 的 protoPump→__SITIAN_RENDER__），
    // 不能当场取消重入，留到本段边界处理：签名变了重来，没变则结束后补一笔重绘。
    const hadDeferred = deferred;
    if (deferred && !step.done) {
      deferred = false;
      if (job === j && !j.cancelled) {
        if (!sameSig(j.sig, o.signature())) { cancelJob(true); scheduleStart(); return; }
        j.needAfter = true;
      }
    }
    if (step.done) {
      const needAfter = !!j.needAfter || hadDeferred;
      deferred = false;
      job = null;
      diag({ phase: 'done' });
      if (typeof o.onActive === 'function') o.onActive(false);
      if (typeof o.onDone === 'function') o.onDone();
      if (needAfter && typeof o.onAfter === 'function') o.onAfter();
      return;
    }
    diag({ phase: 'pumpEnd', ms: Math.round(o.now() - t0) });
    schedule(j, () => pump(j), step.value === 'frame');
  }

  function startJob(sig) {
    const j = { sig, cancelled: false, state: {}, pending: null, pendingKind: null, it: null };
    job = j;
    diag({ phase: 'start' });
    if (typeof o.onActive === 'function') o.onActive(true);
    try {
      j.it = o.makeIterator(j);
    } catch (e) {
      job = null;
      o.onError(e);
      return;
    }
    pump(j);
  }

  function scheduleStart() {
    if (queued) return;
    queued = true;
    const run = () => {
      queued = false; queuedId = null; queuedKind = null;
      if (!(typeof o.shouldStop === 'function' && o.shouldStop()) && o.isEligible()) startJob(o.signature());
      else if (typeof o.onActive === 'function') o.onActive(false);
    };
    if (typeof o.requestTask === 'function') { queuedKind = 'task'; queuedId = o.requestTask(run); }
    else { queuedKind = 'raf'; queuedId = o.requestFrame(run); }
  }

  /**
   * `render()` 开头调用：
   *   true  = 这次渲染已被分帧调度接管（调用方直接 return，不要再同步画）；
   *   false = 不适用分帧（小场景 / 已有基帧 / 非首进），按原同步路径渲染。
   */
  function request() {
    if (pumping) { deferred = true; return true; }       // 步进中的同步重入：本段边界再处理
    if (!o.isEligible()) {
      if (job) cancelJob();
      return false;
    }
    const sig = o.signature();
    if (job) {
      if (sameSig(job.sig, sig)) return true;           // 同一输入：吸收重复请求
      // 2026-12-22 排障：签名变了才取消重来；把差异记进 __SITIAN_FIRSTFRAME_LOG__（只在探针开了该数组时）
      const prev = Array.isArray(job.sig) ? job.sig : [];
      const next = Array.isArray(sig) ? sig : [];
      const diffs = [];
      for (let i = 0; i < Math.max(prev.length, next.length); i++) {
        if (String(prev[i]) !== String(next[i])) diffs.push({ i, from: prev[i], to: next[i] });
      }
      diag({ phase: 'sig', diffs: diffs.slice(0, 16) });
      cancelJob(true);
      scheduleStart();
      return true;
    }
    if (queued) return true;                            // 已排队的重启会用最新签名开工
    startJob(sig);
    return true;
  }

  function cancel() {
    deferred = false;
    if (job) cancelJob(false);
    else if (typeof o.onActive === 'function') o.onActive(false);
    if (queued) {
      queued = false;
      try {
        if (queuedKind === 'task' && typeof o.cancelTask === 'function') o.cancelTask(queuedId);
        else if (queuedKind === 'raf' && typeof o.cancelFrame === 'function') o.cancelFrame(queuedId);
      } catch (_) { /* noop */ }
      queuedId = null; queuedKind = null;
    }
  }
  function active() { return !!job; }

  return { request, cancel, active };
}
