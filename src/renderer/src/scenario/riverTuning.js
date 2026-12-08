// scenario/riverTuning.js — 河流调参常量（**唯一来源**）
//
// 2026-12-08 从 `components/ScenarioMap.vue` 原样搬出：这些是纯数值 + 文档，与组件状态零耦合。
// 为什么搬：它们夹在 4,900 行 setup 中间，改一个数要在几百行注释里找，改完看不出谁受影响；
// 而引用它们的地方横跨 SFC / interaction/{rivers,riverOps,helpers}.js / 6 个真机探针。
//
// ⚠️ 搬动纪律（改这里的数之前先读）：
//   · 真机探针（`tests/tools/_shot01` / `_shot04` / `_shot07` / `_probe_river_visual`）从
//     `setupState` 读这些值 —— 所以 SFC 必须 import 进来（不能只在别处用），否则探针读到 undefined
//     会静默回落成各自写死的默认值（假绿）。
//   · 判据（屏幕像素 / 世界单位）与踩坑记录都在下面各自的注释里，别只拷数字。
/** 勾上平滑时把源头高度闸门下调到这个值（实测 60 → 0 条、40 才有河） */
export const RIVER_SMOOTH_SOURCE_HEIGHT = 40;
/**
 * 🔴 **手画河的笔迹参数**（2026-10-16，画河保底）。
 *
 * `RIVER_TRACE_MIN_STEP_PX` = 收点/抽稀的**最小间距（屏幕像素）**。
 *   为什么用屏幕 px 而不是世界单位：缩得越小采样越稀 —— 与"缩远了本来就画不出细节"的手感一致，
 *   而且换个底图尺度不用改数字。
 *   太小学生 拖笔就攒出上千节点（节点编辑不可用、JSON 白胖）；太大笔迹会变折线。
 * `RIVER_SMOOTH_ITERATIONS` = 抬笔时 Chaikin 迭代次数（2 是既有实测常用值，见 `polylineSmooth.js`）。
 */
export const RIVER_TRACE_MIN_STEP_PX = 10;
/**
 * 🔴 **节点数上限**（2026-10-17 第六修）——"画出来一堆点"的根治。
 *
 * 用户截图里那条河是**几百个圆点糊成的虚线**，根因是点数**由拖动时长决定**：
 * 收点按屏幕 6px 间距（一条横穿屏幕的笔迹 ≈ 120 点）→ Chaikin 2 轮 ×4 → **~480 点**，
 * 而屏幕上线长只有 ~700px → 节点间距 < 2px → 手柄糊成一条点线。
 *
 * 现在：**先按弧长把笔迹压到 `RIVER_TARGET_NODES` 个控制点**，Chaikin 只跑 1 轮
 * （点已经少了，1 轮就够切角，且不会把点数乘到失控）。
 * 目标值按"一个控制点 ≈ 18 屏幕像素"取 —— 与真实地图的河网精度同一量级，
 * 也给节点编辑留出了"点得到"的余地（间距太密的话节点根本拖不准）。
 */
export const RIVER_TARGET_NODES = 40;
export const RIVER_NODE_SPACING_PX = 30;
export const RIVER_MIN_NODES = 6;
export const RIVER_MAX_NODES = 72;
/** 一次笔迹最多收几个原始点（防止用户长按慢拖把内存/渲染拖垮 —— 见 `riverDraftTooLong`） */
export const RIVER_MAX_DRAFT_POINTS = 600;
/**
 * 节点手柄的**可见性闸门**（2026-10-17 第六修）。
 * 点数超过它、或缩放低于它，就只画"活动节点"那一个。
 * 理由：手柄是给"我要拖某一个点"用的，不是给"看这条河长什么样"用的 ——
 * 点数一多、缩放一小，满屏圆点会把河本身盖掉（用户截图：一堆点而不是线）。
 */
export const RIVER_HANDLE_MAX = 120;
export const RIVER_HANDLE_MIN_ZOOM = 1.2;
/**
 * 抬笔时低于这个点数视为“只是点了一下”→ **不落库**（当作选河/加拐点，见 onCanvasClick）。
 * 与行星图 `RIVER_BRUSH_MIN_POINTS` 同一口径：拖 2px 手抖不该被当成画一条河。
 */
export const RIVER_BRUSH_MIN_POINTS = 4;
/**
 * 橡皮半径（**屏幕像素**，18 ⇒ 直径 36px）。
 * 🔴 为什么是屏幕像素：河节点间距是按屏幕像素定的（`RIVER_NODE_SPACING_PX` = 30px），
 *    橡皮跟着屏幕走，任何缩放档下"抹一下能擦掉一段"的手感才一致（世界单位会让缩远了擦不动）。
 *    18 这个值取在"半个节点间距"之上 —— 保证垂直抹过河身时至少吃掉一个节点。
 */
export const RIVER_ERASE_RADIUS_PX = 18;
/** 擦除轨迹的采样最小间距（屏幕像素）—— 与拖笔同口径，避免一次拖动攒上千个采样点 */
export const RIVER_ERASE_MIN_STEP_PX = 6;
/**
 * 河道宽度的显示口径（**单一来源**，画布与"调到多粗"都用它）：
 *   · `RIVER_WIDTH_DATA_SCALE = 2.4`：数据里的 width 乘这个倍数是**世界单位**宽度。
 *     取 2.4 是让默认宽度（3.5）× 2.4 = 8.4 世界单位 ≈ **8.4 屏幕像素 @100%**
 *     —— 与用户参考图上的主干河一个量级（实测参考图主干约 4~8px）；
 *   · `RIVER_MIN_SCREEN_PX = 1.8`：缩得再小，河口也不细于 1.8 屏幕像素
 *     （实测 0.7px 在 100% 缩放下几乎看不见，1.2px 仍偏细 —— 而**判据只能是屏幕像素**，
 *      世界单位宽不宽取决于是谁在看，这是第五次强调同一条）。
 *   · 🔴 `RIVER_MIN_SCREEN_CAP_PX = 12`（2026-10-18 第十五修）：屏幕下限**封顶**，
 *     否则它在放大端把世界下限压到 0.11 → 河变成发丝（"空心铁轨"的真因）。
 *     12px 的含义 = "缩到 1× 时至少 12 屏幕像素的河身"，到 1× 以上就不再靠下限、
 *     改由**用户选的世界宽度**决定（放大即变宽，与真实地图一致）。
 *   · `RIVER_WORLD_FLOOR = 0.4`：世界单位硬下限（防 width=0 的病态数据画出 0 宽）。
 *     ⚠️ 这个数字**刻意避开某个两位小数**：`test_73` 有一条"ScenarioMap 的脚本区里
 *       不许出现省名档阈值（一个 0.xx 字面量）"的源码守卫，它唯一可判据的形态就是裸子串。
 *       该守卫第二次误伤时留下的纪律是“遇到时先看是不是省名档逻辑，不是就**改数字**、
 *       别改守卫”—— 这里照办（**连注释里也不要写出那个数**，否则守卫照样红）。
 */
export const RIVER_WIDTH_DATA_SCALE = 2.4;
export const RIVER_WIDTH_DEFAULT = 3.5;

/** 手画河的**屏幕像素**宽度下限（不管缩到多小，河都要看得见）—— 见 `riverWidthsFor` 口径 */
export const RIVER_MIN_SCREEN_PX = 2.2;
/** 上面那个屏幕下限的**封顶**（超过它就不再抬世界宽度；防"越放大越细"）—— 第十五修 */
export const RIVER_MIN_SCREEN_CAP_PX = 12;
/** 世界单位硬下限（防病态数据画出 0 宽；数值刻意避开 test_73 守卫的那个字面量） */
export const RIVER_WORLD_FLOOR = 0.4;

/** 段长的多少比例用作弯曲偏移（12% ≈ 轻微蜿蜒，像真河而不是像折线） */
export const RIVER_MEANDER_RATIO = 0.12;
/** 弯曲偏移的屏幕像素上限（放大时不让河缠成意大利面） */
export const RIVER_MEANDER_MAX_PX = 1.8;
/** 自动河最多画多少条链（按流量从大到小取；防病态数据拖死渲染） */
export const RIVER_PATH_MAX = 900;
/**
 * 自动河的**链最短点数**：低于它的链不画。
 * 🔴 实测（第八修）：不设这个闸门时 593 条链里 **496 条只有 2 个点**——
 *    那就是用户说的"支气管"：一堆一格长的短直棍。5 个点 ≈ 5 格 ≈ 一张粗糙地图上
 *    "短得看不出是河"的最小长度；再长的才有资格叫支流。
 */
export const RIVER_PATH_MIN_POINTS = 5;
/** 每条链压到多少控制点 —— 8~14 才出"大尺度的弯"（格级点数会退回锯齿） */
export const RIVER_PATH_CONTROL_POINTS = 12;
/** 河链曲线的每段细分（8 → 一条 12 控制点的链约 90 个曲线点） */
export const RIVER_NET_CURVE_SUBDIV = 8;

/** 河网只画流量最高的这一比例（实测 12% 在两种分布上都留住了成百上千段主干） */
export const RIVER_FLOW_KEEP_RATIO = 0.12;

/** 一格 ≥ 这个屏幕像素数 ⇒ 网络还"看得清"，按自带河口径画 */
export const RIVER_NET_CELL_PX_OK = 6;
/**
 * 河网的**最细屏幕像素**（`minPx`）。
 * 🔴 1.2 而不是 0.7：实测在 100% 缩放下（cellPx=14.4）0.7px 的线**几乎看不见**
 *    （用户：“自动河流依旧恐怖谷”的另一半是"看不清"）。1.2px 仍然比自带河细，
 *    但干流能站住 —— 真实地图上的主干河也是这个量级。
 */
export const RIVER_NET_MIN_PX_BASE = 1.2;
/** 格子小到看不见时，最细的河抬到这个屏幕像素（避免布纹） */
export const RIVER_NET_MIN_PX_MAX = 2.2;

/**
 * `catmullRomPoints` 的每段细分（屏幕观感 vs 成本的平衡量）：
 * 一条 48 控制点的河 → (48-1)×7+1 ≈ **330 个曲线点** → 330 次逐段描边。
 * 实测这一量级在一帧里是亚毫秒到毫秒级（见 `strokeVariableWidth` 注释）；
 * 再高就只是给"已经看不见的折角"付费了。
 */
export const RIVER_CURVE_SUBDIV = 7;
/** 起笔吸附到河身的容差（屏幕像素） */
export const RIVER_BRANCH_SNAP_PX = 22;
