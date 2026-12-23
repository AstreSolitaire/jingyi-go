'use strict';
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
  const shot = async name => { await cdp.screenshot('tests/e2e/out/' + name + '.png'); };
  const wait = sleep;
  await cdp.setViewport(1440, 1000);
  await cdp.navigate('http://127.0.0.1:5173/');
  await ev('localStorage.clear()');
  await cdp.navigate('http://127.0.0.1:5173/');
  await wait(1900);

  /* ---------- 1. 初始局面与落子 ---------- */
  check('initial 19x19 pvp empty', await ev('JY.state.size===19 && JY.state.mode==="pvp" && JY.state.moves.length===0'));
  const init = await J(`({pr:JY.state.evals.filter(e=>e.precise).length, markers:document.querySelectorAll('#arrows g').length, rows:document.querySelectorAll('#bestList .move-row').length, status:document.getElementById('reviewStatus').textContent})`);
  check('initial review done + 3 candidates + 3 rows', init.pr === 1 && init.markers === 3 && init.rows === 3, init);

  const boardRect = () => J(`(()=>{const r=document.getElementById('board').getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height};})()`);
  const pointAt = (r, x, y, size) => ({ x: r.x + r.w * (6 + 88 * x / (size - 1)) / 100, y: r.y + r.h * (6 + 88 * y / (size - 1)) / 100 });
  let r = await boardRect();
  let p = pointAt(r, 3, 15, 19);
  await cdp.click(p.x, p.y);
  await wait(1300);
  const s1 = await J(`({moves:JY.state.moves.length, activeSide:JY.state.activeSide, coords:JY.state.moves.map(m=>m.coord), pr:JY.state.evals.filter(e=>e.precise).length, markers:document.querySelectorAll('#arrows g').length, ribbon:document.getElementById('moveRibbon').innerText, q:document.getElementById('qualitySummary').innerText, meta:document.getElementById('bestMetaText').textContent})`);
  check('black D4 placed, white to move, review precise', s1.moves === 1 && s1.coords[0] === 'D4' && s1.activeSide === 2 && s1.pr === 2 && s1.markers === 3, s1);
  await shot('e2e-after-move');

  /* ---------- 2. 研究视角页签 ---------- */
  await ev(`document.querySelector('#sideTabs button[data-side="1"]').click()`);
  await wait(800);
  const s2 = await J(`({activeSide:JY.state.activeSide, hint:document.getElementById('bestHintText').textContent, disabled:Array.from(document.querySelectorAll('#bestList .play-btn')).map(b=>b.disabled), meta:document.getElementById('bestMetaText').textContent, markers:document.querySelectorAll('#arrows g').length})`);
  check('black research tab disables play buttons', s2.activeSide === 1 && s2.disabled.length === 3 && s2.disabled.every(Boolean) && /假设黑方/.test(s2.meta) && s2.markers === 3, s2);
  await shot('e2e-research-tab');
  await ev(`document.querySelector('#sideTabs button[data-side="2"]').click()`);
  await wait(300);

  /* ---------- 3. 悬停候选 / 曲线提示 / 点击回看 ---------- */
  const hover = await J(`(()=>{const row=document.querySelector('#bestList .move-row'); row.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})); return {ring:document.getElementById('arrows').innerHTML.includes('#ffe29a'), idx:JY.state.hoverCandIdx};})()`);
  check('hover row highlights candidate marker', hover.ring, hover);
  await ev(`document.getElementById('bestList').dispatchEvent(new MouseEvent('mouseleave',{bubbles:true}))`);
  const cp = await J(`(()=>{const r=document.getElementById('evalChart').getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height};})()`);
  await cdp.move(cp.x + cp.w * 0.25, cp.y + cp.h * 0.5);
  await wait(250);
  const tip = await J(`({hidden:document.getElementById('chartTip').hidden, text:document.getElementById('chartTip').innerText})`);
  check('chart hover shows tooltip', !tip.hidden && /黑方胜率/.test(tip.text), tip);
  await shot('e2e-chart-hover');
  await cdp.click(cp.x + cp.w * 0.09, cp.y + cp.h * 0.5);
  await wait(500);
  const s3 = await J(`({cursor:JY.state.cursor, chip:!document.getElementById('reviewChip').hidden, coach:document.getElementById('coachText').innerText.slice(0,26)})`);
  check('chart click seeks to earlier ply and shows review chip', s3.cursor === 0 && s3.chip && /回看/.test(s3.coach), s3);
  await shot('e2e-review-cursor0');
  await ev('document.getElementById("btnBackLatest").click()');
  await wait(900);

  /* ---------- 4. 双停终局 ---------- */
  await ev('document.getElementById("btnPass").click()');
  await wait(500);
  await ev('document.getElementById("btnPass").click()');
  await wait(800);
  const s4 = await J(`({moves:JY.state.moves.length, ended:JY.currentSnap().ended, overlay:!document.getElementById('boardOverlay').hidden, title:document.getElementById('resTitle').textContent, text:document.getElementById('resText').textContent, meta:document.getElementById('bestMetaText').textContent, status:document.getElementById('reviewStatus').textContent})`);
  check('two passes end game with score overlay', s4.moves === 3 && s4.ended && s4.overlay && /胜|和棋/.test(s4.title), s4);
  await shot('e2e-pass-end');
  await ev('document.getElementById("btnResReview").click()');
  await wait(250);
  check('view-review hides overlay', await ev('document.getElementById("boardOverlay").hidden'));

  /* ---------- 5. 新对局：9 路人机（我执白） ---------- */
  await ev('document.getElementById("btnNew").click()');
  await wait(250);
  check('new game modal opens', await ev('!document.getElementById("modalNew").hidden'));
  await ev(`(()=>{const r=document.querySelector('input[name="newSize"][value="9"]'); r.checked=true; r.dispatchEvent(new Event('change',{bubbles:true})); document.getElementById('newMode').value='ai-white'; document.getElementById('newLevel').value='fast';})()`);
  const komiVal = await ev(`document.getElementById('newKomi').value`);
  await shot('e2e-new-modal');
  await ev('document.getElementById("btnStartNew").click()');
  await wait(2800);
  const s5 = await J(`({size:JY.state.size, komi:JY.state.komi, mode:JY.state.mode, moves:JY.state.moves.length, colors:JY.state.moves.map(m=>m.color), toPlay:JY.currentSnap().toPlay, thinking:JY.state.aiThinking, meta:document.getElementById('bestMetaText').textContent, coords:JY.state.moves.map(m=>m.coord)})`);
  check('9x9 AI game: AI black moves automatically', s5.size === 9 && s5.mode === 'ai-white' && s5.moves >= 1 && s5.colors[0] === 1 && s5.toPlay === 2 && !s5.thinking, s5);
  check('9x9 default komi auto 6.5', komiVal === '6.5' && s5.komi === 6.5, { komiVal, komi: s5.komi });
  await shot('e2e-9x9-ai');

  const humanIdx = await ev(`(()=>{const s=JY.currentSnap(); const mv=GoRules.generateLegalMoves(s.board, 9, 2, s.koPoint, true); return mv.length ? mv[Math.floor(mv.length/2)] : -1;})()`);
  r = await boardRect();
  p = pointAt(r, humanIdx % 9, (humanIdx / 9) | 0, 9);
  await cdp.click(p.x, p.y);
  await wait(2500);
  const s6 = await J(`({moves:JY.state.moves.length, colors:JY.state.moves.map(m=>m.color), toPlay:JY.currentSnap().toPlay, thinking:JY.state.aiThinking, ended:JY.currentSnap().ended, overlay:!document.getElementById('boardOverlay').hidden, coords:JY.state.moves.map(m=>m.coord), toast:Array.from(document.querySelectorAll('.toast')).map(t=>t.textContent).join(' / ')})`);
  check('human white move triggers AI reply', s6.moves >= 3 && s6.colors[1] === 2 && s6.colors[2] === 1 && !s6.thinking, s6);

  /* ---------- 6. 形势图 / 手数 ---------- */
  await ev('document.getElementById("btnTerritory").click(); document.getElementById("btnNumbers").click();');
  await wait(450);
  const s7 = await J(`({tp:document.getElementById('btnTerritory').getAttribute('aria-pressed'), chip:!document.getElementById('territoryChip').hidden, chipText:document.getElementById('territoryChip').textContent, dots:document.querySelectorAll('#territoryLayer .territory-dot').length, np:document.getElementById('btnNumbers').getAttribute('aria-pressed'), nums:Array.from(document.querySelectorAll('#piecesLayer .stone')).filter(s=>s.textContent).length})`);
  check('territory overlay + move numbers render', s7.tp === 'true' && s7.chip && s7.dots > 0 && s7.np === 'true' && s7.nums > 0, s7);
  await shot('e2e-9x9-territory');
  await ev('document.getElementById("btnTerritory").click(); document.getElementById("btnNumbers").click();');

  /* ---------- 7. 保存与棋谱库 ---------- */
  await ev('document.getElementById("btnSave").click()');
  await wait(250);
  await ev(`(()=>{const t=document.getElementById('saveTitleInput'); t.value='九路快速测试局'; t.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await shot('e2e-save-modal');
  await ev('document.getElementById("btnSaveSgf").click()');
  await wait(500);
  const s8 = await J(`({hidden:document.getElementById('modalSave').hidden, count:document.getElementById('libraryCount').textContent, lib:JY.loadLibrary().map(x=>({title:x.title, moves:x.moves, size:x.size})), toast:Array.from(document.querySelectorAll('.toast')).map(t=>t.textContent).join(' / ')})`);
  check('save to library downloads SGF', s8.hidden && Number(s8.count) >= 1 && s8.lib[0].title === '九路快速测试局', s8);
  await ev('document.getElementById("btnLibrary").click()');
  await wait(300);
  check('library modal lists saved game', await ev('!document.getElementById("modalLibrary").hidden && document.querySelectorAll("#libraryList .lib-item").length >= 1'));
  await shot('e2e-library');
  await ev('JY.closeModal("modalLibrary")');

  // 新建一局后从棋谱库载入，验证分析数据一并恢复
  await ev('JY.startNewGame({size:19,komi:7.5,mode:"pvp",level:"standard"})');
  await wait(800);
  await ev('document.getElementById("btnLibrary").click()');
  await wait(300);
  await ev('document.querySelector("#libraryList [data-lib-action=load]").click()');
  await wait(1500);
  const libLoad = await J(`({size:JY.state.size,moves:JY.state.moves.length,title:JY.state.meta.title,mode:JY.state.mode,precise:JY.state.evals.filter(e=>e.precise).length,ribbon:document.getElementById('moveRibbon').innerText,overlay:!document.getElementById('boardOverlay').hidden})`);
  check('loading from library restores game, pvp mode and evals', libLoad.size === 9 && libLoad.moves >= 3 && libLoad.title === '九路快速测试局' && libLoad.mode === 'pvp' && libLoad.precise >= 1 && !/undefined/.test(libLoad.ribbon), libLoad);

  /* ---------- 8. 导入示例 SGF ---------- */
  await ev('document.getElementById("btnImport").click()');
  await wait(250);
  await shot('e2e-import-modal');
  await ev('document.getElementById("btnSample").click()');
  await wait(3400);
  const s9 = await J(`({hidden:document.getElementById('modalImport').hidden, size:JY.state.size, moves:JY.state.moves.length, title:JY.state.meta.title, black:JY.state.meta.black, white:JY.state.meta.white, pr:JY.state.evals.filter(e=>e.precise).length, total:JY.state.evals.length, cursor:JY.state.cursor, thinking:JY.state.aiThinking, mode:JY.state.mode, markers:document.querySelectorAll('#arrows g').length, ribbon:document.getElementById('moveRibbon').innerText, toast:Array.from(document.querySelectorAll('.toast')).map(t=>t.textContent).join(' / '), err:document.getElementById('importError').textContent})`);
  check('sample SGF imports 20 moves with metadata in pvp mode', s9.hidden && s9.size === 19 && s9.moves === 20 && s9.title === '星位布局示例' && s9.black === '示例·黑' && s9.white === '示例·白' && s9.mode === 'pvp' && !/undefined/.test(s9.ribbon), s9);
  check('imported review progresses, no auto AI', s9.pr >= 2 && !s9.thinking, { pr: s9.pr, total: s9.total, thinking: s9.thinking });
  await shot('e2e-imported');

  const cp2 = await J(`(()=>{const r=document.getElementById('evalChart').getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height};})()`);
  await cdp.click(cp2.x + cp2.w * 0.5, cp2.y + cp2.h * 0.5);
  await wait(450);
  const s10 = await J(`({cursor:JY.state.cursor, chip:!document.getElementById('reviewChip').hidden, overlay:!document.getElementById('boardOverlay').hidden, coach:document.getElementById('coachText').innerText.slice(0,24)})`);
  check('chart click on imported game seeks', s10.cursor > 0 && s10.cursor < 20 && s10.chip, s10);
  await shot('e2e-imported-review');
  await ev('document.getElementById("btnBackLatest").click()');
  await wait(700);

  /* ---------- 9. AI 无 Key 引导 / 设置 / 对话记录 ---------- */
  await ev('document.getElementById("btnAiReview").click()');
  await wait(350);
  const s11 = await J(`({open:!document.getElementById('modalSettings').hidden, coach:document.getElementById('coachText').innerText.slice(0,90), loading:JY.state.apiLoading, title:document.getElementById('apiStatusTitle').textContent, detail:document.getElementById('apiStatusDetail').textContent})`);
  check('AI review without key opens settings with guidance', s11.open && /API Key/.test(s11.coach) && !s11.loading, s11);
  await shot('e2e-settings');
  await ev('JY.closeModal("modalSettings")');
  await ev('document.getElementById("btnChatLog").click()');
  await wait(250);
  check('chat log modal opens', await ev('!document.getElementById("modalChatLog").hidden'));
  await ev('JY.closeModal("modalChatLog")');

  /* ---------- 10. 认输流程 ---------- */
  await ev('document.getElementById("btnResign").click()');
  await wait(250);
  check('resign asks confirmation', await ev('!document.getElementById("modalConfirm").hidden'));
  await ev('document.getElementById("confirmOk").click()');
  await wait(500);
  const s12 = await J(`({overlay:!document.getElementById('boardOverlay').hidden, title:document.getElementById('resTitle').textContent, kicker:document.getElementById('resKicker').textContent, result:JY.currentResultCode(), meta:document.getElementById('bestMetaText').textContent})`);
  check('resign ends game with overlay + result code', s12.overlay && /中盘认输/.test(s12.kicker) && /^[BW]\+R$/.test(s12.result), s12);
  await shot('e2e-resign');

  console.log('LOGS:', cdp.logs.filter(l => !l.includes('Password field')).join('\n') || '(none)');
  const failed = results.filter(x => !x.ok);
  console.log(`SUMMARY: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) console.log('FAILED:', failed.map(f => f.name).join('; '));
  cdp.close();
})().catch(e => { console.error(e); process.exit(1); });
