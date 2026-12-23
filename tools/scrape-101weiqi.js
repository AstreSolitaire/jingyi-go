#!/usr/bin/env node
'use strict';
/*
 * 从 101 围棋网「棋谱库 → 布局研究」栏目抓取开局研究数据，生成：
 *   data/opening-book.js    局面 → 下一手出现盘次（来自栏目统计与 /get_next_pos/ 接口）
 *   data/opening-games.js   各布局分类的示例对局（前 30 手）与栏目元数据
 *
 * 仅用于个人学习研究；请遵守来源网站的条款并保持合理请求频率。
 * 用法（在项目根目录）： node tools/scrape-101weiqi.js [--max-plies=10] [--games=4] [--delay=220]
 * 抓取结果带有磁盘缓存（tools/.cache/101weiqi），再次运行会复用缓存，可断点续跑。
 */
const fs = require('fs');
const path = require('path');
const G = require('../js/rules.js');

const BASE = 'https://www.101weiqi.cn';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(__dirname, '.cache', '101weiqi');
const OUT_DIR = path.join(ROOT, 'data');

const CATEGORIES = [
  { id: 1, name: '三连星' },
  { id: 2, name: '对角星(座子)' },
  { id: 3, name: '中国流' },
  { id: 4, name: '高中国流' },
  { id: 5, name: '迷你中国流' },
  { id: 6, name: '小林流' },
  { id: 7, name: '错小目' },
  { id: 8, name: '对角小目' },
  { id: 9, name: '向小目' },
  { id: 10, name: '星+无忧角' },
  { id: 11, name: '小目+无忧角' },
  { id: 12, name: '星小目' },
  { id: 13, name: '无忧角+对角小目' }
];

const args = {};
for (const a of process.argv.slice(2)) {
  const m = /^--([\w-]+)=(.*)$/.exec(a);
  if (m) args[m[1]] = m[2];
}
const MAX_PLIES = Number(args['max-plies'] || 10); // 分析到第几手（含）
const GAMES_PER_CATEGORY = Number(args.games || 4);
const DELAY = Number(args.delay || 220);
const ONLY = args.only ? Number(args.only) : 0;
const CATEGORY_LIST = ONLY ? CATEGORIES.filter(function (c) { return c.id === ONLY; }) : CATEGORIES;
const MAX_STORED_MOVES_PER_NODE = 10;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/* ---------- 简易会话（Cookie + CSRF） ---------- */
class Session {
  constructor() { this.cookies = new Map(); }
  cookieHeader() { return Array.from(this.cookies).map(([k, v]) => k + '=' + v).join('; '); }
  store(res) {
    let arr = [];
    if (typeof res.headers.getSetCookie === 'function') arr = res.headers.getSetCookie();
    else if (typeof res.headers.raw === 'function') arr = res.headers.raw()['set-cookie'] || [];
    else { const one = res.headers.get('set-cookie'); if (one) arr = [one]; }
    for (const line of arr) {
      const pair = String(line).split(';')[0];
      const i = pair.indexOf('=');
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  async request(url, opts) {
    const o = opts || {};
    const headers = Object.assign({
      'User-Agent': UA,
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
      'Accept': o.accept || 'text/html,application/json;q=0.9,*/*;q=0.8'
    }, o.headers || {});
    const cookie = this.cookieHeader();
    if (cookie) headers['Cookie'] = cookie;
    let lastErr;
    for (let attempt = 1; attempt <= 4; attempt++) {
      if (DELAY > 0) await sleep(DELAY + (attempt - 1) * 500);
      try {
        const res = await fetch(url, { method: o.method || 'GET', headers, body: o.body, redirect: 'follow' });
        this.store(res);
        const text = await res.text();
        if (res.status === 429 || res.status === 503) throw new Error('HTTP ' + res.status + '（请求过于频繁）');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return { text, url: res.url };
      } catch (err) {
        lastErr = err;
        if (attempt < 4) console.warn('  ! 请求失败，重试', attempt, url, err.message);
      }
    }
    throw lastErr;
  }
}

/* ---------- 缓存读写 ---------- */
function cachePath(kind, key) {
  const dir = path.join(CACHE_DIR, kind);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, String(key).replace(/[^\w.\-]/g, '_'));
}
function readCache(kind, key) {
  try { const p = cachePath(kind, key); if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8'); } catch (e) { /* ignore */ }
  return null;
}
function writeCache(kind, key, text) {
  try { fs.writeFileSync(cachePath(kind, key), text, 'utf8'); } catch (e) { /* ignore */ }
}

/* ---------- HTML 解析工具 ---------- */
function extractVar(html, name) {
  const marker = 'var ' + name + ' = ';
  const i = html.indexOf(marker);
  if (i < 0) return null;
  let j = i + marker.length;
  while (j < html.length && /\s/.test(html[j])) j++;
  const open = html[j];
  if (open !== '[' && open !== '{') return null;
  const close = open === '[' ? ']' : '}';
  let depth = 0, inStr = false, esc = false;
  for (let k = j; k < html.length; k++) {
    const ch = html[k];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(j, k + 1));
    }
  }
  return null;
}

function parseRootPage(html) {
  const qipus = extractVar(html, 'qipulist') || [];
  const winscore = extractVar(html, 'winscore') || [];
  const objid = extractVar(html, 'objid');
  const objname = extractVar(html, 'objname');
  const csrfMatch = /name="csrfmiddlewaretoken"\s+value="([^"]+)"/.exec(html);
  const totalMatch = /共有\s*(\d+)\s*个棋谱/.exec(html);
  const titleMatch = /<title>([\s\S]*?)<\/title>/.exec(html);
  const moves = qipus.map(function (q) {
    return {
      sgf: String(q[0]),
      count: Number(q[1]) || 0,
      games: Array.isArray(q[2]) ? q[2].map(function (g) { return { id: Number(g[0]), info: String(g[1] || ''), img: String(g[2] || '') }; }) : []
    };
  }).filter(function (m) { return /^[a-s][a-s]$/.test(m.sgf) && m.count > 0; });
  moves.sort(function (a, b) { return b.count - a.count; });
  return {
    objid: objid === null ? null : Number(objid), objname: objname || 'stone',
    csrf: csrfMatch ? csrfMatch[1] : '', total: totalMatch ? Number(totalMatch[1]) : null,
    pageTitle: titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '',
    moves: moves, winscore: winscore
  };
}

/* ---------- 局面键（与 engine.js 中一致） ---------- */
function keyForSeq(size, seq) {
  const b = G.createBoard(size);
  for (let i = 0; i < seq.length; i++) {
    const color = i % 2 === 0 ? G.BLACK : G.WHITE;
    const pt = G.sgfToPoint(size, seq[i]);
    if (!pt) return null;
    const rec = G.tryPlay(b, size, color, pt.idx, -1);
    if (!rec) return null;
  }
  const toPlay = seq.length % 2 === 0 ? G.BLACK : G.WHITE;
  const black = [], white = [];
  for (let i = 0; i < b.length; i++) { if (b[i] === G.BLACK) black.push(i); else if (b[i] === G.WHITE) white.push(i); }
  return size + '|' + toPlay + '|' + black.join('.') + '|' + white.join('.');
}

function displayCoord(sgf) {
  const pt = G.sgfToPoint(19, sgf);
  return pt ? G.pointToCoord(19, pt.x, pt.y) : sgf;
}

/* ---------- 解析单局棋谱页 ---------- */
function cleanTitle(raw, fallback) {
  let t = String(raw || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/\s*[-–—|]\s*棋谱\s*[-–—|]\s*101围棋网\s*$/, '').trim();
  if (!t) t = fallback || '';
  return t;
}
function parseGamePage(html, id, categoryId) {
  const obj = extractVar(html, 'chessobj');
  if (!obj) throw new Error('未找到 chessobj');
  const titleMatch = /<title>([\s\S]*?)<\/title>/.exec(html);
  const pageTitle = titleMatch ? cleanTitle(titleMatch[1], '') : '';
  const size = Number(obj.lu || 19);
  if (size !== 19) throw new Error('非 19 路棋谱（lu=' + obj.lu + '），跳过');
  if (obj.black_first === false) throw new Error('白先对局，暂不收录');
  if (Number(obj.rangzi || 0) > 0) throw new Error('让子对局，暂不收录');
  const prepos = obj.prepos || [[], []];
  if ((prepos[0] && prepos[0].length) || (prepos[1] && prepos[1].length)) throw new Error('含初始摆子，暂不收录');
  const pos = Array.isArray(obj.pos) ? obj.pos.map(String) : [];
  if (pos.length < 12) throw new Error('着法过少');
  // 校验并截取前 30 手
  const take = Math.min(30, pos.length);
  const board = G.createBoard(19);
  for (let i = 0; i < take; i++) {
    const pt = G.sgfToPoint(19, pos[i]);
    if (!pt) throw new Error('坐标无效：' + pos[i]);
    const color = i % 2 === 0 ? G.BLACK : G.WHITE;
    const rec = G.tryPlay(board, 19, color, pt.idx, -1);
    if (!rec) throw new Error('第 ' + (i + 1) + ' 手不合法');
  }
  return {
    id: id,
    categoryId: categoryId,
    title: pageTitle || obj.title || ('第 ' + id + ' 局'),
    black: obj.blackname || '黑方',
    white: obj.whitename || '白方',
    moves: pos.slice(0, take).join(''),
    moveCount: take,
    totalMoves: pos.length,
    sourceUrl: BASE + '/chessbook/chess/' + id + '/'
  };
}

/* ---------- 主流程 ---------- */
async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const session = new Session();
  const bookNodes = new Map(); // key -> Map(moveSgf -> count)
  function addNodeEntries(key, moves) {
    if (!key) return;
    let map = bookNodes.get(key);
    if (!map) { map = new Map(); bookNodes.set(key, map); }
    const top = moves.slice().sort(function (a, b) { return b.count - a.count; }).slice(0, MAX_STORED_MOVES_PER_NODE);
    for (const m of top) {
      if (!/^[a-s][a-s]$/.test(m.sgf) || !(m.count > 0)) continue;
      map.set(m.sgf, (map.get(m.sgf) || 0) + m.count);
    }
  }

  const outCategories = [];
  const outGames = {};
  let doneQueries = 0;

  for (const cat of CATEGORY_LIST) {
    console.log('[分类 ' + cat.id + '] ' + cat.name);
    const pageUrl = BASE + '/chessbook/stone/' + cat.id + '/';
    const cacheKey = 'stone_' + cat.id + '.html';
    // 每次运行都重新 GET 栏目页：既刷新 CSRF token 与 cookie，也缓存一份供离线复用
    let html = null;
    try {
      html = (await session.request(pageUrl)).text;
      writeCache('pages', cacheKey, html);
    } catch (e) {
      html = readCache('pages', cacheKey);
      if (!html) throw e;
      console.warn('  ! 栏目页在线获取失败，使用本地缓存：' + e.message);
    }
    const root = parseRootPage(html);
    console.log('  根局面候选 ' + root.moves.length + ' 个，栏目共 ' + (root.total || '?') + ' 局，objid=' + root.objid);
    const rootKey = keyForSeq(19, []);
    addNodeEntries(rootKey, root.moves);

    // ---- 抓取示例对局 ----
    const gameIdsAdded = [];
    const triedGameIds = new Set();
    for (const mv of root.moves) {
      for (const g of mv.games) {
        if (gameIdsAdded.length >= GAMES_PER_CATEGORY) break;
        if (!g.id || triedGameIds.has(g.id) || outGames[g.id]) continue;
        triedGameIds.add(g.id);
        const gCache = 'game_' + g.id + '.html';
        try {
          let gHtml = readCache('pages', gCache);
          if (!gHtml) { gHtml = (await session.request(BASE + '/chessbook/chess/' + g.id + '/', { referer: pageUrl })).text; writeCache('pages', gCache, gHtml); }
          const game = parseGamePage(gHtml, g.id, cat.id);
          outGames[g.id] = game;
          gameIdsAdded.push(g.id);
          console.log('  + 对局 #' + g.id + ' ' + game.black + ' vs ' + game.white + ' · ' + game.title);
        } catch (err) {
          console.log('  - 跳过对局 #' + g.id + '：' + err.message);
        }
      }
      if (gameIdsAdded.length >= GAMES_PER_CATEGORY) break;
    }

    // ---- 抓取布局研究下一手统计（沿每类前 2 个首着的主线） ----
    const firstMoves = root.moves.slice(0, 2);
    for (const first of firstMoves) {
      const seq = [first.sgf];
      for (let step = 1; step < MAX_PLIES; step++) {
        const key = keyForSeq(19, seq);
        if (!key) break;
        const apiKey = 'next_' + (root.objid || cat.id) + '_' + seq.join('_') + '.json';
        let respText = readCache('api', apiKey);
        if (!respText) {
          if (!root.csrf) { console.warn('  ! 未找到 CSRF token，停止该分类的接口抓取'); break; }
          const params = new URLSearchParams();
          // 前端把着法序列用冒号连接后作为单个 pos 参数发送：pos=pd:dp
          params.append('pos', seq.join(':'));
          params.append('objid', String(root.objid || cat.id));
          params.append('objname', root.objname || 'stone');
          params.append('csrfmiddlewaretoken', root.csrf);
          const res = await session.request(BASE + '/get_next_pos/', {
            method: 'POST', body: params.toString(), accept: 'application/json, text/javascript, */*; q=0.01',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              'X-Requested-With': 'XMLHttpRequest',
              'X-CSRFToken': root.csrf,
              'Origin': BASE,
              'Referer': pageUrl
            }
          });
          respText = res.text;
          writeCache('api', apiKey, respText);
        }
        let json;
        try { json = JSON.parse(respText); } catch (e) { console.warn('  ! 接口返回非 JSON，跳过：' + respText.slice(0, 80)); break; }
        if (!json || json.result !== 0 || !Array.isArray(json.data)) { console.warn('  ! 接口返回异常：' + respText.slice(0, 100)); break; }
        const qipus = Array.isArray(json.data[1]) ? json.data[1] : [];
        const moves = qipus.map(function (q) { return { sgf: String(q[0]), count: Number(q[1]) || 0 }; }).filter(function (m) { return /^[a-s][a-s]$/.test(m.sgf) && m.count > 0; });
        moves.sort(function (a, b) { return b.count - a.count; });
        if (!moves.length) break;
        addNodeEntries(key, moves);
        doneQueries++;
        seq.push(moves[0].sgf);
      }
    }
    console.log('  进度：已处理 ' + doneQueries + ' 个接口节点，当前开局库共 ' + bookNodes.size + ' 个局面');

    outCategories.push({
      id: cat.id, name: cat.name, total: root.total, url: pageUrl, objid: root.objid,
      moves: root.moves.slice(0, 8).map(function (m) { return { sgf: m.sgf, coord: displayCoord(m.sgf), count: m.count }; }),
      gameIds: gameIdsAdded
    });
  }

  // ---- 写出开局库 ----
  const positionsObj = {};
  let nodes = 0, entries = 0;
  for (const [key, map] of bookNodes.entries()) {
    const arr = Array.from(map.entries()).map(function (e) { return { sgf: e[0], count: e[1] }; }).sort(function (a, b) { return b.count - a.count; });
    const total = arr.reduce(function (s, x) { return s + x.count; }, 0);
    const moves = {};
    for (const x of arr) { moves[x.sgf] = x.count; entries++; }
    positionsObj[key] = { total: total, moves: moves };
    nodes++;
  }
  const book = {
    source: '101围棋网 · 棋谱库「布局研究」', sourceUrl: BASE + '/chessbook/', boardSize: 19,
    generatedAt: new Date().toISOString(), maxPlies: MAX_PLIES, nodes: nodes, entries: entries,
    note: '由 101 围棋网布局研究栏目的首着列表与 /get_next_pos/ 下一手统计聚合而成（各布局集合分别取前 2 个首着的主线并合并）。仅作开局参考，统计仅为样本盘次。',
    positions: positionsObj
  };
  const bookFile = path.join(OUT_DIR, 'opening-book.js');
  fs.writeFileSync(bookFile,
    '/* 自动生成：node tools/scrape-101weiqi.js（101围棋网「布局研究」开局统计，仅供个人学习研究） */\n' +
    '(function (root) {\n  var data = ' + JSON.stringify(book) + ';\n  if (typeof module !== "undefined" && module.exports) module.exports = data;\n  root.JY_OPENING_BOOK = data;\n})(typeof globalThis !== "undefined" ? globalThis : this);\n', 'utf8');

  const research = {
    source: book.source, sourceUrl: book.sourceUrl, generatedAt: book.generatedAt,
    note: '示例棋谱来自 101 围棋网布局研究栏目，每类收录若干职业对局的前 30 手，仅供个人学习研究使用，版权归原网站及相应权利人所有。',
    categories: outCategories, games: outGames
  };
  const gamesFile = path.join(OUT_DIR, 'opening-games.js');
  fs.writeFileSync(gamesFile,
    '/* 自动生成：node tools/scrape-101weiqi.js（101围棋网「布局研究」示例棋谱，前 30 手，仅供个人学习研究） */\n' +
    '(function (root) {\n  var data = ' + JSON.stringify(research) + ';\n  if (typeof module !== "undefined" && module.exports) module.exports = data;\n  root.JY_OPENING_RESEARCH = data;\n})(typeof globalThis !== "undefined" ? globalThis : this);\n', 'utf8');

  console.log('\n完成：');
  console.log('  开局库节点 ' + nodes + ' 个，候选条目 ' + entries + ' 条 → ' + path.relative(ROOT, bookFile));
  console.log('  布局分类 ' + outCategories.length + ' 个，示例对局 ' + Object.keys(outGames).length + ' 局 → ' + path.relative(ROOT, gamesFile));
}

main().catch(function (err) { console.error('抓取失败：', err); process.exit(1); });
