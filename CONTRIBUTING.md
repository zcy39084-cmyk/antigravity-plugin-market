# 贡献指南 (Contributing Guide)

感谢你关注 **Antigravity 插件市场（`antigravity-plugin-market`）**！无论你是想推荐一款好用的开源 Antigravity 插件、润色英文专区译文、报告 Bug，还是提交功能 PR，都非常欢迎。

---

## 1. 推荐收录新插件（最简单）

不需要写代码！直接提交一份 [插件收录申请 Issue](https://github.com/zcy39084-cmyk/antigravity-plugin-market/issues/new?template=plugin-submission.yml) 即可。收录基本标准：
- 开源托管在 GitHub，且拥有清晰的 `LICENSE`；
- 符合 Antigravity 插件 / Skill (`SKILL.md`) / MCP Server / Rules 生态规范；
- 无恶意脚本、无隐蔽数据外传或窃密行为。

如果你想直接通过 PR 添加，请编辑 `sidecars/market_hub/catalog.json`，并运行 `npm test` 确保 JSON 结构与去重校验通过。

---

## 2. 本地开发环境搭建

本仓库运行时零依赖，但开发重打包单文件 MCP App 前端需要安装 2 个 `devDependencies`（`esbuild` 与 `@modelcontextprotocol/ext-apps`）：

```bash
# 1. 运行全量跨平台自动化测试（无需 npm install 即可直接跑）
npm test

# 2. 若修改了 mcp/app-client.mjs 或 mcp/market-template.html，安装开发依赖并重新构建
npm install
npm run build:mcp-app

# 3. 再次运行测试确认全部 14 项检查通过
npm test
```

---

## 3. 提交 PR 前必检清单

1. **零外部运行时依赖**：`sidecars/market_hub/*.mjs` 与 `mcp/mcp-server.mjs` 只能使用 Node.js >= 20 原生内置模块。
2. **三平台路径安全**：禁止硬编码任何操作系统专属路径（如 `C:\`、`D:\`、`/Users/...`），统一通过 `sidecars/market_hub/storage-paths.mjs` 解析并用 `isSubPath()` / `isSamePath()` 保护写/删操作。
3. **绝对隐私红线**：禁止添加任何遥测、分析埋点或读取用户密钥/环境变量值的代码。
4. **单文件构建同步**：如果修改了 `mcp/app-client.mjs`、`mcp/market-template.html` 或 `assets/donate/*`，请务必运行 `npm run build:mcp-app` 并一并提交更新后的 `mcp/dist/market-app.html`。
5. **自动化验证全绿**：`npm test` 在本地全部通过（`14 passed, 0 failed`）。
