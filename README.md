# Antigravity 插件市场 (Antigravity Plugin Market)

> 开源、跨平台（Windows / macOS / Linux）、零外部运行依赖的 **Antigravity 直连 GitHub 精选插件市场**。

## 核心特性（v1.0.0）

- **双官方界面入口**：支持 Antigravity 左侧主导航栏全屏 MCP App 入口与右侧辅助栏 Sidecar 面板，零 Token 消耗。
- **跨平台自适应存储**：默认自动对接 Antigravity 原生插件目录 `~/.gemini/config/plugins`（Windows / macOS / Linux 通用），也支持通过环境变量 `AGY_MARKET_WORKSPACE_ROOT` 或便携目录自定义独立工作区。
- **海内外双路竞速下载**：并发启动 GitHub 官方直连与可选加速节点，海外用户直连毫秒级完成、国内用户自动择优走加速通道；关闭加速选项后 100% 仅访问 GitHub 官方域名。
- **全英文海外专区 + 一键批量翻译**：内置开发术语表与智能翻译缓存，精准翻译海外高星插件介绍。
- **零配额更新检查、净替换更新与历史回档**：纯 Node.js 安全解压（无需本地 Git），支持版本验证后净替换与按需拉取历史 Release/Tag/Commit 回档。
- **已装插件一键开关与运行活性体检**：安全启停插件，自动诊断注册表、依赖、MCP 服务与 Sidecar 进程状态并支持一键修复。

## 快速安装

将本仓库放入 Antigravity 插件目录（例如 `~/.gemini/config/plugins/antigravity-plugin-market`），重启或重载 Antigravity 即可在左侧导航栏看到 **「Antigravity 插件市场」**。

如需指定自定义存储工作区，可设置环境变量 `AGY_MARKET_WORKSPACE_ROOT`。

## 本地测试与构建

```bash
npm test
npm run build:mcp-app
```

## 开源协议

基于 [MIT License](./LICENSE) 开源。
