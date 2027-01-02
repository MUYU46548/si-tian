#!/usr/bin/env node
/**
 * Node 单元测试：城市文档 cityDoc 数据模型（src/renderer/src/utils/cityDoc.js）
 *
 * 测什么：
 *   - schema：空文档 / 生成文档都通过 validateCityDoc；字段齐全（含预留层）
 *   - 生成：generateCityDoc 确定性、不同种子不同、所有点落在 frame 内
 *   - 可编辑：改字段 / 删对象后仍合法，stats 跟随（文档是可变数据，不是冻结快照）
 *   - 规范化：normalize 幂等、补默认层、不别名（改输出不回烧输入）
 *   - 坏数据必须被抓：缺 layers / 坏 grade / 坏 poly / 重复 id
 *   - JSON 往返等价（可存盘）
 *
 * 用法：node scripts/tests/unit/test_city_doc.js
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'utils');

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function pickTmpRoot() {
  const cands = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : '',
    os.tmpdir(), process.env.TEMP, process.env.TMP, os.homedir(),
  ];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(c)) continue;
    try {
      fs.mkdirSync(c, { recursive: true });
      fs.accessSync(c, fs.constants.W_OK);
      return c;
    } catch (_) { /* 换下一个 */ }
  }
  return null;
}

const json = (v) => JSON.stringify(v);

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写的临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-citydoc-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js']) fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());

  const baseInput = { seed: 'aurelia', extent: 300 };

  check('空文档：默认字段齐全且校验通过', () => {
    const doc = D.emptyCityDoc();
    assert(doc.schema === 'sitian.city', 'schema 应为 sitian.city');
    assert(doc.version === '1.0.0', 'version 应为 1.0.0');
    assert(doc.units === 'm', '单位应为米');
    assert(doc.frame.origin === 'center', '坐标系应以中心为原点');
    const v = D.validateCityDoc(doc);
    assert(v.ok, '空文档应合法：' + v.errors.join('; '));
    for (const k of ['water', 'roads', 'blocks', 'parcels', 'landmarks', 'walls', 'labels', 'districts']) {
      assert(doc.layers[k] !== undefined, '应含层 ' + k);
    }
  });

  check('生成文档：原型生成链产出齐全（街/块/宗地/郊野/城郭/地标大院/水系/桥）且通过 schema 校验', () => {
    const doc = D.generateCityDoc(baseInput);
    const v = D.validateCityDoc(doc);
    assert(v.ok, '生成文档应合法：' + v.errors.slice(0, 3).join('; '));
    const st = D.cityDocStats(doc);
    assert(st.roads > 50, 'roads 应成规模，实际 ' + st.roads);
    assert(st.blocks > 120, 'blocks 应成规模，实际 ' + st.blocks);
    for (const g of ['lane', 'main', 'arterial', 'river', 'highway', 'outer']) {
      assert(st.roadByGrade[g] > 0, `道路分级应含 ${g}（原型 6 级）`);
    }
    assert(st.parcels > 1500, '宗地应成规模，实际 ' + st.parcels);
    assert(st.fields > 60, '城外郊野田块应成规模，实际 ' + st.fields);
    assert(st.walls === 1, '应有城郭（walls=1）');
    assert(st.rivers === 1 && st.lakes >= 4, '应有主江与湖');
    assert((doc.layers.water.tributaries || []).length >= 3, '应有支流');
    assert(doc.layers.walls[0].gates.length >= 4, '应有城门');
    assert(doc.layers.walls[0].towers.length >= 8, '应有敌台');
    assert(doc.layers.bridges.length >= 2, '应有跨江桥');
    assert(doc.layers.landmarks.filter((m) => m.compound).length === 4, '应有 4 个主地标大院（衙署/文庙/鼓楼/市集）');
    assert(st.landmarks === 40, '地标标记仍应 40 个');
    assert(st.blockArea > 0, '街区总面积应为正');
    return `roads=${st.roads} blocks=${st.blocks} parcels=${st.parcels} fields=${st.fields} gates=${doc.layers.walls[0].gates.length} towers=${doc.layers.walls[0].towers.length}`;
  });

  check('院落绿化：围院有院地/院树/井台，树点都在街区内且不压任何宗地', () => {
    const doc = D.generateCityDoc(baseInput);
    const L = doc.layers;
    const courts = L.blocks.filter((b) => b.style === 'court' && Array.isArray(b.yardPoly));
    assert(courts.length >= 5, 'court 街区应带 yardPoly，实际 ' + courts.length);
    const withTrees = L.blocks.filter((b) => Array.isArray(b.trees) && b.trees.length);
    assert(withTrees.length >= 10, '应有街区带院树，实际 ' + withTrees.length);
    const pip = (poly, x, y) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
        if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) c = !c;
      }
      return c;
    };
    const parcelsBy = new Map();
    for (const p of L.parcels) {
      if (!parcelsBy.has(p.blockId)) parcelsBy.set(p.blockId, []);
      parcelsBy.get(p.blockId).push(p);
    }
    let nTrees = 0, nWells = 0;
    for (const b of L.blocks) {
      for (const t of b.trees || []) {
        nTrees++;
        assert(pip(b.poly, t[0], t[1]), `树 ${t} 应在街区 ${b.id} 内`);
        for (const p of parcelsBy.get(b.id) || []) assert(!pip(p.poly, t[0], t[1]), `树 ${t} 落进了宗地 ${p.id}`);
      }
      if (b.well) {
        nWells++;
        assert(pip(b.poly, b.well[0], b.well[1]), '井台应在街区内');
      }
    }
    assert(nTrees >= 20, '树应成规模，实际 ' + nTrees);
    assert(nWells >= 1, '应有井台');
    return `courts=${courts.length} 树=${nTrees} 井=${nWells}`;
  });

  check('生成文档：同输入逐字节一致、不同种子不同', () => {
    const a = json(D.generateCityDoc(baseInput));
    const b = json(D.generateCityDoc(baseInput));
    assert(a === b, '同种子必须逐字节相同');
    const c = json(D.generateCityDoc({ seed: 'thornwick', extent: 300 }));
    assert(a !== c, '不同种子应产出不同文档');
  });

  check('生成文档：道路/街区/宗地几何都落在 frame 内（中心原点米制，超窗裁到框边）', () => {
    const doc = D.generateCityDoc(baseInput);
    const hw = doc.frame.w / 2, hh = doc.frame.h / 2;
    assert(doc.frame.w === 600 && doc.frame.h === 600, 'extent=300 → frame 600×600');
    for (const r of doc.layers.roads) {
      for (const p of r.pts) {
        assert(Math.abs(p[0]) <= hw + 1e-6 && Math.abs(p[1]) <= hh + 1e-6, `道路 ${r.id} 点越界：${p}`);
      }
    }
    for (const b of doc.layers.blocks) {
      for (const p of b.poly) {
        assert(Math.abs(p[0]) <= hw + 1e-6 && Math.abs(p[1]) <= hh + 1e-6, `街区 ${b.id} 点越界`);
      }
    }
    for (const p of doc.layers.parcels) {
      for (const q of p.poly) {
        assert(Math.abs(q[0]) <= hw + 1e-6 && Math.abs(q[1]) <= hh + 1e-6, `宗地 ${p.id} 点越界`);
      }
    }
    // 城郭环也应在框内（墙包住全部街区）
    for (const pt of doc.layers.walls[0].loop) {
      assert(Math.abs(pt[0]) <= hw + 1e-6 && Math.abs(pt[1]) <= hh + 1e-6, '城墙点越界');
    }
  });

  check('可编辑：改字段 / 删对象后仍合法，stats 跟随', () => {
    const doc = D.generateCityDoc(baseInput);
    const before = D.cityDocStats(doc);
    doc.layers.blocks[0].cover = 'park';
    doc.layers.roads = doc.layers.roads.slice(1);
    const after = D.cityDocStats(doc);
    assert(after.roads === before.roads - 1, '删一条道路后计数应 -1');
    const v = D.validateCityDoc(doc);
    assert(v.ok, '编辑后应仍合法：' + v.errors.join('; '));
    assert(doc.layers.blocks[0].cover === 'park', '编辑应就地生效');
  });

  check('规范化：幂等 + 补默认层', () => {
    const doc = D.generateCityDoc(baseInput);
    const n1 = D.normalizeCityDoc(doc);
    const n2 = D.normalizeCityDoc(n1);
    assert(json(n1) === json(n2), 'normalize 应幂等');
    assert(json(n1) === json(doc), '合法文档 normalize 后应等价');
    const partial = { id: 'x', layers: { roads: [] } };
    const p = D.normalizeCityDoc(partial);
    assert(Array.isArray(p.layers.blocks) && p.layers.water && Array.isArray(p.layers.water.rivers), '残缺层应补默认');
    assert(p.schema === 'sitian.city' && p.frame.w > 0, '缺省字段应补齐');
  });

  check('规范化：不别名（改输出不污染输入）', () => {
    const doc = D.generateCityDoc(baseInput);
    const n = D.normalizeCityDoc(doc);
    n.layers.roads[0].pts[0][0] += 999;
    assert(doc.layers.roads[0].pts[0][0] !== n.layers.roads[0].pts[0][0], 'normalize 必须深拷贝');
  });

  check('JSON 往返：stringify→parse 后与原文档等价', () => {
    const doc = D.generateCityDoc(baseInput);
    const back = JSON.parse(json(doc));
    assert(json(D.normalizeCityDoc(back)) === json(doc), 'JSON 往返应等价（可存盘）');
    assert(D.validateCityDoc(back).ok, '往返后仍应合法');
  });

  check('坏数据必须被抓：缺 layers / 坏 grade / 坏 poly / 重复 id', () => {
    const cases = [
      ['缺 layers', { schema: 'sitian.city', version: '1.0.0', units: 'm', frame: { w: 1, h: 1, origin: 'center' } }],
    ];
    for (const [name, doc] of cases) {
      const v = D.validateCityDoc(doc);
      assert(!v.ok && v.errors.length > 0, name + ' 应被抓');
    }
    const base = () => D.generateCityDoc(baseInput);
    const d1 = base(); d1.layers.roads[0].grade = 'nope';
    assert(!D.validateCityDoc(d1).ok, '坏 grade 应被抓');
    const d2 = base(); d2.layers.blocks[0].poly = [[0, 0], [1, 1]];
    assert(!D.validateCityDoc(d2).ok, '少于 3 点的 poly 应被抓');
    const d3 = base(); d3.layers.blocks[0].poly = [[0, 0], [1, 'x'], [2, 2]];
    assert(!D.validateCityDoc(d3).ok, '非数值点应被抓');
    const d4 = base(); d4.layers.roads[1].id = d4.layers.roads[0].id;
    assert(!D.validateCityDoc(d4).ok, '重复 id 应被抓');
    const d5 = base(); d5.schema = 'other'; d5.units = 'px';
    assert(!D.validateCityDoc(d5).ok, '错 schema/units 应被抓');
  });

  check('摘要：stats 与文档内容一致', () => {
    const doc = D.generateCityDoc(baseInput);
    const st = D.cityDocStats(doc);
    assert(st.roads === doc.layers.roads.length, 'roads 计数一致');
    assert(st.blocks === doc.layers.blocks.length, 'blocks 计数一致');
    const sumGrade = Object.values(st.roadByGrade).reduce((a, b) => a + b, 0);
    assert(sumGrade === st.roads, '分级计数和应等于总数');
    const sumArea = doc.layers.blocks.reduce((s, b) => s + b.area, 0);
    assert(Math.abs(st.blockArea - sumArea) < 1e-6, 'blockArea 应等于逐块求和');
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) {
    console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  }
  console.log(`\n=== 城市文档 cityDoc：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 清不掉不影响结论 */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error('测试运行失败：', (err && err.stack) || err);
  process.exit(1);
});
