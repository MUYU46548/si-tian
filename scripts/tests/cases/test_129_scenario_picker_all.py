"""用例 129：剧本卡片墙 —— 12 条剧本全部可见 + 搜索/筛选/计数 + 正常模块页（不是全屏遮罩）。

暮雨 2026-10-19 实测：“卡片墙根本不展示所有剧本”“左边导航栏依旧遮不住”。
暮雨 2026-12-17 安装版实测：“选择项目的窗口在选历史剧本的时候会永久隐藏，
说明整个历史剧本选择器本质上还是盖在所有东西上的大号遮罩。”

本用例守：
  · 12 条剧本 → 12 张卡（不是只渲染前几张）；
  · “共 N / N”计数 + 搜索能缩小子集 + 无匹配有回执；
  · 卡片墙是 main-content 内的正常模块页：左侧导航可见、不是 fixed 遮罩、不压顶栏；
  · 卡片墙打开时点“项目”→ 项目面板浮在卡片墙之上、elementFromPoint 命中面板内
    （旧实现 z-index:5000 遮罩把项目面板永久盖住，用户以为项目按钮是死的）。
"""
import json
import time

from lib.cdp import wait_for

STORE = "document.querySelector('#app').__vue_app__._instance.setupState.store"

SETUP = r"""
(() => {
  const s = __STORE__;
  const KEY = 'case129';
  if (!s.baseMaps[KEY]) s.addBaseMap(KEY, { name: KEY });
  s.baseMaps[KEY].terrain = [{
    id: 'p129', name: '省129', kind: 'land',
    points: [{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100}],
  }];
  for (const k of Object.keys(s.scenarios || {})) if (k.startsWith(KEY)) s.removeScenario(k);
  for (let i = 1; i <= 12; i++) {
    s.createScenario(KEY + '/剧本' + String(i).padStart(2, '0'), {
      ownerKey: KEY, name: '剧本' + String(i).padStart(2, '0'), order: i,
      era: { roman: 'Ⅰ', label: '一', startYear: String(2000 + i), endYear: String(2010 + i) },
      polities: [], ownership: {},
    });
  }
  window.__SKIP_SCENARIO_PICKER = false;
  return JSON.stringify({ count: Object.keys(s.scenarios || {}).filter(k => k.startsWith(KEY)).length });
})()
"""


def run(cdp):
    wait_for(cdp, "!!document.querySelector('.app-layout')", desc='应用挂载')
    cdp.eval(SETUP.replace('__STORE__', STORE))
    cdp.eval("(() => { const b = Array.from(document.querySelectorAll('button'))"
             ".find(x => (x.textContent || '').includes('历史剧本')); if (b) b.click(); return 'ok'; })()")
    wait_for(cdp, "!!document.querySelector('[data-testid=\"scenario-picker\"]')", timeout=20, desc='卡片墙')
    wait_for(cdp, "document.querySelectorAll('.sp-card').length >= 12", timeout=20, desc='12 张卡')

    cards = cdp.eval("document.querySelectorAll('.sp-card').length")
    count_text = cdp.eval("(document.querySelector('[data-testid=\"sp-count\"]') || {}).textContent || ''")
    if cards != 12:
        return False, f'卡片数不是 12：{cards}'
    if '12 / 12' not in str(count_text):
        return False, f'计数不对：{count_text}'

    # 搜索：剧本 01 → 1 张
    cdp.eval("(() => { const el = document.querySelector('[data-testid=\"sp-search\"]');"
             " el.value = '剧本01'; el.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()")
    wait_for(cdp, "document.querySelectorAll('.sp-card').length === 1", timeout=10, desc='搜索缩到 1 张')
    # 无匹配
    cdp.eval("(() => { const el = document.querySelector('[data-testid=\"sp-search\"]');"
             " el.value = '不存在的剧本zzz'; el.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()")
    wait_for(cdp, "!!document.querySelector('[data-testid=\"sp-no-match\"]')", timeout=10, desc='无匹配回执')
    # 清空 → 回到 12
    cdp.eval("(() => { const el = document.querySelector('[data-testid=\"sp-search\"]');"
             " el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()")
    wait_for(cdp, "document.querySelectorAll('.sp-card').length === 12", timeout=10, desc='清空恢复 12')

    # 结构性判据（2026-12-18：卡片墙 = `.main-content` 内的正常模块页）：
    #   · 左侧导航留在 DOM 里且可见（不再是靠遮罩盖住）；
    #   · 卡片墙不是 fixed / Teleport，从顶栏下沿开始；
    #   · 卡片墙的右边界就是导航的右边界（不重叠）。
    lay_raw = cdp.eval("""(() => {
      const picker = document.querySelector('[data-testid="scenario-picker"]');
      const nav = document.querySelector('.tree-navigation');
      const toolbar = document.querySelector('.toolbar');
      const sw = document.querySelector('[data-testid="module-switch"]');
      const pr = picker ? picker.getBoundingClientRect() : null;
      const nr = nav ? nav.getBoundingClientRect() : null;
      const tr = toolbar ? toolbar.getBoundingClientRect() : null;
      const sr = sw ? sw.getBoundingClientRect() : null;
      const hit = sr ? document.elementFromPoint(sr.x + sr.width / 2, sr.y + sr.height / 2) : null;
      let navHit = 'none';
      if (nr) {
        const e = document.elementFromPoint(nr.x + Math.min(nr.width / 2, 60), nr.y + 80);
        navHit = e ? (e.closest('.tree-navigation') ? 'nav' : String(e.className || e.tagName).slice(0, 60)) : 'none';
      }
      return JSON.stringify({
        picker: pr ? [Math.round(pr.left), Math.round(pr.top), Math.round(pr.width), Math.round(pr.height)] : null,
        nav: nr ? [Math.round(nr.left), Math.round(nr.top), Math.round(nr.width), Math.round(nr.height)] : null,
        toolbarBottom: tr ? Math.round(tr.bottom) : null,
        pickerPos: picker ? getComputedStyle(picker).position : null,
        inMain: !!(picker && picker.closest('.main-content')),
        parentIsBody: !!(picker && picker.parentElement === document.body),
        switchHit: hit ? (hit.closest('[data-testid="module-switch"]') ? 'switch' : String(hit.className || hit.tagName)) : 'none',
        navHit,
      });
    })()""")
    try:
        L = json.loads(lay_raw)
    except Exception:
        return False, f'卡片墙布局探针失败：{str(lay_raw)[:200]}'
    if not L.get('picker'):
        return False, '卡片墙没有渲染尺寸'
    if not L.get('inMain'):
        return False, '卡片墙不在 .main-content 内（又变成全屏遮罩）'
    if L.get('parentIsBody') or L.get('pickerPos') == 'fixed':
        return False, f"卡片墙仍是 fixed 遮罩/Teleport（pos={L.get('pickerPos')}）"
    if not L.get('nav') or L['nav'][2] < 100:
        return False, f"卡片墙打开时左侧导航不见了：{L.get('nav')}"
    if L.get('navHit') != 'nav':
        return False, f"左侧导航被卡片墙盖住（命中 {L.get('navHit')}）"
    if L['picker'][0] < L['nav'][0] + L['nav'][2] - 1:
        return False, f"卡片墙与左侧导航重叠（picker.left={L['picker'][0]}，nav.right={L['nav'][0] + L['nav'][2]}）"
    if L.get('toolbarBottom') is not None and L['picker'][1] < L['toolbarBottom'] - 1:
        return False, f"卡片墙压住了顶部栏（pickerTop={L['picker'][1]} < toolbarBottom={L['toolbarBottom']}）"
    if L.get('switchHit') != 'switch':
        return False, f"卡片墙打开时模块页签点不到（命中的是 {L.get('switchHit')}）"

    # 关键回归（用户 2026-12-17）：卡片墙打开时点“项目”→ 项目面板必须浮在上面、命中面板内
    opened = cdp.eval("""(() => {
      const b = Array.from(document.querySelectorAll('.toolbar button'))
        .find(x => (x.textContent || '').trim() === '项目');
      if (!b) return 'no-btn';
      b.click(); return 'clicked';
    })()""")
    if opened != 'clicked':
        return False, f'工具栏找不到“项目”按钮：{opened}'
    wait_for(cdp, "!!document.querySelector('.project-panel')", timeout=10, desc='项目面板打开')
    time.sleep(0.2)
    panel_raw = cdp.eval("""(() => {
      const p = document.querySelector('.project-panel');
      if (!p) return JSON.stringify({ panel: null });
      const r = p.getBoundingClientRect();
      const x = Math.max(2, Math.min(innerWidth - 2, r.x + r.width / 2));
      const y = Math.max(2, Math.min(innerHeight - 2, r.y + Math.min(40, r.height / 2)));
      const hit = document.elementFromPoint(x, y);
      return JSON.stringify({
        panel: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
        hitInside: !!(hit && hit.closest('.project-panel')),
        hit: hit ? (String(hit.className || '').slice(0, 80) || hit.tagName) : 'none',
        pickerStill: !!document.querySelector('[data-testid="scenario-picker"]'),
      });
    })()""")
    try:
        P = json.loads(panel_raw)
    except Exception:
        return False, f'项目面板布局探针失败：{str(panel_raw)[:200]}'
    if not P.get('panel') or P['panel'][2] <= 0 or P['panel'][3] <= 0:
        return False, f"项目面板没有可见尺寸：{P.get('panel')}"
    if not P.get('hitInside'):
        return False, f"卡片墙打开时项目面板被盖住（命中 {P.get('hit')}）—— 用户点的“项目”像死按钮"
    if not P.get('pickerStill'):
        return False, '打开项目面板时卡片墙被关掉了（应该只是正常浮层，不丢选择上下文）'
    # 关掉面板（点回工具栏“项目”），保持卡片墙原状态
    cdp.eval("(() => { const b = Array.from(document.querySelectorAll('.toolbar button'))"
             ".find(x => (x.textContent || '').trim() === '项目'); if (b) b.click(); return 'ok'; })()")
    time.sleep(0.2)
    if cdp.eval("!!document.querySelector('.project-panel')"):
        return False, '再点“项目”没能收起面板'

    return True, (f'12 张卡 / 计数 {str(count_text).strip()} / 搜索可缩到 1 / 无匹配回执 / '
                  f'左导航可见且不重叠 / 点“项目”面板在上层可点')
