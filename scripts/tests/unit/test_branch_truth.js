#!/usr/bin/env node
/**
 * Node 单元测试：分支真身判定（scripts/lib/branchTruth.mjs）
 *
 * 背景（2026-12-07，用户原话）：“我需要再次确认，能不能保证以后不再出现乱改分支分不清情况的现象？
 * 而且发布出去的也是正确的，而不是几个月前的垃圾？”
 * 真事：`main` 被 `git branch -f` 硬指过 11 次，“main 已同步”只对本地成立；没人能说出哪条是真身。
 *
 * 这个测试守的是**判据本身**：给一堆“乱”的状态，闸门必须红；给干净状态，必须绿。
 * 负向探针是重点——只测绿灯等于没测（记忆 I10：规矩写在报告里 ≠ 写在闸门里）。
 *
 * 用法：node scripts/tests/unit/test_branch_truth.js
 */
'use strict';

const assert = require('assert');

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}

// 造一个干净状态：HEAD 在 feat 上，main 是祖先，origin/main 更早
function clean() {
  return {
    head: { sha: 'aaaaaaa1111', branch: 'feat/cells-20261128' },
    branches: [
      { name: 'feat/cells-20261128', sha: 'aaaaaaa1111', isHead: true, isAncestorOfHead: true },
      { name: 'main', sha: 'bbbbbbb2222', isHead: false, isAncestorOfHead: true },
    ],
    originMain: { sha: 'bbbbbbb2222', exists: true },
    headDescendsFromOriginMain: true,
    dirty: false,
    publish: false,
    verified: null,
  };
}

async function main() {
  // 模块是 ESM（.mjs），本文件是 CJS → 拷到临时目录、写 package.json{type:module} 再 import。
  // （不要用 data: URL：那段源码里有中文注释，实测会 ERR_INVALID_URL。）
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-branch-truth-'));
  fs.copyFileSync(path.join(__dirname, '..', '..', '..', 'scripts', 'lib', 'branchTruth.mjs'),
    path.join(dir, 'branchTruth.mjs'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
  const mod = await import(pathToFileURL(path.join(dir, 'branchTruth.mjs')).href);
  const { assessBranchTruth, BRANCH_WHITELIST } = mod;

  // ---------- 单一线：绿 ----------
  check('t1 干净状态：HEAD 是线末端、main 是祖先 → 绿', () => {
    const r = assessBranchTruth(clean());
    assert(r.ok, `应通过，实际红：${JSON.stringify(r.fails)}`);
    assert(r.inventory.find((b) => b.name === 'main').role.includes('main'), 'main 的角色标错');
    return '通过，2 个分支全在一条线上';
  });

  check('t2 detached HEAD 只提醒，不算错', () => {
    const s = clean();
    s.head.branch = null;
    const r = assessBranchTruth(s);
    assert(r.ok, 'detached 不该判红');
    assert(r.warnings.some((w) => w.includes('detached')), '缺少 detached 提醒');
    return '绿 + 1 条提醒';
  });

  // ---------- 第二条真身：红（这是“分不清”的定义） ----------
  check('t3 出现第二个真身（既非 HEAD 也非祖先）→ 红 F2', () => {
    const s = clean();
    s.branches.push({ name: 'main-old', sha: 'ccccccc3333', isHead: false, isAncestorOfHead: false });
    const r = assessBranchTruth(s);
    assert(!r.ok, '第二条真身必须判红');
    const f = r.fails.find((x) => x.code === 'F2');
    assert(f && f.msg.includes('main-old'), `F2 没点名那条分支：${JSON.stringify(r.fails)}`);
    return '红得正确，并点名 main-old';
  });

  check('t4 main 指向另一条线 → 红 F3（main 只许 = HEAD 或祖先）', () => {
    const s = clean();
    s.branches = s.branches.map((b) => (b.name === 'main'
      ? { ...b, sha: 'ddddddd4444', isAncestorOfHead: false } : b));
    const r = assessBranchTruth(s);
    assert(!r.ok, 'main 指别处必须判红');
    assert(r.fails.some((x) => x.code === 'F3'), `缺 F3：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t5 HEAD 不在 origin/main 后代里（本地另起一条线）→ 红 F1', () => {
    const s = clean();
    s.headDescendsFromOriginMain = false;
    const r = assessBranchTruth(s);
    assert(!r.ok, '分叉必须判红');
    assert(r.fails.some((x) => x.code === 'F1'), `缺 F1：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t6 白名单旁支：绿 + 一条“仍未合”提醒（旁支不许被静默）', () => {
    const s = clean();
    s.branches.push({ name: 'wip/grid-pipeline-20261128', sha: 'eeeeeee5555', isHead: false, isAncestorOfHead: false });
    const r = assessBranchTruth(s);
    assert(r.ok, `白名单旁支不该判红：${JSON.stringify(r.fails)}`);
    assert(r.warnings.some((w) => w.includes('wip/grid-pipeline-20261128')), '缺少未合提醒');
    assert(Object.keys(BRANCH_WHITELIST).includes('wip/grid-pipeline-20261128'), '白名单里没有它');
    return '绿 + 提醒；白名单命中';
  });

  // ---------- 发布模式：要出门的必须是“跑过的那一份” ----------
  check('t7 发布模式：工作区脏 → 红 P1', () => {
    const s = clean();
    s.publish = true;
    s.dirty = true;
    s.verified = { sha: s.head.sha, suite: '184/185', pixelTag: 'v20261207a', privacy: 0 };
    const r = assessBranchTruth(s);
    assert(!r.ok && r.fails.some((x) => x.code === 'P1'), `缺 P1：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t8 发布模式：没有回归凭据 → 红 P2', () => {
    const s = clean();
    s.publish = true;
    const r = assessBranchTruth(s);
    assert(!r.ok && r.fails.some((x) => x.code === 'P2'), `缺 P2：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t9 发布模式：凭据指向另一份提交 → 红 P3（这就是“几个月前的垃圾”）', () => {
    const s = clean();
    s.publish = true;
    s.verified = { sha: 'fffffff6666', suite: '184/185', pixelTag: 'v20261207a', privacy: 0 };
    const r = assessBranchTruth(s);
    assert(!r.ok, '凭据对不上必须判红');
    assert(r.fails.some((x) => x.code === 'P3'), `缺 P3：${JSON.stringify(r.fails)}`);
    return '红得正确：凭据 sha ≠ HEAD';
  });

  check('t10 发布模式：凭据齐全 + main 就是 HEAD → 绿（回归读数 / 基线 tag / 隐私 0 三件齐）', () => {
    const s = clean();
    s.publish = true;
    // 合并成单一线之后的样子：main 就是 HEAD
    s.branches = [
      { name: 'main', sha: s.head.sha, isHead: true, isAncestorOfHead: true },
    ];
    s.verified = { sha: s.head.sha, suite: '184/185', pixelTag: 'v20261207a', privacy: 0 };
    const r = assessBranchTruth(s);
    assert(r.ok, `应通过：${JSON.stringify(r.fails)}`);
    return '通过';
  });

  check('t10c 发布模式：凭据可以只写相关闸门（2026-12-07 起全量不再是日常闸）', () => {
    // 用户 2026-12-07 拍板：全量 185 只在验收/发版点跑；日常凭据写「相关闸门清单」也算数。
    // 判据是「有没有真跑过东西」，不是「跑的是不是全量」。
    const s = clean();
    s.publish = true;
    s.branches = [{ name: 'main', sha: s.head.sha, isHead: true, isAncestorOfHead: true }];
    s.verified = { sha: s.head.sha, suite: 'unit:11/11 + drill_relief 通过', pixelTag: 'v20261207c', privacy: 0 };
    const r = assessBranchTruth(s);
    assert(r.ok, `相关闸门清单应被接受：${JSON.stringify(r.fails)}`);
    return '通过（非全量读数也认）';
  });

  check('t10d 负向探针：凭据里 suite 留空 / "(未填)" 必须红 P4（不许假绿）', () => {
    for (const bad of ['', '   ', '(未填)']) {
      const s = clean();
      s.publish = true;
      s.branches = [{ name: 'main', sha: s.head.sha, isHead: true, isAncestorOfHead: true }];
      s.verified = { sha: s.head.sha, suite: bad, pixelTag: 'v20261207c', privacy: 0 };
      const r = assessBranchTruth(s);
      assert(!r.ok, `suite=${JSON.stringify(bad)} 居然判过（假绿）`);
      assert(r.fails.some((f) => f.code === 'P4'), `应报 P4，实际：${JSON.stringify(r.fails.map((f) => f.code))}`);
    }
    return '空 / 空白 / (未填) 三档都红';
  });

  check('t10b 发布模式：main 还停在 origin/main（要发的是另一份）→ 红 F4', () => {
    const s = clean();
    s.publish = true;
    s.verified = { sha: s.head.sha, suite: '184/185', pixelTag: 'v20261207a', privacy: 0 };
    const r = assessBranchTruth(s);
    assert(!r.ok && r.fails.some((x) => x.code === 'F4'), `缺 F4：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t11 发布模式：隐私扫描非 0 → 红 P6', () => {
    const s = clean();
    s.publish = true;
    s.verified = { sha: s.head.sha, suite: '184/185', pixelTag: 'v20261207a', privacy: 3 };
    const r = assessBranchTruth(s);
    assert(!r.ok && r.fails.some((x) => x.code === 'P6'), `缺 P6：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t12 发布模式：凭据里没有像素基线 tag → 红 P5', () => {
    const s = clean();
    s.publish = true;
    s.verified = { sha: s.head.sha, suite: '184/185', pixelTag: '', privacy: 0 };
    const r = assessBranchTruth(s);
    assert(!r.ok && r.fails.some((x) => x.code === 'P5'), `缺 P5：${JSON.stringify(r.fails)}`);
    return '红得正确';
  });

  check('t13 发布模式：改了性能热路径但凭据没有 perfTag → 红 P7；有 perfTag → 绿', () => {
    const s = clean();
    s.publish = true;
    s.branches = [{ name: 'main', sha: s.head.sha, isHead: true, isAncestorOfHead: true }];
    s.hotChanged = ['src/renderer/src/scenario/layers/labels.js'];
    s.verified = { sha: s.head.sha, suite: '184/185', pixelTag: 'v20261207a', privacy: 0 };
    const r = assessBranchTruth(s);
    assert(!r.ok && r.fails.some((x) => x.code === 'P7'), `缺 P7：${JSON.stringify(r.fails)}`);
    s.verified.perfTag = 'v20261229a';
    const r2 = assessBranchTruth(s);
    assert(r2.ok, `有 perfTag 应绿：${JSON.stringify(r2.fails)}`);
    return '红得正确 / 有 perfTag 放行';
  });

  check('t14 发布模式：改了地图观感文件但凭据没有 visualTag → 红 P8；有 visualTag → 绿', () => {
    const s = clean();
    s.publish = true;
    s.branches = [{ name: 'main', sha: s.head.sha, isHead: true, isAncestorOfHead: true }];
    s.visualChanged = ['src/renderer/src/scenario/interaction/strokeBaseOps.js'];
    s.verified = { sha: s.head.sha, suite: '184/185', pixelTag: 'v20261207a', privacy: 0 };
    const r = assessBranchTruth(s);
    assert(!r.ok && r.fails.some((x) => x.code === 'P8'), `缺 P8：${JSON.stringify(r.fails)}`);
    s.verified.visualTag = 'rd5758855';
    const r2 = assessBranchTruth(s);
    assert(r2.ok, `有 visualTag 应绿：${JSON.stringify(r2.fails)}`);
    return '红得正确 / 有 visualTag 放行';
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
