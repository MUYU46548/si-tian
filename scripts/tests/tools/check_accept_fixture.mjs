#!/usr/bin/env node
/**
 * check_accept_fixture.mjs — 验收夹具闸（2026-12-30）
 *
 * 规矩（日志 log_20261230132745_owjirq 第 1 项）：验收夹具必须**由当前生成器**产出、
 * `preSmoothed` 全量通过；`scene-alpha20` 这类旧夹具禁止再当验收证据。
 *
 * 用法：
 *   node scripts/tests/tools/check_accept_fixture.mjs
 *   node scripts/tests/tools/check_accept_fixture.mjs --fixture build/accept-scene/scene-cells.sitian
 *
 * 判据（纯逻辑在 scripts/lib/acceptFixture.mjs，A1..A5）：
 *   A1 每个省环 preSmoothed === true
 *   A2 省数/环数与 baseline 一致
 *   A3 内容指纹 = baseline.contentSha256（改了生成器没重生成 → 红）
 *   A4 baseline.genParams = 当前 genDefaults（默认值变了没重生成 → 红）
 *   A5 夹具路径/项目名含 scene-alpha20 → 红
 * 退出码：0 = 过；1 = 不过（逐条打印 A 编号）；2 = 参数/文件缺失。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditAcceptScene } from '../../lib/acceptFixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
const arg = (n, d) => {
  const i = argv.indexOf('--' + n);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d;
};
const FIXTURE = path.resolve(ROOT, arg('fixture', 'build/accept-scene/scene-cells.sitian'));
const GEN_DEFAULTS = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'provinceGen', 'genDefaults.js');

async function loadGenDefaults() {
  const src = fs.readFileSync(GEN_DEFAULTS, 'utf8');
  const url = 'data:text/javascript;base64,' + Buffer.from(src, 'utf8').toString('base64');
  const mod = await import(url);
  return mod.CELLS_GEN_DEFAULTS;
}

async function main() {
  if (!fs.existsSync(FIXTURE)) {
    console.error(`❌ 夹具不存在：${FIXTURE}`);
    console.error('  先跑：node scripts/tests/tools/make_cells_accept_scene.mjs');
    return 2;
  }
  const basePath = path.join(path.dirname(FIXTURE), path.basename(FIXTURE).replace(/\.sitian$/i, '') + '-baseline.json');
  let baseline = null;
  if (fs.existsSync(basePath)) {
    baseline = JSON.parse(fs.readFileSync(basePath, 'utf8'));
  } else {
    console.log(`⚠ 没有 baseline：${basePath}（A2/A3/A4 跳过，只查 preSmoothed/旧夹具名）`);
  }
  const defaults = await loadGenDefaults();
  const scene = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const res = auditAcceptScene(scene, {
    path: FIXTURE,
    baseline,
    currentGenParams: {
      borderSmooth: defaults.borderSmooth,
      seaBorderStraight: defaults.seaBorderStraight,
      seaZoneArea: defaults.seaZoneArea,
    },
  });
  const s = res.stats;
  console.log(`夹具 ${path.relative(ROOT, FIXTURE)}`);
  console.log(`  省 ${s.provinces} / 环 ${s.rings} / preSmoothed ${s.preSmoothed} / 内容指纹 ${res.sha256.slice(0, 16)}…`);
  if (res.ok) {
    console.log('✅ A1–A5 全过：preSmoothed 全量、与 baseline 一致、旧夹具未被拿来当证据');
    return 0;
  }
  console.log('❌ 验收夹具闸没过：');
  for (const f of res.fails) console.log(`  [${f.code}] ${f.msg}`);
  return 1;
}

main().then((code) => process.exit(code)).catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(2); });
