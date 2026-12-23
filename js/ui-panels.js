/* 鲸弈 · 界面渲染：局势曲线、最佳走法、质量统计、鲸鱼娘教练、棋谱库/对话列表 */
(function () {
  'use strict';
  const A = window.JY, G = A.G, $ = A.$, state = A.state;
  const BLACK = A.BLACK, WHITE = A.WHITE;

  /* ======================================================================
   * 局势曲线（纵轴：黑方胜率，顶部 100% 黑优，底部 0% 白优）
   * ==================================================================== */
  const C = { W: 520, H: 184, L: 38, R: 514, T: 14, B: 142 };
  const chartState = { pts: [], hover: -1 };
  A.chartState = chartState;

  function xOf(i, n) { return n <= 0 ? (C.L + C.R) / 2 : C.L + (i / n) * (C.R - C.L); }
  function yOf(wr) { return C.T + (1 - A.clamp(wr, 0, 1)) * (C.B - C.T); }

  A.renderChart = function () {
    const svg = $('evalChart');
    const n = state.moves.length;
    const size = state.size;
    let defs = '<defs>' +
      '<linearGradient id="wrArea" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#1d323c" stop-opacity=".46"/>' +
      '<stop offset=".5" stop-color="#6e8087" stop-opacity=".13"/>' +
      '<stop offset="1" stop-color="#d6a444" stop-opacity=".42"/>' +
      '</linearGradient>' +
      '<linearGradient id="wrLine" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#13242c"/><stop offset=".5" stop-color="#1b7b8c"/><stop offset="1" stop-color="#c38f39"/>' +
      '</linearGradient></defs>';

    // 网格与纵轴标签
    let grid = '';
    const ticks = [1, 0.75, 0.5, 0.25, 0];
    const labels = ['黑 100', '75', '50%', '25', '白 0'];
    for (let k = 0; k < ticks.length; k++) {
      const y = yOf(ticks[k]);
      const center = ticks[k] === 0.5;
      grid += '<line x1="' + C.L + '" y1="' + y + '" x2="' + C.R + '" y2="' + y + '" stroke="' + (center ? 'rgba(21,38,45,.22)' : 'rgba(21,38,45,.08)') + '" stroke-width="' + (center ? 1.2 : 1) + '"' + (center ? ' stroke-dasharray="3 4"' : '') + '/>';
      grid += '<text x="' + (C.L - 7) + '" y="' + (y + 3.2) + '" text-anchor="end" font-size="8.6" font-weight="' + (center ? '700' : '500') + '" fill="' + (center ? '#5d6e73' : '#8b989a') + '">' + labels[k] + '</text>';
    }

    // 数据点
    const pts = [];
    const wrs = [];
    for (let i = 0; i <= n; i++) {
      const e = state.evals[i];
      const wr = A.clamp(e ? e.blackWinrate : 0.5, 0, 1);
      wrs.push(wr);
      pts.push({ x: xOf(i, n), y: yOf(wr), wr: wr });
    }
    let area = '', line = '', dots = '', markers = '';
    if (n > 0) {
      const up = pts.map(function (p, i) { return (i === 0 ? 'M' : 'L') + p.x.toFixed(2) + ' ' + p.y.toFixed(2); }).join(' ');
      area += '<path d="' + up + ' L ' + pts[n].x.toFixed(2) + ' ' + C.B + ' L ' + pts[0].x.toFixed(2) + ' ' + C.B + ' Z" fill="url(#wrArea)"/>';
      line += '<path d="' + up + '" fill="none" stroke="url(#wrLine)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>';
    }
    if (n <= 48) {
      for (let i = 0; i <= n; i++) {
        const p = pts[i];
        dots += '<circle cx="' + p.x.toFixed(2) + '" cy="' + p.y.toFixed(2) + '" r="' + (i === 0 || i === n ? 2.6 : 2) + '" fill="' + (p.wr >= 0.5 ? '#22363f' : '#b98431') + '" stroke="#fffdf8" stroke-width="1"/>';
      }
    }
    const qualities = state.qualityCache.list || [];
    for (let i = 1; i <= n; i++) {
      const q = qualities[i];
      if (!q) continue;
      const p = pts[i];
      if (q.key === 'blunder') markers += '<circle cx="' + p.x.toFixed(2) + '" cy="' + p.y.toFixed(2) + '" r="5.4" fill="none" stroke="' + (q.color === BLACK ? '#d04437' : '#d04437') + '" stroke-width="2"/><circle cx="' + p.x.toFixed(2) + '" cy="' + p.y.toFixed(2) + '" r="2" fill="#d04437"/>';
      else if (q.key === 'inaccuracy') markers += '<circle cx="' + p.x.toFixed(2) + '" cy="' + p.y.toFixed(2) + '" r="4.6" fill="none" stroke="#e0912b" stroke-width="1.8"/>';
      else if (q.key === 'best') markers += '<circle cx="' + p.x.toFixed(2) + '" cy="' + p.y.toFixed(2) + '" r="2.4" fill="#e3a73e" stroke="#fffdf8" stroke-width=".9"/>';
    }

    // 当前手标记
    const cur = pts[Math.min(state.cursor, n)] || pts[0];
    let current = '';
    if (cur) {
      current += '<line x1="' + cur.x.toFixed(2) + '" y1="' + C.T + '" x2="' + cur.x.toFixed(2) + '" y2="' + C.B + '" stroke="rgba(17,106,120,.42)" stroke-width="1" stroke-dasharray="2 3"/>';
      current += '<circle cx="' + cur.x.toFixed(2) + '" cy="' + cur.y.toFixed(2) + '" r="5" fill="#fffdf8" stroke="#116a78" stroke-width="2.4"/>';
    }
    const hover = '<line id="chartHoverLine" x1="0" y1="' + C.T + '" x2="0" y2="' + C.B + '" stroke="rgba(21,38,45,.35)" stroke-width="1" stroke-dasharray="2 3" opacity="0"/>';

    // 横轴标签
    let xlabels = '';
    if (n > 0) {
      const step = n <= 10 ? 2 : n <= 24 ? 5 : n <= 60 ? 10 : 20;
      const marks = [0];
      for (let i = step; i < n; i += step) marks.push(i);
      if (marks[marks.length - 1] !== n) marks.push(n);
      for (const i of marks) {
        const x = xOf(i, n);
        const anchor = i === 0 ? 'start' : (i === n ? 'end' : 'middle');
        xlabels += '<text x="' + x.toFixed(1) + '" y="' + (C.H - 10) + '" text-anchor="' + anchor + '" font-size="9" fill="#8b989a">' + (i === 0 ? '开局' : '第 ' + i + ' 手') + '</text>';
      }
    }
    let hint = '';
    if (n === 0) {
      hint = '<text x="' + ((C.L + C.R) / 2) + '" y="' + (C.B - 22) + '" text-anchor="middle" font-size="10.5" fill="#8b989a">落子之后，胜率曲线会在这里展开</text>';
    }
    svg.innerHTML = defs + grid + area + line + dots + markers + current + hover + hint + xlabels;

    chartState.pts = pts;
    if (chartState.hover >= 0 && chartState.hover <= n) A.updateChartHover(chartState.hover);
    else A.hideChartTip();
  };

  A.chartIndexAt = function (clientX) {
    const svg = $('evalChart');
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return -1;
    const vx = (clientX - rect.left) / rect.width * C.W;
    const n = state.moves.length;
    if (n === 0) return 0;
    const t = (vx - C.L) / (C.R - C.L);
    return A.clamp(Math.round(t * n), 0, n);
  };

  A.updateChartHover = function (idx) {
    const n = state.moves.length;
    if (idx < 0 || idx > n) { A.hideChartTip(); return; }
    chartState.hover = idx;
    const svg = $('evalChart'), wrap = $('chartWrap'), tip = $('chartTip');
    const line = svg.querySelector('#chartHoverLine');
    const pt = chartState.pts[idx];
    if (!pt) { A.hideChartTip(); return; }
    if (line) {
      line.setAttribute('x1', pt.x.toFixed(2)); line.setAttribute('x2', pt.x.toFixed(2));
      line.setAttribute('opacity', '1');
    }
    const e = state.evals[idx];
    const wr = e ? e.blackWinrate : 0.5;
    let html = '<strong>' + (idx === 0 ? '开局' : '第 ' + idx + ' 手') + '</strong>';
    if (idx > 0) {
      const m = state.moves[idx - 1];
      html += '<span class="tip-line">' + (m.color === BLACK ? '黑' : '白') + ' ' + (m.pass ? '停一手' : m.coord) + '</span>';
    }
    html += '<span class="tip-line"><span class="' + (wr >= 0.5 ? 'tip-black' : 'tip-white') + '">黑方胜率 ' + (wr * 100).toFixed(1) + '%</span> · ' + A.escapeHtml(A.formatLead(e ? e.blackLead : 0, e)) + '</span>';
    if (idx > 0 && state.qualityCache && state.qualityCache.list[idx]) {
      const q = state.qualityCache.list[idx];
      html += '<span class="tip-line">评价：' + q.label + (q.loss > 0.005 ? '（约损失 ' + (q.loss * 100).toFixed(1) + '%）' : '') + (q.approx ? ' · 估算' : '') + '</span>';
    }
    tip.innerHTML = html;
    tip.hidden = false;
    const pct = A.clamp(pt.x / C.W * 100, 18, 82);
    tip.style.left = pct.toFixed(1) + '%';
    tip.style.top = pt.y < 86 ? '66px' : '6px';
    void wrap;
  };

  A.hideChartTip = function () {
    const tip = $('chartTip');
    if (tip) tip.hidden = true;
    const svg = $('evalChart');
    const line = svg ? svg.querySelector('#chartHoverLine') : null;
    if (line) line.setAttribute('opacity', '0');
    chartState.hover = -1;
  };

  /* ======================================================================
   * 着法质量统计
   * ==================================================================== */
  A.renderQualitySummary = function () {
    const box = $('qualitySummary');
    if (!box) return;
    const n = state.moves.length;
    if (!n) { box.innerHTML = '<span class="q-chip quiet">落子后显示双方着法质量统计（最佳 / 好棋 / 失误 / 漏着）</span>'; return; }
    const s = state.qualityCache.summary;
    const html = [BLACK, WHITE].map(function (c) {
      const st = s[c];
      const dot = c === BLACK ? 'ink' : 'gold';
      return '<span class="q-chip" title="随复盘计算逐步校准：最佳=与本地引擎候选首选一致">' +
        '<b><i class="lg-dot ' + dot + '"></i>' + A.sideName(c) + '</b>' +
        '<span class="q-stat best"><i></i>最佳 <span>' + st.best + '</span></span>' +
        '<span class="q-stat good"><i></i>好棋 <span>' + st.good + '</span></span>' +
        '<span class="q-stat inaccuracy"><i></i>失误 <span>' + st.inaccuracy + '</span></span>' +
        '<span class="q-stat blunder"><i></i>漏着 <span>' + st.blunder + '</span></span>' +
        '</span>';
    }).join('');
    box.innerHTML = html;
  };

  /* ======================================================================
   * 最佳走法（黑方 / 白方 A B C 候选）
   * ==================================================================== */
  function skeletonRows() {
    let html = '';
    for (let i = 0; i < 3; i++) {
      html += '<div class="move-row skeleton"><span class="sk sk-rank"></span><div class="sk-main"><span class="sk sk-line1"></span><span class="sk sk-line2"></span></div><span class="sk sk-pill"></span><span class="sk sk-play"></span></div>';
    }
    return html;
  }
  A.skeletonRows = skeletonRows;

  function emptyHtml(title, sub) {
    return '<div class="best-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12h8M12 8v8"/></svg><div><strong>' + A.escapeHtml(title) + '</strong>' + A.escapeHtml(sub || '') + '</div></div>';
  }

  function notPlayableReason(side, snap) {
    if (A.getTerminalInfo()) return '对局已结束';
    if (side !== snap.toPlay) return '当前轮到' + A.sideName(snap.toPlay) + '行棋';
    if (state.aiThinking && state.cursor === state.moves.length && snap.toPlay === A.aiSide()) return '电脑正在思考';
    if (state.mode !== 'pvp' && side === A.aiSide()) return '这是电脑的回合';
    return '';
  }

  A.renderBackendTabs = function () {
    const box = $('backendTabs');
    if (!box) return;
    const kg = (state.health && state.health.katago) || {};
    const can = !!(state.health && state.health.proxy && kg.available);
    const eff = A.effectiveBackend();
    const btns = box.querySelectorAll('button');
    for (const btn of btns) {
      const b = btn.dataset.backend;
      btn.classList.toggle('active', b === eff);
      if (b === 'katago') {
        btn.disabled = !can;
        btn.title = can
          ? 'KataGo 官方开源引擎（' + (kg.model || '已安装') + '）· 当前每步 ' + A.katagoVisits() + ' visits；点击切换'
          : '未检测到 KataGo 后端：运行 node tools/setup-katago.js 并重启服务（也可在设置里查看状态）；本地轻量引擎仍可使用';
      } else {
        btn.title = '浏览器内本地轻量引擎（离线可用、响应快）';
      }
    }
  };

  A.renderBestMoves = function () {
    const snap = A.currentSnap();
    const side = state.activeSide;
    const isTurn = snap.toPlay === side;
    const term = A.getTerminalInfo();
    const list = $('bestList');
    const meta = $('bestMetaText'), hint = $('bestHintText'), note = $('bestSideNote');
    A.renderSideTabs();
    A.renderBackendTabs();

    if (term) {
      meta.textContent = '对局已结束';
      hint.textContent = '';
      note.textContent = '';
      list.innerHTML = emptyHtml('本局已结束', term.label + ' · 可以点击上方「查看复盘」研究局面，或开始新对局。');
      return;
    }
    if (A.isAiThinkingDisplay(side)) {
      const kataThinking = A.backendForSide(snap, side) === 'katago';
      meta.textContent = (kataThinking ? 'KataGo 正在为电脑思考' : '电脑思考中') + '（' + A.LEVEL_NAMES[state.level] + '）…';
      hint.textContent = kataThinking ? 'KataGo' : '';
      note.textContent = '';
      list.innerHTML = skeletonRows();
      return;
    }
    const entry = A.activeEntry(side);
    if (!entry || entry.status === 'loading') {
      const loadingKata = (entry && entry.backend === 'katago') || (!entry && isTurn && A.effectiveBackend() === 'katago');
      meta.textContent = loadingKata
        ? 'KataGo 正在分析' + A.sideName(side) + '候选着法…' + (state.health && state.health.katago && state.health.katago.ready ? '' : '（首次加载模型可能稍慢）')
        : '正在计算' + A.sideName(side) + '候选着法…';
      hint.textContent = loadingKata ? 'KataGo' : '';
      note.textContent = '';
      list.innerHTML = skeletonRows();
      return;
    }
    if (entry.status === 'error') {
      meta.textContent = (entry.backend === 'katago' ? 'KataGo 分析失败' : '分析出现了一点问题');
      hint.textContent = '';
      note.textContent = '';
      list.innerHTML = '<div class="best-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/></svg><div><strong>候选着法计算失败</strong>' + A.escapeHtml(entry.error || '请稍后重试') + ' <button class="lib-btn primary" type="button" data-retry="1">重新计算</button></div></div>';
      return;
    }
    const res = entry.result;
    const isKata = res && res.backend === 'katago';
    if (!res) { list.innerHTML = emptyHtml('暂无候选着法', '请稍后重试。'); return; }
    if (res.passOnly || !res.moves || !res.moves.length) {
      meta.textContent = (isTurn ? '轮到' : '假设') + A.sideName(side) + '行棋 · 建议停一手';
      hint.textContent = isTurn ? '当前行棋方' : '研究参考';
      note.textContent = '';
      list.innerHTML = emptyHtml('建议停一手', '棋盘上暂时没有值得落子的点，停一手把选择权交给对方。');
      return;
    }

    if (isKata) {
      meta.textContent = 'KataGo · ' + (isTurn ? '轮到' : '假设') + A.sideName(side) + '行棋 · 访问 ' + res.simulations + ' 次 · ' + res.timeMs + ' ms' + (res.model ? ' · ' + res.model : '');
      hint.textContent = isTurn ? 'KataGo 首选' : '研究视角';
    } else {
      meta.textContent = (isTurn ? '轮到' : '假设') + A.sideName(side) + '行棋 · 模拟 ' + res.simulations + ' 次 · ' + res.timeMs + ' ms' + (res.aborted ? ' · 限时估算' : '') + (res.book && res.book.hit ? ' · 101布局库' : '');
      hint.textContent = isTurn ? '当前行棋方' : '研究视角';
    }
    const reason = notPlayableReason(side, snap);
    const playable = !reason;
    note.textContent = isTurn ? (playable ? '' : reason) : (isKata ? '' : '假设先行 · 仅供研究');

    const moves = res.moves.slice(0, 3);
    let html = '';
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const rank = A.LETTERS[i];
      const coord = m.pass ? '停一手' : m.coord;
      const pillClass = side === BLACK ? 'black' : 'white';
      const wr = (m.winrateForSide * 100).toFixed(1);
      const pillText = (side === BLACK ? '黑 ' : '白 ') + wr + '%';
      const unit = isKata ? '访问' : '模拟';
      const pillTitle = (isKata ? 'KataGo 黑方胜率 ' : '黑方胜率估算 ') + (m.blackWinrate * 100).toFixed(1) + '% · ' + A.formatLead(m.blackLead, null) + ' · ' + unit + ' ' + m.sims + ' 次';
      const loss = m.scoreLoss > 0.0015 ? '<span class="loss-badge">−' + (m.scoreLoss * 100).toFixed(1) + '%</span>' : '';
      const pv = A.formatLead(m.blackLead, null) + ' · ' + unit + ' ' + m.sims + ' 次' + (m.captured ? ' · 可提 ' + m.captured + ' 子' : '');
      const captured = m.captured ? '<span class="move-capture">提 ' + m.captured + '</span>' : '';
      let bookBadge = '';
      if (!m.pass && m.bookPct > 0) {
        const pct = m.bookPct * 100;
        const pctTxt = pct >= 1 ? pct.toFixed(0) + '%' : pct.toFixed(1) + '%';
        bookBadge = '<span class="move-book" title="101围棋「布局研究」：此局面下该着法出现频率约 ' + pct.toFixed(1) + '%（样本 ' + (m.bookCount || 0) + ' 盘次）">谱 ' + pctTxt + '</span>';
      }
      const title = playable ? (m.pass ? '点击 ▶ 停一手' : '点击 ▶ 走出 ' + coord) : '悬停预览候选点 · ' + reason;
      html += '<div class="move-row" data-rank="' + rank + '" data-idx="' + m.idx + '" data-pass="' + (m.pass ? '1' : '0') + '" data-side="' + side + '" data-rank-index="' + i + '" title="' + A.escapeHtml(title) + '">' +
        '<span class="move-rank">' + rank + '</span>' +
        '<div class="move-main">' +
        '<div class="move-notation">' + coord + captured + '<span class="move-tag">' + A.escapeHtml(m.tag || '行棋') + '</span>' + bookBadge + loss + '</div>' +
        '<div class="move-pv">' + A.escapeHtml(pv) + '</div>' +
        '</div>' +
        '<span class="score-pill ' + pillClass + '" title="' + A.escapeHtml(pillTitle) + '">' + pillText + '</span>' +
        '<button class="play-btn" type="button" data-play="1"' + (playable ? '' : ' disabled') + ' title="' + A.escapeHtml(reason || (m.pass ? '停一手' : '走出 ' + coord)) + '" aria-label="' + (m.pass ? '停一手' : '走出 ' + coord) + '">' +
        '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.4 1.4 10 6l-7.6 4.6Z"/></svg></button>' +
        '</div>';
    }
    list.innerHTML = html;
  };

  /* ======================================================================
   * 鲸鱼娘教练：徽标、气泡、本地提示
   * ==================================================================== */
  A.renderCoachBadge = function () {
    const badge = $('coachBadge');
    if (!badge) return;
    const status = A.getApiStatusFor(state.settings);
    badge.classList.remove('api', 'loading');
    let txt = '本地提示';
    if (state.apiLoading) {
      txt = 'AI 思考中';
      badge.classList.add('loading');
      if (status.ready) badge.classList.add('api');
    } else if (status.ready) {
      txt = 'AI 已连接';
      badge.classList.add('api');
    }
    badge.innerHTML = '<i></i>' + txt;
  };

  A.setCoachMood = function (mood) {
    state.coachMood = mood || 'normal';
    const card = $('coachCard');
    if (card) card.dataset.mood = state.coachMood;
  };

  A.setCoachTyping = function (label) {
    const el = $('coachText');
    if (!el) return;
    el.innerHTML = '<span class="typing-line">' + A.escapeHtml(label || '小鲸正在摆棋思考') + ' <span class="typing-dots"><i></i><i></i><i></i></span></span>';
    el.scrollTop = 0;
    A.setCoachMood('thinking');
  };

  A.setCoachMessage = function (text, opts) {
    opts = opts || {};
    const el = $('coachText');
    if (!el) return;
    el.innerHTML = A.renderMarkdown(text);
    el.scrollTop = 0;
    if (opts.mood) A.setCoachMood(opts.mood);
    if (opts.source) state.coachMode = opts.source;
    A.renderCoachBadge();
  };

  A.setApiLoading = function (flag) {
    state.apiLoading = !!flag;
    const btn = $('btnAiReview');
    if (btn) btn.disabled = !!flag;
    A.renderCoachBadge();
    if (flag) A.setCoachTyping('小鲸正在摆棋思考');
  };

  function reliableLastQuality(n) {
    const before = state.evals[n - 1], after = state.evals[n];
    return !!(before && after && before.precise && after.precise && before.source !== 'quick');
  }

  A.updateCoachLocal = function () {
    if (state.apiLoading) return;
    const snap = A.currentSnap();
    const term = A.getTerminalInfo();
    const moves = state.moves, n = moves.length;
    const side = snap.toPlay, sideNm = A.sideName(side);

    if (state.cursor < moves.length) {
      A.setCoachMessage('我们在回看第 **' + state.cursor + '** 手之后的局面（轮到' + sideNm + '）。点棋盘上的「回到最新」可以继续对弈，也可以点曲线或棋谱跳到任意一手；直接在这个局面落子会开启新变化。', { mood: 'normal', source: 'local' });
      return;
    }
    if (term) {
      let msg, mood = 'normal';
      if (term.reason === 'score') {
        msg = '终局啦！**' + term.label + '**。黑方 ' + term.score.black + ' 目，白方 ' + term.score.white + ' 目（白含贴目 ' + G.formatKomi(state.komi) + '）。点「查看复盘」可以看完整胜率曲线，也别忘了把疑问丢给 AI 教练哦～';
        const human = A.humanSide();
        if (human) { if (term.winner === human) { mood = 'happy'; msg = '赢啦！**' + term.label + '**。黑方 ' + term.score.black + ' 目，白方 ' + term.score.white + ' 目（白含贴目 ' + G.formatKomi(state.komi) + '）。下得漂亮，也要记得复盘自己的小失误呀～'; } else if (term.winner) { mood = 'worried'; } }
      } else if (term.reason === 'resign') {
        msg = '对局结束：**' + term.label + '**。认输也是围棋的一部分，复盘一下从哪里开始难受，下次就能多撑好多手！';
      } else {
        msg = '对局结束：**' + term.label + '**。点「查看复盘」可以继续研究局面。';
      }
      A.setCoachMessage(msg, { mood: mood, source: 'local' });
      return;
    }
    if (A.isAiThinkingDisplay(side)) {
      A.setCoachMessage('小鲸的棋手正在认真思考…（' + A.LEVEL_NAMES[state.level] + '）稍等一下哦。', { mood: 'thinking', source: 'local' });
      return;
    }
    if (n === 0) {
      const opening = state.size === 19
        ? '开局啦！19 路棋盘很大，先占角（星位或小目），再守角或挂角。'
        : state.size === 13
          ? '开局啦！13 路棋盘节奏更快，角部价值很高，先占星位或小目再展开。'
          : '开局啦！9 路棋盘节奏很快，角部和天元都很重要，战斗往往很早就开始。';
      const studyHint = state.size === 19 ? '想学开局可到「导入」看 **101 布局研究** 的 13 类布局、52 局职业棋谱。' : '';
      A.setCoachMessage(opening + '候选点会用 **A / B / C** 标在棋盘上；' + studyHint, { mood: 'happy', source: 'local' });
      return;
    }

    const q = state.qualityCache.list[n];
    const last = moves[n - 1];
    const reliable = reliableLastQuality(n);
    const atari = A.findAtariGroups(snap.board, state.size, side);
    const entry = A.activeEntry(side);
    const res = entry && entry.status === 'ready' ? entry.result : null;
    const top = res && res.moves && res.moves.length ? res.moves[0] : null;

    if (reliable && q && (q.key === 'blunder' || q.key === 'inaccuracy') && last.color !== A.aiSide()) {
      const prevEval = state.evals[n - 1];
      const hasBest = prevEval && prevEval.bestIdx !== null && prevEval.bestIdx !== undefined && ((last.pass && prevEval.bestIdx !== -1) || (!last.pass && prevEval.bestIdx !== last.idx));
      const prevSrc = prevEval && prevEval.source === 'katago' ? 'KataGo' : '本地引擎';
      const bestTxt = hasBest && prevEval.bestCoord ? prevSrc + '上一手更推荐 **' + prevEval.bestCoord + '**。' : '';
      A.setCoachMessage('这手 **' + (last.pass ? '停一手' : last.coord) + '** 大约亏了 **' + (q.loss * 100).toFixed(1) + '%** 的胜率，有点可惜… ' + bestTxt + '别灰心，先把这盘下完，赛后我们一起复盘！', { mood: 'worried', source: 'local' });
      return;
    }
    if (atari.count > 0) {
      const extra = top ? '候选 **' + top.coord + '**（' + top.tag + '）可以考虑，但落子前一定先算清气的长短。' : '';
      A.setCoachMessage('注意！' + sideNm + '有 **' + atari.count + '** 块棋只剩一口气了（共 ' + atari.stones + ' 子）。先看能不能提掉对方、救出自己或弃子取势，别让对手先动手。' + extra, { mood: 'worried', source: 'local' });
      return;
    }
    if (reliable && q && q.key === 'best' && last.color !== A.aiSide()) {
      const ev = state.evals[n];
      const leadTxt = ev ? A.formatLead(ev.blackLead, ev) : '';
      const beforeSrc = state.evals[n - 1] && state.evals[n - 1].source === 'katago' ? 'KataGo' : '本地引擎';
      A.setCoachMessage('漂亮！**' + (last.pass ? '停一手' : last.coord) + '** 正是' + beforeSrc + '的候选首选' + (leadTxt ? '，现在' + leadTxt : '') + '。保持这种“先想对方最强应手”的习惯～', { mood: 'happy', source: 'local' });
      return;
    }
    if (top) {
      const wr = (top.winrateForSide * 100).toFixed(1);
      const lead = A.formatLead(top.blackLead, null);
      const srcLabel = res && res.backend === 'katago' ? 'KataGo' : '本地引擎';
      if (top.tag === '提子') {
        A.setCoachMessage('机会来啦！轮到' + sideNm + '，' + srcLabel + '候选 **' + top.coord + '** 可以提子（胜率约 ' + wr + '%）。吃子前也顺手确认一下自己的棋有没有危险哦。', { mood: 'happy', source: 'local' });
        return;
      }
      const viewNote = state.activeSide === side ? '' : '（当前看的是' + A.sideName(state.activeSide) + '的研究视角～）';
      const bookTxt = top.bookPct > 0 ? '；101 布局研究库中此局面该着出现约 ' + (top.bookPct * 100).toFixed(1) + '%' : '';
      A.setCoachMessage('轮到' + sideNm + '。' + srcLabel + '首选 **' + top.coord + '**（' + top.tag + '，' + sideNm + '胜率约 ' + wr + '%' + (lead ? '，' + lead : '') + bookTxt + '）。' + viewNote + '可以点 ▶ 落子，或把鼠标移到候选点上预览参考变化。', { mood: 'normal', source: 'local' });
      return;
    }
    const waitingKata = A.backendForSide(snap, side) === 'katago';
    A.setCoachMessage(waitingKata
      ? '轮到' + sideNm + '。KataGo 正在分析当前局面，CPU 后端首次计算可能要几秒，稍等一下～'
      : '轮到' + sideNm + '。小鲸正在用本地引擎计算候选点，稍等一下～', { mood: 'thinking', source: 'local' });
  };

  A.renderCoachLocalIfNeeded = function () {
    if (state.coachMode === 'local' && !state.apiLoading) A.updateCoachLocal();
    else A.renderCoachBadge();
  };

  /* ======================================================================
   * 对话记录 / 棋谱库列表
   * ==================================================================== */
  A.renderChatLog = function () {
    const box = $('chatLogList');
    if (!box) return;
    if (!state.chatLog.length) {
      box.innerHTML = '<div class="empty-state"><div class="big">还没有对话</div>点「AI 复盘建议」或输入问题，小鲸会把回答记录在这里。</div>';
      return;
    }
    box.innerHTML = state.chatLog.map(function (m) {
      return '<div class="chat-msg ' + (m.who === 'user' ? 'user' : 'assistant') + '"><span class="chat-who">' + (m.who === 'user' ? '我' : '小鲸') + '</span>' + A.renderMarkdown(m.text) + '</div>';
    }).join('');
    box.scrollTop = box.scrollHeight;
  };

  A.formatSavedDate = function (ts) {
    try {
      const d = new Date(ts);
      const p = function (n) { return String(n).padStart(2, '0'); };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    } catch (e) { return ''; }
  };

  A.renderLibraryList = function () {
    const list = A.loadLibrary();
    const box = $('libraryList');
    $('librarySummary').textContent = '共 ' + list.length + ' 局';
    $('libraryCount').textContent = list.length;
    if (!list.length) {
      box.innerHTML = '<div class="empty-state"><div class="big">棋谱库还是空的</div>下完一盘棋后点「保存」，或点右上角「导入新棋谱」载入 SGF 文件。</div>';
      return;
    }
    box.innerHTML = list.map(function (item) {
      const rec = item.record || {};
      const meta = rec.meta || {};
      const resultTxt = G.resultLabel(meta.result || '*');
      const n = rec.moves ? rec.moves.length : 0;
      const dateTxt = item.savedAt ? A.formatSavedDate(item.savedAt) : (meta.date || '');
      return '<div class="lib-item" data-id="' + A.escapeHtml(item.id) + '">' +
        '<span class="lib-icon">谱</span>' +
        '<div class="lib-main"><div class="lib-title">' + A.escapeHtml(meta.title || item.title || '未命名对局') + '</div>' +
        '<div class="lib-meta">' + (rec.size || 19) + ' 路 · 贴 ' + G.formatKomi(rec.komi === undefined ? 7.5 : rec.komi) + ' 目 · ' + n + ' 手 · ' + resultTxt + ' · 黑 ' + A.escapeHtml(meta.black || '黑方') + ' / 白 ' + A.escapeHtml(meta.white || '白方') + ' · ' + A.escapeHtml(dateTxt) + '</div></div>' +
        '<div class="lib-actions">' +
        '<button class="lib-btn primary" type="button" data-lib-action="load">载入复盘</button>' +
        '<button class="lib-btn" type="button" data-lib-action="sgf">SGF</button>' +
        '<button class="lib-btn" type="button" data-lib-action="json">JSON</button>' +
        '<button class="lib-btn danger" type="button" data-lib-action="delete">删除</button>' +
        '</div></div>';
    }).join('');
  };
})();
