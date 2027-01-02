#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""示例世界生成器（发布门槛②，2026-11-05）

为什么用“真机驱动”而不是另写一个 Node 生成器：造陆 / 铺底 / 地形推演 / 河网 / 湖泊 /
地形注记 全在渲染层的 store 里（已经过 163 用例与真机演练），在 Node 里重写一份就是
**同一能力两份实现**——迟早漂移。这里起真实 Electron，点同样的 store 入口，再存盘。

产物：`sample/示例世界.sitian`（入库；随安装包发布）。
用法：python scripts/tests/tools/make_sample_world.py [--provinces 360] [--seed 20261105]

2027-01-02（问卷 1232-sitian-terrain-vector-render S2=A）：示例世界重做到 **800×500**（spacing 2，
世界 1600×1000 不变）。旧档 196×122 一格 8.16 世界单位，地形在 GL 逐像素下仍是数据没细节。
保留 360 个陆省（不造海区，seaZoneArea 0）与两段剧本（generateCellsProvinces 只出第一时代，
第二时代仍由本脚本按 8% 换主生成）；旧档备份在 build/backup-sample-world-20270102/。
"""
import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.abspath(os.path.join(HERE, '..'))
sys.path.insert(0, TESTS)

from lib.cdp import CDP, wait_for                      # noqa: E402

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8')
    except Exception:
        pass

ROOT = os.path.abspath(os.path.join(TESTS, '..', '..'))
def _env_port(name, default):
    try:
        v = int(str(os.environ.get(name) or '').strip())
        return v if 1 <= v <= 65535 else default
    except Exception:
        return default


# 2026-12-03：端口可覆盖（默认值不变）。与 run_tests / vite.config 读同一组变量 ——
# 本机另一个项目的 dev server 占着 5180 时，这里原来会把它当自己的旧实例 taskkill。
DEV_PORT = _env_port('SITIAN_DEV_PORT', 5180)
CDP_PORT = _env_port('SITIAN_SAMPLE_CDP_PORT', 9224)
OUT_DIR = os.path.join(ROOT, 'sample')
# 🔴 生成器的进程日志**不许落在 sample/ 里**（2026-11-05 打包链路真踩）：`build.files` 里
#    是 `sample/示例世界.sitian`（白名单），但在这之前是 `sample/**/*` —— 生成日志与
#    `*.sitian.backups/` 就会被打进安装包：日志里有 5 处 `E:\…` 绝对路径（隐私），
#    备份是多份 2MB 的重复载荷（0.5.2 之前的包实测多出 8MB）。日志一律挪到 build/ 下。
LOG_DIR = os.path.join(ROOT, 'build', 'sample-gen')


def port_open(port):
    import socket
    s = socket.socket()
    s.settimeout(0.3)
    try:
        return s.connect_ex(('127.0.0.1', port)) == 0
    finally:
        s.close()


def wait_port(port, timeout=90):
    end = time.time() + timeout
    while time.time() < end:
        if port_open(port):
            return True
        time.sleep(0.3)
    return False


def wait_http(url, timeout=90):
    import urllib.request
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(url, timeout=1) as r:
                if r.status < 500:
                    return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


def node_and_electron():
    node = 'node'
    out = subprocess.run([node, '-e', 'process.stdout.write(require("electron"))'],
                         cwd=ROOT, capture_output=True, text=True, timeout=60)
    exe = (out.stdout or '').strip()
    if not (exe and os.path.exists(exe)):
        raise RuntimeError('找不到 electron')
    return node, exe


# projectStore 是懒创建的：`pinia._s.get('project')` 在没打开过项目面板时是 undefined。
# harness 的写法是动态 import 模块 + `useProjectStore(pinia)`（见 lib/helpers.py 的 OPEN_HARNESS_JS），
# 这里照抄 —— 同一个入口，不另造钩子。
BOOT = """(async () => {
  const app = document.querySelector('#app').__vue_app__;
  const pinia = app.config.globalProperties.$pinia;
  const { useProjectStore } = await import('/src/store/projectStore.js');
  window.__SAMPLE__ = {
    ps: useProjectStore(pinia),
    st: app._instance.setupState.store,
    KEY: 'sample_land',
  };
  return JSON.stringify({ ok: true, hasPs: !!window.__SAMPLE__.ps, hasSt: !!window.__SAMPLE__.st });
})()"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--provinces', type=int, default=360)
    ap.add_argument('--seed', type=int, default=20261105)
    ap.add_argument('--out', default='示例世界.sitian')
    # 2027-01-02（S2=A）：800×500（spacing 2，世界 1600×1000）。旧值 196×122 太粗。
    ap.add_argument('--spacing', type=float, default=2)
    ap.add_argument('--width', type=float, default=1600)
    ap.add_argument('--height', type=float, default=1000)
    # 2026-12-03：示例默认改走 **cells 生成器**（`generateCellsProvinces`：格点 → 沿格生长出
    # 非凸省形状 → 共享边链 → 环）。旧路 `voronoi`（凸块铺底 + 共享边碎化）留作对照/回退。
    # 为什么要换：凸 Voronoi 块的形状永远是"多边形细胞"，再怎么碎边都不像真地图；
    # 用户截图对比过，"以前用 cells 生成的那张"明显更自然。
    ap.add_argument('--generator', choices=['cells', 'voronoi'], default='cells')
    args = ap.parse_args()

    for p in (DEV_PORT, CDP_PORT):
        if port_open(p):
            print('端口 %d 被占用 —— 先停掉正在跑的回归/演练' % p)
            return 2
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(LOG_DIR, exist_ok=True)
    target = os.path.join(OUT_DIR, args.out)
    # 旧示例先清掉：createProject 遇到同名会加 `-2` 后缀，残留文件会让“到底哪份是示例”失焦
    for old in os.listdir(OUT_DIR):
        if old.endswith('.sitian') or old.endswith('.sitian.backups'):
            full = os.path.join(OUT_DIR, old)
            try:
                shutil.rmtree(full) if os.path.isdir(full) else os.remove(full)
            except Exception:
                pass
    node, exe = node_and_electron()
    dev = el = None
    try:
        dev = subprocess.Popen([node, os.path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'),
                                '--config', 'vite.config.js'], cwd=ROOT,
                               stdout=open(os.path.join(LOG_DIR, 'gen-vite.log'), 'a', encoding='utf-8'),
                               stderr=subprocess.STDOUT)
        if not wait_http('http://localhost:%d/' % DEV_PORT):
            print('vite 未就绪')
            return 1
        env = dict(os.environ)
        env['NODE_ENV'] = 'development'
        env.pop('ELECTRON_RUN_AS_NODE', None)
        # 🔴 用**干净 user-data-dir**：否则应用启动会恢复“上次的项目”（真实世界），
        #    新项目落盘时会把它的底图/剧本一起写进去（本轮实测：示例里混进 13 段真实剧本）。
        profile = os.path.join(ROOT, 'build', '.sample-profile')
        shutil.rmtree(profile, ignore_errors=True)
        # 🔴 开关必须在 app 路径（'.'）**之前**：放在后面会被当成 App 参数丢掉，
        #    隔离 profile 不生效 → 应用恢复上次项目 → 新文件里混进它的底图与剧本（本轮真踩）。
        el = subprocess.Popen([exe, '--user-data-dir=%s' % profile,
                               '--remote-debugging-port=%d' % CDP_PORT,
                               '--disable-gpu', '--remote-allow-origins=*', '.'],
                              cwd=ROOT, env=env,
                              stdout=open(os.path.join(LOG_DIR, 'gen-electron.log'), 'a', encoding='utf-8'),
                              stderr=subprocess.STDOUT)
        if not wait_port(CDP_PORT):
            print('Electron CDP 未就绪')
            return 1
        cdp = CDP(port=CDP_PORT)
        # 2027-01-02（S2 800×500）：generateCellsProvinces 在页面主线程里同步跑（800×500 / 360 省
        # 约 1–2 分钟），发起它的 Runtime.evaluate 要等主线程空出来才回包；默认 15s 的 ws 超时
        # 会在“还没开始”就抛 WebSocketTimeoutException（旧档 196×122 跑得快没暴露）。这里只放宽读超时。
        cdp.ws.settimeout(600)
        wait_for(cdp, "!!document.querySelector('.app-layout')", timeout=90, desc='应用挂载')
        print('应用已挂载')

        boot = cdp.eval(BOOT)
        print('store:', boot)
        cdp.eval("window.__SAMPLE__.GENERATOR = %s; 1" % json.dumps(args.generator))

        # 1) 新建项目到 sample/
        res = cdp.eval("""(async () => {
          const r = await window.__SAMPLE__.ps.createProject({ name: '示例世界',
            dir: %s });
          return JSON.stringify(r);
        })()""" % json.dumps(OUT_DIR))
        print('createProject:', res)
        info = json.loads(res) if isinstance(res, str) else res
        if not (info and info.get('success', info.get('ok'))):
            print('新建项目失败')
            return 1
        file_path = info.get('filePath') or target
        opened = cdp.eval("""(async () => {
          const r = await window.__SAMPLE__.ps.openProject(%s);
          return JSON.stringify(r);
        })()""" % json.dumps(file_path))
        print('openProject:', opened)

        # 2) 生成 —— cells（默认）或旧 Voronoi 铺底；**先发起、再轮询**
        started = cdp.eval("""(() => {
          const S = window.__SAMPLE__;
          window.__GEN__ = { state: 'running' };
          (async () => {
            try {
              S.st.addBaseMap(S.KEY, { name: '示例大陆' });
              if (S.GENERATOR === 'cells') {
                const scId = S.KEY + '/示例时代一';
                S.st.createScenario(scId, {
                  ownerKey: S.KEY, name: '示例时代一', order: 1,
                  era: { roman: 'I', label: '初', startYear: '100', endYear: '300' },
                  hook: '十四个势力分据河谷与草原，旧秩序尚未被打破。',
                  description: '示例世界的第一段历史。用于演示历史剧本的切片、时间轴与势力归属；数据为程序生成，不代表真实历史。',
                });
                const r = S.st.generateCellsProvinces(S.KEY, {
                  provinces: %d, polities: 14, seed: %d, force: true, scenarioId: scId,
                  spacing: %s, width: %s, height: %s,
                  seaZoneArea: 0,   // 示例保持 360 陆省 / 0 海省（旧档口径）
                  eras: 1,          // 第一时代由生成器出；第二时代由本脚本下面按 8%% 换主生成
                });
                window.__GEN__ = {
                  state: 'done', gen: 'cells',
                  ok: !!(r && r.ok), msg: (r && (r.message || r.reason)) || '',
                  stats: (r && r.stats) || null,
                  terrain: (S.st.baseMaps[S.KEY].terrain || []).length,
                };
                return;
              }
              const lm = await S.st.generateLandmass(S.KEY,
                { seed: %d, landRatio: 0.34, shape: 'continent', provinceCount: %d }, { force: true });
              const terr = S.st.synthesizeBaseMapTerrain(S.KEY, { seed: %d, force: true });
              window.__GEN__ = {
                state: 'done', gen: 'voronoi',
                lm: lm && { ok: lm.ok },
                terr: terr && { ok: terr.ok, cells: terr.cellCount },
                terrain: (S.st.baseMaps[S.KEY].terrain || []).length,
                rivers: (S.st.baseMaps[S.KEY].rivers || []).length,
              };
            } catch (e) {
              window.__GEN__ = { state: 'error', msg: String(e && e.message || e) };
            }
          })();
          return 'started';
        })()""" % (args.provinces, args.seed, json.dumps(args.spacing), json.dumps(args.width),
                  json.dumps(args.height), args.seed, args.provinces, args.seed))
        print('生成已发起:', started)
        gen = None
        t0 = time.time()
        while time.time() - t0 < 180:
            time.sleep(1.0)
            gen = cdp.eval('JSON.stringify(window.__GEN__ || {state:"missing"})')
            state = (gen or {}).get('state') if isinstance(gen, dict) else None
            if state in ('done', 'error'):
                break
        print('生成:', gen)
        gj = json.loads(gen) if isinstance(gen, str) else gen
        if not (gj and gj.get('state') == 'done' and gj.get('terrain')):
            print('造陆失败或超时')
            return 1

        # 3) 两段剧本
        #    · cells：第一段已经由 `generateCellsProvinces` 连势力/归属/真名/配色一起写好了，
        #      这里只补第二段（8% 的省换主，做"演变"演示）—— 分支写在 JS 里，Python 只有一条字符串。
        #    · voronoi（旧路）：两段都现造（旧铺底不写势力与名字）。
        sc = cdp.eval("""(() => {
          const S0 = window.__SAMPLE__;
          if (S0.GENERATOR === 'cells') {
            const id1 = S0.KEY + '/示例时代一';
            const sc1 = S0.st.scenarios[id1] || {};
            const own1 = sc1.ownership || {};
            const polities = sc1.polities || [];
            const ids = polities.map((p) => p.id);
            const hash = (s) => { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; };
            const own2 = {};
            for (const pid of Object.keys(own1)) {
              const h = hash(pid + 's');
              if (h % 100 < 8) {
                const k = ids.indexOf(own1[pid]);
                own2[pid] = ids[(k + 1) % Math.max(1, ids.length)];
              } else {
                own2[pid] = own1[pid];
              }
            }
            S0.st.createScenario(S0.KEY + '/示例时代二', {
              ownerKey: S0.KEY, name: '示例时代二', order: 2,
              era: { roman: 'II', label: '变', startYear: '300', endYear: '500' },
              hook: '边地易主、盟约重排，新的强权开始吞并邻邦。',
              description: '示例世界的第二段历史。与上一时代同一张底图，用于演示跨时代归属变化与时间轴播放；数据为程序生成。',
              polities, ownership: own2,
            });
            return JSON.stringify({ ok: true, provinces: Object.keys(own2).length,
              polities: polities.length,
              changed: Object.keys(own1).filter((k) => own1[k] !== own2[k]).length });
          }
          const S = window.__SAMPLE__;
          const bm = S.st.baseMaps[S.KEY];
          const terrain = bm.terrain || [];
          const syl = ['青','岚','苍','朔','云','霜','霁','澜','川','陇','越','吴','燕','秦','晋','凉','幽','并','冀','扬','荆','益','交','雍','豫','徐','兖','岱'];
          const suf = ['郡','州','原','川','岭','野','丘','关','城','台','泽','坂'];
          const hash = (s) => { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; };
          const nameOf = (id) => { const h = hash(id); return syl[h % syl.length] + syl[(h >>> 5) % syl.length] + suf[(h >>> 11) % suf.length]; };
          const centOf = (p) => { let x = 0, y = 0; const pts = p.points || []; for (const q of pts) { x += q.x; y += q.y; } const n = pts.length || 1; return { x: x / n, y: y / n }; };
          const ordered = terrain.map((p) => ({ p, c: centOf(p) })).sort((a, b) => a.c.x - b.c.x);
          // 14 个势力按 x 分带（连片王国，不是随手分色）
          const P = 14;
          const polNames = ['云','岚','苍','朔','霁','朔','澜','陇','越','燕','秦','晋','凉','幽'];
          const colors = ['#b8433f','#3f6ea8','#4f8a5c','#b08a3e','#7a4f9a','#3f8f8a','#a85f3f','#5f7fa8','#8a6a3f','#4f6a3f','#9a4f6a','#3f5a8a','#8a8a3f','#6a4f8a'];
          const polities = Array.from({ length: P }, (_, i) => ({ id: 'P' + (i + 1), name: polNames[i] + '国', color: colors[i] }));
          const shade = (hex, k) => {
            const n = parseInt(hex.slice(1), 16);
            const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
              .map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
            return '#' + ch.map((v) => v.toString(16).padStart(2, '0')).join('');
          };
          const per = Math.ceil(ordered.length / P);
          const own1 = {}, own2 = {};
          ordered.forEach((it, idx) => {
            const k = Math.min(P - 1, Math.floor(idx / per));
            const pol = polities[k];
            const jitter = 0.92 + ((hash(it.p.id) % 17) / 100);
            it.p.name = nameOf(it.p.id);
            it.p.color = shade(pol.color, jitter);
            own1[it.p.id] = pol.id;
            own2[it.p.id] = (hash(it.p.id + 's') % 100 < 8) ? polities[Math.min(P - 1, k + 1)].id : pol.id;
          });
          const provs = ordered.map((it) => it.p.id);
          S.st.createScenario(S.KEY + '/示例时代一', {
            ownerKey: S.KEY, name: '示例时代一', order: 1,
            era: { roman: 'I', label: '初', startYear: '100', endYear: '300' },
            hook: '十四个势力分据河谷与草原，旧秩序尚未被打破。',
            description: '示例世界的第一段历史。用于演示历史剧本的切片、时间轴与势力归属；数据为程序生成，不代表真实历史。',
            polities, ownership: own1,
            labels: [{ text: '示例海', x: 320, y: 210 }],
          });
          S.st.createScenario(S.KEY + '/示例时代二', {
            ownerKey: S.KEY, name: '示例时代二', order: 2,
            era: { roman: 'II', label: '变', startYear: '300', endYear: '500' },
            hook: '边地易主、盟约重排，新的强权开始吞并邻邦。',
            description: '示例世界的第二段历史。与上一时代同一张底图，用于演示跨时代归属变化与时间轴播放；数据为程序生成。',
            polities, ownership: own2,
          });
          return JSON.stringify({ ok: true, provinces: provs.length,
            scenarios: Object.keys(S.st.scenarios || {}).length });
        })()""")
        print('剧本:', sc)

        # 3.5) 小实体树（世界 → 行星 → 3 区域）：示例不该是“左侧导航空着”的一张裸图
        nodes_js = '''(() => {
          const S = window.__SAMPLE__;
          const mk = (id, name, layer, label, parentId, x, y) => ({
            id, name, layer, layerLabel: label, parentId, tags: [], sourcePath: '',
            coordinate: { x, y },
          });
          S.st.addNode(mk('sample_world', '示例世界', 'world', '世界', null, 0, 0));
          S.st.addNode(mk('sample_planet', '示例行星', 'planet', '行星', 'sample_world', 0, 0));
          ['北部', '中部', '南部'].forEach((n, i) => {
            S.st.addNode(mk('sample_region_' + (i + 1), '示例' + n + '区', 'region', '区域',
              'sample_planet', (i - 1) * 120, 0));
          });
          return JSON.stringify({ ok: true, nodes: (S.st.nodes || []).length });
        })()'''
        nodes = cdp.eval(nodes_js)
        print('实体:', nodes)

        # 4) 存盘
        saved = cdp.eval("""(async () => {
          const r = await window.__SAMPLE__.ps.saveProject({ label: '示例世界生成' });
          return JSON.stringify(r);
        })()""")
        print('保存:', saved)

        # 5) 进剧本视图、选中示例底图、适屏，再截一张图供人眼复核
        try:
            cdp.eval("""(() => {
              const b = Array.from(document.querySelectorAll('button'))
                .find((x) => (x.textContent || '').includes('历史剧本'));
              if (b) b.click();
              return 'clicked';
            })()""")
            time.sleep(1.5)
            cdp.eval("""(() => {
              const S = window.__SAMPLE__;
              const el = document.querySelector('.scenario-map-container');
              const sm = el && el.__vueParentComponent && el.__vueParentComponent.setupState;
              if (!sm) return 'no-scenario-map';
              sm.baseMapKey = S.KEY;
              if (typeof sm.onBaseMapChange === 'function') sm.onBaseMapChange();
              if (typeof sm.fitToView === 'function') sm.fitToView();
              if (typeof sm.render === 'function') sm.render();
              return JSON.stringify({ ok: true, baseMapKey: sm.baseMapKey });
            })()""")
            time.sleep(1.5)
            # 隔离 profile = 首启 → 引导层会挡住整张图；截图前先点「跳过」
            cdp.eval("""(() => {
              const b = Array.from(document.querySelectorAll('button'))
                .find((x) => (x.textContent || '').trim() === '跳过');
              if (b) { b.click(); return 'skipped'; }
              return 'no-onboarding';
            })()""")
            time.sleep(1.2)
        except Exception as e:
            print('切视图失败（不影响产物）:', e)
        try:
            shot = cdp.send('Page.captureScreenshot', {'format': 'png'})
            data = (shot.get('result') or {}).get('data') or (shot.get('data') if isinstance(shot, dict) else '')
            if data:
                with open(os.path.join(OUT_DIR, '示例世界-预览.png'), 'wb') as f:
                    f.write(base64.b64decode(data))
                print('预览图：sample/示例世界-预览.png')
        except Exception as e:
            print('截图失败（不影响产物）:', e)

        if os.path.exists(file_path):
            print('项目文件：%s（%.1f KB）' % (file_path, os.path.getsize(file_path) / 1024))
            # 🔴 污染检查：示例里只许有 sample_land；出现别的底图/剧本 = 又吃到了别的项目
            try:
                import json as _json
                with open(file_path, encoding='utf-8') as f:
                    proj = _json.load(f)
                bags = list(((proj.get('scenarios') or {}).get('baseMaps') or {}).keys())
                scs = list(((proj.get('scenarios') or {}).get('scenarios') or {}).keys())
                foreign = [b for b in bags if b != 'sample_land'] + [s for s in scs if not s.startswith('sample_land/')]
                if foreign:
                    print('🔴 示例被污染（混进别的项目的数据）：%r' % foreign[:6])
                    return 1
                print('干净：baseMaps=%r / scenarios=%d' % (bags, len(scs)))
            except Exception as e:
                print('污染检查失败：', e)
                return 1
            # 🔴 裁自动快照必须放在**最后**（2026-12-03 实测）：步骤 4 存盘后会继续点 UI，
            #    应用会自动保存 → 快照又写回来。这里裁完就退出进程，不会再被覆盖。
            try:
                with open(file_path, encoding='utf-8') as f:
                    proj = _json.load(f)
                n = len(proj.get('snapshots') or [])
                if n:
                    proj['snapshots'] = []
                    with open(file_path, 'w', encoding='utf-8') as f:
                        _json.dump(proj, f, ensure_ascii=False, separators=(',', ':'))
                    print('快照: 裁掉 %d 条 → %.1fMB' % (n, os.path.getsize(file_path) / 1048576.0))
            except Exception as e:
                print('裁快照失败（不影响示例）:', e)
            print('PROVINCES=%d' % gj.get('terrain', 0))
            return 0
        print('没有生成项目文件')
        return 1
    finally:
        for p in (el, dev):
            try:
                if p and p.poll() is None:
                    p.terminate()
            except Exception:
                pass
        time.sleep(1.0)


if __name__ == '__main__':
    sys.exit(main())
