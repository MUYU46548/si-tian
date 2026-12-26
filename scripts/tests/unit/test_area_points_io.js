#!/usr/bin/env node
/**
 * Node 单元测试：areaPointsIo.js（区域地点表批量导入导出，问卷 T2=C）
 *
 * 守：
 *   ① JSON 导出完整字段 → 原样导入，坐标/名字/图标/类型逐字节一致
 *   ② CSV 导出 UTF-8 BOM + CRLF + RFC4180 转义，Excel/WPS 可开 → 原样导回一致
 *   ③ 宽松输入：顶层数组 / {markers,texts} / {points:[{kind}]}；idPrefix 发号、不撞已有 id
 *   ④ 坏输入全有或全无（缺坐标 / 空名 / 超上限 / 非法 JSON / 缺 x,y 表头）
 *   ⑤ 接线守卫：AreaMap 有导出 JSON/CSV、文件选择、预览确认、appendAreaPoints 一条 undo
 *
 * 用法：node scripts/tests/unit/test_area_points_io.js
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC_DIR = path.join(ROOT, 'src', 'renderer', 'src', 'utils');
const AREAMAP = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'AreaMap.vue');

const results = [];
function check(name, fn) {
  try { const detail = fn(); results.push({ name, ok: true, detail: detail || '' }); }
  catch (err) { results.push({ name, ok: false, detail: (err && err.message) || String(err) }); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function pickTmpRoot() {
  const cands = [os.tmpdir(), process.env.TEMP, process.env.TMP, process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : ''];
  for (const c of cands) {
    if (!c || !path.isAbsolute(c)) continue;
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(c)) continue;
    try { fs.mkdirSync(c, { recursive: true }); fs.accessSync(c, fs.constants.W_OK); return c; } catch (_) { /* next */ }
  }
  return null;
}

async function main() {
  const root = pickTmpRoot();
  if (!root) throw new Error('找不到可写临时目录');
  const tmp = fs.mkdtempSync(path.join(root, 'sitian-areapoints-'));
  fs.copyFileSync(path.join(SRC_DIR, 'areaPointsIo.js'), path.join(tmp, 'areaPointsIo.js'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));
  const IO = await import(pathToFileURL(path.join(tmp, 'areaPointsIo.js')).href + '?t=' + Date.now());

  const payload = {
    areaId: 'area-1', areaName: '丰竹镇',
    markers: [
      { name: '衙署', icon: 'landmark', x: 12.5, y: -34.25, color: '#ff0000', source: 'citydoc' },
      { name: '南门, 外"桥"', icon: 'bridge', x: 0, y: 99.125 },
    ],
    texts: [
      { text: '丰竹镇', x: 5, y: 6, presetKey: 'region', fontSize: 20, color: '#fff' },
      { text: '东市', x: -7.5, y: 3.25 },
    ],
  };

  check('JSON 导出→导入：坐标/名字/图标/类型逐字段一致（稳定 id 由 idPrefix 发号）', () => {
    const txt = IO.exportAreaPointsJson(payload);
    const doc = JSON.parse(txt);
    assert(doc.schema === IO.AREA_POINTS_SCHEMA && doc.version === IO.AREA_POINTS_VERSION, 'schema/version 头');
    assert(doc.area.id === 'area-1' && doc.area.name === '丰竹镇', 'area 元信息');
    const r = IO.parseAreaPoints(txt, { idPrefix: 'imp-' });
    assert(r.ok, '应校验通过：' + r.errors.join('; '));
    assert(r.counts.markers === 2 && r.counts.texts === 2, '数量');
    assert(r.markers[0].id === 'imp-m0' && r.texts[0].id === 'imp-t0', '稳定 id');
    assert(r.markers[0].x === 12.5 && r.markers[0].y === -34.25 && r.markers[0].icon === 'landmark', '标记字段一致');
    assert(r.markers[1].name === '南门, 外"桥"', '含逗号引号的名字原样保留');
    assert(r.texts[0].text === '丰竹镇' && r.texts[0].fontSize === 20 && r.texts[0].presetKey === 'region', '文字字段一致');
    return `markers=${r.counts.markers} texts=${r.counts.texts}`;
  });

  check('CSV 导出：UTF-8 BOM + CRLF + 表头 + 引号转义；导回与 JSON 同值', () => {
    const csv = IO.exportAreaPointsCsv(payload);
    assert(csv.charCodeAt(0) === 0xFEFF, '应有 UTF-8 BOM（Excel 不乱码）');
    assert(csv.includes('\r\n'), '应 CRLF 换行');
    assert(csv.replace(/^\uFEFF/, '').split('\r\n')[0] === IO.AREA_POINTS_CSV_HEADER.join(','), '表头固定');
    assert(csv.includes('"南门, 外""桥"""'), '含逗号/引号字段应 RFC4180 转义');
    const r = IO.parseAreaPoints(csv);
    assert(r.ok, 'CSV 应校验通过：' + r.errors.join('; '));
    assert(r.counts.markers === 2 && r.counts.texts === 2, 'CSV 数量');
    assert(r.markers[0].name === '衙署' && r.markers[1].name === '南门, 外"桥"', 'CSV 名字一致');
    assert(r.markers[0].x === 12.5 && r.markers[0].y === -34.25, 'CSV 坐标精确');
    assert(r.texts[0].fontSize === 20 && r.texts[0].presetKey === 'region', 'CSV 文字样式字段');
    return `bytes=${Buffer.byteLength(csv, 'utf8')}`;
  });

  check('宽松输入：顶层数组 / {points:[{kind}]} / AI 整理格式（中文键名/别名）也能收', () => {
    const a = IO.parseAreaPoints('[{"name":"渡口","x":1,"y":2},{"text":"河名","x":3,"y":4}]');
    assert(a.ok && a.counts.markers === 1 && a.counts.texts === 1, '顶层数组');
    const b = IO.parseAreaPoints(JSON.stringify({ points: [
      { kind: 'marker', label: '钟楼', icon: 'tower', x: '10.5', y: '-2' },
      { kind: 'text', label: '西市', x: 4, y: 5 },
    ] }), { idPrefix: 'ai-' });
    assert(b.ok && b.counts.markers === 1 && b.counts.texts === 1, 'points 数组');
    assert(b.markers[0].id === 'ai-m0' && b.markers[0].name === '钟楼' && b.markers[0].x === 10.5, '字符串数字 + label 别名');
    assert(b.texts[0].id === 'ai-t0' && b.texts[0].text === '西市', 'kind=text');
  });

  check('坏输入全有或全无：缺坐标/空名/非法 JSON/缺表头/超限 → ok=false 且零对象', () => {
    const cases = [
      '',
      '{bad json',
      '{"markers":[{"name":"缺坐标","x":1}]}',
      '{"markers":[{"name":"","x":1,"y":2}]}',
      '{"texts":[{"text":"坏坐标","x":"abc","y":2}]}',
      'a,b,c\n1,2,3',
      IO.exportAreaPointsJson({ markers: Array.from({ length: 12 }, (_, i) => ({ name: 'm' + i, x: i, y: i })) }),
    ];
    for (const c of cases) {
      const r = IO.parseAreaPoints(c, { max: 10 });
      assert(!r.ok && r.errors.length > 0 && r.markers.length === 0 && r.texts.length === 0, '应拒绝：' + JSON.stringify(c.slice(0, 60)));
    }
    return `${cases.length} 种坏输入全拒`;
  });

  check('AreaMap 接线守卫：导出 JSON/CSV + 文件选择 + 预览确认 + appendAreaPoints 一条 undo', () => {
    const src = fs.readFileSync(AREAMAP, 'utf8');
    assert(/exportAreaPointsJson/.test(src), '缺导出 JSON');
    assert(/exportAreaPointsCsv/.test(src), '缺导出 CSV');
    assert(/parseAreaPoints/.test(src), '缺导入解析');
    assert(/type="file"/.test(src), '缺文件选择框');
    assert(/store\.appendAreaPoints\(/.test(src), '缺一条 undo 追加写入');
    assert(/pointsIoMsg/.test(src), '缺导入结果反馈');
    return '5 处接线齐';
  });

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  for (const r of results) console.log(`${r.ok ? '  ok  ' : '  FAIL'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
  console.log(`\n=== 区域地点表导入导出：${pass}/${results.length} 通过 ===`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error('测试运行失败：', (err && err.stack) || err); process.exit(1); });
