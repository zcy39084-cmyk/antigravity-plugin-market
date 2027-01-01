<div align="center">

<img src="./assets/social-preview.jpg" width="100%" alt="Antigravity Plugin Market — Open-Source Cross-Platform GitHub Ecosystem" />

# ✦ Antigravity Plugin Market (`Antigravity 插件市场`)

**Open-source, cross-platform, zero-runtime-dependency GitHub plugin marketplace & governance hub for Antigravity**

[English](./README_EN.md) · [简体中文](./README.md) · [Screenshots](#screenshots) · [Privacy & Security](./PRIVACY.md) · [Changelog](./CHANGELOG.md) · [Sponsoring](./SPONSORING.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/Version-v1.2.0-10b981.svg)](./CHANGELOG.md)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-6366f1.svg)](#quick-install)
[![Runtime Deps](https://img.shields.io/badge/Runtime%20Dependencies-0%20(Pure%20Node.js)-f59e0b.svg)](#architecture--security)
[![CI](https://github.com/zcy39084-cmyk/antigravity-plugin-market/actions/workflows/ci.yml/badge.svg)](https://github.com/zcy39084-cmyk/antigravity-plugin-market/actions/workflows/ci.yml)

</div>

---

## Screenshots

> Live screenshots captured directly from **`v1.2.0`** in Dark theme (Auto / Light / Dark / Crystal Glass themes included).

### ✦ Curated Marketplace Hub (60+ Open-Source Plugins · 10 Categories · Watchlist)
<img src="./assets/preview-marketplace.png" width="100%" alt="Antigravity Plugin Market Main Interface" />

<details open>
<summary><strong>🌍 Global English Plugin Zone & One-Click Translation</strong></summary>
<br />
<img src="./assets/preview-english-zone.png" width="100%" alt="English Plugin Zone Preview" />
</details>

<details open>
<summary><strong>📡 Runtime Health Doctor & 4-Type Static Conflict Radar</strong></summary>
<br />
<img src="./assets/preview-conflict-radar.png" width="100%" alt="Health Doctor & 4-Type Conflict Radar Preview" />
</details>

---

## Why Antigravity Plugin Market?

Great Antigravity skills, MCP servers, rules, and workflow plugins live across dozens of independent GitHub repositories. Installing and maintaining them manually quickly runs into friction: missed updates, silent Skill/MCP name collisions, undocumented post-install env requirements, messy backups, and inconsistent network performance across regions.

**Antigravity Plugin Market** builds purely on Antigravity's official plugin protocol and **MCP Apps** specification — **no host patching, no local Git required, zero external runtime dependencies** — and runs natively across **Windows, macOS, and Linux**.

---

## Highlights

- **Dual Native Entrypoints**:
  - **Left Sidebar Full-Page MCP App** (`global` entrypoint) for immersive browsing with Auto / Dark / Light / Crystal Glass themes.
  - **Right-Hand Auxiliary Sidecar Pane** sharing the exact same local engine and data store, with pop-out browser mode.
- **Global-First Direct Racing + Pure GitHub Mode**:
  - Launches direct GitHub `codeload` and optional edge mirrors concurrently at `T=0ms` with live **500ms chunk speed & MB progress**.
  - Global users connect directly to GitHub immediately; users in mainland China automatically benefit from the fastest edge route.
  - Prefer **100% official GitHub traffic only**? Uncheck mirror acceleration in Settings (`autoMirror: false`) and zero third-party mirrors will ever be contacted.
- **Curated Ecosystem & Direct GitHub Search**:
  - **60+ curated plugins across 10 functional categories**, including **15+ English-first overseas high-star/official plugins** with one-click developer-accurate Chinese translation.
  - Search GitHub directly, inspect & install any `owner/repo` with compatibility checks, and preview/translate READMEs on demand without downloading archives upfront.
  - **Cross-Host Compatibility Warnings**: flags Claude Code / Cursor / Codex-oriented repositories clearly before installation.
- **Full Plugin Governance (`v1.2.0`)**:
  - **Zero-Download Bookmarks / Watchlist**: save interesting plugins to local `bookmarks.json` without downloading a single archive until needed.
  - **Version Lock & Skip Release**: lock a trusted version or skip a specific release so `Update All` skips it cleanly.
  - **4-Type Static Conflict Radar**: statically scans enabled plugins to detect duplicate Skill names, colliding MCP server names, Sidecar port collisions (`EADDRINUSE`), and overlapping global tool-routing rules.
  - **Runtime Health Doctor & Zero-Secret Setup Guide**: diagnoses missing manifests, dependencies, MCP caches, and stale processes; shows which env var *names* a plugin needs without ever reading secret values; installs dependencies with `--omit=dev --ignore-scripts`.
  - **Privacy-Redacted Backup & Restore**: exports installed plugins, enabled state, bookmarks, and version locks while hard-excluding tokens, secrets, env values, and local OS paths.
  - **Fort-Knox 2-Step Workspace Storage Cleaner**: visualizes per-plugin disk usage and cleans stale caches strictly within the workspace via **Step 1 dry-run preview → Step 2 `confirm: true`**, with hard-coded protection for installed plugins, `node_modules`, settings/tokens, bookmarks, version locks, and the latest 3 backups (zero symlink traversal).

---

## Quick Install

> **Prerequisite**: **Node.js >= 20** only. No local Git CLI or runtime `npm install` is needed — the single-file MCP App bundle is shipped ready to run.

### Option 1: Release Archive (Recommended)

1. Download the latest archive (`v1.2.0`) from the [Releases page](https://github.com/zcy39084-cmyk/antigravity-plugin-market/releases).
2. Extract it as `antigravity-plugin-market` into your Antigravity plugins directory:
   - **macOS / Linux**: `~/.gemini/config/plugins/antigravity-plugin-market`
   - **Windows**: `%USERPROFILE%\.gemini\config\plugins\antigravity-plugin-market`
3. Restart Antigravity (or refresh Plugins in Customization). **Antigravity 插件市场** will appear directly in your left navigation sidebar!

### Option 2: Git Clone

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

### Custom Workspace Directory (Optional)

By default, plugins install into `~/.gemini/config/plugins` and cache/state live in `~/.gemini/antigravity-plugin-market-data`. To isolate everything inside a custom directory:

```bash
export AGY_MARKET_WORKSPACE_ROOT="/path/to/your/workspace"
# Plugins -> <ROOT>/agy-plugins | Data/Cache -> <ROOT>/agy-market-data
```

---

## Architecture & Security

- **Zero External Runtime Dependencies**: Built entirely on Node.js built-ins (`node:http`, `node:zlib`, `node:crypto`, `node:fs`, `node:url`).
- **Safe Archive Extraction (`tar-extract.mjs`)**: Pure Node.js `.tar.gz` parser that blocks Zip-Slip path traversal and skips all symlinks/hardlinks.
- **Hardened Local Sidecar (`sidecars/market_hub/main.mjs`)**: Bound strictly to `127.0.0.1`, validates `Host` and `Origin` (anti-DNS-rebinding), enforces CSRF tokens on every POST route, and serves per-request 128-bit **Nonce CSP**.
- **Zero Telemetry & Zero Secret Reading**: See [PRIVACY.md](./PRIVACY.md) for the complete outbound domain table and privacy guarantees.

---

## Development & Verification

```bash
# Run the full 14-test cross-platform verification suite (no npm install required)
npm test

# Rebuild the single-file MCP App after editing mcp/app-client.mjs or mcp/market-template.html
npm install
npm run build:mcp-app
```

---

## 💖 Voluntary Support & 🤝 Transparent Sponsorship

**Antigravity Plugin Market is 100% free and open source under the MIT License** — no paywalls, no gated features, and no nag popups.

- **Voluntary Donations**: If this project saves you time, you can support ongoing maintenance via WeChat Pay or Alipay in [README.md](./README.md#%E5%85%AC%E7%9B%8A%E8%87%AA%E6%84%BF%E6%94%AF%E6%8C%81--%E8%B5%9E%E5%8A%A9%E6%8E%A8%E8%8D%90%E4%BD%8D) or via the in-app **💖 支持** button.
- **Transparent Sponsored Slots**: Strictly capped at 1 `featured` + 2 `partner` slots, clearly labeled `Sponsored`, publicly listed in [SPONSORS.md](./SPONSORS.md) and [sponsors.json](./sponsors.json), **100% opt-out in Settings** (zero network requests when off), and **zero click tracking**. See [SPONSORING.md](./SPONSORING.md) or email `zcy39084@gmail.com`.

---

## Contributing & License

Contributions, curated plugin submissions, and bug reports are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md).

Licensed under the [MIT License](./LICENSE).
