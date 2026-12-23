'use strict';
/* 鲸弈 · 围棋规则与引擎单元测试：node --test tests/go.test.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../js/rules.js');
const E = require('../js/engine.js');

const B = G.BLACK, W = G.WHITE;

function put(board, size, stones) {
  for (const [x, y, c] of stones) board[y * size + x] = c;
  return board;
}

test('坐标换算：SGF 字母与人类可读坐标一致', () => {
  assert.equal(G.pointToCoord(19, 3, 3), 'D16');
  assert.equal(G.pointToCoord(19, 15, 3), 'Q16');
  assert.equal(G.pointToCoord(9, 0, 8), 'A1');
  assert.equal(G.pointToCoord(9, 8, 0), 'J9');
  assert.equal(G.coordToIdx(19, 'Q16'), 3 * 19 + 15);
  assert.equal(G.coordToIdx(19, 'q16'), 3 * 19 + 15);
  assert.equal(G.coordToIdx(19, 'I5'), -1); // 人类坐标不使用 I
  const p = G.sgfToPoint(19, 'pd');
  assert.deepEqual([p.x, p.y], [15, 3]);
  assert.equal(G.sgfToPoint(19, ''), null); // 停一手
  assert.equal(G.sgfToPoint(19, 'tt'), null);
  assert.equal(G.pointToSgf(19, 15, 3), 'pd');
});

test('提子：打吃后落子可提掉对方无气之子', () => {
  const b = G.createBoard(9);
  put(b, 9, [[4, 4, W], [3, 4, B], [4, 3, B], [5, 4, B]]);
  assert.equal(G.groupLibertyCount(b, 9, 4 * 9 + 4), 1);
  const rec = G.tryPlay(b, 9, B, 5 * 9 + 4, -1);
  assert.ok(rec && rec.ok);
  assert.equal(rec.captured.length, 1);
  assert.equal(rec.captured[0], 4 * 9 + 4);
  assert.equal(b[4 * 9 + 4], G.EMPTY);
  assert.equal(rec.newKo, -1);
  assert.equal(rec.ownLibs >= 2, true);
});

test('禁入点：自杀非法，但能提子时合法', () => {
  const b = G.createBoard(9);
  put(b, 9, [[3, 4, W], [5, 4, W], [4, 3, W], [4, 5, W]]);
  assert.deepEqual(G.checkMove(b, 9, B, 4 * 9 + 4, -1), { ok: false, reason: 'suicide' });
  assert.equal(G.checkMove(b, 9, W, 4 * 9 + 4, -1).ok, true);

  // 白棋 (4,4) 被黑三面包围，黑棋下在最后一气既能提子又不会自杀
  const b2 = G.createBoard(9);
  put(b2, 9, [[4, 4, W], [3, 4, B], [4, 3, B], [5, 4, B]]);
  assert.equal(G.checkMove(b2, 9, B, 5 * 9 + 4, -1).ok, true);
});

test('打劫：提一子成劫后对方不能立即回提，停一手后可以', () => {
  const b = G.createBoard(9);
  const koPoint = 4 * 9 + 3; // 被提的白子 (3,4)
  put(b, 9, [
    [2, 4, B], [3, 3, B], [3, 5, B], // 被提白子周围的黑子
    [5, 4, W], [4, 3, W], [4, 5, W]  // 黑落子点周围的的白子
  ]);
  b[4 * 9 + 3] = W; // 白子 (3,4) 只剩一口气 (4,4)
  const rec = G.tryPlay(b, 9, B, 4 * 9 + 4, -1);
  assert.ok(rec && rec.ok);
  assert.equal(rec.captured.length, 1);
  assert.equal(rec.newKo, koPoint);
  assert.deepEqual(G.checkMove(b, 9, W, koPoint, rec.newKo), { ok: false, reason: 'ko' });
  // 停一手后劫材消失（koPoint 重置），白方可以回提
  const back = G.checkMove(b, 9, W, koPoint, -1);
  assert.equal(back.ok, true);
  const recapture = G.tryPlay(b, 9, W, koPoint, -1);
  assert.ok(recapture && recapture.ok);
  assert.equal(recapture.captured[0], 4 * 9 + 4);
  assert.equal(b[4 * 9 + 4], G.EMPTY);
});

test('中国规则数子：黑 = 子 + 空，白 = 子 + 空 + 贴目', () => {
  const b = G.createBoard(9);
  for (let y = 0; y < 9; y++) { b[y * 9 + 4] = B; b[y * 9 + 5] = W; }
  const sc = G.areaScore(b, 9, 6.5);
  assert.equal(sc.blackStones, 9);
  assert.equal(sc.whiteStones, 9);
  assert.equal(sc.blackTerritory, 36); // 左边 4 列
  assert.equal(sc.whiteTerritory, 27); // 右边 3 列
  assert.equal(sc.neutral, 0);
  assert.equal(sc.black, 45);
  assert.equal(sc.white, 42.5);
  assert.equal(sc.lead, 2.5);
  assert.equal(sc.ownership[0], 1);
  assert.equal(sc.ownership[8 * 9 + 8], -1);
  assert.equal(G.scoreResult(sc.lead), 'B+2.5');
  assert.equal(G.resultLabel('W+R'), '白中盘胜');
});

test('对局回放：双停终局、停一手清劫、非法着法报错', () => {
  const rep = G.replayGame({
    size: 9, komi: 6.5,
    moves: [
      { color: B, x: 4, y: 4 }, { color: W, x: 2, y: 2 },
      { color: B, pass: true }, { color: W, pass: true }
    ]
  });
  assert.deepEqual(rep.errors, []);
  assert.equal(rep.moves.length, 4);
  assert.equal(rep.ended, true);
  assert.equal(rep.snapshots[4].ended, true);
  assert.equal(rep.moves[2].pass, true);
  assert.equal(rep.snapshots[3].koPoint, -1);

  const bad = G.replayGame({ size: 9, komi: 6.5, moves: [{ color: B, x: 4, y: 4 }, { color: W, x: 4, y: 4 }] });
  assert.equal(bad.errors.length, 1);
  assert.match(bad.errors[0], /已有棋子/);
  assert.equal(bad.moves.length, 1);

  const afterEnd = G.replayGame({
    size: 9, komi: 6.5,
    moves: [{ color: B, pass: true }, { color: W, pass: true }, { color: B, x: 4, y: 4 }]
  });
  assert.equal(afterEnd.errors.length, 1);
  assert.match(afterEnd.errors[0], /终局之后/);
});

test('SGF：解析主分支、元数据、停一手、让子与转义', () => {
  const sgf = '(;FF[4]GM[1]CA[UTF-8]SZ[19]KM[7.5]PB[A\\]B]PW[白方]RE[B+R]GN[测试局]EV[杯赛]DT[2026-01-02]' +
    'AB[dd][pp]AW[dp];W[pd];B[];W[qf])';
  const p = G.parseSGF(sgf);
  assert.equal(p.size, 19);
  assert.equal(p.komi, 7.5);
  assert.equal(p.meta.black, 'A]B');
  assert.equal(p.meta.result, 'B+R');
  assert.equal(p.meta.title, '测试局');
  assert.equal(p.setup.black.length, 2);
  assert.equal(p.setup.white.length, 1);
  assert.deepEqual(p.errors, []);
  assert.equal(p.moves.length, 3);
  assert.equal(p.moves[1].pass, true);
  const rep = G.replayGame({ size: p.size, komi: p.komi, setup: p.setup, moves: p.moves });
  assert.deepEqual(rep.errors, []);
  assert.equal(rep.snapshots.length, 4);

  // 多分支时取第一主分支
  const varied = G.parseSGF('(;SZ[9]KM[6.5];B[ee](;W[cc];B[gg])(;W[gg];B[cc]))');
  assert.equal(varied.moves.length, 3);
  assert.deepEqual([varied.moves[1].x, varied.moves[1].y], [2, 2]);

  // 导出再导入保持一致
  const out = G.toSGF({
    size: p.size, komi: p.komi, meta: { title: '标题]带括号', black: '甲', white: '乙', result: 'W+3.5', date: '2026-01-02', event: '训练' },
    setup: p.setup, moves: rep.moves
  });
  const p2 = G.parseSGF(out);
  assert.equal(p2.meta.title, '标题]带括号');
  assert.equal(p2.meta.result, 'W+3.5');
  assert.equal(p2.moves.length, 3);
  assert.equal(p2.setup.black.length, 2);
  assert.equal(p2.moves[1].pass, true);
});

test('SGF：非法坐标与不支持的棋盘会报错', () => {
  assert.throws(function () { G.parseSGF('(;SZ[21];B[aa])'); }, /仅支持/);
  assert.throws(function () { G.parseSGF('(;SZ[9:13];B[aa])'); }, /非正方形/);
  assert.throws(function () { G.parseSGF('not a game'); }, /SGF/);
  const size = G.parseSGF('(;FF[4]GM[1]SZ[9];B[ee];W[ee])');
  const rep = G.replayGame({ size: size.size, komi: size.komi, setup: size.setup, moves: size.moves });
  assert.equal(rep.errors.length, 1);
  assert.match(rep.errors[0], /已有棋子/);
});

test('引擎：9 路空盘候选合法且给出 3 个不同候选', () => {
  const b = G.createBoard(9);
  const r = E.analyzePosition({ size: 9, board: b, toPlay: B, color: B, koPoint: -1, komi: 6.5 }, { timeMs: 500, maxSims: 10 });
  assert.equal(r.moves.length, 3);
  const legal = new Set(G.generateLegalMoves(b, 9, B, -1, false));
  const seen = new Set();
  for (const m of r.moves) {
    assert.equal(legal.has(m.idx), true, '候选点必须是合法点');
    assert.equal(seen.has(m.idx), false, '候选点不能重复');
    seen.add(m.idx);
    assert.ok(m.blackWinrate > 0 && m.blackWinrate < 1);
    assert.ok(m.winrateForSide > 0 && m.winrateForSide < 1);
    assert.ok(m.scoreLoss >= 0);
    assert.ok(m.tag && m.coord);
    assert.ok(m.sims > 0);
  }
  assert.ok(Math.abs(r.moves[0].winrateForSide - Math.max.apply(null, r.moves.map(m => m.winrateForSide))) < 1e-9);
  assert.equal(r.passOnly, false);
});

test('引擎：19 路空盘首选落在合理开局区域，结果可复现', () => {
  const b = G.createBoard(19);
  const opts = { timeMs: 900, maxSims: 8 };
  const r1 = E.analyzePosition({ size: 19, board: b, toPlay: B, color: B, koPoint: -1, komi: 7.5 }, opts);
  const r2 = E.analyzePosition({ size: 19, board: b, toPlay: B, color: B, koPoint: -1, komi: 7.5 }, opts);
  assert.equal(r1.moves.length, 3);
  assert.deepEqual(r1.moves.map(m => m.idx), r2.moves.map(m => m.idx), '同一局面与参数应给出相同候选');
  for (const m of r1.moves) {
    const edge = Math.min(m.x, m.y, 18 - m.x, 18 - m.y);
    assert.ok(edge >= 2 && edge <= 8, '首选应在三线到中腹之间，而不是一线/二线：' + m.coord);
    assert.equal(b[m.idx], G.EMPTY);
  }
  // 白方视角同样给出 3 个合法候选
  const rw = E.analyzePosition({ size: 19, board: b, toPlay: W, color: W, koPoint: -1, komi: 7.5 }, opts);
  assert.equal(rw.moves.length, 3);
  for (const m of rw.moves) assert.equal(m.color, W);
});

test('引擎：局部战术——能提子时首选提子点', () => {
  const b = G.createBoard(9);
  // 白子 (4,4) 只剩一口气 (4,5)，黑先应下 E4 提子
  put(b, 9, [[4, 4, W], [3, 4, B], [5, 4, B], [4, 3, B]]);
  const target = 5 * 9 + 4;
  const r = E.analyzePosition({ size: 9, board: b, toPlay: B, color: B, koPoint: -1, komi: 6.5 }, { timeMs: 700, maxSims: 12 });
  assert.equal(r.moves[0].idx, target);
  assert.equal(r.moves[0].tag, '提子');
  assert.equal(r.moves[0].captured, 1);
  // 提子后白子确实被提掉
  const work = new Int8Array(b);
  const rec = G.tryPlay(work, 9, B, target, -1);
  assert.equal(rec.captured.length, 1);
  assert.equal(work[4 * 9 + 4], G.EMPTY);
});

test('引擎：打劫点不会被推荐为落子；角部星位先验', () => {
  // 构造劫争：黑方在 (4,4) 提掉白子 (3,4)，白方不能立即回提 (3,4)
  const b2 = G.createBoard(9);
  put(b2, 9, [[2, 4, B], [3, 3, B], [3, 5, B], [5, 4, W], [4, 3, W], [4, 5, W]]);
  b2[4 * 9 + 3] = W;
  const rec = G.tryPlay(b2, 9, B, 4 * 9 + 4, -1);
  assert.ok(rec && rec.ok);
  const ko = rec.newKo;
  assert.equal(ko, 4 * 9 + 3);
  const r = E.analyzePosition({ size: 9, board: b2, toPlay: W, color: W, koPoint: ko, komi: 6.5 }, { timeMs: 500, maxSims: 8 });
  assert.ok(r.moves.length > 0);
  for (const m of r.moves) assert.notEqual(m.idx, ko, '不能推荐立即回提的打劫点');
  assert.equal(b2[ko], G.EMPTY);
  // 角部星位在开局有更高位置价值
  assert.ok(E.openingBonus(3, 3, 19, 0) > E.openingBonus(0, 0, 19, 0));
  assert.ok(E.openingBonus(3, 3, 19, 0) > E.openingBonus(9, 9, 19, 0));
});

test('引擎：局面评估与候选分析一致，并且快速估算在合法范围', () => {
  const b = G.createBoard(19);
  const r = E.analyzePosition({ size: 19, board: b, toPlay: B, color: B, koPoint: -1, komi: 7.5 }, { timeMs: 900, maxSims: 8 });
  const best = r.moves[0];
  const after = new Int8Array(b);
  G.tryPlay(after, 19, B, best.idx, -1);
  const ev = E.evaluatePosition({ size: 19, board: after, color: W, toPlay: W, koPoint: -1, komi: 7.5 }, {});
  // 「走子前首选评估」与「走子后局面评估」应大致一致（差值来自模拟噪声与不同候选集）
  assert.ok(Math.abs(r.blackWinrate - ev.blackWinrate) < 0.06, 'before=' + r.blackWinrate + ' after=' + ev.blackWinrate);
  assert.ok(ev.bestIdx >= 0 || ev.bestPass);
  const q = E.quickEstimate({ size: 19, board: b, toPlay: B, komi: 7.5 });
  assert.ok(q.blackWinrate > 0.2 && q.blackWinrate < 0.8);
  assert.equal(q.ownership.length, 361);
  assert.ok(isFinite(q.blackArea) && isFinite(q.whiteArea));
});

test('引擎：棋局评估用于复盘曲线，整盘回放可稳定给出评估', () => {
  const p = G.parseSGF('(;FF[4]GM[1]SZ[9]KM[6.5];B[ee];W[cc];B[gg];W[cg];B[gc];W[ge])');
  const rep = G.replayGame({ size: p.size, komi: p.komi, setup: p.setup, moves: p.moves });
  assert.deepEqual(rep.errors, []);
  const t0 = Date.now();
  for (let i = 0; i <= rep.moves.length; i++) {
    const s = rep.snapshots[i];
    const ev = E.evaluatePosition({ size: 9, board: s.board, color: s.toPlay, toPlay: s.toPlay, koPoint: s.koPoint, komi: 6.5 });
    assert.ok(ev.blackWinrate >= 0 && ev.blackWinrate <= 1);
    assert.ok(isFinite(ev.blackLead));
    assert.ok(ev.simulations >= 0);
  }
  assert.ok(Date.now() - t0 < 6000, '复盘评估耗时过长');
});

test('101 布局研究：开局库与示例棋谱数据完整、可参与候选排序', () => {
  const book = E.openingBook;
  assert.ok(book && book.nodes >= 100, '开局库应至少包含 100 个局面');
  assert.ok(book.entries >= 500, '开局库候选条目应充足');
  assert.ok(book.positions['19|1||'], '空盘局面应在开局库中');
  const research = require('../data/opening-games.js');
  assert.equal(research.categories.length, 13, '应覆盖布局研究 13 个分类');
  assert.ok(Object.keys(research.games).length >= 40, '示例对局应不少于 40 局');
  // 校验一局示例棋谱的 30 手在前 30 手内全部合法
  const g = Object.values(research.games)[0];
  assert.ok(g && g.sourceUrl.indexOf('101weiqi.cn') >= 0);
  const raw = g.moves;
  assert.equal(raw.length % 2, 0);
  const moves = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const pt = G.sgfToPoint(19, raw.slice(i, i + 2));
    assert.ok(pt, '示例棋谱坐标应合法');
    moves.push({ color: moves.length % 2 === 0 ? B : W, x: pt.x, y: pt.y });
  }
  const rep = G.replayGame({ size: 19, komi: 7.5, moves });
  assert.deepEqual(rep.errors, []);
  assert.equal(moves.length, 30);

  // 空盘分析：命中开局库，前 3 候选至少包含开局库着法，且仍给出合法候选
  const b = G.createBoard(19);
  const r = E.analyzePosition({ size: 19, board: b, toPlay: B, koPoint: -1, komi: 7.5 }, { timeMs: 900, maxSims: 6 });
  assert.ok(r.book && r.book.hit, '空盘应命中开局库');
  assert.equal(r.moves.length, 3);
  assert.ok(r.moves.some(function (m) { return m.bookPct > 0; }), '候选应参考布局库频率');
  assert.ok(r.moves[0].bookPct > 0, '首选应来自职业布局库常见着法');
  for (const m of r.moves) assert.equal(b[m.idx], G.EMPTY);
});
