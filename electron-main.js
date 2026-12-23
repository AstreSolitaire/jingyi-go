'use strict';
/*
 * 鲸弈 JINGYI · 桌面版主进程（Electron）
 * - 启动内置本地服务（随机空闲端口，不占用 5173，也不会弹出浏览器）
 * - 打开独立桌面窗口加载应用界面；没有地址栏、没有标签页、不用浏览器
 * - 自动管理 KataGo 后端进程；关闭窗口时优雅关闭服务与 KataGo
 * - 文件下载（SGF / JSON）使用系统原生「另存为」对话框
 */
const { app, BrowserWindow, Menu, dialog, shell, session, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

app.setName('JingYi');
if (process.platform === 'win32') app.setAppUserModelId('com.jingyi.go');

const APP_PATH = app.getAppPath();
const SERVER_ENTRY = path.join(APP_PATH, 'server.js');
const ICON_PATH = path.join(APP_PATH, 'assets', 'whale-maid', 'whale-maid.ico');
const SHUTDOWN_TOKEN = crypto.randomBytes(24).toString('hex');

let mainWindow = null;
let serverProc = null;
let serverPort = 0;
let baseUrl = '';
let isQuitting = false;
let serverLogPath = '';
let logStream = null;
let downloadHandlersBound = false;

function logLine(line) {
  const text = '[' + new Date().toISOString() + '] ' + line;
  if (process.env.JINGYI_DEBUG === '1') console.log(text);
  try { if (logStream) logStream.write(text + '\n'); } catch (e) { /* ignore */ }
  // 同时保留在内存，启动失败时显示在错误对话框中
  serverStartupLogs.push(String(line).slice(0, 500));
  if (serverStartupLogs.length > 80) serverStartupLogs.shift();
}
const serverStartupLogs = [];

function getFreePort() {
  return new Promise(function (resolve, reject) {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', function () {
      const port = srv.address().port;
      srv.close(function () { resolve(port); });
    });
  });
}

function stopServer() {
  return new Promise(function (resolve) {
    const proc = serverProc;
    serverProc = null;
    if (!proc) { resolve(); return; }
    if (proc.exitCode !== null) { resolve(); return; }
    let finished = false;
    function done() {
      if (finished) return;
      finished = true;
      try { if (logStream) { logStream.end(); logStream = null; } } catch (e) { /* ignore */ }
      resolve();
    }
    proc.once('exit', done);
    // 先请求服务优雅退出（关闭 KataGo 子进程、释放端口），再兜底强杀
    (async function () {
      try {
        const ctrl = new AbortController();
        const tm = setTimeout(function () { ctrl.abort(); }, 1400);
        await fetch('http://127.0.0.1:' + serverPort + '/api/shutdown', {
          method: 'POST',
          headers: { 'x-shutdown-token': SHUTDOWN_TOKEN },
          signal: ctrl.signal
        });
        clearTimeout(tm);
      } catch (e) { /* 服务可能已退出 */ }
      setTimeout(function () {
        if (finished) return;
        try { if (proc.exitCode === null) proc.kill(); } catch (e) { /* ignore */ }
        setTimeout(done, 500);
      }, 350);
    })();
  });
}

async function startBackend() {
  serverPort = await getFreePort();
  baseUrl = 'http://127.0.0.1:' + serverPort;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    serverLogPath = path.join(app.getPath('userData'), 'server.log');
    logStream = fs.createWriteStream(serverLogPath, { flags: 'a' });
    logStream.write('\n===== ' + new Date().toISOString() + ' 启动鲸弈桌面版 =====\n');
  } catch (e) { /* 日志不可写不影响使用 */ }

  const env = Object.assign({}, process.env, {
    ELECTRON_RUN_AS_NODE: '1',          // 让 Electron 二进制以内置 Node 模式运行 server.js
    PORT: String(serverPort),
    HOST: '127.0.0.1',
    JINGYI_OPEN: '0',                   // 桌面版绝不打开外部浏览器
    JINGYI_SHUTDOWN_TOKEN: SHUTDOWN_TOKEN,
    JINGYI_DESKTOP: '1'
  });
  // 从系统环境继承的 ELECTRON_RUN_AS_NODE 可能让主进程行为异常：子进程用独立 env 对象，不影响主进程
  let proc;
  try {
    proc = spawn(process.execPath, [SERVER_ENTRY], {
      cwd: APP_PATH, env: env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (err) {
    throw new Error('无法启动内置服务：' + (err.message || err));
  }
  serverProc = proc;

  function pipeStream(stream) {
    if (!stream) return;
    stream.setEncoding('utf8');
    stream.on('data', function (chunk) {
      for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) logLine(line);
    });
  }
  pipeStream(proc.stdout);
  pipeStream(proc.stderr);

  let exitedEarly = false;
  proc.once('exit', function (code, signal) {
    exitedEarly = true;
    logLine('内置服务已退出（code=' + code + (signal ? ', signal=' + signal : '') + '）');
    if (!isQuitting && mainWindow) {
      // 服务异常退出：告知用户并退出应用，避免留下空窗口
      dialog.showErrorBox('鲸弈服务已停止', '内置本地服务意外退出（code=' + code + '）。\n请重新启动鲸弈；若问题持续，可查看日志：' + serverLogPath);
      app.quit();
    }
  });

  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (exitedEarly) throw new Error('内置服务启动失败：\n' + serverStartupLogs.slice(-8).join('\n'));
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(function () { ctrl.abort(); }, 1200);
      const res = await fetch(baseUrl + '/api/health', { signal: ctrl.signal });
      clearTimeout(tm);
      if (res.ok) return;
    } catch (e) { /* 继续等待 */ }
    await new Promise(function (r) { setTimeout(r, 240); });
  }
  throw new Error('内置服务启动超时（25 秒）。\n最近日志：\n' + serverStartupLogs.slice(-8).join('\n'));
}

function bindDownloads() {
  if (downloadHandlersBound) return;
  downloadHandlersBound = true;
  session.defaultSession.on('will-download', function (event, item, webContents) {
    const defaultDir = app.getPath('downloads');
    const defaultPath = path.join(defaultDir, item.getFilename() || '棋谱');
    dialog.showSaveDialog(mainWindow || undefined, {
      title: '保存文件',
      defaultPath: defaultPath,
      buttonLabel: '保存'
    }).then(function (result) {
      if (result.canceled || !result.filePath) { item.cancel(); return; }
      item.setSavePath(result.filePath);
    }).catch(function () { item.cancel(); });
  });
}

function createWindow() {
  Menu.setApplicationMenu(null);
  let area = { width: 1440, height: 960 };
  try {
    const wa = screen.getPrimaryDisplay().workAreaSize;
    area = { width: Math.min(1460, wa.width), height: Math.min(980, wa.height) };
  } catch (e) { /* 使用默认尺寸 */ }
  mainWindow = new BrowserWindow({
    width: area.width,
    height: area.height,
    minWidth: Math.min(1000, area.width),
    minHeight: Math.min(680, area.height),
    show: false,
    title: '鲸弈 JINGYI · 围棋局势分析',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    backgroundColor: '#f2ecdf',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false
    }
  });
  mainWindow.once('ready-to-show', function () {
    // JINGYI_HIDE_WINDOW=1 仅用于自动化验证（不弹出窗口），普通启动不受影响
    if (mainWindow && process.env.JINGYI_HIDE_WINDOW !== '1') { mainWindow.show(); mainWindow.focus(); }
  });
  // 只允许加载内置本地页面；外部 http(s) 链接交给系统默认方式处理（本应用界面本身没有外链）
  mainWindow.webContents.on('will-navigate', function (e, url) {
    if (!url.startsWith(baseUrl)) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.webContents.setWindowOpenHandler(function (details) {
    if (/^https?:\/\//i.test(details.url)) shell.openExternal(details.url);
    return { action: 'deny' };
  });
  // F11 切换全屏，F12 打开开发者工具（排查问题用）；Ctrl+Shift+I 同效
  mainWindow.webContents.on('before-input-event', function (event, input) {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
    } else if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      event.preventDefault();
      if (mainWindow) mainWindow.webContents.toggleDevTools();
    }
  });
  mainWindow.on('closed', function () { mainWindow = null; });
  mainWindow.loadURL(baseUrl + '/');
}

async function bootstrap() {
  await app.whenReady();
  bindDownloads();
  try {
    await startBackend();
  } catch (err) {
    dialog.showErrorBox('鲸弈启动失败', (err && err.message ? err.message : String(err)) + '\n\n日志文件：' + (serverLogPath || '（无）'));
    isQuitting = true;
    await stopServer();
    app.quit();
    return;
  }
  createWindow();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', function () {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(function () {
    bootstrap().catch(function (err) {
      dialog.showErrorBox('鲸弈启动失败', (err && err.message ? err.message : String(err)) + '\n\n日志文件：' + (serverLogPath || '（无）'));
      isQuitting = true;
      stopServer().finally(function () { app.quit(); });
    });
  });

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0 && serverProc && baseUrl) createWindow();
  });

  app.on('window-all-closed', function () {
    app.quit();
  });

  app.on('before-quit', function (e) {
    if (isQuitting) return;
    isQuitting = true;
    e.preventDefault();
    stopServer().finally(function () { app.quit(); });
  });

  process.on('exit', function () {
    try { if (serverProc && serverProc.exitCode === null) serverProc.kill(); } catch (e) { /* ignore */ }
  });
}
