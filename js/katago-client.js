/* 鲸弈 · KataGo 官方分析引擎（可选后端）浏览器适配层
 * 通过本地服务器的 /api/katago/analyze 调用 KataGo Analysis Engine（JSON Lines 协议）。
 * 输出的候选结构与本地轻量引擎保持一致，界面可无缝切换与对比。
 */
(function () {
  'use strict';
  const A = window.JY, G = A.G, E = A.E, state = A.state;
  const BLACK = A.BLACK, WHITE = A.WHITE;

  /** 把当前局面整理成 KataGo 请求：从开局到当前回看的完整着法（GTP 坐标风格，如 "Q16" / "pass"） */
  function buildMovesPayload(snap, color) {
    const size = state.size;
    const upto = Math.min(state.cursor, state.moves.length);
    const moves = [];
    for (let i = 0; i < upto; i++) {
      const m = state.moves[i];
      moves.push([m.color === BLACK ? 'B' : 'W', m.pass ? 'pass' : G.pointToCoord(size, m.x, m.y)]);
    }
    // 研究视角（非当前行棋方）：追加一手停一手来切换行棋方（界面默认对研究视角使用本地引擎，这里保留通用能力）
    if (color !== snap.toPlay) moves.push([snap.toPlay === BLACK ? 'B' : 'W', 'pass']);
    const initialStones = [];
    for (const p of (state.setup.black || [])) initialStones.push(['B', G.pointToCoord(size, p.x, p.y)]);
    for (const p of (state.setup.white || [])) initialStones.push(['W', G.pointToCoord(size, p.x, p.y)]);
    return { moves: moves, initialStones: initialStones };
  }

  /** 用本地启发式给 KataGo 候选补充中文标签、提子数与开局库信息（仅轻量一次，不参与胜率） */
  function localTagMap(snap, color) {
    const map = {};
    try {
      const size = state.size, board = snap.board;
      let stones = 0;
      for (let i = 0; i < board.length; i++) if (board[i] !== G.EMPTY) stones++;
      const infl = E.computeInfluence(board, size);
      const book = color === snap.toPlay ? E.lookupOpeningBook(board, size, snap.toPlay) : null;
      const cands = E.generateCandidates(board, size, color, snap.koPoint, infl, stones, book);
      for (let i = 0; i < cands.length; i++) map[cands[i].idx] = cands[i];
    } catch (e) { /* 标签只是锦上添花，失败不影响主流程 */ }
    return map;
  }

  /** 将 KataGo 原始响应规范化成界面通用的候选结果（黑方胜率/领先均为黑方视角） */
  function normalizeKataGoResult(data, snap, color) {
    const raw = data.result || {};
    const root = raw.rootInfo || {};
    const infos = Array.isArray(raw.moveInfos) ? raw.moveInfos : [];
    const size = state.size;
    const tagMap = localTagMap(snap, color);
    const rootWin = A.clamp(typeof root.winrate === 'number' ? root.winrate : 0.5, 0, 1);
    const rootLead = typeof root.scoreLead === 'number' ? root.scoreLead : 0;

    const mapped = [];
    for (let i = 0; i < infos.length; i++) {
      const m = infos[i];
      const moveStr = String(m.move === undefined || m.move === null ? '' : m.move).trim();
      const pass = moveStr.toLowerCase() === 'pass';
      let idx = -1, x = -1, y = -1, coord = '停一手';
      if (!pass) {
        idx = G.coordToIdx(size, moveStr);
        if (idx < 0) continue; // 忽略无法识别的坐标（如 resign 等）
        x = idx % size; y = (idx / size) | 0; coord = G.idxToCoord(size, idx);
      }
      if (idx >= 0 && snap.board[idx] !== G.EMPTY) continue; // 防御：忽略已占用点
      const bw = A.clamp(typeof m.winrate === 'number' ? m.winrate : rootWin, 0, 1);
      const sideWr = color === BLACK ? bw : 1 - bw;
      const t = idx >= 0 ? tagMap[idx] : null;
      const bookPct = t ? (t.bookPct || 0) : 0;
      mapped.push({
        idx: idx, pass: pass, x: x, y: y, coord: coord, color: color,
        captured: t ? (t.captures || 0) : 0,
        blackWinrate: bw,
        winrateForSide: sideWr,
        scoreLoss: 0,
        blackLead: typeof m.scoreLead === 'number' ? m.scoreLead : rootLead,
        sims: Number(m.visits) || 0,
        tag: pass ? '停一手' : (t && t.tag ? t.tag : 'KataGo 候选'),
        heuristic: 100, // 固定占位，避免被当作本地启发式分数使用
        bookPct: bookPct,
        bookCount: t ? (t.bookCount || 0) : 0,
        bookRank: t ? (t.bookRank || 0) : 0,
        line: []
      });
    }
    mapped.sort(function (a, b) {
      if (color === BLACK) return b.winrateForSide - a.winrateForSide || a.idx - b.idx;
      return b.winrateForSide - a.winrateForSide || a.idx - b.idx;
    });

    if (!mapped.length) {
      // 极端情况：KataGo 只给出停一手
      const sideWr = color === BLACK ? rootWin : 1 - rootWin;
      mapped.push({
        idx: -1, pass: true, x: -1, y: -1, coord: '停一手', color: color, captured: 0,
        blackWinrate: rootWin, winrateForSide: sideWr, scoreLoss: 0, blackLead: rootLead,
        sims: Number(root.visits) || 0, tag: '停一手', heuristic: 100,
        bookPct: 0, bookCount: 0, bookRank: 0, line: []
      });
    }
    const bestSide = mapped[0].winrateForSide;
    for (const m of mapped) m.scoreLoss = Math.max(0, bestSide - m.winrateForSide);

    return {
      backend: 'katago', engine: 'KataGo', model: data.model ? String(data.model).replace(/\.(bin\.gz|bin|txt\.gz)$/i, '') : '',
      color: color, size: size,
      simulations: Number(root.visits) || mapped.reduce(function (s, m) { return s + m.sims; }, 0),
      timeMs: Number(data.elapsedMs) || 0,
      aborted: false, passOnly: false,
      blackWinrate: rootWin, blackLead: rootLead,
      moves: mapped.slice(0, 8),
      bookHit: mapped[0].bookPct > 0
    };
  }

  /**
   * 请求 KataGo 分析当前局面。返回 Promise<规范化结果>。
   * opts.visits 可覆盖访问次数（默认取设置中的 katagoVisits）。
   */
  A.katagoAnalyzePosition = function (snap, color, opts) {
    opts = opts || {};
    const visits = Math.max(1, Math.min(1000, Math.round(Number(opts.visits) || A.katagoVisits())));
    const payload = Object.assign({
      size: state.size, komi: state.komi, maxVisits: visits
    }, buildMovesPayload(snap, color));

    state.katagoPendingCount = (state.katagoPendingCount || 0) + 1;
    if (typeof A.renderEnginePill === 'function') A.renderEnginePill();

    const finish = function () {
      state.katagoPendingCount = Math.max(0, (state.katagoPendingCount || 0) - 1);
      if (typeof A.renderEnginePill === 'function') A.renderEnginePill();
    };

    return fetch('/api/katago/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.text().then(function (text) {
        let data = null;
        try { data = JSON.parse(text); } catch (e) { /* ignore */ }
        if (!res.ok) {
          const msg = data && data.error && data.error.message ? data.error.message : ('KataGo 请求失败（HTTP ' + res.status + '）');
          throw new Error(msg);
        }
        if (!data || !data.ok || !data.result) throw new Error('KataGo 返回了无效结果，请检查后端日志。');
        const normalized = normalizeKataGoResult(data, snap, color);
        finish();
        return normalized;
      });
    }).catch(function (err) {
      finish();
      if (err instanceof TypeError) throw new Error('无法连接本地 KataGo 接口：请确认使用 node server.js 启动且 KataGo 后台正在运行。');
      throw err;
    });
  };

  /**
   * 把 KataGo 在「当前正在查看的局面」给出的胜率写入 eval 槽位，并触发刷新。
   * 如果用户已经切到别的局面，则只更新缓存结果，等回到该局面时再由候选缓存覆盖。
   */
  A.applyKatagoEvalIfCurrent = function (snap, result) {
    try {
      const cur = A.currentSnap();
      if (!cur || cur.key !== snap.key) return;
      if (state.snapshots[state.cursor] && state.snapshots[state.cursor].key !== snap.key) return;
      if (A.getTerminalInfo()) return;
      const best = result.moves && result.moves[0] ? result.moves[0] : null;
      state.evals[state.cursor] = {
        blackWinrate: A.clamp(result.blackWinrate, 0, 1), blackLead: result.blackLead,
        bestIdx: best ? best.idx : null, bestCoord: best ? best.coord : '',
        precise: true, terminal: false, key: snap.key, source: 'katago'
      };
      if (typeof A.onEvalUpdated === 'function') A.onEvalUpdated(state.cursor);
    } catch (e) { /* ignore */ }
  };
})();
