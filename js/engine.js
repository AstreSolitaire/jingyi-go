/*
 * 鲸弈 · 围棋本地轻量引擎
 * 方法：候选点启发式生成 + 影响势力先验 + 带先验的蒙特卡洛模拟（轻量 playout）。
 * 说明：这是面向浏览器、离线运行的轻量引擎，并非 KataGo 级别；用于局势可视化、
 * 候选点提示与复盘参考。胜率为「估算值」。
 */
(function (root, factory) {
  const G = (typeof module !== 'undefined' && module.exports) ? require('./rules.js') : root.GoRules;
  const api = factory(G);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GoEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (G) {
  'use strict';

  const EMPTY = G.EMPTY, BLACK = G.BLACK, WHITE = G.WHITE;
  const other = G.other;

  // 101 围棋「布局研究」开局库（由 tools/scrape-101weiqi.js 生成；浏览器经 data/opening-book.js 注入，Node 直接 require）
  const OPENING_BOOK = (function () {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    if (g && g.JY_OPENING_BOOK) return g.JY_OPENING_BOOK;
    if (typeof require === 'function') {
      try { return require('../data/opening-book.js'); } catch (e) { return null; }
    }
    return null;
  })();

  function bookKeyForBoard(board, size, toPlay) {
    if (size !== 19) return null;
    const black = [], white = [];
    for (let i = 0; i < board.length; i++) {
      if (board[i] === BLACK) black.push(i);
      else if (board[i] === WHITE) white.push(i);
    }
    return size + '|' + toPlay + '|' + black.join('.') + '|' + white.join('.');
  }

  /**
   * 查询开局库：返回 { key, total, moves:[{idx,x,y,sgf,count,pct,rank}], map:{idx:move}, top }
   * 仅在 19 路且盘面棋子不多于 12 颗时启用；无命中返回 null。
   */
  function lookupOpeningBook(board, size, toPlay) {
    if (!OPENING_BOOK || !OPENING_BOOK.positions || size !== 19) return null;
    let stones = 0;
    for (let i = 0; i < board.length; i++) if (board[i] !== EMPTY) stones++;
    if (stones > 12) return null;
    const key = bookKeyForBoard(board, size, toPlay);
    const node = OPENING_BOOK.positions[key];
    if (!node || !node.moves) return null;
    let total = 0;
    const list = [];
    const keys = Object.keys(node.moves);
    for (let i = 0; i < keys.length; i++) {
      const sgf = keys[i];
      const count = Number(node.moves[sgf]) || 0;
      if (count <= 0) continue;
      const pt = G.sgfToPoint(19, sgf);
      if (!pt || board[pt.idx] !== EMPTY) continue;
      list.push({ idx: pt.idx, x: pt.x, y: pt.y, sgf: sgf, count: count });
      total += count;
    }
    if (!list.length || total <= 0) return null;
    list.sort(function (a, b) { return b.count - a.count || a.idx - b.idx; });
    const map = {};
    for (let i = 0; i < list.length; i++) {
      list[i].pct = list[i].count / total;
      list[i].rank = i + 1;
      map[list[i].idx] = list[i];
    }
    return { key: key, total: total, moves: list, map: map, top: list[0] };
  }

  /* ---------- 随机数 ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashString(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /* ---------- 胜率与贴目 ---------- */
  function winrateScale(size) { return size >= 19 ? 14 : size >= 13 ? 10 : 7.5; }
  function initiative(size) { return size >= 19 ? 3.0 : size >= 13 ? 2.6 : 2.2; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function leadToWinrate(lead, size) {
    return 1 / (1 + Math.exp(-lead / winrateScale(size)));
  }
  function formatWinrate(wr) { return (Math.round(wr * 1000) / 10).toFixed(1) + '%'; }

  /* ---------- 影响势力图 ---------- */
  const INFLUENCE_OFFSETS = [];
  (function () {
    const A = 0.42, SIGMA = 1.55, R = 6;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 > R * R) continue;
        const d = Math.sqrt(d2);
        INFLUENCE_OFFSETS.push({ dx: dx, dy: dy, w: A * Math.exp(-d / SIGMA) });
      }
    }
  })();

  /** 返回 Float32Array：正为黑方影响，负为白方影响（原始叠加强度） */
  function computeInfluence(board, size) {
    const n = size * size;
    const infl = new Float32Array(n);
    for (let idx = 0; idx < n; idx++) {
      const c = board[idx];
      if (c === EMPTY) continue;
      const sx = c === BLACK ? 1 : -1;
      const x = idx % size, y = (idx / size) | 0;
      for (let k = 0; k < INFLUENCE_OFFSETS.length; k++) {
        const o = INFLUENCE_OFFSETS[k];
        const nx = x + o.dx, ny = y + o.dy;
        if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
        infl[ny * size + nx] += sx * o.w;
      }
    }
    return infl;
  }

  /** 由影响图得到局势估算：黑/白控制面积、领先目数与黑方胜率 */
  function staticLeadFromInfluence(board, size, komi, toPlay, infl) {
    const n = size * size;
    let bStones = 0, wStones = 0, bTerr = 0, wTerr = 0;
    const own = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const c = board[i];
      if (c === BLACK) { bStones++; continue; }
      if (c === WHITE) { wStones++; continue; }
      const v = Math.tanh(infl[i] * 1.15);
      if (v > 0) bTerr += v; else wTerr -= v;
      own[i] = v;
    }
    let lead = (bStones + bTerr) - (wStones + wTerr + komi);
    if (toPlay === BLACK) lead += initiative(size);
    else if (toPlay === WHITE) lead -= initiative(size);
    return {
      lead: lead, ownership: own, influence: infl,
      blackArea: bStones + bTerr, whiteArea: wStones + wTerr + komi
    };
  }

  /**
   * 快速形势估算（同步、毫秒级），用于局势图即时预览与形势图。
   * state: {size, board, komi, toPlay}
   */
  function quickEstimate(state) {
    const size = state.size || 19;
    const board = state.board;
    const komi = state.komi === undefined ? 7.5 : state.komi;
    const toPlay = state.toPlay || state.color || BLACK;
    const infl = computeInfluence(board, size);
    const res = staticLeadFromInfluence(board, size, komi, toPlay, infl);
    return {
      blackWinrate: leadToWinrate(res.lead, size),
      blackLead: res.lead,
      ownership: res.ownership,
      influence: res.influence,
      blackArea: res.blackArea,
      whiteArea: res.whiteArea
    };
  }
  /** 兼容旧接口 */
  function quickEval(state) { return quickEstimate(state); }

  /* ---------- 棋块统计（用于候选点特征） ---------- */
  function groupStats(board, size) {
    const n = size * size;
    const gid = new Int32Array(n).fill(-1);
    const seen = new Uint8Array(n);
    const libMark = new Int32Array(n);
    let token = 0;
    const groups = []; // {color, size, libs}
    const stack = [];
    const nb = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const c = board[i];
      if (c === EMPTY || seen[i]) continue;
      token++;
      const id = groups.length;
      let gs = 0, libs = 0;
      stack.length = 0; stack.push(i); seen[i] = 1; gid[i] = id;
      while (stack.length) {
        const p = stack.pop();
        gs++;
        const cnt = G.neighbors(size, p, nb);
        for (let k = 0; k < cnt; k++) {
          const q = nb[k];
          const v = board[q];
          if (v === EMPTY) {
            if (libMark[q] !== token) { libMark[q] = token; libs++; }
          } else if (v === c && !seen[q]) {
            seen[q] = 1; gid[q] = id; stack.push(q);
          }
        }
      }
      groups.push({ color: c, size: gs, libs: libs });
    }
    return { groups: groups, gid: gid };
  }

  /** 开局位置价值（单位：目），帮助先验理解角/边效率 */
  function openingBonus(x, y, size, stoneCount) {
    if (stoneCount > 10) return 0;
    const sx = Math.min(x, size - 1 - x);
    const sy = Math.min(y, size - 1 - y);
    const line = Math.min(sx, sy) + 1; // 距最近边线的线数（1 为一线）
    if (line <= 1) return -3.5;
    if (line === 2) return 0.4;
    const nearCorner = sx <= 4 && sy <= 4;
    const a = Math.min(sx, sy), b2 = Math.max(sx, sy);
    let b = 0;
    if (nearCorner) {
      // 0-based 坐标：4-4 星位 (3,3)、小目 (2,3)、3-3 (2,2)、高目/目外 (3,4)、(4,4)
      if (a === 3 && b2 === 3) b = 3.6;
      else if (a === 2 && b2 === 3) b = 3.5;
      else if (a === 2 && b2 === 2) b = 2.9;
      else if (a === 3 && b2 === 4) b = 2.2;
      else if (a === 4 && b2 === 4) b = 1.2;
      else if (a === 1 && b2 === 3) b = 2.2;
      else if (line === 4) b = 2.4;
      else if (line === 3) b = 2.6;
      else if (line === 5) b = 1.0;
      else b = 0.4;
    } else {
      if (line === 4) b = 2.2;
      else if (line === 3) b = 2.3;
      else if (line === 5) b = 1.1;
      else if (line === 6) b = 0.4;
      else b = 0.1;
    }
    if (size === 9 && x === 4 && y === 4) b = 2.9; // 9 路天元价值高
    if (size === 13 && x === 6 && y === 6) b = 2.2;
    return b;
  }

  function edgeOf(x, y, size) { return Math.min(x, y, size - 1 - x, size - 1 - y); }

  /**
   * 生成候选点并按启发式分数排序。
   * 返回 [{idx, x, y, score, openingBonus, tag, captures, libsAfter, saved, atariOpp}]
   */
  function generateCandidates(board, size, color, koPoint, infl, stoneCount, book) {
    const n = size * size;
    const stats = groupStats(board, size);
    const work = new Int8Array(board);
    const nb = [0, 0, 0, 0];
    const out = [];
    const opp = other(color);

    // 预先标记每方是否已有棋子（开局阶段判断）
    for (let idx = 0; idx < n; idx++) {
      if (board[idx] !== EMPTY) continue;
      if (idx === koPoint) continue;
      if (G.isEyeLike(board, size, color, idx)) continue;
      const x = idx % size, y = (idx / size) | 0;

      // 相邻棋块
      const cnt = G.neighbors(size, idx, nb);
      let ownIds = null, oppIds = null;
      let adjOwn = 0, adjOpp = 0, diagOpp = 0, diagOwn = 0;
      let savedSize = 0, savedGroups = 0, oppAtariGroups = 0, oppAdjSize = 0;
      const seenOwn = [], seenOpp = [];
      for (let k = 0; k < cnt; k++) {
        const q = nb[k];
        const v = board[q];
        if (v === EMPTY) continue;
        const gid = stats.gid[q];
        const g = stats.groups[gid];
        if (v === color) {
          adjOwn++;
          if (seenOwn.indexOf(gid) < 0) {
            seenOwn.push(gid);
            if (g.libs === 1) { savedGroups++; savedSize += g.size; }
          }
        } else {
          adjOpp++;
          oppAdjSize += g.size;
          if (seenOpp.indexOf(gid) < 0) {
            seenOpp.push(gid);
            if (g.libs === 2) oppAtariGroups++;
          }
        }
      }
      // 斜对角
      for (let dx = -1; dx <= 1; dx += 2) {
        for (let dy = -1; dy <= 1; dy += 2) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
          const v = board[ny * size + nx];
          if (v === color) diagOwn++;
          else if (v === opp) diagOpp++;
        }
      }

      // 模拟落子，得到提子与落子后气数
      const rec = G.tryPlay(work, size, color, idx, koPoint);
      if (!rec) continue;
      const capCount = rec.captured.length;
      let libsAfter = 0, ownStonesAfter = 1;
      if (capCount > 0 || savedGroups > 0 || adjOwn > 0 || adjOpp > 0) {
        const og = G.getGroup(work, size, idx);
        libsAfter = og.liberties.length;
        ownStonesAfter = og.stones.length;
      } else {
        const g = G.getGroup(work, size, idx);
        libsAfter = g.liberties.length;
      }
      G.undoPlay(work, rec);

      const connectDistinct = Math.max(0, seenOwn.length - 1);
      const cutDistinct = seenOpp.length;
      const oBonus = openingBonus(x, y, size, stoneCount);
      const line = edgeOf(x, y, size) + 1;

      let score = 0;
      if (capCount > 0) score += 1300 + 170 * capCount;
      if (savedGroups > 0) {
        if (libsAfter >= 2 || capCount > 0) score += 520 + 55 * savedSize;
        else score -= 520; // 逃不出来
      }
      if (capCount === 0 && ownStonesAfter > 1 && libsAfter === 1 && savedGroups === 0) score -= 260; // 自紧气
      else if (capCount === 0 && libsAfter === 1) score -= 520; // 自打吃 / 送吃
      if (oppAtariGroups > 0) score += 95 * oppAtariGroups + Math.min(60, oppAdjSize * 6);
      score += 30 * connectDistinct + 7 * adjOwn;
      score += 42 * Math.max(0, cutDistinct - 1) + 14 * cutDistinct + 9 * diagOpp + 3 * diagOwn;
      if (libsAfter >= 2) score += Math.min(libsAfter, 6) * 5;

      // 影响先验：优先侵消对方势力，避免在自己铁空里自填
      const inf = infl[idx]; // 正=黑影响
      const ownInf = color === BLACK ? inf : -inf;
      if (ownInf < 0) score += -ownInf * 42;
      else score -= ownInf * 26;
      if (ownInf > 0.62 && capCount === 0 && savedGroups === 0 && oppAtariGroups === 0) score -= 110;

      score += oBonus * 38;
      if (stoneCount <= 10) {
        if (line === 1) score -= 70;
        else if (line === 2) score -= 10;
      }
      if (stoneCount <= 8 && adjOpp === 0 && diagOpp === 0 && adjOwn === 0 && ownInf < 0.15) {
        score += 12; // 开局分投 / 占大场
      }

      // 布局研究开局库加权：职业对局中越常出现的下一手，排序分数越高
      const bm = book && book.map[idx];
      if (bm) {
        score += 600 * bm.pct + Math.min(90, Math.log(bm.count + 1) * 9);
      }

      // 标签
      let tag = '行棋';
      const starThreshold = size >= 13 ? 3.55 : 2.8;
      const komokuThreshold = size >= 13 ? 3.2 : 2.4;
      if (capCount > 0) tag = '提子';
      else if (savedGroups > 0 && libsAfter >= 2) tag = '救出';
      else if (oppAtariGroups > 0) tag = '打吃';
      else if (cutDistinct >= 2) tag = '切断';
      else if (connectDistinct >= 1 && stoneCount > 10) tag = '连接';
      else if (stoneCount <= 10 && oBonus >= starThreshold) tag = '星位';
      else if (stoneCount <= 10 && oBonus >= komokuThreshold) tag = '小目';
      else if (stoneCount <= 10 && oBonus >= 1.8) tag = '大场';
      else if (stoneCount <= 10 && oBonus > 0) tag = '布局';
      else if (ownInf > 0.5) tag = '围空';
      else if (ownInf < -0.3) tag = '侵消';
      else if (line === 1) tag = '官子';
      else if (adjOpp > 0) tag = '接触战';
      else if (adjOwn > 0) tag = '延伸';

      out.push({
        idx: idx, x: x, y: y, score: score, openingBonus: oBonus, tag: tag,
        captures: capCount, libsAfter: libsAfter, saved: savedGroups, atariOpp: oppAtariGroups,
        heuristic: score, bookPct: bm ? bm.pct : 0, bookCount: bm ? bm.count : 0, bookRank: bm ? bm.rank : 0
      });
    }
    out.sort(function (a, b) { return b.score - a.score || a.idx - b.idx; });
    return out;
  }

  /* ---------- 轻量 playout 策略 ---------- */

  function choosePolicyMove(work, size, color, ko, rng, stoneCount) {
    const n = size * size;
    // 空棋盘：随机选一个星位/大场
    if (stoneCount === 0) {
      const stars = G.starsFor(size);
      if (stars.length) {
        const s = stars[(rng() * stars.length) | 0];
        return s.y * size + s.x;
      }
      return ((size >> 1) * size + (size >> 1));
    }
    const start = (rng() * n) | 0;
    const normals = [];
    const maxNormals = 6; // 少量随机候选即可，优先保证模拟速度
    // 第一遍：寻找可提子的点，并收集普通合法好点
    for (let k = 0; k < n; k++) {
      let idx = start + k;
      if (idx >= n) idx -= n;
      if (work[idx] !== EMPTY) continue;
      if (idx === ko) continue;
      const x = idx % size, y = (idx / size) | 0;
      // 快速判断是否靠近已有棋子（至少一个正方向邻居有子）
      const near =
        (x > 0 && work[idx - 1] !== EMPTY) || (x < size - 1 && work[idx + 1] !== EMPTY) ||
        (y > 0 && work[idx - size] !== EMPTY) || (y < size - 1 && work[idx + size] !== EMPTY);
      if (!near) continue;
      // 快速真眼判断（内联，避免多余调用）
      let eye = true;
      for (let d = 0; d < 4; d++) {
        let nx = x, ny = y;
        if (d === 0) nx--; else if (d === 1) nx++; else if (d === 2) ny--; else ny++;
        if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
        if (work[ny * size + nx] !== color) { eye = false; break; }
      }
      if (eye) continue;
      const rec = G.tryPlay(work, size, color, idx, ko);
      if (!rec) continue;
      if (rec.captured.length > 0) {
        G.undoPlay(work, rec);
        return idx; // 立即提子
      }
      const libs = rec.ownLibs;
      G.undoPlay(work, rec);
      if (libs < 2) continue;
      normals.push(idx);
      if (normals.length >= maxNormals) break;
    }
    if (normals.length) return normals[(rng() * normals.length) | 0];

    // 第二遍：全盘任意合法且非自填眼位的点
    const fallback = [];
    for (let k = 0; k < n; k++) {
      let idx = start + k;
      if (idx >= n) idx -= n;
      if (work[idx] !== EMPTY) continue;
      if (idx === ko) continue;
      if (G.isEyeLike(work, size, color, idx)) continue;
      const rec = G.tryPlay(work, size, color, idx, ko);
      if (!rec) continue;
      const captured = rec.captured.length;
      const libs = rec.ownLibs;
      G.undoPlay(work, rec);
      if (captured === 0 && libs < 2) continue;
      fallback.push(idx);
      if (fallback.length >= 8) break;
    }
    if (fallback.length) return fallback[(rng() * fallback.length) | 0];
    return -1; // 停一手
  }

  /** 从给定局面进行一盘轻量模拟，返回胜负与领先目数（黑方视角） */
  function playout(size, boardSrc, toPlay, koPoint, komi, rng, options) {
    const opts = options || {};
    const n = size * size;
    const work = new Int8Array(boardSrc);
    let stones = 0;
    for (let i = 0; i < n; i++) if (work[i] !== EMPTY) stones++;
    let color = toPlay;
    let ko = koPoint === undefined ? -1 : koPoint;
    let passes = 0;
    let moves = 0;
    // 截断式模拟：19/13 路只滚动到中盘（约百余手），再用影响势力估值，兼顾速度与稳定性
    const defaultLimit = size >= 19 ? 112 : size >= 13 ? 124 : 150;
    const limit = opts.maxMoves || defaultLimit;
    const record = opts.record ? [] : null;
    const maxRecord = opts.maxRecord || 8;
    let endedByPass = false;

    while (moves < limit) {
      if (opts.stopAt && moves >= opts.stopAt) break;
      const idx = choosePolicyMove(work, size, color, ko, rng, stones);
      if (idx < 0) {
        passes++;
        ko = -1;
        if (record && record.length < maxRecord) record.push({ color: color, pass: true, idx: -1 });
        color = other(color);
        moves++;
        if (passes >= 2) { endedByPass = true; break; }
        continue;
      }
      const mover = color;
      const rec = G.tryPlay(work, size, mover, idx, ko);
      if (!rec) {
        passes++; ko = -1;
        if (record && record.length < maxRecord) record.push({ color: mover, pass: true, idx: -1 });
        color = other(color); moves++;
        if (passes >= 2) { endedByPass = true; break; }
        continue;
      }
      passes = 0;
      ko = rec.newKo;
      stones += 1 - rec.captured.length;
      if (record && record.length < maxRecord) record.push({ color: mover, pass: false, idx: idx });
      color = other(color);
      moves++;
    }
    let lead, black, white;
    if (endedByPass) {
      const sc = G.areaScore(work, size, komi);
      lead = sc.lead; black = sc.black; white = sc.white;
    } else {
      // 截断局面用影响势力估值，避免未收完的空域被严重误判
      const inf = computeInfluence(work, size);
      const est = staticLeadFromInfluence(work, size, komi, 0, inf);
      lead = est.lead; black = est.blackArea; white = est.whiteArea;
    }
    return {
      blackWin: lead > 0,
      lead: lead,
      black: black, white: white,
      line: record || [],
      moves: moves,
      endedByPass: endedByPass
    };
  }

  /** 生成落子后的参考变化（最多 len 手） */
  function sampleLine(size, boardAfter, toPlay, koPoint, len, rng) {
    const work = new Int8Array(boardAfter);
    let stones = 0;
    const n = size * size;
    for (let i = 0; i < n; i++) if (work[i] !== EMPTY) stones++;
    let color = toPlay, ko = koPoint, passes = 0;
    const line = [];
    for (let step = 0; step < len; step++) {
      const idx = choosePolicyMove(work, size, color, ko, rng, stones);
      if (idx < 0) {
        line.push({ color: color, pass: true, idx: -1 });
        passes++; ko = -1; color = other(color);
        if (passes >= 2) break;
        continue;
      }
      const rec = G.tryPlay(work, size, color, idx, ko);
      if (!rec) { line.push({ color: color, pass: true, idx: -1 }); passes++; ko = -1; color = other(color); if (passes >= 2) break; continue; }
      stones += 1 - rec.captured.length;
      ko = rec.newKo; passes = 0;
      line.push({ color: color, pass: false, idx: idx });
      color = other(color);
    }
    return line;
  }

  /* ---------- 主分析函数 ---------- */

  function defaultConfig(size, strength) {
    // strength: 0 快速 / 1 标准 / 2 深度
    const s = strength === undefined ? 1 : strength;
    if (size <= 9) return {
      candidates: 9 + s * 2, maxSims: [8, 26, 56][s] || 26,
      timeMs: [280, 650, 1200][s] || 650, priorWeight: 12 + s * 4, multiPV: 3
    };
    if (size <= 13) return {
      candidates: 10 + s, maxSims: [6, 28, 56][s] || 28,
      timeMs: [360, 850, 1500][s] || 850, priorWeight: 22 + s * 8, multiPV: 3
    };
    return {
      candidates: 11 + s, maxSims: [5, 24, 48][s] || 24,
      timeMs: [420, 900, 1600][s] || 900, priorWeight: 30 + s * 10, multiPV: 3
    };
  }

  /**
   * 分析局面并返回前 multiPV 个候选着法。
   * state: { size, board:Int8Array, toPlay, color?, koPoint, komi }
   * options: { timeMs, maxSims, candidates, priorWeight, multiPV, strength }
   */
  function analyzePosition(state, options) {
    const opts = options || {};
    const size = state.size || 19;
    const n = size * size;
    const board = state.board instanceof Int8Array ? state.board : Int8Array.from(state.board, function (v) { return Number(v) || 0; });
    const komi = state.komi === undefined ? 7.5 : Number(state.komi);
    const color = state.color || state.toPlay || BLACK;
    const toPlay = state.toPlay || color;
    const koPoint = (color === toPlay && typeof state.koPoint === 'number') ? state.koPoint : -1;
    const multiPV = opts.multiPV || 3;
    const start = Date.now();

    const cfg = defaultConfig(size, 1);
    const timeMs = opts.timeMs || cfg.timeMs;
    const deadline = start + timeMs;
    const candidateLimit = opts.candidates || cfg.candidates;
    const maxSims = opts.maxSims || cfg.maxSims;
    const priorWeight = opts.priorWeight === undefined ? cfg.priorWeight : opts.priorWeight;

    // 确定性随机种子（同一局面结果稳定）
    const seed = (hashString(G.boardKey(board, size, color)) ^ (koPoint + 2) * 2654435761 ^ Math.round(komi * 10) * 97) >>> 0;
    const rng = mulberry32(seed);

    const infl = computeInfluence(board, size);
    let stoneCount = 0;
    for (let i = 0; i < n; i++) if (board[i] !== EMPTY) stoneCount++;

    // 布局研究开局库：仅对「当前行棋方」的 19 路开局局面启用，研究视角（假设先行）保持纯本地估算
    const book = (color === toPlay) ? lookupOpeningBook(board, size, toPlay) : null;
    const all = generateCandidates(board, size, color, koPoint, infl, stoneCount, book);
    let chosen;
    if (book && book.moves.length) {
      // 有开局库命中时，优先把开局库前列候选纳入计算，再按原规则补齐其余候选
      const picked = [], used = new Set();
      for (let i = 0; i < book.moves.length && picked.length < Math.min(6, candidateLimit); i++) {
        const bm = book.moves[i];
        const info = all.find(function (c) { return c.idx === bm.idx; });
        if (info && !used.has(info.idx)) { picked.push(info); used.add(info.idx); }
      }
      if (stoneCount <= 8) {
        for (let i = 0; i < all.length && picked.length < candidateLimit; i++) {
          const c = all[i];
          if (used.has(c.idx)) continue;
          let far = true;
          for (let j = 0; j < picked.length; j++) {
            if (Math.max(Math.abs(picked[j].x - c.x), Math.abs(picked[j].y - c.y)) <= 3) { far = false; break; }
          }
          if (far) { picked.push(c); used.add(c.idx); }
        }
      }
      for (let i = 0; i < all.length && picked.length < candidateLimit; i++) {
        if (!used.has(all[i].idx)) { picked.push(all[i]); used.add(all[i].idx); }
      }
      chosen = picked;
    } else if (stoneCount <= 8 && all.length > 1) {
      // 开局阶段：只在启发式评分靠前的大场里挑选，并让候选点分布在不同区域（角/边）
      const pool = all.slice(0, Math.min(all.length, Math.max(candidateLimit * 2, 20)));
      const picked = [];
      const used = new Set();
      for (let i = 0; i < pool.length && picked.length < candidateLimit; i++) {
        const c = pool[i];
        let far = true;
        for (let j = 0; j < picked.length; j++) {
          if (Math.max(Math.abs(picked[j].x - c.x), Math.abs(picked[j].y - c.y)) <= 3) { far = false; break; }
        }
        if (far) { picked.push(c); used.add(c.idx); }
      }
      for (let i = 0; i < pool.length && picked.length < candidateLimit; i++) {
        if (!used.has(pool[i].idx)) { picked.push(pool[i]); used.add(pool[i].idx); }
      }
      chosen = picked;
    } else {
      chosen = all.slice(0, candidateLimit);
    }

    // 无合适着法：建议停一手
    if (!chosen.length) {
      const passLeadInfo = staticLeadFromInfluence(board, size, komi, other(color), infl);
      const priorWin = leadToWinrate(passLeadInfo.lead, size);
      return {
        size: size, color: color, komi: komi, depth: 0, simulations: 0, nodes: 0,
        timeMs: Date.now() - start, aborted: false, passOnly: true,
        blackWinrate: priorWin, blackLead: passLeadInfo.lead,
        moves: [{
          idx: -1, pass: true, x: -1, y: -1, coord: '停一手', color: color,
          blackWinrate: priorWin, winrateForSide: color === BLACK ? priorWin : 1 - priorWin,
          scoreLoss: 0, blackLead: passLeadInfo.lead, sims: 0, tag: '停一手',
          heuristic: 0, line: []
        }]
      };
    }

    // 准备每个候选
    const cands = [];
    for (let ci = 0; ci < chosen.length; ci++) {
      const info = chosen[ci];
      const after = new Int8Array(board);
      const rec = G.tryPlay(after, size, color, info.idx, koPoint);
      if (!rec) continue;
      const leadInfo = staticLeadFromInfluence(after, size, komi, other(color), computeInfluence(after, size));
      // 注意：开局奖励与布局库都只用于候选点的排序权重，不叠加进胜率先验，
      // 否则「走子前的候选评估」会比「走子后的局面评估」凭空多出一个先手奖励，导致一致性偏差。
      const priorLeadBlack = leadInfo.lead;
      const priorWin = leadToWinrate(priorLeadBlack, size);
      cands.push({
        info: info, after: after, afterKo: rec.newKo, captured: rec.captured,
        priorWin: priorWin, priorLead: priorLeadBlack,
        sims: 0, wins: 0, leadSum: 0, firstLine: null
      });
    }

    let rounds = 0;
    let aborted = false;
    const order = cands.map(function (_, i) { return i; });
    const isOpening = stoneCount <= 8;
    // 开局阶段：19/13 路少做模拟、强化先验，避免噪声把星位/小目候选挤掉，同时响应更快
    const effMaxSims = (isOpening && size >= 13) ? Math.min(maxSims, 8) : maxSims;

    outer:
    for (let sim = 0; sim < effMaxSims; sim++) {
      // 每轮所有候选使用相同的随机种子序列（公共随机数），降低排名方差
      for (let i = order.length - 1; i > 0; i--) {
        const j = (rng() * (i + 1)) | 0;
        const t = order[i]; order[i] = order[j]; order[j] = t;
      }
      const roundSeed = (seed ^ Math.imul(sim + 1, 0x9E3779B1)) >>> 0;
      for (let oi = 0; oi < order.length; oi++) {
        if (Date.now() >= deadline) { aborted = true; break outer; }
        const c = cands[order[oi]];
        const recordFirst = (c.firstLine === null && sim === 0);
        const simRng = mulberry32(roundSeed);
        const res = playout(size, c.after, other(color), c.afterKo, komi, simRng, recordFirst ? { record: true } : null);
        c.sims++;
        if (res.blackWin) c.wins++;
        c.leadSum += res.lead;
        if (recordFirst) c.firstLine = res.line;
        rounds++;
      }
    }

    // 融合先验与模拟：开局阶段先验权重更高，避免少量模拟的噪声把星位/小目挤掉
    const effPrior = priorWeight * (isOpening ? (size >= 13 ? 8 : 3) : 1);
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      c.blackWinrate = (c.wins + effPrior * c.priorWin) / (c.sims + effPrior);
      c.blackLead = (c.leadSum + effPrior * c.priorLead) / (c.sims + effPrior);
      c.winrateForSide = color === BLACK ? c.blackWinrate : 1 - c.blackWinrate;
    }
    // 排序得分：胜率（行棋方视角）+ 布局库命中权重。布局库只影响候选排名，不改变报告的胜率数值，
    // 因此既能让常见职业着法优先展示，又保持「走子前后评估一致」。
    function rankScore(c) {
      const wr = color === BLACK ? c.blackWinrate : 1 - c.blackWinrate;
      return wr + (c.info.bookPct ? c.info.bookPct * 0.065 : 0);
    }
    cands.sort(function (a, b) {
      const d = rankScore(b) - rankScore(a);
      return Math.abs(d) > 1e-12 ? d : a.info.idx - b.info.idx;
    });

    const bestSide = cands[0].winrateForSide;
    let top = cands.slice(0, (stoneCount <= 8 && multiPV > 1) ? Math.min(cands.length, Math.max(multiPV, 6)) : multiPV);
    if (!book && stoneCount <= 8 && top.length > 2) {
      // 开局（无开局库命中时）：在胜率与首选接近的候选中优先选离已选点最远的，让 A/B/C 分布在不同区域
      const ordered = [top[0]];
      const rest = top.slice(1);
      while (ordered.length < Math.min(multiPV, top.length) && rest.length) {
        let pickI = -1, bestDist = -1;
        for (let i = 0; i < rest.length; i++) {
          if (rest[i].winrateForSide < top[0].winrateForSide - 0.03) continue;
          let d = Infinity;
          for (let j = 0; j < ordered.length; j++) {
            d = Math.min(d, Math.max(Math.abs(ordered[j].info.x - rest[i].info.x), Math.abs(ordered[j].info.y - rest[i].info.y)));
          }
          if (d > bestDist) { bestDist = d; pickI = i; }
        }
        if (pickI < 0) pickI = 0;
        ordered.push(rest.splice(pickI, 1)[0]);
      }
      top = ordered;
    } else if (top.length > multiPV) {
      top = top.slice(0, multiPV);
    }
    const moves = [];
    for (let i = 0; i < top.length; i++) {
      const c = top[i];
      const info = c.info;
      let line = [];
      if (c.firstLine && c.firstLine.length) {
        line = c.firstLine.map(function (m) {
          return { color: m.color, pass: !!m.pass, idx: m.idx, coord: m.pass ? '停一手' : G.idxToCoord(size, m.idx) };
        });
      } else {
        const lineRng = mulberry32((seed + 7919 * (i + 1)) >>> 0);
        const raw = sampleLine(size, c.after, other(color), c.afterKo, 8, lineRng);
        line = raw.map(function (m) {
          return { color: m.color, pass: !!m.pass, idx: m.idx, coord: m.pass ? '停一手' : G.idxToCoord(size, m.idx) };
        });
      }
      const captureNote = c.captured.length > 0 ? info.captures : 0;
      moves.push({
        idx: info.idx, pass: false, x: info.x, y: info.y, coord: G.pointToCoord(size, info.x, info.y),
        color: color, captured: captureNote,
        blackWinrate: c.blackWinrate,
        winrateForSide: c.winrateForSide,
        scoreLoss: Math.max(0, bestSide - c.winrateForSide),
        blackLead: c.blackLead,
        sims: c.sims, tag: info.tag, heuristic: info.heuristic,
        bookPct: info.bookPct || 0, bookCount: info.bookCount || 0, bookRank: info.bookRank || 0,
        line: line
      });
    }

    const debugInfo = opts.debug ? cands.map(function (c) {
      return {
        idx: c.info.idx, coord: G.pointToCoord(size, c.info.x, c.info.y), tag: c.info.tag,
        priorWin: c.priorWin, priorLead: c.priorLead, bonus: c.info.openingBonus || 0,
        wins: c.wins, sims: c.sims, blackWinrate: c.blackWinrate, blackLead: c.blackLead,
        heuristic: c.info.heuristic, bookPct: c.info.bookPct || 0
      };
    }) : undefined;

    return {
      size: size, color: color, komi: komi,
      _candidates: debugInfo,
      book: book ? { hit: true, total: book.total, top: { idx: book.top.idx, sgf: book.top.sgf, count: book.top.count, pct: book.top.pct } } : { hit: false },
      depth: maxSims ? Math.min(maxSims, Math.max(0, Math.round(rounds / Math.max(1, cands.length)))) : 0,
      simulations: rounds, nodes: rounds,
      timeMs: Date.now() - start, aborted: aborted, passOnly: false,
      blackWinrate: moves[0].blackWinrate,
      blackLead: moves[0].blackLead,
      topHeuristic: moves[0].heuristic,
      moves: moves
    };
  }

  /** 复盘用：仅返回局面的最佳估算（可带少量模拟） */
  function evaluatePosition(state, options) {
    const size = state.size || 19;
    const reviewDefaults = {
      multiPV: 1, candidates: size <= 9 ? 7 : 8,
      maxSims: size <= 9 ? 2 : 1, priorWeight: 60,
      timeMs: size <= 9 ? 120 : 100
    };
    const res = analyzePosition(state, Object.assign(reviewDefaults, options || {}));
    const best = res.moves && res.moves[0];
    return {
      blackWinrate: res.blackWinrate,
      blackLead: res.blackLead,
      bestIdx: best && best.pass ? -1 : (best ? best.idx : -1),
      bestCoord: best ? best.coord : '停一手',
      bestPass: !!(best && best.pass),
      simulations: res.simulations,
      depth: res.depth,
      timeMs: res.timeMs
    };
  }

  return {
    version: '1.0',
    winrateScale: winrateScale, initiative: initiative,
    leadToWinrate: leadToWinrate, formatWinrate: formatWinrate,
    computeInfluence: computeInfluence, quickEstimate: quickEstimate, quickEval: quickEval,
    openingBonus: openingBonus, generateCandidates: generateCandidates,
    openingBook: OPENING_BOOK, lookupOpeningBook: lookupOpeningBook, bookKeyForBoard: bookKeyForBoard,
    playout: playout, sampleLine: sampleLine,
    defaultConfig: defaultConfig,
    analyzePosition: analyzePosition, findBestMoves: analyzePosition,
    evaluatePosition: evaluatePosition
  };
});
