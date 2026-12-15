// utils/colorMix.js — CSS 颜色的解析与 sRGB 线性混合（**唯一实现**）
//
// 2026-12-15 从 `eraTransition.js` 挪出来：这两个函数本来只是“两个颜色按 t 混”，
// 但省界层（`scenario/layers/provinces.js` 的六线带）只要压暗/提亮，不该为了这一点
// 去认识“剧本演变过渡”这个名字（`test_era_transition` d2 的红线：层对过渡零感知、
// 取色只有 `view.getProvinceColor` 一个口）。挪到中性模块后：
//   · 层 import `colorMix`（纯色功）✓
//   · `eraTransition` 继续转出这两个口（旧调用方不用改）
// 只做纯函数，不碰 Vue / canvas / store。

function clampByte(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(255, v));
}
function clamp01(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/**
 * CSS 颜色 → `[r, g, b, a]`。识别不了返回 `null`（调用方自己决定回退）。
 * 支持 `#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa` / `rgb(...)` / `rgba(...)`
 * （逗号或空格分隔都收；`hsl()` 等不支持 —— 宁可回退也不猜）。
 */
export function parseCssColor(input) {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  if (!s) return null;
  if (s.charAt(0) === '#') {
    const h = s.slice(1);
    if (/^[0-9a-f]{3}$/i.test(h)) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 1];
    }
    if (/^[0-9a-f]{4}$/i.test(h)) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16),
        clamp01(parseInt(h[3] + h[3], 16) / 255)];
    }
    if (/^[0-9a-f]{6}$/i.test(h)) {
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    }
    if (/^[0-9a-f]{8}$/i.test(h)) {
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16),
        clamp01(parseInt(h.slice(6, 8), 16) / 255)];
    }
    return null;
  }
  const m = s.match(/^rgba?\(([^)]*)\)$/i);
  if (!m) return null;
  const nums = m[1].split(/[,\s/]+/).filter((x) => x !== '').map(Number);
  if (nums.length < 3) return null;
  if (!nums.slice(0, 3).every((n) => Number.isFinite(n))) return null;
  const a = nums.length >= 4 && Number.isFinite(nums[3]) ? clamp01(nums[3]) : 1;
  return [clampByte(nums[0]), clampByte(nums[1]), clampByte(nums[2]), a];
}

/**
 * 两色线性混合：`t = 0` 全 a，`t = 1` 全 b。
 * 任一端解析不了 → 按 `t >= 0.5` 取整色（宁可少一次过渡，也不许把省画成透明/黑色）。
 * alpha = 1 时返回 `#rrggbb`（省界层据此判“不透明”，rgba 会退化成可见描边）。
 */
export function mixCssColor(a, b, t) {
  const k = clamp01(t);
  const pa = parseCssColor(a);
  const pb = parseCssColor(b);
  if (!pa || !pb) {
    // 回退也必须给回**一个字符串**：两端都不可解析时返回兜底省色，
    // 绝不许把 `null` 交给 canvas（`fillStyle = null` 会被忽略，画出来是上一层的颜色）。
    const pick = k >= 0.5 ? b : a;
    if (typeof pick === 'string' && pick) return pick;
    const other = k >= 0.5 ? a : b;
    if (typeof other === 'string' && other) return other;
    return '#bccda0';
  }
  const ch = (i) => Math.round(pa[i] + (pb[i] - pa[i]) * k);
  const alpha = pa[3] + (pb[3] - pa[3]) * k;
  const r = ch(0), g = ch(1), bl = ch(2);
  if (alpha >= 1) {
    const hex = ((r << 16) | (g << 8) | bl).toString(16).padStart(6, '0');
    return `#${hex}`;
  }
  return `rgba(${r}, ${g}, ${bl}, ${Math.round(alpha * 1000) / 1000})`;
}
