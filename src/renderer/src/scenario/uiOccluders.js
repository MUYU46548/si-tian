// scenario/uiOccluders.js — 浮在画布上的 UI 面板矩形（2026-12-07）
//
// 为什么要这个：用户 2026-12-07 看图时说「左栏挡住了一大片，根本读不清」——
// 「历史剧本」左栏是**半透明**的，底下的省名既看不清、又占了排布名额，
// 排进去等于白排。标签层（`layers/labels.js`）拿不到 DOM，所以由组件调这里量好、
// 通过 `view.uiOccluders` 注进去。
//
// 口径：
//   · 只算**常驻且面积大**的那一块（`.scenario-list-panel`）；
//     工具栏在画布外、时间轴很窄，不计 —— 免得把整屏都当障碍，把标签全挤没。
//   · 坐标换算到**画布内的屏幕坐标**（与 `labels.js` 的布局空间一致），外扩 4px 留缝。
//   · 任何一步拿不到（DOM 没挂 / 隐藏 / 尺寸异常）→ 返回空数组，退化成旧行为，不报错。
//
// 为什么单独一个文件：`ScenarioMap.vue` 有 ≤6,120 行闸门
// （`unit/test_scenario_map_split.js` m1），这段放进去就超了。

/**
 * 当前盖在画布上的 UI 面板矩形（屏幕坐标，相对画布左上角）。
 *
 * @param {HTMLCanvasElement|null} canvasEl 画布元素
 * @returns {Array<{x0:number,y0:number,x1:number,y1:number}>} 空数组 = 没有遮挡（旧行为）
 */
export function uiOccluderBoxes(canvasEl) {
  try {
    if (!canvasEl || typeof canvasEl.getBoundingClientRect !== 'function') return [];
    if (typeof document === 'undefined') return [];
    const host = document.querySelector('.scenario-map-container');
    if (!host) return [];
    const panel = host.querySelector('.scenario-list-panel');
    if (!panel) return [];
    const pr = panel.getBoundingClientRect();
    if (!pr || pr.width < 40 || pr.height < 40) return [];
    const cr = canvasEl.getBoundingClientRect();
    if (!cr || !cr.width) return [];
    const x0 = pr.left - cr.left - 4;
    const y0 = pr.top - cr.top - 4;
    const x1 = pr.right - cr.left + 4;
    const y1 = pr.bottom - cr.top + 4;
    if (x1 <= 0 || y1 <= 0) return [];
    return [{ x0, y0, x1, y1 }];
  } catch (_) {
    return [];
  }
}
