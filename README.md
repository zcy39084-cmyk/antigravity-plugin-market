<div align="center">

<img src="./assets/social-preview.jpg" width="100%" alt="Antigravity Plugin Market — Open-Source Cross-Platform GitHub Ecosystem" />

# ✦ Antigravity 插件市场

**开源、跨平台、零运行依赖的 Antigravity 直连 GitHub 精选插件市场与治理中心**

[简体中文](./README.md) · [English](./README_EN.md) · [界面演示](#界面实机演示) · [隐私与安全白皮书](./PRIVACY.md) · [更新日志](./CHANGELOG.md) · [赞助与支持](./SPONSORING.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/Version-v1.2.0-10b981.svg)](./CHANGELOG.md)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-6366f1.svg)](#快速安装)
[![Runtime Deps](https://img.shields.io/badge/Runtime%20Dependencies-0%20(Pure%20Node.js)-f59e0b.svg)](#技术架构与安全护栏)
[![CI](https://github.com/zcy39084-cmyk/antigravity-plugin-market/actions/workflows/ci.yml/badge.svg)](https://github.com/zcy39084-cmyk/antigravity-plugin-market/actions/workflows/ci.yml)

</div>

---

## 界面实机演示

> 以下均为 **`v1.2.0` 开源版实机运行截图**（深色模式；客户端同时内置自动 / 浅色 / 深色 / 晶透玻璃四套主题）。

### ✦ 精选插件主市场（60+ 高星开源生态 · 10 大分区 · 实时评分 · 收藏夹）
<img src="./assets/preview-marketplace.png" width="100%" alt="Antigravity 插件市场主界面演示" />

<details open>
<summary><strong>🌍 全英文海外专区（15+ 海外高星插件 · 专业术语一键翻译全专区）</strong></summary>
<br />
<img src="./assets/preview-english-zone.png" width="100%" alt="全英文海外专区与一键翻译演示" />
</details>

<details open>
<summary><strong>📡 运行活性体检 & 4 类多插件冲突雷达（同名 Skill / MCP / Sidecar 端口 / 规则竞争）</strong></summary>
<br />
<img src="./assets/preview-conflict-radar.png" width="100%" alt="插件活性体检与4类冲突雷达演示" />
</details>

---

## 为什么做 Antigravity 插件市场？

Antigravity 生态中优秀的开源 Skills、MCP Server 与工作流插件分散在数百个 GitHub 仓库里。手动克隆安装不仅耗时，还会遇到**版本更新难追踪、多插件同名技能/MCP 静默冲突、安装后不知怎么配密钥、换机难迁移、国内外网络体验割裂**等痛点。

**Antigravity 插件市场** 基于 Antigravity 官方插件协议与 **MCP Apps** 规范打造，**无需修改客户端本体、无需安装本地 Git、零第三方运行时依赖**，开箱即提供接近原生商店的浏览、翻译、安装、体检、排冲突与回档体验：

| 痛点场景 | 传统手动折腾 | Antigravity 插件市场 (`v1.2.0`) |
| :--- | :--- | :--- |
| **入口与稳定性** | 魔改客户端容易随更新失效 | **双官方协议入口**（左侧主导航全屏 MCP App + 右侧辅助面板），随官方更新永久稳固 |
| **跨平台与下载** | 依赖 Git CLI、各系统路径不统一 | **纯 Node.js 零依赖下载解压**，自动适配 Windows / macOS / Linux 原生插件目录 |
| **海内外网络** | 国内直连慢、海外不愿走代理 | **海内外双路竞速**（`T=0ms` 并发官方直连 + 可选加速节点），并可一键切换 100% 纯 GitHub 直连 |
| **海外英文插件** | 全英文仓库看不懂、难筛选 | 收录 **60+ 精选插件**（含 **15+ 全英文海外高星专区**），支持专业术语表 + **一键全专区翻译** |
| **更新与回档** | 覆盖残留旧文件、不敢点全部更新 | **零配额更新检查** + 净替换清旧版 + **按需历史版本回档** + **版本锁定 / 跳过特定版本** |
| **多插件打架** | 同名 Skill/MCP 静默覆盖、端口冲突 | **4 类静态冲突雷达**（Skill / MCP / Sidecar 端口 / 常驻规则重叠）+ 一键停用冲突项 |
| **安全与隐私** | 装后脚本风险、备份容易带出密钥 | 依赖安装强制 `--ignore-scripts`、装后引导**绝不读取密钥值**、备份**自动脱敏**、零遥测 |

---

## 核心功能全景

### 1. 双官方协议界面入口
- **左侧主导航全屏入口（推荐）**：通过 MCP App `global` 入口自动出现在 Antigravity 左侧主导航栏（**Antigravity 插件市场**），支持宽屏沉浸浏览、自动/深色/浅色/晶透玻璃四主题。
- **右侧辅助栏面板**：通过 Sidecar 本地服务挂载在右侧辅助面板，与左侧共享同一套本地数据引擎，并支持一键弹出浏览器大窗口。

### 2. 海内外双路竞速 & 100% 纯 GitHub 模式
- **智能竞速**：`T=0ms` 同时发起官方 GitHub `codeload` 直连与最优加速节点竞速，**谁先建连谁胜出**，并带 **500ms 实时下载速度与 MB 进度条**。
  - **海外用户**：毫秒级由 GitHub 官方直连直接胜出，零额外中转延迟。
  - **中国大陆用户**：自动择优走高速 Edge 节点，并支持 24 小时最快节点记忆与一键测速优选。
- **纯直连开关**：在设置中取消勾选加速节点，即可保证 **100% 仅访问官方 GitHub 域名**。

### 3. 精选生态、全英文专区与 GitHub 直搜
- 内置 **10 大功能分区、60+ 款精选开源插件**（提速省流、监控记忆、界面审美、编程工作流、技能库、联网数据、数据库后端、安全测试、多智能体、运维前沿）。
- **🌍 全英文海外专区**：支持专业开发者术语保真翻译与**一键翻译全专区**，告别机翻腔。
- **✨ 动态发现新插件**：每 5 天自动巡检（支持手动点击立即扫描）GitHub 最新高星 Antigravity 兼容仓库，审核通过即可纳入市场。
- **🔭 GitHub 直搜 & 任意仓库直装**：输入 `owner/repo` 或完整 URL 自动检测兼容性并安装；支持按需在线预览 & 一键翻译仓库 README（绝不提前下载整包）。
- **跨宿主兼容预警**：自动识别目标仓库是否为 Claude Code / Cursor / Codex 等跨宿主插件，并在安装前弹出清晰提示。

### 4. 全生命周期治理（`v1.2.0` 旗舰能力）
- **⭐ 零下载收藏夹（稍后安装）**：纯元数据记录在本地 `bookmarks.json`，**绝不提前下载任何压缩包**，需要时随时一键安装。
- **🔒 版本锁定 / 跳过特定版本**：锁定稳定版或跳过不满意的某次 Release，列表红点静默且「一键全部更新」自动跳过。
- **📡 4 类多插件冲突雷达**：纯静态只读扫描已启用插件，精准揪出：
  1. 同名 Skill 冲突（静默覆盖）
  2. 同名 MCP Server 冲突
  3. Sidecar 固定端口冲突（`EADDRINUSE`）
  4. 常驻 `rules/` 路由规则互相竞争
- **🩺 运行活性深度体检**：检测清单完整性、依赖缺失、MCP 缓存异常与旧代码未重启，提供**零隐私装后引导**（只提示缺失哪些环境变量名，绝不读取本机密钥值）及 `--omit=dev --ignore-scripts` 安全装依赖。
- **💾 无隐私脱敏备份与换机还原**：导出已装插件清单、启停状态、收藏夹与版本锁，**硬编码剔除 Token、密钥、环境变量值与本机绝对路径**。
- **🧹 工作区空间透视与超谨慎两步瘦身**：展示每个插件与缓存目录占用的精确体积；清理严格限定在当前工作区内、遵循**第 1 步预演清单 → 第 2 步 `confirm: true` 确认**，已装插件本体、`node_modules`、设置/Token、收藏夹、版本锁及最新 3 份备份均**硬编码禁止删除**且绝不跟随符号链接。

---

## 快速安装

> **前置要求**：仅需 **Node.js >= 20**（无需本地安装 Git，无需 `npm install` 任何运行时依赖，仓库已自带预构建的单文件 MCP App 产物）。

### 方式一：下载 Release 压缩包（最简单，推荐）

1. 前往本仓库 [Releases 页面](https://github.com/zcy39084-cmyk/antigravity-plugin-market/releases) 下载最新版的源码包（`v1.2.0`）。
2. 解压为目录 `antigravity-plugin-market`，放入你的 Antigravity 插件目录：

| 操作系统 | 默认插件目录 |
| :--- | :--- |
| **Windows** | `%USERPROFILE%\.gemini\config\plugins\antigravity-plugin-market` |
| **macOS** | `~/.gemini/config/plugins/antigravity-plugin-market` |
| **Linux** | `~/.gemini/config/plugins/antigravity-plugin-market` |

3. 重启 Antigravity（或在「个性化定制 → 插件」中刷新启用）。左侧主导航栏将直接出现 **「Antigravity 插件市场」** 全屏入口！

### 方式二：Git 克隆安装

```bash
# macOS / Linux
mkdir -p ~/.gemini/config/plugins
git clone https://github.com/zcy39084-cmyk/antigravity-plugin-market.git ~/.gemini/config/plugins/antigravity-plugin-market
```

```powershell
# Windows (PowerShell)
New-Item -ItemType Directory -Force "$env:USERPROFILE\.gemini\config\plugins" | Out-Null
git clone https://github.com/zcy39084-cmyk/antigravity-plugin-market.git "$env:USERPROFILE\.gemini\config\plugins\antigravity-plugin-market"
```

### 自定义安装目录（可选）

如果你习惯把插件集中放在单独的磁盘或自定义目录（而非默认用户目录），只需设置环境变量：

```bash
# 所有下载的插件将存放至 <ROOT>/agy-plugins，数据与缓存存放至 <ROOT>/agy-market-data
export AGY_MARKET_WORKSPACE_ROOT="/path/to/your/workspace"
```

> 便携模式也会自动生效：只要你将本插件放在任意 `<自定义目录>/agy-plugins/antigravity-plugin-market` 下，它会自动将 `<自定义目录>` 识别为独立工作区，无需额外配置。

---

## 技术架构与安全护栏

```text
Antigravity 客户端
  ├── 左侧主导航全屏 MCP App (mcp/mcp-server.mjs → mcp/dist/market-app.html)
  └── 右侧辅助栏 Sidecar 面板 (sidecars/market_hub/main.mjs → index.html)
            │
            ▼ 共用零依赖纯 Node.js 核心引擎
  ├── storage-paths.mjs    三平台自适应路径 + isSamePath/isSubPath 防越界护栏
  ├── github-engine.mjs    双路竞速下载 / 零配额更新检查 / 冲突雷达 / 两步空间瘦身
  ├── tar-extract.mjs      纯 Node.js tar.gz 解压（防 Zip-Slip 路径穿越 + 拒绝软硬链接）
  ├── plugin-doctor.mjs    通用运行活性深度体检与一键热修复
  └── sponsors-engine.mjs  零服务器静态赞助校验（HTTPS-only / <32KB / XSS 纯文本净化）
```

- **Sidecar 网络安全加固**：仅监听 `127.0.0.1` 回环地址；校验 `Host` 与 `Origin` 防 DNS Rebinding；所有写接口强制 CSRF Token 校验；每次请求生成随机 128-bit **Nonce CSP**（禁止任意内联脚本执行）。
- **绝对隐私红线**：详见 [PRIVACY.md](./PRIVACY.md) —— 零遥测、零统计埋点、零点击追踪、绝不读取用户密钥或敏感配置。

---

## 本地开发与验证

```bash
# 1. 运行全量跨平台自动化验证套件（14 项测试，涵盖安全解压、防泄漏、接口一致性、冲突雷达、赞助安全校验、Sidecar/MCP 实时探测）
npm test

# 2. 若修改了 mcp/app-client.mjs 或 mcp/market-template.html，重新打包单文件 MCP App
npm install
npm run build:mcp-app
```

---

## 💖 公益自愿支持 & 🤝 赞助推荐位

**Antigravity 插件市场采用 MIT 协议永久 100% 免费开源**，不存在任何付费墙、高级版锁功能或强制弹窗。

### 1. 公益自愿打赏（请作者喝杯咖啡）

如果这个工具帮你省下了大量折腾插件的时间，欢迎自愿通过微信或支付宝赞赏支持持续维护（也可以在插件右上角点击 **「💖 支持」** 查看）：

| 微信赞赏码 | 支付宝收款码 |
| :---: | :---: |
| <img src="./assets/donate/wechat.jpg" width="210" alt="微信赞赏码" /> | <img src="./assets/donate/alipay.jpg" width="210" alt="支付宝收款码" /> |
| 微信扫一扫 · 金额随意，感谢支持 | 支付宝扫一扫 · 公益自愿打赏 |

### 2. 透明赞助推荐位（面向 AI / 开发者工具团队）

为覆盖长期开源维护与精选目录巡检成本，我们在市场顶部提供 **极少量、高透明度的社区赞助推荐位**：
- **严格克制**：全站上限 **1 条顶部主推位 (`featured`) + 2 条合作伙伴位 (`partner`)**。
- **完全透明**：所有条目均明确标注 `赞助推荐 · Sponsored`，且全站公开记录在 [SPONSORS.md](./SPONSORS.md) 与 [sponsors.json](./sponsors.json)。
- **尊重用户选择**：用户在「⚙ 设置」中可**一键彻底关闭**赞助位显示（关闭后客户端直接停止拉取，零请求、零打扰）。
- **零隐私追踪**：不植入跟踪像素、不带点击统计跳转、仅纯文本展示与原生 HTTPS 直链。

👉 有意合作的 AI / 开发者工具团队，请查阅 [SPONSORING.md](./SPONSORING.md) 了解详情，或提交 [Sponsor Application Issue](https://github.com/zcy39084-cmyk/antigravity-plugin-market/issues/new?template=sponsor-application.yml)，也可直接邮件联系：`zcy39084@gmail.com`。

---

## 贡献与协议

欢迎提交新插件收录申请、改进中文翻译或提交 Bug 修复！请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。

本项目基于 [MIT License](./LICENSE) 开源。
