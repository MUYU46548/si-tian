// scenario/layers/labels.js 鈥?鍓ф湰瑙嗗浘鈥滄枃瀛楁爣娉ㄢ€濆眰锛圢1 鍒€ 1锛?026-10-30锛?
//
// 浠?`ScenarioMap.vue` 鎼嚭鏉ワ細**鍥涙。鏍囩鐨勭粺涓€閬胯鎺掑竷**锛堝娍鍔涘悕 / 鐪佸悕 / 鍩庨晣鍚?/ 娌冲悕锛?
// + **鍦板舰娉ㄨ**锛堝北绯绘部鑴婄嚎銆佹捣鍩熺枏鎺掋€佸钩鍘熻惤鐐癸級+ **鍓ф湰娴姩鍦板悕**銆?
//
// 杩欎竴灞傜殑涓夋潯鑰佽处锛堥兘鍐欏湪鍘熷娉ㄩ噴閲岋紝鎼繃鏉ヤ竴瀛楁湭鏀癸級锛?
//   鈶?鍥涙。鍚勭敾鍚勭殑 鈫?瀛楀帇瀛楋紱鐜板湪鍚堟垚**涓€娆℃帓甯?*锛坄utils/labelLayout.js`锛夛紝鏀句笉涓嬪氨涓嶆爣锛?
//   鈶?娌胯矾寰勬帓瀛楀湪鎬ュ集/鍥炵幆浼氭姌鎴愪竴鍥?鈫?鍏堥噺骞崇洿搴︿笌鏈€澶ц浆瑙掞紝涓嶅鐩撮€€鍥炴按骞冲瓧锛?
//   鈶?鍔垮姏鍚嶅瓧鍙锋寜**棰嗗湡灞忓箷闈㈢Н**缁欙紙EU4 鍙傝€冨浘锛氬ぇ鍥藉悕鍘嬪緱浣忓浘锛屽皬鍥藉悕涓嶅枾瀹惧ず涓伙級銆?
//
// `view` 瀛楁锛堢敱 `ScenarioMap.makeLayerView()` 鎻愪緵锛涚函鏁版嵁 + 鍑犱釜缁勪欢鍐呭垽鎹級锛?
//   w, h, px, screenToWorld(x,y), cameraX/Y/Scale
//   baseMap, terrain(鍘熷鐪佽〃), mode, selectedScenario, selectedPolity, timeline, eraIndex, date
//   showLabels/showPlaceNames/showPolityLabels/showProvinceNames/showBurgs/showNamedProvincesOnly/
//   showTerrainNames/showRiverBase
//   polityLabelSources(), polityLabelTier, mapWorldSize(), labelDetail(), labelScale()
//
// 鈿狅笍 缂撳瓨锛堟帓甯冪粨璁猴級蹇呴』**鎸夊疄渚?*锛氬畠鏄?鐩告満 + 鏁版嵁寮曠敤"鐨勫嚱鏁帮紝璺ㄥ疄渚嬪叡浜細鎷垮埌鍒汉鐨勫浘銆?

import {
  PROVINCE_LABEL_STYLE, POLITY_LABEL_STYLE, PROVINCE_NAME_MIN_SCREEN_WIDTH,
  ringAreaCentroid, labelFitsOnScreen, LABEL_MIN_AREA_PX,
} from '../../utils/polityLabels';
import { drawStyledLabel, fontString, drawTextAlongPath } from '../../utils/labelStyles';
import { layoutTextAlongPath, slicePathAroundPoint, pathLength } from '../../utils/textOnPath';
import { layoutLabels, labelRetryPasses, dropRiversCoveredBy, rectsOverlap } from '../../utils/labelLayout';
import { dropOverlaps } from '../../utils/labelEngine';
import { detailCaps, burgCapFor, rawZoomDetail, labelFontScale } from '../../utils/labelZoom';
import { protoBandForScale, protoWindowFor } from '../../utils/labelProtoTiers';
import {
  scenarioLabelTextStyle, burgLabelTextStyle, riverLabelTextStyle, terrainLabelTextStyle,
} from '../../utils/mapTextStyles';
import { collectBurgLabels, collectRiverLabels } from '../../utils/scenarioTextPlacement';
import { collectScenarioLabels, ringWorldInfo } from '../../utils/scenarioLabels';
import { autoAnnotationVisible } from '../../utils/scenarioAutoAnnotations';
import {
  planPolityShape, estimateTextWidth, spineStraightness, splitLabelLines,
  pointInRing, pointInRingFlat, distanceToRing, ringFlat, ringSignedDistanceFlat, PROVINCE_MAX_ROTATE,
  provinceGeometry, principalAxisAngle,
} from '../../utils/labelOrient';
import { provinceRings, ringPointsForRender } from '../../utils/provinceShape';

// 娌冲悕鎶娌抽亾涓嚎鐨勫睆骞曞儚绱犳暟锛氬瓧鍘嬪湪姘寸嚎涓婏紝娌虫湰韬氨鐪嬩笉娓呬簡
const RIVER_NAME_NORMAL_OFFSET = 7;

// 2026-12-19（用户：省份档永远有字）：省名常规 16~30px；只有 16px 放不下 / 被挤掉的省才允许
//   一路缩到 PROVINCE_FALLBACK_FS 当作兜底字号（大省仍按原字号规则，不受影响）。
const PROVINCE_FALLBACK_FS = 11;
// 省份档（scale ≥ 1）不再用 900px² 把看得见的小省过滤掉（只挡 0 面积的退化尖片）。
const PROVINCE_TIER_MIN_AREA_PX = 30;

// 鏂囨湰鐩掔殑 9 涓噰鏍风偣锛堝崟浣嶅潗鏍囷紝boxMargin 閲屽彧涔?hw/hh锛夈€?
// 2026-12-01锛坒it 鎻愰€燂級锛氭棫瀹炵幇姣忔 `boxMargin` 閮?new 9 涓?[dx,dy] 灏忔暟缁?鈥斺€?
// 涓€娆?fit 閲?boxMargin 浼氳璋冨崄涓囩骇锛屽厜鍒嗛厤灏辨槸鍙鐨?GC 鍘嬪姏銆?
const BOX_UNIT_PTS = Object.freeze([
  [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [0, 0],
]);

// 2026-12-26（用户口径 B）：海区（`cellsea_*`）命名只在省名档上屏，样式沿用海名的
//   浅色字 + 深色描边（在深蓝海面上读得清），字号比陆省名收小（由 planWork 按海区厚度夹住）。
const SEA_ZONE_LABEL_STYLE = Object.freeze({
  ...terrainLabelTextStyle(),
  key: 'sea-zone-name',
  fontSize: 15,
  color: '#d7e6f0',
  stroke: { enabled: true, color: 'rgba(11, 26, 40, 0.62)', width: 1.1 },
  letterSpacingEm: 0.12,
});

/** 缁欐爣绛炬牱寮忓瀛楀彿绯绘暟锛堟牱寮忓父閲忔槸 freeze 鐨勶紝鍙兘杩斿洖鏂板璞★級 */
function scaleStyle(style, k) {
  if (!style || !(k > 0) || Math.abs(k - 1) < 1e-6) return style;
  return { ...style, fontSize: (Number(style.fontSize) || 12) * k };
}

/**
 * 2026-11-30锛圗U4 寮忎竴娆″皾璇曪級锛氱渷鍚嶇鎾炲け璐ュ悗**榛樿鍙啀璇?1 杞?*锛屼粛鏀句笉涓嬬殑鐩存帴璧?
 * 16~18px 寮哄埗鍏滃簳銆傛棫 6 杞噸璇曠暀寮€鍏冲仛 A/B锛歚window.__SITIAN_LABEL_ONE_PASS__ = false`銆?
 * 鎺掑竷缁撹鏄€滅浉鏈?+ 鏁版嵁寮曠敤鈥濈殑鍑芥暟锛岃繖涓紑鍏充篃杩涚紦瀛橀敭锛堝惁鍒?A/B 浼氳鍒版棫 plan锛夈€?
 */
function labelOnePassMode() {
  return !(typeof window !== 'undefined' && window.__SITIAN_LABEL_ONE_PASS__ === false);
}

/** 灞忓箷鎶樼嚎闀垮害锛堢渷鍚嶈剨绾跨敤锛沗textOnPath` 鐨?pathLength 鍦ㄦā鍧楀锛?*/
function screenPolylineLength(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return total;
}

/** 鐪佸悕鐩存帓鐨勬棆杞細缁嗛暱鎵嶈浆銆佸す 卤45掳锛堜笌 `planProvinceShape` 鍚屽彛寰勶級 */
function provinceRotate(axis, elongation) {
  if (Number.isFinite(axis) && Number.isFinite(elongation)
    && elongation >= 1.5 && Math.abs(axis) <= Math.PI / 3) {
    return Math.max(-PROVINCE_MAX_ROTATE, Math.min(PROVINCE_MAX_ROTATE, axis));
  }
  return 0;
}

/**
 * 鏂囨湰鐩掞紙瀹?w 脳 楂?h銆佺粫涓績杞?angle锛夋槸鍚︽暣涓惤鍦ㄧ幆鍐呫€?
 * 2026-11-29锛堢敤鎴枫€屾枃瀛楀嚭鐣岋紝娌″憜鍦ㄨ嚜宸辩殑鑹插潡閲屻€嶏級锛氭尓浣嶄箣鍓嶅厛楠岀洅锛屼笉璁告尓鍒伴偦鐪佽壊鍧椾笂銆?
 */
/** 鏂囨湰鐩掞紙9 鐐癸級鍒扮幆鐨?*鏈€灏忔湁绗﹀彿杈硅窛**锛氭=鐩掑湪鐪佸唴锛岃礋=瓒婄晫銆?
 *  `flatIn`锛氱幆鐨勬墎骞虫暟缁勶紙`ringFlat` 缁撴灉锛夈€備竴娆?fit 閲屽悓涓€鐜細琚皟鍑犲崈娆★紝
 *  璋冪敤鏂癸紙`bestBoxAnchor`锛夊凡鍦ㄥ闈㈢畻濂?鈥斺€?涓嶄紶鏃堕€€鍥炴棫鐨勮嚜瑙ｇ爜锛堜笌鏃ц涓洪€愪綅涓€鑷达級銆?*/
function boxMargin(cx, cy, w, h, angle, ring, flatIn = null) {
  if (!ring || ring.length < 3) return -Infinity;
  const ca = Math.cos(angle || 0), sa = Math.sin(angle || 0);
  const hw = w / 2, hh = h / 2;
  // 2026-11-29锛堟彁閫燂級锛氱幆鍙В鐮佷竴娆★紱9 涓偣鍚勬壂涓€閬嶏紝涓嶅啀姣忔 map/filter 鍒嗛厤鏂版暟缁勩€?
  // `__SITIAN_LABEL_LEGACY_BOX__` 淇濈暀鏃ц矾寰勶紙A/B 鍚屽浘瀵规瘮鐢紝鐢熶骇涓嶈锛夈€?
  const legacy = typeof window !== 'undefined' && !!window.__SITIAN_LABEL_LEGACY_BOX__;
  const flat = legacy ? null : (flatIn || ringFlat(ring));
  let min = Infinity;
  for (let k = 0; k < BOX_UNIT_PTS.length; k++) {
    const dx = BOX_UNIT_PTS[k][0] * hw, dy = BOX_UNIT_PTS[k][1] * hh;
    const x = cx + dx * ca - dy * sa;
    const y = cy + dx * sa + dy * ca;
    let m;
    if (legacy) {
      const d = distanceToRing(x, y, ring);
      m = pointInRing(x, y, ring) ? d : -d;
    } else {
      m = ringSignedDistanceFlat(x, y, flat);
    }
    if (m < min) min = m;
  }
  return min;
}

/**
 * 缁欐枃鏈洅鎵?*鏈€闈犲唴**鐨勮惤鐐癸紙鐪佸悕涓撶敤锛?026-11-29锛夛細
 * 鍦ㄧ幆 bbox 閲?7脳7 閲囨牱 + 缁欏畾鐨勯敋鐐癸紝鍙栤€? 鐐规渶灏忚竟璺濃€濇渶澶х殑浣嶇疆銆?
 * 杈硅窛 < -1.5px 瑙嗕负鏀句笉涓嬶紙涓嶇‖濉烇級銆?
 */
function bestBoxAnchor(ring, w, h, angle, fallback, grid = 5, flatIn = null) {
  if (!ring || ring.length < 3) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  // 2026-12-01锛坒it 鎻愰€燂級锛氭湰鍑芥暟涓€娆¤閲囨牱 26 涓偣锛屾棫瀹炵幇瀵规瘡涓偣閮介噸鏂拌В鐮佺幆
  // 锛坄pointInRing` 涓€娆°€乣boxMargin` 閲?9 娆★級鈫?62 鍊欓€?fitMs 29ms 鐨勪富椤广€?
  // 鐜板湪鐜彧瑙ｇ爜涓€娆★紝閲囨牱鐐瑰鐢ㄥ悓涓€浠?flat锛沗pointInRingFlat` 涓庢棫鍒ゆ嵁閫愪綅鍚屽彛寰勩€?
  const legacy = typeof window !== 'undefined' && !!window.__SITIAN_LABEL_LEGACY_BOX__;
  const flat = legacy ? null : (flatIn || ringFlat(ring));
  // 2026-12-01锛坒it 鎻愰€燂級锛氳酱瀵归綈鐩掗兘鏀句笉杩涘寘鍥寸洅鏃讹紝鏃嬭浆鐩掓洿鏀句笉杩?鈥斺€?
  // 鐩存帴璺宠繃鏁磋疆 26 鐐归噰鏍凤紙5000 鐪佸湪鐪佸悕妗ｆ湁 67 涓€滄€庝箞缂╅兘鏀句笉涓嬧€濈殑鐪侊紝
  // 鏃у疄鐜版瘡绉嶆帓鍒楅兘鎶?26脳9 涓偣鎵竴閬嶆墠杩斿洖 null锛夈€傚垽鎹惈 -1.5px 浣欓噺锛岀粨鏋滀笌鏃у疄鐜伴€愪綅涓€鑷淬€?
  if (w > (maxX - minX) + 3 || h > (maxY - minY) + 3) return null;
  const n = Math.max(3, Math.min(11, grid));
  let bestFit = null;
  let bestCenter = null;
  const center = (fallback && Number.isFinite(fallback.x) && Number.isFinite(fallback.y))
    ? fallback : { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const consider = (x, y) => {
    if (legacy ? !pointInRing(x, y, ring) : !pointInRingFlat(x, y, flat)) return;
    const m = boxMargin(x, y, w, h, angle, ring, flat);
    if (!bestFit || m > bestFit.m) bestFit = { x, y, m };
    // 2026-11-29锛堢敤鎴枫€岄殢鏈轰涪瀛?閿欎綅銆嶏級锛氭斁寰椾笅鏃?*浼樺厛闈犺繎鐪佺殑瑙嗚涓績**锛堝唴鍒囬敋鐐癸級锛?
    // 鍒负浜嗗 1px 杈硅窛鎶婂瓧鐢╁埌鐪佽涓婏紱鏀句笉涓嬫椂鎵嶉€€鍒?杈硅窛鏈€澶?鐨勪綅缃€?
    if (m >= 0) {
      const d = (x - center.x) * (x - center.x) + (y - center.y) * (y - center.y);
      if (!bestCenter || d < bestCenter.d) bestCenter = { x, y, m, d };
    }
  };
  if (fallback && Number.isFinite(fallback.x) && Number.isFinite(fallback.y)) {
    consider(fallback.x, fallback.y);
  }
  for (let i = 0; i < n; i++) {
    const x = minX + ((maxX - minX) * (i + 0.5)) / n;
    for (let j = 0; j < n; j++) {
      const y = minY + ((maxY - minY) * (j + 0.5)) / n;
      consider(x, y);
    }
  }
  if (bestCenter) return bestCenter;
  return bestFit && bestFit.m >= -1.5 ? bestFit : null;
}

/**
 * 娌胯矾寰勬帓鍑烘潵鐨勫瓧鍦?*灞忓箷涓?*鏄惁浜掔浉鍘嬩綇锛?026-10-27锛夈€?
 *
 * 娌胯矾寰勬帹杩涗笉閲嶅彔 鈮?灞忓箷涓婁笉閲嶅彔锛氭€ュ集/鍥炵幆澶勪袱涓笉鍚屽姬闀跨殑瀛椾細钀藉埌鍚屼竴鍧楀儚绱犱笂锛?
 * 杩欐鏄€滄渤鍚?灞卞悕璇″紓鎶樺彔鈥濈殑褰㈡€併€傚垽鎹彧鐪?*闈炵浉閭?*瀛楀锛堢浉閭诲瓧鏈潵灏辫鎸ㄧ潃锛夈€?
 */
function placedCharsOverlap(placed, fontSize) {
  const list = Array.isArray(placed) ? placed : [];
  const minGap = Math.max(4, Number(fontSize || 12) * 0.5);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 2; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) < minGap) return true;
    }
  }
  return false;
}

/**
 * 2026-12-19（用户：小省“燕府”弯排两字叠成一团）：弯排候选除了“锚点在省环内”还必须
 * 满足两条：① 每个字的字盒（按自己的切线角旋转）仍落在省环里；② 相邻字盒不重叠。
 * 任一不过就回落到直排旋转 / 竖排 / 两行（旧路径与新原型共用这一份 plan 判据）。
 */
function rotatedSquareOverlap(a, sideA, angleA, b, sideB, angleB, gap = 0) {
  const ca1 = Math.cos(angleA), sa1 = Math.sin(angleA);
  const ca2 = Math.cos(angleB), sa2 = Math.sin(angleB);
  const dx = b.x - a.x, dy = b.y - a.y;
  const axes = [[ca1, sa1], [-sa1, ca1], [ca2, sa2], [-sa2, ca2]];
  for (const [ax, ay] of axes) {
    const r1 = (sideA / 2) * (Math.abs(ax * ca1 + ay * sa1) + Math.abs(-ax * sa1 + ay * ca1));
    const r2 = (sideB / 2) * (Math.abs(ax * ca2 + ay * sa2) + Math.abs(-ax * sa2 + ay * ca2));
    if (Math.abs(dx * ax + dy * ay) >= r1 + r2 + gap) return false;
  }
  return true;
}

function curvedGlyphsFit(placed, fontSize, ring, flat) {
  const list = Array.isArray(placed) ? placed : [];
  if (!list.length || !ring || ring.length < 3) return false;
  const fs = Math.max(1, Number(fontSize) || 12);
  for (const g of list) {
    const ang = Number(g.angle) || 0;
    if (boxMargin(g.x, g.y, fs, fs, ang, ring, flat) < -0.5) return false;
  }
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i], b = list[i + 1];
    if (rotatedSquareOverlap(a, fs, Number(a.angle) || 0, b, fs, Number(b.angle) || 0)) return false;
  }
  return true;
}

/**
 * 鎶婃爣绛捐惤鐐瑰す鍥炵敾甯冨唴锛?026-11-27锛孒RE 鍙傝€冨浘锛氳创杈瑰湴鍚嶈瑁佸崐鎴級銆?
 *
 * 鎺掑竷闃舵鍙寜涓栫晫鍧愭爣绠楋紝娌＄畻灞忓箷杈圭紭锛涜繖閲屽湪**鐢讳箣鍓?*鎶婅惤鐐瑰す杩涜鍙ｏ紝
 * 骞剁粰璐磋竟鐨勬棆杞瓧涓€涓洖姝ｏ紙鏂滄帓鏈€瀹规槗鍙湶鍗婃埅锛夈€傚畞鍙交寰噸鍙狅紝涔熷埆璁╁悕瀛楃己涓€鍗娿€?
 *
 * @returns {{x:number, y:number, rotate:number}} 涓栫晫鍧愭爣 + 瀹為檯鏃嬭浆瑙?
 */
function clampLabelToCanvas(view, lb, scale) {
  const s = Number(scale) || 1;
  const style = lb.style || {};
  const fs = Number(style.fontSize) || 12;
  const lines = String(lb.text || '').split('\n');
  const tw = Math.max(1, ...lines.map((t) => t.length)) * fs * 1.08;
  const fh = fs * Math.max(1, lines.length) * 1.12;
  const rot = Number(lb.rotate) || 0;
  const co = Math.abs(Math.cos(rot)), si = Math.abs(Math.sin(rot));
  const halfW = (tw / 2) * co + (fh / 2) * si;
  const halfH = (tw / 2) * si + (fh / 2) * co;
  const px = (Number(view.cameraX) || 0) + (Number(lb.wx) || 0) * s;
  const py = (Number(view.cameraY) || 0) + (Number(lb.wy) || 0) * s;
  // 瀹為檯瀛楀舰姣?`fontSize` 杩橀珮涓€鎴紙琛岄珮 1.12 + 瀛楄窛/鎻忚竟锛夛細鐣?0.9 瀛楀彿鐨勫畨鍏ㄨ竟銆?
  const pad = Math.max(6, fs * 0.9);
  // 馃敶 鍙鐞嗐€岃鐢诲竷瑁佹帀涓€鎴€嶇殑鏍囩锛氭暣鍧楅兘鍦ㄧ敾甯冨鐨勶紙鐪佸湪瑙嗗彛澶栵級**涓嶈**澶硅繘鏉?鈥斺€?
  //    閭ｄ細鎶婅鍙ｅ鐨勭渷鍚嶆嫋鍒拌竟缂樼殑娴烽潰涓婏紝鍦板悕钀藉埌娌℃湁杩欏潡鍦扮殑鍦版柟锛?026-12-05 鐪熸満鎶撳埌锛夈€?
  const left = px - halfW - pad, right = px + halfW + pad;
  const top = py - halfH - pad, bottom = py + halfH + pad;
  const intersects = right > 0 && left < view.w && bottom > 0 && top < view.h;
  if (!intersects) return { x: lb.wx, y: lb.wy, rotate: rot };
  const nearEdge = px < halfW + pad || px > view.w - halfW - pad
    || py < halfH + pad || py > view.h - halfH - pad;
  const cx = Math.min(Math.max(px, halfW + pad), Math.max(halfW + pad, view.w - halfW - pad));
  const cy = Math.min(Math.max(py, halfH + pad), Math.max(halfH + pad, view.h - halfH - pad));
  return {
    x: (cx - (Number(view.cameraX) || 0)) / s,
    y: (cy - (Number(view.cameraY) || 0)) / s,
    rotate: nearEdge ? 0 : rot,
  };
}

/**
 * 面状标签（国名 / 省名）—— 它们的“落点”应该停在自己的领土上，不能为了不出画布被拽走。
 * 城镇/首都/河名不在此列（城镇名跟着圆点、河名沿河排字，贴边夹一下是合理的）。
 */
function isAreaLabel(p) {
  return !!p && (p.kind === 'polity' || p.kind === 'province');
}

/**
 * 面状标签所属领土的环（世界坐标）：省 = 自身环；势力 = 旗下各省环的引用；缺数据 = null。
 */
function areaLabelRings(p) {
  if (!p) return null;
  if (p.kind === 'province') {
    return Array.isArray(p.ringPoints) && p.ringPoints.length >= 3 ? [p.ringPoints] : null;
  }
  if (p.kind === 'polity') {
    return Array.isArray(p.rings) && p.rings.length ? p.rings : null;
  }
  return null;
}

/** 把一个环裁到轴对齐矩形（Sutherland–Hodgman；裁剪窗口是凸的，对任意凹陷的领土都成立）。 */
function clipRingToRect(points, x0, y0, x1, y1) {
  let cur = [];
  for (const p of points || []) {
    const x = Number(p && p.x), y = Number(p && p.y);
    if (Number.isFinite(x) && Number.isFinite(y)) cur.push([x, y]);
  }
  if (cur.length < 3) return null;
  const cutX = (a, b, x) => {
    const d = b[0] - a[0];
    const t = Math.abs(d) < 1e-12 ? 0 : (x - a[0]) / d;
    return [x, a[1] + t * (b[1] - a[1])];
  };
  const cutY = (a, b, y) => {
    const d = b[1] - a[1];
    const t = Math.abs(d) < 1e-12 ? 0 : (y - a[1]) / d;
    return [a[0] + t * (b[0] - a[0]), y];
  };
  const clip = (inside, cut) => {
    if (!cur.length) return;
    const out = [];
    for (let i = 0; i < cur.length; i++) {
      const p = cur[i];
      const prev = cur[(i + cur.length - 1) % cur.length];
      const pin = inside(p), qin = inside(prev);
      if (pin) {
        if (!qin) out.push(cut(prev, p));
        out.push(p);
      } else if (qin) {
        out.push(cut(prev, p));
      }
    }
    cur = out;
  };
  clip((p) => p[0] >= x0, (a, b) => cutX(a, b, x0));
  clip((p) => p[0] <= x1, (a, b) => cutX(a, b, x1));
  clip((p) => p[1] >= y0, (a, b) => cutY(a, b, y0));
  clip((p) => p[1] <= y1, (a, b) => cutY(a, b, y1));
  return cur.length >= 3 ? cur : null;
}
/** 多边形（[[x,y],...]）的面积加权形心 */
function ringCentroid2(pts) {
  let a = 0, cx = 0, cy = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    const cr = x0 * y1 - x1 * y0;
    a += cr;
    cx += (x0 + x1) * cr;
    cy += (y0 + y1) * cr;
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sy = 0;
    for (const [x, y] of pts) { sx += x; sy += y; }
    return { area: 0, cx: sx / n, cy: sy / n };
  }
  return { area: Math.abs(a), cx: cx / (6 * a), cy: cy / (6 * a) };
}

/**
 * 文字（**按实际旋转后的矩形**，不是屏幕 AABB）的 9 个采样点是否全落在自己的领土里。
 * @param {object} p plan 条目（wx/wy/rotate/text/style）
 * @param {Function} measure 量字
 * @param {Array<Array<[number,number]>>|null} ringsOverride 用这组环代替原始领土环
 *        （给“领土被视口裁过”的可见部分用）
 * @param {number} scale 相机缩放：`measure` 给的是**屏幕 px**，环给的是**世界坐标** ——
 *        文字盒必须先除回世界单位再比对（2026-12-14 修，见函数体注释）
 */
// 可见环（可能 100+ 个）→ flat + bbox 只解一次；同一个 visRings 数组在一轮 fit 里会被
// 查几十次（fitAt 缩字循环 / 网格二分 / 最终去重），反复重建 flat 是整幅档多环国名卡顿的主因。
const ringMetaCache = new WeakMap();
function ringMetaFor(rings) {
  if (!Array.isArray(rings)) return [];
  const hit = ringMetaCache.get(rings);
  if (hit) return hit;
  const flats = [];
  for (const ring of rings) {
    if (!ring || ring.length < 3) continue;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const pt of ring) {
      const x = Number(pt[0]), y = Number(pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (Number.isFinite(minX)) flats.push({ ring, flat: null, minX, minY, maxX, maxY });
  }
  ringMetaCache.set(rings, flats);
  return flats;
}

// 2026-12-19（8000 省远看国名）：flat 改成**用到哪个环才解哪个**。
// 远看只有寥寥几个国名，却曾为每个国的两千个省环一次性建 flat → 首开 4s；bbox 预筛足够便宜，
// 只有真正罩住采样点的 1~2 个环才会解顶点。
function ringMetaFlat(f) {
  if (!f.flat) f.flat = ringFlat(f.ring);
  return f.flat;
}

function labelBoxInsideTerritory(p, measure, ringsOverride = null, scale = 1) {
  let rings = ringsOverride;
  if (!rings) {
    const raw = areaLabelRings(p);
    if (!raw) return true;              // 数据异常：不因此丢字
    rings = raw.map((r) => {
      const out = [];
      for (const q of r) {
        const x = Number(q && q.x), y = Number(q && q.y);
        if (Number.isFinite(x) && Number.isFinite(y)) out.push([x, y]);
      }
      return out;
    });
  }
  const flats = ringMetaFor(rings);
  if (!flats.length) return false;
  const m = measure(String(p.text || ''), p) || {};
  // 🔴 2026-12-14（用户 314% 批注 #1-#4「字太小」/ #5「没字」的根因）：
  //   `measure` 返回的是**屏幕 px**（标签 lockScreenSize，字号就是屏幕字号），而 `rings`
  //   与世界落点 `p.wx/wy` 都是**世界坐标** —— 旧实现把屏幕 px 直接当世界单位比，等于要求
  //   文字盒按 `scale` 倍变大：314% 时严 3.14 倍，10px 的字仍判“放不进”→ 先缩到 13px
  //   （字变小）再整条丢（没字）。实测（`build/_fit_unit.py`，同机位 314%）：野丘/凤堰/
  //   竹南峰 现状最大可放 13px，除回世界后 40px 直接放得下；江洲/沙集/赤城 现状 0（丢），
  //   修正后 22~34px 能放。缩小/丢字都是这一处混用单位造成的。
  const s = Number(scale) > 0 ? Number(scale) : 1;
  // 2026-12-17（省名 16px 可读下限 + 真实字形不越界）：`measureTextWithStyle` 给碰撞留缝
  //   宽 +6px、高 = 1.3em+2px；此前把“含留缝的外盒”当笔画也算进领土，60×66 的竹南峰
  //   3 字 16px 实际 48×17px 却被判放不下 → 缩到 13px 或整条丢。归属判定只量**真实字面**
  //   （扣掉水平 6px 留缝与约 0.24em 行距），所有 9 个采样点仍须在自己领土内。
  const fsInk = Number(p.style && p.style.fontSize) || 12;
  const w = Math.max(0, (Number(m.w) || 0) - 6) / s;
  const h = Math.max(0, (Number(m.h) || 0) - 2 - fsInk * 0.24) / s;
  if (!(w > 0) || !(h > 0)) return false;
  const cx = Number(p.wx) || 0;
  const cy = Number(p.wy) || 0;
  const rot = Number(p.rotate) || 0;
  const co = Math.cos(rot), si = Math.sin(rot);
  for (const [ux, uy] of BOX_UNIT_PTS) {
    const dx = ux * w / 2, dy = uy * h / 2;
    const wx = cx + dx * co - dy * si;
    const wy = cy + dx * si + dy * co;
    let inside = false;
    for (const f of flats) {
      // 2026-12-17（性能）：势力 = 多省并集（最大国 115 个环），原来每个角点都把全部环的
      // 几千个顶点扫一遍；加 bbox 预筛后只有真正罩住该点的 1~2 个环进入 pointInRingFlat。
      if (wx < f.minX || wx > f.maxX || wy < f.minY || wy > f.maxY) continue;
      if (pointInRingFlat(wx, wy, ringMetaFlat(f))) { inside = true; break; }
    }
    if (!inside) return false;
  }
  return true;
}

/**
 * plan 条目**真正画在哪里**（世界坐标）—— 单源：`drawPlanned` 落笔 + 下面的 `drawnLabelBox`。
 *
 * 2026-12-11 政策（用户手绘参考图：每个区域的名字必须在**区域形状内部**、居中、沿形；
 * “字乱跑”就是被夹回画布/被搬到“可见部分中心”造成的）：
 *   · **面状标签（国名/省名）不夹、不搬**：位置就是布局算出来的落点（省 = 环内最好落点，
 *     势力 = 领土形心）；放不进自己的地就缩字，缩到下限还放不进才不画（见 planWork 收口）；
 *   · 点状标签（城镇/首都）仍按旧逻辑夹回画布（它们贴着圆点，夹一下合理）。
 */
function planLabelDrawPos(view, p, scale) {
  const noDedupe = typeof window !== 'undefined' && window.__SITIAN_LABEL_NO_DEDUPE__;
  if (!noDedupe && isAreaLabel(p)) {
    return { x: Number(p.wx) || 0, y: Number(p.wy) || 0, rotate: Number(p.rotate) || 0 };
  }
  return clampLabelToCanvas(view, p, scale);
}

/**
 * 面状标签所属领土的屏幕包围盒（屏幕 px）。plan 里带 `bboxX/bboxY/bboxW/bboxH`（世界单位），
 * 由 `collectScenarioLabels` 从省环/势力聚合里带上来。缺数据返回 null（调用方按保守策略处理）。
 */
function territoryScreenBox(view, p, scale) {
  if (!isAreaLabel(p)) return null;
  const x = Number(p.bboxX), y = Number(p.bboxY);
  const w = Number(p.bboxW), h = Number(p.bboxH);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !(w > 0) || !(h > 0)) return null;
  const sx = (Number(view.cameraX) || 0) + x * scale;
  const sy = (Number(view.cameraY) || 0) + y * scale;
  return { x0: sx, y0: sy, x1: sx + w * scale, y1: sy + h * scale };
}

/**
 * plan 条目**真正画在屏幕上的矩形**（屏幕 px）—— 单源：出 plan 前的最后一道去重 + 排障 dump。
 *
 * 为什么不能直接用排布框（2026-12-11 实测，用户的“标签重叠复发第 3 次”）：
 *   `layoutLabels` 排完框之后，`drawPlanned` 在**落笔前还会调一次 `clampLabelToCanvas`**
 *   把贴边标签夹回画布。排布时两个标签是分开的，夹完可能被推到同一条边上互相压住：
 *   cells 5000/300 @0.19 实拍，排布框重叠 **0 对**、夹回画布后 **3 对**（武水/商兴、汉成/平邦、
 *   宋郡/平邦 —— 三对全在画布边缘，且都带几十到上百 px 的夹取位移）。
 *   所以“按排布框去重”永远是空转：它看不见夹取造成的重叠。这里按**最终落笔位置**算框
 *   （面状标签不夹之后，就是它们在领土里的那个位置）。
 *
 * 两类标签不按水平框算：
 *   · 河名沿河道排字（`drawRiverNameAlongPath`），落点不在 plan 的 (wx,wy) 上 → 不参与；
 *   · 省名沿脊线排字（`drawProvinceNameAlongSpine`）→ 用脊线的屏幕包围盒 + 字高兜边。
 *
 * @param {object} view 层视图（cameraX/cameraY/w/h）
 * @param {object} p plan 条目（wx/wy/style/text/lines/rotate/spine/kind）
 * @param {number} scale 当前缩放
 * @param {(text:string, cand:object)=>{w:number,h:number}} measure 量字（与排布同一份）
 * @returns {{x0:number,y0:number,x1:number,y1:number}|null} 屏幕像素矩形；null = 不参与碰撞
 */
function drawnLabelBox(view, p, scale, measure) {
  if (!p || p.kind === 'river') return null;
  if (p.kind === 'province' && Array.isArray(p.spine) && p.spine.length >= 3) {
    // 2026-12-17（验收退回图 03：#5/#9/#10 没字）：过去按**整条脊线包围盒**占位 ——
    //   一个弯曲大省的脊线框可以到 257×182px，把邻省的小字整条挤掉（`风岭`/`青南桥`
    //   在 4× 探针里就被这块假大框压到 overlap 丢弃）。实际排字只占脊线中间一段：
    //   用与 `drawProvinceNameAlongSpine` 同一份 `layoutTextAlongPath` 取真实字位，
    //   盒 = 字位外接框 ± 字高 0.75。排布/去重/命中都用这一个真实盒。
    const style = p.style || {};
    const fs = Number(style.fontSize) || 12;
    const chars = Array.from(String(p.text || ''));
    const scr = p.spine.map((q) => ({
      x: Number(view.cameraX) + (Number(q && q.x) || 0) * scale,
      y: Number(view.cameraY) + (Number(q && q.y) || 0) * scale,
    }));
    const lay = layoutTextAlongPath(String(p.text || ''), scr, {
      fontSize: fs,
      letterSpacing: 1.5,
      maxTiltDeg: 55,
      measure: (ch) => Math.max(2, (Number((measure(ch, p) || {}).w) || fs + 6) - 6),
    });
    if (lay.ok && lay.placed.length >= chars.length && lay.placed.length) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const g of lay.placed) {
        if (g.x < minX) minX = g.x;
        if (g.x > maxX) maxX = g.x;
        if (g.y < minY) minY = g.y;
        if (g.y > maxY) maxY = g.y;
      }
      const pad = Math.max(4, fs * 0.75);
      return { x0: minX - pad, y0: minY - pad, x1: maxX + pad, y1: maxY + pad };
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const q of p.spine) {
      const x = Number(view.cameraX) + (Number(q && q.x) || 0) * scale;
      const y = Number(view.cameraY) + (Number(q && q.y) || 0) * scale;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!Number.isFinite(minX)) return null;
    const pad = (Number(p.style && p.style.fontSize) || 12) * 0.75;
    return { x0: minX - pad, y0: minY - pad, x1: maxX + pad, y1: maxY + pad };
  }
  const m = measure(String(p.text || ''), p) || {};
  const w = Math.max(0, Number(m.w) || 0);
  const h = Math.max(0, Number(m.h) || 0);
  if (!(w > 0) || !(h > 0)) return null;
  const placed = planLabelDrawPos(view, p, scale);
  const cx = Number(placed.x) * scale + (Number(view.cameraX) || 0);
  const cy = Number(placed.y) * scale + (Number(view.cameraY) || 0);
  const rot = Number(placed.rotate) || 0;
  const co = Math.abs(Math.cos(rot)), si = Math.abs(Math.sin(rot));
  const bw = w * co + h * si;
  const bh = w * si + h * co;
  return { x0: cx - bw / 2, y0: cy - bh / 2, x1: cx + bw / 2, y1: cy + bh / 2 };
}

/**
 * 2026-12-30（用户口径：形状上放得下的都出，窄条不算）
 *
 * 势力名“形状上放得下”的兜底搜索：按 EU4 口径允许的排法枚举（单行 / 两行 / 随形旋转 ±45° /
 * 竖排逐字成行），字号从 fs0 往下缩到 fsMin（势力名 ≥8px），在自己可见领土内找落点。
 *
 * 口径与产品其它地方完全一致：`labelBoxInsideTerritory`（字面盒 9 点全在领土并集内）、
 * `drawnLabelBox`（去重用的屏幕落笔盒，零重叠）；找不到就返回 null（不越界、不重叠）。
 *
 * 只在“既有落点/形心/粗网格都放不下”时才会被调用，所以这里按 1px 屏幕网格细扫；
 * 先用一张领土位图（1 点 = 9 点包含的粗筛，保守膨胀一格）过滤，再对命中位用产品同一套
 * 精确 9 点判定验收，避免每个候选都去扫省环顶点。
 */
function findPolityPlacement(p, rings, scale, measure, view, fsMin, taken, skipBase) {
  const s = Number(scale) > 0 ? Number(scale) : 1;
  const text = String(p.text || '');
  const fs0 = Number(p.style && p.style.fontSize) || 12;
  const camX = Number(view && view.cameraX) || 0;
  const camY = Number(view && view.cameraY) || 0;
  const viewW = Number(view && view.w) || 0;
  const viewH = Number(view && view.h) || 0;
  const uis = Array.isArray(view && view.uiOccluders) ? view.uiOccluders : [];
  const sr = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rings || []) {
    const out = [];
    for (const q of r || []) {
      const x = camX + Number(q[0]) * s, y = camY + Number(q[1]) * s;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      out.push([x, y]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (out.length >= 3) sr.push(out);
  }
  if (!sr.length) return null;
  const flats = ringMetaFor(sr);
  if (!flats.length) return null;
  const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
  const areaPx = bw * bh;
  // 网格步长：小/中形状 1px（能放下的边界往往只有几像素宽），很大的领土才放粗
  let step = areaPx <= 4000 ? 1 : (areaPx <= 16000 ? 2 : 3);
  while ((Math.ceil(bw / step) + 1) * (Math.ceil(bh / step) + 1) > 12000) step *= 2;
  const gx0 = minX, gy0 = minY;
  const NX = Math.min(140, Math.max(2, Math.ceil(bw / step) + 1));
  const NY = Math.min(140, Math.max(2, Math.ceil(bh / step) + 1));
  // 领土位图：节点 = 网格点；保守膨胀一格（最终仍用精确判定验收）
  const mask = new Uint8Array(NX * NY);
  for (let j = 0; j < NY; j++) {
    const y = gy0 + j * step;
    for (let i = 0; i < NX; i++) {
      const x = gx0 + i * step;
      let inside = false;
      for (const f of flats) {
        if (x < f.minX || x > f.maxX || y < f.minY || y > f.maxY) continue;
        if (pointInRingFlat(x, y, ringMetaFlat(f))) { inside = true; break; }
      }
      if (inside) mask[j * NX + i] = 1;
    }
  }
  const dil = new Uint8Array(NX * NY);
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      if (!mask[j * NX + i]) continue;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj;
          if (ii >= 0 && ii < NX && jj >= 0 && jj < NY) dil[jj * NX + ii] = 1;
        }
      }
    }
  }
  // 扫描顺序：从可见领土重心向外（尽量把名字放在自己的地中间）
  let cenX = (minX + maxX) / 2, cenY = (minY + maxY) / 2;
  {
    let bestA = -1;
    for (const r of sr) {
      const c = ringCentroid2(r);
      if (c.area > bestA) { bestA = c.area; cenX = c.cx; cenY = c.cy; }
    }
  }
  const inOccluder = (x, y) => {
    for (let k = 0; k < uis.length; k++) {
      const u = uis[k];
      if (x >= u.x0 && x <= u.x1 && y >= u.y0 && y <= u.y1) return true;
    }
    return false;
  };
  const nodes = [];
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      if (!dil[j * NX + i]) continue;
      const x = gx0 + i * step, y = gy0 + j * step;
      // 2026-12-30：整块落在 UI 面板底下的节点先跳过（真被遮住的领土在可见口径下不算“放得下”）
      if (viewW > 0 && (x < 0 || y < 0 || x > viewW || y > viewH)) continue;
      if (uis.length && inOccluder(x, y)) continue;
      nodes.push({ x, y, d2: (x - cenX) * (x - cenX) + (y - cenY) * (y - cenY) });
    }
  }
  nodes.sort((a, b) => a.d2 - b.d2);
  const maskAt = (px, py) => {
    const i = Math.round((px - gx0) / step), j = Math.round((py - gy0) / step);
    if (i < 0 || i >= NX || j < 0 || j >= NY) return false;
    return !!dil[j * NX + i];
  };
  // 字号阶梯：从 fs0 往下降到 fsMin（含 fsMin）
  const sizes = [];
  for (let fs = fs0; fs >= fsMin; fs = Math.floor(fs * 0.9)) sizes.push(fs);
  if (!sizes.includes(fsMin)) sizes.push(fsMin);
  // EU4 允许的朝向：±45° 内（5° 一档；先 0 与 15°/30°/45°，再补 5°/10°/20°…），竖排只 0°
  const angles = [0, 30, -30, 15, -15, 45, -45];
  for (const d of [5, 10, 20, 25, 35, 40]) { angles.push(d, -d); }
  const variants = [];
  if (!skipBase) {
    variants.push({
      lines: Array.isArray(p.lines) && p.lines.length ? p.lines : null,
      rotate: Number(p.rotate) || 0,
    });
  }
  const two = splitLabelLines(text, Math.max(8, estimateTextWidth(text, fs0) / 2), fs0, { maxLines: 2 });
  if (Array.isArray(two) && two.length > 1) {
    for (const d of angles) variants.push({ lines: two, rotate: d * Math.PI / 180 });
  }
  for (const d of angles) variants.push({ lines: null, rotate: d * Math.PI / 180 });
  const chars = Array.from(text);
  if (chars.length > 1 && chars.length <= 5) variants.push({ lines: chars, rotate: 0 });
  const uniq = [];
  const seen = new Set();
  for (const v of variants) {
    const key = JSON.stringify(v.lines || null) + '|' + (Number(v.rotate) || 0).toFixed(4);
    if (seen.has(key)) continue;
    seen.add(key);
    uniq.push(v);
  }
  // 2026-12-30：排法在外层、字号在内层（先保主排法/两行；找到即返回），避免“每种字号都把
  //   全部 39 种排法扫一遍”的 5s 级耗时（面板遮挡后 30 个候选都会走到这里）。
  for (const v of uniq) {
    for (const fs of sizes) {
      const style = { ...p.style, fontSize: fs };
      const cand = { ...p, lines: v.lines, rotate: v.rotate, style };
      const m = measure(text, cand) || {};
      const mw = Number(m.w) || 0, mh = Number(m.h) || 0;
      if (!(mw > 0) || !(mh > 0)) continue;
      // 与 labelBoxInsideTerritory 同一个字面盒口径（扣掉水平留缝 6px、行距留白）
      const iw = mw - 6, ih = mh - 2 - fs * 0.24;
      if (!(iw > 0) || !(ih > 0)) continue;
      const co = Math.cos(v.rotate), si = Math.sin(v.rotate);
      const offs = [];
      for (const [ux, uy] of BOX_UNIT_PTS) {
        const dx = ux * iw / 2, dy = uy * ih / 2;
        offs.push([dx * co - dy * si, dx * si + dy * co]);
      }
      for (const node of nodes) {
        let ok = true;
        for (let o = 0; o < offs.length; o++) {
          if (!maskAt(node.x + offs[o][0], node.y + offs[o][1])) { ok = false; break; }
        }
        if (!ok) continue;
        const q = { ...cand, wx: (node.x - camX) / s, wy: (node.y - camY) / s };
        if (!labelBoxInsideTerritory(q, measure, rings, s)) continue;
        const box = drawnLabelBox(view, q, s, measure);
        if (!box) continue;
        // 2026-12-30（用户：不能排到面板底下去 / 也不能被画布边切掉）：整块落点盒在画布内、
        //   且不与常驻 UI 面板（历史剧本左栏）相交。
        if (viewW > 0 && (box.x0 < 0 || box.y0 < 0 || box.x1 > viewW || box.y1 > viewH)) continue;
        if (uis.length && uis.some((u) => rectsOverlap(box, u, 0))) continue;
        if (taken && taken.length && taken.some((t) => rectsOverlap(box, t, 0))) continue;
        return {
          wx: q.wx, wy: q.wy, fs, lines: v.lines, rotate: v.rotate, box,
        };
      }
    }
  }
  return null;
}

/**
 * 鍒涘缓杩欎竴灞傜殑鍥涗釜鍏ュ彛銆?*缂撳瓨鎸夊疄渚?*锛堣鏂囦欢澶?鈿狅笍锛夈€?
 */
export function createLabelLayers() {
  let planCanvas = null;
  let planCache = { refs: null, nums: null, plan: [] };
  // 2026-12-18（C 单档原型 · 省名档）：固定落点/路径 + 按档显示集与字号 + 文字预烘。
  // 只在原型可用且当前是省名档（polityLabelTier === 'province'）时接管 drawPolity；
  // 2026-12-19（A）默认启用，`window.__SITIAN_LABEL_PROTO__ === false` 可退回旧路径。
  const proto = {
    plans: new Map(),      // key -> { plan, band, canonScale, stats }
    pending: null,         // { key, band, gen, refs, nums, timer }
    lastKey: '',
    lastEntry: null,       // 最近一次就绪的档 plan：跨档构建期当占位（不空窗）
    bg: null,              // 后台邻档预建（空闲时机）：{ key, band, gen, t0, stateMs, timer, timerKind }
    currentBand: null,     // 当前档（用于后台预建结果命中/取消）
    prebuildBase: null,    // { view, band }：当前档，邻档预建的基准
    prebuildTimer: null,
    bmpCache: new Map(),   // 直排/横排整条标签位图
    glyphCache: new Map(), // 弯排逐字位图
    dumpSig: '',
    info: null,
  };
  function protoEnabled() {
    return typeof window !== 'undefined' && window.__SITIAN_LABEL_PROTO__ !== false;
  }
  function protoHasTerrain(view) {
    return !!view && Array.isArray(view.terrain) && view.terrain.length > 0;
  }
  // 2026-12-19（用户：8000 省时视野里也只有一两百个，性能账不该随总省数无限增长）：
  // 省名档的整图 canonical plan 改成**视口窗口** plan —— 只给当前视口外扩一圈（margin 0.5）
  // 的窗口建 plan，候选集来自窗口内的省，尺寸只跟屏幕与档首缩放有关，与总省数无关。
  function protoRegionFor(view, band) {
    if (!view || !band || !(band.canonical > 0)) return null;
    let cx = NaN, cy = NaN;
    try {
      if (typeof view.screenToWorld === 'function') {
        const c = view.screenToWorld(view.w / 2, view.h / 2);
        if (c) { cx = Number(c.x); cy = Number(c.y); }
      }
    } catch (_) { /* 回退到相机反算 */ }
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
      const s = Number(view.cameraScale) || 1;
      cx = (view.w / 2 - (Number(view.cameraX) || 0)) / s;
      cy = (view.h / 2 - (Number(view.cameraY) || 0)) / s;
    }
    // 2026-12-24（1218 续作）：5.0 及以上的省名档窗口收紧到 0.25 外扩。
    // 8000 省 5.0 的窗口 plan 原本 4× 视口面积（1743 条、build ~788ms / bake ~549ms）；
    // 0.25 后是 2.25× 视口面积，仍按 1/4 网格对齐且始终盖住可见矩形（单测 b8 守）。
    const margin = band.canonical >= 5 ? 0.25 : undefined;
    return protoWindowFor(view.w, view.h, cx, cy, band.canonical, margin);
  }
  const protoTerrainIndexCache = new WeakMap();
  function protoTerrainIndex(terrain) {
    if (!Array.isArray(terrain) || !terrain.length) return [];
    const hit = protoTerrainIndexCache.get(terrain);
    if (hit !== undefined) return hit;
    const out = [];
    for (const prov of terrain) {
      if (!prov) continue;
      let r0 = null;
      try { r0 = provinceRings(prov)[0]; } catch (_) { r0 = null; }
      // 2026-12-26（用户口径 B）：海区名只在省名档上屏，原型的视口窗口也必须把海区收进来。
      if (!r0 || !Array.isArray(r0.points) || r0.points.length < 3) continue;
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const q of r0.points) {
        const qx = Array.isArray(q) ? Number(q[0]) : Number(q && q.x);
        const qy = Array.isArray(q) ? Number(q[1]) : Number(q && q.y);
        if (!Number.isFinite(qx) || !Number.isFinite(qy)) continue;
        if (qx < bx0) bx0 = qx; if (qx > bx1) bx1 = qx;
        if (qy < by0) by0 = qy; if (qy > by1) by1 = qy;
      }
      if (!Number.isFinite(bx0)) continue;
      out.push({ prov, minX: bx0, minY: by0, maxX: bx1, maxY: by1 });
    }
    protoTerrainIndexCache.set(terrain, out);
    return out;
  }
  function protoProvincesInRegion(terrain, region, band) {
    if (!Array.isArray(terrain) || !region) return [];
    const pad = 160 / (band && band.canonical > 0 ? band.canonical : 1);
    const minX = region.minX - pad, maxX = region.maxX + pad;
    const minY = region.minY - pad, maxY = region.maxY + pad;
    const out = [];
    for (const it of protoTerrainIndex(terrain)) {
      if (it.maxX < minX || it.minX > maxX || it.maxY < minY || it.minY > maxY) continue;
      out.push(it.prov);
    }
    return out;
  }
  // 2026-12-18：省名几何（平滑环/OBB/内切点/脊线）预热 —— 与缩放无关，可在任意档后台分片算好，
  //   这样首次进省名档只付 layout（~0.7–1.2s），不再把 ~3s 几何一起算在档首构建里。
  const protoWarm = { terrain: null, key: '', view: null, running: false, done: false, i: 0, timer: null };
  function protoWarmChunk() {
    const p = protoWarm;
    if (!p.running || !Array.isArray(p.terrain)) return;
    const terrain = p.terrain;
    const t0 = nowMs();
    while (p.i < terrain.length && nowMs() - t0 < 6) {
      const prov = terrain[p.i++];
      if (!prov || prov.kind === 'sea') continue;
      try {
        const r0 = provinceRings(prov)[0];
        if (!r0 || r0.kind === 'sea' || !Array.isArray(r0.points) || r0.points.length < 3) continue;
        const pts = ringPointsForRender(r0);
        if (!pts || pts.length < 3) continue;
        ringWorldInfo(pts);
        principalAxisAngle(pts);
        provinceGeometry(pts);
      } catch (_) { /* 预热失败只影响首次构建耗时，不影响渲染 */ }
    }
    if (p.i < terrain.length) {
      p.timer = setTimeout(protoWarmChunk, 0);
    } else {
      p.running = false; p.done = true; p.timer = null;
      protoOverviewPrebuild();
    }
  }
  function protoWarmStart(view) {
    if (!protoEnabled() || !protoHasTerrain(view)) return;
    // 2026-12-19：进入省名档后 plan 生成器按视口窗口逐省算几何，不再额外全局预热。
    if (view.mode === 'scenario' && view.polityLabelTier === 'province' && view.showProvinceNames) {
      if (protoWarm.running) {
        if (protoWarm.timer) clearTimeout(protoWarm.timer);
        protoWarm.running = false; protoWarm.timer = null; protoWarm.terrain = null;
        protoWarm.key = ''; protoWarm.done = false; protoWarm.i = 0;
      }
      return;
    }
    const terrain = view && view.terrain;
    if (!Array.isArray(terrain) || !terrain.length) return;
    protoWarm.view = view;
    const sMin = protoTierScaleFor(terrain);
    const band = protoBandForScale(sMin, sMin);
    const region = band ? protoRegionFor(view, band) : null;
    if (!region) return;
    const key = protoObjId(terrain) + '|' + band.id + '|' + region.key;
    if (protoWarm.key === key) return;
    if (protoWarm.timer) clearTimeout(protoWarm.timer);
    protoWarm.key = key;
    protoWarm.terrain = protoProvincesInRegion(terrain, region, band);
    protoWarm.running = true;
    protoWarm.done = false;
    protoWarm.i = 0;
    protoWarm.timer = setTimeout(protoWarmChunk, 0);
  }
  // 2026-12-11：手工标签覆盖（scenario.labelOverrides，世界坐标）。键 = plan 条目的 `key`。
  // 引用一变就丢 plan 缓存（覆盖位置变了必须重算，否则拖完还画旧位置）。
  let userOverrides = null;
  let lastPlanView = null;
  function setUserLabelOverrides(map) {
    const next = map || null;
    if (next === userOverrides) return;
    userOverrides = next;
    planCache = { refs: null, nums: null, plan: [] };
    proto.plans.clear();
    proto.lastKey = '';
    proto.pending = null;
    proto.dumpSig = '';
  }

  // 2026-11-29锛堟彁閫燂級锛氶噺瀛楃粨鏋滄寜 (瀛椾綋涓? 瀛楄窛, 鏂囨湰) 缂撳瓨 鈥斺€?CJK 24MB 瀛椾綋鐨?measureText
  // 涓€娆?~0.5ms锛?5 涓渷鍚?脳 妯?绔?涓よ鍑犳。 脳 6 杞噸璇曡兘鏀掑嚭鍑犵櫨娆°€?
  const measureCache = new Map();

  function measureTextWithStyle(text, style) {
    if (!planCanvas) planCanvas = document.createElement('canvas');
    const size = Number(style && style.fontSize) || 12;
    const em = Number(style && style.letterSpacingEm);
    const key = `${fontString(style, 1)}|${em > 0 ? em : 0}|${String(text)}`;
    const hit = measureCache.get(key);
    if (hit) return hit;
    const mc = planCanvas.getContext('2d');
    mc.font = fontString(style, 1);          // 鎵€鏈夊湴鍥炬爣绛鹃兘鏄?lockScreenSize:true 鈫?灞忓箷瀛楀彿
    // 涓?`drawStyledLabel` 鍚屼竴鍙ｅ緞锛氭湁瀛楄窛灏辨妸瀛楄窛绠楄繘瀹藉害锛堝惁鍒欐帓甯冧細灏戠暀浣嶇疆銆佸瓧鍘嬪瓧锛?
    if ('letterSpacing' in mc) {
      try { mc.letterSpacing = em > 0 ? `${Math.round(size * em * 100) / 100}px` : '0px'; } catch (e) { /* 蹇界暐 */ }
    }
    // +6 / +2 鏄?*鐣欑紳**锛氱函瀛楀浼氭妸涓や釜鏍囩璐存垚涓€琛岋紝鐪嬭捣鏉ュ儚涓€涓瘝
    const out = { w: mc.measureText(String(text)).width + 6, h: size * 1.3 + 2 };
    if (measureCache.size > 6000) measureCache.clear();
    measureCache.set(key, out);
    return out;
  }

  /** C2锛氬琛屾爣绛剧殑鎺掑竷鐩掑瓙锛堟渶瀹戒竴琛?脳 琛屾暟锛涜楂樹笌 `drawStyledLabel` 鍚屼竴绯绘暟 1.12锛?*/
  function measureTextBlockWithStyle(lines, style) {
    const list = Array.isArray(lines) && lines.length ? lines : [''];
    const size = Number(style && style.fontSize) || 12;
    let w = 0;
    for (const l of list) w = Math.max(w, measureTextWithStyle(l, style).w);
    return { w, h: size * 1.3 + 2 + (list.length - 1) * size * 1.12 };
  }

  /**
   * 鍦板舰娉ㄨ鐨?*淇濈暀璧板粖**锛?026-10-27锛岀敤鎴?gap #6锛夛細灞辩郴/娴峰煙鍚嶆部鑴婄嚎鎺掞紝鍗犵殑鏄竴鏉＄嚎锛?
   * 鍒殑鏍囩鍘嬩笂鍘诲氨鐧芥帓浜嗐€傝繖閲屾妸鈥滃悕瀛楀疄闄呬細鍗犵殑閭ｄ竴娈碘€濈畻鎴愭浜ょ粰 `layoutLabels` 褰撻殰纰嶇墿銆?
   */
  /**
   * 娌宠韩閬胯鐩掞紙2026-12-05锛岀敤鎴凤細鐪佸悕鍘嬫渤锛夈€?
   *
   * 鍙粰**鐪佸悕**鐢細鎶婂綋鍓嶈鍙ｅ唴鐨勬渤鎸?~28px 涓€娈甸噰鏍锋垚钖勭洅瀛愶紙鍗婂 5px锛屾瘮娌宠韩瀹戒竴鐐癸級锛?
   * 鐪佸悕鎺掑竷鏃朵細缁曞紑杩欎簺鐩掑瓙钀界偣銆傛渤鍚?鍩庨晣鍚嶄笉鎸傚畠 鈥斺€?娌冲悕鏈潵灏辫璐寸潃娌炽€?
   *
   * 浠ｄ环锛氱洅瀛愭暟灏侀《锛坄CAP`锛夛紝692 鏉℃渤鐨勫叏閲忕嚎娈典笉浼氬叏杩涙牸瀛愩€傝鍙ｅ鎸夊睆骞曞寘鍥寸洅绮楃瓫銆?
   */
  function riverReserveBoxes(view, toScreen) {
    const out = [];
    const list = (view.baseMap && view.baseMap.rivers) || [];
    if (!list.length) return out;
    const CAP = 600;
    const stepPx = 28;
    const half = 5;
    for (const r of list) {
      if (out.length >= CAP) break;
      const pts = (r && r.points) || [];
      if (pts.length < 2) continue;
      const scr = pts.map((p) => toScreen(p.x, p.y));
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of scr) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      if (maxX < -40 || minX > view.w + 40 || maxY < -40 || minY > view.h + 40) continue;
      for (let i = 1; i < scr.length; i++) {
        const a = scr[i - 1], b = scr[i];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (!(len > 0)) continue;
        for (let d = 0; d < len; d += stepPx) {
          const t = d / len;
          const x = a.x + (b.x - a.x) * t;
          const y = a.y + (b.y - a.y) * t;
          out.push({ x0: x - half, y0: y - half, x1: x + half, y1: y + half });
          if (out.length >= CAP) return out;
        }
      }
    }
    return out;
  }

  function terrainReserveBoxes(view, style, toScreen, caps) {
    const out = [];
    const labels = (view.baseMap && view.baseMap.terrainLabels) || [];
    if (!labels.length) return out;
    const fs = Number(style && style.fontSize) || 14;
    const pad = fs * 0.7;
    for (const lb of labels) {
      const name = String((lb && lb.name) || '').trim();
      const pts = (lb && lb.points) || [];
      if (!name || !pts.length) continue;
      // 2026-12-25: only reserve boxes that will actually draw (mid = sea names only)
      const rkind = lb && lb.kind === 'sea' ? 'sea' : (lb && lb.kind === 'plain' ? 'plain' : 'range');
      if (caps && (rkind === 'sea' ? !caps.seaNames : !caps.terrainNames)) continue;
      const scr = pts.map((p) => toScreen(p.x, p.y));
      if (lb.kind === 'plain' || scr.length < 2) {
        const sp = scr[0];
        const m = measureTextWithStyle(name, style);
        out.push({
          x0: sp.x - m.w / 2 - pad, y0: sp.y - m.h / 2 - pad,
          x1: sp.x + m.w / 2 + pad, y1: sp.y + m.h / 2 + pad,
        });
        continue;
      }
      const mid = scr[Math.floor(scr.length / 2)];
      const textW = Math.max(24, measureTextWithStyle(name, style).w - 6);
      const win = slicePathAroundPoint(scr, mid, textW * 1.4);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of win) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      if (!Number.isFinite(minX)) continue;
      out.push({ x0: minX - pad, y0: minY - pad, x1: maxX + pad, y1: maxY + pad });
    }
    return out;
  }

  /** 鍥涙。鏍囩鐨勫€欓€変笌鎺掑竷缁撹锛堜笘鐣屽潗鏍囷級銆傜紦瀛橀敭 = 鐩告満鏁板€?+ 鏁版嵁寮曠敤 */
  function buildPlanState(view, opts = {}) {
    const quiet = !!opts.quiet;
    if (view.mode !== 'scenario') return { cached: true, plan: [] };
    const planT0 = (typeof performance !== 'undefined' ? performance.now() : 0);
    let tLabels = planT0;
    const baseMapRef = view.baseMap;
    const terrainRef = view.terrain;
    const burgsRef = baseMapRef?.burgs || null;
    const riversRef = baseMapRef?.rivers || null;
    const ownRef = view.selectedScenario?.ownership || null;
    // 鈿狅笍 `timeline` 蹇呴』杩涚紦瀛橀敭锛氬娍鍔?*鏀瑰悕**涓嶆敼 ownership/terrain 鐨勫紩鐢紝
    //    婕忎簡瀹冨氨浼氬嚭鐜扳€滄挙閿€鍚庣敾甯冧笂杩樻槸鏃у悕瀛椻€濓紙test_73 f3 瀹炴祴锛夈€?
    // 鈿狅笍 `terrainLabels` 鍚岀悊锛?026-10-27锛夛細瀹冧滑鐜板湪鏄?*鎺掑竷鐨勪繚鐣欏尯**锛堜細鎸姩鍒殑瀛楋級銆?
    const terrainLabelsRef = baseMapRef?.terrainLabels || null;
    // 2026-11-30锛堟帓闅滃彛锛夛細妗ｄ綅閽変綇 鈥斺€?鍥炲綊/ drill 瑕佹祴鈥滄煇妗ｄ綅 鈫?璇ュ嚭鍝嚑灞傗€濓紝
    // 鑰屾柊妗ｄ綅鎸夆€滅渷鐨勫钩鍧囧睆骞曞搴︹€濆垽锛屾棫澶瑰叿鐨勫法鍨嬬渷鍦ㄦ墍鏈夋瘮渚嬩笅閮芥槸 province銆?
    // 鐢熶骇涓嶈姝ゅ彛锛涙。浣嶉€夋嫨鏈韩鐢?`provinceLabelTierFor` + 鐪熷疄 drill 瀹堛€?
    const tierOverride = (typeof window !== 'undefined'
      && ['province', 'polity', 'abbr'].includes(window.__SITIAN_LABEL_TIER_OVERRIDE__))
      ? window.__SITIAN_LABEL_TIER_OVERRIDE__ : null;
    const tier = tierOverride || view.polityLabelTier;
    const refs = [terrainRef, burgsRef, riversRef, terrainLabelsRef, ownRef, view.selectedPolity,
      view.timeline, view.selectedScenario];
    const nums = [
      view.cameraX, view.cameraY, view.cameraScale, view.w, view.h,
      view.showLabels ? 1 : 0, view.showPlaceNames ? 1 : 0,
      view.showPolityLabels ? 1 : 0, view.showProvinceNames ? 1 : 0, view.showBurgs ? 1 : 0,
      // C3锛?026-10-29锛夛細鍙樉绀哄凡鍛藉悕鐪?鈥斺€?鎹釜寮€鍏冲氨鎹簡涓€鎵瑰€欓€夛紝蹇呴』杩涚紦瀛橀敭
      view.showNamedProvincesOnly ? 1 : 0,
      view.eraIndex, view.date, view.diffMode,
      // 妗ｄ綅涓庡瓧鍙峰繀椤昏繘缂撳瓨閿細婊氳疆璺ㄦ。鏃垛€滃€欓€夐泦/瀛楀彿鈥濋兘鍙橈紝婕忎簡灏变細鐢婚潰涓嶅姩锛堝亣"娌″弽搴?锛?
      view.labelDetail(), view.labelScale().toFixed(3), tier,
      (typeof window !== 'undefined' && window.__SITIAN_LABEL_LEGACY_BOX__) ? 1 : 0,
      // 2026-11-30锛氫竴娆″皾璇曞紑鍏充篃鏀瑰彉鎺掑竷缁撹锛屽繀椤昏繘缂撳瓨閿紙A/B 鍒囨崲鍚庤鐪熺殑閲嶆帓锛?
      labelOnePassMode() ? 1 : 0,
      // 2026-12-11：最后一道去重的 A/B 开关同样改变 plan —— 不进缓存键的话，
      // “关掉去重”会继续吃旧 plan，对照试验就成了空转。
      (typeof window !== 'undefined' && window.__SITIAN_LABEL_NO_DEDUPE__) ? 1 : 0,
      // 鍦板舰娉ㄨ鐨勪繚鐣欏尯锛堟樉绀哄紑鍏?+ 妗ｄ綅锛変篃鏀瑰彉鎺掑竷缁撹
      view.showTerrainNames ? 1 : 0,
      // 2026-12-07锛歎I 閬尅鐭╁舰鐨?*鍥涜竟鍙栨暣**涔熻杩涚紦瀛橀敭 鈥斺€?
      // 宸︽爮灞曞紑/鏀惰捣銆佺獥鍙ｇ缉鏀鹃兘浼氭敼杩欎釜鐭╁舰锛屾帓甯冪粨璁洪殢涔嬩笉鍚屻€?
      // 婕忎簡瀹冨氨浼?宸︽爮閮芥敹璧蜂簡锛屽瓧杩橀伩寮€涓€鍧楃┖姘?鎴栬€?宸︽爮灞曞紑浜嗭紝瀛楄繕鎺掑湪搴曚笅"锛堟敼浜嗘病鍙嶅簲锛夈€?
      ...(Array.isArray(view.uiOccluders) && view.uiOccluders.length
        ? view.uiOccluders.map((b) => [b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v)).join(','))
        : ['no-ui']),
    ];
    const sameRefs = planCache.refs && planCache.refs.length === refs.length
      && refs.every((r, i) => r === planCache.refs[i]);
    const sameNums = planCache.nums && planCache.nums.length === nums.length
      && nums.every((n, i) => n === planCache.nums[i]);
    if (!quiet && sameRefs && sameNums) return { cached: true, plan: planCache.plan };

    const scale = view.cameraScale;
    const W = view.w;
    const H = view.h;
    // 2026-12-11：命中测试用（点击“字”拖标签时，要拿这一帧的相机/尺度复算文字盒）
    if (!quiet) lastPlanView = { cameraX: view.cameraX, cameraY: view.cameraY, scale, W, H, plan: null };
    const detail = view.labelDetail();
    const caps = detailCaps(detail);
    // 2026-12-25（用户：首都到省名缩放挡位再显示，防止混乱）：城镇/首都名按档位判定收在 burgCapFor
    // 2026-12-27：传 `tier`（含排障口 __SITIAN_LABEL_TIER_OVERRIDE__ 钉住的档位）而不是
    // `view.polityLabelTier` —— 否则 override 钉住了省名/势力名，却钉不住城镇/首都名（test_159 红）。
    const burgCaps = burgCapFor(detail, tier);
    const fontScale = view.labelScale();
    const toScreen = (x, y) => ({ x: view.cameraX + x * scale, y: view.cameraY + y * scale });
    const tl0 = view.screenToWorld(0, 0);
    const br0 = view.screenToWorld(W, H);
    const worldRect = {
      minX: tl0.x - view.px(24), minY: tl0.y - view.px(24),
      maxX: br0.x + view.px(24), maxY: br0.y + view.px(24),
    };
    const cands = [];

    // 鈶?鐪佸悕 / 鍔垮姏鍚?
    //    馃敶 2026-10-27锛氭棫浠ｇ爜鍦ㄨ繖閲?*璺宠繃鍗犱綅鍚?*锛堢湡瀹?415 鐪佸叏鍙€滄柊鐪佷唤 N鈥濓級鈫?鏀惧ぇ鍒扮渷鍚嶆。鏃?
    //    涓€涓渷鍚嶉兘鐢讳笉鍑烘潵锛涜€岀害瀹氭槸鈥滅敾甯?鈫?淇濈暀锛屽鍑?鈫?杩囨护鈥濄€傜幇鍦ㄧ敾甯冪収绾﹀畾淇濈暀銆?
    // 鐘舵€侊細collect 缁撴灉鐣欑粰 generator 閫愬抚 fit锛?026-11-29 澧為噺 plan锛?
    let collectedLabels = null;
    if ((view.showPolityLabels || view.showProvinceNames) && terrainRef && terrainRef.length) {
      const provinces = [];
      // 2026-11-29锛?000 鎻愰€燂級锛氱渷鍚嶆。鍏堟寜**娓叉煋鐜?*鐨勫寘鍥寸洅/闈㈢Н棰勭瓫瑙嗗彛锛屽彧鎶婂彲瑙佺渷浜ょ粰
      // collectScenarioLabels銆傚繀椤荤敤 ringPointsForRender锛坈ollect 閲屼篃鏄畠锛夛紝鍚﹀垯杈圭紭鐪佷細鍥?
      // 鍘熷鐜笌骞虫粦鐜殑宸紓琚紡鎺夛紙涔嬪墠涓㈣繃 3 涓級銆傚娍鍔?绠€绉版。涓嶅仛锛屽浗鍚嶈鍏ㄥ浘棰嗗湡鑱氬悎銆?
      const provinceOnly = tier === 'province';
      for (const prov of terrainRef) {
        if (!prov) continue;
        const r0 = provinceRings(prov)[0];
        if (!r0 || !Array.isArray(r0.points) || r0.points.length < 3) continue;
        const isSea = r0.kind === 'sea';
        // 2026-12-26（用户口径 B）：海区只走省名档；中档（势力名档）仍只留大海洋名，
        //   不把 82 个海区名塞进整图。海区名与陆省名共用同一套 plan/避让/保存 key。
        if (isSea && !provinceOnly) continue;
        if (provinceOnly) {
          // 2026-12-17（首进剧本/缓慢缩放）：原先对全部 300 省先做环平滑，再做视口剔除；
          //   首次省名档会给屏外 237 省白付拉普拉斯+Chaikin。先用原始点 bbox 粗筛，再只平滑视口内。
          if (worldRect) {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const q of (r0.points || [])) {
              const qx = Array.isArray(q) ? Number(q[0]) : Number(q && q.x);
              const qy = Array.isArray(q) ? Number(q[1]) : Number(q && q.y);
              if (!Number.isFinite(qx) || !Number.isFinite(qy)) continue;
              if (qx < minX) minX = qx;
              if (qx > maxX) maxX = qx;
              if (qy < minY) minY = qy;
              if (qy > maxY) maxY = qy;
            }
            if (Number.isFinite(minX) && (maxX < worldRect.minX || minX > worldRect.maxX
              || maxY < worldRect.minY || minY > worldRect.maxY)) continue;
          }
        }
        const pts = ringPointsForRender(r0);
        if (!pts || pts.length < 3) continue;
        if (provinceOnly) {
          const info = ringWorldInfo(pts);
          if (worldRect && (info.box.maxX < worldRect.minX || info.box.minX > worldRect.maxX
            || info.box.maxY < worldRect.minY || info.box.minY > worldRect.maxY)) continue;
          // 馃敶 2026-12-03锛堢敤鎴凤細"鏂囧瓧浜掔浉閬尅"锛夛細姒傝妗ｏ紙瑙嗛噹 < 100%锛夋妸鐪佸悕鐨勯潰绉棬妲涙姮鍒?2.4 鍊嶃€?
          // 鍘熸潵 900px虏 鏀捐鐨勪竴鎵瑰皬鐪侊紝鍚嶅瓧锛堝"鏂扮渷浠?53"锛夋牴鏈涓嶈繘鐪佺晫锛屾渶鍚庡叏璧?forced
          // 鍘嬪湪涓€璧枫€傛瑙堟。搴斿綋鏄?*鍦板浘姒傛嫭**锛氬彧鏍囧ぇ鐨勶紝灏忕殑绛夋斁澶у啀鍑虹幇銆?
          const provinceTierNow = tier === 'province' && scale >= 1;
          const provMinAreaPx = (provinceTierNow ? PROVINCE_TIER_MIN_AREA_PX : LABEL_MIN_AREA_PX.province)
            * (scale < 1 ? 2.4 : 1);
          if (!labelFitsOnScreen(info.area, scale, provMinAreaPx)) continue;
        }
        provinces.push({
          id: prov.id,
          name: prov.name,
          rings: [{ kind: r0.kind, points: pts }],
          sea: isSea,
        });
      }
      const { ownerRefOf, polityOfEra } = view.polityLabelSources();
      // 2026-12-06锛氬浗鍚嶄繚搴曞彧鍦ㄢ€滃湴鍥鹃摵婊¤鍙ｂ€濈殑妗ｄ綅鍚敤銆?
      // ratio = 瑙嗗彛涓栫晫瀹?/ 鍦板浘涓栫晫瀹斤紱1.0 鈮?鏁村箙銆傜缉鍒?13% 閭ｇ ratio鈮? 鐨勬。浣嶄笉淇濆簳锛?
      // 鍚﹀垯鍗佸嚑涓浗鍚嶄細鎸ゅ湪鎸囩敳鐩栧ぇ鐨勫湴鍥句笂锛堟鏄€滀慨濂界殑鎸ゅ瓧鍙堝洖鏉モ€濓級銆?
      let labels = collectScenarioLabels({
        provinces,
        tier,
        scale,
        minAreaPx: (tier === 'province' && scale >= 1)
          ? { province: PROVINCE_TIER_MIN_AREA_PX }
          : undefined,
        ownerRefOf,
        polityOfEra,
        highlightOwnerId: view.selectedPolity?.id || null,
        rect: worldRect,
        // C3锛氬彧鏄剧ず宸插懡鍚嶇渷锛堝崰浣嶅悕鏁村眰涓嶇敾锛涘垽鎹笌瀵煎嚭閾惧悓涓€浠斤級
        skipPlaceholderProvinces: view.showNamedProvincesOnly,
        // 2026-12-17：省名几何逐省在 planWork 分帧算，collect 不再同步卡 0.1~1s。
        lazyProvinceGeometry: true,
      });
      tLabels = (typeof performance !== 'undefined' ? performance.now() : 0);
      // 2026-11-29锛圥1 瀵嗗害涓婇檺锛夛細涓€灞忔渶澶氭爣 N 涓渷鍚嶏紙鎸夐潰绉粠澶у埌灏忥級銆?
      // 5000 鐪佷竴灞忓嚑鍗冧釜鍊欓€夈€佹瘡涓兘鈥滆寰椾笅鈥濇椂锛屾帓甯冧細瀵嗗瘑楹婚夯绯婃垚涓€鐗囷紱
      // 瀹佸彲鎸夐潰绉暀 N 涓ぇ鐨勶紝鍏朵綑涓㈠純锛堢敤鎴凤細绯婃垚涓€鐗囨瘮涓嶆樉绀烘洿绯燂級銆?
      const provCands = labels.filter((l) => l.kind === 'province');
      const cap = Math.max(60, Math.min(400, Math.round((W * H) / 9000)));
      // 2026-12-19（用户：方块省里明明有空间写字却不显示，隔壁却写得下）：
      // 原型（quiet 窗口 plan）不再用“取面积最大的前 N 个”做一刀切候选上限 ——
      // 省名是否显示交给 fit/避让（写不下才不画），不许同样大小的省随机丢一半。
      if (!quiet && provCands.length > cap) {
        const keep = new Set(provCands.slice()
          .sort((a, b) => (Number(b.area) || 0) - (Number(a.area) || 0))
          .slice(0, cap));
        labels = labels.filter((l) => l.kind !== 'province' || keep.has(l));
      }
      collectedLabels = labels;
    }
    return {
      view, refs, nums, planT0, tLabels, scale, W, H, detail, caps, burgCaps, fontScale,
      toScreen, worldRect, cands, burgsRef, riversRef, collectedLabels,
      quiet,
    };
  }

  /**
   * 鎺掑竷涓讳綋锛坓enerator锛夛細鐪佸悕/鍔垮姏鍚嶉€愭潯 fit锛屾瘡 8 鏉¤鍑轰竴甯э紱
   * 鍩庨晣鍚?娌冲悕銆佷竴娆″皾璇曪紙榛樿锛?6 杞敹缂╋紙A/B 寮€鍏筹級銆佸己鍒跺厹搴曢兘鍦ㄥ悓涓€娈甸噷锛?
   * 淇濊瘉涓庢棫 getPlan 瀹屽叏鍚屽簭銆?
   */
  function* planWork(st) {
    const {
      view, scale, W, H, caps, burgCaps, fontScale, toScreen, worldRect, cands,
      burgsRef, riversRef, planT0, tLabels, refs, nums, collectedLabels, quiet,
    } = st;
    if (collectedLabels) {
      let provSeen = 0, provCurved = 0, provDropped = 0, fitForced = 0;
      for (const lb of collectedLabels) {
        if (lb.kind === 'polity' && !view.showPolityLabels) continue;
        if (lb.kind === 'province' && !view.showProvinceNames) continue;
        if (lb.kind === 'province' && lb.lazy) {
          // 2026-12-17：延迟到生成器里逐省算（yield 每省一次）。原先在 collect 里一次同步
          //   算完所有可见省（63 省 ~0.55s；300 省可达数秒），首进/缩放都会冻结主线程。
          const pts = lb.ringPoints;
          const info = ringWorldInfo(pts);
          const box = info.box;
          const axis = principalAxisAngle(pts);
          const geom = provinceGeometry(pts);
          const obb = geom.obb;
          const anchor = geom.anchor;
          lb.x = anchor.x;
          lb.y = anchor.y;
          lb.bboxX = box.minX;
          lb.bboxY = box.minY;
          lb.bboxW = box.w;
          lb.bboxH = box.h;
          lb.area = info.area;
          lb.axis = axis.angle;
          lb.elongation = axis.elongation;
          lb.obbLength = obb.length;
          lb.obbThickness = obb.thickness;
          lb.innerRadius = anchor.r;
          lb.effThickness = Math.min(obb.thickness, anchor.r * 2 * 1.8);
          lb.spine = geom.spine;
          lb.lazy = false;
        }
        const sp = toScreen(lb.x, lb.y);
        if (lb.kind === 'province') provSeen += 1;
        const seaZone = lb.kind === 'province' && !!lb.sea;
        const baseStyle = lb.kind === 'province'
          ? (seaZone ? SEA_ZONE_LABEL_STYLE : PROVINCE_LABEL_STYLE) : POLITY_LABEL_STYLE;
        let style = scaleStyle(baseStyle, fontScale);
        // 2026-11-29锛圥1锛岀敤鎴?12:42锛夛細瀛楀彿 = 鐪佺殑**灞忓箷鍘氬害**锛圤BB 娉曞悜锛壝?0.6锛岀‖鐣?16/38銆?
        // 缁嗛暱/鍑归櫡鐨勭渷涓嶅啀琚?`sqrt(闈㈢Н)` 楂樹及锛岀鐪佷篃涓嶅啀琚‖椤跺帇鎴?12px锛涙斁涓嶄笅灏变涪寮冿紙瑙佷笅锛夈€?
        let provFs = 12, provL = 0, provT = 0;
        if (lb.kind === 'province') {
          const wPx = (Number(lb.bboxW) || 0) * scale;
          const hPx = (Number(lb.bboxH) || 0) * scale;
          provL = (Number(lb.obbLength) || 0) * scale || Math.max(wPx, hPx);
          // 2026-11-29锛氭湁鏁堝帤搴︾敤 min(OBB 鍘氬害, 2脳鍐呭垏鍗婂緞) 鈥斺€?鍑瑰舰鐪佷笉鍐嶈 OBB 楂樹及鎴愬ぇ瀛?
          provT = (Number(lb.effThickness) || Number(lb.obbThickness) || 0) * scale || Math.min(wPx, hPx);
          // 2026-11-29锛堢敤鎴枫€岃澶х殑涓嶅ぇ锛岃灏忕殑涓嶅皬銆? 鏂板弬鑰冨浘 4/5锛夛細瀛楀彿鍙敱鐪佺殑灞忓箷鍘氬害鍐冲畾锛?
          // 涓婇檺 56锛堝弬鑰冨浘鏈€澶ф。鐪佸悕绾﹀崰灞忓 4~5%锛屽ぇ鐪佽鏈?50+锛夛紝涓嬮檺 16锛堢敤鎴凤細娌″瓧鐨勭渷涓嶈兘鎺ュ彈锛夈€?
          // 2026-12-03锛堢敤鎴凤細銆屽厛鎶婂湴鍥惧仛鍒拌兘鐪嬨€嶏紱`look-20261203-zoom.png` 瀹炴祴锛夛細
          //   鍘熸潵銆岀渷鍚嶅瓧鍙?= 灞忓箷鍘氬害 脳 0.62锛屼笂闄?56銆嶁€斺€?158% 妗ｄ笅澶х渷鍚嶆槸 **50px 澶у瓧**锛?
          //   妯法鍗婂潡闄嗗湴銆佸帇浣忔渤涓庨偦鐪佸悕锛屾暣寮犲浘鍍忔按鍗般€侲U4 鐨?*鐪佸悕**鏄?13~18px 鐨勫皬瀛楋紱
          //   闅忛鍦熷彉澶х殑鍙湁**鍥藉悕**锛堣涓婇潰 polity 閭ｆ锛夈€備袱澶勪竴璧锋敹锛?
          //   绯绘暟 0.62 鈫?0.45銆佷笂闄?56 鈫?30銆佷笅闄?16 鈫?13锛堜粛鏄€屽瓧鍙烽殢鐪併€嶏紝鍙槸涓嶅啀澶辨帶锛夈€?
          // 2026-12-17（验收退回图 03：该大的太大 64px、该小的小到 13px；老图 `存档1205.png`
          //   是 13~30px 的均匀档）：12-10 的 >250px 放大分支 + 12-14 的 0.55/40 上限
          //   让同屏出现 64px 与 13px 两极端。恢复老图的 0.45 / 上限 30px，下限提到 16px 可读。
          //   12-14 的“px 字盒 ÷ scale”修正保留（那是 314% 丢字的单位错误，不随字号回退）。
          // 海区名：浅色海名样式，字号比陆省名收一档（12~17px）；海区再大也不压过国名/省名。
          provFs = seaZone
            ? Math.max(12, Math.min(17, provT * 0.40))
            : Math.max(PROVINCE_FALLBACK_FS, Math.min(30, provT * 0.45));
          style = { ...(seaZone ? SEA_ZONE_LABEL_STYLE : PROVINCE_LABEL_STYLE), fontSize: provFs };
        }
        // 鍔垮姏鍚嶅瓧鍙锋寜**棰嗗湡灞忓箷闈㈢Н**缁欙紱sqrt 璁╅潰绉炕 4 鍊嶅瓧鍙锋墠缈诲€嶏紝閬垮厤纰庡浗鍚嶇硦鎴愪竴鐗?
        if (lb.kind === 'polity' && Number.isFinite(lb.area) && lb.area > 0) {
          const areaPx = lb.area * scale * scale;
          // 馃敶 2026-11-13锛?15 鐪佸疄娴嬫埅鍥撅級锛氬師涓婇檺鍙?*鍦板浘灞忓箷瀹?*鐨?6% 鍐嶅彔 96px 纭《 鈥斺€?
          //   415 鐪佸湪鏁村箙妗ｏ紙scale 0.56锛変笌鏀惧ぇ妗ｏ紙1.4锛夌畻鍑烘潵鐩存帴鍚冩弧 96px锛?
          //   鍥涗釜瀛楃殑鍔垮姏鍚嶇珫鎺掑崰鎺夊崐灞忛珮锛屾妸鐪佺晫鍜岀渷鍚嶅叏鍘嬩綇锛堢敤鎴凤細"鍦板悕鎸ゅ湪涓€璧风湅涓嶆竻"锛夈€?
          //   EU4 閭ｄ釜"澶у浗鍚嶇害鍗犲浘瀹?6%"閲忕殑鏄?*鍏ㄥ浘閾烘弧瑙嗗彛**鐨勬。浣嶏紱鎴戜滑甯哥湅鐨勬槸
          //   "鏁村箙缂╁湪瑙嗗彛閲?锛屽湴鍥惧 鈮?瑙嗗彛瀹斤紝鎸夊湴鍥惧绠?鈫?瀛楀彿闅忓湴鍥捐妯″け鎺с€?
          // 2026-12-03锛堢敤鎴凤細銆屽厛鎶婂湴鍥惧仛鍒拌兘鐪嬨€? `look-20261203-zoom.png` 瀹炴祴锛夛細
          //   48px 纭《鍦?158% 妗ｆ妸鍥藉悕鐢绘垚**婊″睆姘村嵃**锛堝洓涓瓧妯法涓ゅ潡闄嗗湴銆佽繕鍘嬩綇鐪佸悕锛夛紝
          //   鑰?EU4 鎴愬浘涓婂ぇ鍥藉悕绾﹀崰鍥惧 **2.8%**锛?080 鈫?30px锛夈€備袱澶勪竴璧锋敹锛?
          //   纭《 48 鈫?30銆侀潰绉郴鏁?0.38 鈫?0.30銆佷笅闄?20 鈫?16锛堢鍥藉悕浠嶈鑳借锛夈€?
          // 2026-12-06锛堢敤鎴凤細銆屽彧鏈変腑闂撮偅寮犲媺寮鸿兘鐪嬶紝鑰屼笖宸緱杩滐紱鍙傝€冨浘宸茬粡寰堝浜嗐€嶏級锛?
          //   鎸?`refs/src/20261129-03-eu4-杩滄。鍥藉悕.png`锛?259 瀹斤級瀹炴祴锛屽ぇ鍥藉悕绾﹀崰鍥惧
          //   **5~6%**锛堝崱鏂拏鍒╀簹/鍖堢墮鍒?60~75px锛夛紝涓嶆槸 12-03 璁扮殑 2.8%銆?0px 鐩稿綋浜?
          //   鍙傝€冨浘鐨勪竴鍗婏紝鎵€浠ユ暣骞呮。鐨勫浗鍚嶈璧锋潵鍍忔敞閲娿€佷笉鍍忓浗鍦熷悕銆?
          //   涓婇檺鎶埌 52锛?1080 鐨?4.8%锛夛紝浠嶅彈 `byArea`锛堥鍦熷帤搴︼級涓?`byFit`锛堝 鈮?棰嗗湡 90%锛夌害鏉熴€?
          // 2026-12-10（用户：「你看EU4怎么处理字号变化」，参考 `refs/src/20261210-01` 印度图）：
          // 实测 1920 宽下大国名“德里”约 120px = 6.25% 屏宽，“孟加拉”约 80px = 4.2%，
          // “梅瓦尔”约 60px = 3.1% —— 字号随国土屏上尺寸变化，大国就是大字。
          // 旧上限 52（1080 的 4.8%）把大国的字压成小字；上限提到 68（6.3%），保留 byArea/byFit 约束。
          const baseCap = Math.max(18, Math.min(86, W * 0.08));
          // 2026-12-15（回归红 test_149/159/73 的根因）：2026-12-13 `3ff8968` 落盘时混进来的
          //   `bigCap`（W*0.18=194px，随面积再放大到 260）违背 2026-12-10 定的「国名上限 86px」：
          //   巨省夹具里“甲国”变成 395×255px（[312,115,768,370]），撞上地形注记硬保留区
          //   [484,168,596,194] 被 layout 整条丢掉（test_159 mid）；同样挡住首都名（test_149）、
          //   两势力名互压丢一个（test_73）。恢复 86 上限 —— 面积仍按 byArea/byFit 增长，封顶 86。
          const cap = baseCap;
          const byArea = Math.max(16, Math.min(cap, Math.sqrt(Math.max(1, areaPx)) * 0.30));
          // 馃敶 2026-11-28锛氳繕瑕?*鏀惧緱涓?* 鈥斺€?瀛楀 鈮?棰嗗湡灞忓箷鐩村緞鐨?90%锛?
          //    鍚﹀垯闈㈢Н缁欑殑澶у瓧鍙蜂細鎾戝嚭鐪佺晫銆佸帇浣忛偦鍥藉悕锛?000 鐪佸疄娴嬫埅鍥撅級
          const chars = Array.from(String(lb.text || '')).length;
          const byFit = Math.sqrt(Math.max(1, lb.area)) * scale * 0.9 / Math.max(1, chars);
          style = { ...style, fontSize: Math.min(cap, Math.max(12, Math.min(byArea, byFit)) * fontScale) };
        }
        // C2锛氳秴澶у浗鍚嶆部棰嗗湡涓昏酱鎺掋€佽秴瀹芥姌涓よ
        // 2026-11-29锛圥1/P2锛夛細鐪佸悕鍏堣瘯**娌胯剨绾垮集鎺?*锛堟槑鏄惧集鎵嶇敤锛夛紝鍐嶇洿鎺?绔栨帓/涓よ锛?
        // 閮借涓嶄笅灏?**涓㈠純** 鈥斺€?鐢ㄦ埛鎷嶆澘锛氬畞鍙皯鏍囷紝涓嶈绯婃垚涓€鐗囥€?
        let shape = null;
        let curved = false;
        let provPlacements;
        let anchorX = sp.x, anchorY = sp.y;
        if (lb.kind === 'polity' && Number.isFinite(lb.area) && lb.area > 0) {
          // 2026-12-07（用户批注「文字越界 / 金原反而写不下」）：
          // 可用宽度原来一律用 `sqrt(面积) * 0.92` —— 那是"把国土当正方形"的估法，
          // 对方形国土恰好偏小（sqrt 是内切口径），两个字的国名被误判要折行；
          // 折成两行后**高度翻倍**，于是越出国土 —— 屏幕上就是"本该写下的字反而写不下"。
          // 现在有真实包围盒就用它（留 8% 内边距），没有才回退到旧的 sqrt 估法。
          const bw = Number(lb.bboxW) > 0 ? Number(lb.bboxW) * scale : 0;
          const maxW = bw > 0 ? bw * 0.92 : Math.sqrt(lb.area) * scale * 0.92;
          shape = planPolityShape({
            text: lb.text,
            fontSize: style.fontSize,
            maxWidthPx: maxW,
            axis: lb.axis,
            elongation: lb.elongation,
          });
          // 2026-12-15（回归红 test_73 f2「甲午王朝」被左侧面板的硬保留区 [6,6,250,439] 整条拦掉）：
          //   国名先试正中；放不下时给几个**同字号的小步挪位**（左右/上下各一档），让 layout 能绕开
          //   面板与地形保留区而不是整条丢。挪完仍要过 fitArea 的「字盒 9 点在自己领土里」。
          if (!provPlacements) {
            const fsz = Number(style.fontSize) || 20;
            provPlacements = [
              { dx: 0, dy: 0 },
              { dx: fsz * 1.6, dy: 0 }, { dx: -fsz * 1.6, dy: 0 },
              { dx: fsz * 2.6, dy: 0 }, { dx: -fsz * 2.6, dy: 0 },
              { dx: 0, dy: fsz * 1.4 }, { dx: 0, dy: -fsz * 1.4 },
            ];
          }
        } else if (lb.kind === 'province') {
          const chars = Array.from(String(lb.text || ''));
          const textW = estimateTextWidth(lb.text, provFs);
          const ringScreen = Array.isArray(lb.ringPoints) && lb.ringPoints.length >= 3
            ? lb.ringPoints.map((p) => toScreen(p.x, p.y)) : null;
          // 2026-12-01锛坒it 鎻愰€燂級锛氬睆骞曠幆鍙В鐮佷竴娆★紝浜ょ粰 bestBoxAnchor / boxMargin 澶嶇敤
          const ringScreenFlat = ringScreen ? ringFlat(ringScreen) : null;
          const spineScreen = Array.isArray(lb.spine) && lb.spine.length >= 3
            ? lb.spine.map((p) => toScreen(p.x, p.y)) : null;
          // 鈶?寮帓锛氳剨绾挎槑鏄句笉鐩淬€佸闀裤€侀€愬瓧閮借惤鍦ㄧ渷鍐?
          if (ringScreen && spineScreen && spineStraightness(spineScreen) < 0.96) {
            const spineLen = screenPolylineLength(spineScreen);
            if (spineLen >= textW * 1.08) {
              const lay = layoutTextAlongPath(lb.text, spineScreen, {
                fontSize: provFs,
                letterSpacing: 1.5,
                maxTiltDeg: 55,
                measure: (ch) => Math.max(2, measureTextWithStyle(ch, style).w - 6),
              });
              const inside = lay.placed.length === chars.length
                && lay.placed.every((p) => (ringScreenFlat
                  ? pointInRingFlat(p.x, p.y, ringScreenFlat)
                  : pointInRing(p.x, p.y, ringScreen)));
              if (lay.ok && inside && curvedGlyphsFit(lay.placed, provFs, ringScreen, ringScreenFlat)) {
                shape = { lines: null, rotate: 0 };
                curved = true;
                provCurved += 1;
                const mid = spineScreen[Math.floor(spineScreen.length / 2)];
                anchorX = mid.x; anchorY = mid.y;
              }
            }
          }
          if (!shape) {
            // 2026-11-29锛堢敤鎴枫€岃澶х殑涓嶅ぇ锛岃灏忕殑涓嶅皬銆嶃€岀帀涓樺皬涓€鐐瑰啀绔栨帓銆嶃€屾枃瀛楀嚭鐣屻€嶏級锛?
            // 瀛楀彿鎸夌渷缁欙紱姣忕鎺掑垪閮芥壘**鏂囨湰鐩掓渶闈犲唴**鐨勮惤鐐癸紙bestBoxAnchor锛夛紝鏀句笉涓嬪氨鎹笅涓€绉嶏細
            // 鐩存帓 鈫?绔栨帓锛堢缉鍒扮渷瀹借兘鏀句笅锛屸墺18px锛夆啋 涓よ锛堝悓鏍风缉锛夆啋 涓㈠純銆?
            const place = (cand, fs) => {
              const lines = Array.isArray(cand.lines) && cand.lines.length ? cand.lines : [lb.text];
              const boxW = Math.max(...lines.map((l) => estimateTextWidth(l, fs)));
              const boxH = Math.max(1, lines.length) * fs * 1.12;
              return bestBoxAnchor(ringScreen, boxW, boxH, cand.rotate || 0,
                { x: anchorX, y: anchorY }, 5, ringScreenFlat);
            };
            let at = null;
            // 鈶?鐩存帓锛氫粠鐪佺粰鐨勫瓧鍙峰線涓嬭瘯锛?*鍏堜繚妯帓**锛堝弬鑰冨浘閲岀粷澶у鏁扮渷鍚嶆槸妯?鏂滅殑锛夛紝
            //    缂╁埌 0.68脳 鎴?24px 杩樻斁涓嶄笅鎵嶈浆绔栨帓銆?
            if (!shape) {
              let fsH = provFs;
              const fsMin = Math.max(PROVINCE_FALLBACK_FS, provFs * 0.68);
              while (fsH >= fsMin && !shape) {
                const tw = estimateTextWidth(lb.text, fsH);
                if (tw <= provL * 0.95 && fsH * 1.15 <= provT) {
                  const cand = { lines: null, rotate: provinceRotate(lb.axis, lb.elongation) };
                  at = place(cand, fsH);
                  if (at) {
                    provFs = fsH;
                    style = { ...style, fontSize: provFs };
                    shape = cand;
                    anchorX = at.x; anchorY = at.y;
                  }
                }
                if (!shape) fsH *= 0.85;
              }
            }
            // 鈶?绔栨帓锛堢獎鐪侊細缂╁皬 + 绔栨帓锛涙寜瀹為檯鐩掑舰**閫愭。缂╁埌鑳芥斁**锛屼笉鏄彧璇曟渶澶у瓧鍙凤級
            if (!shape) {
              let fsV = Math.min(provFs, provT * 0.9, provL / (chars.length * 1.12));
              while (fsV >= PROVINCE_FALLBACK_FS && !shape) {
                const cand = { lines: chars, rotate: 0 };
                at = place(cand, fsV);
                if (at) {
                  provFs = fsV;
                  style = { ...style, fontSize: provFs };
                  shape = cand;
                  anchorX = at.x; anchorY = at.y;
                } else {
                  fsV *= 0.8;
                }
              }
            }
            // 鈶?涓よ锛堝悓鏍烽€愭。缂╋級
            if (!shape) {
              let fsL = Math.min(provFs, provT);
              while (fsL >= PROVINCE_FALLBACK_FS && !shape) {
                const two = splitLabelLines(lb.text, provL * 0.95, fsL, { maxLines: 2 });
                if (two.length > 1) {
                  const cand = { lines: two, rotate: 0 };
                  at = place(cand, fsL);
                  if (at) {
                    provFs = fsL;
                    style = { ...style, fontSize: provFs };
                    shape = cand;
                    anchorX = at.x; anchorY = at.y;
                  }
                }
                if (!shape) fsL *= 0.85;
              }
            }
            if (!shape) {
              // 2026-11-29锛堢敤鎴凤細娌″瓧鐨勭渷涓嶈兘鎺ュ彈锛涙祴璇?鏉傚浘涓嶅嚭绌虹渷锛夛細16px 涔熻涓嶄笅鐨勶紝
              // 鎸?16px 寮鸿缁欎竴涓惤鐐癸紙鍙兘鍘嬪嚭鐪佺晫锛夛紱甯冨眬鎾炰簡鐢?getPlan 鐨?forced 鍏滃簳銆?
              provFs = PROVINCE_FALLBACK_FS;
              style = { ...style, fontSize: PROVINCE_FALLBACK_FS };
              shape = { lines: null, rotate: 0 };
              fitForced += 1;
            }
          }
          // 2026-11-29锛堢敤鎴枫€岄殢鏈轰涪瀛椼€嶏級锛氬湪鏈€浣宠惤鐐瑰懆鍥寸粰鍑犱釜**楠岃繃鍦ㄧ渷鍐?*鐨勫皬姝ユ尓浣嶏紝
          // 璁?layoutLabels 鍦ㄦ挒鍒板埆鐨勬爣绛炬椂鑳藉井璋冿紝鑰屼笉鏄暣鏉′涪鎺夈€?
          if (!curved && shape && ringScreen) {
            const lines = Array.isArray(shape.lines) && shape.lines.length ? shape.lines : [lb.text];
            const boxW = Math.max(...lines.map((l) => estimateTextWidth(l, provFs)));
            const boxH = Math.max(1, lines.length) * provFs * 1.12;
            const ang = shape.rotate || 0;
            const offs = [
              [0, 0],
              [0, -provFs * 0.6], [0, provFs * 0.6],
              [-provFs * 0.8, 0], [provFs * 0.8, 0],
            ];
            const valid = offs.filter(([dx, dy]) => boxMargin(
              anchorX + dx, anchorY + dy, boxW, boxH, ang, ringScreen, ringScreenFlat) >= -1.5);
            if (valid.length > 1) {
              provPlacements = valid.map(([dx, dy]) => ({ dx, dy }));
            }
          }
        }
        cands.push({
          id: lb.kind + ':' + lb.text,
          // 2026-12-11：稳定 key（势力 = era|owner；省 = 省 id）—— 手工标签覆盖按它落库
          key: lb.key || null,
          // 2026-12-17：合并“同一势力跨 era”的同名国名后，兼容旧 era 落库的手工覆盖 key
          overrideKeys: Array.isArray(lb.keyAliases) ? lb.keyAliases : null,
          kind: lb.kind,          // 'province' | 'polity'
          text: lb.text,
          x: anchorX, y: anchorY,
          style,
          highlight: lb.highlight,
          lines: shape ? shape.lines : null,
          rotate: shape && shape.rotate ? shape.rotate : 0,
          spine: curved ? lb.spine : null,
          // 2026-12-11：领土包围盒原点/尺寸（世界单位）—— 夹回画布后要验“字还在不在自己国土上”
          bboxX: lb.bboxX, bboxY: lb.bboxY, bboxW: lb.bboxW, bboxH: lb.bboxH,
          // 领土的环（世界坐标）：省 = 自身环；势力 = 旗下各省环的引用。字盒 9 点要全在环内。
          ringPoints: lb.ringPoints || null,
          rings: lb.rings || null,
          // 鍔垮姏鍚?鐪佸悕鏄?*闈㈢姸澶у瓧**锛氬煄甯傚渾鐐逛笉璇ユ妸瀹冩尅鎺夛紙EU4 閲屽浗鍚嶇洿鎺ュ帇鍦ㄥ煄甯備笂锛?
          ignoreSoftObstacles: true,
          // 2026-12-15：国名可压过**软**保留区（地形注记走廊；省名/城镇名/河名照旧让开 —— test_162 守）
          ignoreTerrainReserve: lb.kind === 'polity',
          // 2026-11-29锛氳惤鐐圭敱 bestBoxAnchor 閫夛紱鍙︾粰鍑犱釜楠岃繃鍦ㄧ渷鍐呯殑灏忔鎸綅锛堥槻鎾炰涪锛?
          placements: provPlacements,
        });
        // 2026-12-17：每候选都让出一次。原来每 8 个才 yield，单候选冷算 8~16ms 时
        //   一帧块会到 80~140ms（120% 实测 maxMs 133）；每候选 yield 后块 ≤ 单候选成本。
        yield;
      }
      // 鎺掗殰鍙ｏ紙鍙鎽樿锛夛細杩欎竴妗ｇ湅鍒板嚑涓渷鍚嶃€佸嚑涓蛋寮帓銆佸嚑涓涓㈠純
      if (!quiet && typeof window !== 'undefined') {
        window.__SITIAN_LABEL_STATS__ = {
          tier: view.polityLabelTier, provinces: provSeen, curved: provCurved,
          dropped: provDropped, fitForced,
          candidates: cands.filter((c) => c.kind === 'province').length,
          polityCandidates: cands.filter((c) => c.kind === 'polity').length,
        };
      }
    }
    // 鈶?鍩庨晣鍚嶏紙鍦嗙偣鍙充晶浼樺厛锛屾斁涓嶄笅鎹㈠乏/涓?涓嬶紱鍦嗙偣鏈韩鏄殰纰嶇墿锛?
    if (!quiet && typeof window !== 'undefined') {
      window.__SITIAN_LABEL_BURGDBG__ = {
        capsBurgs: burgCaps, showPlaceNames: !!view.showPlaceNames, showBurgs: !!view.showBurgs,
        burgsLen: burgsRef ? burgsRef.length : 0,
      };
    }
    if (burgCaps >= 0 && view.showPlaceNames && view.showBurgs && burgsRef && burgsRef.length) {
      for (const lb of collectBurgLabels(burgsRef, { tier: burgCaps, rect: worldRect })) {
        if (!quiet && typeof window !== 'undefined') {
          window.__SITIAN_LABEL_BURGDBG__.collected = (window.__SITIAN_LABEL_BURGDBG__.collected || 0) + 1;
        }
        const sp = toScreen(lb.x, lb.y);
        const r = (lb.capital ? 5.5 : 2.5) * 1.4;   // 灞忓箷鍍忕礌锛氬渾鐐?鏄熸爣鍗婂緞 + 浣欓噺
        cands.push({
          id: 'burg:' + lb.id,
          kind: lb.capital ? 'capital' : 'town',
          text: lb.name,
          x: sp.x, y: sp.y,
          style: scaleStyle(burgLabelTextStyle({ capital: lb.capital }), fontScale),
          placements: [
            { mode: 'right', gap: r }, { mode: 'left', gap: r },
            { mode: 'above', gap: r }, { mode: 'below', gap: r + 2 },
            { mode: 'right', gap: r, dy: -11 }, { mode: 'left', gap: r, dy: 11 },
          ],
          obstacles: [{ x0: sp.x - r, y0: sp.y - r, x1: sp.x + r, y1: sp.y + r }],
        });
      }
    }

    // 鈶?娌冲悕锛堣创娌充笂鏂癸紝鍏舵涓嬫柟 鈥斺€?娌冲悕鍘嬫渤鏄渶闅捐鐨勪竴绉嶏級
    if (!quiet && typeof window !== 'undefined') {
      window.__SITIAN_LABEL_RIVERDBG__ = {
        capsRivers: caps.rivers, showPlaceNames: !!view.showPlaceNames,
        showRiverBase: !!view.showRiverBase, riversLen: riversRef ? riversRef.length : 0,
      };
    }
    if (caps.rivers >= 0 && view.showPlaceNames && view.showRiverBase && riversRef && riversRef.length) {
      for (const lb of collectRiverLabels(riversRef, { tier: caps.rivers, rect: worldRect })) {
        if (!quiet && typeof window !== 'undefined') {
          window.__SITIAN_LABEL_RIVERDBG__.collected = (window.__SITIAN_LABEL_RIVERDBG__.collected || 0) + 1;
        }
        const sp = toScreen(lb.x, lb.y);
        cands.push({
          id: 'river:' + lb.id,
          kind: 'river',
          text: lb.name,
          x: sp.x, y: sp.y,
          style: scaleStyle(riverLabelTextStyle(), fontScale),
          placements: [{ mode: 'above', gap: 5 }, { mode: 'below', gap: 5 }, { mode: 'right', gap: 7 }],
          // 娌冲悕娌挎渤锛氭帓甯冨彧鍐冲畾鈥滄斁鍦ㄥ摢涓€娈垫渤閬撻檮杩戔€濓紝瀹為檯钀藉瓧娌挎姌绾挎帓锛坉rawRiverNameAlongPath锛?
          path: lb.path || null,
        });
      }
    }

    // C2锛氬琛屾爣绛炬寜**鍧?*閲忥紙鏈€瀹戒竴琛?脳 琛屾暟锛夛紝鍚﹀垯鎺掑竷浼氬皯鐣欎竴琛岀殑楂樺害銆佷袱琛屽瓧浜掔浉鍘?
    const measure = (text, cand) => (cand && Array.isArray(cand.lines) && cand.lines.length > 1
      ? measureTextBlockWithStyle(cand.lines, cand.style)
      : measureTextWithStyle(text, cand.style));
    const tFit = (typeof performance !== 'undefined' ? performance.now() : 0);
    // 2026-11-29锛?.2脳 涓㈠瓧锛夛細杈圭紭鐪佸彧闇蹭竴鍗婃椂鏍囩涓績鍙兘钀藉湪 6px 鍐呰竟璺濆 鈫?
    // 鏃?bounds 浼氭妸瀹冩暣鏉′涪锛涙斁瀹?80px锛屽厑璁哥敾鍒板睆骞曞锛坈anvas 鑷繁瑁侊級銆?
    const bounds = { minX: -80, minY: -80, maxX: W + 80, maxY: H + 80 };
    // 2026-12-15（回归红 test_159/73）：地形注记走廊对大标签是**软**保留区 ——
    // 国名/省名（`ignoreSoftObstacles`）可以压过山系名（国名优先级最高，EU4 里国名压在一切上面）；
    // 城镇名/河名照旧让开。面板（uiOccluders）仍是硬保留区，不会被压（12-07 修过的“字排在面板下”）。
    const reserve = (view.showTerrainNames && (caps.terrainNames || caps.seaNames))
      ? terrainReserveBoxes(view, scaleStyle(terrainLabelTextStyle(), fontScale), toScreen, caps)
        .map((b) => ({ ...b, softForArea: true }))
      : [];
    // 馃敶 2026-12-07锛堢敤鎴凤細銆屽乏鏍忔尅浣忎簡涓€澶х墖锛屾牴鏈涓嶆竻銆嶏級锛?
    // 娴湪鐢诲竷涓婄殑 UI 闈㈡澘锛堛€屽巻鍙插墽鏈€嶅乏鏍忥級浼?*鐩栦綇**搴曚笅鐨勭渷鍚?鈥斺€?鎺掑竷鏃朵笉鐭ラ亾瀹冨湪閭ｅ効锛?
    // 浜庢槸鎶婂瓧鎺掕繘鍘伙紝灞忓箷涓婂氨鏄?鍗婇€忔槑闈㈡澘涓嬮潰鍘嬬潃涓€鍫嗚涓嶅嚭鐨勫瓧"銆?
    // 缁勪欢鐨?`buildLayerView` 鎶婅繖涓煩褰㈡敞杩涙潵锛堝眰涓嶆懜 DOM锛屽彧鍚?view 瀛楁锛夈€?
    // 娉細杩欐槸**杞伩璁?*鈥斺€旈潰鏉垮悗闈㈡湰鏉ュ氨娌℃湁鍙鐨勫湴鏂癸紝鎺掑埌閭ｅ効绛変簬鐧芥帓銆?
    const uiBoxes = Array.isArray(view.uiOccluders) ? view.uiOccluders : [];
    if (uiBoxes.length) reserve.push(...uiBoxes);
    // 2026-12-30（用户：字不能排到面板底下去 / 也不能被画布边切掉）：落点盒必须整块在画布内，
    //   且不压住常驻 UI 面板（历史剧本左栏 = view.uiOccluders）。layout 阶段用 reserve 绕开，
    //   后面的 fitArea / 收口挪位也必须守同一条，否则字会跑回面板下或贴着画布边被裁。
    const boxVisibleOnCanvas = (b) => !!b
      && b.x0 >= 0 && b.y0 >= 0 && b.x1 <= W && b.y1 <= H
      && !uiBoxes.some((u) => rectsOverlap(b, u, 0));
    // 2026-12-05锛堢敤鎴凤細鐪佸悕鍘嬫渤锛夛細鎶婂彲瑙佹渤韬噰鏍锋垚钖勭洅瀛愶紝鎸傚埌**鐪佸悕鍊欓€?*鐨?obstacles 涓?鈥斺€?
    // 鍙鐪佸悕缁曞紑娌筹紝娌冲悕/鍩庨晣鍚?鍥藉悕涓嶅彈褰卞搷锛堟渤鍚嶆湰鏉ュ氨璇ヨ创鐫€娌筹級銆?
    const riverBoxes = riverReserveBoxes(view, toScreen);
    if (riverBoxes.length) {
      for (const c of cands) {
        if (c.kind !== 'province') continue;
        c.obstacles = c.obstacles ? c.obstacles.concat(riverBoxes) : riverBoxes;
      }
    }
    // 绗竴閬嶏細鎸夌渷缁欑殑瀛楀彿鎺掋€傝涓嶄笅鐨勭渷鍚嶏紙= 鐢ㄦ埛鐪嬪埌鐨勨€滈殢鏈轰涪瀛椻€濓級杩?*缂╁皬閲嶈瘯**锛?
    // 鍙缉琚涪鐨勯偅鎵广€佸凡鏀句笅鐨勫ぇ瀛椾笉鍔ㄣ€?
    // 2026-11-30锛圗U4 寮忎竴娆″皾璇曪級锛氶粯璁?*鍙噸璇?1 杞?*锛屼粛鏀句笉涓嬬殑鐩存帴璧颁笅闈㈢殑寮哄埗鍏滃簳銆?
    // 5000 鐪佸疄娴?6 杞嚑涔庝笉鏀规斁涓嬬巼锛屽彧鏄妸 plan CPU 鎽婂埌澶氬抚锛沗__SITIAN_LABEL_ONE_PASS__=false`
    // 鎭㈠鏃?6 杞紝渚涘悓鍥?A/B銆?
    const tLayout0 = (typeof performance !== 'undefined' ? performance.now() : 0);
    // 2026-12-07（用户批注：「文字贴过紧」×2 处，指省名）：① 原来 `pad: 1` —— 两框之间只留 1px，
    // 屏幕上两个省名几乎挨在一起，读起来是一坨。改成 `pad: 4`（每边约 4px 净空）。
    // 代价必须说清：留缝变大 → 能放下的省名会变少（部分转 forced，而 forced 现在有重叠检查，
    // 撞了就丢弃）。这与 2026-12-03 定的"装不下就不标"一致，但**确实会让可见省名减少** ——
    // 若用户觉得少太多，`__SITIAN_LABEL_PAD__` 可以临时退回。
    const labelPad = (typeof window !== 'undefined' && Number.isFinite(window.__SITIAN_LABEL_PAD__))
      ? Math.max(0, Number(window.__SITIAN_LABEL_PAD__))
      : 4;
    const blockDbg = (!quiet && typeof window !== 'undefined' && window.__SITIAN_LABEL_PLAN_DUMP__) ? [] : null;
    if (blockDbg) window.__SITIAN_LABEL_BLOCKDBG__ = blockDbg;
    const placed0 = layoutLabels(cands, {
      measure, bounds, pad: labelPad, reserve,
      onBlocked: blockDbg ? (c, box, e, pidx) => {
        const rb = (b) => b ? [Math.round(b.x0), Math.round(b.y0), Math.round(b.x1), Math.round(b.y1)] : null;
        blockDbg.push({
          kind: c.kind, text: String(c.text || '').slice(0, 10),
          fs: Number(c.style && c.style.fontSize) || 0, try: pidx,
          box: rb(box), blocker: { tag: e.tag, obs: e.obs, soft: e.soft, box: rb(e.b) },
        });
      } : undefined,
    });
    const layout0Ms = (typeof performance !== 'undefined' ? performance.now() : 0) - tLayout0;
    const dropDbgOn = typeof window !== 'undefined' && !!window.__SITIAN_LABEL_DEBUG_DROP__;
    const placed0Prov = placed0.filter((p) => p.kind === 'province').length;
    let placedAll = placed0;
    let remaining = cands.filter((c) => c.kind === 'province' && !placed0.some((p) => p.id === c.id));
    const onePass = labelOnePassMode();
    const maxRetryPasses = labelRetryPasses(onePass);
    let retryPasses = 0;
    const tRetry0 = (typeof performance !== 'undefined' ? performance.now() : 0);
    for (let pass = 0; pass < maxRetryPasses && remaining.length; pass++) {
      yield;
      retryPasses += 1;
      for (const c of remaining) {
        yield;
        const fs = Number(c.style && c.style.fontSize) || 20;
        // 2026-12-05锛堢敤鎴凤細灏忕渷鍚嶈鎸ゆ病 / 閿欎綅锛夛細鍘熸潵缂╁埌 18px 灏卞仠锛屾斁涓嶄笅鍙兘"寮鸿鍘嬪湪钀界偣"
        // 鈫?涓€鍫?16~18px 鐨勫瓧浜掔浉鍘嬬潃锛岃璧锋潵鏃㈠儚涓簡瀛楀張鍍忔爣閿欎簡鐪併€傜幇鍦ㄧ缉鍒?**11px** 鍐嶅仠锛?
        // 灏忕渷瀹佸彲瀛楀皬锛屼篃瑕佸悇鑷珯绋筹紙EU4 鐨勫皬閭︿篃鏄皬瀛楋紝涓嶆槸涓€鍧級銆?
        // 2026-12-17：省名重试不再跌破 16px（可读下限，与 fitArea/最终收口一致）
        const retryMin = c.kind === 'province' ? PROVINCE_FALLBACK_FS : 11;
        c.style = { ...c.style, fontSize: Math.max(retryMin, fs * 0.85) };
      }
      // 宸叉斁涓嬬殑妗嗘槸纭繚鐣欏尯锛涚粰缂╁皬鍚庣殑鐪佸悕鐣?2px 閲嶅彔浣欓噺锛堟鍐呯缉 2px 鍐嶅綋闅滅锛?
      const obstacles = placedAll.map((p) => p.box).filter(Boolean)
        .map((b) => ({ x0: b.x0 + 2, y0: b.y0 + 2, x1: b.x1 - 2, y1: b.y1 - 2 }))
        .filter((b) => b.x1 > b.x0 && b.y1 > b.y0);
      const extra = layoutLabels(remaining, {
        // 5.2脳 涓㈠瓧锛氱缉灏忓悗浠嶆挒鐨勶紝鍏佽 2px 閲嶅彔锛堝弬鑰冨浘鍚屽昂搴︿篃鏄揣璐存帓锛涙瘮鏁存潯娑堝け濂斤級
        measure, bounds, pad: -2, reserve: reserve.concat(obstacles),
      });
      if (!extra.length) break;
      const extraIds = new Set(extra.map((p) => p.id));
      placedAll = placedAll.concat(extra);
      remaining = remaining.filter((c) => !extraIds.has(c.id));
    }
    const retryMs = (typeof performance !== 'undefined' ? performance.now() : 0) - tRetry0;
    const afterRetryProv = placedAll.filter((p) => p.kind === 'province').length;
    const placed = placedAll;
    // 2026-11-29锛堢敤鎴凤細娌″瓧鐨勭渷涓嶈兘鎺ュ彈锛夛細缂╁埌 18px 浠嶆挒鐨勭渷鍚?*寮哄埗鏀惧湪钀界偣**锛堝厑璁稿帇瀛楋級锛?
    // 涓嶅啀鏁存潯涓€傛斁鍦?plan 閲屻€佷笉杩?layout 鐨勭鎾炶〃 鈥斺€?鍙奖鍝嶈繖鍑犳潯锛屼笉浼犳煋宸叉帓濂界殑銆?
    // 2026-11-30锛堜竴娆″皾璇曪級锛氬彧缂╄繃 1 杞椂瀛楀彿杩樺彲鑳芥槸 30~48px锛岀洿鎺ュ己鍒朵細鍘嬩綇涓€鐗囷紝
    // 缁熶竴鍘嬪埌 16~18px锛堟棫 6 杞矾寰勬湰鏉ヤ篃浼氱缉鍒拌繖涓尯闂达級锛涘叧鎺夊紑鍏虫椂淇濇寔鏃у彛寰勩€?
    const forced = [];
    // 🔴 2026-12-11（用户：“标签重叠…这是复发（至少第三次）”）：
    //   `hits()` 原来只跟 `placedAll`（**主排布**）比，而 forced 落下的标签**没有回写进碰撞表** ——
    //   于是“兜底队列里的相邻两条”可以互相压在一起。补 `forcedBoxes` 台账（这一段是对的），
    //   但**不是** 0.19 档实拍那三对的成因：那里 forced 省名整层被 overviewDrop 跳过，
    //   三对是国名（polity）在“夹回画布”时被推到同一条边上（见下面 §最后一道统一去重）。
    const forcedBoxes = [];
    // 馃敶 2026-12-03锛堢敤鎴凤細"鏂囧瓧浜掔浉閬尅"锛夛細姒傝妗?*涓嶅啀**鎶婅涓嶄笅鐨勭渷鍚嶅己鍒跺鍥炶惤鐐广€?
    // 鍘熸潵 remaining 閲岀殑鐪佸悕涓€寰?forced 鍒?16~18px锛?娌″瓧鐨勭渷涓嶈兘鎺ュ彈"锛?026-11-29 瀹氱殑锛夛紝
    // 72 涓渷鍦?fit 妗ｆ牴鏈笉鍙兘閮借涓?鈫?灞忓箷涓婃槸涓€鍧ㄩ噸鍙犲瓧銆傜幇鍦ㄦ槸鍦板浘姒傛嫭锛?
    // 姒傝妗ｈ涓嶄笅灏变笉鏍囷紙鏀惧ぇ鍒?100% 浠ヤ笂鍐嶆寜鑰佸彛寰勫己鍒讹紝閭ｆ椂鐨勫瘑搴︽槸鍚堢悊鐨勶級銆?
    const overviewDrop = scale < 1;
    // 2026-12-07锛堢敤鎴凤細銆屽乏鏍忔尅浣忎簡涓€澶х墖锛屾牴鏈涓嶆竻銆嶏級锛歚forced` 鍏滃簳**涓嶇湅 reserve**
    // 锛堝畠鏈潵灏变笉杩涚鎾炶〃锛夛紝鎵€浠ュ乏鏍忓簳涓嬬殑鐪佸悕鐓ф牱琚杩涘幓 鈥斺€?灞忓箷涓婃槸涓€鍫嗚涓嶅嚭鐨勫瓧銆?
    // 鍒ゆ嵁锛氳惤鐐逛腑蹇冭惤鍦?UI 閬尅鍖洪噷 鈫?涓嶅己濉炪€傜悊鐢卞緢鐩存帴锛?*闈㈡澘鐩栦綇鐨勫湴鏂癸紝
    // 鎺掍簡涔熻涓嶅嚭鏉?*锛屽杩涘幓鍙槸鐧藉崰涓€涓悕棰濄€佽繕鎸＄潃鐪熸鑳界湅瑙佺殑鍚嶉銆?
    // 鍙 UI 閬尅鐢熸晥锛堝湴褰㈡敞璁?娌崇殑 reserve 涓嶅姩锛岄偅浜涙槸"鍐呭"灞傞潰鐨勮浣嶏紝瑙勮寖涓嶅悓锛夈€?
    //
    // 鈿狅笍 鍧愭爣绯伙細`c.x / c.y` **宸茬粡鏄睆骞曞潗鏍?*锛堝€欓€夊湪 691/722/742 琛屽氨鏄敤 toScreen 寤虹殑锛夛紝
    // 鎵€浠ヨ繖閲岀洿鎺ユ瘮锛屼笉瑕佸啀鍑?cameraX 鈥斺€?鎴戠涓€娆″氨鍐欓敊浜嗭紝澶氬噺浜嗕竴娆★紝
    // 杩囨护鏉′欢姘歌繙涓嶆垚绔嬨€佽〃鐜版垚"鏀逛簡瀹屽叏娌″弽搴?銆?
    const inUiBox = (sx, sy) => uiBoxes.some((b) => sx >= b.x0 && sx <= b.x1 && sy >= b.y0 && sy <= b.y1);
    for (const c of remaining) {
      yield;
      if (overviewDrop && c.kind === 'province') continue;
      if (uiBoxes.length && inUiBox(c.x, c.y)) continue;
      const curFs = Number(c.style && c.style.fontSize) || 18;
      // 2026-11-30 A/B 瀹炴祴锛氬集鎺掔渷鍚嶏紙spine锛夎鍘嬪埌 18px 鍚庯紝鑴婄嚎鎺掍笉涓嬩細閫€鍥炴按骞冲皬瀛?
      // 锛堛€屽窛钀ャ€嶄粠娌胯剨绾跨殑澶у瓧鍙樻垚 16px 妯帓锛夈€傚集鎺掔殑鍑犱綍鏈韩宸查獙璇佸湪鐪佸唴锛屼繚鐣?0.85脳 瀛楀彿
      // 娌胯剨绾跨敾锛涘彧鏈夌洿鎺?绔栨帓/涓よ鐨勫け璐ヨ€呮墠鍘嬪埌 16~18px銆?
      const hasSpine = Array.isArray(c.spine) && c.spine.length >= 3;
      const forcedMin = c.kind === 'province' ? PROVINCE_FALLBACK_FS : 13;
      const forcedFs = onePass
        ? (hasSpine ? Math.max(18, curFs) : Math.max(forcedMin, Math.min(16, curFs)))
        : Math.max(forcedMin, Math.min(16, curFs));
      // 馃敶 2026-12-07锛堢敤鎴风湅鍥撅細銆屾矙娓?/ 娌欐触 / 娉藉潯 涓変釜瀛楀彔鐫€銆嶏級锛?
      // forced 鍏滃簳**涓嶈繘纰版挒琛?*锛屾墍浠ュ畠浠箣闂淬€佷互鍙婁笌宸叉斁涓嬬殑鏍囩涔嬮棿浼氫簰鐩稿帇銆?
      // 浠ュ墠鍙湁"姒傝妗ｄ涪瀛?杩欎竴閬撻椄锛坰cale < 1锛夛紝鏀惧ぇ妗ｅ叏璧?forced 鈫?涓€鍧ㄩ噸鍙犲瓧銆?
      // 鐜板湪鐨勫彛寰勶細**鍏堣涓€姝ワ紝鍐嶅喅瀹氳涓嶈纭** 鈥斺€?
      //   鈶?涓庡凡鏀句笅鐨勬閲嶅彔 鈫?鍏堢缉涓€绾у瓧鍙凤紙脳0.8锛夊啀閲忎竴娆★紱
      //   鈶?杩樻挒 鈫?鏀惧純杩欎竴鏉★紙瀹佸彲涓嶆爣锛屼篃涓嶅彔鐫€鐢伙級銆?
      // 杩欎笌 2026-11-29銆屾病瀛楃殑鐪佷笉鑳芥帴鍙椼€嶅啿绐侊紝浣嗛偅鏉＄殑鍚庢灉姝ｆ槸鐢ㄦ埛鐜板湪鐪嬪埌鐨勫彔瀛楋紱
      // 2026-12-03 宸茬粡鍦ㄦ瑙堟。鏀硅繃锛?瑁呬笉涓嬪氨涓嶆爣"锛夛紝杩欓噷鎶婂畠鎺ㄥ箍鍒版墍鏈夋。浣嶃€?
      const mkBox = (fs) => {
        const st = { ...c.style, fontSize: fs };
        const m2 = measure(String(c.text || ''), { ...c, style: st }) || {};
        const w2 = Math.max(0, Number(m2.w) || 0);
        const h2 = Math.max(0, Number(m2.h) || 0);
        if (!(w2 > 0) || !(h2 > 0)) return null;
        return { x0: c.x - w2 / 2, y0: c.y - h2 / 2, x1: c.x + w2 / 2, y1: c.y + h2 / 2 };
      };
      const hits = (box) => box && (placedAll.some((p) => p.box && rectsOverlap(box, p.box, 0))
        || forcedBoxes.some((b) => rectsOverlap(box, b, 0)));
      const box0 = mkBox(forcedFs);
      let usedFs = forcedFs;
      let usedBox = box0 && !hits(box0) ? box0 : null;
      if (!usedBox) {
        const floorFs = c.kind === 'province' ? PROVINCE_FALLBACK_FS : 11;
        for (let f = Math.floor(forcedFs * 0.85); f >= floorFs; f = Math.floor(f * 0.85)) {
          const bx = mkBox(f);
          if (bx && !hits(bx)) { usedBox = bx; usedFs = f; break; }
        }
      }
      if (!usedBox) continue;
      forcedBoxes.push(usedBox);
      forced.push({
        kind: c.kind,
        key: c.key || null,
        overrideKeys: Array.isArray(c.overrideKeys) ? c.overrideKeys : null,
        text: c.text,
        style: { ...c.style, fontSize: usedFs },
        highlight: !!c.highlight,
        wx: (c.x - view.cameraX) / scale,
        wy: (c.y - view.cameraY) / scale,
        lines: c.lines || null,
        rotate: c.rotate || 0,
        spine: c.spine || null,
        path: null,
        forced: true,
      });
    }
    // 2026-12-06锛堢敤鎴疯鍐?#5锛氣€滀紭鍏堜繚鐪佸悕锛屾渤鍚嶅彲浠ラ殣钘忊€濓級锛氬己鍒跺厹搴曠殑鐪佸悕涓嶈繘纰版挒琛紝
    // 鎵€浠ュ畠鍙兘姝ｅ帇鐫€涓€鏉″凡缁忔斁涓嬬殑娌冲悕銆傝繖閲屾妸琚畠鍘嬩綇鐨勬渤鍚嶅墧鎺?鈥斺€?涓嶅洖鎺ㄧ渷鍚嶏紝涔熶笉鍔ㄥ埆鐨勬。銆?
    const forcedProvinceBoxes = [];
    for (const f of forced) {
      if (f.kind !== 'province') continue;
      const m = measure(String(f.text || ''), f) || {};
      const fw = Math.max(0, Number(m.w) || 0);
      const fh = Math.max(0, Number(m.h) || 0);
      if (!(fw > 0) || !(fh > 0)) continue;
      const cx = view.cameraX + f.wx * scale;
      const cy = view.cameraY + f.wy * scale;
      forcedProvinceBoxes.push({
        x0: cx - fw / 2, y0: cy - fh / 2, x1: cx + fw / 2, y1: cy + fh / 2,
      });
    }
    const placedFinal = dropRiversCoveredBy(placed, forcedProvinceBoxes);
    if (dropDbgOn) {
      window.__SITIAN_LABEL_PROTO_STATS__ = {
        provinceCands: cands.filter((c) => c.kind === 'province').length,
        placed0Prov, afterRetryProv, forcedProv: forced.filter((f) => f.kind === 'province').length,
        remainingProv: remaining.filter((c) => c.kind === 'province').length,
        retryPasses,
      };
    }
    // 5.2脳 涓㈠瓧璇婃柇锛氭帓甯冮樁娈靛埌搴曚涪浜嗗灏戠渷鍚嶏紙cands 鈫?placed锛屽惈寮哄埗鏀惧叆鐨勶級
    if (!quiet && typeof window !== 'undefined' && window.__SITIAN_LABEL_STATS__) {
      const pc = cands.filter((c) => c.kind === 'province').length;
      const pp = placedFinal.filter((p) => p.kind === 'province').length;
      window.__SITIAN_LABEL_STATS__.placed = pp + forced.length;
      window.__SITIAN_LABEL_STATS__.layoutDropped = Math.max(0, pc - pp - forced.length);
      window.__SITIAN_LABEL_STATS__.forced = forced.length;
      window.__SITIAN_LABEL_STATS__.riversHiddenByProvince = placed.length - placedFinal.length;
      window.__SITIAN_LABEL_STATS__.onePass = onePass ? 1 : 0;
      window.__SITIAN_LABEL_STATS__.retryPasses = retryPasses;
      window.__SITIAN_LABEL_STATS__.layout0Ms = Math.round(layout0Ms * 10) / 10;
      window.__SITIAN_LABEL_STATS__.retryMs = Math.round(retryMs * 10) / 10;
    }
    const plan = placedFinal.map((p) => ({
      kind: p.kind,
      key: p.key || null,     // 手工标签覆盖的落库键（见 planWork 里的 applyOverrides）
      overrideKeys: Array.isArray(p.overrideKeys) ? p.overrideKeys : null,
      text: p.text,
      style: p.style,
      highlight: !!p.highlight,
      wx: (p.cx - view.cameraX) / scale,
      wy: (p.cy - view.cameraY) / scale,
      lines: p.lines || null,
      rotate: p.rotate || 0,
      spine: p.spine || null,
      path: p.kind === 'river' ? (p.path || null) : null,
      // 2026-12-11：领土包围盒（世界单位）随 plan 带上 —— 收口处要验“夹完还在不在自己国土上”
      bboxX: p.bboxX, bboxY: p.bboxY, bboxW: p.bboxW, bboxH: p.bboxH,
      // 领土的环（世界坐标）：字盒 9 点必须全落在里面（省=自身环；势力=旗下各省环之一）
      ringPoints: p.ringPoints || null,
      rings: p.rings || null,
    }));
    plan.push(...forced);
    // 2026-12-30（EU4 口径 S1=A）：layout 阶段没放下的**势力名候选**（例如被大国名的大盒子挡住
    //   的梁州）不再直接消失 —— 送进最后收口：`fitArea` 缩字 / 在自己领土内网格找落点，仍须
    //   9 点在领土内、且与已放标签不重叠（S2=A）。`remaining` 只收省名，这里单独补势力名一层。
    {
      const placedId = new Set(placedFinal.map((p) => p.id).filter(Boolean));
      const placedKey = new Set(placedFinal.map((p) => p.key).filter(Boolean));
      for (const c of cands) {
        if (c.kind !== 'polity') continue;
        if (c.id && placedId.has(c.id)) continue;
        if (c.key && placedKey.has(c.key)) continue;
        plan.push({
          kind: 'polity', key: c.key || null, overrideKeys: c.overrideKeys || null,
          text: c.text, style: c.style, highlight: !!c.highlight,
          wx: (c.x - view.cameraX) / scale, wy: (c.y - view.cameraY) / scale,
          lines: c.lines || null, rotate: c.rotate || 0, spine: c.spine || null,
          bboxX: c.bboxX, bboxY: c.bboxY, bboxW: c.bboxW, bboxH: c.bboxH,
          rings: c.rings || null, ringPoints: c.ringPoints || null,
          ignoreSoftObstacles: true, ignoreTerrainReserve: true,
        });
      }
    }
    if (!quiet && typeof window !== 'undefined') {
      // 2026-12-15（排障）：候选里有、但最终 plan 里没有的（按 kind|text 比对）——
      // 非省候选（capital/town/river/polity）被 layout 丢掉时没有任何记录，只能靠这个查。
      const keptSig = new Set(plan.map((p) => String(p.kind) + '|' + String(p.text)));
      const droppedCands = [];
      for (const c of cands) {
        const sig = String(c.kind) + '|' + String(c.text);
        if (keptSig.has(sig)) continue;
        droppedCands.push({ kind: c.kind, id: c.id, text: String(c.text || '').slice(0, 12),
          x: Math.round(c.x), y: Math.round(c.y), fs: Number(c.style && c.style.fontSize) || 0 });
      }
      window.__SITIAN_LABEL_DROPPED__ = droppedCands;
      window.__SITIAN_LABEL_DIAG2__ = {
        ui: uiBoxes.map((b) => [Math.round(b.x0), Math.round(b.y0), Math.round(b.x1), Math.round(b.y1)]),
        reserve: reserve.length,
        placed: placedFinal.map((p) => ({ kind: p.kind, text: String(p.text || '').slice(0, 12),
          box: p.box ? [Math.round(p.box.x0), Math.round(p.box.y0), Math.round(p.box.x1), Math.round(p.box.y1)] : null })),
      };
    }
    // 2026-12-11：手工标签覆盖优先 —— 用户拖过的位置/角度直接落位，跳过自动收口（用户说了算）。
    if (userOverrides) {
      for (const p of plan) {
        let ov = p.key ? userOverrides[p.key] : null;
        if (!ov && Array.isArray(p.overrideKeys)) {
          for (const k of p.overrideKeys) {
            if (k && userOverrides[k]) { ov = userOverrides[k]; break; }
          }
        }
        if (!ov) continue;
        if (Number.isFinite(Number(ov.x))) p.wx = Number(ov.x);
        if (Number.isFinite(Number(ov.y))) p.wy = Number(ov.y);
        if (ov.rotate !== null && ov.rotate !== undefined && Number.isFinite(Number(ov.rotate))) {
          p.rotate = Number(ov.rotate);
        }
        p.userPlaced = true;
      }
    }
    // 🔴 2026-12-11（用户：“标签重叠…这是复发（至少第三次）”“文字还在满屏幕到处乱飞”）：
    //   **最后一道收口**，做两件事（都在“真正画出来的矩形”上判，`drawnLabelBox()` 与
    //   `drawPlanned` 的落笔位置同源）：
    //   ① 面状标签（国名/省名）**夹回画布之后必须还在自己的领土包围盒里**。旧行为是夹完就画：
    //      大势力的落点在画布外，字被拽到画布边上 —— 可能落到海上或邻国，就是用户说的“乱飞”；
    //      排布框本来不叠，夹完才会叠（实测：排布框重叠 0 对 → 夹回画布后 3 对）。
    //      注意不是“一夹就丢”：只露一部分、但字夹完仍落在自己国土上的（示例世界 105% 的汉顺），
    //      照常画 —— 小挪一下还在自己的地上，不叫乱飞。
    //   ② 剩下的按优先级（国名 > 省名 > 首都 > 城镇；河名沿河排字，不参与）去重，
    //      剔掉落笔矩形仍相交的低优先级标签。算法仍只有一份：`utils/labelEngine.js#dropOverlaps`。
    //   A/B 开关：`window.__SITIAN_LABEL_NO_DEDUPE__ = true` 整体退回旧行为（全夹 + 不去重），
    //   只用于同机位对照，生产不设。
    if (typeof window === 'undefined' || !window.__SITIAN_LABEL_NO_DEDUPE__) {
      const boxes = new Map();
      const kept0 = [];
      const droppedDiag = ((!quiet || dropDbgOn) && typeof window !== 'undefined' && window.__SITIAN_LABEL_PLAN_DUMP__) ? [] : null;
      if (droppedDiag) window.__SITIAN_LABEL_DROPPED__ = droppedDiag;
      const noteDrop = (p, why) => {
        if (!droppedDiag) return;
        droppedDiag.push({
          text: String(p.text || '').slice(0, 12), kind: p.kind, why,
          fs: Number(p.style && p.style.fontSize) || 0,
          wx: Number(p.wx) || 0, wy: Number(p.wy) || 0,
          tbox: (() => { const t = territoryScreenBox(view, p, scale); return t ? [t.x0, t.y0, t.x1, t.y1] : null; })(),
        });
      };
      // 参考图口径（用户 2026-12-11 手绘：每个区域的名字必须在**区域形状内部**、居中、沿形；
      // 放不进就缩字，缩到下限还放不进才不画）。**不夹回画布、不搬到画布边上**。
      // 领土被视口裁掉一部分时，落点取“可见那块领土”的形心（不是整个领土的形心、更不是
      // 视口中心）—— 字永远在**看得见的那块自己的地**里。
      // 2026-12-15：网格兜底的预算（每次 plan 最多 8 个标签；全图缩放时绝大多数被 bbox 上限挡掉）
      // 2026-12-17：8 → 16。省名改成 16px 可读下限后，锚点放不下的窄/凹省更需要网格找点；
      // 仍按“只给放不进且 bbox 上限更大”的标签发放，并有上限防 5000 省退化。
      let gridBudget = 16;
      const fitArea = (p) => {
        const fs0 = Number(p.style && p.style.fontSize) || 12;
        // 省名不再一路缩到 10~13px（用户：小地名太小、看不清）；可读下限 16px。
        // 势力名保留原本的 10px 下限（小国在整幅档可以小，但要能放下）。
        const fsMin = p.kind === 'province'
          ? Math.max(PROVINCE_FALLBACK_FS, Math.ceil(fs0 * 0.25))
          : Math.max(8, Math.ceil(fs0 * 0.25));   // 2026-12-30 EU4 口径 S2=A：势力名下界 8px（原 10）
        // 可见视口的世界矩形
        const vx0 = (0 - view.cameraX) / scale, vx1 = (W - view.cameraX) / scale;
        const vy0 = (0 - view.cameraY) / scale, vy1 = (H - view.cameraY) / scale;
        const rawRings = areaLabelRings(p);
        let visRings = null;
        if (rawRings) {
          visRings = [];
          for (const r of rawRings) {
            const c = clipRingToRect(r, vx0, vy0, vx1, vy1);
            if (c) visRings.push(c);
          }
          if (!visRings.length) return null;      // 领土完全不在视口里 → 不画
        }
        // 2026-12-15（卡 #3 川川 13px / #6 茶崖 无字）：**可诊断**——上一轮加兜底时读不到
        // “fit 试了哪些点、每个点缩到几号字、为什么不算”，只能猜，结果整版回滚。
        // 这里把每一次 fitAt 的输入/结果记进 `window.__SITIAN_LABEL_FITDBG__[text]`（只在排障口开时）。
        const dbgOn = (!quiet && typeof window !== 'undefined' && window.__SITIAN_LABEL_FITDBG__) ? window.__SITIAN_LABEL_FITDBG__ : null;
        const dbgTgt = (!quiet && typeof window !== 'undefined' && window.__SITIAN_LABEL_FITDBG_TARGETS__) || null;
        const wantDbg = !!dbgOn && (!Array.isArray(dbgTgt) || dbgTgt.indexOf(String(p.text || '')) >= 0);
        const dbg = wantDbg ? {
          text: String(p.text || ''), kind: p.kind, fs0, lines: Array.isArray(p.lines) ? p.lines.length : 0,
          rotate: Number(p.rotate) || 0, orig: [Number(p.wx) || 0, Number(p.wy) || 0],
          rings: visRings ? visRings.length : 0, ringBBox: null, tries: [], result: null,
        } : null;
        if (dbg && visRings) {
          let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (const r of visRings) for (const q of r) {
            if (q[0] < bx0) bx0 = q[0];
            if (q[0] > bx1) bx1 = q[0];
            if (q[1] < by0) by0 = q[1];
            if (q[1] > by1) by1 = q[1];
          }
          dbg.ringBBox = [Math.round(bx0), Math.round(by0), Math.round(bx1), Math.round(by1)];
          dbgOn[String(p.text || '')] = dbg;
        }
        const fitAt = (wx, wy) => {
          const base = { ...p, wx, wy };
          let b = drawnLabelBox(view, base, scale, measure);
          if (b && boxVisibleOnCanvas(b) && labelBoxInsideTerritory(base, measure, visRings, scale)) {
            if (dbg) dbg.tries.push({ x: Math.round(wx), y: Math.round(wy), fs: fs0 });
            return { wx, wy, fs: fs0, box: b };
          }
          let fs = Math.floor(fs0 * 0.9);
          while (fs >= fsMin) {
            const q = { ...base, style: { ...p.style, fontSize: fs } };
            b = drawnLabelBox(view, q, scale, measure);
            if (b && boxVisibleOnCanvas(b) && labelBoxInsideTerritory(q, measure, visRings, scale)) {
              if (dbg) dbg.tries.push({ x: Math.round(wx), y: Math.round(wy), fs });
              return { wx, wy, fs, box: b };
            }
            fs = Math.floor(fs * 0.9);
          }
          if (dbg) dbg.tries.push({ x: Math.round(wx), y: Math.round(wy), fs: 0 });
          return null;
        };
        /** 在 (wx,wy) 这个点、fs 这个字号放得下吗（网格兜底用；返回盒或 null） */
        const fitFs = (wx, wy, fs, rings = visRings) => {
          const q = fs === fs0
            ? { ...p, wx, wy }
            : { ...p, wx, wy, style: { ...p.style, fontSize: fs } };
          const b = drawnLabelBox(view, q, scale, measure);
          if (!b) return null;
          if (!boxVisibleOnCanvas(b)) return null;
          return labelBoxInsideTerritory(q, measure, rings, scale) ? b : null;
        };
        // ① 先试原地（领土里算出来的落点）
        let hit = fitAt(Number(p.wx) || 0, Number(p.wy) || 0);
        // ② 原地放不进（形心在画外/字比可见部分大）→ 落到“可见领土最大一块的形心”
        // 2026-12-17：势力 = 多省并集；合并跨 era 的同名国名后，权重形心可能落进领土内的
        //   湖/海湾（示例世界“金原”），只试最大块的形心太赌。按面积取前 6 个可见块
        //   （形心必须在自己块内）依次 fitAt —— 只 6 次，不再对整国撒 181 点网格
        //   （上一版把国名也送进网格，整幅档布局从 60ms 涨到 915ms）。
        if (!hit && visRings && visRings.length) {
          const ranked = [];
          for (const ring of visRings) {
            const c = ringCentroid2(ring);
            if (!(c.area > 0)) continue;
            const flat = ringFlat(ring);
            if (!pointInRingFlat(c.cx, c.cy, flat)) continue;
            ranked.push(c);
          }
          ranked.sort((a, b) => b.area - a.area);
          for (const c of ranked.slice(0, 6)) {
            hit = fitAt(c.cx, c.cy);
            if (hit) break;
          }
        }
        // ②c 2026-12-17：势力 = 多省并集，面积加权形心可能落在湖/湾里，逐省形心又只
        //   量得到“单省能放下的字号”（示例世界“金原”只到 18px，实际国土并集里可放 33px）。
        //   这里在可见领土 bbox 上撒 9×9 粗网格（bbox 预筛 → 约 1ms），取“邻域最靠内”的
        //   点作为落点再 fitAt —— 不再对整国做 181 点二分网格（那会把整幅档布局拖到 0.9s）。
        if (p.kind === 'polity' && visRings && visRings.length && (!hit || hit.fs < fs0)) {
          let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
          const meta = [];
          for (const ring of visRings) {
            let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
            for (const q of ring) {
              if (q[0] < mnx) mnx = q[0];
              if (q[0] > mxx) mxx = q[0];
              if (q[1] < mny) mny = q[1];
              if (q[1] > mxy) mxy = q[1];
            }
            if (!(mxx >= mnx && mxy >= mny)) continue;
            meta.push({ ring, flat: null, mnx, mny, mxx, mxy });
            if (mnx < gx0) gx0 = mnx;
            if (mxx > gx1) gx1 = mxx;
            if (mny < gy0) gy0 = mny;
            if (mxy > gy1) gy1 = mxy;
          }
          if (meta.length && gx1 > gx0 && gy1 > gy0) {
            const N = 11;   // 2026-12-30 EU4 口径 S1=A：势力名（含一省国）落点搜得更细
            const inside = new Uint8Array(N * N);
            const pts = [];
            for (let i = 0; i < N; i++) {
              for (let j = 0; j < N; j++) {
                const x = gx0 + (gx1 - gx0) * (i + 0.5) / N;
                const y = gy0 + (gy1 - gy0) * (j + 0.5) / N;
                let ok = false;
                for (const m of meta) {
                  if (x < m.mnx || x > m.mxx || y < m.mny || y > m.mxy) continue;
                  if (pointInRingFlat(x, y, ringMetaFlat(m))) { ok = true; break; }
                }
                if (!ok) continue;
                inside[j * N + i] = 1;
                pts.push({ x, y, i, j });
              }
            }
            const ox = Number(p.wx) || 0, oy = Number(p.wy) || 0;
            for (const q of pts) {
              let score = 0;
              for (let di = -2; di <= 2; di++) {
                for (let dj = -2; dj <= 2; dj++) {
                  const ii = q.i + di, jj = q.j + dj;
                  if (ii >= 0 && ii < N && jj >= 0 && jj < N && inside[jj * N + ii]) score++;
                }
              }
              q.score = score;
              q.d2 = (q.x - ox) * (q.x - ox) + (q.y - oy) * (q.y - oy);
            }
            pts.sort((a, b) => (b.score - a.score) || (a.d2 - b.d2));
            // 2026-12-30（EU4 口径 S1=A）：势力名（含一省小国）原来只试前 3 个点 → 放不下就丢。
            //   这里多试几个落点（最多 24），只要有一点能把自己的名字塞进领土就出。
            //   ⚠️ 先用“领土屏幕 bbox 放不放得下 fsMin 的字盒”粗筛：装不进就别再花 24 次 fitAt
            //      （整幅档 1–2 省小国 bbox ~14×14px，5 字 8px 盒 ~40×10 → 直接放过）。
            let tryLimit = p.kind === 'polity' ? 40 : 3;
            if (p.kind === 'polity' && meta.length) {
              const mMin = measure(String(p.text || ''), { ...p, style: { ...p.style, fontSize: fsMin } }) || {};
              const rot0 = Number(p.rotate) || 0;
              const co0 = Math.abs(Math.cos(rot0)), si0 = Math.abs(Math.sin(rot0));
              const bwMin = (Number(mMin.w) || 0) * co0 + (Number(mMin.h) || 0) * si0;
              const bhMin = (Number(mMin.w) || 0) * si0 + (Number(mMin.h) || 0) * co0;
              if (bwMin > (gx1 - gx0) * scale || bhMin > (gy1 - gy0) * scale) tryLimit = 0;
              if (hit && hit.fs >= fs0) tryLimit = 0;
            }
            for (const q of pts.slice(0, tryLimit)) {
              const got = fitAt(q.x, q.y);
              if (got && (!hit || got.fs > hit.fs)) hit = got;
            }
          }
        }
        // ③ 2026-12-15（卡 #3 川川 13px / #6 茶崖 无字）：**网格找点**兜底。
        //    #3/#6 都是“只露一条边”的省：可见环只有 76×9.8 / 25×10 世界单位（314% 下 31px 高），
        //    原地和形心这两个定点都不是“塞得下字”的位置，于是 fit 一路缩到 13px / 直接丢。
        //    这里在可见环 bbox 内撒网格（只取环内点），每个点**二分找最大能放的字号**，
        //    取“字号最大、同字号离形心最近”的那个；只有比现有结果**更大**才采用。
        //    （不动格子外的任何东西；没有更大的位置 → 原样保留。）
        const curFs0 = hit ? hit.fs : 0;
        // ⚠️ 2026-12-15（性能）：网格搜索只给“值得”的标签跑 —— 全图缩放时 300 个省都会
        //    curFs<fs0，若逐个 100+80 个点二分，开图会卡到超时（scale probe 实测卡死）。
        //    ① 先用**可见环 bbox 反推字号上限**（文本盒在 bbox 里最多能放多大），上限 ≤ 现结果就不跑；
        //    ② 每次 plan 最多跑 `GRID_BUDGET` 个（按 plan 顺序先到先得）。
        let gridDo = false;
        if (curFs0 < fs0 && visRings && visRings.length && p.kind === 'province' && gridBudget > 0) {
          let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
          for (const ring of visRings) for (const q of ring) {
            if (q[0] < gx0) gx0 = q[0];
            if (q[0] > gx1) gx1 = q[0];
            if (q[1] < gy0) gy0 = q[1];
            if (q[1] > gy1) gy1 = q[1];
          }
          const m0 = measure(String(p.text || ''), p) || {};
          const w0 = Math.max(1, Number(m0.w) || 0), h0 = Math.max(1, Number(m0.h) || 0);
          const rot0 = Number(p.rotate) || 0;
          const co0 = Math.abs(Math.cos(rot0)), si0 = Math.abs(Math.sin(rot0));
          const boxW0 = w0 * co0 + h0 * si0, boxH0 = w0 * si0 + h0 * co0;
          const bboxCap = Math.floor(fs0 * Math.min(
            ((gx1 - gx0) * scale) / boxW0, ((gy1 - gy0) * scale) / boxH0));
          gridDo = bboxCap > curFs0;
        }
        if (gridDo) {
          gridBudget -= 1;
          const lo = Math.max(fsMin, curFs0 + 1);
          const grid = [];
          let bestRing = null, bestArea = -1;
          for (const ring of visRings) {
            const c = ringCentroid2(ring);
            if (c.area > bestArea) { bestArea = c.area; bestRing = ring; }
          }
          const cen = bestRing ? ringCentroid2(bestRing) : null;
          if (bestRing && lo <= fs0) {
            // 省名/国名都用完整可见领土验盒（国名可跨省，但必须落在自己的国土并集里）；
            // 多环并集的 bbox 预筛见 labelBoxInsideTerritory，避免每次把 100+ 省环全扫一遍。
            const gridRings = visRings;
            let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
            for (const q of bestRing) {
              if (q[0] < bx0) bx0 = q[0];
              if (q[0] > bx1) bx1 = q[0];
              if (q[1] < by0) by0 = q[1];
              if (q[1] > by1) by1 = q[1];
            }
            const flat = [];
            for (const q of bestRing) flat.push(q[0], q[1]);
            const NX = 10, NY = 10;
            let best = null;
            // 找点 + 二分字号（网格点 → 局部再细一档：窄条里差 0.5 个单位就多一号字）
            const probePoint = (x, y) => {
              if (!pointInRingFlat(x, y, flat)) return null;
              grid.push([Math.round(x), Math.round(y)]);
              if (!fitFs(x, y, lo, gridRings)) return null;         // 下界都放不进 → 跳过这个点
              let a = lo, b = fs0, bestFs = lo;
              while (a <= b) {
                const mid = (a + b) >> 1;
                if (fitFs(x, y, mid, gridRings)) { bestFs = mid; a = mid + 1; } else b = mid - 1;
              }
              const d = cen ? ((x - cen.cx) * (x - cen.cx) + (y - cen.cy) * (y - cen.cy)) : 0;
              return { x, y, fs: bestFs, d };
            };
            const consider = (r) => {
              if (!r) return;
              if (!best || r.fs > best.fs || (r.fs === best.fs && r.d < best.d)) best = r;
            };
            for (let i = 0; i < NX; i++) {
              for (let j = 0; j < NY; j++) {
                consider(probePoint(bx0 + (bx1 - bx0) * (i + 0.5) / NX,
                  by0 + (by1 - by0) * (j + 0.5) / NY));
              }
            }
            if (best) {
              // 局部细化：在最好的点周围 ±1 格再撒 9×9（网格步长就是上面那格的尺寸）
              const sx = (bx1 - bx0) / NX, sy = (by1 - by0) / NY;
              const cx0 = best.x, cy0 = best.y;
              for (let i = -4; i <= 4; i++) {
                for (let j = -4; j <= 4; j++) {
                  if (!i && !j) continue;
                  consider(probePoint(cx0 + sx * i / 4, cy0 + sy * j / 4));
                }
              }
            }
            if (dbg) dbg.grid = { n: grid.length, best: best ? { x: Math.round(best.x), y: Math.round(best.y), fs: best.fs } : null };
            if (best && best.fs > curFs0) {
              const q = best.fs === fs0 ? { ...p, wx: best.x, wy: best.y } : { ...p, wx: best.x, wy: best.y, style: { ...p.style, fontSize: best.fs } };
              const b = drawnLabelBox(view, q, scale, measure);
              if (b && boxVisibleOnCanvas(b) && labelBoxInsideTerritory(q, measure, visRings, scale)) {
                hit = { wx: best.x, wy: best.y, fs: best.fs, box: b };
                if (dbg) dbg.tries.push({ x: Math.round(best.x), y: Math.round(best.y), fs: best.fs, grid: true });
              }
            }
          }
        }
        // 2026-12-30（EU4 口径 S1=A 的“随形”）：主排法（竖排/斜排/折行）放不进自己的可见领土时，
        //   换排法再试 —— 横排单行 / 横排两行 / ±30° / ±45°；都仍走同一套 fitArea 判据
        //   （字盒 9 点全在领土内、字号 ≥ fsMin=8）。找不到就返回 null（不越界）。
        if (!hit && p.kind === 'polity' && !p._altTried && visRings && visRings.length) {
          const maxWpx = Math.max(8, (Number(p.bboxW) || 0) * scale * 0.92);
          const textAlt = String(p.text || '');
          const fsAlt0 = Number(p.style && p.style.fontSize) || 12;
          const alts = [{ lines: null, rotate: 0 }];
          try {
            const two = splitLabelLines(textAlt, maxWpx, fsAlt0, { maxLines: 2 });
            if (Array.isArray(two) && two.length > 1) alts.push({ lines: two, rotate: 0 });
          } catch (_) { /* 忽略 */ }
          for (const r of [Math.PI / 6, -Math.PI / 6, Math.PI / 4, -Math.PI / 4]) alts.push({ lines: null, rotate: r });
          for (const alt of alts) {
            const same = JSON.stringify(alt.lines || null) === JSON.stringify(p.lines || null)
              && Math.abs((Number(p.rotate) || 0) - alt.rotate) < 1e-6;
            if (same) continue;
            const pa = { ...p, lines: alt.lines, rotate: alt.rotate, _altTried: true };
            const boxAlt = fitArea(pa);
            if (boxAlt) {
              p.wx = pa.wx; p.wy = pa.wy; p.fs0 = pa.fs0; p.fitRings = pa.fitRings;
              p.style = pa.style; p.lines = pa.lines; p.rotate = pa.rotate;
              return boxAlt;
            }
          }
          // 2026-12-30（用户口径：形状上放得下的都出，窄条不算）：旧几种换排法都放不下时，
          //   再按 EU4 允许的全部排法（单行 / 两行 / ±45° 随形 / 竖排）细扫落点；
          //   仍走同一套判据（字盒 9 点全在领土内、字号 ≥ fsMin=8）。找不到就返回 null（不越界）。
          p._altTried = true;
          const res = findPolityPlacement(p, visRings, scale, measure, view, fsMin, null, false);
          if (res) {
            p.wx = res.wx;
            p.wy = res.wy;
            if (res.fs < fs0) p.fs0 = p.fs0 || fs0;
            p.style = { ...p.style, fontSize: res.fs };
            p.lines = res.lines;
            p.rotate = res.rotate;
            p.fitRings = visRings;
            p.moved = true;
            return res.box;
          }
        }
        if (!hit) {
          // 2026-12-19（用户：省份档永远有字，几十个省没字）：11px 也放不进环内时，不再整条丢；
          //   回落到最大可见块形心（或原落点）强制放 11px 横排，宁可略越界也要有字。
          if (p.kind !== 'province') return null;
          const fsFb = PROVINCE_FALLBACK_FS;
          let wx = Number(p.wx) || 0, wy = Number(p.wy) || 0;
          if (visRings && visRings.length) {
            let bestA = -1, cen = null;
            for (const ring of visRings) {
              const c = ringCentroid2(ring);
              if (c.area > bestA) { bestA = c.area; cen = c; }
            }
            if (cen) { wx = cen.cx; wy = cen.cy; }
          }
          const q = { ...p, wx, wy, rotate: 0, style: { ...p.style, fontSize: fsFb } };
          const b = drawnLabelBox(view, q, scale, measure);
          p.wx = wx; p.wy = wy; p.rotate = 0;
          p.fs0 = p.fs0 || fs0;
          p.style = q.style;
          p.looseFit = true;
          p.fitRings = visRings;
          if (droppedDiag) droppedDiag.push({ text: String(p.text || '').slice(0, 12), kind: 'province', why: 'loose', fs: fsFb });
          return b;
        }
        if (dbg) dbg.result = { x: Math.round(hit.wx), y: Math.round(hit.wy), fs: hit.fs };
        if (hit.wx !== (Number(p.wx) || 0) || hit.wy !== (Number(p.wy) || 0)) {
          p.wx = hit.wx;
          p.wy = hit.wy;
          // 2026-12-30（EU4 口径）：**保留 fitAt 验过的旋转** —— 旧代码在这里把 p.rotate 强制归 0，
          //   会把“随形斜放/竖排才放得进”的标签打回横排 → 最后收口再验 containment 失败而丢字
          //   （4× 大图实测：邦 158 斜排 11px 能放下，却在收口被归 0 后丢掉）。
          p.moved = true;
        }
        if (hit.fs < fs0) {
          p.fs0 = fs0;
          p.style = { ...p.style, fontSize: hit.fs };
        }
        p.fitRings = visRings;    // 供下面的“缩字避重叠”复用同一组可见领土环
        return hit.box;
      };
      for (const p of plan) {
        yield;
        let box = drawnLabelBox(view, p, scale, measure);
        // 手工覆盖的标签：位置/角度是用户定的，不做“放不进就丢”的自动收口，也不参与缩字
        if (p.userPlaced) {
          if (box) { boxes.set(p, box); kept0.push(p); }
          continue;
        }
        const isSpineArea = isAreaLabel(p) && Array.isArray(p.spine) && p.spine.length >= 3;
        if (isAreaLabel(p) && !isSpineArea) {
          box = fitArea(p);
          if (!box) { noteDrop(p, 'fit'); continue; }   // 缩到下限还放不进自己的地 → 不画（宁可少标）
        } else if (box && isAreaLabel(p)) {
          // 沿脊线排字的省名：字跟着脊线走，不做缩字（框是脊线包围盒）；只要不出画布
          if (box.x0 < -2 || box.y0 < -2 || box.x1 > W + 2 || box.y1 > H + 2) { noteDrop(p, 'spine-out'); continue; }
        }
        if (box) boxes.set(p, box);
        kept0.push(p);
      }
      const rank = (k) => (k === 'polity' ? 4 : k === 'province' ? 3
        : k === 'capital' ? 2 : k === 'town' ? 1 : 0);
      // 先按优先级排序（同档比字号）；面状标签重叠时**先缩字再考虑不画** ——
      // 参考图里每个区域都有名字，只有缩到下限还互相压住才丢。最终保持原 plan 顺序落笔。
      const order = kept0.map((p, i) => ({ p, i }))
        .sort((a, b) => {
          const r = rank(b.p.kind) - rank(a.p.kind);
          if (r) return r;
          const fa = Number(a.p.style && a.p.style.fontSize) || 0;
          const fb = Number(b.p.style && b.p.style.fontSize) || 0;
          // 2026-12-30（EU4 口径 S1=A / S2=A）：同为势力名时**小的先占位** —— 大势力的地大，
          //   后面还能缩/换位；旧口径“大的先留”会让大国名的大盒子把邻国小国的整块地占满，
          //   小国再怎么找落点都撞（4× 大图实测 102 个合格势力里 16 个因此没名）。
          if (a.p.kind === 'polity' && b.p.kind === 'polity') return (fa - fb) || (a.i - b.i);
          return (fb - fa) || (a.i - b.i);
        });
      const keptSet = new Set();
      const taken = [];
      for (const { p } of order) {
        yield;
        // 手工覆盖的：永远保留（用户自己摆的位置，压住别人也认）
        if (p.userPlaced) {
          const b = drawnLabelBox(view, p, scale, measure);
          if (b) { taken.push(b); keptSet.add(p); }
          continue;
        }
        const fs0 = Number(p.style && p.style.fontSize) || 12;
        const canShrink = isAreaLabel(p) && Array.isArray(p.fitRings);
        const fsMin = canShrink
          ? (p.kind === 'province' ? Math.max(PROVINCE_FALLBACK_FS, Math.ceil(fs0 * 0.25)) : Math.max(8, Math.ceil(fs0 * 0.25)))
          : fs0;
        // 🔴 2026-12-15（回归红 test_159 near 档「河名整层消失」的根因）：
        //   `drawnLabelBox` 对 `kind === 'river'` **恒返回 null**（河名沿河逐字排，没有矩形盒、
        //   不参与碰撞）；而这道 12-11 的收口把 `!b` 当「放不下」`continue` → 河名永远进不了
        //   `keptSet` → 最后 `plan = kept` 把整层河名静默丢掉。这里按设计保留：无盒的河名直接收。
        if (p.kind === 'river') { keptSet.add(p); continue; }
        let placed = false;
        for (let fs = fs0; fs >= fsMin; fs = Math.floor(fs * 0.9)) {
          const q = fs === fs0 ? p : { ...p, style: { ...p.style, fontSize: fs } };
          const b = drawnLabelBox(view, q, scale, measure);
          if (!b) continue;
          if (canShrink && !labelBoxInsideTerritory(q, measure, q.fitRings, scale)) continue;
          if (taken.some((t) => rectsOverlap(b, t, 0))) {
            if (droppedDiag) {
              const hb = taken.find((t) => rectsOverlap(b, t, 0));
              const rb = (x) => x ? [Math.round(x.x0), Math.round(x.y0), Math.round(x.x1), Math.round(x.y1)] : null;
              droppedDiag.push({ text: String(p.text || '').slice(0, 12), kind: p.kind, why: 'overlap', fs,
                box: rb(b), by: rb(hb) });
            }
            continue;
          }
          if (fs !== fs0) {
            p.fs0 = p.fs0 || fs0;
            p.style = { ...p.style, fontSize: fs };
          }
          b._label = p;
          taken.push(b);
          keptSet.add(p);
          placed = true;
          break;
        }
        if (!placed && p.kind === 'province') {
          // 2026-12-19（用户：省份档永远有字，几十个省没字）：缩到下限仍与已放标签相撞的省，
          //   不再丢字；在可见省环 bbox 里找不撞的落点（11→10→9px），全撞也按 9px 放下（有字优先）。
          const rings = Array.isArray(p.fitRings) ? p.fitRings : [];
          let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (const ring of rings) {
            for (const q of ring) {
              if (q[0] < bx0) bx0 = q[0];
              if (q[0] > bx1) bx1 = q[0];
              if (q[1] < by0) by0 = q[1];
              if (q[1] > by1) by1 = q[1];
            }
          }
          const pts = [];
          if (Number.isFinite(bx0)) {
            const N = 5;
            for (let i = 0; i < N; i++) {
              for (let j = 0; j < N; j++) {
                pts.push({ x: bx0 + (bx1 - bx0) * (i + 0.5) / N, y: by0 + (by1 - by0) * (j + 0.5) / N });
              }
            }
            pts.push({ x: Number(p.wx) || 0, y: Number(p.wy) || 0 });
            pts.push({ x: (bx0 + bx1) / 2, y: (by0 + by1) / 2 });
          } else {
            pts.push({ x: Number(p.wx) || 0, y: Number(p.wy) || 0 });
          }
          let done = false;
          const tries = [Math.min(PROVINCE_FALLBACK_FS, fs0), 10, 9];
          for (const fsTry of tries) {
            for (const c of pts) {
              const q = { ...p, wx: c.x, wy: c.y, style: { ...p.style, fontSize: fsTry } };
              const b = drawnLabelBox(view, q, scale, measure);
              if (!b) continue;
              if (rings.length && !labelBoxInsideTerritory(q, measure, rings, scale)) continue;
              if (taken.some((t) => rectsOverlap(b, t, 0))) continue;
              p.wx = c.x;
              p.wy = c.y;
              p.fs0 = p.fs0 || fs0;
              p.style = q.style;
              taken.push(b);
              keptSet.add(p);
              done = true;
              break;
            }
            if (done) break;
          }
          if (!done) {
            const q = { ...p, style: { ...p.style, fontSize: 9 } };
            const b = drawnLabelBox(view, q, scale, measure);
            if (b) {
              p.fs0 = p.fs0 || fs0;
              p.style = q.style;
              taken.push(b);
              keptSet.add(p);
              if (droppedDiag) droppedDiag.push({ text: String(p.text || '').slice(0, 12), kind: 'province', why: 'forced-overlap', fs: 9 });
            }
          }
        }
        // 2026-12-30（用户口径：形状上放得下的都出，窄条不算）：缩到 fsMin 仍与已放标签相撞的
        //   势力名，先走既有 7×7 网格（保持已有名的排布/字号不动）；仍找不到时，再按 EU4 允许的
        //   全部排法（单行 / 两行 / ±45° 随形 / 竖排）在自己可见领土里 1px 屏幕网格细扫 ——
        //   字盒仍须 9 点全在领土内、零重叠、≥8px。找不到就不画（不越界、不重叠）。
        if (!placed && p.kind !== 'province' && isAreaLabel(p) && Array.isArray(p.fitRings)) {
          const rings = p.fitRings;
          let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (const ring of rings) {
            for (const q of ring) {
              if (q[0] < bx0) bx0 = q[0];
              if (q[0] > bx1) bx1 = q[0];
              if (q[1] < by0) by0 = q[1];
              if (q[1] > by1) by1 = q[1];
            }
          }
          const pts = [];
          if (Number.isFinite(bx0)) {
            const N = 7;   // 势力名：7×7 找落点（只在本块运行，省名那块的 N=5 不动）
            for (let i = 0; i < N; i++) {
              for (let j = 0; j < N; j++) {
                pts.push({ x: bx0 + (bx1 - bx0) * (i + 0.5) / N, y: by0 + (by1 - by0) * (j + 0.5) / N });
              }
            }
            pts.push({ x: Number(p.wx) || 0, y: Number(p.wy) || 0 });
            pts.push({ x: (bx0 + bx1) / 2, y: (by0 + by1) / 2 });
          } else {
            pts.push({ x: Number(p.wx) || 0, y: Number(p.wy) || 0 });
          }
          const tries = [];
          for (let v = Math.max(8, Math.floor(fs0)); v >= 8; v = Math.floor(v * 0.85)) tries.push(v);
          if (!tries.includes(8)) tries.push(8);
          let done = false;
          for (const fsTry of tries) {
            for (const c of pts) {
              const q = { ...p, wx: c.x, wy: c.y, style: { ...p.style, fontSize: fsTry } };
              const b = drawnLabelBox(view, q, scale, measure);
              if (!b) continue;
              if (!boxVisibleOnCanvas(b)) continue;
              if (!labelBoxInsideTerritory(q, measure, rings, scale)) continue;
              if (taken.some((t) => rectsOverlap(b, t, 0))) continue;
              p.wx = c.x;
              p.wy = c.y;
              p.fs0 = p.fs0 || fs0;
              p.style = q.style;
              b._label = p;
              taken.push(b);
              keptSet.add(p);
              done = true;
              break;
            }
            if (done) break;
          }
          if (!done) {
            const res = findPolityPlacement(p, rings, scale, measure, view, fsMin, taken, false);
            if (res) {
              p.wx = res.wx;
              p.wy = res.wy;
              if (res.fs < fs0) p.fs0 = p.fs0 || fs0;
              p.style = { ...p.style, fontSize: res.fs };
              p.lines = res.lines;
              p.rotate = res.rotate;
              res.box._label = p;
              taken.push(res.box);
              keptSet.add(p);
            } else if (droppedDiag) {
              droppedDiag.push({ text: String(p.text || '').slice(0, 12), kind: p.kind, why: 'no-fit-8', fs: 8 });
            }
          }
        }
      }
      // 2026-12-30（用户口径：形状上放得下的都出，窄条不算）：形状上放得下的势力名不得因为
      //   “先占位者”被挤掉 —— 对最后仍未放下的，允许把它挡住的已放势力名挪到自己的备选位，
      //   再把这条放回（都仍走度身定制的 9 点包含 + 零重叠 + ≥8px）。
      for (const p of kept0) {
        if (keptSet.has(p) || p.userPlaced) continue;
        if (p.kind !== 'polity' || !isAreaLabel(p) || !Array.isArray(p.fitRings)) continue;
        const fsBase = Number(p.style && p.style.fontSize) || 12;
        const pMin = Math.max(8, Math.ceil(fsBase * 0.25));
        const cand = findPolityPlacement(p, p.fitRings, scale, measure, view, pMin, null, false);
        if (!cand) continue;
        const blockers = taken.filter((t) => rectsOverlap(cand.box, t, 0));
        if (!blockers.length) {
          p.wx = cand.wx;
          p.wy = cand.wy;
          if (cand.fs < fsBase) p.fs0 = p.fs0 || fsBase;
          p.style = { ...p.style, fontSize: cand.fs };
          p.lines = cand.lines;
          p.rotate = cand.rotate;
          cand.box._label = p;
          taken.push(cand.box);
          keptSet.add(p);
          continue;
        }
        let moved = false;
        for (const blk of blockers) {
          const bp = blk._label;
          if (!bp || bp.kind !== 'polity' || bp.userPlaced) continue;
          if (bp === p || !Array.isArray(bp.fitRings)) continue;
          const bFsBase = Number(bp.style && bp.style.fontSize) || 12;
          const bMin = Math.max(8, Math.ceil(bFsBase * 0.25));
          const rest = taken.filter((t) => t !== blk).concat([cand.box]);
          const alt = findPolityPlacement(bp, bp.fitRings, scale, measure, view, bMin, rest, false);
          if (!alt) continue;
          bp.wx = alt.wx;
          bp.wy = alt.wy;
          if (alt.fs < bFsBase) bp.fs0 = bp.fs0 || bFsBase;
          bp.style = { ...bp.style, fontSize: alt.fs };
          bp.lines = alt.lines;
          bp.rotate = alt.rotate;
          alt.box._label = bp;
          const bi = taken.indexOf(blk);
          if (bi >= 0) taken[bi] = alt.box;
          else taken.push(alt.box);
          p.wx = cand.wx;
          p.wy = cand.wy;
          if (cand.fs < fsBase) p.fs0 = p.fs0 || fsBase;
          p.style = { ...p.style, fontSize: cand.fs };
          p.lines = cand.lines;
          p.rotate = cand.rotate;
          cand.box._label = p;
          taken.push(cand.box);
          keptSet.add(p);
          moved = true;
          break;
        }
        if (!moved && droppedDiag) {
          droppedDiag.push({ text: String(p.text || '').slice(0, 12), kind: p.kind, why: 'no-fit-8', fs: 8 });
        }
      }
      const kept = kept0.filter((p) => keptSet.has(p));
      if (droppedDiag) {
        for (const p of kept0) if (!keptSet.has(p)) noteDrop(p, 'overlap');
      }
      plan.length = 0;
      plan.push(...kept);
      // 2026-12-19（用户：“省份档永远有字”“几十个省没字”）：最后补漏 —— 窗口内可见省份里
      //   仍有候选没进最终 plan（layout 漏掉 / 环内无位置 / 多轮碰撞）的，在它的锚点附近
      //   用 11→10→9px 找一个不撞已放标签的位置补一条；实在找不到就 11px 原地放（有字优先）。
      if (scale >= 1 && view.polityLabelTier === 'province') {
        const haveProv = new Set();
        const planProvBoxes = [];
        for (const p of plan) {
          if (p.kind !== 'province') continue;
          if (p.key) haveProv.add(String(p.key));
          const b = drawnLabelBox(view, p, scale, measure);
          if (b) planProvBoxes.push(b);
        }
        const OFFS = [[0, 0], [-12, 0], [12, 0], [0, -12], [0, 12], [-12, -12], [12, -12], [-12, 12], [12, 12]];
        for (const c of cands) {
          if (!c || c.kind !== 'province') continue;
          if (c.key && haveProv.has(String(c.key))) continue;
          if (c.x < -80 || c.x > W + 80 || c.y < -80 || c.y > H + 80) continue;
          let done = false;
          for (const fsTry of [PROVINCE_FALLBACK_FS, 10, 9]) {
            const style = { ...(c.style || {}), fontSize: Math.min(fsTry, Number(c.style && c.style.fontSize) || fsTry) };
            for (const [dx, dy] of OFFS) {
              const entry = {
                kind: 'province', key: c.key || null,
                overrideKeys: Array.isArray(c.overrideKeys) ? c.overrideKeys : null,
                text: c.text, style, highlight: !!c.highlight,
                wx: (c.x + dx - view.cameraX) / scale, wy: (c.y + dy - view.cameraY) / scale,
                lines: c.lines || null, rotate: c.rotate || 0, spine: c.spine || null, path: null, forced: true,
              };
              const b = drawnLabelBox(view, entry, scale, measure);
              if (!b) continue;
              if (planProvBoxes.some((t) => rectsOverlap(b, t, 0))) continue;
              plan.push(entry);
              planProvBoxes.push(b);
              done = true;
              break;
            }
            if (done) break;
          }
          if (!done) {
            const style = { ...(c.style || {}), fontSize: PROVINCE_FALLBACK_FS };
            const entry = {
              kind: 'province', key: c.key || null,
              overrideKeys: Array.isArray(c.overrideKeys) ? c.overrideKeys : null,
              text: c.text, style, highlight: !!c.highlight,
              wx: (c.x - view.cameraX) / scale, wy: (c.y - view.cameraY) / scale,
              lines: c.lines || null, rotate: c.rotate || 0, spine: c.spine || null, path: null, forced: true,
            };
            const b = drawnLabelBox(view, entry, scale, measure);
            plan.push(entry);
            if (b) planProvBoxes.push(b);
          }
          if (c.key) haveProv.add(String(c.key));
        }
      }
    }
    if (!quiet) {
      planCache = { refs, nums, plan };
      if (lastPlanView) lastPlanView.plan = plan;
    }
    // 鍙璇婃柇鍙ｏ紙2026-12-07锛夛細鎶?鏈€缁堢湡鐨勪細鐢诲嚭鏉ョ殑 plan"闇插嚭鏉ワ紝渚涙帓闅滆剼鏈煡
    // "鏌愬嚑涓瓧鍒板簳鏄皝鎺掔殑銆佹槸涓嶆槸 forced銆佽惤鐐瑰湪涓嶅湪宸︽爮搴曚笅"銆?
    // 涔嬪墠鍙兘闈犳埅鍥剧寽锛岀粫浜嗗緢澶氬集璺?鈥斺€?杩欎釜鍙ｄ笉鍙備笌娓叉煋锛屽紓甯镐篃涓嶅奖鍝嶆湰甯с€?
    if (!quiet && typeof window !== 'undefined' && window.__SITIAN_LABEL_PLAN_DUMP__) {
      try {
        // 2026-12-11：dump 必须给**真正画出来的位置**。label 的落点在 `drawPlanned` 里还会被
        // `clampLabelToCanvas` 夹回画布一次；只 dump 排布坐标，运行期判据就会把“夹完才叠”
        // 的标签判成没问题 —— 这正是上一轮“改了没效果、截图哈希不变”的盲点。
        // `box` 与去重用的是同一个函数（`drawnLabelBox`），判据与产品同源。
        window.__SITIAN_LABEL_PLAN_DUMP__ = plan.map((p) => {
          const sx = p.wx * scale + view.cameraX;
          const sy = p.wy * scale + view.cameraY;
          const pos = planLabelDrawPos(view, p, scale);
          const cx = Number(pos.x) * scale + view.cameraX;
          const cy = Number(pos.y) * scale + view.cameraY;
          const box = drawnLabelBox(view, p, scale, measure);
          const terr = territoryScreenBox(view, p, scale);
          const m2 = measure(String(p.text || ''), p) || {};
          return {
            kind: p.kind, text: String(p.text || '').slice(0, 12), forced: !!p.forced,
            key: p.key || null,
            fs: p.style && p.style.fontSize,
            // fit-before-drop 缩过字的记原字号（fs < fs0 = 这一条被缩过）
            fs0: (p.fs0 || (p.style && p.style.fontSize)),
            // 这一条走没走“缩字 / 改落点”的补救（诊断用；正常视野里大多为 false）
            moved: !!(p.moved || p.fs0),
            wx: p.wx, wy: p.wy,
            sx, sy, cx, cy,
            w: Math.max(0, Number(m2.w) || 0), h: Math.max(0, Number(m2.h) || 0),
            lines: Array.isArray(p.lines) ? p.lines.length : 0,
            spine: Array.isArray(p.spine) ? p.spine.length : 0,
            rotate: Number(pos.rotate) || 0,
            // 真正落笔的屏幕矩形；null = 沿河排字（河名）不参与碰撞
            box: box ? [box.x0, box.y0, box.x1, box.y1] : null,
            // 所属领土的屏幕包围盒（只对面状标签有）；判据用它验“字还在不在自己地上”
            tbox: terr ? [terr.x0, terr.y0, terr.x1, terr.y1] : null,
            // 落点是否在画布内；文字盒是否全在自己的领土里（面状标签、非沿脊线排字）
            anchorIn: (sx >= -2 && sx <= W + 2 && sy >= -2 && sy <= H + 2),
            polyOk: (box && isAreaLabel(p) && !(Array.isArray(p.spine) && p.spine.length >= 3))
              ? labelBoxInsideTerritory(p, measure, null, scale) : null,
            dx: cx - sx, dy: cy - sy,
          };
        });
        window.__SITIAN_LABEL_PLAN_DUMP_META__ = {
          scale, cameraX: view.cameraX, cameraY: view.cameraY, w: W, h: H,
          t: (typeof performance !== 'undefined' ? performance.now() : Date.now()),
        };
      } catch (_) { /* 诊断不影响渲染 */ }
    }
    if (!quiet && typeof window !== 'undefined' && window.__SITIAN_LABEL_STATS__
      && typeof performance !== 'undefined') {
      const tEnd = performance.now();
      window.__SITIAN_LABEL_STATS__.planMs = Math.round((tEnd - planT0) * 10) / 10;
      window.__SITIAN_LABEL_STATS__.collectMs = Math.round((tLabels - planT0) * 10) / 10;
      window.__SITIAN_LABEL_STATS__.fitMs = Math.round((tFit - tLabels) * 10) / 10;
      window.__SITIAN_LABEL_STATS__.layoutMs = Math.round((tEnd - tFit) * 10) / 10;
    }
    return plan;
  }

  // ══════════════════════════════════════════════════════════════════
  // 2026-12-18（C 单档原型 · 省名档）：固定世界锚点/路径 + 按档显示集与字号 + 文字预烘
  //   · 只在原型可用（默认启用；`window.__SITIAN_LABEL_PROTO__ === false` 可退回）且当前
  //     `polityLabelTier === 'province'` 时由 drawPolity 接管；旧路径、导出、其他标注档一个字都不动。
  //   · 每个缩放档（cameraScale 固定边界，见 utils/labelProtoTiers.js）只算一次**视口窗口**的
  //     省名 plan（`protoWindowFor`，视口外扩 0.5 的 2× 尺寸窗口，与总省数无关）：落点/路径/字号/
  //     显示集都在档边界定死；档内平移/缩放只按相机变换贴预烘位图；跨窗口边界才重建窗口 plan。
  //   · 原型只给“一个真实项目、一个档（省名档）”的证据；不铺开到势力名/简称档、城镇/河名/地形注记。
  // ══════════════════════════════════════════════════════════════════
  const protoTierScaleCache = new WeakMap();
  function protoTierScaleFor(terrain) {
    if (!Array.isArray(terrain) || !terrain.length) return 0.87;
    const hit = protoTierScaleCache.get(terrain);
    if (hit !== undefined) return hit;
    let area = 0, n = 0;
    for (const prov of terrain) {
      if (!prov || prov.kind === 'sea') continue;
      const pts = Array.isArray(prov.points) ? prov.points : null;
      if (!pts || pts.length < 3) continue;
      const a = Math.abs(ringAreaCentroid(pts).area);
      if (!Number.isFinite(a) || a <= 0) continue;
      area += a; n += 1;
    }
    const avgW = n > 0 ? Math.sqrt(area / n) : 0;
    const s = avgW > 0 ? PROVINCE_NAME_MIN_SCREEN_WIDTH / avgW : 0.87;
    protoTierScaleCache.set(terrain, s);
    return s;
  }

  const protoBBoxCache = new WeakMap();
  function protoTerrainBBox(terrain) {
    if (!Array.isArray(terrain) || !terrain.length) return null;
    const hit = protoBBoxCache.get(terrain);
    if (hit !== undefined) return hit;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const prov of terrain) {
      for (const r of provinceRings(prov)) {
        for (const q of (r && r.points) || []) {
          const x = Array.isArray(q) ? Number(q[0]) : Number(q && q.x);
          const y = Array.isArray(q) ? Number(q[1]) : Number(q && q.y);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    const box = Number.isFinite(minX)
      ? { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY } : null;
    protoBBoxCache.set(terrain, box);
    return box;
  }

  function protoActive(view) {
    return protoEnabled() && protoHasTerrain(view)
      && !!view && view.mode === 'scenario'
      && view.polityLabelTier === 'province'
      && !!view.showProvinceNames
      && Array.isArray(view.terrain) && view.terrain.length > 0;
  }

  const protoObjIds = new WeakMap();
  let protoObjSeq = 0;
  function protoObjId(o) {
    if (!o || typeof o !== 'object') return String(o);
    let id = protoObjIds.get(o);
    if (!id) { id = ++protoObjSeq; protoObjIds.set(o, id); }
    return 'o' + id;
  }

  function protoKeyFor(view, band, region) {
    const bm = view.baseMap || {};
    return [
      band.id, String(band.canonical),
      region && region.key ? region.key : 'r-all',
      protoObjId(view.terrain), protoObjId(bm), protoObjId(bm.rivers || null),
      protoObjId(bm.terrainLabels || null),
      protoObjId(userOverrides || null),
      view.showTerrainNames ? 1 : 0, view.showNamedProvincesOnly ? 1 : 0,
      view.showLabels ? 1 : 0,
    ].join('|');
  }

  function protoMakeCanonical(view, S, region) {
    if (!region) return null;
    const PAD = 160;
    const W0 = Math.max(64, Math.ceil((region.maxX - region.minX) * S) + PAD * 2);
    const H0 = Math.max(64, Math.ceil((region.maxY - region.minY) * S) + PAD * 2);
    const camX0 = PAD - region.minX * S;
    const camY0 = PAD - region.minY * S;
    let mw = 0;
    try { mw = Number(view.mapWorldSize && view.mapWorldSize().w) || 0; } catch (e) { mw = 0; }
    // 档位样式必须按**整幅地图**在当前档首缩放下看到的比例算，不能拿窗口宽当整图宽，
    // 否则大图上窗口 plan 会被误判成“放得很大”，字号/详略档全变。
    const bbox = protoTerrainBBox(view.terrain);
    const ratio0 = mw > 0 && bbox ? ((Math.ceil(bbox.w * S) + PAD * 2) / S) / mw : 1;
    // 只把窗口内的省交给 buildPlanState（否则 8000 省会先付 8000 次 bbox 扫描/环检查）。
    const subset = protoProvincesInRegion(view.terrain, region, { canonical: S });
    const canon = {
      ...view,
      terrain: subset,
      cameraX: camX0, cameraY: camY0, cameraScale: S, w: W0, h: H0,
      px: (v) => v / S,
      screenToWorld: (sx, sy) => ({ x: (sx - camX0) / S, y: (sy - camY0) / S }),
      uiOccluders: [],
      showLabels: true,
      showPlaceNames: false, showBurgs: false, showRiverBase: false,
      showPolityLabels: false, showProvinceNames: true,
      showTerrainNames: !!view.showTerrainNames,
      showNamedProvincesOnly: !!view.showNamedProvincesOnly,
      polityLabelTier: 'province',
      labelDetail: () => rawZoomDetail(ratio0),
      labelScale: () => labelFontScale(ratio0),
    };
    return { canon, W0, H0 };
  }

  function protoStyleKey(style, highlight) {
    const s = style || {};
    return [
      s.fontFamily || '', Number(s.fontSize) || 0, s.weight || '', s.color || '',
      Number(s.letterSpacingEm) || 0,
      s.stroke && s.stroke.enabled ? `${s.stroke.color}|${s.stroke.width}` : '',
      s.shadow && s.shadow.enabled ? `${s.shadow.color}|${s.shadow.blur}` : '',
      s.background && s.background.enabled
        ? `${s.background.color}|${s.background.opacity}|${s.background.padding}` : '',
      s.lockScreenSize ? 1 : 0, highlight ? 1 : 0,
    ].join('\u0002');
  }

  function protoDpr() {
    const d = typeof window !== 'undefined' ? Number(window.devicePixelRatio) : 1;
    return Math.min(2, Math.max(1, Number.isFinite(d) && d > 0 ? d : 1));
  }

  function protoBakeStraight(text, lines, style, highlight, dpr) {
    const lineArr = Array.isArray(lines) && lines.length ? lines.map((l) => String(l)) : null;
    const key = 'S\u0001' + [text, lineArr ? lineArr.join('\u0003') : '', protoStyleKey(style, highlight), dpr].join('\u0001');
    const hit = proto.bmpCache.get(key);
    if (hit) return hit;
    const m = lineArr && lineArr.length > 1
      ? measureTextBlockWithStyle(lineArr, style)
      : measureTextWithStyle(text, style);
    const strokeW = style && style.stroke && style.stroke.enabled ? (Number(style.stroke.width) || 0) : 0;
    const blur = style && style.shadow && style.shadow.enabled ? (Number(style.shadow.blur) || 0) : 0;
    const bgPad = style && style.background && style.background.enabled
      ? (Number(style.background.padding ?? 3) * 1.4) : 0;
    const margin = Math.ceil(strokeW / 2 + blur + bgPad + 4);
    const w = Math.max(1, Math.ceil((Number(m.w) || 0) + margin * 2));
    const h = Math.max(1, Math.ceil((Number(m.h) || 0) + margin * 2));
    const cvs = document.createElement('canvas');
    cvs.width = Math.max(1, Math.round(w * dpr));
    cvs.height = Math.max(1, Math.round(h * dpr));
    const mc = cvs.getContext('2d');
    mc.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawStyledLabel(mc, text, w / 2, h / 2, style, {
      align: 'center', baseline: 'middle', screenScale: 1,
      highlight: !!highlight, lines: lineArr || undefined,
    });
    const out = { canvas: cvs, w, h, mW: Number(m.w) || 0, mH: Number(m.h) || 0, dpr };
    if (proto.bmpCache.size > 4000) proto.bmpCache.clear();
    proto.bmpCache.set(key, out);
    return out;
  }

  function protoBakeGlyph(ch, style, dpr) {
    const key = 'G\u0001' + [ch, protoStyleKey(style, false), dpr].join('\u0001');
    const hit = proto.glyphCache.get(key);
    if (hit) return hit;
    const m = measureTextWithStyle(ch, style);
    const mw = Math.max(1, (Number(m.w) || 0) - 6);
    const mh = Math.max(1, Number(m.h) || 0);
    const strokeW = style && style.stroke && style.stroke.enabled ? (Number(style.stroke.width) || 0) : 0;
    const blur = style && style.shadow && style.shadow.enabled ? (Number(style.shadow.blur) || 0) : 0;
    const margin = Math.ceil(strokeW / 2 + blur + 4);
    const w = Math.max(1, Math.ceil(mw + margin * 2));
    const h = Math.max(1, Math.ceil(mh + margin * 2));
    const cvs = document.createElement('canvas');
    cvs.width = Math.max(1, Math.round(w * dpr));
    cvs.height = Math.max(1, Math.round(h * dpr));
    const mc = cvs.getContext('2d');
    mc.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawStyledLabel(mc, ch, w / 2, h / 2, style, {
      align: 'center', baseline: 'middle', screenScale: 1,
    });
    const out = { canvas: cvs, w, h, mW: mw, mH: mh, dpr };
    if (proto.glyphCache.size > 4000) proto.glyphCache.clear();
    proto.glyphCache.set(key, out);
    return out;
  }

  // 2026-12-19：烘图改成可让出的生成器（每标签 yield 一次）。
  // 原来整段同步 protoBakePlan 在 1.2 档偶发 ~757ms 长任务；切片后由泵/后台分片逐条烘。
  function* protoBakePlanGen(plan) {
    const dpr = protoDpr();
    for (const p of plan) {
      if (!p || p.kind !== 'province' || !p.style) continue;
      const bake = { curved: false };
      if (Array.isArray(p.spine) && p.spine.length >= 3) {
        bake.curved = true;
        bake.widths = new Map();
        bake.glyphs = new Map();
        for (const ch of Array.from(String(p.text || ''))) {
          if (!ch) continue;
          if (!bake.widths.has(ch)) bake.widths.set(ch, Math.max(2, measureTextWithStyle(ch, p.style).w - 6));
          if (!bake.glyphs.has(ch)) bake.glyphs.set(ch, protoBakeGlyph(ch, p.style, dpr));
        }
        const m = measureTextWithStyle(String(p.text || ''), p.style);
        bake.mW = Number(m.w) || 0;
        bake.mH = Number(m.h) || 0;
      } else {
        bake.bmp = protoBakeStraight(String(p.text || ''), p.lines || null, p.style, !!p.highlight, dpr);
        bake.mW = bake.bmp.mW;
        bake.mH = bake.bmp.mH;
      }
      p._protoBake = bake;
      yield;
    }
  }

  function protoDrawCurved(c, view, p, scale) {
    const bake = p._protoBake;
    if (!bake || !bake.curved || !Array.isArray(p.spine)) return null;
    const scr = p.spine.map((q) => ({
      x: view.cameraX + (Number(q && q.x) || 0) * scale,
      y: view.cameraY + (Number(q && q.y) || 0) * scale,
    }));
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const q of scr) {
      if (q.x < minX) minX = q.x; if (q.x > maxX) maxX = q.x;
      if (q.y < minY) minY = q.y; if (q.y > maxY) maxY = q.y;
    }
    const cull = maxX < -60 || minX > view.w + 60 || maxY < -60 || minY > view.h + 60;
    const layout = layoutTextAlongPath(String(p.text || ''), scr, {
      fontSize: Number(p.style && p.style.fontSize) || 12,
      letterSpacing: 1.5, maxTiltDeg: 55,
      measure: (ch) => (bake.widths.get(ch) !== undefined
        ? bake.widths.get(ch)
        : Math.max(2, (Number(p.style && p.style.fontSize) || 12) * 0.9)),
    });
    const chars = Array.from(String(p.text || ''));
    const ok = layout.ok && layout.placed.length >= chars.length && layout.placed.length > 0;
    if (cull || !ok) return null;
    for (const g of layout.placed) {
      const bmp = bake.glyphs.get(g.ch);
      if (!bmp) continue;
      const wx = (g.x - view.cameraX) / scale;
      const wy = (g.y - view.cameraY) / scale;
      const wWorld = bmp.w / scale, hWorld = bmp.h / scale;
      c.save();
      c.globalAlpha = 1;
      c.translate(wx, wy);
      c.rotate(Number(g.angle) || 0);
      c.drawImage(bmp.canvas, -wWorld / 2, -hWorld / 2, wWorld, hWorld);
      c.restore();
    }
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const g of layout.placed) {
      if (g.x < bx0) bx0 = g.x; if (g.x > bx1) bx1 = g.x;
      if (g.y < by0) by0 = g.y; if (g.y > by1) by1 = g.y;
    }
    const pad = Math.max(4, (Number(p.style && p.style.fontSize) || 12) * 0.75);
    return { x0: bx0 - pad, y0: by0 - pad, x1: bx1 + pad, y1: by1 + pad };
  }

  function protoScreenBoxFor(view, p, scale) {
    const bake = p._protoBake;
    if (!bake) return null;
    if (bake.curved) {
      const scr = p.spine.map((q) => ({
        x: view.cameraX + (Number(q && q.x) || 0) * scale,
        y: view.cameraY + (Number(q && q.y) || 0) * scale,
      }));
      const layout = layoutTextAlongPath(String(p.text || ''), scr, {
        fontSize: Number(p.style && p.style.fontSize) || 12,
        letterSpacing: 1.5, maxTiltDeg: 55,
        measure: (ch) => (bake.widths.get(ch) !== undefined
          ? bake.widths.get(ch)
          : Math.max(2, (Number(p.style && p.style.fontSize) || 12) * 0.9)),
      });
      if (!layout.ok || !layout.placed.length) return null;
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const g of layout.placed) {
        if (g.x < bx0) bx0 = g.x; if (g.x > bx1) bx1 = g.x;
        if (g.y < by0) by0 = g.y; if (g.y > by1) by1 = g.y;
      }
      const pad = Math.max(4, (Number(p.style && p.style.fontSize) || 12) * 0.75);
      return { x0: bx0 - pad, y0: by0 - pad, x1: bx1 + pad, y1: by1 + pad };
    }
    const bmp = bake.bmp;
    if (!bmp) return null;
    const cx = view.cameraX + (Number(p.wx) || 0) * scale;
    const cy = view.cameraY + (Number(p.wy) || 0) * scale;
    const rot = Number(p.rotate) || 0;
    const co = Math.abs(Math.cos(rot)), si = Math.abs(Math.sin(rot));
    const bw = bmp.w * co + bmp.h * si, bh = bmp.w * si + bmp.h * co;
    return { x0: cx - bw / 2, y0: cy - bh / 2, x1: cx + bw / 2, y1: cy + bh / 2 };
  }

  function protoDrawPlan(c, view, entry) {
    const scale = view.cameraScale;
    if (!(scale > 0)) return;
    const W = view.w, H = view.h;
    for (const p of entry.plan) {
      const bake = p._protoBake;
      if (!bake) continue;
      if (bake.curved) { protoDrawCurved(c, view, p, scale); continue; }
      const bmp = bake.bmp;
      if (!bmp) continue;
      const sx = view.cameraX + (Number(p.wx) || 0) * scale;
      const sy = view.cameraY + (Number(p.wy) || 0) * scale;
      const rot = Number(p.rotate) || 0;
      const co = Math.abs(Math.cos(rot)), si = Math.abs(Math.sin(rot));
      const halfW = (bmp.w * co + bmp.h * si) / 2;
      const halfH = (bmp.w * si + bmp.h * co) / 2;
      if (sx + halfW < -8 || sx - halfW > W + 8 || sy + halfH < -8 || sy - halfH > H + 8) continue;
      const wWorld = bmp.w / scale, hWorld = bmp.h / scale;
      c.save();
      c.globalAlpha = 1;
      c.translate(p.wx, p.wy);
      if (rot) c.rotate(rot);
      c.drawImage(bmp.canvas, -wWorld / 2, -hWorld / 2, wWorld, hWorld);
      c.restore();
    }
  }

  function protoWriteDump(view, entry) {
    if (typeof window === 'undefined' || !window.__SITIAN_LABEL_PLAN_DUMP__) return;
    const scale = view.cameraScale;
    const sig = entry.key + '|' + Math.round((view.cameraX || 0) * 10) + '|'
      + Math.round((view.cameraY || 0) * 10) + '|' + scale.toFixed(5) + '|' + view.w + 'x' + view.h;
    const curMeta = window.__SITIAN_LABEL_PLAN_DUMP_META__;
    if (sig === proto.dumpSig && curMeta && curMeta.__proto === true) return;
    proto.dumpSig = sig;
    try {
      const W = view.w, H = view.h;
      window.__SITIAN_LABEL_PLAN_DUMP__ = entry.plan.map((p) => {
        const bake = p._protoBake || {};
        const sx = (Number(p.wx) || 0) * scale + view.cameraX;
        const sy = (Number(p.wy) || 0) * scale + view.cameraY;
        const box = protoScreenBoxFor(view, p, scale);
        return {
          kind: p.kind, text: String(p.text || '').slice(0, 12), forced: !!p.forced,
          key: p.key || null, fs: p.style && p.style.fontSize,
          fs0: (p.fs0 || (p.style && p.style.fontSize)),
          moved: !!(p.moved || p.fs0),
          wx: p.wx, wy: p.wy, sx, sy, cx: sx, cy: sy,
          w: Number(bake.mW) || 0, h: Number(bake.mH) || 0,
          lines: Array.isArray(p.lines) ? p.lines.length : 0,
          spine: Array.isArray(p.spine) ? p.spine.length : 0,
          rotate: Number(p.rotate) || 0,
          box: box ? [box.x0, box.y0, box.x1, box.y1] : null,
          tbox: null,
          anchorIn: (sx >= -2 && sx <= W + 2 && sy >= -2 && sy <= H + 2),
          polyOk: null, dx: 0, dy: 0,
        };
      });
      window.__SITIAN_LABEL_PLAN_DUMP_META__ = {
        scale, cameraX: view.cameraX, cameraY: view.cameraY, w: W, h: H,
        t: (typeof performance !== 'undefined' ? performance.now() : Date.now()),
        __proto: true,
      };
    } catch (_) { /* 诊断不影响渲染 */ }
  }

  function protoSetInfo(view, band, extra) {
    if (typeof window === 'undefined') return;
    proto.info = {
      enabled: true, tier: 'province',
      band: { id: band.id, lo: band.lo, hi: band.hi, canonical: band.canonical },
      cameraScale: view.cameraScale, ...extra,
      warm: protoWarm.done ? 'done' : (protoWarm.running ? 'running' : 'idle'),
    };
    window.__SITIAN_LABEL_PROTO_INFO__ = proto.info;
  }

  function protoPump() {
    const p = proto.pending;
    if (!p) return;
    const t0 = nowMs();
    let done = false;
    while (nowMs() - t0 < 7) {
      if (!p.bakeGen) {
        const ts = nowMs();
        const r = p.gen.next();
        const stepMs = nowMs() - ts;
        p.steps = (p.steps || 0) + 1;
        p.workMs = (p.workMs || 0) + stepMs;
        if (stepMs > p.maxStepMs) p.maxStepMs = stepMs;
        if (r.done) {
          p.plan = Array.isArray(r.value) ? r.value : [];
          p.layoutDoneAt = nowMs();
          p.bakeGen = protoBakePlanGen(p.plan);
          p.bakeStartAt = nowMs();
          continue;
        }
      } else {
        const ts = nowMs();
        const r = p.bakeGen.next();
        const stepMs = nowMs() - ts;
        p.steps = (p.steps || 0) + 1;
        p.workMs = (p.workMs || 0) + stepMs;
        if (stepMs > p.maxStepMs) p.maxStepMs = stepMs;
        if (r.done) { done = true; break; }
      }
    }
    if (!done) {
      p.timer = setTimeout(protoPump, 0);
      return;
    }
    proto.pending = null;
    const plan = p.plan || [];
    const genMs = Math.round(((p.layoutDoneAt || nowMs()) - p.t0) * 10) / 10;
    const bakeMs = Math.round((nowMs() - (p.bakeStartAt || p.layoutDoneAt || nowMs())) * 10) / 10;
    const buildMs = Math.round((p.stateMs + genMs) * 10) / 10;
    const entry = {
      key: p.key, band: p.band, plan,
      stateMs: p.stateMs, genMs,
      workMs: Math.round((p.workMs || 0) * 10) / 10,
      steps: p.steps || 0,
      maxStepMs: Math.round((p.maxStepMs || 0) * 10) / 10,
      buildMs, bakeMs,
    };
    protoRememberPlan(entry);
    proto.lastEntry = entry;
    if (typeof window !== 'undefined' && typeof window.__SITIAN_RENDER__ === 'function') {
      try { window.__SITIAN_RENDER__(); } catch (_) { /* 忽略 */ }
    }
  }

  // 2026-12-18：把一个档的**视口窗口** plan 放进后台空闲分片构建（邻档预建 / 总览档预建共用）。
  function protoStartBg(view, band) {
    if (!protoEnabled() || !protoHasTerrain(view)) return false;
    if (proto.bg || proto.pending || !view || !band) return false;
    const region = protoRegionFor(view, band);
    if (!region) return false;
    const key = protoKeyFor(view, band, region);
    if (proto.currentBand && proto.currentBand.id === band.id && proto.lastKey === key) return false;
    if (key === proto.lastKey || proto.plans.has(key)) return false;
    const cv = protoMakeCanonical(view, band.canonical, region);
    if (!cv) return false;
    let st = null;
    const tS = nowMs();
    try { st = buildPlanState(cv.canon, { quiet: true }); } catch (_) { st = null; }
    if (!st || st.cached) return false;
    const stateMs = Math.round((nowMs() - tS) * 10) / 10;
    proto.bg = { key, band, region, gen: planWork(st), t0: nowMs(), stateMs, timer: null, timerKind: '' };
    protoBgSchedule(proto.bg);
    return true;
  }

  // 2026-12-18：总览/低档时预热“最低的省名档”（wheel 进省名档第一格就落在这档），首个省名档不空窗。
  function protoOverviewPrebuild() {
    if (!protoEnabled()) return;
    const view = protoWarm.view;
    if (!view || !protoHasTerrain(view)) return;
    if (protoActive(view)) return;
    if (proto.bg || proto.pending) return;
    if (proto.prebuildTimer) return;
    const sMin = protoTierScaleFor(view.terrain);
    const b0 = protoBandForScale(sMin, sMin);
    if (!b0) return;
    const region = protoRegionFor(view, b0);
    if (!region) return;
    const key = protoKeyFor(view, b0, region);
    if (proto.plans.has(key) || proto.overviewPrebuildFor === key) return;
    proto.overviewPrebuildFor = key;
    proto.prebuildTimer = setTimeout(() => {
      proto.prebuildTimer = null;
      const v = protoWarm.view;
      if (!v || protoActive(v) || proto.currentBand || proto.pending || !protoEnabled()) return;
      const sm = protoTierScaleFor(v.terrain);
      const bb = protoBandForScale(sm, sm);
      if (bb) protoStartBg(v, bb);
    }, 700);
  }

  // 2026-12-18：档缓存最多 6 档（当前 + 左右邻档 + 回退余量）；各档共享同一份字形/直排位图缓存。
  function protoRememberPlan(entry) {
    proto.plans.set(entry.key, entry);
    if (proto.plans.size <= 6) return;
    for (const k of Array.from(proto.plans.keys())) {
      if (proto.plans.size <= 6) break;
      if (k === entry.key) continue;
      if (proto.lastEntry && k === proto.lastEntry.key) continue;
      if (proto.lastKey === k) continue;
      proto.plans.delete(k);
    }
  }

  function protoCancelBg() {
    const b = proto.bg;
    if (!b) return;
    proto.bg = null;
    try {
      if (b.timer != null) {
        if (b.timerKind === 'idle' && typeof cancelIdleCallback === 'function') cancelIdleCallback(b.timer);
        else clearTimeout(b.timer);
      }
    } catch (_) { /* 忽略 */ }
  }

  function protoBandNeighbors(view, band) {
    const sMin = protoTierScaleFor(view.terrain);
    const out = [];
    if (band.hi < 50 - 1e-9) {
      const nb = protoBandForScale(band.hi + 1e-9, sMin);
      if (nb && nb.id !== band.id) out.push(nb);
    }
    if (band.lo > sMin + 1e-6) {
      const pb = protoBandForScale(band.lo - 1e-4, sMin);
      if (pb && pb.id !== band.id) out.push(pb);
    }
    return out;
  }

  // 2026-12-18：空闲时预建左右邻档的 plan（requestIdleCallback；无则 setTimeout 30ms），
  //   用户真正跨档时直接命中缓存，不再等 0.4–2.5s；交互/前台构建时自动让路。
  //   每个 4–8ms 片跑一次 gen.next()；单步最重 ~50–80ms（单省 fit/几何，已由预热/几何缓存摊薄）。
  function protoBgArm(b, run) {
    if (typeof requestIdleCallback === 'function' && (typeof document === 'undefined' || !document.hidden)) {
      b.timerKind = 'idle';
      b.timer = requestIdleCallback(run, { timeout: 400 });
    } else {
      b.timerKind = 'to';
      b.timer = setTimeout(run, 20);
    }
  }
  function protoBgSchedule(b) {
    const run = (deadline) => {
      if (proto.bg !== b) return;
      b.timer = null; b.timerKind = '';
      const t0 = nowMs();
      const budget = deadline && typeof deadline.timeRemaining === 'function'
        ? Math.max(4, Math.min(8, deadline.timeRemaining())) : 5;
      let done = false;
      try {
        while (nowMs() - t0 < budget) {
          if (!b.bakeGen) {
            const r = b.gen.next();
            if (r.done) {
              b.plan = Array.isArray(r.value) ? r.value : [];
              b.layoutDoneAt = nowMs();
              b.bakeGen = protoBakePlanGen(b.plan);
              b.bakeStartAt = nowMs();
              continue;
            }
          } else {
            const r = b.bakeGen.next();
            if (r.done) { done = true; break; }
          }
          if (deadline && typeof deadline.timeRemaining === 'function' && deadline.timeRemaining() <= 0) break;
        }
      } catch (_) {
        if (proto.bg === b) proto.bg = null;
        return;
      }
      if (done) {
        if (proto.bg === b) proto.bg = null;
        const plan = b.plan || [];
        const genMs = Math.round(((b.layoutDoneAt || nowMs()) - b.t0) * 10) / 10;
        const bakeMs = Math.round((nowMs() - (b.bakeStartAt || b.layoutDoneAt || nowMs())) * 10) / 10;
        const entry = {
          key: b.key, band: b.band, plan,
          stateMs: b.stateMs, genMs,
          buildMs: Math.round((b.stateMs + genMs) * 10) / 10,
          bakeMs,
          bg: true,
        };
        protoRememberPlan(entry);
        // 用户此刻正好已切到这一档：重绘取用；否则只进缓存，跨档时直接命中
        if (proto.currentBand && proto.currentBand.id === b.band.id) {
          if (typeof window !== 'undefined' && typeof window.__SITIAN_RENDER__ === 'function') {
            try { window.__SITIAN_RENDER__(); } catch (_) { /* 忽略 */ }
          }
        }
        const base = proto.prebuildBase;
        if (base && proto.currentBand && proto.currentBand.id === base.band.id) {
          protoKickPrebuild(base.view, base.band, true);
        }
        return;
      }
      protoBgArm(b, run);
    };
    protoBgArm(b, run);
  }

  function protoKickPrebuild(view, band, force) {
    if (!view || !band) return;
    if (!protoEnabled() || !protoHasTerrain(view)) return;
    const region = protoRegionFor(view, band);
    if (!region) return;
    const base = proto.prebuildBase;
    const same = !!base && !!base.band && base.band.id === band.id && base.regionKey === region.key;
    if (same) base.view = view;
    if (!same) {
      proto.prebuildBase = { view, band, regionKey: region.key, done: false };
      if (proto.prebuildTimer) { clearTimeout(proto.prebuildTimer); proto.prebuildTimer = null; }
      // 后台正在建的档若已不是新当前档的邻档，取消，避免白算
      if (proto.bg) {
        const nbs = protoBandNeighbors(view, band);
        const nbKeys = nbs.map((nb) => protoKeyFor(view, nb, protoRegionFor(view, nb)));
        if (!nbKeys.includes(proto.bg.key)) protoCancelBg();
      }
    } else if (!force) {
      if (base.done || proto.prebuildTimer || proto.bg) return;
    }
    if (proto.prebuildTimer) return;
    const baseBandId = (proto.prebuildBase && proto.prebuildBase.band && proto.prebuildBase.band.id) || '';
    const baseRegionKey = (proto.prebuildBase && proto.prebuildBase.regionKey) || '';
    proto.prebuildTimer = setTimeout(() => {
      proto.prebuildTimer = null;
      const cur = proto.prebuildBase;
      if (!cur || !cur.band || cur.band.id !== baseBandId || cur.regionKey !== baseRegionKey) return;
      if (proto.bg || proto.pending) return;
      if (!proto.currentBand || proto.currentBand.id !== cur.band.id) return;
      for (const nb of protoBandNeighbors(cur.view, cur.band)) {
        const nr = protoRegionFor(cur.view, nb);
        if (!nr) continue;
        const key = protoKeyFor(cur.view, nb, nr);
        if (key === proto.lastKey || proto.plans.has(key)) continue;
        if (proto.bg && proto.bg.key === key) return;
        if (protoStartBg(cur.view, nb)) return;
      }
      cur.done = true;
    }, 220);
  }

  function protoStart(view, band, key, region) {
    const cv = protoMakeCanonical(view, band.canonical, region);
    if (!cv) return null;
    const tS = nowMs();
    const st = buildPlanState(cv.canon, { quiet: true });
    if (!st || st.cached) return null;
    const stateMs = Math.round((nowMs() - tS) * 10) / 10;
    const gen = planWork(st);
    proto.pending = {
      key, band, gen, t0: nowMs(), stateMs, timer: null,
      steps: 0, workMs: 0, maxStepMs: 0,
    };
    if (typeof window !== 'undefined') {
      protoSetInfo(view, band, { planReady: false, pending: true, stateMs });
    }
    protoPump();
    return proto.pending;
  }

  function drawProtoProvince(c, view) {
    if (!protoActive(view)) return false;
    const sMin = protoTierScaleFor(view.terrain);
    const band = protoBandForScale(view.cameraScale, sMin);
    if (!band) return false;
    proto.currentBand = band;
    const region = protoRegionFor(view, band);
    if (!region) return false;
    const key = protoKeyFor(view, band, region);
    let entry = proto.plans.get(key);
    // 2026-12-18：后台正好在建用户切到的这一档 → 提升为前台立即算完；后台在算别的档 → 取消让路。
    if (!entry && proto.bg && proto.bg.key === key) {
      const b = proto.bg;
      proto.bg = null;
      try {
        if (b.timer != null) {
          if (b.timerKind === 'idle' && typeof cancelIdleCallback === 'function') cancelIdleCallback(b.timer);
          else clearTimeout(b.timer);
        }
      } catch (_) { /* 忽略 */ }
      proto.pending = {
        key, band, gen: b.gen, t0: b.t0, stateMs: b.stateMs, timer: null,
        steps: 0, workMs: 0, maxStepMs: 0,
        plan: b.plan || null, bakeGen: b.bakeGen || null,
        layoutDoneAt: b.layoutDoneAt || 0, bakeStartAt: b.bakeStartAt || 0,
      };
      try { protoPump(); } catch (_) { /* 忽略 */ }
      entry = proto.plans.get(key);
    } else if (!entry && proto.bg && proto.bg.key !== key) {
      protoCancelBg();
    }
    if (!entry) {
      if (proto.pending && proto.pending.key !== key) {
        if (proto.pending.timer) clearTimeout(proto.pending.timer);
        proto.pending = null;
      }
      if (!proto.pending) {
        try { protoStart(view, band, key, region); } catch (e) { console.error('[labelProto] start failed', e); return false; }
      }
      // 2026-12-18：已接管就不再交回旧路径（否则旧 plan 在后台继续算、还会把 dump/meta 盖回去）。
      // 档首次构建期间：有上一档就绪 plan 就先用它占位（不空窗），就绪后 protoPump 触发重绘换新。
      // 2026-12-19（A 首进空窗）：连上一档都没有时，用旧路径上一次已就绪的 plan 占位（只画不重算，
      // 不启动旧 plan 的排布），首次进省名档不再全空；后台构建完成即替换。
      const legacyPlan = Array.isArray(planCache.plan) && planCache.plan.length ? planCache.plan : null;
      protoSetInfo(view, band, {
        planReady: false, pending: true,
        region: region.key,
        placeholder: !!(proto.lastEntry || legacyPlan),
        placeholderOld: !proto.lastEntry && !!legacyPlan,
        bg: !!proto.bg,
        stateMs: proto.pending && proto.pending.key === key ? proto.pending.stateMs : null,
      });
      if (proto.lastEntry) {
        lastPlanView = {
          cameraX: view.cameraX, cameraY: view.cameraY, scale: view.cameraScale,
          W: view.w, H: view.h, plan: proto.lastEntry.plan,
        };
        protoDrawPlan(c, view, proto.lastEntry);
      } else if (legacyPlan) {
        lastPlanView = {
          cameraX: view.cameraX, cameraY: view.cameraY, scale: view.cameraScale,
          W: view.w, H: view.h, plan: legacyPlan,
        };
        drawPlanned(c, view, ['province', 'polity'], legacyPlan, false);
      }
      // 若旧路径也没有任何已就绪 plan（极冷启动直跳省名档）：暂不画字，就绪后 protoPump 触发重绘补上；
      // 总览时会预建最低省名档，常规 wheel 进档直接命中。
      return true;
    }
    proto.lastKey = key;
    proto.lastEntry = entry;
    protoSetInfo(view, band, {
      planReady: true, pending: false, key,
      region: region.key,
      labelCount: entry.plan.length, buildMs: entry.buildMs, bakeMs: entry.bakeMs,
      stateMs: entry.stateMs, genMs: entry.genMs,
      workMs: entry.workMs, steps: entry.steps, maxStepMs: entry.maxStepMs,
      bg: !!proto.bg, cachedBands: proto.plans.size, prebuilt: !!entry.bg,
    });
    lastPlanView = {
      cameraX: view.cameraX, cameraY: view.cameraY, scale: view.cameraScale,
      W: view.w, H: view.h, plan: entry.plan,
    };
    protoDrawPlan(c, view, entry);
    protoWriteDump(view, entry);
    protoKickPrebuild(view, band, false);
    return true;
  }

  function samePlanKeys(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  let planPending = null;
  const PLAN_CHUNK_MS = 7;

  function cancelPlanPending() {
    if (planPending && planPending.timer != null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(planPending.timer);
      clearTimeout(planPending.timer);
    }
    planPending = null;
  }

  function schedulePlanChunk() {
    if (typeof requestAnimationFrame === 'function') {
      planPending.timer = requestAnimationFrame(runPlanChunk);
    } else {
      planPending.timer = setTimeout(runPlanChunk, 16);
    }
  }

  function nowMs() {
    return (typeof performance !== 'undefined' ? performance.now() : Date.now());
  }

  function runPlanChunk() {
    const p = planPending;
    if (!p) return;
    p.timer = null;
    const t0 = nowMs();
    let done = false;
    while (nowMs() - t0 < PLAN_CHUNK_MS) {
      if (p.gen.next().done) { done = true; break; }
    }
    // 鎺掗殰璇绘暟锛?026-12-03锛屽紑鍥?1.4 绉掔殑鍒ゅ喅涔︼級锛氳繖浜涘垏鐗?*璺戝湪 render() 涔嬪**锛?
    // 娓叉煋璁℃椂閲岀湅涓嶅埌瀹冧滑銆傚疄娴嬭鍥炵瓟鐨勬槸鈥滀竴鍒€ 7ms 鐪熺殑鍙爫 7ms 鍚椻€?鈥斺€?
    // 鏌愪釜 gen.next() 鑷繁灏辫兘鍚冩帀鍑犵櫨姣锛堜竴娆?fit 閲岃閲忓緢澶氬瓧瀹斤級銆?
    // 绱鍙ｅ緞锛堜笉鍙備笌娓叉煋璇箟锛岄〉闈㈠姞杞借捣绠楋級锛涘崟鐙竴涓敭锛岄伩鍏嶈 planWork 閲岀殑
    // `__SITIAN_LABEL_STATS__ = {鈥` 鏁村璞¤鐩栨帀銆?
    if (typeof window !== 'undefined' && typeof performance !== 'undefined') {
      const elapsed = nowMs() - t0;
      const c = window.__SITIAN_LABEL_CHUNKS__
        || (window.__SITIAN_LABEL_CHUNKS__ = { chunks: 0, maxMs: 0, overruns: 0, totalMs: 0 });
      c.chunks += 1;
      c.totalMs = Math.round((c.totalMs + elapsed) * 10) / 10;
      c.lastMs = Math.round(elapsed * 10) / 10;
      if (elapsed > c.maxMs) c.maxMs = Math.round(elapsed * 10) / 10;
      // 4脳 棰勭畻 = 鏄庢樉瓒呮椂锛?ms 鐨勫垏鐗囩爫鍑?28ms+ 灏辨槸鍦ㄦ嫋甯э級
      if (elapsed >= PLAN_CHUNK_MS * 4) c.overruns += 1;
    }
    if (!done) { schedulePlanChunk(); return; }
    planPending = null;
    if (typeof window !== 'undefined' && typeof window.__SITIAN_RENDER__ === 'function') {
      window.__SITIAN_RENDER__();
    }
  }

  function getPlan(view) {
    const st = buildPlanState(view);
    if (st.cached) return st.plan;
    const it = planWork(st);
    let r;
    do { r = it.next(); } while (!r.done);
    return r.value;
  }

  /**
   * 鍋滅ǔ鍚庣殑澧為噺 plan锛氬厛鎶?*涓婁竴浠藉畬鏁?plan** 浜ょ粰鐢诲竷锛宖it 鎸?7ms 鍒囩墖璺戝湪鍚庣画甯э紝
   * 绠楀畬瑙﹀彂涓€甯ч噸缁樸€傜浉鏈?鏁版嵁閿竴鍙樺氨鍙栨秷鏃у垏鐗囷紙涓嶆妸鍗婃垚鍝佸杩涚敾甯冿級銆?
   */
  function getPlanIncremental(view) {
    if (view.mode !== 'scenario') return [];
    if (typeof window !== 'undefined' && window.__SITIAN_LABEL_PLAN_SYNC__) return getPlan(view);
    const st = buildPlanState(view);
    if (st.cached) return st.plan;
    if (planPending && samePlanKeys(planPending.refs, st.refs)
      && samePlanKeys(planPending.nums, st.nums)) {
      return planCache.plan || [];
    }
    cancelPlanPending();
    const gen = planWork(st);
    planPending = { gen, refs: st.refs, nums: st.nums, timer: null };
    schedulePlanChunk();
    return planCache.plan || [];
  }

  /**
   * 鐪佸悕娌胯剨绾块€愬瓧鎺掞紙P2锛?026-11-29锛夛細涓庢渤鍚嶅叡鐢?`layoutTextAlongPath` / `drawTextAlongPath`銆?
   * 鎺掑竷闃舵宸茬粡楠岃瘉杩団€滆剨绾垮闀裤€侀€愬瓧閮藉湪鐪佸唴鈥濓紝杩欓噷鍙礋璐ｇ敾锛涚敾涓嶅嚭鏉ヨ繑鍥?false锛岄€€鍥炵洿鎺掋€?
   */
  function drawProvinceNameAlongSpine(c, view, lb, scale) {
    const pts = lb.spine;
    if (!Array.isArray(pts) || pts.length < 3 || !(scale > 0)) return false;
    const style = lb.style;
    const chars = Array.from(String(lb.text || ''));
    if (!chars.length) return false;
    const measure = (ch) => Math.max(2, measureTextWithStyle(ch, style).w - 6);
    const scr = pts.map((p) => ({ x: view.cameraX + p.x * scale, y: view.cameraY + p.y * scale }));
    const layout = layoutTextAlongPath(lb.text, scr, {
      fontSize: style.fontSize,
      letterSpacing: 1.5,
      maxTiltDeg: 55,
      measure,
    });
    if (!layout.ok || layout.placed.length < chars.length) return false;
    const placedWorld = layout.placed.map((p) => ({
      ch: p.ch,
      x: (p.x - view.cameraX) / scale,
      y: (p.y - view.cameraY) / scale,
      angle: p.angle,
    }));
    drawTextAlongPath(c, placedWorld, style, { screenScale: scale });
    return true;
  }

  /**
   * 娌冲悕娌挎渤鎺掑瓧銆?
   *
   * 涓轰粈涔堜笉鎶婃暣鏉℃渤鍠傜粰 `layoutTextAlongPath`锛氶伩璁╂帓甯冨凡缁忓垽瀹氣€滆繖涓悕瀛楁斁鍦ㄦ澶勬斁寰椾笅鈥濓紝
   * 鎸夋暣鏉℃渤鐨勪腑鐐规帓瀛椾細璁╁瓧璺戠鍒ゅ畾杩囩殑浣嶇疆锛堥偅涓綅缃彲鑳芥鍘嬬潃鐪佸悕锛夈€傛墍浠ュ厛鎶婅惤鐐?*鎶曞埌娌抽亾涓?*锛?
   * 鍙彇瀹冧袱渚т竴娈碉紝鍐嶅杺缁欐部璺緞鎺掑瓧 鈥斺€?鍒ゅ畾涓庤惤瀛楃湅鐨勬槸鍚屼竴澶勩€?
   */
  function drawRiverNameAlongPath(c, view, lb, scale) {
    const pts = lb && lb.path;
    if (!Array.isArray(pts) || pts.length < 2) return false;
    if (!(scale > 0)) return false;
    const style = lb.style || riverLabelTextStyle();
    const chars = Array.from(String(lb.text || ''));
    if (!chars.length) return false;
    const measure = (ch) => Math.max(2, measureTextWithStyle(ch, style).w - 6);
    const letterSpacing = 2.5;
    const textWidth = chars.reduce((sum, ch) => sum + measure(ch), 0)
      + letterSpacing * Math.max(0, chars.length - 1);

    const scr = pts.map((p) => ({ x: view.cameraX + p.x * scale, y: view.cameraY + p.y * scale }));
    const anchor = { x: view.cameraX + lb.wx * scale, y: view.cameraY + lb.wy * scale };
    const window = slicePathAroundPoint(scr, anchor, textWidth * 1.6);
    if (!Array.isArray(window) || window.length < 2) return false;
    // 馃敶 2026-10-27锛氬彧鎶婁竴灏忔鎶樼嚎鍠傜粰娌胯矾寰勬帓瀛椼€?*涓嶅垽杩欐鏈夊寮?* 鈫?S 寮細璁╁悓涓€涓插瓧鎶樺洖鏉ャ€?
    //    杩欓噷鍏堥噺骞崇洿搴︼紙鍑€浣嶇Щ/寮ч暱锛変笌鏈€澶ц浆瑙掞細涓嶅鐩村氨閫€鍥炴按骞冲瓧銆?
    const winLen = pathLength(window);
    if (!(winLen > 1)) return false;
    const net = Math.hypot(window[window.length - 1].x - window[0].x,
      window[window.length - 1].y - window[0].y);
    const straightness = net / winLen;
    let maxTurn = 0;
    let prevAngle = null;
    for (let i = 1; i < window.length; i++) {
      const a = Math.atan2(window[i].y - window[i - 1].y, window[i].x - window[i - 1].x);
      if (prevAngle != null) {
        let d = Math.abs(a - prevAngle);
        if (d > Math.PI) d = Math.PI * 2 - d;
        if (d > maxTurn) maxTurn = d;
      }
      prevAngle = a;
    }
    if (straightness < 0.72 || maxTurn > 1.05) return false;   // 1.05rad 鈮?60掳
    const layout = layoutTextAlongPath(lb.text, window, {
      fontSize: style.fontSize,
      letterSpacing,
      // 50掳锛?5掳 鐨勬枩娌冲繀椤昏繕鑳芥部娌虫帓锛坱est_156 鐨勫垽鎹氨鏄繖涓搴︼級
      maxTiltDeg: 50,
      measure,
    });
    if (!layout.ok || layout.placed.length < chars.length) return false;
    if (placedCharsOverlap(layout.placed, style.fontSize)) return false;
    const placedWorld = layout.placed.map((p) => ({
      ch: p.ch,
      x: (p.x + Math.sin(p.angle) * RIVER_NAME_NORMAL_OFFSET - view.cameraX) / scale,
      y: (p.y - Math.cos(p.angle) * RIVER_NAME_NORMAL_OFFSET - view.cameraY) / scale,
      angle: p.angle,
    }));
    drawTextAlongPath(c, placedWorld, style, { screenScale: scale });
    return true;
  }

  /** 鐢诲嚭鎺掑竷缁撹閲岀殑鎸囧畾妗ｄ綅锛堜笘鐣屽潗鏍?鈫?drawStyledLabel锛?*/
  function drawPlanned(c, view, kinds, cachedPlan = null, incremental = false) {
    setUserLabelOverrides((view.selectedScenario && view.selectedScenario.labelOverrides) || null);
    const plan = Array.isArray(cachedPlan) && cachedPlan.length ? cachedPlan
      : (incremental ? getPlanIncremental(view) : getPlan(view));
    if (!plan.length) return;
    const scale = view.cameraScale;
    for (const lb of plan) {
      if (kinds.indexOf(lb.kind) < 0) continue;
      // 娌冲悕娌挎渤锛氳兘娌挎姌绾挎帓灏辨部锛屾帓涓嶄笅鎵嶉€€鍥炴按骞冲瓧锛堝畞鍙í鐫€锛屼篃鍒涪鍚嶅瓧锛?
      if (lb.kind === 'river' && drawRiverNameAlongPath(c, view, lb, scale)) continue;
      // 鐪佸悕娌胯剨绾匡紙P2锛夛細鎺掑竷闃舵宸查獙杩団€滈€愬瓧鍦ㄧ渷鍐呪€濓紝杩欓噷鍙礋璐ｇ敾锛涘け璐ラ€€鍥炵洿鎺?
      if (lb.kind === 'province' && Array.isArray(lb.spine) && lb.spine.length >= 3) {
        if (drawProvinceNameAlongSpine(c, view, lb, scale)) continue;
      }
      // 2026-11-27（HRE 参考图）：贴边地名被画布裁半截。排布阶段没算屏幕边缘；
      // 这里不丢标签，只把落点**夹回画布内**（夹完可能与邻标重叠，但至少读得全）。
      // 2026-12-11：国名/省名例外 —— 夹回会把字从领土上拽到画布边（用户：“乱飞”），
      // 它们改成“放不进画布就不画”（判定在 plan 收口处），这里只夹点状标签。
      const placed = planLabelDrawPos(view, lb, scale);
      drawStyledLabel(c, lb.text, placed.x, placed.y, lb.style, {
        align: 'center',
        baseline: 'middle',
        screenScale: scale,
        highlight: lb.highlight,
        lines: lb.lines || undefined,
        rotate: placed.rotate,
      });
    }
  }

  /** 鐪佸悕 + 鍔垮姏鍚嶏紙闂ㄦ帶鍦ㄥ眰閲岋細涓や釜寮€鍏冲悇鑷敓鏁堬級 */
  function drawPolity(c, view, useCachedPlan = false) {
    // 手工覆盖（scenario.labelOverrides）优先：引用变了就重排，用户拖过的位置立刻生效
    setUserLabelOverrides((view.selectedScenario && view.selectedScenario.labelOverrides) || null);
    if (!view.showPolityLabels && !view.showProvinceNames) {
      // 鏃у疄鐜板彧鍒?showPolityLabels锛涗袱涓紑鍏抽兘鍦ㄦ椂涔熷緱鈥滃崟寮€鐪佸悕鈥濊兘鍑哄瓧
      if (!view.showProvinceNames) return;
    }
    if (view.mode !== 'scenario') return;
    // 2026-12-18/19：先按当前视口窗口分片预热省名几何（只在省名档之外；与总省数无关）。
    protoWarmStart(view);
    // 2026-12-19（A）：省名档默认走固定落点 + 按档/视口窗口 + 位图贴图；显式 false 才回旧路径。
    if (protoActive(view)) {
      if (drawProtoProvince(c, view)) return;
    }
    // 2026-11-29锛堥珮棰戝钩绉?缂╂斁锛夛細鐩告満绉诲姩鏈熶笉閲嶆帓锛岀洿鎺ョ敾**涓婁竴娆″畬鏁?plan** 鈥斺€?
    // 涓栫晫鍧愭爣娌″彉锛岃窡鐫€鐩告満骞崇Щ/缂╂斁锛涚渷鍚嶄笉鍐嶆暣灞傛秷澶便€傚仠绋冲悗 140ms 鐨?settles 鍐嶉噸鎺掋€?
    const cached = useCachedPlan && planCache.plan && planCache.plan.length ? planCache.plan : null;
    drawPlanned(c, view, ['province', 'polity'], cached, !useCachedPlan);
  }

  /**
   * 鍦板舰娉ㄨ锛堝北绯绘部鑴婄嚎 / 娴峰煙鐤忔帓 / 骞冲師钀界偣锛夈€?
   * 璺緞涓嶅闀?澶櫋鏃?*閫€鍖栦负姘村钩瀛?* 鈥斺€?瀹佸彲妯潃锛屼篃鍒鍚嶅瓧鍑┖娑堝け銆?
   */
  // 2026-12-25 (user: sea name "碧霞洋" partly ran onto land): pick the longest water-only stretch
  // of the label's axis path, so sea names stay over sea (land mask from the same coastline source).
  function seaWaterRun(view, pts) {
    const mask = typeof view.getLandMask === 'function' ? view.getLandMask() : null;
    if (!mask || typeof mask.lookup !== 'function' || !Array.isArray(pts) || pts.length < 2) return null;
    const step = Math.max(2, view.px(4));
    let best = null, bestLen = -1, run = [];
    const flush = () => {
      if (run.length >= 2) {
        let L = 0;
        for (let i = 1; i < run.length; i++) L += Math.hypot(run[i].x - run[i - 1].x, run[i].y - run[i - 1].y);
        if (L > bestLen) { bestLen = L; best = run.slice(); }
      }
      run = [];
    };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.ceil(len / step));
      for (let s = (i === 1 ? 0 : 1); s <= n; s++) {
        const t = s / n;
        const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (!mask.lookup(q.x, q.y)) run.push(q);
        else flush();
      }
    }
    flush();
    return best;
  }

  function drawTerrain(c, view) {
    if (!view.showTerrainNames) return;
    // 妗ｄ綅闂搁棬锛氭渶绮楃殑 far 妗ｄ笉鐢诲湴褰㈡敞璁帮紙涓庡煄闀?娌冲悕鍚屼竴鏉♀€滅缉灏忓彧鍓╁娍鍔涘悕鈥濈殑绾緥锛?
    // 2026-12-25 (user: at this zoom only sea names should show): far none; mid sea only; near/close all
    const caps = detailCaps(view.labelDetail());
    if (!caps.terrainNames && !caps.seaNames) return;
    const labels = (view.baseMap && view.baseMap.terrainLabels) || [];
    if (!labels.length) return;
    const scale = view.cameraScale;
    if (!(scale > 0)) return;
    const W = view.w;
    const H = view.h;
    const style = scaleStyle(terrainLabelTextStyle(), view.labelScale());
    const toScreen = (p) => ({ x: view.cameraX + p.x * scale, y: view.cameraY + p.y * scale });

    for (const lb of labels) {
      const name = String((lb && lb.name) || '').trim();
      const kind = lb && lb.kind === 'sea' ? 'sea' : (lb && lb.kind === 'plain' ? 'plain' : 'range');
      const pts = (lb && lb.points) || [];
      if (!name || pts.length < (kind === 'plain' ? 1 : 2)) continue;
      if (kind === 'sea' ? !caps.seaNames : !caps.terrainNames) continue;
      // 馃敶 2026-12-03锛堢敤鎴凤細"娴锋磱鏍囨敞鏍规湰鐪嬩笉娓咃紝鐧借竟杩囨祿"锛夛細娴峰悕涓嶈兘娌跨敤闄嗗湴鐨?娣卞瓧 + 娴呮弿杈?銆?
      //    娣辨瀛楀帇鍦ㄦ繁钃濇捣闈笂瀵规瘮鍙湁 ~1.5:1锛岃鍑烘潵鐨勫叾瀹炴槸閭ｅ湀濂剁櫧鎻忚竟 鈥斺€?杩滅湅灏辨槸涓€鍥㈢櫧杈广€?
      //    娴峰悕鏀规垚**娴呴潚瀛?+ 娣辫壊缁嗘弿杈?*锛堜笌闄嗗湴娉ㄨ鐩稿弽锛夛紝鎻忚竟鍙ˉ涓€鐐硅疆寤撱€?
      const st = kind === 'sea'
        ? {
            ...style,
            color: '#d7e6f0',
            stroke: { enabled: true, color: 'rgba(11, 26, 40, 0.62)', width: 1.1 },
          }
        : style;

      // 骞冲師锛氱偣娉ㄨ 鈥斺€?涓嶅弬涓庢部璺緞鎺掑瓧锛岃惤鍦ㄥ彇鐨勭偣涓婏紙瑙嗗彛澶栬烦杩囷級
      if (kind === 'plain') {
        const sp = toScreen(pts[0]);
        if (sp.x < -60 || sp.x > W + 60 || sp.y < -30 || sp.y > H + 30) continue;
        drawStyledLabel(c, name, pts[0].x, pts[0].y, st, {
          align: 'center', baseline: 'middle', screenScale: scale,
        });
        continue;
      }

      // 瑙嗗彛瑁佸壀锛堟暣鏉＄嚎閮藉湪灞忓灏辫烦杩囷級
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of pts) {
        const sp = toScreen(p);
        if (sp.x < minX) minX = sp.x;
        if (sp.x > maxX) maxX = sp.x;
        if (sp.y < minY) minY = sp.y;
        if (sp.y > maxY) maxY = sp.y;
      }
      if (maxX < -40 || minX > W + 40 || maxY < -40 || minY > H + 40) continue;

      const seaRun = kind === 'sea' ? seaWaterRun(view, pts) : null;
      const pathPts = seaRun || pts;
      const scr = pathPts.map(toScreen);
      const layout = layoutTextAlongPath(name, scr, {
        fontSize: st.fontSize,
        letterSpacing: kind === 'sea' ? 3 : 2,
        maxTiltDeg: 55,
        measure: (ch) => Math.max(2, measureTextWithStyle(ch, st).w - 6),
      });
      // 鎶樺彔閫€璁╋細鎬ュ集澶勫瓧鍙犲瓧 鈫?閫€鍥炴按骞冲瓧
      if (layout.ok && !placedCharsOverlap(layout.placed, st.fontSize)) {
        const placedWorld = layout.placed.map((p) => ({
          ch: p.ch,
          x: (p.x - view.cameraX) / scale,
          y: (p.y - view.cameraY) / scale,
          angle: p.angle,
        }));
        drawTextAlongPath(c, placedWorld, st, { screenScale: scale });
      } else {
        const mid = pathPts[Math.floor(pathPts.length / 2)] || pts[0];
        drawStyledLabel(c, name, mid.x, mid.y, st, {
          align: 'center', baseline: 'middle', screenScale: scale,
        });
      }
    }
  }

  /** 鍓ф湰娴姩鍦板悕锛坄selectedScenario.labels`锛夆€斺€?涓?SVG 瀵煎嚭鍏辩敤 `scenarioLabelTextStyle` */
  function drawScenarioLabels(c, view) {
    if (view.mode !== 'scenario' || !view.selectedScenario || !view.selectedScenario.labels) return;
    view.selectedScenario.labels.forEach(label => {
      if (!autoAnnotationVisible(view, label)) return;
      // `align/baseline` 淇濇寔鏃х敾甯冪殑鈥滃乏涓婅閿氱偣鈥濓紝閬垮厤鍦板悕鏁翠綋浣嶇Щ
      drawStyledLabel(c, label.text || '', label.x, label.y, scenarioLabelTextStyle(label), {
        align: 'left', baseline: 'alphabetic',
      });
    });
  }

  /**
   * 命中测试：屏幕坐标 (sx, sy) 落在哪个面状标签的文字盒里。返回 { key, kind, text } 或 null。
   * 用最近一次 plan 的相机/尺度复算（点击前刚渲染过，一致）。
   */
  function hitTestAreaLabel(sx, sy) {
    const lv = lastPlanView;
    if (!lv || !lv.plan || !lv.plan.length || !(lv.scale > 0)) return null;
    const view = { cameraX: lv.cameraX, cameraY: lv.cameraY, cameraScale: lv.scale, w: lv.W, h: lv.H };
    const measure = (text, cand) => (cand && Array.isArray(cand.lines) && cand.lines.length > 1
      ? measureTextBlockWithStyle(cand.lines, cand.style) : measureTextWithStyle(text, cand.style));
    let hit = null;
    for (const p of lv.plan) {
      if (!isAreaLabel(p) || !p.key) continue;
      // 2026-12-13：命中框必须是**文字盒**，不是领土包围盒 —— 用户要虚线框住“岭林”两个字，
      // 不是框住整个省（面板/拖拽误触也大）。旋转标签按 AABB 包住文字。
      const m = measure(p.text, p);
      if (!m || !(m.w > 0) || !(m.h > 0)) continue;
      const cx = (Number(lv.cameraX) || 0) + (Number(p.wx) || 0) * lv.scale;
      const cy = (Number(lv.cameraY) || 0) + (Number(p.wy) || 0) * lv.scale;
      const rad = (Number(p.rotate) || 0) * Math.PI / 180;
      const cc = Math.abs(Math.cos(rad)), ss = Math.abs(Math.sin(rad));
      const bw = m.w * cc + m.h * ss, bh = m.w * ss + m.h * cc;
      const tb = { x0: cx - bw / 2, y0: cy - bh / 2, x1: cx + bw / 2, y1: cy + bh / 2 };
      if (sx < tb.x0 - 6 || sx > tb.x1 + 6 || sy < tb.y0 - 6 || sy > tb.y1 + 6) continue;
      if (!hit || (p.kind === 'polity' && hit.kind !== 'polity')) {
        hit = { key: p.key, kind: p.kind, text: String(p.text || ''), box: tb };
      }
    }
    return hit;
  }

  return { getPlan, drawPlanned, drawPolity, drawTerrain, drawScenarioLabels, setUserLabelOverrides, hitTestAreaLabel };
}
