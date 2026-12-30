#!/usr/bin/env node
/**
 * Node 单元测试：验收夹具闸（scripts/lib/acceptFixture.mjs，2026-12-30）
 *
 * 背景：上一轮拿 12/09 旧夹具 `scene-alpha20.sitian` 当验收证据（preSmoothed 0/2716），
 * 截图里早就烂了却当成“改后没问题”。这条用例守两件事：
 *   ① 判据本身能失败（A1 preSmoothed 缺失 / A2 规模漂 / A3 指纹漂 / A4 生成参数漂 /
 *      A5 旧夹具名），同时干净夹具必须绿（防永远红）；
 *   ② 生成器不再自己写死平滑/简化（必须取 genDefaults 单源），验收脚本不许再引用 scene-alpha20。
 *
 * 用法：node scripts/tests/unit/test_accept_fixture_gate.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}

function cleanScene() {
  return {
    meta: { name: '验收夹具', updated: '2026-12-30T12:00:00.000Z' },
    scenarios: {
      baseMaps: {
        sample_land: {
          terrain: [
            { id: 'p0', kind: 'land', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], preSmoothed: true },
            { id: 'p1', kind: 'land', points: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }], preSmoothed: true,
              extraRings: [{ points: [{ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 0, y: 0.1 }], preSmoothed: true }] },
          ],
        },
      },
    },
  };
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-accept-fixture-'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', 'acceptFixture.mjs'), path.join(dir, 'acceptFixture.mjs'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
  const mod = await import(pathToFileURL(path.join(dir, 'acceptFixture.mjs')).href);
  const { auditAcceptScene, sceneRingStats, canonicalSceneSha256, FORBIDDEN_FIXTURE_RE } = mod;

  const scene0 = cleanScene();
  const base0 = {
    provinces: { total: 2, rings: 3 },
    contentSha256: canonicalSceneSha256(scene0),
    genParams: { borderSmooth: 2, borderNoise: 0.16 },
  };
  const gen0 = { borderSmooth: 2, borderNoise: 0.16 };

  check('t1 干净夹具（全部 preSmoothed、与 baseline/生成参数一致）→ 绿', () => {
    const r = auditAcceptScene(scene0, { path: 'build/accept-scene/scene-cells.sitian', baseline: base0, currentGenParams: gen0 });
    assert(r.ok, `应通过，实际红：${JSON.stringify(r.fails)}`);
    assert.strictEqual(r.stats.provinces, 2);
    assert.strictEqual(r.stats.rings, 3, 'extraRings 也要算环');
    assert.strictEqual(r.stats.preSmoothed, 3);
    return '3/3 环 preSmoothed，A1–A5 全过';
  });

  check('t2 有一个环缺 preSmoothed → 红 A1（旧夹具 0/2716 的缩小版）', () => {
    const s = cleanScene();
    delete s.scenarios.baseMaps.sample_land.terrain[1].preSmoothed;
    const r = auditAcceptScene(s);
    assert(!r.ok && r.fails.some((f) => f.code === 'A1'), `缺 A1：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t2b 负向探针：extraRing 缺 preSmoothed 也必须红 A1', () => {
    const s = cleanScene();
    delete s.scenarios.baseMaps.sample_land.terrain[1].extraRings[0].preSmoothed;
    const r = auditAcceptScene(s);
    assert(!r.ok && r.fails.some((f) => f.code === 'A1'), `缺 A1：${JSON.stringify(r.fails)}`);
    assert(r.stats.missing.some((m) => String(m).includes('#extra0')), `missing 没点名 extraRing：${r.stats.missing}`);
    return '红得正确（连 extraRings 也查）';
  });

  check('t3 路径/项目名含 scene-alpha20 → 红 A5（旧夹具禁止再当验收证据）', () => {
    let r = auditAcceptScene(scene0, { path: 'build/province-gen/scene-alpha20.sitian' });
    assert(!r.ok && r.fails.some((f) => f.code === 'A5'), `路径应红 A5：${JSON.stringify(r.fails)}`);
    const s = cleanScene();
    s.meta.name = 'scene-alpha20';
    r = auditAcceptScene(s);
    assert(!r.ok && r.fails.some((f) => f.code === 'A5'), `项目名应红 A5：${JSON.stringify(r.fails)}`);
    assert(FORBIDDEN_FIXTURE_RE.test('scene-alpha20.sitian'), '禁止正则本身失效');
    return '红得正确';
  });

  check('t4 内容指纹 ≠ baseline → 红 A3（改了生成器没重生成）', () => {
    const r = auditAcceptScene(scene0, { baseline: { ...base0, contentSha256: 'deadbeef' } });
    assert(!r.ok && r.fails.some((f) => f.code === 'A3'), `缺 A3：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t5 生成参数 ≠ 当前 genDefaults → 红 A4', () => {
    const r = auditAcceptScene(scene0, { baseline: base0, currentGenParams: { borderSmooth: 5, borderNoise: 0.16 } });
    assert(!r.ok && r.fails.some((f) => f.code === 'A4'), `缺 A4：${JSON.stringify(r.fails)}`);
    return '红得正确（smooth 5 ≠ 2）';
  });

  check('t6 省/环数与 baseline 不一致 → 红 A2', () => {
    const r = auditAcceptScene(scene0, { baseline: { ...base0, provinces: { total: 2715, rings: 2716 } } });
    assert(!r.ok && r.fails.some((f) => f.code === 'A2'), `缺 A2：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t7 内容指纹忽略时间戳、但不忽略几何（负向探针）', () => {
    const a = cleanScene();
    const b = cleanScene();
    b.meta.updated = '2027-01-01T00:00:00.000Z';
    assert.strictEqual(canonicalSceneSha256(a), canonicalSceneSha256(b), '时间戳不同不该改内容指纹');
    const c = cleanScene();
    c.scenarios.baseMaps.sample_land.terrain[0].points[1].x = 1.5;
    assert.notStrictEqual(canonicalSceneSha256(a), canonicalSceneSha256(c), '改了几何指纹必须变');
    return '时间戳归一 / 几何敏感';
  });

  check('t8 生成器必须取 genDefaults 单源，不许再写死 smooth=5 / 验收脚本不许引用 scene-alpha20', () => {
    const gen = fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'tools', 'make_cells_accept_scene.mjs'), 'utf8').replace(/\r\n/g, '\n');
    assert(/CELLS_GEN_DEFAULTS\.borderSmooth/.test(gen), '生成器没读 genDefaults.borderSmooth');
    assert(/CELLS_GEN_DEFAULTS\.borderNoise/.test(gen), '生成器没读 genDefaults.borderNoise');
    assert(!/arg\('smooth',\s*5\)/.test(gen), '生成器又把 smooth=5 写死回来了');
    assert(/noiseAmp:\s*NOISE_AMP/.test(gen), '生成器没把 noiseAmp 传给省界构建');
    const bad = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(js|mjs|py)$/.test(e.name)) {
          const src = fs.readFileSync(p, 'utf8');
          // 校验器/本用例自己必须提到旧夹具名（用来拒绝它），其余验收脚本不许引用
          const isGuard = /scripts[\\/]lib[\\/]acceptFixture\.mjs$/.test(p)
            || /check_accept_fixture\.mjs$/.test(p)
            || /test_accept_fixture_gate\.js$/.test(p);
          if (!isGuard && /scene-alpha20/i.test(src)) bad.push(path.relative(ROOT, p));
        }
      }
    };
    walk(path.join(ROOT, 'scripts', 'tests'));
    assert(bad.length === 0, `验收脚本仍引用旧夹具 scene-alpha20：${bad.join(', ')}`);
    return '生成器单源 + 旧夹具引用 0';
  });

  // ---------- 汇总 ----------
  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '  ✓' : '  ✗'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) {
    console.error('\n失败：');
    for (const f of failed) console.error(`  · ${f.name}: ${f.detail}`);
    process.exit(1);
  }
}

main().catch((e) => { console.error('用例异常：', e); process.exit(1); });
