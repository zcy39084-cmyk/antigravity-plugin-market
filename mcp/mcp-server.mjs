#!/usr/bin/env node
// Official Antigravity MCP App Server for Antigravity 插件市场 (v1.2.0)
// Zero external runtime dependencies. Exposes:
//   - Tool `open_plugin_market` (global left-sidebar full-page + aux_pane entrypoints)
//   - App-only tool `hub_action` (visibility: ["app"], hidden from LLM context)
//   - UI Resource `ui://antigravity-plugin-market/market.html` (MIME: text/html;profile=mcp-app)

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addCustomRepo,
  approveDiscoveredCandidate,
  benchmarkDownloadRoutes,
  checkInstalledUpdatesZeroQuota,
  clearHubCache,
  DATA_DIR,
  discoverNewPlugins,
  dismissDiscoveredPlugin,
  executeStorageCleanup,
  exportInstalledManifest,
  EXPORTS_DIR,
  fetchPluginVersionHistory,
  fetchRepoReadmePreview,
  getInstallProgress,
  getMarketplaceState,
  getSponsorsState,
  inspectPluginSetupRequirements,
  inspectWorkspaceStorage,
  installOrUpdatePlugin,
  installPluginDependencies,
  listExportedBackups,
  loadSettings,
  maybeRunScheduledDiscovery,
  PLUGINS_DIR,
  previewStorageCleanup,
  probeGitHubRepo,
  refreshMarketplaceAllRuntime,
  refreshMarketplaceLocalState,
  removeCustomRepo,
  repairMarketplacePlugin,
  restoreFromManifest,
  runMarketplaceHealthAudit,
  saveSettings,
  scanPluginConflicts,
  searchGitHubAntigravityPlugins,
  setPluginVersionLock,
  syncGitHubMetadata,
  toggleBookmark,
  togglePluginEnabled,
  translateTextsToZh,
  uninstallPlugin,
  updateAllInstalled,
  WORKSPACE_ROOT,
} from '../sidecars/market_hub/github-engine.mjs';
import { isSamePath, isSubPath } from '../sidecars/market_hub/storage-paths.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://antigravity-plugin-market/market.html';
const APP_MIME = 'text/html;profile=mcp-app';
const DIST_HTML_PATH = path.join(__dirname, 'dist', 'market-app.html');
const SERVER_VERSION = '1.2.0';

function openExternalSafe(target) {
  return new Promise((resolveOpen, rejectOpen) => {
    const str = String(target || '').trim();
    if (!str) return rejectOpen(new Error('Empty target'));
    const isHttp = /^https?:\/\//i.test(str);
    const isAllowedDir =
      existsSync(str) &&
      (isSamePath(str, PLUGINS_DIR) ||
        isSubPath(str, PLUGINS_DIR) ||
        isSamePath(str, DATA_DIR) ||
        isSubPath(str, DATA_DIR) ||
        isSamePath(str, WORKSPACE_ROOT) ||
        isSubPath(str, WORKSPACE_ROOT));
    if (!isHttp && !isAllowedDir) {
      return rejectOpen(new Error('Refused unsupported external path'));
    }
    if (process.platform === 'win32') {
      const bin = isHttp
        ? process.env.SystemRoot
          ? `${process.env.SystemRoot}\\System32\\rundll32.exe`
          : 'rundll32.exe'
        : process.env.SystemRoot
          ? `${process.env.SystemRoot}\\explorer.exe`
          : 'explorer.exe';
      const args = isHttp ? ['url.dll,FileProtocolHandler', str] : [str];
      execFile(bin, args, { timeout: 8000, windowsHide: true }, (err) => {
        if (err && !isAllowedDir) return rejectOpen(err);
        resolveOpen({ ok: true });
      });
      return;
    }
    const bin = process.platform === 'darwin' ? 'open' : 'xdg-open';
    execFile(bin, [str], { timeout: 8000 }, (err) => {
      if (err) return rejectOpen(err);
      resolveOpen({ ok: true });
    });
  });
}

function readBundledHtml() {
  if (!existsSync(DIST_HTML_PATH)) {
    return '<!doctype html><html lang="zh-CN"><body><p style="font-family:sans-serif;padding:20px;">Antigravity 插件市场 MCP App 尚未构建，请运行 npm run build:mcp-app。</p></body></html>';
  }
  return readFileSync(DIST_HTML_PATH, 'utf8');
}

async function runHubAction(action, payload = {}) {
  switch (action) {
    case 'get_state':
      return getMarketplaceState();

    case 'get_install_progress':
      return getInstallProgress(payload.key || null);

    case 'refresh_page':
      return await refreshMarketplaceLocalState();

    case 'health_audit':
      return await runMarketplaceHealthAudit();

    case 'repair_plugin':
      return await repairMarketplacePlugin(payload.dir, payload.action || 'auto');

    case 'refresh_runtime_all':
      return await refreshMarketplaceAllRuntime({ autoFix: payload.autoFix !== false });

    case 'inspect_setup':
      return inspectPluginSetupRequirements(payload.dir);

    case 'install_deps':
      return await installPluginDependencies(payload.dir);

    case 'fetch_readme':
      return await fetchRepoReadmePreview({
        repo: payload.repo,
        translate: Boolean(payload.translate),
      });

    case 'export_manifest':
      return exportInstalledManifest();

    case 'list_backups':
      return listExportedBackups();

    case 'restore_manifest':
      return await restoreFromManifest({
        filename: payload.filename || null,
        manifestJson: payload.manifestJson || null,
        installMissing: payload.installMissing !== false,
      });

    case 'toggle_bookmark':
      return toggleBookmark(payload || {});

    case 'set_version_lock':
      return setPluginVersionLock(payload || {});

    case 'scan_conflicts':
      return scanPluginConflicts();

    case 'inspect_storage':
      return inspectWorkspaceStorage();

    case 'preview_storage_cleanup':
      return previewStorageCleanup({ categories: payload.categories || [] });

    case 'execute_storage_cleanup':
      return executeStorageCleanup({
        categories: payload.categories || [],
        confirm: payload.confirm === true,
      });

    case 'get_sponsors': {
      const s = loadSettings();
      return { ok: true, sponsors: getSponsorsState({ showSponsors: s.showSponsors !== false }) };
    }

    case 'benchmark_routes':
      return await benchmarkDownloadRoutes();

    case 'translate_texts':
      return await translateTextsToZh({
        items: Array.isArray(payload.items) ? payload.items : [],
        force: Boolean(payload.force),
      });

    case 'sync': {
      const res = await syncGitHubMetadata({ force: Boolean(payload.force !== false) });
      return {
        ok: true,
        synced: res.synced,
        fromCache: res.fromCache,
        warning: res.error || null,
        state: getMarketplaceState(),
      };
    }

    case 'check_updates': {
      const state = await checkInstalledUpdatesZeroQuota();
      return { ok: true, state };
    }

    case 'install':
      return await installOrUpdatePlugin({
        id: payload.id,
        repo: payload.repo,
        installDir: payload.installDir,
        category: payload.category,
        targetRef: payload.targetRef || null,
        targetRefType: payload.targetRefType || null,
        targetDownloadUrl: payload.targetDownloadUrl || null,
        targetVersionLabel: payload.targetVersionLabel || null,
      });

    case 'get_version_history':
      return await fetchPluginVersionHistory({
        id: payload.id,
        repo: payload.repo,
        force: Boolean(payload.force),
        limit: Number(payload.limit) || 20,
      });

    case 'update_all':
      return await updateAllInstalled();

    case 'uninstall':
      return await uninstallPlugin(payload.dir);

    case 'toggle_plugin':
      return await togglePluginEnabled(payload.dir, payload.enabled);

    case 'github_search': {
      const res = await searchGitHubAntigravityPlugins(payload.q || '', {
        scope: payload.scope || 'smart',
        sort: payload.sort || 'relevance',
      });
      return { ok: true, ...res };
    }

    case 'github_probe': {
      const probe = await probeGitHubRepo(payload.repo);
      return { ok: true, probe };
    }

    case 'custom_add':
      return await addCustomRepo(payload.repo, payload.category);

    case 'custom_remove':
      return removeCustomRepo(payload.repo || payload.id);

    case 'save_settings': {
      const settings = saveSettings(payload || {});
      return { ok: true, settings, state: getMarketplaceState() };
    }

    case 'clear_cache':
      return clearHubCache();

    case 'discover_new':
      return await discoverNewPlugins({
        trigger: payload.trigger || 'manual',
        force: payload.force !== false,
      });

    case 'approve_candidate':
      return await approveDiscoveredCandidate(payload.repo, payload.category || null);

    case 'dismiss_discovered':
      return dismissDiscoveredPlugin(payload.repo || payload.id);

    case 'open_local_dir': {
      if (payload.kind === 'exports-dir') mkdirSync(EXPORTS_DIR, { recursive: true });
      const target =
        payload.kind === 'plugins-dir'
          ? PLUGINS_DIR
          : payload.kind === 'exports-dir'
            ? EXPORTS_DIR
            : payload.target;
      await openExternalSafe(target);
      return { ok: true };
    }

    default:
      throw new Error(`Unknown hub_action: ${String(action || '')}`);
  }
}

const TOOLS = [
  {
    name: 'open_plugin_market',
    title: 'Antigravity 插件市场',
    description:
      '打开 Antigravity 插件市场（支持左侧导航栏全屏与右侧辅助栏），按功能分区、星数与质量浏览、搜索、翻译、收藏、安装、体检和更新适配 Antigravity 的开源 GitHub 插件。',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Antigravity 插件市场' },
          { type: 'aux_pane', title: 'Antigravity 插件市场' },
        ],
      },
    },
  },
  {
    name: 'hub_action',
    title: 'Antigravity Plugin Market App Action',
    description: 'Internal app-only action dispatcher for Antigravity 插件市场 UI.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string' },
        payload: { type: 'object' },
      },
      required: ['action'],
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
];

const RESOURCES = [
  {
    uri: APP_URI,
    name: 'Antigravity 插件市场',
    description: '跨平台交互式 GitHub 精选 Antigravity 插件市场',
    mimeType: APP_MIME,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
];

function sendMessage(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  sendMessage({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  const hasId = id !== undefined && id !== null;

  try {
    if (method === 'initialize') {
      const clientVersion =
        typeof params?.protocolVersion === 'string' && params.protocolVersion
          ? params.protocolVersion
          : '2025-03-26';
      if (hasId) {
        sendResult(id, {
          protocolVersion: clientVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: {
            name: 'antigravity-plugin-market',
            version: SERVER_VERSION,
          },
        });
      }
      return;
    }

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return;
    }

    if (method === 'ping') {
      if (hasId) sendResult(id, {});
      return;
    }

    if (method === 'tools/list') {
      if (hasId) sendResult(id, { tools: TOOLS });
      return;
    }

    if (method === 'resources/list') {
      if (hasId) sendResult(id, { resources: RESOURCES });
      return;
    }

    if (method === 'resources/read') {
      const uri = params?.uri;
      if (uri !== APP_URI) {
        if (hasId) sendError(id, -32602, `Unknown resource URI: ${String(uri || '')}`);
        return;
      }
      const html = readBundledHtml();
      if (hasId) {
        sendResult(id, {
          contents: [
            {
              uri: APP_URI,
              mimeType: APP_MIME,
              text: html,
              _meta: {
                ui: {
                  prefersBorder: false,
                },
              },
            },
          ],
        });
      }
      return;
    }

    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};

      if (name === 'open_plugin_market') {
        const state = getMarketplaceState();
        if (!state.sync?.lastSyncAt) {
          void syncGitHubMetadata({ force: false }).catch(() => {});
        }
        void runMarketplaceHealthAudit().catch(() => {});
        void maybeRunScheduledDiscovery().catch(() => {});
        if (hasId) {
          sendResult(id, {
            content: [
              {
                type: 'text',
                text: `Antigravity 插件市场 v${SERVER_VERSION} 已就绪：收录 ${state.stats?.totalCurated || 0} 款精选插件，当前已安装 ${state.stats?.installedCount || 0} 款（${state.stats?.updateCount || 0} 款可更新），插件目录：${PLUGINS_DIR}`,
              },
            ],
            structuredContent: {
              ok: true,
              stats: state.stats,
              storage: state.storage,
            },
          });
        }
        return;
      }

      if (name === 'hub_action') {
        const result = await runHubAction(args.action, args.payload || {});
        if (hasId) {
          sendResult(id, {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
          });
        }
        return;
      }

      if (hasId) sendError(id, -32601, `Unknown tool: ${String(name || '')}`);
      return;
    }

    if (hasId) sendError(id, -32601, `Method not found: ${String(method || '')}`);
  } catch (err) {
    if (hasId) sendError(id, -32000, err?.message || String(err));
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let newlineIdx = buffer.indexOf('\n');
  while (newlineIdx !== -1) {
    const line = buffer.slice(0, newlineIdx).trim();
    buffer = buffer.slice(newlineIdx + 1);
    if (line) {
      try {
        const parsed = JSON.parse(line);
        void handleRequest(parsed);
      } catch {
        /* ignore malformed line */
      }
    }
    newlineIdx = buffer.indexOf('\n');
  }
});

process.stdin.on('end', () => process.exit(0));
