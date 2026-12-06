// scenario/minimapPref.js — 剧本地图“右下小地图”显隐偏好的唯一读写口（2026-12-06）
//
// 用户裁决（2026-12-05，#7 = A）：**小地图默认关**，因为它压在右下的地图上；
// 要看就点顶栏模式条 / “更多 → 图层”里的“小地图”。
//
// 为什么单独成文件：此前 `showMinimap` 默认 true、`toggleMinimap` 只**写** localStorage
// `sitian-scenario-minimap`，却没有任何地方**读**它 —— 偏好写进去就不生效，下次打开又是开。
// 判据：`scripts/tests/unit/test_minimap_pref.js`（默认关 / '1' 开 / '0' 关 / storage 抛错不炸）。

export const MINIMAP_PREF_KEY = 'sitian-scenario-minimap';

/**
 * 读偏好。**没有记录时返回 false（默认关）**；记录损坏/不可读写也按默认关，不抛。
 * @param {Storage|null} [storage] 传测试替身；缺省用全局 localStorage
 */
export function readMinimapPref(storage) {
  try {
    const s = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!s) return false;
    const raw = s.getItem(MINIMAP_PREF_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch { /* 隐私模式 / 无 localStorage：按默认关 */ }
  return false;
}

/** 写偏好。storage 不可写时静默（隐私模式不能因为一次开关就抛异常）。 */
export function writeMinimapPref(on, storage) {
  try {
    const s = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (s) s.setItem(MINIMAP_PREF_KEY, on ? '1' : '0');
  } catch { /* 隐私模式 */ }
}
