# 研究计划 · 星系地图后续路线（galaxy-roadmap）

- 日期：2026-12-29
- 触发：用户已验收 `sh-20261226-eukdan`；方寸规划升级中，要求直接给出：① 星系地图后续发展方向；② 与目标竞品的差距；③ 全部完成时间。
- 交付：`research/galaxy-roadmap_final.md`
- 允许来源：司天仓库（docs / refs / build / 代码）、方寸筹划与执行日志（本地文件）、公开 Stellaris Wiki（web）。
- 关键假设：
  - 目标竞品 = 《群星》（依据 `docs/archive/SITIAN_PROGRESS_AND_GAPS_20261017.md`：宇宙与星系地图对标《群星》）。
  - 产品目标 = 世界观作者的“世界骨架工作台”，不是 4X 游戏（12-27 筹划红线）。
  - 工期按 12-26～12-29 每天一个完整阶段的实测节奏估算。
- 研究问题：
  1. 星系地图现在有什么（代码 / 测试 / 验收证据）？
  2. 《群星》银河与星系视图的功能口径？→ Stellaris Wiki Galaxy settings / Console:Galaxy settings / Dev Diary #428 / Console:Exploration；内部 `docs/proto/STAR_SYSTEM_3D.md`
  3. 逐项差距与不做清单？→ 对照表 + `refs/MANIFEST.md` §十三–十五 + 12-27 筹划红线
  4. 后续顺序 / 验收 / 工期？→ G0–G4
- 关键词：星系地图、星图工坊、System3DView、Stellaris galaxy settings、galaxy shape、hyperlane density、map modes
- 核验方法：代码为准（HEAD `924998a`）；内部文件标路径；外部事实用 `[ref_web_…]`；数字回读自源文件，不心算。
- 预算：本地只读 20 次内；web 检索 3 轮；不委派（单线程即可）。
