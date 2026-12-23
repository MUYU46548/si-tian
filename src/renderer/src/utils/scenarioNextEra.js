// utils/scenarioNextEra.js — “以所选剧本新建下一时代”的命名/年代草稿（纯函数）
//
// 用户 2026-12-19：“能快速基于上个剧本的节点拷贝过来做下一个时间节点吗？”
// 复制本体走 store.inheritScenario（唯一实现，不在这里再抄一份）；这里只决定
// “新剧本叫什么、年代从哪起”，让左栏的快捷入口与“新建剧本”对话框共用同一口径。

/**
 * 新剧本名：`<原名> 续`；重名依次 `<原名> 续 2`、`<原名> 续 3`…
 * @param {string} baseName 原剧本名
 * @param {Set<string>|string[]|((name:string)=>boolean)} taken 已占用名字（集合/数组）或判重函数
 */
export function nextEraName(baseName, taken) {
  const base = String(baseName == null ? '' : baseName).trim() || '新剧本';
  const isTaken = typeof taken === 'function'
    ? taken
    : (taken instanceof Set
      ? (n) => taken.has(n)
      : (Array.isArray(taken) ? (n) => taken.includes(n) : () => false));
  let name = `${base} 续`;
  if (isTaken(name)) {
    let i = 2;
    while (isTaken(`${base} 续 ${i}`)) i += 1;
    name = `${base} 续 ${i}`;
  }
  return {
    name,
    era: { roman: '', label: '', startYear: '', endYear: '' },
  };
}

/**
 * 年代草稿：起点接在原剧本终点（只在原文是数字年份时照填），终点留空让用户补。
 * 罗马数字/标名不猜（各剧本的写法不统一：I / OU / ZHENG …），留给“新建 / 管理剧本…”里改。
 * @param {{name?:string, era?:{endYear?:string|number}}} base
 * @param {Set<string>|string[]|((name:string)=>boolean)} taken
 */
export function nextEraDraft(base, taken) {
  const pick = nextEraName(base && base.name, taken);
  const rawEnd = base && base.era && base.era.endYear != null ? String(base.era.endYear).trim() : '';
  const startYear = rawEnd !== '' && Number.isFinite(Number(rawEnd)) ? rawEnd : '';
  return { name: pick.name, era: { roman: '', label: '', startYear, endYear: '' } };
}
