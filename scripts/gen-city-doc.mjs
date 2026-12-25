#!/usr/bin/env node
/**
 * scripts/gen-city-doc.mjs —— 城市文档（cityDoc）生成 + 静态底稿预览
 *
 * 做什么：
 *   1) 用产品生成器 cityPlan.generateCityBlocks → cityDoc（utils/cityDoc.js）
 *   2) 校验（validateCityDoc）并落盘 JSON（可存盘/可回灌）
 *   3) 写一个最小预览页 preview.html（用产品渲染器 utils/cityDocRender.js 画底稿）
 *
 * 用法：
 *   node scripts/gen-city-doc.mjs [--seed aurelia] [--extent 300] [--out build/round-1222-citydoc]
 * 预览：在仓库根起静态服务后打开 <out>/preview.html（如 python -m http.server 8765）
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { generateCityDoc, validateCityDoc, cityDocStats } from '../src/renderer/src/utils/cityDoc.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const seed = arg('seed', 'aurelia');
const extent = Number(arg('extent', '300')) || 300;
const roadSep = Number(arg('roadsep', '60')) || 60;
const outDir = path.resolve(ROOT, arg('out', 'build/round-1222-citydoc'));

const doc = generateCityDoc({ seed, extent, roadSep });
const v = validateCityDoc(doc);
if (!v.ok) {
  console.error('cityDoc 校验失败：');
  for (const e of v.errors) console.error('  - ' + e);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const docPath = path.join(outDir, 'city-doc.json');
fs.writeFileSync(docPath, JSON.stringify(doc, null, 1));

const stats = cityDocStats(doc);
console.log('cityDoc:', docPath, `(${fs.statSync(docPath).size} bytes)`);
console.log('stats:', JSON.stringify(stats));

const html = `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>cityDoc 底稿 · ${seed}</title>
<style>html,body{margin:0;background:#f2efe7}canvas{display:block;width:1200px;height:1200px}</style></head>
<body><canvas id="c" width="1200" height="1200"></canvas>
<script type="module">
import { drawCityDoc, fitCityDocView } from '/src/renderer/src/utils/cityDocRender.js';
const doc = await (await fetch('./city-doc.json')).json();
const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const view = fitCityDocView(doc, cv.width, cv.height, 24);
drawCityDoc(ctx, doc, view);
window.__done = true;
</script></body></html>`;
fs.writeFileSync(path.join(outDir, 'preview.html'), html);
console.log('preview:', path.join(outDir, 'preview.html'));
