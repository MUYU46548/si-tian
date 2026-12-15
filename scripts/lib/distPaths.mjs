// scripts/lib/distPaths.mjs — 打包产物的落点（**唯一实现**）
//
// 2026-12-11（用户拍板，纠正 2026-11-08 的误读）：
//   “构建目录不许跑进仓库”指的是**产物不提交、不推送**，不是把产物赶到仓库外 ——
//   仓库里就该有 `release/`，安装包放里面（本机其它 Electron 应用同样有稳定的产物目录）。
//   所以默认落点 = **<仓库根>/release**（`.gitignore` 里 `release*/` 挡住提交）；
//   想换地方仍然设 `SITIAN_DIST_ROOT`（显式选择，优先级最高）。
//
// 单一实现：`scripts/dist.mjs`（打包）与 `scripts/tests/drill_packaged_app.py`（验包）都问这里。
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** 仓库根（scripts/lib 往上两级） */
export const REPO_ROOT = path.resolve(HERE, '..', '..');

/** 产物根目录（不是最终 `release/`，是它的上一层；默认 = 仓库根） */
export function resolveDistRoot() {
  const env = String(process.env.SITIAN_DIST_ROOT || '').trim();
  if (env) return path.resolve(env);
  return REPO_ROOT;
}

/** 最终产物目录（electron-builder 的 `directories.output`） */
export function resolveDistDir() {
  return path.join(resolveDistRoot(), 'release');
}
