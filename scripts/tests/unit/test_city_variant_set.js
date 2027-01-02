#!/usr/bin/env node
/**
 * Node 单元测试：cityVariantSet.js（一城多形态容器）
 * 纯函数、无 DOM：Node 侧直接 import，验证容器契约（幂等/懒生成/不可变/校验）。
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
  try { const detail = fn(); results.push({ name, ok: true, detail: detail || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

function pickTmpRoot() {
  const cands = [os.tmpdir(), process.env.TEMP, process.env.TMP, process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : ''];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    try { fs.mkdirSync(c, { recursive: true }); fs.accessSync(c, fs.constants.W_OK); return c; } catch (_) { /* next */ }
  }
  return null;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-cityvar-'));
  for (const f of ['cityPlan.js', 'cityParcels.js', 'cityProto.js', 'cityWater.js', 'cityPlaces.js', 'cityLock.js', 'cityModern.js', 'ofmpStyles.js', 'cityGeomFix.js', 'cityDoc.js', 'cityVariantSet.js']) fs.copyFileSync(path.join(SRC_DIR, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const V = await import(pathToFileURL(path.join(tmp, 'cityVariantSet.js')).href + '?t=' + Date.now());
  const D = await import(pathToFileURL(path.join(tmp, 'cityDoc.js')).href + '?t=' + Date.now());

  check('variantKey：form@era 格式，缺省落到 city@stone', () => {
    assert(V.variantKey('ortho', 'stone') === 'ortho@stone', 'key 格式应为 form@era');
    assert(V.variantKey('', '') === 'city@stone', '缺省应落 city@stone');
  });

  check('emptyCityVariantSet：默认 activeView=terrain、variants 空', () => {
    const s = V.emptyCityVariantSet();
    assert(s.activeView === 'terrain', '默认视图应为 terrain');
    assert(Array.isArray(s.variants) && s.variants.length === 0, 'variants 应为空数组');
  });

  check('normalizeCityVariantSet：幂等（normalize(normalize(x)) 深等）', () => {
    const raw = { id: 'c1', activeView: 'political', variants: [
      { form: 'woven', era: 'open', params: { seed: 's' }, doc: null },
    ] };
    const a = V.normalizeCityVariantSet(raw);
    const b = V.normalizeCityVariantSet(a);
    assert(JSON.stringify(a) === JSON.stringify(b), 'normalize 应幂等');
  });

  check('normalizeCityVariantSet：深拷贝（改源不改结果）', () => {
    const raw = { variants: [{ form: 'ortho', era: 'stone', params: { seed: 'x' }, doc: null }] };
    const a = V.normalizeCityVariantSet(raw);
    raw.variants[0].params.seed = 'mutated';
    assert(a.variants[0].params.seed === 'x', 'normalize 应深拷贝 params');
  });

  check('normalizeCityVariantSet：按 key 去重（后者优先）+ 补 key', () => {
    const raw = { variants: [
      { form: 'ortho', era: 'stone', params: { seed: 'first' }, doc: null },
      { form: 'ortho', era: 'stone', params: { seed: 'second' }, doc: null },
      { form: 'ridge', era: 'earth', params: {}, doc: null },
    ] };
    const a = V.normalizeCityVariantSet(raw);
    assert(a.variants.length === 2, '重复 key 应去重');
    assert(a.variants[0].params.seed === 'second', '同 key 后者优先');
    assert(a.variants[0].key === 'ortho@stone', '应自动补 key');
  });

  check('normalizeCityVariantSet：坏数据兜底（null / 非对象 / 缺 form/era）', () => {
    const a = V.normalizeCityVariantSet(null);
    assert(a.id === 'city' && a.variants.length === 0, 'null 应落空容器');
    const b = V.normalizeCityVariantSet({ variants: [null, 3, { form: '', era: 'stone' }, { form: 'ortho', era: '' }] });
    assert(b.variants.length === 0, '无效 variant 应被丢弃');
  });

  check('validateCityVariantSet：合法容器通过', () => {
    const s = V.emptyCityVariantSet({ variants: [
      { form: 'ortho', era: 'stone', params: { seed: 's' }, doc: null },
      { form: 'woven', era: 'open', params: {}, doc: D.generateCityDoc({ seed: 'a', extent: 200 }) },
    ] });
    const r = V.validateCityVariantSet(s);
    assert(r.ok, '合法容器应通过：' + r.errors.join('; '));
  });

  check('validateCityVariantSet：抓 activeView 非法 / key 不符 / doc 坏结构', () => {
    const s = { activeView: 'bad', variants: [
      { form: 'ortho', era: 'stone', key: 'wrong@key', params: {}, doc: null },
      { form: 'ridge', era: 'earth', key: 'ridge@earth', params: {}, doc: { schema: 'bad' } },
    ] };
    const r = V.validateCityVariantSet(s);
    assert(!r.ok && r.errors.length >= 3, '应报至少 3 个错：' + r.errors.join('; '));
  });

  check('getVariant：命中 / 未命中', () => {
    const s = V.emptyCityVariantSet({ variants: [{ form: 'ortho', era: 'stone', params: {}, doc: null }] });
    assert(V.getVariant(s, 'ortho', 'stone'), '应命中');
    assert(V.getVariant(s, 'woven', 'open') === null, '未命中应返回 null');
  });

  check('setVariant：不可变（不改原 set）+ 新增不存在的 variant', () => {
    const s = V.emptyCityVariantSet();
    const s2 = V.setVariant(s, 'woven', 'open', { doc: D.generateCityDoc({ seed: 'a', extent: 200 }) });
    assert(s.variants.length === 0, '原 set 不应被改');
    assert(s2.variants.length === 1 && s2.variants[0].key === 'woven@open', '应新增 variant');
    assert(s2.variants[0].doc && s2.variants[0].doc.schema === 'sitian.city', '应落 doc');
  });

  check('setVariant：更新已存在 variant 的 doc（整份替换）', () => {
    const s = V.emptyCityVariantSet({ variants: [
      { form: 'ortho', era: 'stone', params: { seed: 'old' }, doc: null },
    ] });
    const d = D.generateCityDoc({ seed: 'new', extent: 200 });
    const s2 = V.setVariant(s, 'ortho', 'stone', { doc: d });
    assert(s2.variants[0].doc && s2.variants[0].doc.seed === 'new', 'doc 应被整份替换');
    assert(s.variants[0].doc === null, '原 set 的 doc 不变');
  });

  check('resolveVariant：已落盘 doc 优先（不调 generator）', () => {
    let called = 0;
    const d = D.generateCityDoc({ seed: 'saved', extent: 200 });
    const s = V.emptyCityVariantSet({ variants: [{ form: 'ortho', era: 'stone', params: {}, doc: d }] });
    const got = V.resolveVariant(s, 'ortho', 'stone', () => { called++; return null; });
    assert(called === 0, '不应调 generator');
    assert(got && got.seed === 'saved', '应返回已落盘 doc');
  });

  check('resolveVariant：未落盘则懒生成，form/era 透传给 generator', () => {
    let seen = null;
    const s = V.emptyCityVariantSet({ variants: [
      { form: 'woven', era: 'open', params: { seed: 'lazy', extent: 200 }, doc: null },
    ] });
    const got = V.resolveVariant(s, 'woven', 'open', (input) => {
      seen = input;
      return D.generateCityDoc(input);
    });
    assert(seen && seen.form === 'woven' && seen.era === 'open', 'form/era 应透传');
    assert(got && got.seed === 'lazy', '应返回生成结果');
    assert(s.variants[0].doc === null, '懒生成不应写回 set');
  });

  check('resolveVariant：未落盘且无 generator 时显式报错（不静默）', () => {
    const s = V.emptyCityVariantSet({ variants: [{ form: 'ortho', era: 'stone', params: {}, doc: null }] });
    let threw = false;
    try { V.resolveVariant(s, 'ortho', 'stone'); } catch (_) { threw = true; }
    assert(threw, '应抛错而非静默返回 null');
  });

  check('cityVariantSetStats：读数正确', () => {
    const s = V.emptyCityVariantSet({ activeView: 'culture', variants: [
      { form: 'ortho', era: 'stone', params: {}, doc: D.generateCityDoc({ seed: 'a', extent: 200 }) },
      { form: 'woven', era: 'open', params: {}, doc: null },
    ] });
    const st = V.cityVariantSetStats(s);
    assert(st.variants === 2 && st.authored === 1 && st.lazy === 1, '计数错：' + JSON.stringify(st));
    assert(st.activeView === 'culture', 'activeView 应透出');
    assert(st.keys.join(',') === 'ortho@stone,woven@open', 'keys 错');
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== cityVariantSet：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
