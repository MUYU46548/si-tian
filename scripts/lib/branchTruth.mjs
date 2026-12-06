// scripts/lib/branchTruth.mjs — 分支真身判定的**纯函数**（2026-12-07）
//
// 为什么要有它：司天这两天出过一次真事 —— `main` 被 `git branch -f` 硬指了 11 次，
// 于是“main 已同步”这句话只对本地成立，没人是真身；而“哪条是真的”每次靠人回忆。
// 记忆 I10：**规矩写在报告里 ≠ 写在闸门里；判据是“违反时会不会失败”**。
// 所以这里把“什么算乱”写成可复算的判据，交给 `scripts/check-branch-state.mjs`（命令行）
// 与 `unit/test_branch_truth.js`（随全量回归跑）使用。
//
// 口径（一条线模型）：
//   · 只有一条内容线：`origin/main` 是它的**已出门**那一段，HEAD 是**线的末端**；
//   · 任何本地分支要么 = HEAD、要么是 HEAD 的祖先；否则就是“第二条真身”= 乱；
//   · `main` 必须在这条线上（= HEAD 或 HEAD 的祖先）—— 它绝不许指向别的线；
//   · 旁支（wip/*）必须**显式登记**在白名单里，并且登记理由写在白名单旁边。
//
// 纯函数：输入是“已经读好的状态”，不碰 git 进程，Node 侧可直接测（负向探针见单测）。

/** 允许存在的“非祖先”旁支。新增一条必须在这里加一行 + 写明理由（卡 id 或一句话）。 */
export const BRANCH_WHITELIST = Object.freeze({
  'wip/grid-pipeline-20261128':
    '5000 省网格管线存档（未验证；独有 453 行，见卡 wip-分支回收审计2026-12-06）',
});

/**
 * @param {object} s
 * @param {{sha:string, branch:(string|null)}} s.head
 * @param {Array<{name:string, sha:string, isHead:boolean, isAncestorOfHead:boolean}>} s.branches 本地分支
 * @param {{sha:string, exists:boolean}} s.originMain
 * @param {boolean} s.headDescendsFromOriginMain
 * @param {boolean} s.dirty 有 tracked 改动
 * @param {boolean} [s.publish] 发布模式（要出门，判据更严）
 * @param {{sha:string, suite:string, pixelTag:string, privacy:number, at:string}|null} [s.verified]
 * @param {Object} [s.whitelist]
 * @returns {{ok:boolean, fails:Array<{code:string,msg:string}>, warnings:string[],
 *            inventory:Array<{name:string, sha:string, role:string}>}}
 */
export function assessBranchTruth(s, opts = {}) {
  const state = s || {};
  const whitelist = opts.whitelist || BRANCH_WHITELIST;
  const fails = [];
  const warnings = [];
  const fail = (code, msg) => fails.push({ code, msg });

  const head = state.head || { sha: '', branch: null };
  const branches = Array.isArray(state.branches) ? state.branches : [];
  const originMain = state.originMain || { sha: '', exists: false };

  // F1：HEAD 是不是 origin/main 的后代 —— 不是就说明本地另起了一条线（分叉）
  if (originMain.exists && !state.headDescendsFromOriginMain) {
    fail('F1', `HEAD(${head.sha.slice(0, 7)}) 不在 origin/main(${originMain.sha.slice(0, 7)}) 的后代里 —— 本地另起了一条线`);
  }

  // F2：不允许有第二个“真身”—— 非 HEAD、非祖先、又不在白名单里的分支
  const inventory = [];
  for (const b of branches) {
    let role;
    if (b.name === 'main') {
      role = b.isHead ? 'main（= HEAD，单一线）' : (b.isAncestorOfHead ? 'main（祖先，已发布）' : '⚠️ main 指别处');
    } else if (b.isHead) role = 'HEAD（线的末端）';
    else if (!b.isAncestorOfHead) {
      if (whitelist[b.name]) role = '旁支（白名单）';
      else {
        role = '⚠️ 第二条真身';
        fail('F2', `分支 ${b.name}(${b.sha.slice(0, 7)}) 既不是 HEAD 也不是它的祖先，且不在白名单 —— 这就是“分不清哪条是真的”`);
      }
    } else {
      role = '祖先（已合，可删）';
    }
    inventory.push({ name: b.name, sha: b.sha, role });
  }

  // F3：main 必须在这条线上（= HEAD 或 HEAD 的祖先）
  const main = branches.find((b) => b.name === 'main');
  if (main && !main.isHead && !main.isAncestorOfHead) {
    fail('F3', `main(${main.sha.slice(0, 7)}) 指向了另一条线 —— main 只许 = HEAD 或 HEAD 的祖先`);
  }

  // F4：main 不许被倒回到 origin/main 之前（那是“远端有、本地没有”的另一半乱）
  if (main && originMain.exists && main.sha === originMain.sha
      && state.head.sha !== originMain.sha && state.publish) {
    fail('F4', '发布模式下 main 还停在 origin/main —— 会把“几个月前那一份”当成当前发布');
  }

  // W1：detached HEAD 时提醒（不是错，但收工前要知道自己在哪）
  if (!head.branch) warnings.push('HEAD 处于 detached 状态（不在任何分支上）');

  // W2：存在旁支时提醒它没合
  for (const name of Object.keys(whitelist)) {
    if (branches.some((b) => b.name === name && !b.isAncestorOfHead)) {
      warnings.push(`旁支 ${name} 仍未合：${whitelist[name]}`);
    }
  }

  // ── 发布模式（--publish）：要出门的东西必须是“跑过的那一份” ────────────────
  if (state.publish) {
    if (state.dirty) fail('P1', '工作区有未提交的 tracked 改动 —— 不许发布');
    const v = state.verified;
    if (!v || !v.sha) {
      fail('P2', '没有发布凭据 build/release/verified.json —— 先跑全量回归并 `--record-verified` 记一笔');
    } else if (v.sha !== head.sha) {
      fail('P3', `发布凭据指向 ${String(v.sha).slice(0, 7)}，HEAD 是 ${head.sha.slice(0, 7)} —— 这份提交没跑过回归，不许出门`);
    } else {
      if (!/^(\d+)\/(\d+)/.test(String(v.suite || ''))) {
        fail('P4', `发布凭据里的回归读数无法解析：${String(v.suite)}`);
      }
      if (!v.pixelTag) fail('P5', '发布凭据里没有像素基线 tag —— 观感改过就必须重立基线再出门');
      if (Number(v.privacy) !== 0) fail('P6', `隐私扫描不是 0 命中（${String(v.privacy)}）—— 发布门槛③ 没过`);
    }
  }

  return { ok: fails.length === 0, fails, warnings, inventory };
}
