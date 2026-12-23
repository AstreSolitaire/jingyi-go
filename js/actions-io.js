/* 鲸弈 · 棋谱导入导出、棋谱库、AI 教练对话、设置 */
(function () {
  'use strict';
  const A = window.JY, G = A.G, $ = A.$, state = A.state;
  const BLACK = A.BLACK, WHITE = A.WHITE;

  /* ======================================================================
   * SGF / JSON 导入
   * ==================================================================== */
  function parseNativeObject(obj) {
    if (!obj || typeof obj !== 'object' || (!Array.isArray(obj.moves) && obj.format !== 'jingyi-go-record')) {
      throw new Error('无法识别的 JSON 棋谱文件（需要鲸弈导出的 .jingyi.json）。');
    }
    const size = Number(obj.size || (obj.meta && obj.meta.size) || 19);
    if (G.VALID_SIZES.indexOf(size) < 0) throw new Error('棋谱的棋盘大小无效（仅支持 9 / 13 / 19 路）。');
    let komi = Number(obj.komi !== undefined ? obj.komi : (obj.meta && obj.meta.komi !== undefined ? obj.meta.komi : 7.5));
    if (!isFinite(komi)) komi = 7.5;
    const setup = obj.setup || {};
    const cleanSetup = { black: [], white: [] };
    for (const key of ['black', 'white']) {
      for (const p of (Array.isArray(setup[key]) ? setup[key] : [])) {
        if (p && isFinite(Number(p.x)) && isFinite(Number(p.y))) cleanSetup[key].push({ x: Number(p.x), y: Number(p.y) });
      }
    }
    const rawMoves = Array.isArray(obj.moves) ? obj.moves : [];
    const rep = G.replayGame({ size: size, komi: komi, setup: cleanSetup, moves: rawMoves });
    if (rep.errors.length) throw new Error(rep.errors[0] + '。请检查棋谱是否完整或符合围棋规则。');
    if (!rawMoves.length && !(cleanSetup.black.length + cleanSetup.white.length)) throw new Error('棋谱中没有可用的着法。');
    const m = obj.meta || {};
    const meta = { title: m.title || '', black: m.black || '', white: m.white || '', date: m.date || '', event: m.event || '' };
    const declared = String(m.result || '*');
    let endOverride = null;
    if (declared && declared !== '*' && declared !== '?' && !rep.ended) {
      endOverride = { winner: G.resultWinner(declared), result: declared, reason: 'record' };
    }
    return {
      size: size, komi: komi, setup: cleanSetup, rawMoves: rawMoves, rep: rep, meta: meta,
      storedEvals: Array.isArray(obj.evals) ? obj.evals : null, endOverride: endOverride, source: 'json'
    };
  }

  function parseImportText(text) {
    const trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!trimmed) throw new Error('请先粘贴棋谱内容，或选择一个棋谱文件。');
    if (trimmed.charAt(0) === '{') {
      let obj;
      try { obj = JSON.parse(trimmed); } catch (e) { throw new Error('JSON 格式无效：' + e.message); }
      return parseNativeObject(obj);
    }
    const parsed = G.parseSGF(trimmed);
    if (parsed.errors && parsed.errors.length) throw new Error(parsed.errors[0]);
    const rep = G.replayGame({ size: parsed.size, komi: parsed.komi, setup: parsed.setup, moves: parsed.moves });
    if (rep.errors.length) throw new Error(rep.errors[0] + '。请检查棋谱是否完整或符合围棋规则。');
    if (!parsed.moves.length && !((parsed.setup.black || []).length + (parsed.setup.white || []).length)) throw new Error('SGF 中没有可用的着法。');
    const m = parsed.meta || {};
    const meta = { title: m.title || '', black: m.black || '', white: m.white || '', date: m.date || '', event: m.event || '' };
    const declared = String(m.result || '*');
    let endOverride = null;
    if (declared && declared !== '*' && declared !== '?' && !rep.ended) {
      endOverride = { winner: G.resultWinner(declared), result: declared, reason: 'record' };
    }
    return {
      size: parsed.size, komi: parsed.komi, setup: { black: parsed.setup.black || [], white: parsed.setup.white || [] },
      rawMoves: parsed.moves, rep: rep, meta: meta, storedEvals: null, endOverride: endOverride, source: 'sgf'
    };
  }
  A.parseImportText = parseImportText;

  function applyImported(data) {
    A.cancelEngineRequests('suggest');
    A.cancelEngineRequests('ai');
    state.aiToken++;
    state.aiThinking = false;
    A.clearReviewQueue();
    clearTimeout(state.prefetchTimer);

    state.size = data.size; state.komi = data.komi;
    state.setup = { black: data.setup.black || [], white: data.setup.white || [] };
    state.moves = data.rep.moves.map(function (m) { return { color: m.color, x: m.x, y: m.y, pass: !!m.pass, idx: m.idx, coord: m.coord, sgf: m.sgf }; });
    state.snapshots = data.rep.snapshots;
    state.cursor = state.moves.length;
    state.endOverride = data.endOverride || null;
    // 导入的棋谱自动进入双人研究模式，方便自由回看与试下，不被电脑回合限制
    state.mode = 'pvp';
    state.meta = {
      title: data.meta.title || '导入棋谱', black: data.meta.black || '黑方', white: data.meta.white || '白方',
      date: data.meta.date || '', event: data.meta.event || ''
    };
    state.evals = [];
    A.syncEvals();
    if (data.storedEvals) {
      for (let i = 0; i < data.storedEvals.length && i < state.evals.length; i++) {
        const st = data.storedEvals[i], snap = state.snapshots[i];
        if (!st || snap.ended || st.key !== snap.key) continue;
        if (!st.precise || typeof st.blackWinrate !== 'number' || !isFinite(st.blackWinrate)) continue;
        state.evals[i] = {
          blackWinrate: A.clamp(st.blackWinrate, 0, 1),
          blackLead: isFinite(Number(st.blackLead)) ? Number(st.blackLead) : 0,
          bestIdx: (st.bestIdx === undefined ? null : st.bestIdx), bestCoord: st.bestCoord || '',
          precise: true, terminal: false, key: snap.key, source: 'stored'
        };
      }
    }
    state.suggestions = new Map();
    state.qualityCache = { list: [], summary: { 1: A.emptyQuality(), 2: A.emptyQuality() } };
    state.activeSide = A.currentSnap().toPlay;
    state.hoverCandIdx = null; state.pinnedCandIdx = null; state.hoverSquare = -1;
    state.overlayDismissed = false; state.animatePly = -1;
    state.showTerritory = false; state.showNumbers = false;
    state.suppressAiUntilMove = true; // 导入后先不自动替电脑落子，方便先复盘
    state.coachMode = 'local'; state.coachMood = 'normal';
    A.afterPositionChange();
  }
  A.applyImported = applyImported;

  A.openImportModal = function () {
    $('importError').hidden = true;
    $('dropHint').textContent = '支持 .sgf / .json，文件内容会填入下方文本框';
    $('fileInput').value = '';
    $('importText').value = '';
    if (typeof A.renderOpeningPicker === 'function') A.renderOpeningPicker();
    A.openModal('modalImport');
  };

  /* ---------- 内置：101 围棋「布局研究」精选棋谱 ---------- */
  A.openingCategoryId = 1;
  A.renderOpeningPicker = function () {
    const data = window.JY_OPENING_RESEARCH;
    const catsBox = $('openingCats'), gamesBox = $('openingGames'), src = $('openingSourceInfo');
    if (!catsBox || !gamesBox) return;
    if (!data || !Array.isArray(data.categories) || !data.categories.length) {
      catsBox.innerHTML = '';
      gamesBox.innerHTML = '<div class="opening-empty">未找到内置布局研究数据，可运行 node tools/scrape-101weiqi.js 重新生成。</div>';
      return;
    }
    if (!data.categories.some(function (c) { return c.id === A.openingCategoryId; })) A.openingCategoryId = data.categories[0].id;
    const totalGames = Object.keys(data.games || {}).length;
    if (src) src.textContent = '13 类布局 · ' + totalGames + ' 局职业对局示例（前 30 手） · 来源：101围棋网「布局研究」';
    catsBox.innerHTML = data.categories.map(function (c) {
      return '<button type="button" class="opening-cat' + (c.id === A.openingCategoryId ? ' active' : '') + '" data-cat="' + c.id + '" title="' + A.escapeHtml(c.name + ' · 栏目共 ' + (c.total || '?') + ' 局') + '">' + A.escapeHtml(c.name) + '</button>';
    }).join('');
    const cat = data.categories.find(function (c) { return c.id === A.openingCategoryId; });
    const rootHtml = cat.moves && cat.moves.length
      ? '<span class="opening-root">首着热门：' + cat.moves.slice(0, 3).map(function (m) { return A.escapeHtml(m.coord) + ' ' + (m.count || 0) + ' 盘'; }).join(' · ') + '</span>'
      : '';
    const ids = cat.gameIds || [];
    const gamesHtml = ids.map(function (id) {
      const g = data.games && data.games[id];
      if (!g) return '';
      return '<button type="button" class="opening-game" data-game="' + id + '">' +
        '<span class="og-players"><b>' + A.escapeHtml(g.black || '黑方') + '</b><i>vs</i><b>' + A.escapeHtml(g.white || '白方') + '</b></span>' +
        '<span class="og-title">' + A.escapeHtml(g.title || '') + '</span>' +
        '<span class="og-go">载入 →</span></button>';
    }).join('');
    gamesBox.innerHTML = '<div class="opening-games-head"><span>' + A.escapeHtml(cat.name) + ' · 栏目共 ' + (cat.total || '?') + ' 局</span>' + rootHtml + '</div>' +
      (gamesHtml || '<div class="opening-empty">该分类暂无示例对局。</div>');
  };

  A.selectOpeningCategory = function (id) {
    A.openingCategoryId = Number(id) || 1;
    A.renderOpeningPicker();
  };

  A.loadOpeningGame = function (gameId) {
    const data = window.JY_OPENING_RESEARCH;
    const game = data && data.games ? data.games[gameId] : null;
    if (!game) { A.toast('找不到这局布局研究棋谱'); return; }
    try {
      const cats = data.categories || [];
      const cat = cats.find(function (c) { return c.id === game.categoryId; });
      const raw = String(game.moves || '');
      const moves = [];
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const pt = G.sgfToPoint(19, raw.slice(i, i + 2));
        if (!pt) continue;
        moves.push({ color: moves.length % 2 === 0 ? 1 : 2, x: pt.x, y: pt.y, pass: false });
      }
      const dataObj = parseNativeObject({
        format: 'jingyi-go-record', size: 19, komi: 7.5, moves: moves, evals: [],
        meta: {
          title: game.title || ('布局研究 · ' + game.id), black: game.black || '黑方', white: game.white || '白方',
          result: '*', date: '', event: '101围棋 · 布局研究' + (cat ? ' · ' + cat.name : '')
        }
      });
      applyImported(dataObj);
      A.closeModal('modalImport');
      A.toast('已载入布局研究棋谱：' + (game.black || '黑方') + ' vs ' + (game.white || '白方') + (cat ? '（' + cat.name + '）' : ''));
    } catch (err) {
      A.toast('载入布局研究棋谱失败：' + (err.message || err));
    }
  };

  function showImportError(msg) {
    const el = $('importError');
    el.textContent = msg;
    el.hidden = false;
  }

  A.doImport = function () {
    $('importError').hidden = true;
    try {
      const data = parseImportText($('importText').value);
      applyImported(data);
      A.closeModal('modalImport');
      const extra = data.meta.title ? '《' + data.meta.title + '》' : '';
      A.toast('已载入棋谱' + extra + '：' + data.size + ' 路 · 共 ' + state.moves.length + ' 手');
    } catch (err) {
      showImportError(err.message || String(err));
    }
  };

  A.readFileIntoImport = function (file) {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { showImportError('文件过大（超过 4 MB），请选择较小的 SGF 棋谱。'); return; }
    const reader = new FileReader();
    reader.onload = function () {
      $('importText').value = String(reader.result || '');
      $('dropHint').textContent = '已读取文件：' + file.name;
      A.doImport();
    };
    reader.onerror = function () { showImportError('文件读取失败，请重试或直接粘贴棋谱内容。'); };
    reader.readAsText(file, 'utf-8');
  };

  /* ======================================================================
   * 保存 / 导出
   * ==================================================================== */
  function safeFileName(name) {
    const s = String(name || '棋谱').replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 70);
    return s || '棋谱';
  }
  function downloadText(filename, text, mime) {
    try {
      const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 600);
    } catch (e) { A.toast('下载失败：' + (e.message || e)); }
  }

  function readSaveForm() {
    const title = ($('saveTitleInput').value || '').trim() || '未命名对局';
    const black = ($('saveBlackName').value || '').trim() || '黑方';
    const white = ($('saveWhiteName').value || '').trim() || '白方';
    return { title: title, black: black, white: white };
  }

  function buildNativeRecord(formMeta) {
    const meta = Object.assign({}, state.meta, formMeta || {});
    meta.title = meta.title && String(meta.title).trim() ? String(meta.title).trim() : '未命名对局';
    meta.black = meta.black && String(meta.black).trim() ? String(meta.black).trim() : '黑方';
    meta.white = meta.white && String(meta.white).trim() ? String(meta.white).trim() : '白方';
    meta.date = meta.date || A.today();
    meta.event = meta.event || '鲸弈对局';
    meta.result = A.currentResultCode();
    const evals = state.evals.map(function (e) {
      if (!e) return null;
      return {
        key: e.key, blackWinrate: A.round4(e.blackWinrate), blackLead: A.round2(e.blackLead),
        bestIdx: (e.bestIdx === undefined ? null : e.bestIdx), bestCoord: e.bestCoord || '',
        precise: !!e.precise, terminal: !!e.terminal
      };
    });
    return {
      format: 'jingyi-go-record', version: 1, app: '鲸弈 1.0',
      meta: meta, size: state.size, komi: state.komi,
      setup: {
        black: (state.setup.black || []).map(function (p) { return { x: p.x, y: p.y }; }),
        white: (state.setup.white || []).map(function (p) { return { x: p.x, y: p.y }; })
      },
      moves: state.moves.map(function (m) { return { color: m.color, x: m.pass ? -1 : m.x, y: m.pass ? -1 : m.y, pass: !!m.pass }; }),
      evals: evals
    };
  }
  A.buildNativeRecord = buildNativeRecord;

  function recordToSGF(record) {
    return G.toSGF({
      size: record.size, komi: record.komi,
      meta: { title: record.meta.title, black: record.meta.black, white: record.meta.white, result: record.meta.result, date: record.meta.date, event: record.meta.event },
      setup: record.setup,
      moves: record.moves.map(function (m) { return { color: m.color, x: m.x, y: m.y, pass: m.pass }; })
    });
  }
  A.recordToSGF = recordToSGF;

  A.openSaveModal = function () {
    const totalSetup = (state.setup.black || []).length + (state.setup.white || []).length;
    if (!state.moves.length && !totalSetup) { A.toast('还没有落子，先下几步再保存吧'); return; }
    const title = state.meta.title && state.meta.title !== '未命名对局' ? state.meta.title : '未命名对局 · ' + A.today();
    $('saveTitleInput').value = title;
    $('saveBlackName').value = state.meta.black || '黑方';
    $('saveWhiteName').value = state.meta.white || '白方';
    const n = state.moves.length;
    let precise = 0;
    for (let i = 0; i <= n; i++) if (state.evals[i] && state.evals[i].precise) precise++;
    const resultLabel = G.resultLabel(A.currentResultCode());
    $('saveSummary').innerHTML =
      '<span class="info-chip">' + state.size + ' 路 · 贴 ' + G.formatKomi(state.komi) + ' 目</span>' +
      '<span class="info-chip">共 <b>' + n + '</b> 手</span>' +
      '<span class="info-chip">已细化评分 <b>' + precise + '</b> / ' + (n + 1) + '</span>' +
      '<span class="info-chip">结果 <b>' + A.escapeHtml(resultLabel) + '</b></span>';
    A.openModal('modalSave');
  };

  function addToLibrary(record) {
    const list = A.loadLibrary();
    const copy = JSON.parse(JSON.stringify(record));
    const item = {
      id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      savedAt: Date.now(), title: copy.meta.title, black: copy.meta.black, white: copy.meta.white,
      size: copy.size, komi: copy.komi, moves: copy.moves.length, result: copy.meta.result, record: copy
    };
    list.unshift(item);
    A.saveLibrary(list);
    A.renderLibraryList();
    return item;
  }

  A.saveToLibraryOnly = function () {
    const form = readSaveForm();
    const record = buildNativeRecord(form);
    state.meta = Object.assign({}, state.meta, form, { date: state.meta.date || A.today(), event: state.meta.event || '鲸弈对局' });
    addToLibrary(record);
    A.closeModal('modalSave');
    A.saveDraft();
    A.toast('已存入棋谱库（共 ' + A.loadLibrary().length + ' 局）');
  };

  A.saveAndDownloadSgf = function () {
    const form = readSaveForm();
    const record = buildNativeRecord(form);
    state.meta = Object.assign({}, state.meta, form, { date: state.meta.date || A.today(), event: state.meta.event || '鲸弈对局' });
    addToLibrary(record);
    const sgf = recordToSGF(record);
    downloadText(safeFileName(record.meta.title) + '.sgf', sgf, 'application/x-go-sgf;charset=utf-8');
    A.closeModal('modalSave');
    A.saveDraft();
    A.toast('已保存到棋谱库，并下载 SGF 棋谱');
  };

  A.downloadAnalysisJson = function () {
    const form = readSaveForm();
    const record = buildNativeRecord(form);
    downloadText(safeFileName(record.meta.title) + '.jingyi.json', JSON.stringify(record, null, 2), 'application/json;charset=utf-8');
    A.closeModal('modalSave');
    A.toast('已下载分析文件 .jingyi.json（含胜率评估）');
  };

  /* ======================================================================
   * 棋谱库
   * ==================================================================== */
  A.openLibraryModal = function () {
    A.renderLibraryList();
    A.openModal('modalLibrary');
  };

  A.loadRecordObject = function (record, silent) {
    const data = parseNativeObject(JSON.parse(JSON.stringify(record)));
    applyImported(data);
    if (!silent) A.toast('已从棋谱库载入《' + (data.meta.title || '未命名对局') + '》：' + state.moves.length + ' 手');
  };

  A.handleLibraryAction = function (action, id) {
    const list = A.loadLibrary();
    const item = list.find(function (x) { return x.id === id; });
    if (!item) { A.toast('找不到这条棋谱，可能已被删除'); A.renderLibraryList(); return; }
    if (action === 'load') {
      try {
        A.closeModal('modalLibrary');
        A.loadRecordObject(item.record);
      } catch (err) { A.toast('载入失败：' + err.message); }
      return;
    }
    if (action === 'sgf') {
      downloadText(safeFileName(item.title || '棋谱') + '.sgf', recordToSGF(item.record), 'application/x-go-sgf;charset=utf-8');
      return;
    }
    if (action === 'json') {
      downloadText(safeFileName(item.title || '棋谱') + '.jingyi.json', JSON.stringify(item.record, null, 2), 'application/json;charset=utf-8');
      return;
    }
    if (action === 'delete') {
      A.confirmDialog('删除棋谱', '确定从棋谱库删除《' + (item.title || '未命名对局') + '》吗？此操作不可撤销。', '删除', function () {
        const next = A.loadLibrary().filter(function (x) { return x.id !== id; });
        A.saveLibrary(next);
        A.renderLibraryList();
        A.toast('已从棋谱库删除');
      });
    }
  };

  /* ======================================================================
   * AI 教练对话
   * ==================================================================== */
  A.showApiError = function (err) {
    const msg = err && err.message ? err.message : String(err);
    A.setCoachMessage('呜…这次没能连上大模型：' + msg + '\n你可以检查 API Key、账户余额、接口地址与网络，或稍后再试。本地引擎和本地提示不受影响，仍然可以继续对弈与复盘。', { mood: 'worried', source: 'ai' });
  };

  A.handleAiReview = async function () {
    if (state.apiLoading) return;
    const status = A.getApiStatusFor(state.settings);
    if (!status.ready) {
      A.setCoachMessage('我还没连上大模型呢～ 请先在「AI 教练设置」里填入 DeepSeek API Key（或用 node server.js 启动并配置 DEEPSEEK_API_KEY 环境变量），然后我就能给你做完整复盘啦！', { mood: 'worried', source: 'local' });
      A.openSettingsModal();
      A.toast('请先配置 DeepSeek API Key');
      return;
    }
    const context = A.buildContextText();
    const human = A.humanSide();
    const perspective = human ? '我执' + (human === BLACK ? '黑' : '白') : '教学视角，黑白双方都可以点评';
    const userContent = '请基于下面的对局数据，给我（' + perspective + '）做一次简明复盘：\n' + context +
      '\n\n请按三部分回答：\n1. 当前局面最值得注意的 1～2 个要点；\n2. 本局最值得反思的关键转折（结合具体手数与坐标，最多 2 处）；\n3. 接下来可以立刻练习的 3 条可执行建议（例如做哪种题、练习什么习惯）。';
    const messages = [{ role: 'system', content: A.COACH_SYSTEM_PROMPT }, { role: 'user', content: userContent }];
    A.setApiLoading(true);
    try {
      const content = await A.callAI(messages, { maxTokens: 820, temperature: 0.7 });
      state.apiHistory = [{ role: 'user', content: userContent }, { role: 'assistant', content: content }].slice(-6);
      state.chatLog.push({ who: 'user', text: '请帮我复盘当前对局（' + perspective + '）', ts: Date.now() });
      state.chatLog.push({ who: 'assistant', text: content, ts: Date.now() });
      A.setApiLoading(false);
      A.setCoachMessage(content, { mood: 'happy', source: 'ai' });
    } catch (err) {
      A.setApiLoading(false);
      A.showApiError(err);
    }
  };

  A.handleCoachAsk = async function (question) {
    const q = String(question || '').trim();
    if (!q || state.apiLoading) return;
    const status = A.getApiStatusFor(state.settings);
    if (!status.ready) {
      A.setCoachMessage('我还没连上大模型呢～ 请先在「AI 教练设置」里填入 DeepSeek API Key（或用 node server.js 启动并配置环境变量），再来问我吧。', { mood: 'worried', source: 'local' });
      A.openSettingsModal();
      A.toast('请先配置 DeepSeek API Key');
      return;
    }
    const context = A.buildContextText();
    const userContent = '以下是我正在看的棋局数据：\n' + context + '\n\n我的问题：' + q;
    const history = state.apiHistory.slice(-4);
    const messages = [{ role: 'system', content: A.COACH_SYSTEM_PROMPT }].concat(history, [{ role: 'user', content: userContent }]);
    A.setApiLoading(true);
    try {
      const content = await A.callAI(messages, { maxTokens: 650, temperature: 0.7 });
      state.apiHistory.push({ role: 'user', content: userContent }, { role: 'assistant', content: content });
      if (state.apiHistory.length > 8) state.apiHistory = state.apiHistory.slice(-8);
      state.chatLog.push({ who: 'user', text: q, ts: Date.now() });
      state.chatLog.push({ who: 'assistant', text: content, ts: Date.now() });
      A.setApiLoading(false);
      const input = $('coachInput');
      if (input) input.value = '';
      A.setCoachMessage(content, { mood: 'happy', source: 'ai' });
    } catch (err) {
      A.setApiLoading(false);
      A.showApiError(err);
    }
  };

  A.openChatLog = function () {
    A.renderChatLog();
    A.openModal('modalChatLog');
  };
  A.clearChatLog = function () {
    state.chatLog = [];
    state.apiHistory = [];
    A.renderChatLog();
    A.toast('对话记录已清空');
  };

  /* ======================================================================
   * 设置面板
   * ==================================================================== */
  A.refreshHealth = async function () {
    if (!/^https?:/.test(location.protocol)) return;
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.proxy) {
        const prevEff = A.effectiveBackend();
        const kg = data.katago && typeof data.katago === 'object' ? data.katago : {};
        state.health = {
          proxy: true, hasKey: !!data.hasKey, model: data.model || 'deepseek-chat',
          katago: Object.assign({
            available: false, installed: false, model: '', backend: '', defaultVisits: 24, ready: false, installHint: ''
          }, kg)
        };
        A.renderCoachBadge();
        if (state.activeModal === 'modalSettings') {
          A.updateApiStatusBox();
          if (typeof A.updateKatagoStatusBox === 'function') A.updateKatagoStatusBox();
        }
        if (typeof A.renderBackendTabs === 'function') A.renderBackendTabs();
        if (state.settings.backend === 'katago') {
          const nowEff = A.effectiveBackend();
          if (nowEff === 'katago' && prevEff !== 'katago') {
            // 页面启动时先按本地引擎初始化，健康检查确认 KataGo 可用后再切换过去重新分析
            A.resetEngineBackendState();
            A.toast('KataGo 后端已连接：当前局面的候选将由 KataGo 重新分析');
          } else if (nowEff === 'local' && prevEff === 'katago') {
            A.resetEngineBackendState();
            A.toast('KataGo 后端不可用，已回退到本地轻量引擎');
          }
        }
        if (typeof A.renderEnginePill === 'function') A.renderEnginePill();
      }
    } catch (e) { /* 没有本地代理时忽略 */ }
  };

  A.updateKatagoStatusBox = function () {
    const box = $('katagoStatusBox');
    if (!box) return;
    const kg = (state.health && state.health.katago) || {};
    const usingKata = A.effectiveBackend() === 'katago';
    box.classList.remove('ok', 'warn');
    box.classList.add(kg.available ? 'ok' : 'warn');
    $('katagoStatusTitle').textContent = kg.available
      ? 'KataGo 已安装 · ' + (kg.ready ? '已就绪' : '首次分析时加载模型')
      : 'KataGo 未安装（继续使用本地轻量引擎）';
    $('katagoStatusDetail').textContent = kg.available
      ? ('模型 ' + (kg.model || '未知') + ' · ' + (kg.backend || '官方分析引擎') + ' · 当前生效后端：' + (usingKata ? 'KataGo' : '本地轻量（可在「最佳走法」右上角切换）'))
      : (kg.installHint || '可在项目根目录运行 node tools/setup-katago.js 下载官方 KataGo 与小型网络模型，然后重启服务。');
  };

  A.updateApiStatusBox = function () {
    const status = A.getApiStatusFor(state.settings);
    const box = $('apiStatusBox');
    if (!box) return;
    box.classList.remove('ok', 'warn');
    if (status.ready) {
      box.classList.add('ok');
      $('apiStatusTitle').textContent = status.mode === 'proxy' ? 'AI 已就绪 · 本地代理' : 'AI 已就绪 · 浏览器直连';
    } else {
      box.classList.add('warn');
      $('apiStatusTitle').textContent = '本地教练模式（尚未连接大模型）';
    }
    $('apiStatusDetail').textContent = status.detail;
  };

  A.openSettingsModal = function () {
    const s = state.settings;
    $('setApiKey').value = s.apiKey || '';
    $('setModel').value = s.model || 'deepseek-chat';
    $('setBaseUrl').value = s.baseUrl || 'https://api.deepseek.com';
    $('setUseProxy').checked = s.useProxy !== false;
    $('setSound').checked = s.sound !== false;
    if ($('setKatagoVisits')) $('setKatagoVisits').value = A.katagoVisits();
    $('testResult').hidden = true;
    A.updateApiStatusBox();
    A.updateKatagoStatusBox();
    A.openModal('modalSettings');
  };

  function readSettingsForm() {
    const out = {
      apiKey: ($('setApiKey').value || '').trim(),
      model: ($('setModel').value || '').trim() || 'deepseek-chat',
      baseUrl: ($('setBaseUrl').value || '').trim() || 'https://api.deepseek.com',
      useProxy: !!$('setUseProxy').checked,
      sound: !!$('setSound').checked,
      backend: state.settings.backend === 'katago' ? 'katago' : 'local',
      katagoVisits: A.katagoVisits()
    };
    const kv = $('setKatagoVisits');
    if (kv) {
      const n = Math.round(Number(kv.value));
      if (isFinite(n)) out.katagoVisits = Math.max(4, Math.min(500, n));
    }
    return out;
  }

  A.saveSettingsFromModal = function () {
    const prevVisits = A.katagoVisits();
    state.settings = readSettingsForm();
    A.persistSettings();
    A.updateApiStatusBox();
    A.updateKatagoStatusBox();
    A.renderCoachBadge();
    A.closeModal('modalSettings');
    const status = A.getApiStatusFor(state.settings);
    A.toast(status.ready ? '设置已保存，AI 教练已就绪' : '设置已保存（尚未配置 API Key，将使用本地提示）');
    if (state.settings.katagoVisits !== prevVisits && A.effectiveBackend() === 'katago') {
      A.resetEngineBackendState();
      A.toast('KataGo 访问次数已更新为每步 ' + state.settings.katagoVisits + ' visits');
    }
    if (state.coachMode === 'local' && !state.apiLoading) A.updateCoachLocal();
  };

  A.testApiConnection = async function () {
    const btn = $('btnTestApi'), box = $('testResult');
    const prev = btn.textContent;
    const temp = readSettingsForm();
    const status = A.getApiStatusFor(temp);
    box.hidden = false;
    box.className = 'test-result';
    if (!status.ready) {
      box.classList.add('err');
      box.textContent = '尚未配置可用的 API Key。请填写 API Key，或先通过 node server.js 启动并在环境变量中配置。';
      return;
    }
    btn.disabled = true; btn.textContent = '测试中…';
    box.textContent = '正在连接模型服务（' + (status.mode === 'proxy' ? '本地代理' : '浏览器直连') + '），请稍候…';
    try {
      const content = await A.callAI([{ role: 'user', content: '请只回复四个字：连接成功' }], { settings: temp, maxTokens: 20, temperature: 0 });
      box.classList.add('ok');
      box.textContent = '连接成功：' + content.slice(0, 80);
    } catch (err) {
      box.classList.add('err');
      box.textContent = '连接失败：' + (err.message || String(err));
    } finally {
      btn.disabled = false; btn.textContent = prev;
    }
  };
})();
