# 隐私与安全白皮书 (Privacy & Security Policy)

**Antigravity 插件市场（`antigravity-plugin-market`）** 坚持 **“零隐私采集、零遥测、零静默写越界”** 的开源安全原则。本文档完整列出本插件的所有网络访问域名、本地文件范围与安全边界，所有承诺均可在开源源码中逐行审计。

---

## 1. 绝对不做的事情（硬性承诺）

1. **绝不收集或上传任何隐私与遥测数据**：无 Google Analytics、无 Sentry、无埋点上报、无设备指纹、无点击统计跳转。
2. **绝不读取你的本地密钥、Token 或环境变量值**：
   - 装后配置引导功能**仅读取插件仓库公开声明的环境变量名称**（如 `OPENAI_API_KEY`），绝不读取 `process.env` 中用户的实际密钥值或 `.env` 文件内容。
   - 「清单导出与换机备份」功能在代码层**硬编码剔除** GitHub Token、所有密钥、环境变量值以及本机用户名和绝对文件路径。
3. **绝不越出工作区边界删除文件**：所有安装、更新、卸载与空间清理操作均通过 `isSamePath()` / `isSubPath()` 与符号链接拦截严格限制在当前插件目录及数据目录之内。
4. **绝不自动执行下载包中的任意生命周期脚本**：一键安装插件依赖强制附带 `--omit=dev --ignore-scripts`，防止恶意 `postinstall` 钩子执行。

---

## 2. 完整外联域名透明度清单

本插件**仅在用户主动触发对应功能或处于定时检查周期时**发起 HTTPS 请求，且不携带任何设备追踪标识：

| 域名 / 服务 | 用途 | 触发条件 | 是否可关闭 |
| :--- | :--- | :--- | :--- |
| `api.github.com`、`github.com`、`codeload.github.com`、`raw.githubusercontent.com` | 同步精选目录星数、零配额更新检查、下载插件源码包、按需拉取 README 与历史 Release、GitHub 直搜 | 同步、查更新、安装、预览 README、搜索时 | 核心必需（纯官方 GitHub） |
| 内置可选 GitHub 加速节点（如 `hk.gh-proxy.org` 等 Edge 代理） | 为网络直连受限地区提供双路竞速下载加速 | 仅在开启「智能双路竞速加速」时生效 | ✅ **可在设置中取消勾选 `autoMirror`**，关闭后 100% 仅走官方 GitHub |
| `translate.googleapis.com` / `api.mymemory.translated.net` | 按需将英文插件介绍或 README 翻译为中文 | 仅当用户主动点击「译 / 一键翻译全专区 / 翻译 README」且内置术语表未覆盖时 | ✅ 不点击翻译按钮则永不请求 |
| 静态 `sponsors.json`（GitHub Raw，若已配置） | 拉取极少量公开赞助推荐条目（硬上限 `<32 KiB`，24 小时缓存） | 仅在用户保持开启「显示透明赞助推荐位」时 | ✅ **可在设置中取消勾选 `showSponsors`**，关闭后立刻停止所有拉取请求 |

> **零跟踪声明**：点击赞助推荐卡片的「了解详情 ↗」按钮会直接用系统浏览器打开目标网站的原始 HTTPS 链接，**不经过任何中转统计服务器，也不附加追踪查询参数**。

---

## 3. 本地文件存储边界

本插件仅在以下两个目录写入本地文件（全平台自动适配）：

| 存储模式 | 插件安装目录 | 缓存与配置目录 |
| :--- | :--- | :--- |
| **原生默认模式**（Windows / macOS / Linux） | `~/.gemini/config/plugins` | `~/.gemini/antigravity-plugin-market-data` |
| **自定义工作区模式**（设置 `AGY_MARKET_WORKSPACE_ROOT=<ROOT>` 或便携布局） | `<ROOT>/agy-plugins` | `<ROOT>/agy-market-data` |

- 用户填写的可选 GitHub Token 仅保存在上述本地配置目录的 `settings.json` 中（文件权限受当前操作系统用户账户隔离），绝不会出现在导出备份、日志或任何第三方请求中（仅在请求官方 `api.github.com` 时置于标准 `Authorization` 请求头）。

---

## 4. 本地安全纵深防护机制

1. **纯 Node.js 安全解压（`sidecars/market_hub/tar-extract.mjs`）**：
   - 严格拦截 `../` 路径穿越（Zip-Slip）、绝对路径条目、设备节点与全部符号链接/硬链接。
2. **Sidecar HTTP 服务安全加固（`sidecars/market_hub/main.mjs`）**：
   - 仅绑定 `127.0.0.1` 回环接口，绝不暴露至局域网。
   - 强制校验 `Host` 与 `Origin` 请求头，拦截跨站与 DNS Rebinding 攻击（返回 `403`）。
   - 所有 `POST` 写操作强制校验一次性随机 CSRF Token（时间常量比对 `timingSafeEqual`）。
   - 每次 HTML 响应动态生成 128-bit 随机 **Nonce CSP**（`script-src 'self' 'nonce-...'`），从浏览器层杜绝脚本注入。
3. **两步确认安全清理（`executeStorageCleanup`）**：
   - 后端强制校验 `confirm === true` 且仅允许预定义白名单类别（`stale_staging` / `npm_cache` / `pending_cleanup` / `old_exports` / `github_cache`）。
   - 硬编码永久保护所有已装插件目录、`node_modules`、`settings.json`、`bookmarks.json`、`version-locks.json`、`custom-repos.json` 及最新 3 份备份文件。
4. **赞助条目防 XSS 沙箱校验（`sponsors-engine.mjs`）**：
   - 强制 `https:` 协议（拒绝 `http:` / `javascript:` / `data:` / `file:` 及含凭据的 URL）。
   - 剥离所有控制字符与 `<` / `>` 标签，仅纯文本转义渲染，彻底阻断任何潜在 XSS。

---

## 5. 安全漏洞报告

如果你在代码中发现任何安全隐患或隐私问题，请不要公开利用细节，欢迎直接通过 GitHub Security Advisories 或邮件联系维护者，我们将在第一时间核查并发布修复版本。
