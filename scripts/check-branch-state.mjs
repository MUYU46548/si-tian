#!/usr/bin/env node
/**
 * check-branch-state.mjs — 分支真身闸（2026-12-07）
 *
 * 用法：
 *   node scripts/check-branch-state.mjs                     # 看现状：哪条是真身、有没有第二条
 *   node scripts/check-branch-state.mjs --publish           # 发布前闸：要出门的必须是“跑过的那一份”
 *   node scripts/check-branch-state.mjs --record-verified --suite "unit:11/11 + drill_relief" --pixel v20261207c
 *                                                          # 记发布凭据（sha = 当前 HEAD）
 *   node scripts/check-branch-state.mjs --record-verified --suite "..." --pixel v20261207c --perf v20261229a
 *                                                          # 改了性能热路径时必须带 --perf（性能基线 tag）
 *   node scripts/check-branch-state.mjs --record-verified --suite "..." --pixel v20261207c --visual rd5758855
 *                                                          # 改了地图观感时必须带 --visual（视觉回归基线 tag）
 *
 * 退出码：0 = 通过；1 = 有阻塞项（会打印每一条的编号与原文）。
 *
 * 为什么要有命令行 + git hook（`.githooks/pre-push`）：`main` 被 `git branch -f` 硬指过 11 次，
 * “main 已同步”在当时只对本地成立。规矩写在文档里不会失败，**闸门会失败**。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assessBranchTruth } from './lib/branchTruth.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERIFIED = path.join(ROOT, 'build', 'release', 'verified.json');

// 性能热路径（改了就得跑性能闸：probe_scale_frames.py --assert ...）。依据 1217/1218/1222 的性能定位。
const HOT_PATH_RE = /^src\/renderer\/src\/(?:components\/(?:ScenarioMap|ScenarioTimeline|ScenarioPicker)\.vue|scenario\/|store\/geodataModules\/(?:scenarioEditing|mapDataEditing)\.js|store\/projectStore\.js|utils\/scenarioThumb\.js|composables\/useCanvasRenderer\.js)/;
// 地图观感文件（改了就得跑视觉回归闸：visual_regression_gate.py --check rd5758855）。2026-12-30 事故后续。
const MAP_LOOK_RE = /^src\/renderer\/src\/(?:scenario\/|components\/(?:ScenarioMap|PlanetMap|AreaMap)\.vue|utils\/(?:polityLabels|scenarioLabels|labelOrient|provinceShape|vertexSharing|borderChainToCoast|canvasIcon|heightmapRaster|landmassRelief)\.js|utils\/provinceGen\/|composables\/useScenarioExport\.js)/;

const argv = process.argv.slice(2);
const has = (f) => argv.includes('--' + f);
const val = (f, d = '') => {
  const i = argv.indexOf('--' + f);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d;
};

function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch (e) {
    return '';
  }
}

function readVerified() {
  try {
    return JSON.parse(fs.readFileSync(VERIFIED, 'utf8'));
  } catch {
    return null;
  }
}

function collect() {
  const headSha = git(['rev-parse', 'HEAD']);
  const branchName = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  const names = git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'])
    .split('\n').map((s) => s.trim()).filter(Boolean);
  const branches = names.map((name) => {
    const sha = git(['rev-parse', name]);
    let isAncestor = false;
    if (sha && headSha) {
      try {
        execFileSync('git', ['merge-base', '--is-ancestor', sha, headSha], { cwd: ROOT, stdio: 'ignore' });
        isAncestor = true;
      } catch { isAncestor = false; }
    }
    return { name, sha, isHead: sha === headSha, isAncestorOfHead: isAncestor };
  });
  const originMainSha = git(['rev-parse', 'origin/main']);
  let descends = false;
  if (originMainSha && headSha) {
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', originMainSha, headSha], { cwd: ROOT, stdio: 'ignore' });
      descends = true;
    } catch { descends = false; }
  }
  const dirty = git(['status', '--porcelain', '--untracked-files=no']) !== '';
  const changed = git(['diff', '--name-only', 'origin/main..HEAD']).split('\n').map((s) => s.trim()).filter(Boolean);
  const hotChanged = changed.filter((f) => HOT_PATH_RE.test(f));
  const visualChanged = changed.filter((f) => MAP_LOOK_RE.test(f));
  return {
    head: { sha: headSha, branch: branchName === 'HEAD' ? null : branchName },
    branches,
    originMain: { sha: originMainSha, exists: !!originMainSha },
    headDescendsFromOriginMain: descends,
    dirty,
    hotChanged,
    visualChanged,
    publish: has('publish'),
    verified: readVerified(),
  };
}

if (has('record-verified')) {
  const sha = git(['rev-parse', 'HEAD']);
  const rec = {
    sha,
    suite: val('suite', '(未填)'),
    pixelTag: val('pixel', '(未填)'),
    privacy: Number(val('privacy', '0')),
    perfTag: val('perf', ''),
    visualTag: val('visual', ''),
    at: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(VERIFIED), { recursive: true });
  fs.writeFileSync(VERIFIED, JSON.stringify(rec, null, 2) + '\n', 'utf8');
  console.log(`已记发布凭据 → ${path.relative(ROOT, VERIFIED)}`);
  console.log(JSON.stringify(rec, null, 2));
  process.exit(0);
}

const state = collect();
const res = assessBranchTruth(state);

console.log('=== 分支真身闸 ===');
console.log(`HEAD  ${state.head.sha.slice(0, 7)}  (${state.head.branch || 'detached'})`);
console.log(`origin/main  ${state.originMain.sha.slice(0, 7) || '(无)'}`);
console.log('\n本地分支：');
for (const it of res.inventory) {
  console.log(`  ${it.name.padEnd(34)} ${it.sha.slice(0, 7)}  ${it.role}`);
}
for (const w of res.warnings) console.log(`  ⚠️ ${w}`);

if (res.ok) {
  console.log('\n✅ 只有一条真身（HEAD），没有第二条');
} else {
  console.log('\n❌ 阻塞项：');
  for (const f of res.fails) console.log(`  [${f.code}] ${f.msg}`);
}
process.exit(res.ok ? 0 : 1);
