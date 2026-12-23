/* 鲸弈 · 围棋引擎工作线程：高优先级处理候选着法，空闲时逐步补齐复盘评分 */
/* global importScripts, GoRules, GoEngine */
importScripts('../data/opening-book.js', 'rules.js', 'engine.js');

const highQueue = [];
const normalQueue = [];
let pumping = false;

self.onmessage = function (ev) {
  const msg = ev.data || {};
  if (msg.type === 'suggest') {
    highQueue.push(msg);
  } else if (msg.type === 'review') {
    const opts = msg.opts || null;
    for (const job of msg.jobs || []) {
      normalQueue.push(Object.assign({ type: 'review', reviewId: msg.reviewId, opts: opts }, job));
    }
  } else if (msg.type === 'cancelSuggest') {
    const ids = new Set(msg.ids || []);
    for (let i = highQueue.length - 1; i >= 0; i--) {
      if (ids.has(highQueue[i].id)) highQueue.splice(i, 1);
    }
  } else if (msg.type === 'cancelReview') {
    for (let i = normalQueue.length - 1; i >= 0; i--) {
      if (normalQueue[i].reviewId === msg.reviewId) normalQueue.splice(i, 1);
    }
  } else if (msg.type === 'clear') {
    highQueue.length = 0;
    normalQueue.length = 0;
  } else if (msg.type === 'ping') {
    self.postMessage({ type: 'pong', id: msg.id });
  }
  pump();
};

function pump() {
  if (pumping) return;
  pumping = true;
  setTimeout(step, 0);
}

function toBoard(input) {
  if (input instanceof Int8Array) return input;
  if (Array.isArray(input)) return Int8Array.from(input);
  if (typeof input === 'string') return Int8Array.from(input, function (ch) { return ch.charCodeAt(0) - 48; });
  return new Int8Array(input || []);
}

function step() {
  let job = highQueue.shift();
  if (!job) job = normalQueue.shift();
  if (!job) { pumping = false; return; }

  try {
    const board = toBoard(job.board);
    if (job.type === 'suggest') {
      const result = GoEngine.analyzePosition({
        size: job.size, board: board, color: job.color, toPlay: job.toPlay,
        koPoint: job.koPoint === undefined ? -1 : job.koPoint, komi: job.komi
      }, job.opts || {});
      self.postMessage({ type: 'suggestResult', id: job.id, key: job.key || '', result: result });
    } else if (job.type === 'review') {
      const ev = GoEngine.evaluatePosition({
        size: job.size, board: board, color: job.toPlay, toPlay: job.toPlay,
        koPoint: job.koPoint === undefined ? -1 : job.koPoint, komi: job.komi
      }, job.opts || {});
      self.postMessage({ type: 'reviewItem', reviewId: job.reviewId, idx: job.idx, key: job.key || '', result: ev });
    }
  } catch (err) {
    if (job.type === 'suggest') {
      self.postMessage({ type: 'suggestError', id: job.id, key: job.key || '', message: String(err && err.message || err) });
    } else {
      self.postMessage({ type: 'reviewItem', reviewId: job.reviewId, idx: job.idx, key: job.key || '', error: String(err && err.message || err) });
    }
  }
  setTimeout(step, 0);
}
