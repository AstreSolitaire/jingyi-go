# 浏览器端到端自测（可选，开发用）

这些脚本不是应用运行时的依赖。它们通过 Chrome DevTools Protocol（CDP）驱动一个真实的 Chrome 页面，覆盖落子、候选点、曲线上/悬停、导入导出、棋谱库、人机对局以及 AI 教练（配合本地模拟大模型）等流程。需要本机安装 Chrome / Edge，且 Node.js 22+（脚本使用了内置 `WebSocket` 与 `fetch`；应用本身只需要 Node 18+）。

## 文件

| 文件 | 作用 |
| --- | --- |
| `cdp.js` | 零依赖 CDP 小工具：连接调试端口、导航、执行脚本、真实鼠标点击/移动、截图、收集控制台日志 |
| `e2e-full.js` | 24 项 UI 流程测试（使用 5173 端口的普通服务） |
| `e2e-ai.js` | 13 项 AI 教练流程测试（使用 5174 端口的代理服务 + 本地模拟大模型） |
| `mock-llm.js` | 本地模拟 OpenAI 兼容 `/chat/completions`：验证请求头/上下文、延迟 550ms 模拟思考、对 `bad-model` 返回 404、允许跨域以测试浏览器直连 |
| `out/` | 运行脚本时自动创建：截图与 `mock-last-request.json` |

所有命令都请在**项目根目录**执行（脚本中的相对路径依赖当前目录）。

## 准备：启动带调试端口的 Chrome

先关闭之前用于调试的 Chrome（或换一个端口/用户目录），然后：

```bash
# Windows（Git Bash；路径按本机安装位置调整）
"/c/Program Files/Google/Chrome/Application/chrome.exe" \
  --headless=new --disable-gpu --no-first-run --no-default-browser-check \
  --remote-debugging-port=9333 \
  --user-data-dir="C:/Users/<你的用户名>/AppData/Local/Temp/jingyi-chrome-profile" \
  --window-size=1440,1000 about:blank
```

```bash
# macOS
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --disable-gpu --remote-debugging-port=9333 \
  --user-data-dir=/tmp/jingyi-chrome-profile --window-size=1440,1000 about:blank
```

```powershell
# Windows PowerShell
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --disable-gpu --remote-debugging-port=9333 --user-data-dir="$env:TEMP\jingyi-chrome-profile" --window-size=1440,1000 about:blank
```

确认调试端口可用：`curl http://127.0.0.1:9333/json/version`。

## 运行 UI 流程测试（e2e-full）

1. 另开终端启动普通服务（端口 5173，无需 API Key）：

   ```bash
   node server.js
   ```

2. 运行脚本（约 35 秒）：

   ```bash
   node tests/e2e/e2e-full.js
   ```

   脚本会清空当前页面的 `localStorage`，从空棋盘开始，依次验证：初始候选与复盘、黑 D4 落子、研究视角页签、候选悬停高亮、曲线悬停/点击回看、双停终局、新对局 9 路人机（我执白，AI 自动执黑并应手）、形势图与手数、保存并入库、从棋谱库恢复、示例 SGF 导入、认输、无 Key 时的 AI 引导、对话记录打开等。

   输出每项 `PASS / FAIL` 与 `SUMMARY: 24/24 passed`；截图位于 `tests/e2e/out/`。

## 运行 AI 教练流程测试（e2e-ai）

需要第二个应用服务实例（端口 5174）把上游指向本地模拟大模型：

```bash
# 终端 A：模拟大模型（端口 5999）
node tests/e2e/mock-llm.js

# 终端 B：代理服务（端口 5174）
# Git Bash / macOS / Linux
PORT=5174 DEEPSEEK_API_KEY=test-key DEEPSEEK_BASE_URL=http://127.0.0.1:5999 DEEPSEEK_MODEL=deepseek-chat node server.js
```

```powershell
# Windows PowerShell（终端 B）
$env:PORT="5174"; $env:DEEPSEEK_API_KEY="test-key"; $env:DEEPSEEK_BASE_URL="http://127.0.0.1:5999"; $env:DEEPSEEK_MODEL="deepseek-chat"; node server.js
```

然后：

```bash
node tests/e2e/e2e-ai.js
```

脚本会打开 `http://127.0.0.1:5174/`，验证：代理健康检查与「AI 已连接」徽标、点击 AI 复盘后的思考中状态（模拟接口延迟 550ms）、回答的 Markdown 渲染与对话记录、请求体中包含鲸鱼娘系统提示与棋局上下文、追问与历史、设置面板、本地代理测试连接成功、错误模型名提示、关闭代理后浏览器直连模拟接口（CORS）测试成功、保存设置与清空对话。

输出 `SUMMARY: 13/13 passed`。控制台里可能出现一条 `404 (Not Found)` 日志，这是「错误模型名」用例故意让模拟上游返回 404 所致，属于预期现象。

## 说明

- 脚本使用 `Runtime.evaluate` 仅用于读取状态、设置输入框内容或触发个别必要的滚动/清理操作；落子、曲线点击、候选行悬停等关键交互走真实的 CDP 鼠标事件（`Input.dispatchMouseEvent`）。
- 若你的 Chrome 安装路径或调试端口不同，请修改启动命令与 `cdp.js` 中默认端口（`connect(9333)`）。
- 运行脚本会覆盖 `tests/e2e/out/` 下的同名截图与请求记录。
