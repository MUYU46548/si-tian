'use strict';
// 2026-12-17：基帧贴图在“画布变矮”（工具栏/面板长高）时的裁剪复用口径。
//   背景：选省份会弹出工具行，画布 526→486；旧基帧比新画布大，应裁剪直接用，
//   不许因为 b.w/b.h 与当前画布不等就整帧重画 + 重建基帧（实测 121ms 长任务）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const SRC = path.resolve(__dirname, '..', '..', '..', 'src', 'renderer', 'src', 'scenario', 'p0Drag.js');

(async () => {
  const src = fs.readFileSync(SRC, 'utf8');
  const { paintShiftedStrokeBase } = await import('data:text/javascript;base64,'
    + Buffer.from(src, 'utf8').toString('base64'));

  function fakeCtx() {
    const calls = [];
    return {
      calls,
      setTransform(...a) { calls.push(['setTransform', ...a]); },
      fillRect(...a) { calls.push(['fillRect', ...a]); },
      drawImage(...a) { calls.push(['drawImage', ...a]); },
    };
  }
  const canvas = { width: 1080, height: 526 };
  const base = { canvas, w: 1080, h: 526, camX: 0, camY: 0, camScale: 1, dpr: 1 };

  const c1 = fakeCtx();
  assert.strictEqual(paintShiftedStrokeBase(c1, base, 0, 0, 1, 1, 1080, 486, '#000'), true,
    '画布变矮应裁剪复用旧基帧');
  const d1 = c1.calls.filter((x) => x[0] === 'drawImage').pop();
  assert.deepStrictEqual(d1, ['drawImage', canvas, 0, 0, 1080, 486, 0, 0, 1080, 486],
    '无位移时应按新画布尺寸裁剪源（9 参 drawImage）');

  const c2 = fakeCtx();
  assert.strictEqual(paintShiftedStrokeBase(c2, base, 20, 10, 1, 1, 1080, 486, '#000'), true,
    '带位移 + 画布变矮也应复用');
  const d2 = c2.calls.filter((x) => x[0] === 'drawImage').pop();
  assert.deepStrictEqual(d2, ['drawImage', canvas, 20, 10], '有位移时仍按 (dx,dy) 贴全图，由画布裁剪');

  const c3 = fakeCtx();
  assert.strictEqual(paintShiftedStrokeBase(c3, base, 0, 0, 1, 1, 1080, 600, '#000'), false,
    '画布变高、旧基帧覆盖不到新视口 → 必须重建');

  const c4 = fakeCtx();
  assert.strictEqual(paintShiftedStrokeBase(c4, base, 0, 0, 1.5, 1, 1080, 486, '#000'), false,
    '停稳时缩放变了不能用旧基帧（运动期 allowScale=true 才允许）');
  assert.strictEqual(paintShiftedStrokeBase(c4, base, 0, 0, 1.5, 1, 1080, 486, '#000', true), true,
    '运动期缩放 + 画布变矮应允许按比例贴旧基帧');

  const c5 = fakeCtx();
  assert.strictEqual(paintShiftedStrokeBase(c5, { ...base, dpr: 2 }, 0, 0, 1, 1, 1080, 486, '#000'), false,
    'DPR 变了（像素密度不同）不许裁剪复用');

  // 2026-12-26（8000 省规模）：大图不建基帧，避免 15~25s 的离屏重画 + 首贴。
  const frameSrc = fs.readFileSync(
    path.resolve(__dirname, '..', '..', '..', 'src', 'renderer', 'src', 'scenario', 'strokeBaseFrame.js'), 'utf8');
  const F = await import('data:text/javascript;base64,' + Buffer.from(frameSrc, 'utf8').toString('base64'));
  assert.strictEqual(F.strokeBaseTooLarge(new Array(7001)), true, '超过 7000 terrain 应停用基帧');
  assert.strictEqual(F.strokeBaseTooLarge(new Array(7000)), false, '7000 terrain 仍走基帧（保护 5000 省档）');
  assert.strictEqual(F.strokeBaseTooLarge(undefined), false, '无地形数据不应误判');
  assert.strictEqual(F.ensureStrokeBaseFrame({ terrain: new Array(7001) }), false,
    '大图 ensureStrokeBaseFrame 必须直接返回 false，不再建/贴基帧');

  console.log('=== strokeBase 裁剪贴图 10/10 通过 ===');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
