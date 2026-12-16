// scripts/sync-license-files.mjs — 把仓库根的 LICENSE / 版权与许可证.md 同步进 public，
// 保证打包分发的副本永远是最新的（2026-11-29）。`npm run build` 通过 prebuild 自动跑。
//
// 2026-12-16：根 LICENSE 必须带 UTF-8 BOM（NSIS 许可证页按系统码页读无 BOM 文件 → 中文乱码），
// 这里是给应用内的文本副本，统一剥掉 BOM 再写（数据/文本副本保持无 BOM）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const copies = [
  ['LICENSE', 'src/renderer/public/LICENSE.txt'],
  ['版权与许可证.md', 'src/renderer/public/版权与许可证.md'],
];
const UTF8_BOM = [0xef, 0xbb, 0xbf];
for (const [from, to] of copies) {
  const src = path.join(ROOT, from);
  const dst = path.join(ROOT, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  let buf = fs.readFileSync(src);
  if (buf.length >= 3 && UTF8_BOM.every((v, i) => buf[i] === v)) {
    buf = buf.subarray(3);
  }
  fs.writeFileSync(dst, buf);
}
console.log('synced LICENSE / 版权与许可证.md → public（已剥 UTF-8 BOM）');
