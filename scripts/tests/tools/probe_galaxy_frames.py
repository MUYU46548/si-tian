#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""星图千星帧探针（G4 · 2026-12-30）：1000 星预设 D 的实机帧时间 + 60fps 判据。

为什么要有它：G4 的验收判据之一是“千星 60fps”。`probe_galaxy_scale.mjs` 是纯 Node 探针，
只量**生成**（generateGalaxy / toSiTianEntities / layout 的毫秒），量不到**画**的那一帧
（drawStarfield / drawFactionBorders / drawHyperlanes / drawGalaxyNodes / 标签 / 图标）。
这里用无头 Edge + CDP 把 1000 星世界真开出来，量三件事：

  ① 稳态帧（同机位同步 renderNow × 15）：一帧全量重绘的纯 JS + 光栅成本；
  ② 平移帧（rAF 节拍 + 每帧移 14 世界单位 × 60 帧）：真实拖动的帧间隔 → fps；
  ③ 渲染器自记的最近 60 帧耗时（`renderer.getPerfStats()._frameTimes`）。

四个机位：fit（适屏）/ 1.0（中景）/ 1.6（近景）/ 0.5（远景）。

判据（`--assert` 才生效，退出码 1）：
  · 主判据（环境无关）：每个机位 **稳态全量重绘 avg ≤ 16.7ms**（60fps 的每帧预算），
    同时看 renderer 自记的 `recorded` avg（平移期间最近 60 帧）也 ≤ 16.7ms；
  · 参考：平移帧平均间隔 ≤ max(18.5ms, 空 rAF 基线 × 1.2) —— 无头 Edge 的**空 rAF 节拍**
    本身只有 ~47–49fps（avg ~20ms/帧，实测 `rafBaseline`），60fps 的 fps 读数在这台机器上量不出来，
    所以 fps 只作参考、判据落在帧预算上（真机 GPU 上只会更快）。

`--headful`（2026-12-30 补）：不开 --headless、不关 GPU（有头 Edge 窗口 + 独立 profile
`.test-edge-profile-headful`）—— 真窗口复测。实测（g4-1000-headful.json）：窗口空 rAF 基线
avg 20.62ms（p50 16.7 / p95 16.9 → 60Hz 但偶有掉帧），千星平移帧 avg 17.8–21.75ms（p50 全 16.7，
fps 46–56），稳态 6.38 / 11.88 / 14.41 / 14.07ms。窗口能 60Hz（空 rAF 基线 ≤ 18.5ms）时，
平移帧上限收紧到 18.5ms（pan_limit 里判）。

用法：
  python scripts/tests/tools/probe_galaxy_frames.py [--tag g4-1000] [--assert]
  python scripts/tests/tools/probe_galaxy_frames.py --headful --tag g4-1000-headful
  python scripts/tests/tools/probe_galaxy_frames.py --preset C --tag galaxy-300 --assert   # 300 星（预设 C）
  （--preset 取生成器预设 A/B/C/D；默认 D = 1000 星。2026-12-31 补：验收要 120/300/1000 三档读数）
端口：尊重 `SITIAN_DEV_PORT` / `SITIAN_CDP_PORT`（默认 5180 / 9222；别的会话占着就换 5190 / 9232）。
产物：build/galaxy-frames/<tag>.json
"""
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.dirname(HERE)
sys.path.insert(0, TESTS)
import run_tests as rt                                        # noqa: E402
from lib.cdp import CDP, wait_for, eval_json                  # noqa: E402
from lib.helpers import ensure_data_ready, ensure_case_state  # noqa: E402

ROOT = rt.ROOT
FRAME_BUDGET_MS = 16.7
PAN_INTERVAL_MAX_MS = 18.5


def arg(name, default):
    a = sys.argv[1:]
    return a[a.index('--' + name) + 1] if ('--' + name) in a and a.index('--' + name) + 1 < len(a) else default


def flag(name):
    return ('--' + name) in sys.argv[1:]


def log(msg):
    print('[%s] %s' % (time.strftime('%H:%M:%S'), msg), flush=True)


# 生成指定预设（默认 D = 1000 星；C = 300 星）世界并选中 → 进星域地图（galaxy map）
GEN_JS = r"""(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
  const w = s.nodes.find(n => n.layer === 'world');
  if (!w) return JSON.stringify({ ok: false, error: 'no-world' });
  const t0 = performance.now();
  const res = s.generateWorldGalaxy({ worldId: w.id, preset: __PRESET__, mode: 'replace' });
  const genMs = Math.round(performance.now() - t0);
  if (!res || res.ok === false) {
    return JSON.stringify({ ok: false, error: (res && (res.message || res.rejected)) || 'generate-failed' });
  }
  s.selectWorld(w);
  await sleep(600);
  return JSON.stringify({
    ok: true, genMs, viewLevel: s.viewLevel,
    galaxies: s.nodes.filter(n => n.layer === 'galaxy').length,
    stars: s.nodes.filter(n => n.layer === 'star').length,
    lanes: s.hyperlanes.length,
  });
})()"""


MEASURE_JS = r"""(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const out = { errors: [], phases: [] };
  const el = document.querySelector('.galaxy-map-container');
  if (!el) { out.errors.push('no-galaxy-map'); return JSON.stringify(out); }
  const sm = el.__vueParentComponent.setupState;
  const r = sm.renderer;
  if (!r) { out.errors.push('no-renderer'); return JSON.stringify(out); }
  const vt = r.viewTransform;
  out.stars = Array.isArray(sm.galaxyNodes) ? sm.galaxyNodes.length : -1;
  out.lanes = typeof sm.hyperlanesToDraw === 'function' ? sm.hyperlanesToDraw().length : -1;
  out.vw = el.clientWidth; out.vh = el.clientHeight;

  const stat = (arr) => {
    const a = arr.slice().sort((x, y) => x - y);
    const sum = a.reduce((p, c) => p + c, 0);
    const q = (p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
    return { n: a.length, avg: +(sum / a.length).toFixed(2), p50: +q(0.5).toFixed(2),
             p95: +q(0.95).toFixed(2), max: +a[a.length - 1].toFixed(2) };
  };

  async function phase(label) {
    // ① 稳态：同机位同步全量重绘 × 15
    const steady = [];
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now();
      r.renderNow();
      steady.push(performance.now() - t0);
    }
    // ② 平移帧：rAF 节拍 + 每帧移 14 世界单位 × 60 帧
    const stamps = [];
    await new Promise((resolve) => {
      let n = 0;
      const step = (ts) => {
        stamps.push(ts);
        vt.x -= 14;
        r.requestRender();
        if (++n >= 60) resolve(); else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const dts = [];
    for (let i = 1; i < stamps.length; i++) dts.push(stamps[i] - stamps[i - 1]);
    const rec = (r.getPerfStats()._frameTimes || []).slice();
    const panAvg = dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length);
    out.phases.push({
      label, scale: +vt.scale.toFixed(3),
      steady: stat(steady), pan: stat(dts), recorded: stat(rec),
      fps: +(1000 / panAvg).toFixed(1),
    });
  }

  // ⓪ 环境基线：空 rAF 节拍（什么都不画）→ 这个环境本身能到多少 fps
  {
    const bs = [];
    await new Promise((resolve) => {
      let n = 0;
      const step = (ts) => { bs.push(ts); if (++n >= 60) resolve(); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
    const bd = [];
    for (let i = 1; i < bs.length; i++) bd.push(bs[i] - bs[i - 1]);
    out.rafBaseline = stat(bd);
  }

  await sleep(300);
  if (typeof sm.fitAllGalaxy === 'function') sm.fitAllGalaxy();
  await sleep(250);
  await phase('fit');
  r.setScale(1.0); await sleep(250);
  await phase('scale1');
  r.setScale(1.6); await sleep(250);
  await phase('scale1.6');
  r.setScale(0.5); await sleep(250);
  await phase('scale0.5');

  // ⑤ 分层耗时（scale 1.0）：直接调 onRender 里那几个 draw 函数（同一份代码）
  r.setScale(1.0); await sleep(250);
  try {
    const cvs = el.querySelector('canvas');
    const ctx = r.getContext();
    const w = cvs.clientWidth, h = cvs.clientHeight;
    const lod = Math.min(1, Math.max(0, (vt.scale - 0.3) / 0.7));
    const timeFn = (fn, n) => {
      const arr = [];
      for (let i = 0; i < n; i++) { const t0 = performance.now(); fn(); arr.push(performance.now() - t0); }
      return stat(arr);
    };
    const layers = {};
    ctx.save(); ctx.translate(w / 2 + vt.x, h / 2 + vt.y); ctx.scale(vt.scale, vt.scale);
    layers.starfield = timeFn(() => sm.drawStarfield(ctx, w, h), 5);
    // 2026-12-31 重做：drawFactionBorders 已改名 drawFactionView（势力版图）；旧名留兜底
    layers.borders = timeFn(() => (sm.drawFactionView || sm.drawFactionBorders)(ctx, lod), 5);
    layers.hyperlanes = timeFn(() => sm.drawHyperlanes(ctx), 5);
    layers.nodes = timeFn(() => sm.drawGalaxyNodes(ctx, lod), 5);
    ctx.restore();
    out.layers = layers;

    // ⑥ drawGalaxyNodes 内部拆分（同一批星点近似：paintStar / 图标 / 标签）
    try {
      const art = await import('/src/galaxy/starArt.js');
      const icons = await import('/src/galaxy/starIcons.js');
      const labels = await import('/src/galaxy/labels.js');
      const gs = sm.galaxyNodes || [];
      const stars = gs.map(g => ({ id: g.id, x: g.x, y: g.y, name: g.name, degree: 3, developed: true,
        hasPlanets: true, tags: g.tags || [], starType: '', capital: (g.tags || []).includes('capital'),
        factionColor: '#8fb7ff', fade: 1 }));
      const sub = {};
      ctx.save(); ctx.translate(w / 2 + vt.x, h / 2 + vt.y); ctx.scale(vt.scale, vt.scale);
      sub.paintStar = timeFn(() => { for (const st of stars) art.paintStar(ctx, st, { scale: vt.scale, lod: 1, time: 0, exportMode: false }); }, 3);
      sub.icons = timeFn(() => { icons.paintStarIcons(ctx, stars, { scale: vt.scale, lod: 1, exportMode: false }); }, 3);
      sub.labels = timeFn(() => {
        const kept = labels.cullStarLabels(labels.collectStarLabels(stars, { scale: vt.scale }), ctx, { fontPx: 12 });
        labels.paintStarLabels(ctx, kept, { scale: vt.scale, fontPx: 12, isDark: true });
      }, 3);
      const keptL = labels.cullStarLabels(labels.collectStarLabels(stars, { scale: vt.scale }), ctx, { fontPx: 12 });
      out.keptLabels = keptL.length;
      sub.labelsCull = timeFn(() => { labels.cullStarLabels(labels.collectStarLabels(stars, { scale: vt.scale }), ctx, { fontPx: 12 }); }, 3);
      sub.labelsPaint = timeFn(() => { labels.paintStarLabels(ctx, keptL, { scale: vt.scale, fontPx: 12, isDark: true }); }, 3);
      ctx.restore();
      const s2 = document.querySelector('#app').__vue_app__._instance.setupState.store;
      sub.degreeMap = timeFn(() => sm.hyperlaneDegreeMap(), 5);
      sub.starTypeMap = timeFn(() => art.starTypeBySystemMap(s2.nodes), 5);
      sub.planetParents = timeFn(() => new Set((s2.planets || []).map(p => p.parentId).filter(Boolean)), 5);
      out.sub = sub;
    } catch (e) { out.errors.push('sub: ' + String((e && e.message) || e)); }
  } catch (e) { out.errors.push('layers: ' + String((e && e.message) || e)); }

  if (typeof sm.fitAllGalaxy === 'function') sm.fitAllGalaxy();
  return JSON.stringify(out);
})()"""


def pan_limit(res):
    """平移帧间隔上限：窗口本身能 60Hz（空 rAF 基线 ≤ 18.5ms）→ 18.5ms；否则 max(18.5, 基线 × 1.2)。"""
    base = (res.get('rafBaseline') or {}).get('avg') or 0
    if base and base <= 18.5:
        return PAN_INTERVAL_MAX_MS
    return max(PAN_INTERVAL_MAX_MS, base * 1.2)


def verdict(res):
    """60fps 判据：主判据 = 帧预算（稳态 / recorded 的 avg 都 ≤ 16.7ms）；参考 = 平移帧间隔 ≤ pan_limit。"""
    fails = []
    lim = pan_limit(res)
    for ph in res.get('phases') or []:
        if ph['steady']['avg'] > FRAME_BUDGET_MS:
            fails.append('%s 稳态 %.2fms > %.1fms' % (ph['label'], ph['steady']['avg'], FRAME_BUDGET_MS))
        if ph['recorded']['avg'] > FRAME_BUDGET_MS:
            fails.append('%s recorded %.2fms > %.1fms' % (ph['label'], ph['recorded']['avg'], FRAME_BUDGET_MS))
        if ph['pan']['avg'] > lim:
            fails.append('%s 平移帧 %.2fms > %.1fms（= max(%.1f, 空 rAF 基线×1.2)）'
                         % (ph['label'], ph['pan']['avg'], lim, PAN_INTERVAL_MAX_MS))
    if not (res.get('phases') or []):
        fails.append('没有量到任何机位')
    if res.get('errors'):
        fails.extend(res['errors'])
    return fails


def main():
    tag = arg('tag', 'g4-1000')
    preset = arg('preset', 'D')
    gen_js = GEN_JS.replace('__PRESET__', json.dumps(preset))
    out_dir = os.path.join(ROOT, 'build', 'galaxy-frames')
    os.makedirs(out_dir, exist_ok=True)

    for port in (rt.DEV_PORT, rt.CDP_PORT):
        if rt._tcp_open(port, '127.0.0.1'):
            log('端口 %d 被占用 —— 换端口（SITIAN_DEV_PORT=5190 SITIAN_CDP_PORT=9232）或先停别的演练' % port)
            return 2

    rt.setup_mock()
    handles, cdp = [], None
    try:
        dev = subprocess.Popen(['cmd', '/c', 'npm', 'run', 'dev'], cwd=ROOT,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT, timeout=120):
            raise RuntimeError('Vite 启动超时')
        if flag('headful'):
            # 真窗口 + 真 GPU（2026-12-30 补）：无头 --disable-gpu 的空 rAF 基线只有 ~48fps
            # （量不出 60fps 的 fps）；--headful 开一个有头 Edge 窗口（独立 profile），
            # 先看窗口空 rAF 基线能不能到 60Hz，再看千星平移帧。
            edge_args = [
                rt.EDGE_EXE, '--disable-dev-shm-usage',
                '--remote-debugging-port=%d' % rt.CDP_PORT, '--remote-allow-origins=*',
                '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile-headful'),
                '--no-first-run', '--no-default-browser-check', '--no-sandbox',
                '--window-size=1280,800', 'about:blank',
            ]
        else:
            edge_args = [
                rt.EDGE_EXE, '--headless=new',
                ('--enable-gpu' if flag('gpu') else '--disable-gpu'),
                '--disable-dev-shm-usage',
                '--remote-debugging-port=%d' % rt.CDP_PORT, '--remote-allow-origins=*',
                '--user-data-dir=%s' % os.path.join(ROOT, '.test-edge-profile'),
                '--no-first-run', '--no-default-browser-check', '--no-sandbox', 'about:blank',
            ]
        edge = subprocess.Popen(edge_args)
        handles.append(rt.ProcessHandle(edge, 'edge'))
        if not rt.wait_port(rt.CDP_PORT, timeout=60):
            raise RuntimeError('Edge CDP 启动超时')

        cdp = CDP()
        try:
            cdp.ws.settimeout(180)
        except Exception:                                      # noqa: BLE001
            pass
        cdp.send('Page.enable')
        cdp.navigate()
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='首次导航')
        rt.apply_viewport(cdp)
        cdp.eval("localStorage.setItem('sitian-first-run-complete', 'true');"
                 "localStorage.removeItem('sitian-session-backup');"
                 "localStorage.setItem('sitian-clean-shutdown', 'true'); 1")
        cdp.navigate()
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='跳过首启后重载')
        wait_for(cdp, "!document.querySelector('.onboarding-overlay')", timeout=30, desc='引导层关闭')
        cdp.eval("""(() => { const b = Array.from(document.querySelectorAll('button'))
          .find(x => (x.textContent || '').trim() === '丢弃备份'); if (b) { b.click(); return 'dismissed'; } return 'none'; })()""")
        ensure_data_ready(cdp, timeout=90)
        ok, info = ensure_case_state(cdp)
        log('harness 项目：%s' % (('ok ' + str(info.get('viewLevel', ''))) if ok else str(info)))

        # 页内错误挂耳（帧探针期间任何 JS 报错都算数）
        cdp.eval("""(() => { window.__gfErrs = [];
          window.addEventListener('error', e => window.__gfErrs.push(String(e.message || e)));
          window.addEventListener('unhandledrejection', e => window.__gfErrs.push(String(e.reason && e.reason.message || e.reason)));
          return 'ok'; })()""")

        ok, gen = eval_json(cdp, gen_js, required=None, desc='生成星图世界')
        log('生成预设 %s（%s 星）：%s' % (preset, (gen or {}).get('galaxies') if isinstance(gen, dict) else '?',
                                      json.dumps(gen, ensure_ascii=False)[:300]))
        if not ok or not isinstance(gen, dict) or not gen.get('ok'):
            log('生成失败，无法量帧')
            return 3
        wait_for(cdp, "!!document.querySelector('.galaxy-map-container canvas')", timeout=30, desc='星域画布挂载')
        time.sleep(0.5)

        ok, res = eval_json(cdp, MEASURE_JS, required=None, desc='量帧')
        if not ok or not isinstance(res, dict):
            log('量帧探针失败：%s' % str(res)[:300])
            return 4
        errs = cdp.eval("JSON.stringify(window.__gfErrs || [])")
        try:
            res['pageErrors'] = json.loads(errs) if isinstance(errs, str) else []
        except ValueError:
            res['pageErrors'] = [str(errs)]
        res['generated'] = gen
        res['ports'] = {'dev': rt.DEV_PORT, 'cdp': rt.CDP_PORT}
        res['gpu'] = bool(flag('gpu'))

        fails = verdict(res)
        if res.get('pageErrors'):
            fails.extend('页面报错：' + str(x) for x in res['pageErrors'])
        res['verdict'] = {'fails': fails, 'ok': not fails,
                          'frameBudgetMs': FRAME_BUDGET_MS, 'panIntervalMaxMs': PAN_INTERVAL_MAX_MS,
                          'panLimitMs': round(pan_limit(res), 2)}

        out_path = os.path.join(out_dir, tag + '.json')
        with open(out_path, 'w', encoding='utf-8') as f:
            json.dump(res, f, ensure_ascii=False, indent=2)

        log('星 %s / 航道 %s / 视口 %sx%s' % (res.get('stars'), res.get('lanes'), res.get('vw'), res.get('vh')))
        if res.get('rafBaseline'):
            b = res['rafBaseline']
            log('  空 rAF 基线（不画任何东西）：avg %.2f p95 %.2f → 环境上限 %.1f fps'
                % (b['avg'], b['p95'], 1000 / max(0.01, b['avg'])))
        for ph in res.get('phases') or []:
            log('  %-9s scale %.2f | 稳态 avg %6.2f p95 %6.2f max %6.2f | 平移 avg %6.2f p95 %6.2f | fps %5.1f'
                % (ph['label'], ph['scale'], ph['steady']['avg'], ph['steady']['p95'], ph['steady']['max'],
                   ph['pan']['avg'], ph['pan']['p95'], ph['fps']))
        if res.get('layers'):
            L = res['layers']
            log('  分层（scale 1.0）' + ' | '.join('%s %.2f' % (k, L[k]['avg']) for k in ('starfield', 'borders', 'hyperlanes', 'nodes') if k in L))
        if res.get('sub'):
            S = res['sub']
            log('  nodes 拆分（scale 1.0）' + ' | '.join('%s %.2f' % (k, S[k]['avg']) for k in ('paintStar', 'icons', 'labels', 'labelsCull', 'labelsPaint', 'degreeMap', 'starTypeMap', 'planetParents') if k in S) + ' | kept ' + str(res.get('keptLabels')))
        log('读数 → %s' % os.path.relpath(out_path, ROOT))
        if fails:
            log('🔴 60fps 判据未过：')
            for x in fails:
                log('   - ' + x)
            return 1 if flag('assert') else 0
        log('✅ 60fps 判据通过（每机位 稳态 + recorded ≤ %.1fms · 平移帧 ≤ %.1fms）'
            % (FRAME_BUDGET_MS, res['verdict']['panLimitMs']))
        return 0
    finally:
        for h in reversed(handles):
            try:
                subprocess.run(['taskkill', '/PID', str(h.proc.pid), '/T', '/F'],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception:                                  # noqa: BLE001
                pass
        try:
            rt.teardown_mock()
        except Exception:                                      # noqa: BLE001
            log('teardown_mock 失败：检查 src/renderer/index.html.bak 与 mock-data/')


if __name__ == '__main__':
    sys.exit(main())
