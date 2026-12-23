KataGo — 可选的开源围棋分析引擎后端
====================================
本目录中的二进制与模型权重来自 KataGo 官方 GitHub 发布页（未做修改）：
  - 引擎：KataGo v1.19.0（Eigen (CPU) 后端，Windows x64 构建）
    https://github.com/lightvector/KataGo/releases/tag/v1.19.0
    文件：katago-v1.19.0-eigen-windows-x64.zip
  - 模型：b10c384h6nbttflrs.bin.gz（10.5M 参数，官方小型网络）
    https://github.com/lightvector/KataGo/releases/tag/v1.17.1
  - 项目主页与许可：https://github.com/lightvector/KataGo （MIT License，见 LICENSE-KataGo.txt）

本软件通过 KataGo 的 Analysis Engine 协议（JSON Lines）调用它：
  katago analysis -model models/<model>.bin.gz -config analysis.cfg
配置由 server.js 在首次启动时自动生成（tools/katago/analysis.cfg）。

在其他机器上可用 `node tools/setup-katago.js` 重新下载并安装；也可通过环境变量
KATAGO_BIN / KATAGO_MODEL / KATAGO_CONFIG 指向你自己的 KataGo 可执行文件与模型。
未安装时，软件会自动使用内置的本地轻量引擎，所有功能仍可离线使用。
