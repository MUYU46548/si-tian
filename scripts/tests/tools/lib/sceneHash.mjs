/**
 * 验收场景的**内容指纹**（2026-12-09）。
 *
 * 为什么不能拿裸文件哈希当指纹：`scene.sitian` 里有 6 处时间戳
 * （`meta.updated` / `baseMap.createdAt` / `baseMap.updatedAt` / `baseMap.provenance[].at` /
 * `scenario.createdAt` / `scenario.updatedAt`）。同 seed 连跑两次，内容一字不差，
 * 裸哈希却必然不同（实测 `6d3367a2…` vs `a4ce74c6…`，逐字段 diff 只落在这 6 个时刻上）。
 * 于是“同一 seed 连跑两次指纹一致”这条判据**永远红**，等于没有闸门（I10：违反时会不会失败）。
 *
 * 口径（改这三条要连用例一起改）：
 *   · ISO-8601 时刻（`2026-12-09T08:23:56.617Z`）一律替换成 `<ts>`；
 *   · 对象键按字典序重排（键序是序列化细节，不该决定内容身份）；
 *   · 其余全部原样参与哈希 —— 坐标、归属、颜色、省数、文字都算内容。
 *
 * 所以：**内容指纹管“同 seed 能不能复现”，文件哈希管“这个文件是不是那个文件”**，两个都要记。
 */
import crypto from 'node:crypto';

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** ISO 时刻 → `<ts>`，对象键字典序，数组保序。纯函数，不改入参。 */
export function canonicalScene(value) {
  if (Array.isArray(value)) return value.map(canonicalScene);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = canonicalScene(value[k]);
    return out;
  }
  if (typeof value === 'string' && ISO_RE.test(value)) return '<ts>';
  return value;
}

export function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** 内容指纹：与时间戳、键序无关；坐标/归属变一个数字就会变。 */
export function sceneContentHash(scene) {
  return sha256(JSON.stringify(canonicalScene(scene)));
}

/** 文件指纹：裸字节。同一个内容指纹可以有不同的文件指纹（时间戳不同）。 */
export function sceneFileHash(bufferOrText) {
  return sha256(bufferOrText);
}
