/*
 * 鲸弈 · 围棋规则核心
 * 棋盘：size = 9 / 13 / 19，一维索引 idx = y * size + x，y=0 为最上方。
 * 棋子：0 空，1 黑，2 白。
 * 规则：提子、禁入点（禁止自杀）、简单劫、停一手、双停终局、中国数子法计分。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GoRules = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EMPTY = 0, BLACK = 1, WHITE = 2;
  const VALID_SIZES = [9, 13, 19];
  const COLS = 'ABCDEFGHJKLMNOPQRST'; // 跳过 I，符合围棋坐标惯例

  function other(color) { return color === BLACK ? WHITE : BLACK; }
  function idxOf(size, x, y) { return y * size + x; }
  function xOf(size, idx) { return idx % size; }
  function yOf(size, idx) { return (idx / size) | 0; }
  function inBoard(size, x, y) { return x >= 0 && x < size && y >= 0 && y < size; }

  function createBoard(size) { return new Int8Array(size * size); }

  function neighbors(size, idx, out) {
    const x = idx % size, y = (idx / size) | 0;
    let n = 0;
    if (x > 0) out[n++] = idx - 1;
    if (x < size - 1) out[n++] = idx + 1;
    if (y > 0) out[n++] = idx - size;
    if (y < size - 1) out[n++] = idx + size;
    return n;
  }

  /** 获取包含 start 的棋块（连通块）及其气 */
  function getGroup(board, size, start) {
    const color = board[start];
    const stones = [];
    const liberties = [];
    if (color === EMPTY) return { color: EMPTY, stones: stones, liberties: liberties };
    const n = size * size;
    const seen = new Uint8Array(n);
    const libSeen = new Uint8Array(n);
    const stack = [start];
    seen[start] = 1;
    const nb = [0, 0, 0, 0];
    while (stack.length) {
      const p = stack.pop();
      stones.push(p);
      const cnt = neighbors(size, p, nb);
      for (let i = 0; i < cnt; i++) {
        const q = nb[i];
        const v = board[q];
        if (v === EMPTY) {
          if (!libSeen[q]) { libSeen[q] = 1; liberties.push(q); }
        } else if (v === color && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    return { color: color, stones: stones, liberties: liberties };
  }

  /** 仅统计棋块气数（不收集气的位置，速度更快） */
  function groupLibertyCount(board, size, start) {
    const color = board[start];
    if (color === EMPTY) return 0;
    const n = size * size;
    const seen = new Uint8Array(n);
    const libSeen = new Uint8Array(n);
    const stack = [start];
    seen[start] = 1;
    let libs = 0;
    const nb = [0, 0, 0, 0];
    while (stack.length) {
      const p = stack.pop();
      const cnt = neighbors(size, p, nb);
      for (let i = 0; i < cnt; i++) {
        const q = nb[i];
        const v = board[q];
        if (v === EMPTY) {
          if (!libSeen[q]) { libSeen[q] = 1; libs++; }
        } else if (v === color && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    return libs;
  }

  /**
   * 尝试落子（会直接修改 board）。
   * 成功返回 { idx, color, captured:[...], newKo, koPrev, ok:true }，失败返回 null 并恢复棋盘。
   * koPoint 是当前行棋方不能立即落子的劫点（-1 表示无）。
   */
  function tryPlay(board, size, color, idx, koPoint) {
    if (idx < 0 || idx >= size * size) return null;
    if (board[idx] !== EMPTY) return null;
    if (idx === koPoint) return null;
    const opp = other(color);
    board[idx] = color;
    const captured = [];
    const nb = [0, 0, 0, 0];
    const cnt = neighbors(size, idx, nb);
    for (let i = 0; i < cnt; i++) {
      const q = nb[i];
      if (board[q] !== opp) continue;
      const g = getGroup(board, size, q);
      if (g.liberties.length === 0) {
        for (let k = 0; k < g.stones.length; k++) {
          const s = g.stones[k];
          if (board[s] === opp) { board[s] = EMPTY; captured.push(s); }
        }
      }
    }
    const own = getGroup(board, size, idx);
    if (own.liberties.length === 0) {
      // 自杀：恢复提子与落子
      board[idx] = EMPTY;
      for (let k = 0; k < captured.length; k++) board[captured[k]] = opp;
      return null;
    }
    let newKo = -1;
    if (captured.length === 1 && own.stones.length === 1 && own.liberties.length === 1 && own.liberties[0] === captured[0]) {
      newKo = captured[0];
    }
    return {
      ok: true, idx: idx, color: color, captured: captured, newKo: newKo,
      koPrev: koPoint === undefined ? -1 : koPoint,
      ownLibs: own.liberties.length, ownSize: own.stones.length
    };
  }

  function undoPlay(board, rec) {
    if (!rec) return;
    board[rec.idx] = EMPTY;
    const opp = other(rec.color);
    for (let k = 0; k < rec.captured.length; k++) board[rec.captured[k]] = opp;
  }

  function hasLiberty(board, size, start) {
    return groupLibertyCount(board, size, start) > 0;
  }

  /** 简单合法性检查，返回 { ok, reason }；reason: occupied / ko / suicide */
  function checkMove(board, size, color, idx, koPoint) {
    if (idx < 0 || idx >= size * size) return { ok: false, reason: 'out' };
    if (board[idx] !== EMPTY) return { ok: false, reason: 'occupied' };
    if (idx === koPoint) return { ok: false, reason: 'ko' };
    const work = new Int8Array(board);
    const rec = tryPlay(work, size, color, idx, koPoint);
    if (!rec) return { ok: false, reason: 'suicide' };
    return { ok: true, reason: '' };
  }

  /** 判断空点是否像己方真眼（避免自填眼位；近似判断，用于候选着法过滤） */
  function isEyeLike(board, size, color, idx) {
    if (board[idx] !== EMPTY) return false;
    const x = idx % size, y = (idx / size) | 0;
    const opp = other(color);
    // 四个正方向必须全是己方棋子或棋盘边界
    for (let d = 0; d < 4; d++) {
      const nx = x + (d === 0 ? -1 : d === 1 ? 1 : 0);
      const ny = y + (d === 2 ? -1 : d === 3 ? 1 : 0);
      if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
      if (board[ny * size + nx] !== color) return false;
    }
    // 四个斜方向：若出现对方棋子则可能为假眼
    let offDiag = 0;
    for (let dx = -1; dx <= 1; dx += 2) {
      for (let dy = -1; dy <= 1; dy += 2) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
        const v = board[ny * size + nx];
        if (v === opp) offDiag++;
      }
    }
    return offDiag === 0;
  }

  /** 生成所有合法着法（不含停一手）。avoidOwnEyes 为 true 时过滤掉己方眼位。 */
  function generateLegalMoves(board, size, color, koPoint, avoidOwnEyes) {
    const work = new Int8Array(board);
    const out = [];
    const n = size * size;
    for (let idx = 0; idx < n; idx++) {
      if (work[idx] !== EMPTY) continue;
      if (avoidOwnEyes && isEyeLike(work, size, color, idx)) continue;
      if (idx === koPoint) continue;
      const rec = tryPlay(work, size, color, idx, koPoint);
      if (rec) { out.push(idx); undoPlay(work, rec); }
    }
    return out;
  }

  /* ---------- 坐标 ---------- */

  /** SGF 字母坐标（a..），x/y 越界返回 null；空串或 "tt" 表示停一手 */
  function sgfToPoint(size, s) {
    if (typeof s !== 'string') return null;
    s = s.trim();
    if (s === '' || s.toLowerCase() === 'tt') return null;
    if (s.length < 2) return null;
    const x = s.charCodeAt(0) - 97;
    const y = s.charCodeAt(1) - 97;
    if (x < 0 || y < 0 || x >= size || y >= size) return null;
    return { x: x, y: y, idx: y * size + x };
  }
  function pointToSgf(size, x, y) {
    if (x < 0 || y < 0 || x >= size || y >= size) return '';
    return String.fromCharCode(97 + x) + String.fromCharCode(97 + y);
  }
  /** 人类可读坐标：横坐标 A..T（跳过 I），纵坐标从下往上 1..size */
  function pointToCoord(size, x, y) {
    if (x < 0 || y < 0 || x >= size || y >= size) return '停一手';
    return COLS[x] + (size - y);
  }
  function idxToCoord(size, idx) {
    if (idx < 0) return '停一手';
    return pointToCoord(size, idx % size, (idx / size) | 0);
  }
  /** 人类坐标 → 索引；如 "Q16" / "q16" / "Q16" 失败返回 -1 */
  function coordToIdx(size, coord) {
    if (typeof coord !== 'string') return -1;
    const m = /^([A-HJ-Ta-hj-t])\s*(\d{1,2})$/i.exec(coord.trim());
    if (!m) return -1;
    const x = COLS.indexOf(m[1].toUpperCase());
    const y = size - Number(m[2]);
    if (x < 0 || x >= size || y < 0 || y >= size) return -1;
    return y * size + x;
  }

  /* ---------- 计分（中国规则数子法） ---------- */

  /**
   * 中国数子法：黑 = 黑子 + 黑围空；白 = 白子 + 白围空 + 贴目。
   * 说明：终局前需自行提净死子，否则死子会按盘面子计算（应用内会有提示）。
   */
  function areaScore(board, size, komi) {
    const n = size * size;
    const seen = new Uint8Array(n);
    const ownership = new Int8Array(n);
    let blackStones = 0, whiteStones = 0;
    for (let i = 0; i < n; i++) {
      if (board[i] === BLACK) { blackStones++; seen[i] = 1; ownership[i] = 1; }
      else if (board[i] === WHITE) { whiteStones++; seen[i] = 1; ownership[i] = -1; }
    }
    let blackTerritory = 0, whiteTerritory = 0, neutral = 0;
    const stack = [];
    const region = [];
    for (let i = 0; i < n; i++) {
      if (seen[i]) continue;
      stack.length = 0; region.length = 0;
      stack.push(i); seen[i] = 1;
      let touchBlack = false, touchWhite = false;
      while (stack.length) {
        const p = stack.pop();
        region.push(p);
        const x = p % size, y = (p / size) | 0;
        for (let k = 0; k < 4; k++) {
          let nx = x, ny = y;
          if (k === 0) nx--; else if (k === 1) nx++; else if (k === 2) ny--; else ny++;
          if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
          const q = ny * size + nx;
          const v = board[q];
          if (v === EMPTY) {
            if (!seen[q]) { seen[q] = 1; stack.push(q); }
          } else if (v === BLACK) touchBlack = true;
          else if (v === WHITE) touchWhite = true;
        }
      }
      if (touchBlack && !touchWhite) {
        blackTerritory += region.length;
        for (let k = 0; k < region.length; k++) ownership[region[k]] = 1;
      } else if (touchWhite && !touchBlack) {
        whiteTerritory += region.length;
        for (let k = 0; k < region.length; k++) ownership[region[k]] = -1;
      } else {
        neutral += region.length;
        for (let k = 0; k < region.length; k++) ownership[region[k]] = 0;
      }
    }
    const black = blackStones + blackTerritory;
    const white = whiteStones + whiteTerritory + komi;
    return {
      blackStones: blackStones, whiteStones: whiteStones,
      blackTerritory: blackTerritory, whiteTerritory: whiteTerritory,
      neutral: neutral, komi: komi, black: black, white: white,
      lead: black - white, ownership: ownership
    };
  }

  /* ---------- 对局回放 / 快照 ---------- */

  function boardKey(board, size, toPlay) {
    let s = (toPlay || 0) + '|';
    const n = size * size;
    for (let i = 0; i < n; i++) s += board[i];
    return s;
  }

  function starsFor(size) {
    if (size === 19) {
      const p = [3, 9, 15];
      const out = [];
      for (const y of p) for (const x of p) out.push({ x: x, y: y });
      return out;
    }
    if (size === 13) return [{ x: 3, y: 3 }, { x: 9, y: 3 }, { x: 6, y: 6 }, { x: 3, y: 9 }, { x: 9, y: 9 }];
    if (size === 9) return [{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 4, y: 4 }, { x: 2, y: 6 }, { x: 6, y: 6 }];
    return [];
  }

  function makeSnapshot(board, size, toPlay, koPoint, captures, passes, lastMove, lastColor, moveNum, ended) {
    return {
      board: board, size: size, toPlay: toPlay, koPoint: koPoint,
      captures: { 1: captures[1] || 0, 2: captures[2] || 0 },
      passes: passes, lastMove: lastMove, lastColor: lastColor,
      moveNum: moveNum, ended: !!ended,
      key: boardKey(board, size, toPlay)
    };
  }

  /**
   * 从初始配置回放棋谱，返回 { snapshots, moves, errors, ended, size, komi, setup }。
   * moves: [{color, x, y, pass, idx, coord, sgf}]；若某手非法，会记录错误并停止。
   */
  function replayGame(config) {
    const size = config.size || 19;
    const komi = config.komi === undefined ? 7.5 : Number(config.komi);
    const errors = [];
    const board = createBoard(size);
    const setup = config.setup || {};
    const setupBlack = [], setupWhite = [];
    for (const p of setup.black || []) {
      const x = p.x, y = p.y;
      if (!inBoard(size, x, y)) { errors.push('让子黑子坐标越界'); continue; }
      const idx = idxOf(size, x, y);
      if (board[idx] !== EMPTY) { errors.push('初始摆子重叠：' + pointToCoord(size, x, y)); continue; }
      board[idx] = BLACK; setupBlack.push({ x: x, y: y, idx: idx });
    }
    for (const p of setup.white || []) {
      const x = p.x, y = p.y;
      if (!inBoard(size, x, y)) { errors.push('初始白子坐标越界'); continue; }
      const idx = idxOf(size, x, y);
      if (board[idx] !== EMPTY) { errors.push('初始摆子重叠：' + pointToCoord(size, x, y)); continue; }
      board[idx] = WHITE; setupWhite.push({ x: x, y: y, idx: idx });
    }

    let toPlay = config.toPlay || BLACK;
    let koPoint = -1;
    const captures = { 1: 0, 2: 0 };
    let passes = 0, lastMove = -1, lastColor = 0, ended = false;
    const snapshots = [makeSnapshot(new Int8Array(board), size, toPlay, koPoint, captures, passes, lastMove, lastColor, 0, false)];
    const moves = [];

    const rawMoves = config.moves || [];
    for (let i = 0; i < rawMoves.length; i++) {
      const raw = rawMoves[i];
      const color = raw.color === WHITE || raw.color === 'W' || raw.color === 'w' ? WHITE : BLACK;
      if (ended) { errors.push('第 ' + (i + 1) + ' 手位于终局之后'); break; }
      let x = -1, y = -1, idx = -1, pass = false;
      if (raw.pass) {
        pass = true;
      } else {
        if (typeof raw.x === 'number' && typeof raw.y === 'number') { x = raw.x; y = raw.y; }
        else if (typeof raw.idx === 'number') { idx = raw.idx; x = idx % size; y = (idx / size) | 0; }
        else if (typeof raw.coord === 'string') { const c = coordToIdx(size, raw.coord); if (c >= 0) { idx = c; x = c % size; y = (c / size) | 0; } }
        if (!inBoard(size, x, y)) { errors.push('第 ' + (i + 1) + ' 手坐标无效'); break; }
        idx = idxOf(size, x, y);
      }
      const move = { color: color, x: x, y: y, idx: idx, pass: pass, coord: pass ? '停一手' : pointToCoord(size, x, y), sgf: pass ? '' : pointToSgf(size, x, y) };
      if (pass) {
        passes++;
        koPoint = -1;
        lastMove = -1;
        lastColor = color;
      } else {
        if (board[idx] !== EMPTY) { errors.push('第 ' + (i + 1) + ' 手 ' + move.coord + ' 已有棋子'); break; }
        const rec = tryPlay(board, size, color, idx, koPoint);
        if (!rec) {
          const tmp = new Int8Array(board);
          const chk = checkMove(tmp, size, color, idx, koPoint);
          const why = chk.reason === 'ko' ? '打劫（不能立即回提）' : chk.reason === 'suicide' ? '禁入点（自杀）' : '不合法';
          errors.push('第 ' + (i + 1) + ' 手 ' + move.coord + ' 不合法：' + why);
          break;
        }
        koPoint = rec.newKo;
        captures[color] += rec.captured.length;
        passes = 0;
        lastMove = idx;
        lastColor = color;
      }
      toPlay = other(color);
      if (passes >= 2) ended = true;
      moves.push(move);
      snapshots.push(makeSnapshot(new Int8Array(board), size, toPlay, koPoint, captures, passes, lastMove, lastColor, i + 1, ended));
    }
    return { snapshots: snapshots, moves: moves, errors: errors, ended: ended, size: size, komi: komi, setup: { black: setupBlack, white: setupWhite } };
  }

  function formatKomi(komi) {
    const k = Number(komi);
    if (!isFinite(k)) return '7.5';
    return Number.isInteger(k) ? String(k) : String(Number(k.toFixed(1)));
  }

  /* ---------- SGF 读写 ---------- */

  function parseSGFTree(text) {
    if (typeof text !== 'string') throw new Error('SGF 必须是文本');
    let i = 0;
    const n = text.length;
    function skipWs() { while (i < n && /\s/.test(text[i])) i++; }
    function parseValue() {
      // 调用时 text[i] === '['
      i++;
      let s = '';
      while (i < n) {
        const ch = text[i++];
        if (ch === '\\') {
          if (i >= n) break;
          const nx = text[i++];
          if (nx === '\n') continue;
          if (nx === '\r') { if (text[i] === '\n') i++; continue; }
          s += nx;
        } else if (ch === ']') {
          break;
        } else {
          s += ch;
        }
      }
      return s;
    }
    function parseNode() {
      // 调用时 ';' 已消费
      const props = [];
      while (true) {
        skipWs();
        if (i >= n) break;
        const ch = text[i];
        if (ch === ';' || ch === '(' || ch === ')') break;
        if (!/[A-Za-z]/.test(ch)) { i++; continue; }
        let key = '';
        while (i < n && /[A-Za-z]/.test(text[i])) key += text[i++];
        const values = [];
        while (true) {
          skipWs();
          if (i < n && text[i] === '[') values.push(parseValue());
          else break;
        }
        props.push({ key: key.toUpperCase(), values: values });
      }
      return props;
    }
    function parseTree() {
      // 调用时 text[i] === '('
      i++;
      const nodes = [];
      let firstChild = null;
      while (i < n) {
        skipWs();
        if (i >= n) break;
        const ch = text[i];
        if (ch === ';') { i++; nodes.push(parseNode()); }
        else if (ch === '(') { const child = parseTree(); if (!firstChild) firstChild = child; }
        else if (ch === ')') { i++; break; }
        else { i++; }
      }
      return nodes.concat(firstChild || []);
    }
    skipWs();
    while (i < n && text[i] !== '(') i++;
    if (i >= n) throw new Error('找不到 SGF 棋谱树');
    return parseTree();
  }

  /**
   * 解析 SGF（单局，多分支时取主分支）：
   * 返回 { size, komi, setup:{black,white}, moves, meta:{title,black,white,result,date,event,rule}, declaredResult, errors }
   */
  function parseSGF(text) {
    const nodes = parseSGFTree(text.replace(/^\uFEFF/, ''));
    const root = {};
    for (const p of nodes[0] || []) if (!(p.key in root)) root[p.key] = p.values;
    const get = function (key) { return root[key] && root[key].length ? root[key][0] : ''; };
    let size = 19;
    const sz = get('SZ').trim();
    if (sz) {
      const m = /^(\d+)(?::(\d+))?$/.exec(sz);
      if (m) {
        const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
        if (a !== b) throw new Error('暂不支持非正方形棋盘（SZ[' + sz + ']）');
        if (VALID_SIZES.indexOf(a) < 0) throw new Error('仅支持 9 / 13 / 19 路棋盘，当前 SZ[' + sz + ']');
        size = a;
      }
    }
    const kmRaw = get('KM');
    const komi = kmRaw !== '' && isFinite(Number(kmRaw)) ? Number(kmRaw) : (size === 9 ? 6.5 : 7.5);
    const setup = { black: [], white: [] };
    const addSetup = function (key, color) {
      for (const p of root[key] || []) {
        const pt = sgfToPoint(size, p);
        if (pt) (color === BLACK ? setup.black : setup.white).push({ x: pt.x, y: pt.y });
      }
    };
    addSetup('AB', BLACK);
    addSetup('AW', WHITE);

    const moves = [];
    const errors = [];
    for (let ni = 1; ni < nodes.length; ni++) {
      const props = nodes[ni];
      for (const p of props) {
        if (p.key !== 'B' && p.key !== 'W') continue;
        const color = p.key === 'B' ? BLACK : WHITE;
        const val = p.values.length ? p.values[0].trim() : '';
        const pt = sgfToPoint(size, val);
        if (val !== '' && !pt) {
          errors.push('第 ' + (moves.length + 1) + ' 手 SGF 坐标无效：' + val);
          continue;
        }
        if (pt) moves.push({ color: color, x: pt.x, y: pt.y, pass: false });
        else moves.push({ color: color, pass: true });
      }
    }
    return {
      size: size, komi: komi, setup: setup, moves: moves, errors: errors,
      meta: {
        title: get('GN'), black: get('PB'), white: get('PW'),
        result: get('RE') || '*', date: get('DT'), event: get('EV'), rule: get('RU')
      }
    };
  }

  function escapeSGF(s) {
    return String(s === undefined || s === null ? '' : s).replace(/\\/g, '\\\\').replace(/\]/g, '\\]');
  }

  /**
   * 导出 SGF。record: {size, komi, meta:{title,black,white,result,date,event}, setup:{black,white}, moves:[{color,pass,x,y,coord,idx}]}
   */
  function toSGF(record) {
    const size = record.size || 19;
    const komi = record.komi === undefined ? 7.5 : record.komi;
    const meta = record.meta || {};
    const props = [
      ['FF', '4'], ['GM', '1'], ['CA', 'UTF-8'], ['AP', 'JingYi:1.0'],
      ['SZ', String(size)], ['KM', formatKomi(komi)], ['RU', 'Chinese'],
      ['PB', meta.black || '黑方'], ['PW', meta.white || '白方'],
      ['RE', meta.result || '*'], ['GN', meta.title || '未命名对局']
    ];
    if (meta.event) props.push(['EV', meta.event]);
    if (meta.date) props.push(['DT', meta.date]);
    const setup = record.setup || {};
    const ab = (setup.black || []).map(function (p) { return '[' + pointToSgf(size, p.x, p.y) + ']'; }).join('');
    const aw = (setup.white || []).map(function (p) { return '[' + pointToSgf(size, p.x, p.y) + ']'; }).join('');
    if (ab) props.push(['AB', null]);
    if (aw) props.push(['AW', null]);
    let s = '(;';
    for (const p of props) {
      if (p[0] === 'AB') s += 'AB' + ab;
      else if (p[0] === 'AW') s += 'AW' + aw;
      else s += p[0] + '[' + escapeSGF(p[1]) + ']';
    }
    const moves = record.moves || [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const color = m.color === WHITE || m.color === 'W' ? 'W' : 'B';
      let val = '';
      if (!m.pass) {
        if (typeof m.x === 'number' && typeof m.y === 'number') val = pointToSgf(size, m.x, m.y);
        else if (typeof m.idx === 'number' && m.idx >= 0) val = pointToSgf(size, m.idx % size, (m.idx / size) | 0);
      }
      s += ';' + color + '[' + val + ']';
      if ((i + 1) % 10 === 0) s += '\n';
    }
    s += ')\n';
    return s;
  }

  /** 终局结果代码：SGF 风格 "B+3.5" / "W+R" 等 */
  function scoreResult(lead) {
    if (lead === 0) return '0';
    if (lead > 0) return 'B+' + formatKomi(lead);
    return 'W+' + formatKomi(-lead);
  }
  function resultWinner(result) {
    if (!result) return 0;
    const s = String(result).trim().toUpperCase();
    if (s.startsWith('B+') || s === '黑胜' || s === 'B') return BLACK;
    if (s.startsWith('W+') || s === '白胜' || s === 'W') return WHITE;
    return 0;
  }
  function resultLabel(result) {
    const w = resultWinner(result);
    if (!result || result === '*') return '进行中';
    if (w === BLACK) return String(result).toUpperCase().startsWith('B+R') ? '黑中盘胜' : (String(result).toUpperCase().startsWith('B+T') ? '黑超时胜' : '黑胜 ' + result.slice(2) + ' 目');
    if (w === WHITE) return String(result).toUpperCase().startsWith('W+R') ? '白中盘胜' : (String(result).toUpperCase().startsWith('W+T') ? '白超时胜' : '白胜 ' + result.slice(2) + ' 目');
    return '和棋';
  }

  return {
    EMPTY: EMPTY, BLACK: BLACK, WHITE: WHITE, VALID_SIZES: VALID_SIZES, COLS: COLS,
    other: other, idxOf: idxOf, xOf: xOf, yOf: yOf, inBoard: inBoard, createBoard: createBoard,
    neighbors: neighbors, getGroup: getGroup, groupLibertyCount: groupLibertyCount,
    tryPlay: tryPlay, undoPlay: undoPlay, hasLiberty: hasLiberty, checkMove: checkMove,
    isEyeLike: isEyeLike, generateLegalMoves: generateLegalMoves,
    sgfToPoint: sgfToPoint, pointToSgf: pointToSgf, pointToCoord: pointToCoord,
    idxToCoord: idxToCoord, coordToIdx: coordToIdx,
    areaScore: areaScore, boardKey: boardKey, starsFor: starsFor,
    replayGame: replayGame, formatKomi: formatKomi,
    parseSGF: parseSGF, toSGF: toSGF, scoreResult: scoreResult,
    resultWinner: resultWinner, resultLabel: resultLabel
  };
});
