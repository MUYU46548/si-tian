const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, protocol } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs').promises;
const matter = require('gray-matter');
const { extractGeodata, listScannedNotes } = require('../../scripts/extract-data');
const { startWatcher, stopWatcher } = require('./vault-watcher');
const { startIndexWatcher } = require('./vaultIndexWatcher');
// ⚠️ 本行是**唯一的 config 导入点**：config.js 里任何在此处被用到的导出都必须一并解构，
//    漏掉不会报错，只会在 handler 被调用时抛 `ReferenceError: xxx is not defined`（实测事故：
//    getCurrentBaseMapKey/setCurrentBaseMapKey 漏解构 → 打开历史剧本必报错）。
//    scripts/tests/unit/test_main_module_wiring.js 会读本源码守住这条不变式。
const { loadConfig, getVaultPath, setVaultPath, getWindowMode, setWindowMode, getCloseQuitsApp, setCloseQuitsApp, getCurrentBaseMapKey, setCurrentBaseMapKey, getLastProjectPath, setLastProjectPath, getGeoContainerDirs, getGeoContainerSkipDirs, setGeoImportDirs } = require('./config');
const { createTray, destroyTray, getTray, getIsQuitting, setIsQuitting } = require('./tray');
const { initUpdater, checkForUpdates, downloadUpdate, quitAndInstall } = require('./updater');
const { registerProjectHandlers } = require('./handlers/projectHandler');
const { registerGitSyncHandlers } = require('./handlers/gitSyncHandler');
// 逐年切片批量落盘（顶层不 require electron 的纯文件层 → 可被 Node 单测直接调用）
const { writeFrames } = require('./handlers/exportFramesHandler');
// 诊断包（发布门槛④）：纯函数 + 零依赖 zip；包内容不含世界观正文，路径全部脱敏
const { buildDiagnostics, writeDiagnostics } = require('./diagPackage');
const { createCredentialStore } = require('./gitCredentialStore');
// 全库只读索引（D1）：与提取器分工 —— 提取器决定“地图节点”，本模块回答“库里有什么”
const vaultIndex = require('./vaultIndex');
// 新建笔记的落点与 frontmatter（唯一实现；规则与理由见该文件头）
const { resolveNoteTarget, buildNoteFrontmatter } = require('./noteTarget');
const log = require('electron-log');

let mainWindow;
let vaultWatcherEnabled = true;
let indexWatcher = null;

// 打包后页面以 file:// 加载，渲染层 fetch(file://) 不被允许（MapLibre 取本地字形 PBF 会失败）。
// 注册只读的 sitian-asset:// 协议，只暴露 dist/ 下的静态资源（字形 PBF 等），不碰用户数据。
protocol.registerSchemesAsPrivileged([
  { scheme: 'sitian-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
function registerAssetProtocol() {
  const distDir = path.resolve(__dirname, '../../dist');
  const MIME = { '.pbf': 'application/x-protobuf', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' };
  try {
    protocol.handle('sitian-asset', async (request) => {
      try {
        const u = new URL(request.url);
        const rel = decodeURIComponent(u.pathname || '').replace(/^\/+/, '');
        const target = path.resolve(distDir, rel);
        if (target !== distDir && !target.startsWith(distDir + path.sep)) return new Response('forbidden', { status: 403 });
        const data = await fs.readFile(target);
        const ext = path.extname(target).toLowerCase();
        return new Response(data, { status: 200, headers: { 'Content-Type': MIME[ext] || 'application/octet-stream' } });
      } catch (e) {
        return new Response('not found', { status: 404 });
      }
    });
  } catch (e) {
    log.error('[main] registerAssetProtocol failed:', (e && e.message) || e);
  }
}

/**
 * 全库索引监听（D2 / T6）：任何 `.md` 增删改 → 250ms 防抖 → 增量重建索引 →
 * 发 `vault-index-updated` 给渲染层。**只更新资料索引，不碰画布**（画布写入仍只归 projectStore）。
 */
function restartIndexWatcher() {
  try { if (indexWatcher) indexWatcher.close(); } catch (e) { /* ignore */ }
  indexWatcher = null;
  const vault = getVaultPath();
  if (!vault) return;
  try {
    indexWatcher = startIndexWatcher(vault, (summary) => {
      try {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('vault-index-updated', summary);
      } catch (e) { /* 窗口已销毁：忽略 */ }
    });
  } catch (e) {
    console.warn('[IndexWatcher] 启动失败（不影响主流程）:', (e && e.message) || e);
    indexWatcher = null;
  }
}

// TypedArray（Float32Array/Uint8Array…）经结构化克隆到达主进程后，JSON.stringify 会退化成
// {"0":…}（无 length）→ 读回即废（高度图 h/biome、地形笔刷 grid 曾被静默清空）。
// 统一序列化为普通数组；浮点保留 3 位小数以控制缓存体积。
function jsonReplacer(key, value) {
  if (ArrayBuffer.isView(value) && typeof value.length === 'number') {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      const n = value[i];
      out[i] = typeof n === 'number' ? Math.round(n * 1000) / 1000 : n;
    }
    return out;
  }
  return value;
}

// P0.4: 主进程全局异常兜底 — electron-log 落盘，不弹系统对话框打断用户
process.on('uncaughtException', (err) => {
  log.error('[main] uncaughtException:', err);
});
process.on('unhandledRejection', (reason) => {
  log.error('[main] unhandledRejection:', reason);
});

// 按配置应用窗口模式（批次A7：默认最大化启动，设置面板可改；三种模式间切换均可还原）
function applyWindowMode(win, mode) {
  if (mode === 'fullscreen') {
    win.setFullScreen(true);
    return;
  }
  if (win.isFullScreen()) win.setFullScreen(false);
  if (mode === 'maximized') {
    win.maximize();
  } else if (win.isMaximized()) {
    win.unmaximize();
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    title: '司天 — 世界观动态构建系统',
    backgroundColor: '#0a0e18',
    // 窗口/任务栏图标（问题2）：打包后 exe 资源由 electron-builder 注入，
    // 开发与未打包运行时由此处提供；macOS 窗口图标由系统取 app bundle，无需设置
    icon: process.platform === 'win32'
      ? path.join(__dirname, '../../build/icon.ico')
      : path.join(__dirname, '../../build/icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  applyWindowMode(mainWindow, getWindowMode());

  if (process.env.NODE_ENV === 'development') {
    // 2026-12-03：开发态 URL 可被环境变量覆盖（默认仍是 5180）。
    // 起因：本机另一个项目的 dev server 占着 5180，示例生成器/截图只能起在别的端口；
    // 而这里原来写死 5180 → 真实 Electron 会去连别人的页面（应用挂载超时）。
    // 打包态走 file://，这个分支只在 dev 用。
    const devPort = Number(process.env.SITIAN_DEV_PORT) || 5180;
    mainWindow.loadURL(process.env.SITIAN_DEV_URL || `http://localhost:${devPort}`);
    if (process.env.OPEN_DEVTOOLS === '1') {
      mainWindow.webContents.openDevTools();
    }
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  // 启动 Vault 文件监听（若已配置知识库路径）
  if (vaultWatcherEnabled) {
    startWatcher(mainWindow, getVaultPath());
  }
  // 资料索引监听（独立于画布 watcher：只重建只读索引）
  restartIndexWatcher();

// 窗口关闭拦截：默认（closeQuitsApp=false）点 × 时最小化到托盘，而非退出；
// closeQuitsApp=true 时直接退出。退出方式：托盘菜单“退出”/ Alt+F4 / Ctrl+Q。
// 每次最小化到托盘都显示气泡提示，让用户始终知道去哪了（批次A12 → 改进：不限首次）。
mainWindow.on('close', (event) => {
  if (getIsQuitting()) return;
  if (getCloseQuitsApp()) {
    app.quit();
    return;
  }
  event.preventDefault();
  mainWindow.hide();
  // ⚠️ 必须 `getTray()`：`tray` 是 tray.js 的模块私有变量，本文件里直接写 `tray`
  //    是**未声明标识符** → 每次点 × 都抛 ReferenceError（主进程 uncaughtException），
  //    气泡提示永远不弹（2026-10-06 真机演练抓到，见 tray.js 的 getTray 注释）。
  const trayRef = getTray();
  if (trayRef) {
    try {
      trayRef.displayBalloon({
        title: '司天已最小化到托盘',
        content: '左键双击恢复 · 右键菜单可退出 · 快捷键 Ctrl+Q 彻底关闭',
        iconType: 'info',
      });
    } catch (e) { /* 部分环境无气泡支持，忽略 */ }
  }
});

// Ctrl+Q 退出 —— **先问渲染层**（2026-10-09 改）
// 旧实现直接 `setIsQuitting(true) + app.quit()`：一个“按了就退、没有任何确认”的隐藏快捷键
// （暮雨实测：根本不知道它存在，担心误触丢数据）。`before-quit` 的 flush 是**兜底**不是**确认** ——
// 它只在落盘失败时才吭声；落盘成功时用户什么都看不见，窗口就没了。
// 现在：决定权交回渲染层（只有它知道 dirty / 有没有未保存改动），
// 它弹完确认框、用户选了“退出司天”后才调 `app-confirm-quit`，我们才真退。
mainWindow.webContents.on('before-input-event', (event, input) => {
  if (input.control && input.key.toLowerCase() === 'q') {
    event.preventDefault();
    try {
      mainWindow.webContents.send('app-request-quit', 'ctrl-q');
    } catch (e) { /* 渲染层已不可达（正在关闭）→ 忽略：用户可再按一次，或走托盘“退出” */ }
  }
});

  // 创建系统托盘
  createTray(mainWindow);

  // 初始化自动更新模块
  initUpdater(mainWindow);
}

// 单实例锁：防止多开
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

app.whenReady().then(async () => {
  await loadConfig();
  // 启动时静默备份 .sitian/ 缓存（P1-2 数据安全；失败不影响启动）
  backupSitianCache();
  registerAssetProtocol();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 🔴 退出前落盘（数据安全承诺）：把“还没写进磁盘的改动”写完再退。
// 拦截点选 `before-quit`：**所有退出路径**（托盘退出 / Ctrl+Q / 点 × 且 closeQuitsApp / 内部 IPC 触发）
// 都会经过它 —— 一处改动覆盖全部入口，不必逐个调用点去改（漏一个就是一条静默丢数据的路）。
// 渲染层无响应时 **2.5s 超时放行**：“退不掉”比“丢最后 800ms”更糟（用户会去任务管理器强杀，那才真丢）。
const FLUSH_BEFORE_QUIT_MS = 2500;
let quitFlushDone = false;

function flushRendererBeforeQuit() {
  return new Promise((resolve) => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents) return resolve({ why: 'no-window' });
    let settled = false;
    const onDone = (_e, payload) => finish('flushed', payload);
    const finish = (why, payload) => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener('app-flush-done', onDone);
      resolve({ why, payload });
    };
    ipcMain.once('app-flush-done', onDone);
    try {
      mainWindow.webContents.send('app-flush-before-quit', 'quit');
    } catch (e) {
      return finish('send-failed');
    }
    setTimeout(() => finish('timeout'), FLUSH_BEFORE_QUIT_MS);
  });
}

// 渲染层确认退出（Ctrl+Q 的第二步，2026-10-09）：见上面 before-input-event 的说明。
// 模块级注册一次（不放 createWindow 里 —— 那里每次建窗会重复挂 listener）。
ipcMain.on('app-confirm-quit', () => {
  setIsQuitting(true);
  app.quit();
});

app.on('before-quit', (event) => {
  if (!quitFlushDone) {
    quitFlushDone = true;
    event.preventDefault();
    flushRendererBeforeQuit().then(({ payload }) => {
      // 🔴 落盘失败必须让用户**看见**（2026-09-24 修）：旧实现只把失败写进渲染层的
      //    `console.warn`，窗口随即关闭 —— 用户以为“已正常退出、改动已保存”，实际未落盘。
      //    退出前是唯一能触达用户的时机，所以用**原生对话框**（不依赖渲染层是否还活着），
      //    并给出“留在窗口”这个出口（数据还在内存里，用户可以导出为文件）。
      const failed = (payload && Array.isArray(payload.failed)) ? payload.failed : [];
      if (failed.length) {
        // 🔴 2026-10-09 修（真事故：暮雨实测“托盘里的退出退不掉”）：
        //    原来是无父窗口的 `dialog.showMessageBoxSync({...})` —— 它是**同步阻塞**的，
        //    而原生模态框若落在主窗口后面 / 屏幕外 / 窗口正藏在托盘里，用户**看不到也点不到**，
        //    主进程就卡在这一句上，表现就是“点了退出毫无反应、也退不掉”（只能去任务管理器）。
        //    修法：先确保主窗口可见并聚焦，再把它作为**父窗口**传入（模态、居中在其上）。
        const parentWin = (mainWindow && !mainWindow.isDestroyed()) ? mainWindow : null;
        try {
          if (parentWin) {
            if (parentWin.isMinimized()) parentWin.restore();
            parentWin.show();
            parentWin.focus();
          }
        } catch (e) { /* noop */ }
        const dlgOpts = {
          type: 'warning',
          buttons: ['仍然退出（放弃未保存的改动）', '留在窗口'],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
          title: '有改动未能保存',
          message: `退出前保存失败，${failed.length} 项改动可能丢失。`,
          detail: failed.map(f => `· ${f.name}${f.error ? '：' + f.error : ''}`).join('\n')
            + '\n\n选择“留在窗口”可返回手动处理（例如把改动导出为文件）。',
        };
        let choice = 0;
        try {
          choice = parentWin
            ? dialog.showMessageBoxSync(parentWin, dlgOpts)
            : dialog.showMessageBoxSync(dlgOpts);
        } catch (e) { choice = 0; }
        if (choice === 1) {
          quitFlushDone = false;   // 允许下次退出重新走拦截
          setIsQuitting(false);
          try {
            if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.focus(); }
          } catch (e) { /* noop */ }
          return;
        }
      }
      setIsQuitting(true);
      app.quit();
    });
    return;
  }
  stopWatcher();
  destroyTray();
});

// IPC: 获取地理数据
ipcMain.handle('get-geodata', async () => {
  try {
    const raw = await fs.readFile(path.join(getVaultPath(), '.sitian', 'geodata.json'), 'utf-8');
    return { success: true, data: JSON.parse(raw) };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 保存坐标数据（仅 JSON）
ipcMain.handle('save-geodata', async (event, data) => {
  try {
    await fs.writeFile(path.join(getVaultPath(), '.sitian', 'geodata.json'), JSON.stringify(data, null, 2), 'utf-8');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 从 Markdown 重新提取
ipcMain.handle('reextract-geodata', async () => {
  try {
    // 目录兜底（2026-11-08）：容器目录来自用户配置，**默认空 = 不猜**。
    const data = await extractGeodata(getVaultPath(), {
      containerDirs: getGeoContainerDirs(),
      skipDirNames: getGeoContainerSkipDirs(),
    });
    // 合并保留旧缓存中的编辑器字段（提取结果只含 nodes/hyperlanes，不含编辑器数据）。
    // 渲染层 reextract() 只更新内存态，若用户此后不触发 saveGeodata，
    // 覆盖写盘会让 interiorData/areaZones/area*/space*/interiorReferenceImages 从磁盘消失。
    const GEODATA_PATH = path.join(getVaultPath(), '.sitian', 'geodata.json');
    const EDITOR_FIELDS = ['domainBorderOverrides', 'interiorData', 'areaZones', 'areaRoutes', 'areaMarkers', 'areaTextLabels', 'areaReferenceImages', 'interiorReferenceImages', 'spaceMarkers', 'fleetCards'];
    try {
      const oldRaw = JSON.parse(await fs.readFile(GEODATA_PATH, 'utf-8'));
      for (const f of EDITOR_FIELDS) {
        if (oldRaw[f] !== undefined && data[f] === undefined) data[f] = oldRaw[f];
      }
    } catch (e) { /* 旧文件不存在/损坏 → 无可合并，按纯提取结果写盘 */ }
    await fs.writeFile(GEODATA_PATH, JSON.stringify(data, null, 2), 'utf-8');
    return { success: true, data };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ===== 剧本地图持久化（独立文件 scenarios.json）=====
ipcMain.handle('save-scenarios', async (event, data) => {
  try {
    await fs.writeFile(path.join(getVaultPath(), '.sitian', 'scenarios.json'), JSON.stringify(data, jsonReplacer, 2), 'utf-8');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('load-scenarios', async () => {
  try {
    const filePath = path.join(getVaultPath(), '.sitian', 'scenarios.json');
    try {
      await fs.access(filePath);
    } catch (e) {
      // File doesn't exist yet, return empty structure
      return { success: true, data: { version: 2, baseMaps: {}, scenarios: {} } };
    }
    const raw = await fs.readFile(filePath, 'utf-8');
    const data = JSON.parse(raw);
    return { success: true, data };
  } catch (err) {
    // Corrupted JSON: return empty + error info (don't crash)
    return { success: false, error: err.message, data: { version: 2, baseMaps: {}, scenarios: {} } };
  }
});

// ===== 数据备份（P1-2）：.sitian/ → .sitian/backups/ 带时间戳，保留最近 3 批 =====
// 2026-10-30 用户拍板：备份目录统一**保留最近 3 份**（原 10 批 = 21MB，其中一大半是同一份
// scenarios.json 的重复快照）。缓存本身可由“重新提取”重建，3 批足够回溯最近几次误操作。
const BACKUP_KEEP = 3;

async function backupSitianCache() {
  try {
    const sitianDir = path.join(getVaultPath(), '.sitian');
    const backupDir = path.join(sitianDir, 'backups');
    await fs.mkdir(backupDir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const copied = [];
    for (const name of ['geodata.json', 'mapdata.json', 'scenarios.json']) {
      const src = path.join(sitianDir, name);
      try {
        await fs.access(src);
      } catch (e) {
        continue; // 文件不存在（如 mapdata 尚未生成）跳过
      }
      const dest = path.join(backupDir, `${name.replace('.json', '')}-${ts}.json`);
      await fs.copyFile(src, dest);
      copied.push(path.basename(dest));
    }
    // 清理旧备份：同一时间戳的 geodata/mapdata 算一批，只保留最近 BACKUP_KEEP 批
    const all = (await fs.readdir(backupDir)).filter(f => f.endsWith('.json'));
    const batches = [...new Set(all.map(f => f.replace(/^(geodata|mapdata)-/, '')))].sort();
    const removeBatches = new Set(batches.slice(0, Math.max(0, batches.length - BACKUP_KEEP)));
    for (const f of all) {
      if (removeBatches.has(f.replace(/^(geodata|mapdata)-/, ''))) {
        await fs.unlink(path.join(backupDir, f)).catch(() => {});
      }
    }
    return { success: true, backupDir, count: copied.length, files: copied };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

ipcMain.handle('backup-sitian-cache', async () => backupSitianCache());

// IPC: 获取 Vault 路径
ipcMain.handle('get-vault-path', () => getVaultPath());

// ===== .sitian 项目文件（Phase 1：独立运行基础）=====
// 文件 I/O 在 handlers/projectHandler.js（内容结构解释在 renderer 的 utils/projectSchema.js）。
// 默认项目目录：用户“文档”下的 SiTianProjects（可通过 project-pick-dir 更改）。
registerProjectHandlers({
  ipcMain, dialog, shell,
  getMainWindow: () => mainWindow,
  getDefaultProjectDir: () => path.join(app.getPath('documents'), 'SiTianProjects'),
  getLastProjectPath,
  setLastProjectPath,
});

// ===== 一键同步到远程仓库（git）=====
// “傻瓜式”：用户填一次仓库地址 → 点“立即同步”，不需要敲任何 git 命令。
// git 调用全在 handlers/gitSyncHandler.js（该文件顶层不 require electron →
// 单测能用本地 bare 仓库当远程做**真实 git 端到端**，无需网络与凭证）。
// 默认同步目录 = 最近项目文件所在目录（渲染层也可显式传 dir）。
//
// 令牌保管（2026-09-22 加固）：放在 userData 下的应用自有凭据文件，用 Electron safeStorage 加密
// （Windows = DPAPI，绑定当前用户）。推送/拉取用之直接喂给 git —— 不再依赖系统凭据管理器"取不取得回来"。
const gitCredentialStore = createCredentialStore({
  dir: app.getPath('userData'),
  encrypt: (s) => {
    try { return safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s).toString('base64') : null; }
    catch (e) { return null; }
  },
  decrypt: (s) => {
    try { return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(String(s), 'base64')) : null; }
    catch (e) { return null; }
  },
});
registerGitSyncHandlers({
  ipcMain,
  credentialStore: gitCredentialStore,
  getDefaultSyncDir: () => {
    const last = getLastProjectPath();
    return last ? path.dirname(last) : '';
  },
});

// ===== .sitian/config/*.json 通用读写（P0-2 标签样式预设 / P1-4 标记类型）=====
// 只认白名单键名 → 文件名，杜绝路径穿越；文件不存在返回 data:null（调用方用内置默认值）
const SITIAN_CONFIG_FILES = {
  labelPresets: 'label-presets.json',
  markerTypes: 'marker-types.json',
  // 新建笔记的落点（用户设置；留空 = 走自动规则：有 03 设定 用层级子目录，否则库根）
  noteTarget: 'note-target.json',
};

function sitianConfigPath(name) {
  const file = SITIAN_CONFIG_FILES[name];
  return file ? path.join(getVaultPath(), '.sitian', 'config', file) : null;
}

ipcMain.handle('get-sitian-config', async (event, name) => {
  const p = sitianConfigPath(name);
  if (!p) return { success: false, error: `unknown config name: ${name}` };
  try {
    const raw = await fs.readFile(p, 'utf-8');
    return { success: true, data: JSON.parse(raw) };
  } catch (err) {
    return { success: true, data: null };
  }
});

ipcMain.handle('set-sitian-config', async (event, name, data) => {
  const p = sitianConfigPath(name);
  if (!p) return { success: false, error: `unknown config name: ${name}` };
  try {
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, JSON.stringify(data, null, 2), 'utf-8');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 窗口启动模式（批次A7）：读取 / 设置（立即生效并持久化）
ipcMain.handle('get-window-mode', () => getWindowMode());
ipcMain.handle('set-window-mode', async (event, mode) => {
  const applied = await setWindowMode(mode);
  if (mainWindow && !mainWindow.isDestroyed()) {
    applyWindowMode(mainWindow, applied);
  }
  return { success: true, mode: applied };
});

// IPC: 关闭行为（批次A12）：读取 / 设置“点 × 直接退出”开关（持久化）
ipcMain.handle('get-close-quits-app', () => getCloseQuitsApp());
ipcMain.handle('set-close-quits-app', async (event, v) => {
  const applied = await setCloseQuitsApp(v);
  return { success: true, closeQuitsApp: applied };
});

// IPC: 当前激活底图键（P0 持久化）
ipcMain.handle('get-current-basemap-key', () => getCurrentBaseMapKey());
ipcMain.handle('set-current-basemap-key', async (event, key) => {
  const applied = await setCurrentBaseMapKey(key);
  return { success: true, currentBaseMapKey: applied };
});

// IPC: 选择 Vault 库目录（首次引导/设置面板），校验 .obsidian 后保存并重新提取（2026-08-16）
ipcMain.handle('select-vault-path', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Obsidian 知识库目录（应包含 .obsidian 文件夹）',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { success: false, canceled: true };
    }
    const selected = result.filePaths[0];
    const validation = await validateVaultPath(selected);
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }
    await setVaultPath(selected);
    return { success: true, path: selected };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 直接设置 Vault 路径（设置面板手动输入）
ipcMain.handle('set-vault-path', async (event, newPath) => {
  try {
    if (!newPath || typeof newPath !== 'string') {
      return { success: false, error: '路径无效' };
    }
    const validation = await validateVaultPath(newPath);
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }
    await setVaultPath(newPath);
    // 换库后重启索引监听（旧库的 watcher 必须收掉，否则会往新库里写旧索引）
    restartIndexWatcher();
    return { success: true, path: newPath };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ── 按目录补上层（2026-11-08）──────────────────────────────────────────────
// 有些条目没写“上层区域”，但归档在一个以地名命名的目录里（`<容器目录>/<地名目录>/<条目>.md`）。
// 这里只存**用户给的**两张表，默认空 = 不猜；判断规则在 `scripts/lib/vaultClassify.js`。
ipcMain.handle('get-geo-import-dirs', async () => {
  return { success: true, containerDirs: getGeoContainerDirs(), skipDirs: getGeoContainerSkipDirs() };
});

ipcMain.handle('set-geo-import-dirs', async (event, payload) => {
  try {
    const p = payload || {};
    const clean = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
    const res = await setGeoImportDirs({
      containerDirs: p.containerDirs === undefined ? undefined : clean(p.containerDirs),
      skipDirs: p.skipDirs === undefined ? undefined : clean(p.skipDirs),
    });
    return { success: true, ...res };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// 校验目录是否为 Obsidian 库（存在 .obsidian 目录）
async function validateVaultPath(dirPath) {
  try {
    const stat = await fs.stat(dirPath);
    if (!stat.isDirectory()) return { valid: false, error: '选择的不是文件夹' };
    const obsidianDir = path.join(dirPath, '.obsidian');
    await fs.access(obsidianDir);
    return { valid: true };
  } catch (e) {
    return { valid: false, error: '目录下未找到 .obsidian 文件夹，请选择 Obsidian 知识库根目录' };
  }
}

// IPC: 创建 Obsidian 笔记（从 draft 节点创建）
// 🔴 落点与 frontmatter 的规则全在 `noteTarget.js`（唯一实现，可被 Node 单测直接跑）：
//    ① 用户指定 `targetDir` → 用它；② 库里有 `03 设定` → 用层级子目录；③ 都没有 → 库根（usedRootFallback）。
//    frontmatter 只写 `层级` / `上层区域` / `tags`，**绝不写 coordinate**（AGENTS 红线）。
ipcMain.handle('create-obsidian-note', async (event, payload) => {
  const { name, layer, parentId, parentName, targetDir, tags = [], content = '' } = payload || {};
  const vault = getVaultPath();
  if (!vault) return { success: false, error: '未设置知识库路径' };

  try {
    // 用户在设置里指定的“新笔记目录”优先于调用方传的（设置是长期意愿，payload 是一次性）
    let configured = '';
    try {
      const p = sitianConfigPath('noteTarget');
      if (p) {
        const raw = await fs.readFile(p, 'utf-8');
        const j = JSON.parse(raw);
        if (j && typeof j.dir === 'string') configured = j.dir;
      }
    } catch (e) { configured = ''; }   // 没有配置 / 坏 JSON → 走自动规则（不阻断转正）

    const wantDir = configured || targetDir || '';
    const target = resolveNoteTarget({
      vault, layer, targetDir: wantDir,
      // 用同步版探目录（这里只探一次；`fs` 在上方是 promises 版，不能直接给它）
      pathExists: (p) => { try { return require('fs').existsSync(p); } catch (e) { return false; } },
    });
    if (!target.dir) return { success: false, error: target.reason || '目标目录不合法' };
    await fs.mkdir(target.dir, { recursive: true });

    // 文件名
    const safeName = String(name || '未命名').replace(/[\\/:*?"<>|]/g, '_');
    const filePath = path.join(target.dir, safeName + '.md');

    // 检查文件是否已存在
    try {
      await fs.access(filePath);
      return { success: false, error: '文件已存在' };
    } catch (e) { /* 文件不存在，继续创建 */ }

    const frontmatter = buildNoteFrontmatter({ layer, tags, parentName, parentId });

    // 写入文件
    const fileContent = matter.stringify(content || `# ${name}\n\n`, frontmatter);
    await fs.writeFile(filePath, fileContent, 'utf-8');

    // filename 一并返回：渲染端转正流程要用“文件名主干”推导节点 id（normalizeId(文件名)），
    // 与 extract-data 的 id 生成规则对齐；仅从 path 反推在语义上不够明确，故显式给出
    return {
      success: true,
      path: path.relative(vault, filePath),
      filename: safeName,
      // 落点自查（渲染端/用例可据此说清"放在哪、为什么"）
      dir: path.relative(vault, target.dir) || '.',
      dirSource: target.source,
      usedRootFallback: !!target.usedRootFallback,
    };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 读取 Obsidian 笔记内容
ipcMain.handle('read-obsidian-note', async (event, sourcePath) => {
  try {
    const fullPath = path.join(getVaultPath(), sourcePath);
    const raw = await fs.readFile(fullPath, 'utf-8');
    const { data: frontmatter, content } = matter(raw);
    
    const wikilinks = [];
    const linkRegex = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
    let match;
    while ((match = linkRegex.exec(content)) !== null) {
      wikilinks.push(match[1].trim());
    }
    
    return { success: true, data: { frontmatter, content, wikilinks } };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 在文件管理器中显示
ipcMain.handle('reveal-in-explorer', async (event, fullPath) => {
  try {
    shell.showItemInFolder(fullPath);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 打开外部 URL（如 obsidian:// 协议）
ipcMain.handle('open-external', async (event, url) => {
  try {
    await shell.openExternal(url);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ===== 批量导入笔记（P2-1，纯创建式：只创建不修改）=====
const ILLEGAL_CHARS = /[\\/:*?"<>|]/g;
const LAYER_IMPORT_DIRS = {
  star_domain: ['03 设定', '11 地理系统', '星域'],
  galaxy: ['03 设定', '11 地理系统', '星系'],
  planet: ['03 设定', '11 地理系统', '行星'],
};
const LAYER_IMPORT_CN = { star_domain: '星域', galaxy: '星系', planet: '行星', city: '城市', town: '城镇', village: '村庄', facility: '设施', location: '地点', region: '区域' };

function sanitizeFileName(name) {
  return path.basename(String(name || '').trim()).replace(ILLEGAL_CHARS, '_');
}

ipcMain.handle('batch-import-notes', async (event, payload) => {
  const { worldName = '', layer = 'location', names = [], parentName = '' } = payload || {};
  const vault = getVaultPath();
  const created = [];
  const skipped = [];
  const errors = [];
  try {
    // 目标目录：地理类 → 11 地理系统/<层级>；地点类 → 02 场景地点/<世界>/<父节点?>
    // 🔴 与转正同一条口径（2026-10-24）：库里**没有** `03 设定` 就别替他造这棵树 → 落到库根。
    let usedRootFallback = false;
    let hasConvention = false;
    try { hasConvention = require('fs').existsSync(path.join(vault, '03 设定')); } catch (e) { hasConvention = false; }
    let targetDir;
    if (!hasConvention) {
      targetDir = vault;
      usedRootFallback = true;
    } else if (LAYER_IMPORT_DIRS[layer]) {
      targetDir = path.join(vault, ...LAYER_IMPORT_DIRS[layer]);
    } else {
      const worldDir = sanitizeFileName(worldName) || '未分类';
      targetDir = path.join(vault, '03 设定', '02 场景地点', worldDir);
      if (parentName) targetDir = path.join(targetDir, sanitizeFileName(parentName));
    }
    await fs.mkdir(targetDir, { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    for (const rawName of names) {
      const name = String(rawName || '').trim();
      if (!name) continue;
      const safeName = sanitizeFileName(name);
      if (!safeName) {
        errors.push({ name, reason: '文件名非法' });
        continue;
      }
      const filePath = path.join(targetDir, safeName + '.md');
      // 红线：只创建不修改 —— 已存在即跳过，绝不覆盖
      try {
        await fs.access(filePath);
        skipped.push({ name, reason: '已存在' });
        continue;
      } catch (e) { /* 不存在 → 创建 */ }
      const lines = [
        '---',
        'publish: true',
        'tags:',
        `- ${name}`,
        '- 场景地点',
        parentName ? `上层区域: '[[${parentName}]]'` : null,
        `创建日期: ${today}`,
        `层级: ${LAYER_IMPORT_CN[layer] || layer}`,
        '---',
        '',
        `# ${name}`,
        '',
      ].filter(l => l !== null);
      try {
        const nl = '\n';
        await fs.writeFile(filePath, lines.join(nl) + nl, 'utf-8');
        created.push({ name, path: filePath });
      } catch (e) {
        errors.push({ name, reason: e.message });
      }
    }
    return { success: true, targetDir, usedRootFallback, created, skipped, errors };
  } catch (err) {
    return { success: false, error: err.message, created, skipped, errors };
  }
});

// IPC: 列出知识库笔记清单（**只读**，供“笔记改名 → 断线检测”对账）
//
// 为什么需要这条通道：项目态下知识库的 add/unlink 事件在渲染层被整条拦掉（防两套事实源混流，
// 见 geodata 的 `handleNodeUpdated`）→ 用户在 Obsidian 里改名，司天既不知道、也不提示，
// 下次“导入知识库内容”就把新名当新实体补进来、旧实体成孤儿（R15，2026-09-27 稽核）。
//
// 🔴 扫描实现**复用提取器的 `listScannedNotes`**，不在这里另写一套目录常量：
//    两份口径漂移会让“断线”误报（把正常笔记说成丢了），比不检测更坏。
//    `scripts/tests/cases/test_75_*` 守卫直接读本文件，确认没有第二份 walk 实现。
ipcMain.handle('list-vault-notes', async () => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径', notes: [] };
    const notes = listScannedNotes(vault);
    return { success: true, vault, notes, count: notes.length };
  } catch (err) {
    return { success: false, error: err.message, notes: [] };
  }
});

// ===== 全库只读索引 / 实体候选（D1，2026-10-19）=====
// 🔴 与 list-vault-notes 的分工：那个只列“扫描范围内的地图笔记”（断线对账用）；
//    这里索引**全库** .md（1,353 篇），只读、不写笔记、不碰画布。
//    索引落 `<vault>/.sitian/note-index.json`（可删可重建）。
ipcMain.handle('vault-index-build', async (event, opts) => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径' };
    const options = {
      forceFull: !!(opts && opts.forceFull),
      scanDirs: Array.isArray(opts && opts.scanDirs) ? opts.scanDirs.filter((d) => typeof d === 'string') : undefined,
      excludeDirs: Array.isArray(opts && opts.excludeDirs) ? opts.excludeDirs.filter((d) => typeof d === 'string') : undefined,
    };
    const { summary } = vaultIndex.buildIndex(vault, options);
    return { success: true, ...summary };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('vault-index-status', async () => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径' };
    return { success: true, ...vaultIndex.indexStatus(vault) };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// 索引里的**全部笔记路径**（只读；B1 2026-11-05）。
// 为什么不用 `list-vault-notes`：那个只列“扫描范围内的地图笔记”（断线对账口径），
// 而标记/剧本绑的是**任意资料笔记** —— 用错清单会把"绑得好好的"笔记误报成“找不到了”。
// 这里只回路径（不回正文、不回索引全文），判断「绑着的那篇还在不在」够用。
ipcMain.handle('vault-index-paths', async () => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径', paths: [] };
    const idx = vaultIndex.loadIndex(vault);
    if (!idx) return { success: false, error: '资料索引尚未建立（设置 → 资料索引 → 重建索引）', paths: [] };
    return { success: true, paths: Object.keys(idx.files || {}) };
  } catch (err) {
    return { success: false, error: err.message, paths: [] };
  }
});

ipcMain.handle('vault-note-read', async (event, relPath) => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径' };
    if (!relPath || typeof relPath !== 'string') return { success: false, error: '缺少笔记路径' };
    // containment / 大小上限都在 vaultIndex 内做（主进程唯一入口，渲染层拿不到任意文件）
    return { success: true, data: vaultIndex.readNote(vault, relPath) };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('vault-index-search', async (event, query, limit) => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径' };
    const idx = vaultIndex.loadIndex(vault);
    if (!idx) return { success: false, error: '资料索引尚未建立（设置 → 资料索引 → 重建索引）', results: [] };
    return { success: true, results: vaultIndex.searchIndex(idx, query, limit) };
  } catch (err) {
    return { success: false, error: err.message, results: [] };
  }
});

ipcMain.handle('vault-entity-candidates', async (event, rules) => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径', candidates: [] };
    const idx = vaultIndex.loadIndex(vault);
    if (!idx) return { success: false, error: '资料索引尚未建立（设置 → 资料索引 → 重建索引）', candidates: [] };
    const out = vaultIndex.discoverCandidates(idx, rules || {});
    return { success: true, ...out };
  } catch (err) {
    return { success: false, error: err.message, candidates: [] };
  }
});

ipcMain.handle('vault-classify-report', async () => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径' };
    const idx = vaultIndex.loadIndex(vault);
    if (!idx) return { success: false, error: '资料索引尚未建立（设置 → 资料索引 → 重建索引）' };
    // 纯计算：只读索引 + 启发归类（不改文档、不写库）
    const report = vaultIndex.classifyReport(idx);
    return { success: true, report };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// 阅读器：wikilink 目标 → 笔记路径（标题/别名/文件名/相对路径；重名给候选）
ipcMain.handle('vault-note-resolve', async (event, name) => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径' };
    const idx = vaultIndex.loadIndex(vault);
    if (!idx) return { success: false, error: '资料索引尚未建立' };
    return { success: true, ...vaultIndex.resolveNote(idx, name) };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// 阅读器：正文全文搜索（元数据命中优先，再按需读正文）
ipcMain.handle('vault-note-search', async (event, query, limit) => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径', results: [] };
    const idx = vaultIndex.loadIndex(vault);
    if (!idx) return { success: false, error: '资料索引尚未建立（设置 → 资料索引 → 重建索引）', results: [] };
    return { success: true, results: vaultIndex.searchIndexDeep(vault, idx, query, limit) };
  } catch (err) {
    return { success: false, error: err.message, results: [] };
  }
});

// 阅读器：附件（图片）→ dataUrl；限库根、限 8MB
ipcMain.handle('vault-asset-read', async (event, relPath, fromNote) => {
  try {
    const vault = getVaultPath();
    if (!vault) return { success: false, error: '未设置知识库路径' };
    if (!relPath || typeof relPath !== 'string') return { success: false, error: '缺少附件路径' };
    return { success: true, data: vaultIndex.readAsset(vault, relPath, fromNote) };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 获取 Vault 监听状态
ipcMain.handle('get-watcher-status', () => vaultWatcherEnabled);

// IPC: 切换 Vault 监听
ipcMain.handle('set-watcher-status', (event, enabled) => {
  vaultWatcherEnabled = enabled;
  if (enabled) {
    startWatcher(mainWindow, getVaultPath());
  } else {
    stopWatcher();
  }
  return { success: true };
});

// IPC: 渲染进程错误上报（P0.4）— electron-log 落盘，供用户反馈时排查
ipcMain.handle('report-error', (event, payload) => {
  try {
    const { message, stack, component, info, extra } = payload || {};
    log.error('[renderer]', message, {
      component,
      info,
      stack,
      extra,
    });
  } catch (e) {
    log.error('[renderer] report-error 处理失败:', e);
  }
  return { success: true };
});

// IPC: 应用内卸载入口（批次A11）：定位 NSIS 生成的卸载器并打开
// 开发模式（源码运行，非 asar 打包）无安装目录，返回 dev:true 提示无需卸载
ipcMain.handle('uninstall-app', async () => {
  try {
    // 仅打包环境（app.asar）才有真实安装目录
    if (!app.isPackaged) {
      return { success: false, dev: true };
    }
    const installDir = path.dirname(app.getPath('exe'));
    let uninstaller = null;
    try {
      const entries = await fs.readdir(installDir);
      uninstaller = entries.find((f) => /^SiTian Setup.*__uninstaller\.exe$/i.test(f));
    } catch (e) {
      return { success: false, error: '读取安装目录失败：' + e.message };
    }
    if (!uninstaller) {
      // 回退：打开系统“程序和功能”供手动卸载
      shell.openExternal('control.exe /name Microsoft.ProgramsAndFeatures').catch(() => {});
      return { success: false, error: '未找到卸载程序，已为你打开系统卸载面板' };
    }
    await shell.openPath(path.join(installDir, uninstaller));
    // 卸载器需要回收正在运行的 SiTian 文件句柄：先安全退出本进程，让 NSIS 完成删除。
    // 延迟 600ms 确保卸载器已启动并接管，避免先 quit 导致 shell.openPath 取消。
    setTimeout(() => {
      try { app.quit(); } catch (e) { /* 忽略退出异常 */ }
    }, 600);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// IPC: 自动更新
ipcMain.handle('update:check', () => {
  return checkForUpdates();
});

ipcMain.handle('update:download', () => {
  return downloadUpdate();
});

ipcMain.handle('update:install', () => {
  quitAndInstall();
});

// IPC: 获取地图数据（key 支持 worldId/planetId 与旧版纯 planetId）
ipcMain.handle('get-map-data', async (event, planetId) => {
  try {
    const MAP_PATH = path.join(getVaultPath(), '.sitian', 'mapdata.json');
    const raw = await fs.readFile(MAP_PATH, 'utf-8');
    const data = JSON.parse(raw);
    // 兼容旧版：新 key（含 / 前缀）读不到时回退纯 planetId
    const legacyKey = String(planetId).split('/').pop();
    return { success: true, data: data[planetId] ?? data[legacyKey] ?? null };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 保存地图数据
ipcMain.handle('save-map-data', async (event, planetId, mapData) => {
  try {
    const MAP_PATH = path.join(getVaultPath(), '.sitian', 'mapdata.json');
    let allData = {};
    try {
      const raw = await fs.readFile(MAP_PATH, 'utf-8');
      allData = JSON.parse(raw);
    } catch (e) {
      // File doesn't exist yet
    }
    allData[planetId] = mapData;
    await fs.writeFile(MAP_PATH, JSON.stringify(allData, jsonReplacer, 2), 'utf-8');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 清除坐标缓存
ipcMain.handle('clear-coordinate-cache', async () => {
  try {
    const GEODATA_CACHE = path.join(getVaultPath(), '.sitian', 'geodata.json');
    const MAP_CACHE = path.join(getVaultPath(), '.sitian', 'mapdata.json');
    
    // 删除坐标缓存
    try {
      await fs.unlink(GEODATA_CACHE);
    } catch (e) {
      // 文件不存在则忽略
    }
    
    // 删除地图缓存
    try {
      await fs.unlink(MAP_CACHE);
    } catch (e) {
      // 文件不存在则忽略
    }
    
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 选择参考图并读取为 base64 dataURL
ipcMain.handle('select-reference-image', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择参考底图（手绘草图 / 大陆轮廓）',
      properties: ['openFile'],
      filters: [
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { success: false, canceled: true };
    }
    
    const filePath = result.filePaths[0];
    const ext = path.extname(filePath).toLowerCase().replace('.', '') || 'png';
    const mimeMap = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
      bmp: 'image/bmp',
    };
    const mime = mimeMap[ext] || 'image/png';
    
    // 限制大小（10MB），避免 base64 撑爆 mapdata.json
    const stat = await fs.stat(filePath);
    if (stat.size > 10 * 1024 * 1024) {
      return { success: false, error: '图片超过 10MB 限制，请压缩后再导入' };
    }
    
    const buffer = await fs.readFile(filePath);
    const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
    return { success: true, dataUrl, fileName: path.basename(filePath) };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 弹出保存对话框并写入 PNG 文件（导出）
ipcMain.handle('save-export-file', async (event, { dataUrl, defaultName }) => {
  try {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出图片',
      defaultPath: path.join(app.getPath('pictures'), defaultName || 'sitian-export.png'),
      filters: [
        { name: 'PNG 图片', extensions: ['png'] },
      ],
    });
    if (result.canceled || !result.filePath) {
      return { success: false, canceled: true };
    }
    
    const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    await fs.writeFile(result.filePath, buffer);
    return { success: true, path: result.filePath };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 弹出保存对话框并写入 UTF-8 文本（导出 SVG 矢量图 / scenarios.json 数据）
ipcMain.handle('save-text-file', async (event, { text, defaultName, kind }) => {
  try {
    const isSvg = kind === 'svg';
    const baseDir = isSvg ? app.getPath('pictures') : app.getPath('documents');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: isSvg ? '导出 SVG 矢量图' : '导出剧本数据（scenarios.json）',
      defaultPath: path.join(baseDir, defaultName || (isSvg ? 'sitian-map.svg' : 'scenarios.json')),
      filters: isSvg
        ? [{ name: 'SVG 矢量图', extensions: ['svg'] }]
        : [{ name: 'JSON 数据', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) {
      return { success: false, canceled: true };
    }
    await fs.writeFile(result.filePath, typeof text === 'string' ? text : String(text ?? ''), 'utf8');
    return { success: true, path: result.filePath, bytes: Buffer.byteLength(String(text ?? ''), 'utf8') };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 导出诊断包（发布门槛④，2026-11-05）
// 包内容 = 版本 / 环境 / 配置摘要（脱敏）/ 最近日志尾 / 最近一次错误 / 项目**计数**；
// 绝不读项目文件与笔记正文。`payload.target` 给了就不弹对话框（演练/用例用）。
ipcMain.handle('diag-export', async (event, payload = {}) => {
  try {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
    let target = typeof payload.target === 'string' && payload.target ? payload.target : '';
    if (!target) {
      const r = await dialog.showSaveDialog(mainWindow, {
        title: '导出诊断包（不含世界观正文）',
        defaultPath: path.join(app.getPath('documents'), `sitian-diagnostics-${stamp}.zip`),
        filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
      });
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      target = r.filePath;
    }
    let logDir = '';
    try { logDir = path.dirname(log.transports.file.getFile().path); } catch (_) { logDir = ''; }
    if (!logDir) { try { logDir = app.getPath('logs'); } catch (_) { logDir = ''; } }
    let screen = null;
    try {
      const { screen: sc } = require('electron');
      const d = sc.getPrimaryDisplay();
      screen = { w: d.size.width, h: d.size.height, scale: d.scaleFactor };
    } catch (_) { screen = null; }
    const vault = getVaultPath();
    const lastProject = getLastProjectPath();
    const diag = buildDiagnostics({
      version: app.getVersion(),
      packaged: app.isPackaged,
      locale: app.getLocale(),
      versions: process.versions,
      platform: process.platform,
      arch: process.arch,
      osRelease: `${os.type()} ${os.release()}`,
      cpuCount: (os.cpus() || []).length,
      totalMemoryGB: os.totalmem() / (1024 * 1024 * 1024),
      screen,
      vaultPath: vault,
      lastProjectPath: lastProject,
      secrets: [vault, lastProject].filter(Boolean),
      stats: payload.stats || {},
      // 保存链分段读数（卡「保存链分段读数进诊断包」）：渲染侧传 `__SITIAN_SAVE_LOG__`，
      // 白名单/脱敏/封顶全在 `diagPackage.sanitizeSaveChain` 里做（唯一出口）。
      saveChain: payload.saveChain || [],
      logDir,
      logOptions: { maxFiles: 3, maxLines: 400 },
    });
    const res = writeDiagnostics(target, diag);
    if (res.ok) log.info('[diag] 诊断包已导出：', target);
    // `logDir` 回给界面做“日志在哪”的提示；包里的日志目录只写占位符
    return { ...res, logDir };
  } catch (err) {
    log.error('[diag] 导出失败:', err);
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

// IPC: 打开示例项目（发布门槛②，2026-11-05）
// 安装包自带一份**自造**示例（`sample/示例世界.sitian`：72 省 / 4 势力 / 两段时代）。
// 🔴 必须**复制到文档目录再打开**：asar 里的文件是只读的，直接开会话里一保存就失败，
//    而且会把“只读”伪装成“保存不了”的 bug。
ipcMain.handle('sample-project-open', async () => {
  try {
    const src = path.join(app.getAppPath(), 'sample', '示例世界.sitian');
    try { await fs.access(src); } catch (_) {
      return { ok: false, error: '安装包内没有示例项目（sample/示例世界.sitian）' };
    }
    const dir = path.join(app.getPath('documents'), 'SiTianProjects');
    await fs.mkdir(dir, { recursive: true });
    let target = path.join(dir, '示例世界.sitian');
    for (let i = 2; i < 100; i++) {
      try { await fs.access(target); } catch (_) { break; }
      target = path.join(dir, `示例世界-${i}.sitian`);
    }
    await fs.copyFile(src, target);
    log.info('[sample] 示例项目已复制到：', target);
    return { ok: true, path: target };
  } catch (err) {
    log.error('[sample] 打开示例项目失败:', err);
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

// IPC: 逐年切片批量导出 —— **一次选目录，写 N 帧 + frames.json 清单**（2026-10-02）
// 为什么不是“多调几次 save-text-file”：那两个通道每次调用都弹一个模态保存框，
// 11 帧 = 用户按 11 次“保存”。批次落盘逻辑全在 handlers/exportFramesHandler.js（可单测）。
ipcMain.handle('export-scenario-frames', async (event, payload = {}) => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择逐年切片的导出目录（会在其中新建一个子目录）',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths.length) {
      return { success: false, canceled: true };
    }
    const r = await writeFrames(result.filePaths[0], payload);
    return r;
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// 单实例锁：第二个实例尝试启动时，聚焦现有窗口
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});