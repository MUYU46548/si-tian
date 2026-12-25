// composables/capitalStarsPref.js — “首都星标”偏好（2026-12-25）
//
// 用户 2026-12-25：“首都的星星在远档能不能默认隐藏（设置中可调整，因为只是我自己不喜欢，
// 不是桥那种一眼丑的问题）”。
// 设置存在 localStorage `sitian-settings`（设置面板写、这里读）；设置面板 saveSettings()
// 会 dispatch `sitian:settings-changed`，这里监听后更新 ref，画布 watch 它重绘。
import { ref, onMounted, onUnmounted } from 'vue';
import { capitalStarVisible } from '../utils/labelZoom';

export const CAPITAL_STAR_MODES = Object.freeze(['auto', 'always', 'never']);
export const CAPITAL_STAR_DEFAULT = 'auto';

/** 从 localStorage 读（坏数据/缺省 → auto）。纯读，不抛错。 */
export function readCapitalStarsMode() {
  try {
    const raw = JSON.parse(localStorage.getItem('sitian-settings') || '{}');
    const m = raw && raw.capitalStars;
    return CAPITAL_STAR_MODES.includes(m) ? m : CAPITAL_STAR_DEFAULT;
  } catch (e) {
    return CAPITAL_STAR_DEFAULT;
  }
}

/** 画布用：返回响应式 mode ref（设置变化时自动更新）。 */
export function useCapitalStarsMode() {
  const mode = ref(readCapitalStarsMode());
  const onChanged = (e) => {
    const m = e && e.detail && e.detail.capitalStars;
    mode.value = CAPITAL_STAR_MODES.includes(m) ? m : readCapitalStarsMode();
  };
  onMounted(() => {
    if (typeof window !== 'undefined') window.addEventListener('sitian:settings-changed', onChanged);
  });
  onUnmounted(() => {
    if (typeof window !== 'undefined') window.removeEventListener('sitian:settings-changed', onChanged);
  });
  return mode;
}

export { capitalStarVisible };
