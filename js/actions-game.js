/* 鲸弈 · 对局流程：复盘调度、候选分析、落子、悔棋、AI 应对、新对局 */
(function () {
  'use strict';
  const A = window.JY, G = A.G, E = A.E, $ = A.$, state = A.state;
  const BLACK = A.BLACK, WHITE = A.WHITE;

  /* ======================================================================
   * 模态框
   * ==================================================================== */
  A.openModal = function (id) {
    const el = $(id);
    if (!el) return;
    for (const m of document.querySelectorAll('.modal-backdrop')) m.hidden = true;
    el.hidden = false;
    state.activeModal = id;
    document.body.classList.add('modal-open');
    setTimeout(function () {
      if (el.hidden) return;
      const f = el.querySelector('input:not([type=hidden]):not([type=radio]), select, textarea, .btn-primary');
      if (f) { try { f.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    }, 50);
  };
  A.closeModal = function (id) {
    const el = typeof id === 'string' ? $(id) : id;
    if (!el) return;
    el.hidden = true;
    if (state.activeModal && $(state.activeModal) === el) state.activeModal = null;
    if (!document.querySelector('.modal-backdrop:not([hidden])')) document.body.classList.remove('modal-open');
  };
  A.closeTopModal = function () {
    if (state.activeModal) {
      const id = state.activeModal;
      if (id === 'modalConfirm') state.confirmCallback = null;
      A.closeModal(id);
    }
  };
  A.confirmDialog = function (title, text, okLabel, cb) {
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmOk').textContent = okLabel || '确定';
    state.confirmCallback = cb || null;
    A.openModal('modalConfirm');
  };

  /* ======================================================================
   * 复盘：逐步细化每个局面的胜率
   * ==================================================================== */
  A.updateReviewStatus = function () {
    const el = $('reviewStatus');
    if (el) {
      const r = state.review;
      if (r.active) { el.className = 'review-status loading'; el.textContent = '复盘细化中 ' + r.done + '/' + r.total; }
      else if (r.total > 0 && r.done >= r.total) { el.className = 'review-status done'; el.textContent = '复盘曲线已细化'; }
      else { el.className = 'review-status'; el.textContent = ''; }
    }
    A.renderEnginePill();
  };

  A.scheduleReview = function () {
    A.syncEvals();
    const snaps = state.snapshots;
    const jobs = [];
    for (let i = 0; i < snaps.length; i++) {
      const s = snaps[i];
      let e = state.evals[i];
      if (!e || e.key !== s.key) { e = A.makeQuickEval(s); state.evals[i] = e; }
      if (s.ended) {
        if (!e.terminal) { e = A.makeQuickEval(s); state.evals[i] = e; }
        continue;
      }
      if (e.precise) continue;
      jobs.push({ idx: i, key: s.key, size: state.size, board: Array.from(s.board), toPlay: s.toPlay, koPoint: s.koPoint, komi: state.komi });
    }
    A.clearReviewQueue();
    if (!jobs.length) {
      state.review = { id: null, total: 0, done: 0, active: false };
      A.updateReviewStatus();
      return;
    }
    const reviewId = 'r' + (++state.reviewSeq);
    state.reviewId = reviewId;
    state.review = { id: reviewId, total: jobs.length, done: 0, active: true };
    A.enginePost({ type: 'review', reviewId: reviewId, jobs: jobs });
    A.updateReviewStatus();
  };

  A.handleReviewItem = function (msg) {
    const cur = state.review;
    if (state.reviewId === msg.reviewId && cur.active) {
      cur.done++;
      if (cur.done >= cur.total) cur.active = false;
      A.updateReviewStatus();
    }
    const idx = msg.idx;
    const snap = state.snapshots[idx];
    if (!snap || snap.key !== msg.key) return;
    if (msg.error || !msg.result) return;
    // 若该局面已被更强的 KataGo 分析覆盖，则不要用本地轻量复盘结果覆盖它
    if (state.evals[idx] && state.evals[idx].key === snap.key && state.evals[idx].precise && state.evals[idx].source === 'katago') return;
    const r = msg.result;
    state.evals[idx] = {
      blackWinrate: A.clamp(r.blackWinrate, 0, 1), blackLead: Number(r.blackLead) || 0,
      bestIdx: r.bestIdx === undefined ? null : r.bestIdx, bestCoord: r.bestCoord || '',
      precise: true, terminal: false, key: snap.key, source: 'engine'
    };
    A.onEvalUpdated(idx);
  };

  A.onEvalUpdated = function (idx) {
    A.refreshQualityCache();
    A.renderGauge();
    A.renderChart();
    A.renderQualitySummary();
    A.renderRibbon();
    A.scrollRibbonToActive();
    if (idx === state.cursor || idx === state.cursor - 1) {
      if (idx === state.cursor) A.renderResultOverlay();
      if (state.coachMode === 'local' && !state.apiLoading) A.updateCoachLocal();
    }
  };

  /* ======================================================================
   * 候选着法调度
   * ==================================================================== */
  A.ensureSuggestion = function (side) {
    const snap = A.currentSnap();
    if (A.getTerminalInfo()) return;
    const key = A.analysisKey(snap, side);
    const existing = state.suggestions.get(key);
    if (existing && (existing.status === 'ready' || existing.status === 'loading')) return;
    const backend = A.backendForSide(snap, side);
    state.suggestions.set(key, { status: 'loading', color: side, snapKey: snap.key, backend: backend, time: Date.now() });
    if (backend === 'katago') {
      // KataGo 仅用于当前行棋方；研究视角（假设先行）仍走本地轻量引擎
      A.katagoAnalyzePosition(snap, side, {}).then(function (result) {
        const entry = state.suggestions.get(key);
        if (!entry || entry.status !== 'loading') return; // 已被取消或切换了局面/后端
        entry.status = 'ready'; entry.result = result; entry.time = Date.now();
        A.applyKatagoEvalIfCurrent(snap, result);
        A.pruneSuggestions();
        if (typeof A.onSuggestUpdated === 'function') A.onSuggestUpdated(key);
      }).catch(function (err) {
        const entry = state.suggestions.get(key);
        if (!entry || entry.status !== 'loading') return;
        entry.status = 'error'; entry.error = (err && err.message) || String(err);
        if (typeof A.onSuggestUpdated === 'function') A.onSuggestUpdated(key);
      });
      return;
    }
    const cfg = E.defaultConfig(state.size, 1);
    cfg.multiPV = 3;
    const ko = side === snap.toPlay ? snap.koPoint : -1;
    A.requestEngine({
      size: state.size, board: Array.from(snap.board), color: side, toPlay: snap.toPlay,
      koPoint: ko, komi: state.komi, opts: cfg
    }, 'suggest', key, null);
  };

  A.onSuggestUpdated = function (key) {
    A.pruneSuggestions();
    if (key === A.desiredKey()) {
      A.renderBestMoves();
      A.renderCandidateMarkers();
      if (state.coachMode === 'local' && !state.apiLoading) A.updateCoachLocal();
    }
    A.renderEnginePill();
  };

  A.scheduleSuggestions = function () {
    clearTimeout(state.prefetchTimer);
    const snap = A.currentSnap();
    if (A.getTerminalInfo()) return;
    A.ensureSuggestion(state.activeSide);
    // 空闲时预取另一方，切换「黑方 / 白方」页签即可秒开；电脑行棋时先不预取，避免占用 AI 计算
    state.prefetchTimer = setTimeout(function () {
      const s2 = A.currentSnap();
      if (s2.key !== snap.key || realAiThinking()) return;
      const otherSide = state.activeSide === s2.toPlay ? G.other(s2.toPlay) : s2.toPlay;
      if (state.mode !== 'pvp' && A.aiSide() === s2.toPlay) return;
      A.ensureSuggestion(otherSide);
    }, 480);
  };
  function realAiThinking() {
    return state.aiThinking && state.cursor === state.moves.length;
  }

  A.selectSide = function (side) {
    if (side !== BLACK && side !== WHITE) return;
    if (state.activeSide === side) return;
    state.activeSide = side;
    state.hoverCandIdx = null;
    state.pinnedCandIdx = null;
    A.ensureSuggestion(side);
    A.renderSideTabs();
    A.renderBestMoves();
    A.renderCandidateMarkers();
    if (state.coachMode === 'local' && !state.apiLoading) A.updateCoachLocal();
  };

  /* ======================================================================
   * 局面变化后的统一处理
   * ==================================================================== */
  function resetTransientForPosition() {
    state.hoverCandIdx = null;
    state.pinnedCandIdx = null;
    state.hoverSquare = -1;
    clearTimeout(state.prefetchTimer);
    A.cancelEngineRequests('suggest');
    state.aiToken++;
    state.aiThinking = false;
    A.cancelEngineRequests('ai');
  }

  A.afterPositionChange = function (opts) {
    opts = opts || {};
    resetTransientForPosition();
    const snap = A.currentSnap();
    state.activeSide = snap.toPlay;
    if (!opts.keepOverlayDismissed) state.overlayDismissed = false;
    A.renderAll();
    A.scheduleSuggestions();
    A.scheduleReview();
    A.saveDraft();
    A.maybeTriggerAI();
  };

  /* ======================================================================
   * 落子 / 停一手 / 悔棋 / 回看
   * ==================================================================== */
  A.commitMove = function (move) {
    const snap = A.currentSnap();
    if (!snap || move.color !== snap.toPlay) return false;
    let wasReview = false;
    if (state.cursor < state.moves.length) {
      wasReview = true;
      state.moves = state.moves.slice(0, state.cursor);
      state.evals = state.evals.slice(0, state.cursor + 1);
      state.endOverride = null;
      state.suppressAiUntilMove = false;
    }
    if (!move.pass) {
      const chk = G.checkMove(snap.board, state.size, move.color, move.idx, snap.koPoint);
      if (!chk.ok) {
        A.toast(chk.reason === 'occupied' ? '这个交叉点已经有棋子了' : chk.reason === 'ko' ? '打劫：不能立即回提，先在别处走一手再来' : '禁入点：落子后自己的棋没有气');
        return false;
      }
    }
    const prevCaptures = snap.captures[move.color] || 0;
    state.endOverride = null;
    state.moves.push({
      color: move.color,
      x: move.pass ? -1 : move.x,
      y: move.pass ? -1 : move.y,
      pass: !!move.pass,
      idx: move.pass ? -1 : move.idx
    });
    try {
      A.replayToState(state.moves);
    } catch (err) {
      state.moves.pop();
      try { A.replayToState(state.moves); } catch (e2) { /* ignore */ }
      state.cursor = state.moves.length;
      A.toast('落子失败：' + err.message);
      A.renderAll();
      return false;
    }
    state.cursor = state.moves.length;
    A.syncEvals();
    state.animatePly = state.cursor;
    state.coachMode = 'local';
    state.overlayDismissed = false;
    state.suppressAiUntilMove = false;
    state.aiThinking = false;
    const lastSnap = A.currentSnap();
    const captured = (lastSnap.captures[move.color] || 0) > prevCaptures;
    A.playSound(move.pass ? 'pass' : (captured ? 'capture' : (move.color === WHITE ? 'white' : 'black')));
    if (wasReview) {
      const fromPly = state.cursor - 1;
      setTimeout(function () { A.toast('已从第 ' + fromPly + ' 手开启新变化'); }, 0);
    }
    A.afterPositionChange();
    return true;
  };

  A.playPass = function () {
    const snap = A.currentSnap();
    if (state.cursor !== state.moves.length) { A.toast('复盘中不能停一手，请先回到最新或落子开启新变化'); return; }
    if (!A.canPlayForSide(snap.toPlay, snap)) {
      if (state.aiThinking) A.toast('电脑正在思考，稍等一下～');
      else A.toast('现在不是你的回合');
      return;
    }
    A.commitMove({ color: snap.toPlay, pass: true, idx: -1, x: -1, y: -1 });
  };

  A.playCandidate = function (side, idx, pass) {
    const snap = A.currentSnap();
    if (side !== state.activeSide) return;
    if (!A.canPlayForSide(side, snap)) {
      if (A.getTerminalInfo()) A.toast('对局已结束');
      else if (side !== snap.toPlay) A.toast('当前轮到' + A.sideName(snap.toPlay) + '行棋；这是' + A.sideName(side) + '的研究视角');
      else if (state.aiThinking) A.toast('电脑正在思考，稍等一下～');
      else if (state.mode !== 'pvp' && side === A.aiSide()) A.toast('这是电脑的回合');
      else A.toast('现在不能落子');
      return;
    }
    const x = pass ? -1 : idx % state.size, y = pass ? -1 : (idx / state.size) | 0;
    A.commitMove({ color: side, pass: !!pass, idx: pass ? -1 : idx, x: x, y: y });
  };

  A.undo = function () {
    if (!state.moves.length) return;
    A.cancelEngineRequests('suggest');
    A.cancelEngineRequests('ai');
    state.aiToken++;
    state.aiThinking = false;
    clearTimeout(state.prefetchTimer);
    let len = state.moves.length - 1;
    if (state.mode !== 'pvp') {
      const human = A.humanSide();
      while (len > 0 && state.snapshots[len].toPlay !== human) len--;
      // 人类执白时，至少要保留电脑的第一手，避免悔棋后又轮到电脑重下
      if (human === WHITE && len === 0) len = 1;
    }
    state.moves = state.moves.slice(0, len);
    state.endOverride = null;
    state.overlayDismissed = false;
    state.suppressAiUntilMove = false;
    state.coachMode = 'local';
    A.replayToState(state.moves);
    state.cursor = state.moves.length;
    A.syncEvals();
    A.afterPositionChange();
    A.toast('已悔棋');
  };

  A.seek = function (ply) {
    const n = state.moves.length;
    const target = A.clamp(Math.round(ply), 0, n);
    if (target === state.cursor) return;
    state.cursor = target;
    state.coachMode = 'local';
    A.hideChartTip();
    A.afterPositionChange();
  };

  A.playResign = function () {
    if (state.cursor !== state.moves.length) { A.toast('复盘中不能认输，请先回到最新一手'); return; }
    const snap = A.currentSnap();
    if (A.getTerminalInfo()) return;
    const loser = snap.toPlay, winner = G.other(loser);
    A.confirmDialog('确认认输', '确定代表' + A.sideName(loser) + '认输吗？对局将以「' + A.sideName(winner) + '中盘胜」结束，结束后仍然可以查看复盘。', '确认认输', function () {
      A.cancelEngineRequests('ai');
      A.cancelEngineRequests('suggest');
      state.aiToken++;
      state.aiThinking = false;
      state.endOverride = { winner: winner, result: winner === BLACK ? 'B+R' : 'W+R', reason: 'resign' };
      state.overlayDismissed = false;
      state.coachMode = 'local';
      state.suppressAiUntilMove = true;
      A.renderAll();
      A.saveDraft();
    });
  };

  /* ======================================================================
   * 电脑应对（人机模式）
   * ==================================================================== */
  A.maybeTriggerAI = function () {
    if (state.mode === 'pvp' || state.suppressAiUntilMove) return;
    if (state.aiThinking) return;
    if (state.cursor !== state.moves.length) return;
    const snap = A.currentSnap();
    if (A.getTerminalInfo()) return;
    const ai = A.aiSide();
    if (!ai || snap.toPlay !== ai) return;

    A.cancelEngineRequests('suggest');
    const token = ++state.aiToken;
    state.aiThinking = true;

    A.renderPlayers();
    A.renderBestMoves();
    A.renderCandidateMarkers();
    A.renderControls();
    A.renderEnginePill();
    A.updateCoachLocal();

    const finishAi = function (res, err) {
      if (token !== state.aiToken) return;
      if (state.cursor !== state.moves.length) return;
      if (!state.aiThinking) return;
      state.aiThinking = false;
      if (state.suppressAiUntilMove || state.mode === 'pvp' || A.aiSide() !== ai) {
        A.afterPositionChange();
        return;
      }
      if (err || !res) {
        const why = err && err.message ? '：' + String(err.message).slice(0, 70) : '';
        A.toast('电脑思考出了点问题' + why + '，这手先跳过，请你继续下～');
        A.afterPositionChange();
        return;
      }
      const moves = res.moves || [];
      // 对方刚停一手时，若局面价值已经很低或是唯一选择，电脑也停一手结束对局（仅本地启发式分值适用）
      if (res.passOnly || !moves.length || moves[0].pass ||
        (res.backend !== 'katago' && snap.passes >= 1 && moves[0].heuristic !== undefined && moves[0].heuristic < 150)) {
        if (!A.commitMove({ color: ai, pass: true, idx: -1, x: -1, y: -1 })) A.afterPositionChange();
        return;
      }
      let pick = moves[0];
      if (state.level === 'fast' && moves.length > 1) {
        // 快速棋力：在胜率接近的候选里随机挑选，增加变化
        const bestSide = moves[0].winrateForSide;
        const pool = moves.filter(function (m) { return !m.pass && bestSide - m.winrateForSide <= 0.035; });
        if (pool.length > 1) pick = pool[Math.floor(Math.random() * pool.length)];
      }
      const ok = A.commitMove({ color: ai, pass: false, idx: pick.idx, x: pick.x, y: pick.y });
      if (!ok) A.afterPositionChange();
    };

    const backend = A.backendForSide(snap, ai);
    if (backend === 'katago') {
      A.katagoAnalyzePosition(snap, ai, { visits: A.katagoVisitsForAI(state.level) })
        .then(function (res) { finishAi(res, null); })
        .catch(function (err) { finishAi(null, err); });
    } else {
      const cfg = E.defaultConfig(state.size, A.LEVEL_STRENGTH[state.level] || 1);
      cfg.multiPV = 3;
      A.requestEngine({
        size: state.size, board: Array.from(snap.board), color: ai, toPlay: snap.toPlay,
        koPoint: snap.koPoint, komi: state.komi, opts: cfg
      }, 'ai', 'ai', finishAi);
    }
  };

  /* ======================================================================
   * 引擎后端切换：本地轻量引擎 ↔ KataGo 官方分析引擎（可选）
   * ==================================================================== */
  A.resetEngineBackendState = function () {
    A.cancelEngineRequests('suggest');
    A.cancelEngineRequests('ai');
    state.aiToken++;
    state.aiThinking = false;
    state.katagoPendingCount = 0;
    clearTimeout(state.prefetchTimer);
    state.suggestions = new Map();
    state.hoverCandIdx = null;
    state.pinnedCandIdx = null;
    state.coachMode = 'local';
    if (A.effectiveBackend() === 'local') {
      // 从 KataGo 切回本地：把 KataGo 写入的评估还原为本地快速估算并重新排队细化
      for (let i = 0; i < state.evals.length; i++) {
        if (state.evals[i] && state.evals[i].source === 'katago') state.evals[i] = A.makeQuickEval(state.snapshots[i]);
      }
    }
    A.syncEvals();
    A.renderAll();
    A.scheduleSuggestions();
    A.scheduleReview();
    A.saveDraft();
    A.maybeTriggerAI();
  };

  A.setBackend = function (backend) {
    if (backend !== 'katago' && backend !== 'local') return;
    if (state.settings.backend === backend) return;
    if (backend === 'katago') {
      const kg = state.health && state.health.katago;
      if (!(state.health && state.health.proxy && kg && kg.available)) {
        A.toast('未检测到 KataGo 后端。请运行 node tools/setup-katago.js 后重启服务；本地轻量引擎仍可正常使用。');
        return;
      }
    }
    state.settings.backend = backend;
    A.persistSettings();
    A.resetEngineBackendState();
    if (backend === 'katago') {
      const kg = state.health.katago || {};
      const name = kg.model ? String(kg.model).replace(/\.(bin\.gz|bin|txt\.gz)$/i, '') : 'KataGo';
      A.toast('已切换到 KataGo（' + name + '，每步 ' + A.katagoVisits() + ' visits；CPU 首次分析约需数秒）');
    } else {
      A.toast('已切换回本地轻量引擎（离线可用）');
    }
  };

  /* ======================================================================
   * 新对局
   * ==================================================================== */
  A.startNewGame = function (opts) {
    opts = opts || {};
    const size = G.VALID_SIZES.indexOf(Number(opts.size)) >= 0 ? Number(opts.size) : 19;
    let komi = Number(opts.komi);
    if (!isFinite(komi)) komi = 7.5;
    const mode = (opts.mode === 'ai-black' || opts.mode === 'ai-white' || opts.mode === 'pvp') ? opts.mode : 'pvp';
    const level = (opts.level === 'fast' || opts.level === 'standard' || opts.level === 'deep') ? opts.level : 'standard';

    A.cancelEngineRequests('suggest');
    A.cancelEngineRequests('ai');
    state.aiToken++;
    state.aiThinking = false;
    A.clearReviewQueue();
    clearTimeout(state.prefetchTimer);

    state.size = size; state.komi = komi;
    state.setup = { black: [], white: [] };
    state.moves = []; state.cursor = 0;
    state.endOverride = null; state.overlayDismissed = false; state.suppressAiUntilMove = false;
    state.mode = mode; state.level = level;
    state.meta = A.defaultMeta();
    state.showTerritory = false; state.showNumbers = false;
    state.evals = [];
    state.qualityCache = { list: [], summary: { 1: A.emptyQuality(), 2: A.emptyQuality() } };
    state.suggestions = new Map();
    state.coachMode = 'local'; state.coachMood = 'normal';
    state.hoverCandIdx = null; state.pinnedCandIdx = null; state.hoverSquare = -1; state.animatePly = -1;
    const rep = G.replayGame({ size: size, komi: komi, setup: state.setup, moves: [] });
    state.snapshots = rep.snapshots; state.moves = rep.moves; state.activeSide = BLACK;
    A.syncEvals();
    A.afterPositionChange();
  };

  A.openNewModal = function () {
    const radios = document.querySelectorAll('input[name="newSize"]');
    for (const r of radios) r.checked = Number(r.value) === state.size;
    const komiSel = $('newKomi');
    const komiStr = G.formatKomi(state.komi);
    let has = false;
    for (const o of komiSel.options) if (o.value === komiStr) has = true;
    if (!has) {
      const opt = document.createElement('option');
      opt.value = komiStr; opt.textContent = komiStr + ' 目';
      komiSel.appendChild(opt);
    }
    komiSel.value = komiStr;
    $('newMode').value = state.mode;
    $('newLevel').value = state.level;
    $('newLead').textContent = state.moves.length
      ? '当前对局尚未保存的内容将被新对局替换；如需保留，请先「保存」到棋谱库。选择棋盘大小与对弈方式开始新对局。'
      : '选择棋盘大小与对弈方式。19 路适合完整对局，9 路节奏更快、引擎判断也更敏锐。';
    A.openModal('modalNew');
  };
})();
