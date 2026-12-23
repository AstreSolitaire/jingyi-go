#!/usr/bin/env node
/*
 * 鲸弈 · 本地服务器（零依赖）
 * 1. 托管静态页面
 * 2. 代理 DeepSeek / OpenAI 兼容的 Chat Completions 接口，避免浏览器跨域并保护 API Key
 *
 * 启动：
 *   node server.js
 *   DEEPSEEK_API_KEY=sk-xxx node server.js     （macOS / Linux / Git Bash）
 *   set DEEPSEEK_API_KEY=sk-xxx && node server.js （Windows CMD）
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { spawn } = require('child_process');
const GoRules = require('./js/rules.js');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 5173;
const HOST = process.env.HOST || '127.0.0.1';
const ENV_KEY = process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || '';
const UPSTREAM_BASE = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
const UPSTREAM_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

/* ==========================================================================
 * 可选后端：KataGo 官方开源分析引擎（Analysis Engine，JSON Lines 协议）
 * 安装：node tools/setup-katago.js（或设置 KATAGO_BIN / KATAGO_MODEL / KATAGO_CONFIG）
 * ========================================================================== */
const KATAGO_DIR = process.env.KATAGO_DIR || path.join(ROOT, 'tools', 'katago');
const KATAGO_BIN_NAME = process.platform === 'win32' ? 'katago.exe' : 'katago';
const KATAGO_BIN = process.env.KATAGO_BIN || path.join(KATAGO_DIR, 'bin', KATAGO_BIN_NAME);
const KATAGO_CONFIG = process.env.KATAGO_CONFIG || path.join(KATAGO_DIR, 'analysis.cfg');
const KATAGO_DEFAULT_VISITS = Math.max(1, Math.min(1000, Number(process.env.KATAGO_MAX_VISITS) || 24));
const KATAGO_BACKEND_LABEL = process.env.KATAGO_BACKEND_LABEL || 'KataGo Analysis（官方引擎）';

function resolveKataGoModel() {
  if (process.env.KATAGO_MODEL) return process.env.KATAGO_MODEL;
  const dir = path.join(KATAGO_DIR, 'models');
  try {
    const files = fs.readdirSync(dir).filter(function (f) { return /\.(bin\.gz|bin|txt\.gz)$/i.test(f); }).sort();
    const preferred = files.find(function (f) { return /b10c384/i.test(f); }) || files[0];
    if (preferred) return path.join(dir, preferred);
  } catch (e) { /* ignore */ }
  return path.join(dir, 'b10c384h6nbttflrs.bin.gz');
}
const KATAGO_MODEL = resolveKataGoModel();

const kata = {
  child: null, seq: 0, pending: new Map(), buffer: '', stderrTail: [],
  warmedUp: false, lastError: ''
};

function katagoStatus() {
  const binOk = !!(KATAGO_BIN && fs.existsSync(KATAGO_BIN));
  const modelOk = !!(KATAGO_MODEL && fs.existsSync(KATAGO_MODEL));
  const available = binOk && modelOk;
  return {
    available: available, installed: available, binOk: binOk, modelOk: modelOk,
    model: modelOk ? path.basename(KATAGO_MODEL) : '', backend: KATAGO_BACKEND_LABEL,
    defaultVisits: KATAGO_DEFAULT_VISITS, ready: !!kata.warmedUp,
    running: !!(kata.child && kata.child.exitCode === null), source: 'https://github.com/lightvector/KataGo',
    lastError: kata.lastError || '',
    installHint: available ? '' : '未检测到 KataGo 引擎或模型：请在项目根目录运行 node tools/setup-katago.js 后重启服务，或用环境变量 KATAGO_BIN / KATAGO_MODEL 指定路径。'
  };
}

function ensureKataGoConfig() {
  if (process.env.KATAGO_CONFIG) return; // 用户自定义配置：不改写，启动时用 -override-config 校正胜率视角
  if (fs.existsSync(KATAGO_CONFIG)) return;
  // 使用相对启动目录（tools/katago）的 logs 路径，便于便携版/安装版整目录移动
  const logDir = 'logs';
  try { fs.mkdirSync(path.join(path.dirname(KATAGO_CONFIG), 'logs'), { recursive: true }); } catch (e) { /* ignore */ }
  const threads = Math.max(1, Math.min(16, Number(process.env.KATAGO_THREADS) || 2));
  const content = [
    'logDir = ' + logDir,
    'numAnalysisThreads = 1',
    'numSearchThreadsPerAnalysisThread = ' + threads,
    'nnMaxBatchSize = 8',
    'nnCacheSizePowerOfTwo = 20',
    'nnMutexPoolSizePowerOfTwo = 16',
    'nnRandomize = false',
    'reportAnalysisWinratesAs = BLACK',
    'maxVisits = ' + KATAGO_DEFAULT_VISITS,
    ''
  ].join('\n');
  try { fs.writeFileSync(KATAGO_CONFIG, content, 'utf8'); } catch (e) { /* ignore */ }
}

function handleKataGoLine(line) {
  const text = String(line || '').trim();
  if (!text || text[0] !== '{') return;
  let msg;
  try { msg = JSON.parse(text); } catch (e) { return; }
  if (msg.isDuringSearch) return;
  if (msg.id && kata.pending.has(msg.id)) {
    const p = kata.pending.get(msg.id);
    kata.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error('KataGo 分析错误：' + (msg.error.message || JSON.stringify(msg.error))));
    else { kata.warmedUp = true; kata.lastError = ''; p.resolve(msg); }
    return;
  }
  if (msg.error) {
    kata.lastError = 'KataGo：' + (msg.error.message || JSON.stringify(msg.error));
  }
}

function failAllKataGoPending(message) {
  for (const p of kata.pending.values()) { clearTimeout(p.timer); p.reject(new Error(message)); }
  kata.pending.clear();
}

function startKataGo() {
  if (kata.child && kata.child.exitCode === null) return;
  const st = katagoStatus();
  if (!st.available) throw new Error(st.installHint);
  ensureKataGoConfig();
  const cwd = fs.existsSync(KATAGO_DIR) ? KATAGO_DIR : path.dirname(KATAGO_BIN);
  try { fs.mkdirSync(path.join(cwd, 'logs'), { recursive: true }); } catch (e) { /* ignore */ }
  const args = ['analysis', '-model', KATAGO_MODEL, '-config', KATAGO_CONFIG,
    '-override-config', 'reportAnalysisWinratesAs=BLACK'];
  let child;
  try {
    child = spawn(KATAGO_BIN, args, { cwd: cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (err) {
    kata.lastError = 'KataGo 启动失败：' + (err.message || err);
    throw new Error(kata.lastError);
  }
  kata.child = child;
  kata.buffer = '';
  kata.stderrTail = [];
  kata.warmedUp = false;
  if (child.stdout) {
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', function (chunk) {
      kata.buffer += chunk;
      let idx;
      while ((idx = kata.buffer.indexOf('\n')) >= 0) {
        const line = kata.buffer.slice(0, idx);
        kata.buffer = kata.buffer.slice(idx + 1);
        handleKataGoLine(line);
      }
      if (kata.buffer.length > 4 * 1024 * 1024) kata.buffer = '';
    });
  }
  if (child.stderr) {
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', function (chunk) {
      const lines = String(chunk).split(/\r?\n/);
      for (const l of lines) { const t = l.trim(); if (t) kata.stderrTail.push(t.slice(0, 240)); }
      if (kata.stderrTail.length > 12) kata.stderrTail = kata.stderrTail.slice(-12);
    });
  }
  child.on('error', function (err) {
    const msg = 'KataGo 启动失败：' + (err.message || err);
    kata.lastError = msg;
    if (kata.child === child) kata.child = null;
    failAllKataGoPending(msg);
  });
  child.on('exit', function (code, signal) {
    if (kata.child === child) kata.child = null;
    kata.warmedUp = false;
    if (kata.pending.size) {
      const msg = 'KataGo 进程已退出（code=' + code + (signal ? ', signal=' + signal : '') + '），请检查安装或稍后重试。';
      kata.lastError = msg;
      failAllKataGoPending(msg);
    }
  });
}

function analyzeKataGo(payload) {
  return new Promise(function (resolve, reject) {
    const st = katagoStatus();
    if (!st.available) { reject(new Error(st.installHint)); return; }
    try { startKataGo(); } catch (err) { reject(err); return; }
    if (!kata.child || !kata.child.stdin || kata.child.stdin.destroyed) { reject(new Error('KataGo 进程不可用')); return; }
    const id = 'jy-' + (++kata.seq);
    const timeoutMs = Math.max(5000, Number(process.env.KATAGO_TIMEOUT_MS) || 180000);
    const timer = setTimeout(function () {
      if (kata.pending.has(id)) {
        kata.pending.delete(id);
        reject(new Error('KataGo 分析超时（' + Math.round(timeoutMs / 1000) + ' 秒）。CPU 后端首次加载模型较慢，可降低访问次数后重试。'));
      }
    }, timeoutMs);
    kata.pending.set(id, { resolve: resolve, reject: reject, timer: timer });
    try {
      kata.child.stdin.write(JSON.stringify(Object.assign({ id: id }, payload)) + '\n');
    } catch (err) {
      kata.pending.delete(id);
      clearTimeout(timer);
      reject(new Error('无法向 KataGo 发送请求：' + (err.message || err)));
    }
  });
}

function validateKatagoPayload(body) {
  const size = Number(body.size) || 19;
  if ([9, 13, 19].indexOf(size) < 0) throw new Error('KataGo 后端仅支持 9 / 13 / 19 路棋盘。');
  const komi = body.komi === undefined ? 7.5 : Number(body.komi);
  if (!isFinite(komi) || komi < -50 || komi > 100) throw new Error('贴目数值无效。');
  function checkLoc(loc, what) {
    const s = String(loc === undefined || loc === null ? '' : loc).trim();
    if (s.toLowerCase() === 'pass') return 'pass';
    if (GoRules.coordToIdx(size, s) < 0) throw new Error(what + '坐标无效：' + s);
    return s.toUpperCase();
  }
  const rawMoves = Array.isArray(body.moves) ? body.moves : [];
  if (rawMoves.length > 1500) throw new Error('着法序列过长。');
  const moves = rawMoves.map(function (m) {
    if (!Array.isArray(m) || m.length < 2) throw new Error('moves 格式应为 [["B","Q16"], ...]。');
    const c = String(m[0]).toUpperCase();
    if (c !== 'B' && c !== 'W') throw new Error('着法颜色必须为 B 或 W。');
    return [c, checkLoc(m[1], '着法')];
  });
  const initialStones = [];
  for (const s of (Array.isArray(body.initialStones) ? body.initialStones : [])) {
    if (!Array.isArray(s) || s.length < 2) throw new Error('initialStones 格式应为 [["B","D4"], ...]。');
    const c = String(s[0]).toUpperCase();
    if (c !== 'B' && c !== 'W') throw new Error('初始棋子颜色必须为 B 或 W。');
    initialStones.push([c, checkLoc(s[1], '初始棋子')]);
  }
  const maxVisits = Math.max(1, Math.min(1000, Math.round(Number(body.maxVisits) || KATAGO_DEFAULT_VISITS)));
  const payload = {
    moves: moves, rules: 'chinese', komi: komi, boardXSize: size, boardYSize: size,
    maxVisits: maxVisits, includeOwnership: false, includePolicy: false, includePVVisits: false
  };
  if (initialStones.length) payload.initialStones = initialStones;
  return payload;
}

function filterKataGoResult(raw) {
  const rootInfo = raw.rootInfo || {};
  const infos = Array.isArray(raw.moveInfos) ? raw.moveInfos.slice() : [];
  infos.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  const keep = ['move', 'visits', 'winrate', 'scoreLead', 'scoreStdev', 'prior', 'order', 'pv', 'utility', 'utilityLcb', 'lcb', 'weightSum'];
  const moveInfos = infos.slice(0, 12).map(function (m) {
    const o = {};
    for (const k of keep) if (m[k] !== undefined) o[k] = m[k];
    if (Array.isArray(o.pv)) o.pv = o.pv.slice(0, 12);
    return o;
  });
  return { rootInfo: rootInfo, moveInfos: moveInfos };
}

/* ---------- 同源 JSON 请求校验（AI 代理与 KataGo 接口共用） ---------- */
function guardJsonPost(req, res) {
  const ct = (req.headers['content-type'] || '').toString().toLowerCase();
  if (!ct.startsWith('application/json')) {
    sendJson(res, 415, { error: { message: 'Content-Type 必须为 application/json' } });
    return false;
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      const o = new URL(origin);
      if (o.host !== (req.headers.host || '')) {
        sendJson(res, 403, { error: { message: '仅允许同源页面调用本地接口' } });
        return false;
      }
    } catch (e) {
      sendJson(res, 403, { error: { message: 'Origin 无效' } });
      return false;
    }
  }
  return true;
}

async function handleKatagoAnalyze(req, res) {
  if (!guardJsonPost(req, res)) return;
  let body;
  try { body = JSON.parse((await readBody(req, 256 * 1024)) || '{}'); }
  catch (err) { return sendJson(res, 400, { error: { message: '请求格式无效：' + err.message } }); }
  let payload;
  try { payload = validateKatagoPayload(body); }
  catch (err) { return sendJson(res, 400, { error: { message: err.message } }); }
  const st = katagoStatus();
  if (!st.available) return sendJson(res, 503, { error: { message: st.installHint, code: 'katago_unavailable' } });
  const t0 = Date.now();
  try {
    const raw = await analyzeKataGo(payload);
    return sendJson(res, 200, {
      ok: true, engine: 'katago', model: path.basename(KATAGO_MODEL),
      elapsedMs: Date.now() - t0, result: filterKataGoResult(raw)
    });
  } catch (err) {
    return sendJson(res, 502, { error: { message: err.message || String(err), code: 'katago_failed' } });
  }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (chunk) {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

function completionUrl(base) {
  const b = base.replace(/\/+$/, '');
  if (/\/chat\/completions$/.test(b)) return b;
  return b + '/chat/completions';
}

async function handleAdvice(req, res) {
  // 仅接受同源页面的 JSON 请求：浏览器跨站发送 JSON 会触发预检，而本站不开放通配 CORS，
  // 同时也拒绝 text/plain 等“简单请求”借道消耗服务端 Key。
  const ct = (req.headers['content-type'] || '').toString().toLowerCase();
  if (!ct.startsWith('application/json')) {
    return sendJson(res, 415, { error: { message: 'Content-Type 必须为 application/json' } });
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      const o = new URL(origin);
      if (o.host !== (req.headers.host || '')) {
        return sendJson(res, 403, { error: { message: '仅允许同源页面调用本地代理' } });
      }
    } catch (e) {
      return sendJson(res, 403, { error: { message: 'Origin 无效' } });
    }
  }

  let payload;
  try {
    const raw = await readBody(req, 1024 * 1024);
    payload = JSON.parse(raw || '{}');
  } catch (err) {
    return sendJson(res, 400, { error: { message: '请求格式无效：' + err.message } });
  }

  const headerKey = (req.headers['x-api-key'] || '').toString().trim();
  const auth = (req.headers.authorization || '').toString();
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const apiKey = ENV_KEY || headerKey || bearer;

  if (!apiKey) {
    return sendJson(res, 401, {
      error: {
        message: '尚未配置 API Key。请设置环境变量 DEEPSEEK_API_KEY 后重启服务，或在页面「API 设置」中填写你的 Key。',
        code: 'missing_api_key'
      }
    });
  }

  const messages = Array.isArray(payload.messages) ? payload.messages : null;
  if (!messages || !messages.length) {
    return sendJson(res, 400, { error: { message: 'messages 不能为空' } });
  }

  const model = typeof payload.model === 'string' && payload.model.trim() ? payload.model.trim() : UPSTREAM_MODEL;
  const upstreamBody = {
    model: model,
    messages: messages,
    temperature: typeof payload.temperature === 'number' ? payload.temperature : 0.7,
    max_tokens: typeof payload.max_tokens === 'number' ? Math.min(2048, Math.max(64, payload.max_tokens)) : 700,
    stream: false
  };

  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 65000);
  try {
    // 始终使用服务器配置的上游地址，避免被客户端当作任意请求转发器
    const upstream = await fetch(completionUrl(UPSTREAM_BASE), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey
      },
      body: JSON.stringify(upstreamBody),
      signal: controller.signal
    });
    const text = await upstream.text();
    clearTimeout(timer);
    res.writeHead(upstream.status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(text);
  } catch (err) {
    clearTimeout(timer);
    const aborted = err && err.name === 'AbortError';
    sendJson(res, aborted ? 504 : 502, {
      error: {
        message: aborted ? '上游模型响应超时（65 秒）' : '无法连接模型服务：' + (err && err.message || err),
        code: aborted ? 'upstream_timeout' : 'upstream_unreachable'
      }
    });
  }
}

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); }
  catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('400 Bad Request');
  }
  if (rel === '/') rel = '/index.html';
  // 禁止路径穿越
  const target = path.normalize(path.join(ROOT, rel));
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('403 Forbidden');
  }
  fs.stat(target, function (err, stat) {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    const ext = path.extname(target).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(target).pipe(res);
  });
}

const server = http.createServer(function (req, res) {
  let url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch (e) { return sendJson(res, 400, { error: { message: '无效 URL' } }); }

  const pathname = url.pathname;

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      proxy: true,
      hasKey: !!ENV_KEY,
      model: UPSTREAM_MODEL,
      baseUrl: UPSTREAM_BASE,
      katago: katagoStatus()
    });
  }

  // 桌面版主进程专用：凭随机令牌优雅关闭本地服务与 KataGo 子进程（Web 页面无法调用）
  if (pathname === '/api/shutdown' && req.method === 'POST') {
    const expected = process.env.JINGYI_SHUTDOWN_TOKEN || '';
    const token = (req.headers['x-shutdown-token'] || '').toString();
    if (!expected || token !== expected) return sendJson(res, 403, { error: { message: '无权关闭服务' } });
    sendJson(res, 200, { ok: true });
    setTimeout(function () {
      try { shutdownKataGo(); } catch (e) { /* ignore */ }
      try { server.close(); } catch (e) { /* ignore */ }
      setTimeout(function () { process.exit(0); }, 160);
    }, 60);
    return;
  }

  if (pathname === '/api/katago/analyze') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: '仅支持 POST' } });
    return handleKatagoAnalyze(req, res).catch(function (err) {
      sendJson(res, 500, { error: { message: 'KataGo 接口内部错误：' + err.message } });
    });
  }

  if (pathname === '/api/advice') {
    // 仅接受同源页面调用（不开放通配 CORS，避免其他网站借用本地代理与 Key）
    if (req.method !== 'POST') return sendJson(res, 405, { error: { message: '仅支持 POST' } });
    return handleAdvice(req, res).catch(function (err) {
      sendJson(res, 500, { error: { message: '服务器内部错误：' + err.message } });
    });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('405 Method Not Allowed');
  }
  serveStatic(req, res, pathname);
});

function openLocalBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (e) { /* 打不开浏览器时不影响服务 */ }
}

const kataOnListen = katagoStatus();

server.listen(PORT, HOST, function () {
  console.log('');
  console.log('  鲸弈 JINGYI · 围棋局势分析');
  console.log('  ─────────────────────────────────────────');
  console.log('  本地地址 : http://' + HOST + ':' + PORT);
  console.log('  AI 代理  : ' + (ENV_KEY ? '已就绪（环境变量已配置 Key）' : '未配置 DEEPSEEK_API_KEY（可在页面设置中填写）'));
  console.log('  模型     : ' + UPSTREAM_MODEL + ' @ ' + UPSTREAM_BASE);
  console.log('  KataGo   : ' + (kataOnListen.available ? '已安装（' + kataOnListen.model + '，后台预热中）' : '未安装（使用本地轻量引擎；可运行 node tools/setup-katago.js）'));
  console.log('');

  // 启动后异步预热 KataGo（加载模型 + 一次极短分析），首次打开页面时无需等待冷启动
  if (kataOnListen.available && process.env.KATAGO_WARMUP !== '0') {
    setTimeout(function () {
      const t0 = Date.now();
      analyzeKataGo({
        moves: [], rules: 'chinese', komi: 7.5, boardXSize: 19, boardYSize: 19,
        maxVisits: 2, includeOwnership: false, includePolicy: false, includePVVisits: false
      }).then(function () {
        console.log('  KataGo   : 已就绪（预热耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒）');
      }).catch(function (err) {
        console.warn('  KataGo   : 预热失败 - ' + (err.message || err));
      });
    }, 250);
  }

  // 便携版/安装包的启动脚本会设置 JINGYI_OPEN=1：服务就绪后自动打开默认浏览器
  if (process.env.JINGYI_OPEN === '1') {
    setTimeout(function () { openLocalBrowser('http://127.0.0.1:' + PORT); }, 350);
  }
});

server.on('error', function (err) {
  if (err && err.code === 'EADDRINUSE') {
    console.error('端口 ' + PORT + ' 已被占用：鲸弈服务可能已经在运行。');
    if (process.env.JINGYI_OPEN === '1') {
      openLocalBrowser('http://127.0.0.1:' + PORT);
      setTimeout(function () { process.exit(0); }, 900);
    }
    return;
  }
  console.error('服务器启动失败：' + (err && err.message || err));
  process.exitCode = 1;
});

function shutdownKataGo() {
  try { if (kata.child && kata.child.exitCode === null) kata.child.kill(); } catch (e) { /* ignore */ }
}
process.on('exit', shutdownKataGo);
process.on('SIGINT', function () { shutdownKataGo(); process.exit(0); });
process.on('SIGTERM', function () { shutdownKataGo(); process.exit(0); });
