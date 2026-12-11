// _esm_add_js.mjs — Node 端解析钩子：给**无扩展名**的相对 import 补 `.js`（2026-12-11）
//
// 为什么需要：本仓的渲染层源码是给 Vite 吃的，import 一律写成 `'../utils/foo'`（不带 `.js`）。
// Vite 能解析，**纯 Node 不能** —— `ERR_MODULE_NOT_FOUND`。
// 于是任何“在 Node 里直接跑产品代码”的探针（例如 `probe_terrain_detail.mjs` 要 buildCells/buildTerrain）
// 都会在第三个依赖上炸掉。
//
// 三条路里选了这条：
//   ① 给全仓 import 补扩展名 —— 产品代码大面积改动，风险与收益不成比例；
//   ② 把要用的模块复制到临时目录再改字符串 —— 等于在测一份和产品不同的副本，假绿风险；
//   ③ **本钩子**：只在解析失败时按 `.js` / `/index.js` 重试一次，产品代码一个字不动。
//
// 只兜底 `file:` 上下文里的相对/绝对说明符；裸包名（`three` 之类）失败仍原样抛出。
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (err) {
    const code = err && err.code;
    if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'ERR_UNSUPPORTED_DIR_IMPORT') throw err;
    if (!specifier.startsWith('.') && !specifier.startsWith('/')) throw err;
    if (/\.[a-z0-9]+$/i.test(specifier)) throw err;   // 已经有扩展名 = 真找不到，别掩盖
    for (const suffix of ['.js', '.mjs', '/index.js']) {
      try { return await next(specifier + suffix, context); } catch (_) { /* 试下一个 */ }
    }
    throw err;
  }
}
