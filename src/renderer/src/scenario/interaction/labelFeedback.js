// scenario/interaction/labelFeedback.js — 手动标签（T 工具）的可见反馈（2026-12-13）
//
// 用户 2026-12-11：「又卡又烂、没有视觉提示、不知道有没有选中、点下去没反应。」
// 这张卡只补“看得见”：悬停虚线框 + grab 光标；点中后虚线框常驻、状态栏说“已选中”；
// 点空白先明确“这里没有可移动的地名”（第二次空白才新建）；相机/工具/图层一动就清。
//
// 单位：`hitTestAreaLabel` 返回的 `box` 是 **CSS 屏幕 px**；绘制时把 context 重置到 dpr，
// 不能用带相机变换的坐标系，否则缩放后框会跟着地图跑。

import { ref, watch, onMounted, onUnmounted } from 'vue';

export const labelHover = ref(null);
export const pendingLabelMove = ref(null);

let blankNewArmed = false;

export function selectLabel(hit) {
  pendingLabelMove.value = hit || null;
  blankNewArmed = false;
}

export function clearLabelFeedback() {
  pendingLabelMove.value = null;
  labelHover.value = null;
  blankNewArmed = false;
}

export function armBlankNew() {
  blankNewArmed = true;
}

export function consumeBlankNew() {
  const was = blankNewArmed;
  blankNewArmed = false;
  return was;
}

function sameKey(a, b) {
  return (a && a.key ? a.key : '') === (b && b.key ? b.key : '');
}

function boxOf(hit) {
  return hit && hit.box && Number.isFinite(hit.box.x0) ? hit.box : null;
}

/** 画悬停/选中的虚线框；无命中直接返回。 */
export function drawLabelFeedback(c, dpr, hover, pending) {
  if (!c || !(dpr > 0)) return;
  const hb = boxOf(hover);
  const pb = boxOf(pending);
  if (!hb && !pb) return;
  c.save();
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (hb && !sameKey(hover, pending)) {
    c.strokeStyle = 'rgba(255, 255, 255, 0.68)';
    c.lineWidth = 1.5;
    c.setLineDash([5, 4]);
    c.strokeRect(hb.x0 - 3, hb.y0 - 3, hb.x1 - hb.x0 + 6, hb.y1 - hb.y0 + 6);
  }
  if (pb) {
    c.strokeStyle = '#f5c542';
    c.lineWidth = 2;
    c.setLineDash([6, 4]);
    c.strokeRect(pb.x0 - 3, pb.y0 - 3, pb.x1 - pb.x0 + 6, pb.y1 - pb.y0 + 6);
  }
  c.setLineDash([]);
  c.restore();
}

/** 装上 mousemove 悬停 + 相机/工具/图层清理；在 setup 里调用一次。 */
export function installLabelHover(o) {
  const { canvas, labelLayers, tool, cameraX, cameraY, cameraScale, viewMode, selectedScenario, render, onClear } = o || {};
  if (!canvas || !labelLayers || !tool) return;
  let handler = null;
  // 清“待移动/待新建”的同时，也要清掉仍显示“已选中…/再点一次空白处新建地名”的状态栏回执；
  // 否则虚线框已经没了，字还让用户以为选中着（状态栏和画布说两套话）。
  const clearByUi = () => {
    clearLabelFeedback();
    if (typeof onClear === 'function') onClear();
  };

  watch([cameraX, cameraY, cameraScale], clearByUi);
  watch(tool, clearByUi);
  watch([viewMode, selectedScenario], clearByUi);

  onMounted(() => {
    const el = canvas.value;
    if (!el) return;
    handler = (e) => {
      if (tool.value !== 'label') {
        if (labelHover.value) { labelHover.value = null; render(); }
        el.style.cursor = '';
        return;
      }
      const r = el.getBoundingClientRect();
      const hit = (typeof labelLayers.hitTestAreaLabel === 'function')
        ? labelLayers.hitTestAreaLabel(e.clientX - r.left, e.clientY - r.top)
        : null;
      if (sameKey(hit, labelHover.value)) return;
      labelHover.value = hit || null;
      el.style.cursor = pendingLabelMove.value ? 'grabbing' : (hit ? 'grab' : '');
      render();
    };
    el.addEventListener('mousemove', handler);
  });

  onUnmounted(() => {
    const el = canvas.value;
    if (el && handler) el.removeEventListener('mousemove', handler);
    clearLabelFeedback();
  });
}
