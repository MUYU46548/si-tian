// scenario/interaction/mapLifecycle.js — 换剧本保活（2026-12-19）
//
// 要解决的问题（卡 `1219-反馈0532-实机仍卡换剧本入-fa5a99ec`）：
//   编辑器里点“换剧本”回卡片墙时，App.vue 的 `v-if="scenarioEditorVisible"` 会把
//   ScenarioMap 整块卸载；再点一张卡 = 一次冷入口（实测 ENTER2 长任务 3 / 3555ms：
//   重挂要重建视图、底图栅格、省界 Path2D、河流几何、基帧与标签）。同底图换剧本本来
//   不需要重来 —— 视图、底图与几何缓存都还在，只换 `selectedScenario`。
//
// 做法：ScenarioMap 外面套 `<keep-alive>`（App.vue），组件被 `v-if` 卸下时只失活不销毁。
//   失活时：摘掉 window 级监听与 ResizeObserver（否则卡片墙页面仍会收到地图快捷键、
//   或收到 0×0 尺寸把画布 width/height 清成 0）；激活时按舞台的存活状态补回，并在
//   `initialScenarioId` 变了时调用 `applyInitialScenario` 就地换剧本（同一实例、同一相机、
//   同一份几何缓存），最后重绘。
//
// 为什么不在 ScenarioMap 里写：ScenarioMap 有 ≤5,762 行棘轮（test_scenario_map_split m1），
//   新逻辑连同文档一起放这里，SFC 里只留一行调用。
import { onActivated, onDeactivated } from 'vue';

/**
 * @param {object} o
 * @param {object} o.props              组件 props（读 initialScenarioId）
 * @param {() => void} o.render         重绘
 * @param {() => (object|null)} o.applyCanvasSize  画布尺寸同步（唯一实现 helpers.applyCanvasSize）
 * @param {(id: string) => boolean} o.applyInitialScenario  就地换剧本（切底图/组 + 静默选中）
 * @param {Ref<HTMLCanvasElement|null>} o.canvas
 * @param {Ref<HTMLElement|null>} o.canvasWrap
 * @param {() => ResizeObserver|null} o.getResizeObserver
 * @param {Function} o.onKeyDown
 * @param {Function} o.onKeyUp
 * @param {Function} o.onHistoryJump
 * @param {Function} [o.onDeactivate]   额外清理（可选）
 * @param {Function} [o.onActivate]     额外恢复（可选）
 */
export function createMapLifecycle(o) {
  let deactivated = false;
  let firstActivation = true;   // keep-alive 首次挂载也会调 onActivated —— 那一拍交给 onMounted
  let appliedId = '';

  function addWindowListeners() {
    window.addEventListener('keydown', o.onKeyDown);
    window.addEventListener('keyup', o.onKeyUp);
    window.addEventListener('sitian:history-jump', o.onHistoryJump);
  }

  function removeWindowListeners() {
    window.removeEventListener('keydown', o.onKeyDown);
    window.removeEventListener('keyup', o.onKeyUp);
    window.removeEventListener('sitian:history-jump', o.onHistoryJump);
  }

  onDeactivated(() => {
    deactivated = true;
    removeWindowListeners();
    // 元素被移出文档后 ResizeObserver 会报 0×0 —— applyCanvasSize 会把画布宽高清成 0
    // （canvas.width = 0 即清空位图 + 丢掉缓存）。失活期间断开，激活回文档时再接上。
    const ro = o.getResizeObserver && o.getResizeObserver();
    if (ro) ro.disconnect();
    if (o.onDeactivate) o.onDeactivate();
  });

  onActivated(() => {
    if (firstActivation) { firstActivation = false; return; }
    deactivated = false;
    addWindowListeners();
    const ro = o.getResizeObserver && o.getResizeObserver();
    if (ro && o.canvasWrap && o.canvasWrap.value) ro.observe(o.canvasWrap.value);
    if (o.onActivate) o.onActivate();
    // 元素刚回文档：先同步画布尺寸（若尺寸真的变了清掉的只是位图，下面 render 会补），再换剧本再画。
    if (!o.canvas || !o.canvas.value) return;
    if (o.applyCanvasSize() == null) return;
    const id = (o.props && o.props.initialScenarioId) || '';
    if (id && id !== appliedId) {
      appliedId = id;
      try { o.applyInitialScenario(id); } catch (e) { console.error('[ScenarioMap] 保活换剧本失败：', e); }
    }
    o.render();
  });

  return {
    isDeactivated: () => deactivated,
    /** 首次挂载/兜底定时器真正选中了哪张卡（下一轮激活时据此判断要不要就地换剧本） */
    markApplied: (id) => { appliedId = id || ''; },
  };
}
