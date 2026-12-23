'use strict';
const fs = require('fs');
const { connect } = require('./cdp.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const cdp = await connect(9333);
  const ev = expr => cdp.evaluate(expr);
  const J = async expr => JSON.parse(await ev('JSON.stringify(' + expr + ')'));
  const results = [];
  const check = (name, cond, extra) => {
    results.push({ name, ok: !!cond });
    console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''));
  };
  await cdp.setViewport(1440, 1000);
  await cdp.navigate('http://127.0.0.1:5174/');
  await ev('localStorage.clear()');
  await cdp.navigate('http://127.0.0.1:5174/');
  await sleep(2200);

  const health = await J(`({h:JY.state.health, badge:document.getElementById('coachBadge').innerText, badgeApi:document.getElementById('coachBadge').classList.contains('api')})`);
  check('proxy health detected; AI badge connected', health.h.proxy && health.h.hasKey && health.badgeApi && /AI 已连接/.test(health.badge), health);

  // play a move so context has content
  const r = await J(`(()=>{const r=document.getElementById('board').getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height};})()`);
  await cdp.click(r.x + r.w * (6 + 88 * 3 / 18) / 100, r.y + r.h * (6 + 88 * 15 / 18) / 100);
  await sleep(1400);

  // AI review
  await ev('document.getElementById("btnAiReview").click()');
  await sleep(180);
  const loading = await J(`({loading:JY.state.apiLoading, btnDisabled:document.getElementById('btnAiReview').disabled, bubble:document.getElementById('coachText').innerText, mood:document.getElementById('coachCard').dataset.mood})`);
  check('AI review shows typing state while loading', loading.loading && loading.btnDisabled && /思考/.test(loading.bubble) && loading.mood === 'thinking', loading);
  await sleep(900);
  const review = await J(`({loading:JY.state.apiLoading, bubble:document.getElementById('coachText').innerText, strongs:document.querySelectorAll('#coachText strong').length, mood:document.getElementById('coachCard').dataset.mood, chat:JY.state.chatLog.length, hist:JY.state.apiHistory.length, badge:document.getElementById('coachBadge').innerText, btnDisabled:document.getElementById('btnAiReview').disabled})`);
  check('AI review answer rendered with markdown + chat log', !review.loading && /左下补强/.test(review.bubble) && review.strongs >= 1 && review.mood === 'happy' && review.chat === 2 && review.hist === 2 && !review.btnDisabled, review);
  const req1 = JSON.parse(fs.readFileSync('tests/e2e/out/mock-last-request.json', 'utf8'));
  const sys = (req1.messages[0] || {}).content || '';
  const usr = (req1.messages[1] || {}).content || '';
  check('request carries whale-girl system prompt + Go game context', /小鲸/.test(sys) && /围棋/.test(sys) && /对局信息/.test(usr) && /候选点/.test(usr) && /D4/.test(usr) && req1.auth === 'Bearer test-key', { sysLen: sys.length, usrHead: usr.slice(0, 90), auth: req1.auth, model: req1.model });
  await cdp.screenshot('tests/e2e/out/e2e-ai-review.png');

  // follow-up question
  await ev(`(()=>{const i=document.getElementById('coachInput'); i.value='这步棋为什么不好？'; document.getElementById('coachForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));})()`);
  await sleep(1400);
  const ask = await J(`({loading:JY.state.apiLoading, chat:JY.state.chatLog.length, hist:JY.state.apiHistory.length, input:document.getElementById('coachInput').value, chatText:document.getElementById('chatLogList').innerText})`);
  check('follow-up question succeeds and keeps history', !ask.loading && ask.chat === 4 && ask.hist === 4 && ask.input === '', ask);
  const req2 = JSON.parse(fs.readFileSync('tests/e2e/out/mock-last-request.json', 'utf8'));
  const lastUser2 = (req2.messages[req2.messages.length - 1] || {}).content || '';
  check('follow-up request includes question + prior history', req2.messages.length >= 4 && /这步棋为什么不好？/.test(lastUser2) && req2.messages.some(m => m.role === 'assistant'), { n: req2.messages.length });

  // chat log modal
  await ev('document.getElementById("btnChatLog").click()');
  await sleep(300);
  const logInfo = await J(`({open:!document.getElementById('modalChatLog').hidden, msgs:document.querySelectorAll('#chatLogList .chat-msg').length})`);
  check('chat log modal shows 4 messages', logInfo.open && logInfo.msgs === 4, logInfo);
  await cdp.screenshot('tests/e2e/out/e2e-chatlog.png');
  await ev('JY.closeModal("modalChatLog")');

  // settings: proxy test success, bad model error
  await ev('document.getElementById("btnSettings").click()');
  await sleep(300);
  const setOpen = await J(`({open:!document.getElementById('modalSettings').hidden, model:document.getElementById('setModel').value, proxy:document.getElementById('setUseProxy').checked, status:document.getElementById('apiStatusTitle').textContent, detail:document.getElementById('apiStatusDetail').textContent})`);
  check('settings modal opens with proxy status', setOpen.open && setOpen.proxy && /本地代理/.test(setOpen.status), setOpen);
  await ev('document.getElementById("btnTestApi").click()');
  await sleep(800);
  const test1 = await J(`({hidden:document.getElementById('testResult').hidden, cls:document.getElementById('testResult').className, text:document.getElementById('testResult').textContent, btn:document.getElementById('btnTestApi').textContent})`);
  check('test connection via proxy succeeds', !test1.hidden && /ok/.test(test1.cls) && /连接成功/.test(test1.text) && test1.btn === '测试连接', test1);
  await ev(`document.getElementById('setModel').value='bad-model'; document.getElementById('btnTestApi').click();`);
  await sleep(800);
  const test2 = await J(`({cls:document.getElementById('testResult').className, text:document.getElementById('testResult').textContent})`);
  check('bad model name shows helpful error', /err/.test(test2.cls) && /模型名称.*不正确/.test(test2.text), test2);
  await cdp.screenshot('tests/e2e/out/e2e-settings-ai.png');

  // direct mode with mock base URL (CORS allowed by mock)
  await ev(`(()=>{document.getElementById('setModel').value='deepseek-chat'; document.getElementById('setUseProxy').checked=false; document.getElementById('setBaseUrl').value='http://127.0.0.1:5999'; document.getElementById('setApiKey').value='test-key';})()`);
  await ev('document.getElementById("btnTestApi").click()');
  await sleep(900);
  const test3 = await J(`({cls:document.getElementById('testResult').className, text:document.getElementById('testResult').textContent, btn:document.getElementById('btnTestApi').textContent})`);
  check('direct browser mode test succeeds against CORS-enabled mock', /ok/.test(test3.cls) && /连接成功/.test(test3.text), test3);
  // bad key direct → change mock key? simulate by clearing key & closing proxy? use no-key check on another: not needed.
  await ev('document.getElementById("btnSaveSettings").click()');
  await sleep(350);
  const saved = await J(`({open:!document.getElementById('modalSettings').hidden, settings:JY.state.settings, toast:Array.from(document.querySelectorAll('.toast')).map(t=>t.textContent).join(' / ')})`);
  check('settings saved and modal closes', !saved.open && saved.settings.useProxy === false && saved.settings.baseUrl === 'http://127.0.0.1:5999' && saved.settings.apiKey === 'test-key', { open: saved.open, useProxy: saved.settings.useProxy, baseUrl: saved.settings.baseUrl, toast: saved.toast });

  // clear chat
  await ev('document.getElementById("btnChatLog").click()');
  await sleep(200);
  await ev('document.getElementById("btnClearChat").click()');
  await sleep(250);
  const cleared = await J(`({chat:JY.state.chatLog.length, hist:JY.state.apiHistory.length, text:document.getElementById('chatLogList').innerText})`);
  check('clear chat resets history', cleared.chat === 0 && cleared.hist === 0 && /还没有对话/.test(cleared.text), cleared);
  await ev('JY.closeModal("modalChatLog")');

  console.log('LOGS:', cdp.logs.filter(l => !l.includes('Password field')).join('\n') || '(none)');
  const failed = results.filter(x => !x.ok);
  console.log(`SUMMARY: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) console.log('FAILED:', failed.map(f => f.name).join('; '));
  cdp.close();
})().catch(e => { console.error(e); process.exit(1); });
