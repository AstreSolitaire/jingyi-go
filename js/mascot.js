/* 鲸弈 · 鲸鱼娘小鲸的互动动效：点击欢呼、气泡音符、放大互动舞台 */
(function () {
  'use strict';
  const A = window.JY, $ = A.$;

  const CHEERS = [
    '加油呀！落子前先数气，小鲸相信你～',
    '形势不好也没关系，慢慢下，好棋会来的♪',
    '想学开局的话，打开「导入」里的 101 布局研究棋谱看看吧！',
    '先占角，再守角或挂角，不要一上来就贴着对方下哦～',
    '被提子也不要灰心，复盘之后又是一条好汉！',
    '点一下棋盘交叉点，小鲸就在旁边给你加油♡',
    'KataGo 和本地轻量引擎都在帮你，不过最棒的还是你自己的判断呀～',
    '小鲸的尾巴在摇啦！这盘棋一定会越下越好的。'
  ];
  let cheerIndex = 0;

  function boop(stage, big) {
    if (!stage) return;
    stage.classList.remove('boop');
    // 强制重排以便重复点击时重新播放动画
    void stage.offsetWidth;
    stage.classList.add('boop');
    clearTimeout(stage._boopTimer);
    stage._boopTimer = setTimeout(function () { stage.classList.remove('boop'); }, 1250);

    if (stage.id === 'coachStage') {
      const card = $('coachCard');
      if (card) {
        card.dataset.mood = 'happy';
        clearTimeout(A._stageMoodTimer);
        A._stageMoodTimer = setTimeout(function () {
          if (!card) return;
          card.dataset.mood = A.state.coachMood || 'normal';
        }, 1900);
      }
    }
    if (big) {
      const line = $('mascotLine');
      if (line) {
        line.textContent = CHEERS[cheerIndex % CHEERS.length];
        cheerIndex++;
        line.classList.remove('pop');
        void line.offsetWidth;
        line.classList.add('pop');
      }
    }
  }

  A.openMascotModal = function () {
    A.openModal('modalMascot');
  };

  function bindMascot() {
    const stages = document.querySelectorAll('.mascot-stage');
    for (const stage of stages) {
      if (stage.dataset.bound === '1') continue;
      stage.dataset.bound = '1';
      stage.addEventListener('click', function (e) {
        e.preventDefault();
        boop(stage, stage.id === 'mascotBigStage');
      });
    }
    const zoom = $('btnMascotZoom');
    if (zoom && zoom.dataset.bound !== '1') {
      zoom.dataset.bound = '1';
      zoom.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        A.openMascotModal();
      });
    }
  }
  A.bindMascot = bindMascot;
  A.boopMascot = boop;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindMascot);
  else bindMascot();
})();
