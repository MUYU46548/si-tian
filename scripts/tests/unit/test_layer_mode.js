#!/usr/bin/env node
/**
 * Node 单元测试：**地图图层**（2026-12-09）
 *
 * 判据来源是用户 2026-12-09 的三条裁决（`log_20261208144457_syiwte` 的“下一步”）：
 *   ① 按 EU4 铺 6~8 套；③ 政治与地形“不能同时出现、不见彼此，但**随时可以切换**”。
 * 第 ② 条（分层设色 / 海岸浅滩 / 河流 / 湖泊“看起来都不错”）落到本用例的 b 组：
 * **陆地取色一个像素都不许变**，只修海面那圈矩形框。
 *
 * 守四件事：
 *   a. 图层清单（`scenario/layerMode.js`）：id 集合 = `rasterLayer` 的取值集合、有分组、
 *      名字是人话（不含工程术语）、未知值回落到政治档（不为空白）；**接线**：下拉框与状态栏
 *      都从这一份取，谁也不许自己再写一套选项；
 *   b. 地形图层海面**向平海收敛**：最亮减最暗 ≤ 40 色阶（旧口径 187），
 *      且远海 = 画布底色 `FLAT_SEA_RGB`（否则包围盒边缘又是一道矩形框）；
 *   c. **别的档位零变化**：政治档（landAsSea）/ 气温 / 降水在开关前后取色逐格相同；
 *   d. 反例探针：关掉 `seaConverge` → b 组必须复现旧口径的宽跨度（证明判据有判别力）。
 *
 * 用法：node scripts/tests/unit/test_layer_mode.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src', 'renderer', 'src');
const SCENARIO = path.join(SRC, 'scenario');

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
function readText(p) { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); }

async function main() {
  // ── 临时目录：把要 import 的纯模块摘出来（与既有单测同一手法，避免整棵依赖树）──
  // 目录结构与源码一致（`scenario/layerMode.js` + `utils/heightmapRaster.js`），
  // 这样 `layerMode.js` 里那句 `from '../utils/heightmapRaster'` 原样就能解析 ——
  // 少一次路径改写就少一处“搬过去才发现路径不对”。
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sitian-layer-mode-'));
  fs.mkdirSync(path.join(tmp, 'scenario'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'utils'), { recursive: true });
  // heightmapRaster 的依赖：heightmapChannels / seaDepth / landmassRelief / popThemeDefs
  for (const f of ['heightmapChannels.js', 'seaDepth.js', 'landmassRelief.js', 'popThemeDefs.js']) {
    fs.copyFileSync(path.join(SRC, 'utils', f), path.join(tmp, 'utils', f));
  }
  // heightmapRaster 里的 import 带 `./` 前缀且**省略了 .js**（Vite 能解析、Node 不能）——
  // 抄 `test_terrain_height_distribution.js` 的老办法：搬进同一层时把扩展名补齐。
  const fixSpec = (src) => src.replace(/from '(\.{1,2}\/[^']+)'/g,
    (all, spec) => (spec.endsWith('.js') ? all : `from '${spec}.js'`));
  fs.writeFileSync(path.join(tmp, 'scenario', 'layerMode.js'),
    fixSpec(readText(path.join(SCENARIO, 'layerMode.js'))));
  fs.writeFileSync(path.join(tmp, 'utils', 'heightmapRaster.js'),
    fixSpec(readText(path.join(SRC, 'utils', 'heightmapRaster.js'))));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ type: 'module' }));

  const L = await import(pathToFileURL(path.join(tmp, 'scenario', 'layerMode.js')).href);
  const HR = await import(pathToFileURL(path.join(tmp, 'utils', 'heightmapRaster.js')).href);

  // ══════════════════════════════════════════════════════════════════════
  // a. 图层清单
  // ══════════════════════════════════════════════════════════════════════
  check('a1 清单：id 集合与 ScenarioMap 的默认值/传值对得上（17 档，含 none、人文两档与自然地理专题八档）', () => {
    const ids = L.LAYER_IDS.slice().sort();
    assert(ids.join(',') === ['agri', 'basin', 'biome', 'culture', 'habitability', 'height', 'koppen', 'landsea', 'none', 'popcap', 'prec', 'religion', 'satellite', 'soil', 'temp', 'terrain', 'veg'].join(','),
      '图层 id 集合变了：' + ids.join(','));
    const sm = readText(path.join(SRC, 'components', 'ScenarioMap.vue'));
    assert(/const rasterLayer = ref\('landsea'\)/.test(sm), 'ScenarioMap 的默认图层不再是 landsea');
    return ids.join(' / ');
  });

  check('a2 清单：每档都有 name/short/group/title，且分组不空', () => {
    for (const m of L.LAYER_MODES) {
      for (const k of ['id', 'name', 'short', 'group', 'title']) {
        assert(typeof m[k] === 'string' && m[k].length, `${m.id} 缺 ${k}`);
      }
      assert(m.short.length <= m.name.length + 4, `${m.id} 的 short 比 name 还长，状态栏会挤`);
    }
    const groups = L.layersByGroup();
    assert(groups.length >= 2, '分组只有 ' + groups.length + ' 组 —— 用户要的是“像 EU4 那样分主题”');
    const total = groups.reduce((n, g) => n + g.items.length, 0);
    assert(total === L.LAYER_MODES.length, `分组里只有 ${total} 档，清单里有 ${L.LAYER_MODES.length} 档`);
    return groups.map((g) => g.group + '(' + g.items.length + ')').join(' / ');
  });

  check('a3 清单：选项名说人话（不出现工程术语），且政治/地形排在最前两组', () => {
    const JARGON = ['raster', 'rasterLayer', 'heightmap', '栅格', '落库', '单源', 'FMG', 'Azgaar'];
    for (const m of L.LAYER_MODES) {
      for (const w of JARGON) {
        assert(!m.name.includes(w) && !m.title.includes(w), `${m.id} 的文案里有工程术语“${w}”`);
      }
    }
    assert(L.LAYER_MODES[0].id === 'landsea', '第一档不是政治 —— 政治是默认档，应在最前');
    assert(L.isPoliticalLayer('landsea') && L.isTerrainLayer('height'), '分类函数判错了档');
    assert(!L.isTerrainLayer('landsea') && !L.isPoliticalLayer('height'), '分类函数把政治/地形搞混了');
    return L.LAYER_MODES.map((m) => m.name).join(' / ');
  });

  check('a4 清单：未知 rasterLayer 回落政治档（不为空白、不抛）', () => {
    assert(L.layerModeOf('nonsense').id === 'landsea', '未知值没有回落政治档');
    assert(L.layerModeOf(undefined).id === 'landsea', 'undefined 没有回落政治档');
    assert(L.layerShortName('temp') === '气温', '短名取错：' + L.layerShortName('temp'));
    return 'ok';
  });

  check('a5 接线：模式条上的选择器 + 状态栏徽标都吃 layerMode.js（不许自己再写一套选项）', () => {
    const sm = readText(path.join(SRC, 'components', 'ScenarioMap.vue'));
    assert(/layersByGroup/.test(sm) && /layerMode/.test(sm), '模式条没有从 layerMode.js 取清单');
    assert(/data-testid="layer-mode-select"/.test(sm), '模式条上没有“地图图层”选择器');
    assert(/data-testid="layer-mode-badge"/.test(sm), '状态栏没有“当前图层”徽标');
    assert(/layerShortName/.test(sm), 'ScenarioMap 没有用 layerShortName（状态栏多半又是手写的一套）');
    // 负向 ①：硬写 <option value="height"> 这类字面量 = 又长出一套清单
    assert(!/<option value="(height|landsea|terrain|satellite|temp|prec|none)"/.test(sm),
      '模式条里还有硬写的 <option value="…"> 字面量');
    // 负向 ②：同一个选择器不许在别处再出现一次（两处各显示一个状态，必然对不上）
    const row = readText(path.join(SCENARIO, 'panels', 'toolbar', 'LayerColorRow.vue'));
    assert(!/layer-mode-select/.test(row), 'LayerColorRow 里还留着第二个图层选择器');
    return '模式条 + 徽标同源，且只此一处';
  });

  check('a6 通道档（文化/宗教）接线：取色必须带调色板、省色不填、图例跟着图层走', () => {
    const sm = readText(path.join(SRC, 'components', 'ScenarioMap.vue'));
    // ① 调色板：不给 palette，`cellColor` 会把每个格画成“未分类”灰，而且不报错
    assert(/palette:\s*layerPaletteFor\(hm, kind\)/.test(sm), 'buildCellRaster 没有给分类档传 palette');
    // ② 省色不填 + 国界不画：否则分布图被国色盖住
    assert(/fills:\s*!isFilledBaseMode\(\)/.test(sm), '省填色没有按 isFilledBaseMode 分流');
    // 2026-12-14：条件顺序不作判据（`showBorders.value && !isFilledBaseMode()` 与反过来等价；
    // 12-13 的提交换了顺序，旧正则把“顺序变了”误判成“没分流”）。
    assert(/(?:!isFilledBaseMode\(\)\s*&&\s*showBorders\.value|showBorders\.value\s*&&\s*!isFilledBaseMode\(\))/.test(sm),
      '国界没有按 isFilledBaseMode 分流');
    // ③ 缓存键要含调色板指纹（改一条文化的颜色不换 hm 对象 → 否则贴的还是旧色）
    assert(/paletteCacheKey\(/.test(sm), '栅格缓存键里没有调色板指纹');
    // ④ 图例跟着 rasterLayer 走（曾经在文化档里列宗教名）
    const ov = readText(path.join(SCENARIO, 'layers', 'overlays.js'));
    assert(/view\.rasterLayer === 'religion'/.test(ov) && /view\.rasterLayer === 'culture'/.test(ov),
      '文化/宗教图例还在只看 colorMode —— 会出现“图层=文化、图例列宗教名”');
    // ⑤ 清单侧的判据函数
    assert(L.isChannelLayer('culture') && L.isChannelLayer('religion'), 'isChannelLayer 判错');
    assert(!L.isChannelLayer('temp') && !L.isTerrainLayer('culture'), '分类函数把文化与专题图搞混了');
    assert(L.channelListKeyOf('religion') === 'religions' && L.channelListKeyOf('culture') === 'cultures',
      'channelListKeyOf 不对');
    // ⑥ 判据函数本身：调色板 / 指纹 / 分流
    const pal = L.channelPaletteFor({ cultures: [{ color: '#112233' }, { color: '#445566' }] }, 'culture');
    assert(pal && pal.length === 3, '调色板长度应为 列表+1（下标 0 = 无主）');
    assert(L.channelPaletteFor({ cultures: [] }, 'temp') === null, '非通道档不该有调色板');
    const k1 = L.paletteCacheKey(pal);
    const k2 = L.paletteCacheKey(L.channelPaletteFor({ cultures: [{ color: '#112299' }, { color: '#445566' }] }, 'culture'));
    assert(k1 && k1 !== k2, '调色板改了但缓存指纹没变 —— 换色不会重画');
    assert(L.isFilledBaseLayer('culture') && L.isFilledBaseLayer('height') && !L.isFilledBaseLayer('landsea'),
      'isFilledBaseLayer 判错');
    // ⑦ 回归（2026-12-09 真机抓到）：**气温/降水也属于栅格底图**。
    //    曾把 isFilledBaseLayer 写成 isTerrainLayer||通道，于是 temp/prec 的栅格不画、省色照填 →
    //    “切到气温看到的还是政治图”。这一类必须是“全套栅格底图”，一个都不能漏。
    for (const id of ['height', 'temp', 'prec', 'satellite', 'terrain']) {
      assert(L.isRasterBaseLayer(id), `isRasterBaseLayer 漏了 ${id} —— 那一档的栅格会画不出来`);
      assert(L.isFilledBaseLayer(id), `isFilledBaseLayer 漏了 ${id} —— 那一档会照填省色，盖住专题图`);
      assert(L.isAnyRasterLayer(id), `isAnyRasterLayer 漏了 ${id} —— 栅格层不会画`);
    }
    for (const id of ['culture', 'religion']) {
      assert(!L.isRasterBaseLayer(id) && L.isFilledBaseLayer(id) && L.isAnyRasterLayer(id),
        `${id} 的分类不对（是通道图：不填省色、要画栅格，但不是“栅格底图”）`);
    }
    assert(!L.isAnyRasterLayer('none') && !L.isFilledBaseLayer('none'), 'none 不该被当成栅格底图');
    // ⑧ 本地不许再留第二份判据（两份必然漂移 —— 上面那条回归就是这么来的）。
    //    判据：把注释剥掉之后，源码里不许还有 `RASTER_BASE_KINDS`（注释里提到旧名字是允许的）。
    const codeOnly = sm.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert(!/RASTER_BASE_KINDS/.test(codeOnly), 'ScenarioMap 里又出现了本地的 RASTER_BASE_KINDS（判据必须只有一份）');
    assert(/isRasterBaseLayer\(rasterLayer\.value\)/.test(codeOnly), 'isRasterBase 没有走 layerMode 的判据');
    return 'palette + 不填色 + 调色板指纹 + 图例同源 + 栅格底图全覆盖';
  });

  // ══════════════════════════════════════════════════════════════════════
  // b2 组：专题图（气温 / 降水）的取色 —— 用户 2026-12-09：“第三张红红的是什么鬼图？掉岩浆了？”
  //
  // 病根是**归一化区间错**，不是配色丑：旧口径 `(T+40)/60` 把 -40…+20 °C 铺满色带，
  // 而实测数据是 -20…+29 °C（生成世界陆地 p50 = 13 °C）→ 温带全被压成橙红。
  // 现在按绝对温度给色（`TEMP_STOPS`），降水按本幅图 p2~p98 归一。
  // ══════════════════════════════════════════════════════════════════════
  const tempColor = (t) => {
    const hm = { h: [30], temp: [t], prec: [50], grid: { cellsX: 1, cellsY: 1, points: [[0, 0]] } };
    return HR.cellColor('temp', 0, hm, null, {});
  };

  check('b4 气温：温带不是岩浆红（0 °C 在色带正中、13 °C 仍偏黄、只有 >25 °C 才进橙红）', () => {
    const cold = tempColor(-20), zero = tempColor(0), mild = tempColor(13), hot = tempColor(29);
    const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    // 冷端：蓝多于红
    assert(cold[2] > cold[0] + 40, `-20 °C 不够蓝：${JSON.stringify(cold.map(Math.round))}`);
    // 冰点：近白（三个通道都高、且差不多亮）
    assert(lum(zero) > 180, `0 °C 太暗：亮度 ${lum(zero).toFixed(0)}（气候图的零点应该是白的）`);
    // 温带 13 °C：红绿都不低（黄/黄绿），且**不是**最深红
    assert(mild[1] > 170 && mild[0] > 190, `13 °C 不是温带的黄：${JSON.stringify(mild.map(Math.round))}`);
    assert(mild[0] - mild[2] < 160, `13 °C 偏红过头：${JSON.stringify(mild.map(Math.round))}`);
    // 热端 29 °C：红明显压过绿
    assert(hot[0] > hot[1] + 40, `29 °C 不够热：${JSON.stringify(hot.map(Math.round))}`);
    // 单调：温度升高，“暖度”（红减蓝）不许回落（橙/红的红通道会略降，所以不能只看 R）
    const warmth = (c) => c[0] - c[2];
    let prevW = -1e9;
    for (let t = -30; t <= 26; t += 2) {
      const c = tempColor(t);
      assert(warmth(c) >= prevW - 6, `t=${t} 处暖度回落（${prevW.toFixed(0)} → ${warmth(c).toFixed(0)}）`);
      prevW = warmth(c);
    }
    // 顶端故意收回成**深红**（更暗但更热）：亮度必须低于 27 °C 那一档，否则“最热”看起来最亮
    const c27 = tempColor(27), c30 = tempColor(30);
    assert(lum(c30) < lum(c27), `30 °C 不比 27 °C 更暗（最深红应是“最热”）`);
    return `-20→rgb(${cold.map(Math.round).join(',')}) / 0→rgb(${zero.map(Math.round).join(',')}) `
      + `/ 13→rgb(${mild.map(Math.round).join(',')}) / 29→rgb(${hot.map(Math.round).join(',')})`;
  });

  check('b5 降水：按本幅图 p2~p98 归一（数据挤在中段时也要用满整条色带）', () => {
    // 造一份“全部挤在 60~90 之间”的降水场：写死 0..100 只用到色带的 0.6~0.9（跨度 0.3），
    // 按本幅图分位归一才铺满 0…1。《实测》生成世界的 p2/p50/p98 = 40/83/100 是同一类形态。
    const prec = [];
    for (let i = 0; i < 100; i++) prec.push(60 + (i % 31));
    const span = HR.valueSpan(prec, 0.02, 0.98);
    const norm = (v) => (v - span.lo) / (span.hi - span.lo);
    const usedNew = Math.max(...prec.map(norm)) - Math.min(...prec.map(norm));
    const usedLegacy = Math.max(...prec) / 100 - Math.min(...prec) / 100;
    assert(usedNew >= 0.9, `归一后只用到色带的 ${usedNew.toFixed(2)}，等于没铺满`);
    assert(usedLegacy < 0.5, `对照组（写死 0..100）居然用了 ${usedLegacy.toFixed(2)} —— 用例没造出“挤在中段”的数据`);
    // 真取色也跟着走：低端/高端必须落在色带两端附近
    const hm = {
      h: new Array(prec.length).fill(30), temp: new Array(prec.length).fill(10), prec,
      grid: { cellsX: 10, cellsY: 10, points: prec.map((_, i) => [(i % 10) * 10, Math.floor(i / 10) * 10]) },
    };
    const lo = HR.cellColor('prec', prec.indexOf(Math.min(...prec)), hm, null, { precSpan: span });
    const hi = HR.cellColor('prec', prec.indexOf(Math.max(...prec)), hm, null, { precSpan: span });
    assert(Math.abs(lo[2] - hi[2]) > 40 || Math.abs(lo[0] - hi[0]) > 40,
      `两端的颜色几乎一样（${lo.map(Math.round)} vs ${hi.map(Math.round)}）—— 归一化没生效`);
    return `新口径用满 ${(usedNew * 100).toFixed(0)}% 色带（旧 ${(usedLegacy * 100).toFixed(0)}%）`;
  });

  check('b6 专题图图例：与取色同源，且刻度落在色带上有意义的位置', () => {
    const t = HR.layerLegendInfo('temp', {});
    assert(t && t.stops.length >= 8, '气温图例没有色带');
    assert(t.ticks.length >= 3 && t.unit === '°C', '气温图例缺刻度或单位');
    for (const tick of t.ticks) assert(tick.t >= 0 && tick.t <= 1, '图例刻度越界');
    const p = HR.layerLegendInfo('prec', { prec: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100] });
    assert(p && p.stops.length >= 6, '降水图例没有色带');
    assert(Number(p.ticks[0].label) < Number(p.ticks[2].label), '降水图例刻度没递增');
    assert(HR.layerLegendInfo('culture', {}) === null, '文化档不该出专题图例');
    return `气温 ${t.ticks.length} 刻度 / 降水 ${p.ticks.length} 刻度`;
  });

  check('b7 专题图只给陆地上色：海格 = 画布底色，陆格仍按温度/降水取色（不是整张图平色）', () => {
    const sea = HR.FLAT_SEA_RGB;
    const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    for (const kind of ['temp', 'prec']) {
      const hm = miniHm();
      // 陆格故意给“极端值”：气温 25 ℃（暖端）、降水 95（湿端）—— 若被海色吞掉，这里就会露馅
      hm.temp = hm.h.map((h) => (h >= HR.RASTER_SEA_LEVEL ? 25 : -10));
      hm.prec = hm.h.map((h) => (h >= HR.RASTER_SEA_LEVEL ? 95 : 5));
      const ctx = { precSpan: { lo: 0, hi: 100 } };
      for (let i = 0; i < hm.h.length; i++) {
        const rgb = HR.cellColor(kind, i, hm, null, ctx);
        if (hm.h[i] < HR.RASTER_SEA_LEVEL) {
          assert(same(rgb, sea), `${kind} 第 ${i} 格是海，却画成 rgb(${rgb.map(Math.round).join(',')})`);
        } else {
          assert(!same(rgb, sea), `${kind} 的陆地格被当成海涂掉了（第 ${i} 格）—— 整幅图会变成一块平色`);
        }
      }
    }
    // 反向：海面**不再**由数值决定 —— 同一片海给 -30 ℃ 或 30 ℃，颜色必须一模一样
    const mk = (t) => { const hm = miniHm(); hm.temp = hm.h.map(() => t); return hm; };
    const cold = HR.cellColor('temp', 0, mk(-30), null, {});
    const hot = HR.cellColor('temp', 0, mk(30), null, {});
    assert(same(cold, hot) && same(cold, sea), '海色仍跟着海温变 —— 导语里的“平海色”没做到');
    return '2 档 × 25 格：海全平色、陆全上色';
  });

  // ══════════════════════════════════════════════════════════════════════
  // b. 地形图层海面：向平海收敛
  // ══════════════════════════════════════════════════════════════════════════════════════════
  /**
   * 构造一份 5×5 的最小高度图：**只有正中一格是陆地**，四周一圈全是远海（t=0.95）。
   *
   * 为什么这么摆：缺陷本来就出在“栅格包围盒的边框”上 —— 边框那圈是远海，
   * 若它们不是画布底色，屏幕上就会出现一道矩形硬边。近岸浅滩不在这一组的判据里
   * （那是 b3 单独守的“保留项”）。
   */
  function miniHm() {
    const cols = 5, rows = 5;
    const h = [], t = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const isLand = (x === 2 && y === 2);
        h.push(isLand ? 60 : 12);
        t.push(isLand ? 0 : 0.95);
      }
    }
    return {
      h, t, cols, rows,
      // 专题图（c2 组）要读这两条通道；给足长度即可（判据只比“开关前后是否一致”，不比绝对值）
      temp: h.map(() => 0), prec: h.map(() => 50), biome: h.map(() => 4),
      grid: {
        cellsX: cols, cellsY: rows, spacing: 10,
        points: h.map((_, i) => [(i % cols) * 10, Math.floor(i / cols) * 10]),
      },
    };
  }

  /** 用真 `cellColor` 取“这一档每一格的颜色”（不建 canvas，Node 里也能跑） */
  function gridColors(kind, extraCtx) {
    const hm = miniHm();
    const out = [];
    const ctx = Object.assign({ sea: { t: hm.t }, span: null }, extraCtx || {});
    for (let i = 0; i < hm.h.length; i++) {
      out.push({ i, land: hm.h[i] >= HR.RASTER_SEA_LEVEL, rgb: HR.cellColor(kind, i, hm, null, ctx) });
    }
    return out;
  }

  /** 四边框上的海格（这些格子若与画布底色不同 = 屏幕上看得见的矩形框） */
  function borderSeaCells(cells, cols, rows) {
    return cells.filter((c) => {
      const x = c.i % cols, y = Math.floor(c.i / cols);
      const edge = x === 0 || y === 0 || x === cols - 1 || y === rows - 1;
      return edge && !c.land;
    });
  }
  const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

  check('b1 地形图层：高度图**边框那一圈**海格 = 画布底色（误差 ≤3），框就没了', () => {
    const cells = gridColors('height', { seaConverge: true });
    const border = borderSeaCells(cells, 5, 5);
    assert(border.length >= 8, '用例自身：边框海格只有 ' + border.length + ' 个');
    let worst = 0;
    for (const c of border) worst = Math.max(worst, dist(c.rgb, HR.FLAT_SEA_RGB));
    assert(worst <= 3, `边框海色与底色差 ${worst.toFixed(1)} 色阶（>3 就是屏幕上那道矩形框）`);
    return `${border.length} 个边框海格，最大差 ${worst.toFixed(1)}`;
  });

  check('b2 地形图层：`terrain` / `satellite` 两条色带也一起收敛（同一个病）', () => {
    const out = [];
    for (const kind of ['terrain', 'satellite']) {
      const border = borderSeaCells(gridColors(kind, { seaConverge: true }), 5, 5);
      let worst = 0;
      for (const c of border) worst = Math.max(worst, dist(c.rgb, HR.FLAT_SEA_RGB));
      assert(worst <= 3, `${kind} 档边框海色差 ${worst.toFixed(1)} 色阶`);
      out.push(`${kind} ${worst.toFixed(1)}`);
    }
    return out.join(' / ');
  });

  check('b3 地形图层：近岸仍保留浅滩（亮于远海、且**不发白** —— 这是用户说“看起来不错”的那一样）', () => {
    const near = HR.terrainSeaColor(0.05);
    const far = HR.terrainSeaColor(0.95);
    assert(near[0] > far[0] + 10 && near[1] > far[1] + 10 && near[2] > far[2] + 10,
      `近岸 ${JSON.stringify(near.map(Math.round))} 不比远海亮，浅滩被一起砍掉了`);
    // 负向：浅滩不许是“白晕”。第一版取近白（#e4f1f9）时，岛外就是一圈白边，比矩形框好不了多少。
    assert(!(near[0] > 200 && near[1] > 210 && near[2] > 215),
      `近岸 ${JSON.stringify(near.map(Math.round))} 又回到近白 —— 屏幕上会是一圈白晕`);
    // 单调：越远越暗（不许出现第三种蓝把梯度打断）
    let prev = null;
    for (let i = 0; i <= 20; i++) {
      const c = HR.terrainSeaColor(i / 20);
      if (prev) assert(c[2] <= prev[2] + 1e-6, `t=${i / 20} 处海色变亮了，梯度断了`);
      prev = c;
    }
    return `近岸 rgb(${near.map(Math.round).join(',')}) → 远海 rgb(${far.map(Math.round).join(',')})`;
  });

  // ══════════════════════════════════════════════════════════════════════
  // c. 别的档位零变化
  // ══════════════════════════════════════════════════════════════════════
  check('c1 政治档（landAsSea）逐格取色与开关前完全一致', () => {
    const a = gridColors('landsea', { landAsSea: true });
    const b = gridColors('landsea', { landAsSea: true, seaConverge: true });
    assert(a.length === b.length, '格数都变了');
    for (let i = 0; i < a.length; i++) {
      const p = a[i].rgb, q = b[i].rgb;
      assert(p[0] === q[0] && p[1] === q[1] && p[2] === q[2],
        `第 ${i} 格变了：${JSON.stringify(p)} → ${JSON.stringify(q)}`);
    }
    return `${a.length} 格零变化`;
  });

  check('c2 气温 / 降水档逐格取色与开关前完全一致（专题图不该被地形开关碰到）', () => {
    let touched = 0;
    for (const kind of ['temp', 'prec']) {
      const a = gridColors(kind, {});
      const b = gridColors(kind, { seaConverge: true });
      for (let i = 0; i < a.length; i++) {
        const p = a[i].rgb, q = b[i].rgb;
        if (p[0] !== q[0] || p[1] !== q[1] || p[2] !== q[2]) touched += 1;
      }
    }
    assert(touched === 0, `专题图有 ${touched} 格被 seaConverge 改了`);
    return '0 格变化';
  });

  check('c3 接线：`seaConverge` 只对地形类图层开（ScenarioMap 里由 isTerrainLayer 判）', () => {
    const sm = readText(path.join(SRC, 'components', 'ScenarioMap.vue'));
    assert(/seaConverge:\s*isTerrainLayer\(kind\)/.test(sm),
      'ScenarioMap 里的 seaConverge 没有绑 isTerrainLayer —— 专题图/政治档可能被一起改了');
    return 'seaConverge: isTerrainLayer(kind)';
  });

  // ══════════════════════════════════════════════════════════════════════
  // d. 反例探针
  // ══════════════════════════════════════════════════════════════════════
  check('d1 反例：关掉 seaConverge → 边框海格必须**明显不等于**底色，证明 b1 有判别力', () => {
    const off = borderSeaCells(gridColors('height', {}), 5, 5);
    let worst = 0;
    for (const c of off) worst = Math.max(worst, dist(c.rgb, HR.FLAT_SEA_RGB));
    assert(worst > 40, `关掉开关后边框海色与底色只差 ${worst.toFixed(1)} —— `
      + 'b1 那条“差 ≤3 才算修好”是假绿（旧口径本来就差得多）');
    const on = borderSeaCells(gridColors('height', { seaConverge: true }), 5, 5);
    let worstOn = 0;
    for (const c of on) worstOn = Math.max(worstOn, dist(c.rgb, HR.FLAT_SEA_RGB));
    assert(worstOn < worst, `开关没有改变边框色差（${worst.toFixed(1)} → ${worstOn.toFixed(1)}）`);
    return `关 ${worst.toFixed(1)} → 开 ${worstOn.toFixed(1)}（色阶和）`;
  });

  check('d2 反例：缓存键必须含 seaConverge（否则切图层后画布不重画、也不报错）', () => {
    const src = readText(path.join(SRC, 'utils', 'heightmapRaster.js'));
    assert(/ctx && ctx\.seaConverge \? 1 : 0/.test(src),
      '逐格颜色缓存的键里没有 seaConverge —— 开了不重算，等于“开关没反应”');
    return 'ok';
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* 清不掉就留着 */ }
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error('用例自身崩溃：', err && err.stack ? err.stack : err);
  process.exit(1);
});
