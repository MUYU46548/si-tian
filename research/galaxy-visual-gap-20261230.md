# 司天 · 星系地图观感差距与后续路线（2026-12-30）

> 结论先行：G4 之后，功能清单已经对齐《群星》表现层（10 形态 / 千星 / 航道密度 / 专题模式 / 星云 / 特殊天体 / 60fps 判据）。
> “观感还是差点意思”不是错觉，是 6 个能定位到代码的画法问题；按 **领土形状 → 星点层次 → 图标/标签减量 → 背景盘随形态** 的顺序改，收益最大。
> 证据：`build/round-1230-closeout/`（20 张截图 + 6 张对照板），以及本文 §一 的代码行号。

## 一、为什么观感差点意思（六个可定位的问题）

### 1. 领土铺满整盘 → 饼图 / 楔形（最伤观感）

- 代码：`src/renderer/src/galaxy/territory.js:25-45`（`discRatio: 0.86` / `coreRatio: 0.13` / `claimPad: 1.16` / `claimGapRatio: 0.62`）；`src/renderer/src/utils/galaxyLayout.js:460` 的 `factionBorders`。
- 现象：`build/round-1230-closeout/gallery-shapes.png` 里 4 个星域 = 四个 90° 楔形 + 正圆外缘；`compare-overview.png` 千星 12 域 = 12 块楔形铺满圆盘。像饼图，不像星图。
- 群星（`refs/src/星域视图1.jpg` / `星域视图2.jpg`）：领土只包住恒星群，轮廓有凹凸、有大片深空留黑；边界是厚软带（外柔光 + 内亮线）。
- 根因：所有权场按星域中心等分圆盘（claim 半径被 disc 边界截断），星域数 = 楔形数；`claimGapRatio 0.62` 又让相邻领土“必须共边”，把空隙也填掉了。

### 2. 旋臂缠得太紧 → 适屏像“花环”

- 代码：`src/renderer/src/utils/galaxyLayout.js:216-221`（spiral：`3.1 * Math.log(1 + 5.2 * rr)`）；`src/renderer/src/galaxy/sky.js:134-140`（背景臂 `twist 2.7–3.15 * ln(1 + 5.2t)`）。
- 现象：末端缠绕约 300°+，3 条臂叠在一起；千星适屏（`thousand-zooms.png` 左上）像一圈密星花环，中间一个空洞，再摆一个米色核球。
- 群星：2–4 条臂、缠绕更松，中心是密星核（不是空洞 + 一颗米色球）。

### 3. 星点太大太匀、每颗星都带环和光晕

- 代码：`src/renderer/src/galaxy/starArt.js:94-100`（`starScreenRadius`：远景 2.2–2.9px，近景 4.2–8.0px，major ×1.25）；`:144-192` 三层光晕 + 白热星心 + **归属细环（lod ≥ 0.45 每颗星都画）** + major 四向芒。
- 现象：`thousand-100.png` / `compare-near.png` 每颗星像一颗“带圈糖豆”，1000 颗 = 1000 个圈。群星是细碎星点（1–2px 为主），只有少数亮星。

### 4. 图标泛滥：94% 的星都挂图标

- 代码：`src/renderer/src/galaxy/starIcons.js:17-31`（优先级 capital > `hasPlanets`→colony > station > gateway）；`src/renderer/src/galaxy/generator.js:125` 的预设 D 给 880/1000 颗星生成了行星（2499 颗行星）。
- 实测（`generateGalaxy(presetParams('D'))`）：capital 12 / colony 868 / station 36 / gateway 6 / 特殊天体 20 → **942/1000（94%）的星都挂图标**；预设 A 是 4 / 107 / 6 / 0 → 117/120。
- 群星近景（`星域视图4.png`）：有图标的只是少数（殖民地 / 首府 / 站），不是每颗星都挂。

### 5. 标签墙：1.0× 全量 → 避让后仍约 395 条

- 代码：`src/renderer/src/galaxy/labels.js:12-16`（`scale ≥ 1.0 → band 'all'`，1000 颗星全进候选），字号固定 12px。
- 现象：`thousand-100.png` 文字压过星图（G4 报告读数：避让后 395 条）。群星近景星名小而稀（`星域视图4.png`）。

### 6. 背景盘不随形态变 + 星云看不见 + 核球像行星

- `paintGalaxySky(ctx, rect, { seed, frame, dim })` 没有 shape 参数 → `gallery-shapes.png` 10 种形态的背景是同一张 3 臂旋涡（车轮 / 轮辐 / 星爆 / 环带全不匹配）。
- `src/renderer/src/galaxy/sky.js:476-539` 星云 alpha 只有 0.07–0.13，而且画在领土填充**之下**（`GalaxyMap.vue:1005-1025` 顺序：sky → nebula → domain fill 0.27 → lanes → stars）→ 几乎不可见。
- `GalaxyMap.vue:1015` 的 `dim`：scale ≥ 1.0 时背景乘 0.30 → 近景全黑；核球（`sky.js:125-131`）是暖色径向渐变球（0.17 × 0.122 资产边长），1.6× 时读成一颗“米色行星”，不是密星核。
- 颜色：12 个星域用 pastel 填充色铺满盘面，像色卡；群星领土色低饱和、暗底、只有边界发亮。

## 二、下一步做什么（按性价比排序）

### P1 · 观感打磨第一轮（建议先做，1–2 天）

| # | 项 | 改哪里 | 验收判据（可机检） |
|---|---|---|---|
| V1 | 领土有机化 + 留白 | `territory.js`：claim 半径按成员星分布收缩（不再铺满 disc）；`claimGapRatio` 降到 0.50–0.55 让星域之间留深空；wobble 加幅/加频；外缘不再与 disc 圆重合 | 千星适屏：未宣称面积 ≥ 圆盘 15%；4 域图外缘包络不为正圆（周长 / 等面积圆周长 ≥ 1.15）；相邻仍共边、0 重叠（`test_galaxy_layout.js` d1/d1b/d1c 仍绿） |
| V2 | 星点层次 | `starArt.js`：远景半径 1.6–2.0、近景上限 5–6；普通星去掉归属环（只留首府 / 选中 / 悬停）；按 id 哈希给亮度 0.45–1.0（约 10% 亮星） | 千星 1.0×：星点屏幕半径 p95 ≤ 6px；归属环数量 ≤ 首府数 + 选中数 |
| V3 | 图标减量 | `starIcons.js` / `generator.js`：colony 不再用 `hasPlanets`（改用 `developed` 或生成器只给 10–15% 星 colony 标记）；station 的 articulation 条件收紧或只在 lod ≥ 0.7 画 | 千星 1.0×：有图标的星 ≤ 15%（当前 94%） |
| V4 | 标签密度 | `labels.js`：`scale ≥ 1.0` 改为按屏幕面积 / 星数限 top-N（建议 60–120 条）；字号 11–12；未殖民灰字更暗；可加“标签密度（少 / 中 / 多）”开关 | 千星 1.0×：kept ≤ 120（当前 395）；零重叠 |
| V5 | 背景盘随形态 + 核球 + 星云 | `sky.js`：`paintGalaxySky` 加 shape / arms 参数（默认 spiral = 旧图不变），wheel / ring / barred / elliptical / spokes / starburst 各自的臂或环；核球改密星核（bulgeStars 加密 + 亮核缩小）；星云 alpha 0.12–0.2 并提到领土填充之上；`dim` 近景 0.30 → 0.50 | 工坊 10 形态截图背景可区分；千星适屏能看到星云（同机位 A/B）；旧 spiral 图变化只应来自星云 alpha（记录 hash） |
| V6 | 航道 / 边界细调（可并入 V1 / V2） | 千星近景航道线宽 / alpha 再降；远景边界色向白提亮、填充 alpha 再降 | `compare-near` 同机位对照可读 |

### P2 · 之后可选（不是观感主线）

- 工坊“形态缩略图”选择（10 个小预览代替下拉）——现在只有下拉。
- 星图成品导出（用户 12-29 拍板“低优先，其余做完顺手做”）：导出同源已具备（`test_117`），差入口 + 图例 / 标题 / 比例尺 / 4K。
- 专题模式扩展（已有默认 / 恒星类型 / 航道度 / 星域规模；可加殖民 / 行星数）。
- 星图标注（作者注记、航线箭头）。
- 旧项目导入 / 迁移：建议砍（旧 `sample` 标签永久兼容）。

### P3 · 明确不做（沿用 11-25 / 12-29 拍板）

- 3D 星域（E-4，11-25 已结案停止）。
- 群星式 4X 系统层（帝国 / 舰队 / 外交 / 事件 / 时间推进）。
- 旧项目迁移工程。

## 三、与《群星》的剩余差距（做完 P1 后）

- 表现层：P1 做完约 90–95%（还剩专题更多模式、成品导出、星图动画）。
- 系统层：0（不做，不算欠账）。
- 单系 3D：G2 已收尾（4 个缺口已补）。
- 数据闭环：只剩“星图成品导出 / 旧项目迁移”两个用户已降级或建议砍的项。

## 四、参考与证据

- 截图包：`build/round-1230-closeout/` —— `gallery-shapes.png`（10 形态）、`thousand-zooms.png`（千星四档）、`presetA-zooms.png`（预设 A 四档）、`compare-overview.png` / `compare-mid.png` / `compare-near.png`（群星参考 vs 司天当前）；原始 PNG 20 张；`shot_closeout.py` / `compose.py` 可复跑；`closeout-audit.json`。
- 群星参考：`refs/src/星域视图1.jpg` / `星域视图2.jpg` / `星域视图4.png`。
- 代码：`territory.js` / `domainPaint.js` / `starArt.js` / `starIcons.js` / `labels.js` / `sky.js` / `GalaxyMap.vue` / `galaxyLayout.js` / `generator.js`。

## 五、第一轮落地（2026-12-30 · 卡 `1230-星系观感打磨--第一轮领土有机-fd6e2971`）

- V1–V6 六项全部落地，实测读数与 A/B 对照板见 `build/round-1230-visual-v1/report.md`（改后截图 / 对照板 / 探针 `probe_v1_v6.mjs` 同目录；改前基线仍是 `build/round-1230-closeout/`）。
- 关键读数：预设 A 未宣称面积 22.6% / 外缘不规则度 1.156；千星未宣称 25.6% / 1.341；有图标星 13.3%（A）· 13.7%（D）；1.0× 标签 90 条（改前 ~395）；星点半径 5.2 / 5.98px；星云 alpha 0.12–0.20 改在领土填充之后；近景 dim 0.50；10 形态背景盘随形态变。
- 单测 8 个星系相关文件全绿；E2E test_116 / 117 / 190 3/3；build ✓；quote-audit 0/0。
