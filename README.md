# Antigravity 插件市场 (Antigravity Plugin Market)

> 开源、跨平台（Windows / macOS / Linux）、零外部运行依赖的 **Antigravity 直连 GitHub 精选插件市场**。

## 核心特性（v1.1.0）

- **双官方界面入口**：支持 Antigravity 左侧主导航栏全屏 MCP App 入口与右侧辅助栏 Sidecar 面板，零 Token 消耗。
- **跨平台自适应存储**：默认对接 Antigravity 原生插件目录 `~/.gemini/config/plugins`（Windows / macOS / Linux 通用），也支持环境变量 `AGY_MARKET_WORKSPACE_ROOT` 或便携工作区。
- **海内外双路竞速 + 实时分块下载进度（v1.1.0）**：并发启动 GitHub 官方直连与可选加速节点，界面实时显示命中链路、已下载 MB、速度与进度条；关闭加速后 100% 仅请求 GitHub 官方域名。
- **零隐私装后依赖与配置引导（v1.1.0）**：自动检测缺失的 `node_modules`（支持 `--ignore-scripts` 安全一键补装）以及 `mcp_config.json` 声明的环境变量名是否已配置（**绝不读取或回显任何密钥值**）。
- **按需 README 预览与一键翻译（v1.1.0）**：安装前即可在详情页按需拉取公开 README 概览并一键翻译为中文，不预下载源码包。
- **跨宿主兼容性预警（v1.1.0）**：自动识别 VS Code / Cursor / Codex / 浏览器扩展等非 Antigravity 仓库并提前预警。
- **无隐私脱敏清单备份与换机还原（v1.1.0）**：一键导出已装插件清单、启停状态与通用偏好，自动剔除 Token、密钥、环境变量值与本机绝对路径，支持换机一键还原。
- **Sidecar HTTP 安全加固（v1.1.0）**：增加 `Host`/`Origin` 反 DNS 重绑定校验与每请求随机 Nonce CSP 策略。
- **全英文海外专区、一键批量翻译、已装插件开关、运行活性体检与零预下载历史回档**。

## 本地测试与构建

```bash
npm test
npm run build:mcp-app
```

## 开源协议

基于 [MIT License](./LICENSE) 开源。
