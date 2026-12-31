#!/usr/bin/env node
/**
 * 星图 1.2.0 旧项目迁移 + 保存/备份/回退 演练（2026-12-31 · 星系地图整段重做收口）
 *
 * 为什么要有它：
 *   · 单测（test_galaxy_faction_redo f5）只验了 `migrateProject` 纯函数；
 *   · CDP 用例里的保存走 mock（不落盘），碰不到 main 主进程的 `writeProjectFile`（备份 → 临时文件 → rename）；
 *   · 这条演练把两段接起来：**真实项目文件副本** → 旧版数据（1.1.0 形状，含旧星域势力）
 *     → `migrateProject`（1.2.0，只迁填过势力名的星域）→ `writeProjectFile` 真实落盘（自动备份旧文件）
 *     → 读盘核对 → 用备份回退逐字节还原。
 *
 * 判据（任一不过退出码 1）：
 *   m1 旧版本（1.0.0/1.1.0）项目能迁到 1.2.0；原项目数据（实体数 / 剧本 / 底图地形 / 地图）不被洗掉；
 *   m2 只迁「填过势力名」的星域：其下星系 faction=该名（同名合并），已有自己的 faction 保留；
 *      没填 / 只有空白的星域下星系保持无主（不写 faction）；星域上的 faction / factionColor 清掉；
 *   m3 已是 1.2.0 再迁一次幂等（不重复写、不动数据）；
 *   m4 `writeProjectFile` 落盘：生成旧文件备份、无残留 .tmp、读盘回显 1.2.0；
 *   m5 备份回退：把备份原样放回后，文件与演练前旧文件 sha256 逐字节一致。
 *
 * 用法：
 *   node scripts/tests/tools/drill_galaxy_migration.mjs
 *   node scripts/tests/tools/drill_galaxy_migration.mjs --project "D:/path/项目.sitian"
 *   node scripts/tests/tools/drill_galaxy_migration.mjs --out build/galaxy-migration
 * 默认优先用本机真实项目（Documents/SiTianProjects/验收-20261205.sitian），没有就退到
 * 仓库样库 sample/示例世界.sitian（只读源文件，全程在副本上操作）。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const require = createRequire(import.meta.url);

function arg(name, def) {
  const a = process.argv.slice(2);
  const i = a.indexOf('--' + name);
  return i >= 0 && a[i + 1] ? a[i + 1] : def;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

const checks = [];
function ck(id, ok, detail) {
  checks.push({ id, ok: !!ok, detail: String(detail === undefined ? '' : detail) });
  console.log(`  ${ok ? '✅' : '❌'} ${id}${detail ? ' — ' + detail : ''}`);
}

function pickSourceProject() {
  const explicit = arg('project', '');
  if (explicit) return path.resolve(explicit);
  const cands = [
    path.join(os.homedir(), 'Documents', 'SiTianProjects', '示例项目.sitian'),
    path.join(os.homedir(), 'Documents', 'SiTianProjects', '验收-20261205.sitian'),
    path.join(ROOT, 'sample', '示例世界.sitian'),
  ];
  for (const p of cands) if (p && fs.existsSync(p)) return p;
  return '';
}

async function loadSchema(workDir) {
  // projectSchema 用的是无扩展名相对导入（'./normalizeId'）——与单测同一加载法：
  // 把 utils 整目录复制到 workDir/src/utils，并把 normalizeId.js 再复制一份无扩展名的。
  const utilsSrc = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
  const utilsDst = path.join(workDir, 'src', 'utils');
  fs.mkdirSync(utilsDst, { recursive: true });
  for (const f of fs.readdirSync(utilsSrc)) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(utilsSrc, f), path.join(utilsDst, f));
  }
  fs.copyFileSync(path.join(utilsSrc, 'normalizeId.js'), path.join(utilsDst, 'normalizeId'));
  const pkg = path.join(workDir, 'src', 'package.json');
  if (!fs.existsSync(pkg)) fs.writeFileSync(pkg, JSON.stringify({ type: 'module' }));
  return import(pathToFileURL(path.join(utilsDst, 'projectSchema.js')).href);
}

function main() {
  const src = pickSourceProject();
  if (!src || !fs.existsSync(src)) {
    console.error('找不到可用的真实项目文件（请用 --project 指定）');
    return 2;
  }
  const outDir = path.resolve(arg('out', path.join(ROOT, 'build', 'galaxy-migration')));
  fs.mkdirSync(outDir, { recursive: true });
  // 清掉上一轮同名副本自己的备份目录（不删别的东西）
  for (const f of fs.readdirSync(outDir)) {
    if (f.startsWith('legacy.sitian')) fs.rmSync(path.join(outDir, f), { recursive: true, force: true });
  }
  const legacyPath = path.join(outDir, 'legacy.sitian');
  const original = JSON.parse(fs.readFileSync(src, 'utf-8'));
  console.log(`源项目：${src}`);
  console.log(`  版本 ${original.version} / 实体 ${Object.keys(original.entities || {}).length} / 顶层键 ${Object.keys(original).join(',')}`);

  // ── 0. 写入「旧版星域势力」样本（模拟 2026-12-30 前用户项目里的 star_domain.faction）──
  const j = JSON.parse(JSON.stringify(original));
  const ents = j.entities || {};
  const world = Object.values(ents).find(e => e && e.layer === 'world') || Object.values(ents).find(e => e && e.layer === 'star_domain');
  if (!world) { console.error('源项目里没有 world / star_domain 节点，无法挂接样本'); return 2; }
  const now = new Date().toISOString();
  const mkDomain = (id, name, extra = {}) => ({
    id, name, layer: 'star_domain', layerLabel: '星域', parentId: world.id,
    tags: [], coordinate: { x: 0, y: 0 }, origin: 'project', sourcePath: '', createdAt: now, updatedAt: now, ...extra,
  });
  const mkGalaxy = (id, name, parentId, extra = {}) => ({
    id, name, layer: 'galaxy', layerLabel: '星系', parentId,
    tags: [], coordinate: { x: 0, y: 0 }, origin: 'project', sourcePath: '', createdAt: now, updatedAt: now, ...extra,
  });
  ents['legacy_d_a'] = mkDomain('legacy_d_a', '旧域甲', { faction: '赤霄王朝', factionColor: '#aa3344' });
  ents['legacy_d_b'] = mkDomain('legacy_d_b', '旧域乙', { faction: '   ', factionColor: '#123456' });
  ents['legacy_d_c'] = mkDomain('legacy_d_c', '旧域丙', { factionColor: '#654321' });
  ents['legacy_d_d'] = mkDomain('legacy_d_d', '旧域丁', { faction: '赤霄王朝' });
  ents['legacy_g_a1'] = mkGalaxy('legacy_g_a1', '甲一', 'legacy_d_a');
  ents['legacy_g_a2'] = mkGalaxy('legacy_g_a2', '甲二', 'legacy_d_a', { faction: '青岚' });
  ents['legacy_g_a3'] = mkGalaxy('legacy_g_a3', '甲三', 'legacy_d_a', { faction: '赤霄王朝' });
  ents['legacy_g_b1'] = mkGalaxy('legacy_g_b1', '乙一', 'legacy_d_b');
  ents['legacy_g_c1'] = mkGalaxy('legacy_g_c1', '丙一', 'legacy_d_c');
  ents['legacy_g_d1'] = mkGalaxy('legacy_g_d1', '丁一', 'legacy_d_d');
  j.version = '1.1.0';                        // 旧版项目文件（1.1.0 时星域上还带 faction）
  fs.writeFileSync(legacyPath, JSON.stringify(j), 'utf-8');
  const oldSha = sha256(fs.readFileSync(legacyPath));
  const oldCount = Object.keys(ents).length;
  const oldScenarios = JSON.stringify(j.scenarios || {});
  const oldTerrainLen = Object.values(stateBaseMaps(j)).reduce((n, bm) => n + ((bm && bm.terrain && bm.terrain.length) || 0), 0);
  const oldMaps = JSON.stringify(j.maps || {});

  return (async () => {
    const PS = await loadSchema(outDir);
    const PH = require(path.join(ROOT, 'src', 'main', 'handlers', 'projectHandler.js'));

    // ── 0. 原始真实项目（未注入样本）走完整迁移链：1.0.0 → 1.1.0 → 1.2.0，数据守恒 ──
    const resReal = PS.migrateProject(original);
    const okReal = !!(resReal && resReal.ok && resReal.project && resReal.project.version === '1.2.0'
      && resReal.from === original.version
      && Object.keys(resReal.project.entities || {}).length === Object.keys(original.entities || {}).length
      && JSON.stringify(resReal.project.scenarios || {}) === JSON.stringify(original.scenarios || {})
      && JSON.stringify(resReal.project.maps || {}) === JSON.stringify(original.maps || {}));
    ck(`m0 真实项目原始版本 ${original.version} 完整迁移链 → 1.2.0（cities 容器补齐 / 实体·剧本·地图守恒）`, okReal,
      `from=${resReal && resReal.from} steps=${(resReal && resReal.steps || []).join('→')} 问题 ${(resReal && resReal.problems || []).length}`);

    // ── 1. 迁移（内存）──
    const res = PS.migrateProject(j);
    const p = res && res.project;
    const e2 = (p && p.entities) || {};
    const m1 = !!(res && res.ok && p && p.version === '1.2.0' && res.to === '1.2.0' && res.from === '1.1.0');
    const sameData = !!p && JSON.stringify(p.scenarios || {}) === oldScenarios
      && JSON.stringify(p.maps || {}) === oldMaps
      && Object.values(stateBaseMaps(p)).reduce((n, bm) => n + ((bm && bm.terrain && bm.terrain.length) || 0), 0) === oldTerrainLen
      && Object.keys(e2).length === oldCount;
    ck('m1 旧版本 1.1.0 → 1.2.0，原数据（实体数 / 剧本 / 地图 / 底图地形）守恒', m1 && sameData,
      `from=${res && res.from} to=${res && res.to} steps=${(res && res.steps || []).join('→')} 问题 ${(res && res.problems || []).length}`);

    const dA = e2['legacy_d_a'] || {}, dB = e2['legacy_d_b'] || {}, dC = e2['legacy_d_c'] || {}, dD = e2['legacy_d_d'] || {};
    const ga1 = e2['legacy_g_a1'] || {}, ga2 = e2['legacy_g_a2'] || {}, ga3 = e2['legacy_g_a3'] || {};
    const gb1 = e2['legacy_g_b1'] || {}, gc1 = e2['legacy_g_c1'] || {}, gd1 = e2['legacy_g_d1'] || {};
    const domClean = !('faction' in dA) && !('factionColor' in dA) && !('faction' in dB) && !('factionColor' in dB)
      && !('factionColor' in dC) && !('faction' in dD);
    const m2 = domClean
      && ga1.faction === '赤霄王朝' && ga2.faction === '青岚' && ga3.faction === '赤霄王朝'
      && gb1.faction === undefined && gc1.faction === undefined && gd1.faction === '赤霄王朝'
      && ga1.faction !== undefined && gb1.faction !== '';
    ck('m2 只迁填过势力名的星域：甲→赤霄 / 乙(空白)→无主 / 丙(无)→无主 / 丁→赤霄；已有自己的势力保留；星域 faction·factionColor 清掉', m2,
      `甲一=${ga1.faction} 甲二=${ga2.faction} 甲三=${ga3.faction} 乙一=${gb1.faction} 丙一=${gc1.faction} 丁一=${gd1.faction} 域清=${domClean}`);

    const res2 = PS.migrateProject(p);
    const m3 = !!(res2 && res2.ok && res2.from === '1.2.0' && (res2.steps || []).length === 0
      && JSON.stringify(res2.project.entities) === JSON.stringify(p.entities));
    ck('m3 已是 1.2.0 的再迁一次幂等（步骤 0 / 实体逐字节不变）', m3,
      `from=${res2 && res2.from} steps=${(res2 && res2.steps || []).length}`);

    // ── 2. 真实落盘：writeProjectFile（备份 → 临时文件 → rename）──
    const wr = await PH.writeProjectFile(legacyPath, JSON.stringify(p), { keep: 3 });
    const backupOk = !!(wr && wr.success && wr.backupPath && fs.existsSync(wr.backupPath));
    const backupShaOk = backupOk && sha256(fs.readFileSync(wr.backupPath)) === oldSha;
    const tmpLeft = fs.readdirSync(outDir).filter(f => f.startsWith('legacy.sitian.tmp-'));
    const readBack = await PH.readProjectFile(legacyPath);
    const rb = readBack && readBack.project;
    const m4 = !!(wr && wr.success && backupOk && backupShaOk && tmpLeft.length === 0 && rb && rb.version === '1.2.0'
      && rb.entities['legacy_g_a1'].faction === '赤霄王朝' && rb.entities['legacy_g_b1'].faction === undefined
      && rb.entities['legacy_d_a'].faction === undefined);
    ck('m4 落盘成功：旧文件已备份（逐字节同旧） / 无 .tmp 残留 / 读盘 = 1.2.0 且迁移结果回显', m4,
      `bytes=${wr && wr.bytes} backup=${wr && wr.backupPath ? path.basename(wr.backupPath) : null} tmpLeft=${tmpLeft.length}`);

    // ── 3. 回退：备份原样放回 → 与演练前逐字节一致 ──
    fs.copyFileSync(wr.backupPath, legacyPath);
    const rollbackSha = sha256(fs.readFileSync(legacyPath));
    const rbOld = JSON.parse(fs.readFileSync(legacyPath, 'utf-8'));
    const m5 = rollbackSha === oldSha && rbOld.version === '1.1.0' && rbOld.entities['legacy_d_a'].faction === '赤霄王朝';
    ck('m5 备份回退：文件回到演练前（sha256 一致 / 版本 1.1.0）', m5, `sha256=${rollbackSha.slice(0, 12)}…`);

    const report = {
      at: new Date().toISOString(),
      source: src,
      sourceVersion: original.version,
      checks,
      ok: checks.every(c => c.ok),
      workDir: outDir,
      backupPath: wr && wr.backupPath,
    };
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf-8');
    const md = [
      '# 星图 1.2.0 旧项目迁移 + 保存/回退演练',
      '',
      `- 时间：${report.at}`,
      `- 源项目：${src}（版本 ${original.version}，副本制，源文件只读）`,
      `- 结论：**${report.ok ? '全过' : '有失败'}**（${checks.filter(c => c.ok).length}/${checks.length}）`,
      '',
      '| 判据 | 结果 | 证据 |',
      '|---|---|---|',
      ...checks.map(c => `| ${c.id} | ${c.ok ? '通过' : '失败'} | ${String(c.detail).replace(/\|/g, '\\|')} |`),
      '',
      '产物：`legacy.sitian`（最终为回退后的旧文件）及其 `.backups/` 备份、`report.json`。',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(outDir, 'report.md'), md, 'utf-8');
    console.log(`\n=== 结果: ${checks.filter(c => c.ok).length}/${checks.length} 通过 ===`);
    console.log(`报告 → ${path.join(outDir, 'report.md')}`);
    return report.ok ? 0 : 1;
  })().catch((err) => {
    console.error('演练异常：', err && err.stack || err);
    return 2;
  });
}

function stateBaseMaps(project) {
  const sc = project && project.scenarios;
  return (sc && sc.baseMaps && typeof sc.baseMaps === 'object') ? sc.baseMaps : {};
}

main().then((code) => { process.exitCode = code; });
