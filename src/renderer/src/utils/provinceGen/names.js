// utils/provinceGen/names.js — cells 生成省的**名字**（2026-11-29，节点二）
//
// 为什么单独一层：生成器一直叫「新省 1 / 势力 3」—— 地图上一眼就是测试数据，
// 而 `polityLabels.isPlaceholderProvinceName` 的判据里「新省份 N」这类名字会被导出链整片过滤。
// 这里给确定性、可复现、同图内不重名的中文地名；纯函数，不碰渲染 / DOM / store。
//
// 口径：
//   · 省名 = 自然/地貌字 + 聚落/地形字（青原、云岭、白水…），最多 3 字；重名时才用中字（东西南北/新故/大小）。
//   · 势力名 = 方位/古国字 + 国/朝/地理字（北梁、大夏、金城…），最多 3 字。
//   · 同一 seed 永远同一批名字（重生成/撤销重做不会换名）；不同 seed 首批不同。
//   · 规模：省 61×43 = 2,623 个两字名，不够时加 15 个中字 → 39,345 个三字名（5000 省也够）。

/** 省名首字：自然 / 地貌 / 颜色 / 动植物 */
const PROVINCE_A = [
  '青', '苍', '白', '赤', '玄', '云', '岚', '雾', '风', '霜', '雪', '月', '星', '天',
  '山', '岭', '江', '河', '湖', '海', '溪', '泉', '松', '竹', '梅', '兰', '桂', '枫',
  '桐', '石', '岩', '沙', '野', '原', '川', '泽', '洲', '浦', '湾', '关', '雁', '鹿',
  '鹤', '龙', '凤', '玉', '金', '银', '铜', '铁', '茶', '桑', '禾', '麦', '盐', '马',
  '牛', '羊', '鹰', '燕', '鸿',
];

/** 省名尾字：地形 / 聚落 / 行政 */
const PROVINCE_B = [
  '原', '野', '川', '谷', '岭', '丘', '坡', '坪', '湾', '洲', '浦', '津', '关', '城',
  '邑', '州', '郡', '府', '县', '泽', '渡', '口', '门', '台', '峰', '崖', '峡', '溪',
  '泉', '林', '甸', '屯', '营', '堡', '寨', '集', '桥', '塘', '堰', '陂', '陌', '畈',
  '坳',
];

/** 重名时插的中字（方位/新旧/大小） */
const PROVINCE_MID = ['东', '西', '南', '北', '上', '下', '新', '故', '大', '小', '中', '内', '外', '前', '后'];

/** 势力名首字：方位 / 古国 / 祥瑞 */
const POLITY_A = [
  '北', '南', '东', '西', '大', '上', '中', '玄', '苍', '赤', '白', '青', '云', '天',
  '山', '河', '江', '海', '金', '铁', '玉', '龙', '凤', '燕', '赵', '魏', '韩', '楚',
  '齐', '秦', '晋', '吴', '越', '梁', '陈', '隋', '唐', '宋', '辽', '夏', '商', '周',
  '汉', '昭', '武', '文', '景', '永', '太', '长', '安', '广', '宁', '平', '定',
];

/** 势力名尾字：政体 / 地貌 / 吉祥 */
const POLITY_B = [
  '国', '朝', '邦', '部', '州', '城', '邑', '郡', '阳', '川', '原', '陵', '丘', '阴',
  '山', '水', '门', '关', '京', '都', '安', '宁', '平', '定', '昌', '盛', '明', '光',
  '远', '清', '和', '顺', '德', '义', '兴', '隆', '泰', '康', '成', '立',
];

/** 重名时插的中字 */
const POLITY_MID = ['东', '西', '南', '北', '上', '下', '大', '小', '新', '故', '中', '内', '外'];

/** 海域名首字：方位 / 水色 / 海况 / 海兽（2026-12-19：EU4 式海省） */
const SEA_A = [
  '北', '南', '东', '西', '青', '碧', '玄', '苍', '白', '赤', '云', '雾', '风', '霜', '月', '星',
  '天', '龙', '鲸', '鲲', '鹏', '珊', '琉', '沧', '溟', '瀚', '澄', '澜', '潮', '汐', '汀', '洲',
];

/** 海域名尾字：海 / 洋 / 湾 / 峡… */
const SEA_B = ['海', '洋', '湾', '峡', '滩', '洲', '浦', '港', '澜', '汐', '溟', '泽'];

/** 重名时插的中字（远/近 + 方位/新旧） */
const SEA_MID = ['东', '西', '南', '北', '上', '下', '大', '小', '新', '故', '远', '近', '外', '内'];

/** mulberry32（与生成器其它层同款：确定性、无依赖） */
function makeRng(seed) {
  let a = (Number(seed) || 0) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pool(kind) {
  if (kind === 'sea') return { A: SEA_A, B: SEA_B, M: SEA_MID };
  if (kind === 'polity') return { A: POLITY_A, B: POLITY_B, M: POLITY_MID };
  return { A: PROVINCE_A, B: PROVINCE_B, M: PROVINCE_MID };
}

/**
 * 生成 `count` 个**互不重复**的地名。
 *
 * @param {{count:number, seed?:number, kind?:'province'|'polity'|'sea', exclude?:string[]}} o
 * @returns {string[]}
 */
export function generateNames(o = {}) {
  const count = Math.max(0, Math.floor(Number(o.count) || 0));
  const kind = o.kind === 'polity' || o.kind === 'sea' ? o.kind : 'province';
  const { A, B, M } = pool(kind);
  const rng = makeRng((Number(o.seed) || 7) + (kind === 'polity' ? 101 : (kind === 'sea' ? 211 : 0)));
  // 2026-12-23：聚落名要与省/势力/海域名并存 → 允许传 exclude（已占用的名字不算重名）
  const used = new Set(Array.isArray(o.exclude) ? o.exclude.filter((x) => typeof x === 'string') : []);
  const out = [];
  // guard：碰撞多时别死循环（上限 = 目标数 × 40；正常规模远达不到）
  const guardMax = Math.max(64, count * 40);
  for (let guard = 0; out.length < count && guard < guardMax; guard++) {
    const a = A[Math.floor(rng() * A.length)];
    const b = B[Math.floor(rng() * B.length)];
    let name = a + b;
    if (used.has(name)) {
      const m = M[Math.floor(rng() * M.length)];
      name = a + m + b;
      if (used.has(name)) continue;
    }
    used.add(name);
    out.push(name);
  }
  // 极端兜底（池子被用尽）：用「甲/乙/丙…」这种可读后缀，绝不回落成"新省 N"
  const FALLBACK = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥';
  let k = 0;
  while (out.length < count) {
    const name = `${A[k % A.length]}${B[(k * 7) % B.length]}${FALLBACK[k % FALLBACK.length]}`;
    if (!used.has(name)) { used.add(name); out.push(name); }
    k += 1;
    if (k > count * 200) break;          // 理论不可达：池子容量 ≫ 调用规模
  }
  return out;
}
