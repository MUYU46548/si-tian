#!/usr/bin/env node
// 从 vendor/ofmp/name-generator 的拉丁地名（GeoNames，CC BY 4.0）生成「西式音译」词库。
//
// 用法：node scripts/extract-ofmp-translit.mjs           # 重写 src/renderer/src/galaxy/translitLexicon.js
//       node scripts/extract-ofmp-translit.mjs --check  # 只比对（差异 → 非 0 退出）
//
// 口径（2026-12-29 · G1 星图工坊 2.0）：
//   · 词源：OFMP 拉丁地名生成器 5 个风格（english / french / italian / germanic-nordic / spanish-portuguese），
//     3 个固定种子各 150 条 → 拆词 → 规则音译 → 2~5 个汉字的音译串（去重、保序，确定性）；
//   · 只在**构建期**读 vendor：产品运行时不 import vendor（渲染层只拿静态数组 → 首屏不背词库）；
//   · 生成产物 = 纯数据模块 `src/renderer/src/galaxy/translitLexicon.js`（同 ofmpStyles.js 的路数）；
//   · 许可：GeoNames CC BY 4.0（THIRD_PARTY_NOTICES.md §9 已登记 OFMP name-generator 整包）。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OFMP = path.join(ROOT, 'vendor', 'ofmp', 'name-generator');
const OUT = path.join(ROOT, 'src', 'renderer', 'src', 'galaxy', 'translitLexicon.js');

const STYLES = ['english', 'french', 'italian', 'germanic-nordic', 'spanish-portuguese'];
const SEEDS = [101, 202, 303];
const PER_STYLE = 150;

// ── 规则音译表（拉丁 → 中文音译）────────────────────────────────────────────
const SYL = {
  a: '阿', e: '埃', i: '伊', o: '奥', u: '乌',
  ba: '巴', be: '贝', bi: '比', bo: '博', bu: '布',
  ca: '卡', ce: '塞', ci: '西', co: '科', cu: '库',
  cha: '查', che: '切', chi: '奇', cho: '乔', chu: '丘',
  da: '达', de: '德', di: '迪', do: '多', du: '杜',
  fa: '法', fe: '费', fi: '菲', fo: '福', fu: '富',
  ga: '加', ge: '格', gi: '吉', go: '戈', gu: '古',
  ha: '哈', he: '赫', hi: '希', ho: '霍', hu: '胡',
  ja: '贾', je: '杰', ji: '吉', jo: '乔', ju: '朱',
  ka: '卡', ke: '克', ki: '基', ko: '科', ku: '库',
  la: '拉', le: '莱', li: '利', lo: '洛', lu: '卢',
  ma: '马', me: '梅', mi: '米', mo: '莫', mu: '穆',
  na: '纳', ne: '内', ni: '尼', no: '诺', nu: '努',
  pa: '帕', pe: '佩', pi: '皮', po: '波', pu: '普',
  qua: '夸', que: '克', qui: '基',
  ra: '拉', re: '雷', ri: '里', ro: '罗', ru: '鲁',
  sa: '萨', se: '塞', si: '西', so: '索', su: '苏',
  sha: '沙', she: '谢', shi: '希', sho: '肖', shu: '舒',
  ta: '塔', te: '特', ti: '蒂', to: '托', tu: '图',
  tha: '萨', the: '瑟', thi: '西', tho: '索', thu: '苏',
  va: '瓦', ve: '维', vi: '维', vo: '沃', vu: '武',
  wa: '瓦', we: '韦', wi: '威', wo: '沃', wu: '伍',
  xa: '萨', xe: '泽', xi: '西', xo: '索', xu: '苏',
  ya: '亚', ye: '耶', yi: '伊', yo: '约', yu: '尤',
  za: '扎', ze: '泽', zi: '齐', zo: '佐', zu: '祖',
  ai: '艾', ay: '艾', ee: '伊', ea: '伊', ei: '艾', ey: '艾', ie: '伊', oa: '奥', oo: '乌',
  ou: '奥', ow: '奥', oy: '奥伊', au: '奥', aw: '奥', eu: '尤', ew: '尤', ui: '伊',
  tion: '申', sion: '申', ture: '彻', cious: '舍斯', ous: '斯',
};
// 常见地名后缀（先剥后缀再按音节表走 → 结尾读起来像地名）
const END = [
  ['ville', '维尔'], ['burgh', '堡'], ['burg', '堡'], ['berg', '贝格'], ['ford', '福德'], ['field', '菲尔德'],
  ['wood', '伍德'], ['land', '兰'], ['shire', '郡'], ['dale', '代尔'], ['mouth', '茅斯'], ['port', '波特'],
  ['stead', '斯特德'], ['worth', '沃思'], ['thorpe', '索普'], ['holm', '霍姆'], ['ham', '汉姆'],
  ['chester', '切斯特'], ['cester', '斯特'], ['ton', '顿'], ['ley', '利'], ['by', '比'], ['le', '尔'],
];
const ONE = {
  b: '布', c: '克', d: '德', f: '弗', g: '格', h: '赫', j: '吉', k: '克', l: '尔', m: '姆',
  n: '恩', p: '普', q: '克', r: '尔', s: '斯', t: '特', v: '夫', w: '乌', x: '克斯', y: '伊', z: '兹',
};

function tidy(s) {
  return s.replace(/(.)\1+/g, '$1');
}

/** 一个拉丁词 → 中文音译串（纯规则、无随机） */
export function translitWord(w0) {
  let s = w0.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
  if (s.length < 3) return '';
  s = s.replace(/([bcdfghjklmnpqrstvwxz])\1+/g, '$1');
  let tail = '';
  for (const [suf, zh] of END) {
    if (s.length > suf.length + 1 && s.endsWith(suf)) { tail = zh; s = s.slice(0, -suf.length); break; }
  }
  // 词尾不发音的 e（home → hom；prove → prov）
  if (s.length > 3 && s.endsWith('e') && !/[aeiouy]e$/.test(s)) s = s.slice(0, -1);
  let out = '';
  let i = 0;
  while (i < s.length) {
    let hit = null;
    for (let len = 4; len >= 1; len--) {
      const seg = s.slice(i, i + len);
      if (SYL[seg]) { hit = [seg, SYL[seg]]; break; }
      if (len === 1 && ONE[seg]) { hit = [seg, ONE[seg]]; break; }
    }
    if (hit) { out += hit[1]; i += hit[0].length; } else i += 1;
  }
  return tidy(out + tail);
}

function loadOfmp() {
  const sb = { console };
  sb.window = sb;
  sb.globalThis = sb;
  vm.createContext(sb);
  for (const f of ['js/random.js', 'js/scorer.js', 'js/latin-generator.js']) {
    vm.runInContext(fs.readFileSync(path.join(OFMP, f), 'utf8'), sb, { filename: f });
  }
  for (const f of STYLES) {
    vm.runInContext(fs.readFileSync(path.join(OFMP, 'data', `latin-${f}.js`), 'utf8'), sb, { filename: `latin-${f}.js` });
  }
  return new sb.LatinPlaceNameGeneratorModule.LatinPlaceNameGenerator(sb.LatinPlaceData);
}

function build() {
  const gen = loadOfmp();
  const words = new Set();
  for (const style of STYLES) {
    for (const seed of SEEDS) {
      for (const n of gen.generate({ style, count: PER_STYLE, seed })) {
        for (const p of String(n).split(/[\s'’.-]+/).filter(Boolean)) words.add(p.toLowerCase());
      }
    }
  }
  const seen = new Set();
  const names = [];
  for (const w of words) {
    if (w.replace(/[^a-z]/g, '').length < 4) continue;
    const zh = translitWord(w);
    if (!/^[\u4e00-\u9fff]{2,5}$/.test(zh) || seen.has(zh)) continue;
    seen.add(zh);
    names.push(zh);
  }
  return names;
}

export function renderModule(names) {
  const lines = [];
  lines.push('// galaxy/translitLexicon.js —— 西式音译词库（2026-12-29 · G1 星图工坊 2.0）');
  lines.push('//');
  lines.push('// 词源：vendor/ofmp/name-generator 拉丁地名（GeoNames，CC BY 4.0；THIRD_PARTY_NOTICES.md §9）');
  lines.push('//   styles: english / french / italian / germanic-nordic / spanish-portuguese · seeds 101/202/303 · 150 条/批');
  lines.push('// 做法：拆词 → 规则音译（拉丁音节表 + 地名后缀表）→ 2~5 个汉字的音译串（去重保序）。');
  lines.push('// 🔴 由 scripts/extract-ofmp-translit.mjs 生成 —— 不要手改；改表/换词源请重跑脚本。');
  lines.push('// 运行时只 import 这个数组：不读 vendor、不碰网络，同 seed 同图（生成器用独立 nameRng 从池里挑）。');
  lines.push(`export const TRANSLIT_NAMES = [`);
  for (let i = 0; i < names.length; i += 12) {
    lines.push('  ' + names.slice(i, i + 12).map((n) => `'${n}'`).join(', ') + ',');
  }
  lines.push('];');
  lines.push('');
  return lines.join('\n');
}

function main() {
  const names = build();
  const text = renderModule(names);
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (cur !== text) {
      console.error(`translitLexicon.js 与词源不一致（当前 ${cur.length} 字节 / 期望 ${text.length} 字节）→ 重跑脚本`);
      process.exit(1);
    }
    console.log(`translitLexicon.js 一致：${names.length} 条`);
    return;
  }
  fs.writeFileSync(OUT, text, 'utf8');
  console.log(`已写 ${path.relative(ROOT, OUT)}：${names.length} 条音译名（${text.length} 字节）`);
  console.log('样例：' + names.slice(0, 20).join(' / '));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
