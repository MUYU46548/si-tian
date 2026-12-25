# 地图视图统一路线（2026-12-14 暮雨拍板）

> 适用范围：**司天所有地图视图**（行星 → 区域 → 城市），不只是城市地图。
> 拍板原话：“A，而且是司天所有地图视图的统一路线。施工顺序观感 > 生成器 > 编辑器。”

## 一、终局：A ＝ 生成底稿 + 少量编辑 + 导出

三层含义：
1. **生成底稿**：给定种子 / 人口 / 地形条件，先长出一张可用的图（不是空白画布）。
2. **少量编辑**：用户改几条街、放几个地标、调几处形状 —— 不是从零手绘，也不是逐块放地块。
3. **导出**：出图是终点（截图 / 插图 / 后续可给 `聚落鸟瞰` 复用）。

否决的两条：
- **B 纯生成只读**：用户改不了城，不符合司天"用户是作者"的定位。
- **C 只在手绘上做自动补全**：等于不做生成器，城市永远是手放几千块地。

## 二、施工顺序（硬约束）

| 阶段 | 内容 | 判据 |
|---|---|---|
| ① 观感 | 先把图做"像"：配色 / 线宽 / 标注 / 地物语义 / 城市形态 | 与真实底图并排，说不清哪张是真图 |
| ② 生成器 | 参数化与可复现：种子、人口、骨架、地形约束；同一输入同一输出 | 同 seed 逐字节同图；参数改动可解释 |
| ③ 编辑器 | 生成之后的最小编辑面：改街 / 换地标 / 调形 | 编辑不破坏生成结构，可撤销 |

**不许跳级**：观感没定之前不做编辑器（否则编辑器改的是一张丑图）；生成器没稳定之前不做产品接线。

## 三、观感阶段的现状（2026-12-14）

已达成（原型 `prototype/map-bing-style.html`，抄源见 `refs/SOURCES.md` #6/#9/#10）：
- 街道：张量场 + 等距流线 → 街区是四边形长条、四岔口（不再是 Voronoi 蜂窝）
- **路的观感（2026-12-14 第三轮）**：等级宽度表（主干 3.6 / 主街 2.2 / 副街 1.4，只有主级以上描边、方头）；
  并断头（2.5~26px 补 T 字口）+ 删两头悬空的短残段（<64px）→ 悬空端点 163 → 7；
  宗地改固定 0.8px 内缩、城区底按墙内平涂 → 去掉整片灰斑
- **顺城街（2026-12-14 第四轮）**：沿墙内偏移 8.5px 一圈 + 街道剪裁 0.19→0.14，城市坐在墙里（悬空端点 152→4）；
  宗地色调加深一档，1× 有细颗粒不再是平板
- **时代（2026-12-14 第五轮）**：三档可切（面板/`?era=`）—— 砖石城（水壕/8 门/33 敌台）、
  土城（夯土 8.6px + 木栅虚线 + 方木楼 + **干壕** + 3 门 + 街宽 0.82）、残城（完整度 38% 断段 + 拆掉的墙画**环城路+旧址虚线** + 壕随墙断）；
  判据 `probe_city_proto.mjs --eras` 三档全过。类型不是发明：上游 `walls.ts` 的 `palisade/stone/remnant`
- 街区 → 宗地：沿街前缘条带 + 垂直切块 + 内院二分（7482 块）
- 城外：杜能圈用地、条田垄向、林地点树、村落 + 郊野路（177 田 / 23 村）
- **城郭（2026-12-14 第二轮）**：城墙（进出水处断开）+ 城门（官道穿墙、主干贴墙，按方位命名，门外架桥）+ 敌台
  + 护城河（外侧偏移、两头挖进水里）+ 水门标注；判据 = `scripts/tests/tools/probe_city_proto.mjs --sweep`
  五个闸门（墙在水上 0 / 断口在陆 0 / 壕断头离水 ≤2 / 门都有桥 / 墙外街区 ≤3）
- 主干：单独积一遍疏间距流线 → **贯通全城**（不是随机挑段画粗）
- 语义：城名 / 坊 / 衙署 / 文庙 / 市集 / 渡口 / 码头 / 官道 / 江名 / 门名，**全部随种子生成**
- 性能：静态图层烘焙（2×），帧耗时 0ms，重生成 ~235ms
- **观感二轮（2026-12-16）**：1× 全图四处硬伤（地标无体量 / 密度无梯度 / 道路层级看不出 / 郊野像色块拼布）已做 —— 地标真占地（衙署/文庙/市集/鼓楼）、径向密度 + 成片绿化、道路层级重定、郊野降饱和+田垄/树篱/林带+晕渲叠加+关厢 2~3 排；读数 `--look`（公共空间 21.08% / 密度比 2.03 / 主干对比 2.29）见 HANDOFF §5/§6.30

未做（观感阶段剩下的，P0→P3 余项已落地后）：
- ~~**语义词表再扩**：开城已换近现代池，石/土/残仍用经典池~~ → 已做（P12：`ERA_WORDS` 四档各一套 + `EARTH_A/B`/`RUIN_A/B` 地名池，`--eras` 加四档词表互异校验）
- ~~**城郭再细**：棱堡（P9 `drawBastion`）、城门外接路（`extendCountryRoads`）、门楼/闸楼楼层+斗拱（P11 `pavDetail`）~~ → 已做
- ~~街区四边率（P8 `rectifyCells` → 100%）~~ → 已做
- 生成器阶段（观感>生成器>编辑器）：
  - ~~**人口连续生长**~~ → 已做（P13：`CFG.pop` 人口滑块 0.15~1.0；`birthOf/lotBirth/formBirth` 按 `history.ts groupForm` 的 0.88 位置 + 0.09 沿街连片序号 + 微抖动定入住序（12-18 修掉纯哈希乱长）；没住人的街区画空园地；`--grow` 八项判据：单调/嵌套/几何不动/先城心/可复现/换 seed 不同/与绘制同源/满档全建）
  - ~~**四文化形态**~~ → 已做（P14：`CFG.culture` 东方/西式/和风/伊斯兰；`CULTURE` 倍率表改生成器倾向——场权 wob/turn/ring/river/road、街距 lane/main/blk、尽端巷 blind、面宽 lotW、内院 court、大院 estate、词表与命名池；eastern 全 1 倍 = 既有基线；`--cultures` 七项判据：几何互异/词表互异/西式环向最高/伊斯兰尽端巷最高/和风宗地最细/东方=基线/可复现）
  - ~~**文化建筑层（地标形体）**~~ → 已做（P15：`landmarkPlan(kind,w,d)` 纯几何 op 表存 `item.plan`，`drawLandmarks → runLandmarkPlan` 与探针同读一份；东方=既有院落逐 op 等价（像素一致）· 西式=尖顶+十字/教堂/喷泉广场/钟楼 · 和风=鸟居/石垣天守三层檐/御殿池庭/町市 · 伊斯兰=圆顶大清真寺/经学院/巴扎棚廊/宣礼塔；`--cultures` 加“地标形体”判据）
  - ~~**街坊级结构**~~ → 已做（P16：`assignDistricts` 后贴 `cell.dist` 不改几何——东方 **7 大坊区属 + 坊名标注**（坊墙绘制已撤销：逐街区套框/断渣/Voronoi 斜切都失败）· 和风 `buke`/`machi`/`teramachi`（武家屋敷/町家/寺町殿堂）· 伊斯兰 `souq`（清真寺旁有顶铺位）/`hara` · 西式 `town` 不改；`--cultures` 加“街坊级结构”判据；截图 `build/round-1218-fix5/`）
  - 已做（2026-12-19）：东方中轴宫城按坊排列（`buildPalaceAxis` 多坊合并 + 4 进中轴院落，判据 `--palace`）；已做（2026-12-19）：职业人口统计 + 地块 hover 详情（`describeAt`/`peopleStats`，判据 `--people`）；已做（2026-12-20）：POI 图标层（抄 Maki CC0）+ 路切房治本（抄 Cartographer `clearOf`，放房前裁路廊，`roadCutStats after=0`）；P4 产品接线（暮雨 12-17 明确暂不做）

## 四、下一阶段要守的两条

1. **语义跟世界观，视觉语言借底图**：借必应/OSM 的配色与线宽，但内容层必须是司天的世界观（坊、衙署、渡口、官道），不是"XX 区 / 中央商圈 / 高铁站 / G42"。
2. **验收从"我说像"改成"能算"**：四岔口率、街区四边率、宗地沿街率、主街连续度 —— 四条脚本化，每版对比。

## 五、剩余与迭代计划（2026-12-14 晚定，按价值排）

> 判断依据：**"有点怪"的剩余项里，街区/路网的"形状"占大头**，其余是细节。
> 每波的完成判据都必须能算（接 `scripts/tests/tools/probe_city_proto.mjs`），不许只给截图。

| 波次 | 做什么 | 完成判据（可算） | 状态 |
|---|---|---|---|
| **P0 形状** | **已做（2026-12-15）**：`--grain` 四条硬指标 + 长宽比 + 同心偏置落地；站点去重（上游 `makeSites` 间距检查）；场改（环核收 0.18CITY_R、顺江 55px、慢摆动减半、片区朝向↑、官道走廊引导）+ 街距改 `sepMajor 19 / sepMinor 76 / blk 48` + 默认 `curv 0.35` | 指标前后表 + 同机位 A/B 图；**长宽比中位 1.60 → 2.10（5 seed 2.02~2.30，达标）；四岔口 79.9→78.7%、主街贯通 95.1→92.3%、宗地沿街≤5px 83.6→91.3%、四边率 7.5→8.3%（结构性上限，见交接 6.23）**；城郭 `--sweep` 15 组 / `--eras` 三档仍全过 | **完成** |
| **P1 过渡** | **已做（2026-12-15）**：`buildSuburb`/`drawSuburb` —— 城门外关厢（沿出城路一条路、两侧沿街铺面、后排细碎院落）；残城拆墙缺口溢出街区 + 遗址公园 + 碑（旧城垣）；读数 `probe_city_proto.mjs --suburb` | 墙外 200px 细地块覆盖率 **stone 1.75% / earth 0.62% / ruin 3.64%**（5 seed 1.54~6.05%）；残城缺口内建成率 **63.5%**（5 seed 63.5~80.1%，>0 ✓）；公园/碑每座残城 1 处 | **完成** |
| **P2 时代收尾** | **已做（2026-12-15）**：`open` 开城档（无墙无塔无壕 → 环城林荫道 + 旧城门地名 + 街宽 1.15）；`ERA_WORDS` 词表（衙署/文庙/市集·坊·官道/驿路 ↔ 市政厅/学堂/市场·街·公路/大道）；土城尽端巷（移植上游 `blindAlleys`，157 条） | `--eras` 四档全过：`open` solid 0 / moat 0 / gates 8 / towers 0 / 词表切换 ✓；**土城尽端巷 3.8% > 砖石城 0%** ✓ | **完成** |
| **P3 细节** | **已做（2026-12-16）**：水系形态（江心洲 3 / 汊道 2 / 湿地 9）；标注避让（`layoutLabels` 碰撞+优先级 + 关厢命名/桥名）；路口渠化（主/主干进口展宽 + 尖角导流岛 44）；城郭细项（瓮城 2 座错位外门 / 马面 26/27 凸出 / 水门体量 3 / 桥栏+桥名）；土城木栅桩 699 + 夯土层理 2 | `--p3 --gate` 五项全过：**互压 1→0**；岛全在江面内/汊道两头并回/湿地全在城外；导流岛全贴路口；**瓮城外门错位 3.8/3.9px、马面凸出端在水上 0、水门全跨水**；`--eras` / `--suburb` / `--grain` / `--sweep` 回归全过（§交接 §5 / §6.28） | **完成** |
| **P3 余项（观感补完）** | **已做（2026-12-16）**：时代地名（开城近现代词池 + 同名顺延）；门楼/闸楼/月城门楼（石 8/8 · 水门 3/3 · 月城 2/2；土 3/3；开城 0）；渡口栈桥+航线渡船、码头 T 形栈桥；过水桥 81（支流 60 · 湖泊 20 · 公路跨江 1，9px 同桥去重） | `--p3b --gate` 四项全过：石城前现代用字 / 开城近现代词池且不重名；门楼齐全、开城 0；栈桥头入水/岸端在陆/航线中点在水；过水桥中点全在水面（不符 0）（§交接 §5 / §6.29） | **完成** |
| **P5 观感二轮（先能看）** | **已做（2026-12-16）**：按 1× 全图四处硬伤 ①→②→③④：① 地标真占地（衙署/文庙/市集/鼓楼：院墙/院/殿/泮池/摊棚，`buildLandmarks`/`drawLandmarks`，主街串门串地标）② 密度梯度（`grain` 径向 1.24→0.62、`parcelsOf` dens 面宽、`classifyCells`：沿墙扇区/滨江江段/环湖成片公园 + 64px 粗格园圃 + 墙根绿带 + 环湖绿带）③ 道路层级（`ROAD` 重定 + 暖奶油主干 + 副街不描边）④ 郊野（`FIELD_COLOR` 降饱和 + 田垄/树篱/林带 + `drawRelief` 晕渲叠加 + 关厢 2~3 排背街 + 郊野路接门） | 同 seed 1× A/B（`build/round-1216-look/before-full.png` / `after-full.png`）+ `probe_city_proto.mjs --look --gate` 三读数：公共空间 6.01%→**21.08%**（地标+广场 0→1.53%）· 核心/外缘密度比 1.05→**2.03** · 主干描边对比 1.38→**2.29**；`--eras`/`--suburb`/`--p3`/`--p3b`/`--grain`/`--sweep` 回归全过 | **完成** |
| **P6 观感三轮（层级语义）** | **已做（2026-12-16）**：用户反馈"道路和建筑还是救不了吗？又粗又细，像没有真实语义的梦呓" → 根因是层级语义反了（密族 19px 画 2.6px 白主街、疏族 76px 画 1.15px 细副街、主干另积流线斜穿街坊）· 修：**巷=密族（1.15 不描边，铺在最底）· 主街=疏族（2.8/4.0 带描边）· 主干=主街子集（`pickArterials`，城心优先+墙根端+互隔 55px，≤8 条；过桥对岸同族提级）**；绘制由细到粗；土城尽端巷改抽密族；建筑改**矩形屋顶**（`lotRoofRect` 外接矩形收 gap，露院缝）+ 内院淡绿小院 + **大院街区** `drawEstate`（2~3 进大屋+院+树，5%/12%） | `--look` 三读数 + 新增 **④ 层级语义**（宽与间距同序）：公共空间 21.08% · 密度比 2.03→**2.32** · 主干描边对比 1.38→**2.21** · 主干 w4/间距536 · 主街 w2.8/间距198 · 巷 w1.15/间距49 ✓；`--look`/`--eras`/`--suburb`/`--p3`/`--p3b`/`--sweep` 回归全过（gates 7、earth 街区 375、过水桥 74） | **完成** |
| **P7 观感四轮（街道渲染层）** | **已做（2026-12-17）**：不动路网几何，抄上游 Cartographer/OSM Carto 的街道家具——路缘石/人行道两侧铺装带（`drawCurbs`）· 主干行道树（`buildStreetDetail`，只种主干+避屋顶/地标/水）· 主干路口斑马线（`buildCrosswalks`，非满城）；`--look` 加 ⑤ 街道渲染语义读数 | 同 seed 1× A/B（`build/backup-street-render-20261217/ab-core.png`）+ `--look --gate` ⑤：路缘石覆盖 **100%** · 行道树 **160 棵/14.8 棵每千px** · 斑马线 **494 条贴主路口 ✓**；`--look`/`--grain`/`--eras`/`--suburb`/`--p3`/`--p3b`/`--sweep` 全过，几何值不变（街区 499/400、四边率 9.3%）；坑见 HANDOFF §6.32 | **完成** |
| **P8 骨架治本（矩形街区几何层）** | **已做（2026-12-17）**：暮雨催"别等几百亿 token 再动骨架"→ `rectifyCells` 把 Voronoi 单元换成沿最长边定向的矩形（面积守恒+shrink 留巷缝），**不动路网一行** | A/B `build/backup-street-render-20261217/ab-p8-core.png`；`--grain` **四边率 9.3%→100% / 均边 5.95→4.00**（长宽比 2.02→1.81）；宗地 4660→5039；`--look`/`--eras`/`--suburb`/`--p3`/`--p3b`/`--sweep` 全过；四条试错失败路径见 HANDOFF §6.33 | **完成** |
| **P9 抄源收尾** | **已做（2026-12-17）**：棱堡 `drawBastion`（替方马面，画法层不动 towers）· 四坡顶屋脊 `drawRoofRidges`（只给大院大屋，低倍不成噪声）· 江岸两条等距水位痕（只画陆地侧）；城门外接路 `extendCountryRoads` 已等价实现不照搬 A*；Magna Urbis 分层已读、架构级不搬 | 城门近景 `build/backup-street-render-20261217/p9-gate.png` + 全图 `p9-full.png` 人眼看；`--look`/`--grain`/`--eras`/`--suburb`/`--p3`/`--p3b`/`--sweep` 全过；坑见 HANDOFF §6.34 | **完成** |
| **P10 修“路砍断房子”** | **已做（2026-12-17）**：① `rectifyCells` 面积公式修正（原 = 2× 原胞 → 守恒，长宽比 1.81→2.79）；② `drawBlocksMasked` 街区层（含屋顶）离屏画 → 按路走廊 `destination-out` 擦穿 → 贴回 → 再画路 | `--grain` 四边 100% / 长宽比 2.79 / 均面积 1094；8× 图 `p10b-zoom8.png`（房子在路走廊边整齐切断，无白线穿屋顶）；`--look`/`--eras`/`--suburb`/`--p3`/`--p3b`/`--sweep` 全过；坑见 HANDOFF §6.35 | **完成** |
| **P11 门楼/闸楼细部** | **已做（2026-12-17）**：`pavDetail` 楼层线 + 檐下斗拱小齿（闸楼 / 瓮城门楼 / 城楼各接一处），补 ROUTE“城郭再细” | 9× 近景 `p11-gate.png`；`--p3 --gate` 五项全过 | **完成** |
| **P13 生成器·人口连续生长** | **已做（2026-12-18；当晚修"虫卵式乱长"）**：`CFG.pop` 人口滑块（0.15~1.0，默认 1.0）+ `?pop=`；`birthOf/lotBirth/formBirth`（抄 `history.ts groupForm/schedule`：位置 0.88 + **沿街连片序号 0.09** + 微抖动；`lotBirth` 的 h = 0.85×序号 + 0.15×微哈希，不再 14% 纯哈希撒点；整片形态大院一次建成）；未到入住人口的地块画空园地；状态栏 `人口 X（已建 a/b 户）`；探针 `--grow --gate` 八项判据 | 修正后 `--grow --gate` 六档 59→558→1100→1847→3217→3851 户、平均 ring 0.072→0.572、整片 1→26；八项全过；修正证据 `build/round-1218-fix-wards/fix-pop05.png`（沿街连片），旧证据 `build/round-1218-grow/pop-*.png` | **完成** |
| **P14 生成器·四文化形态** | **已做（2026-12-18）**：`CFG.culture`（eastern 默认/ western / wa / islamic）+ 面板“文化”下拉 + `?culture=`；`CULTURE` 表（场权 wob/turn/ring+reach/river/road · 街距 lane/main/blk · 尽端巷 blind · 面宽 lotW · 内院 court · 大院 estate · 词表 + 命名池/城名池）；**eastern 全 1 倍 = 既有基线**；`--cultures --gate` 七项判据 | 读数：西式 环向 61.6% 最高 / 伊斯兰 尽端巷 35.1% 最多+213 街区 / 和风 均宗地 51px² 最细+81 巷 / 东方 = 基线（499 街区·3851 宗地·几何哈希 `3f8c2170` 同 HEAD）；四文化词表互异（衙署…/市政厅…/御殿…/清真寺…）；截图 `build/round-1218-culture/culture-*.png` | **完成** |
| **P15 文化建筑层·地标形体** | **已做（2026-12-18）**：`landmarkPlan(kind,w,d)` → `item.plan`（op：rect/roof/tree/plaza/ellipse/poly/dome/spire/torii），`drawLandmarks → runLandmarkPlan`；东方=既有院落逐 op 等价，西式=市政厅/教堂/钟楼三处尖顶+十字、喷泉广场；和风=鸟居+三重塔寺社、石垣天守三层层檐、御殿池庭；伊斯兰=清真寺 3 圆顶+净池、经学院四面伊万+圆顶、巴扎棚廊、宣礼塔叠层+圆顶；`--cultures` 加“地标形体”判据 | `forms` 判据全过（四套 op 签名互异 + 各文化定向断言）；东方重构后画布与 P14 逐像素一致（全文 diff 仅状态栏计时）；截图 `build/round-1218-forms/{p15-eastern,zoom-western,zoom-wa,zoom-islamic,full-*}.png`；全闸门回归过 | **完成** |
| **P16 街坊级结构** | **已做（2026-12-18；当晚修"虫卵"病）**：`assignDistricts` 在 `classifyCells` 后给建成街区后贴 `cell.dist`（不改几何/cover/宗地）；东方 **7 大坊区属 + 坊名标注**（坊墙绘制**撤销**：逐街区套框=虫卵、锚点比边=断渣、Voronoi 直线=斜切房子）、和风 `buke`/`machi`/`teramachi`（武家屋敷/町家/寺町殿堂）、伊斯兰 `souq`（清真寺 111px 内有顶铺位）/`hara`、西式 `town` 不改；整片形态按 `formBirth` 逐片入住；`--cultures` 加“街坊级结构”判据 | `wards` 判据全过：东方 7 大坊、346 建成街区全部归属（规划门数 28，不绘制；**判据限坊数 5~20，防每街区一坊复发**）· 和风 buke109(ring0.25/73 大院)/machi280/teramachi14(41 殿) · 伊斯兰 souq11(67 铺/≤111px)/hara120 · 西式全 town；最终干净图 `build/round-1218-fix5/{zoom,full}.png`（旧病图 `build/round-1218-wards/eastern-zoom.png`） | **完成** |
| **P4 接线** | 生成器进产品：把 `cellSites`/`rectifyCells`/`parcelsOf`/`buildCountry`/`buildWall` 迁进 `src/renderer/src/utils/cityPlan.js`，**px→米**（产品 CELL=16m、STEP=5m），出 UI 底稿 | 单测 `test_city_plan.js` 绿；产品出图与原型同 seed 同构 | 高：跨原型与产品；观感 P5~P10 已完成，**可提上**（用户暂不要） |

**P0 改后遗留（记进交接 §6.23）**：街区四边率由生成方式决定（Voronoi 单元均边 ≈6），调场/街距/merge 治不了；
要"方正街区"需换几何（街区 = 路网面，或对齐站点行）——列为 P2 之后的独立几何层议题，不阻塞 P2。

**P1 遗留/边界**：残城陆门有时为 0（seed 33）→ 关厢只看其他门/溢出街区；关厢命名（东关/西关）**已在 P3 做**（有瓮城的门不长关厢 → 默认 7→5 簇）。
**P2 遗留/边界**：`NAME_A/NAME_B` 用字仍前现代；open 只换 POI/坊街/路名三级词表。
**P3 遗留/边界**：瓮城只砖石城（土城/残城不修；斜穿 >38° 的门不修）；桥名/关厢名走 `nameAt` 不按江名/门名派生；
汊道只落在默认 seed 城西乡村段（城市段 `urbanAt>0.17` 放弃；其它 seed 可能 1 条或 0 条，闸门只要 ≥1）。下一步 P4 接线（观感稳定后）。

**不做 / 冻结**
- 原型**不立像素基线**（一天变几次等于没有），验收 = 探针读数 + 同机位 A/B 图。
- 不引渲染库、不用 `Math.random()`、不加"任务卡"式流程（原型是一张图，不是看板）。

## 六、导出（2026-12-21 落地；路线 A 终点环节）

原型面板“导出”行四键（`prototype/map-bing-style.html`；详见 HANDOFF §6.49）：
- **PNG** `exportPNGDataURL(2)`：BAKE 2× + `drawLabels` → 3200×2200。
- **SVG** `exportSVGString()`：`makeSvgCtx` 录 Canvas2D 调用、与 `bakeStatic` 同序重放（同源函数）→ 真矢量（`path/rect/text`，clip→`clipPath`，晕渲→内嵌 `<image>`）。
- **JSON** `exportJSONText()` / `applyExportJSON()`：种子参数（含完整形态档）导出+载入回灌。
- 验证：`build/verify_export.py`（CDP）+ `build/round-1221-export/`（SVG 渲染图 / PNG / JSON）；六项回归闸门全过。

## 七、产品接线（2026-12-21 开题，暮雨拍板）

> 拍板原文：“显然要‘点进城市能看到可交互的画布’，生成器只能跑出大体的毛胚，编辑器是用户重点要用的（同类产品中，用户往往花十几个小时以上去画地图，需要极强的编辑体验和数据保障）”。
> 路径选择：“先定数据模型 + 产品接线出静态底稿”。

- **数据模型**：`docs/plan/CITY_DOC_SCHEMA_20261221.md`；代码 `utils/cityDoc.js`（schema/normalize/validate/generateCityDoc）+ `utils/cityDocRender.js`（Canvas2D 渲染）。
- **已接**：cityPlan（街道场+街区）→ `generateCityDoc` → JSON（`scripts/gen-city-doc.mjs`）+ 预览（`build/round-1222-citydoc/`）。单测 `test_city_doc.js` 10/10、`test_city_doc_render.js` 4/4。
- **仍没迁**：原型的完整生成链（宗地/城郭/地标/郊野/标注/水系）——当前产品生成器只到街道+街区；cityDoc 的预留层等它来填。
- **编辑器前置问题（2026-12-22 已拍板：整份替换）**：重生成 = 整份覆盖 cityDoc + 破坏性确认 + 整文件备份；schema 不加 rev/覆盖标记。理由与升级条件见 `CITY_DOC_SCHEMA_20261221.md` §6。

### 12-22 修正：城市 = 区域地图的生成器底稿，不插新视图层

> 暮雨连问“风险如此大 / 城市地图会不会就是当时想要的区域地图 / 画的房子在行星上有没有对应位置”，查代码后推翻了下面几条早期设想。**以此段为准。**

- **城市层不新增 viewLevel**：现有七层链 `world/domain/system/system_detail/planet/area/interior` 里，`city`/`town`/`village` 是 **node.layer**，不是视图级；城市节点下钻进的就是 `area` 层（`currentArea` 注释原文“城市/地点节点”）。新插第八层 = 动 App.vue 视图链 + 面包屑 + 返回栈，无谓风险。
- **城市 = AreaMap 的生成器底稿**：cityDoc 的 `blocks[].poly` ↔ `areaZones[].points`、`roads[].pts` ↔ `areaRoutes[].points`、`landmarks[]` ↔ `areaMarkers[]`、`labels[]` ↔ `areaTextLabels[]` —— 结构同构，都是世界坐标下的多边形/折线/点/文字。正确接法：生成结果转成 AreaMap 现有容器，复用其 undo/自动存/整文件备份与编辑工具。
- **跨层坐标早已统一，不需自建变换**：节点 `coordinate` 是**全局米制坐标**，行星/区域/城市共用同一坐标空间。Proof `scripts/tests/unit/test_city_anchor_proof.js` 6/6（往返稳定/缩放无关/锚点必填）。同层缩放靠 `viewTransform` 单一来源；跨层是**点击下钻跳转**（不是连续缩放）。
- **行星不显示单栋房（尺度决定，非缺陷）**：`currentPlanetPlaces` 硬过滤 `parentId===planet.id && layer∈[city,town,village,location]`；building 不是行星直接子节点，行星地图本就不画它。“每栋房在行星上有对应位置”在画面上不成立，是产品尺度设计，不是 bug。
- **作废的早期设想**（保留痕迹，勿照做）：① 插 `viewLevel='city'` + 新 CityMap.vue；② `cities[cityId]` 顶层容器 + `cityVariantSet` 落盘（模块已写但无消费者，暂缓接入）；③ 跨层坐标变换层 + 行星“聚合渲染”通道（building 不下传，伪需求）。形态档/时代切片/视图模式的多形态诉求仍有效，但落点改为**生成参数**（生成时选 form/era），不再落盘成 variant 容器。
- **接法（待施工）**：城市节点进 AreaMap → “生成底稿”按钮 → `generateCityDoc` 结果转成 `areaZones/areaRoutes/areaMarkers/areaTextLabels` 写进现有容器 → 用户用现有工具改。房子若需独立存在，建为 building 子节点（存 coordinate，区域可见、行星按尺度不显示）。
- **转换层已落地（12-22）**：`utils/cityDocToArea.js`（纯函数：`cityPointToArea` 锚点+y翻转 / `cityDocToArea` 四层形状转换 / `isCityDocLayer` 前缀识别）+ 单测 `test_city_doc_to_area.js` 10/10。产出 id 统一 `citydoc-` 前缀，与用户手画 `zone_<ts>` 隔离；重生成时调用方按前缀整批替换（符合整份替换）。**尚未接 UI / store**（不写盘、不进 undo）。
- **地形裁切层已落地（12-22）**：`utils/planetTerrainCrop.js`（纯函数：`cropPlanetTerrain` 按世界坐标视口裁切 heightmap 单元 / `cropCellColor` 编码→BIOME_COLORS 同源配色）+ 单测 `test_planet_terrain_crop.js` 10/10。只取视口内网格点（世界坐标与节点 coordinate 同系 → 对齐不飘）、不重采样（放大不伪造精度）、非法 biome 编码兜底（测试抓到负数/越界两处真 bug 已修）。群系配色唯一实现在 `biomeColors.js`，未复制第二份。
- **AreaMap 已接地形底图（12-22）**：`AreaMap.vue` 四处小改（import `cropPlanetTerrain` / `terrainHeightmap` computed 读 `store.mapData[areaNode.parentId].heightmap` / `drawTerrainBase` 画在参考图之下 zone 之上 / 渲染循环调用）。**只读展示，不写盘、不进 undo**。真机验证 `drill_area_terrain_base.py`（副本项目 `roundtrip.sitian`，乐园星→丰竹镇）：`hasHm:true hmCount:26910`、视口内裁切 2331 格、focus 丰竹镇后地形铺满（绿色草原+蓝色湖泊，位置对齐）、放大后连续不飘；截图 `build/verify-area-terrain-1222/area-terrain-zoom{1,2}.png` 人眼确认。
  - 🔴 **坑**：renderer 在 onRender 前已 `ctx.translate(w/2+vt.x)+ctx.scale(vt.scale)`（useCanvasRenderer 226-228），onRender 内**直接用世界坐标**画；我第一版又手动变换 → 地形画到画布外（截图空白），已修。
  - 🔴 **坑**：组件 setupState 的 ref 已 unwrap，真机回读别写 `.value`（否则假 FAIL）。
  - **构建环境**：主仓 `npm run build` 报 html-inline-proxy 错（index.html 哈希与 HEAD 一致、非代码问题）；同 4 个改动文件在临时 worktree 构建成功（15.03s），证明代码可编译。真机走 dev server 验证通过。主仓 build 失败属本机 shim/环境状态，待发版点处理。

### 12-22 再修正：城市只是区域底稿的“一种预设”，不是通用底稿

> 暮雨反问“只画零星几栋房、大部分是自然地貌呢？”——查代码证实上一段“城市=区域底稿”太绝对，收回通用化表述。

- **AreaMap 没有地形数据**：`mapData/heightmap/biome` 在 AreaMap.vue 零命中；自然地貌（高度图/群系/河流）全在行星层 `mapData[planet.id]`。区域层只有 zone/route/marker（**抽象标注**，无地貌语义）+ building 子节点（屏幕像素夹逼的符号，非米制精确）。
- **cityDoc 只适合密集城市**：生成的是街道场 + 127 个 Voronoi 街区；往“自然地貌 + 零星房子”上盖这套 = 错误形态。
- **拍板（12-22）**：区域底稿是**多预设并存**——① 城市预设（cityDoc，密集街道+街区）② 野外自然预设（待建，地形/水系/植被）③ 空白手画（现有 zone/route/marker 工具）。用户进区域时选其一，互不冒充。城市生成器不假装能画自然地貌。
- **野外自然预设的地形来源（2026-12-22 暮雨拍板：裁切行星 + 独立叠加）**：区域层默认**裁切行星 `mapData`** 出自然地貌底子（位置与行星天然对齐、不飘）；城市底稿 / 区域细化作为**独立来源叠加**，不写回行星地形、不冒充全球精度。同竞品主流（见下方竞品依据）。不再走“区域新建独立地形容器”那条路。

**竞品依据（2026-12-22 查证，供拍板参考）**：
- **Azgaar / Wonderdraft / Inkarnate**：单张地图 + 多图层叠（Wonderdraft“洋葱式”= 地形/水文底 + 道路聚落 + 迷雾 + 笔记）；城市地图是**同一种编辑器的预设**，不是另一套系统。支持“城市=一种预设”的方向。
- **Dreamulator**（`docs/design/pipelines/map/map-system.md` + `frontend-entry.md`）：最贴本卡点——① 区域网页**从同一份全球高程图按像素中心投影裁切**（位置天然对齐）；② 区域没有可复用成果时**回退到全球高程预览**；③ 但**区域细化成果作为独立来源列出，不混入全球档位**（独立画布链，不写回全球）；④ 验收“切换档位不改变相机与选区”。
- **结论倾向**：竞品是“两者都要”——区域默认从全球数据裁切（保证不飘），区域细化/城市底稿作为**独立来源**叠加（不冒充全球精度、不写回）。映射到司天：区域层默认裁切行星 `mapData`（对齐），城市底稿/野外细化作为独立标注层叠加。Gleba/World Creator 则把 LOD 藏在渲染管线里不告诉用户来源——司天不该学这点（用户要能看出数据来自哪）。

### 城市预设已接 AreaMap（2026-12-22 晚）

- **入口**：AreaMap header-actions“城市底稿”按钮（`data-testid="area-city-base"`，非编辑模式，只读灰禁）。
- **链路**：`generateCityDoc({ seed: area.id, extent: 300 })` → `cityDocToArea(doc, { anchor: area.coordinate })` → `store.replaceAreaCityBase(areaId, out)`（`areaEditing.js` 新写口，**一条 undo**）。
- **写入契约**：只替换 `citydoc-` 前缀对象（`isCityDocLayer`），用户手画 zone/route/marker/text 保留；重生成先 `confirm` 列明将替换多少块。走 `execute()`（自带写闸门），不登记 `MEMORY_WRITE_CALLSITES`。
- **验证**：`scripts/tests/drill_area_city_base.py`（副本 roundtrip → 乐园星 → 丰竹镇）：点按钮 0→118 街区/20 道路、undo→0、redo→118、重生成 118→118（不叠加）；截图 `build/verify-area-citybase-1222/citybase-after.png` 人眼确认（橙色道路+浅色街区叠在地形底图上）。`test_undefined_identifiers` 9/9。
- **未做**：野外自然预设细化（只裁切地形，无植被/水系细化）；房子建 building 子节点（可选，现有 `citydoc-` 街区已能展示）。

### 城市底稿参数化（2026-12-23）

- **问题**：12-22 版“城市底稿”按钮把 `extent: 300` / `seed: area.id` 写死在回调里 —— 用户不能换规模、不能换布局。
- **做法**：“城市底稿”按钮改为只开浮层面板（`data-testid="area-citybase-panel"`，Teleport 到 body + 固定定位 + z-index 80，与 ScenarioMap 生成类浮层同口径），三参数：
  - 城市半径（`extent`，滑杆 150–600 步 50，默认 300；读数同时显示直径）
  - 街巷间距（`roadSep`，滑杆 30–100 步 5，默认 60；越小越密）
  - 种子（文本框，默认 = 区域 id，带“换一个”随机 6 位数字；面板标“同种子 + 同参数 = 同一座城”）
  - 点“生成”才写入：`generateCityDoc({seed, extent, roadSep})` → `cityDocToArea` → `store.replaceAreaCityBase`（一条 undo，仍 `confirm` 列明替换 N 块、保留手画对象）；生成后面板自动收起。
- **参数不写盘**：只在 AreaMap 组件会话内按区域记（切区域不串、重开项目回默认）——不扩 `.sitian` schema（延续 12-22“整份替换、不加覆盖标记”拍板）。
- **验证**：`drill_area_city_base.py`（更新）：面板默认 300 / 60 / 区域 id → 生成 118 街区 20 道路 → undo 0 / redo 118 → 换种子生成 143/24（布局签名变）→ 半径 500 生成 341/42 → 同参数再生成 341/42 且布局签名逐字节相同（可复现）；“生成”按钮 `elementFromPoint` 命中；截图 `build/verify-area-citybase-1223/`（面板 / 默认 / 换种子 / 半径 500）。源码守卫 `test_area_city_base_panel.js` 7/7（面板与控件 / 按钮改绑 openCityBasePanel / 无写死 extent:300 / 按钮有文字 / 零工程术语 / 负向探针）。

### 区域地形底图格栅修复（2026-12-23）

- **现象**（暮雨看截图指出）：区域地形底图整片是 14.4 单位的细网格 —— “为什么如此多的网格？格栅可是万恶之源”。
- **根因**：`AreaMap.drawTerrainBase` 逐格 `fillRect(c.x, c.y, c.size + 1, c.size + 1)` 且 `globalAlpha = 0.85` —— 接缝重叠 1 个世界单位、alpha 叠两遍 → 每格边缘亮一条线。像素实测：纯绿区 `(162,194,84)` 基色上每 7.7px 一条 `(171,205,88)` 亮线（= spacing 14.4 × 视口缩放 0.53，重叠 1 单位）。同 CITY 原型 HANDOFF §6.30 的坑（半透明 fillRect 不许 step+1 重叠）。
- **修法**：裁切单元 → 1 格 1 像素离屏小图（cols×rows，按裁剪 key + heightmap 引用缓存）→ `drawImage` 一次放大（`imageSmoothingEnabled = true`，双线性平滑）；0.85 alpha 只对整层施一次，不再叠；假 ctx 退回逐格不重叠。
- **验证**：`drill_area_city_base.py` 重跑 PASS；修复后纯绿区像素全为 `(155,186,82)`（无周期亮线），截图 328KB → 180KB；新增 `test_area_terrain_draw.js` 4/4（禁 c.size+1 重叠 + 必须走离屏小图 drawImage + 负向探针）。

### 区域多形态：3D 地表（2026-12-23）

- **暮雨定调**：区域地图可有多种形态，**3D 只是其中一种，已有的 2D 城市图不能丢**；并抓到 3D 地表竞品 Terrace Lab（`XiaoQiGe7/godot-lowpoly-terrain`，MIT，Copyright 2026 BugMaker）。
- **复制与版权**：整仓复制 `vendor/lowpoly-terrain/`（67 文件 / 1.5MB，MIT 全文保留，源证 `build/lowpoly-probe/`）；登记 `refs/SOURCES.md` #14、`THIRD_PARTY_NOTICES.md` §11。上游 GDScript 不可直跑，逐函数移植为纯 JS，每个文件头保留 MIT 署名与上游出处：
  - `src/renderer/src/utils/landscape/terrainGrid.js`（区域裁切 / 三角网格 / 法线 / 顶点色，颜色唯一口 `biomeColors.js`）
  - `src/renderer/src/utils/landscape/floraSites.js`（群系→树种、最小间距、坡度/水面筛选、48m 分块）
  - `src/renderer/src/utils/landscape/hydrology.js`（热力侵蚀 + Priority-Flood 最小堆 + D8 汇流 + 河道下切）
- **接线**：`AreaMap.vue` header 增形态切换（`area-form-2d` / `area-form-3d`，默认 2D，`areaForm` 只在会话内，不写盘、不碰 zone/route/undo）；3D 形态覆盖 `AreaLandscape3D.vue`（three 动态 import + OrbitControls + 地形网格 + 水面 + 林地 InstancedMesh 分块 LOD，关闭即销毁）。输入只吃司天 `heightmap.{h,biome,grid}`。
- **验证**：`test_landscape_core.js` 7/7、`test_area_landscape_form.js` 6/6、`test_system3d_scene.js` 28/28（新组件进 three 白名单）、toolbar 4/4、undef 9/9、quote 4/4；`drill_area_landscape_3d.py` 全 PASS：丰竹镇 2D 城市底稿 118 街区/20 道路 → 切 3D → 回 2D 布局签名逐字节不变；风云线（真实陆地）3D 长出 **157 株林地**，林地滑块 0/200 可控，工具栏未被顶栏遮挡；截图 `build/verify-area-landscape-1223/`。
- **已知差距（不冒充完成）**：① 3D 网格直接读行星 14.4 单位/格高度场且未细分，陆地只占 17.5%，观感仍偏平（见 `landscape-3d-forest.png`）；② 尚未移植 Terrace Lab 的树形几何/灌木/木桥营地/地形笔刷；③ 区域高分辨率地形细化即文档中的“野外自然预设细化”，是达到该类景观观感的前置条件。

### 区域局部细化 + 海陆口径修正（2026-12-23 下午）

- **定位**：司天已有完整行星地形生成链与唯一重采样口 `utils/heightmapResample.js:resampleHeightmap`（双三次 h / 最近邻 biome），**不另造地形生成器**；区域细化 = 行星裁切块 → 局部重采样 + Terrace Lab 式域扭曲/ridged 山脊细节。
- **实现**：`utils/landscape/refineRegion.js`（factor 1–4，默认 3，细节幅度 3.5 高度点，只在陆地叠加、不破海岸线、不写回行星）；`AreaLandscape3D.vue` 工具栏增“细节”滑杆与来源读数（`N 株林地 · 细节 ×3 · 100×100（来自行星裁切）`）。树最小间距改为世界单位恒定 8.9，细化后不爆量。
- **🔴 海陆口径修正（真机图暴露）**：司天真实底图里 **h≤20 但 biome=5 的格是低地陆地**，海由 `biome=0`（ocean）判定（与 2D `cropPlanetTerrain` 同源）。初版误用 `h<=SEA_LEVEL` 判海 + 铺满 y=0 海平面，导致与 h=20 陆地共面 z-fighting 成满屏黄蓝条纹，并把大片低地排除出林地。改为 `buildWater` 只给 `biome===0` 的格铺海面片，`floraSites` 去掉 `h<=seaLevel+0.4` 的错误过滤；`computeHydrology` 的 surface/elevation 是原始刻度，铺河湖面时统一减 `region.seaLevel`。
- **验证**：`test_landscape_refine.js` 5/5、`test_landscape_core.js` 8/8（新增 F2b 低地陆地长树、F2 海格 h=20 不长树）、`test_area_landscape_form.js` 7/7（新增 3b 海陆口径守卫）；`drill_area_landscape_3d.py` 全 PASS：风云线 1×=603 株 / 3×=1643 株 / 4×=1943 株（34×34 → 100×100 → 133×133），同机位 A/B 截图 `build/verify-area-landscape-1223/landscape-3d-detail{1,4}.png` 人眼确认条纹消失、山脊与林地层次可读。

### 树形几何移植（2026-12-24）

- **问题**：3D 林地还是 `CylinderGeometry + ConeGeometry` 的单一锥体，与 Terrace Lab 的树种层次差得远。
- **移植**：`utils/landscape/treeForms.js`（MIT 署名 + 上游出处）逐函数翻 `TreeForms.gd` 10 树种（oak/broadleaf/pine/birch/willow/maple/gold/dead/elder/young，LOD 0/1/2，oak 8303/1030/149 tris）+ `LandscapePlants.gd` 5 种（palm/cactus/acacia/cherry/jungle）+ `MeshBatch.gd` 的 tri/quad/tube/clump；确定性 mulberry32 + state 快照（对齐 Godot `rng.state`）。
- **接线**：`AreaLandscape3D.vue` 的 `buildForest` 按 `resolveTreeKind` 分物种 → 每 chunk 每物种 2 个 `InstancedMesh`（近景 LOD1 / 远景 LOD2），几何缓存跨 chunk 复用、`disposeAll` 统一释放；河湖水面格过滤（hydrology `surface>elevation` 的格不长树）；`VERTICAL_SCALE = 1.8` 垂直夸张（真实区域高差仅 ~10 单位 / 480 宽）+ 水面同步缩放；`buildTerrainGeometry` 加 `opts.shade` 坡向明暗（光向抄 2D `drawRelief` 左上）；`floraSites` 加林斑掩膜 `patchNoise2`（抄 cluster/patch_size）→ 成片林与林间空地。
- **验证**：`test_landscape_trees.js` 6/6（15 物种自洽/确定性/LOD 递减/尺度形态/别名/MIT 署名）、`test_landscape_core.js` 9/9（新增 G4 坡向明暗）、`refine` 5/5、`form` 7/7、`system3d` 28/28、undef 9/9、quote 4/4；`drill_area_landscape_3d.py` 全 PASS：风云线 3× 1460 株 / 4× 1713 株，截图 `build/verify-area-landscape-1223/landscape-3d-forest.png` 人眼确认树冠层次、成片林、山脊明暗、水边无树。

### 地被植物移植（2026-12-24 续）

- **移植**：`utils/landscape/groundCover.js`（MIT 署名 + 上游出处）逐函数翻 `GroundCover.gd` 9 种地被（bush 4 / grass 5 / tall 6 / gold 7 / white 8 / fungi 9 / litter 10 / reeds 11 / pads 12，保留原始数值 ID 参与种子）+ `BIOME_GROUNDCOVER` 群系组合表（覆盖全部 BIOME_KEYS）。
- **接线**：`AreaLandscape3D.vue` 新增 `buildGroundCover()`——陆地非水面格按群系撒 0/1 簇（概率随林地滑块缩放），每 48 单位 chunk 按种实例化，**只在近景显示**（`DETAIL_RANGE` 调到 620 覆盖默认视角，远退 LOD2）；`groundGeoCache`/`groundGroup` 在 `disposeAll` 统一释放；stat 增 “N 簇地被”。
- **验证**：`test_landscape_groundcover.js` 5/5（9 种自洽/名字与数值 ID 等价/确定性/尺度量级/群系表全覆盖/MIT 署名）；`drill_area_landscape_3d.py` 全 PASS：风云线 3× = 1460 株 + 3745 簇地被、4× = 1713 株 + 6657 簇；截图 `landscape-3d-detail4.png` 人眼确认近景 LOD1 树形与地被层。

### 花草 4 种 + 地形笔刷（2026-12-24 再续，照 Terrace Lab 搬全）

- **花草**：`treeForms.js` 的 `buildExtra` 补 `LandscapePlants.gd` 的 fern / blossoms / dry_grass / agave（含 `_blade`/`_shoot`），`EXTRA_KINDS` 扩到 9 个；`groundCover.js` 把这 4 个名字按群系组合表统一调度（湿地 fern、草原 dry_grass、热带 blossoms、荒漠 agave），对外仍是 `buildGroundCoverGeometry(kind)` 一个入口。
- **地形笔刷**：`utils/landscape/terrainBrush.js`（MIT 署名 + 上游出处）逐函数翻 `LandscapeMapEditor.gd`：`beginStroke/paintStroke/endStroke`（抬升/降低/平滑（3×3 邻域快照）/压平到落笔点高度；`1-smoothstep` 权重、`Math.fround` 存储精度比较、clamp）、`pushHistory/undo/redo`（上限 64、截断 redo 分支）。只改会话内 `region.h`（= 下切后的工作高度），不写回行星、不写盘；`buildTerrain` 里 `region = { ...region, h: hydro.elevation }` 并把笔刷历史重置。
- **接线**：`AreaLandscape3D.vue` 增“地形笔刷”开关 + 子工具条（4 工具、半径 12–80、强度 4–40、撤销/重做、提示“左键涂抹 · 右键旋转 · 中键缩放”）；canvas 上 pointer 事件 + `THREE.Raycaster` 拾取地形 → 改高度 → 只重建地形几何；松手 `endStroke → pushHistory → rebuildAfterBrush`（水/树/地被跟随新地形）；笔刷开启时 OrbitControls 左键置空（右键旋转）。
- **验证**：`test_landscape_brush.js` 6/6、`test_landscape_groundcover.js` 5/5（13 种）、`test_landscape_trees.js` 6/6（19 物种）；`drill_area_landscape_3d.py` 全 PASS（新 G1–G4：开笔刷工具条齐、左键拖一笔后撤销可点、undo/redo 状态正确），截图 `build/verify-area-landscape-1223/landscape-brush-after.png`。

### P4 迁产品·第一段：街区矩形化 + 宗地（2026-12-25）

- **背景**：12-24 收尾日志未做表第一项 = 原型完整生成链（宗地/城郭/地标/郊野/标注/水系）迁进产品；产品 `generateCityDoc` 只到街道场 + Voronoi 街区。本段先迁链条最下游两层：**街区几何（rectifyCells）+ 宗地（parcelsOf）**，按 12-21 schema 的预留层 `layers.parcels` 填，接口不变。
- **新增 `src/renderer/src/utils/cityParcels.js`**（纯函数、无 DOM / store / IPC；移植自同仓原型 `prototype/map-bing-style.html`）：
  - `rectifyBlockPoly(poly, {shrink=0.94, bounds})`（原型 `rectifyCells`）：最长边定向 → 4 点直角矩形，面积守恒 ×0.94；**产品特有**：超出 frame 等比收进框内（仍矩形，收过头退回原多边形）。
  - `parcelsOf(poly, cx, cy, seed, dens, lotW)`（原型 `parcelsOf`）：内缩 2.4 → 每条临街边切进深条带 → 垂直切面宽 5.5~9m（城心收窄 0.72× / 墙根放宽 1.32×）→ 内院二分（`court`）；含 `insetConvex` / `bands` / `splitByLine` / `longestEdge`。
  - `lotRoofRect(lot, gap)`（原型 `lotRoofRect`）：宗地最小外接矩形四边收 gap（屋顶）。
  - `blockDens(cx, cy, extent)`（原型 `1 - ring/0.95`，ring 按产品圆形 extent 归一）；`parcelSeedOf(cx, cy)`（原型 `(wi%997)+1` 同式）；`ihash` 同式（SEED 换 `seedHashOf(seed)`）。
- **接线 `cityDoc.js`**：`generateCityDoc` 街区改矩形（center/area 按矩形实算）；每块按 `blockDens` 切宗地 → `layers.parcels[] = { id:'p-<块序>-<序>', blockId, poly, court? }`；`meta.rectified = true`。schema / version / 已有字段零改动。
- **渲染 `cityDocRender.js`**：街区之上画宗地屋顶（`lotRoofRect` + `roof` 三档灰 / `court` 淡绿，仅 `widths!==false && view.k>=0.12` 时画；极小缩放不糊成灰块）。
- **口径差（不是漏迁）**：① 原型 `formNow().lotW` / `CUL.court` 是形态档倍率 → 产品暂无形态档，取默认（正交里坊）基线 `lotW=1` / `court=0.42`；② 原型 `SEED` 数值 → 产品字符串种子先 `seedHashOf`；③ 原型椭圆城形 `CITY/CITY_R` → 产品圆形 extent。
- **验证**：`test_city_parcels.js` **9/9**（矩形化直角/面积守恒/确定性/收边/退化；宗地含于所属街区/面积>10/id 唯一/含内院；同 seed 逐字节一致；城心均宗地 < 外缘；lotW 收窄与 dens 提高都更密；屋顶矩形含于宗地）；`test_city_doc` 10/10、`test_city_doc_render` 4/4、`test_city_doc_to_area` 10/10、`test_city_variant_set` 15/15、`test_city_plan` 20/20、`test_area_city_base_panel` 7/7、`test_area_terrain_draw` 4/4、`test_undefined_identifiers` 9/9。真机 `drill_area_city_base.py` **PASS**：默认 118 街区 / 20 道路（与改前同数）、undo→0 / redo→118、换种子布局签名变、半径 500 更多、同参数签名逐字节一致；截图 `build/verify-area-citybase-1223/citybase-a-default.png`（2D 街区已是矩形块）。底稿预览 `node scripts/gen-city-doc.mjs --out build/round-1225-city-parcels` → `preview.png` 人眼确认屋顶颗粒（对照 `build/round-1222-citydoc/preview.png` 的 Voronoi 大块）。
- **读数**（seed=aurelia, extent=300）：街区 127（全矩形）/ 宗地 2200 / 内院 88；城心均宗地 74.5m² vs 外缘 115.1m²；生成 44ms；JSON 562KB。
- **路廊裁屋顶（12-25 续；原型 `buildRoadCorridor` + `clipRoofOfRoads` 迁入 `cityParcels.js`）**：`buildRoofCorridor`（路段 + 半宽 `(宽+1)/2` + 24m 网格；lane 只裁不剔，main 级可整栋剔）+ `clipRoofOfRoads`（`clipHalf` 反复裁，退到路半宽+0.5）；`cityDocRender` 按 `doc.layers.roads` 引用 WeakMap 缓存路廊（2ms），2135 屋顶裁剪 46ms。**产品修一处**：原型判定 `clipped.length !== out.length` 对矩形裁一侧（仍 4 点）恒不生效 → 改比坐标；读数 before 185 → **after 0**，保留 2082/2135（97.5%，丢 53）；`preview.png` 已重拍，主街成连续净空走廊。单测 `test_city_parcels` **11/11**。
- **未做（不冒充）**：宗地**不进 AreaMap 容器**（zones 会灌进 ~2~3 千个可编辑对象；进容器方式待拍板：底稿底图层 / building 子节点）；原型 estate（大院街区跳过宗地）与 `clipRoofOfRoads`（路廊裁屋顶）未迁；城郭 / 地标 / 郊野 / 标注 / 水系 / 形态档仍未迁。

### 性能根治 + 地点层（2026-12-25 续，问卷 S2 追问卷批复后）

- **性能根治（暮雨：“不点编辑的时候很多东西都不加载；底图常态锁死；别一秒加载几千次”）**：
  - `planetTerrainCrop.js` 加 `buildTerrainCellIndex` / `cropPlanetTerrainIndexed`：规律网格按 `(x-origin)/spacing` O(1) 反算行列，非规律点集退回一次性空间哈希；WeakMap 按 `grid/biome` 引用自动重建。512²（262144 点）视口 4800 格裁切 **1.40ms → 0.18ms（≈8×）**，与旧全表扫描逐字段一致（15 组视口 + 大网格对拍）。
  - `AreaMap.drawTerrainBase` 视口键缓存瓦片（LRU 6 张）：同机位重绘零裁切、零离屏重建，只一次 drawImage；`test_planet_terrain_crop` 12/12、`test_area_terrain_draw` 4/4、真机 `drill_area_terrain_base.py` PASS。
  - 浏览/编辑分流（前段已落地）：底稿生成时烘 1200² 离屏位图、cityDoc 数组出栈；浏览态一次 drawImage + 顶点圆点仅在编辑态画；底稿位图指纹失效不逐帧算。
- **问卷 `1225-sitian-city-port-s2` 批复**：T1=D（POI 数百 + 地名文字上百 + 地标建筑 ≤50，且 **POI 必须可检索可快速跳转**）；T2=C（CSV 给人改 + JSON 做全，用户自己有一批 Obsidian/小说地点提取器的地点待导入，大概率由 AI 整理成 JSON）。
- **地点层生成 `cityPlaces.js`**（纯函数，自有确定性词表，不读私有格式）：
  - `layers.landmarks` 40 个重点地标（衙署/文庙/鼓楼/东西市/城隍庙/四门…，`icon` 全部命中 `canvasIcon.js`）；`layers.pois` 120–480 个（300m 城 305 个）；`layers.labels` 城名 + 坊名 + 街名 + 地标名 + POI 抽样（300m 城 137 条，避让排布）。名字非空且唯一，同 seed 逐字节一致。
  - `cityDoc.js` 加 `pois` 层（schema/version 不变）；`cityDocToArea.js` 把 `landmarks + pois` → `citydoc-` markers、`labels` → `citydoc-` texts，全部可单独增删改/整表导出再导入。
- **地点表批量导入导出 `areaPointsIo.js` + `AreaMap` 面板**：导出完整 JSON（`sitian.areaPoints v1.0.0`）与 UTF-8 BOM / CRLF CSV（Excel/WPS 可改）；导入自动识别 JSON/CSV，宽松收顶层数组 / `{points:[{kind}]}`，校验坐标有限+名字非空+上限 5000 → 预览确认 → `store.appendAreaPoints` 一条 undo 追加（不覆盖手画对象）。坏输入全有或全无。
- **地点检索与快速跳转**：区域浏览态输入检索（标记名/地名/节点名），结果按精确匹配 + 类型排序，点击即 `renderer.focusOn` + 屏幕恒定光圈高亮 + 选中属性条；回车跳第一条。
- **POI 观感 LOD**：数百个 POI 若全画黑底圆标会糊成一片 → 浏览态 `sc<0.55` 地标也是小点；`sc<1.6` POI 淡色小点、地标小图标；`sc≥1.6` POI 图标、`sc≥2.0/2.2` 才画 POI 文字；编辑态全量显示手柄。数据始终全量在容器，检索/跳转/导出不受影响。
- **验证**：`test_city_places` 5/5、`test_area_points_io` 5/5、`test_planet_terrain_crop` 12/12、`test_city_doc` 10/10、`test_city_doc_to_area` 10/10 等 13 项相关单测全绿；真机 `drill_area_city_base.py` PASS（默认 118 街区 / 20 道路 / 323 地点 / 137 地名；undo/redo、换种子、半径 500、同参数签名逐字节一致；新增检索跳转 F 与导入导出 G 断言）。
### 城市底稿静态层 + 浏览/编辑分流（2026-12-25，方寸问卷 1225-sitian-city-port 批复后）

- **问卷结果**：S1=A（底稿底图层，静态图不占容器）；S3=B（裁切行星底图的水当河，后续接）；S2=修订（“4 个地标不够，要几百个 + 自定义 + 批量导入导出”）→ 另立追问卷 `1225-sitian-city-port-s2`（T1 几百个是什么 / T2 CSV/JSON 导入导出），答前不按 4 地标做。
- **性能口径（暮雨指出：浏览/编辑没分开、底图要常态锁死、不许一秒重算几千次）**：
  - **底稿位图**：`cityDocRender.js` 增 `drawCityBaseLayer(ctx, doc)`（文档米制坐标画 街区底 #d9c39a α0.18+虚线描边 / 宗地屋顶（路廊裁后）/ 道路 #b78a52 宽 3，**无背景**）+ `bakeCityBaseLayer(doc, {pxPerM:2})`（离屏 canvas，`setTransform(cw/fw,0,0,-ch/fh,cw/2,ch/2)`，frame 600 → 1200×1200）。
  - **AreaMap**：`applyCityBase` 成功即 `bakeCityBase(area.id, doc, anchor)` 烘一次，**cityDoc 数组不再保留**（2200 宗地/560KB 出栈，只剩一张图）；浏览模式 `drawCityBaked` **每帧一次 `drawImage`**，`drawZones`/`drawRoutes` 跳过 `citydoc-` 对象（`cityBakedThisFrame && isCityDocLayer`）；**路线顶点圆点改成只在编辑模式画**（浏览态每帧省几千次 arc）。
  - **编辑模式**：`drawCityBaked` 直接 return false → 改画可编辑 zones/routes（含手柄/顶点圆点），位图不画。
  - **失效**：`watch([currentIndex, historyLength])` + `watch(editMode)` 置 `cityBaseCheck`（不逐帧算）；`validateCityBase` 比对 `cityBaseFp`（citydoc zones/routes 点坐标哈希）→ 改了/撤了即丢位图，回退矢量；生成特定州对象被 undo 删光时 `drawCityBaked` 直接不画（与容器一致）。编辑过的底稿需再生成才重烘位图。
- **验证**：`test_city_base_layer.js` 3/3（街区 127 / 屋顶 2082（裁后）/ 道路 20，fill=2209、stroke=2229、无 fillRect；bake 1200×1200 + setTransform y 翻转；AreaMap 接线守卫）；相关 10 项单测全绿（city_parcels 11/11 / doc_render 4/4 / doc 10/10 / to_area 10/10 / variant 15/15 / panel 7/7 / terrain_draw 4/4 / undef 9/9 / edit_wiring 9/9 / area_hit 11/11）。真机 `drill_area_city_base.py` **PASS**（默认 118 街区 / 20 道路；undo 0 / redo 118；换种子 124/23；半径 500 → 334/36；同参数签名一致；截图 `build/verify-area-citybase-1223/citybase-a-default.png` 人眼确认浏览态为底稿位图：矩形街区 + 屋顶颗粒 + 道路，无顶点圆点）。

### 木桥与营地（2026-12-24 收尾，Terrace Lab 最后一块）

- **移植**：`utils/landscape/structures.js`（MIT 署名 + 上游出处）逐函数翻 `Footbridge.gd`（33 块桥板 + 铁钉 + 两侧栏杆柱/横梁/扶手 + 两盏灯笼，`bridgeDeck(x)=1.24-0.021x²`）+ `Camp.gd`（帐篷 `_tent` + 火堆 `_hearth`）+ `LandscapeCrossing.camp` 平台（18 板 + 9 柱）与 `MeshBatch.gd` 的 `plank`/`beam`。
- **选址适配**：`utils/landscape/crossing.js` 把 `LandscapeCrossing.gd` 的判据搬到司天 heightmap + hydrology：跨度 6–26 世界单位、两岸高差 ≤0.8、桥下净空（只查河内格）、营地坡度与 7×7 平台高差、选最低分。**真河格 = `flow ≥ threshold` 且地面低于水面**（`surface` 会被上游延伸抬到岸边，单看 `surface>elevation` 会把岸格误判成水，营地永远选不出）。
- **接线**：`AreaLandscape3D.vue` `buildCrossing()`——`span/9.5` 只缩 x、桥中心下移 `deck(4.75)-0.03`；营地 = 平台 + 帐篷/火堆（`rotation.y = ±π/2`）；笔刷松手后随新地形重建；stat 标“木桥+营地”；`.landscape-title`/`.landscape-stat` 加 nowrap/ellipsis 防工具栏被长读数挤换行。
- **植被清空**：补 `crossingClearance()`（抄 `LandscapeCrossing.clearance`：引道半宽 1.25、营地平台半宽 3.1），按上游 `RandomLandscapeFlora` 的阈值过滤（乔木 <2.5 留树冠余量、地被 <0.65），桥面/引道/营地不再被树穿过；`crossingSite()` 缓存选址，笔刷松手与重建时失效。
- **验证**：`test_landscape_crossing.js` 6/6（桥长 9.5m/确定性、营地+平台、合成河道找到跨河点且营地在外侧、全陆地返回 null、净空 C4、MIT 署名）；`drill_area_landscape_3d.py` 全 PASS：风云线 3×/4× 都生成 "木桥 1 座 + 营地 2 处"、近景留证 `landscape-crossing-close.png`（H 项）人眼确认桥与营地无树穿过，丰竹镇 2D 城市底稿 118/20 不变。

### 路零穿房 + 城市自带水系（2026-12-25 续，暮雨：“每条道路依然在穿过房屋，继续修”“行星底图如果根本没水怎么办？有人进酒吧点炒饭不是很正常吗？”）

- **根因（不是骨架，是裁剪判据）**：`cityPlan` 的 Voronoi 单元经 `rectifyBlockPoly` 矩形化后，约 1/3 屋顶（extent=520 实测 **2385/7351**）会跨到路中线外；原型的 `clipRoofOfRoads` 用“屋顶顶点是否落在路中线 half+2 内”当 `nearHit` —— 房屋宽于 ~6m 时路从正中穿过四个角都够不着 → 根本不进裁剪分支（裁后仍剩 **259 栋**，其中巷 241）；`removable` 判据 `pos>=2&&neg>=2` 对裁后三角形/五边形也失效（主干 7 + 主街 11 漏网）；测试里的 crosses 镜像了同一把错尺 → 假绿。
- **修法 `cityParcels.js`**：新增精确几何判据 `segPolyDist(路中线, 凸多边形)`（含线段相交 / 端点在内 / 边到边距离）与 `corridorOverlap(poly, corridor)`；`clipPolyOutOfCorridor(poly, corridor)` 每遍找压得最深的段、沿法线在质心侧退到半宽（`sg.half`，= (描边宽+1)/2，与渲染 `case||w` 同源），多段夹击裁不净 → `null` 整块不画；`clipRoofOfRoads = clipPolyOutOfCorridor + 面积≥8`（所有等级同一判据，巷也裁）。`buildWaterCorridor` / `pointInCorridor` 与路廊同构，河岸避让共用。墙内半边不再分 removable：细巷只裁不剔（裁后复核通过），裁不净才剔。
- **城市自带水系 `cityWater.js`（S3=B 口径修正：行星底图可以根本没水——城市自带一条穿城河是底稿本分）**：
  - `generateCityWater({seed,extent,center})`：走向（东西/南北 + 种子偏角）+ 离城心偏移（±0.18E）+ 两条正弦摆动；河宽 `extent×(0.085+0.035h)`（300m 城 ≈ 27~37m / 520m 城 ≈ 44~62m）；两端精确裁到 frame 方框边界。`input.water:false` 关；传 `{rivers,lakes}` 可用调用方给的水（以后行星底图有水时传入即可）。
  - **河进街道场**：`generateStreetField` / `generateCityBlocks` 新增可选 `openAt`（原型 `openAt` 的司天版：城区圆内 + 岸外净空 5m），河岸线以 `shore` 进 `buildField` → 母题 `river`、顺河弯；街不跨河。
  - **街区退河**：`rectifyBlockPoly` 后，质心落进河岸带（半宽+5m）的街区不出；压到河岸的用 `clipPolyOutOfCorridor` 沿河岸裁齐（保持凸多边形）。仍为矩形/凸多边形，宗地沿新岸沿照切。
  - **滨河路**（原型 `drawRiverside`）：`buildRiversideRoads` 沿两岸偏移 河宽/2+7m（街在岸外 5m 停，路内缘 5.4m → 端头搭上，不留断缝），`grade:'river'`（ROAD 表新增：w2.2 / case3.2 / fill #fbf8ee / edge #d6d0c0；`ROAD_GRADES` 同步加 `river`），有河必出 2 条。
  - **渲染**：`cityDocRender` 的 `strokeWaterLayer` 被 `drawCityDoc` 与 `drawCityBaseLayer` 共用（先岸线 #83b4c9 后河面 #9dc8de，湖 fill+描边）；`eachRoof` 在路廊裁后再按河岸带裁一刀（安全网，实测消掉 1 栋河岸 OOB 屋顶）；`cityPlaces.pointInBlock` 改从质心落点 + 必须仍在街区内（裁过河岸的街区 bbox 中心可能在河上）。
  - **主干分级**：`pickArterials` 端头“到头”= 到城缘**或到河岸**（河把主街截停在岸边不算半截路），主干上限 `min(8, floor(mains×0.6))`、兜底保证给 `main` 留 ≥2 条（河切短主街后 extent=300 仍有 arterial 4 / main 3 / lane 42）。
- **读数**（seed=aurelia, extent=520）：道路 **99**（lane 83 / arterial 8 / main 6 / river 2），街区 **428**（无水 571），宗地 **7125**，屋顶 6882（裁掉 358），**压路廊 0（最大穿透 0.000）· 压河岸带 0 · 道路点入水 0 · 地标/POI 落水 0**；生成 ~190ms（含裁剪 ~190ms）。extent=300：道路 51（lane 42 / arterial 4 / main 3 / river 2），街区 138，宗地 2331，屋顶压路/压水 0。对照：改前 259 栋屋顶被路中线穿过、48/63 条路受影响。
- **验证**：`test_city_water.js` **5/5**（新增）、`test_city_parcels` **11/11**（新增宽屋顶被细巷正中穿过必裁、路廊外不动/压角必退、真实文档精确判定 before→after 0、带水街区凸且沿河裁齐/无水仍全矩形）、`test_city_base_layer` **4/4**（水系笔数/颜色纳入计数；屋顶跨路→0 且跨河岸带→0；保留率 ≥88%）、`test_city_doc_render` **5/5**（水系层绘制顺序与笔数）、`test_city_plan` **20/20**、`test_city_doc` **10/10**、`test_city_doc_to_area` **10/10**、`test_city_places` **5/5**、`test_city_variant_set` **15/15**、`test_area_city_base_panel` **7/7**、`test_area_terrain_draw` **4/4**、`test_area_hit` **11/11**、`test_area_edit_wiring` **9/9**、`test_undefined_identifiers` **9/9**（464 文件 0 条）、`quote-audit` 界面/代码 0、`test_quote_marks` 4/4。真机 `drill_area_city_base.py` **PASS**：默认 140 街区/52 道路/376 地点（含河 1 条+滨河路 2 条）· undo→0/redo→140 · 换种子 153/53 · 半径 500 → 406/92/520 · 同参数逐字节同 · 检索跳转/导入导出/浏览态帧时间 1.45ms 全过。对照图 `build/round-1225-city-road-water/ab-before-after.png`（上：改前/改后全图；下：同一区域放大），预览 `build/round-1225-city-road-water/preview.png`，真机截图 `build/verify-area-citybase-1223/citybase-c-extent500.png`。
- **未做（不冒充）**：桥（街在河岸停，两岸靠滨河路不连通；原型 `pairBridges` + 桥面渲染未迁）、湖/江心洲/汊道/湿地、河宽沿程变化（当前等宽）、滨河绿带/公园分类、城郭/郊野/形态档。`layers.water.lakes` 本轮仍空数组。日常改动未提交（工作区有并行会话改动）。

### 原型整链移植（2026-12-25 再续——暮雨：“改后仍有部分穿房，而且路太怪……城墙等怎么没了？之前可是做了一堆东西的”）

- **结论（诚实复盘）**：上一段只把 Cartographer 派生的简化街道场 + 矩形街区 + 宗地 + 正弦河拼进产品，**没把原型 `map-bing-style.html` 里的城郭/地标大院/郊野/江形/桥/街网形态迁进来**；简化场的街道又长又同向（“梳齿”），街区不贴路，屋顶靠事后裁剪成半截 → 观感不合格。上面“路零穿房 + 城市自带水系”一段的简化链（`cityPlan.generateCityBlocks` + `cityWater.generateCityWater` + 河岸带裁块）**已被本段取代**（`cityWater.js` 暂留但不再被 generateCityDoc 调用；`cityPlan` 只留几何小件；`cityParcels` 保留宗地切分/精确路廊裁剪作几何库）。
- **新模块 `cityProto.js`**（原型 `buildCity()` 整链纯函数移植，内部原型 px 坐标系 1600×1100 / CITY=[820,560] / R=520；输出以 CITY 为中心 1280×1280 方窗 → 文档米制 ±extent，`scale = extent/640`、y 取反）：
  - **城市形状/地形**：`urbanAt`（椭圆 + fbm 噪声边缘 + 山体缺口）、`mountainMask/heightAt`、`fbm/vnoise`。
  - **街道**：原型 `buildField`（底向 GRAIN0 + 片区朝向 fbm(420/230) × curvature 0.35 + 老城环向 + 顺江 160px 衰减 + 官道引导）→ `traceStreamlines`（G=22 种子 / STEP=5 / 700 步）→ `joinEnds` → `cellSites` → 加权 `voronoi`（power diagram）→ `rectifyBlockPoly`（沿最长边矩形 ×0.94）→ `parcelsOf`（宗地）。
  - **路网**：`pickArterials`（主街子集：8 主干，端头到墙/江）+ `streetGroups` 等价（`landSegments` 按 urbanAt/江裁剪 + `trimRuns` + `cleanNetwork` 接丁字口/删残段 + `wallSideStreet` 顺城街）+ 滨河路 + `HIGHWAYS` 官道/驿路 + 郊野路；输出 6 级 `lane/main/arterial/river/highway/outer`，全部裁进输出方窗（文档内严格 ±extent）。
  - **水系**：原型固定江形 `RIVER_SAMPLES`（261 点，`riverWidth` 46~90px 沿程变宽；输出 131 点 + `ws[]`）+ 5 条渐变支流 + 8 个湖（水面/步道环/湖岸绿带）；**城市自带，不靠行星底图有没有水**。
  - **城郭 `buildWall`**：`urbanWallLoop(0.115)` 射线取城墙基线 → `simplifyLoop/tidyLoop/offsetLoop` → `densifyWall`（入水/出水断开 solid）→ `wallGates`（官道穿墙 + 主干贴墙端头，≤8 门）→ `wallTowers`（拐角/断口/每 76px 敌台）→ `wallMoat`（沿墙外偏移 ±16px，随断口断）→ `waterGates`；门楼/门墩/门桥几何随文档。
  - **地标大院 `buildLandmarks`**：沿主干选位（衙署靠城心 → 文庙 120~280px → 鼓楼近主街十字 → 市集靠江/兜底），印 `LM_SPEC` 尺寸（78×52 / 70×54 / 40×32 / 66×44px），生成原型“东方院落” `landmarkPlan`（院墙+正殿/厢房+树/广场，23/22/32/9 op）→ 占地 cell cover=`lm` 不进街区/宗地。
  - **郊野 `buildCountry`**：78px 站点 Voronoi 田块按杜能圈分 crop/meadow/pasture/orchard/garden/paddy/forest/scrub，条田用 `bands` 切垄；村舍 + 郊野路；187 田块（extent 520, auracelia）。
  - **桥 `pairBridges`**：跨江断头街两两配对（≤6 座），输出 `layers.bridges`。
- **渲染 `cityDocRender.js` 重写（原型绘制顺序/调色板）**：底土 → 城底色（墙内 urbanTint）→ 郊野（田块/条田/边线/村舍）→ 街区（纸面色/公园园圃绿/树点）→ 宗地屋顶（`lotRoofRect` + 路廊精确裁剪，路缘外留 1.5 原型 px 净空，`minArea = 8·S²` 随尺度缩放）→ 道路 6 级（先 case 后 fill）→ 地标院落 plan（translate/rotate 局部米制；LM_ROOF_STONE 灰瓦 + 米色院地）→ 护城河/支流/湖/主江（原型 drawWater 顺序：水压岸）→ 城墙（墙段 case/face 两遍、五角棱堡敌台、水门、门墩、门桥、城楼）→ 跨江桥。`drawCityDoc`/`drawCityBaseLayer` 共用 `paintCity(ctx, doc)`（ctx 已变换到文档米制，线宽=原型 px×S）；`bakeCityBaseLayer` 保持无整幅背景（透明底，与 AreaMap 地形衔接自然）。
- **POI/地名**：`cityPlaces` 继续生成 36 个次地标 + POI(480) + 地名(180)；4 个主地标（衙署/文庙/鼓楼/市集）替换为原型院落位置/几何，标注同步（东市→市集）。
- **读数**（seed=aurelia, extent=520, roadSep=60）：生成 ~360ms；道路 142（lane 68 / main 27 / arterial 8 / river 2 / highway 2 / outer 35）、街区 410（built 330 + park 36 + green 13 + orchard 13 + 边缘裁窗后）、宗地 4188、郊野 187 田块/26 村舍、城郭 1（环 37 点/实 32/门 8/敌台 27/护城河 4 段/水门）、主江 宽 23~45m（S=0.81）、支流 5、湖 8、跨江桥 6、主地标大院 4、POI 480、地名 180。extent=300 同拓扑（scale 0.469）读数为 142/410/4188；roadSep=45 时街区 829。**屋顶压路廊（精确判定+像素对照）0 栋**（保留率 92.2%，pad 2.5S）；道路离江面最小 +1.9m；街区质心落江 0；桥 6/6 两端在岸中点压江。
- **验证**：单测更新后 15 项全绿——`test_city_water` **6/6**（水系/城郭/地标大院/郊野/桥）、`test_city_doc` 10/10、`test_city_doc_render` **7/7**、`test_city_base_layer` 4/4（调色板/各层笔数/无背景/烘焙 transform/路廊 0 压房）、`test_city_parcels` 11/11、`test_city_doc_to_area` 10/10、`test_city_places` 5/5、`test_city_plan` 20/20、`test_city_variant_set` 15/15、`test_area_city_base_panel` 7/7、`test_area_terrain_draw` 4/4、`test_area_points_io` 5/5、`test_area_hit` 11/11、`test_area_edit_wiring` 9/9、`test_city_anchor_proof` 6/6；`test_undefined_identifiers` 9/9（0 条）、quote-audit 界面/代码 0、`test_quote_marks` 4/4。真机 `drill_area_city_base.py` **PASS**：默认 360 街区/126 道路/520 地点（丰竹镇）· undo/redo · 换种子 377/148 · 半径 500 同 377/148（同种子只缩放）· 同参数逐字节一致 · 检索/导入导出/浏览态帧时间 3.32ms。对照图 `build/round-1225-city-proto/ab-before-after.png`（上一轮 vs 本轮，全图+城心放大）、预览 `build/round-1225-city-proto/preview.png`、真机截图 `build/verify-area-citybase-1223/citybase-c-extent500.png`。
- **未做（不冒充）**：时代/形态档（只做砖石城/正交里坊默认档）、关厢 `buildSuburb` / 宫城 / 人口生长、街道细节（路缘石/行道树/斑马线/路口渠化）、水观感形态（江心洲/汊道/湿地/等距岸线/江水亮带）、瓮城/马面水门细节（当前敌台=五角棱堡简化）、四文化形态、原型标签避让（产品走 AreaMap texts 层）。`cityWater.js` 旧正弦河与 `cityPlan` 旧街道场生成已不被产品生成器调用（前者清理待办）。日常改动未提交、未打包（工作区有并行会话改动）。
