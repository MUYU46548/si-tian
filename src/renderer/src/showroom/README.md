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

盲抄试跑记录：`TRIAL_20261227.md`（截图存档在 `trials/`）。
