// scenario/provincePathCache.js —— 省份 Path2D 的**跨组件实例**缓存（2026-12-17）
//
// 之前缓存是 ScenarioMap.setup 内的局部 WeakMap：离开历史剧本（组件卸载）再进同一个
// 项目时，landUnion/共边路径这些模块级缓存都命中了，但省份填充又要为 300 省重建
// 一遍 Path2D（本机首帧 `basemap.background` / `provinces.fill` 253ms 里的大头）。
// 省份对象本身在项目里是稳定引用，键仍按 points/extraRings/rings 引用 + 平滑开关比对，
// 数据改了自动 miss；WeakMap 也不拖住旧项目。
let provincePathCache = new WeakMap();

export function provincePathForCached(prov, straight, build) {
  const slot = straight ? 'straight' : 'curve';
  let entry = provincePathCache.get(prov);
  if (!entry) { entry = {}; provincePathCache.set(prov, entry); }
  const hit = entry[slot];
  const ringNoSmooth = (typeof window !== 'undefined' && !!window.__RING_NO_SMOOTH__) ? 1 : 0;
  if (hit && hit.pts === prov.points && hit.extra === prov.extraRings && hit.rings === prov.rings
    && hit.noSmooth === ringNoSmooth) {
    return hit.path;
  }
  const path = build(prov, straight);
  entry[slot] = { pts: prov.points, extra: prov.extraRings, rings: prov.rings, path, noSmooth: ringNoSmooth };
  return path;
}
