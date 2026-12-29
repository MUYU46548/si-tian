# 司天 · 界面样板房（showroom）

> 给开发 / 施工 AI 看的界面标准。**每个 `.vue` 顶部的固定字段文件头是唯一真源**；这里只指路、列地址与文件，不重复抄规矩。

## 地址 ↔ 文件

| 地址（dev） | 源文件 | 说明 |
|---|---|---|
| `#/showroom/catalog` | `src/renderer/src/showroom/blocks/CatalogBlock.vue` | 控件目录：色板 / 字号 / 间距圆角 / Button 全态 / Input / Tabs / 表格 / 表单 / 弹窗 / 空态 / 状态色 |
| `#/showroom/catalog/palette` | 同上 | 只显示色板与 token 名 |
| `#/showroom/catalog/type` | 同上 | 只显示字号、间距圆角、状态色、空态 |
| `#/showroom/catalog/controls` | 同上 | 只显示 Button 全态、Input、Tabs |
| `#/showroom/catalog/forms` | 同上 | 只显示表格、表单、弹窗 |
| `#/showroom/preview` | `src/renderer/src/showroom/blocks/PreviewBlock.vue` | 预览块：只读查看类整页样板（借 `PlanetMap.vue` 非编辑浏览态结构） |
| `#/showroom/generator` | `src/renderer/src/showroom/blocks/GeneratorBlock.vue` | 生成器块：参数生成类整页样板（借 `GalaxyWorkshop.vue` 结构） |
| `#/showroom/editor` | `src/renderer/src/showroom/blocks/EditorBlock.vue` | 编辑器块：编辑类整页样板（借 `ScenarioMap.vue` 工具条 + `ScenarioLineagePanel.vue` 面板结构） |

承载壳：`src/renderer/src/showroom/ShowroomShell.vue`（一屏只挂一份；顶部只显示源文件路径、深浅主题切换、上一份 / 下一份）。开发入口：`src/renderer/src/App.vue` 的“更多”浮层里一项“界面样板房”（仅 `import.meta.env.DEV`）。

## 怎么开

1. `npm run dev`（默认端口 5180）。
2. 顶栏“更多” → “界面样板房”，或直接打开 `http://localhost:5180/#/showroom/catalog`（其他地址见上表）。
3. 顶部切“切到浅色 / 切到深色”；上一份 / 下一份按 `catalog → preview → generator → editor` 顺序走。
4. 截图基线（1280×800，深浅各一张）：`screenshots/catalog-dark.png`、`catalog-light.png`、`preview-dark.png`、`preview-light.png`、`generator-dark.png`、`generator-light.png`、`editor-dark.png`、`editor-light.png`；另有 catalog 小节的 `screenshots/catalog-{palette,type,controls,forms}-{dark,light}.png` 与弹窗打开态 `screenshots/catalog-dialog-light.png`。

样板房只在开发构建与 dev 地址可见；生产构建没有入口、没有样板房代码与分包。不要把它接进“关于”面板或给普通用户加入口。

## 怎么照抄

1. 按任务选一份：查标准看 `CatalogBlock.vue`；只读查看页抄 `PreviewBlock.vue`；参数生成页抄 `GeneratorBlock.vue`；编辑页抄 `EditorBlock.vue`。
2. **先读该 `.vue` 顶部的固定字段文件头**（用途 / 何时照抄 / 必用 / 尺寸与间距 / 能放 / 不能放 / 禁改 / 可换 / 参照真模块），再读 template 与样式。
3. 只替换“可换”里列出的示例文案 / 图形；不碰“禁改”，不把示例业务当规矩。
4. 参照真模块只借结构（文件头已写明借哪段、不借哪段）；颜色与控件用 `components/ui` 基座与 `tailwind.css` 的 `--ui-*` token 重搭，不 import 业务组件，不写硬编码 hex。
5. 运行前提（文件头已写，不是新规矩）：`--ui-*` / `--radius-*` / `--shadow-*` 都在 `src/renderer/src/assets/tailwind.css` 的 `.theme-dark` / `.theme-light` 里，外层挂上其中一个 `.theme-*` 类即可继承；`Icon.vue` 在 `src/renderer/src/components/`，不在 `components/ui/`。

## 并行施工边界（2026-12-27 用户拍板 · 问卷 `1227-基线重立与并行UI` B2=A）

> 结论：**共享基座冻结单写者 + 模块各改各的文件**。主控会话 = 负责 UI 基座与守门的那一个；模块会话照本节做，不再动共享面。

### 共享面（冻结，模块会话只读；改了必须回退）

- `src/renderer/src/assets/tailwind.css`（含 `tailwind.config.js` 与 `assets/` 下其它基座样式）：`--ui-*` token 的唯一源。
- `src/renderer/src/components/ui/**`：现有基座控件只有 Button / Input / Tabs / Dialog / Card；模块会话不自行扩控件。
- `src/renderer/src/showroom/**`：本文件与四块样板 `.vue` 的文件头是标准；模块会话只读。
- `src/renderer/src/App.vue`：共享壳。2026-12-29 起旧 `.theme-*` token 映射已退场（全站 120 .vue 改用 `--ui-*`），色源只剩 `assets/tailwind.css` 的 `--ui-*` 一套。
- `scripts/tests/unit/test_ui_base_20261227.js`：u1–u7 守门；模块会话不改它，只跑下面的 `--scan`。
- app 外壳：`TreeNavigation.vue`、`TreeItem.vue`、`SearchBar.vue`、`StatusBar.vue`。app 级面板（`ProjectPanel` / `GitSyncPanel` / `SettingsPanel` / `AboutPanel` / `GuidePanel` 等）不属任何模块，默认不碰；要迁先立卡写明认领人。

### 模块会话怎么做

1. 只改**自己卡上列明**的模块 `.vue` / `.css`（星系 / 行星 / 区域 / 城市 / 室内 / 世界选择…）；不顺手改别模块，不改共享面。
2. 颜色用 `--ui-*` token，按钮走 `components/ui/button`，图标走 `Icon.vue`；不要 hex / rgb() / rgba() 颜色字面量，不要 9–11px 小字或 12·13·15·20 之外的正文字号，不要裸 `<button>`，不要旧主题变量（`--panel-*` / `--text-*` / `--accent` / `--btn-*` / `--input-*` / `--app-bg` / `--map-*` / `--space-*` / `--z-*` / `--panel-glass*`）。
3. 自检（不改守门测试）：

   ```bash
   node scripts/tests/unit/test_ui_base_20261227.js --scan <你的文件或目录>...
   ```

   与 u6 是同一份规则（同一实现，不是另一套判据）；FAIL 会逐条列出文件与原因。
4. 缺 token / 缺基座控件 / 想要新样板：停手，在自己的卡上写清“文件:行 + 需要什么 + 为什么”，交主控会话统一加并扩守门；不要自己改共享面。
5. 验证交回：相关单测 / 相关 E2E / 同机位改前改后截图（用 `read_image` 亲看）。完成后由主控会话把本模块文件清单纳入 `test_ui_base_20261227.js` 默认扫描。
6. 工作区纪律：多会话共用同一工作区，开工先 `git status`；不 `git add -A`、不 `git stash`、不 `git checkout -- .`；不碰别人未提交的文件；共享面当前含主控会话的未提交改动，不要回滚。

盲抄试跑记录：`TRIAL_20261227.md`（截图存档在 `trials/`）。
