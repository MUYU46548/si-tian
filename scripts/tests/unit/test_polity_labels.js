#!/usr/bin/env node
/**
 * Node 单元测试：历史剧本“势力标注”分级纯函数（src/renderer/src/utils/polityLabels.js）
 *
 * 背景（A8，2026-09-26 暮雨诉求）：
 *   历史剧本要能**自定义显示的势力名称**，并照 EU4 的做法分级 —— 放大看省名、缩小只看势力名
 *   （可简称），全名只在点开省份详情时给。分级判定 / 领土聚合 / 文本选择全部收在
 *   `polityLabels.js` 一处，避免“渲染顺手写一套、导出再写一套”——那种双源**不会报错**，
 *   只会让导出的图和画布不一样。
 *
 * 判错的后果都是静默的：
 *   · 分级方向反了 → 放大反而只剩势力简称（用户以为名字丢了）；
 *   · 质心不加面积权 → 势力标签被小碎省拽到别的势力地界里；
 *   · 退化环返回 NaN 坐标 → `fillText(NaN)` **不画也不报错** → “有些势力的名字凭空消失”。
 *
 * 用法：node scripts/tests/unit/test_polity_labels.js
 * 退出码：0 = 全通过，1 = 有失败（run_tests.py 作为前置步骤计入）
 *
 * ⚠️ 被测试模块是 ESM（Vite 源码），本文件是 CJS → 用 data: URL 动态 import（与其它 unit 用例一致）。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'polityLabels.js');

/**
 * 多文件模块加载器（C3，2026-10-29）：`scenarioLabels.js` 里有 `from './polityLabels'`，
 * data: URL 解析不了相对导入 → 拷到临时目录、补 `.js` 后缀、写 `package.json{type:module}` 再 import。
 * （与 `test_landmass.js` 的 loadModules 同一套做法。）
 */
function loadUtilsModule(names, entry) {
  const utils = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitian-labels-'));
  for (const f of names) {
    const src = fs.readFileSync(path.join(utils, f), 'utf8')
      .replace(/from '\.\/([A-Za-z0-9_.-]+)'/g, (m, p) => (p.endsWith('.js') ? m : `from './${p}.js'`));
    fs.writeFileSync(path.join(dir, f), src);
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
  return { dir, url: (f) => pathToFileURL(path.join(dir, f)).href };
}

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
function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}
function near(actual, expected, tol, label) {
  if (!Number.isFinite(actual) || Math.abs(actual - expected) > tol) {
    throw new Error(`${label}: 期望 ≈${expected}（±${tol}），实际 ${actual}`);
  }
}

/** 轴对齐矩形（逆时针） */
function rect(x0, y0, w, h) {
  return [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }];
}

const TIER_ORDER = { province: 0, polity: 1, abbr: 2 };

async function main() {
  const load = async (p) => import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(p, 'utf8'), 'utf8').toString('base64'));
  const { url } = loadUtilsModule(['labelOrient.js', 'mapTextStyles.js', 'rebelFactions.js', 'polityLabels.js', 'scenarioLabels.js']);
  const mod = await import(url('polityLabels.js'));
  const SL = await import(url('scenarioLabels.js'));
  const LO = await import(url('labelOrient.js'));
  const {
    polityLabelTier, ringAreaCentroid, aggregateTerritories, labelTextFor, labelFitsOnScreen,
    isPlaceholderProvinceName,
    POLITY_LABEL_THRESHOLDS, LABEL_MIN_AREA_PX, LABEL_TIERS,
  } = mod;

  // ---------- 1. 分级判定 ----------
  check('t1 分级三档的边界值落在正确的一侧', () => {
    const th = POLITY_LABEL_THRESHOLDS;
    eq(polityLabelTier(0.05), 'province', '极小比例 → 放大了 → 省名');
    eq(polityLabelTier(th.provinceVisibleRatio), 'province', '恰好等于省名阈值 → 仍算放大（≤）');
    eq(polityLabelTier(th.provinceVisibleRatio + 0.001), 'polity', '刚越过省名阈值 → 势力名');
    eq(polityLabelTier(th.polityVisibleRatio), 'polity', '恰好等于势力名阈值 → 仍算中档（≤）');
    eq(polityLabelTier(th.polityVisibleRatio + 0.001), 'abbr', '刚越过势力名阈值 → 简称');
    eq(polityLabelTier(50), 'abbr', '缩得很远 → 简称');
    return `province≤${th.provinceVisibleRatio} < polity≤${th.polityVisibleRatio} < abbr`;
  });

  check('t2 非法比例不崩、不返回空档位（回落中档 = 显示势力名）', () => {
    for (const bad of [undefined, null, NaN, 0, -1, Infinity, 'x', {}]) {
      const t = polityLabelTier(bad);
      assert(LABEL_TIERS.includes(t), `输入 ${String(bad)} 得到非法档位 ${t}`);
      eq(t, 'polity', `输入 ${String(bad)} 应回落中档`);
    }
    return '8 种非法输入全部回落 polity';
  });

  check('t3 单调：看得越远（比例越大）↔ 名字越简，绝不反向', () => {
    let prev = -1;
    const samples = [];
    for (let i = 0; i <= 200; i++) {
      const r = 0.02 * Math.pow(10, (i / 200) * 2.7);   // 0.02 → ~100，覆盖全区间
      const o = TIER_ORDER[polityLabelTier(r)];
      assert(o !== undefined, `比例 ${r} 得到未知档位`);
      assert(o >= prev, `分级非单调：比例 ${r} 处档位回退（${prev} → ${o}）`);
      prev = o;
      if (samples.length < 3 && samples[samples.length - 1] !== o) samples.push(o);
    }
    // 三档都必须出现过，否则“单调”是空转（全落一档也满足非递减）
    assert(new Set(samples).size === 3, `样本未覆盖三档：${JSON.stringify(samples)}`);
    return `200 个采样点单调，覆盖 ${JSON.stringify(samples)}`;
  });

  // ---------- 2. 面积 / 质心 ----------
  check('t4 正方形：面积与形心正确，且**顺逆时针同结果**', () => {
    const ccw = rect(0, 0, 100, 100);
    const cw = ccw.slice().reverse();
    const a = ringAreaCentroid(ccw);
    near(a.area, 10000, 1e-6, '面积');
    near(a.cx, 50, 1e-6, '形心 x');
    near(a.cy, 50, 1e-6, '形心 y');
    const b = ringAreaCentroid(cw);
    near(b.area, a.area, 1e-6, '顺时针面积');
    near(b.cx, a.cx, 1e-6, '顺时针形心 x（绕向不该改变答案）');
    near(b.cy, a.cy, 1e-6, '顺时针形心 y');
    return `面积 ${a.area}，形心 (${a.cx}, ${a.cy})`;
  });

  check('t5 退化环 → area 0，但形心必须是**有限数**（NaN 会让名字静默不画）', () => {
    const cases = [
      [], [{ x: 5, y: 6 }], [{ x: 5, y: 6 }, { x: 7, y: 8 }],
      [{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }],
      [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: NaN, y: 2 }],
      [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: Infinity }],
      null, undefined, 'nope',
      [[0, 0], [10, 0], [10, 10], [0, 10]],            // 数组形态要支持
    ];
    for (let i = 0; i < cases.length; i++) {
      const r = ringAreaCentroid(cases[i]);
      assert(Number.isFinite(r.cx) && Number.isFinite(r.cy), `第 ${i} 例形心非有限：${JSON.stringify(r)}`);
      assert(Number.isFinite(r.area) && r.area >= 0, `第 ${i} 例面积非法：${r.area}`);
    }
    near(ringAreaCentroid([[0, 0], [10, 0], [10, 10], [0, 10]]).area, 100, 1e-6, '数组形态面积');
    return `${cases.length} 种退化输入全部返回有限值`;
  });

  // ---------- 3. 领土聚合 ----------
  check('t6 面积加权：一个大陆 + 三块碎岛，标签必须落在大陆（不加权会被拽到碎岛）', () => {
    const items = [
      { key: 'A', points: rect(0, 0, 100, 100) },          // 面积 10000，中心 (50,50)
      { key: 'A', points: rect(500, 0, 1, 1) },            // 面积 1
      { key: 'A', points: rect(500, 2, 1, 1) },
      { key: 'A', points: rect(500, 4, 1, 1) },
      { key: 'B', points: rect(0, 300, 10, 10) },
    ];
    const agg = aggregateTerritories(items, (it) => it.key);
    const a = agg.get('A');
    eq(a.count, 4, 'A 的省份数');
    near(a.area, 10003, 1e-6, 'A 的总面积');
    assert(a.cx < 200, `面积加权失效：A 的质心被碎岛拽到 x=${a.cx}（未加权约 375）`);
    near(a.cx, 50.15, 0.5, 'A 的加权质心 x');
    near(a.cy, 50.2, 0.5, 'A 的加权质心 y');
    const b = agg.get('B');
    eq(b.count, 1, 'B 的省份数');
    near(b.cx, 5, 1e-6, 'B 的质心 x');
    return `A 质心 (${a.cx.toFixed(2)}, ${a.cy.toFixed(2)})，A 面积 ${a.area}，B 面积 ${b.area}`;
  });

  check('t7 聚合边界：key 为空 → 跳过；退化环不把质心拉向原点', () => {
    const agg = aggregateTerritories([
      { key: null, points: rect(0, 0, 100, 100) },
      { key: '', points: rect(0, 0, 100, 100) },
      { key: 'C', points: rect(400, 400, 20, 20) },        // 面积 400，中心 (410,410)
      { key: 'C', points: [{ x: 800, y: 800 }] },          // 退化：面积 0
    ], (it) => it.key);
    eq(agg.size, 1, '只有 C 被聚合');
    const c = agg.get('C');
    eq(c.count, 2, 'C 的省份数（退化环也计入数量）');
    near(c.area, 400, 1e-6, 'C 的总面积（退化环贡献 0）');
    // 退化环权重取 1（不是 0）→ 质心被 (800,800) 拉一点，但**绝不会**跳到原点附近
    assert(c.cx > 400 && c.cx < 800, `退化环把质心弄丢了：cx=${c.cx}`);
    return `C 质心 (${c.cx.toFixed(1)}, ${c.cy.toFixed(1)})，count=${c.count}`;
  });

  // ---------- 4. 文本选择 ----------
  check('t8 文本选择：province 档不画势力名；abbr 档无简称则回落全名（**绝不自动截断**）', () => {
    const p = { name: '甲午王朝', abbr: '甲午' };
    eq(labelTextFor(p, 'province'), '', 'province 档不该画势力名');
    eq(labelTextFor(p, 'polity'), '甲午王朝', 'polity 档用全名');
    eq(labelTextFor(p, 'abbr'), '甲午', 'abbr 档用简称');
    eq(labelTextFor({ name: '甲午王朝' }, 'abbr'), '甲午王朝', '无简称 → 回落全名');
    eq(labelTextFor({ name: '甲午王朝', abbr: '   ' }, 'abbr'), '甲午王朝', '空白简称 → 视为没填');
    eq(labelTextFor({ name: '' }, 'polity'), '', '无名 → 空串（调用方据此跳过绘制）');
    eq(labelTextFor(null, 'polity'), '', 'null → 空串');
    eq(labelTextFor(undefined, 'abbr'), '', 'undefined → 空串');
    const t = labelTextFor({ name: '甲午王朝' }, 'abbr');
    assert(t === '甲午王朝' && t !== '甲午', '回落时不许截断成前两字（那是机器臆造的名字）');
    return '全名/简称/回落/空值 7 例';
  });

  // ---------- 5. 屏上面积门槛 ----------
  check('t9 屏上面积门槛：非法缩放一律判否（绝不把标签画到不存在的位置）', () => {
    const area = LABEL_MIN_AREA_PX.province;
    eq(labelFitsOnScreen(area, 1, area), true, '恰好等于门槛 → 通过');
    eq(labelFitsOnScreen(area - 1, 1, area), false, '略小于门槛 → 不通过');
    eq(labelFitsOnScreen(area / 4, 2, area), true, '面积按 scale² 放大');
    eq(labelFitsOnScreen(area / 4, 1, area), false, '同一面积在更小缩放下不通过');
    for (const bad of [0, -1, NaN, Infinity, undefined, null]) {
      eq(labelFitsOnScreen(area * 100, bad, area), false, `缩放 ${String(bad)} 应判否`);
      eq(labelFitsOnScreen(bad, 1, area), false, `面积 ${String(bad)} 应判否`);
    }
    // 2026-12-30（问卷 1230-国名排布-EU4口径 S1=A）：EU4 口径 —— 势力名**不再设面积门槛**
    // （一省小国也要出名字），所以 LABEL_MIN_AREA_PX 只剩省门槛；polity 键已退场。
    eq(LABEL_MIN_AREA_PX.province, 900, '省门槛仍是 900px²');
    eq(LABEL_MIN_AREA_PX.polity, undefined, '势力名面积门槛已取消（EU4 口径）');
    return `省门槛 ${LABEL_MIN_AREA_PX.province}px² / 势力名无门槛`;
  });

  // ---------- 6. 占位省名（导出过滤器） ----------
  check('t10 占位省名：只认"程序起的名字"，真人起的名字一个都不许吞', () => {
    for (const s of ['新省份 1', '新省份1', '新省份', 'Province 12', 'province', 'feature_12',
      '未命名', '未命名省份', '(未命名)', '  ', '', null, undefined]) {
      eq(isPlaceholderProvinceName(s), true, `应判占位：${JSON.stringify(s)}`);
    }
    // 🔴 反向：这些是真名，过滤掉就是"用户的省名凭空消失"
    for (const s of ['新省份城', '长安', 'Province Road', '未命名之地', '新 省份', '阳台']) {
      eq(isPlaceholderProvinceName(s), false, `不该判占位：${JSON.stringify(s)}`);
    }
    return '12 个占位/空值 + 6 个真名反向';
  });

  // ---------- 7. C3：只显示已命名省（画布开关的纯函数落点） ----------
  check('t11 只看已命名省：占位名整层不画、真名一个不丢（画布与导出同一份判据）', () => {
    const { collectScenarioLabels } = SL;
    const prov = (id, name, x) => ({ id, name, rings: [{ kind: 'land', points: rect(x, 0, 1000, 1000) }] });
    const provinces = [
      prov('p1', '长安', 0), prov('p2', '新省份 12', 2000),
      prov('p3', 'feature_3', 4000), prov('p4', '', 6000),
    ];
    const base = { tier: 'province', scale: 1, ownerRefOf: () => null, polityOfEra: () => null };
    const all = collectScenarioLabels({ ...base, provinces });
    const named = collectScenarioLabels({ ...base, provinces, skipPlaceholderProvinces: true });
    eq(all.map((l) => l.text).join('|'), '长安|新省份 12|feature_3', '不过滤时三条都在（空名本来就不挂）');
    eq(named.map((l) => l.text).join('|'), '长安', '过滤后只剩真名');
    // 反向：这个开关说的是**省名**，势力名层一条都不该少
    const owned = {
      ...base, tier: 'polity',
      ownerRefOf: () => ({ owner: 'A', era: 0 }), polityOfEra: () => ({ id: 'A', name: '甲午王朝' }),
    };
    eq(collectScenarioLabels({ ...owned, provinces }).length,
      collectScenarioLabels({ ...owned, provinces, skipPlaceholderProvinces: true }).length,
      '势力名层不该被省名开关影响');
    return `全量 ${all.length} → 已命名 ${named.length}`;
  });

  // ---------- 8. C2：国名沿主轴转 + 超宽折行（labelOrient 纯函数） ----------
  check('t12 C2 主轴：细长环有走向、圆环不转、角度不倒写（|angle| ≤ 90°）', () => {
    // 1:10 的细长矩形（横着）→ 主轴贴 x 轴
    const wide = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 10 }, { x: 0, y: 10 }];
    const a1 = LO.principalAxisAngle(wide);
    assert(Math.abs(a1.angle) < 0.05, `横向细长条主轴应贴 0°：${a1.angle}`);
    assert(a1.elongation > 3, `细长比应 >3：${a1.elongation}`);
    // 竖着的细长条 → 主轴 ≈ ±90°
    const tall = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 100 }, { x: 0, y: 100 }];
    const a2 = LO.principalAxisAngle(tall);
    assert(Math.abs(Math.abs(a2.angle) - Math.PI / 2) < 0.05, `竖向主轴应贴 ±90°：${a2.angle}`);
    // 正方形 → 细长比 ≈ 1（不转）
    const sq = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }];
    const a3 = LO.principalAxisAngle(sq);
    assert(a3.elongation < 1.2, `正方形不该判为细长：${a3.elongation}`);
    // 脏输入不崩、不返回 NaN
    for (const bad of [null, [], [{ x: 1, y: 1 }], [{ x: NaN, y: 0 }, { x: 1, y: 1 }]]) {
      const r = LO.principalAxisAngle(bad);
      assert(Number.isFinite(r.angle) && Number.isFinite(r.elongation), `脏输入返回 NaN：${JSON.stringify(bad)}`);
    }
    return `${a1.elongation.toFixed(1)}× / ${a2.elongation.toFixed(1)}×`;
  });

  check('t13 C2 折行与旋转：放得下不折、超宽折两行、细长才转且夹在 ±45°', () => {
    // 放得下 → 一行、不转（圆形国）
    const short = LO.planPolityShape({ text: '甲午王朝', fontSize: 30, maxWidthPx: 500, axis: 0, elongation: 1 });
    eq(short.lines.length, 1, '放得下不该折行');
    eq(short.rotate, 0, '圆形国不该转');
    // 超宽 → 折两行（CJK 按字断）；每行都不超过限宽
    const long = LO.planPolityShape({ text: '西境联合总督区', fontSize: 40, maxWidthPx: 160, axis: 0, elongation: 1 });
    eq(long.lines.length, 2, '超宽应折成两行');
    assert(long.lines.join('') === '西境联合总督区', '折行不许丢字/改字');
    for (const l of long.lines) assert(LO.estimateTextWidth(l, 40) <= 160, `折完仍超宽：${l}`);
    // 词间空格优先断（英文名不被切在词中间）
    const en = LO.planPolityShape({ text: 'Grand Duchy of the North', fontSize: 20, maxWidthPx: 150, axis: 0, elongation: 1 });
    assert(en.lines.every((l) => !l.startsWith(' ')), '英文折行不该留前导空格');
    // 细长 → 转，且夹在 ±45°（2026-12-30 问卷 S1=A：EU4 一省国名贴形斜放，放宽到 ±45°）
    const rot = LO.planPolityShape({ text: '长条国', fontSize: 20, maxWidthPx: 500, axis: 0.9, elongation: 3 });
    assert(Math.abs(rot.rotate - Math.PI / 4) < 1e-9, `旋转应夹在 45°：${rot.rotate}`);
    const noRot = LO.planPolityShape({ text: '长条国', fontSize: 20, maxWidthPx: 500, axis: 0.5, elongation: 1.2 });
    eq(noRot.rotate, 0, '不够细长就不转（细长比 < 1.5）');
    const edgeRot = LO.planPolityShape({ text: '长条国', fontSize: 20, maxWidthPx: 500, axis: 0.2, elongation: 1.5 });
    assert(edgeRot.rotate !== 0, '细长比 1.5 起就该随形转');
    // 2026-11-29（参考图 20261129-03）：高瘦国土的国名竖排（法兰西那种），不横着转 90°
    const tall = LO.planPolityShape({ text: '法兰西', fontSize: 30, maxWidthPx: 500, axis: Math.PI / 2, elongation: 3 });
    eq(tall.vertical, true, '高瘦国土应竖排');
    eq(tall.lines.length, 3, '竖排 = 每字一行');
    eq(tall.rotate, 0, '竖排不旋转');
    return `折 ${long.lines.length} 行 / 旋转 ${(rot.rotate * 180 / Math.PI).toFixed(0)}° / 竖排 ${tall.lines.length} 字`;
  });

  check('t14 省名形状（节点二）：高瘦省竖排、扁宽省折两行、放得下不折、不旋转', () => {
    // 高瘦（高/宽 ≥1.6）且横排放不下 → 竖排，每字一行
    const tall = LO.planProvinceShape({ text: '青川', fontSize: 12, widthPx: 18, heightPx: 60 });
    eq(tall.vertical, true, '高瘦省该竖排');
    eq(tall.lines.length, 2, '竖排 = 每字一行');
    assert(tall.lines.join('') === '青川', '竖排不许丢字/改字');
    // 扁宽且超宽 → 折两行（横排）
    const flat = LO.planProvinceShape({ text: '西境原野', fontSize: 12, widthPx: 30, heightPx: 40 });
    eq(flat.vertical, false, '扁宽省不竖排');
    eq(flat.lines.length, 2, '超宽应折两行');
    // 放得下 → 一行
    const short = LO.planProvinceShape({ text: '青川', fontSize: 12, widthPx: 80, heightPx: 40 });
    eq(short.lines.length, 1, '放得下不该折');
    eq(short.vertical, false, '放得下不该竖排');
    eq(short.rotate, 0, '没有主轴就不转');
    // 2026-11-29（参考图 20261129-01）：省有走向 → 沿主轴倾斜（EU4 的省名随省形斜）
    const slanted = LO.planProvinceShape({
      text: '巴达霍斯', fontSize: 12, widthPx: 140, heightPx: 60, axis: 0.4, elongation: 2.5,
    });
    eq(slanted.vertical, false, '有走向但不高瘦 → 不竖排');
    assert(Math.abs(slanted.rotate - 0.4) < 1e-9, `省名应沿主轴倾斜：${slanted.rotate}`);
    // 细长但接近竖直（>60°）不横躺，交给竖排/不转
    const steep = LO.planProvinceShape({
      text: '青川原', fontSize: 12, widthPx: 30, heightPx: 120, axis: Math.PI / 2, elongation: 3,
    });
    eq(steep.vertical, true, '接近竖直且高瘦 → 竖排');
    eq(steep.rotate, 0, '竖排不旋转');
    // 脏输入不崩
    for (const bad of [null, {}, { text: '' }]) {
      const r = LO.planProvinceShape(bad);
      assert(Array.isArray(r.lines) && r.lines.length === 0, `脏输入应返回空 lines：${JSON.stringify(bad)}`);
    }
    return `竖排 ${tall.lines.length} 字 / 折 ${flat.lines.length} 行`;
  });

  check('t15 档位互斥（2026-11-29 用户定）：省名档只有省名、势力档只有势力名', () => {
    const prov = (id, name, x) => ({ id, name, rings: [{ kind: 'land', points: rect(x, 0, 1000, 1000) }] });
    const provinces = [prov('p1', '长安', 0), prov('p2', '洛阳', 2000)];
    const owned = {
      provinces, scale: 1,
      ownerRefOf: () => ({ owner: 'A', era: 0 }),
      polityOfEra: () => ({ id: 'A', name: '甲午王朝' }),
    };
    const zoomed = SL.collectScenarioLabels({ ...owned, tier: 'province' });
    assert(zoomed.length > 0, '省名档不该是空的');
    assert(zoomed.every((l) => l.kind === 'province'), '省名档里出现了势力名');
    const mid = SL.collectScenarioLabels({ ...owned, tier: 'polity' });
    assert(mid.length > 0, '势力档不该是空的');
    assert(mid.every((l) => l.kind === 'polity'), '势力档里出现了省名');
    const far = SL.collectScenarioLabels({ ...owned, tier: 'abbr' });
    assert(far.every((l) => l.kind === 'polity'), '简称档里出现了省名');
    return `省名档 ${zoomed.length} 条 / 势力档 ${mid.length} 条`;
  });

  check('t16 P1/P2：OBB 厚度 / 脊线 / 点在环内（字号与转弯的几何底座）', () => {
    // 100×20 的横条：主轴贴 x、长 100、厚 20
    const bar = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 20 }, { x: 0, y: 20 }];
    const obb = LO.obbOf(bar);
    assert(Math.abs(obb.length - 100) < 1e-6, `长应为 100：${obb.length}`);
    assert(Math.abs(obb.thickness - 20) < 1e-6, `厚应为 20：${obb.thickness}`);
    // 弯折的环（L 形）：脊线至少 3 点、不算直
    const bent = [
      { x: 0, y: 0 }, { x: 160, y: 0 }, { x: 160, y: 40 }, { x: 80, y: 40 },
      { x: 80, y: 140 }, { x: 0, y: 140 },
    ];
    const spine = LO.provinceSpine(bent);
    assert(spine.length >= 3, `弯环应出脊线：${spine.length}`);
    const straight = LO.spineStraightness(spine);
    assert(straight < 0.98, `L 形脊线不该是直线：${straight}`);
    // 点在内 / 在外
    eq(LO.pointInRing(50, 10, bar), true, '中心应在环内');
    eq(LO.pointInRing(150, 50, bar), false, '外侧不在环内');
    // 2026-11-29：内切点 + 局部厚度（用户「个别省名偏大、错位」）
    const an = LO.provinceAnchor(bar);
    eq(LO.pointInRing(an.x, an.y, bar), true, '内切点必须在省内');
    assert(an.r > 7 && an.r <= 10.5, `内切半径应≈10：${an.r}`);
    const g1 = LO.provinceGeometry(bar);
    const g2 = LO.provinceGeometry(bar);
    assert(g1 === g2, '同一顶点数组应命中几何缓存');
    assert(Math.abs(g1.obb.length - 100) < 1e-6, `几何 OBB 长：${g1.obb.length}`);
    // 退化输入不崩
    for (const bad of [null, [], [{ x: 1, y: 1 }]]) {
      const r = LO.obbOf(bad);
      assert(r.length === 0 && r.thickness === 0, `退化 OBB：${JSON.stringify(r)}`);
      assert(Array.isArray(LO.provinceSpine(bad)) && LO.provinceSpine(bad).length === 0, '退化脊线应为空');
    }
    return `OBB ${obb.length}×${obb.thickness} / 脊线 ${spine.length} 点（直度 ${straight.toFixed(2)}）`;
  });

  check('t17 势力名面积门槛已取消（EU4 口径 2026-12-30）：所有有领土的势力都进候选，不再“保底 24 个”', () => {
    const { collectScenarioLabels } = SL;
    const mkProv = (id, owner, size, ox) => ({
      id,
      name: '省' + id,
      rings: [{ kind: 'land', points: rect(ox, 0, size, size) }],
    });
    const ownerRefOf = (id) => ({ owner: 'P' + id, era: 0 });
    const polityOfEra = (era, owner) => ({ id: owner, name: '势力' + owner.slice(1) });
    const base = { tier: 'polity', ownerRefOf, polityOfEra };

    // ① 6 个“在整幅档会被旧面积门槛滤掉”的小势力（scale 0.01）→ 现在全部进候选（EU4：一省小国也出）
    const tiny = [];
    for (let i = 0; i < 6; i++) tiny.push(mkProv('p' + i, 'P' + i, 10, i * 20));
    const far = collectScenarioLabels({ ...base, scale: 0.01, provinces: tiny, polityNameFloor: true });
    eq(far.length, 6, '取消面积门槛后 6 个小势力都出候选');
    // ①b 旧的 polityNameFloor 开关已退场：传不传都不改变结果
    const farOff = collectScenarioLabels({ ...base, scale: 0.01, provinces: tiny, polityNameFloor: false });
    eq(farOff.length, 6, '旧的 polityNameFloor 开关已退场：不再改变结果');

    // ② 正常档：6 个势力（4 大 + 2 小）→ 全部出候选（旧口径只出 4 个）
    const mixed = [
      ...tiny.slice(0, 2),
      ...[0, 1, 2, 3].map((i) => mkProv('b' + i, 'B' + i, 100, 100 + i * 120)),
    ];
    const normal = collectScenarioLabels({ ...base, scale: 1, provinces: mixed });
    eq(normal.length, 6, '大小势力一律进候选（放不放得下交给标签层）');

    // ③ 30 个全太小 → 30 个都出（不再砍到 24）
    const many = [];
    for (let i = 0; i < 30; i++) many.push(mkProv('m' + i, 'M' + i, 10 + i, i * 20));
    const floor = collectScenarioLabels({ ...base, scale: 0.01, provinces: many });
    eq(floor.length, 30, '不再有 24 个上限');
    assert(floor.every((l) => l.kind === 'polity'), '只影响势力名层');
    return `小→6 / 正常→6 / 30 个→30`;
  });

  check('t18 旧国名保底门已退场（2026-12-30 EU4 口径）：模块不再导出 polityNameFloorFor / POLITY_NAME_FLOOR_MAX_RATIO', () => {
    eq(mod.polityNameFloorFor, undefined, 'polityNameFloorFor 已删除');
    eq(mod.POLITY_NAME_FLOOR_MAX_RATIO, undefined, 'POLITY_NAME_FLOOR_MAX_RATIO 已删除');
    return '保底门与“<4 个才补”逻辑随面积门槛一起退场';
  });

  // ---------- 8. 国名可用宽度（2026-12-07） ----------
  check('t19 国名可用宽度用真实包围盒，不用 sqrt(面积) 估（方形国土被估小 → 两字被迫折行 → 更越界）', () => {
    // 方形国土 100×100：面积 10000，sqrt=100（恰好等于真实宽）。
    const square = aggregateTerritories([{ key: 'S', points: rect(0, 0, 100, 100) }], (it) => it.key).get('S');
    near(square.bboxW, 100, 1e-6, '方形 100×100 的 bboxW');
    near(square.bboxH, 100, 1e-6, '方形 100×100 的 bboxH');
    // 🔴 反向（这才是 bug 的形状）：宽 300、高 10 的长条。
    //    面积 3000 → sqrt≈54.8，比真实宽 300 小 5.5 倍；拿它当可用宽度，
    //    「金沙江原」这种 4 字国名会被判放不下 → 折成两行 → 高翻倍，反而越出 10 高的国土。
    const bar = aggregateTerritories([{ key: 'B', points: rect(0, 0, 300, 10) }], (it) => it.key).get('B');
    near(bar.bboxW, 300, 1e-6, '长条 300×10 的 bboxW 必须是真实宽 300');
    near(bar.bboxH, 10, 1e-6, '长条 300×10 的 bboxH');
    const bySqrt = Math.sqrt(bar.area);
    assert(bar.bboxW > bySqrt * 2,
      `判据没咬住：bboxW=${bar.bboxW} 与 sqrt(面积)=${bySqrt.toFixed(1)} 差不多，等于又退回估法`);
    // 多省拼成的国土：包围盒取并集（不是单个省的框，也不是质心框）
    const union = aggregateTerritories([
      { key: 'U', points: rect(0, 0, 20, 20) },
      { key: 'U', points: rect(180, 40, 20, 20) },
    ], (it) => it.key).get('U');
    near(union.bboxW, 200, 1e-6, '两省并集 bboxW（0→200）');
    near(union.bboxH, 60, 1e-6, '两省并集 bboxH（0→60）');
    // 非法/退化输入不许给 NaN（NaN 会让 maxWidthPx 变 NaN → fillText 静默不画）
    for (const bad of [{ key: 'E', points: [] }, { key: 'E', points: null }, { key: 'E' }]) {
      const e = aggregateTerritories([bad], (it) => it.key).get('E');
      eq(e.bboxW, 0, '没有有效顶点 → bboxW 必须是 0（调用方据此回退），不许 NaN');
      eq(e.bboxH, 0, '没有有效顶点 → bboxH 必须是 0');
    }
    // 顶点写成数组形式也要认（数据来自 JSON，历史上两种都出现过）
    const arr = aggregateTerritories([{ key: 'P', points: [[0, 0], [50, 0], [50, 30], [0, 30]] }], (it) => it.key).get('P');
    near(arr.bboxW, 50, 1e-6, '数组顶点 [x,y] 的 bboxW');
    near(arr.bboxH, 30, 1e-6, '数组顶点 [x,y] 的 bboxH');
    return `方形 100/长条 300>2×${bySqrt.toFixed(0)}/并集 200×60/退化 0/数组顶点 50×30`;
  });

  // ---------- 9. 国名描边（2026-12-07 用户裁决） ----------
  check('t20 国名必须有描边，且限制在"细而淡"的区间（不许关掉、不许变成粗白框）', () => {
    const S = mod.POLITY_LABEL_STYLE;
    assert(S && S.stroke, 'POLITY_LABEL_STYLE.stroke 必须存在（缺了这个键 = 样式漂移）');
    // 🔴 主判据：描边必须是开的。2026-11-29 我照参考图判"EU4 国名是纯墨字无描边"把它关掉了（3ef92ac），
    //    一个月后才被用户发现「势力名的文字描边全部离奇消失，又是一次退化」。
    //    2026-12-07 用户明确：「国名本来就应该有描边啊？」—— 这条从此钉死。
    eq(S.stroke.enabled, true, '国名描边必须是开的 —— 用户 2026-12-07 裁决，关掉就是退化');

    // 反向：不许超出"细而淡"——宽了会读成一圈白框（这正是当年关掉它的错误理由，但正确做法是调细，不是关掉）
    assert(Number.isFinite(S.stroke.width), 'stroke.width 必须是有限数');
    assert(S.stroke.width > 0, `stroke.width 必须 > 0，实际 ${S.stroke.width}`);
    assert(S.stroke.width <= 2.5, `stroke.width=${S.stroke.width} 太粗（>2.5 会读成白框），应调细而不是关掉`);
    assert(S.stroke.width >= 0.8, `stroke.width=${S.stroke.width} 太细（<0.8 在深色国土上等于没有）`);

    // 颜色必须带 alpha 且不是纯白：参考图口径是"浅米色、半透明"，纯白 0.9+ 就是白框
    const c = String(S.stroke.color || '');
    const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)/.exec(c);
    assert(m, `stroke.color 必须是 rgb()/rgba()，实际 ${JSON.stringify(c)}`);
    const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const alpha = m[4] === undefined ? 1 : Number(m[4]);
    const isNearWhite = r >= 240 && g >= 240 && b >= 240;
    assert(!(isNearWhite && alpha >= 0.8),
      `stroke.color=${c} 是"纯白 + 高不透明"= 白框，与"浅米细边"口径相反`);

    return `enabled=${S.stroke.enabled} / ${S.stroke.width}px / ${c}`;
  });

  check('t21 同名国名跨 era 合并：同一势力身份只出一条，keyAliases 保留旧手工覆盖 key', () => {
    const { collectScenarioLabels } = SL;
    const mk = (id, x) => ({ id, name: '省' + id, rings: [{ kind: 'land', points: rect(x, 0, 1000, 1000) }] });
    const provinces = [mk('p1', 0), mk('p2', 1200), mk('p3', 2400)];
    // p1 来自上一代（事件未落定），p2/p3 属于本代；两份剧本复用同一 polity id（示例世界写法）
    const eraOf = { p1: { owner: 'X', era: 0 }, p2: { owner: 'X', era: 1 }, p3: { owner: 'Y', era: 1 } };
    const out = collectScenarioLabels({
      provinces, tier: 'polity', scale: 1,
      ownerRefOf: (id) => eraOf[id],
      polityOfEra: (era, owner) => ({ id: owner, name: owner === 'X' ? '金原' : '金安' }),
    });
    eq(out.length, 2, '同一 owner 跨 era 应合并为一条（不再一大一小两条金原）');
    const x = out.find((l) => l.owner === 'X');
    assert(x && x.text === '金原', '合并后的文本应为金原');
    eq(x.key, 'polity:0|X', '落库 key 取最小 era（兼容 era0 手工覆盖）');
    assert(Array.isArray(x.keyAliases) && x.keyAliases.includes('polity:0|X') && x.keyAliases.includes('polity:1|X'),
      `keyAliases 应包含两个旧 key：${JSON.stringify(x.keyAliases)}`);
    return `2 条（金原 1 条合并） aliases=${x.keyAliases.length}`;
  });

  check('t22 省名描边恢复老图口径：开启、宽 ≥1.6px、浅米色半透明（描边太细 = 退化）', () => {
    const P = mod.PROVINCE_LABEL_STYLE;
    assert(P && P.stroke, 'PROVINCE_LABEL_STYLE.stroke 必须存在');
    eq(P.stroke.enabled, true, '省名描边必须开启（老图 存档1205.png 明明有描边）');
    assert(Number.isFinite(P.stroke.width) && P.stroke.width >= 1.6 && P.stroke.width <= 3.2,
      `省名描边宽=${P.stroke.width} 应落在老图 1.6px 档（不再被收到 1.0）`);
    const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)/.exec(String(P.stroke.color || ''));
    assert(m, `省名描边色应是 rgba：${P.stroke.color}`);
    const a = m[4] === undefined ? 1 : Number(m[4]);
    assert(a >= 0.6, `省名描边透明度=${a} 太低（0.45 就是用户说的太细看不见）`);
    return `enabled=${P.stroke.enabled} / ${P.stroke.width}px / alpha=${a}`;
  });

  check('t23 远看国名：视口外省环不进 containment 列表，但仍计入领土面积/形心', () => {
    const { collectScenarioLabels } = SL;
    const mk = (id, x) => ({ id, name: '省' + id, rings: [{ kind: 'land', points: rect(x, 0, 100, 100) }] });
    const provinces = [mk('p1', 0), mk('p2', 1000)];
    const out = collectScenarioLabels({
      provinces, tier: 'polity', scale: 1,
      rect: { minX: -1, minY: -1, maxX: 200, maxY: 200 },
      ownerRefOf: () => ({ owner: 'A', era: 0 }),
      polityOfEra: () => ({ id: 'A', name: '甲午王朝' }),
    });
    eq(out.length, 1, '应出一条国名');
    const c = out[0];
    eq(c.rings.length, 1, '视口外的省环不应进入 containment 判定列表');
    assert(Math.abs(c.area - 20000) <= 1, `国名面积应聚合两省=20000，实际 ${c.area}`);
    return `out=${out.length} rings=${c.rings.length} area=${Math.round(c.area)}`;
  });

  // ---------- 汇总 ----------
  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? '  ✓' : '  ✗'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) {
    console.error('\n失败：');
    for (const f of failed) console.error(`  · ${f.name}: ${f.detail}`);
    process.exit(1);
  }
}

main().catch((e) => { console.error('用例异常：', e); process.exit(1); });
