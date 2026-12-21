#!/usr/bin/env node
/**
 * Node 单元测试：首进分帧调度器（src/renderer/src/scenario/interaction/firstFrameProgress.js）
 *
 * 为什么要有这一份：2026-12-20 把 2500 省首进拆成分帧后，test_61 的 fixture 只有 21 省
 * （低于 300 省阈值），没有任何既有用例真的走到新路径。这里钉死调度器的五条形状：
 *   p1 预算内分段、段间让 rAF；`yield 'frame'` 必须先让一帧再续；
 *   p2 同签名重复请求被吸收；签名变了 → 取消旧任务并按新签名重来；
 *   p3 cancel() 清理 rAF / 已排队的重启，并回调 onCancel（让调用方恢复 ctx.save 栈）；
 *   p4 抛错 → onError；shouldStop=false 时重试；shouldStop=true 后不再重试；
 *   p5 源码闸门：ScenarioMap 真接了调度器与 yield 点，国界层真有分段 let 帧。
 *
 * 用法：node scripts/tests/unit/test_first_frame_progress.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const R = path.join(ROOT, 'src', 'renderer', 'src');
const SFC = path.join(R, 'components', 'ScenarioMap.vue');
const PROV = path.join(R, 'scenario', 'layers', 'provinces.js');
const MOD = path.join(R, 'scenario', 'interaction', 'firstFrameProgress.js');

const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function readText(p) { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); }

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-firstframe-'));
  fs.copyFileSync(MOD, path.join(tmp, 'firstFrameProgress.js'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const { createFirstFrameProgress } = await import(pathToFileURL(path.join(tmp, 'firstFrameProgress.js')).href);

  const clock = { t: 0 };
  function makeEnv(extra) {
    const tasks = [];
    const frames = [];
    const log = { iterators: 0, canceled: 0, errors: [], done: 0, cancelStates: [], active: [], after: 0 };
    const env = Object.assign({
      now: () => clock.t,
      requestFrame: (cb) => { const e = { cb, canceled: false }; frames.push(e); return e; },
      cancelFrame: (e) => { if (e) e.canceled = true; },
      requestTask: (cb) => { const e = { cb, canceled: false }; tasks.push(e); return e; },
      cancelTask: (e) => { if (e) e.canceled = true; },
      budgetMs: 10,
      isEligible: () => true,
      signature: () => ['sig'],
      makeIterator: () => { log.iterators++; return (function* () { yield 'noop'; })(); },
      shouldStop: () => false,
      onCancel: (job) => { log.canceled++; log.cancelStates.push(job && job.state); },
      onActive: (v) => { log.active.push(v); },
      onError: (e) => { log.errors.push(String((e && e.message) || e)); },
      onDone: () => { log.done++; },
      onAfter: () => { log.after++; },
    }, extra || {});
    const flush = (queue) => {
      for (let guard = 0; guard < 50 && queue.some((e) => !e.canceled && !e.ran); guard++) {
        for (const e of queue.slice()) {
          if (e.canceled || e.ran) continue;
          e.ran = true;
          e.cb();
        }
      }
    };
    return {
      env, tasks, frames, log,
      flushFrames: () => flush(frames),
      flushTasks: () => flush(tasks),
    };
  }

  check('p1 预算内分段、段间让 rAF；yield frame 先让一帧再续', () => {
    clock.t = 0;
    const t = makeEnv();
    const seen = [];
    let gen = null;
    t.env.makeIterator = () => {
      t.log.iterators++;
      gen = (function* () {
        for (let i = 0; i < 5; i++) { clock.t += 4; seen.push(i); yield 'step'; }
      })();
      return gen;
    };
    const r = createFirstFrameProgress(t.env);
    assert(r.request() === true, '满足条件应接管');
    assert(seen.length === 3, `预算 10 / 每段 4 应跑 3 段，实测 ${seen.length}`);
    assert(t.tasks.filter((e) => !e.canceled && !e.ran).length === 1, '普通续跑应排 1 个宏任务（让出事件循环）');
    t.flushTasks();
    assert(seen.length === 5, `rAF 后应抽完剩余段，实测 ${seen.length}`);
    assert(t.log.done === 1, '结束应回调 onDone');
    assert(r.active() === false, '结束后 active 应为 false');
    assert(t.log.active[0] === true && t.log.active[t.log.active.length - 1] === false,
      `onActive 应先 true 再 false，实测 ${JSON.stringify(t.log.active)}`);

    // 强制让帧：即使预算还剩很多，遇到 'frame' 也必须先停一轮
    const t2 = makeEnv({ budgetMs: 1000 });
    t2.env.now = () => 0;
    const order = [];
    t2.env.makeIterator = () => (function* () {
      order.push('a'); yield 'frame';
      order.push('b'); yield 'step';
    })();
    const r2 = createFirstFrameProgress(t2.env);
    r2.request();
    assert(order.join('') === 'a', `遇到 frame 应停住，实测 ${order.join('')}`);
    t2.flushFrames();
    assert(order.join('') === 'ab', `frame 后应继续执行 b，实测 ${order.join('')}`);
    assert(t2.log.done === 1, '应正常完成');
    return '预算 10ms/4ms×3 段 → rAF → 余 2 段；frame 强制停一次';
  });

  check('p2 同签名重复请求被吸收；签名变 → 取消旧任务并按新签名重来', () => {
    clock.t = 0;
    let sig = ['a'];
    const t = makeEnv({ budgetMs: 1, signature: () => sig });
    t.env.makeIterator = () => {
      t.log.iterators++;
      return (function* () {
        for (let i = 0; i < 20; i++) { clock.t += 5; yield 'step'; }
      })();
    };
    const r = createFirstFrameProgress(t.env);
    r.request();
    const firstIters = t.log.iterators;
    const firstPending = () => t.tasks.filter((e) => !e.canceled && !e.ran).length;
    const firstFrames = firstPending();
    assert(r.request() === true, '同签名重复请求应被接管');
    assert(t.log.iterators === firstIters, '同签名不应重新开始生成器');
    assert(firstPending() === firstFrames, '同签名不应再排续跑任务');
    sig = ['b'];
    assert(r.request() === true, '签名变化时仍应接管而不是同步回退');
    assert(t.log.canceled === 1, '签名变必须取消旧任务');
    assert(t.log.cancelStates[0] && typeof t.log.cancelStates[0] === 'object', 'onCancel 应收到 job.state');
    assert(t.tasks.filter((e) => !e.canceled && !e.ran).length === 1, '重启应排到宏任务（让出事件循环）');
    t.flushTasks();
    assert(t.log.iterators === firstIters + 1, '应按新签名重新开工');
    return '同签名吸收；签名变取消 + 宏任务重启';
  });

  check('p3 cancel() 清理待跑 rAF/排队重启并回调 onCancel', () => {
    clock.t = 0;
    let sig = ['a'];
    const t = makeEnv({ budgetMs: 1, signature: () => sig });
    t.env.makeIterator = () => (function* () {
      for (let i = 0; i < 20; i++) { clock.t += 5; yield 'step'; }
    })();
    const r = createFirstFrameProgress(t.env);
    r.request();
    const before = t.log.canceled;
    r.cancel();
    assert(r.active() === false, 'cancel 后 active=false');
    assert(t.log.canceled === before + 1, 'cancel 应回调 onCancel 一次');
    const seenAfterCancel = t.log.canceled;
    t.flushTasks();
    assert(t.log.canceled === seenAfterCancel, '被取消的 rAF 不能再开工');
    assert(t.log.done === 0, '取消后不应走完成回调');

    // 排队中的重启也必须能被 cancel 清掉
    const t2 = makeEnv({ budgetMs: 1, signature: () => sig });
    t2.env.makeIterator = () => {
      t2.log.iterators++;
      return (function* () { for (let i = 0; i < 20; i++) { clock.t += 5; yield 'step'; } })();
    };
    const r2 = createFirstFrameProgress(t2.env);
    r2.request();
    sig = ['changed'];
    r2.request();                       // 触发 cancel + scheduleStart(宏任务)
    assert(t2.tasks.some((e) => !e.canceled && !e.ran), '应先有一个排队重启');
    r2.cancel();
    t2.flushTasks();
    assert(t2.log.iterators === 1, `cancel 后排队重启不应开工，实测 iterators=${t2.log.iterators}`);
    return '取消 rAF 与排队重启都生效';
  });

  check('p4 抛错回调 onError；shouldStop 前重试，shouldStop 后停手', () => {
    clock.t = 0;
    let stopped = false;
    const t = makeEnv({ budgetMs: 100 });
    t.env.shouldStop = () => stopped;
    t.env.makeIterator = () => {
      t.log.iterators++;
      return (function* () { throw new Error('boom'); })();
    };
    t.env.onError = (e) => {
      t.log.errors.push(String((e && e.message) || e));
      if (t.log.errors.length >= 2) stopped = true;
    };
    const r = createFirstFrameProgress(t.env);
    r.request();
    assert(t.log.errors.length === 1, '首次抛错应回调 onError');
    assert(t.tasks.filter((e) => !e.canceled && !e.ran).length === 1, '未停手时应排队重试');
    t.flushTasks();
    assert(t.log.iterators === 2, '应真的重试一次');
    assert(t.log.errors.length === 2, '第二次抛错再回调 onError');
    assert(t.tasks.filter((e) => !e.canceled && !e.ran).length === 0, 'shouldStop=true 后不许再重试');
    assert(t.log.done === 0, '抛错不应走 onDone');
    return '2 次尝试后停手（与同步 3 帧护栏同口径，计数由调用方维护）';
  });

  check('p5 源码闸门：组件真接调度器 + 首进有 yield 点 + 国界层真分段', () => {
    const sfc = readText(SFC);
    const prov = readText(PROV);
    assert(sfc.includes('function* renderFrameSteps('), 'ScenarioMap 缺少进程内渲染生成器 renderFrameSteps');
    assert(sfc.includes('yield \'frame\''), 'renderFrameSteps 缺少强制让帧 yield frame');
    assert(sfc.includes('captureStrokeBase()'), '缺少静态层后快照基帧的 captureStrokeBase()');
    assert(sfc.includes('createFirstFrameProgress({'), 'ScenarioMap 没有接首进分帧调度器');
    assert(sfc.includes('window.__SITIAN_FIRSTFRAME__ !== false'), '缺少分帧调试开关 __SITIAN_FIRSTFRAME__');
    assert(sfc.includes('__SITIAN_FIRSTFRAME_MIN__') && sfc.includes(': 300'), '缺少大场景触发阈值（默认 300 省）或测试覆盖口');
    assert(sfc.includes('data-testid="scenario-firstframe-loading"'), '缺少分帧绘制中的可见状态（data-testid=scenario-firstframe-loading）');
    assert(sfc.includes('const baseMapResolving = ref(true); const firstFrameBusy = ref(false);'), '缺少 firstFrameBusy 状态');
    assert(sfc.includes('baseMapResolving.value = firstFrameRunner.active()'), 'baseMapResolving 在分帧期间应保持 true、同步路径才置 false');
    assert(sfc.includes('class="scenario-firstframe-status"'), '缺分帧状态样式类');
    assert(prov.includes('export function* preparePolityBordersSteps('), '国界层缺少可分帧的 prepare 生成器');
    assert(prov.includes('export function* drawPolityBordersPrepared('), '国界层缺少可分帧的描边生成器');
    assert(prov.includes("yield 'frame'"), '国界层描边没有强制让帧');
    return '组件接线 + yield 点 + 国界分段形状齐';
  });

  check('p6 步进中的同步重入（标签 protoPump→__SITIAN_RENDER__）不取消/不重入，结束后补一笔', () => {
    clock.t = 0;
    const t = makeEnv({ budgetMs: 100 });
    let r = null;
    t.env.makeIterator = () => {
      t.log.iterators++;
      return (function* () {
        r.request();               // 模拟 drawPolity 内部同步调 __SITIAN_RENDER__
        yield 'step';
        clock.t += 1;
      })();
    };
    r = createFirstFrameProgress(t.env);
    r.request();
    assert(t.log.canceled === 0, '步进中的同步 render 不许取消当前任务');
    assert(t.log.iterators === 1, '步进中的同步 render 不许重入开工');
    assert(t.log.done === 1, '当前任务应正常完成');
    assert(t.log.after === 1, `结束后应补一笔重绘（onAfter），实测 ${t.log.after}`);
    assert(t.log.active[0] === true && t.log.active[t.log.active.length - 1] === false, 'active 形状应为 true→false');

    // 重入时如果签名已变：当前段跑完后取消重来
    clock.t = 0;
    let sig = ['a'];
    const t2 = makeEnv({ budgetMs: 100, signature: () => sig });
    let r2 = null;
    t2.env.makeIterator = () => {
      t2.log.iterators++;
      if (t2.log.iterators === 1) {
        return (function* () {
          sig = ['b'];
          r2.request();
          yield 'frame';
          yield 'step';
        })();
      }
      return (function* () { yield 'step'; })();
    };
    r2 = createFirstFrameProgress(t2.env);
    r2.request();
    assert(t2.log.canceled === 1, '重入时签名变了 → 当前段结束后取消旧任务');
    assert(t2.tasks.some((e) => !e.canceled && !e.ran), '应排队按新签名重来');
    t2.flushTasks();
    assert(t2.log.iterators === 2, '应按新签名重新开工');
    return '重入被吸收/延后处理；签名变则段末重启';
  });

  let bad = 0;
  for (const r of results) {
    if (!r.ok) bad++;
    console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  }
  console.log(`=== 首进分帧调度器 ${results.length - bad}/${results.length} 通过 ===`);
  if (bad) process.exitCode = 1;
}

main().catch((e) => { console.error((e && e.stack) || e); process.exit(1); });
