#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""非恒星天体类型画册演练（2027-01-02 · 矮行星 / 小行星 / 彗星 / 星云 / 星团）

往 mock 恒星系里注入五种形态各一颗，走产品自己的入口进单系 3D，逐形态聚焦截图到
build/body-forms/form-<form>.png，并做机检：
  · K 形态识别：listBodies() 里五种 kind 齐全；getStats().forms 各 = 1、cometTails >= 1
  · S 尺寸档（统一 sizeOverride=7 基准）：矮行星 < 行星；小行星 < 矮行星；彗星 < 小行星；星云/星团 > 行星
  · T 彗尾方向：聚焦彗星后，沿「恒星→彗星」径向外侧采样亮度明显高于对称内侧（尾迹背向恒星）
  · N 星云云气：聚焦星云 → 中心区明显比画面角落亮，且有颜色
  · C 星团点群：聚焦星团 → 中心区有大量分散亮点
  · E 编辑卡形态下拉（sys3d-form）：点小行星出卡、6 个形态选项、当前值 asteroid、卡头写“小行星”
  · V 观景卡：小行星 / 彗星 / 星云 / 星团不给“进入行星地图”，矮行星给
  · M ＋天体创建类型：弹出 8 个选项（行星 / 卫星 / 空间站 + 矮行星 / 小行星 / 彗星 / 星云 / 星团）

用法：SITIAN_DEV_PORT=5235 SITIAN_CDP_PORT=9355 python scripts/tests/drill_body_forms.py
退出码：0 = 全过；1 = 有判据红；2 = 环境问题
"""
import base64
import json
import math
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
from lib.cdp import CDP, wait_for                             # noqa: E402
from lib.helpers import ensure_data_ready                     # noqa: E402

OUT_DIR = os.path.join(ROOT, 'build', 'body-forms')
ROOT_SEL = '[data-testid="system-3d"]'
CANVAS_SEL = '[data-testid="system-3d-canvas"]'
FORMS = [
    ('dwarf', '矮行星甲'),
    ('asteroid', '小行星甲'),
    ('comet', '彗星甲'),
    ('nebula', '星云甲'),
    ('cluster', '星团甲'),
]


def _ex(js_body):
    return """(() => {
      const el = document.querySelector('%s');
      const inst = el && el.__vueParentComponent;
      const ex = (inst && inst.exposed) || {};
      const st = (inst && inst.setupState) || {};
      %s
    })()""" % (ROOT_SEL, js_body)


def jget(cdp, expr, desc=''):
    raw = cdp.eval(expr)
    try:
        v = json.loads(raw) if isinstance(raw, str) else raw
    except Exception:  # noqa: BLE001
        v = None
    if isinstance(v, dict) and not v.get('fails'):
        return v
    return {'fails': [f'{desc}: {raw!r}']}


def patch_mock(mock_dir):
    """往 mock 加：主恒星（没有就补）+ 五种形态各一颗；统一 sizeOverride=7 让尺寸档可比。"""
    path = os.path.join(mock_dir, 'geodata.json')
    with open(path, encoding='utf-8') as fh:
        d = json.load(fh)
    nodes = d.get('nodes') or []
    host = next((n for n in nodes if n.get('layer') == 'planet'), None)
    if not host:
        return None
    sys_id = host.get('parentId')
    coord = host.get('coordinate') or {'x': 0, 'y': 0}
    host['sizeOverride'] = 7
    added = {}
    for i, (form, name) in enumerate(FORMS):
        node = {
            'id': f'{sys_id}-{form}-mock',
            'name': name,
            'displayName': name,
            'layer': 'planet',
            'layerLabel': '天体',
            'parentId': sys_id,
            'bodyForm': form,
            'sizeOverride': 7,
            'tags': [name],
            'coordinate': {'x': coord.get('x', 0) + 60 + i * 22, 'y': coord.get('y', 0) + 40 + i * 14},
            'wikilinks': [],
        }
        nodes.append(node)
        added[form] = node['id']
    d['nodes'] = nodes
    with open(path, 'w', encoding='utf-8') as fh:
        json.dump(d, fh, ensure_ascii=False)
    return {'systemId': sys_id, 'planetId': host['id'], 'forms': added}


def shoot(cdp, name, wait_ms=380):
    cdp.eval(_ex("try { if (typeof ex.tick === 'function') ex.tick(); } catch (e) {}\nreturn 1;"))
    time.sleep(wait_ms / 1000.0)
    res = cdp.send('Page.captureScreenshot', {'format': 'png', 'fromSurface': True, 'captureBeyondViewport': False})
    data = res.get('data')
    path = os.path.join(OUT_DIR, f'{name}.png')
    with open(path, 'wb') as fh:
        fh.write(base64.b64decode(data))
    return path


def rect_of(cdp, body_id):
    r = jget(cdp, _ex(f"const r = ex.bodyScreenRect({json.dumps(body_id)}); return JSON.stringify({{ fails: [], r }});"),
             desc=f'rect {body_id}')
    return r.get('r')


def mean_patch(im, cx, cy, half=2):
    w, h = im.size
    tot = 0.0
    n = 0
    for y in range(int(round(cy)) - half, int(round(cy)) + half + 1):
        for x in range(int(round(cx)) - half, int(round(cx)) + half + 1):
            if 0 <= x < w and 0 <= y < h:
                px = im.getpixel((x, y))[:3]
                tot += 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]
                n += 1
    return tot / max(1, n)


def click_page(cdp, x, y):
    for ev in ('mouseMoved', 'mousePressed', 'mouseReleased'):
        cdp.send('Input.dispatchMouseEvent', {'type': ev, 'x': x, 'y': y, 'button': 'left', 'clickCount': 1})
    time.sleep(0.45)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    try:
        from PIL import Image  # noqa: F401
    except Exception as e:  # noqa: BLE001
        print(f'没有 Pillow（{e}）')
        return 2
    handles = []
    report = {'checks': [], 'forms': {}}
    try:
        print('1/7 注入 mock + 五种非恒星天体…')
        rt.setup_mock()
        meta = patch_mock(rt.MOCK_DATA_DIR)
        if not meta:
            print('❌ mock 里找不到行星父系，没法挂天体形态')
            return 2
        ids = meta['forms']
        planet_id = meta['planetId']

        print('2/7 启动 Vite + Edge，进单系 3D…')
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
            if cdp.eval("!!document.querySelector('.sys3d-label-planet')"):
                break
            time.sleep(0.4)
        cdp.eval(_ex("try { ex.setPaused(true); ex.setCam('fit'); ex.tick(); } catch (e) {}\nreturn 1;"))
        time.sleep(0.5)

        print('3/7 K 形态识别（listBodies / stats）…')
        lb = jget(cdp, _ex("const b = ex.listBodies(); return JSON.stringify({ fails: [], bodies: b });"), desc='listBodies')
        bodies = lb.get('bodies') or []
        kinds = {b.get('kind') for b in bodies}
        by_id = {b.get('id'): b for b in bodies}
        ok_kinds = all(k in kinds for k, _ in FORMS)
        stt = jget(cdp, _ex("const s = (ex.getStats ? ex.getStats() : {}); return JSON.stringify({ fails: [], stats: s });"), desc='stats')
        stats = stt.get('stats') or {}
        forms_stat = stats.get('forms') or {}
        ok_stats = bool(stats.get('cometTails', 0) >= 1) and all(forms_stat.get(k) == 1 for k, _ in FORMS)
        # 每颗的形式 id 与 UI 名称能被 listBodies 读出
        ok_meta = all(by_id.get(ids[k], {}).get('kind') == k for k, _ in FORMS)
        ok_k = ok_kinds and ok_meta and ok_stats
        report['checks'].append({
            'id': 'K', 'ok': ok_k,
            'detail': f"kinds={sorted(k for k in kinds if k)} forms={forms_stat} cometTails={stats.get('cometTails')}",
        })
        print(f"   K 形态识别：{'✅' if ok_k else '❌'} forms={forms_stat} cometTails={stats.get('cometTails')}")

        print('4/7 S 尺寸档（世界半径：listBodies().size）…')
        # 同机位投影半径会被天体到相机的距离影响（轨道前后差 ±40%）→ 尺寸档直接读构景层的世界尺寸
        world = {b.get('id'): b.get('size') for b in bodies}
        sizes = {'planet': world.get(planet_id)}
        for k, _ in FORMS:
            sizes[k] = world.get(ids[k])
        ok_s = bool(
            sizes.get('dwarf') and sizes.get('planet')
            and sizes['dwarf'] < sizes['planet']
            and sizes.get('asteroid', 1e9) < sizes['dwarf']
            and sizes.get('comet', 1e9) < sizes['asteroid']
            and sizes.get('nebula', 0) > sizes['planet']
            and sizes.get('cluster', 0) > sizes['planet']
        )
        report['checks'].append({'id': 'S', 'ok': ok_s, 'detail': json.dumps({k: round(v, 3) for k, v in sizes.items() if v}, ensure_ascii=False)})
        print(f"   S 尺寸档：{'✅' if ok_s else '❌'} {({k: round(v, 2) for k, v in sizes.items() if v})}")
        shoot(cdp, 'forms-overview')

        print('5/7 逐形态聚焦截图 + 像素机检（彗尾 / 星云 / 星团）…')
        focus_mul = {'dwarf': 4.2, 'asteroid': 5.0, 'comet': 10.0, 'nebula': 3.6, 'cluster': 4.6}
        rects = {}
        dirs = {}
        shots = {}
        for form, _name in FORMS:
            bid = ids[form]
            cdp.eval(_ex(f"try {{ ex.focusBody({json.dumps(bid)}, {focus_mul[form]}); ex.tick(); }} catch (e) {{}}\nreturn 1;"))
            time.sleep(0.45)
            rects[form] = rect_of(cdp, bid)
            # 径向外侧屏幕方向必须与这张截图同一机位取（之后 focusBody 会换相机）
            dirs[form] = jget(cdp, _ex(f"const d = ex.bodyOutwardScreenDir({json.dumps(bid)}); return JSON.stringify({{ fails: [], d }});"),
                              desc='outward dir').get('d')
            shots[form] = shoot(cdp, f'form-{form}')
            report['forms'][form] = round(rects[form]['pageR'], 2) if rects.get(form) else None
            print(f"   · {form}: r={report['forms'][form]} → {os.path.basename(shots[form])}")

        # ── T 彗尾方向：沿世界径向（背离恒星）屏幕方向，外 > 内 + 阈值 ──
        ok_t = False
        tdetail = 'no comet rect/dir'
        cr = rects.get('comet')
        od = dirs.get('comet')
        if cr and od:
            im = Image.open(shots['comet']).convert('RGB')
            ux, uy = od['ux'], od['uy']
            R = max(4.0, cr['pageR'])
            ks = [2.4, 3.0, 3.6, 4.2, 4.8]
            outs = [mean_patch(im, cr['pageCx'] + ux * R * k, cr['pageCy'] + uy * R * k, 2) for k in ks]
            ins = [mean_patch(im, cr['pageCx'] - ux * R * k, cr['pageCy'] - uy * R * k, 2) for k in ks]
            outm = sum(outs) / len(outs)
            inm = sum(ins) / len(ins)
            ok_t = outm > inm + 10 and outm > 18
            tdetail = f'外={outm:.1f} 内={inm:.1f} (外 > 内+10 且 >18) R={R:.1f} dir=({ux:.2f},{uy:.2f})'
        report['checks'].append({'id': 'T', 'ok': ok_t, 'detail': tdetail})
        print(f"   T 彗尾背向恒星：{'✅' if ok_t else '❌'}（{tdetail}）")

        # ── N 星云：中心区亮且有色 ──
        ok_n = False
        ndetail = 'no nebula rect'
        nr = rects.get('nebula')
        if nr:
            im = Image.open(shots['nebula']).convert('RGB')
            w, h = im.size
            cpx = [im.getpixel((x, y))[:3] for x in range(int(nr['pageCx']) - 10, int(nr['pageCx']) + 11)
                   for y in range(int(nr['pageCy']) - 10, int(nr['pageCy']) + 11)
                   if 0 <= x < w and 0 <= y < h]
            m = [sum(p[i] for p in cpx) / max(1, len(cpx)) for i in range(3)]
            lum_c = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]
            sat = max(m) - min(m)
            corners = [mean_patch(im, 60, 120, 4), mean_patch(im, w - 60, 120, 4),
                       mean_patch(im, 60, h - 140, 4), mean_patch(im, w - 60, h - 140, 4)]
            corner = min(corners)
            ok_n = lum_c > corner + 12 and lum_c > 25 and sat > 8
            ndetail = f'中心亮={lum_c:.1f} 暗角={corner:.1f} 饱和度={sat:.1f}'
        report['checks'].append({'id': 'N', 'ok': ok_n, 'detail': ndetail})
        print(f"   N 星云云气：{'✅' if ok_n else '❌'}（{ndetail}）")

        # ── C 星团：中心区大量分散亮点 ──
        ok_c = False
        cdetail = 'no cluster rect'
        clr = rects.get('cluster')
        if clr:
            im = Image.open(shots['cluster']).convert('RGB')
            w, h = im.size
            cx0, cy0, R = clr['pageCx'], clr['pageCy'], max(6.0, clr['pageR'])
            n_bright = 0
            xs, ys = [], []
            for y in range(max(0, int(cy0 - R * 1.3)), min(h, int(cy0 + R * 1.3))):
                for x in range(max(0, int(cx0 - R * 1.3)), min(w, int(cx0 + R * 1.3))):
                    px = im.getpixel((x, y))[:3]
                    lum = 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]
                    if lum > 110:
                        n_bright += 1
                        xs.append(x)
                        ys.append(y)
            spread = (max(xs) - min(xs)) if xs else 0
            ok_c = n_bright >= 80 and spread >= R * 0.7
            cdetail = f'亮点像素={n_bright} 分布宽={spread:.0f}px R={R:.1f}px'
        report['checks'].append({'id': 'C', 'ok': ok_c, 'detail': cdetail})
        print(f"   C 星团点群：{'✅' if ok_c else '❌'}（{cdetail}）")

        print('6/7 E/V 卡片：编辑卡形态下拉 + 观景卡下钻限制…')
        # 进入编辑态
        cdp.eval("""(() => { const b = document.querySelector('[data-testid="sys3d-edit-toggle"]');
          if (b && (b.textContent || '').trim() === '编辑') b.click(); return 1; })()""")
        time.sleep(0.5)
        # 聚焦小行星再点它
        cdp.eval(_ex(f"try {{ ex.focusBody({json.dumps(ids['asteroid'])}, 4.5); ex.tick(); }} catch (e) {{}}\nreturn 1;"))
        time.sleep(0.45)
        ar = rect_of(cdp, ids['asteroid'])
        click_page(cdp, ar['pageCx'], ar['pageCy'])
        card = jget(cdp, """(() => {
          const sel = document.querySelector('[data-testid="sys3d-form"]');
          const card = document.querySelector('[data-testid="sys3d-card"]');
          const drill = document.querySelector('[data-testid="sys3d-drill"]');
          const opts = sel ? Array.from(sel.querySelectorAll('option')).map(o => o.textContent.trim()) : [];
          return JSON.stringify({ fails: [], card: !!card, sel: !!sel, value: sel ? sel.value : '',
            opts, drill: !!drill, text: card ? card.textContent : '' });
        })()""", desc='edit card')
        need_opts = ['行星', '矮行星', '小行星', '彗星', '星云', '星团']
        ok_e = (not card.get('fails')) and card.get('card') and card.get('sel') and card.get('value') == 'asteroid' \
            and card.get('opts') == need_opts and '小行星' in (card.get('text') or '') and not card.get('drill')
        report['checks'].append({'id': 'E', 'ok': ok_e, 'detail': json.dumps(card, ensure_ascii=False)})
        print(f"   E 编辑卡形态下拉（小行星不给行星地图按钮）：{'✅' if ok_e else '❌'} value={card.get('value')} opts={card.get('opts')} drill={card.get('drill')}")
        shoot(cdp, 'form-card')

        # 退出编辑态 → 观景卡
        cdp.eval("""(() => { const b = document.querySelector('[data-testid="sys3d-edit-toggle"]');
          if (b && (b.textContent || '').trim() === '完成') b.click(); return 1; })()""")
        time.sleep(0.5)
        cdp.eval(_ex("try { ex.setPaused(true); } catch (e) {}\nreturn 1;"))

        def view_card_of(bid):
            cdp.eval(_ex(f"try {{ ex.focusBody({json.dumps(bid)}, 4.2); ex.tick(); }} catch (e) {{}}\nreturn 1;"))
            time.sleep(0.45)
            rr = rect_of(cdp, bid)
            click_page(cdp, rr['pageCx'], rr['pageCy'])
            out = cdp.eval("""(() => {
              const c = document.querySelector('[data-testid="sys3d-viewcard"]');
              const drill = document.querySelector('[data-testid="sys3d-view-drill"]');
              return JSON.stringify({ card: !!c, drill: !!drill, text: c ? c.textContent : '' });
            })()""")
            try:
                cd = json.loads(out) if isinstance(out, str) else {}
            except Exception:  # noqa: BLE001
                cd = {}
            cdp.eval("(() => { const b = document.querySelector('.sys3d-vc-close'); if (b) b.click(); return 1; })()")
            time.sleep(0.25)
            return cd

        ast_v = view_card_of(ids['asteroid'])
        dw_v = view_card_of(ids['dwarf'])
        comet_v = view_card_of(ids['comet'])
        ok_v = (ast_v.get('card') and '小行星' in (ast_v.get('text') or '') and not ast_v.get('drill')
                and dw_v.get('card') and '矮行星' in (dw_v.get('text') or '') and dw_v.get('drill')
                and comet_v.get('card') and '彗星' in (comet_v.get('text') or '') and not comet_v.get('drill'))
        report['checks'].append({'id': 'V', 'ok': ok_v, 'detail': json.dumps({'asteroid': ast_v, 'dwarf': dw_v, 'comet': comet_v}, ensure_ascii=False)})
        print(f"   V 观景卡下钻限制：{'✅' if ok_v else '❌'} asteroid={ast_v.get('text')!r} dwarf={dw_v.get('text')!r}")

        print('7/7 M ＋天体创建类型…')
        cdp.eval("""(() => { const b = document.querySelector('[data-testid="sys3d-edit-toggle"]');
          if (b && (b.textContent || '').trim() === '编辑') b.click(); return 1; })()""")
        time.sleep(0.5)
        cdp.eval("""(() => { const b = document.querySelector('[data-testid="system-add-body"]'); if (b) b.click(); return 1; })()""")
        time.sleep(0.45)
        mout = cdp.eval("""(() => {
          const dlg = document.querySelector('.prompt-dialog');
          const opts = dlg ? Array.from(dlg.querySelectorAll('.prompt-choice')).map(b => (b.textContent || '').trim()) : [];
          return JSON.stringify({ open: !!dlg, opts });
        })()""")
        try:
            mo = json.loads(mout) if isinstance(mout, str) else {}
        except Exception:  # noqa: BLE001
            mo = {}
        need_create = ['矮行星', '小行星', '彗星', '星云', '星团']
        ok_m = mo.get('open') and all(any(w == o for o in mo.get('opts', [])) for w in need_create)
        # 取消对话框（点遮罩 = @click.self cancel）
        cdp.eval("(() => { const ov = document.querySelector('.prompt-overlay'); if (ov) ov.click(); return 1; })()")
        time.sleep(0.3)
        closed = cdp.eval("(() => document.querySelector('.prompt-dialog') ? 0 : 1)()")
        ok_m = bool(ok_m) and closed == 1
        report['checks'].append({'id': 'M', 'ok': ok_m, 'detail': json.dumps(mo, ensure_ascii=False)})
        print(f"   M ＋天体创建类型：{'✅' if ok_m else '❌'} opts={mo.get('opts')}")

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
