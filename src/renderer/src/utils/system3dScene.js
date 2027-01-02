/**
 * 星系 3D 观景的数据适配层（纯函数，无 DOM / 无 three 依赖）
 *
 * 为什么单独一层：`SystemDetailView` 里已有 2D 布局（`planetLayouts`，含 orbitRadius / 卫星挂靠），
 * 3D 只需要**同一份世界观数据换一种表达**（轨道半径 → 3D 距离、节点 → 行星类别）。
 * 把换算放这里，就能在 Node 单测里钉死“确定性 / 轨道单调 / 卫星挂对母星”，不必起 WebGL。
 *
 * 确定性纪律：不允许 Math.random。所有"看名字看不出来"的观感参数（类别、大小抖动、初始相位、
 * 自转轴倾角）一律由 `hashString(node.id || node.name)` 推导 —— 同一项目每次打开长得一模一样。
 */

import { PLANET_CLASSES, atmosphereForClass, hashString, hasRing, isPlanetClassId } from './planetArt.js';

// ===== 尺寸口径（与 SP-1025 一致的低模观感；单位是场景单位，不是像素） =====
export const SYS3D_GEOM = {
  // 恒星与第一圈轨道的比例（观感口径）：恒星直径约等于内圈轨道的 1/4。
  // 曾经取 3.0/6.0，截图里恒星像把内行星吞了（build/visual-audit/system3d/02-3d.png 的第一版），
  // 现在 1.9/7.6 —— 恒星仍然压得住画面，行星看得出是"绕着走"。
  //
  // 🔴 2026-11-25 对照 `refs/src/星系视图1.png`（群星）再调：
  //    ① **行星太大了** —— 原来 planetBaseSize 1.15 配 starRadius 1.9，
  //       行星直径是恒星的 60%~80%，看起来像"双星系统"。群星里行星明显是个小圆盘
  //       （截图量：恒星约 26px，行星约 9~12px → **行星直径 ≈ 恒星的 35%~45%**）。
  //       改成 0.62：行星直径 = 1.9×2×0.62/1.9 ≈ 恒星直径的 62%… 还是偏大，
  //       所以再配合把恒星放大到 2.4（见下）。
  //    ② **轨道太挤** —— orbitStep 3.3 让 5 颗行星挤在 7.6~20.8 的范围里，
  //       相邻圈只差 3.3，而行星直径 1.1~1.5 → 视觉上轨道几乎贴在一起。
  //       群星里相邻轨道的间距明显大于行星直径（约 2~3 倍）。改成 4.6。
  //    ③ **恒星太小** —— 群星的恒星是画面的绝对主角（直径约占画面 1/20）。
  //       1.9 → 2.4。
  starRadius: 2.4,
  /** 第一圈轨道（2D 公式位 75px 处）对应的 3D 半径 */
  orbitBase: 8.6,
  /** 2D 每多一圈（+35px）在 3D 里加多少 */
  orbitStep: 4.6,
  /** 2D 轨道半径基准（systemOrbit.planetOrbitLayout: 40 + orbit*35，第一圈 = 75） */
  orbitRef2d: 75,
  orbitRef2dStep: 35,
  /** 行星半径基准（2D getPlanetRadius('planet') = 7） */
  planetRefRadius2d: 7,
  planetBaseSize: 0.62,
  stationSize: 0.38,
  moonSize: 0.16,
  // 观感放大系数（2027-01-02 · 第 1 步比例重做）：参照事实④“行星球体相对轨道明显夸张”，
  // 行星 / 卫星 / 空间站的**视觉半径**统一 ×1.55（不动轨道半径数据）——
  // 球体先成为主角，标签才像“长在天体上”而不是挂在旁边（原型的 SIZE_EXAG 同值）。
  sizeExag: 1.55,
  maxBodies: 64,
  /** 卫星大气相对同类行星的厚度系数（卫星小、引力弱，气层看着本来就该薄一档） */
  moonAtmoScale: 0.55,
};

/**
 * 3D 场景主题色表（2026-12-31 拍板：C 古观星台 × 甲·夜幕版）
 *
 * 甲·夜幕版口径：星图本质是夜景 —— **画布底色永远是深空**，不随亮 / 亮色主题变浅；
 * 亮色主题只把“壳”（顶栏 / 底栏 / 卡片 / 标签 chrome）换成浅色纸面。
 * 所以这里只有一份场景色（不再有 light 分支）；画布外的颜色一律走 CSS 变量 --ui-*。
 *
 * 唯一来源：组件（System3DView）只许读这张表，不写第二份十六进制颜色。
 */
export const SYS3D_THEME = {
  sceneMode: 'night',
  canvasBg: 0x0b0a10,                                  // 深空暮色（不是纯黑：留一点暖度）
  orbit: { color: 0xc8a35a, opacity: 0.30 },           // 主轨道：实线黄铜
  moonOrbit: { color: 0x8b949e, opacity: 0.18 },       // 卫星轨道：实线、更淡
  grid: { color: 0x3d5a75, opacity: 0.042 },           // 观星刻度网格（6 环 + 12 辐条），很淡
  // 星点两层（2027-01-02 第 2 步）：细密底星 + 少量亮星，避免“满天一样亮”的平面感
  stars: { count: 1700, size: 1.4, opacity: 0.82, brightCount: 140, brightSize: 2.1, brightOpacity: 0.9 },
  belt: { color: 0xb09468, size: 1.6, opacity: 0.55 }, // 小行星带：暖褐颗粒
  // 恒星四层：亮核 / 贴球光晕 / 外层宽晕（halo）/ 日冕光针（corona）
  star: { glow: 5.8, core: 2.4, corona: 9.2, coronaOpacity: 0.55, halo: 11.5, haloOpacity: 0.16 },
  // 极淡暖尘（2027-01-02 第 2 步）：三块低饱和远尘，把纯黑底压出一点厚度（不是星云，不抢天体）
  dust: [
    { color: 0x6a5438, opacity: 0.10, scale: 1700, dir: [0.55, 0.30, 0.78] },
    { color: 0x2c3d58, opacity: 0.11, scale: 1500, dir: [-0.70, 0.22, 0.68] },
    { color: 0x513a34, opacity: 0.08, scale: 1300, dir: [0.18, 0.72, -0.67] },
  ],
  atmoGain: 0.66,                                       // 大气边缘光增益（C 口径）
};

/**
 * 各类恒星的观感参数（2027-01-02 恒星类型补全；默认 = O~M 主序星口径）
 *   glow/core/halo/corona：对 SYS3D_THEME.star 对应系数的倍数；coronaOpacity 为倍数；
 *   light：恒星点光源强度倍数；beams：脉冲星双极光束；disk：黑洞吸积盘（单独走专用几何）。
 * 统一一张表 → 以后 DIY 自定义恒星类型只需在同一张表里注册一项（渲染层不再写 if type === ...）。
 */
export const STAR_LOOKS = {
  // radius = 视觉半径倍数（默认 1 = SYS3D_GEOM.starRadius 2.4；不是物理半径，只表达“一眼认得”）
  WD: { radius: 0.45, glow: 0.55, core: 0.5, halo: 0.5, corona: 0.3, coronaOpacity: 0.3, light: 1.7 },
  RG: { radius: 1.7, glow: 1.15, core: 1.05, halo: 1.2, corona: 1.15, coronaOpacity: 0.6, light: 2.2 },
  BD: { radius: 0.55, glow: 0.4, core: 0.55, halo: 0.45, corona: 0.25, coronaOpacity: 0.25, light: 1.5 },
  NS: { radius: 0.38, glow: 0.75, core: 0.55, halo: 0.55, corona: 0.4, coronaOpacity: 0.35, light: 1.9 },
  PSR: { radius: 0.35, glow: 0.7, core: 0.5, halo: 0.5, corona: 0.35, coronaOpacity: 0.3, light: 1.9, beams: true },
  BH: { radius: 0.72, glow: 0, core: 0, halo: 0, corona: 0, coronaOpacity: 0, light: 1.35, disk: true },
};

/** 按 starType 取观感表；未知类型（含以后 DIY 的自定义类型）走默认主序星口径 */
export function starLookFor(starType) {
  return STAR_LOOKS[starType] || { radius: 1, glow: 1, core: 1, halo: 1, corona: 1, coronaOpacity: 1, light: 1 };
}

/**
 * 非恒星天体形态（2027-01-02 · 非恒星天体类型轮）
 *
 * 对应调研（Celestia .ssc 的 Class planet / moon / dwarfplanet / asteroid / comet 与 .dsc 的
 * Nebula / Cluster；Stellaris 的 planet_classes 数据表）：**同一张类型表 + 渲染层按表分派**。
 * 行星层节点（layer='planet'，空间站另走 isStationNode）用 `node.bodyForm` 选形态：
 * 缺省 = 行星（旧数据零迁移）；`planet` 仍复用原来的行星取色/贴图/大气口径。
 */
export const BODY_FORMS = Object.freeze([
  { id: 'planet', label: '行星' },
  { id: 'dwarf', label: '矮行星' },
  { id: 'asteroid', label: '小行星' },
  { id: 'comet', label: '彗星' },
  { id: 'nebula', label: '星云' },
  { id: 'cluster', label: '星团' },
]);

const BODY_FORM_IDS = new Set(BODY_FORMS.map((f) => f.id));

/** 合法形态 id（含 'planet'）；用于下拉/写口校验 */
export function isBodyFormId(v) {
  return typeof v === 'string' && BODY_FORM_IDS.has(v);
}

/** 脏值回落 'planet'（旧数据 / 手改项目文件拼错都不许把非法 kind 带进渲染） */
export function normalizeBodyForm(v) {
  return isBodyFormId(v) ? v : 'planet';
}

/** 形态人话（行星 / 矮行星 / 小行星 / 彗星 / 星云 / 星团） */
export function bodyFormLabel(form) {
  const id = normalizeBodyForm(form);
  const hit = BODY_FORMS.find((f) => f.id === id);
  return hit ? hit.label : '行星';
}

/** 节点 → 形态：`bodyForm` 显式值优先，其次 tags 关键字（“小行星”等手写标签也认），否则 planet */
export function bodyFormForNode(node) {
  if (!node) return 'planet';
  if (isBodyFormId(node.bodyForm)) return node.bodyForm;
  const tags = Array.isArray(node.tags) ? node.tags.join(' ') : '';
  if (tags.includes('矮行星')) return 'dwarf';
  if (tags.includes('小行星')) return 'asteroid';
  if (tags.includes('彗星')) return 'comet';
  if (tags.includes('星云')) return 'nebula';
  if (tags.includes('星团')) return 'cluster';
  return 'planet';
}

/**
 * 形态观感表（尺寸 / 大气倍数 / 环）。
 *   · size：视觉半径相对普通行星的倍数（不是物理半径）；
 *   · atmo：大气强度倍数（0 = 没有大气壳层 —— 小行星/彗核/星云/星团不该裹一圈气）；
 *   · ring：是否允许行星环（只有行星允许；矮行星/小行星等不给环）。
 * 渲染层只读这张表，不再散落 if (form === ...)。
 */
export const BODY_FORM_LOOKS = Object.freeze({
  planet: { size: 1, atmo: 1, ring: true },
  dwarf: { size: 0.62, atmo: 0.55, ring: false },
  asteroid: { size: 0.42, atmo: 0, ring: false },
  comet: { size: 0.34, atmo: 0, ring: false },
  nebula: { size: 2.6, atmo: 0, ring: false },
  cluster: { size: 1.5, atmo: 0, ring: false },
});

export function bodyFormLookFor(form) {
  return BODY_FORM_LOOKS[normalizeBodyForm(form)] || BODY_FORM_LOOKS.planet;
}

/** 星云 / 星团的默认配色类别池（只是取色口：复用行星类别的 base/atmosphere 调色板） */
const NEBULA_CLASS_POOL = ['toxic', 'iceGiant', 'gasGiant', 'molten'];
const CLUSTER_CLASS_POOL = ['gasGiant', 'iceGiant', 'desert', 'molten'];

/** 类别关键字表：按顺序匹配，先命中先赢（"气态巨行星"必须排在"巨行星"之前） */
const CLASS_KEYWORDS = [
  [['气态', '气巨', 'gas'], 'gasGiant'],
  [['冰巨', '冰封巨'], 'iceGiant'],
  [['熔岩', '岩浆', '火'], 'molten'],
  [['冰封', '冻', '寒'], 'frozen'],
  [['沙漠', '沙'], 'desert'],
  [['海洋', '洋', '水世界'], 'ocean'],
  [['剧毒', '毒'], 'toxic'],
  [['荒芜', '荒'], 'barren'],
  [['草原'], 'savanna'],
  [['丛林', '热带'], 'tropical'],
  [['高山', '山'], 'alpine'],
  [['苔原'], 'tundra'],
  [['盖亚', '花园'], 'gaia'],
  [['都市', '城市', 'ecumenopolis'], 'city'],
  [['机械', '铸造'], 'machine'],
  [['干旱'], 'arid'],
  [['极地', '北极'], 'arctic'],
  [['大陆'], 'continental'],
];

/** 认不出类别时的默认池（确定性散列取一款，避免整系一片同款绿球） */
const TERRA_POOL = ['continental', 'ocean', 'tropical', 'savanna', 'arid', 'desert', 'tundra', 'arctic', 'alpine', 'gaia'];

function nodeText(node) {
  const tags = Array.isArray(node?.tags) ? node.tags.join(' ') : '';
  return [node?.name, node?.displayName, tags].filter(Boolean).join(' ');
}

/** 是否为"空间站"（司天用 tags 第二项记类型；layer 仍是 planet） */
export function isStationNode(node) {
  if (!node) return false;
  if (node.layer === 'station') return true;
  return Array.isArray(node.tags) && node.tags.includes('空间站');
}

/**
 * 节点 → 行星类别 id。
 * **优先级**（E2，2026-10-29）：`node.planetClass`（用户显式设的，落项目文件）> tags/名称关键字
 * > 空间站 > 卫星散列 > 行星散列。以前只有推断，用户选了"气态巨行星"下次打开又变回去。
 * @param {object} node
 * @param {{ fallbackLayer?: 'planet'|'moon' }} [opts]
 */
export function planetClassForNode(node, opts = {}) {
  if (isPlanetClassId(node?.planetClass)) return node.planetClass;
  const text = nodeText(node);
  for (const [words, classId] of CLASS_KEYWORDS) {
    if (words.some((w) => text.includes(w))) return classId;
  }
  if (isStationNode(node)) return 'machine';
  if (node?.layer === 'moon' || opts.fallbackLayer === 'moon') {
    // 卫星没有类型信息时按"荒芜/冰封"二选一（都是卫星的常见样子）
    return hashString(node?.id || node?.name || '') % 2 === 0 ? 'barren' : 'frozen';
  }
  // 2027-01-02 非恒星天体：小行星默认荒岩、彗核默认冰封 —— 非行星形态不走宜居星球池
  if (typeof opts.fallback === 'string' && isPlanetClassId(opts.fallback)) return opts.fallback;
  const pool = TERRA_POOL;
  return pool[hashString(node?.id || node?.name || '') % pool.length];
}

/**
 * 低配降级档位（E5，2026-10-29）。
 * 旧口径只有"WebGL 不可用 → 报错面板"：显卡能跑但跑不动时只能看着它卡。
 * 现在按**实测帧耗**降档（只降不升 —— 升档会在临界点来回抖，用户看到"分辨率自己跳"）。
 *   像素比 / 小行星带：这两项一降就是实打实的帧率，且不改变观感结构。
 */
export const SYS3D_QUALITY = Object.freeze({
  high: { pixelRatioCap: 1.5, belt: true, label: '高' },
  mid: { pixelRatioCap: 1.0, belt: true, label: '中' },
  low: { pixelRatioCap: 0.75, belt: false, label: '低' },
});
export const SYS3D_QUALITY_ORDER = Object.freeze(['high', 'mid', 'low']);

/**
 * 帧耗 → 下一档。>30ms（≈33fps 以下）降一档，已到最低档就停在那里。
 * @param {'high'|'mid'|'low'} level
 * @param {number} avgFrameMs 最近若干帧的平均帧耗
 * @param {number} [thresholdMs]
 * @returns {'high'|'mid'|'low'}
 */
export function nextQualityLevel(level, avgFrameMs, thresholdMs = 30) {
  const i = Math.max(0, SYS3D_QUALITY_ORDER.indexOf(level));
  const cur = SYS3D_QUALITY_ORDER[i];
  if (Number.isFinite(avgFrameMs) && avgFrameMs > thresholdMs && i < SYS3D_QUALITY_ORDER.length - 1) {
    return SYS3D_QUALITY_ORDER[i + 1];
  }
  return cur;
}

/** 0~1 的确定性伪随机（同一 key 恒定） */
function unit(key) {
  return (hashString(key) % 10000) / 10000;
}

/** 2D 轨道半径 → 3D 轨道半径（单调递增，第一圈 8.6，之后每圈 +4.6） */
export function orbitRadius3d(orbitRadius2d) {
  const r = Number.isFinite(orbitRadius2d) ? orbitRadius2d : SYS3D_GEOM.orbitRef2d;
  const rings = (r - SYS3D_GEOM.orbitRef2d) / SYS3D_GEOM.orbitRef2dStep;
  return SYS3D_GEOM.orbitBase + Math.max(0, rings) * SYS3D_GEOM.orbitStep;
}

/**
 * 第 index 颗行星的 3D 轨道半径 —— **每颗行星独占一圈**。
 *
 * ## 为什么不能用 2D 的轨道半径
 *
 * 2D 的 `planetOrbitLayout`（`composables/systemOrbit.js`）是：
 *   `orbit = floor(pIdx / 3) + 1` —— **每 3 颗行星共享一条轨道**，靠角度错开。
 * 这在俯视平面图上是合理的（避免行星图标叠在一起），但**放到 3D 里就是明显错误**：
 * 真实恒星系不可能有两颗行星在同一轨道上并行。
 *
 * 用户 2026-11-25 指出：“示例图中两个星球在同一条轨道，你自己觉得这合理吗”
 * —— 曜川星系只有 2 颗行星，都落在第 1 圈，截图里就是两个球挤在同一个椭圆上。
 *
 * ## 为什么不在 `systemOrbit.js` 里改
 *
 * 那个函数被 2D 的 `SystemView` / `SystemDetailView` 共用（7 处引用）。
 * 2D 需要"同轨道多行星"来避重叠，改了会连 2D 布局一起变 —— 越界。
 * 所以**只给 3D 一条独立规则**：按排序后的序号，一圈一颗。
 *
 * @param {number} index 排序后的行星序号（0 起）
 */
export function orbitRadius3dByIndex(index) {
  const i = Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0;
  return SYS3D_GEOM.orbitBase + i * SYS3D_GEOM.orbitStep;
}


/**
 * 构建 3D 场景描述。
 * @param {object} input
 * @param {string} [input.starName]
 * @param {string} [input.starTint] 恒星色（#rrggbb，来自 getStarColor(type).mid）
 * @param {Array<object>} [input.planets] 行星布局（需含 id/name/orbitRadius，可含 tags/sizeOverride）
 * @param {Array<object>} [input.moons] 卫星节点（需含 parentId）
 * @returns {{ star: object, bodies: Array<object>, hasPlanets: boolean, maxOrbit: number, counts: object }}
 */
export function buildSystem3dScene(input = {}) {
  const starTint = typeof input.starTint === 'string' && input.starTint[0] === '#' ? input.starTint : '#ffd2a1';
  const planets = Array.isArray(input.planets) ? input.planets : [];
  const moons = Array.isArray(input.moons) ? input.moons : [];

  const sorted = planets
    .slice()
    .sort((a, b) => (a.orbitRadius ?? 0) - (b.orbitRadius ?? 0))
    .slice(0, SYS3D_GEOM.maxBodies);

  const moonsByParent = new Map();
  for (const m of moons) {
    if (!m || !m.parentId) continue;
    if (!moonsByParent.has(m.parentId)) moonsByParent.set(m.parentId, []);
    moonsByParent.get(m.parentId).push(m);
  }

  const bodies = sorted.map((node, index) => {
    const key = node.id || node.name || `body-${index}`;
    const station = isStationNode(node);
    // 2027-01-02 非恒星天体类型：节点形态 → kind（planet/dwarf/asteroid/comet/nebula/cluster/station）
    const form = station ? 'station' : bodyFormForNode(node);
    const look = bodyFormLookFor(form);
    const classId = form === 'asteroid' ? planetClassForNode(node, { fallback: 'barren' })
      : form === 'comet' ? planetClassForNode(node, { fallback: 'frozen' })
      : form === 'dwarf' ? planetClassForNode(node, { fallback: hashString(key) % 2 === 0 ? 'barren' : 'frozen' })
      : form === 'nebula' ? (isPlanetClassId(node.planetClass) ? node.planetClass : NEBULA_CLASS_POOL[hashString(key) % NEBULA_CLASS_POOL.length])
      : form === 'cluster' ? (isPlanetClassId(node.planetClass) ? node.planetClass : CLUSTER_CLASS_POOL[hashString(key) % CLUSTER_CLASS_POOL.length])
      : planetClassForNode(node, { fallbackLayer: 'planet' });
    const sizeScale = Number.isFinite(node.sizeOverride) && node.sizeOverride > 0
      ? node.sizeOverride / SYS3D_GEOM.planetRefRadius2d
      : 0.86 + unit(`size:${key}`) * 0.5;
    // 🔴 2026-11-25：**每颗行星独占一圈**（按序号），不再用 2D 的 orbitRadius。
    //    2D 那边是"每 3 颗共享一条轨道、靠角度错开"，放到 3D 就是"两颗行星同轨并行"。
    //    见 orbitRadius3dByIndex 的注释（含为什么不改 2D 那份）。
    const orbit = orbitRadius3dByIndex(index);
    const moonNodes = moonsByParent.get(node.id) || [];
    const cid = isPlanetClassId(classId) ? classId : PLANET_CLASSES[0].id;
    const bodySize = (station
      ? SYS3D_GEOM.stationSize
      : SYS3D_GEOM.planetBaseSize * sizeScale * look.size) * SYS3D_GEOM.sizeExag;
    // 大气：行星按类别原样；矮行星薄一档（仍 > 0）；小行星 / 彗核 / 星云 / 星团没有大气壳层
    let atmo = null;
    if (form === 'planet') {
      atmo = atmosphereForClass(cid, node.planetColors);
    } else if (form === 'dwarf') {
      const a = atmosphereForClass(cid, node.planetColors);
      atmo = { ...a, strength: Math.max(0.2, Math.min(1.2, a.strength * look.atmo)) };
    }
    return {
      id: key,
      name: node.displayName || node.name || '未命名天体',
      kind: form,
      // 形态（2027-01-02）：与 kind 同值（station 之外就是 BODY_FORMS 的 id）——卡片/标签/DIY 都读它
      form,
      classId: cid,
      // 大气边缘光参数（2026-11-25）：**每颗行星都有**，浓淡按类别分档。
      // 空间站 / 小行星 / 彗星 / 星云 / 星团没有大气（金属壳或本来就无气）。
      atmo,
      // 逐颗覆盖的调色板（A 方案）：没设就是 null → 一律回落类别默认色
      palette: node.planetColors && typeof node.planetColors === 'object' ? node.planetColors : null,
      orbit,
      size: bodySize,
      // 初始相位（散列）与公转角速度（开普勒式：外圈慢）
      phase: unit(`phase:${key}`) * Math.PI * 2,
      speed: 0.55 / Math.sqrt(Math.max(1, orbit / SYS3D_GEOM.orbitBase)),
      // 自转与自转轴倾角：让球看起来不是死贴图
      spin: 0.18 + unit(`spin:${key}`) * 0.25,
      tilt: (unit(`tilt:${key}`) - 0.5) * 0.5,
      // 🔴 2026-11-25 第六轮：环的判定走 `hasRing`（类别的 kind === 'bands'），
      //    不再写死两个内置 id —— 否则“自定义气巨”会没有环（它明明是同一种天体）。
      //    2027-01-02：只有“行星”形态给环（矮行星/小行星/彗星等不给，见 BODY_FORM_LOOKS.ring）。
      ring: !!look.ring && hasRing(cid),
      moons: moonNodes.map((m, mi) => {
        const mKey = m.id || `${key}-moon-${mi}`;
        const mClassId = planetClassForNode(m, { fallbackLayer: 'moon' });
        const mAtmo = atmosphereForClass(mClassId);
        return {
          id: mKey,
          name: m.displayName || m.name || '卫星',
          classId: mClassId,
          // 2026-11-25 第二轮：卫星也有大气，但**薄一档**（用户："卫星仍然没有大气"）
          atmo: { ...mAtmo, strength: mAtmo.strength * SYS3D_GEOM.moonAtmoScale },
          palette: m.planetColors && typeof m.planetColors === 'object' ? m.planetColors : null,
          // 卫星轨道从**放大后的母星半径**起算（+ 间隙 + 逐颗错开）——
          // 行星 ×1.55 之后还按旧公式（未放大的母星半径）会把内卫星压进球里
          orbit: bodySize + 0.72 + mi * 0.5,
          size: SYS3D_GEOM.moonSize * (0.85 + unit(`msize:${mKey}`) * 0.4) * SYS3D_GEOM.sizeExag,
          phase: unit(`mphase:${mKey}`) * Math.PI * 2,
          speed: 1.1 / (1 + mi * 0.35),
          // 自转（第三轮）：以前卫星只公转不自转，近景看是颗"不动的球"
          spin: 0.25 + unit(`mspin:${mKey}`) * 0.3,
        };
      }),
    };
  });

  const maxOrbit = bodies.reduce((m, b) => Math.max(m, b.orbit), SYS3D_GEOM.orbitBase);
  // 双星（E3，2026-10-29）：子恒星（`parentStar` 指向主星）绕主恒星转。
  // 3D 里此前只按主恒星取色 —— 双星系看起来和单星一模一样（数据在，但画不出来）。
  const companionInput = Array.isArray(input.companions) ? input.companions : [];
  const companions = companionInput.slice(0, 2).map((c, i) => ({
    id: c?.id || `companion-${i}`,
    name: c?.displayName || c?.name || `伴星${i + 1}`,
    // 伴星光谱型（双星 / 三星：伴星也有自己的牌匾与信息卡，黑洞 / 中子星判别用同一张 STAR_TYPES）
    starType: c?.starType || '',
    tint: (typeof c?.tint === 'string' && c.tint[0] === '#') ? c.tint : '#cfd8e3',
    // 伴星也按自己的恒星类型缩放（黑洞/中子星伴星不会和主序星一样大）
    radius: SYS3D_GEOM.starRadius * (0.46 - i * 0.1) * starLookFor(c?.starType || '').radius,
    orbit: SYS3D_GEOM.starRadius * (2.1 + i * 1.0),
    speed: 0.34 / (1 + i * 0.45),
    phase: unit(`companion:${c?.id || i}`) * Math.PI * 2,
  }));
  const factionName = typeof input.factionName === 'string' ? input.factionName.trim() : '';
  const factionColor = typeof input.factionColor === 'string' ? input.factionColor.trim() : '';
  return {
    star: {
      name: input.starName || '恒星',
      // 恒星本体名（主恒星节点自己的名字，如“曜川主星”）—— 画在恒星下的恒星牌匾用它；
      // `name` 是星系名（底部横幅“XX 恒星系”用），两者不是一回事，别混用。
      bodyName: (typeof input.starBodyName === 'string' && input.starBodyName.trim()) || input.starName || '恒星',
      // 主恒星节点 id + 光谱型（2027-01-02：恒星可点 → 卡片显示类型；同时供按 id 回查节点）
      id: input.starId || '__star__',
      starType: input.starType || '',
      tint: starTint,
      // 视觉半径按类型分档（2027-01-02）：白矮/中子/脉冲星小，红巨星大；黑洞稍小（吸积盘外扩）
      radius: SYS3D_GEOM.starRadius * starLookFor(input.starType || '').radius,
    },
    // 势力归属（2027-01-02 · 第 1 步铭牌重做）：星系节点的 faction → 世界 factionPalette 解析出的颜色；
    // 空名 / 空色 = 无主（铭牌用中性铜）。DOM 铭牌与边框都只读这一份，不各自再解析一遍。
    faction: { name: factionName, color: factionColor },
    companions,
    bodies,
    hasPlanets: bodies.some((b) => b.kind === 'planet'),
    maxOrbit,
    counts: {
      planets: bodies.filter((b) => b.kind === 'planet').length,
      stations: bodies.filter((b) => b.kind === 'station').length,
      dwarf: bodies.filter((b) => b.kind === 'dwarf').length,
      asteroid: bodies.filter((b) => b.kind === 'asteroid').length,
      comet: bodies.filter((b) => b.kind === 'comet').length,
      nebula: bodies.filter((b) => b.kind === 'nebula').length,
      cluster: bodies.filter((b) => b.kind === 'cluster').length,
      moons: bodies.reduce((n, b) => n + b.moons.length, 0),
    },
  };
}
