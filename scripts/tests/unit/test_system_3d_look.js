#!/usr/bin/env node
/**
 * Node 单元测试：④ System3DView 观感口径
 *
 * 2026-12-31 口径（C 古观星台 × 甲·夜幕版）：
 *   ① 轨道线 = **实线黄铜**（LineBasicMaterial + SYS3D_THEME.orbit；旧的多圈细虚线退场）
 *   ② 卫星轨道也实线、更淡（SYS3D_THEME.moonOrbit）
 *   ③ 星系名移到底部横幅（nameplate，C 纹样 ◆），星区名副行斜体/宽字距/低饱和
 *   ④ SystemDetail3DView 把所属星域名（parentId → star_domain）塞进 spec3d.sectorName
 *   ⑥ 甲·夜幕版：场景色表 SYS3D_THEME 只有夜幕一份（没有 light 分支），画布底色不随主题变浅
 *   ⑦ 双态壳：编辑开关 / 编辑工具条 / 观景轻卡 / 空态 / fps 默认隐藏 / 标签避让 / 部队标记图标
 *
 * 用法：node scripts/tests/unit/test_system_3d_look.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const V3D = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'System3DView.vue');
// 2026-12-26：单系 2D 删掉 → 这些 spec3d 口径改由 3D 主视图壳（SystemDetail3DView）来守
const V2D = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'SystemDetail3DView.vue');

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (err) {
    results.push({ name, ok: false, detail: (err && err.message) || String(err) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function stripComments(src) {
  return src.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const raw3d = fs.readFileSync(V3D, 'utf8');
const src3d = stripComments(raw3d);
const raw2d = fs.readFileSync(V2D, 'utf8');
const src2d = stripComments(raw2d);
const SCENE = path.join(ROOT, 'src', 'renderer', 'src', 'utils', 'system3dScene.js');
const srcScene = fs.readFileSync(SCENE, 'utf8');

check('t1 主轨道 = 实线黄铜（LineBasicMaterial + SYS3D_THEME.orbit），不再是细虚线', () => {
  assert(/new THREE\.LineBasicMaterial\(\{\s*color:\s*SYS3D_THEME\.orbit\.color,\s*transparent:\s*true,\s*opacity:\s*SYS3D_THEME\.orbit\.opacity/.test(src3d),
    '主轨道不是实线黄铜（缺 LineBasicMaterial + SYS3D_THEME.orbit）');
  assert(!/new THREE\.LineDashedMaterial/.test(src3d), '还留着虚线轨道材质（2026-12-31 起 C 古观星台改实线黄铜）');
  assert(!/orbitLine\.computeLineDistances\(\)/.test(src3d), '主轨道还在算虚线距离');
  assert(/for \(let k = 0; k <= 128; k\+\+\)/.test(src3d), '主轨道折线没闭合（k<=128 首尾同点）');
  return 'ok';
});

check('t2 卫星轨道也实线、更淡（SYS3D_THEME.moonOrbit）', () => {
  assert(/new THREE\.LineBasicMaterial\(\{\s*color:\s*SYS3D_THEME\.moonOrbit\.color,\s*transparent:\s*true,\s*opacity:\s*SYS3D_THEME\.moonOrbit\.opacity/.test(src3d),
    '卫星轨道不是实线（缺 LineBasicMaterial + SYS3D_THEME.moonOrbit）');
  assert(!/mOrbitLine\.computeLineDistances\(\)/.test(src3d), '卫星轨道还在算虚线距离');
  return 'ok';
});

check('t3 星系名移到底部横幅（nameplate），顶部 HUD 不再印星系名', () => {
  assert(/data-testid="sys3d-nameplate"/.test(src3d), '缺 nameplate（data-testid=sys3d-nameplate）');
  assert(/class="sys3d-nameplate-name">\{\{ spec\.star\.name \}\} 恒星系/.test(src3d), 'nameplate 没放星系名');
  assert(/v-if="spec\.sectorName" class="sys3d-nameplate-sector"/.test(src3d), '缺星区名副行');
  assert(!/sys3d-title">\{\{ spec\.star\.name \}\}/.test(src3d), '顶部 HUD 还印着星系名（与底部横幅重复）');
  assert(/\.sys3d-nameplate\s*\{[\s\S]{0,160}?left: 50%;[\s\S]{0,80}?bottom:/.test(raw3d), 'nameplate 不在地部居中（left:50% + bottom）');
  assert(/\.sys3d-nameplate-sector\s*\{[\s\S]{0,160}?font-style: italic;[\s\S]{0,80}?letter-spacing: 0\.22em;/.test(raw3d), '星区名不是斜体 + 宽字距');
  assert(/\.sys3d-nameplate-sector\s*\{[\s\S]{0,200}?color: var\(--ui-muted-foreground\);/.test(raw3d), '星区名不是低饱和灰（--ui-muted-foreground）');
  // 2026-12-31 · C 古观星台：名牌两侧加 ◆ 纹样，星名字距放到 0.12em
  assert(/\.sys3d-nameplate-name\s*\{[\s\S]{0,120}?letter-spacing: 0\.12em;/.test(raw3d), '星名字距不对（C 口径 0.12em）');
  assert(/\.sys3d-nameplate-name::before[\s\S]{0,80}?content: "◆"/.test(raw3d), '名牌缺 C 版 ◆ 纹样');
  return 'ok';
});

check('t4 SystemDetail3DView 把所属星域名（parentId → star_domain）塞进 spec3d.sectorName', () => {
  assert(/systemSectorName = computed\(/.test(src2d), '缺 systemSectorName computed');
  assert(/n\.id === sys\.parentId && n\.layer === 'star_domain'/.test(src2d), '没沿 parentId 找 star_domain');
  assert(/sectorName: systemSectorName\.value/.test(src2d), 'spec3d 没带 sectorName');
  return 'ok';
});

check('t5 3D 名标取星系名：主恒星节点接入后 starName 变“XX主星”，名标不能跟着走', () => {
  assert(/starName:\s*props\.system\?\.displayName \|\| props\.system\?\.name \|\| starName\.value/.test(src2d),
    'spec3d.starName 应先取星系节点名（props.system.displayName / name），再回退 starName（2026-12-26 P2）');
  return 'ok';
});

check('t6 甲·夜幕版：场景色表单源 SYS3D_THEME（只有夜幕一份，亮主题不改画布）', () => {
  const m = srcScene.match(/export const SYS3D_THEME = \{[\s\S]*?\n\};/);
  assert(m, 'system3dScene.js 缺 SYS3D_THEME 场景色表');
  assert(/sceneMode:\s*'night'/.test(m[0]), 'SYS3D_THEME.sceneMode 不是 night（甲·夜幕版）');
  assert(/canvasBg:\s*0x0b0a10/.test(m[0]), '画布底色不是 C 暮色 0x0b0a10');
  assert(/orbit:\s*\{\s*color:\s*0xc8a35a/.test(m[0]), '轨道色不是黄铜 0xc8a35a');
  assert(!/\blight\s*:/.test(m[0]), 'SYS3D_THEME 不该再有 light 分支（亮主题不转浅）');
  assert(/scene\.background = new THREE\.Color\(SYS3D_THEME\.canvasBg\)/.test(src3d), '组件没从 SYS3D_THEME 取画布底色');
  assert(!/theme-light|theme-light|currentTheme|useTheme/.test(src3d), '3D 组件不该按主题切换场景色');
  return 'ok';
});

check('t7 双态壳 + 轻卡 / 空态 / fps 默认隐藏 / 标签避让 / 部队标记图标', () => {
  assert(/data-testid="sys3d-viewcard"/.test(src3d), '缺观景轻卡（sys3d-viewcard）');
  assert(/v-if="picked && editing && !picked\.sprite[^"]*"[\s\S]{0,120}?data-testid="sys3d-card"/.test(src3d), '编辑卡只在编辑态出现（恒星除外）');
  assert(/data-testid="sys3d-empty"/.test(src3d), '缺空态文案');
  assert(/v-show="showFps"/.test(src3d), 'FPS 徽标不是默认隐藏（v-show=showFps）');
  assert(/function layoutLabels\(/.test(src3d), '缺标签避让 layoutLabels');
  assert(/hiddenByOverlap/.test(src3d) && /clipped \+= 1/.test(src3d), '标签避让缺重叠/裁切计数');
  assert(/props\.fleetCards/.test(src3d) && /props\.spaceMarkers/.test(src3d), '部队卡片 / 太空标记没进 3D');
  assert(/makeIconTexture\(kind === 'army' \? 'shield' : 'fleet'/.test(src3d) && /makeIconTexture\(iconKind/.test(src3d), '部队 / 标记图标贴图没建');
  // 双态壳：SystemDetail3DView 顶栏编辑开关 + 编辑态工具条
  assert(/data-testid="sys3d-edit-toggle"/.test(src2d), '主视图壳缺编辑开关');
  assert(/v-if="editing"[\s\S]{0,200}?data-testid="sys-shell-toolbar"/.test(src2d), '缺编辑态工具条');
  assert(/data-testid="system-add-body"/.test(src2d), '工具条缺＋天体');
  assert(/editing=\{type: Boolean|editing: \{ type: Boolean, default: false \}/.test(src3d), 'System3DView 缺 editing prop');
  return 'ok';
});

check('t8 比例重做：行星/卫星/空间站视觉半径 ×sizeExag(1.55)，不动轨道半径', () => {
  assert(/sizeExag:\s*1\.55/.test(srcScene), 'SYS3D_GEOM 缺 sizeExag: 1.55');
  assert(/SYS3D_GEOM\.sizeExag/.test(srcScene), 'buildSystem3dScene 没用 SYS3D_GEOM.sizeExag 放大尺寸');
  assert(/orbit:\s*bodySize\s*\+\s*0\.72\s*\+\s*mi\s*\*\s*0\.5/.test(srcScene),
    '卫星轨道没有从放大后的母星半径起算（内卫星会压进球里）');
  return 'ok';
});

check('t9 铭牌牌匾：势力色（factionPalette 解析口）+ 左色条 + 盾徽 + 无竖针 + 恒星牌匾', () => {
  // 势力归属解析在 SystemDetail3DView：system.faction → factionPalette（与星图同一解析口）
  assert(/import \{ resolveFactionColor \} from '\.\.\/utils\/galaxyLayout\.js'/.test(src2d), 'SystemDetail3DView 没接 resolveFactionColor');
  assert(/props\.system\?\.faction/.test(src2d) && /factionPalette/.test(src2d), '没从星系节点 faction + 世界 factionPalette 取色');
  assert(/factionName:\s*systemFaction\.value\.name/.test(src2d) && /factionColor:\s*systemFaction\.value\.color/.test(src2d),
    'spec3d 没带 factionName / factionColor');
  // 渲染层：色条 + 徽记 + 牌匾主色只读 spec.faction.color，无主回落中性铜
  assert(/const NEUTRAL_ACCENT = '#c8a35a'/.test(src3d), '缺无主中性铜 NEUTRAL_ACCENT');
  assert(/function labelAccent\(opts\)[\s\S]{0,220}?props\.spec && props\.spec\.faction && props\.spec\.faction\.color/.test(src3d),
    'labelAccent 没读 spec.faction.color');
  assert(/className = 'sys3d-bar'/.test(src3d) && /sys3d-emblem-\$\{shape\}/.test(src3d), 'addLabel 没建左色条 + 徽记');
  assert(/shape: 'crest'/.test(src3d), '行星徽记不是盾徽 crest');
  assert(/sys3d-emblem-crest i \{ clip-path: polygon/.test(raw3d), 'CSS 缺盾徽裁切');
  assert(/sys3d-label::before/.test(raw3d) === false, '旧版牌顶小竖针 ::before 还留着');
  // 恒星牌匾（2027-01-02 改：旧图五式纯文字在亮光晕上看不见 → 同款牌匾 + 太阳星芒徽记）
  assert(/shape: 'sun'/.test(src3d), '恒星牌匾缺太阳星芒徽记 shape sun');
  assert(/\.sys3d-emblem-sun i \{ clip-path: polygon/.test(raw3d), 'CSS 缺太阳星芒徽记裁切');
  assert(/\.sys3d-label-star \{[\s\S]{0,260}?height: 25px;/.test(raw3d), '恒星牌匾不是 25px 高的牌匾');
  // 牌匾定位不能把 flex 布局打掉（2027-01-02 探针：display='block' 会让左色条塌成 0 宽）
  assert(!/el\.style\.display = 'block'/.test(src3d), "layoutLabels 还在写 display='block'（会把牌匾 flex 打掉）");
  // 亮色主题铭牌继续用夜幕深牌（--ui-space-* 两主题同值，用户 2027-01-01 拍板）
  const css = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'assets', 'tailwind.css'), 'utf8');
  const light = css.slice(css.indexOf('.theme-light'));
  assert(/--ui-space-plate: rgba\(11, 10, 16, 0\.78\)/.test(light), '亮色主题的铭牌底色被改浅了（必须与夜幕同值）');
  assert(/--ui-space-plate-line: rgba\(211, 160, 90, 0\.34\)/.test(light), '亮色主题的铭牌描边被改浅了');
  return 'ok';
});

check('t10 第 3 步交互收口：近景显类别/归属、悬停高亮、选中牌放大', () => {
  assert(/@pointermove="onPointerMove"/.test(src3d), 'host 没挂 pointermove（悬停高亮）');
  assert(/function onPointerMove\(e\)/.test(src3d) && /hoveredId/.test(src3d), '缺悬停判定 hoveredId');
  assert(/el\.classList\.toggle\('near', nearView\)/.test(src3d), '缺近/远档 near 类');
  assert(/el\.classList\.toggle\('sel', sel\)/.test(src3d) && /el\.classList\.toggle\('hov', hov && !sel\)/.test(src3d),
    '缺选中/悬停类');
  assert(/const nearView = camDist < \(fitDist \|\| 36\) \* 0\.78/.test(src3d), '近档判定不是相对默认全景距离（fitDist × 0.78）');
  // 类先翻再量宽：选中放大后的牌必须按放大尺寸参与避让
  assert(src3d.indexOf("el.classList.toggle('sel', sel)") < src3d.indexOf('const rw = el.offsetWidth'), '先量宽后翻 sel 类 → 选中放大后会互压');
  assert(/\.sys3d-label\.near \.sub, \.sys3d-label\.near \.fac/.test(raw3d), '近景副行（类别/归属）CSS 缺');
  assert(/\.sys3d-label\.sel \{[\s\S]{0,120}?height: 25px;/.test(raw3d), '选中牌没放大（sel 高度 25px）');
  assert(/\.sys3d-label\.hov \{/.test(raw3d), '缺悬停高亮 CSS');
  return 'ok';
});

check('t11 恒星能点：恒星进拾取清单 + 恒星信息卡 + 双星/三星伴星牌匾与拾取', () => {
  // 主恒星：进 pickables、有牌匾（太阳徽记）、卡片显示光谱/特殊类型
  assert(/const starBody = \{[\s\S]{0,260}?pickables\.push\(\{ mesh: star, mat: starMat, body: starBody/.test(src3d),
    '主恒星没进拾取清单（点不到）');
  assert(/addLabel\(starBody\.name, star, 'star', 0, starBody, \{ shape: 'sun' \}\)/.test(src3d),
    '恒星牌匾没建 / 没挂到 starBody');
  assert(/starTypeLabel\(p\.starType\)/.test(src3d) && /p\.kind === 'star'/.test(src3d), '恒星信息卡缺类型文案');
  assert(/p\.kind !== 'star'/.test(src3d), '恒星不该给“进入行星地图”按钮');
  assert(/picked\.kind === 'star'/.test(src3d) && /picked\.kind !== 'star'/.test(src3d),
    '恒星卡片 / 行星编辑卡没区分（编辑态点恒星不能出行星编辑卡）');
  assert(/starId:\s*systemBodies\.value\.primaryStar\?\.id/.test(src2d) && /starType:\s*systemBodies\.value\.primaryStar\?\.starType/.test(src2d),
    'spec3d 没带 starId / starType');
  // 双星 / 三星：伴星（最多 2 颗 = 合计三星）也进拾取清单、有恒星牌匾、用同款颗粒材质
  assert(/pickables\.push\(\{ mesh: cMesh, mat: cMat, body: cBody/.test(src3d), '伴星没进拾取清单');
  assert(/addLabel\(c\.name, cMesh, 'star', 1, cBody, \{ shape: 'sun' \}\)/.test(src3d), '伴星缺恒星牌匾');
  assert(/makeStarMaterial\(c\.tint\)/.test(src3d), '伴星没用恒星颗粒材质');
  assert(/starType:\s*c\?\.starType/.test(srcScene) && /starType:\s*s\.starType \|\| ''/.test(src2d), '伴星 starType 没从节点带进 spec');
  return 'ok';
});

check('t12 恒星类型补全：白矮/红巨/褐矮/中子星/脉冲星/黑洞 + 专用观感（吸积盘/光束）+ 恒星卡改类型 + ＋伴星', () => {
  const ORBIT = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'composables', 'systemOrbit.js'), 'utf8');
  for (const k of ['WD', 'RG', 'BD', 'NS', 'PSR', 'BH']) {
    assert(new RegExp('\\b' + k + ': \\{ center:').test(ORBIT), `STAR_COLORS 缺 ${k}`);
    assert(new RegExp("key: '" + k + "'").test(ORBIT), `STAR_TYPES 缺 ${k}`);
  }
  const detail = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'components', 'NodeDetailPanel.vue'), 'utf8');
  for (const k of ['WD', 'RG', 'BD', 'PSR']) assert(new RegExp("value: '" + k + "'").test(detail), `NodeDetailPanel 光谱下拉缺 ${k}`);
  // 观感表：一张表按 starType 分派（半径分档 / 黑洞吸积盘 / 脉冲星光束）
  assert(/export const STAR_LOOKS = \{/.test(srcScene) && /export function starLookFor/.test(srcScene), 'system3dScene 缺 STAR_LOOKS / starLookFor');
  assert(/WD: \{ radius: 0\.45/.test(srcScene) && /RG: \{ radius: 1\.7/.test(srcScene) && /BH: \{ radius: 0\.72/.test(srcScene),
    'STAR_LOOKS 缺类型半径分档（WD 0.45 / RG 1.7 / BH 0.72）');
  assert(/STAR_LOOKS[\s\S]{0,900}?BH: \{[^}]*disk: true/.test(srcScene), 'STAR_LOOKS 黑洞缺 disk: true');
  assert(/PSR: \{[^}]*beams: true/.test(srcScene), 'STAR_LOOKS 脉冲星缺 beams: true');
  assert(/starLookFor\(input\.starType \|\| ''\)\.radius/.test(srcScene), '主恒星半径没按 starLookFor().radius 缩放');
  assert(/starLookFor\(c\?\.starType \|\| ''\)\.radius/.test(srcScene), '伴星半径没按 starLookFor().radius 缩放');
  // 3D：黑洞专用几何、吸积盘贴图、脉冲星光束、图层自转
  assert(/function makeAccretionDiskTexture\(/.test(src3d) && /makeAccretionDiskTexture\(\)/.test(src3d), '缺黑洞吸积盘贴图');
  assert(/function makeBeamTexture\(/.test(src3d) && /starLook\.beams/.test(src3d), '缺脉冲星光束');
  assert(/isBlackHole \? new THREE\.MeshBasicMaterial\(\{ color: 0x000000 \}\)/.test(src3d), '黑洞视界不是纯黑球');
  assert(/spec\.star\.radius \* 1\.35, spec\.star\.radius \* 3\.4/.test(src3d), '缺黑洞吸积盘环几何');
  assert(/for \(const m of beamMats\) m\.rotation \+= dt/.test(src3d) && /for \(const s of spinExtras\) s\.obj\.rotation\.z \+= dt/.test(src3d),
    '脉冲星光束 / 吸积盘没有自转动画');
  assert(/const starLook = starLookFor\(starType\)/.test(src3d) && /starLook\.glow/.test(src3d), '主恒星没用 STAR_LOOKS');
  // 恒星卡改类型 + ＋伴星（编辑入口）
  assert(/data-testid="sys3d-star-type"/.test(src3d) && /emit\('set-star-type'/.test(src3d), '恒星卡缺类型下拉 / 没发 set-star-type');
  assert(/data-testid="system-add-companion"/.test(src2d) && /function addCompanion\(/.test(src2d), '编辑工具条缺 ＋伴星');
  assert(/layer: 'star'[\s\S]{0,180}?parentStar: prim\.id/.test(src2d), '伴星节点缺 layer=star / parentStar');
  assert(/@set-star-type="on3dSetStarType"/.test(src2d) && /function on3dSetStarType\(/.test(src2d), 'SystemDetail3DView 没接 set-star-type');
  return 'ok';
});

check('t13 非恒星天体类型：矮行星/小行星/彗星/星云/星团（表驱动 + 3D 观感 + 形态下拉 + ＋天体创建类型）', () => {
  const DETAIL = path.join(ROOT, 'src', 'renderer', 'src', 'components', 'NodeDetailPanel.vue');
  const GEODATA = path.join(ROOT, 'src', 'renderer', 'src', 'store', 'geodata.js');
  const srcDetail = stripComments(fs.readFileSync(DETAIL, 'utf8'));
  const srcGeo = fs.readFileSync(GEODATA, 'utf8');
  // 形态表 / 观感表在 system3dScene（单一来源）
  assert(/export const BODY_FORMS = Object\.freeze\(\[/.test(srcScene), '缺 BODY_FORMS 形态表');
  for (const id of ['planet', 'dwarf', 'asteroid', 'comet', 'nebula', 'cluster']) {
    assert(new RegExp("\\{ id: '" + id + "', label: '").test(srcScene), `BODY_FORMS 缺 ${id}`);
  }
  assert(/export const BODY_FORM_LOOKS = Object\.freeze\(\{/.test(srcScene), '缺 BODY_FORM_LOOKS 观感表');
  assert(/export function bodyFormForNode\(node\)/.test(srcScene) && /export function normalizeBodyForm/.test(srcScene),
    '缺 bodyFormForNode / normalizeBodyForm');
  // 3D：按形态分派的几何/材质
  assert(/function makeAsteroidGeometry\(size, seed\)/.test(src3d) && /IcosahedronGeometry\(size, 2\)/.test(src3d),
    '缺不规则小行星几何 makeAsteroidGeometry');
  assert(/function makeCometTail\(size, tint\)/.test(src3d) && /ConeGeometry\(rad, len, 20, 1, true\)/.test(src3d),
    '缺彗尾几何 makeCometTail');
  assert(/holder\.add\(makeCometTail\(body\.size, '#9fdcff'\)\)/.test(src3d), '彗尾没挂到 holder（背离恒星方向）');
  assert(/const isNebula = body\.kind === 'nebula'/.test(src3d) && /makeNebulaTexture\(hashString\(seedKey\)\)/.test(src3d),
    '星云形态没走云气 sprite');
  assert(/const isCluster = body\.kind === 'cluster'/.test(src3d) && /new THREE\.Points\(track\(cGeo\), track\(cMat\)\)/.test(src3d),
    '星团形态没走 Points 点群');
  assert(/cometTailCount \+= 1/.test(src3d) && /stats\.cometTails = cometTailCount/.test(src3d) && /stats\.forms = \{\}/.test(src3d),
    '缺彗尾 / 形态计数（验收读数）');
  // 星云 / 星团改色走 applyPalette 的 sky 分支（没有球面贴图）
  assert(/hit\.sky && hit\.sky\.kind === 'nebula'/.test(src3d) && /hit\.sky\.mats\.main\.color\.set\(eff\.base\)/.test(src3d),
    '星云改色没走 sky 分支');
  // 编辑卡形态下拉 + 事件
  assert(/data-testid="sys3d-form"/.test(src3d) && /v-for="f in bodyForms"/.test(src3d), '编辑卡缺形态下拉 sys3d-form');
  assert(/function onFormChange\(e\)/.test(src3d) && /emit\('set-form', \{ id: p\.id, form \}\)/.test(src3d), '形态下拉没发 set-form');
  assert(/const ORBIT_DRAG_KINDS = new Set\(\['planet', 'dwarf', 'asteroid', 'comet', 'nebula', 'cluster'\]\)/.test(src3d),
    '拖轨道没放开到非恒星天体形态');
  // 小行星/彗星/星云/星团没有行星地图
  assert(/p\.kind !== 'asteroid' && p\.kind !== 'comet' && p\.kind !== 'nebula' && p\.kind !== 'cluster'/.test(src3d),
    '非行星形态仍能给“进入行星地图”');
  assert(/<Button v-if="canDrillPicked"[^>]*data-testid="sys3d-drill"/.test(src3d),
    '编辑卡的行星地图按钮没按 canDrillPicked 隐藏');
  assert(/function bodyOutwardScreenDir\(id\)/.test(src3d), '缺径向外侧屏幕方向探针（彗尾机检用）');
  // 主视图壳：创建类型 + set-form 写口 + specSig 含 kind
  for (const lbl of ['矮行星', '小行星', '彗星', '星云', '星团']) {
    assert(new RegExp("label: '" + lbl + "'").test(src2d), `＋天体创建类型缺 ${lbl}`);
  }
  assert(/const bodyForm = \['dwarf', 'asteroid', 'comet', 'nebula', 'cluster'\]\.includes\(type\.key\)/.test(src2d),
    'createBodyAt 没落 bodyForm');
  assert(/@set-form="on3dSetForm"/.test(src2d) && /function on3dSetForm\(payload\)/.test(src2d), '主视图壳没接 set-form');
  assert(/store\.updateNode\(id, \{ bodyForm: form \}\)/.test(src2d), 'on3dSetForm 没写 node.bodyForm');
  assert(/bodiesSig = [^\n]*map\(b => `\$\{b\.id\}:\$\{b\.kind\}:/.test(src2d),
    'specSig 没把 kind 纳入（改形态不会重建）');
  // 节点面板 + 重生成账本
  assert(/data-testid="node-body-form"/.test(srcDetail) && /function updateBodyForm\(value\)/.test(srcDetail),
    'NodeDetailPanel 缺天体形态下拉 / 写口');
  assert(/GENERATED_EDIT_FIELDS = \[[^\]]*'bodyForm'/.test(srcGeo), '重生成账本缺 bodyForm');
  return 'ok';
});

const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  —— ' + r.detail : ''}`);
console.log(`\n=== 单系 3D 观感 ${results.length - failed.length}/${results.length} 通过 ===`);
process.exit(failed.length ? 1 : 0);
