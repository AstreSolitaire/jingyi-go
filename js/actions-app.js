/* 鲸弈 · 事件绑定与初始化 */
(function () {
  'use strict';
  const A = window.JY, G = A.G, $ = A.$, state = A.state;
  const BLACK = A.BLACK, WHITE = A.WHITE;

  /* ---------- 棋盘交互 ---------- */
  function squareFromEvent(e) {
    const board = $('board');
    const rect = board.getBoundingClientRect();
    if (!rect.width || !rect.height) return -1;
    const px = (e.clientX - rect.left) / rect.width * 100;
    const py = (e.clientY - rect.top) / rect.height * 100;
    const n = state.size;
    const gx = (px - 6) / 88 * (n - 1);
    const gy = (py - 6) / 88 * (n - 1);
    const col = Math.round(gx), row = Math.round(gy);
    if (col < 0 || col >= n || row < 0 || row >= n) return -1;
    if (Math.hypot(gx - col, gy - row) > 0.48) return -1;
    return row * n + col;
  }

  function handleBoardClick(e) {
    if (e.target.closest('button')) return;
    const idx = squareFromEvent(e);
    if (idx < 0) return;
    const snap = A.currentSnap();
    if (A.getTerminalInfo()) { A.toast('对局已结束，可以点「再来一局」或「新对局」'); return; }
    if (state.aiThinking && state.cursor === state.moves.length && snap.toPlay === A.aiSide()) { A.toast('电脑正在思考，稍等一下～'); return; }
    if (!A.canPlayForSide(snap.toPlay, snap)) {
      if (state.mode !== 'pvp' && snap.toPlay === A.aiSide()) A.toast(state.cursor === state.moves.length ? '这是电脑的回合' : '这是电脑的行棋局面，可以点「悔棋」回到你的回合');
      else A.toast('现在不能落子');
      return;
    }
    const chk = G.checkMove(snap.board, state.size, snap.toPlay, idx, snap.koPoint);
    if (!chk.ok) {
      A.toast(chk.reason === 'occupied' ? '这个交叉点已经有棋子了' : chk.reason === 'ko' ? '打劫：不能立即回提，先在别处走一手再来' : '禁入点：落子后自己的棋没有气');
      return;
    }
    A.commitMove({ color: snap.toPlay, pass: false, idx: idx, x: idx % state.size, y: (idx / state.size) | 0 });
  }

  function handleBoardPointerMove(e) {
    if (e.pointerType === 'touch') {
      if (state.hoverSquare !== -1) { state.hoverSquare = -1; A.renderGhost(); }
      return;
    }
    const idx = squareFromEvent(e);
    if (idx !== state.hoverSquare) { state.hoverSquare = idx; A.renderGhost(); }
  }
  function handleBoardPointerLeave() {
    if (state.hoverSquare !== -1) { state.hoverSquare = -1; A.renderGhost(); }
  }

  /* ---------- 模式 / 棋力切换 ---------- */
  function handleModeChange() {
    const mode = $('modeSelect').value;
    if (mode === state.mode) return;
    A.cancelEngineRequests('suggest');
    A.cancelEngineRequests('ai');
    state.aiToken++;
    state.aiThinking = false;
    clearTimeout(state.prefetchTimer);
    state.mode = mode;
    state.suppressAiUntilMove = false;
    state.coachMode = 'local';
    state.activeSide = A.currentSnap().toPlay;
    state.hoverCandIdx = null; state.pinnedCandIdx = null;
    A.renderAll();
    A.scheduleSuggestions();
    A.saveDraft();
    A.maybeTriggerAI();
    A.toast(mode === 'pvp' ? '已切换为双人研究模式' : (mode === 'ai-black' ? '人机模式：你执黑，电脑执白' : '人机模式：你执白，电脑执黑'));
  }

  function handleLevelChange() {
    const level = $('levelSelect').value;
    if (!A.LEVEL_NAMES[level] || level === state.level) return;
    state.level = level;
    state.coachMode = 'local';
    A.renderPlayers();
    A.renderControls();
    if (state.coachMode === 'local' && !state.apiLoading) A.updateCoachLocal();
    A.saveDraft();
    A.toast('电脑棋力：' + A.LEVEL_NAMES[level]);
  }

  /* ---------- 事件绑定 ---------- */
  A.bindEvents = function () {
    /* 棋盘 */
    const board = $('board');
    board.addEventListener('click', handleBoardClick);
    board.addEventListener('pointermove', handleBoardPointerMove);
    board.addEventListener('pointerleave', handleBoardPointerLeave);

    /* 页签 */
    $('sideTabs').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-side]');
      if (btn) A.selectSide(Number(btn.dataset.side));
    });
    const backendTabs = $('backendTabs');
    if (backendTabs) {
      backendTabs.addEventListener('click', function (e) {
        const btn = e.target.closest('button[data-backend]');
        if (!btn || btn.disabled) return;
        A.setBackend(btn.dataset.backend);
      });
    }

    /* 最佳走法列表 */
    const bestList = $('bestList');
    bestList.addEventListener('mouseover', function (e) {
      const row = e.target.closest('.move-row');
      if (!row || !bestList.contains(row) || row.classList.contains('skeleton')) return;
      if (e.relatedTarget && row.contains(e.relatedTarget)) return;
      if (row.dataset.pass === '1') return;
      state.hoverCandIdx = Number(row.dataset.idx);
      A.renderCandidateMarkers();
    });
    bestList.addEventListener('mouseleave', function () {
      state.hoverCandIdx = null;
      A.renderCandidateMarkers();
    });
    bestList.addEventListener('click', function (e) {
      const retry = e.target.closest('[data-retry]');
      if (retry) { A.ensureSuggestion(state.activeSide); A.renderBestMoves(); return; }
      const row = e.target.closest('.move-row');
      if (!row || row.classList.contains('skeleton')) return;
      const play = e.target.closest('[data-play]');
      if (play) {
        if (play.disabled) return;
        A.playCandidate(Number(row.dataset.side), Number(row.dataset.idx), row.dataset.pass === '1');
        return;
      }
      if (row.dataset.pass === '1') return;
      const idx = Number(row.dataset.idx);
      state.pinnedCandIdx = state.pinnedCandIdx === idx ? null : idx;
      state.hoverCandIdx = idx;
      A.renderCandidateMarkers();
    });

    /* 棋谱条 */
    $('moveRibbon').addEventListener('click', function (e) {
      const token = e.target.closest('.move-token');
      if (token) A.seek(Number(token.dataset.ply));
    });
    $('btnBackLatest').addEventListener('click', function (e) { e.stopPropagation(); A.seek(state.moves.length); });
    $('btnRibbonLatest').addEventListener('click', function () { A.seek(state.moves.length); });

    /* 局势曲线 */
    const chart = $('evalChart');
    chart.addEventListener('pointermove', function (e) {
      const idx = A.chartIndexAt(e.clientX);
      if (idx >= 0 && idx !== A.chartState.hover) A.updateChartHover(idx);
    });
    chart.addEventListener('pointerleave', function () { A.hideChartTip(); });
    chart.addEventListener('click', function (e) {
      const idx = A.chartIndexAt(e.clientX);
      if (idx >= 0) A.seek(idx);
    });

    /* 控制栏 */
    $('btnNew').addEventListener('click', function () { A.openNewModal(); });
    $('btnUndo').addEventListener('click', function () { A.undo(); });
    $('btnPass').addEventListener('click', function () { A.playPass(); });
    $('btnResign').addEventListener('click', function () { A.playResign(); });
    $('btnTerritory').addEventListener('click', function () {
      state.showTerritory = !state.showTerritory;
      A.renderTerritory();
      A.renderControls();
    });
    $('btnNumbers').addEventListener('click', function () {
      state.showNumbers = !state.showNumbers;
      A.renderStones();
      A.renderControls();
      A.saveDraft();
    });
    $('modeSelect').addEventListener('change', handleModeChange);
    $('levelSelect').addEventListener('change', handleLevelChange);

    /* 顶部按钮 */
    $('btnLibrary').addEventListener('click', function () { A.openLibraryModal(); });
    $('btnImport').addEventListener('click', function () { A.openImportModal(); });
    $('btnSave').addEventListener('click', function () { A.openSaveModal(); });
    $('btnSettings').addEventListener('click', function () { A.openSettingsModal(); });

    /* 教练 */
    $('btnAiReview').addEventListener('click', function () { A.handleAiReview(); });
    $('coachForm').addEventListener('submit', function (e) {
      e.preventDefault();
      const input = $('coachInput');
      A.handleCoachAsk(input.value);
    });
    $('btnChatLog').addEventListener('click', function () { A.openChatLog(); });
    $('btnClearChat').addEventListener('click', function () { A.clearChatLog(); });

    /* 结束浮层 */
    $('btnResNew').addEventListener('click', function () {
      A.startNewGame({ size: state.size, komi: state.komi, mode: state.mode, level: state.level });
      A.toast('新对局开始：' + state.size + ' 路 · 贴 ' + G.formatKomi(state.komi) + ' 目');
    });
    $('btnResReview').addEventListener('click', function () {
      state.overlayDismissed = true;
      A.renderResultOverlay();
    });

    /* 导入模态框 */
    const dropZone = $('dropZone'), fileInput = $('fileInput');
    dropZone.addEventListener('click', function () { fileInput.click(); });
    dropZone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
    });
    fileInput.addEventListener('change', function () {
      const f = fileInput.files && fileInput.files[0];
      if (f) A.readFileIntoImport(f);
      fileInput.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (evt) {
      dropZone.addEventListener(evt, function (e) { e.preventDefault(); dropZone.classList.add('drag'); });
    });
    ['dragleave', 'dragend'].forEach(function (evt) {
      dropZone.addEventListener(evt, function () { dropZone.classList.remove('drag'); });
    });
    dropZone.addEventListener('drop', function (e) {
      e.preventDefault(); dropZone.classList.remove('drag');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) A.readFileIntoImport(f);
    });
    $('btnSample').addEventListener('click', function () {
      $('importText').value = A.SAMPLE_SGF;
      $('importError').hidden = true;
      $('dropHint').textContent = '已填入示例 SGF（19 路星位布局）';
      A.doImport();
    });
    $('btnDoImport').addEventListener('click', function () { A.doImport(); });
    $('importText').addEventListener('input', function () { $('importError').hidden = true; });

    /* 内置 101 布局研究棋谱选择器 */
    const openingCats = $('openingCats'), openingGames = $('openingGames');
    if (openingCats) {
      openingCats.addEventListener('click', function (e) {
        const btn = e.target.closest('.opening-cat');
        if (btn) A.selectOpeningCategory(Number(btn.dataset.cat));
      });
    }
    if (openingGames) {
      openingGames.addEventListener('click', function (e) {
        const btn = e.target.closest('.opening-game');
        if (btn) A.loadOpeningGame(btn.dataset.game);
      });
    }

    /* 保存模态框 */
    $('btnLibraryOnly').addEventListener('click', function () { A.saveToLibraryOnly(); });
    $('btnDownloadJson').addEventListener('click', function () { A.downloadAnalysisJson(); });
    $('btnSaveSgf').addEventListener('click', function () { A.saveAndDownloadSgf(); });

    /* 棋谱库 */
    $('btnLibImport').addEventListener('click', function () { A.openImportModal(); });
    $('libraryList').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-lib-action]');
      if (!btn) return;
      const item = btn.closest('.lib-item');
      if (!item) return;
      A.handleLibraryAction(btn.dataset.libAction, item.dataset.id);
    });

    /* 新对局模态框 */
    const newRadios = document.querySelectorAll('input[name="newSize"]');
    for (const r of newRadios) {
      r.addEventListener('change', function () {
        if (!r.checked) return;
        const sel = $('newKomi'), v = sel.value;
        if (r.value === '9' && v === '7.5') sel.value = '6.5';
        else if (r.value !== '9' && v === '6.5') sel.value = '7.5';
      });
    }
    $('btnStartNew').addEventListener('click', function () {
      const checked = document.querySelector('input[name="newSize"]:checked');
      const size = Number(checked ? checked.value : state.size);
      let komi = Number($('newKomi').value);
      if (!isFinite(komi)) komi = 7.5;
      const mode = $('newMode').value;
      const level = $('newLevel').value;
      A.closeModal('modalNew');
      A.startNewGame({ size: size, komi: komi, mode: mode, level: level });
      A.toast('新对局开始：' + size + ' 路 · 贴 ' + G.formatKomi(komi) + ' 目');
    });

    /* 设置 */
    $('btnTestApi').addEventListener('click', function () { A.testApiConnection(); });
    $('btnSaveSettings').addEventListener('click', function () { A.saveSettingsFromModal(); });

    /* 通用：关闭按钮 / 遮罩点击 */
    document.addEventListener('click', function (e) {
      const closer = e.target.closest('[data-close]');
      if (closer) {
        const modal = closer.closest('.modal-backdrop');
        if (modal) {
          if (modal.id === 'modalConfirm') state.confirmCallback = null;
          A.closeModal(modal);
        }
        return;
      }
      if (e.target && e.target.classList && e.target.classList.contains('modal-backdrop')) {
        if (e.target.id === 'modalConfirm') state.confirmCallback = null;
        A.closeModal(e.target);
      }
    });
    $('confirmOk').addEventListener('click', function () {
      const cb = state.confirmCallback;
      state.confirmCallback = null;
      A.closeModal('modalConfirm');
      if (typeof cb === 'function') cb();
    });

    /* 键盘 */
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (state.activeModal) {
          if (state.activeModal === 'modalConfirm') state.confirmCallback = null;
          A.closeTopModal();
        } else {
          state.pinnedCandIdx = null; state.hoverCandIdx = null;
          A.renderCandidateMarkers();
        }
        return;
      }
      if (state.activeModal) return;
      const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); if (state.cursor > 0) A.seek(state.cursor - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); if (state.cursor < state.moves.length) A.seek(state.cursor + 1); }
    });
  };

  /* ---------- 初始化 ---------- */
  function init() {
    A.loadSettings();
    A.initWorker();
    let restored = false;
    try { restored = A.loadDraftIntoState(); } catch (e) { restored = false; }
    if (!restored) {
      state.size = 19; state.komi = 7.5;
      state.setup = { black: [], white: [] };
      state.moves = []; state.cursor = 0; state.endOverride = null;
      state.meta = A.defaultMeta();
      state.evals = []; state.suggestions = new Map();
      state.mode = 'pvp'; state.level = 'standard'; state.activeSide = BLACK;
      state.showTerritory = false; state.showNumbers = false; state.coachMode = 'local';
      const rep = G.replayGame({ size: 19, komi: 7.5, setup: state.setup, moves: [] });
      state.snapshots = rep.snapshots; state.moves = rep.moves;
      A.syncEvals();
    }
    A.bindEvents();
    A.renderLibraryList();
    A.renderAll();
    A.scheduleSuggestions();
    A.scheduleReview();
    A.saveDraft();
    A.maybeTriggerAI();
    A.renderCoachBadge();
    A.refreshHealth().then(function () { A.renderCoachBadge(); });
    if (restored) {
      setTimeout(function () { A.toast('已恢复上次对局草稿（共 ' + state.moves.length + ' 手）'); }, 350);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
