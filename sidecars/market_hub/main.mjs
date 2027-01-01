#!/usr/bin/env node
// Antigravity 插件市场 — Cross-Platform Sidecar HTTP Server (v1.0.0)
// Zero external runtime dependencies.

import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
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
  fetchPluginVersionHistory,
  getMarketplaceState,
  getPublicSettings,
  installOrUpdatePlugin,
  maybeRunScheduledDiscovery,
  PLUGINS_DIR,
  probeGitHubRepo,
  refreshMarketplaceAllRuntime,
  refreshMarketplaceLocalState,
  removeCustomRepo,
  repairMarketplacePlugin,
  runMarketplaceHealthAudit,
  saveSettings,
  searchGitHubAntigravityPlugins,
  syncGitHubMetadata,
  togglePluginEnabled,
  translateTextsToZh,
  uninstallPlugin,
  updateAllInstalled,
  WORKSPACE_ROOT,
} from './github-engine.mjs';
import { isSamePath, isSubPath } from './storage-paths.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.join(__dirname, 'index.html');
const MAX_BODY_BYTES = 1024 * 1024;
const APP_VERSION = '1.0.0';

const MANAGED_ENV_KEYS = [
  'ANTIGRAVITY_SIDECAR_WEB_PORT',
  'ANTIGRAVITY_SIDECAR_PORT',
  'ANTIGRAVITY_SIDECAR_UI_TOKEN',
  'ANTIGRAVITY_SIDECAR_AUTH_TOKEN',
  'ANTIGRAVITY_SIDECAR_WEB_TOKEN',
];

const isManagedSidecar = MANAGED_ENV_KEYS.some((k) => Boolean(String(process.env[k] || '').trim()));
const sessionToken =
  String(
    process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN ||
      process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN ||
      process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN ||
      '',
  ).trim() || randomBytes(24).toString('hex');

let actualPort = 0;

function safeJsonLiteral(value) {
  return JSON.stringify(value).replace(
    /[\u2028\u2029<]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectBody(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolveBody({});
      try {
        resolveBody(JSON.parse(raw));
      } catch {
        rejectBody(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', rejectBody);
  });
}

function verifyToken(req) {
  const provided = String(req.headers['x-market-token'] || '').trim();
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(sessionToken);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function openExternalTarget(target) {
  return new Promise((resolveOpen, rejectOpen) => {
    const str = String(target || '').trim();
    if (!str) return rejectOpen(new Error('Empty target'));

    const isHttp = /^https?:\/\//i.test(str);
    const isAllowedLocalDir =
      existsSync(str) &&
      (isSamePath(str, PLUGINS_DIR) ||
        isSubPath(str, PLUGINS_DIR) ||
        isSamePath(str, DATA_DIR) ||
        isSubPath(str, DATA_DIR) ||
        isSamePath(str, WORKSPACE_ROOT) ||
        isSubPath(str, WORKSPACE_ROOT));

    if (!isHttp && !isAllowedLocalDir) {
      return rejectOpen(new Error('Refused unsupported external target'));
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
        if (err && !isAllowedLocalDir) return rejectOpen(err);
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

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;

    if (req.method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        port: actualPort,
        pluginsDir: PLUGINS_DIR,
        dataDir: DATA_DIR,
        version: APP_VERSION,
      });
    }

    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const rawHtml = readFileSync(HTML_PATH, 'utf8');
      const bootPayload = {
        token: sessionToken,
        origin: `http://127.0.0.1:${actualPort}`,
        pluginsDir: PLUGINS_DIR,
        dataDir: DATA_DIR,
        version: APP_VERSION,
      };
      const bootScript = `<script>window.__MARKET_BOOT__=${safeJsonLiteral(bootPayload)};</script>`;
      const injected = rawHtml.includes('<!--__MARKET_BOOT__-->')
        ? rawHtml.replace('<!--__MARKET_BOOT__-->', () => bootScript)
        : rawHtml.replace('</head>', () => `${bootScript}</head>`);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(injected);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      return sendJson(res, 200, getMarketplaceState());
    }

    if (req.method === 'GET' && pathname === '/api/settings') {
      return sendJson(res, 200, { ok: true, settings: getPublicSettings() });
    }

    if (req.method === 'GET' && pathname === '/api/github/search') {
      const q = urlObj.searchParams.get('q') || '';
      const scope = urlObj.searchParams.get('scope') || 'smart';
      const sort = urlObj.searchParams.get('sort') || 'relevance';
      const data = await searchGitHubAntigravityPlugins(q, { scope, sort });
      return sendJson(res, 200, { ok: true, ...data });
    }

    if (req.method === 'POST') {
      if (!verifyToken(req)) {
        return sendJson(res, 403, { ok: false, error: 'Invalid or missing session token' });
      }
      const body = await readJsonBody(req);

      if (pathname === '/api/refresh-page') {
        const result = await refreshMarketplaceLocalState();
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/health-audit') {
        const result = await runMarketplaceHealthAudit();
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/plugin/repair') {
        const result = await repairMarketplacePlugin(body.dir, body.action || 'auto');
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/plugin/refresh-all') {
        const result = await refreshMarketplaceAllRuntime({ autoFix: body.autoFix !== false });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/benchmark-routes') {
        const result = await benchmarkDownloadRoutes();
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/translate') {
        const result = await translateTextsToZh({
          items: Array.isArray(body.items) ? body.items : [],
          force: Boolean(body.force),
        });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/sync') {
        const result = await syncGitHubMetadata({ force: Boolean(body.force !== false) });
        return sendJson(res, 200, {
          ok: true,
          synced: result.synced,
          fromCache: result.fromCache,
          warning: result.error || null,
          state: getMarketplaceState(),
        });
      }

      if (pathname === '/api/check-updates') {
        const state = await checkInstalledUpdatesZeroQuota();
        return sendJson(res, 200, { ok: true, state });
      }

      if (pathname === '/api/install') {
        const result = await installOrUpdatePlugin({
          id: body.id,
          repo: body.repo,
          installDir: body.installDir,
          category: body.category,
          targetRef: body.targetRef || null,
          targetRefType: body.targetRefType || null,
          targetDownloadUrl: body.targetDownloadUrl || null,
          targetVersionLabel: body.targetVersionLabel || null,
        });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/versions') {
        const result = await fetchPluginVersionHistory({
          id: body.id,
          repo: body.repo,
          force: Boolean(body.force),
          limit: Number(body.limit) || 20,
        });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/update-all') {
        const result = await updateAllInstalled();
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/uninstall') {
        const result = await uninstallPlugin(body.dir);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/toggle') {
        const result = await togglePluginEnabled(body.dir, body.enabled);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/github/probe') {
        const probe = await probeGitHubRepo(body.repo);
        return sendJson(res, 200, { ok: true, probe });
      }

      if (pathname === '/api/custom/add') {
        const result = await addCustomRepo(body.repo, body.category);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/custom/remove') {
        const result = removeCustomRepo(body.repo || body.id);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/settings') {
        const settings = saveSettings(body);
        return sendJson(res, 200, { ok: true, settings, state: getMarketplaceState() });
      }

      if (pathname === '/api/cache/clear') {
        const result = clearHubCache();
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/discover') {
        const result = await discoverNewPlugins({
          trigger: body.trigger || 'manual',
          force: body.force !== false,
        });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/discover/approve') {
        const result = await approveDiscoveredCandidate(body.repo, body.category || null);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/discover/dismiss') {
        const result = dismissDiscoveredPlugin(body.repo || body.id);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/open-external') {
        const target =
          body.kind === 'popout'
            ? `http://127.0.0.1:${actualPort}/`
            : body.kind === 'plugins-dir'
              ? PLUGINS_DIR
              : body.target;
        await openExternalTarget(target);
        return sendJson(res, 200, { ok: true });
      }
    }

    sendJson(res, 404, { ok: false, error: 'Route not found' });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err?.message || String(err) });
  }
});

const envPort = parseInt(
  process.env.ANTIGRAVITY_SIDECAR_WEB_PORT ||
    process.env.ANTIGRAVITY_SIDECAR_PORT ||
    process.env.PORT ||
    '',
  10,
);
const listenPort = Number.isFinite(envPort) ? envPort : 0;

let parentWatchTimer = null;
let bgSyncTimer = null;

server.listen(listenPort, '127.0.0.1', () => {
  const addr = server.address();
  actualPort = addr && typeof addr === 'object' ? addr.port : listenPort;
  console.log(
    `[market_hub] listening on http://127.0.0.1:${actualPort} (plugins=${PLUGINS_DIR}, pid=${process.pid})`,
  );

  void syncGitHubMetadata({ force: false }).catch(() => {});
  void runMarketplaceHealthAudit().catch(() => {});
  void maybeRunScheduledDiscovery().catch(() => {});

  bgSyncTimer = setInterval(() => {
    void checkInstalledUpdatesZeroQuota().catch(() => {});
    void runMarketplaceHealthAudit().catch(() => {});
    void maybeRunScheduledDiscovery().catch(() => {});
  }, 30 * 60 * 1000);
  bgSyncTimer.unref?.();

  const initialPpid = Number(process.ppid);
  if (isManagedSidecar && Number.isInteger(initialPpid) && initialPpid > 1 && isPidAlive(initialPpid)) {
    parentWatchTimer = setInterval(() => {
      if (process.ppid !== initialPpid || !isPidAlive(initialPpid)) {
        shutdown();
      }
    }, 5000);
    parentWatchTimer.unref?.();
  }
});

const shutdown = () => {
  if (parentWatchTimer) clearInterval(parentWatchTimer);
  if (bgSyncTimer) clearInterval(bgSyncTimer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref?.();
};

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
