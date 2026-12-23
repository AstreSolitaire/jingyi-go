'use strict';
// 本地模拟 OpenAI 兼容 / DeepSeek 接口，用于验证 AI 教练链路
const http = require('http');
const fs = require('fs');
const PORT = Number(process.env.MOCK_PORT || 5999);
http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (req.method !== 'POST' || !/chat\/completions/.test(req.url)) { res.writeHead(404, Object.assign({ 'Content-Type': 'application/json' }, cors)); return res.end(JSON.stringify({ error: { message: 'not found' } })); }
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    let data = {};
    try { data = JSON.parse(body || '{}'); } catch (e) {}
    fs.mkdirSync('tests/e2e/out', { recursive: true });
    fs.writeFileSync('tests/e2e/out/mock-last-request.json', JSON.stringify({ url: req.url, auth: req.headers.authorization || '', messages: data.messages || [], model: data.model }, null, 2));
    const lastUser = [...(data.messages || [])].reverse().find(m => m.role === 'user');
    const content = (lastUser && lastUser.content || '');
    let answer;
    if (data.model === 'bad-model') {
      res.writeHead(404, Object.assign({ 'Content-Type': 'application/json' }, cors));
      return res.end(JSON.stringify({ error: { message: 'Model not found' } }));
    } else if (/连接成功/.test(content) && content.length < 80) {
      answer = '连接成功';
    } else {
      answer = '**结论**：白方当前应先在左下补强，再图右边侵消。\n\n1. 左下白棋只有两口气，建议先手补活，避免被黑棋一路搜刮。\n2. 第 12 手黑 C6 是明显失误，本地轻量引擎估算黑方胜率下降约 8%，可改走 D6 附近。\n3. 练习建议：每天做 10 道「两眼活棋」题，并养成落子前先数气的习惯。\n\n这是本地轻量引擎的估算，复杂战斗请结合 AI 复盘继续确认哦～';
    }
    const out = { id: 'mock-1', object: 'chat.completion', model: data.model || 'deepseek-chat', choices: [{ index: 0, message: { role: 'assistant', content: answer }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 } };
    const s = JSON.stringify(out);
    const slow = !(/连接成功/.test(content) && content.length < 80);
    setTimeout(() => {
      res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(s) }, cors));
      res.end(s);
    }, slow ? 550 : 30);
  });
}).listen(PORT, '127.0.0.1', () => console.log('mock llm on', PORT));
