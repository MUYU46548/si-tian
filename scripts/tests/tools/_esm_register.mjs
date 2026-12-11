// _esm_register.mjs — 用 `node --import` 挂上 `_esm_add_js.mjs` 解析钩子（2026-12-11）
//
// 用法：
//   node --import ./scripts/tests/tools/_esm_register.mjs scripts/tests/tools/probe_terrain_detail.mjs --seed 7
//
// 为什么不用 `--experimental-loader`：那条路在 Node 22 已标废弃（会印警告、且与 `register()` 的
// 解析优先级不同）。`module.register()` 是现行写法。
import { register } from 'node:module';

register('./_esm_add_js.mjs', import.meta.url);
