# 红线细则归档（从 AGENTS.md 搬出，2026-12-07）

> **这是什么**：`AGENTS.md` 里「当前红线」各条的**历史过程、理由与明细**。原文从主文件搬出，
> 内容未改一字（除本条说明）。
>
> **为什么搬**：用户 2026-12-07 指出「被这些垃圾无用的东西浪费的 token 加起来超过 30 亿」，
> 并要求（问卷 `sitian-规矩瘦身-20261207` S3=A）把 AGENTS.md 压到 20 KB 内。
> 主文件每轮整份注入，41.6 KB 是**固定成本**，与当前任务无关。
>
> **读法**：主文件留的是「违反时会发生什么 + 谁在守门」；**要动手改那一块时**再回来读这一份。
> 判据仍在用例里（`scripts/tests/unit/*.js`），搬走的是叙述，不是闸门。

---

## 〇、栅格只许当「缓存」，不许当「内容」（2026-12-06 用户定，2026-12-07 立闸）

用户原话：「所有涉及栅格的东西全让地图变丑……当前版本也是扔掉栅格才极大改善的，而且是瞬间飞跃。」
2026-12-07 他进一步说：「栅格似乎真的是万恶之源，各种问题都和栅格有关。」

**准确的说法不是「栅格」，是「栅格当内容」。** 判据：

| 栅格在干什么 | 例子 | 判 |
|---|---|---|
| **当内容**（决定你看见什么颜色 / 有没有东西） | 浮雕底、海深云状、海面格网、地形矩形框、湖面、立体阴影 | 一律要问"这层是否必要"，能由矢量或底色担的就别用栅格 |
| **当缓存**（只加速、不改观感） | 视口块、省色块位图、底图烘焙 | 保留 |

### 已经因为这个吃的亏（按时间）

| 症状 | 根因 | 处置 |
|---|---|---|
| 海岸「阴影」 | 浮雕栅格跨海陆插值 + 高度格与矢量海岸线错位 | `5702ffb2`，改用海岸环掩膜 |
| 矩形地形框 | 栅格只铺到高度图包围盒，框外是另一套海色 | `fcb2999`，底色与平海色统一 |
| 海深云状噪声 | 政治档用深度场当内容 | `fcb2999`，改平涂 |
| 国色发灰发土 | 浮雕叠在国色上 + `wash 0.35` 这个补偿参数 | P1 平涂化 `144a709` |
| **海岸白边** | `landAsSea` 陆地格刷了近白 `SEA_BASE_COLOR`，从省填色的缝里露出 | `f077b4e` |
| **白烘纯色** | 平涂后该层输出恒等于画布底色，却仍烘整幅 | `f718084`，加早退 |

### 闸门（2026-12-07 起）

- `unit/test_scenario_relief.js` **c13**：`landAsSea` 只许用 `FLAT_SEA_RGB`，不许用 `SEA_BASE_COLOR`。
- `unit/test_scenario_relief.js` **c14**：`landAsSea` 且没湖没立体 → 必须早退不烘；
  且**画布底色必须与栅格平海色同值**（否则早退会露出两块不同的海）。
- 两条都用负向探针验过（把 bug 注回去 → 当场红）。

> ⚠️ 这条红线**以前只写在记忆和本归档里，没有闸门** —— 所以同类 bug 反复回来。
> 现在有 c13/c14 守着「政治档」这一条链；其它档（`height` / `satellite` / `terrain` / `relief`）
> 还没立同类判据，下次动它们时按同一口径补。


---

## 一、按钮必须有名字、文案必须说人话（2026-11-05 用户拍板）

用户原话：“不要再让我看到一大堆乱七八糟的按钮和根本看不懂的文字”。

① 工具栏/面板里的按钮**不许只有图标**（只有 `title` 不算 —— 要悬停才知道，用户实测“找了五分钟没找到”）；
② 用户可见文字里不许出现**工程内部术语**（`provenance` / `落库` / `单源` / `格距` / `回执` / `幂等` /
`N3a` / `φ`），第三方产品名（Azgaar / FMG）只在**导入向导这类确实需要指路**的地方保留。

守门：`unit/test_toolbar_ux.js`（剧本视图）、`unit/test_toolbar_ux_planet.js`（行星）、
`unit/test_toolbar_ux_area.js`（区域）、`unit/test_toolbar_ux_panels.js`（面板类 **20 个**组件：
对象列表 / 节点详情 / 地点簇 / 缩放 / 小地图 / 设置 / 项目 / 建筑内部 / 派生 / FMG 模板 / 造陆 / 图层 /
**剧本视图整页 + 七个拆出来的子视图**（含省份/标记属性面板），另含“行内操作不许退回悬停才出现”——
口径是**任何 `*-row-actions`**，不许只写 `.row-actions`，那样 `.pp-row-actions` 同病却全绿；
术语白名单 `jargonAllow` 只给 FmgPanel 放 `FMG`/`Azgaar`、给 ScenarioMap 放 `Azgaar`（.map 导入指路），
别顺手扩大）。

### ScenarioMap 体量与拆分（历史）

**`ScenarioMap.vue` 的行数闸门 = ≤6,120**（`unit/test_scenario_map_split.js` m1；
历史 8,554 → 6,625 → 6,611 → 6,301 → **6,106 行**，2026-11-07 工具栏九步拆分收口）：
往里加东西之前先想“能不能放进 `scenario/panels/` 或 `scenario/{layers,interaction}`”；
拆出去的浮层**样式跟着组件走**（m7 守着双源，唯一例外是 `.scenario-map-container.xxx ...` 这种
容器级规则 —— 它靠父 scope id 命中子组件根节点，搬走反而失效）；
**两个组件共用一套样式就写一份 `.css` 让两边 `<style scoped src>`**（省份/标记面板的 `props-panel.css`），
别各抄一份；**跨组件抓 DOM 会静默拿到 null**（父组件的 `ref` 指向子组件里的 `<input>` 时），
要用 `defineExpose({ focusName })` 让子组件自己负责；
子视图统一放 `src/renderer/src/scenario/panels/`，`scripts/tests/lib/rsrc.py` 会把该目录并进
“渲染层源码”，不并进去源码闸门会在搬家当天假红；**闸门跟着代码走但不许放宽**：
组件里拿到的是 prop（`readOnly` / `baseMaps`）时，源码闸门除了认新写法，
还要反查“父组件确实把 `store.isReadOnly` / `store.baseMaps` 传进来了”；
真机两张：`tools/shot_planet_ux.py`（18/18，工具坞 + 对象面板「文字有没有被裁」）与
`tools/shot_planet_ux.py --view area`（10/10，区域工具栏 + 截图）；
**搬家后的视觉留影**：`drill_moved_panels_visual.py`（7 块面板逐一打开 + 按元素裁切截图）+
`tools/diff_panel_shots.py`（搬前/搬后逐像素判 `identical / text-only / layout-shift`）——
改 ScenarioMap 的浮层/面板时必须留这一组证据（scoped 样式搬家只在屏幕上现形）；
**工具栏怎么拆已决断**：见 `docs/plan/DECISION_TOOLBAR_SPLIT_20261106.md`
（按行拆 + 显式 props；**不用** `provide/inject`、**不把**状态搬进 store）；
工具栏各行**共用** `scenario-map.css` 的 `.toolbar-row/.tool-group`，`m7` 的"老 class 不许留在主表"
不适用于它们 —— 别再给工具栏行抄一份 CSS；改其它视图时照此扩一张「每个按钮都有文字」的判据。
**2026-11-07 九步已全部落地**：`scenario/panels/toolbar/` 下 15 个行组件 + `settings/` 下 14 个设置组，
每步都留了“搬前/搬后真机 computedStyle 对拍 0 差异”的读数（累计 12 档 / 250 条）。

### 🔴 但共用样式必须写成 `:deep(类)`（2026-11-07 真机抓到）

`<style scoped>` 的父 scope id **只贴在子组件根节点上**，行拆进 `scenario/panels/toolbar/*.vue` 后，
根**里面**的 `<button>`/`<label>`/`.tool-group` 一条父表规则都拿不到 —— 试点那 3 个按钮当场退回
浏览器默认样式（h=23px / Arial / 白底），而源码闸门与浮层视觉演练**全都看不见**。两条硬规矩：

① 写 `:deep(类)`（编译成 `[data-v-父] 类`，与原 `.类[data-v-父]` 等权重）；
② **`:deep()` 前不加 `.scenario-toolbar` 之类的前缀**（多一个 class 会改变优先关系，
   实测把 `.back-btn` 的 padding 顶掉了；唯一例外是 `.scenario-toolbar :deep(button)`，不加限定会命中整个视图）。

守门 = `unit/test_scenario_map_split.js` 的 m8/m8b（负向探针验过）；
**动工具栏 CSS 一律先跑 `tools/probe_toolbar_row_styles.py` 留底、改完 `--compare` 对拍**
（84 个按钮的 computedStyle + 尺寸，别靠"看起来一样"）。

---

## 二、不接入任何云端 AI（硬承诺，2026-11-07 拍板）

**（这条的主文留在 AGENTS.md，因为它是产品承诺，不是历史。）** 以下是当时的理由留底：

推翻 2026-11-05 的“可选 AI”口径。`utils/disclaimer.js` 的 `LOCAL_ONLY_SUMMARY` 是**唯一口径**
（默认不联网 / 无账号 / 无遥测 / 只有“检查更新 + 自配 Git 同步”两处联网 / **不接入任何云端 AI**）。
`AI_STANCE` 已删除，**不许再写“将来若提供可选 AI”/“显式开启”/“自带密钥”这类留回头路的话** ——
想加 AI 必须重新拍板 + 升条款版本。条款实质变更必须升 `DISCLAIMER_VERSION`（当前 **1.2.0 / 2026-11-07**，
老 ack 才会失效）。守门：`unit/test_disclaimer_copy.js`（7 条 + 三条负向探针，**判据方向与 1.1.0 那一版相反**）。

理由：当初让路的唯一理由是“没 AI 想不出怎么提取设定”，而自动提取已被砍（2026-11-07）。

---

## 三、不许把结构变成填表门槛（2026-11-07 用户提醒）

**（主文留在 AGENTS.md。）** 以下是完整口径与理由：

模板、字段、类型**一律可选**，留空必须能用 —— 缺 `层级` 靠路径与文件名兜底，缺 `上层区域` 靠双链/路径推断，
推断不出进“待人工”清单交人补；**不许弹窗逼填，不许“字段不全就不能保存 / 不能入树”**。
新建条目允许“先有名字、后补字段”；读料（`vault-scan` / `vaultClassify`）的产物同样只是**候选**，
确认权在人。理由：同类产品（World Anvil 的 Autolinker + to-do、Novelcrafter 的 Codex 提及识别）
走的都是“先写，再连，缺口交给人”，不是“先填表再进世界”。

**未写引用不算待人工**（2026-11-07 用户：“那个词条是我根本没空写，等我全写完要三年”）：
frontmatter 指向库里还没有的条目时，按 **Obsidian 未解析链接**对待 —— 单列“未写引用”
（`report.unwritten`，`geo` 行带 `parentUnwritten`），**不进 `needsHuman`、不弹窗、不挡任何操作**。
待人工只放“机器判不了、要人给一句话”的（分类信号全无 / 坏 YAML），不混入“人还没写”。
读料桥本来就会按索引文件造出世界节点（例：`粘土世界` 在 `01 索引/地理系统索引.md` 里，
4 个星域挂在它下面），所以**结构不缺，缺的是内容**。

---

## 四、画布算出来的派生字段只许单向（2026-11-16，A21 建筑占地 `footprint`）

由画布算出的字段（占地 / 坐标）以**画布为准**；项目实体里那份只是保存时刻的快照，`entityNodeFields` /
`refreshEntitiesFromProject` **不许把它写回画布**（`watch(entities)` 是 `flush:'sync'`，
一次在途保存就能把刚撤销的值改回去 —— 真机实测：撤销瞬间字段 924、0.9s 后变回 1224，
而墙已经回到 924，界面靠 `readFootprint` 兜底才没显示错数）。派生字段若要带缓存，
必须同时有**指纹**（几何算出来的 stamp）+ **唯一刷新点** + **读侧现算兜底**，三条缺一条就会陈旧。

---

## 五、分支只有一条真身（2026-12-07）

用户原话：「我需要再次确认，能不能保证以后不再出现乱改分支分不清情况的现象」。

`origin/main` 是**已发布**的那一段，HEAD 是**线的末端**；任何本地分支要么 = HEAD、要么是它的祖先；
旁支只能进 `scripts/lib/branchTruth.mjs` 的白名单（并在旁边写理由）。**禁止 `git branch -f main <开发线>`**
—— 历史上 `main` 被这样硬指过 11 次，于是「main 已同步」只对本地成立、没人说得出哪条是真的。
闸门：`node scripts/check-branch-state.mjs`（开工/收工看一眼）；`--publish` 是推送前的闸
（要求 `build/release/verified.json` 与 HEAD **同 sha**、有回归读数、有像素基线 tag、隐私 0 命中，
即「推出去的就是跑过的那一份」）；`.githooks/pre-push` 会在 `git push` 时自动跑它
（装一次：`node scripts/install-git-hooks.mjs`）。守门：`unit/test_branch_truth.js` 13 条
（负向探针验过：第二条真身 / main 指别处 / 本地分叉 / 凭据对不上 都会红）。

---

## 六、其余红线（原文，未改）

- **无项目 = 只读**：一切落盘写必须过 `guardWrite()`；新增"直接改世界观数据"的函数必须登记进
  `store/writeGate.js` 的 `MEMORY_WRITE_CALLSITES`（`test_47`/`test_54` 读源码反查）。
- **画布 → 项目只有一个写者**（`projectStore`）：`geodata` 只产出载荷、不碰磁盘、不 import projectStore
  （经 `store/canvasBridge.js` 通信，`test_46` 守）。
- **保存诚实**：`persisted === true` 才说「已保存到磁盘」；项目态只到 `staged`
  （`utils/saveStatusText.js` 是唯一实现）。
- **数据安全优先于手感**：退出 / 关项目 / 显式保存一律绕过自动保存的手势闸门（`utils/interactionGate.js` 口径①）。
- **改观感就得让人看得见**（2026-11-08 用户：“所以你的截图呢？我这边一张图都看不到”）：
  像素基线 / 侵蚀 / 河流 / 地形 / 工具栏这类**图形**改动，收工回复必须**把对照图嵌进消息**
  （`![说明](<build/xxx.png>)`）+ 一句“这张图里该看什么”；落盘的图放 `build/<主题>/`（已 gitignore）。
  **只报 hash、只列文件路径 = 没给证据** —— hash 证明的是“没变”，证明不了“变好了”；
  对照图要**并排/上下**放，单张“好看的新图”看不出改了什么。看图之后要写下“图里我确认了什么、
  没确认什么”（例：侵蚀那张图能看到河更长，但看不到平行条纹变好 —— 与扇状度 0.893→0.899 一致）。
- **同一能力只许一份实现**（画河几何、河宽换算、导出参考图、保存文案、`.map` 导入…）：
  两份实现不会报错，只会"改一处另两处不变"。
- **方寸：过程与结论写任务卡，不写执行日志**（2026-11-04 用户拍板）：`create_log` 的条目是**用户自己调度**用的，
  agent 写进去会把工作台搅乱（原话：“分不清哪个派了哪个做完了”）。做完事的留痕 = `update_task` 补正文 + `move_status`；
  新问题 = `create_task`。日志默认**只读**（除非用户明确要求）。
- **问之前先查档**（2026-11-04 用户拍板）：任何“要不要做 X / 选哪一档”的问题，先 `grep` 决策档
  （`docs/plan/DECISIONS_20261104.md`、`LICENSE`、`README.md`、本文件）与代码，
  **已有拍板的不许再问**（2026-11-04 我把“免费开源”和“没有示例世界”两条写错，LICENSE 与 `sampleData.js` 都在仓里）。
  问卷/裁决题里的【现状】必须带一条本仓证据（grep 结果或文件路径）贴在题上。
- **直角引号 `「」` 不是中文标点**（2026-11-02 用户拍板）：界面文案、回执、注释都不许拿它当引用/强调，
  该用中文双引号 `“ ”` 与单引号 `‘ ’`（代码里的英文引号除外）。**新写的代码/文案一律不许再用**。
  **2026-11-03 已清完 product + 用例 + docs 非归档区**：`src/` + `scripts/` 共 **10,269 处 / 498 文件**、
  `docs/`（除归档）**864 处 / 21 文件**；`node scripts/quote-audit.mjs` 的「界面 0 / 代码 0」。
  清理器 `node scripts/fix-quote-marks.mjs`（默认 dry-run，`--apply` 才写，
  `--scope src|tests|docs-live|docs`，正则字面量行自动跳过交人工）。
  **红线有守门**：`unit/test_quote_marks.js` 直接跑 audit 并断言 0/0（负向探针验过：塞一个就红）。
  只剩 **docs 归档 1,559 处**（`agents-archive` 写着"原文一字未改"，按历史证据保留；要清用
  `--scope docs`，会一起改掉"未改"的承诺，先想清楚）。
- **「涂归属」只改势力归属**（2026-10-20）：日常行的 `ownerBrush` = 给碰到的省改 `ownership`
  （一笔一条 undo），**绝不碰省界多边形**；改省界形状是「底图编辑 → 改省界」（`provinceBrush`）。
  两个同名按钮曾让用户以为在"生造省份"——不要再合并回去（`test_131` / `test_120` 守）。
- **两本账不双写**（2026-10-22）：`scenario.changeEvents` 只记「某省某日归谁」，
  `scenario.timelineEvents` 只记「谁和谁、什么事、起止」。查归属走 `initialOwnership + changeEvents`，
  查关系走 `utils/scenarioEventLedger.js`；**不许**把归属复制进事件表（或反过来）——
  两份真值迟早漂移，且归属回放会被无关事件拖慢（`test_132` / `unit/test_scenario_event_ledger.js` 守）。
- **读料必须只读**（2026-10-22）：扫知识库（`vaultIndex.buildIndex` / `vault-scan.mjs` / `vault-classify-report`）一律 `write:false` / `writeCache:false`，**连 `.sitian` 都不碰**；要产物就写 `--out` 指定的库外目录。归类/推断只有一份实现（`scripts/lib/vaultClassify.js`），认不出就进「待人工」，不许默认成地点（`unit/test_vault_classify.js` 用库指纹快照守）。
- **库的目录习惯不许写进代码**（2026-11-08，用户原话：“这样永远只能我一个人用，不是通用的”）：
  “哪个目录算地名容器”是**每个库自己的习惯**，不许硬编码（上一版把 `02 场景地点` / `11 地理系统` /
  `杂项` / `移动设施` 写进代码，只有这台机器能用，已删）。规则是参数：
  `dirParentCandidate(path, { containerDirs, skipDirNames })`，**默认空 = 不猜**；给一次配置才生效
  （`config.json` 的 `geoContainerDirs` / `vault-scan --container`）；拿不到配置时只打印
  “建议当容器”的目录（`report.containerSuggestions`），**不许自动应用**。内置的只有语言层面的
  层级词（世界/星域/星系…）与占位名（待补充/未命名…）。
  守门：`unit/test_import_preflight.js` 第九条（不配置就不许猜）+ `test_124`（面板只填不保存）。
- **重新导入按 `sourcePath` 更新机器字段**（2026-11-08 用户选 A，**取代 2026-09-27 的 A-2**）：
  `mergeVaultPayload` 按源路径认亲 → 只更新 `layer` / `layerLabel` / `parentId` / `placeType` /
  `tags` / `wikilinks` / `status`；**保留** `name`（司天里改过的显示名）、`coordinate`、`uuid`、时间戳；
  载荷里没有的条目一个字段都不许动。别再按“机器属性一律以项目为准”改回去（`test_58` c3 段守着）。
- **对账 / 重连层（C2）保留，砍联动时不许连带删**（2026-11-08 裁决，依据
  `docs/plan/ANALYSIS_20261108_LORE_BRIDGE.md` §九）：
  `utils/vaultRelink.js`（`detectBrokenLinks` / `scoreCandidate`）与
  `projectStore.scanBrokenLinks` / `relinkEntity` **留**。B/D 层（全库索引、内置阅读器、跳转、绑定 UI）
  将来要砍时，**它不是同一批东西** —— 搬家之后库一改名/一删笔记，只有它会把“项目里那条对不上库了”
  说出来；砍了它，“140 个实体搬进来”就变成“搬进来那天的快照，之后库怎么改司天都不知道”。
  守门：`unit/test_vault_relink.js` + `test_75_broken_link_relink`（改 tombstone / 候选打分别放宽）。
- **数据层两条判据：空值不落盘 + 没有完成态**（2026-11-08，报告 §3-2 / §3-3）：
  ① 实体落盘前过 `stripEmptyEntityValues()`（`utils/projectSchema.js`）—— `sourcePath: ''` /
  `parentId: null` / `tags: []` / 空坐标**不写进文件**；它只改磁盘形态，内存仍是完整形状，
  载入时 `validateProject` 把默认值补回来，所以读侧一行不用改。② 实体上**不许有**
  `complete` / `progress` / `missing` 这类完成度字段（“不许把结构变成填表门槛”的落地）。
  守门：`unit/test_entity_empty_values.js`（11 条，含“y=0 不是空值”与“塞 progress 必须红”两条探针）。
- **判湖要读降水，别只看几何**（2026-11-08）：`detectBasinLakes`（`utils/lakes.js`）只按面积/深度判湖，
  它不知道“水从哪来”—— 于是雨林里一个浅坑成湖、沙漠里一个更深的盆地反而不成湖。现在生成链在
  **气候刚算出来**的位置过一遍 `classifyLakesByClimate(lakes, prec)`（同一份 `lakes.js`）：
  降水 ≥ `minPrec`（默认 40 / FMG 0…100 标尺）→ 淡水湖**原样不动**（连字段都不加）；
  更干 → 面积门槛按缺水量放大（`minArea × minPrec/meanPrec`，封顶 `salineAreaFactor`），
  过不了门槛就丢掉，过了就标 `saline: true`，渲染层用咸青色 `SALT_LAKE_COLOR`
  （`ctx.salineLakes` 只在读地形的档上叠）。**只降级、不新建**；拿不到 `prec` 时行为一字不变。
  ⚠️ 默认值故意落在“常规地形什么都不改”的位置（暖和的地方降水恒 ≥60，只有寒冷内陆/高山湖区才低于 40
  —— 那正是现实里盐湖最密的地方），所以**不重立像素基线**；改 `LAKE_CLIMATE` 就要重拍。
  守门：`unit/test_lake_climate.js`（13 条，含“淡水湖同一个引用”“不给 prec 原样返回”“陆地格守恒”三条负向）。
