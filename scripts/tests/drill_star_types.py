#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""恒星类型画册演练（2027-01-02 · 恒星类型补全）

给同一颗主恒星依次切换光谱 / 特殊天体类型（G / RG / WD / BD / NS / PSR / BH），
每种拍一张同机位截图到 build/star-types/star-<type>.png，并做两条机检：
  · 视觉半径分档：RG > G > WD/NS/PSR、BH 比 G 小（读 ex.starScreenRect().r）
  · 亮度语义：G / NS 中心亮（>150）；BH 中心是黑视界（<70，吸积盘在环外不在中心）
另外验证编辑态点恒星出现「类型」下拉（sys3d-star-type，13 个选项）。

用法：SITIAN_DEV_PORT=5231 SITIAN_CDP_PORT=9351 python scripts/tests/drill_star_types.py
退出码：0 = 全过；1 = 有判据红；2 = 环境问题
"""
import base64
import json
import os
import sys
import time

try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:  # noqa: BLE001
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, 'scripts', 'tests'))

import run_tests as rt                                        # noqa: E402
from lib.cdp import CDP, wait_for                                 # noqa: E402
from lib.helpers import ensure_data_ready                     # noqa: E402

OUT_DIR = os.path.join(ROOT, 'build', 'star-types')
ROOT_SEL = '[data-testid="system-3d"]'
CANVAS_SEL = '[data-testid="system-3d-canvas"]'
TYPES = ['G', 'RG', 'WD', 'BD', 'NS', 'PSR', 'BH']


def _ex(js_body):
    return """(() => {
      const el = document.querySelector('%s');
      const inst = el && el.__vueParentComponent;
      const ex = (inst && inst.exposed) || {};
      %s
    })()""" % (ROOT_SEL, js_body)


def patch_star(mock_dir):
    """往 mock 加一颗主恒星节点（fixture 只有行星；没有恒星节点就不显示恒星类型 / 无法切换）。"""
    path = os.path.join(mock_dir, 'geodata.json')
    with open(path, encoding='utf-8') as fh:
        d = json.load(fh)
    nodes = d.get('nodes') or []
    host = next((n for n in nodes if n.get('layer') == 'planet'), None)
    if not host:
        return None
    sys_id = host.get('parentId')
    coord = host.get('coordinate') or {'x': 0, 'y': 0}
    star = {
        'id': f'{sys_id}-star-mock',
        'name': '曜川主星',
        'displayName': '曜川主星',
        'layer': 'star',
        'layerLabel': '恒星',
        'parentId': sys_id,
        'starType': 'G',
        'tags': ['恒星'],
        'coordinate': {'x': coord.get('x', 0), 'y': coord.get('y', 0)},
        'wikilinks': [],
    }
    nodes.append(star)
    d['nodes'] = nodes
    with open(path, 'w', encoding='utf-8') as fh:
        json.dump(d, fh, ensure_ascii=False)
    return star


def shoot(cdp, name, wait_ms=380):
    cdp.eval(_ex("try { if (typeof ex.tick === 'function') ex.tick(); } catch (e) {}\nreturn 1;"))
    time.sleep(wait_ms / 1000.0)
    res = cdp.send('Page.captureScreenshot', {'format': 'png', 'fromSurface': True, 'captureBeyondViewport': False})
    data = res.get('data')
    path = os.path.join(OUT_DIR, f'{name}.png')
    with open(path, 'wb') as fh:
        fh.write(base64.b64decode(data))
    return path


def center_lum(path, cx, cy):
    from PIL import Image
    im = Image.open(path).convert('RGB')
    w, h = im.size
    tot = n = 0
    for y in range(max(0, int(cy) - 5), min(h, int(cy) + 6)):
        for x in range(max(0, int(cx) - 5), min(w, int(cx) + 6)):
            r, g, b = im.getpixel((x, y))
            tot += 0.2126 * r + 0.7152 * g + 0.0722 * b
            n += 1
    return tot / max(1, n)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    try:
        from PIL import Image  # noqa: F401
    except Exception as e:  # noqa: BLE001
        print(f'没有 Pillow（{e}）')
        return 2
    handles = []
    report = {'checks': [], 'types': {}}
    try:
        print('1/5 注入 mock + 主恒星节点…')
        rt.setup_mock()
        star = patch_star(rt.MOCK_DATA_DIR)
        if not star:
            print('❌ mock 里找不到行星父系，没法挂主恒星')
            return 2
        rt.free_port(rt.DEV_PORT)
        dev = rt.subprocess.Popen(
            ['cmd', '/c', 'npm', 'run', 'dev'] if os.name == 'nt' else ['npm', 'run', 'dev'],
            cwd=rt.ROOT, stdout=rt.subprocess.DEVNULL, stderr=rt.subprocess.DEVNULL)
        handles.append(rt.ProcessHandle(dev, 'dev'))
        if not rt.wait_port(rt.DEV_PORT):
            print('❌ Vite 起不来')
            return 2
        rt._launch_edge(handles)
        cdp = CDP()
        rt._boot_page(cdp)
        ensure_data_ready(cdp)
        time.sleep(2.2)
        for _try in range(30):
            v = cdp.eval("""(() => {
              try {
                const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
                if (!s || !s.nodes || !s.nodes.length) return 0;
                const host = s.nodes.find((n) => n.layer === 'planet');
                if (!host) return -1;
                const system = s.nodes.find((n) => n.id === host.parentId);
                if (!system) return -2;
                s.enterSystemDetail(system);
                return 1;
              } catch (e) { return -9; }
            })()""")
            if v == 1:
                break
            time.sleep(0.5)
        wait_for(cdp, f"!!document.querySelector('{CANVAS_SEL}')", timeout=40, desc='3D canvas')
        time.sleep(3.2)
        for _try in range(20):
            if cdp.eval("!!document.querySelector('.sys3d-label-star')"):
                break
            time.sleep(0.4)
        cdp.eval(_ex("try { ex.setPaused(true); } catch (e) {}\nreturn 1;"))
        time.sleep(0.4)

        print('2/5 依次切换恒星类型并截图…')
        for t in TYPES:
            cdp.eval(f"""(() => {{
              const s = document.querySelector('#app').__vue_app__._instance.setupState.store;
              const st = s.nodes.find((n) => n.layer === 'star');
              if (st) st.starType = '{t}';
              return 1;
            }})()""")
            time.sleep(1.4)
            cdp.eval(_ex("try { ex.setPaused(true); ex.tick(); } catch (e) {}\nreturn 1;"))
            time.sleep(0.25)
            rect = cdp.eval(_ex("const r = ex.starScreenRect(); return JSON.stringify({ fails: [], r });"))
            try:
                rr = json.loads(rect)['r']
            except Exception:  # noqa: BLE001
                rr = None
            path = shoot(cdp, f'star-{t}')
            lum = center_lum(path, rr['pageCx'], rr['pageCy']) if rr else None
            report['types'][t] = {'r': round(rr['pageR'], 2) if rr else None, 'centerLum': round(lum, 1) if lum is not None else None}
            print(f"   {t}: r={report['types'][t]['r']} 中心亮度={report['types'][t]['centerLum']}")
        tr = report['types']
        ok_r = bool(tr['G']['r'] and tr['RG']['r'] > tr['G']['r'] * 1.35 and tr['WD']['r'] < tr['G']['r'] * 0.6
                    and tr['NS']['r'] < tr['G']['r'] * 0.5 and tr['BH']['r'] < tr['G']['r'] * 0.9)
        report['checks'].append({'id': 'R', 'ok': ok_r, 'detail': f"r: G={tr['G']['r']} RG={tr['RG']['r']} WD={tr['WD']['r']} NS={tr['NS']['r']} BH={tr['BH']['r']}"})
        print(f"   R 半径分档（RG>G>WD/NS，BH<G）：{'✅' if ok_r else '❌'}")
        ok_l = bool(tr['G']['centerLum'] > 150 and tr['NS']['centerLum'] > 150 and tr['BH']['centerLum'] < 70)
        report['checks'].append({'id': 'L', 'ok': ok_l, 'detail': f"中心亮度: G={tr['G']['centerLum']} NS={tr['NS']['centerLum']} BH={tr['BH']['centerLum']}"})
        print(f"   L 亮度语义（G/NS 亮、BH 黑视界）：{'✅' if ok_l else '❌'}")

        print('3/5 编辑态点恒星 → 类型下拉…')
        cdp.eval("""(() => { const b = document.querySelector('[data-testid="sys3d-edit-toggle"]');
          if (b && (b.textContent || '').trim() === '编辑') b.click(); return 1; })()""")
        time.sleep(0.5)
        rect = json.loads(cdp.eval(_ex("const r = ex.starScreenRect(); return JSON.stringify({ fails: [], r });")))['r']
        for ev in ('mouseMoved', 'mousePressed', 'mouseReleased'):
            cdp.send('Input.dispatchMouseEvent', {'type': ev, 'x': rect['pageCx'], 'y': rect['pageCy'], 'button': 'left', 'clickCount': 1})
        time.sleep(0.4)
        card = cdp.eval("""(() => {
          const sel = document.querySelector('[data-testid="sys3d-star-type"]');
          const card = document.querySelector('[data-testid="sys3d-viewcard"]');
          const editCard = document.querySelector('[data-testid="sys3d-card"]');
          return JSON.stringify({ card: !!card, editCard: !!editCard, sel: !!sel,
            opts: sel ? sel.querySelectorAll('option').length : 0, text: card ? card.textContent : '' });
        })()""")
        try:
            cd = json.loads(card) if isinstance(card, str) else {}
        except Exception:  # noqa: BLE001
            cd = {}
        ok_c = bool(cd.get('card')) and bool(cd.get('sel')) and cd.get('opts') == 13 and not cd.get('editCard') and '黑洞' in (cd.get('text') or '')
        report['checks'].append({'id': 'C', 'ok': ok_c, 'detail': json.dumps(cd, ensure_ascii=False)})
        print(f"   C 恒星卡编辑态（黑洞下 13 个类型选项、不出行星卡）：{'✅' if ok_c else '❌'} {cd}")
        shoot(cdp, 'star-bh-card')
        with open(os.path.join(OUT_DIR, 'report.json'), 'w', encoding='utf-8') as fh:
            json.dump(report, fh, ensure_ascii=False, indent=2)
        bad = [c for c in report['checks'] if not c['ok']]
        print(f'判据：{len(report["checks"]) - len(bad)}/{len(report["checks"])} 通过；图在 {OUT_DIR}')
        return 1 if bad else 0
    finally:
        for h in handles:
            try:
                h.stop()
            except Exception:  # noqa: BLE001
                pass
        try:
            rt.free_port(rt.DEV_PORT)
            rt.free_port(rt.CDP_PORT)
            rt.teardown_mock()
        except Exception:  # noqa: BLE001
            pass


if __name__ == '__main__':
    sys.exit(main())
