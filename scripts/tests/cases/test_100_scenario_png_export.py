#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用例 100：剧本 PNG 导出（P0“第一张图最小闭环”的机器验证）

🔴 为什么需要这个用例：**PNG 导出此前全仓零覆盖** ——
   `grep -n "export-png|exportScenarioPNG|rasterizeSvg" scripts/` 无命中；
   `test_42` 只覆盖 JSON + **SVG**。于是"导出的 PNG 到底是不是一张图"这个问题
   从来没有被问过：尺寸算错（`scale` 没生效）、整张空白（背景色把内容盖了）、
   标注丢失（图层开关没接进导出）、只走了一次 IPC 而根本没产出图、
   dataUrl 是 1×1 占位 —— 这些**全都不会让任何用例变红**。

本用例的三条纪律：
  · **真鼠标事件**点 `[data-testid="export-png"]`（不是直接调 `exportScenarioPNG()`）——
    后者会绕过按钮的挂载态 / “更多”面板展开态 / `@click` 绑定这三层。
    导出按钮在 `.toolbar-more`（模板里是 `v-if="moreOpen"`）里 → **不展开就查不到该元素**。
  · **分块取回** dataUrl（`lib/cdp.fetch_string`）：CDP 读超时 15s，一次取几 MB 必炸。
  · 判据是**像素级**的（Pillow）：合法 PNG / 尺寸 == SVG 头解析出的 `W*2 × H*2` /
    非空白 / 三个已知势力色确有像素 / 确有墨字势力名笔画（整图 = 适屏档，2026-12-01 起
    省名不再进整图导出；与画布 POLITY_LABEL_STYLE 同源）。
    "调用了 IPC" 不算判据。

覆盖：
  f0 前置：2 省 / 2 剧本 / 3 势力（`#c23b3b` `#4a90d9` `#e6a23c`），游标落到“乙时代”。
  f1 PNG 像素判据（真鼠标点击 + 分块取回 + Pillow）。
  f2 反向：`SM.showPolityLabels = false` 重导 → **势力名文字像素归零**（实测数字见下），
     且除标注外逐像素一致；另有一枚"连导两次完全一致"的对照，证明 f1 的差异不是光栅化噪声。
  f3 非真空对照：一个必然不存在的颜色（`#00ff00`）在图上必须是 0 像素 ——
     否则说明颜色判据"什么都能匹配"，f1 的势力色断言就是空的。
  f4 4K 档（2026-11-27）：把同一行的“导出尺寸”下拉切到 4K（走真 change 事件）→
     PNG **长边 ≥ 3840**、标准档仍 < 3840（判别力）、4K 图非空白且尺寸 = 按 SVG 长边算出的倍率。
  f5 道路 / 聚落（2026-12-02）：SVG 有道路色 #D06324 与首都星标 #FFD700，2×/4K 都有像素；
     关掉 showRoutes / showBurgs 后两张层消失（导出吃画布开关）。
  f6 标签档位互斥（2026-12-02）：整图导出（ratio=1 → polity 档）**不许出现省名**，
     只出势力名 —— 守“省名+势力名同时画”的旧病。
"""
import json
import math
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from lib.cdp import eval_json, fetch_string, wait_for                     # noqa: E402
from lib.helpers import ensure_data_ready, open_test_base_map, open_toolbar_more  # noqa: E402
import lib.pngcheck as png                                                # noqa: E402

STORE = "document.querySelector('#app').__vue_app__._instance.setupState.store"
SM = "document.querySelector('.scenario-map-container').__vueParentComponent.setupState"
KEY = '用例100底图'
SC1 = KEY + '/甲时代'
SC2 = KEY + '/乙时代'
# 三个已知势力色（既是 fixture 的取值，也顺带与真实项目 desite/诸侯割据 的配色同族）
C1, C2, C3 = '#c23b3b', '#4a90d9', '#e6a23c'
# ══════════════════════════════════════════════════════════════════════════
# 阈值（全部为 **2026-10-13 实测值** 打折后写死，注释里留实测数；见下方 MEASURED）
# ══════════════════════════════════════════════════════════════════════════
TOL = 8                     # 逐通道容差（任务要求 ≤8；实测原色/合成色的偏差为 0）
MIN_UNIQUE_COLORS = 4       # 实测 840×440 的图上 2524 色
MIN_COLOR_PIXELS = 1000     # 实测“原色 + 0.72 合成色”合计：C1=27208 C2=43261 C3=18848
MIN_TEXT_PIXELS = 1500      # 实测“标注层贡献的像素”（有/无标注两导之差）
MIN_LABEL_PIXELS = 250      # 墨字实心笔画（2026-12-01 起标签是墨字，不再数纯白）
INK_MIN_DROP = 30           # “墨字笔画”的判据：比关掉标注的底子每个通道都深 ≥ 30
# ⚠️ 诚实交代：上面两条**文字**阈值是按按钮的默认档 `exportScenarioPNG()`（= `scale=2`）标定的。
#    2026-11-27 起同一行多了“导出尺寸：标准 / 4K”（见 f4），但**默认仍是 2×**，所以这里不改；
#    f4 的 4K 判据只判“长边 / 尺寸口径 / 非空白 / 势力色在场”，不沿用这两条尺度相关的阈值。
#    如果日后把默认倍率改掉，这两条得改成按 `scale` 缩放（否则会假红）。


# ══════════════════════════════════════════════════════════════════════════
# 造数（2 省 + 2 剧本 + 3 势力）—— 与 test_42 的 _seed_js 同款写法
# ══════════════════════════════════════════════════════════════════════════
SEED_JS = r"""
  for (const k of Object.keys(s.scenarios || {})) s.removeScenario(k);
  if (!s.baseMaps[KEY]) s.addBaseMap(KEY, { name: KEY });
  s.baseMaps[KEY].terrain.length = 0;
  const mk100 = (id, name, x0) => ({ id, name, kind: 'land',
    points: [{x:x0,y:150},{x:x0+140,y:150},{x:x0+140,y:290},{x:x0,y:290}] });
  s.addBaseProvince(KEY, mk100('prov_a', '甲省测试地名甲乙丙', 200), { checkOverlap: false });
  s.addBaseProvince(KEY, mk100('prov_b', '乙省测试地名丁戊己', 400), { checkOverlap: false });
  // 一条已知形状的河（2026-11-27）：导出此前**只有河名没有河身**，这条守“河真的画进 PNG”。
  // width=1.2 是绝对量纲（非 river_gen_ 前缀）→ riverMouthWorldWidth = 1.2×2.4 = 2.88 世界单位。
  s.baseMaps[KEY].rivers = [{
    id: 'river_test_alpha', width: 1.2,
    points: [{ x: 230, y: 170 }, { x: 300, y: 205 }, { x: 370, y: 250 }],
  }];
  // 聚落 / 道路（2026-12-02）：导出此前只有河与文字，这两层一条都没进过 PNG。
  // 首都星标 #ffd700、道路默认色 #d06324 都是画布同一份样式（burgStyles / features 的 ROUTE_STYLES）。
  s.baseMaps[KEY].burgs = [
    { id: 'burg_cap', name: '甲城', x: 470, y: 270, capital: true, size: 'capital', population: 100 },
    { id: 'burg_town', name: '乙镇', x: 500, y: 200, size: 'town', population: 30 },
    { id: 'burg_small', name: '丙村', x: 520, y: 210, size: 'village', population: 5 },
  ];
  s.baseMaps[KEY].routes = [
    { id: 'route_road', group: 'roads', points: [{ x: 430, y: 190 }, { x: 470, y: 250 }] },
  ];
  SM.showRoutes = true;
  SM.showBurgs = true;
  const P = (id, name, color) => ({ id, name, color });
  s.createScenario(KEY + '/甲时代', { ownerKey: KEY, name: '甲时代', order: 1,
    era: { roman: 'I', label: '甲', startYear: '2000', endYear: '2010' },
    polities: [P('A1', '甲国', '#c23b3b')],
    ownership: { prov_a: 'A1', prov_b: 'A1' } });
  s.createScenario(KEY + '/乙时代', { ownerKey: KEY, name: '乙时代', order: 2,
    era: { roman: 'II', label: '乙', startYear: '2010', endYear: '2020' },
    polities: [P('B1', '乙国', '#4a90d9'), P('B2', '乙南', '#e6a23c')],
    ownership: { prov_a: 'B1', prov_b: 'B2' } });
  SM.baseMapKey = KEY;
  if (typeof SM.onBaseMapChange === 'function') await SM.onBaseMapChange();
  SM.tlDiffMode = 'eu4';
  // 落到“乙时代末年”：此时 prov_b 已易主（EU4 斜线 = 旧主底色 + 新主斜线）
  const scIds = SM.timeline.scenarios.map(x => x.id);
  SM.tlDate = { y: 2020, m: null, d: null };
  SM.tlEra = scIds.indexOf(KEY + '/乙时代');
  SM.selectedPolity = null;
  SM.selectedProvinceIds = [];
"""


def _seed():
    return (SEED_JS.replace('__STORE__', STORE).replace('__KEY__', json.dumps(KEY)))


# ══════════════════════════════════════════════════════════════════════════
# 导出探针：**真鼠标事件**点按钮 → 等 dataUrl + 状态栏
# ══════════════════════════════════════════════════════════════════════════
EXPORT_JS = r"""(async () => {
  const fails = [], notes = {};
  const ck = (l, c, x) => { if (!c) fails.push(l + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); };
  const tick = (ms) => new Promise(r => setTimeout(r, ms || 120));
  const s = __STORE__, SM = __SM__;
  const KEY = __KEY__;
  // 真鼠标事件（不是 el.click()）：坐标从布局取，并确认该点上**最顶层的元素就是按钮**
  const clickReal = (el) => {
    const rc = el.getBoundingClientRect();
    const cx = rc.left + rc.width / 2, cy = rc.top + rc.height / 2;
    const top = document.elementFromPoint(cx, cy);
    const mk = (t) => new MouseEvent(t, { clientX: cx, clientY: cy, bubbles: true, cancelable: true, button: 0 });
    el.dispatchEvent(mk('mousedown'));
    el.dispatchEvent(mk('mouseup'));
    el.dispatchEvent(mk('click'));
    return { hit: !!top && (top === el || el.contains(top)),
             rect: { x: Math.round(rc.left), y: Math.round(rc.top), w: Math.round(rc.width), h: Math.round(rc.height) } };
  };

  // setupState 上到底有哪些绑定：本用例依赖的几个先点名（缺一个就带现场返回，不许静默 undefined）
  const need = ['showLabels', 'showPolityLabels', 'timeline', 'tlDate', 'tlEra', 'tlYear', 'baseMapKey', 'tlDiffMode', 'showRoutes', 'showBurgs'];
  const missing = need.filter(k => !(k in SM));
  if (missing.length) {
    notes.setupKeys = Object.keys(SM).slice(0, 400);
    return JSON.stringify({ fails: fails.concat('ScenarioMap 的 setupState 缺绑定: ' + JSON.stringify(missing)), notes });
  }

  __SEED__
  await tick(400);

  if (__WITH_SEED__) {
    ck('前置：底图有 2 个省', (s.baseMaps[KEY].terrain || []).length === 2, (s.baseMaps[KEY].terrain || []).length);
    ck('前置：共 2 个剧本', Object.keys(s.scenarios).length === 2, Object.keys(s.scenarios));
    ck('前置：游标落在乙时代 2020', SM.tlEra === 1 && Math.round(SM.tlYear) === 2020,
       { era: SM.tlEra, year: Math.round(SM.tlYear), scIds: SM.timeline.scenarios.map(x => x.id) });
  }

  // ── 尺寸判据的真源 = SVG 头 ──────────────────────────────────────────────
  // 🔴 `buildScenarioSVG` **不是** setupState 顶层绑定（组件只解构了 `export*` 那几个；
  //    它挂在 composable 返回对象 `scenarioExport` 上）。三条路依次取，取不到就带回现场：
  //      ① setupState 顶层 → ② `SM.scenarioExport` 上 → ③ 真鼠标点“导出 SVG”按钮拿 IPC 载荷
  let svgText = '', svgSource = '';
  const direct = (typeof SM.buildScenarioSVG === 'function') ? SM.buildScenarioSVG
    : (SM.scenarioExport && typeof SM.scenarioExport.buildScenarioSVG === 'function')
      ? SM.scenarioExport.buildScenarioSVG : null;
  if (direct) {
    svgSource = (typeof SM.buildScenarioSVG === 'function') ? 'setupState-top' : 'setupState.scenarioExport';
    try { svgText = String(direct().svg || ''); } catch (e) { svgText = ''; svgSource = 'setupState-err:' + e.message; }
  }
  if (!svgText) {
    const svgBtn = document.querySelector('[data-testid="export-svg"]');
    if (svgBtn) {
      window.__LAST_TEXT_EXPORT__ = null;
      clickReal(svgBtn);
      let w2 = 0;
      while (!window.__LAST_TEXT_EXPORT__ && w2 < 15000) { await tick(100); w2 += 100; }
      svgText = String((window.__LAST_TEXT_EXPORT__ || {}).text || '');
      svgSource = 'export-svg-button(' + w2 + 'ms)';
    }
  }
  notes.svgSource = svgSource;
  if (!svgText) {
    notes.setupKeys = Object.keys(SM).slice(0, 400);
    return JSON.stringify({ fails: fails.concat('取不到 SVG 文本（三条路全空）'),
                            notes });
  }

  // 运行时改写 mock 的 saveExportFile（默认恒返回 canceled:true，否则永远走不到"导出成功"分支）
  window.__LAST_EXPORT__ = null;
  window.__EXPORT_CALLS__ = 0;
  window.sitianAPI.saveExportFile = async (o) => {
    window.__LAST_EXPORT__ = o;
    window.__EXPORT_CALLS__++;
    return { success: true, path: 'mock/p0.png' };
  };

  // 导出尺寸（2026-11-27）：走**真的选择框**（不是直接写组件状态）——
  // 这样“下拉的 v-model 真的更新了、按钮把值带进导出”也在判据里。
  const sel = document.querySelector('[data-testid="export-scale"]');
  if (sel) {
    sel.value = __EXPORT_SCALE__;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (__EXPORT_SCALE__ !== 'standard') {
    fails.push('导出尺寸选择框不在 DOM（data-testid=export-scale）');
  }
  // 2026-12-01：整图导出 = 画布**适屏档** → 只出势力名（`d7b1436`，省名不再硬塞）。
  // 因此“关掉标注层”要关的是 `showPolityLabels`（画布上势力名归它管；`showLabels` 管用户手放地名）。
  SM.showLabels = true;
  SM.showProvinceNames = true;
  SM.showPolityLabels = __SHOW_LABELS__;
  SM.exportStatus = '';
  await tick(300);
  notes.exportScale = sel ? sel.value : 'standard';

  const btn = document.querySelector('[data-testid="export-png"]');
  if (!btn) {
    return JSON.stringify({ fails: fails.concat('导出按钮不在 DOM —— 工具栏“更多”没展开？（它在 v-if="moreOpen" 的 .toolbar-more 里）'),
      notes: { more: !!document.querySelector('.toolbar-more'),
               testids: Array.from(document.querySelectorAll('[data-testid]')).map(e => e.getAttribute('data-testid')) } });
  }
  const hit = clickReal(btn);
  notes.hitTarget = hit.hit;
  notes.btnRect = hit.rect;

  let waited = 0;
  while ((!window.__LAST_EXPORT__ || !/已导出 PNG/.test(String(SM.exportStatus || ''))) && waited < 30000) {
    await tick(100); waited += 100;
  }
  notes.waitedMs = waited;
  ck('点一次只发生一次 saveExportFile 调用', window.__EXPORT_CALLS__ === 1, window.__EXPORT_CALLS__);
  ck('走到了 saveExportFile（不是"点了没反应"）', !!window.__LAST_EXPORT__);
  ck('状态栏报“已导出 PNG”', /已导出 PNG/.test(String(SM.exportStatus || '')), SM.exportStatus);
  if (!window.__LAST_EXPORT__) {
    return JSON.stringify({ fails, notes });
  }
  const rec = window.__LAST_EXPORT__ || {};
  const du = String(rec.dataUrl || '');
  notes.defaultName = rec.defaultName;
  notes.dataUrlPrefix = du.slice(0, 22);
  notes.dataUrlLen = du.length;
  notes.exportStatus = SM.exportStatus;
  notes.showLabels = SM.showLabels;
  notes.tlYear = Math.round(SM.tlYear);
  notes.tlEra = SM.tlEra;

  const head = svgText.match(/width="(\d+)"\s+height="(\d+)"/);
  notes.svgW = head ? Number(head[1]) : -1;
  notes.svgH = head ? Number(head[2]) : -1;
  notes.svgBytes = svgText.length;
  notes.svgPathCount = (svgText.match(/<path /g) || []).length;
  notes.svgTextCount = (svgText.match(/<text /g) || []).length;
  notes.svgPatternCount = (svgText.match(/<pattern /g) || []).length;
  // 2026-11-27：河身色（#4b7a96）必须在 SVG 里 —— 河名一直有，河身此前一条都没有
  // 2026-12-05 修：这一行此前还写着 WIP 线的旧色 5D97BB（79a8a3f 把河色沉到 #4b7a96 时
  // 只改了注释和失败文案，字面量漏了）→ 河明明画了也判 0，用例一直红。
  notes.svgHasRiverColor = svgText.toUpperCase().indexOf('4B7A96') >= 0;
  // 文本层：势力名（整图 = 适屏档，画布与导出同一档位；省名只在放大档）+ 图例/剧本名
  // 2026-12-01：旧断言要的是“省名 甲省/乙省 + 白字”，那是 11-29 档位互斥之前的图；
  // 现在整图导出按 `d7b1436` 只出势力名，颜色是 `POLITY_LABEL_STYLE` 的墨字（不是纯白）。
  notes.svgTexts = (svgText.match(/<text[^>]*>([^<]*)<\/text>/g) || []).slice(0, 24);
  notes.svgHasPolity = (svgText.indexOf('甲国') >= 0) || (svgText.indexOf('乙国') >= 0) || (svgText.indexOf('乙南') >= 0);
  notes.svgHasLegend = svgText.indexOf('势力') >= 0 && svgText.indexOf('乙国') >= 0;
  notes.svgHasTitle = svgText.indexOf('乙时代') >= 0;
  // P0 制图要素：比例尺（世界单位）。没有它，“第一张图”只能自用、不能交人。
  notes.svgHasScaleBar = svgText.indexOf('比例尺') >= 0 && svgText.indexOf('单位') >= 0;
  // 与画布 `POLITY_LABEL_STYLE.color` 同源（utils/polityLabels.js，唯一事实源）
  // 2026-12-16：不要在这里写死墨色 —— 取生产常量，样式改了用例不再误红。
  const labelStyle = (await import('/src/utils/polityLabels.js')).POLITY_LABEL_STYLE;
  notes.svgHasLabelInk = svgText.indexOf('fill="' + labelStyle.color + '"') >= 0;
  // 2026-12-02：导出档位互斥（整图 = 势力名档）—— 省名一个都不许进 SVG。
  // 画布同一份判定（`polityLabelTier(1) === 'polity'`）；这条反向判据守“两套标签同时画”。
  notes.svgHasProvinceName = svgText.indexOf('甲省测试地名') >= 0 || svgText.indexOf('乙省测试地名') >= 0;
  // 2026-12-02：道路 / 聚落层（正向）+ 关掉图层开关后必须消失（反向）。
  // 颜色取自唯一来源：道路 ROUTE_STYLES.roads.color=#d06324；首都星标 BURG_SIZES.capital.color=#ffd700。
  notes.svgHasRouteColor = /d06324/i.test(svgText);
  notes.svgHasBurgStar = /ffd700/i.test(svgText);
  notes.svgHasBurgCircle = /<circle [^>]*fill="#(?:94a3b8|e2e8f0)"/i.test(svgText);
  let svgOff = '';
  try {
    SM.showRoutes = false;
    SM.showBurgs = false;
    svgOff = String(direct().svg || '');
  } catch (e) {
    notes.svgOffError = String(e && e.message || e);
  } finally {
    SM.showRoutes = true;
    SM.showBurgs = true;
  }
  notes.svgOffHasRouteColor = /d06324/i.test(svgOff);
  notes.svgOffHasBurg = /ffd700/i.test(svgOff) || /<circle [^>]*fill="#(?:94a3b8|e2e8f0)"/i.test(svgOff);

  // ── 画布 ↔ 导出 的存在性对拍（2026-12-02）──────────────────────────────
  // 同一份 fixture：导出 PNG 上有的道路/首都星标/河流，画布（fit）上也必须真有。
  // 颜色一律取生产常量（ROUTE_STYLES #d06324 / BURG_SIZES #ffd700 / 河 #4b7a96），
  // 这边不另抄一份色值表 —— 否则“对拍”只是两张各自写死的图。
  let canvasParity = {};
  try {
    SM.showRoutes = true;
    SM.showBurgs = true;
    // 2026-12-06：小地图默认关（用户 #7=A）。这里显式钉住，免得上一轮会话留下的偏好
    // （localStorage=1）把 #ffd700 的小地图视口黄框算进“首都星标”里 —— 旧读数是 359，
    // 其中绝大多数是那圈黄框，真正的星标只有个位数（假绿）。
    SM.showMinimap = false;
    // 2026-12-25：首都星标默认 auto = 远档/整图档（far/mid）隐藏（设置→首都星标 可调）。
    // fit 档是 mid → 画布按设计不画星标，而导出永远全画。对拍验的是“星标层在画布上画得出、
    // 与导出一致”，这一段把偏好钉成 always（量完还原）。
    const capStarsWas = SM.capitalStarsMode;
    SM.capitalStarsMode = 'always';
    // 2026-12-16（星标对拍红的根因，已逐像素定位，不是基帧键 / 造数时序）：
    //   · 星标在基帧里确实画对了 —— 同机位复量画布 (801,353) 处 #FFD700 命中 7 像素；
    //   · fixture 只有 2 个省，适屏后省均屏宽 365px ≥ 80px → 画布档位 = “省名档”，
    //     省名“乙省测试地名丁戊己”被排成 9 字竖列（中心 x=801,y=223 / 32px 字号 /
    //     行高 1.12 → 整列 y≈64..382），正好从首都 (470,270)→屏幕 (801,353) 上压过去；
    //   · 整图导出按比例档只出势力名（f1 已断言 SVG 里没有省名）→ 导出反而看得见星标。
    //   对拍要验的是“星标层在画布上到底画没画”，这里关掉省名层（与整图导出档同条件）；
    //   阈值(≥4) 与星标绘制一个字不改。
    const provNamesWas = SM.showProvinceNames;
    SM.showProvinceNames = false;
    if (typeof SM.fitToView === 'function') SM.fitToView();
    if (typeof SM.renderNow === 'function') SM.renderNow();
    await tick(500);
    const cvs = document.querySelector('.scenario-canvas-wrap canvas');
    const g2 = cvs.getContext('2d');
    const near = (r, g, b) => {
      const dd = g2.getImageData(0, 0, cvs.width, cvs.height).data;
      let n = 0;
      for (let i = 0; i < dd.length; i += 4) {
        if (Math.abs(dd[i] - r) <= 8 && Math.abs(dd[i + 1] - g) <= 8 && Math.abs(dd[i + 2] - b) <= 8) n++;
      }
      return n;
    };
    canvasParity = {
      route: near(0xd0, 0x63, 0x24), river: near(0x4b, 0x7a, 0x96),
      px: [cvs.width, cvs.height],
    };
    // 星标是**屏幕尺寸**（BURG_SIZES），放大不会把它变大 —— 不能靠“推近”凑像素。
    // 旧读数 359 其实几乎全是小地图那圈 #ffd700 视口黄框（假绿）。这里改成：
    //   ① 只在首都屏幕位置周围 40×40 窗口里数（小地图在右下角，离得远）；
    //   ② 再加一条负向对照：关掉城镇层后同一窗口必须归零（证明那 8 个像素真是星标）。
    const sx = SM.cameraX + 470 * SM.cameraScale;
    const sy = SM.cameraY + 270 * SM.cameraScale;
    const nearIn = (r, g, b, cx, cy, rad) => {
      const dd = g2.getImageData(0, 0, cvs.width, cvs.height).data;
      const k = cvs.width / Math.max(1, cvs.clientWidth);   // DPR
      const x0 = Math.max(0, Math.round((cx - rad) * k)), x1 = Math.min(cvs.width, Math.round((cx + rad) * k));
      const y0 = Math.max(0, Math.round((cy - rad) * k)), y1 = Math.min(cvs.height, Math.round((cy + rad) * k));
      let n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = (y * cvs.width + x) * 4;
        if (Math.abs(dd[i] - r) <= 8 && Math.abs(dd[i + 1] - g) <= 8 && Math.abs(dd[i + 2] - b) <= 8) n++;
      }
      return n;
    };
    canvasParity.star = nearIn(0xff, 0xd7, 0x00, sx, sy, 20);
    SM.showBurgs = false;
    if (typeof SM.renderNow === 'function') SM.renderNow();
    await tick(250);
    canvasParity.starOff = nearIn(0xff, 0xd7, 0x00, sx, sy, 20);
    SM.showBurgs = true;
    if (typeof SM.renderNow === 'function') SM.renderNow();
    await tick(250);
    canvasParity.starWindow = [Math.round(sx), Math.round(sy)];
    SM.showProvinceNames = provNamesWas;
    SM.capitalStarsMode = capStarsWas;
  } catch (e) {
    notes.canvasParityError = String((e && e.message) || e);
  }
  notes.canvasParity = canvasParity;
  return JSON.stringify({ fails, notes });
})()"""


def _export_expr(show_labels, with_seed, export_scale='standard'):
    return (EXPORT_JS.replace('__STORE__', STORE).replace('__SM__', SM)
            .replace('__KEY__', json.dumps(KEY))
            .replace('__SEED__', _seed() if with_seed else '')
            .replace('__WITH_SEED__', 'true' if with_seed else 'false')
            .replace('__EXPORT_SCALE__', json.dumps(export_scale))
            .replace('__SHOW_LABELS__', 'true' if show_labels else 'false'))


def _enter(cdp):
    """进剧本模式（轮询等按钮出现：应用未挂载时表达式抛错会被 wait_for 当成真值）。"""
    for _ in range(20):
        r = cdp.eval("""(() => {
          const app = document.querySelector('#app') && document.querySelector('#app').__vue_app__;
          if (!app || !app._instance) return 'not-ready';
          const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.includes('历史剧本'));
          if (!b) return 'no-btn';
          b.click(); return 'ok';
        })()""")
        if r == 'ok':
            return 'ok'
        if r == 'no-btn':
            return 'no-btn'
        time.sleep(0.5)
    return 'timeout'


def _fetch_data_url(cdp, desc):
    """把 `window.__LAST_EXPORT__.dataUrl` 从页面分块取回（CDP 读超时 15s）。"""
    return fetch_string(
        cdp,
        "window.__LAST_EXPORT__ && window.__LAST_EXPORT__.dataUrl ? window.__LAST_EXPORT__.dataUrl.length : -1",
        lambda i, j: "window.__LAST_EXPORT__.dataUrl.slice(%d,%d)" % (i, j),
        chunk=524288, desc=desc)


def _do_export(cdp, show_labels, with_seed, desc, export_scale='standard'):
    """跑一次导出探针；返回 (ok, notes_or_error, data_url_or_None)。"""
    ok, res = eval_json(cdp, _export_expr(show_labels, with_seed, export_scale), required=('fails', 'notes'), desc=desc)
    if not ok:
        return False, res, None
    if res['fails']:
        return False, ('导出探针断言失败：' + '；'.join(res['fails'][:6])
                       + ' 现场：' + json.dumps(res.get('notes'), ensure_ascii=False)[:600]), None
    if not res['notes'].get('dataUrlLen'):
        return False, f'没拿到 dataUrl：{json.dumps(res["notes"], ensure_ascii=False)[:400]}', None
    try:
        data_url = _fetch_data_url(cdp, desc + '（分块取回 dataUrl）')
    except Exception as e:
        return False, f'{desc}：dataUrl 分块取回失败：{e}', None
    return True, res['notes'], data_url


def run(cdp):
    ensure_data_ready(cdp)
    r = _enter(cdp)
    if r != 'ok':
        return False, f'进入剧本模式失败: {r}'
    wait_for(cdp, "!!document.querySelector('.scenario-map-container')", desc='ScenarioMap 挂载', timeout=8)
    cdp.eval("window.confirm = () => true; window.prompt = (m, d) => d;")
    time.sleep(0.8)
    # 导出按钮在 .toolbar-more（v-if="moreOpen"）里 —— 不展开就是"查不到元素"，不是产品缺陷
    if not open_toolbar_more(cdp):
        return False, '工具栏“更多”面板没展开（导出按钮就在里面）—— 先查 .scenario-toolbar 的按钮 title'

    # ══════════════ f1：有标注 → PNG（真鼠标点击 → 分块取回） ══════════════
    ok, notes1, du_a = _do_export(cdp, True, True, 'f1 导出 PNG（含标注）')
    if not ok:
        return False, notes1

    # ══════════════ f2：关掉标注重导（反向对照） ══════════════
    ok, notes2, du_b = _do_export(cdp, False, False, 'f2 导出 PNG（关掉标注）')
    if not ok:
        return False, f'反向对照（关掉标注）导出失败：{notes2}'
    # 连导两次同一配置 → 逐像素必须完全一致（证明差异不是光栅化噪声）
    ok, notes3, du_b2 = _do_export(cdp, False, False, 'f2b 再导一次（一致性对照）')
    if not ok:
        return False, f'一致性对照导出失败：{notes3}'

    # ══════════════ f4：4K 档（2026-11-27）══════════════
    # 单张 PNG 此前固定 2×：2 省 fixture 出 840×440，真实 415 省图幅也只到 ~3678。
    # 现在同一行多了“导出尺寸”选择框（标准 / 4K）。这条判据要证明：
    #   ① 下拉真的接到父组件（走 select 的 change，不直接写状态）
    #   ② 4K 档成品**长边 ≥ 3840**（用户要的是成品尺寸，不是倍率数字）
    #   ③ 标准档仍 < 3840（否则 4K 判据没有判别力）
    #   ④ 4K 图不是空白（势力色仍在），且尺寸与“按 SVG 长边算出的倍率”一致
    ok, notes4, du_4k = _do_export(cdp, True, False, 'f4 导出 4K（长边 ≥ 3840）', export_scale='4k')
    if not ok:
        return False, f'4K 导出失败：{notes4}'

    # ══════════════ Python 侧：Pillow 像素判据 ══════════════
    try:
        img_a, img_b, img_b2 = png.open_png(png.decode_data_url(du_a)), \
            png.open_png(png.decode_data_url(du_b)), png.open_png(png.decode_data_url(du_b2))
        img_4k = png.open_png(png.decode_data_url(du_4k))
    except Exception as e:
        return False, f'dataUrl 解不成 PNG（{e}）；长度 {len(du_a)}，前缀 {du_a[:22]!r}'

    expect_size = (notes1['svgW'] * 2, notes1['svgH'] * 2)
    fails = []
    n_unique = png.unique_colors(img_a)
    if img_a.format != 'PNG':
        fails.append(f'不是合法 PNG：format={img_a.format}')
    if img_a.size != expect_size:
        fails.append(f'PNG 尺寸 != SVG 头 ×2：{img_a.size} vs {expect_size}（SVG {notes1["svgW"]}×{notes1["svgH"]}）')
    if n_unique < MIN_UNIQUE_COLORS:
        fails.append(f'去重颜色数 {n_unique} < {MIN_UNIQUE_COLORS}（疑似空白图）')

    # 势力色：原色（图例色块 / EU4 斜线）+ 0.72 合成色（省份填充）两种落点都算
    color_stats = {}
    polity_rgb = []
    for name, hexc in (('#c23b3b', C1), ('#4a90d9', C2), ('#e6a23c', C3)):
        c = tuple(int(hexc[i:i + 2], 16) for i in (1, 3, 5))
        polity_rgb.append(c)
        exact = png.count_near(img_a, c, TOL)
        blend = png.count_near_blend(img_a, c, png.PROVINCE_FILL_ALPHA, png.SVG_BG, TOL)
        color_stats[name] = {'exact': exact, 'blend': blend, 'total': exact + blend}
        if exact + blend < MIN_COLOR_PIXELS:
            fails.append(f'势力色 {name} 在图上像素过少：原色 {exact} + 0.72 合成 {blend} = {exact + blend} < {MIN_COLOR_PIXELS}')

    # ── 河流色（2026-11-27）──
    # fixture 里有一条绝对宽度的已知河；2× 与 4K 都必须真有它的像素（不是只把河名写进 SVG）。
    # 2026-12-05：色值取**生产常量** `RIVER_DRAW_COLOR = #4b7a96`（79a8a3f 把河色沉下去后
    # 这两行还是旧的 5D97BB → 河画了也数成 0，用例一直红）。
    river_px = png.count_near(img_a, (0x4b, 0x7a, 0x96), TOL)
    river_px_4k = png.count_near(img_4k, (0x4b, 0x7a, 0x96), TOL)
    if river_px < 20:
        fails.append(f'2× 图上河流色像素 {river_px} < 20 —— 河身没画进 PNG（只有河名）')
    if river_px_4k < 80:
        fails.append(f'4K 图上河流色像素 {river_px_4k} < 80 —— 河身没画进 PNG（只有河名）')

    # ── 道路 / 聚落像素（2026-12-02）──
    # 颜色唯一来源：道路 = ROUTE_STYLES.roads.color #d06324；首都星标 = BURG_SIZES.capital.color #ffd700。
    # 阈值按 1× 图幅（420×220）两省 fixture 标定：道路长约 100 世界单位、宽 0.9；星标半径 4.4 世界单位。
    route_rgb = (0xd0, 0x63, 0x24)
    star_rgb = (0xff, 0xd7, 0x00)
    route_px = png.count_near(img_a, route_rgb, TOL)
    route_px_4k = png.count_near(img_4k, route_rgb, TOL)
    star_px = png.count_near(img_a, star_rgb, TOL)
    star_px_4k = png.count_near(img_4k, star_rgb, TOL)
    if route_px < 20:
        fails.append(f'2× 图上道路色像素 {route_px} < 20 —— 道路层没画进 PNG')
    if route_px_4k < 80:
        fails.append(f'4K 图上道路色像素 {route_px_4k} < 80 —— 道路层没进 4K')
    if star_px < 20:
        fails.append(f'2× 图上首都星标像素 {star_px} < 20 —— 聚落点没画进 PNG')
    if star_px_4k < 80:
        fails.append(f'4K 图上首都星标像素 {star_px_4k} < 80 —— 聚落点没进 4K')

    # ── 标注（势力名）的判据：**两套互补口径**，都出自“有标注 / 无标注”两张独立导出 ──
    #   ① `text_px` = 两份导出逐像素差 = **标注这一层贡献的全部像素**（含抗锯齿边缘）
    #   ② `label_px` = 其中**墨字实心笔画**：2026-11-29 起标签是墨字（`POLITY_LABEL_STYLE`，
    #      画布/导出同源），在“关掉标注”的底子上逐通道深 ≥ INK_MIN_DROP 的像素
    #   ③ 反向 = 两次**独立**的“关掉标注”导出之差：同一算子在"开"时给正数，在"关"时必须为 0
    # 为什么不用"数某个候选色"当独立判据（实测过，已弃用）：省界 / 网格 与省份填充的过渡色
    # 会落进候选集合，产生 **~4.8k 的假阳性地板**（实测 4843 vs 真实 39），比值判据因此失效。
    text_px, _ = png.diff_pixels(img_a, img_b)
    label_px = png.darkened_pixels(img_a, img_b, INK_MIN_DROP)
    text_px_off, _ = png.diff_pixels(img_b, img_b2)   # 两次"关掉 labels"的独立导出之差
    cands = png.name_text_candidates(png.LABEL_COLOR, png.LABEL_ALPHA, polity_rgb)
    direct_on = png.count_near_any(img_a, cands, TOL)
    direct_off = png.count_near_any(img_b, cands, TOL)
    if text_px < MIN_TEXT_PIXELS:
        fails.append(f'标注层贡献的像素 {text_px} < {MIN_TEXT_PIXELS} —— 势力名标注没进 PNG（或几乎没画出来）')
    if label_px < MIN_LABEL_PIXELS:
        fails.append(f'墨字实心笔画像素 {label_px} < {MIN_LABEL_PIXELS}（势力名不是画布那份墨字样式？）')
    # 🔴 反向判据：关掉 labels 后，同一算子测得的标注层像素必须归零（实测 578 → 0）
    if text_px_off != 0:
        fails.append(f'关掉 labels 后标注层仍有 {text_px_off} 像素（应归零；开标注时是 {text_px}）')
    # 同一枚数字同时是一致性对照：同一配置连导两次必须逐像素一致
    # （若光栅化不确定，`text_px_off` 会非 0 → f1 的像素判据整体不可靠）
    noise_px = text_px_off

    # f3 非真空对照：图上不可能有的颜色必须 0 像素
    ctrl_stats = {}
    for name, hexc in ((' #00ff00', '#00ff00'), ('#ff00ff', '#ff00ff')):
        c = tuple(int(hexc[i:i + 2], 16) for i in (1, 3, 5))
        ctrl_stats[name.strip()] = png.count_near(img_a, c, TOL) + png.count_near_blend(img_a, c, png.PROVINCE_FILL_ALPHA, png.SVG_BG, TOL)
        if ctrl_stats[name.strip()] != 0:
            fails.append(f'非真空对照失败：颜色 {name.strip()} 不该出现，却有 {ctrl_stats[name.strip()]} 像素'
                         '（说明颜色判据什么都能匹配，势力色断言是空的）')

    # ── f4：4K 档判据（2026-11-27）──
    # 注释见上方 f4 导出段：下拉接线 / 长边 ≥3840 / 标准档仍 <3840 / 非空白 + 尺寸口径一致。
    if notes4.get('exportScale') != '4k':
        fails.append(f"4K 档没有生效：选择框的值 = {notes4.get('exportScale')!r}（v-model 没接上？）")
    if '已导出 PNG' not in str(notes4.get('exportStatus') or ''):
        fails.append(f"4K 导出的状态栏不是“已导出 PNG”：{notes4.get('exportStatus')!r}")
    if max(img_4k.size) < 3840:
        fails.append(f'4K 档长边 {max(img_4k.size)} < 3840（尺寸 {img_4k.size}）')
    if max(img_a.size) >= 3840:
        fails.append(f'标准档长边 {max(img_a.size)} 已经 ≥3840 —— 4K 判据没有判别力（或默认倍率被改了）')
    svg_w4, svg_h4 = notes4.get('svgW', -1), notes4.get('svgH', -1)
    long4 = max(svg_w4, svg_h4)
    if long4 > 0:
        want_scale = max(2.0, math.ceil((3840.0 / long4) * 10000) / 10000)
        want4 = (int(svg_w4 * want_scale + 0.5), int(svg_h4 * want_scale + 0.5))
        if img_4k.size != want4:
            fails.append(f'4K 尺寸 {img_4k.size} != 按 SVG {svg_w4}×{svg_h4} 算出的 {want4}（倍率口径不一致）')
    if png.unique_colors(img_4k) < MIN_UNIQUE_COLORS:
        fails.append(f'4K 图去重颜色 {png.unique_colors(img_4k)} < {MIN_UNIQUE_COLORS}（疑似空白）')
    color_4k = {}
    for name, hexc in (('#c23b3b', C1), ('#4a90d9', C2), ('#e6a23c', C3)):
        c = tuple(int(hexc[i:i + 2], 16) for i in (1, 3, 5))
        n4 = png.count_near(img_4k, c, TOL) + png.count_near_blend(img_4k, c, png.PROVINCE_FILL_ALPHA, png.SVG_BG, TOL)
        color_4k[name] = n4
        if n4 == 0:
            fails.append(f'4K 图上缺势力色 {name}（可能是空白图）')

    # SVG 文本层判据（与像素判据互补：一个判"画出来了"，一个判"内容对不对"）
    if not notes1.get('svgHasPolity'):
        fails.append(f'SVG 文本里没有势力名：{notes1.get("svgTexts")!r}（整图 = 适屏档，只出势力名）')
    if not notes1['svgHasLegend']:
        fails.append('SVG 缺势力图例（“势力”+ 势力名）')
    if not notes1['svgHasTitle']:
        fails.append('SVG 缺剧本名标题')
    if not notes1.get('svgHasScaleBar'):
        fails.append('SVG 缺比例尺（P0：图例/比例尺/标题三件）')
    if notes1['svgTextCount'] <= 0:
        fails.append('SVG 里一个 <text> 都没有')
    if not notes1.get('svgHasLabelInk'):
        fails.append('SVG 里没有墨字标注（应与画布 POLITY_LABEL_STYLE 同色）')
    if not notes1.get('svgHasRiverColor'):
        fails.append('SVG 里没有河流色 #4B7A96 —— 河身没进导出（只有河名）')
    if not notes1.get('svgHasRouteColor'):
        fails.append('SVG 里没有道路色 #D06324 —— 道路层没进导出')
    if not notes1.get('svgHasBurgStar'):
        fails.append('SVG 里没有首都星标色 #FFD700 —— 聚落层没进导出')
    if not notes1.get('svgHasBurgCircle'):
        fails.append('SVG 里没有普通聚落圆点（#94a3b8 / #e2e8f0）—— 聚落层没进导出')
    if notes1.get('svgHasProvinceName'):
        fails.append('整图导出里出现了省名（档位互斥失效：整图应只出势力名）')
    # 反向：图层开关关掉后，这两个颜色一个像素都不许剩
    if notes1.get('svgOffHasRouteColor'):
        fails.append('关掉“道路”后 SVG 里仍有 #D06324 —— 导出没吃图层开关')
    if notes1.get('svgOffHasBurg'):
        fails.append('关掉“聚落”后 SVG 里仍有聚落点/星标 —— 导出没吃图层开关')

    # 画布 ↔ 导出存在性对拍（同一份 fixture：导出有，画布也得有）
    parity = notes1.get('canvasParity') or {}
    # 道路/河流：整张画布数（fit 档下都很充足）。
    for _k, _label in (('route', '道路'), ('river', '河流')):
        if parity.get(_k, 0) < 10:
            fails.append(f'画布/导出对拍：画布上{_label}色像素 {parity.get(_k, 0)} < 10'
                         f'（导出有、画布没有 = 两层不同源）；现场 {json.dumps(parity, ensure_ascii=False)}')
    # 首都星标：屏幕尺寸约 8px，且在 fit 档只有几个像素 —— 判据改成“窗口内有 ≥4 像素”
    # 且“关掉城镇层后同一窗口归零”。旧阈值 10 是靠小地图 #ffd700 黄框凑过去的（假绿）。
    _star = parity.get('star', 0)
    _star_off = parity.get('starOff', 0)
    if _star < 4:
        fails.append(f'画布/导出对拍：首都星标窗口内 {_star} < 4 像素'
                     f'（导出有、画布没有 = 两层不同源）；现场 {json.dumps(parity, ensure_ascii=False)}')
    if _star_off > max(1, _star // 2):
        fails.append(f'首都星标窗口负向对照失败：关掉城镇层后仍有 {_star_off} 像素'
                     f'（说明这些像素不是星标，是别的 #ffd700 东西）；现场 {json.dumps(parity, ensure_ascii=False)}')

    if fails:
        return False, ('PNG 导出判据失败 ' + str(len(fails)) + ' 项：' + '；'.join(fails[:8])
                       + ' | 实测：' + json.dumps({
                           'png_size': img_a.size, 'expect': expect_size, 'uniqueColors': n_unique,
                           'colors': color_stats, 'riverPixels': {'2x': river_px, '4k': river_px_4k},
                           'routePixels': {'2x': route_px, '4k': route_px_4k},
                           'burgStarPixels': {'2x': star_px, '4k': star_px_4k},
                           'canvasParity': parity,
                           'labelLayerPixels': text_px, 'labelStrokePixels': label_px,
                           'labelLayerPixelsAfterOff': text_px_off,
                           'candidateColorCounts_含假阳性地板_仅参考': {'on': direct_on, 'off': direct_off},
                           'noiseBetweenTwoExports': noise_px,
                           'controlColors': ctrl_stats, 'status': notes1['exportStatus'],
                           '4k': {'size': img_4k.size, 'colors': color_4k,
                                   'scale': notes4.get('exportScale'), 'status': notes4.get('exportStatus')},
                           'bytes': len(du_a), 'svgSource': notes1.get('svgSource'),
                           'svgText': notes1['svgTextCount'],
                           'svgPaths': notes1['svgPathCount'], 'svgPatterns': notes1['svgPatternCount'],
                       }, ensure_ascii=False))

    return True, (
        f'PNG {img_a.size[0]}×{img_a.size[1]}（= SVG {notes1["svgW"]}×{notes1["svgH"]} ×2）'
        f' / {len(du_a)}B dataUrl / 去重色 {n_unique}'
        f' / 势力色像素 原色+0.72合成 C1={color_stats["#c23b3b"]["total"]}'
        f'(exact {color_stats["#c23b3b"]["exact"]}) C2={color_stats["#4a90d9"]["total"]}'
        f'(exact {color_stats["#4a90d9"]["exact"]}) C3={color_stats["#e6a23c"]["total"]}'
        f'(exact {color_stats["#e6a23c"]["exact"]})'
        f' / 河身像素 2×={river_px} 4K={river_px_4k}'
        f' / 道路像素 2×={route_px} 4K={route_px_4k}'
        f' / 首都星标像素 2×={star_px} 4K={star_px_4k}'
        f' / 画布对拍 道路={parity.get("route", 0)} 星标={parity.get("star", 0)} 河={parity.get("river", 0)}'
        f' / 标注层像素 {text_px}（其中墨字实心笔画 {label_px}）'
        f' → 关掉 labels 后 {text_px_off}（同一算子，归零）'
        f' / 连导两次差异 {noise_px}px'
        f' / 非真空对照 #00ff00={ctrl_stats["#00ff00"]} #ff00ff={ctrl_stats["#ff00ff"]}'
        f' / 4K 档 {img_4k.size[0]}×{img_4k.size[1]}（长边 {max(img_4k.size)}，'
        f'势力色 C1={color_4k["#c23b3b"]} C2={color_4k["#4a90d9"]} C3={color_4k["#e6a23c"]}）'
        f' / SVG {notes1["svgPathCount"]} path {notes1["svgTextCount"]} text {notes1["svgPatternCount"]} pattern'
        f'（源: {notes1.get("svgSource")}）'
        f' / 状态栏“{notes1["exportStatus"]}”')
