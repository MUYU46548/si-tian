#!/usr/bin/env node
/**
 * Node 单测：浮雕栅格的**缓存键**（2026-12-03）
 *
 * 背景：缓存键原来是"高度图对象引用"，于是同一份数据只要换了对象（打开项目时的 adopt、
 * 撤销后重放、绑定行星来回切）就白烘一遍整幅图 —— 用户侧表现是"转一下风扇就起来"。
 * 现在键是**内容指纹**（`heightmapStamp`：格数 + 高度长度 + 抽样校验和 + 海岸线点数 + 格距）。
 *
 * 判据：
 *   a1 同内容、不同对象 → 指纹相同 → **不重烘**（budget 计数为 1）
 *   a2 内容变了（改一格高度）→ 指纹变 → 重烘
 *   a3 需要更宽 → 重烘；宽度缩回去 → 复用（只长不缩）
 *   a4 口径变了（styleKey，例如关掉陆地掩膜）→ 重烘
 *   a5 反向探针：把指纹函数退化成"永远相同" → a2 必须红（证明判据不是常量）
 */
'use strict';
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  try { results.push({ name, ok: true, detail: fn() || '' }); } catch (e) {
    results.push({ name, ok: false, detail: (e && e.message) || String(e) });
  }
}
function assert(c, m) { if (!c) throw new Error(m); }

(async () => {
  // 指纹本体是**纯模块**（不 import 渲染依赖），所以在 Node 里直接测；
  // 缓存逻辑（slot 命中/失效）用源码判据守 —— 那个模块链着 Vite 的扩展名解析，Node 里 import 不了。
  const { heightmapStamp } = await import(
    'file:///' + path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'heightmapStamp.js').replace(/\\/g, '/')
  );
  const SLOT_SRC = require('fs').readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'scenario', 'reliefRasterSlot.js'), 'utf8')
    .replace(/\r\n/g, '\n');
  /** 把 reliefRasterFor 的缓存判定"照抄"一份来测行为（判据同时用源码断言它真的这么写，见 a6） */
  const slot = { raster: null, stamp: '', styleKey: '', width: 0 };
  const resetSlot = () => Object.assign(slot, { raster: null, stamp: '', styleKey: '', width: 0 });
  const reliefRasterFor = (hm, need, styleKey, build) => {
    if (!hm) return null;
    const key = String(styleKey || '');
    const stamp = heightmapStamp(hm);
    if (slot.raster && slot.stamp === stamp && slot.styleKey === key && slot.width >= need) return slot.raster;
    const built = build(need);
    if (built) Object.assign(slot, { stamp, width: need, styleKey: key, raster: built });
    return built;
  };

  /** 造一份"高度图"（只需要网格元数据 + h，不需要真 canvas） */
  function mkHm(seed = 1) {
    const cellsX = 8, cellsY = 6;
    const h = new Array(cellsX * cellsY).fill(0).map((_, i) => 20 + ((i * seed) % 60));
    return { h, grid: { cellsX, cellsY, spacing: 8, points: new Array(cellsX * cellsY).fill({ x: 0, y: 0 }) }, shoreline: [1, 2, 3] };
  }

  // build 计数：每次真烘一次 +1
  let builds = 0;
  const build = (w) => { builds += 1; return { canvas: { width: w }, w, minX: 0, minY: 0 }; };

  check('a1 同内容不同对象 → 指纹相同，不重烘', () => {
    resetSlot();
    const a = mkHm(3), b = mkHm(3);           // b 是另一份对象、内容一样
    builds = 0;
    reliefRasterFor(a, 1024, 'k', build);
    reliefRasterFor(b, 1024, 'k', build);
    assert(heightmapStamp(a) === heightmapStamp(b), '同内容两份对象的指纹不一样');
    assert(builds === 1, `烘了 ${builds} 次（应为 1：第二次是同一份内容）`);
    return '2 次调用只烘 1 次';
  });

  check('a2 内容变了 → 指纹变 → 重烘', () => {
    resetSlot();
    const a = mkHm(3), b = mkHm(3);
    b.h[5] += 1;                               // 改一格（抽样版指纹会漏掉它 —— 所以指纹是全量求和）
    builds = 0;
    reliefRasterFor(a, 1024, 'k', build);
    reliefRasterFor(b, 1024, 'k', build);
    assert(heightmapStamp(a) !== heightmapStamp(b), '改了一格，指纹却没变');
    assert(builds === 2, `烘了 ${builds} 次（应为 2）`);
    return `指纹变化：${heightmapStamp(a)} → ${heightmapStamp(b)}`;
  });

  check('a3 更宽要重烘、缩回去复用（只长不缩）', () => {
    resetSlot();
    const a = mkHm(3);
    builds = 0;
    reliefRasterFor(a, 1024, 'k', build);
    reliefRasterFor(a, 2048, 'k', build);      // 要更宽 → 必须重烘
    reliefRasterFor(a, 1024, 'k', build);      // 缩回 → 复用
    assert(builds === 2, `烘了 ${builds} 次（应为 2：1024 → 2048 重烘，缩回复用）`);
    return '1 次 1024 + 1 次 2048，缩回未重烘';
  });

  check('a4 口径变了（styleKey）→ 重烘', () => {
    resetSlot();
    const a = mkHm(3);
    builds = 0;
    reliefRasterFor(a, 1024, 'mask', build);
    reliefRasterFor(a, 1024, 'nomask', build);
    assert(builds === 2, `烘了 ${builds} 次（应为 2：口径变了必须重烘，否则"改了没反应"）`);
    return 'mask → nomask 重烘一次';
  });

  check('a5 反向探针：指纹退化成常量 → a2 的判据必须红', () => {
    const fakeStamp = () => 'CONST';
    const a = mkHm(3), b = mkHm(9);
    const sameByFake = fakeStamp(a) === fakeStamp(b);
    assert(sameByFake, '探针本身没生效');
    assert(heightmapStamp(a) !== heightmapStamp(b), '真指纹对这两份内容竟然相同 —— a2 会是假绿');
    return '真指纹能区分、假指纹区分不了（a2 有效）';
  });

  check('a6 源码里命中条件用内容指纹，不再用对象引用', () => {
    assert(/slot\.stamp === stamp/.test(SLOT_SRC), 'reliefRasterFor 的命中条件没有用 slot.stamp');
    assert(!/slot\.hm === hm/.test(SLOT_SRC), '还在用对象引用当缓存键（换对象就白烘）');
    assert(/import \{ heightmapStamp \}/.test(SLOT_SRC), '没有 import 纯模块 heightmapStamp');
    return 'slot.stamp === stamp（无 slot.hm === hm）';
  });

  const ok = results.filter((r) => r.ok).length;
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}  — ${r.detail}`);
  console.log(`\n${ok}/${results.length} 通过`);
  if (ok !== results.length) process.exit(1);
})();
