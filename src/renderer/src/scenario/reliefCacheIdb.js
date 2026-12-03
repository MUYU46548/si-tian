// scenario/reliefCacheIdb.js — 浮雕整幅栅格的**落盘缓存**（IndexedDB，2026-12-03）
//
// 目的（用户拍板"一次烘焙好的地形底图非常有潜力，用户改完底图基本不会再动"）：
// 开图那 0.9s 的整幅烘焙，**第二次打开同一份底图**不该再付 —— 直接从盘上贴回来。
//
// 为什么用 IndexedDB 而不是主进程文件缓存：
//   · 不用加 IPC 通道（`ipcMain.handle` 计数是 AGENTS 的锚点，加一条就要动文档与闸门）；
//   · 浏览器自己管配额与淘汰，渲染进程里同步可用（放 Blob，不是 dataURL，省 1/3 体积）。
//
// 口径：
//   · 键 = `内容指纹|口径`（与内存槽同一套：`heightmapStamp` + `reliefStyleKey()`）；
//   · 值 = `{ width, blob(PNG), minX, minY, w, h, at }`；
//   · 只保留最近 `MAX_ENTRIES` 张（按 at 淘汰）—— 一张 1152×722 PNG ≈ 200~400KB；
//   · 任何异常（隐私模式 / 配额满 / 不支持）都**静默降级成"没有缓存"**，绝不挡渲染。

const DB_NAME = 'sitian-relief-cache';
const STORE = 'raster';
const VERSION = 1;
const MAX_ENTRIES = 24;

let dbPromise = null;

/** 排障日志（默认关；真机脚本用 `--js "window.__SITIAN_RELIEF_CACHE_DEBUG__=true"` 打开） */
const dbg = (...args) => {
  try {
    if (typeof window !== 'undefined' && window && window.__SITIAN_RELIEF_CACHE_DEBUG__) console.error('[relief-cache]', ...args);
  } catch (e) { /* 日志不影响流程 */ }
};

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') { resolve(null); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, VERSION); } catch (e) { resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function tx(db, mode, fn) {
  return new Promise((resolve) => {
    let t;
    try { t = db.transaction(STORE, mode); } catch (e) { resolve(null); return; }
    const store = t.objectStore(STORE);
    let out = null;
    try { out = fn(store); } catch (e) { resolve(null); return; }
    t.oncomplete = () => resolve(out && out.__result !== undefined ? out.__result : out);
    t.onerror = () => resolve(null);
    t.onabort = () => resolve(null);
  });
}

/** 读一张：命中返回记录，否则 null */
export async function idbGetRelief(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    let t;
    try { t = db.transaction(STORE, 'readonly'); } catch (e) { resolve(null); return; }
    const req = t.objectStore(STORE).get(key);
    req.onsuccess = () => { dbg('get', key, req.result ? 'hit' : 'miss'); resolve(req.result || null); };
    req.onerror = () => resolve(null);
    t.onabort = () => resolve(null);
  });
}

/** 写一张 + 顺手淘汰最旧的（按 at） */
export async function idbPutRelief(key, rec) {
  const db = await openDb();
  if (!db) return false;
  const ok = await new Promise((resolve) => {
    let t;
    try { t = db.transaction(STORE, 'readwrite'); } catch (e) { resolve(false); return; }
    t.objectStore(STORE).put({ ...rec, at: Date.now() }, key);
    t.oncomplete = () => { dbg('put', key, 'ok', rec.width, rec.blob && rec.blob.size); resolve(true); };
    t.onerror = () => { dbg('put', key, 'error'); resolve(false); };
    t.onabort = () => { dbg('put', key, 'abort'); resolve(false); };
  });
  if (!ok) return false;
  // 淘汰：多于 MAX_ENTRIES 就删最旧的几张
  try {
    const rows = await new Promise((resolve) => {
      let t;
      try { t = db.transaction(STORE, 'readonly'); } catch (e) { resolve([]); return; }
      const out = [];
      const req = t.objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) { out.push([cur.key, (cur.value && cur.value.at) || 0]); cur.continue(); }
        else resolve(out);
      };
      req.onerror = () => resolve([]);
      t.onabort = () => resolve([]);
    });
    if (rows.length > MAX_ENTRIES) {
      rows.sort((a, b) => a[1] - b[1]);
      const doomed = rows.slice(0, rows.length - MAX_ENTRIES).map((r) => r[0]);
      await new Promise((resolve) => {
        let t;
        try { t = db.transaction(STORE, 'readwrite'); } catch (e) { resolve(); return; }
        const st = t.objectStore(STORE);
        for (const k of doomed) st.delete(k);
        t.oncomplete = () => resolve();
        t.onerror = () => resolve();
        t.onabort = () => resolve();
      });
    }
  } catch (e) { /* 淘汰失败不影响正确性 */ }
  return true;
}

/** 排障：清空（真机脚本用 `window.__SITIAN_RELIEF_CACHE_CLEAR__`） */
export async function idbClearRelief() {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let t;
    try { t = db.transaction(STORE, 'readwrite'); } catch (e) { resolve(false); return; }
    t.objectStore(STORE).clear();
    t.oncomplete = () => resolve(true);
    t.onerror = () => resolve(false);
    t.onabort = () => resolve(false);
  });
}

if (typeof window !== 'undefined' && window) {
  window.__SITIAN_RELIEF_CACHE_CLEAR__ = () => idbClearRelief();
}
