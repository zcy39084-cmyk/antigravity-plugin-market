---
name: antigravity-plugin-market
description: Open and use Antigravity 插件市场 (Antigravity Plugin Market) inside Antigravity (left-sidebar full-page MCP App entrypoint and right-hand auxiliary pane) to browse curated cross-platform GitHub plugins by category, translate English plugin descriptions into Chinese, search GitHub directly, install compatible plugins, toggle enabled state, run runtime health diagnostics, and check or roll back versions. Use whenever the user asks to open the plugin marketplace, browse/install/update Antigravity plugins from GitHub, or diagnose installed plugins.
---

# Antigravity 插件市场

**Antigravity 插件市场** 是一款开源、跨平台（Windows / macOS / Linux）、零外部运行依赖的直连 GitHub 精选插件市场，基于 Antigravity 官方插件协议与 MCP Apps 规范构建。

## 两个官方界面入口

1. **左侧主导航栏全屏入口（推荐）**：通过 MCP App `global` 入口自动出现在左侧主导航栏（名为 **「Antigravity 插件市场」**），点击即可全屏浏览；也可在右侧辅助栏 `+` 号菜单中打开。
2. **右侧辅助栏快捷跳转胶囊**：

[打开 Antigravity 插件市场](sidecar://antigravity-plugin-market/market_hub/)

## 主要特性

- **跨平台自适应存储**：默认直接对接 Antigravity 原生插件目录 `~/.gemini/config/plugins`（缓存数据存放在 `~/.gemini/antigravity-plugin-market-data`）；也支持通过环境变量 `AGY_MARKET_WORKSPACE_ROOT` 或便携目录结构自定义工作区位置。
- **海内外双路竞速下载**：默认同时发起 GitHub 官方直连与加速节点竞速，海外用户毫秒级直连 GitHub，国内用户自动择优走加速通道；也可在设置中关闭加速节点，保持 100% 纯官方 GitHub 流量。
- **全英文专区与一键翻译**：收录海外官方与高星开源生态插件，支持内置术语表瞬时切换与一键批量翻译。
- **零配额更新检查、净替换更新与历史回档**：纯 Node.js 安全下载解压（无需本地 Git），更新验证通过后自动清理旧版残留，支持按需拉取历史版本标签回档。
- **已装插件一键开关与运行活性体检**：安全启停已安装插件，检测清单、依赖、MCP 工具缓存、Sidecar 进程活性与旧代码未重启等问题并支持一键修复。
