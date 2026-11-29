// scripts/sync-license-files.mjs — 把仓库根的 LICENSE / 版权与许可证.md 同步进 public，
// 保证打包分发的副本永远是最新的（2026-11-29）。`npm run build` 通过 prebuild 自动跑。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const copies = [
  ['LICENSE', 'src/renderer/public/LICENSE.txt'],
  ['版权与许可证.md', 'src/renderer/public/版权与许可证.md'],
];
for (const [from, to] of copies) {
  const src = path.join(ROOT, from);
  const dst = path.join(ROOT, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
console.log('synced LICENSE / 版权与许可证.md → public');
