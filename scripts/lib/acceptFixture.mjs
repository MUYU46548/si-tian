// scripts/lib/acceptFixture.mjs — 验收夹具的**可机检判据**（2026-12-30）
//
// 为什么要有它（日志 log_20261230132745_owjirq「后续要做什么」第 1 项）：
//   · 上一轮把 12/09 的旧夹具 `scene-alpha20.sitian` 当验收证据 —— 它的 2716 个环里
//     **preSmoothed = 0**，渲染端会把生成期已平滑过的共边再平滑一遍 → 坨坨/缝隙；
//     “截图里本来就烂死了”的源头就是拿过期夹具出图，却当成“改后没问题”。
//   · 验收夹具必须由**当前生成器**产出：`make_cells_accept_scene.mjs` 的平滑/噪声
//     必须取产品单源 `genDefaults.js`（borderSmooth / borderNoise），不再自己写死 5/0。
//   · 判据要能**失败**（记忆 I10：规矩写在报告里 ≠ 写在闸门里）：
//       A1 每个环都必须带 preSmoothed（缺一个就红）；
//       A2 省/环数与 baseline 一致；
//       A3 内容指纹 = baseline 记录的那一份（改了生成器没重生成就红）；
//       A4 baseline 记的生成参数 = 当前 genDefaults（默认值变了没重生成就红）；
//       A5 文件名/项目名里带 scene-alpha20 → 直接红（旧夹具禁止再当验收证据）。
//
// 纯函数，不碰文件系统（CLI 在 scripts/tests/tools/check_accept_fixture.mjs；
// 单测在 scripts/tests/unit/test_accept_fixture_gate.js）。

import { createHash } from 'node:crypto';

/** 旧验收夹具的名字片段：出现即禁止当验收证据（2026-12-30 事故后续）。 */
export const FORBIDDEN_FIXTURE_RE = /scene-alpha20/i;

const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function normalizeScene(v) {
  if (Array.isArray(v)) return v.map(normalizeScene);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = normalizeScene(v[k]);
    return out;
  }
  if (typeof v === 'string' && ISO_TS_RE.test(v)) return '<ts>';   // 时间戳每次生成都会变，不参与内容指纹
  return v;
}

/** 场景内容指纹（时间戳归一 + 对象键字典序）；同 seed 同生成器必须一致，裸字节每次都会变。 */
export function canonicalSceneSha256(scene) {
  const txt = JSON.stringify(normalizeScene(scene));
  return createHash('sha256').update(txt, 'utf8').digest('hex');
}

/**
 * 逐 baseMap 数环：每个省的主环 points + extraRings 都算一个环。
 * @returns {{perMap: Array<{key:string, provinces:number, rings:number, preSmoothed:number,
 *   missing: string[]}>, provinces:number, rings:number, preSmoothed:number, missing: string[]}}
 */
export function sceneRingStats(scene) {
  const perMap = [];
  const allMissing = [];
  const baseMaps = (scene && scene.scenarios && scene.scenarios.baseMaps) || {};
  let provinces = 0, rings = 0, preSmoothed = 0;
  for (const [key, bm] of Object.entries(baseMaps)) {
    const terrain = (bm && bm.terrain) || [];
    let pRings = 0, pPs = 0;
    const missing = [];
    for (const prov of terrain) {
      provinces++;
      const list = [];
      if (prov && Array.isArray(prov.points) && prov.points.length >= 3) list.push({ ring: prov, id: prov.id || `?${provinces}` });
      if (prov && Array.isArray(prov.extraRings)) {
        prov.extraRings.forEach((r, i) => {
          if (r && Array.isArray(r.points) && r.points.length >= 3) list.push({ ring: r, id: `${prov.id || '?'}#extra${i}` });
        });
      }
      for (const { ring, id } of list) {
        rings++; pRings++;
        if (ring.preSmoothed === true) { preSmoothed++; pPs++; } else if (missing.length < 12) missing.push(id);
        if (ring.preSmoothed !== true && allMissing.length < 12) allMissing.push(id);
      }
    }
    perMap.push({ key, provinces: terrain.length, rings: pRings, preSmoothed: pPs, missing });
  }
  return { perMap, provinces, rings, preSmoothed, missing: allMissing };
}

function sameNum(a, b) {
  return Number(a) === Number(b);
}

/**
 * @param {object} scene 解析后的 .sitian JSON
 * @param {object} [opts]
 * @param {string} [opts.path] 夹具路径/文件名（用来查禁止的旧夹具名）
 * @param {object|null} [opts.baseline] `scene-cells-baseline.json` 的内容
 * @param {object|null} [opts.currentGenParams] 当前 genDefaults 里参与省形生成的参数
 * @returns {{ok:boolean, fails:Array<{code:string,msg:string}>, stats:object, sha256:string}}
 */
export function auditAcceptScene(scene, opts = {}) {
  const fails = [];
  const fail = (code, msg) => fails.push({ code, msg });
  const stats = sceneRingStats(scene);
  const sha256 = canonicalSceneSha256(scene);

  // A5：旧夹具禁止当验收证据（先判，免得后面的数字看着“差不多”放人）
  if (opts.path && FORBIDDEN_FIXTURE_RE.test(String(opts.path))) {
    fail('A5', `夹具路径含旧夹具名（scene-alpha20）：${opts.path} —— 旧夹具禁止再当验收证据`);
  }
  const name = scene && scene.meta && scene.meta.name;
  if (name && FORBIDDEN_FIXTURE_RE.test(String(name))) {
    fail('A5', `夹具项目名含旧夹具名（scene-alpha20）：${name}`);
  }

  if (stats.rings === 0) fail('A1', '没有任何省环 —— 不是可用的验收夹具');

  // A1：preSmoothed 全量
  if (stats.preSmoothed !== stats.rings) {
    fail('A1', `preSmoothed 不是全量：${stats.preSmoothed}/${stats.rings}（缺 ${stats.rings - stats.preSmoothed}；例：${stats.missing.join(', ')}）—— 渲染端会二次平滑，出现坨坨/缝隙`);
  }

  const base = opts.baseline || null;
  if (base) {
    // A2：规模与 baseline 一致
    const bp = base.provinces || {};
    if (Number.isFinite(bp.total) && !sameNum(bp.total, stats.provinces)) {
      fail('A2', `省数 ${stats.provinces} ≠ baseline ${bp.total}`);
    }
    if (Number.isFinite(bp.rings) && !sameNum(bp.rings, stats.rings)) {
      fail('A2', `环数 ${stats.rings} ≠ baseline ${bp.rings}`);
    }
    // A3：内容指纹
    if (base.contentSha256 && base.contentSha256 !== sha256) {
      fail('A3', `内容指纹 ${sha256.slice(0, 12)} ≠ baseline ${String(base.contentSha256).slice(0, 12)} —— 夹具不是 baseline 记的那一份（改了生成器没重生成？）`);
    }
    // A4：生成参数 vs 当前 genDefaults
    const bg = base.genParams || null;
    const cg = opts.currentGenParams || null;
    if (bg && cg) {
      for (const k of Object.keys(bg)) {
        if (cg[k] === undefined) continue;
        if (!sameNum(bg[k], cg[k])) {
          fail('A4', `生成参数 ${k}: baseline=${bg[k]} / 当前 genDefaults=${cg[k]} —— 默认值变了但夹具没重生成`);
        }
      }
    }
  }
  return { ok: fails.length === 0, fails, stats, sha256 };
}
