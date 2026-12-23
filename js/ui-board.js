/* 鲸弈 · 界面渲染：棋盘、棋子、形势图、玩家条、棋谱条、胜率条等 */
(function () {
  'use strict';
  const A = window.JY, G = A.G, $ = A.$, state = A.state;
  const BLACK = A.BLACK, WHITE = A.WHITE, EMPTY = G.EMPTY;

  function pct(size, v) { return 6 + 88 * v / (size - 1); }
  A.pointStyle = function (size, x, y) {
    return 'left:' + pct(size, x).toFixed(3) + '%;top:' + pct(size, y).toFixed(3) + '%';
  };

  /* ---------- 棋盘背景（网格、星位、坐标） ---------- */
  A.renderBoardBg = function () {
    const n = state.size;
    const step = 792 / (n - 1);
    const pos = function (i) { return 54 + i * step; };
    const stroke = '#4f3520';
    let s = '<svg viewBox="0 0 900 900" preserveAspectRatio="none" aria-hidden="true">';
    s += '<rect x="26" y="26" width="848" height="848" rx="12" fill="none" stroke="#4f3520" stroke-width="3" opacity=".24"/>';
    // 星位
    const stars = G.starsFor(n);
    for (const st of stars) {
      s += '<circle cx="' + pos(st.x) + '" cy="' + pos(st.y) + '" r="' + (n === 19 ? 5.2 : n === 13 ? 7.8 : 11) + '" fill="' + stroke + '" opacity=".86"/>';
    }
    // 网格
    for (let i = 0; i < n; i++) {
      const p = pos(i);
      const edge = i === 0 || i === n - 1;
      const w = edge ? 3.4 : 2.2;
      const op = edge ? 0.82 : 0.68;
      s += '<line x1="54" y1="' + p + '" x2="846" y2="' + p + '" stroke="' + stroke + '" stroke-width="' + w + '" opacity="' + op + '"/>';
      s += '<line x1="' + p + '" y1="54" x2="' + p + '" y2="846" stroke="' + stroke + '" stroke-width="' + w + '" opacity="' + op + '"/>';
    }
    // 坐标：底部字母（A..T 跳过 I），左侧数字（从下往上 1..N）
    s += '<g fill="#573820" opacity=".8" font-family="\'PingFang SC\',\'Microsoft YaHei\',sans-serif" font-size="21" font-weight="600">';
    for (let x = 0; x < n; x++) {
      s += '<text x="' + pos(x) + '" y="883" text-anchor="middle">' + G.COLS[x] + '</text>';
    }
    for (let y = 0; y < n; y++) {
      s += '<text x="27" y="' + (pos(y) + 7) + '" text-anchor="middle">' + (n - y) + '</text>';
    }
    s += '</g></svg>';
    $('boardBg').innerHTML = s;

    // 尺寸变量
    const cell = 88 / (n - 1);
    const board = $('board');
    board.style.setProperty('--stone-d', (cell * 0.92).toFixed(3) + '%');
    board.style.setProperty('--stone-font', (cell * 0.92 * 0.36).toFixed(2) + 'cqw');
    board.style.setProperty('--terr-size', (cell * 0.56).toFixed(2) + '%');
  };

  /* ---------- 手数标签 ---------- */
  A.computeMoveLabels = function (upto) {
    const size = state.size;
    const board = G.createBoard(size);
    const labels = new Map();
    for (const p of state.setup.black || []) if (G.inBoard(size, p.x, p.y)) board[p.y * size + p.x] = BLACK;
    for (const p of state.setup.white || []) if (G.inBoard(size, p.x, p.y)) board[p.y * size + p.x] = WHITE;
    for (let i = 0; i < upto; i++) {
      const m = state.moves[i];
      if (!m || m.pass) continue;
      const rec = G.tryPlay(board, size, m.color, m.idx, -1);
      if (!rec) continue;
      for (let k = 0; k < rec.captured.length; k++) labels.delete(rec.captured[k]);
      labels.set(m.idx, i + 1);
    }
    return labels;
  };

  /* ---------- 玩家条 ---------- */
  function roleHtml(color) {
    if (state.mode === 'pvp') return '棋手';
    if (A.aiSide() === color) return '<span class="role-ai">电脑</span> · ' + A.LEVEL_NAMES[state.level];
    return '你';
  }
  A.renderPlayers = function () {
    const snap = A.currentSnap();
    const term = A.getTerminalInfo();
    const atEnd = state.cursor === state.moves.length;
    const thinking = state.aiThinking && atEnd && snap.toPlay === A.aiSide();
    const review = state.cursor < state.moves.length;

    $('topName').textContent = state.meta.white || '白方';
    $('bottomName').textContent = state.meta.black || '黑方';
    $('topRole').innerHTML = roleHtml(WHITE);
    $('bottomRole').innerHTML = roleHtml(BLACK);
    $('topCaptured').innerHTML = '<span class="cap-count' + (snap.captures[WHITE] > 0 ? ' has' : '') + '">提子 ' + snap.captures[WHITE] + '</span>';
    $('bottomCaptured').innerHTML = '<span class="cap-count' + (snap.captures[BLACK] > 0 ? ' has' : '') + '">提子 ' + snap.captures[BLACK] + '</span>';

    const top = $('topTurn'), bottom = $('bottomTurn');
    top.className = 'turn-pill'; bottom.className = 'turn-pill';
    if (term) {
      top.classList.add('done'); bottom.classList.add('done');
      top.textContent = '终局'; bottom.textContent = '终局';
    } else if (thinking) {
      if (snap.toPlay === WHITE) { top.classList.add('thinking'); top.textContent = '思考中…'; bottom.textContent = '等待'; }
      else { bottom.classList.add('thinking'); bottom.textContent = '思考中…'; top.textContent = '等待'; }
    } else {
      if (snap.toPlay === WHITE) { top.classList.add('active'); top.textContent = review ? '白方行棋' : '行棋中'; bottom.textContent = '等待'; }
      else { bottom.classList.add('active'); bottom.textContent = review ? '黑方行棋' : '行棋中'; top.textContent = '等待'; }
    }
  };

  /* ---------- 棋子 ---------- */
  A.renderStones = function () {
    const snap = A.currentSnap();
    const size = state.size;
    const labels = state.showNumbers ? A.computeMoveLabels(state.cursor) : null;
    const showLast = state.cursor > 0 && snap.lastMove >= 0;
    let html = '';
    for (let i = 0; i < snap.board.length; i++) {
      const p = snap.board[i];
      if (p === EMPTY) continue;
      const x = i % size, y = (i / size) | 0;
      const cls = ['stone', p === BLACK ? 'black' : 'white'];
      if (showLast && i === snap.lastMove) cls.push('last-move');
      if (state.animatePly === state.cursor && showLast && i === snap.lastMove) cls.push('just-moved');
      const num = labels && labels.has(i) ? labels.get(i) : '';
      html += '<div class="' + cls.join(' ') + '" style="' + A.pointStyle(size, x, y) + '">' + (num !== '' ? num : '') + '</div>';
    }
    $('piecesLayer').innerHTML = html;
  };

  /* ---------- 落子预览（幽灵棋子） ---------- */
  A.renderGhost = function () {
    const snap = A.currentSnap();
    const layer = $('marksLayer');
    const idx = state.hoverSquare;
    if (idx < 0) { layer.innerHTML = ''; return; }
    if (!A.canPlayForSide(snap.toPlay, snap)) { layer.innerHTML = ''; return; }
    if (snap.board[idx] !== EMPTY) { layer.innerHTML = ''; return; }
    if (state.hoverCandIdx !== null || state.pinnedCandIdx !== null) { /* 仍然允许显示落子预览 */ }
    const chk = G.checkMove(snap.board, state.size, snap.toPlay, idx, snap.koPoint);
    if (!chk.ok) { layer.innerHTML = ''; return; }
    const x = idx % state.size, y = (idx / state.size) | 0;
    layer.innerHTML = '<div class="ghost-stone ' + (snap.toPlay === BLACK ? 'black' : 'white') + '" style="' + A.pointStyle(state.size, x, y) + '"></div>';
  };

  /* ---------- 形势图 ---------- */
  A.renderTerritory = function () {
    const layer = $('territoryLayer'), chip = $('territoryChip');
    if (!state.showTerritory) { layer.innerHTML = ''; chip.hidden = true; return; }
    const snap = A.currentSnap();
    const size = state.size;
    let ownership, blackArea, whiteArea;
    if (snap.ended) {
      const sc = G.areaScore(snap.board, size, state.komi);
      ownership = sc.ownership; blackArea = sc.black; whiteArea = sc.white;
    } else {
      const q = A.E.quickEstimate({ size: size, board: snap.board, toPlay: snap.toPlay, komi: state.komi });
      ownership = q.ownership; blackArea = q.blackArea; whiteArea = q.whiteArea;
    }
    let html = '';
    for (let i = 0; i < snap.board.length; i++) {
      if (snap.board[i] !== EMPTY) continue;
      const v = ownership[i] || 0;
      if (Math.abs(v) < 13 / 100) continue;
      const x = i % size, y = (i / size) | 0;
      const conf = A.clamp(0.38 + Math.abs(v) * 0.62, 0, 1).toFixed(2);
      html += '<div class="territory-dot ' + (v > 0 ? 'black' : 'white') + '" style="' + A.pointStyle(size, x, y) + ';opacity:' + (A.clamp(Math.abs(v), 0, 1) * 0.9 + 0.1).toFixed(2) + '"></div>';
    }
    layer.innerHTML = html;
    chip.innerHTML = 'AI 形势估算：黑 <b>' + blackArea.toFixed(1) + '</b> 目 · 白 <b>' + whiteArea.toFixed(1) + '</b> 目（白含贴目 ' + G.formatKomi(state.komi) + '）';
    chip.hidden = false;
  };

  /* ---------- 候选点 A/B/C 标记 ---------- */
  A.activeEntry = function (side) {
    return state.suggestions.get(A.analysisKey(A.currentSnap(), side));
  };
  A.isAiThinkingDisplay = function (side) {
    const snap = A.currentSnap();
    return state.aiThinking && state.cursor === state.moves.length && snap.toPlay === side && A.aiSide() === side;
  };
  A.renderCandidateMarkers = function () {
    const svg = $('arrows');
    const snap = A.currentSnap();
    if (A.getTerminalInfo() || A.isAiThinkingDisplay(state.activeSide)) { svg.innerHTML = ''; return; }
    const entry = A.activeEntry(state.activeSide);
    if (!entry || entry.status !== 'ready' || !entry.result || !entry.result.moves) { svg.innerHTML = ''; return; }
    const size = state.size;
    const cell = 792 / (size - 1);
    const r = cell * 0.37;
    const colors = [
      { fill: '#e4a63c', text: '#3e2705' },
      { fill: '#1b8497', text: '#ffffff' },
      { fill: '#5f7885', text: '#ffffff' }
    ];
    const research = state.activeSide !== snap.toPlay;
    let html = '';
    const list = entry.result.moves.slice(0, 3);
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m.pass) continue;
      const x = 54 + cell * m.x, y = 54 + cell * m.y;
      const hot = state.hoverCandIdx === m.idx || state.pinnedCandIdx === m.idx;
      const c = colors[i];
      const rr = hot ? r * 1.1 : r;
      if (hot) html += '<circle cx="' + x + '" cy="' + y + '" r="' + (rr + 6) + '" fill="none" stroke="#ffe29a" stroke-width="3.6" opacity=".95"/>';
      html += '<g opacity="' + (research ? '0.86' : '1') + '">' +
        '<circle cx="' + x + '" cy="' + y + '" r="' + rr + '" fill="' + c.fill + '" stroke="rgba(255,255,255,.86)" stroke-width="' + (cell * 0.05) + '"/>' +
        '<text x="' + x + '" y="' + (y + rr * 0.05) + '" text-anchor="middle" dominant-baseline="central" font-family="\'PingFang SC\',\'Microsoft YaHei\',sans-serif" font-weight="800" font-size="' + (rr * 1.14).toFixed(1) + '" fill="' + c.text + '">' + A.LETTERS[i] + '</text>' +
        '</g>';
    }
    svg.innerHTML = html;
  };

  /* ---------- 复盘提示 / 终局浮层 ---------- */
  A.renderReviewChip = function () {
    const reviewing = state.cursor < state.moves.length;
    $('reviewChip').hidden = !reviewing;
    $('btnRibbonLatest').hidden = !reviewing;
    if (reviewing) $('reviewPly').textContent = state.cursor;
  };

  A.renderResultOverlay = function () {
    const overlay = $('boardOverlay');
    const term = A.getTerminalInfo();
    if (!term || state.overlayDismissed) { overlay.hidden = true; return; }
    const winnerName = term.winner === BLACK ? '黑方' : term.winner === WHITE ? '白方' : '双方';
    let kicker = '终局 · 数子', title = winnerName + '胜', text = '';
    if (term.reason === 'score') {
      text = '黑 ' + term.score.black + ' 目 · 白 ' + term.score.white + ' 目（白含贴目 ' + G.formatKomi(state.komi) + '） · ' + term.label;
      if (term.winner === 0) title = '和棋';
    } else if (term.reason === 'resign') {
      kicker = '中盘认输';
      title = winnerName + '胜';
      text = '一方选择认输，对局结束。' + term.label + ' · 可以查看复盘或再来一局。';
    } else {
      kicker = '棋谱结果';
      title = term.winner ? winnerName + '胜' : '对局结束';
      text = term.label + ' · 点击「查看复盘」可继续研究局面。';
    }
    $('resKicker').textContent = kicker;
    $('resTitle').textContent = title;
    $('resText').textContent = text;
    overlay.hidden = false;
  };

  /* ---------- 棋谱条 ---------- */
  A.renderRibbon = function () {
    const box = $('moveRibbon');
    const moves = state.moves;
    const qualities = state.qualityCache.list || [];
    const setupCount = (state.setup.black || []).length + (state.setup.white || []).length;
    $('ribbonInfo').textContent = state.size + ' 路 · 贴 ' + G.formatKomi(state.komi) + ' 目' + (setupCount ? ' · 初始摆子 ' + setupCount : '');
    if (!moves.length) {
      box.innerHTML = '<span class="ribbon-empty">布局从第一手开始 · 点击棋盘交叉点落子</span>';
      return;
    }
    let html = '';
    for (let i = 0; i < moves.length; i += 2) {
      html += '<span class="move-pair">';
      html += '<span class="move-no">' + (Math.floor(i / 2) + 1) + '.</span>';
      for (let j = i; j < i + 2 && j < moves.length; j++) {
        const m = moves[j];
        const ply = j + 1;
        const q = qualities[ply];
        html += '<button class="move-token' + (ply === state.cursor ? ' active' : '') + (m.pass ? ' pass-token' : '') + '" data-ply="' + ply + '" type="button" role="listitem" title="第 ' + ply + ' 手 · ' + A.sideName(m.color) + ' ' + (m.pass ? '停一手' : m.coord) + (q ? ' · ' + q.label : '') + '">' +
          '<i class="stone-dot ' + (m.color === BLACK ? 'black' : 'white') + '"></i>' + (m.pass ? '停一手' : m.coord) +
          (q ? '<i class="q-dot ' + q.key + '"></i>' : '') + '</button>';
      }
      html += '</span>';
    }
    box.innerHTML = html;
  };

  A.scrollRibbonToActive = function () {
    const box = $('moveRibbon');
    const el = box.querySelector('.move-token.active');
    if (!el) return;
    const br = box.getBoundingClientRect(), er = el.getBoundingClientRect();
    const delta = (er.left - br.left) - (box.clientWidth / 2 - el.clientWidth / 2);
    if (Math.abs(delta) > 12) box.scrollLeft += delta;
  };

  /* ---------- 胜率条 ---------- */
  A.renderGauge = function () {
    const snap = A.currentSnap();
    let ev = state.evals[state.cursor];
    if (!ev || ev.key !== snap.key) ev = A.makeQuickEval(snap);
    const wr = A.clamp(ev.blackWinrate, 0, 1);
    const fill = $('evalGaugeFill');
    const badge = $('evalBadge');
    const term = A.getTerminalInfo();
    if (fill) fill.style.height = (wr * 100).toFixed(1) + '%';
    const gaugeEl = $('evalGauge');
    if (gaugeEl) gaugeEl.style.setProperty('--wr', (wr * 100).toFixed(1) + '%');
    const blackAhead = wr >= 0.5;
    const pct = Math.round((blackAhead ? wr : 1 - wr) * 100);
    if (badge) {
      badge.textContent = (blackAhead ? '黑' : '白') + ' ' + pct + '%';
      badge.className = 'gauge-value ' + (blackAhead ? 'black' : 'white');
      badge.title = '黑方胜率估算 ' + (wr * 100).toFixed(1) + '% · ' + (term && term.reason === 'score' ? term.label : A.formatLead(ev.blackLead, ev));
    }
    const gauge = $('evalGauge');
    if (gauge) gauge.title = '黑方胜率估算 ' + (wr * 100).toFixed(1) + touched(ev);
  };
  function touched(ev) { return ev.precise ? '' : '（快速估算，待复盘细化）'; }

  /* ---------- 页签 / 按钮 / 引擎状态 ---------- */
  A.renderSideTabs = function () {
    const snap = A.currentSnap();
    const tabs = $('sideTabs').querySelectorAll('button');
    for (const b of tabs) {
      const side = Number(b.dataset.side);
      b.classList.toggle('active', side === state.activeSide);
      b.classList.toggle('is-turn', side === snap.toPlay);
      b.setAttribute('aria-selected', side === state.activeSide ? 'true' : 'false');
    }
  };

  A.renderControls = function () {
    const snap = A.currentSnap();
    const term = A.getTerminalInfo();
    const atEnd = state.cursor === state.moves.length;
    const aiTurn = atEnd && !term && A.aiSide() === snap.toPlay;
    const undo = $('btnUndo'), pass = $('btnPass'), resign = $('btnResign');
    if (undo) undo.disabled = state.moves.length === 0 || (state.mode !== 'pvp' && A.humanSide() === WHITE && state.moves.length <= 1 && (state.setup.black || []).length === 0 && (state.setup.white || []).length === 0);
    if (pass) pass.disabled = !!term || !atEnd || aiTurn || state.aiThinking;
    if (resign) resign.disabled = !!term || !atEnd;
    const t = $('btnTerritory'), n = $('btnNumbers');
    if (t) t.setAttribute('aria-pressed', state.showTerritory ? 'true' : 'false');
    if (n) n.setAttribute('aria-pressed', state.showNumbers ? 'true' : 'false');
    const ms = $('modeSelect'), ls = $('levelSelect');
    if (ms && document.activeElement !== ms) ms.value = state.mode;
    if (ls && document.activeElement !== ls) ls.value = state.level;
  };

  A.renderEnginePill = function () {
    const pill = $('enginePill'), text = $('enginePillText');
    if (!pill || !text) return;
    const backend = A.effectiveBackend ? A.effectiveBackend() : 'local';
    const busy = A.pendingEngine.size > 0 || (state.katagoPendingCount || 0) > 0 || state.aiThinking || state.review.active;
    pill.classList.toggle('busy', busy);
    pill.classList.toggle('kata', backend === 'katago');
    if (backend === 'katago') {
      const kg = (state.health && state.health.katago) || {};
      const model = kg.model ? String(kg.model).replace(/\.(bin\.gz|bin|txt\.gz)$/i, '') : '';
      if (busy) text.textContent = 'KataGo 分析中…';
      else text.textContent = 'KataGo 已就绪' + (model ? ' · ' + model : '');
      pill.title = '当前引擎后端：KataGo 官方开源分析引擎（GitHub lightvector/KataGo）；胜率曲线其余局面仍由本地轻量引擎逐步补齐';
    } else {
      if (busy) text.textContent = '本地引擎计算中…';
      else text.textContent = A.isFakeWorker() ? '本地引擎 · 兼容模式' : '本地引擎就绪';
      pill.title = '当前引擎后端：浏览器内本地轻量引擎（离线可用；可在「最佳走法」右上角切换到 KataGo，如已安装）';
    }
  };

  /* ---------- 汇总渲染 ---------- */
  A.renderBoardChrome = function () {
    A.renderBoardBg();
    A.renderPlayers();
    A.renderStones();
    A.renderGhost();
    A.renderTerritory();
    A.renderCandidateMarkers();
    A.renderReviewChip();
    A.renderResultOverlay();
    A.renderRibbon();
    A.renderGauge();
    A.renderSideTabs();
    A.renderControls();
    A.renderEnginePill();
  };

  A.renderAll = function () {
    A.syncEvals();
    A.refreshQualityCache();
    A.renderBoardChrome();
    if (typeof A.renderQualitySummary === 'function') A.renderQualitySummary();
    if (typeof A.renderChart === 'function') A.renderChart();
    if (typeof A.renderBackendTabs === 'function') A.renderBackendTabs();
    if (typeof A.renderBestMoves === 'function') A.renderBestMoves();
    if (typeof A.renderCoachLocalIfNeeded === 'function') A.renderCoachLocalIfNeeded();
    A.scrollRibbonToActive();
  };
})();
