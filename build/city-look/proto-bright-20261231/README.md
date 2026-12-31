# 古城迁 MapLibre Bright 隔离原型（2026-12-31）

目标：把古城（stone 档）用与现代城同一套 MapLibre Bright 画出“统一后的样子”，先复现并修掉迁移轮的黑色裂缝。**主程序源码零改动**；一切改动只在本目录（外加复现用 worktree `E:/CODE/CangKu/wt-sitian-4f6e1c5`）。

## 怎么跑（可重跑机检）

```
cd build/city-look/proto-bright-20261231
# 种子对照出图 + 纯黑/近黑机检（产出 out/<tag>/*.png + metrics.json）
python shoot.py --seed aurelia --extent 520 --srcset work --tag proto-aurelia --tabs modern,old,new
python shoot.py --seed lanxi   --extent 520 --srcset work --tag proto-lanxi   --tabs modern,old,new
# GPU 通道复核
python shoot.py --seed aurelia --extent 520 --srcset work --tag proto-aurelia-d3d --tabs new --gl d3d11
# 5行×3栏长图 + singles 原图归档
python make_long.py
# 几何审计（NaN/重复顶点/自交）
node geom-audit.mjs aurelia 520 60 stone src
# 逐图层二分（黑伪影定位）
python bisect_layers.py bisect-aurelia "seed=aurelia&extent=520&srcset=work" "none,all"
```

人眼对比页：起任意静态服务器指向本目录，打开
`index.html?seed=aurelia&extent=520&srcset=work`——三个 tab（现代城样板 / 古城旧手绘改前 / 古城新原型改后）共享同一相机，可拖拽滚轮缩放。

## 机检口径

- 硬判据：截图全图纯黑像素（R=G=B=0）计数 = 0（同旧口径；历史失败现场读数为数千）。
- 参考项：近黑（亮度 <16）计数；旧探针口径（三通道 <25）一并记录。
- 视口截图（CDP，双层合成后）与 bake 截图（MapLibre canvas toDataURL，导出链）都算。

## 文件

- `index.html` / `app.js`：三 tab 原型页（相机共享、拖缩、`__setCam/__capture/__anchors` 机检钩子、`__soloLayer/__soloGroup` 二分钩子）。
- `src/`：隔离副本（HEAD 版渲染模块 + 本次修复）；`srcbase/` + `baseline/4f6e1c5/`：失败现场提交全套副本（复现用）。
- `vendor/maplibre-gl.js|css`、`maplibre-fonts/`：本地地图库与字形（无外网依赖）。
- `shoot.py` / `make_long.py` / `geom-audit.mjs` / `bisect_layers.py`：出图、拼图、几何审计、图层二分。
- `out/long-aurelia.png`、`out/long-lanxi.png`：每种子 5 行×3 栏对照长图（每格下方带机检读数）；`*-preview.png` 为缩小预览；`out/singles-*/` 为单张原图；`out/repro-*`、`out/bisect-*`、`out/realdevice/` 为复现与真机留档。
  - 入 git 的内容：`out/long-*`、`out/singles-*/`、`out/wt4f6e/`、`out/realdevice/`、`out/metrics/`（各调试目录机检数字 JSON 的汇总归档）；`out/proto-*`、`out/repro-*`、`out/bisect-*` 的原始 PNG 合计约 6.5GB，被本目录 `.gitignore` 排除，可用上面的 `shoot.py` / `bisect_layers.py` 命令重跑复现。
- `patch/`：修复 patch（相对 HEAD / 相对 2bd8ea8 / 相对 4f6e1c5 三种口径）。
  - 合入优先用 `patch/my-fix-vs-HEAD.git.diff`（git 格式，从仓根 `git apply` 即可；由仓库 HEAD 版与 `src/cityAncientMap.js` 修复版直接导出，落盘轮已在仓根 `git apply --check` 验证干净可打）；`my-fix-vs-HEAD.diff` 为原始留档（相对路径头，`-p1` 直接打会找不到文件）。
- `root-cause.md`：黑裂缝根因结论（已复现、定位到行、双粒子修复验证）。

## 结论速览

- 根因：支流 LineString 进了无几何过滤的 `anc-water` fill 层（详见 root-cause.md）。
- 修复后：两粒子 × 两通道 × 视口/bake 全部纯黑 0、近黑 0；真机 worktree 复测 4857→0。
- 主程序未动；合入与产品内回归另开一轮。

## 未解决清单（每条：现象 / 证据 / 影响 / 建议）

1. 水面路-路交叉与断头路残留（生成器侧）。现象：新原型放大格里个别小路端头伸到水边无桥接。证据：`out/proto-aurelia/new-z1.png`；12-31 上午演练会话已如实记录（桥-桥清零但岛/岸边有断头路与半截桥头）。影响：属“可看见但不致命”的基本几何瑕疵，观感主观项。建议：回生成器给水面路-路交叉收口，独立一轮。
2. POI 图标与标注丰富度低于现代样板（观感项，主观）。现象：整城缩略下新原型 POI 徽章比现代城稀疏、坊区内部细节少。证据：`out/long-aurelia.png` 第 1 行第 1/3 栏对比。影响：统一画风成立但“厚度”略逊。建议：签收后在合入轮调 icon-size 插值与标注密度。
3. 产品内未验证合入。现象：修复只在隔离副本与 worktree；主程序 CityCanvas 仍是回滚后 Canvas2D 古城。证据：主仓 `git status` src 无本次改动。影响：合入需另开一轮（含真机 51 项演练 + 打包态字形演练）。
4. headless 的 d3d11 通道是否真走硬件不确定（Chromium 可能回落 SwiftShader）。缓解：已在真实 Electron 窗口做改前/改后对照（4857→0），不依赖 headless GPU 判定。

## 自检轮次记录（≤3 约束内）

- 轮 1：几何去重加固（改）→ proto-aurelia 出图（仍黑 8728，证明触发要素不止重复顶点）→ 看图层二分。
- 轮 2：定位 anc-water fill 未过滤 → 加 Polygon filter → 全通道复跑，两粒子纯黑 0 + 真机复测 0。
- 轮 3（本目录收尾）：仅文档/长图/patch 汇总，无渲染改动。
