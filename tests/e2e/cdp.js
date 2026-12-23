// 极简 Chrome DevTools Protocol 助手（零依赖，Node 22+ 自带 WebSocket/fetch）
'use strict';
const fs = require('fs');

async function connect(port = 9333) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  const pages = await res.json();
  let page = pages.find(p => p.type === 'page');
  if (!page) {
    const r = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
    page = await r.json();
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  const logs = [];
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled') {
      const text = (msg.params.args || []).map(a => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
      logs.push(`[console.${msg.params.type}] ${text}`);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      logs.push(`[exception] ${d.text} ${d.exception && d.exception.description || ''} @${d.url || ''}:${d.lineNumber}`);
    } else if (msg.method === 'Log.entryAdded') {
      logs.push(`[log.${msg.params.entry.level}] ${msg.params.entry.text}`);
    }
    const arr = listeners.get(msg.method);
    if (arr) arr.forEach(fn => fn(msg.params));
  };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
  }
  function once(method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const arr = listeners.get(method) || [];
      const t = setTimeout(() => reject(new Error('timeout ' + method)), timeoutMs);
      const fn = p => { clearTimeout(t); listeners.set(method, (listeners.get(method) || []).filter(f => f !== fn)); resolve(p); };
      arr.push(fn); listeners.set(method, arr);
    });
  }
  async function evaluate(expression, { awaitPromise = true } = {}) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('eval error: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async function navigate(url) {
    const loaded = once('Page.loadEventFired');
    await send('Page.navigate', { url });
    await loaded;
  }
  async function setViewport(width, height, mobile = false, scale = 1) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
  }
  async function screenshot(path, fullPage = false) {
    const params = { format: 'png', captureBeyondViewport: fullPage };
    if (fullPage) {
      const m = await send('Page.getLayoutMetrics');
      params.clip = { x: 0, y: 0, width: m.cssContentSize.width, height: m.cssContentSize.height, scale: 1 };
    }
    const r = await send('Page.captureScreenshot', params);
    fs.mkdirSync(require('path').dirname(path), { recursive: true });
    fs.writeFileSync(path, Buffer.from(r.data, 'base64'));
    return path;
  }
  async function click(x, y) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async function move(x, y) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  }
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  return { send, evaluate, navigate, setViewport, screenshot, click, move, logs, close: () => ws.close() };
}
module.exports = { connect };
