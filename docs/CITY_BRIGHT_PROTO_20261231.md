# 古城 Bright 隔离原型索引（2026-12-31）

产物目录：`build/city-look/proto-bright-20261231/`（本文件只做索引，细节看该目录 README.md 与 root-cause.md）。

- 任务：古城（stone 档）迁 MapLibre Bright 的“统一后的样子”隔离原型；主程序零改动。
- 对照长图：`out/long-aurelia.png`、`out/long-lanxi.png`（5 行×3 栏：现代城样板 / 古城旧手绘改前 / 古城新原型改后；整城 + 4 处 3 倍放大，每格带机检读数）；单张原图在 `out/singles-aurelia/`、`out/singles-lanxi/`。
- 原型页：`index.html?seed=aurelia&extent=520&srcset=work`（三 tab 共享相机，可拖可缩）。
- 机检：两粒子 × swiftshader/d3d11 × 视口/bake 全格纯黑（R=G=B=0）= 0，近黑（亮度<16）= 0；数字在 `out/*/metrics.json`。
- 根因：2bd8ea8 支流 LineString 进入无几何过滤的 `anc-water` fill 层 → MapLibre 填充三角化产生黑色楔形。已在原型副本修复（fill 层加 Polygon filter + 几何去重加固），并在复现 worktree（`E:/CODE/CangKu/wt-sitian-4f6e1c5`，真实 Electron 演练）验证改前 4857/7952 → 改后 0/0。详见 `root-cause.md`。
- patch：`patch/my-fix-vs-HEAD.diff`（合入用最小修复）、`patch/fix-vs-2bd8ea8.diff`、`patch/cityAncientMap-vs-4f6e1c5.patch`。
- 可重跑：见 README“怎么跑”一节（shoot.py / make_long.py / geom-audit.mjs / bisect_layers.py）。
- 未解决清单：见 README 末节（断头路残留、观感厚度、产品合入另开一轮等）。
