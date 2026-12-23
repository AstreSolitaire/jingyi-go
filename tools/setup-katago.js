#!/usr/bin/env node
'use strict';
/*
 * 一键下载并安装 KataGo 官方开源分析引擎（Eigen CPU 构建）与小型网络模型，
 * 供「鲸弈」作为可选后端使用（最佳走法右上角切换 轻量 / KataGo）。
 *
 * 用法（项目根目录）： node tools/setup-katago.js [--force]
 * 下载源（均为 GitHub 官方 release 资源）：
 *   - 引擎：https://github.com/lightvector/KataGo/releases/tag/v1.19.0
 *   - 模型：https://github.com/lightvector/KataGo/releases/tag/v1.17.1
 * 已安装时脚本会直接跳过；不会上传任何数据。
 * 提示：CPU 后端可运行但较慢（每步约 0.15–0.3 秒 × 访问次数）。如有 NVIDIA 显卡，
 * 可自行从 KataGo 官方 release 下载 CUDA 版并以 KATAGO_BIN 指向它，速度会快很多。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const KDIR = path.join(ROOT, 'tools', 'katago');
const BIN_DIR = path.join(KDIR, 'bin');
const MODEL_DIR = path.join(KDIR, 'models');
const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const BIN_NAME = IS_WIN ? 'katago.exe' : 'katago';

const ENGINE_TAG = 'v1.19.0';
const MODEL_TAG = 'v1.17.1';
const MODEL_FILE = 'b10c384h6nbttflrs.bin.gz';
const ENGINE_URL = IS_WIN
  ? 'https://github.com/lightvector/KataGo/releases/download/' + ENGINE_TAG + '/katago-' + ENGINE_TAG + '-eigen-windows-x64.zip'
  : 'https://github.com/lightvector/KataGo/releases/download/' + ENGINE_TAG + '/katago-' + ENGINE_TAG + '-eigen-linux-x64.zip';
const MODEL_URL = 'https://github.com/lightvector/KataGo/releases/download/' + MODEL_TAG + '/' + MODEL_FILE;

const FORCE = process.argv.includes('--force');
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

function log(msg) { console.log(msg); }

/** 下载到文件，支持断点续传与重试。 */
async function download(url, dest, label) {
  if (!FORCE && fs.existsSync(dest) && fs.statSync(dest).size > 1024) {
    log('  · 已存在，跳过下载：' + path.relative(ROOT, dest));
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let attempt = 0;
  while (attempt < 6) {
    attempt++;
    let start = 0;
    try { if (fs.existsSync(dest)) start = fs.statSync(dest).size; } catch (e) { start = 0; }
    try {
      const headers = { 'User-Agent': 'JingYi-Setup/1.0' };
      if (start > 0) headers['Range'] = 'bytes=' + start + '-';
      const res = await fetch(url, { headers: headers, redirect: 'follow' });
      if (res.status === 416) { log('  · 文件已完整：' + label); return; }
      if (!res.ok && res.status !== 206) throw new Error('HTTP ' + res.status);
      const append = res.status === 206 && start > 0;
      const total = res.headers.get('content-length') ? Number(res.headers.get('content-length')) + (append ? start : 0) : 0;
      const tmp = dest + (append ? '.part' : '');
      if (!append) { start = 0; }
      const out = fs.createWriteStream(tmp, { flags: append ? 'a' : 'w' });
      const reader = res.body.getReader();
      let got = start, lastLog = Date.now();
      try {
        while (true) {
          const r = await reader.read();
          if (r.done) break;
          const chunk = Buffer.from(r.value);
          if (!out.write(chunk)) await new Promise(function (resolve) { out.once('drain', resolve); });
          got += chunk.length;
          if (Date.now() - lastLog > 2500) {
            lastLog = Date.now();
            log('    ' + label + ' 已下载 ' + (got / 1048576).toFixed(1) + ' MB' + (total ? ' / ' + (total / 1048576).toFixed(1) + ' MB' : ''));
          }
        }
      } finally {
        await new Promise(function (resolve) { out.end(resolve); });
      }
      if (total && got < total) throw new Error('下载未完成（' + got + '/' + total + '）');
      if (start > 0 && append) {
        // 把已有前缀与续传部分拼接
        const combined = Buffer.concat([fs.readFileSync(dest), fs.readFileSync(tmp)]);
        fs.writeFileSync(dest, combined);
        fs.unlinkSync(tmp);
      } else {
        fs.renameSync(tmp, dest);
      }
      log('  ✓ 已下载：' + label + '（' + (fs.statSync(dest).size / 1048576).toFixed(1) + ' MB）');
      return;
    } catch (err) {
      log('  ! 第 ' + attempt + ' 次下载失败：' + (err.message || err));
      if (attempt >= 6) throw err;
      await sleep(1500 + attempt * 800);
    }
  }
}

function extractZip(zipPath, destDir, label) {
  fs.mkdirSync(destDir, { recursive: true });
  log('  · 解压 ' + label + ' …');
  let r;
  if (IS_WIN) {
    r = spawnSync('powershell.exe', ['-NoProfile', '-Command',
      'Expand-Archive -LiteralPath "' + zipPath.replace(/'/g, "''") + '" -DestinationPath "' + destDir.replace(/'/g, "''") + '" -Force'], { stdio: 'inherit' });
  } else {
    r = spawnSync('unzip', ['-o', '-q', zipPath, '-d', destDir], { stdio: 'inherit' });
  }
  if (r.error) throw new Error('解压失败（需要系统自带 unzip/PowerShell）：' + r.error.message);
  if (r.status !== 0) throw new Error('解压失败，退出码 ' + r.status);
}

async function main() {
  log('');
  log('  鲸弈 · 安装可选引擎 KataGo（官方 Eigen 构建 + 小型网络模型）');
  log('  ───────────────────────────────────────────────────────────');
  if (!IS_WIN && !IS_LINUX) {
    log('  当前平台（' + process.platform + '）没有官方 Eigen 预编译包。');
    log('  请从 https://github.com/lightvector/KataGo/releases 手动下载对应二进制，');
    log('  然后设置环境变量 KATAGO_BIN 与 KATAGO_MODEL 指向可执行文件与模型文件后重启 server.js。');
    return;
  }
  fs.mkdirSync(BIN_DIR, { recursive: true });
  fs.mkdirSync(MODEL_DIR, { recursive: true });
  fs.mkdirSync(path.join(KDIR, 'logs'), { recursive: true });

  const binPath = path.join(BIN_DIR, BIN_NAME);
  const modelPath = path.join(MODEL_DIR, MODEL_FILE);

  if (FORCE || !fs.existsSync(binPath)) {
    const zipPath = path.join(KDIR, 'katago-eigen.zip');
    log('① 下载 KataGo 引擎（' + ENGINE_TAG + ' Eigen 构建，约 6 MB）');
    await download(ENGINE_URL, zipPath, 'katago-eigen.zip');
    extractZip(zipPath, BIN_DIR, 'KataGo 引擎');
    try { fs.unlinkSync(zipPath); } catch (e) { /* ignore */ }
  } else {
    log('① 检测到引擎已安装：' + path.relative(ROOT, binPath));
  }

  log('② 下载小型网络模型（' + MODEL_FILE + '，约 37 MB）');
  await download(MODEL_URL, modelPath, MODEL_FILE);

  // 附带许可与来源说明
  const readme = path.join(KDIR, 'README.txt');
  if (!fs.existsSync(readme)) {
    fs.writeFileSync(readme, [
      'KataGo — 可选的开源围棋分析引擎后端',
      '引擎：' + ENGINE_URL,
      '模型：' + MODEL_URL,
      '项目主页与许可：https://github.com/lightvector/KataGo',
      '本软件通过 KataGo 的 Analysis Engine 协议（JSON Lines）调用它。',
      '未安装时软件会自动使用内置本地轻量引擎，所有功能仍可离线使用。',
      ''
    ].join('\n'), 'utf8');
  }

  if (!fs.existsSync(binPath)) throw new Error('安装后未找到可执行文件：' + binPath);
  if (!fs.existsSync(modelPath)) throw new Error('安装后未找到模型文件：' + modelPath);
  log('');
  log('  ✓ KataGo 安装完成！');
  log('    引擎：' + path.relative(ROOT, binPath));
  log('    模型：' + path.relative(ROOT, modelPath));
  log('  请重启 `node server.js`，页面「最佳走法」右上角的 KataGo 按钮即可点击切换。');
  log('');
}

main().catch(function (err) {
  console.error('\n安装失败：' + (err.message || err));
  console.error('可稍后重试 node tools/setup-katago.js（支持断点续传），或参考 tools/katago/README.txt 手动安装。');
  process.exit(1);
});
