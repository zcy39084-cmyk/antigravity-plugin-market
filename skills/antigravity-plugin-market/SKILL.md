---
name: antigravity-plugin-market
description: Open and use Antigravity 插件市场 (Antigravity Plugin Market) inside Antigravity (left-sidebar full-page MCP App entrypoint and right-hand auxiliary pane) to browse curated cross-platform GitHub plugins by category, translate English plugin descriptions and READMEs into Chinese, search GitHub directly, install compatible plugins with live progress, manage zero-download bookmarks, detect multi-plugin conflicts, lock or roll back versions, run runtime health diagnostics, and safely clean workspace caches. Use whenever the user asks to open the plugin marketplace, browse/install/update Antigravity plugins from GitHub, check plugin conflicts, or diagnose installed plugins.
---

# Antigravity 插件市场

**Antigravity 插件市场** 是一款开源（MIT 协议）、跨平台（Windows / macOS / Linux）、零外部运行依赖的直连 GitHub 精选插件市场与治理中心，基于 Antigravity 官方插件协议与 MCP Apps 规范构建。

## 两个官方界面入口

1. **左侧主导航栏全屏入口（推荐）**：通过 MCP App `global` 入口自动出现在左侧主导航栏（名为 **「Antigravity 插件市场」**），点击即可全屏浏览；也可在右侧辅助栏 `+` 号菜单中打开。
2. **右侧辅助栏快捷跳转胶囊**：

[打开 Antigravity 插件市场](sidecar://antigravity-plugin-market/market_hub/)

## 主要特性 (`v1.2.0`)

- **跨平台自适应存储**：默认直接对接 Antigravity 原生插件目录 `~/.gemini/config/plugins`（缓存数据存放在 `~/.gemini/antigravity-plugin-market-data`）；也支持通过环境变量 `AGY_MARKET_WORKSPACE_ROOT` 或便携目录结构自定义工作区位置。
- **海内外双路竞速与实时进度下载**：`T=0ms` 并发 GitHub 官方直连与加速节点竞速并实时展示速率与 MB 进度；可在设置中关闭加速节点，保持 100% 纯官方 GitHub 流量。
- **全英文专区、按需 README 预览与一键翻译**：收录 60+ 精选插件（含 15+ 全英文海外高星专区），支持内置术语表瞬时切换、一键全专区翻译与按需拉取/翻译仓库 README。
- **零下载收藏夹与版本锁定**：支持纯元数据种草收藏（绝不提前下载压缩包），支持锁定当前版本或跳过特定 Release 并在「一键全部更新」时自动跳过。
- **4 类多插件冲突雷达与运行活性体检**：静态扫描同名 Skill、同名 MCP、Sidecar 端口冲突与常驻规则重叠；深度检测清单、依赖与运行活性，提供零隐私装后引导与 `--ignore-scripts` 安全装依赖。
- **无隐私脱敏备份与超谨慎两步空间瘦身**：一键导出/还原脱敏插件清单（不含 Token 与本地路径）；严格限定工作区内的预演 + 确认两步清理，永久保护已装插件与核心配置。
- **公益开源与透明赞助**：顶部提供克制的「💖 支持」赞赏弹窗（微信/支付宝自愿打赏），以及支持一键彻底关闭、零点击追踪的透明赞助推荐位。
