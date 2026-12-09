const { app, BrowserWindow, dialog, ipcMain, Menu, Tray } = require('electron');
const { fork } = require('node:child_process');
const { dirname, join, resolve } = require('node:path');
const { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } = require('node:fs');
let server;
let tray;
let closing = false;
let ready;
const assets = app.isPackaged ? join(process.resourcesPath, 'workbench') : resolve(__dirname, '../../dist');
const headless = process.argv.includes('--headless');
const stopHeadless = process.argv.includes('--stop-headless');
let windowRequested = !headless;
if (app.isPackaged && existsSync(join(process.resourcesPath, 'workbench-portable'))) {
  const portableData = join(dirname(process.execPath), 'Workbench Data');
  process.env.WORKBENCH_SHELL_DATA ||= join(portableData, 'desktop');
  process.env.WORKBENCH_DATA_DIR ||= join(portableData, 'workspace');
  mkdirSync(process.env.WORKBENCH_SHELL_DATA, { recursive: true });
}
if (process.env.WORKBENCH_SHELL_DATA) app.setPath('userData', process.env.WORKBENCH_SHELL_DATA);

const desktopLabels = {
  en: {
    open: 'Open Workbench',
    hide: 'Hide to tray',
    quit: 'Quit Workbench',
    directory: 'Select a project folder',
    stopped: 'Workbench stopped',
    exit: 'The local service stopped. Exit code ',
  },
  'zh-CN': {
    open: '打开工作台',
    hide: '收起到托盘',
    quit: '退出工作台',
    directory: '选择本地项目目录',
    stopped: '服务已退出',
    exit: '本地服务已退出。退出码 ',
  },
};
const desktopLanguagePath = join(app.getPath('userData'), 'language.txt');
let desktopLanguage = 'en';
try {
  if (readFileSync(desktopLanguagePath, 'utf8').trim() === 'zh-CN') desktopLanguage = 'zh-CN';
} catch { /* A new desktop profile opens in English. */ }
if (!app.requestSingleInstanceLock({ headless, stopHeadless }) || stopHeadless) app.quit();
else {
  app.on('second-instance', (_event, _argv, _cwd, request) => {
    if (request?.stopHeadless) {
      if (!windowRequested) app.quit();
    } else if (!request?.headless) {
      windowRequested = true;
      if (ready) void openWindow(ready);
    }
  });
  app.whenReady().then(() => {
    server = fork(join(assets, 'runtime.cjs'), ['--desktop-api'], {
      execPath: process.execPath,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        WORKBENCH_WEB: join(assets, 'web'),
        WORKBENCH_DATA_DIR:
          process.env.WORKBENCH_DATA_DIR ||
          join(process.env.LOCALAPPDATA || app.getPath('userData'), 'Agent Workbench', 'workspace'),
      },
    });
    server.once('message', (msg) => {
      if (msg.type !== 'ready') return;
      ready = msg;
      if (windowRequested) void openWindow(ready);
    });
    server.on('exit', (code) => {
      if (!closing) {
        const labels = desktopLabels[desktopLanguage];
        if (windowRequested) dialog.showErrorBox(labels.stopped, labels.exit + code);
        app.exit(code || 1);
      }
    });
  });
}

function createTray(msg) {
  if (tray || process.platform !== 'win32') return;
  try {
    tray = new Tray(join(assets, 'tray.ico'));
  } catch (error) {
    console.warn('工作台托盘图标加载失败', error.code ?? error.name);
    return;
  }
  tray.setToolTip('Agent Workbench');
  tray.on('click', () => void openWindow(msg));
  updateTrayMenu(msg);
}

function updateTrayMenu(msg) {
  const labels = desktopLabels[desktopLanguage];
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: labels.open, click: () => void openWindow(msg) },
    { label: labels.hide, click: () => BrowserWindow.getAllWindows()[0]?.hide() },
    { type: 'separator' },
    { label: labels.quit, click: () => app.quit() },
  ]));
}

async function openWindow(msg) {
  if (closing) return;
  const existing = BrowserWindow.getAllWindows()[0];
  if (existing) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    return;
  }
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: 'Agent Workbench',
    ...(process.platform === 'win32'
      ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#fffefa', symbolColor: '#486059', height: 52 } }
      : {}),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  ipcMain.handle('workbench:choose-directory', async (event) => {
    const frame = event.senderFrame;
    if (
      event.sender !== window.webContents ||
      !frame ||
      frame !== window.webContents.mainFrame ||
      new URL(frame.url).origin !== msg.origin
    )
      return null;
    const selected = await dialog.showOpenDialog(window, {
      title: desktopLabels[desktopLanguage].directory,
      properties: ['openDirectory'],
    });
    return selected.canceled ? null : (selected.filePaths[0] ?? null);
  });
  ipcMain.handle('workbench:set-appearance', (event, dark) => {
    const frame = event.senderFrame;
    if (
      event.sender !== window.webContents || !frame || frame !== window.webContents.mainFrame ||
      new URL(frame.url).origin !== msg.origin || typeof dark !== 'boolean'
    ) return false;
    if (process.platform !== 'win32') return false;
    window.setTitleBarOverlay({
      color: dark ? '#1b2924' : '#fffefa',
      symbolColor: dark ? '#b0c7bd' : '#486059',
      height: 52,
    });
    return true;
  });
  const panelKeys = ['navigation', 'processMembers', 'processInspector', 'canvasInspector', 'chatMembers', 'composer'];
  const layoutPath = join(app.getPath('userData'), 'panel-layout.json');
  const validSize = ([key, size]) => panelKeys.includes(key) && typeof size === 'number' && Number.isFinite(size) && size >= 100 && size <= 800;
  let panelSizes = {};
  try { panelSizes = Object.fromEntries(Object.entries(JSON.parse(readFileSync(layoutPath, 'utf8'))).filter(validSize)); } catch { /* New or invalid preferences use the defaults. */ }
  const localFrame = (event) => event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && new URL(event.senderFrame.url).origin === msg.origin;
  ipcMain.handle('workbench:set-language', (event, language) => {
    if (!localFrame(event) || (language !== 'en' && language !== 'zh-CN')) return false;
    try {
      writeFileSync(desktopLanguagePath + '.tmp', language);
      renameSync(desktopLanguagePath + '.tmp', desktopLanguagePath);
    } catch {
      return false;
    }
    desktopLanguage = language;
    updateTrayMenu(msg);
    return true;
  });
  ipcMain.handle('workbench:get-panel-sizes', (event) => localFrame(event) ? panelSizes : {});
  ipcMain.handle('workbench:save-panel-sizes', (event, sizes) => {
    if (!localFrame(event) || !sizes || typeof sizes !== 'object' || Array.isArray(sizes)) return false;
    const entries = Object.entries(sizes);
    if (!entries.length || entries.length > panelKeys.length || !entries.every(validSize)) return false;
    const next = { ...panelSizes, ...sizes };
    try { writeFileSync(layoutPath + '.tmp', JSON.stringify(next)); renameSync(layoutPath + '.tmp', layoutPath); panelSizes = next; return true; } catch { return false; }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== msg.origin) event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) =>
    respond(false),
  );
  window.once('ready-to-show', () => {
    if (closing) return;
    createTray(msg);
    window.show();
  });
  await window.loadURL(msg.origin + '/?lang=' + desktopLanguage + '#open=' + msg.bootstrap);
}
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => tray?.destroy());
app.on('before-quit', (event) => {
  if (closing || !server?.connected) return;
  event.preventDefault();
  closing = true;
  server.send('stop');
  server.once('exit', () => app.quit());
});
