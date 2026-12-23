/* 鲸弈 · 围棋局势分析 —— 核心模块：状态、引擎线程、持久化、API 与通用工具 */
(function () {
  'use strict';

  const G = window.GoRules;
  const E = window.GoEngine;
  const BLACK = G.BLACK, WHITE = G.WHITE, EMPTY = G.EMPTY;

  const JY = window.JY = window.JY || {};

  JY.BLACK = BLACK;
  JY.WHITE = WHITE;
  JY.G = G;
  JY.E = E;
  JY.STORAGE = { settings: 'jingyi-go.settings.v1', library: 'jingyi-go.library.v1', draft: 'jingyi-go.draft.v1' };
  JY.LEVEL_NAMES = { fast: '快速', standard: '标准', deep: '深度' };
  JY.LEVEL_STRENGTH = { fast: 0, standard: 1, deep: 2 };
  JY.QUALITY = {
    best: { label: '最佳' }, good: { label: '好棋' }, ok: { label: '平稳' },
    inaccuracy: { label: '失误' }, blunder: { label: '漏着' }
  };
  JY.LETTERS = ['A', 'B', 'C'];
  JY.SAMPLE_SGF = '(;FF[4]GM[1]CA[UTF-8]SZ[19]KM[7.5]PB[示例·黑]PW[示例·白]RE[*]GN[星位布局示例]EV[鲸弈示例棋谱]\n' +
    ';B[pd];W[dp];B[pp];W[dd];B[fq];W[cn];B[jp];W[qf];B[nc];W[rd];B[qc];W[qi];B[cf];W[fc];B[dn];W[fp];B[co];W[en];B[dm];W[eq])';
  JY.COACH_SYSTEM_PROMPT = [
    '你叫「小鲸」，是围棋软件「鲸弈」里的鲸鱼娘棋力教练。你有鲸鱼的尾巴和蓝色头发，性格温柔、元气、爱用海洋比喻，但讲棋必须专业、具体、诚实。',
    '回答要求：',
    '1. 用简体中文回答。先用一句话给出结论，再分点说明；用 1. 2. 3. 编号或短段落，不要使用 Markdown 表格。',
    '2. 必须结合给出的具体坐标、行棋方与局面数据（如星位、小目、挂角、拆边、扳、断、打吃、做眼、气、劫、先手、厚势、实空、侵消、官子等概念）。不要编造未给出的变化或精确胜率；引用胜率时说明是“引擎估算”，并区分上下文写明的候选来源（KataGo 或本地轻量引擎）。',
    '3. 若上下文标注候选来源为本地轻量引擎，它不是 KataGo 级别，若局面复杂或数据不足，要坦率说明“这是粗略判断”；若标注为 KataGo，请以 KataGo 的候选与胜率为主要依据。',
    '4. 回答控制在 350 字以内（用户明确要求详细时可适当放宽）。',
    '5. 如果用户问与围棋无关的问题，用一句可爱的话轻轻带回围棋。'
  ].join('\n');

  /* ---------- 工具 ---------- */
  JY.$ = function (id) { return document.getElementById(id); };
  JY.clamp = function (v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; };
  JY.escapeHtml = function (s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  JY.sideName = function (color) { return color === BLACK ? '黑方' : '白方'; };
  JY.colorClassName = function (color) { return color === BLACK ? 'black' : 'white'; };
  JY.today = function () {
    const d = new Date();
    const p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };
  JY.round4 = function (v) { return Math.round(v * 10000) / 10000; };
  JY.round2 = function (v) { return Math.round(v * 100) / 100; };
  JY.emptyQuality = function () { return { best: 0, good: 0, ok: 0, inaccuracy: 0, blunder: 0 }; };

  JY.renderMarkdown = function (text) {
    const escaped = JY.escapeHtml(String(text || '').trim());
    const lines = escaped.split(/\r?\n/);
    let html = '', para = [], listType = null, listItems = [];
    function flushPara() { if (para.length) { html += '<p>' + para.join('<br>') + '</p>'; para = []; } }
    function flushList() {
      if (listType && listItems.length) html += '<' + listType + '>' + listItems.map(function (it) { return '<li>' + it + '</li>'; }).join('') + '</' + listType + '>';
      listType = null; listItems = [];
    }
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { flushPara(); flushList(); continue; }
      const ol = /^(\d+)[\.、\)）]\s*(.+)$/.exec(line);
      const ul = /^[-*•]\s+(.+)$/.exec(line);
      if (ol || ul) {
        flushPara();
        const type = ol ? 'ol' : 'ul';
        if (listType && listType !== type) flushList();
        listType = type;
        listItems.push((ol ? ol[2] : ul[1]).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'));
        continue;
      }
      if (listType) flushList();
      para.push(line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'));
    }
    flushPara(); flushList();
    return html || '<p></p>';
  };

  JY.toast = function (msg) {
    const box = JY.$('toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    box.appendChild(el);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, 2700);
  };

  /** 形势描述：正数黑方领先，负数白方领先（含贴目与先手补偿的估算） */
  JY.formatLead = function (lead, evalEntry) {
    if (lead === null || lead === undefined || !isFinite(lead)) return '';
    const abs = Math.abs(lead);
    if (evalEntry && evalEntry.terminal && abs < 0.05) return '和棋';
    if (abs < 0.55) return '形势接近';
    const who = lead > 0 ? '黑' : '白';
    return evalEntry && evalEntry.terminal ? who + '胜 ' + abs.toFixed(1) + ' 目' : who + '领先约 ' + abs.toFixed(1) + ' 目';
  };

  /* ---------- 应用状态 ---------- */
  JY.state = {
    size: 19,
    komi: 7.5,
    setup: { black: [], white: [] },
    moves: [],
    snapshots: [],
    cursor: 0,
    evals: [],
    qualityCache: { list: [], summary: { 1: JY.emptyQuality(), 2: JY.emptyQuality() } },
    showTerritory: false,
    showNumbers: false,
    hoverSquare: -1,
    hoverCandIdx: null,
    pinnedCandIdx: null,
    mode: 'pvp',
    level: 'standard',
    activeSide: BLACK,
    suggestions: new Map(),
    meta: { title: '未命名对局', black: '黑方', white: '白方', date: '', event: '' },
    endOverride: null,
    overlayDismissed: false,
    suppressAiUntilMove: false,
    aiThinking: false,
    aiToken: 0,
    animatePly: -1,
    coachMode: 'local',
    coachMood: 'normal',
    apiLoading: false,
    apiHistory: [],
    chatLog: [],
    reviewId: null,
    reviewSeq: 0,
    review: { id: null, total: 0, done: 0, active: false },
    health: {
      proxy: false, hasKey: false, model: 'deepseek-chat',
      katago: { available: false, installed: false, model: '', backend: '', defaultVisits: 24, ready: false, installHint: '' }
    },
    katagoPendingCount: 0,
    settings: {
      apiKey: '', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com', useProxy: true, sound: true,
      backend: 'local', katagoVisits: 24
    },
    activeModal: null,
    confirmCallback: null,
    draftTimer: null,
    prefetchTimer: null
  };
  const state = JY.state;

  /* ---------- 引擎线程 ---------- */
  let worker = null;
  let usingFakeWorker = false;
  let engineSeq = 0;
  const pendingEngine = new Map();
  JY.pendingEngine = pendingEngine;
  JY.isFakeWorker = function () { return usingFakeWorker; };

  function makeFakeWorker() {
    const fw = { onmessage: null };
    let high = [], normal = [], pumping = false;
    function toBoard(input) {
      if (input instanceof Int8Array) return input;
      if (Array.isArray(input)) return Int8Array.from(input);
      return new Int8Array(input || []);
    }
    function runJob(job) {
      const board = toBoard(job.board);
      if (job.type === 'suggest') {
        const result = E.analyzePosition({
          size: job.size, board: board, color: job.color, toPlay: job.toPlay,
          koPoint: job.koPoint === undefined ? -1 : job.koPoint, komi: job.komi
        }, job.opts || {});
        return { type: 'suggestResult', id: job.id, key: job.key || '', result: result };
      }
      const ev = E.evaluatePosition({
        size: job.size, board: board, color: job.toPlay, toPlay: job.toPlay,
        koPoint: job.koPoint === undefined ? -1 : job.koPoint, komi: job.komi
      }, job.opts || {});
      return { type: 'reviewItem', reviewId: job.reviewId, idx: job.idx, key: job.key || '', result: ev };
    }
    fw.postMessage = function (msg) {
      if (msg.type === 'suggest') high.push(msg);
      else if (msg.type === 'review') for (const j of msg.jobs || []) normal.push(Object.assign({ reviewId: msg.reviewId, opts: msg.opts || null }, j));
      else if (msg.type === 'cancelSuggest') { const ids = new Set(msg.ids || []); high = high.filter(function (j) { return !ids.has(j.id); }); }
      else if (msg.type === 'cancelReview') normal = normal.filter(function (j) { return j.reviewId !== msg.reviewId; });
      else if (msg.type === 'clear') { high = []; normal = []; }
      else if (msg.type === 'ping') { if (fw.onmessage) fw.onmessage({ data: { type: 'pong', id: msg.id } }); }
      if (!pumping) { pumping = true; setTimeout(step, 0); }
    };
    fw.terminate = function () { high = []; normal = []; };
    function step() {
      const job = high.shift() || normal.shift();
      if (!job) { pumping = false; return; }
      let out;
      try { out = runJob(job); }
      catch (err) {
        const message = String(err && err.message || err);
        out = job.type === 'suggest'
          ? { type: 'suggestError', id: job.id, key: job.key || '', message: message }
          : { type: 'reviewItem', reviewId: job.reviewId, idx: job.idx, key: job.key || '', error: message };
      }
      if (out && fw.onmessage) fw.onmessage({ data: out });
      setTimeout(step, 0);
    }
    return fw;
  }

  JY.initWorker = function () {
    if (location.protocol === 'file:') {
      worker = makeFakeWorker(); usingFakeWorker = true;
    } else {
      try {
        worker = new Worker('js/worker.js');
        worker.onmessage = function (ev) { handleEngineMessage(ev.data || {}); };
        worker.onerror = function () { switchToFakeWorker(); };
      } catch (err) {
        worker = makeFakeWorker(); usingFakeWorker = true;
      }
    }
    worker.onmessage = function (ev) { handleEngineMessage(ev.data || {}); };
  };

  function switchToFakeWorker() {
    if (usingFakeWorker) return;
    usingFakeWorker = true;
    try { worker.terminate(); } catch (e) { /* ignore */ }
    worker = makeFakeWorker();
    worker.onmessage = function (ev) { handleEngineMessage(ev.data || {}); };
    for (const rec of pendingEngine.values()) {
      try { worker.postMessage(rec.msg); } catch (e) { /* ignore */ }
    }
    state.reviewId = null;
    if (typeof JY.scheduleReview === 'function') JY.scheduleReview();
    if (typeof JY.renderEnginePill === 'function') JY.renderEnginePill();
    JY.toast('已切换到兼容模式：本地引擎继续运行');
  }

  JY.requestEngine = function (msg, kind, key, onResult) {
    const id = ++engineSeq;
    const payload = Object.assign({ type: 'suggest', id: id, key: key || '' }, msg);
    pendingEngine.set(id, { kind: kind, key: key || '', msg: payload, onResult: onResult });
    worker.postMessage(payload);
    if (typeof JY.renderEnginePill === 'function') JY.renderEnginePill();
    return id;
  };

  JY.cancelEngineRequests = function (kind) {
    const ids = [];
    for (const [id, rec] of pendingEngine) {
      if (rec.kind === kind) {
        ids.push(id);
        pendingEngine.delete(id);
        if (rec.key) {
          const entry = state.suggestions.get(rec.key);
          if (entry && entry.status === 'loading') state.suggestions.delete(rec.key);
        }
      }
    }
    if (ids.length) {
      try { worker.postMessage({ type: 'cancelSuggest', ids: ids }); } catch (e) { /* ignore */ }
    }
    if (typeof JY.renderEnginePill === 'function') JY.renderEnginePill();
  };

  function handleEngineMessage(msg) {
    if (msg.type === 'suggestResult' || msg.type === 'suggestError') {
      const rec = pendingEngine.get(msg.id);
      if (!rec) return;
      pendingEngine.delete(msg.id);
      const key = rec.key || msg.key || '';
      if (msg.type === 'suggestResult') {
        const entry = state.suggestions.get(key);
        if (entry) { entry.status = 'ready'; entry.result = msg.result; entry.time = Date.now(); pruneSuggestions(); }
        if (typeof JY.onSuggestUpdated === 'function') JY.onSuggestUpdated(key);
        if (typeof rec.onResult === 'function') rec.onResult(msg.result, null);
      } else {
        const entry = state.suggestions.get(key);
        if (entry) { entry.status = 'error'; entry.error = msg.message || '引擎计算失败'; }
        if (typeof JY.onSuggestUpdated === 'function') JY.onSuggestUpdated(key);
        if (typeof rec.onResult === 'function') rec.onResult(null, new Error(msg.message || '引擎计算失败'));
      }
      if (typeof JY.renderEnginePill === 'function') JY.renderEnginePill();
    } else if (msg.type === 'reviewItem') {
      if (typeof JY.handleReviewItem === 'function') JY.handleReviewItem(msg);
    }
  }

  JY.enginePost = function (msg) {
    try { worker.postMessage(msg); } catch (e) { /* ignore */ }
  };

  JY.clearReviewQueue = function () {
    if (state.reviewId) {
      try { worker.postMessage({ type: 'cancelReview', reviewId: state.reviewId }); } catch (e) { /* ignore */ }
    }
    state.reviewId = null;
  };

  /* ---------- 对局状态辅助 ---------- */
  JY.currentSnap = function () {
    if (!state.snapshots.length) {
      state.snapshots = [G.replayGame({ size: state.size, komi: state.komi, setup: state.setup, moves: [] }).snapshots[0]];
    }
    return state.snapshots[Math.min(state.cursor, state.snapshots.length - 1)];
  };

  JY.aiSide = function () {
    if (state.mode === 'ai-black') return WHITE; // 我执黑，电脑执白
    if (state.mode === 'ai-white') return BLACK;
    return 0;
  };
  JY.humanSide = function () {
    if (state.mode === 'ai-black') return BLACK;
    if (state.mode === 'ai-white') return WHITE;
    return 0;
  };

  /** 当前显示的局面是否已经结束（只有最新一手处才算结束；回看历史时不算） */
  JY.getTerminalInfo = function () {
    if (state.cursor !== state.moves.length) return null;
    const snap = JY.currentSnap();
    if (snap.ended) {
      const sc = G.areaScore(snap.board, state.size, state.komi);
      const winner = sc.lead > 0 ? BLACK : sc.lead < 0 ? WHITE : 0;
      const result = G.scoreResult(sc.lead);
      return { reason: 'score', winner: winner, lead: sc.lead, score: sc, result: result, label: G.resultLabel(result) };
    }
    if (state.endOverride) {
      const o = state.endOverride;
      return { reason: o.reason, winner: o.winner, lead: null, score: null, result: o.result, label: G.resultLabel(o.result) };
    }
    return null;
  };
  JY.currentResultCode = function () {
    const t = JY.getTerminalInfo();
    return t ? t.result : '*';
  };

  JY.canPlayForSide = function (side, snap) {
    if (JY.getTerminalInfo()) return false;
    if (side !== snap.toPlay) return false;
    if (state.aiThinking && state.cursor === state.moves.length && snap.toPlay === JY.aiSide()) return false;
    if (state.mode !== 'pvp' && side === JY.aiSide()) return false;
    return true;
  };

  /** 当前实际生效的引擎后端：仅当设置为 KataGo、本地代理可用且 KataGo 已安装时启用 */
  JY.effectiveBackend = function () {
    return (state.settings.backend === 'katago' && state.health && state.health.proxy &&
      state.health.katago && state.health.katago.available) ? 'katago' : 'local';
  };
  /** 某一方在此局面下使用的引擎：KataGo 仅用于当前行棋方；研究视角（假设先行）使用本地轻量引擎 */
  JY.backendForSide = function (snap, side) {
    return (JY.effectiveBackend() === 'katago' && side === snap.toPlay) ? 'katago' : 'local';
  };
  JY.analysisKey = function (snap, color) {
    const b = JY.backendForSide(snap, color) === 'katago' ? 'k' : 'l';
    return 's' + state.size + 'k' + state.komi + '|' + snap.key + '|c' + color + '|' + b;
  };
  /** 普通分析的 KataGo 访问次数（可在设置中调整） */
  JY.katagoVisits = function () {
    return Math.max(4, Math.min(500, Math.round(Number(state.settings.katagoVisits) || 24)));
  };
  /** 电脑应手时按棋力调整的访问次数 */
  JY.katagoVisitsForAI = function (level) {
    const base = JY.katagoVisits();
    const factor = level === 'fast' ? 0.5 : level === 'deep' ? 2 : 1;
    return Math.max(4, Math.min(1000, Math.round(base * factor)));
  };

  /** 查询当前局面的 101 布局研究开局库，返回该候选的 {pct,count,rank} 或 null */
  JY.bookInfoFor = function (snap, side, idx) {
    try {
      // 开局库统计只针对「当前行棋方」的下一手；研究视角（假设先行）不适用
      if (side !== snap.toPlay) return null;
      const book = JY.E.lookupOpeningBook(snap.board, state.size, snap.toPlay);
      return book && book.map[idx] ? { pct: book.map[idx].pct, count: book.map[idx].count, rank: book.map[idx].rank } : null;
    } catch (e) { return null; }
  };
  JY.desiredKey = function () {
    return JY.analysisKey(JY.currentSnap(), state.activeSide);
  };
  function pruneSuggestions() {
    if (state.suggestions.size <= 90) return;
    const keepKey = JY.desiredKey();
    for (const key of Array.from(state.suggestions.keys())) {
      if (state.suggestions.size <= 70) break;
      if (key === keepKey) continue;
      const entry = state.suggestions.get(key);
      if (entry && entry.status === 'loading') continue;
      state.suggestions.delete(key);
    }
  }
  JY.pruneSuggestions = pruneSuggestions;

  JY.makeQuickEval = function (snap) {
    if (snap.ended) {
      const sc = G.areaScore(snap.board, snap.size, state.komi);
      return {
        blackWinrate: sc.lead > 0 ? 1 : sc.lead < 0 ? 0 : 0.5, blackLead: sc.lead,
        bestIdx: null, bestCoord: '', precise: true, terminal: true, key: snap.key, source: 'terminal'
      };
    }
    const q = E.quickEstimate({ size: snap.size, board: snap.board, toPlay: snap.toPlay, komi: state.komi });
    return {
      blackWinrate: JY.clamp(q.blackWinrate, 0, 1), blackLead: q.blackLead,
      bestIdx: null, bestCoord: '', precise: false, terminal: false, key: snap.key, source: 'quick'
    };
  };

  JY.syncEvals = function () {
    const n = state.moves.length;
    if (state.evals.length > n + 1) state.evals.length = n + 1;
    for (let i = 0; i <= n; i++) {
      const s = state.snapshots[i];
      const e = state.evals[i];
      if (!e || e.key !== s.key) state.evals[i] = JY.makeQuickEval(s);
      else if (s.ended && !e.terminal) state.evals[i] = JY.makeQuickEval(s);
    }
  };

  /** 回放棋谱：重算快照并校验合法性 */
  JY.replayToState = function (rawMoves) {
    const rep = G.replayGame({
      size: state.size, komi: state.komi, setup: state.setup,
      moves: rawMoves.map(function (m) { return { color: m.color, x: m.x, y: m.y, pass: !!m.pass, idx: m.idx }; })
    });
    if (rep.errors.length) throw new Error(rep.errors[0]);
    state.snapshots = rep.snapshots;
    state.moves = rep.moves;
    return rep;
  };

  JY.computeQualities = function () {
    const n = state.moves.length;
    const list = new Array(n + 1).fill(null);
    for (let i = 1; i <= n; i++) {
      const before = state.evals[i - 1];
      const after = state.evals[i];
      const mv = state.moves[i - 1];
      if (!before || !after) continue;
      const color = mv.color;
      const beforeSide = color === BLACK ? before.blackWinrate : 1 - before.blackWinrate;
      const afterSide = color === BLACK ? after.blackWinrate : 1 - after.blackWinrate;
      const loss = Math.max(0, beforeSide - afterSide);
      const bestMatch = !!before.precise && before.bestIdx !== null && before.bestIdx !== undefined &&
        ((mv.pass && before.bestIdx === -1) || (!mv.pass && before.bestIdx === mv.idx));
      let key;
      if (bestMatch) key = 'best';
      else if (loss <= 0.03) key = 'good';
      else if (loss <= 0.10) key = 'ok';
      else if (loss <= 0.20) key = 'inaccuracy';
      else key = 'blunder';
      list[i] = {
        key: key, label: JY.QUALITY[key].label, loss: loss, color: color,
        approx: !(before.precise && after.precise),
        bestIdx: before.bestIdx, bestCoord: before.bestCoord || ''
      };
    }
    return list;
  };

  JY.refreshQualityCache = function () {
    const list = JY.computeQualities();
    const summary = { 1: JY.emptyQuality(), 2: JY.emptyQuality() };
    for (let i = 1; i < list.length; i++) {
      const q = list[i];
      if (q) summary[q.color][q.key]++;
    }
    state.qualityCache = { list: list, summary: summary };
  };

  /** 找出某方只剩一口气的棋块（用于教练提醒） */
  JY.findAtariGroups = function (board, size, color) {
    const n = size * size;
    const seen = new Uint8Array(n);
    let count = 0, totalStones = 0;
    for (let i = 0; i < n; i++) {
      if (board[i] !== color || seen[i]) continue;
      const g = G.getGroup(board, size, i);
      for (let k = 0; k < g.stones.length; k++) seen[g.stones[k]] = 1;
      if (g.liberties.length === 1) { count++; totalStones += g.stones.length; }
    }
    return { count: count, stones: totalStones };
  };

  /* ---------- 设置 / 棋谱库 / 草稿 ---------- */
  JY.loadSettings = function () {
    try {
      const raw = localStorage.getItem(JY.STORAGE.settings);
      if (raw) {
        const s = JSON.parse(raw);
        state.settings = {
          apiKey: typeof s.apiKey === 'string' ? s.apiKey : '',
          model: typeof s.model === 'string' && s.model.trim() ? s.model : 'deepseek-chat',
          baseUrl: typeof s.baseUrl === 'string' && s.baseUrl.trim() ? s.baseUrl : 'https://api.deepseek.com',
          useProxy: s.useProxy !== false,
          sound: s.sound !== false,
          backend: s.backend === 'katago' ? 'katago' : 'local',
          katagoVisits: Math.max(4, Math.min(500, Math.round(Number(s.katagoVisits) || 24)))
        };
      }
    } catch (e) { /* ignore */ }
  };
  JY.persistSettings = function () {
    try { localStorage.setItem(JY.STORAGE.settings, JSON.stringify(state.settings)); } catch (e) { /* ignore */ }
  };
  JY.loadLibrary = function () {
    try {
      const raw = localStorage.getItem(JY.STORAGE.library);
      const arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) return [];
      return arr.filter(function (x) { return x && x.record && x.record.moves && Array.isArray(x.record.moves); });
    } catch (e) { return []; }
  };
  JY.saveLibrary = function (list) {
    try { localStorage.setItem(JY.STORAGE.library, JSON.stringify(list.slice(0, 40))); } catch (e) { JY.toast('浏览器存储空间不足，棋谱库未能保存'); }
  };

  JY.defaultMeta = function () {
    return { title: '未命名对局', black: '黑方', white: '白方', date: '', event: '' };
  };

  JY.saveDraft = function () {
    clearTimeout(state.draftTimer);
    state.draftTimer = setTimeout(function () {
      try {
        const d = {
          v: 1, size: state.size, komi: state.komi, setup: state.setup,
          moves: state.moves.map(function (m) { return { color: m.color, x: m.pass ? -1 : m.x, y: m.pass ? -1 : m.y, pass: !!m.pass }; }),
          meta: state.meta, mode: state.mode, level: state.level,
          showTerritory: state.showTerritory, showNumbers: state.showNumbers,
          endOverride: state.endOverride && state.endOverride.reason !== 'score' ? state.endOverride : null
        };
        localStorage.setItem(JY.STORAGE.draft, JSON.stringify(d));
      } catch (e) { /* ignore */ }
    }, 180);
  };

  /** 尝试从草稿恢复；成功返回 true */
  JY.loadDraftIntoState = function () {
    try {
      const raw = localStorage.getItem(JY.STORAGE.draft);
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (!d || G.VALID_SIZES.indexOf(d.size) < 0) return false;
      const komi = isFinite(Number(d.komi)) ? Number(d.komi) : 7.5;
      const setup = d.setup || { black: [], white: [] };
      const rawMoves = Array.isArray(d.moves) ? d.moves : [];
      const rep = G.replayGame({ size: d.size, komi: komi, setup: setup, moves: rawMoves });
      if (rep.errors.length) return false;
      state.size = d.size; state.komi = komi; state.setup = { black: setup.black || [], white: setup.white || [] };
      state.moves = rep.moves.map(function (m) { return { color: m.color, x: m.x, y: m.y, pass: !!m.pass, idx: m.idx, coord: m.coord, sgf: m.sgf }; });
      state.snapshots = rep.snapshots;
      state.cursor = rawMoves.length;
      state.evals = [];
      state.mode = (d.mode === 'ai-black' || d.mode === 'ai-white' || d.mode === 'pvp') ? d.mode : 'pvp';
      state.level = (d.level === 'fast' || d.level === 'standard' || d.level === 'deep') ? d.level : 'standard';
      state.showTerritory = !!d.showTerritory;
      state.showNumbers = !!d.showNumbers;
      state.meta = Object.assign(JY.defaultMeta(), d.meta || {});
      state.endOverride = d.endOverride && d.endOverride.result ? { winner: d.endOverride.winner, result: d.endOverride.result, reason: d.endOverride.reason === 'record' ? 'record' : 'resign' } : null;
      state.activeSide = JY.currentSnap().toPlay;
      JY.syncEvals();
      return true;
    } catch (e) { return false; }
  };

  /* ---------- 音效 ---------- */
  let audioCtx = null;
  JY.playSound = function (kind) {
    if (!state.settings.sound) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t = audioCtx.currentTime;
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'triangle';
      const base = kind === 'white' ? 660 : kind === 'capture' ? 380 : kind === 'pass' ? 300 : 480;
      o.frequency.setValueAtTime(base, t);
      o.frequency.exponentialRampToValueAtTime(base * 0.42, t + 0.075);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(kind === 'pass' ? 0.055 : 0.13, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.115);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t); o.stop(t + 0.125);
    } catch (e) { /* ignore */ }
  };

  /* ---------- AI 教练 API ---------- */
  JY.normalizeBaseUrl = function (base) {
    let b = String(base || '').trim();
    if (!b) b = 'https://api.deepseek.com';
    return b.replace(/\/+$/, '');
  };

  /** 计算当前 API 连接状态（供设置面板、徽标与请求共用） */
  JY.getApiStatusFor = function (settings) {
    const s = settings || state.settings;
    const proxyAvailable = !!(state.health && state.health.proxy && /^https?:/.test(location.protocol));
    const userKey = String(s.apiKey || '').trim();
    if (s.useProxy && proxyAvailable) {
      const hasKey = !!(state.health.hasKey || userKey);
      return {
        ready: hasKey, mode: 'proxy', userKey: userKey,
        detail: hasKey
          ? (state.health.hasKey ? '本地代理可用，使用服务端环境变量中的 Key' : '本地代理可用，使用页面填写的 Key')
          : '本地代理可用，但尚未配置 API Key（可填在下方或服务端环境变量）'
      };
    }
    if (userKey) {
      return { ready: true, mode: 'direct', userKey: userKey, detail: '浏览器直连模式，使用页面填写的 Key（仅保存在本机；部分网络可能受跨域限制）' };
    }
    if (proxyAvailable && !s.useProxy) {
      return { ready: false, mode: 'none', userKey: '', detail: '已关闭本地代理；如需直连请在下方填写 API Key' };
    }
    return { ready: false, mode: 'none', userKey: '', detail: '尚未配置 API Key（直接打开页面时建议填写 Key，或运行 node server.js 使用本地代理）' };
  };

  JY.callAI = async function (messages, opts) {
    opts = opts || {};
    const settings = opts.settings || state.settings;
    const status = JY.getApiStatusFor(settings);
    const maxTokens = opts.maxTokens || 700;
    const temperature = opts.temperature === undefined ? 0.7 : opts.temperature;
    const model = String(settings.model || 'deepseek-chat').trim() || 'deepseek-chat';
    if (!status.ready) throw new Error('尚未配置 API Key：请在「AI 教练设置」中填写 DeepSeek API Key，或通过 node server.js 启动并配置 DEEPSEEK_API_KEY 环境变量。');

    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 70000);
    let url, headers, body;
    if (status.mode === 'proxy') {
      url = '/api/advice';
      headers = { 'Content-Type': 'application/json' };
      if (status.userKey) headers['x-api-key'] = status.userKey;
      body = { messages: messages, model: model, temperature: temperature, max_tokens: maxTokens };
    } else {
      const base = JY.normalizeBaseUrl(settings.baseUrl);
      url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
      headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + status.userKey };
      body = { model: model, messages: messages, temperature: temperature, max_tokens: maxTokens, stream: false };
    }

    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: controller.signal });
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') throw new Error('请求超时（70 秒），请检查网络后再试。');
      if (status.mode === 'direct') throw new Error('网络请求失败。浏览器直连可能被跨域策略拦截，建议运行 node server.js 启动并使用本地代理；也请检查网络与接口地址。');
      throw new Error('无法连接本地代理：请确认已运行 node server.js，然后刷新页面重试。');
    }
    clearTimeout(timer);
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { /* not json */ }
    if (!res.ok) {
      const up = data && data.error && data.error.message ? String(data.error.message) : '';
      let msg;
      if (res.status === 401) msg = 'API Key 无效或未配置' + (up ? '（' + up + '）' : '');
      else if (res.status === 402) msg = '账户余额不足，请充值后再试';
      else if (res.status === 429) msg = '请求太频繁，请稍后再试';
      else if (res.status === 404) msg = status.mode === 'proxy' ? '模型名称或接口不正确（若使用本地代理，也请确认服务端为最新版 server.js 且已正确重启）' : '接口地址或模型名称不正确';
      else if (res.status === 400) msg = '请求参数有误' + (up ? '：' + up : '');
      else msg = '模型服务返回错误（' + res.status + '）' + (up ? '：' + up : '');
      throw new Error(msg);
    }
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error('模型返回了空内容，请稍后再试。');
    return content.trim();
  };

  function pointsOfColor(board, size, color) {
    const out = [];
    for (let i = 0; i < board.length; i++) if (board[i] === color) out.push(G.idxToCoord(size, i));
    return out.length ? out.join('、') : '无';
  }
  JY.pointsOfColor = pointsOfColor;

  /** 构造给 AI 教练的局面上下文 */
  JY.buildContextText = function () {
    const snap = JY.currentSnap();
    const n = state.moves.length;
    const term = JY.getTerminalInfo();
    const lines = [];
    let info = '【对局信息】' + state.size + ' 路棋盘，中国规则数子，黑贴白 ' + G.formatKomi(state.komi) + ' 目；共 ' + n + ' 手。';
    if (state.meta.title && state.meta.title !== '未命名对局') info += ' 对局标题《' + state.meta.title + '》。';
    if ((state.meta.black && state.meta.black !== '黑方') || (state.meta.white && state.meta.white !== '白方')) {
      info += ' 黑方棋手：' + (state.meta.black || '黑方') + '；白方棋手：' + (state.meta.white || '白方') + '。';
    }
    lines.push(info);
    if (term) {
      lines.push('【对局结果】' + term.label + '（' + term.result + '）' + (term.score ? '；黑 ' + term.score.black + ' 目，白 ' + term.score.white + ' 目（含贴目）' : ''));
    }
    lines.push('【当前局面】正在看第 ' + state.cursor + ' 手之后的局面，轮到' + JY.sideName(snap.toPlay) + '行棋。黑子位置：' + pointsOfColor(snap.board, state.size, BLACK) + '。白子位置：' + pointsOfColor(snap.board, state.size, WHITE) + '。');
    const start = Math.max(0, n - 40);
    const seq = [];
    for (let i = start; i < n; i++) {
      const m = state.moves[i];
      seq.push((i + 1) + '.' + (m.color === BLACK ? '黑' : '白') + (m.pass ? '停一手' : m.coord));
    }
    lines.push('【最近棋谱】' + (start > 0 ? '（前 ' + start + ' 手略）' : '') + (seq.length ? seq.join(' ') : '尚未落子'));

    lines.push('【引擎候选点】（胜率为估算值，从对应方视角；A/B/C 为推荐顺序；每条注明候选来源）');
    for (const c of [BLACK, WHITE]) {
      const key = JY.analysisKey(snap, c);
      const entry = state.suggestions.get(key);
      if (entry && entry.status === 'ready' && entry.result && entry.result.moves && entry.result.moves.length) {
        const r = entry.result;
        const srcLabel = r.backend === 'katago' ? 'KataGo' : '本地轻量引擎';
        const ms = r.moves.slice(0, 3).map(function (m, i) {
          const bookTxt = m.bookPct > 0 ? '，101布局研究库出现频率 ' + (m.bookPct * 100).toFixed(1) + '%' : '';
          return JY.LETTERS[i] + '. ' + (m.pass ? '停一手' : m.coord) + '（' + (m.tag || '行棋') + '，' + JY.sideName(c) + '胜率 ' + (m.winrateForSide * 100).toFixed(1) + '%' + bookTxt + '）';
        }).join('；');
        lines.push('- ' + JY.sideName(c) + (c === snap.toPlay ? '（当前行棋方）' : '（假设先行，仅研究参考）') + '【' + srcLabel + '】：' + ms);
      } else {
        lines.push('- ' + JY.sideName(c) + '：候选点尚在计算');
      }
    }

    const ev = state.evals[state.cursor];
    if (ev) {
      const evSrc = ev.source === 'katago' ? 'KataGo 分析' : ev.source === 'stored' ? '已保存评估' : '本地轻量引擎估算';
      lines.push('【当前形势】黑方胜率约 ' + (ev.blackWinrate * 100).toFixed(1) + '%，' + JY.formatLead(ev.blackLead, ev) + '（' + evSrc + (ev.precise ? '' : '，尚在细化') + '）。');
    }
    if (state.qualityCache && n > 0) {
      const s = state.qualityCache.summary;
      lines.push('【着法质量统计】黑方：最佳 ' + s[1].best + '、好棋 ' + s[1].good + '、失误 ' + s[1].inaccuracy + '、漏着 ' + s[1].blunder + '；白方：最佳 ' + s[2].best + '、好棋 ' + s[2].good + '、失误 ' + s[2].inaccuracy + '、漏着 ' + s[2].blunder + '（“最佳”指与引擎候选首选一致，统计随复盘计算逐步校准）。');
    }
    const kms = [];
    if (state.qualityCache) {
      for (let i = 1; i <= n; i++) {
        const q = state.qualityCache.list[i];
        if (q && (q.key === 'blunder' || q.key === 'inaccuracy')) kms.push({ i: i, q: q, m: state.moves[i - 1], prev: state.evals[i - 1] });
      }
    }
    kms.sort(function (a, b) { return b.q.loss - a.q.loss; });
    if (kms.length) {
      const top = kms.slice(0, 5).map(function (k) {
        return '第' + k.i + '手 ' + JY.sideName(k.m.color) + ' ' + (k.m.pass ? '停一手' : k.m.coord) + '（' + JY.QUALITY[k.q.key].label + '，胜率损失约 ' + (k.q.loss * 100).toFixed(1) + '%' + (k.prev && k.prev.bestCoord ? '，本地引擎候选 ' + k.prev.bestCoord : '') + '）';
      });
      lines.push('【较明显的失误】' + top.join('；') + '。');
    }
    if (n >= 10) {
      const picks = [];
      for (let k = 0; k <= 4; k++) {
        const idx = Math.round(n * k / 4);
        const e = state.evals[idx];
        if (e) picks.push('第' + idx + '手 ' + (e.blackWinrate * 100).toFixed(0) + '%');
      }
      lines.push('【胜率走势】' + picks.join(' → ') + '（黑方胜率）。');
    }
    return lines.join('\n');
  };

  JY.newDefaultState = function () {
    state.evals = [];
    state.qualityCache = { list: [], summary: { 1: JY.emptyQuality(), 2: JY.emptyQuality() } };
  };
})();
