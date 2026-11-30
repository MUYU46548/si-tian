// scenario/debugCamera.js — 排障口：直接设相机（2026-11-30）
//
// 生产构建没有 `__vueParentComponent`（Vue dev-only），drill 不能像 dev 那样改 setupState。
// 这里只挂一个 `window.__SITIAN_SET_CAMERA__(x, y, scale)`，由 ScenarioMap 注入真正的
// setter；与 `__SITIAN_CAMERA_SETTLE__` 同一条 render 路径，不参与渲染语义。

export function installCameraHook(apply) {
  if (typeof window === 'undefined' || typeof apply !== 'function') return;
  window.__SITIAN_SET_CAMERA__ = (x, y, scale) => apply(x, y, scale);
}
