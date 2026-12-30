# 2026-12-30 · round-1230-g4 · G4 群星表现层 下半场证据（星云 / 特殊天体 / 千星 60fps 判据）

> 卡：`1229-星系地图-g4--群星表现层抄-563ee6b4`（G4）
> 上半场（形态 10 种 / 航道密度 / 预设 D / 专题模式）见 commit `082e2b0`。
> 本目录是下半场：**星云 / 特殊天体 / 千星 60fps 判据** 的截图与读数。

## 怎么拍的

- 截图：`build/round-1230-g4/shot_g4.py`
  `SITIAN_DEV_PORT=5190 SITIAN_CDP_PORT=9232 python build/round-1230-g4/shot_g4.py`
  （走 run_tests 的端口覆盖口，避开当时另一会话占着的 5180 / 9222；harness 合成 fixture；1280×800；深色）
- 帧探针：`scripts/tests/tools/probe_galaxy_frames.py`
  `SITIAN_DEV_PORT=5190 SITIAN_CDP_PORT=9232 python scripts/tests/tools/probe_galaxy_frames.py --tag g4-1000 --assert`
  （无头 Edge + CDP：生成预设 D 千星世界 → 四个机位量 稳态重绘 / 平移帧 / 分层耗时）
- 读数：`build/galaxy-frames/g4-1000.json`（verdict.ok = true）

## 产物（本目录）

| 文件 | 是什么 |
|---|---|
| `g4-galaxy-theme-default.png` | 星图页 · 专题「默认（势力色）」（fixture 世界 潮汐界） |
| `g4-galaxy-theme-spectral.png` | 星图页 · 专题「恒星类型」（同机位） |
| `g4-workshop-default.png` | 星图工坊 · 预设 A：形态下拉 10 种（+ 盘状）、航道密度滑杆 `1×`、预设按钮 D·千星 |
| `g4-workshop-presetD.png` | 星图工坊 · 预设 D 预览：12 星域 / 1000 恒星 / 2499 行星 / 1475 航道 / 重叠 0 / 最大度 6 / 连通 1 |
| `g4-galaxy-1000-fit.png` | 新建世界 → 预设 D → 用这张 → 适屏（scale 0.27）：整条旋臂 + 12 星域图例 + 状态栏回执 |
| `g4-galaxy-1000-near.png` | 千星星图 · scale 1.0（星点 / 标签 / 图标 / 星云） |
| `g4-galaxy-1000-theme-spectral.png` | 千星星图 · 专题「恒星类型」：蓝 / 白 / 黄 / 橙 / 红光谱色 + 紫黑洞 / 青中子星 |
| `g4-special-bh.png` | 千星图里 `focusOn` 一颗黑洞（苍碕二，scale 1.6）：暗心 + 紫环图标；旁边还能看到中子星四芒 |
| `g4-audit.json` | 状态回执（专题选项 / 预设 D 表单 / 千星落库读数 / 黑洞聚焦） |

## 看到了什么（逐张 inspect_images 看过）

- **workshop-default / presetD**：形态下拉选项 = 椭圆 / 2·3·4·6 臂旋涡 / 环带 / 棒旋 / 星爆 / 车轮 / 轮辐 / 盘状（共 11 项 = 10 种口径 + 盘状）；
  航道密度滑杆 `0.5×–2.75×` + 「满载 Full」勾选，值显示 `1×`；预设按钮 `D · 千星 1000 星 · 12 域`。
  点 D 后预览是密星旋涡，指标 1000 / 2499 / 1475 / 0 / 2.95 / 6 / 1。
- **galaxy-1000-fit**：整片旋涡居中，12 星域色块与图例齐全，状态栏「已生成星图：12 星域 / 1000 恒星 / 2499 行星 / 1475 航道 · 一条撤销可撤回」。
- **galaxy-1000-near**：scale 1.0 下星点、星名（避让后 395 条）、殖民绿圆点 / 空间站六边形图标都画出来；盘心亮核在画面中央。
- **galaxy-1000-theme-spectral**：专题下拉显示「恒星类型」，星点按光谱型上色（蓝 / 白 / 黄 / 橙 / 红），
  可见紫色黑洞（带环）与青色中子星。
- **special-bh**：`focusOn(苍碕二)` 后星点落在画面中心，星点上方是**紫环 + 暗心**的黑洞图标，标签「苍碕二」；
  同屏还可见中子星的青白四芒（如 苍汀四 旁）。
- 无报错框、无空白帧、无裁切。

## 千星 60fps 判据（build/galaxy-frames/g4-1000.json）

判据（探针 `--assert` 的退出码）：**每个机位 稳态全量重绘 avg ≤ 16.7ms**（60fps 每帧预算），
且 renderer 自记的 `recorded`（平移期间最近 60 帧）avg ≤ 16.7ms；
平移帧间隔参考上限 = max(18.5ms, 空 rAF 基线 × 1.2)。

| 机位 | scale | 稳态 avg | 稳态 p95 | recorded avg | 平移帧 avg | fps（参考） |
|---|---|---|---|---|---|---|
| fit | 0.276 | 6.19ms | 9.10 | 6.39 | 22.60 | 44.3 |
| 0.5× | 0.50 | 10.46ms | 16.90 | 10.61 | 18.93 | 52.8 |
| 1.0× | 1.00 | 13.18ms | 13.70 | 13.86 | 22.60 | 44.3 |
| 1.6× | 1.60 | 13.38ms | 20.10 | 13.61 | 23.16 | 43.2 |

- **环境上限**：无头 Edge 的**空 rAF 节拍**（什么都不画）= avg 20.62ms（≈ 48 fps）——
  60fps 的 fps 读数在这台无头机上量不出来，所以判据落在**帧预算**（环境无关），fps 只作参考。
- 分层（scale 1.0）：starfield 0.40 / borders 1.16 / hyperlanes 0.44 / **nodes 10.86**；
  nodes 内：paintStar 3.20 / icons 2.03 / labels 2.30（cull 1.70 + paint 0.23）/ 其余是逐星循环与派生表。
- **优化前**（同探针）：稳态 1.0× 17.1–20.7ms、nodes 13.7–17.3ms、labelsCull 3.0–3.2ms、平移 fps 29–36。
  本轮三处改动：GalaxyMap 三张派生表（degreeMap / starTypeMap / planetParents）改 computed 缓存；
  labels.js measureText 缓存 + 网格桶碰撞 + 模块级 Intl.Collator（原 `localeCompare(x,'zh')` 每次新建 Collator）。
  网格桶与 Collator 都做了等价性对拍（0.5 / 1.0 / 1.6 三个 scale 的 kept 集合与 side 逐条相同）。

## 真机（有头窗口 + 真 GPU）复测（2026-12-30 补）

- 命令：`SITIAN_DEV_PORT=5190 SITIAN_CDP_PORT=9232 python scripts/tests/tools/probe_galaxy_frames.py --headful --tag g4-1000-headful`
  （不开 `--headless`、不关 GPU：有头 Edge 窗口 + 独立 profile；读数 `build/galaxy-frames/g4-1000-headful.json`）
- 窗口空 rAF 基线：avg 20.62ms / **p50 16.7** / p95 16.9（≈60Hz，偶有掉帧）→ 环境仍有抖动，fps 只作参考
- 千星四机位（有头窗口）：稳态 fit 6.38 / 0.5× 11.88 / 1.0× 14.41 / 1.6× 14.07ms（全部 ≤ 16.7 ✓）；
  平移帧 avg 17.80 / 20.90 / 20.34 / 21.75ms（**p50 全 16.7**，fps 56.2 / 47.8 / 49.2 / 46.0）
- 结论：**真窗口下帧预算同样达标；平移 p50 稳在 16.7ms（60fps）**；avg 被偶发长帧（max 166–217ms）拖到 46–56fps，
  与空 rAF 基线同源（空转也 avg 20.62）。
- 另：Electron 真机路线试过 —— dev Electron 的 `window.sitianAPI` 是 contextBridge 只读，mock 装不进去
  （`ensure_case_state` 报 ENOENT mock/projects）→ 没走通；有头 Edge 窗口即为本轮“真窗口”口径。

## 未做 / 注意

- 无头环境空 rAF 基线 ~48fps → 60fps 的 fps 读数以 **有头窗口复测**（上节）为准；无头读数只看帧预算。
- `g4-galaxy-1000-fit.png` 里 `galaxies` 报 1018 是全局计数（潮汐界 fixture 的 18 颗 + 新世界 1000 颗）；新世界自己 1000 星。
- 潮汐界（fixture）里已有手建星域，直接在上面「重生成」会保留手建节点 → 千星截图改走「新建世界 → 空态去工坊 → 预设 D → 用这张」。
