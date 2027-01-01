// Antigravity Plugin Market — Cross-Platform GitHub Engine (v1.2.0)
// - Adaptive cross-platform storage (Windows / macOS / Linux): native ~/.gemini/config/plugins or custom workspace
// - Zero-quota GitHub sync, dual-region racing, live chunk progress, setup guide, README preview & backup/restore
// - Governance suite: zero-download bookmarks, 4-type conflict radar, version locks, safe storage cleaner & sponsors

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import dns from 'node:dns';
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractTarGzSafe } from './tar-extract.mjs';
import {
  ensurePluginsJsonRegistered,
  getCachedHealthAudit,
  postPluginMutationSync,
  refreshAllPluginsRuntime,
  refreshMcpServersLive,
  repairPluginRuntime,
  resolvePluginMcpServerNames,
  runFullPluginHealthAudit,
} from './runtime-doctor.mjs';
import {
  DATA_DIR,
  getGeminiConfigDir,
  getNativePluginsDir,
  getStorageDisplayLabel,
  IS_CUSTOM_PLUGINS_ROOT,
  isSamePath,
  isSubPath,
  PLUGINS_DIR,
  SELF_PLUGIN_DIR_NAME,
  SELF_PLUGIN_ROOT,
  STORAGE_MODE,
  WORKSPACE_ROOT,
} from './storage-paths.mjs';
import { getSponsorsState, refreshSponsorsRemote } from './sponsors-engine.mjs';

export {
  DATA_DIR,
  getSponsorsState,
  IS_CUSTOM_PLUGINS_ROOT,
  PLUGINS_DIR,
  refreshSponsorsRemote,
  SELF_PLUGIN_DIR_NAME,
  SELF_PLUGIN_ROOT,
  STORAGE_MODE,
  WORKSPACE_ROOT,
};

// Prefer IPv4 DNS results on dual-stack networks to avoid IPv6 blackhole stalls in Node fetch()
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  /* ignore on older runtimes */
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const CATALOG_PATH = path.join(__dirname, 'catalog.json');

export const STAGING_DIR = path.join(DATA_DIR, 'staging');
export const CACHE_FILE = path.join(DATA_DIR, 'github-cache.json');
export const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
export const CUSTOM_REPOS_FILE = path.join(DATA_DIR, 'custom-repos.json');
export const DISCOVERED_FILE = path.join(DATA_DIR, 'discovered-plugins.json');
export const BOOKMARKS_FILE = path.join(DATA_DIR, 'bookmarks.json');
export const VERSION_LOCKS_FILE = path.join(DATA_DIR, 'version-locks.json');
export const PENDING_CLEANUP_FILE = path.join(DATA_DIR, 'pending-cleanup.json');
export const ROUTE_HEALTH_FILE = path.join(DATA_DIR, 'route-health.json');
export const TRANSLATIONS_CACHE_FILE = path.join(DATA_DIR, 'translations-cache.json');
export const HUB_META_FILENAME = '.agy-hub-meta.json';
const DEFAULT_DISCOVERY_INTERVAL_DAYS = 5;
const TRUSTED_OFFICIAL_ORGS = new Set([
  'google-deepmind',
  'gemini-cli-extensions',
  'anthropics',
  'vercel',
  'vercel-labs',
  'cloudflare',
  'supabase',
  'supabase-community',
  'neondatabase',
  'getsentry',
  'firecrawl',
  'exa-labs',
  'upstash',
  'stripe',
  'trailofbits',
  'github',
  'expo',
  'remotion-dev',
  'apify',
  'betterstackhq',
  'parallel-web',
  'huggingface',
  'hashicorp',
  'dbt-labs',
  'heygen-com',
  'openai',
  'microsoft',
]);
let discoveryInFlight = false;

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_WEB_BASE = 'https://github.com';
const CODELOAD_BASE = 'https://codeload.github.com';
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const REQUEST_TIMEOUT_MS = 12_000;
const DOWNLOAD_CONNECT_TIMEOUT_MS = 6_500;
const DOWNLOAD_STALL_TIMEOUT_MS = 8_500;
const DOWNLOAD_TIMEOUT_MS = 90_000;
const INITIAL_CONCURRENT_LAUNCH = 2; // Launch top 2 fastest routes simultaneously at T=0ms
const RACE_STAGGER_MS = 450; // Fast follow-up wave at 450ms / 900ms
const MAX_CONCURRENT_ROUTES = 4;
const MAX_REDIRECT_HOPS = 5;
const MAX_DOWNLOAD_BYTES = 80 * 1024 * 1024; // 80 MiB
const ROUTE_HEALTH_TTL_MS = 24 * 60 * 60 * 1000; // Remember fastest routes across restarts for 24h

// Empirically ordered fastest edge nodes first (continuously re-ranked by live throughput & TTFB)
const BUILTIN_MIRRORS = [
  { id: 'hk-gh-proxy', label: '香港 Edge 加速', prefix: 'https://hk.gh-proxy.org', host: 'hk.gh-proxy.org' },
  { id: 'edgeone-gh-proxy', label: 'EdgeOne 加速', prefix: 'https://edgeone.gh-proxy.org', host: 'edgeone.gh-proxy.org' },
  { id: 'cdn-gh-proxy', label: 'CDN 加速', prefix: 'https://cdn.gh-proxy.org', host: 'cdn.gh-proxy.org' },
  { id: 'v6-gh-proxy', label: 'v6 Edge 加速', prefix: 'https://v6.gh-proxy.org', host: 'v6.gh-proxy.org' },
  { id: 'gh-proxy-org', label: 'gh-proxy.org 加速', prefix: 'https://gh-proxy.org', host: 'gh-proxy.org' },
  { id: 'gh-proxy-com', label: 'gh-proxy.com 加速', prefix: 'https://gh-proxy.com', host: 'gh-proxy.com' },
  { id: 'ghfast', label: 'ghfast.top 备用', prefix: 'https://ghfast.top', host: 'ghfast.top' },
];

const BUILTIN_MIRROR_HOSTS = new Set(BUILTIN_MIRRORS.map((m) => m.host));

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'codeload.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'raw.githubusercontent.com',
]);

const USER_AGENT = 'Antigravity-Plugin-Market/1.2.0 (+https://github.com)';
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const inFlightInstalls = new Map();
const inFlightDepInstalls = new Set();
const installProgressMap = new Map();

function setInstallProgress(key, patch) {
  if (!key) return;
  const k = String(key).toLowerCase();
  const prev = installProgressMap.get(k) || {
    key: k,
    id: null,
    repo: null,
    dir: null,
    stage: 'resolving',
    stageLabel: '正在准备下载...',
    routeLabel: '',
    bytes: 0,
    totalBytes: 0,
    percent: null,
    kbps: 0,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    done: false,
    error: null,
  };
  const next = { ...prev, ...patch, updatedAt: Date.now() };
  if (next.totalBytes > 0 && next.bytes >= 0) {
    next.percent = Math.min(99, Math.round((next.bytes / next.totalBytes) * 100));
  }
  if (next.stage === 'done') next.percent = 100;
  installProgressMap.set(k, next);
  const cutoff = Date.now() - 30_000;
  for (const [pk, pv] of installProgressMap.entries()) {
    if (pv.done && pv.updatedAt < cutoff) installProgressMap.delete(pk);
  }
}

export function getInstallProgress(key = null) {
  const now = Date.now();
  const active = [];
  for (const [pk, pv] of installProgressMap.entries()) {
    if (pv.done && now - pv.updatedAt > 20_000) {
      installProgressMap.delete(pk);
      continue;
    }
    active.push({ ...pv, elapsedMs: Math.max(0, now - pv.startedAt) });
  }
  if (key) {
    const k = String(key).toLowerCase();
    const hit =
      active.find(
        (p) =>
          p.key === k ||
          (p.id && p.id.toLowerCase() === k) ||
          (p.repo && p.repo.toLowerCase() === k),
      ) || null;
    return { ok: true, progress: hit, active };
  }
  return { ok: true, active };
}
const routeHealthMap = new Map(); // routeId -> { lastSuccessAt, lastFailureAt, avgMs, failStreak }
const searchCacheMap = new Map(); // cacheKey -> { ts, payload }
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX_ENTRIES = 60;
const versionHistoryCacheMap = new Map(); // repoLower -> { ts, payload }
const VERSION_HISTORY_CACHE_TTL_MS = 5 * 60 * 1000;
const VERSION_HISTORY_CACHE_MAX_ENTRIES = 60;
let lastPendingSweepAt = 0;

function ensureStorageDirs() {
  if (!existsSync(PLUGINS_DIR)) mkdirSync(PLUGINS_DIR, { recursive: true });
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (!existsSync(STAGING_DIR)) mkdirSync(STAGING_DIR, { recursive: true });
}
const ensureDDirs = ensureStorageDirs;

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!existsSync(filePath)) return fallback;
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmp, filePath);
}

export function normalizeRepoSlug(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  let cleaned = raw
    .replace(/^git\+/, '')
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/^github\.com\//i, '')
    .replace(/\.git(?:[?#].*)?$/i, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1];
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return null;
  }
  return `${owner}/${repo}`;
}

export function sanitizePluginDirName(name) {
  const clean = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!clean || clean === '.' || clean === '..' || clean === SELF_PLUGIN_DIR_NAME) {
    return null;
  }
  return clean;
}

export function parseSemver(ver) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(ver || '').trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] || '',
  };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.pre && !pb.pre) return -1;
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre === pb.pre) return 0;
  return pa.pre > pb.pre ? 1 : -1;
}

const VALID_THEMES = new Set(['auto', 'dark', 'light', 'glass']);

export function loadSettings() {
  ensureDDirs();
  const saved = readJsonSafe(SETTINGS_FILE, {}) || {};
  return {
    githubToken: typeof saved.githubToken === 'string' ? saved.githubToken.trim() : '',
    mirrorPrefix: typeof saved.mirrorPrefix === 'string' ? saved.mirrorPrefix.trim() : '',
    autoMirror: typeof saved.autoMirror === 'boolean' ? saved.autoMirror : true,
    autoSyncMinutes: Number.isFinite(Number(saved.autoSyncMinutes))
      ? Math.max(5, Math.min(240, Number(saved.autoSyncMinutes)))
      : 30,
    theme: VALID_THEMES.has(saved.theme) ? saved.theme : 'auto',
    discoveryIntervalDays: Number.isFinite(Number(saved.discoveryIntervalDays))
      ? Math.max(1, Math.min(30, Math.round(Number(saved.discoveryIntervalDays))))
      : DEFAULT_DISCOVERY_INTERVAL_DAYS,
    autoIncludeDiscovered:
      typeof saved.autoIncludeDiscovered === 'boolean' ? saved.autoIncludeDiscovered : true,
    showSponsors: typeof saved.showSponsors === 'boolean' ? saved.showSponsors : true,
  };
}

export function saveSettings(patch = {}) {
  const current = loadSettings();
  const next = {
    githubToken:
      patch.githubToken !== undefined ? String(patch.githubToken || '').trim() : current.githubToken,
    mirrorPrefix:
      patch.mirrorPrefix !== undefined
        ? String(patch.mirrorPrefix || '').trim().replace(/\/+$/, '')
        : current.mirrorPrefix,
    autoMirror:
      patch.autoMirror !== undefined ? Boolean(patch.autoMirror) : current.autoMirror,
    autoSyncMinutes:
      patch.autoSyncMinutes !== undefined
        ? Math.max(5, Math.min(240, Number(patch.autoSyncMinutes) || 30))
        : current.autoSyncMinutes,
    theme:
      patch.theme !== undefined && VALID_THEMES.has(patch.theme) ? patch.theme : current.theme,
    discoveryIntervalDays:
      patch.discoveryIntervalDays !== undefined
        ? Math.max(1, Math.min(30, Math.round(Number(patch.discoveryIntervalDays) || DEFAULT_DISCOVERY_INTERVAL_DAYS)))
        : current.discoveryIntervalDays,
    autoIncludeDiscovered:
      patch.autoIncludeDiscovered !== undefined
        ? Boolean(patch.autoIncludeDiscovered)
        : current.autoIncludeDiscovered,
    showSponsors:
      patch.showSponsors !== undefined ? Boolean(patch.showSponsors) : current.showSponsors,
  };
  writeJsonAtomic(SETTINGS_FILE, next);
  return {
    hasToken: Boolean(next.githubToken),
    tokenPreview: next.githubToken
      ? `${next.githubToken.slice(0, 4)}••••${next.githubToken.slice(-4)}`
      : '',
    mirrorPrefix: next.mirrorPrefix,
    autoMirror: next.autoMirror,
    autoSyncMinutes: next.autoSyncMinutes,
    theme: next.theme,
    discoveryIntervalDays: next.discoveryIntervalDays,
    autoIncludeDiscovered: next.autoIncludeDiscovered,
    showSponsors: next.showSponsors,
    pluginsDir: PLUGINS_DIR,
    dataDir: DATA_DIR,
    storageMode: STORAGE_MODE,
    storageLabel: getStorageDisplayLabel(),
  };
}

export function getPublicSettings() {
  const s = loadSettings();
  return {
    hasToken: Boolean(s.githubToken),
    tokenPreview: s.githubToken
      ? `${s.githubToken.slice(0, 4)}••••${s.githubToken.slice(-4)}`
      : '',
    mirrorPrefix: s.mirrorPrefix,
    autoMirror: s.autoMirror,
    autoSyncMinutes: s.autoSyncMinutes,
    theme: s.theme,
    discoveryIntervalDays: s.discoveryIntervalDays,
    autoIncludeDiscovered: s.autoIncludeDiscovered,
    showSponsors: s.showSponsors,
    pluginsDir: PLUGINS_DIR,
    dataDir: DATA_DIR,
    storageMode: STORAGE_MODE,
    storageLabel: getStorageDisplayLabel(),
  };
}

export function loadCatalog() {
  const raw = readJsonSafe(CATALOG_PATH, { categories: [], plugins: [] });
  return {
    schemaVersion: raw?.schemaVersion || 1,
    updatedAt: raw?.updatedAt || '',
    categories: Array.isArray(raw?.categories) ? raw.categories : [],
    plugins: Array.isArray(raw?.plugins) ? raw.plugins : [],
  };
}

export function loadCustomRepos() {
  ensureDDirs();
  const list = readJsonSafe(CUSTOM_REPOS_FILE, []);
  return Array.isArray(list) ? list : [];
}

export function saveCustomRepos(list) {
  ensureDDirs();
  writeJsonAtomic(CUSTOM_REPOS_FILE, list);
}

export function loadDiscoveryStore() {
  ensureDDirs();
  const raw = readJsonSafe(DISCOVERED_FILE, null);
  if (!raw || typeof raw !== 'object') {
    return {
      lastDiscoveryAt: 0,
      lastTrigger: null,
      lastSummary: null,
      included: [],
      pending: [],
      dismissed: [],
    };
  }
  return {
    lastDiscoveryAt: Number(raw.lastDiscoveryAt) || 0,
    lastTrigger: raw.lastTrigger || null,
    lastSummary: raw.lastSummary || null,
    included: Array.isArray(raw.included) ? raw.included : [],
    pending: Array.isArray(raw.pending) ? raw.pending : [],
    dismissed: Array.isArray(raw.dismissed) ? raw.dismissed : [],
  };
}

export function saveDiscoveryStore(store) {
  ensureDDirs();
  writeJsonAtomic(DISCOVERED_FILE, store);
}

function loadCache() {
  ensureDDirs();
  const raw = readJsonSafe(CACHE_FILE, null);
  if (!raw || typeof raw !== 'object') {
    return { lastSyncAt: 0, repos: {}, rateLimit: null };
  }
  return {
    lastSyncAt: Number(raw.lastSyncAt) || 0,
    repos: raw.repos && typeof raw.repos === 'object' ? raw.repos : {},
    rateLimit: raw.rateLimit || null,
  };
}

function saveCache(cache) {
  ensureDDirs();
  writeJsonAtomic(CACHE_FILE, cache);
}

function buildHeaders(extra = {}, includeAuth = true) {
  const settings = loadSettings();
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: 'application/vnd.github+json',
    ...extra,
  };
  if (includeAuth && settings.githubToken) {
    headers.Authorization = `Bearer ${settings.githubToken}`;
  }
  return headers;
}

function applyMirrorPrefix(url, prefix) {
  const cleanPrefix = String(prefix || '').trim().replace(/\/+$/, '');
  if (!cleanPrefix) return url;
  if (!url.startsWith('https://github.com/') && !url.startsWith('https://codeload.github.com/')) {
    return url;
  }
  return `${cleanPrefix}/${url}`;
}

function applyMirrorIfConfigured(url, settings) {
  return applyMirrorPrefix(url, settings?.mirrorPrefix);
}

let routeHealthLoaded = false;

function loadRouteHealthOnce() {
  if (routeHealthLoaded) return;
  routeHealthLoaded = true;
  const saved = readJsonSafe(ROUTE_HEALTH_FILE, null);
  if (!saved || typeof saved !== 'object') return;
  const now = Date.now();
  for (const [routeId, rec] of Object.entries(saved)) {
    if (!rec || typeof rec !== 'object') continue;
    const latestTs = Math.max(Number(rec.lastSuccessAt || 0), Number(rec.lastFailureAt || 0));
    if (latestTs > 0 && now - latestTs <= ROUTE_HEALTH_TTL_MS) {
      routeHealthMap.set(routeId, {
        lastSuccessAt: Number(rec.lastSuccessAt || 0),
        lastFailureAt: Number(rec.lastFailureAt || 0),
        avgMs: Number(rec.avgMs || 0),
        avgTtfbMs: Number(rec.avgTtfbMs || 0),
        avgBps: Number(rec.avgBps || 0),
        failStreak: Number(rec.failStreak || 0),
      });
    }
  }
}

function persistRouteHealthSafe() {
  try {
    ensureDDirs();
    const out = {};
    for (const [k, v] of routeHealthMap.entries()) {
      out[k] = v;
    }
    writeJsonAtomic(ROUTE_HEALTH_FILE, out);
  } catch {
    /* read-only or transient write issue: keep in memory */
  }
}

function recordRouteSuccess(routeId, elapsedMs, { bytes = 0, ttfbMs = 0 } = {}) {
  if (!routeId) return;
  loadRouteHealthOnce();
  const prev = routeHealthMap.get(routeId);
  const safeMs = Math.max(50, Number(elapsedMs || 0));
  const safeTtfb = Math.max(30, Number(ttfbMs || Math.min(safeMs, 800)));
  const bps = bytes > 0 ? Math.round((bytes / safeMs) * 1000) : 0;

  const avgMs = prev?.avgMs ? Math.round(prev.avgMs * 0.6 + safeMs * 0.4) : safeMs;
  const avgTtfbMs = prev?.avgTtfbMs ? Math.round(prev.avgTtfbMs * 0.6 + safeTtfb * 0.4) : safeTtfb;
  const avgBps =
    bps > 0
      ? prev?.avgBps
        ? Math.round(prev.avgBps * 0.55 + bps * 0.45)
        : bps
      : prev?.avgBps || 0;

  routeHealthMap.set(routeId, {
    lastSuccessAt: Date.now(),
    lastFailureAt: prev?.lastFailureAt || 0,
    avgMs,
    avgTtfbMs,
    avgBps,
    failStreak: 0,
  });
  persistRouteHealthSafe();
}

function recordRouteFailure(routeId) {
  if (!routeId) return;
  loadRouteHealthOnce();
  const prev = routeHealthMap.get(routeId);
  routeHealthMap.set(routeId, {
    lastSuccessAt: prev?.lastSuccessAt || 0,
    lastFailureAt: Date.now(),
    avgMs: prev?.avgMs || 0,
    avgTtfbMs: prev?.avgTtfbMs || 0,
    avgBps: prev?.avgBps || 0,
    failStreak: Math.min(8, (prev?.failStreak || 0) + 1),
  });
  persistRouteHealthSafe();
}

function getRouteSortScore(routeId, basePriority) {
  loadRouteHealthOnce();
  const now = Date.now();
  const h = routeHealthMap.get(routeId);
  if (!h) return 10_000 + basePriority * 400;
  // Cool down recently failed routes for 5 minutes so healthy nodes win immediately
  const recentFail = h.failStreak > 0 && now - h.lastFailureAt < 5 * 60 * 1000;
  if (recentFail) return 200_000 + h.failStreak * 20_000 + basePriority * 400;
  // Prioritize recently proven high-throughput & low-TTFB routes (24h memory!)
  const recentOk = h.lastSuccessAt > 0 && now - h.lastSuccessAt < ROUTE_HEALTH_TTL_MS;
  if (recentOk) {
    if (h.avgBps > 0) {
      // Predicted transfer time (ms) for a typical 1.5 MB plugin archive
      const transferMs = Math.round((1_500_000 / Math.max(25_000, h.avgBps)) * 1000);
      return Math.max(100, (h.avgTtfbMs || 600) + transferMs) + basePriority * 60;
    }
    return Math.max(100, h.avgMs) + basePriority * 100;
  }
  return 10_000 + basePriority * 400;
}

export function getDownloadTelemetrySummary() {
  loadRouteHealthOnce();
  const labelMap = new Map([
    ...BUILTIN_MIRRORS.map((m) => [m.id, m.label]),
    ['direct-codeload', 'GitHub 直连'],
    ['direct-github', 'GitHub Archive 直连'],
    ['custom-mirror', '自定义加速节点'],
  ]);
  const ranked = [];
  for (const [routeId, h] of routeHealthMap.entries()) {
    if (!h.lastSuccessAt || h.failStreak > 0) continue;
    ranked.push({
      routeId,
      label: labelMap.get(routeId) || routeId,
      kbps: h.avgBps > 0 ? Math.round(h.avgBps / 1024) : null,
      ttfbMs: h.avgTtfbMs || null,
      lastSuccessAt: h.lastSuccessAt,
      score: getRouteSortScore(routeId, 0),
    });
  }
  ranked.sort((a, b) => a.score - b.score);
  return {
    fastest: ranked[0] || null,
    rankedCount: ranked.length,
    topNodes: ranked.slice(0, 5),
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS, externalSignal = null) {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(new Error(`Request timeout (${timeoutMs}ms)`)), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function fetchGitHubJson(apiPath, timeoutMs = REQUEST_TIMEOUT_MS) {
  const url = apiPath.startsWith('http') ? apiPath : `${GITHUB_API_BASE}${apiPath}`;
  const res = await fetchWithTimeout(url, { headers: buildHeaders() }, timeoutMs);
  const rateLimit = {
    limit: Number(res.headers.get('x-ratelimit-limit') || 0) || null,
    remaining: res.headers.has('x-ratelimit-remaining')
      ? Number(res.headers.get('x-ratelimit-remaining'))
      : null,
    resetAt: res.headers.get('x-ratelimit-reset')
      ? Number(res.headers.get('x-ratelimit-reset')) * 1000
      : null,
  };
  if (!res.ok) {
    let msg = `GitHub HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson?.message) msg = errJson.message;
    } catch {
      /* ignore */
    }
    if (res.status === 403 && rateLimit.remaining === 0) {
      const resetHint = rateLimit.resetAt
        ? `（预计 ${new Date(rateLimit.resetAt).toLocaleTimeString()} 恢复，或在设置中配置 GitHub Token 提升配额）`
        : '（可在设置中配置 GitHub Token 提升配额）';
      msg = `GitHub API 触发限流 ${resetHint}`;
    }
    const err = new Error(msg);
    err.status = res.status;
    err.rateLimit = rateLimit;
    throw err;
  }
  const json = await res.json();
  return { json, rateLimit };
}

// Zero-quota release tag lookup via HTTP 302 redirect on github.com/<repo>/releases/latest
async function fetchLatestReleaseTagZeroQuota(repoSlug, timeoutMs = 4500) {
  const settings = loadSettings();
  const target = applyMirrorIfConfigured(`${GITHUB_WEB_BASE}/${repoSlug}/releases/latest`, settings);
  try {
    const res = await fetchWithTimeout(
      target,
      {
        method: 'HEAD',
        redirect: 'manual',
        headers: { 'User-Agent': USER_AGENT },
      },
      timeoutMs,
    );
    const loc = res.headers.get('location') || '';
    const m = /\/releases\/tag\/([^/?#]+)/i.exec(loc);
    if (m) return decodeURIComponent(m[1]);
    return null;
  } catch {
    return null;
  }
}

// Zero-quota latest commit lookup via public GitHub Atom feed
async function fetchLatestCommitZeroQuota(repoSlug, branch = 'main', timeoutMs = 6000) {
  const settings = loadSettings();
  const target = applyMirrorIfConfigured(
    `${GITHUB_WEB_BASE}/${repoSlug}/commits/${encodeURIComponent(branch)}.atom`,
    settings,
  );
  try {
    const res = await fetchWithTimeout(
      target,
      {
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/atom+xml,text/xml' },
      },
      timeoutMs,
    );
    if (!res.ok) return null;
    const xml = await res.text();
    const shaMatch = /<id>tag:github\.com,2008:Grit::Commit\/([0-9a-f]{40})<\/id>/i.exec(xml);
    const updatedMatch = /<entry>[\s\S]*?<updated>([^<]+)<\/updated>/i.exec(xml);
    const titleMatch = /<entry>[\s\S]*?<title>([^<]+)<\/title>/i.exec(xml);
    if (!shaMatch) return null;
    return {
      sha: shaMatch[1],
      shortSha: shaMatch[1].slice(0, 7),
      committedAt: updatedMatch ? updatedMatch[1].trim() : null,
      message: titleMatch ? titleMatch[1].trim() : '',
    };
  } catch {
    return null;
  }
}

async function downloadBufferSafe(
  initialUrl,
  {
    allowMirrorHost = null,
    extraAllowedHosts = null,
    signal = null,
    expectGzip = true,
    connectTimeoutMs = DOWNLOAD_CONNECT_TIMEOUT_MS,
    stallTimeoutMs = DOWNLOAD_STALL_TIMEOUT_MS,
    totalTimeoutMs = DOWNLOAD_TIMEOUT_MS,
    withStats = false,
    onProgress = null,
  } = {},
) {
  const startedAt = Date.now();
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    if (signal?.aborted) {
      const abortErr = new Error('Download aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:') {
      throw new Error(`Refused non-HTTPS download URL: ${parsed.protocol}`);
    }
    const hostLower = parsed.hostname.toLowerCase();
    const hostOk =
      ALLOWED_DOWNLOAD_HOSTS.has(hostLower) ||
      (allowMirrorHost && hostLower === allowMirrorHost.toLowerCase()) ||
      (extraAllowedHosts && extraAllowedHosts.has(hostLower));
    if (!hostOk) {
      throw new Error(`Blocked unexpected download host: ${parsed.hostname}`);
    }

    const remainingTotal = Math.max(2000, totalTimeoutMs - (Date.now() - startedAt));
    const hopConnectTimeout = Math.min(connectTimeoutMs, remainingTotal);

    const res = await fetchWithTimeout(
      currentUrl,
      {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/octet-stream,*/*' },
      },
      hopConnectTimeout,
      signal,
    );

    if (REDIRECT_STATUSES.has(res.status)) {
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Redirect response missing Location header');
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      const httpErr = new Error(`Download failed with HTTP ${res.status}`);
      httpErr.httpStatus = res.status;
      throw httpErr;
    }

    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > MAX_DOWNLOAD_BYTES) {
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      throw new Error(`Package exceeds ${Math.round(MAX_DOWNLOAD_BYTES / 1024 / 1024)} MiB safety cap`);
    }

    // Stream body with chunk-level stall watchdog & immediate gzip magic check
    if (!res.body || typeof res.body.getReader !== 'function') {
      const arrayBuf = await res.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      if (buf.length > MAX_DOWNLOAD_BYTES) {
        throw new Error('Downloaded package exceeds size safety cap');
      }
      if (expectGzip && (buf.length < 64 || buf[0] !== 0x1f || buf[1] !== 0x8b)) {
        throw new Error('Invalid gzip archive payload (possibly mirror HTML/error page)');
      }
      const elapsedMs = Date.now() - startedAt;
      return withStats ? { buffer: buf, ttfbMs: elapsedMs, elapsedMs } : buf;
    }

    const ttfbMs = Date.now() - startedAt;
    const reader = res.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    let lastProgAt = 0;
    let magicVerified = !expectGzip;
    const headBytes = [];
    let stallTimer = null;
    let totalTimer = null;
    let abortReason = null;

    const cancelReader = (reason) => {
      if (!abortReason) abortReason = reason;
      try {
        reader.cancel(reason).catch(() => {});
      } catch {
        /* ignore */
      }
    };

    const onSignalAbort = () => {
      const err = new Error('Download aborted');
      err.name = 'AbortError';
      cancelReader(err);
    };

    if (signal) {
      if (signal.aborted) {
        onSignalAbort();
      } else {
        signal.addEventListener('abort', onSignalAbort, { once: true });
      }
    }

    const remainingForBody = Math.max(3000, totalTimeoutMs - (Date.now() - startedAt));
    totalTimer = setTimeout(() => {
      cancelReader(new Error(`Download exceeded total timeout (${Math.round(totalTimeoutMs / 1000)}s)`));
    }, remainingForBody);

    const resetStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        cancelReader(new Error(`Download stalled (no data for ${Math.round(stallTimeoutMs / 1000)}s)`));
      }, stallTimeoutMs);
    };

    try {
      resetStallTimer();
      while (true) {
        const { done, value } = await reader.read();
        if (abortReason) throw abortReason;
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        resetStallTimer();
        const chunkBuf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        totalBytes += chunkBuf.length;
        if (totalBytes > MAX_DOWNLOAD_BYTES) {
          cancelReader(new Error('Downloaded package exceeds size safety cap'));
          throw abortReason;
        }

        if (!magicVerified) {
          for (let i = 0; i < chunkBuf.length && headBytes.length < 2; i += 1) {
            headBytes.push(chunkBuf[i]);
          }
          if (headBytes.length >= 2) {
            if (headBytes[0] !== 0x1f || headBytes[1] !== 0x8b) {
              cancelReader(new Error('Invalid gzip payload (mirror returned HTML/error page)'));
              throw abortReason;
            }
            magicVerified = true;
          }
        }

        chunks.push(chunkBuf);
        if (typeof onProgress === 'function' && magicVerified) {
          const nowTs = Date.now();
          if (nowTs - lastProgAt >= 140) {
            lastProgAt = nowTs;
            const elapsedSec = Math.max(0.05, (nowTs - startedAt) / 1000);
            try {
              onProgress({
                bytes: totalBytes,
                totalBytes: contentLen > 0 ? contentLen : 0,
                kbps: Math.round((totalBytes / 1024) / elapsedSec),
                elapsedMs: nowTs - startedAt,
              });
            } catch {
              /* ignore progress callback errors */
            }
          }
        }
      }

      if (abortReason) throw abortReason;
      if (expectGzip && (!magicVerified || totalBytes < 64)) {
        throw new Error('Downloaded tarball is empty or truncated');
      }
      if (typeof onProgress === 'function') {
        const elapsedMsDone = Math.max(1, Date.now() - startedAt);
        try {
          onProgress({
            bytes: totalBytes,
            totalBytes: contentLen > 0 ? Math.max(contentLen, totalBytes) : totalBytes,
            kbps: Math.round((totalBytes / 1024) / (elapsedMsDone / 1000)),
            elapsedMs: elapsedMsDone,
          });
        } catch {
          /* ignore */
        }
      }
      const finalBuf = Buffer.concat(chunks, totalBytes);
      return withStats ? { buffer: finalBuf, ttfbMs, elapsedMs: Date.now() - startedAt } : finalBuf;
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
      if (totalTimer) clearTimeout(totalTimer);
      if (signal) signal.removeEventListener('abort', onSignalAbort);
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
  }
  throw new Error('Too many HTTP redirects during download');
}

function extractRepoSlugFromManifest(manifest, pkgJson) {
  const candidates = [
    typeof manifest?.repository === 'string' ? manifest.repository : manifest?.repository?.url,
    manifest?.homepage,
    typeof pkgJson?.repository === 'string' ? pkgJson.repository : pkgJson?.repository?.url,
    pkgJson?.homepage,
  ];
  for (const c of candidates) {
    const slug = normalizeRepoSlug(c);
    if (slug) return slug;
  }
  return null;
}

const DISABLED_MANIFEST_SUFFIX = '.agy-disabled';
const MANIFEST_REL_PATHS = [
  ['plugin.json'],
  ['.antigravity-plugin', 'plugin.json'],
  ['.gemini-plugin', 'plugin.json'],
];

function getNativeConfigJsonPath() {
  return path.join(getGeminiConfigDir(), 'config.json');
}

// Strictly READ-ONLY inspection of ~/.gemini/config/config.json `plugins` map (never writes to config.json!)
function readNativePluginOverrides() {
  const cfg = readJsonSafe(getNativeConfigJsonPath(), null);
  const map = cfg?.plugins && typeof cfg.plugins === 'object' ? cfg.plugins : {};
  const out = Object.create(null);
  for (const [k, v] of Object.entries(map)) {
    if (v && typeof v === 'object' && typeof v.enabled === 'boolean') {
      out[k.toLowerCase()] = v.enabled;
    }
  }
  return out;
}

function readPluginManifestAny(fullPath) {
  for (const segs of MANIFEST_REL_PATHS) {
    const activePath = path.join(fullPath, ...segs);
    const activeJson = readJsonSafe(activePath);
    if (activeJson) return { manifest: activeJson, disabledByHub: false };
  }
  for (const segs of MANIFEST_REL_PATHS) {
    const disabledPath = path.join(fullPath, ...segs) + DISABLED_MANIFEST_SUFFIX;
    const disabledJson = readJsonSafe(disabledPath);
    if (disabledJson) return { manifest: disabledJson, disabledByHub: true };
  }
  return { manifest: null, disabledByHub: false };
}

function scanSinglePluginRoot(rootDir, locationTag, nativeOverrides) {
  const list = [];
  if (!existsSync(rootDir)) return list;
  let entries;
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return list;
  }

  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const dirName = ent.name;
    if (dirName.startsWith('.') || dirName.endsWith('.bak')) continue;
    const fullPath = path.join(rootDir, dirName);

    const { manifest, disabledByHub } = readPluginManifestAny(fullPath);
    const pkgJson = readJsonSafe(path.join(fullPath, 'package.json'));
    const hubMeta = readJsonSafe(path.join(fullPath, HUB_META_FILENAME));

    if (!manifest && !hubMeta) continue;

    const repoSlug =
      normalizeRepoSlug(hubMeta?.repo) || extractRepoSlugFromManifest(manifest, pkgJson);

    const detectedComponents = [];
    if (existsSync(path.join(fullPath, 'mcp_config.json'))) detectedComponents.push('MCP');
    if (existsSync(path.join(fullPath, 'sidecars'))) detectedComponents.push('Sidecar');
    if (existsSync(path.join(fullPath, 'skills'))) detectedComponents.push('Skills');
    if (existsSync(path.join(fullPath, 'rules'))) detectedComponents.push('Rules');
    if (existsSync(path.join(fullPath, 'hooks.json'))) detectedComponents.push('Hooks');
    if (existsSync(path.join(fullPath, 'agents'))) detectedComponents.push('Agents');

    const isSelf = dirName === SELF_PLUGIN_DIR_NAME;
    const manifestNameKey = manifest?.name ? String(manifest.name).toLowerCase() : null;
    const nativeOverride =
      nativeOverrides[dirName.toLowerCase()] ??
      (manifestNameKey ? nativeOverrides[manifestNameKey] : undefined);

    // Determine effective enabled status & who controls it
    let enabled = true;
    let disabledBy = null;
    if (disabledByHub) {
      enabled = false;
      disabledBy = 'hub';
    } else if (nativeOverride === false) {
      enabled = false;
      disabledBy = 'native';
    } else if (nativeOverride !== true && manifest?.disabled === true) {
      enabled = false;
      disabledBy = 'manifest';
    }

    // Managed non-self plugins can always be toggled directly by the marketplace (unless disabled in native config.json)
    const canToggle = !isSelf && locationTag === 'managed' && disabledBy !== 'native';

    list.push({
      dir: dirName,
      fullPath,
      location: locationTag, // 'managed' or 'native'
      name: manifest?.name || dirName,
      displayName: manifest?.displayName || manifest?.name || dirName,
      version: manifest?.version || pkgJson?.version || hubMeta?.version || null,
      description: manifest?.description || pkgJson?.description || '',
      repo: repoSlug,
      hubMeta: hubMeta || null,
      components: detectedComponents,
      isSelf,
      enabled,
      disabledBy,
      canToggle,
    });
  }
  return list;
}

export function scanInstalledPlugins() {
  ensureStorageDirs();
  const nativeOverrides = readNativePluginOverrides();
  const managedList = scanSinglePluginRoot(PLUGINS_DIR, 'managed', nativeOverrides);
  const nativeList = IS_CUSTOM_PLUGINS_ROOT
    ? scanSinglePluginRoot(getNativePluginsDir(), 'native', nativeOverrides)
    : [];

  const nativeDirSet = new Set(nativeList.map((item) => item.dir.toLowerCase()));
  const byDir = new Map();
  for (const item of nativeList) {
    byDir.set(item.dir.toLowerCase(), { ...item, shadowedByNative: false });
  }
  for (const item of managedList) {
    byDir.set(item.dir.toLowerCase(), {
      ...item,
      shadowedByNative: IS_CUSTOM_PLUGINS_ROOT && nativeDirSet.has(item.dir.toLowerCase()),
    });
  }
  return {
    all: [...byDir.values()],
    managed: managedList,
    nativeExtra: nativeList,
  };
}

function matchInstalledRecord(plugin, installedList) {
  const repoLower = plugin.repo.toLowerCase();
  const matchSet = new Set(
    [plugin.installDir, plugin.id, plugin.name, ...(plugin.matchNames || [])]
      .filter(Boolean)
      .map((s) => String(s).toLowerCase()),
  );

  // 1. Exact repo match (prefer D drive)
  const repoMatches = installedList.filter(
    (item) => item.repo && item.repo.toLowerCase() === repoLower,
  );
  if (repoMatches.length > 0) {
    return repoMatches.find((m) => m.location === 'D') || repoMatches[0];
  }

  // 2. Exact directory or manifest name match
  const nameMatches = installedList.filter(
    (item) => matchSet.has(item.dir.toLowerCase()) || matchSet.has(String(item.name || '').toLowerCase()),
  );
  if (nameMatches.length > 0) {
    return nameMatches.find((m) => m.location === 'D') || nameMatches[0];
  }

  return null;
}

function computeUpdateStatus(installed, remote) {
  if (!installed || !remote) {
    return { hasUpdate: false, latestLabel: remote?.latestRelease || remote?.latestCommitShort || null };
  }

  const latestTag = remote.latestRelease || null;
  const hubReleaseTag = installed.hubMeta?.releaseTag || null;

  // 0. If Antigravity 插件市场 already installed this exact release tag, it is up-to-date even if plugin.json lagged behind
  if (latestTag && hubReleaseTag && latestTag.toLowerCase() === hubReleaseTag.toLowerCase()) {
    return {
      hasUpdate: false,
      latestLabel: latestTag,
      reason: `已是最新 Release (${latestTag})`,
    };
  }

  // 0.5 If user explicitly rolled back to an older historical release/tag, compare that pinned tag directly
  if (installed.hubMeta?.pinnedRef && installed.hubMeta?.pinnedRefType !== 'commit' && latestTag) {
    const pinnedCmp = compareSemver(latestTag, installed.hubMeta.pinnedRef);
    if (pinnedCmp === null || pinnedCmp > 0) {
      return {
        hasUpdate: true,
        latestLabel: latestTag,
        reason: `当前已回档至 ${installed.hubMeta.pinnedRef}（最新 ${latestTag}）`,
      };
    }
  }

  // Pick the highest known local version between plugin.json and hubMeta.releaseTag
  let installedVersion = installed.version || hubReleaseTag || null;
  if (installed.version && hubReleaseTag) {
    const pickCmp = compareSemver(hubReleaseTag, installed.version);
    if (pickCmp !== null && pickCmp > 0) installedVersion = hubReleaseTag;
  }

  // 1. Compare semver if both release tag and local version parse cleanly
  if (latestTag && installedVersion) {
    const cmp = compareSemver(latestTag, installedVersion);
    if (cmp !== null) {
      return {
        hasUpdate: cmp > 0,
        latestLabel: latestTag,
        reason: cmp > 0 ? `发现新版本 ${latestTag}（当前 ${installedVersion}）` : `已是最新 Release (${latestTag})`,
      };
    }
  }

  // 2. Compare tracked commit SHA if installed via Antigravity 插件市场
  if (installed.hubMeta?.commitSha && remote.latestCommitSha) {
    const changed = installed.hubMeta.commitSha !== remote.latestCommitSha;
    return {
      hasUpdate: changed,
      latestLabel: latestTag || remote.latestCommitShort,
      reason: changed
        ? `GitHub 有新提交 ${remote.latestCommitShort}（当前 ${installed.hubMeta.commitSha.slice(0, 7)}）`
        : '已是最新提交',
    };
  }

  // 3. Fallback: compare pushed_at against installedAt
  if (installed.hubMeta?.updatedAt && remote.pushedAt) {
    const remoteTs = Date.parse(remote.pushedAt);
    const localTs = Date.parse(installed.hubMeta.updatedAt);
    if (Number.isFinite(remoteTs) && Number.isFinite(localTs) && remoteTs > localTs + 5 * 60 * 1000) {
      return {
        hasUpdate: true,
        latestLabel: latestTag || remote.latestCommitShort || '新提交',
        reason: '远端仓库已有更新',
      };
    }
  }

  return {
    hasUpdate: false,
    latestLabel: latestTag || remote.latestCommitShort || null,
    reason: null,
  };
}

function computeCompositeScore(plugin, remote) {
  const stars = Number(remote?.stars || 0);
  const editorScore = Number(plugin.editorScore || 80);

  // Star score: smooth log scale up to 48 pts so both mega skill packs & rising native plugins rank cleanly
  const starScore = stars > 0 ? Math.min(48, Math.log10(stars + 1) * 13) : 14;
  const qualityScore = editorScore * 0.4;
  const adaptBonus = plugin.adaptMode === 'native' ? 8 : 3;
  const officialBonus = plugin.officialOrg ? 4 : 0;

  let freshnessBonus = 0;
  if (remote?.pushedAt) {
    const ageDays = (Date.now() - Date.parse(remote.pushedAt)) / (86400 * 1000);
    if (ageDays <= 60) freshnessBonus = 4;
    else if (ageDays <= 180) freshnessBonus = 2;
    else if (ageDays > 365) freshnessBonus = -4;
  }
  const archivedPenalty = remote?.archived ? -25 : 0;
  const missingPenalty = remote?.notFound ? -40 : 0;

  return Math.round((starScore + qualityScore + adaptBonus + officialBonus + freshnessBonus + archivedPenalty + missingPenalty) * 10) / 10;
}

export async function syncGitHubMetadata({ force = false, onlyRepos = null } = {}) {
  const catalog = loadCatalog();
  const customRepos = loadCustomRepos();
  const discovered = loadDiscoveryStore();
  const cache = loadCache();
  const settings = loadSettings();

  const allEntries = [...catalog.plugins, ...discovered.included, ...customRepos];
  const targetSlugs = onlyRepos
    ? [...new Set(onlyRepos.map(normalizeRepoSlug).filter(Boolean))]
    : [...new Set(allEntries.map((p) => normalizeRepoSlug(p.repo)).filter(Boolean))];

  const ttlMs = settings.autoSyncMinutes * 60 * 1000;
  if (!force && !onlyRepos && cache.lastSyncAt && Date.now() - cache.lastSyncAt < ttlMs) {
    return { synced: false, fromCache: true, cache };
  }

  let latestRateLimit = cache.rateLimit;
  const foundMap = new Map();
  let syncError = null;

  // Batch fetch via GitHub Search API: pack up to 7 repos (<= 220 chars) per query
  // so 45+ curated repos sync in ~7 API calls (staying under unauthenticated 10/min Search limit!)
  const chunks = [];
  let curChunk = [];
  let curLen = 0;
  for (const slug of targetSlugs) {
    const token = `repo:${slug}`;
    if (curChunk.length >= 7 || (curChunk.length > 0 && curLen + token.length + 1 > 220)) {
      chunks.push(curChunk);
      curChunk = [];
      curLen = 0;
    }
    curChunk.push(slug);
    curLen += token.length + 1;
  }
  if (curChunk.length > 0) chunks.push(curChunk);

  for (const chunk of chunks) {
    const q = chunk.map((slug) => `repo:${slug}`).join(' ');
    try {
      const { json, rateLimit } = await fetchGitHubJson(
        `/search/repositories?q=${encodeURIComponent(q)}&per_page=20`,
      );
      latestRateLimit = rateLimit;
      const items = Array.isArray(json?.items) ? json.items : [];
      for (const item of items) {
        const key = String(item.full_name || '').toLowerCase();
        foundMap.set(key, item);
      }
    } catch (err) {
      syncError = err.message;
      if (err.rateLimit) latestRateLimit = err.rateLimit;
      if (err.status === 403 || err.status === 429) {
        break; // Stop immediately on rate limit, keep cached values
      }
    }
  }

  // Update cache entries & fetch zero-quota latest release tag in parallel (bounded concurrency)
  const nowIso = new Date().toISOString();
  const concurrency = 6;
  for (let i = 0; i < targetSlugs.length; i += concurrency) {
    const batch = targetSlugs.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (slug) => {
        const key = slug.toLowerCase();
        const prev = cache.repos[key] || {};
        const item = foundMap.get(key);

        const releaseTag = await fetchLatestReleaseTagZeroQuota(slug);
        const branch = item?.default_branch || prev.defaultBranch || 'main';
        const latestCommit = await fetchLatestCommitZeroQuota(slug, branch);

        if (item) {
          cache.repos[key] = {
            repo: item.full_name,
            stars: Number(item.stargazers_count || 0),
            forks: Number(item.forks_count || 0),
            openIssues: Number(item.open_issues_count || 0),
            description: item.description || prev.description || '',
            defaultBranch: item.default_branch || 'main',
            pushedAt: item.pushed_at || prev.pushedAt || null,
            updatedAt: item.updated_at || prev.updatedAt || null,
            license: item.license?.spdx_id || prev.license || null,
            topics: Array.isArray(item.topics) ? item.topics : prev.topics || [],
            archived: Boolean(item.archived),
            htmlUrl: item.html_url || `${GITHUB_WEB_BASE}/${slug}`,
            avatarUrl: item.owner?.avatar_url || prev.avatarUrl || null,
            latestRelease: releaseTag || prev.latestRelease || null,
            latestCommitSha: latestCommit?.sha || prev.latestCommitSha || null,
            latestCommitShort: latestCommit?.shortSha || prev.latestCommitShort || null,
            latestCommitAt: latestCommit?.committedAt || prev.latestCommitAt || null,
            notFound: false,
            syncedAt: nowIso,
          };
        } else {
          // Keep existing cached stats if search missed or rate-limited; still refresh zero-quota release/commit
          cache.repos[key] = {
            ...prev,
            repo: prev.repo || slug,
            htmlUrl: prev.htmlUrl || `${GITHUB_WEB_BASE}/${slug}`,
            latestRelease: releaseTag || prev.latestRelease || null,
            latestCommitSha: latestCommit?.sha || prev.latestCommitSha || null,
            latestCommitShort: latestCommit?.shortSha || prev.latestCommitShort || null,
            latestCommitAt: latestCommit?.committedAt || prev.latestCommitAt || null,
            notFound: !syncError && !prev.stars && !releaseTag && !latestCommit,
            syncedAt: nowIso,
          };
        }
      }),
    );
  }

  cache.lastSyncAt = Date.now();
  cache.rateLimit = latestRateLimit;
  saveCache(cache);
  return { synced: true, fromCache: false, error: syncError, cache };
}

export async function checkInstalledUpdatesZeroQuota() {
  const installed = scanInstalledPlugins();
  const catalog = loadCatalog();
  const customRepos = loadCustomRepos();
  const discovered = loadDiscoveryStore();
  const cache = loadCache();

  const repoTargets = new Set();
  for (const item of installed.all) {
    if (item.repo) repoTargets.add(item.repo);
  }
  for (const p of [...catalog.plugins, ...discovered.included, ...customRepos]) {
    const matched = matchInstalledRecord(p, installed.all);
    if (matched) repoTargets.add(p.repo);
  }

  const nowIso = new Date().toISOString();
  await Promise.all(
    [...repoTargets].map(async (slug) => {
      const key = slug.toLowerCase();
      const prev = cache.repos[key] || { repo: slug, htmlUrl: `${GITHUB_WEB_BASE}/${slug}` };
      const branch = prev.defaultBranch || 'main';
      const [releaseTag, latestCommit] = await Promise.all([
        fetchLatestReleaseTagZeroQuota(slug),
        fetchLatestCommitZeroQuota(slug, branch),
      ]);
      cache.repos[key] = {
        ...prev,
        latestRelease: releaseTag || prev.latestRelease || null,
        latestCommitSha: latestCommit?.sha || prev.latestCommitSha || null,
        latestCommitShort: latestCommit?.shortSha || prev.latestCommitShort || null,
        latestCommitAt: latestCommit?.committedAt || prev.latestCommitAt || null,
        checkedAt: nowIso,
      };
    }),
  );

  saveCache(cache);
  return getMarketplaceState();
}

export function getMarketplaceState() {
  sweepPendingCleanups();
  const catalog = loadCatalog();
  const customRepos = loadCustomRepos();
  const discovered = loadDiscoveryStore();
  const settings = getPublicSettings();
  const cache = loadCache();
  const installed = scanInstalledPlugins();
  const healthAudit = getCachedHealthAudit();
  const healthByDir = healthAudit?.byDir || {};

  const mergedSource = [
    ...catalog.plugins.map((p) => ({ ...p, isCustom: false, isDiscovered: false })),
    ...discovered.included.map((p) => ({ ...p, isCustom: false, isDiscovered: true })),
    ...customRepos.map((p) => ({ ...p, isCustom: true, isDiscovered: false })),
  ];

  // Deduplicate by repo slug (curated takes priority)
  const seenRepos = new Set();
  const plugins = [];
  const transEntries = loadTranslationsCache().entries || {};
  const bookmarksList = loadBookmarks();
  const bookmarkByRepo = new Map();
  const bookmarkById = new Map();
  for (const bm of bookmarksList) {
    if (bm.repo) bookmarkByRepo.set(String(bm.repo).toLowerCase(), bm);
    if (bm.id) bookmarkById.set(String(bm.id).toLowerCase(), bm);
  }
  const versionLocksMap = loadVersionLocks();
  const findVersionLock = (entryObj, instObj) => {
    const keys = [instObj?.dir, entryObj?.installDir, entryObj?.id, entryObj?.repo]
      .filter(Boolean)
      .map((x) => String(x).toLowerCase());
    for (const k of keys) {
      if (versionLocksMap[k]) return versionLocksMap[k];
    }
    return null;
  };
  const lookupCachedZh = (txt) => {
    const s = String(txt || '').trim();
    if (!s) return null;
    const hit = transEntries[hashTranslationKey(s)];
    return hit && typeof hit.zh === 'string' && hit.zh.trim() ? hit.zh : null;
  };

  for (const entry of mergedSource) {
    const slug = normalizeRepoSlug(entry.repo);
    if (!slug) continue;
    const key = slug.toLowerCase();
    if (seenRepos.has(key)) continue;
    seenRepos.add(key);

    const remote = cache.repos[key] || {
      repo: slug,
      stars: null,
      forks: null,
      description: '',
      defaultBranch: 'main',
      pushedAt: null,
      license: null,
      archived: false,
      htmlUrl: `${GITHUB_WEB_BASE}/${slug}`,
      latestRelease: null,
      latestCommitSha: null,
      latestCommitShort: null,
      notFound: false,
    };

    const inst = matchInstalledRecord(entry, installed.all);
    const updateInfo = computeUpdateStatus(inst, remote);
    const vLock = inst ? findVersionLock(entry, inst) : null;
    const isUpdateSuppressedByLock = Boolean(
      updateInfo.hasUpdate &&
        vLock &&
        (vLock.locked === true ||
          (vLock.skippedRelease &&
            updateInfo.latestLabel &&
            String(vLock.skippedRelease).toLowerCase() === String(updateInfo.latestLabel).toLowerCase())),
    );
    const isBookmarked = Boolean(
      bookmarkByRepo.has(key) || (entry.id && bookmarkById.has(String(entry.id).toLowerCase())),
    );
    const compositeScore = computeCompositeScore(entry, remote);
    const primaryDesc = entry.summaryZh || remote.description || '';
    const isEnglishEntry =
      entry.lang === 'en' ||
      needsChineseTranslation(primaryDesc) ||
      needsChineseTranslation(entry.reasonZh || '');
    const cz = entry.curatedZh && typeof entry.curatedZh === 'object' ? entry.curatedZh : null;
    const cachedTitleZh = isEnglishEntry ? cz?.title || lookupCachedZh(entry.titleZh || '') : null;
    const cachedSummaryZh = isEnglishEntry ? cz?.summary || lookupCachedZh(primaryDesc) : null;
    const cachedReasonZh = isEnglishEntry ? cz?.reason || lookupCachedZh(entry.reasonZh || '') : null;
    const cachedHighlightsZh =
      isEnglishEntry && Array.isArray(entry.highlights)
        ? entry.highlights.map((h, i) => (Array.isArray(cz?.highlights) ? cz.highlights[i] : null) || lookupCachedZh(h) || null)
        : null;

    plugins.push({
      ...entry,
      repo: remote.repo || slug,
      githubUrl: remote.htmlUrl || `${GITHUB_WEB_BASE}/${slug}`,
      stars: remote.stars ?? null,
      forks: remote.forks ?? null,
      githubDescription: remote.description || '',
      needsTranslation: isEnglishEntry,
      hasCuratedZh: Boolean(cz),
      cachedTranslation:
        cachedTitleZh || cachedSummaryZh || cachedReasonZh || (cachedHighlightsZh && cachedHighlightsZh.some(Boolean))
          ? {
              title: cachedTitleZh,
              summary: cachedSummaryZh,
              reason: cachedReasonZh,
              highlights: cachedHighlightsZh,
              source: cz ? 'curated' : 'cache',
            }
          : null,
      defaultBranch: remote.defaultBranch || 'main',
      pushedAt: remote.pushedAt || remote.latestCommitAt || null,
      license: remote.license || null,
      archived: Boolean(remote.archived),
      notFound: Boolean(remote.notFound),
      avatarUrl: remote.avatarUrl || null,
      latestRelease: remote.latestRelease || null,
      latestCommitShort: remote.latestCommitShort || null,
      compositeScore,
      installed: Boolean(inst),
      installedInfo: inst
        ? {
            dir: inst.dir,
            fullPath: inst.fullPath,
            location: inst.location,
            version: inst.version,
            releaseTag: inst.hubMeta?.releaseTag || null,
            pinnedRef: inst.hubMeta?.pinnedRef || null,
            pinnedRefType: inst.hubMeta?.pinnedRefType || null,
            rolledBackFrom: inst.hubMeta?.rolledBackFrom || null,
            managedByHub: Boolean(inst.hubMeta?.managedBy === 'antigravity-plugin-market'),
            installedAt: inst.hubMeta?.installedAt || null,
            updatedAt: inst.hubMeta?.updatedAt || null,
            commitSha: inst.hubMeta?.commitSha ? inst.hubMeta.commitSha.slice(0, 7) : null,
            canUninstall: inst.location === 'managed' && !inst.isSelf,
            enabled: inst.enabled !== false,
            disabledBy: inst.disabledBy || null,
            canToggle: Boolean(inst.canToggle),
            shadowedByNative: Boolean(inst.shadowedByNative),
            components: inst.components || [],
            runtimeHealth: healthByDir[inst.dir.toLowerCase()] || null,
          }
        : null,
      hasUpdate: Boolean(updateInfo.hasUpdate && !isUpdateSuppressedByLock),
      rawHasUpdate: Boolean(updateInfo.hasUpdate),
      updateSuppressedByLock: isUpdateSuppressedByLock,
      versionLock: vLock,
      bookmarked: isBookmarked,
      latestLabel: updateInfo.latestLabel,
      updateReason: updateInfo.reason || null,
      busy: inFlightInstalls.has(entry.id) || inFlightInstalls.has(key),
    });
  }

  // Default ordering: highest compositeScore first, tie-break by stars then editorScore
  plugins.sort((a, b) => {
    if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
    if ((b.stars || 0) !== (a.stars || 0)) return (b.stars || 0) - (a.stars || 0);
    return (b.editorScore || 0) - (a.editorScore || 0);
  });

  // Unmatched local plugins installed locally (exclude the marketplace itself)
  const matchedDirs = new Set(
    plugins.filter((p) => p.installedInfo).map((p) => p.installedInfo.dir.toLowerCase()),
  );
  const otherInstalled = installed.all
    .filter((item) => !item.isSelf && !matchedDirs.has(item.dir.toLowerCase()))
    .map((item) => ({
      ...item,
      runtimeHealth: healthByDir[item.dir.toLowerCase()] || null,
    }));

  const updateCount = plugins.filter((p) => p.hasUpdate).length;
  const lockedCount = plugins.filter(
    (p) => p.installed && p.versionLock && (p.versionLock.locked || p.versionLock.skippedRelease),
  ).length;
  const externalBookmarks = bookmarksList.filter(
    (bm) => !bm.repo || !seenRepos.has(String(bm.repo).toLowerCase()),
  );
  const bookmarkedCount = plugins.filter((p) => p.bookmarked).length + externalBookmarks.length;
  const installedPlugins = plugins.filter((p) => p.installed);
  const installedCount = installedPlugins.length + otherInstalled.length;
  const enabledCount =
    installedPlugins.filter((p) => p.installedInfo?.enabled !== false).length +
    otherInstalled.filter((item) => item.enabled !== false).length;
  const disabledCount = installedCount - enabledCount;

  const intervalMs = (settings.discoveryIntervalDays || DEFAULT_DISCOVERY_INTERVAL_DAYS) * 86400 * 1000;
  const nextAutoCheckAt = discovered.lastDiscoveryAt
    ? discovered.lastDiscoveryAt + intervalMs
    : Date.now();

  return {
    ok: true,
    categories: catalog.categories,
    plugins,
    bookmarks: bookmarksList,
    externalBookmarks,
    otherInstalled,
    stats: {
      totalCurated: catalog.plugins.length,
      totalDiscovered: discovered.included.length,
      totalCustom: customRepos.length,
      installedCount,
      enabledCount,
      disabledCount,
      updateCount,
      lockedCount,
      bookmarkedCount,
      managedCount: installed.managed.length,
      nativeExtraCount: installed.nativeExtra.length,
    },
    sync: {
      lastSyncAt: cache.lastSyncAt || null,
      rateLimit: cache.rateLimit || null,
    },
    discovery: {
      lastDiscoveryAt: discovered.lastDiscoveryAt || null,
      lastTrigger: discovered.lastTrigger || null,
      nextAutoCheckAt,
      intervalDays: settings.discoveryIntervalDays || DEFAULT_DISCOVERY_INTERVAL_DAYS,
      autoInclude: Boolean(settings.autoIncludeDiscovered),
      includedCount: discovered.included.length,
      pending: discovered.pending,
      dismissedCount: discovered.dismissed.length,
      lastSummary: discovered.lastSummary || null,
      busy: discoveryInFlight,
    },
    storage: {
      pluginsDir: PLUGINS_DIR,
      dataDir: DATA_DIR,
      workspaceRoot: WORKSPACE_ROOT,
      storageMode: STORAGE_MODE,
      storageLabel: getStorageDisplayLabel(),
      isCustomPluginsRoot: IS_CUSTOM_PLUGINS_ROOT,
    },
    downloadTelemetry: getDownloadTelemetrySummary(),
    health: healthAudit
      ? {
          checkedAt: healthAudit.checkedAt,
          durationMs: healthAudit.durationMs,
          lsConnected: healthAudit.lsConnected,
          registry: healthAudit.registry,
          counts: healthAudit.counts,
          plugins: healthAudit.plugins,
        }
      : null,
    conflicts: scanPluginConflicts(),
    sponsors: getSponsorsState({ showSponsors: settings.showSponsors !== false }),
    settings,
  };
}

// Inspect any GitHub repository live for Antigravity compatibility
export async function probeGitHubRepo(rawInput) {
  const slug = normalizeRepoSlug(rawInput);
  if (!slug) {
    throw new Error('请输入有效的 GitHub 仓库地址或 owner/repo 格式');
  }

  const { json: repo } = await fetchGitHubJson(`/repos/${slug}`);
  const defaultBranch = repo.default_branch || 'main';
  const [treeRes, releaseTag, latestCommit] = await Promise.all([
    fetchGitHubJson(`/repos/${slug}/contents`).catch(() => ({ json: [] })),
    fetchLatestReleaseTagZeroQuota(slug),
    fetchLatestCommitZeroQuota(slug, defaultBranch),
  ]);

  const rootItems = Array.isArray(treeRes.json) ? treeRes.json : [];
  const names = new Set(rootItems.map((i) => String(i.name || '').toLowerCase()));

  let compatibility = 'incompatible';
  let compatibilityLabel = '未检测到反重力插件结构';
  const detectedComponents = [];

  if (names.has('plugin.json')) {
    compatibility = 'native';
    compatibilityLabel = '原生 Antigravity 插件 (plugin.json)';
  } else if (names.has('.antigravity-plugin') || names.has('.gemini-plugin')) {
    compatibility = 'native';
    compatibilityLabel = '原生 Antigravity 插件目录';
  } else if (names.has('gemini-extension.json') || names.has('.claude-plugin')) {
    compatibility = 'auto-adapt';
    compatibilityLabel = '兼容扩展格式（安装时自动转换适配反重力）';
  } else if (names.has('skills') || names.has('.agent') || names.has('.agents') || names.has('skill.md')) {
    compatibility = 'skill-bundle';
    compatibilityLabel = 'Skills 技能库（安装时自动封装为反重力插件）';
  }

  if (names.has('mcp_config.json')) detectedComponents.push('MCP');
  if (names.has('sidecars')) detectedComponents.push('Sidecar');
  if (names.has('skills') || names.has('.agent') || names.has('.agents') || names.has('skill.md')) {
    detectedComponents.push('Skills');
  }
  if (names.has('rules')) detectedComponents.push('Rules');
  if (names.has('hooks.json') || names.has('hooks')) detectedComponents.push('Hooks');
  if (names.has('agents')) detectedComponents.push('Agents');

  const crossHost = detectCrossHostMismatch({
    repo: repo.full_name,
    name: repo.name,
    description: repo.description || '',
    topics: Array.isArray(repo.topics) ? repo.topics : [],
    rootNames: names,
  });

  return {
    repo: repo.full_name,
    name: repo.name,
    owner: repo.owner?.login || slug.split('/')[0],
    stars: Number(repo.stargazers_count || 0),
    forks: Number(repo.forks_count || 0),
    description: repo.description || '',
    defaultBranch,
    pushedAt: repo.pushed_at || null,
    license: repo.license?.spdx_id || null,
    archived: Boolean(repo.archived),
    htmlUrl: repo.html_url || `${GITHUB_WEB_BASE}/${slug}`,
    topics: Array.isArray(repo.topics) ? repo.topics : [],
    latestRelease: releaseTag,
    latestCommitShort: latestCommit?.shortSha || null,
    compatibility,
    compatibilityLabel,
    compatible: compatibility !== 'incompatible',
    components: detectedComponents,
    crossHostWarning: crossHost.mismatch ? crossHost : null,
  };
}

const SEARCH_SYNONYM_GROUPS = [
  { zh: ['壁纸', '主题', '皮肤', '美化', '外观', '背景', '颜值', '毛玻璃'], aliases: ['wallpaper', 'theme', 'skin'], en: ['wallpaper', 'theme', 'skin', 'prism'] },
  { zh: ['加速', '提速', '极速', '性能', '优化', '提效', '延迟'], aliases: ['fast', 'speed', 'perf'], en: ['fast', 'speed', 'performance', 'optimize', 'cache'] },
  { zh: ['省流', '令牌', '上下文', '压缩', '账单', '精简', '省钱'], aliases: ['token', 'tokless', 'context'], en: ['token', 'context', 'compress', 'tokless', 'audit'] },
  { zh: ['汉化', '中文', '翻译', '多语言', '本地化'], aliases: ['i18n', 'zh', 'translate'], en: ['translate', 'i18n', 'chinese', 'localize'] },
  { zh: ['浏览器', '网页', '爬虫', '抓取', '自动化', '无头'], aliases: ['browser', 'crawl', 'scrape', 'web'], en: ['browser', 'playwright', 'puppeteer', 'chrome', 'crawl', 'scrape'] },
  { zh: ['搜索', '联网', '检索', '调研', '学术', '论文'], aliases: ['search', 'research'], en: ['search', 'web', 'exa', 'tavily', 'fetch', 'research'] },
  { zh: ['数据库', '数据表', '表格', '存储', '查询'], aliases: ['db', 'sql', 'database'], en: ['database', 'postgres', 'sqlite', 'mysql', 'supabase', 'sql', 'redis'] },
  { zh: ['记忆', '知识库', '向量', '图谱', '检索增强'], aliases: ['memory', 'rag', 'vector'], en: ['memory', 'rag', 'vector', 'knowledge', 'graph'] },
  { zh: ['笔记', '待办', '日程', '任务', '项目管理', '大纲'], aliases: ['notes', 'todo', 'task'], en: ['notes', 'obsidian', 'notion', 'todo', 'linear', 'jira'] },
  { zh: ['代码审查', '代码', '审查', '重构', '调试', '补全', '语法', '骨架'], aliases: ['review', 'lint', 'refactor', 'debug'], en: ['code', 'review', 'refactor', 'debug', 'lint', 'ast', 'lsp'] },
  { zh: ['测试', '单测', '质检', '压测', '回归'], aliases: ['test', 'qa', 'e2e'], en: ['test', 'testing', 'e2e', 'qa', 'playwright', 'pytest'] },
  { zh: ['前端', '界面', '组件', '设计', '样式', '原型', '布局'], aliases: ['fe', 'ui', 'ux', 'frontend'], en: ['frontend', 'ui', 'react', 'vue', 'tailwind', 'figma', 'design'] },
  { zh: ['后端', '接口', '服务', '微服务', '网关'], aliases: ['be', 'api', 'backend'], en: ['backend', 'api', 'rest', 'graphql', 'fastapi', 'nodejs'] },
  { zh: ['安全', '漏洞', '审计', '密钥', '扫描', '渗透', '隐私'], aliases: ['sec', 'security', 'sast'], en: ['security', 'audit', 'sast', 'secret', 'scan', 'vuln'] },
  { zh: ['运维', '部署', '容器', '云', '服务器', '集群', '流水线'], aliases: ['ops', 'devops', 'k8s', 'cloud'], en: ['devops', 'deploy', 'docker', 'kubernetes', 'cloudflare', 'vercel'] },
  { zh: ['文档', '手册', '说明书', '幻灯片', '演示'], aliases: ['doc', 'docs', 'pdf', 'ppt'], en: ['docs', 'markdown', 'pdf', 'slides', 'openapi', 'wiki'] },
  { zh: ['画图', '图表', '图像', '绘图', '生图', '修图', '视觉', '截图', '流程图', '架构图'], aliases: ['img', 'image', 'chart', 'diagram'], en: ['diagram', 'mermaid', 'image', 'chart', 'vision', 'screenshot', 'canvas'] },
  { zh: ['音频', '语音', '配音', '转文字', '音乐', '播客', '降噪'], aliases: ['audio', 'voice', 'tts', 'stt'], en: ['audio', 'voice', 'tts', 'whisper', 'speech', 'music'] },
  { zh: ['视频', '剪辑', '字幕', '录屏', '动画', '动效', '多媒体'], aliases: ['vid', 'video', 'media'], en: ['video', 'ffmpeg', 'subtitle', 'remotion', 'animation', 'media'] },
  { zh: ['智能体', '多智能体', '代理', '工作流', '编排', '技能', '插件', '扩展', '蜂群'], aliases: ['agent', 'swarm', 'skill', 'plugin', 'mcp'], en: ['agent', 'mcp', 'skill', 'workflow', 'swarm', 'plugin'] },
  { zh: ['终端', '命令行', '脚本', '系统', '远程'], aliases: ['cli', 'shell', 'term', 'ssh'], en: ['terminal', 'cli', 'shell', 'bash', 'ssh'] },
  { zh: ['监控', '日志', '统计', '指标', '额度', '报错', '追踪'], aliases: ['monitor', 'log', 'metrics', 'quota'], en: ['monitor', 'metrics', 'log', 'observability', 'usage', 'sentry'] },
  { zh: ['邮件', '日历', '办公', '协作', '聊天', '通知', '飞书', '钉钉', '微信', '企微'], aliases: ['mail', 'email', 'chat', 'im'], en: ['email', 'gmail', 'calendar', 'slack', 'discord', 'feishu', 'lark'] },
  { zh: ['金融', '股票', '量化', '行情', '支付', '加密', '区块链'], aliases: ['finance', 'stock', 'quant', 'crypto'], en: ['finance', 'stock', 'quant', 'stripe', 'payment', 'crypto', 'web3'] },
  { zh: ['文件', '目录', '同步', '备份', '网盘', '下载', '转换'], aliases: ['fs', 'file', 'sync', 'drive'], en: ['filesystem', 'file', 'sync', 'backup', 'drive', 'convert'] },
  { zh: ['写作', '文案', '文章', '博客', '营销', '推特', '小红书', '公众号', '社媒'], aliases: ['write', 'blog', 'seo', 'social'], en: ['writing', 'content', 'blog', 'seo', 'twitter', 'article'] },
  { zh: ['手机', '移动', '安卓', '苹果', '小程序'], aliases: ['mobile', 'ios', 'android'], en: ['mobile', 'android', 'ios', 'flutter', 'react-native'] },
  { zh: ['游戏', '引擎', '建模', '三维'], aliases: ['game', '3d'], en: ['game', 'unity', 'godot', 'blender', '3d'] },
  { zh: ['机器学习', '模型', '微调', '提示词', '评测', '数据集'], aliases: ['ml', 'llm', 'prompt', 'eval'], en: ['llm', 'prompt', 'eval', 'pytorch', 'huggingface', 'ai'] },
  { zh: ['番茄钟', '番茄', '倒计时', '计时器'], aliases: ['pomodoro', 'timer'], en: ['pomodoro', 'timer', 'countdown', 'focus'] },
  { zh: ['效率', '工具', '助手', '剪贴板'], aliases: ['tool', 'util', 'productivity'], en: ['productivity', 'utility', 'assistant', 'clipboard'] },
  { zh: ['版本', '分支', '提交', '托管', '合并'], aliases: ['git', 'github', 'pr'], en: ['git', 'github', 'pr', 'commit', 'release'] },
  { zh: ['地图', '天气', '新闻', '资讯', '订阅'], aliases: ['map', 'weather', 'news', 'rss'], en: ['map', 'weather', 'news', 'rss', 'feed'] },
];

const VALID_SEARCH_SCOPES = new Set(['smart', 'ecosystem', 'antigravity', 'all']);
const VALID_SEARCH_SORTS = new Set(['relevance', 'stars', 'updated']);

function sanitizeGitHubTerm(raw) {
  const cleaned = String(raw || '')
    .replace(/["'`()[\]{}:;<>|*?\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.includes(' ') ? `"${cleaned}"` : cleaned;
}

function buildOrClause(terms, maxTerms = 2) {
  const uniq = [];
  const seen = new Set();
  for (const t of terms) {
    const s = sanitizeGitHubTerm(t);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniq.push(s);
    if (uniq.length >= maxTerms) break;
  }
  if (uniq.length === 0) return '';
  if (uniq.length === 1) return uniq[0];
  return `(${uniq.join(' OR ')})`;
}

function expandSearchKeyword(rawKeyword) {
  const cleanKw = String(rawKeyword || '').trim().slice(0, 100);
  const directRepoSlug = normalizeRepoSlug(cleanKw);

  const asciiTokens = (cleanKw.match(/[A-Za-z0-9][A-Za-z0-9._-]{0,39}/g) || [])
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 || /^[a-z0-9]$/i.test(t));
  const cjkTokens = cleanKw.match(/[\u4e00-\u9fff]+/g) || [];
  const lowerRaw = cleanKw.toLowerCase();
  const asciiLowerSet = new Set(asciiTokens.map((t) => t.toLowerCase()));

  const expandedEn = [];
  const expandedZh = [];
  const matchedGroups = [];

  for (const group of SEARCH_SYNONYM_GROUPS) {
    const zhHit = group.zh.some((z) => lowerRaw.includes(z));
    const aliasHit = group.aliases.some((a) => asciiLowerSet.has(a));
    if (zhHit || aliasHit) {
      matchedGroups.push(group);
      for (const e of group.en) expandedEn.push(e);
      for (const z of group.zh) expandedZh.push(z);
    }
  }

  // Primary English terms: preserve user's own ASCII tokens first, then matched bilingual expansions
  const primaryEn = [];
  const seenPrimary = new Set();
  const addPrimary = (t) => {
    const clean = String(t || '').trim();
    if (!clean) return;
    const k = clean.toLowerCase();
    if (seenPrimary.has(k)) return;
    seenPrimary.add(k);
    primaryEn.push(clean);
  };
  for (const t of asciiTokens) addPrimary(t);
  for (const e of expandedEn) addPrimary(e);

  // All local matching tokens (raw + CJK + English expansions)
  const localTerms = [];
  const seenLocal = new Set();
  for (const t of [cleanKw, ...asciiTokens, ...cjkTokens, ...expandedEn, ...expandedZh]) {
    const clean = String(t || '').trim().toLowerCase();
    if (!clean || clean.length < 2 && !/[\u4e00-\u9fff]/.test(clean)) continue;
    if (seenLocal.has(clean)) continue;
    seenLocal.add(clean);
    localTerms.push(clean);
  }

  // Distinct multi-concept ASCII query (e.g. "postgres memory" or "browser automation")
  const hasMultipleUserAscii = asciiTokens.length >= 2 && cjkTokens.length === 0;
  // Query terms for narrow ecosystem search (max 2 OR terms to stay well under GitHub's 5-operator cap)
  const narrowTerms = primaryEn.length > 0 ? primaryEn.slice(0, 2) : cjkTokens.length > 0 ? cjkTokens.slice(0, 2) : [cleanKw];
  // Query terms for wider GitHub search (up to 4 OR terms)
  const wideTerms = primaryEn.length > 0 ? primaryEn.slice(0, 4) : cjkTokens.length > 0 ? cjkTokens.slice(0, 3) : [cleanKw];

  return {
    cleanKw,
    directRepoSlug,
    asciiTokens,
    cjkTokens,
    primaryEn,
    expandedTerms: primaryEn.filter((e) => !asciiLowerSet.has(e.toLowerCase())).slice(0, 5),
    localTerms,
    hasMultipleUserAscii,
    narrowTerms,
    wideTerms,
  };
}

function classifyRepoTier(item, catalogByRepo, directRepoSlug) {
  const repoLower = String(item.repo || '').toLowerCase();
  if (directRepoSlug && repoLower === directRepoSlug.toLowerCase()) {
    return { sourceTier: 'direct', matchLabel: '精确命中' };
  }
  if (catalogByRepo.has(repoLower)) {
    return { sourceTier: 'curated', matchLabel: '精选已适配' };
  }
  const haystack = [
    item.repo,
    item.name,
    item.description,
    ...(Array.isArray(item.topics) ? item.topics : []),
  ]
    .join(' ')
    .toLowerCase();
  if (
    /\bantigravity\b|antigravity-plugin|agy-plugin/i.test(haystack) ||
    /^[^/]+\/agy-[a-z0-9]/i.test(item.repo || '')
  ) {
    return { sourceTier: 'antigravity', matchLabel: '反重力原生' };
  }
  if (
    /\bmcp\b|model-context-protocol|agent-skill|agent-skills|claude-plugin|claude-code|gemini-extension|gemini-cli|cursor-rules|codex-skill|\bskills\b/i.test(
      haystack,
    )
  ) {
    return { sourceTier: 'ecosystem', matchLabel: 'AI生态兼容' };
  }
  return { sourceTier: 'github', matchLabel: 'GitHub 全站' };
}

function scoreSearchItem(item, expansion, scope) {
  let score = 0;
  const repoLower = String(item.repo || '').toLowerCase();
  const nameLower = String(item.name || '').toLowerCase();
  const descLower = `${item.description || ''} ${item.summaryZh || ''} ${item.titleZh || ''}`.toLowerCase();
  const topicsLower = (Array.isArray(item.topics) ? item.topics : []).map((t) => String(t).toLowerCase());
  const rawLower = expansion.cleanKw.toLowerCase();

  if (expansion.directRepoSlug && repoLower === expansion.directRepoSlug.toLowerCase()) {
    score += 300;
  }
  if (rawLower && (nameLower === rawLower || repoLower === rawLower)) {
    score += 120;
  } else if (rawLower && (nameLower.includes(rawLower) || descLower.includes(rawLower))) {
    score += 55;
  }

  let termHits = 0;
  for (const term of expansion.primaryEn.slice(0, 6)) {
    const tl = term.toLowerCase();
    if (nameLower.includes(tl)) {
      score += 42;
      termHits += 1;
    } else if (topicsLower.some((tp) => tp.includes(tl))) {
      score += 30;
      termHits += 1;
    } else if (descLower.includes(tl)) {
      score += 18;
      termHits += 1;
    }
    if (termHits >= 4) break;
  }

  for (const cjk of expansion.cjkTokens) {
    if (descLower.includes(cjk) || nameLower.includes(cjk)) {
      score += 38;
    }
  }

  // Ecosystem affinity bonus (stronger in smart/ecosystem/antigravity, lighter in all)
  const ecoScale = scope === 'all' ? 0.35 : 1;
  if (item.sourceTier === 'curated') score += Math.round(40 * ecoScale);
  else if (item.sourceTier === 'antigravity') score += Math.round(38 * ecoScale);
  else if (item.sourceTier === 'ecosystem') score += Math.round(24 * ecoScale);

  // Popularity & freshness
  const stars = Number(item.stars || 0);
  score += Math.min(48, Math.log10(stars + 1) * 12);

  if (item.pushedAt) {
    const ageDays = (Date.now() - Date.parse(item.pushedAt)) / (24 * 3600 * 1000);
    if (Number.isFinite(ageDays)) {
      if (ageDays <= 90) score += 9;
      else if (ageDays <= 365) score += 4;
    }
  }
  if (item.archived) score -= 30;
  return score;
}

function searchLocalCatalogMatches(expansion, allCatalog, cacheRepos) {
  if (!expansion.cleanKw) return [];
  const matches = [];
  const rawLower = expansion.cleanKw.toLowerCase();
  for (const entry of allCatalog) {
    if (!entry?.repo) continue;
    const text = [
      entry.repo,
      entry.name,
      entry.titleZh,
      entry.summaryZh,
      entry.reasonZh,
      entry.category,
      ...(Array.isArray(entry.tags) ? entry.tags : []),
      ...(Array.isArray(entry.highlights) ? entry.highlights : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    let hitCount = 0;
    if (text.includes(rawLower)) hitCount += 3;
    for (const term of expansion.localTerms) {
      if (text.includes(term)) hitCount += 1;
    }
    if (hitCount === 0) continue;

    const cached = cacheRepos[entry.repo.toLowerCase()] || {};
    matches.push({
      repo: entry.repo,
      name: entry.name || entry.repo.split('/')[1],
      titleZh: entry.titleZh || '',
      summaryZh: entry.summaryZh || '',
      owner: entry.repo.split('/')[0] || '',
      stars: Number(cached.stars || entry.starsFallback || 0),
      forks: Number(cached.forks || 0),
      description: entry.summaryZh || cached.description || '',
      defaultBranch: cached.defaultBranch || 'main',
      pushedAt: cached.pushedAt || null,
      license: cached.license || null,
      topics: Array.isArray(entry.tags) ? entry.tags : [],
      archived: Boolean(cached.archived),
      htmlUrl: cached.htmlUrl || `${GITHUB_WEB_BASE}/${entry.repo}`,
      inCatalog: true,
      catalogId: entry.id || null,
      sourceTier: 'curated',
      matchLabel: '精选已适配',
      _localHits: hitCount,
    });
  }
  matches.sort((a, b) => b._localHits - a._localHits || b.stars - a.stars);
  return matches.slice(0, 8);
}

function mapGitHubSearchRepo(r) {
  return {
    repo: r.full_name,
    name: r.name,
    owner: r.owner?.login || '',
    stars: Number(r.stargazers_count || 0),
    forks: Number(r.forks_count || 0),
    description: r.description || '',
    defaultBranch: r.default_branch || 'main',
    pushedAt: r.pushed_at || null,
    license: r.license?.spdx_id || null,
    topics: Array.isArray(r.topics) ? r.topics : [],
    archived: Boolean(r.archived),
    htmlUrl: r.html_url || `${GITHUB_WEB_BASE}/${r.full_name}`,
  };
}

function buildGitHubSearchUrl(query, sort, hasKeyword, perPage = 25) {
  const params = new URLSearchParams({
    q: query,
    per_page: String(perPage),
  });
  if (sort === 'stars' || (!hasKeyword && sort === 'relevance')) {
    params.set('sort', 'stars');
    params.set('order', 'desc');
  } else if (sort === 'updated') {
    params.set('sort', 'updated');
    params.set('order', 'desc');
  }
  // When sort === 'relevance' and hasKeyword, omit `sort` so GitHub uses Best Match ranking!
  return `/search/repositories?${params.toString()}`;
}

export async function searchGitHubAntigravityPlugins(keyword = '', options = {}) {
  const scope = VALID_SEARCH_SCOPES.has(options?.scope) ? options.scope : 'smart';
  const sort = VALID_SEARCH_SORTS.has(options?.sort) ? options.sort : 'relevance';
  const expansion = expandSearchKeyword(keyword);
  const { cleanKw, directRepoSlug } = expansion;

  const cacheKey = `${scope}|${sort}|${cleanKw.toLowerCase()}`;
  const cachedEntry = searchCacheMap.get(cacheKey);
  if (cachedEntry && Date.now() - cachedEntry.ts < SEARCH_CACHE_TTL_MS && !options?.bypassCache) {
    // Refresh local installed flags even when serving cached GitHub items
    const installedNow = scanInstalledPlugins().all;
    const installedByRepo = new Map(
      installedNow.filter((i) => i.repo).map((i) => [i.repo.toLowerCase(), i]),
    );
    const installedByDir = new Map(installedNow.map((i) => [i.dir.toLowerCase(), i]));
    return {
      ...cachedEntry.payload,
      cached: true,
      items: cachedEntry.payload.items.map((item) => {
        const hit =
          installedByRepo.get(item.repo.toLowerCase()) ||
          installedByDir.get(String(item.name || '').toLowerCase());
        return { ...item, installed: Boolean(hit), installedDir: hit?.dir || null };
      }),
    };
  }

  const catalog = loadCatalog();
  const discovered = loadDiscoveryStore();
  const customRepos = loadCustomRepos();
  const allCatalog = [...catalog.plugins, ...discovered.included, ...customRepos];
  const catalogByRepo = new Map(allCatalog.filter((p) => p?.repo).map((p) => [p.repo.toLowerCase(), p]));
  const localCache = loadCache();
  const installedList = scanInstalledPlugins().all;
  const installedByRepo = new Map(
    installedList.filter((i) => i.repo).map((i) => [i.repo.toLowerCase(), i]),
  );
  const installedByDir = new Map(installedList.map((i) => [i.dir.toLowerCase(), i]));

  const mergedByRepo = new Map();
  const usedQueries = [];
  const tiersUsed = [];
  let latestRateLimit = null;
  let totalCount = 0;
  let warning = null;

  const addResultItem = (rawItem, preferredTier = null) => {
    if (!rawItem?.repo) return;
    const key = rawItem.repo.toLowerCase();
    const catMatch = catalogByRepo.get(key);
    const instMatch =
      installedByRepo.get(key) ||
      installedByDir.get(String(rawItem.name || '').toLowerCase());
    const classified = preferredTier
      ? preferredTier
      : classifyRepoTier(rawItem, catalogByRepo, directRepoSlug);

    const existing = mergedByRepo.get(key);
    if (existing) {
      // Merge richer live GitHub stars/description into local catalog hit while preserving Chinese summary & curated badge
      existing.stars = Math.max(Number(existing.stars || 0), Number(rawItem.stars || 0));
      existing.forks = Math.max(Number(existing.forks || 0), Number(rawItem.forks || 0));
      if (!existing.pushedAt && rawItem.pushedAt) existing.pushedAt = rawItem.pushedAt;
      if (!existing.license && rawItem.license) existing.license = rawItem.license;
      if (!existing.description && rawItem.description) existing.description = rawItem.description;
      if (rawItem.topics?.length && existing.topics.length < rawItem.topics.length) {
        existing.topics = rawItem.topics;
      }
      return;
    }

    const crossHost = catMatch
      ? { mismatch: false }
      : detectCrossHostMismatch({
          repo: rawItem.repo,
          name: rawItem.name,
          description: rawItem.description || '',
          topics: Array.isArray(rawItem.topics) ? rawItem.topics : [],
        });

    mergedByRepo.set(key, {
      repo: rawItem.repo,
      name: rawItem.name || rawItem.repo.split('/')[1],
      titleZh: rawItem.titleZh || catMatch?.titleZh || '',
      summaryZh: rawItem.summaryZh || catMatch?.summaryZh || '',
      owner: rawItem.owner || rawItem.repo.split('/')[0] || '',
      stars: Number(rawItem.stars || 0),
      forks: Number(rawItem.forks || 0),
      description: rawItem.description || catMatch?.summaryZh || '',
      defaultBranch: rawItem.defaultBranch || 'main',
      pushedAt: rawItem.pushedAt || null,
      license: rawItem.license || null,
      topics: Array.isArray(rawItem.topics) ? rawItem.topics : [],
      archived: Boolean(rawItem.archived),
      htmlUrl: rawItem.htmlUrl || `${GITHUB_WEB_BASE}/${rawItem.repo}`,
      inCatalog: Boolean(catMatch),
      catalogId: catMatch?.id || null,
      installed: Boolean(instMatch),
      installedDir: instMatch?.dir || null,
      sourceTier: classified.sourceTier,
      matchLabel: classified.matchLabel,
      crossHostWarning: crossHost.mismatch ? crossHost : null,
    });
  };

  // 1. Instant local catalog & discovered match (0 quota, understands Chinese & tags)
  if (cleanKw && scope !== 'all') {
    const localHits = searchLocalCatalogMatches(expansion, allCatalog, localCache.repos || {});
    if (localHits.length > 0) {
      tiersUsed.push('精选市场');
      for (const h of localHits) addResultItem(h, { sourceTier: 'curated', matchLabel: '精选已适配' });
    }
  }

  // 2. Direct owner/repo or GitHub URL lookup
  if (directRepoSlug) {
    try {
      const { json: repoObj, rateLimit } = await fetchGitHubJson(`/repos/${directRepoSlug}`, 10_000);
      latestRateLimit = rateLimit;
      if (repoObj?.full_name) {
        tiersUsed.push('精确仓库');
        usedQueries.push(`repo:${directRepoSlug}`);
        addResultItem(mapGitHubSearchRepo(repoObj), { sourceTier: 'direct', matchLabel: '精确命中' });
        totalCount += 1;
      }
    } catch {
      /* continue with standard search if direct lookup fails */
    }
  }

  // 3. Build Tier 1 and optional Tier 2 GitHub Search queries (strictly <= 4 boolean OR operators each!)
  const runGitHubQuery = async (query, tierName, perPage = 25) => {
    usedQueries.push(query);
    const { json, rateLimit } = await fetchGitHubJson(
      buildGitHubSearchUrl(query, sort, Boolean(cleanKw), perPage),
      REQUEST_TIMEOUT_MS,
    );
    latestRateLimit = rateLimit;
    const rawItems = Array.isArray(json?.items) ? json.items : [];
    totalCount = Math.max(totalCount, Number(json?.total_count || 0));
    if (rawItems.length > 0) {
      tiersUsed.push(tierName);
      for (const r of rawItems) addResultItem(mapGitHubSearchRepo(r));
    }
    return rawItems.length;
  };

  const kwNarrowClause = expansion.hasMultipleUserAscii
    ? expansion.asciiTokens.slice(0, 3).map(sanitizeGitHubTerm).filter(Boolean).join(' ')
    : buildOrClause(expansion.narrowTerms, 2);
  const kwWideClause = expansion.hasMultipleUserAscii
    ? buildOrClause([expansion.asciiTokens.slice(0, 2).join(' '), ...expansion.wideTerms], 3)
    : buildOrClause(expansion.wideTerms, 4);

  try {
    // Note: GitHub REST /search/repositories returns 0 when quoted hyphenated phrases sit inside (... OR ...),
    // so keep all parenthesized OR groups strictly to clean unquoted single tokens!
    if (scope === 'antigravity') {
      const q = cleanKw
        ? `${kwNarrowClause} (antigravity OR agy)`
        : `(topic:antigravity-plugin OR topic:agy-plugin OR antigravity)`;
      await runGitHubQuery(q, '反重力原生', 25);
    } else if (scope === 'ecosystem') {
      const q = cleanKw
        ? `${kwNarrowClause} (antigravity OR mcp OR skill OR plugin)`
        : `(topic:antigravity-plugin OR topic:mcp-server OR topic:agent-skills OR topic:claude-plugin)`;
      await runGitHubQuery(q, 'AI 生态', 25);
    } else if (scope === 'all') {
      const q = cleanKw
        ? `${kwWideClause} in:name,description,topics,readme`
        : `(topic:mcp-server OR topic:agent-skills OR topic:antigravity-plugin OR topic:claude-plugin) stars:>50`;
      await runGitHubQuery(q, 'GitHub 全站', 30);
    } else {
      // Default `smart` scope: Tier 1 AI Ecosystem (Antigravity + MCP + Skill + Plugin) -> Auto-broaden to Tier 2 GitHub if sparse!
      const tier1Query = cleanKw
        ? `${kwNarrowClause} (antigravity OR mcp OR skill)`
        : `(topic:antigravity-plugin OR topic:agy-plugin OR topic:mcp-server OR topic:agent-skills) stars:>10`;
      const tier1Hits = await runGitHubQuery(tier1Query, 'AI 生态', 25);

      // Auto-broaden whenever a generalized keyword returns too few ecosystem hits (< 8)
      if (cleanKw && tier1Hits < 8 && kwWideClause) {
        const tier2Query = `${kwWideClause} in:name,description,topics,readme`;
        await runGitHubQuery(tier2Query, '全站自动扩搜', 20);
      }
    }
  } catch (err) {
    // If we already found local catalog or Tier 1 hits, gracefully degrade instead of wiping results!
    if (mergedByRepo.size > 0) {
      warning = err.message || '部分远程检索受限，已展示当前可用结果';
    } else {
      throw err;
    }
  }

  // 4. Score and sort merged deduplicated results
  const finalItems = [...mergedByRepo.values()].map((item) => ({
    ...item,
    _score: scoreSearchItem(item, expansion, scope),
  }));

  finalItems.sort((a, b) => {
    // Always pin exact owner/repo lookup at #1
    if (a.sourceTier === 'direct' && b.sourceTier !== 'direct') return -1;
    if (b.sourceTier === 'direct' && a.sourceTier !== 'direct') return 1;
    if (sort === 'stars') return b.stars - a.stars || b._score - a._score;
    if (sort === 'updated') {
      const ta = a.pushedAt ? Date.parse(a.pushedAt) : 0;
      const tb = b.pushedAt ? Date.parse(b.pushedAt) : 0;
      return tb - ta || b.stars - a.stars;
    }
    return b._score - a._score || b.stars - a.stars;
  });

  const trimmedItems = finalItems.slice(0, 30).map(({ _score, ...rest }) => rest);
  const payload = {
    totalCount: Math.max(totalCount, trimmedItems.length),
    scope,
    sort,
    query: usedQueries.join('  |  '),
    expandedTerms: expansion.expandedTerms,
    tiersUsed: [...new Set(tiersUsed)],
    cached: false,
    warning,
    rateLimit: latestRateLimit,
    items: trimmedItems,
  };

  if (!warning) {
    if (searchCacheMap.size >= SEARCH_CACHE_MAX_ENTRIES) {
      const oldestKey = searchCacheMap.keys().next().value;
      if (oldestKey) searchCacheMap.delete(oldestKey);
    }
    searchCacheMap.set(cacheKey, { ts: Date.now(), payload });
  }

  return payload;
}

function copyDirRecursiveIfExists(src, dest) {
  if (!existsSync(src)) return false;
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true, force: true });
  return true;
}

// Normalize downloaded repository contents into a strictly valid Antigravity plugin structure
function stageAndAdaptAntigravityPlugin(stageDir, { repoSlug, installDirName, metaHint = {} }) {
  const rootManifestPath = path.join(stageDir, 'plugin.json');
  const altManifests = [
    path.join(stageDir, '.antigravity-plugin', 'plugin.json'),
    path.join(stageDir, '.gemini-plugin', 'plugin.json'),
    path.join(stageDir, '.claude-plugin', 'plugin.json'),
  ];
  const geminiExtPath = path.join(stageDir, 'gemini-extension.json');

  let adaptedMode = 'native';
  let manifest = readJsonSafe(rootManifestPath);

  if (!manifest) {
    for (const alt of altManifests) {
      const candidate = readJsonSafe(alt);
      if (candidate) {
        manifest = candidate;
        adaptedMode = alt.includes('.claude-plugin') ? 'claude-compat' : 'antigravity-dir';
        break;
      }
    }
  }

  if (!manifest && existsSync(geminiExtPath)) {
    const ext = readJsonSafe(geminiExtPath);
    if (ext) {
      manifest = {
        name: sanitizePluginDirName(ext.name) || installDirName,
        displayName: ext.displayName || ext.name || installDirName,
        version: ext.version || '1.0.0',
        description: ext.description || metaHint.description || `Installed from ${repoSlug}`,
        repository: `${GITHUB_WEB_BASE}/${repoSlug}`,
      };
      adaptedMode = 'gemini-ext';
    }
  }

  // Stage nested skills directories (.agent/skills or .agents/skills or root SKILL.md) into root skills/
  const rootSkillsDir = path.join(stageDir, 'skills');
  if (!existsSync(rootSkillsDir)) {
    if (existsSync(path.join(stageDir, '.agent', 'skills'))) {
      copyDirRecursiveIfExists(path.join(stageDir, '.agent', 'skills'), rootSkillsDir);
    } else if (existsSync(path.join(stageDir, '.agents', 'skills'))) {
      copyDirRecursiveIfExists(path.join(stageDir, '.agents', 'skills'), rootSkillsDir);
    } else if (existsSync(path.join(stageDir, 'SKILL.md'))) {
      const singleSkillDir = path.join(rootSkillsDir, installDirName);
      mkdirSync(singleSkillDir, { recursive: true });
      copyFileSync(path.join(stageDir, 'SKILL.md'), path.join(singleSkillDir, 'SKILL.md'));
    }
  }

  // Stage .agents/rules, .agent/rules, or root GEMINI.md / AGENTS.md (from gemini-cli-extensions) if root rules/ missing
  const rootRulesDir = path.join(stageDir, 'rules');
  if (!existsSync(rootRulesDir)) {
    if (existsSync(path.join(stageDir, '.agent', 'rules'))) {
      copyDirRecursiveIfExists(path.join(stageDir, '.agent', 'rules'), rootRulesDir);
    } else if (existsSync(path.join(stageDir, '.agents', 'rules'))) {
      copyDirRecursiveIfExists(path.join(stageDir, '.agents', 'rules'), rootRulesDir);
    } else if (existsSync(path.join(stageDir, 'GEMINI.md'))) {
      mkdirSync(rootRulesDir, { recursive: true });
      copyFileSync(path.join(stageDir, 'GEMINI.md'), path.join(rootRulesDir, 'AGENTS.md'));
    }
  }

  // Stage gemini-extension.json mcpServers -> mcp_config.json if missing
  if (existsSync(geminiExtPath) && !existsSync(path.join(stageDir, 'mcp_config.json'))) {
    const ext = readJsonSafe(geminiExtPath);
    if (ext?.mcpServers && typeof ext.mcpServers === 'object' && Object.keys(ext.mcpServers).length > 0) {
      writeFileSync(
        path.join(stageDir, 'mcp_config.json'),
        JSON.stringify({ mcpServers: ext.mcpServers }, null, 2),
        'utf8',
      );
    }
  }

  // Stage hooks/hooks.json -> root hooks.json (per Antigravity native runtime spec!)
  const rootHooksPath = path.join(stageDir, 'hooks.json');
  const nestedHooksPath = path.join(stageDir, 'hooks', 'hooks.json');
  if (!existsSync(rootHooksPath) && existsSync(nestedHooksPath)) {
    copyFileSync(nestedHooksPath, rootHooksPath);
  }

  // If still no manifest, check if this is a valid Skill / Rule / MCP bundle
  const hasSkills = existsSync(rootSkillsDir);
  const hasMcp = existsSync(path.join(stageDir, 'mcp_config.json'));
  const hasSidecars = existsSync(path.join(stageDir, 'sidecars'));
  const hasRules = existsSync(rootRulesDir);

  if (!manifest) {
    if (!hasSkills && !hasMcp && !hasSidecars && !hasRules) {
      throw new Error(
        `仓库 ${repoSlug} 中未检测到 plugin.json、skills/SKILL.md、mcp_config.json 或 sidecars，不兼容 Antigravity 插件格式，已中止安装。`,
      );
    }
    adaptedMode = 'skill-bundle';
    const pkgJson = readJsonSafe(path.join(stageDir, 'package.json'));
    manifest = {
      name: installDirName,
      displayName: metaHint.displayName || pkgJson?.name || repoSlug.split('/')[1],
      version: metaHint.version || pkgJson?.version || '1.0.0',
      description:
        metaHint.description ||
        pkgJson?.description ||
        `由 Antigravity 插件市场 自动适配安装的 GitHub 插件 (${repoSlug})`,
      repository: `${GITHUB_WEB_BASE}/${repoSlug}`,
      homepage: `${GITHUB_WEB_BASE}/${repoSlug}`,
    };
  }

  // Ensure valid normalized root plugin.json (keeping only Antigravity-accepted top-level fields if generated/copied)
  if (!existsSync(rootManifestPath)) {
    const safeManifest = {
      name: sanitizePluginDirName(manifest.name) || installDirName,
      displayName: manifest.displayName || manifest.name || installDirName,
      version: manifest.version || metaHint.version || '1.0.0',
      description: manifest.description || metaHint.description || `Installed from ${repoSlug}`,
      ...(manifest.logo ? { logo: manifest.logo } : {}),
      ...(manifest.author ? { author: manifest.author } : {}),
      homepage: manifest.homepage || `${GITHUB_WEB_BASE}/${repoSlug}`,
      repository: manifest.repository || `${GITHUB_WEB_BASE}/${repoSlug}`,
      ...(Array.isArray(manifest.suggestedPrompts)
        ? { suggestedPrompts: manifest.suggestedPrompts.slice(0, 3) }
        : {}),
    };
    writeFileSync(rootManifestPath, JSON.stringify(safeManifest, null, 2), 'utf8');
    manifest = safeManifest;
  }

  // Check if mcp_config.json references dist/ files that don't exist in raw source tarball
  let buildWarning = null;
  const mcpCfg = readJsonSafe(path.join(stageDir, 'mcp_config.json'));
  if (mcpCfg?.mcpServers && typeof mcpCfg.mcpServers === 'object') {
    for (const srv of Object.values(mcpCfg.mcpServers)) {
      const args = Array.isArray(srv?.args) ? srv.args : [];
      for (const arg of args) {
        const str = String(arg || '');
        const m = /\$\{PLUGIN_ROOT\}[/\\](.+)/.exec(str);
        if (m) {
          const expectedFile = path.join(stageDir, ...m[1].split(/[/\\]/));
          if (!existsSync(expectedFile)) {
            buildWarning = `检测到该插件的 MCP 入口文件 (${m[1]}) 尚未预编译，若源仓库未提供 Release 产物，可能需要在插件目录执行构建。`;
            break;
          }
        }
      }
      if (buildWarning) break;
    }
  }

  return { manifest, adaptedMode, buildWarning };
}

function preserveUserLocalFiles(existingDir, stageDir) {
  const preserveRelPaths = [path.join('rules', 'AGENTS.local.md')];
  for (const rel of preserveRelPaths) {
    const src = path.join(existingDir, rel);
    const dest = path.join(stageDir, rel);
    if (existsSync(src)) {
      mkdirSync(path.dirname(dest), { recursive: true });
      copyFileSync(src, dest);
    }
  }
}

function isSafeCleanupTarget(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return false;
  if (isSamePath(targetPath, SELF_PLUGIN_ROOT) || isSubPath(targetPath, SELF_PLUGIN_ROOT)) {
    return false;
  }
  return isSubPath(targetPath, PLUGINS_DIR) || isSubPath(targetPath, STAGING_DIR);
}

function recordPendingCleanup(paths = []) {
  const cleanList = paths.filter((p) => isSafeCleanupTarget(p));
  if (cleanList.length === 0) return;
  try {
    ensureDDirs();
    const existing = readJsonSafe(PENDING_CLEANUP_FILE, []);
    const merged = new Set(Array.isArray(existing) ? existing.filter((p) => isSafeCleanupTarget(p)) : []);
    for (const p of cleanList) merged.add(path.resolve(p));
    writeJsonAtomic(PENDING_CLEANUP_FILE, [...merged]);
  } catch {
    /* ignore */
  }
}

export function sweepPendingCleanups({ force = false } = {}) {
  const now = Date.now();
  if (!force && now - lastPendingSweepAt < 60_000) return { removed: 0, remaining: 0 };
  lastPendingSweepAt = now;

  let removed = 0;
  const remaining = [];

  // 1. Sweep any previously locked files/dirs recorded in pending-cleanup.json
  const recorded = readJsonSafe(PENDING_CLEANUP_FILE, []);
  if (Array.isArray(recorded) && recorded.length > 0) {
    for (const p of recorded) {
      if (!isSafeCleanupTarget(p)) continue;
      if (!existsSync(p)) continue;
      try {
        rmSync(p, { recursive: true, force: true });
        if (!existsSync(p)) {
          removed += 1;
        } else {
          remaining.push(p);
        }
      } catch {
        remaining.push(p);
      }
    }
    try {
      if (remaining.length > 0) {
        writeJsonAtomic(PENDING_CLEANUP_FILE, [...new Set(remaining)]);
      } else if (existsSync(PENDING_CLEANUP_FILE)) {
        rmSync(PENDING_CLEANUP_FILE, { force: true });
      }
    } catch {
      /* ignore */
    }
  }

  // 2. Sweep stale temporary staging / backup directories older than 15 minutes (when idle)
  if (inFlightInstalls.size === 0 && existsSync(STAGING_DIR)) {
    try {
      for (const ent of readdirSync(STAGING_DIR, { withFileTypes: true })) {
        if (ent.name === '.gitkeep') continue;
        const full = path.join(STAGING_DIR, ent.name);
        if (!isSafeCleanupTarget(full)) continue;
        try {
          const st = statSync(full);
          if (force || now - st.mtimeMs > 15 * 60 * 1000) {
            rmSync(full, { recursive: true, force: true });
            if (!existsSync(full)) removed += 1;
          }
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }

  return { removed, remaining: remaining.length };
}

// Verify that a staged or installed plugin directory is healthy & parseable before deleting old files
export function verifyPluginDirHealthy(dirPath, { expectDisabled = false } = {}) {
  if (!existsSync(dirPath) || !lstatSync(dirPath).isDirectory()) {
    throw new Error('插件目录校验失败：目标目录不存在');
  }
  const topEntries = readdirSync(dirPath);
  if (topEntries.length === 0) {
    throw new Error('插件目录校验失败：解压后目录为空');
  }

  let validManifest = null;
  for (const segs of MANIFEST_REL_PATHS) {
    const activeP = path.join(dirPath, ...segs);
    const targetP = expectDisabled ? `${activeP}${DISABLED_MANIFEST_SUFFIX}` : activeP;
    if (existsSync(targetP)) {
      const parsed = readJsonSafe(targetP);
      if (!parsed || typeof parsed !== 'object' || !parsed.name) {
        throw new Error(`插件清单校验失败：${path.basename(targetP)} 损坏或缺少 name 字段`);
      }
      validManifest = parsed;
      break;
    }
  }
  if (!validManifest) {
    throw new Error(
      expectDisabled
        ? '插件校验失败：未找到已停用状态的插件清单文件'
        : '插件校验失败：未找到有效的 plugin.json 清单文件',
    );
  }

  const mcpCfgPath = path.join(dirPath, 'mcp_config.json');
  if (existsSync(mcpCfgPath) && !readJsonSafe(mcpCfgPath)) {
    throw new Error('插件校验失败：mcp_config.json JSON 语法无效');
  }

  const sidecarsDir = path.join(dirPath, 'sidecars');
  if (existsSync(sidecarsDir) && lstatSync(sidecarsDir).isDirectory()) {
    for (const ent of readdirSync(sidecarsDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const scPath = path.join(sidecarsDir, ent.name, 'sidecar.json');
      if (existsSync(scPath) && !readJsonSafe(scPath)) {
        throw new Error(`插件校验失败：sidecars/${ent.name}/sidecar.json JSON 语法无效`);
      }
    }
  }

  return validManifest;
}

// True clean-mirror Windows lock-safe directory sync:
// 1. Copies/overwrites all files from srcDir -> destDir (retiring locked files to .agy-obsolete.<ts>)
// 2. Deletes ALL stale old-version files & empty dirs in destDir that do NOT exist in srcDir
// 3. Attempts immediate deletion of any retired locked files and queues stubborn locks into pending-cleanup.json
export function syncDirCleanLockSafe(srcDir, destDir) {
  const retiredLockedPaths = [];
  let copiedFiles = 0;
  let removedOldFiles = 0;

  function copyTree(sDir, dDir) {
    mkdirSync(dDir, { recursive: true });
    const entries = readdirSync(sDir, { withFileTypes: true });
    for (const ent of entries) {
      const s = path.join(sDir, ent.name);
      const d = path.join(dDir, ent.name);
      if (ent.isDirectory()) {
        if (existsSync(d) && !lstatSync(d).isDirectory()) {
          rmSync(d, { force: true });
        }
        copyTree(s, d);
      } else if (ent.isFile()) {
        if (existsSync(d) && lstatSync(d).isDirectory()) {
          rmSync(d, { recursive: true, force: true });
        }
        try {
          copyFileSync(s, d);
          copiedFiles += 1;
        } catch (err) {
          if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES') && existsSync(d)) {
            const retired = `${d}.agy-obsolete.${Date.now()}`;
            renameSync(d, retired);
            retiredLockedPaths.push(retired);
            copyFileSync(s, d);
            copiedFiles += 1;
          } else {
            throw err;
          }
        }
      }
    }
  }

  function pruneStale(sDir, dDir) {
    if (!existsSync(dDir)) return;
    const srcEntries = existsSync(sDir) ? new Map(readdirSync(sDir, { withFileTypes: true }).map((e) => [e.name, e])) : new Map();
    const destEntries = readdirSync(dDir, { withFileTypes: true });
    for (const ent of destEntries) {
      const dPath = path.join(dDir, ent.name);
      const sEnt = srcEntries.get(ent.name);
      const isObsoleteMarker = /\.old\.\d+$|\.agy-obsolete\.\d+$/i.test(ent.name);
      if (!sEnt || isObsoleteMarker) {
        try {
          rmSync(dPath, { recursive: true, force: true });
          removedOldFiles += 1;
        } catch (err) {
          if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
            if (!isObsoleteMarker) {
              const retired = `${dPath}.agy-obsolete.${Date.now()}`;
              try {
                renameSync(dPath, retired);
                retiredLockedPaths.push(retired);
                removedOldFiles += 1;
              } catch {
                retiredLockedPaths.push(dPath);
              }
            } else {
              retiredLockedPaths.push(dPath);
            }
          }
        }
      } else if (ent.isDirectory() && sEnt.isDirectory()) {
        pruneStale(path.join(sDir, ent.name), dPath);
      }
    }
  }

  copyTree(srcDir, destDir);
  pruneStale(srcDir, destDir);

  // Immediately try removing any retired locked files; persist still-locked ones for automatic sweep
  const stillLocked = [];
  for (const p of retiredLockedPaths) {
    if (!existsSync(p)) continue;
    try {
      rmSync(p, { recursive: true, force: true });
    } catch {
      if (existsSync(p)) stillLocked.push(p);
    }
  }
  if (stillLocked.length > 0) {
    recordPendingCleanup(stillLocked);
  }

  return { copiedFiles, removedOldFiles, pendingLockedCount: stillLocked.length };
}

function buildRoutesForArtifact({ directUrl, mirrorTargetUrl, settings }) {
  const routes = [];
  const seenUrls = new Set();
  const pushRoute = (route) => {
    if (!route.url || seenUrls.has(route.url)) return;
    seenUrls.add(route.url);
    routes.push(route);
  };

  // 1. User-configured custom mirror prefix always gets top priority when set
  if (settings.mirrorPrefix) {
    const wrapped = applyMirrorPrefix(mirrorTargetUrl || directUrl, settings.mirrorPrefix);
    pushRoute({
      routeId: 'custom-mirror',
      routeLabel: '自定义加速节点',
      url: wrapped,
      connectTimeoutMs: 12_000,
      basePriority: -1,
    });
  }

  // 2. Dual-region scored pool: launch Official GitHub Direct AND top edge mirror simultaneously at T=0ms
  // Overseas users win directly on GitHub (~120ms); China mainland users seamlessly win via edge mirror;
  // setting autoMirror=false ensures 100% pure official GitHub traffic only.
  const scoredPool = [];
  if (directUrl) {
    scoredPool.push({
      routeId: 'direct-codeload',
      routeLabel: 'GitHub 直连',
      url: directUrl,
      connectTimeoutMs: DOWNLOAD_CONNECT_TIMEOUT_MS + 1500,
      basePriority: 0,
    });
  }

  if (settings.autoMirror !== false && mirrorTargetUrl) {
    BUILTIN_MIRRORS.forEach((m, idx) => {
      scoredPool.push({
        routeId: m.id,
        routeLabel: m.label,
        url: applyMirrorPrefix(mirrorTargetUrl, m.prefix),
        connectTimeoutMs: DOWNLOAD_CONNECT_TIMEOUT_MS,
        basePriority: idx + 1,
      });
    });
  }

  if (mirrorTargetUrl && mirrorTargetUrl !== directUrl) {
    scoredPool.push({
      routeId: 'direct-github',
      routeLabel: 'GitHub Archive 直连',
      url: mirrorTargetUrl,
      connectTimeoutMs: DOWNLOAD_CONNECT_TIMEOUT_MS + 1500,
      basePriority: 9,
    });
  }

  scoredPool.sort(
    (a, b) => getRouteSortScore(a.routeId, a.basePriority) - getRouteSortScore(b.routeId, b.basePriority),
  );
  for (const r of scoredPool) pushRoute(r);

  return routes;
}

function raceDownloadRoutes(
  routes,
  {
    extraAllowedHosts = null,
    staggerMs = RACE_STAGGER_MS,
    maxConcurrent = MAX_CONCURRENT_ROUTES,
    initialLaunch = INITIAL_CONCURRENT_LAUNCH,
    onProgress = null,
  } = {},
) {
  if (!Array.isArray(routes) || routes.length === 0) {
    return Promise.reject(new Error('无可用下载地址'));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let nextIdx = 0;
    let activeCount = 0;
    let leadingBytes = 0;
    const errors = [];
    const activeControllers = new Set();
    let staggerTimer = null;

    const cleanupAll = () => {
      if (staggerTimer) {
        clearTimeout(staggerTimer);
        staggerTimer = null;
      }
      for (const ac of activeControllers) {
        try {
          ac.abort();
        } catch {
          /* ignore */
        }
      }
      activeControllers.clear();
    };

    const scheduleNextStagger = () => {
      if (settled || staggerTimer || nextIdx >= routes.length || activeCount >= maxConcurrent) return;
      staggerTimer = setTimeout(() => {
        staggerTimer = null;
        launchOne();
      }, staggerMs);
    };

    const launchOne = () => {
      if (settled || nextIdx >= routes.length || activeCount >= maxConcurrent) return;
      const route = routes[nextIdx];
      nextIdx += 1;
      activeCount += 1;

      const ac = new AbortController();
      activeControllers.add(ac);
      const t0 = Date.now();

      if (activeCount >= initialLaunch) {
        scheduleNextStagger();
      }

      downloadBufferSafe(route.url, {
        extraAllowedHosts,
        signal: ac.signal,
        expectGzip: true,
        connectTimeoutMs: route.connectTimeoutMs || DOWNLOAD_CONNECT_TIMEOUT_MS,
        stallTimeoutMs: DOWNLOAD_STALL_TIMEOUT_MS,
        totalTimeoutMs: DOWNLOAD_TIMEOUT_MS,
        withStats: true,
        onProgress:
          typeof onProgress === 'function'
            ? (p) => {
                if (settled) return;
                if (p.bytes >= leadingBytes) {
                  leadingBytes = p.bytes;
                  onProgress({
                    routeId: route.routeId,
                    routeLabel: route.routeLabel,
                    ...p,
                  });
                }
              }
            : null,
      })
        .then((dl) => {
          activeControllers.delete(ac);
          if (settled) return;
          settled = true;
          const buffer = dl.buffer;
          const downloadMs = Math.max(1, dl.elapsedMs || Date.now() - t0);
          const ttfbMs = dl.ttfbMs || Math.min(downloadMs, 800);
          const kbps = Math.round((buffer.length / 1024) / (downloadMs / 1000));
          recordRouteSuccess(route.routeId, downloadMs, { bytes: buffer.length, ttfbMs });
          cleanupAll();
          resolve({
            buffer,
            url: route.url,
            routeId: route.routeId,
            routeLabel: route.routeLabel,
            downloadMs,
            ttfbMs,
            bytes: buffer.length,
            kbps,
          });
        })
        .catch((err) => {
          activeControllers.delete(ac);
          activeCount -= 1;
          if (settled) return;

          if (err?.httpStatus !== 404) {
            recordRouteFailure(route.routeId);
          }
          errors.push({
            route: route.routeLabel,
            message: err?.message || String(err),
            status: err?.httpStatus || 0,
          });

          // Immediately promote next waiting route without waiting for stagger timer
          if (staggerTimer) {
            clearTimeout(staggerTimer);
            staggerTimer = null;
          }
          if (nextIdx < routes.length && activeCount < maxConcurrent) {
            launchOne();
            return;
          }
          if (activeCount === 0 && nextIdx >= routes.length) {
            settled = true;
            cleanupAll();
            const summary = errors
              .slice(0, 3)
              .map((e) => `${e.route}: ${e.message}`)
              .join('；');
            const aggErr = new Error(summary || '所有下载节点均失败');
            aggErr.all404 = errors.length > 0 && errors.every((e) => e.status === 404);
            reject(aggErr);
          }
        });
    };

    // Launch top N (default 2) fastest routes simultaneously at T=0ms so we never waste 1.5s waiting on a single slow node
    const burst = Math.min(Math.max(1, initialLaunch), maxConcurrent, routes.length);
    for (let i = 0; i < burst; i += 1) {
      launchOne();
    }
    scheduleNextStagger();
  });
}

// Live in-memory speed benchmark across built-in edge mirrors + GitHub direct (ZERO files written to disk!)
export async function benchmarkDownloadRoutes() {
  const settings = loadSettings();
  const extraAllowedHosts = getExtraAllowedMirrorHosts(settings);
  const cache = loadCache();
  const probeRepo = 'INK-Q/agy-fast';
  const probeTag = cache.repos[probeRepo.toLowerCase()]?.latestRelease || 'v0.3.5';
  const encodedTag = encodeURIComponent(probeTag);
  const directUrl = `${CODELOAD_BASE}/${probeRepo}/tar.gz/refs/tags/${encodedTag}`;
  const mirrorTargetUrl = `${GITHUB_WEB_BASE}/${probeRepo}/archive/refs/tags/${encodedTag}.tar.gz`;

  const targets = [];
  if (settings.mirrorPrefix) {
    targets.push({
      routeId: 'custom-mirror',
      routeLabel: '自定义加速节点',
      url: applyMirrorPrefix(mirrorTargetUrl, settings.mirrorPrefix),
    });
  }
  for (const m of BUILTIN_MIRRORS) {
    targets.push({
      routeId: m.id,
      routeLabel: m.label,
      url: applyMirrorPrefix(mirrorTargetUrl, m.prefix),
    });
  }
  targets.push({
    routeId: 'direct-codeload',
    routeLabel: 'GitHub 直连',
    url: directUrl,
  });

  const nodes = await Promise.all(
    targets.map(async (t) => {
      const t0 = Date.now();
      try {
        const dl = await downloadBufferSafe(t.url, {
          extraAllowedHosts,
          expectGzip: true,
          connectTimeoutMs: 5500,
          stallTimeoutMs: 6000,
          totalTimeoutMs: 9000,
          withStats: true,
        });
        const totalMs = Math.max(1, dl.elapsedMs || Date.now() - t0);
        const ttfbMs = dl.ttfbMs || totalMs;
        const bytes = dl.buffer.length;
        const kbps = Math.round((bytes / 1024) / (totalMs / 1000));
        recordRouteSuccess(t.routeId, totalMs, { bytes, ttfbMs });
        return {
          routeId: t.routeId,
          label: t.routeLabel,
          ok: true,
          ttfbMs,
          totalMs,
          bytes,
          kbps,
        };
      } catch (err) {
        recordRouteFailure(t.routeId);
        return {
          routeId: t.routeId,
          label: t.routeLabel,
          ok: false,
          ttfbMs: null,
          totalMs: Date.now() - t0,
          bytes: 0,
          kbps: 0,
          error: err?.message || '连接超时',
        };
      }
    }),
  );

  nodes.sort((a, b) => {
    if (a.ok !== b.ok) return a.ok ? -1 : 1;
    if (!a.ok) return a.totalMs - b.totalMs;
    return b.kbps - a.kbps || a.ttfbMs - b.ttfbMs;
  });

  return {
    ok: true,
    testedAt: new Date().toISOString(),
    fastest: nodes.find((n) => n.ok) || null,
    nodes,
    state: getMarketplaceState(),
  };
}

export async function resolveDownloadCandidates(repoSlug, defaultBranch, preferReleaseAsset, cachedRepo = {}) {
  const settings = loadSettings();
  const extraAllowedHosts = getExtraAllowedMirrorHosts(settings);
  const fullCache = loadCache();
  const apiRateLimited =
    fullCache?.rateLimit &&
    fullCache.rateLimit.remaining === 0 &&
    fullCache.rateLimit.resetAt &&
    Date.now() < fullCache.rateLimit.resetAt;

  const candidates = [];
  let releaseTag = null;

  if (preferReleaseAsset && !apiRateLimited) {
    try {
      const { json: rel } = await fetchGitHubJson(`/repos/${repoSlug}/releases/latest`, 2500);
      releaseTag = rel?.tag_name || null;
      const assets = Array.isArray(rel?.assets) ? rel.assets : [];
      const tarAsset = assets.find(
        (a) =>
          typeof a?.name === 'string' &&
          (a.name.endsWith('.tar.gz') || a.name.endsWith('.tgz')) &&
          !a.name.includes('darwin') &&
          !a.name.includes('linux') &&
          a.browser_download_url,
      );
      if (tarAsset) {
        candidates.push({
          sourceType: 'release-asset',
          routes: buildRoutesForArtifact({
            directUrl: tarAsset.browser_download_url,
            mirrorTargetUrl: tarAsset.browser_download_url,
            settings,
          }),
        });
      }
    } catch {
      // Fall through cleanly to archive/codeload candidates
    }
  }

  // Reuse cached release tag within 30m to skip blocking pre-download HEAD probe; otherwise cap probe at 1.8s
  const cacheCheckedAt = cachedRepo?.checkedAt ? Date.parse(cachedRepo.checkedAt) : 0;
  const cacheFresh = Number.isFinite(cacheCheckedAt) && Date.now() - cacheCheckedAt < CACHE_TTL_MS;
  if (!releaseTag) {
    releaseTag =
      cacheFresh && cachedRepo.latestRelease
        ? cachedRepo.latestRelease
        : (await fetchLatestReleaseTagZeroQuota(repoSlug, 1800)) || cachedRepo.latestRelease || null;
  }

  if (releaseTag) {
    const encodedTag = encodeURIComponent(releaseTag);
    candidates.push({
      sourceType: 'release-source',
      routes: buildRoutesForArtifact({
        directUrl: `${CODELOAD_BASE}/${repoSlug}/tar.gz/refs/tags/${encodedTag}`,
        mirrorTargetUrl: `${GITHUB_WEB_BASE}/${repoSlug}/archive/refs/tags/${encodedTag}.tar.gz`,
        settings,
      }),
    });
  }

  // HEAD always resolves the true default branch (main / master / develop) with zero 404s!
  candidates.push({
    sourceType: 'branch-head',
    routes: buildRoutesForArtifact({
      directUrl: `${CODELOAD_BASE}/${repoSlug}/tar.gz/HEAD`,
      mirrorTargetUrl: `${GITHUB_WEB_BASE}/${repoSlug}/archive/HEAD.tar.gz`,
      settings,
    }),
  });

  if (defaultBranch && defaultBranch !== 'HEAD') {
    const encodedBranch = encodeURIComponent(defaultBranch);
    candidates.push({
      sourceType: 'branch-source',
      routes: buildRoutesForArtifact({
        directUrl: `${CODELOAD_BASE}/${repoSlug}/tar.gz/refs/heads/${encodedBranch}`,
        mirrorTargetUrl: `${GITHUB_WEB_BASE}/${repoSlug}/archive/refs/heads/${encodedBranch}.tar.gz`,
        settings,
      }),
    });
  }

  return { candidates, extraAllowedHosts, releaseTag };
}

export async function downloadTarballWithFallback(candidates, extraAllowedHosts, { onProgress = null } = {}) {
  let lastErr = null;
  for (const cand of candidates) {
    if (!cand?.routes?.length) continue;
    try {
      const winner = await raceDownloadRoutes(cand.routes, {
        extraAllowedHosts,
        staggerMs: RACE_STAGGER_MS,
        maxConcurrent: MAX_CONCURRENT_ROUTES,
        onProgress,
      });
      return {
        buffer: winner.buffer,
        sourceType: cand.sourceType,
        url: winner.url,
        routeId: winner.routeId,
        routeLabel: winner.routeLabel,
        downloadMs: winner.downloadMs,
        ttfbMs: winner.ttfbMs || null,
        downloadBytes: winner.bytes,
        downloadKbps: winner.kbps || 0,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  const hint = '（所有直连与内置加速节点均失败，可在右上角 ⚙ 设置中确认智能多节点加速已开启或填写自定义加速前缀后重试）';
  throw new Error(`${lastErr?.message || '下载失败'} ${hint}`);
}

export function validateSafeGitRef(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 120) return null;
  if (s.includes('..') || s.includes('\\') || /\s/.test(s)) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/+:-]{0,119}$/.test(s)) return null;
  return s;
}

export function validateAllowedGitHubDownloadUrl(rawUrl, repoSlug) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_DOWNLOAD_HOSTS.has(host)) return null;
    if ((host === 'github.com' || host === 'codeload.github.com') && repoSlug) {
      const prefix = `/${repoSlug.toLowerCase()}/`;
      if (!parsed.pathname.toLowerCase().startsWith(prefix)) return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function getExtraAllowedMirrorHosts(settings) {
  const extraAllowedHosts = new Set();
  if (settings.autoMirror !== false) {
    for (const h of BUILTIN_MIRROR_HOSTS) extraAllowedHosts.add(h);
  }
  if (settings.mirrorPrefix) {
    try {
      extraAllowedHosts.add(new URL(settings.mirrorPrefix).hostname.toLowerCase());
    } catch {
      /* ignore invalid mirrorPrefix */
    }
  }
  return extraAllowedHosts;
}

export function resolveSpecificRefDownloadCandidates(
  repoSlug,
  { targetRef, targetRefType = 'release', targetDownloadUrl = null } = {},
) {
  const cleanRef = validateSafeGitRef(targetRef);
  if (!cleanRef) {
    throw new Error('无效的历史版本标识（ref/tag/commit）');
  }
  const settings = loadSettings();
  const extraAllowedHosts = getExtraAllowedMirrorHosts(settings);
  const candidates = [];

  const safeCustomUrl = validateAllowedGitHubDownloadUrl(targetDownloadUrl, repoSlug);
  const isReleaseAsset =
    safeCustomUrl &&
    /\/releases\/download\//i.test(safeCustomUrl) &&
    /\.(tar\.gz|tgz)(\?|$)/i.test(safeCustomUrl);
  if (isReleaseAsset) {
    candidates.push({
      sourceType: 'historical-release-asset',
      routes: buildRoutesForArtifact({
        directUrl: safeCustomUrl,
        mirrorTargetUrl: safeCustomUrl,
        settings,
      }),
    });
  }

  const encodedRef = encodeURIComponent(cleanRef);
  const isCommitRef = targetRefType === 'commit' || /^[0-9a-f]{7,40}$/i.test(cleanRef);
  if (isCommitRef) {
    candidates.push({
      sourceType: 'historical-commit',
      routes: buildRoutesForArtifact({
        directUrl: `${CODELOAD_BASE}/${repoSlug}/tar.gz/${encodedRef}`,
        mirrorTargetUrl: `${GITHUB_WEB_BASE}/${repoSlug}/archive/${encodedRef}.tar.gz`,
        settings,
      }),
    });
  } else {
    candidates.push({
      sourceType: 'historical-tag',
      routes: buildRoutesForArtifact({
        directUrl: `${CODELOAD_BASE}/${repoSlug}/tar.gz/refs/tags/${encodedRef}`,
        mirrorTargetUrl: `${GITHUB_WEB_BASE}/${repoSlug}/archive/refs/tags/${encodedRef}.tar.gz`,
        settings,
      }),
    });
    // Secondary fallback in case ref is a branch or raw ref
    candidates.push({
      sourceType: 'historical-ref',
      routes: buildRoutesForArtifact({
        directUrl: `${CODELOAD_BASE}/${repoSlug}/tar.gz/${encodedRef}`,
        mirrorTargetUrl: `${GITHUB_WEB_BASE}/${repoSlug}/archive/${encodedRef}.tar.gz`,
        settings,
      }),
    });
  }

  return {
    candidates,
    extraAllowedHosts,
    releaseTag: isCommitRef ? null : cleanRef,
    commitSha: isCommitRef ? cleanRef : null,
  };
}

function decodeXmlBasic(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function cleanExcerpt(text, maxLen = 260) {
  const plain = String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, maxLen - 1)}…`;
}

function parseAtomVersionEntries(xml, repoSlug, refType) {
  const out = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = entryRegex.exec(String(xml || ''))) !== null) {
    const block = m[1];
    const title = decodeXmlBasic((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(block) || [])[1] || '').trim();
    const updated = ((/<updated[^>]*>([\s\S]*?)<\/updated>/i.exec(block) || [])[1] || '').trim() || null;
    const linkHref = decodeXmlBasic((/<link[^>]*href="([^"]+)"/i.exec(block) || [])[1] || '').trim();
    const contentRaw = decodeXmlBasic((/<content[^>]*>([\s\S]*?)<\/content>/i.exec(block) || [])[1] || '');

    let ref = null;
    if (refType === 'commit') {
      const shaMatch = /\/commit\/([0-9a-f]{7,40})/i.exec(linkHref);
      ref = shaMatch ? shaMatch[1] : null;
    } else {
      const tagMatch = /\/(?:releases\/tag|tree)\/([^/?#]+)/i.exec(linkHref);
      if (tagMatch) {
        try {
          ref = decodeURIComponent(tagMatch[1]);
        } catch {
          ref = tagMatch[1];
        }
      }
    }
    const cleanRef = validateSafeGitRef(ref);
    if (!cleanRef) continue;
    const encoded = encodeURIComponent(cleanRef);
    const downloadUrl =
      refType === 'commit'
        ? `${CODELOAD_BASE}/${repoSlug}/tar.gz/${encoded}`
        : `${CODELOAD_BASE}/${repoSlug}/tar.gz/refs/tags/${encoded}`;
    const archiveUrl =
      refType === 'commit'
        ? `${GITHUB_WEB_BASE}/${repoSlug}/archive/${encoded}.tar.gz`
        : `${GITHUB_WEB_BASE}/${repoSlug}/archive/refs/tags/${encoded}.tar.gz`;

    out.push({
      ref: cleanRef,
      refType,
      versionLabel: refType === 'commit' ? cleanRef.slice(0, 7) : cleanRef,
      title: title || cleanRef,
      publishedAt: updated,
      prerelease: /alpha|beta|rc|preview|canary/i.test(cleanRef),
      notesExcerpt: cleanExcerpt(contentRaw || (refType === 'commit' ? title : ''), 240),
      htmlUrl: linkHref || `${GITHUB_WEB_BASE}/${repoSlug}`,
      downloadUrl,
      archiveUrl,
      assetUrl: null,
    });
  }
  return out;
}

// On-demand version history lookup (metadata & download URLs ONLY — ZERO archive pre-downloading!)
export async function fetchPluginVersionHistory({ id, repo, force = false, limit = 20 } = {}) {
  const catalog = loadCatalog();
  const customRepos = loadCustomRepos();
  const discovered = loadDiscoveryStore();
  const allCatalog = [...catalog.plugins, ...discovered.included, ...customRepos];

  let catalogEntry =
    allCatalog.find((p) => p.id === id) ||
    (repo
      ? allCatalog.find(
          (p) => p.repo.toLowerCase() === String(normalizeRepoSlug(repo) || '').toLowerCase(),
        )
      : null);

  const installed = scanInstalledPlugins();
  const matchedInst = catalogEntry
    ? matchInstalledRecord(catalogEntry, installed.all)
    : installed.all.find(
        (item) =>
          (id && item.dir.toLowerCase() === String(id).toLowerCase()) ||
          (repo && item.repo && item.repo.toLowerCase() === String(normalizeRepoSlug(repo) || '').toLowerCase()),
      ) || null;

  const repoSlug = normalizeRepoSlug(catalogEntry?.repo || repo || matchedInst?.repo);
  if (!repoSlug) {
    throw new Error('该插件缺少 GitHub 仓库地址，无法查询历史版本');
  }

  const maxItems = Math.max(5, Math.min(30, Number(limit) || 20));
  const cacheKey = repoSlug.toLowerCase();
  const cache = loadCache();
  const cachedRepo = cache.repos[cacheKey] || {};
  const defaultBranch = cachedRepo.defaultBranch || 'main';
  const preferReleaseAsset = Boolean(catalogEntry?.preferReleaseAsset);

  let rawVersions = null;
  let source = 'github-api';
  let warning = null;

  const memHit = !force ? versionHistoryCacheMap.get(cacheKey) : null;
  if (memHit && Date.now() - memHit.ts < VERSION_HISTORY_CACHE_TTL_MS) {
    rawVersions = memHit.versions;
    source = `${memHit.source} (cached)`;
    warning = memHit.warning || null;
  } else {
    const items = [];
    const seenRefs = new Set();
    const pushUnique = (entry) => {
      if (!entry?.ref) return;
      const k = entry.ref.toLowerCase();
      if (seenRefs.has(k)) return;
      seenRefs.add(k);
      items.push(entry);
    };

    let apiFailed = false;
    try {
      const [relRes, tagRes] = await Promise.all([
        fetchGitHubJson(`/repos/${repoSlug}/releases?per_page=${maxItems}`, 8000).catch((e) => ({ error: e })),
        fetchGitHubJson(`/repos/${repoSlug}/tags?per_page=${maxItems}`, 8000).catch((e) => ({ error: e })),
      ]);

      if (relRes.error && tagRes.error) {
        apiFailed = true;
        warning = relRes.error?.message || tagRes.error?.message || null;
      }

      if (Array.isArray(relRes.json)) {
        for (const r of relRes.json) {
          if (r?.draft) continue;
          const cleanRef = validateSafeGitRef(r?.tag_name);
          if (!cleanRef) continue;
          const encoded = encodeURIComponent(cleanRef);
          const assets = Array.isArray(r?.assets) ? r.assets : [];
          const tarAsset = preferReleaseAsset
            ? assets.find(
                (a) =>
                  typeof a?.name === 'string' &&
                  (a.name.endsWith('.tar.gz') || a.name.endsWith('.tgz')) &&
                  !a.name.includes('darwin') &&
                  !a.name.includes('linux') &&
                  a.browser_download_url,
              )
            : null;
          const codeloadUrl = `${CODELOAD_BASE}/${repoSlug}/tar.gz/refs/tags/${encoded}`;
          const archiveUrl = `${GITHUB_WEB_BASE}/${repoSlug}/archive/refs/tags/${encoded}.tar.gz`;
          pushUnique({
            ref: cleanRef,
            refType: 'release',
            versionLabel: cleanRef,
            title: String(r.name || cleanRef).trim(),
            publishedAt: r.published_at || r.created_at || null,
            prerelease: Boolean(r.prerelease),
            notesExcerpt: cleanExcerpt(r.body || '', 260),
            htmlUrl: r.html_url || `${GITHUB_WEB_BASE}/${repoSlug}/releases/tag/${encoded}`,
            downloadUrl: tarAsset?.browser_download_url || codeloadUrl,
            archiveUrl,
            assetUrl: tarAsset?.browser_download_url || null,
          });
        }
      }

      if (Array.isArray(tagRes.json)) {
        for (const t of tagRes.json) {
          const cleanRef = validateSafeGitRef(t?.name);
          if (!cleanRef) continue;
          const encoded = encodeURIComponent(cleanRef);
          pushUnique({
            ref: cleanRef,
            refType: 'tag',
            versionLabel: cleanRef,
            title: `Tag ${cleanRef}`,
            publishedAt: null,
            prerelease: /alpha|beta|rc|preview|canary/i.test(cleanRef),
            notesExcerpt: t?.commit?.sha ? `Git Tag · Commit ${String(t.commit.sha).slice(0, 7)}` : 'Git Tag 快照',
            htmlUrl: `${GITHUB_WEB_BASE}/${repoSlug}/releases/tag/${encoded}`,
            downloadUrl: `${CODELOAD_BASE}/${repoSlug}/tar.gz/refs/tags/${encoded}`,
            archiveUrl: `${GITHUB_WEB_BASE}/${repoSlug}/archive/refs/tags/${encoded}.tar.gz`,
            assetUrl: null,
          });
        }
      }

      // If repository has neither Releases nor Tags, list recent commits for on-demand rollback
      if (items.length === 0 && !apiFailed) {
        const commitRes = await fetchGitHubJson(
          `/repos/${repoSlug}/commits?per_page=${Math.min(15, maxItems)}`,
          8000,
        ).catch(() => ({ json: [] }));
        if (Array.isArray(commitRes.json)) {
          for (const c of commitRes.json) {
            const sha = validateSafeGitRef(c?.sha);
            if (!sha) continue;
            const firstLine = String(c?.commit?.message || '').split('\n')[0].trim();
            pushUnique({
              ref: sha,
              refType: 'commit',
              versionLabel: sha.slice(0, 7),
              title: firstLine || `Commit ${sha.slice(0, 7)}`,
              publishedAt: c?.commit?.committer?.date || c?.commit?.author?.date || null,
              prerelease: false,
              notesExcerpt: cleanExcerpt(c?.commit?.message || '', 240),
              htmlUrl: c?.html_url || `${GITHUB_WEB_BASE}/${repoSlug}/commit/${sha}`,
              downloadUrl: `${CODELOAD_BASE}/${repoSlug}/tar.gz/${sha}`,
              archiveUrl: `${GITHUB_WEB_BASE}/${repoSlug}/archive/${sha}.tar.gz`,
              assetUrl: null,
            });
          }
        }
      }
    } catch (err) {
      apiFailed = true;
      warning = err?.message || 'GitHub API 访问受限';
    }

    // Zero-quota Atom feed fallback when GitHub API is rate-limited or returned empty
    if (items.length === 0) {
      source = 'github-atom';
      const atomAttempts = [
        { url: `${GITHUB_WEB_BASE}/${repoSlug}/releases.atom`, type: 'release' },
        { url: `${GITHUB_WEB_BASE}/${repoSlug}/tags.atom`, type: 'tag' },
        { url: `${GITHUB_WEB_BASE}/${repoSlug}/commits/${encodeURIComponent(defaultBranch)}.atom`, type: 'commit' },
      ];
      for (const att of atomAttempts) {
        try {
          const res = await fetchWithTimeout(att.url, { headers: buildHeaders({ Accept: 'application/atom+xml' }, false) }, 6500);
          if (!res.ok) continue;
          const xml = await res.text();
          const parsed = parseAtomVersionEntries(xml, repoSlug, att.type);
          for (const entry of parsed) pushUnique(entry);
          if (items.length > 0 && att.type !== 'release') break;
          if (items.length >= 3) break;
        } catch {
          /* try next feed */
        }
      }
      if (items.length > 0 && apiFailed) {
        warning = 'GitHub API 额度受限，已自动切换至零配额 Atom 源获取版本列表';
      }
    }

    rawVersions = items.slice(0, maxItems);
    if (versionHistoryCacheMap.size >= VERSION_HISTORY_CACHE_MAX_ENTRIES) {
      const oldestKey = versionHistoryCacheMap.keys().next().value;
      if (oldestKey) versionHistoryCacheMap.delete(oldestKey);
    }
    versionHistoryCacheMap.set(cacheKey, {
      ts: Date.now(),
      versions: rawVersions,
      source,
      warning,
    });
  }

  // Compute live isCurrent & isLatest flags dynamically without mutating cached objects
  const instTagLower = String(matchedInst?.hubMeta?.releaseTag || '').toLowerCase();
  const instPinnedLower = String(matchedInst?.hubMeta?.pinnedRef || '').toLowerCase();
  const instVerNorm = String(matchedInst?.version || '').replace(/^v/i, '').toLowerCase();
  const instShaLower = String(matchedInst?.hubMeta?.commitSha || '').toLowerCase();
  const latestNonPreIdx = rawVersions.findIndex((v) => !v.prerelease);
  const latestIdx = latestNonPreIdx >= 0 ? latestNonPreIdx : 0;

  let currentMarked = false;
  const versions = rawVersions.map((v, idx) => {
    let isCurrent = false;
    if (matchedInst && !currentMarked) {
      const refLower = v.ref.toLowerCase();
      const verNorm = v.versionLabel.replace(/^v/i, '').toLowerCase();
      if (v.refType === 'commit') {
        if (instShaLower && (instShaLower === refLower || instShaLower.startsWith(refLower) || refLower.startsWith(instShaLower))) {
          isCurrent = true;
        }
      } else if (instPinnedLower && instPinnedLower === refLower) {
        isCurrent = true;
      } else if (instTagLower && instTagLower === refLower) {
        isCurrent = true;
      } else if (!instTagLower && !instPinnedLower && instVerNorm && verNorm === instVerNorm) {
        isCurrent = true;
      }
      if (isCurrent) currentMarked = true;
    }
    return {
      ...v,
      isLatest: idx === latestIdx,
      isCurrent,
    };
  });

  return {
    ok: true,
    repo: repoSlug,
    pluginId: catalogEntry?.id || matchedInst?.dir || repoSlug.split('/')[1],
    titleZh: catalogEntry?.titleZh || matchedInst?.displayName || repoSlug.split('/')[1],
    source,
    warning,
    strictOnDemandOnly: true,
    currentInstalled: matchedInst
      ? {
          dir: matchedInst.dir,
          location: matchedInst.location,
          version: matchedInst.version || null,
          releaseTag: matchedInst.hubMeta?.releaseTag || null,
          pinnedRef: matchedInst.hubMeta?.pinnedRef || null,
          commitSha: matchedInst.hubMeta?.commitSha ? matchedInst.hubMeta.commitSha.slice(0, 7) : null,
        }
      : null,
    versions,
  };
}

export async function installOrUpdatePlugin({
  id,
  repo,
  installDir,
  category,
  targetRef = null,
  targetRefType = null,
  targetDownloadUrl = null,
  targetVersionLabel = null,
} = {}) {
  ensureDDirs();
  const catalog = loadCatalog();
  const customRepos = loadCustomRepos();
  const discovered = loadDiscoveryStore();
  const allCatalog = [...catalog.plugins, ...discovered.included, ...customRepos];

  let catalogEntry =
    allCatalog.find((p) => p.id === id) ||
    (repo
      ? allCatalog.find(
          (p) => p.repo.toLowerCase() === String(normalizeRepoSlug(repo) || '').toLowerCase(),
        )
      : null);

  const repoSlug = normalizeRepoSlug(catalogEntry?.repo || repo);
  if (!repoSlug) {
    throw new Error('缺少有效的 GitHub 仓库标识');
  }

  const cleanTargetRef = targetRef ? validateSafeGitRef(targetRef) : null;
  if (targetRef && !cleanTargetRef) {
    throw new Error('无效的历史版本标识，已拒绝下载');
  }

  const lockKey = (catalogEntry?.id || repoSlug).toLowerCase();
  if (inFlightInstalls.has(lockKey)) {
    throw new Error('该插件正在下载安装中，请稍候');
  }

  const dirName = sanitizePluginDirName(
    catalogEntry?.installDir || installDir || repoSlug.split('/')[1],
  );
  if (!dirName) {
    throw new Error('非法插件目录名');
  }

  inFlightInstalls.set(lockKey, Date.now());
  const ts = Date.now();
  const stageDir = path.join(STAGING_DIR, `${dirName}-${ts}`);
  const targetDir = path.join(PLUGINS_DIR, dirName);
  const backupDir = path.join(STAGING_DIR, `${dirName}.backup.${ts}`);

  try {
    const initialCache = loadCache();
    const cachedRepo = initialCache.repos[repoSlug.toLowerCase()] || {};
    const defaultBranch = cachedRepo.defaultBranch || 'main';

    let candidates;
    let extraAllowedHosts;
    let releaseTag = null;
    let targetCommitSha = null;
    let commitLookupPromise = Promise.resolve(null);

    if (cleanTargetRef) {
      const spec = resolveSpecificRefDownloadCandidates(repoSlug, {
        targetRef: cleanTargetRef,
        targetRefType: targetRefType || 'release',
        targetDownloadUrl,
      });
      candidates = spec.candidates;
      extraAllowedHosts = spec.extraAllowedHosts;
      releaseTag = spec.releaseTag;
      targetCommitSha = spec.commitSha;
    } else {
      // Run commit lookup concurrently with download so it never blocks download startup
      commitLookupPromise = fetchLatestCommitZeroQuota(repoSlug, defaultBranch, 4500).catch(() => null);
      const latestSpec = await resolveDownloadCandidates(
        repoSlug,
        defaultBranch,
        Boolean(catalogEntry?.preferReleaseAsset),
        cachedRepo,
      );
      candidates = latestSpec.candidates;
      extraAllowedHosts = latestSpec.extraAllowedHosts;
      releaseTag = latestSpec.releaseTag;
    }

    setInstallProgress(lockKey, {
      id: catalogEntry?.id || dirName,
      repo: repoSlug,
      dir: dirName,
      stage: 'downloading',
      stageLabel: '正在海内外双路竞速连接下载节点...',
      bytes: 0,
      totalBytes: 0,
      percent: 5,
      done: false,
      error: null,
    });
    // Download tarball with dual-region racing (GitHub direct + optional edge mirrors) into staging directory
    const {
      buffer: gzBuf,
      sourceType,
      routeLabel,
      downloadMs,
      ttfbMs,
      downloadBytes,
      downloadKbps,
    } = await downloadTarballWithFallback(candidates, extraAllowedHosts, {
      onProgress: (p) => {
        const mb = (p.bytes / (1024 * 1024)).toFixed(2);
        const totMb = p.totalBytes > 0 ? ` / ${(p.totalBytes / (1024 * 1024)).toFixed(2)} MB` : ' MB';
        const spd =
          p.kbps > 0 ? ` · ${p.kbps >= 1024 ? `${(p.kbps / 1024).toFixed(1)} MB/s` : `${p.kbps} KB/s`}` : '';
        setInstallProgress(lockKey, {
          stage: 'downloading',
          stageLabel: `命中 ${p.routeLabel} · 已下载 ${mb}${totMb}${spd}`,
          routeLabel: p.routeLabel,
          bytes: p.bytes,
          totalBytes: p.totalBytes,
          kbps: p.kbps,
        });
      },
    });
    setInstallProgress(lockKey, {
      stage: 'extracting',
      stageLabel: `下载完成 (${routeLabel})，正在安全解压并校验...`,
      routeLabel,
      bytes: downloadBytes,
      totalBytes: downloadBytes,
      percent: 92,
      kbps: downloadKbps,
    });
    const extractInfo = extractTarGzSafe(gzBuf, stageDir, { stripRoot: true });
    // Never let a sluggish commit Atom feed block installation after download+extract already succeeded!
    const latestCommit = await Promise.race([
      commitLookupPromise,
      new Promise((resolve) => setTimeout(() => resolve(null), 250)),
    ]);

    setInstallProgress(lockKey, {
      stage: 'adapting',
      stageLabel: '正在适配 Antigravity 插件清单并执行净替换...',
      percent: 96,
    });

    const { manifest, adaptedMode, buildWarning } = stageAndAdaptAntigravityPlugin(stageDir, {
      repoSlug,
      installDirName: dirName,
      metaHint: {
        displayName: catalogEntry?.titleZh || catalogEntry?.name || repoSlug.split('/')[1],
        description: catalogEntry?.summaryZh || cachedRepo.description || '',
        version: releaseTag ? releaseTag.replace(/^v/i, '') : undefined,
      },
    });

    const isUpdate = existsSync(targetDir);
    const oldMeta = isUpdate ? readJsonSafe(path.join(targetDir, HUB_META_FILENAME)) : null;
    const oldManifestInfo = isUpdate ? readPluginManifestAny(targetDir) : { manifest: null, disabledByHub: false };
    const oldManifest = oldManifestInfo.manifest;
    const wasDisabledByHub = Boolean(oldManifestInfo.disabledByHub);
    const previousVersion = oldMeta?.releaseTag || oldManifest?.version || oldMeta?.version || null;
    if (isUpdate) {
      preserveUserLocalFiles(targetDir, stageDir);
    }

    const nowIso = new Date().toISOString();
    const effectiveVersion = cleanTargetRef
      ? (releaseTag
          ? releaseTag.replace(/^v/i, '')
          : manifest.version || String(targetVersionLabel || cleanTargetRef.slice(0, 7)))
      : (releaseTag && (!manifest.version || compareSemver(releaseTag, manifest.version) > 0)
          ? releaseTag.replace(/^v/i, '')
          : manifest.version) ||
        (releaseTag ? releaseTag.replace(/^v/i, '') : '1.0.0');

    const latestKnownTag = cachedRepo.latestRelease || null;
    const isRollingBackToOlder = Boolean(
      cleanTargetRef &&
        (!latestKnownTag || cleanTargetRef.toLowerCase() !== latestKnownTag.toLowerCase()),
    );

    const meta = {
      managedBy: 'antigravity-plugin-market',
      repo: repoSlug,
      installDir: dirName,
      version: effectiveVersion,
      releaseTag: releaseTag || null,
      commitSha: cleanTargetRef ? targetCommitSha : latestCommit?.sha || null,
      pinnedRef: isRollingBackToOlder ? cleanTargetRef : null,
      pinnedRefType: isRollingBackToOlder ? targetRefType || (targetCommitSha ? 'commit' : 'release') : null,
      rolledBackFrom: isRollingBackToOlder && isUpdate ? previousVersion : null,
      sourceType,
      routeLabel,
      adaptedMode,
      installedAt: oldMeta?.installedAt || nowIso,
      updatedAt: nowIso,
      storageMode: STORAGE_MODE,
    };
    writeFileSync(path.join(stageDir, HUB_META_FILENAME), JSON.stringify(meta, null, 2), 'utf8');

    // If the plugin was intentionally disabled before this update/rollback, preserve its disabled state!
    if (wasDisabledByHub) {
      for (const segs of MANIFEST_REL_PATHS) {
        const activeP = path.join(stageDir, ...segs);
        if (existsSync(activeP)) {
          renameSync(activeP, `${activeP}${DISABLED_MANIFEST_SUFFIX}`);
        }
      }
    }

    // Step 1: Verify staged package is healthy BEFORE touching the existing installed directory!
    verifyPluginDirHealthy(stageDir, { expectDisabled: wasDisabledByHub });

    // Step 2: Atomic swap inside PLUGINS_DIR + post-swap health check -> delete previous backup!
    // If the OS holds a file handle (EBUSY/EPERM), run true clean-mirror sync that also prunes obsolete old files!
    let movedOld = false;
    let swapMode = 'atomic-replace';
    let removedOldFilesCount = 0;
    let pendingLockedCount = 0;
    try {
      if (isUpdate) {
        renameSync(targetDir, backupDir);
        movedOld = true;
      }
      renameSync(stageDir, targetDir);
      // Verify the newly placed target directory is healthy BEFORE deleting old backup!
      verifyPluginDirHealthy(targetDir, { expectDisabled: wasDisabledByHub });
      if (movedOld) {
        try {
          rmSync(backupDir, { recursive: true, force: true });
          if (existsSync(backupDir)) recordPendingCleanup([backupDir]);
        } catch {
          recordPendingCleanup([backupDir]);
        }
      }
    } catch (swapErr) {
      if (movedOld && existsSync(backupDir)) {
        try {
          if (existsSync(targetDir)) rmSync(targetDir, { recursive: true, force: true });
          renameSync(backupDir, targetDir);
        } catch {
          /* ignore */
        }
      }
      if (
        (swapErr.code === 'EBUSY' || swapErr.code === 'EPERM' || swapErr.code === 'EXDEV') &&
        existsSync(stageDir)
      ) {
        swapMode = 'clean-mirror-sync';
        const syncStats = syncDirCleanLockSafe(stageDir, targetDir);
        removedOldFilesCount = syncStats.removedOldFiles;
        pendingLockedCount = syncStats.pendingLockedCount;
        verifyPluginDirHealthy(targetDir, { expectDisabled: wasDisabledByHub });
        rmSync(stageDir, { recursive: true, force: true });
      } else {
        throw swapErr;
      }
    }

    // Step 3: Non-destructive duplicate detection when using a custom plugins root
    // NEVER auto-delete ~/.gemini/config/plugins/<dir> (in standard mode it IS targetDir!)
    const nativeCopyPath = path.join(getNativePluginsDir(), dirName);
    const shadowedByNative =
      IS_CUSTOM_PLUGINS_ROOT &&
      !isSamePath(nativeCopyPath, targetDir) &&
      existsSync(nativeCopyPath)
        ? nativeCopyPath
        : null;

    // Reload fresh cache before writing; NEVER overwrite latestRelease with an older rollback targetRef!
    const freshCache = loadCache();
    const key = repoSlug.toLowerCase();
    if (!cleanTargetRef) {
      freshCache.repos[key] = {
        ...(freshCache.repos[key] || { repo: repoSlug, htmlUrl: `${GITHUB_WEB_BASE}/${repoSlug}` }),
        latestRelease: releaseTag || freshCache.repos[key]?.latestRelease || null,
        latestCommitSha: latestCommit?.sha || freshCache.repos[key]?.latestCommitSha || null,
        latestCommitShort: latestCommit?.shortSha || freshCache.repos[key]?.latestCommitShort || null,
        checkedAt: nowIso,
      };
      saveCache(freshCache);
    }
    versionHistoryCacheMap.delete(key);

    // If this was an ad-hoc custom repo not in catalog, save it to custom-repos.json so it stays tracked for updates!
    if (!catalogEntry) {
      const existingCustom = loadCustomRepos();
      if (!existingCustom.some((c) => c.repo.toLowerCase() === repoSlug.toLowerCase())) {
        existingCustom.push({
          id: dirName,
          repo: repoSlug,
          installDir: dirName,
          matchNames: [dirName, manifest.name].filter(Boolean),
          name: manifest.name || dirName,
          titleZh: manifest.displayName || manifest.name || dirName,
          category: category || 'workflow',
          qualityTier: '自定义',
          editorScore: 84,
          adaptMode: adaptedMode === 'native' ? 'native' : 'skill-bundle',
          officialOrg: false,
          components: [],
          tags: ['自定义源', 'GitHub'],
          summaryZh: manifest.description || `来自 GitHub (${repoSlug}) 的自定义插件`,
          reasonZh: '由用户手动通过 GitHub 仓库地址添加并托管在本地插件目录。',
          highlights: [`仓库来源：${repoSlug}`, `存储位置：${targetDir}`],
        });
        saveCustomRepos(existingCustom);
      }
    }

    const actionType = isRollingBackToOlder
      ? 'rolled_back'
      : isUpdate
        ? 'updated'
        : 'installed';

    // Auto-ensure plugins.json registration, refresh MCP, hot-restart stale sidecar, and verify live health!
    let postSync = null;
    try {
      postSync = await postPluginMutationSync(dirName, {
        action: actionType,
        wasUpdate: isUpdate,
        wantEnabled: !wasDisabledByHub,
      });
    } catch {
      /* best effort */
    }

    const setupGuide = inspectPluginSetupRequirements(dirName);
    setInstallProgress(lockKey, {
      stage: 'done',
      stageLabel: '安装完成',
      percent: 100,
      done: true,
    });

    return {
      ok: true,
      action: actionType,
      dir: dirName,
      targetDir,
      previousVersion,
      version: meta.version,
      releaseTag: meta.releaseTag,
      pinnedRef: meta.pinnedRef,
      sourceType,
      routeLabel,
      downloadMs,
      ttfbMs: ttfbMs || null,
      downloadBytes,
      downloadKbps: downloadKbps || (downloadMs > 0 ? Math.round((downloadBytes / 1024) / (downloadMs / 1000)) : 0),
      adaptedMode,
      extractedFiles: extractInfo.extractedFiles,
      swapMode,
      cleanedOldFiles: isUpdate,
      removedOldFilesCount,
      pendingLockedCount,
      buildWarning,
      shadowedByNative,
      refreshedLive: Boolean(postSync?.mcpRefreshed),
      postSyncActions: postSync?.actionsTaken || [],
      pluginHealth: postSync?.pluginHealth || null,
      setupGuide,
      state: getMarketplaceState(),
    };
  } catch (err) {
    setInstallProgress(lockKey, {
      stage: 'error',
      stageLabel: err?.message || '安装失败',
      done: true,
      error: err?.message || String(err),
    });
    throw err;
  } finally {
    inFlightInstalls.delete(lockKey);
    try {
      if (existsSync(stageDir)) rmSync(stageDir, { recursive: true, force: true });
    } catch {
      recordPendingCleanup([stageDir]);
    }
    try {
      // Only clean backupDir if targetDir safely exists (never delete the only remaining copy!)
      if (existsSync(backupDir) && existsSync(targetDir)) {
        rmSync(backupDir, { recursive: true, force: true });
      }
    } catch {
      recordPendingCleanup([backupDir]);
    }
    sweepPendingCleanups();
  }
}

export async function updateAllInstalled() {
  // First run zero-quota check so candidates are completely fresh
  await checkInstalledUpdatesZeroQuota();
  const state = getMarketplaceState();
  const candidates = state.plugins.filter(
    (p) => p.installed && p.hasUpdate && !p.versionLock?.locked && !p.updateSuppressedByLock,
  );
  const results = new Array(candidates.length);
  const shadowedDirs = [];
  const concurrency = Math.min(3, Math.max(1, candidates.length));
  let cursor = 0;

  const worker = async () => {
    while (cursor < candidates.length) {
      const idx = cursor;
      cursor += 1;
      const p = candidates[idx];
      try {
        const r = await installOrUpdatePlugin({ id: p.id, repo: p.repo });
        if (r.shadowedByNative) shadowedDirs.push(r.dir);
        results[idx] = {
          id: p.id,
          repo: p.repo,
          ok: true,
          previousVersion: r.previousVersion,
          version: r.version,
          routeLabel: r.routeLabel,
          downloadMs: r.downloadMs,
          shadowedByNative: r.shadowedByNative,
        };
      } catch (err) {
        results[idx] = { id: p.id, repo: p.repo, ok: false, error: err.message };
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return {
    ok: true,
    checkedCount: candidates.length,
    updatedCount: results.filter((r) => r?.ok).length,
    failedCount: results.filter((r) => r && !r.ok).length,
    shadowedDirs,
    results,
    state: getMarketplaceState(),
  };
}

export async function uninstallPlugin(dirName) {
  const clean = sanitizePluginDirName(dirName);
  if (!clean) {
    throw new Error('无效插件目录名，不允许卸载插件市场自身');
  }
  const targetDir = path.resolve(PLUGINS_DIR, clean);
  if (!isSubPath(targetDir, PLUGINS_DIR)) {
    throw new Error('越权路径被拦截：仅允许移除当前插件目录内的插件');
  }
  if (!existsSync(targetDir)) {
    throw new Error('未在当前插件目录中找到该插件');
  }
  const st = lstatSync(targetDir);
  if (!st.isDirectory()) {
    throw new Error('目标路径不是目录');
  }
  const { manifest: oldManifest } = readPluginManifestAny(targetDir);
  const mcpServers = resolvePluginMcpServerNames(targetDir, clean, oldManifest?.name || null);
  rmSync(targetDir, { recursive: true, force: true });
  if (mcpServers.length > 0) {
    await refreshMcpServersLive(mcpServers).catch(() => null);
  }
  await runFullPluginHealthAudit().catch(() => null);
  return {
    ok: true,
    removedDir: clean,
    state: getMarketplaceState(),
  };
}

// Safely enable or disable a managed plugin by atomically toggling its manifest files
// (Zero edits to config.json, zero folder moves / EBUSY locks, safe rollback on failure)
export async function togglePluginEnabled(dirName, targetEnabled) {
  const clean = sanitizePluginDirName(dirName);
  if (!clean) {
    throw new Error('插件市场自身不可在此关闭，以免断开市场界面');
  }
  const targetDir = path.resolve(PLUGINS_DIR, clean);
  if (!isSubPath(targetDir, PLUGINS_DIR)) {
    throw new Error('越权路径被拦截：仅支持开关当前插件目录内的插件');
  }
  if (!existsSync(targetDir) || !lstatSync(targetDir).isDirectory()) {
    throw new Error(
      '该插件不在当前托管目录中（请前往 Antigravity 原生「个性化定制 → 已安装」切换开关，或通过本市场重新安装）',
    );
  }

  const { manifest: currentManifest } = readPluginManifestAny(targetDir);
  const manifestNameKey = currentManifest?.name ? String(currentManifest.name).toLowerCase() : null;
  const nativeOverrides = readNativePluginOverrides();
  const nativeDisabled =
    nativeOverrides[clean.toLowerCase()] === false ||
    (manifestNameKey && nativeOverrides[manifestNameKey] === false);
  if (nativeDisabled && targetEnabled) {
    throw new Error(
      `插件 ${clean} 当前在反重力原生「个性化定制 → 已安装」中被关闭，请先在原生页面重新开启它。`,
    );
  }

  const wantEnabled = Boolean(targetEnabled);
  const opsDone = [];
  try {
    if (wantEnabled) {
      // Restore all *.agy-disabled manifest files back to active plugin.json
      let restored = 0;
      for (const segs of MANIFEST_REL_PATHS) {
        const activeP = path.join(targetDir, ...segs);
        const disabledP = `${activeP}${DISABLED_MANIFEST_SUFFIX}`;
        if (existsSync(disabledP)) {
          if (existsSync(activeP)) rmSync(activeP, { force: true });
          renameSync(disabledP, activeP);
          opsDone.push({ from: disabledP, to: activeP });
          restored += 1;
        }
        // Clear manifest-level "disabled": true if present on any active manifest
        const activeJson = readJsonSafe(activeP);
        if (activeJson && activeJson.disabled === true) {
          delete activeJson.disabled;
          writeJsonAtomic(activeP, activeJson);
          restored += 1;
        }
      }
      const hasAnyActive = MANIFEST_REL_PATHS.some((segs) =>
        existsSync(path.join(targetDir, ...segs)),
      );
      if (restored === 0 && !hasAnyActive) {
        throw new Error(`未找到 ${clean} 的插件清单文件，无法重新启用`);
      }
    } else {
      // Disable by renaming ALL active manifest files -> *.agy-disabled (atomic & rollback-safe)
      let disabledCount = 0;
      for (const segs of MANIFEST_REL_PATHS) {
        const activeP = path.join(targetDir, ...segs);
        const disabledP = `${activeP}${DISABLED_MANIFEST_SUFFIX}`;
        if (existsSync(activeP)) {
          if (existsSync(disabledP)) rmSync(disabledP, { force: true });
          renameSync(activeP, disabledP);
          opsDone.push({ from: activeP, to: disabledP });
          disabledCount += 1;
        }
      }
      if (disabledCount === 0) {
        // Already disabled? Verify at least one .agy-disabled exists
        const alreadyDisabled = MANIFEST_REL_PATHS.some((segs) =>
          existsSync(`${path.join(targetDir, ...segs)}${DISABLED_MANIFEST_SUFFIX}`),
        );
        if (!alreadyDisabled) {
          throw new Error(`未找到 ${clean} 的插件清单文件，无法执行停用`);
        }
      }
    }
  } catch (err) {
    // Roll back any partial manifest renames on error
    for (const op of opsDone.reverse()) {
      try {
        if (existsSync(op.to) && !existsSync(op.from)) {
          renameSync(op.to, op.from);
        }
      } catch {
        /* ignore */
      }
    }
    throw err;
  }

  const mcpCfg = readJsonSafe(path.join(targetDir, 'mcp_config.json')) || readJsonSafe(path.join(targetDir, 'mcp.json'));
  const hasMcp = Boolean(mcpCfg && mcpCfg.mcpServers && Object.keys(mcpCfg.mcpServers).length > 0);
  const mcpServerNames = hasMcp
    ? resolvePluginMcpServerNames(targetDir, clean, currentManifest?.name || null)
    : [];
  const hasSidecar = existsSync(path.join(targetDir, 'sidecars'));
  const postSync = await postPluginMutationSync(clean, {
    action: wantEnabled ? 'enable' : 'disable',
    wasUpdate: false,
    wantEnabled,
  }).catch(() => ({ mcpRefreshed: false, actionsTaken: [], pluginHealth: null }));
  const refreshedLive = Boolean(postSync.mcpRefreshed);

  const nativeShadowPath = path.join(getNativePluginsDir(), clean);
  const nativeShadowExists =
    IS_CUSTOM_PLUGINS_ROOT && !isSamePath(nativeShadowPath, targetDir) && existsSync(nativeShadowPath);
  const extraSyncNote =
    Array.isArray(postSync.actionsTaken) && postSync.actionsTaken.length > 0
      ? `（${postSync.actionsTaken.join('；')}）`
      : '';
  const baseHint = hasSidecar
    ? wantEnabled
      ? `已启用${extraSyncNote || '（若该插件含侧边栏界面，切页或重启 Antigravity 后即拉起面板）'}`
      : '已停用（Antigravity 不再加载其技能与规则；若该插件的侧边栏已在运行，重启后彻底退出）'
    : hasMcp
      ? wantEnabled
        ? `已启用${extraSyncNote || '（MCP 工具与技能已恢复加载）'}`
        : `已停用${extraSyncNote || '（已停止加载其 MCP 工具、技能与规则）'}`
      : wantEnabled
        ? '已启用（插件技能与规则下一轮对话即生效）'
        : '已停用（已暂停加载其技能与规则，随时可重新打开）';

  const hint =
    !wantEnabled && nativeShadowExists
      ? `${baseHint}；注意：默认插件目录仍有同名旧副本，如需彻底停用请在原生「个性化定制 → 已安装」一并关闭`
      : baseHint;

  return {
    ok: true,
    dir: clean,
    enabled: wantEnabled,
    hasMcp,
    hasSidecar,
    refreshedLive,
    postSyncActions: postSync.actionsTaken || [],
    pluginHealth: postSync.pluginHealth || null,
    shadowedByNative: nativeShadowExists,
    hint,
    state: getMarketplaceState(),
  };
}

export async function addCustomRepo(rawInput, category = 'workflow') {
  const probe = await probeGitHubRepo(rawInput);
  const catalog = loadCatalog();
  const existingCustom = loadCustomRepos();

  const lower = probe.repo.toLowerCase();
  if (catalog.plugins.some((p) => p.repo.toLowerCase() === lower)) {
    throw new Error(`仓库 ${probe.repo} 已在官方精选列表中`);
  }
  if (existingCustom.some((p) => p.repo.toLowerCase() === lower)) {
    throw new Error(`仓库 ${probe.repo} 已在你的自定义列表中`);
  }

  const dirName = sanitizePluginDirName(probe.name) || `custom-${Date.now()}`;
  const entry = {
    id: dirName,
    repo: probe.repo,
    installDir: dirName,
    matchNames: [dirName],
    name: probe.name,
    titleZh: `${probe.name} · 自定义 GitHub 插件`,
    category: category || 'workflow',
    qualityTier: probe.compatible ? '自定义' : '待验证',
    editorScore: probe.compatible ? 86 : 60,
    adaptMode: probe.compatibility === 'native' ? 'native' : 'skill-bundle',
    officialOrg: false,
    components: probe.components || [],
    tags: ['自定义源', probe.compatible ? '已验兼容' : '结构待查'],
    summaryZh: probe.description || `来自 GitHub (${probe.repo}) 的自定义插件`,
    reasonZh: probe.compatibilityLabel,
    highlights: [
      `兼容检测：${probe.compatibilityLabel}`,
      `GitHub Stars：${probe.stars}`,
    ],
  };

  existingCustom.push(entry);
  saveCustomRepos(existingCustom);

  // Store probe metadata in cache immediately
  const cache = loadCache();
  cache.repos[lower] = {
    repo: probe.repo,
    stars: probe.stars,
    forks: probe.forks,
    description: probe.description,
    defaultBranch: probe.defaultBranch,
    pushedAt: probe.pushedAt,
    license: probe.license,
    archived: probe.archived,
    htmlUrl: probe.htmlUrl,
    topics: probe.topics,
    latestRelease: probe.latestRelease,
    latestCommitShort: probe.latestCommitShort,
    notFound: false,
    syncedAt: new Date().toISOString(),
  };
  saveCache(cache);

  return { ok: true, entry, probe, state: getMarketplaceState() };
}

export function removeCustomRepo(repoOrId) {
  const target = String(repoOrId || '').trim().toLowerCase();
  const list = loadCustomRepos();
  const next = list.filter(
    (item) => item.id.toLowerCase() !== target && item.repo.toLowerCase() !== target,
  );
  saveCustomRepos(next);
  return { ok: true, state: getMarketplaceState() };
}

export function clearHubCache() {
  ensureDDirs();
  searchCacheMap.clear();
  routeHealthMap.clear();
  writeJsonAtomic(CACHE_FILE, { lastSyncAt: 0, repos: {}, rateLimit: null });
  return { ok: true, state: getMarketplaceState() };
}

export function classifyPluginCategory(meta, components = []) {
  const hay = [
    meta?.repo,
    meta?.name,
    meta?.description,
    ...(Array.isArray(meta?.topics) ? meta.topics : []),
    ...(Array.isArray(components) ? components : []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\b(token|tokless|fast|speed|latency|cache|compact|compress|context-mode|hyper|wal|optimiz)\b/.test(hay)) {
    return 'performance';
  }
  if (/\b(monitor|usage|telemetry|memory|context|sentry|tps|ttft|quota|analytics|observability)\b/.test(hay)) {
    return 'observability';
  }
  if (/\b(theme|wallpaper|glass|skin|studio|ui|ux|design|css|frontend|react|next|remotion|expo|figma|tailwind)\b/.test(hay)) {
    return 'ui';
  }
  if (/\b(security|audit|vuln|playwright|test|qa|e2e|review|code-review|pentest|sast)\b/.test(hay)) {
    return 'security_qa';
  }
  if (/\b(supabase|neon|postgres|postgresql|mysql|sqlite|mongo|redis|prisma|drizzle|database|db|stripe|sql|backend)\b/.test(hay)) {
    return 'database_backend';
  }
  if (/\b(search|scrape|crawl|firecrawl|exa|apify|context7|web-fetch|web_search|docs|documentation|browser)\b/.test(hay)) {
    return 'web_data';
  }
  if (/\b(swarm|multi-agent|bridge|delegate|orchestrat|subagent|claude-code|codex|acp|mcp-bridge)\b/.test(hay)) {
    return 'multi_agent';
  }
  if (/\b(awesome|skills|skill-vault|playbook|collection|library|prompts)\b/.test(hay)) {
    return 'skills_vault';
  }
  if (/\b(docker|k8s|kubernetes|cloud|aws|gcp|azure|fly|devops|sre|robot|mujoco|flutter|android|workspace|deploy)\b/.test(hay)) {
    return 'devops_domain';
  }
  return 'workflow';
}

function buildDiscoveredPluginEntry(probe, category) {
  const ownerLower = String(probe.owner || probe.repo.split('/')[0] || '').toLowerCase();
  const isOfficial = TRUSTED_OFFICIAL_ORGS.has(ownerLower);
  const stars = Number(probe.stars || 0);
  const isNative = probe.compatibility === 'native';

  let qualityTier = '新秀';
  let editorScore = 84;
  if (isOfficial || stars >= 500) {
    qualityTier = 'S';
    editorScore = 92;
  } else if (stars >= 100 || (isNative && stars >= 30)) {
    qualityTier = 'A+';
    editorScore = 89;
  } else if (isNative) {
    qualityTier = 'A+';
    editorScore = 86;
  }

  const dirName = sanitizePluginDirName(probe.name) || `gh-${Date.now()}`;
  return {
    id: dirName,
    repo: probe.repo,
    installDir: dirName,
    matchNames: [dirName],
    name: probe.name,
    titleZh: `${probe.name} · GitHub 动态精选`,
    category: category || classifyPluginCategory(probe, probe.components),
    qualityTier,
    editorScore,
    adaptMode: isNative ? 'native' : 'skill-bundle',
    officialOrg: isOfficial,
    preferReleaseAsset: false,
    components: probe.components || [],
    tags: [
      '动态纳入',
      isOfficial ? '官方仓库' : isNative ? '原生插件' : '兼容适配',
      ...(probe.topics || []).slice(0, 2),
    ],
    summaryZh: probe.description || `从 GitHub 自动发现并验证兼容 Antigravity 的开源插件 (${probe.repo})`,
    reasonZh: `通过 Antigravity 插件市场 动态巡检自动验证：${probe.compatibilityLabel}（当前 ★ ${stars}）`,
    highlights: [
      `兼容检测：${probe.compatibilityLabel}`,
      `发现时星数：★ ${stars}（Forks: ${probe.forks || 0}）`,
      `默认分支：${probe.defaultBranch || 'main'}${probe.latestRelease ? ` · 最新版本：${probe.latestRelease}` : ''}`,
    ],
    discoveredAt: new Date().toISOString(),
  };
}

// Dynamic plugin discovery (metadata only — ZERO files downloaded until user clicks Install!)
export async function discoverNewPlugins({ trigger = 'manual', force = true } = {}) {
  const settings = loadSettings();
  const store = loadDiscoveryStore();
  const intervalMs = settings.discoveryIntervalDays * 86400 * 1000;

  if (!force && store.lastDiscoveryAt && Date.now() - store.lastDiscoveryAt < intervalMs) {
    return {
      ok: true,
      skipped: true,
      trigger,
      nextAutoCheckAt: store.lastDiscoveryAt + intervalMs,
      state: getMarketplaceState(),
    };
  }

  if (discoveryInFlight) {
    throw new Error('正在扫描 GitHub 新插件中，请稍候完成');
  }

  discoveryInFlight = true;
  try {
    const catalog = loadCatalog();
    const customRepos = loadCustomRepos();
    const cache = loadCache();

    const knownLower = new Set(
      [
        ...catalog.plugins.map((p) => p.repo),
        ...customRepos.map((p) => p.repo),
        ...store.included.map((p) => p.repo),
        ...store.dismissed,
      ]
        .map(normalizeRepoSlug)
        .filter(Boolean)
        .map((s) => s.toLowerCase()),
    );

    // Balanced global + Antigravity ecosystem GitHub Search queries sorted by stars
    const queries = [
      'topic:antigravity-plugin',
      'topic:agy-plugin',
      'org:gemini-cli-extensions',
      'topic:agent-skills stars:>200',
      'topic:claude-code-plugin stars:>200',
      '"antigravity-plugin" in:name,description',
    ];

    const candidateMap = new Map();
    let scanError = null;
    let latestRateLimit = cache.rateLimit;

    for (const q of queries) {
      try {
        const { json, rateLimit } = await fetchGitHubJson(
          `/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=15`,
        );
        latestRateLimit = rateLimit;
        for (const r of Array.isArray(json?.items) ? json.items : []) {
          const slug = normalizeRepoSlug(r.full_name);
          if (!slug) continue;
          const lower = slug.toLowerCase();
          if (knownLower.has(lower)) continue;
          if (r.fork || r.archived || r.disabled) continue;
          if (!candidateMap.has(lower)) {
            candidateMap.set(lower, {
              repo: slug,
              owner: r.owner?.login || slug.split('/')[0],
              stars: Number(r.stargazers_count || 0),
              pushedAt: r.pushed_at || null,
              topics: Array.isArray(r.topics) ? r.topics : [],
            });
          }
        }
      } catch (err) {
        scanError = err.message;
        if (err.rateLimit) latestRateLimit = err.rateLimit;
        if (err.status === 403 || err.status === 429) break;
      }
    }

    // Prioritize by official org + native topic + stars; inspect top 8 new repos for strict compatibility
    const rankedCandidates = [...candidateMap.values()]
      .filter((c) => {
        const isOfficial = TRUSTED_OFFICIAL_ORGS.has(c.owner.toLowerCase());
        const hasTopic = c.topics.some((t) => t === 'antigravity-plugin' || t === 'agy-plugin');
        return isOfficial || c.stars >= 5 || (hasTopic && c.stars >= 2);
      })
      .sort((a, b) => {
        const ao = TRUSTED_OFFICIAL_ORGS.has(a.owner.toLowerCase()) ? 1 : 0;
        const bo = TRUSTED_OFFICIAL_ORGS.has(b.owner.toLowerCase()) ? 1 : 0;
        if (bo !== ao) return bo - ao;
        return b.stars - a.stars;
      })
      .slice(0, 8);

    const autoAdded = [];
    const pendingAdded = [];
    const nowIso = new Date().toISOString();
    const existingPendingMap = new Map(
      store.pending.map((p) => [String(p.repo || '').toLowerCase(), p]),
    );

    for (const cand of rankedCandidates) {
      try {
        const probe = await probeGitHubRepo(cand.repo);
        if (!probe.compatible || probe.archived) continue;

        const lower = probe.repo.toLowerCase();
        const ownerLower = String(probe.owner || '').toLowerCase();
        const isOfficial = TRUSTED_OFFICIAL_ORGS.has(ownerLower);
        const category = classifyPluginCategory(probe, probe.components);

        // Save metadata to cache immediately (zero plugin code downloaded!)
        cache.repos[lower] = {
          repo: probe.repo,
          stars: probe.stars,
          forks: probe.forks,
          description: probe.description,
          defaultBranch: probe.defaultBranch,
          pushedAt: probe.pushedAt,
          license: probe.license,
          archived: false,
          htmlUrl: probe.htmlUrl,
          topics: probe.topics,
          latestRelease: probe.latestRelease,
          latestCommitShort: probe.latestCommitShort,
          notFound: false,
          syncedAt: nowIso,
        };

        // Quality gate: high-confidence worthy plugins are auto-included; emerging compatible plugins enter pending review
        const meetsAutoBar =
          isOfficial ||
          (probe.compatibility === 'native' && probe.stars >= 10) ||
          (probe.compatible && probe.stars >= 50);

        if (meetsAutoBar && settings.autoIncludeDiscovered) {
          const entry = buildDiscoveredPluginEntry(probe, category);
          store.included.push(entry);
          existingPendingMap.delete(lower);
          autoAdded.push({
            repo: entry.repo,
            name: entry.name,
            category: entry.category,
            stars: probe.stars,
            compatibilityLabel: probe.compatibilityLabel,
          });
        } else {
          const pendingItem = {
            repo: probe.repo,
            name: probe.name,
            owner: probe.owner,
            stars: probe.stars,
            forks: probe.forks,
            description: probe.description,
            category,
            compatibility: probe.compatibility,
            compatibilityLabel: probe.compatibilityLabel,
            components: probe.components || [],
            latestRelease: probe.latestRelease,
            htmlUrl: probe.htmlUrl,
            discoveredAt: nowIso,
          };
          existingPendingMap.set(lower, pendingItem);
          pendingAdded.push(pendingItem);
        }
      } catch (err) {
        if (err?.status === 403 || err?.status === 429) {
          scanError = err.message;
          break;
        }
      }
    }

    store.pending = [...existingPendingMap.values()]
      .filter((p) => !knownLower.has(String(p.repo || '').toLowerCase()))
      .sort((a, b) => (b.stars || 0) - (a.stars || 0))
      .slice(0, 20);

    store.lastDiscoveryAt = Date.now();
    store.lastTrigger = trigger;
    store.lastSummary = {
      checkedAt: nowIso,
      trigger,
      scannedCandidates: candidateMap.size,
      probedCount: rankedCandidates.length,
      autoAddedCount: autoAdded.length,
      autoAdded,
      pendingCount: store.pending.length,
      error: scanError,
    };

    cache.rateLimit = latestRateLimit;
    saveCache(cache);
    saveDiscoveryStore(store);

    return {
      ok: true,
      skipped: false,
      trigger,
      scannedCandidates: candidateMap.size,
      probedCount: rankedCandidates.length,
      autoAdded,
      pendingAdded,
      warning: scanError,
      state: getMarketplaceState(),
    };
  } finally {
    discoveryInFlight = false;
  }
}

export async function maybeRunScheduledDiscovery() {
  try {
    return await discoverNewPlugins({ trigger: 'auto', force: false });
  } catch {
    return { ok: false, skipped: true };
  }
}

export async function approveDiscoveredCandidate(repoInput, categoryOverride = null) {
  const slug = normalizeRepoSlug(repoInput);
  if (!slug) throw new Error('无效的仓库地址');
  const lower = slug.toLowerCase();
  const store = loadDiscoveryStore();

  const existingPending = store.pending.find((p) => String(p.repo || '').toLowerCase() === lower);
  const probe = await probeGitHubRepo(slug);
  const cat = categoryOverride || existingPending?.category || classifyPluginCategory(probe, probe.components);
  const entry = buildDiscoveredPluginEntry(probe, cat);

  if (!store.included.some((p) => String(p.repo || '').toLowerCase() === lower)) {
    store.included.push(entry);
  }
  store.pending = store.pending.filter((p) => String(p.repo || '').toLowerCase() !== lower);
  store.dismissed = store.dismissed.filter((r) => String(r || '').toLowerCase() !== lower);
  saveDiscoveryStore(store);

  const cache = loadCache();
  cache.repos[lower] = {
    repo: probe.repo,
    stars: probe.stars,
    forks: probe.forks,
    description: probe.description,
    defaultBranch: probe.defaultBranch,
    pushedAt: probe.pushedAt,
    license: probe.license,
    archived: Boolean(probe.archived),
    htmlUrl: probe.htmlUrl,
    topics: probe.topics,
    latestRelease: probe.latestRelease,
    latestCommitShort: probe.latestCommitShort,
    notFound: false,
    syncedAt: new Date().toISOString(),
  };
  saveCache(cache);

  return { ok: true, entry, state: getMarketplaceState() };
}

export function dismissDiscoveredPlugin(repoInput) {
  const slug = normalizeRepoSlug(repoInput);
  const target = (slug || String(repoInput || '').trim()).toLowerCase();
  if (!target) throw new Error('缺少仓库标识');

  const store = loadDiscoveryStore();
  store.included = store.included.filter(
    (p) => String(p.repo || '').toLowerCase() !== target && String(p.id || '').toLowerCase() !== target,
  );
  store.pending = store.pending.filter((p) => String(p.repo || '').toLowerCase() !== target);
  if (slug && !store.dismissed.some((r) => String(r || '').toLowerCase() === target)) {
    store.dismissed.push(slug);
  }
  saveDiscoveryStore(store);
  return { ok: true, state: getMarketplaceState() };
}

export function needsChineseTranslation(text) {
  const s = String(text || '').trim();
  if (s.length < 10) return false;
  const latinMatches = s.match(/[A-Za-z]/g) || [];
  if (latinMatches.length < 12) return false;
  const cjkMatches = s.match(/[\u4e00-\u9fff]/g) || [];
  const totalAlpha = latinMatches.length + cjkMatches.length;
  if (totalAlpha === 0) return false;
  return cjkMatches.length / totalAlpha < 0.18;
}

function hashTranslationKey(text) {
  return createHash('sha256').update(String(text || '').trim()).digest('hex').slice(0, 20);
}

const TRANSLATIONS_CACHE_SCHEMA_VERSION = 3;

function loadTranslationsCache() {
  const raw = readJsonSafe(TRANSLATIONS_CACHE_FILE, null);
  if (
    !raw ||
    typeof raw !== 'object' ||
    typeof raw.entries !== 'object' ||
    raw.schemaVersion !== TRANSLATIONS_CACHE_SCHEMA_VERSION
  ) {
    return { schemaVersion: TRANSLATIONS_CACHE_SCHEMA_VERSION, entries: {} };
  }
  return { schemaVersion: TRANSLATIONS_CACHE_SCHEMA_VERSION, entries: raw.entries || {} };
}

function saveTranslationsCache(cacheObj) {
  try {
    ensureDDirs();
    const entries = cacheObj?.entries || {};
    const keys = Object.keys(entries);
    if (keys.length > 1600) {
      keys
        .sort((a, b) => (entries[a]?.at || 0) - (entries[b]?.at || 0))
        .slice(0, keys.length - 1600)
        .forEach((k) => {
          delete entries[k];
        });
    }
    writeJsonAtomic(TRANSLATIONS_CACHE_FILE, {
      schemaVersion: TRANSLATIONS_CACHE_SCHEMA_VERSION,
      entries,
    });
  } catch {
    /* ignore transient write errors */
  }
}

// Protect proper nouns, code tokens & AI/Dev brand terms so machine translation never mangles them
const PROTECTED_TECH_PATTERN =
  /`[^`]+`|https?:\/\/\S+|\b(?:Antigravity CLI|Antigravity|Claude Code|Gemini CLI|Codex CLI|GitHub Copilot|OpenCode|Cloudflare Workers|Durable Objects|Workers AI|HashiCorp Vault|Hugging Face Hub|Hugging Face|Gradio Spaces|Cloudflare|Terraform|HashiCorp|Playwright|Supabase|TypeScript|JavaScript|PostgreSQL|Kubernetes|Next\.js|Tailwind|GraphQL|OpenAPI|Polymarket|Hacker News|YouTube|TikTok|Reddit|Markdown|Copilot|Cursor|Codex|Cline|Claude|Gemini|GPT|HeyGen|Sentry|Stripe|Vercel|Docker|SQLite|Redis|Jules|Jinja|Wrangler|Sidecar|Transformers|plugin\.json|SKILL\.md|spec\.md|mcp_config\.json|gemini-extension\.json|AGENTS\.md|HTML\/CSS|MP4|RTK|MCP|CLI|SDK|API|RAG|AST|LSP|CRO|SEO|HCL|IaC|SaaS|PRs|PR|Diff|dbt|Git)\b/g;

export function protectTechTerms(text) {
  const tokens = [];
  const masked = String(text || '').replace(PROTECTED_TECH_PATTERN, (match) => {
    const idx = tokens.length;
    tokens.push(match);
    return `ZXQ${idx}QXZ`;
  });
  return { masked, tokens };
}

export function restoreAndPolishDevZh(translated, tokens = []) {
  let out = String(translated || '');
  // Restore protected terms losslessly (tolerates stray spaces/casing inserted by MT)
  out = out.replace(/ZXQ\s*(\d+)\s*QXZ/gi, (_, idxStr) => {
    const idx = Number(idxStr);
    return Number.isInteger(idx) && tokens[idx] !== undefined ? tokens[idx] : _;
  });

  // Idiomatic Chinese AI/Dev fluency polish — fixes awkward literal MT ("词不达意")
  const rules = [
    [/人工智能\s*编码代理|AI\s*编码代理|AI\s*代码代理/g, 'AI 编程智能体'],
    [/编码代理|代码代理/g, '编程智能体'],
    [/人工智能代理|AI\s*代理/g, 'AI 智能体'],
    [/人工智能编码|AI\s*编码/g, 'AI 编程'],
    [/人工智能科学家/g, 'AI 科学家'],
    [/免费人工智能/g, '免费 AI '],
    [/代理式/g, '智能体驱动的'],
    [/代理技能|代理技巧/g, 'Agent 技能'],
    [/代理社交/g, '智能体驱动的社交'],
    [/代理工作流/g, '智能体工作流'],
    [/插件、代理、/g, '插件、智能体、'],
    [/AI\s*泥浆|AI\s*泔水|AI\s*斜坡|AI\s*垃圾水|人工智能泥浆/g, '廉价 AI 模板感'],
    [/破坏性命令护栏|破坏性命令保护/g, '高危命令拦截护栏'],
    [/可访问性快照|辅助功能快照/g, '无障碍树快照'],
    [/拉取请求/g, 'PR（合并请求）'],
    [/存储库/g, '仓库'],
    [/边车/g, 'Sidecar 侧边栏'],
    [/挂钩/g, 'Hook 钩子'],
    [/规格驱动开发|规范驱动开发/g, '规格驱动开发（Spec-Driven）'],
    [/永远不会达到极限|不会达到极限/g, '告别额度上限'],
    [/自动回退/g, '自动故障切换'],
    [/写入\s*(HTML\/CSS|代码|脚本|配置)/g, '编写 $1'],
    [/微调作业/g, '微调任务'],
    [/适应每个工具/g, '适配各款工具'],
    [/(?<!加密|数字|区块链|Web3|ERC|DeFi)代币/g, 'Token'],
    [/代理们/g, '智能体'],
    [/\s*([，。！？；：、（）])\s*/g, '$1'],
    [/[ \t]{2,}/g, ' '],
  ];
  for (const [re, rep] of rules) {
    out = out.replace(re, rep);
  }
  return out.trim();
}

async function translateViaGoogleGtx(text) {
  const { masked, tokens } = protectTechTerms(text);
  const body = new URLSearchParams({ q: masked }).toString();
  const res = await fetchWithTimeout(
    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      body,
    },
    6000,
  );
  if (!res.ok) throw new Error(`Google GTX HTTP ${res.status}`);
  const json = await res.json();
  const raw = Array.isArray(json?.[0])
    ? json[0]
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('')
        .trim()
    : '';
  if (!raw) throw new Error('Empty Google GTX response');
  return { zh: restoreAndPolishDevZh(raw, tokens), provider: 'Google' };
}

// High-speed packed multi-item batch request: translates up to 12 texts in ONE HTTP round-trip!
async function translatePackedBatchViaGoogleGtx(textList) {
  if (!Array.isArray(textList) || textList.length === 0) return [];
  if (textList.length === 1) {
    const one = await translateViaGoogleGtx(textList[0]);
    return [one];
  }

  const protectedList = textList.map((t) => protectTechTerms(t));
  const packed = protectedList
    .map((p, idx) => `K9SEG${idx}K9\n${p.masked.replace(/\r?\n+/g, ' ')}`)
    .join('\n');

  const body = new URLSearchParams({ q: packed }).toString();
  const res = await fetchWithTimeout(
    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      body,
    },
    7500,
  );
  if (!res.ok) throw new Error(`Google GTX Batch HTTP ${res.status}`);
  const json = await res.json();
  const joined = Array.isArray(json?.[0])
    ? json[0]
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('')
    : '';

  // Strictly parse exact K9SEG<idx>K9 markers so segments can never shift or cross-contaminate
  const markerRe = /K9SEG\s*(\d+)\s*K9/gi;
  const matches = [...joined.matchAll(markerRe)];
  if (matches.length !== textList.length) {
    throw new Error(`Batch delimiter count mismatch (${matches.length}/${textList.length})`);
  }

  const results = new Array(textList.length);
  for (let i = 0; i < matches.length; i += 1) {
    const idx = Number(matches[i][1]);
    if (idx !== i) throw new Error(`Batch delimiter order mismatch at ${i}`);
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : joined.length;
    const rawSeg = joined.slice(start, end).trim();
    if (!rawSeg) throw new Error(`Empty batch segment at ${i}`);
    results[i] = {
      zh: restoreAndPolishDevZh(rawSeg, protectedList[i].tokens),
      provider: 'Google-Batch',
    };
  }
  return results;
}

async function translateViaMyMemory(text) {
  const clipped = text.slice(0, 480);
  const { masked, tokens } = protectTechTerms(clipped);
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(masked)}&langpair=en|zh-CN`;
  const res = await fetchWithTimeout(
    url,
    { method: 'GET', headers: { 'User-Agent': USER_AGENT } },
    6500,
  );
  if (!res.ok) throw new Error(`MyMemory HTTP ${res.status}`);
  const json = await res.json();
  const translated = String(json?.responseData?.translatedText || '').trim();
  if (!translated || /MYMEMORY WARNING/i.test(translated)) {
    throw new Error('MyMemory quota or empty response');
  }
  return { zh: restoreAndPolishDevZh(translated, tokens), provider: 'MyMemory' };
}

async function translateSingleText(text) {
  const clean = String(text || '').trim().slice(0, 1200);
  if (!clean) return { zh: '', provider: 'skip' };
  if (!needsChineseTranslation(clean)) return { zh: clean, provider: 'original' };

  try {
    return await translateViaGoogleGtx(clean);
  } catch {
    return await translateViaMyMemory(clean);
  }
}

// Fast packed-batch EN->ZH translator with terminology protection + D-drive persistent cache (schema v2)
export async function translateTextsToZh({ items = [], force = false } = {}) {
  const startedAt = Date.now();
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: true, results: {}, translatedCount: 0, cachedCount: 0, failedCount: 0, elapsedMs: 0 };
  }
  const safeItems = items
    .slice(0, 180)
    .map((it, idx) => ({
      key: String(it?.key || idx),
      text: String(it?.text || '').trim().slice(0, 1200),
    }))
    .filter((it) => it.text.length > 0);

  const cache = loadTranslationsCache();
  const results = {};
  const toFetch = [];
  let cachedCount = 0;

  for (const item of safeItems) {
    if (!needsChineseTranslation(item.text)) {
      results[item.key] = { zh: item.text, provider: 'original', fromCache: true };
      continue;
    }
    const h = hashTranslationKey(item.text);
    const hit = !force ? cache.entries[h] : null;
    if (hit && typeof hit.zh === 'string' && hit.zh.trim()) {
      results[item.key] = { zh: hit.zh, provider: hit.provider || 'cache', fromCache: true };
      cachedCount += 1;
    } else {
      toFetch.push({ ...item, hash: h });
    }
  }

  let translatedCount = 0;
  let failedCount = 0;
  let dirty = false;

  // Deduplicate identical strings within the same batch
  const uniqueByHash = new Map();
  for (const item of toFetch) {
    if (!uniqueByHash.has(item.hash)) uniqueByHash.set(item.hash, { hash: item.hash, text: item.text, items: [] });
    uniqueByHash.get(item.hash).items.push(item);
  }

  // Group unique texts into packed chunks (<=10 items & <=2600 chars per HTTP request!)
  const packedBatches = [];
  let curBatch = [];
  let curChars = 0;
  for (const group of uniqueByHash.values()) {
    const estLen = group.text.length + 32;
    if (curBatch.length >= 10 || (curBatch.length > 0 && curChars + estLen > 2600)) {
      packedBatches.push(curBatch);
      curBatch = [];
      curChars = 0;
    }
    curBatch.push(group);
    curChars += estLen;
  }
  if (curBatch.length > 0) packedBatches.push(curBatch);

  const runBatch = async (batch) => {
    try {
      const outs = await translatePackedBatchViaGoogleGtx(batch.map((g) => g.text));
      for (let i = 0; i < batch.length; i += 1) {
        const g = batch[i];
        const res = outs[i];
        cache.entries[g.hash] = { zh: res.zh, provider: res.provider, at: Date.now() };
        dirty = true;
        for (const it of g.items) {
          results[it.key] = { zh: res.zh, provider: res.provider, fromCache: false };
          translatedCount += 1;
        }
      }
      return;
    } catch {
      // Safe per-item fallback if packed delimiter ever fails or network hiccups
      for (const g of batch) {
        try {
          const res = await translateSingleText(g.text);
          cache.entries[g.hash] = { zh: res.zh, provider: res.provider, at: Date.now() };
          dirty = true;
          for (const it of g.items) {
            results[it.key] = { zh: res.zh, provider: res.provider, fromCache: false };
            translatedCount += 1;
          }
        } catch (err) {
          for (const it of g.items) {
            results[it.key] = { zh: null, error: err?.message || '翻译失败', fromCache: false };
            failedCount += 1;
          }
        }
      }
    }
  };

  if (packedBatches.length > 0) {
    const concurrency = Math.min(3, packedBatches.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < packedBatches.length) {
        const idx = cursor;
        cursor += 1;
        await runBatch(packedBatches[idx]);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }

  if (dirty) {
    saveTranslationsCache(cache);
  }

  return {
    ok: true,
    results,
    translatedCount,
    cachedCount,
    failedCount,
    elapsedMs: Date.now() - startedAt,
  };
}

export async function refreshMarketplaceLocalState() {
  ensureStorageDirs();
  versionHistoryCacheMap.clear();
  searchCacheMap.clear();
  const sweep = sweepPendingCleanups({ force: true });
  try {
    ensurePluginsJsonRegistered();
  } catch {
    /* ignore */
  }
  const audit = await runFullPluginHealthAudit().catch(() => null);
  const state = getMarketplaceState();
  return {
    ok: true,
    refreshedAt: new Date().toISOString(),
    sweptCount: sweep.removed || 0,
    audit,
    summary: {
      totalPlugins: Array.isArray(state.plugins) ? state.plugins.length : 0,
      installedCount: state.stats?.installedCount || 0,
      enabledCount: state.stats?.enabledCount || 0,
      disabledCount: state.stats?.disabledCount || 0,
      updateCount: state.stats?.updateCount || 0,
      healthErrors: audit?.counts?.error || 0,
      healthWarns: audit?.counts?.warn || 0,
    },
    state,
  };
}

export async function runMarketplaceHealthAudit() {
  const audit = await runFullPluginHealthAudit();
  return {
    ok: true,
    audit,
    state: getMarketplaceState(),
  };
}

export async function repairMarketplacePlugin(dirName, action = 'auto') {
  const res = await repairPluginRuntime(dirName, action);
  return {
    ...res,
    state: getMarketplaceState(),
  };
}

export async function refreshMarketplaceAllRuntime({ autoFix = true } = {}) {
  const res = await refreshAllPluginsRuntime({ autoFix });
  return {
    ...res,
    state: getMarketplaceState(),
  };
}

// ============================================================================
// v1.1.0 Feature: Privacy-Safe Post-Install Dependency & Env-Var Setup Guide
// - Strictly inspects ONLY the plugin's own package.json & mcp_config.json inside PLUGINS_DIR.
// - NEVER reads, prints, logs, exports, or transmits any secret value or personal directory.
// ============================================================================
const NPM_CACHE_DIR = path.join(DATA_DIR, 'npm-cache');
const SAFE_ENV_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

function isPlaceholderEnvValue(val) {
  const s = String(val ?? '').trim();
  if (!s) return true;
  if (/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(s)) return true;
  if (/^\$[A-Za-z_][A-Za-z0-9_]*$/.test(s)) return true;
  if (/^(?:YOUR_|REPLACE_|CHANGE_ME|TODO|<[^>]+>|xxx+|placeholder)/i.test(s)) return true;
  return false;
}

export function inspectPluginSetupRequirements(dirName) {
  const cleanDir = sanitizePluginDirName(dirName);
  if (!cleanDir) {
    return { ok: false, error: '无效的插件目录名', needsAttention: false, missingDeps: [], envVars: [], authNotes: [] };
  }
  const pluginDir = path.resolve(PLUGINS_DIR, cleanDir);
  if (!isSubPath(pluginDir, PLUGINS_DIR) || !existsSync(pluginDir)) {
    return { ok: false, error: '插件尚未安装在当前托管目录', needsAttention: false, missingDeps: [], envVars: [], authNotes: [] };
  }

  const pkgCandidates = [
    { rel: '.', abs: pluginDir },
    { rel: 'mcp', abs: path.join(pluginDir, 'mcp') },
  ];
  const scRoot = path.join(pluginDir, 'sidecars');
  if (existsSync(scRoot) && lstatSync(scRoot).isDirectory()) {
    for (const ent of readdirSync(scRoot, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        pkgCandidates.push({ rel: `sidecars/${ent.name}`, abs: path.join(scRoot, ent.name) });
      }
    }
  }

  const missingDeps = [];
  for (const cand of pkgCandidates) {
    const pkgPath = path.join(cand.abs, 'package.json');
    if (!existsSync(pkgPath)) continue;
    const pkg = readJsonSafe(pkgPath);
    const deps = pkg?.dependencies && typeof pkg.dependencies === 'object' ? Object.keys(pkg.dependencies) : [];
    if (deps.length === 0) continue;
    const nmDir = path.join(cand.abs, 'node_modules');
    const hasNm = existsSync(nmDir) && readdirSync(nmDir).some((n) => !n.startsWith('.'));
    if (!hasNm) {
      missingDeps.push({
        relDir: cand.rel,
        dependencyCount: deps.length,
        sampleDeps: deps.slice(0, 6),
      });
    }
  }

  const envVarMap = new Map();
  const authNotes = [];
  const seenRemoteServers = new Set();
  const mcpCommands = new Set();
  for (const relCfg of ['mcp_config.json', 'mcp.json', '.mcp.json']) {
    const cfgPath = path.join(pluginDir, relCfg);
    if (!existsSync(cfgPath)) continue;
    const cfg = readJsonSafe(cfgPath);
    const servers = cfg?.mcpServers && typeof cfg.mcpServers === 'object' ? cfg.mcpServers : {};
    for (const [srvName, srv] of Object.entries(servers)) {
      if (!srv || typeof srv !== 'object') continue;
      if (typeof srv.command === 'string' && srv.command.trim()) {
        mcpCommands.add(srv.command.trim());
      }
      if ((srv.url || srv.serverUrl || srv.auth || srv.oauth) && !seenRemoteServers.has(srvName)) {
        seenRemoteServers.add(srvName);
        authNotes.push(`MCP「${srvName}」接入外部服务，如提示待连接或未授权，请在 Antigravity「插件管理」中完成官方账号登录。`);
      }
      const envObj = srv.env && typeof srv.env === 'object' ? srv.env : {};
      for (const [k, v] of Object.entries(envObj)) {
        const keyName = String(k || '').trim();
        if (!SAFE_ENV_NAME_RE.test(keyName)) continue;
        const refs = [...String(v ?? '').matchAll(/\$\{([A-Z][A-Z0-9_]{1,63})\}/g)].map((m) => m[1]);
        if (refs.length > 0) {
          for (const refName of refs) {
            envVarMap.set(refName, {
              name: refName,
              server: srvName,
              configured: Boolean(process.env[refName] && String(process.env[refName]).trim()),
            });
          }
        } else if (isPlaceholderEnvValue(v)) {
          envVarMap.set(keyName, {
            name: keyName,
            server: srvName,
            configured: Boolean(process.env[keyName] && String(process.env[keyName]).trim()),
          });
        }
      }
      if (Array.isArray(srv.args)) {
        for (const arg of srv.args) {
          for (const m of String(arg || '').matchAll(/\$\{([A-Z][A-Z0-9_]{1,63})\}/g)) {
            const refName = m[1];
            if (!envVarMap.has(refName)) {
              envVarMap.set(refName, {
                name: refName,
                server: srvName,
                configured: Boolean(process.env[refName] && String(process.env[refName]).trim()),
              });
            }
          }
        }
      }
    }
  }

  const envVars = [...envVarMap.values()];
  const unconfiguredEnvCount = envVars.filter((e) => !e.configured).length;
  const needsAttention = missingDeps.length > 0 || unconfiguredEnvCount > 0 || authNotes.length > 0;

  return {
    ok: true,
    dir: cleanDir,
    needsAttention,
    missingDeps,
    envVars,
    unconfiguredEnvCount,
    authNotes,
    mcpCommands: [...mcpCommands],
    privacyNotice: '仅静态扫描该插件自身的 package.json 与 mcp_config.json 变量名，绝不读取或上传任何密钥真实值。',
  };
}

export async function installPluginDependencies(dirName) {
  ensureStorageDirs();
  const cleanDir = sanitizePluginDirName(dirName);
  if (!cleanDir) throw new Error('无效的插件目录名');
  if (cleanDir === SELF_PLUGIN_DIR_NAME) {
    return { ok: true, skipped: true, message: '插件市场本体零运行时依赖，无需安装。' };
  }
  const setup = inspectPluginSetupRequirements(cleanDir);
  if (!setup.ok) throw new Error(setup.error || '无法读取插件目录');
  if (setup.missingDeps.length === 0) {
    return { ok: true, installedDirs: [], message: '该插件依赖已完整就绪，无需重复安装。', setup, state: getMarketplaceState() };
  }

  mkdirSync(NPM_CACHE_DIR, { recursive: true });
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const installedDirs = [];
  const pluginRoot = path.resolve(PLUGINS_DIR, cleanDir);
  inFlightDepInstalls.add(cleanDir);
  try {
    for (const item of setup.missingDeps) {
      const cwd = path.resolve(pluginRoot, item.relDir);
      if (!isSamePath(cwd, pluginRoot) && !isSubPath(cwd, pluginRoot)) {
        throw new Error('依赖安装目录越权');
      }
      await new Promise((resolveInstall, rejectInstall) => {
        execFile(
          npmBin,
          ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', NPM_CACHE_DIR],
          {
            cwd,
            timeout: 120_000,
            windowsHide: true,
            shell: process.platform === 'win32',
            maxBuffer: 2 * 1024 * 1024,
          },
          (err, _stdout, stderr) => {
            if (err) {
              const detail = String(stderr || err.message || 'npm install 失败').trim().slice(-240);
              return rejectInstall(new Error(`在 ${item.relDir} 安装依赖失败：${detail}`));
            }
            resolveInstall();
          },
        );
      });
      installedDirs.push(item.relDir);
    }
  } finally {
    inFlightDepInstalls.delete(cleanDir);
  }

  try {
    await runFullPluginHealthAudit();
  } catch {
    /* ignore */
  }
  const nextSetup = inspectPluginSetupRequirements(cleanDir);
  return {
    ok: true,
    dir: cleanDir,
    installedDirs,
    cacheDir: NPM_CACHE_DIR,
    setup: nextSetup,
    state: getMarketplaceState(),
  };
}

// ============================================================================
// v1.1.0 Feature: Cross-Host Mismatch Warning
// ============================================================================
export function detectCrossHostMismatch({
  repo = '',
  name = '',
  description = '',
  topics = [],
  rootNames = null,
} = {}) {
  const names = rootNames instanceof Set ? rootNames : new Set((rootNames || []).map((x) => String(x).toLowerCase()));
  if (names.has('plugin.json') || names.has('.antigravity-plugin') || names.has('.gemini-plugin')) {
    return { mismatch: false, targetHost: null, severity: 'ok', warning: null };
  }

  const hay = `${repo} ${name} ${description} ${(topics || []).join(' ')}`.toLowerCase();
  const mentionsAgy = /antigravity|agy-plugin|agy-fast|gemini-cli|gemini-extension/.test(hay);
  const hasUniversalSkills = names.has('skills') || names.has('.agent') || names.has('.agents') || names.has('skill.md');

  if (!mentionsAgy) {
    if (
      topics.some((t) => /vscode|vs-code/i.test(t)) ||
      /\b(?:vscode extension|vs code extension|visual studio code extension)\b/.test(hay) ||
      names.has('.vscodeignore')
    ) {
      return {
        mismatch: true,
        targetHost: 'VS Code',
        severity: 'warn',
        warning: '该仓库面向 VS Code 扩展架构，其编辑器界面或命令在 Antigravity 中可能无法加载。',
      };
    }
    if (
      (names.has('.codex-plugin') || topics.some((t) => /^codex-plugin$|^openai-codex$/i.test(t))) &&
      !mentionsAgy
    ) {
      return {
        mismatch: true,
        targetHost: 'Codex / OpenAI',
        severity: 'warn',
        warning: hasUniversalSkills
          ? '该仓库主要面向 Codex 生态：其中的 SKILL.md 技能可兼容 Antigravity，但 Codex 专属配置或界面不会生效。'
          : '该仓库主要面向 Codex / OpenAI 生态，在 Antigravity 中可能无法直接生效。',
      };
    }
    if (
      (names.has('.cursorrules') || names.has('.cursor')) &&
      !hasUniversalSkills &&
      !names.has('mcp_config.json')
    ) {
      return {
        mismatch: true,
        targetHost: 'Cursor',
        severity: 'warn',
        warning: '该仓库仅包含 Cursor 规则配置（.cursorrules），在 Antigravity 中可能无法直接生效。',
      };
    }
    if (
      topics.some((t) => /chrome-extension|raycast-extension|obsidian-plugin|firefox-addon/i.test(t)) ||
      /\b(?:chrome extension|browser extension|raycast extension|obsidian plugin)\b/.test(hay)
    ) {
      return {
        mismatch: true,
        targetHost: '其他桌面/浏览器客户端',
        severity: 'warn',
        warning: '该仓库似乎是浏览器或第三方客户端扩展，而非 Antigravity 插件，安装前请先确认兼容性。',
      };
    }
  }
  return { mismatch: false, targetHost: null, severity: 'ok', warning: null };
}

// ============================================================================
// v1.1.0 Feature: On-Demand Repository README Preview + One-Click Translation
// ============================================================================
const readmeCacheMap = new Map();
const README_CACHE_TTL_MS = 10 * 60 * 1000;

function parseReadmePreview(rawMarkdown) {
  const cleaned = String(rawMarkdown || '')
    .replace(/\r\n/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(?:p|div|a|img|picture|source|br|hr|center|span|details|summary)[^>]*>/gi, '\n')
    .replace(/<\/(?:p|div|a|picture|center|span|details|summary)>/gi, '\n')
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]{1,120})\]\((https?:\/\/[^)]+)\)/g, '$1');

  const cmdSet = new Set();
  for (const m of cleaned.matchAll(/`(\/[a-z][a-z0-9_-]{1,32}|npx\s+[^`\n]{3,60}|npm\s+[^`\n]{3,60}|uvx\s+[^`\n]{3,60})`/gi)) {
    if (cmdSet.size < 8) cmdSet.add(m[1].trim());
  }

  const lines = cleaned.split('\n');
  const sections = [];
  let curHeading = '项目概览';
  let curLines = [];
  let inCodeFence = false;
  let totalChars = 0;

  const flush = () => {
    const body = curLines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (body && body.length >= 12 && totalChars < 3200) {
      const clipped = body.slice(0, Math.min(720, 3200 - totalChars));
      sections.push({ heading: curHeading.slice(0, 80), body: clipped });
      totalChars += clipped.length;
    }
    curLines = [];
  };

  for (const rawLine of lines) {
    if (totalChars >= 3200 || sections.length >= 7) break;
    const line = rawLine.trim();
    if (line.startsWith('```')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    const hMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (hMatch) {
      flush();
      curHeading = hMatch[1].replace(/[*_`~]/g, '').trim() || '说明';
      continue;
    }
    if (!line || /^[-=*_]{3,}$/.test(line) || /^\|[-\s|:]+\|$/.test(line)) continue;
    curLines.push(line.replace(/^\s*[-*+]\s+/, '• '));
  }
  flush();

  const plainJoined = sections.map((s) => `${s.heading}\n${s.body}`).join('\n\n');
  return {
    sections,
    commands: [...cmdSet],
    needsTranslation: needsChineseTranslation(plainJoined),
    charCount: plainJoined.length,
  };
}

export async function fetchRepoReadmePreview({ repo, translate = false } = {}) {
  const slug = normalizeRepoSlug(repo);
  if (!slug) throw new Error('无效的 GitHub 仓库标识');
  const key = slug.toLowerCase();

  let base = null;
  const cached = readmeCacheMap.get(key);
  if (cached && Date.now() - cached.ts < README_CACHE_TTL_MS) {
    base = cached.data;
  } else {
    let rawMd = '';
    const settings = loadSettings();
    const rawDirect = `https://raw.githubusercontent.com/${slug}/HEAD/README.md`;
    const candidateUrls = [];
    if (settings.mirrorPrefix) {
      candidateUrls.push(applyMirrorPrefix(rawDirect, settings.mirrorPrefix));
    }
    // Always try official GitHub raw first for global users, then optional mirrors if enabled
    candidateUrls.push(rawDirect);
    if (settings.autoMirror !== false) {
      for (const m of BUILTIN_MIRRORS.slice(0, 2)) {
        candidateUrls.push(applyMirrorPrefix(rawDirect, m.prefix));
      }
    }
    candidateUrls.push(`https://raw.githubusercontent.com/${slug}/HEAD/readme.md`);

    for (const u of candidateUrls) {
      try {
        const res = await fetchWithTimeout(u, { headers: { 'User-Agent': USER_AGENT } }, 4500);
        if (res.ok) {
          const text = await res.text();
          if (text && text.trim().length > 20 && !/^<!doctype html/i.test(text.trim())) {
            rawMd = text.slice(0, 80_000);
            break;
          }
        }
      } catch {
        /* try next candidate */
      }
    }

    if (!rawMd) {
      try {
        const { json } = await fetchGitHubJson(`/repos/${slug}/readme`, 6000);
        if (json?.content) {
          rawMd = Buffer.from(String(json.content).replace(/\s+/g, ''), 'base64').toString('utf8').slice(0, 80_000);
        }
      } catch {
        /* ignore */
      }
    }

    if (!rawMd) {
      throw new Error(`未能拉取 ${slug} 的 README 文档（仓库可能无 README 或网络超时）`);
    }

    const parsed = parseReadmePreview(rawMd);
    base = {
      repo: slug,
      fetchedAt: new Date().toISOString(),
      ...parsed,
    };
    if (readmeCacheMap.size >= 40) {
      const oldest = readmeCacheMap.keys().next().value;
      if (oldest) readmeCacheMap.delete(oldest);
    }
    readmeCacheMap.set(key, { ts: Date.now(), data: base });
  }

  if (translate && base.sections.length > 0) {
    const items = [];
    base.sections.forEach((sec, idx) => {
      if (needsChineseTranslation(sec.heading)) items.push({ key: `h_${idx}`, text: sec.heading });
      if (needsChineseTranslation(sec.body)) items.push({ key: `b_${idx}`, text: sec.body });
    });
    if (items.length > 0) {
      const tr = await translateTextsToZh({ items });
      const translatedSections = base.sections.map((sec, idx) => ({
        heading: tr.results?.[`h_${idx}`]?.zh || sec.heading,
        body: tr.results?.[`b_${idx}`]?.zh || sec.body,
        originalHeading: sec.heading,
        originalBody: sec.body,
      }));
      return {
        ok: true,
        ...base,
        translated: true,
        elapsedMs: tr.elapsedMs || 0,
        sections: translatedSections,
      };
    }
  }

  return { ok: true, ...base, translated: false };
}

// ============================================================================
// v1.1.0 Feature: Privacy-Safe Installed Manifest Export & One-Click Restore
// - NEVER includes githubToken, OS username, absolute local paths, or env/secret values!
// ============================================================================
export const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
const BACKUP_FILE_RE = /^antigravity-market-backup-[A-Za-z0-9_-]+\.json$/;

export function buildPrivacySafeExportManifest() {
  const state = getMarketplaceState();
  const settings = loadSettings();
  const customRepos = loadCustomRepos();

  const installedPlugins = [];
  for (const p of state.plugins || []) {
    if (!p.installed || !p.installedInfo) continue;
    const inst = p.installedInfo;
    if (inst.dir === SELF_PLUGIN_DIR_NAME) continue;
    installedPlugins.push({
      id: p.id,
      dir: inst.dir,
      repo: p.repo || inst.repo || null,
      version: inst.version || null,
      releaseTag: inst.releaseTag || null,
      pinnedRef: inst.pinnedRef || null,
      pinnedRefType: inst.pinnedRefType || null,
      enabled: inst.enabled !== false,
      category: p.category || 'workflow',
    });
  }

  return {
    schemaVersion: 2,
    privacySafe: true,
    excludedSensitiveFields: ['githubToken', 'localPaths', 'envValues', 'credentials'],
    marketVersion: '1.2.0',
    exportedAt: new Date().toISOString(),
    installedPlugins,
    bookmarks: loadBookmarks(),
    versionLocks: loadVersionLocks(),
    customRepos: customRepos.map((c) => ({
      id: c.id,
      repo: c.repo,
      category: c.category || 'workflow',
      titleZh: c.titleZh || c.name || c.repo,
    })),
    preferences: {
      autoMirror: Boolean(settings.autoMirror),
      mirrorPrefix: String(settings.mirrorPrefix || ''),
      autoSyncMinutes: Number(settings.autoSyncMinutes || 30),
      theme: settings.theme || 'auto',
      discoveryIntervalDays: Number(settings.discoveryIntervalDays || DEFAULT_DISCOVERY_INTERVAL_DAYS),
      autoIncludeDiscovered: Boolean(settings.autoIncludeDiscovered),
      showSponsors: settings.showSponsors !== false,
    },
  };
}

export function exportInstalledManifest() {
  ensureStorageDirs();
  mkdirSync(EXPORTS_DIR, { recursive: true });
  const manifest = buildPrivacySafeExportManifest();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `antigravity-market-backup-${stamp}.json`;
  const filePath = path.join(EXPORTS_DIR, filename);
  writeJsonAtomic(filePath, manifest);
  return {
    ok: true,
    filename,
    filePath,
    exportsDir: EXPORTS_DIR,
    pluginCount: manifest.installedPlugins.length,
    customRepoCount: manifest.customRepos.length,
    manifest,
    backups: listExportedBackups().backups,
  };
}

export function listExportedBackups() {
  if (!existsSync(EXPORTS_DIR)) return { ok: true, exportsDir: EXPORTS_DIR, backups: [] };
  const backups = [];
  for (const ent of readdirSync(EXPORTS_DIR, { withFileTypes: true })) {
    if (!ent.isFile() || !BACKUP_FILE_RE.test(ent.name)) continue;
    const full = path.join(EXPORTS_DIR, ent.name);
    const parsed = readJsonSafe(full);
    if (!parsed || typeof parsed !== 'object') continue;
    const st = statSync(full);
    backups.push({
      filename: ent.name,
      exportedAt: parsed.exportedAt || st.mtime.toISOString(),
      pluginCount: Array.isArray(parsed.installedPlugins) ? parsed.installedPlugins.length : 0,
      customRepoCount: Array.isArray(parsed.customRepos) ? parsed.customRepos.length : 0,
      bytes: st.size,
    });
  }
  backups.sort((a, b) => Date.parse(b.exportedAt || '') - Date.parse(a.exportedAt || ''));
  return { ok: true, exportsDir: EXPORTS_DIR, backups: backups.slice(0, 30) };
}

export async function restoreFromManifest({ filename = null, manifestJson = null, installMissing = true } = {}) {
  ensureStorageDirs();
  let manifest = null;
  if (filename) {
    const cleanName = path.basename(String(filename));
    if (!BACKUP_FILE_RE.test(cleanName)) {
      throw new Error('无效的备份文件名');
    }
    const targetPath = path.resolve(EXPORTS_DIR, cleanName);
    if (!isSubPath(targetPath, EXPORTS_DIR) || !existsSync(targetPath)) {
      throw new Error('找不到指定的备份清单文件');
    }
    manifest = readJsonSafe(targetPath);
  } else if (manifestJson && typeof manifestJson === 'object') {
    manifest = manifestJson;
  } else if (typeof manifestJson === 'string' && manifestJson.trim()) {
    try {
      manifest = JSON.parse(manifestJson);
    } catch {
      throw new Error('导入的 JSON 语法无效');
    }
  }
  if (!manifest || !Array.isArray(manifest.installedPlugins)) {
    throw new Error('清单格式无效：缺少 installedPlugins 数组');
  }

  // 1. Restore non-sensitive preferences ONLY (NEVER overwrites local githubToken)
  if (manifest.preferences && typeof manifest.preferences === 'object') {
    const cur = loadSettings();
    saveSettings({
      ...cur,
      autoMirror:
        typeof manifest.preferences.autoMirror === 'boolean' ? manifest.preferences.autoMirror : cur.autoMirror,
      mirrorPrefix:
        typeof manifest.preferences.mirrorPrefix === 'string' ? manifest.preferences.mirrorPrefix : cur.mirrorPrefix,
      autoSyncMinutes: manifest.preferences.autoSyncMinutes ?? cur.autoSyncMinutes,
      theme: manifest.preferences.theme || cur.theme,
      discoveryIntervalDays: manifest.preferences.discoveryIntervalDays ?? cur.discoveryIntervalDays,
      autoIncludeDiscovered:
        typeof manifest.preferences.autoIncludeDiscovered === 'boolean'
          ? manifest.preferences.autoIncludeDiscovered
          : cur.autoIncludeDiscovered,
      showSponsors:
        typeof manifest.preferences.showSponsors === 'boolean'
          ? manifest.preferences.showSponsors
          : cur.showSponsors,
      githubToken: cur.githubToken,
    });
  }

  // 2. Merge custom repos (metadata only, zero pre-download)
  let addedCustom = 0;
  if (Array.isArray(manifest.customRepos) && manifest.customRepos.length > 0) {
    const existing = loadCustomRepos();
    const known = new Set(existing.map((c) => String(c.repo || '').toLowerCase()));
    for (const c of manifest.customRepos) {
      const slug = normalizeRepoSlug(c?.repo);
      if (!slug || known.has(slug.toLowerCase())) continue;
      existing.push({
        id: sanitizePluginDirName(c.id) || sanitizePluginDirName(slug.split('/')[1]),
        repo: slug,
        installDir: sanitizePluginDirName(c.id) || sanitizePluginDirName(slug.split('/')[1]),
        name: slug.split('/')[1],
        titleZh: String(c.titleZh || slug.split('/')[1]),
        category: c.category || 'workflow',
        qualityTier: '自定义',
        editorScore: 84,
        adaptMode: 'skill-bundle',
        officialOrg: false,
        components: [],
        tags: ['备份还原', 'GitHub'],
        summaryZh: `从备份清单还原的自定义插件 (${slug})`,
        reasonZh: '由备份清单还原',
        highlights: [`仓库来源：${slug}`],
      });
      known.add(slug.toLowerCase());
      addedCustom += 1;
    }
    if (addedCustom > 0) saveCustomRepos(existing);
  }

  // 2b. Merge bookmarks & version locks (metadata only, zero pre-download)
  if (Array.isArray(manifest.bookmarks) && manifest.bookmarks.length > 0) {
    const curBm = loadBookmarks();
    const seenBm = new Set(curBm.map((b) => String(b.repo || b.id || '').toLowerCase()));
    let changedBm = false;
    for (const bm of manifest.bookmarks) {
      const slug = normalizeRepoSlug(bm?.repo);
      const bk = (slug || String(bm?.id || '')).toLowerCase();
      if (!bk || seenBm.has(bk)) continue;
      curBm.push({
        id: bm.id || sanitizePluginDirName(slug?.split('/')[1]) || bk,
        repo: slug || null,
        title: String(bm.title || slug || bm.id || '').slice(0, 140),
        description: String(bm.description || '').slice(0, 400),
        category: bm.category || 'workflow',
        stars: Number.isFinite(Number(bm.stars)) ? Number(bm.stars) : null,
        savedAt: bm.savedAt || new Date().toISOString(),
      });
      seenBm.add(bk);
      changedBm = true;
    }
    if (changedBm) saveBookmarks(curBm);
  }
  if (manifest.versionLocks && typeof manifest.versionLocks === 'object') {
    const curLocks = loadVersionLocks();
    let changedLocks = false;
    for (const [lk, lv] of Object.entries(manifest.versionLocks)) {
      if (!lv || typeof lv !== 'object' || curLocks[lk]) continue;
      if (lv.locked === true || lv.skippedRelease) {
        curLocks[lk] = {
          dir: lv.dir || lk,
          locked: Boolean(lv.locked),
          skippedRelease: lv.skippedRelease ? String(lv.skippedRelease).slice(0, 80) : null,
          lockedVersion: lv.lockedVersion ? String(lv.lockedVersion).slice(0, 60) : null,
          lockedAt: lv.lockedAt || new Date().toISOString(),
        };
        changedLocks = true;
      }
    }
    if (changedLocks) saveVersionLocks(curLocks);
  }

  // 3. Install missing plugins on-demand & restore enabled/disabled states
  const currentInstalled = new Map(scanInstalledPlugins().all.map((i) => [i.dir.toLowerCase(), i]));
  const results = [];
  for (const item of manifest.installedPlugins) {
    const dir = sanitizePluginDirName(item?.dir || item?.id);
    const repo = normalizeRepoSlug(item?.repo);
    if (!dir || dir === SELF_PLUGIN_DIR_NAME) continue;
    const already = currentInstalled.get(dir.toLowerCase());
    if (!already && installMissing && repo) {
      try {
        await installOrUpdatePlugin({
          id: item.id || dir,
          repo,
          installDir: dir,
          category: item.category || 'workflow',
          targetRef: item.pinnedRef || null,
          targetRefType: item.pinnedRefType || null,
        });
        if (item.enabled === false) {
          await togglePluginEnabled(dir, false);
        }
        results.push({ dir, repo, status: 'installed', enabled: item.enabled !== false });
      } catch (err) {
        results.push({ dir, repo, status: 'failed', error: err?.message || String(err) });
      }
    } else if (already) {
      if (typeof item.enabled === 'boolean' && already.enabled !== item.enabled && already.location === 'managed') {
        try {
          await togglePluginEnabled(dir, item.enabled);
          results.push({ dir, repo, status: 'toggled', enabled: item.enabled });
        } catch (err) {
          results.push({ dir, repo, status: 'toggle_failed', error: err?.message || String(err) });
        }
      } else {
        results.push({ dir, repo, status: 'already_present', enabled: already.enabled });
      }
    } else {
      results.push({ dir, repo, status: 'skipped' });
    }
  }

  return {
    ok: true,
    addedCustom,
    installedCount: results.filter((r) => r.status === 'installed').length,
    toggledCount: results.filter((r) => r.status === 'toggled').length,
    failedCount: results.filter((r) => r.status === 'failed').length,
    results,
    state: getMarketplaceState(),
  };
}

// ============================================================================
// v1.2.0 Feature 1: Zero-Download Bookmarks / Watchlist (bookmarks.json)
// ============================================================================
export function loadBookmarks() {
  const raw = readJsonSafe(BOOKMARKS_FILE, null);
  if (!raw || !Array.isArray(raw.items)) return [];
  return raw.items.filter((it) => it && typeof it === 'object' && (it.repo || it.id));
}

export function saveBookmarks(items) {
  ensureStorageDirs();
  const safe = (Array.isArray(items) ? items : []).slice(0, 300);
  writeJsonAtomic(BOOKMARKS_FILE, {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    items: safe,
  });
  return safe;
}

export function toggleBookmark({
  id = null,
  repo = null,
  title = '',
  description = '',
  category = 'workflow',
  stars = null,
} = {}) {
  const slug = normalizeRepoSlug(repo);
  const cleanId = id ? String(id).trim() : slug ? sanitizePluginDirName(slug.split('/')[1]) : null;
  if (!slug && !cleanId) {
    throw new Error('缺少有效的插件标识或 GitHub 仓库名');
  }
  const list = loadBookmarks();
  const idx = list.findIndex(
    (b) =>
      (slug && b.repo && String(b.repo).toLowerCase() === slug.toLowerCase()) ||
      (cleanId && b.id && String(b.id).toLowerCase() === cleanId.toLowerCase()),
  );
  let bookmarked = false;
  if (idx >= 0) {
    list.splice(idx, 1);
    bookmarked = false;
  } else {
    list.unshift({
      id: cleanId || slug,
      repo: slug || null,
      title: String(title || slug || cleanId).slice(0, 140),
      description: String(description || '').slice(0, 420),
      category: category || 'workflow',
      stars: stars !== null && stars !== undefined && Number.isFinite(Number(stars)) ? Number(stars) : null,
      savedAt: new Date().toISOString(),
    });
    bookmarked = true;
  }
  saveBookmarks(list);
  return {
    ok: true,
    bookmarked,
    count: list.length,
    state: getMarketplaceState(),
  };
}

// ============================================================================
// v1.2.0 Feature 2: Version Lock / Skip Specific Release (version-locks.json)
// ============================================================================
export function loadVersionLocks() {
  const raw = readJsonSafe(VERSION_LOCKS_FILE, null);
  if (!raw || typeof raw !== 'object' || !raw.locks || typeof raw.locks !== 'object') return {};
  return raw.locks;
}

export function saveVersionLocks(locks) {
  ensureStorageDirs();
  writeJsonAtomic(VERSION_LOCKS_FILE, {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    locks: locks && typeof locks === 'object' ? locks : {},
  });
  return locks;
}

export function setPluginVersionLock({
  dir = null,
  id = null,
  repo = null,
  locked = false,
  skippedRelease = null,
  lockedVersion = null,
} = {}) {
  const cleanDir = dir ? sanitizePluginDirName(dir) : null;
  const slug = normalizeRepoSlug(repo);
  const key = String(cleanDir || id || slug || '').trim().toLowerCase();
  if (!key) throw new Error('缺少有效的插件标识');

  const locks = loadVersionLocks();
  const cleanSkip = skippedRelease ? String(skippedRelease).trim().slice(0, 80) : null;

  if (!locked && !cleanSkip) {
    delete locks[key];
    if (id) delete locks[String(id).toLowerCase()];
    if (slug) delete locks[slug.toLowerCase()];
  } else {
    locks[key] = {
      dir: cleanDir || key,
      id: id || null,
      repo: slug || null,
      locked: Boolean(locked),
      skippedRelease: cleanSkip,
      lockedVersion: lockedVersion ? String(lockedVersion).trim().slice(0, 60) : null,
      lockedAt: new Date().toISOString(),
    };
  }
  saveVersionLocks(locks);
  return {
    ok: true,
    key,
    lock: locks[key] || null,
    state: getMarketplaceState(),
  };
}

// ============================================================================
// v1.2.0 Feature 3: Static Multi-Plugin Conflict Radar (Read-Only inside PLUGINS_DIR)
// ============================================================================
function extractSkillFrontmatterName(mdPath, fallbackName) {
  try {
    const head = readFileSync(mdPath, 'utf8').slice(0, 1200);
    const fm = head.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
    if (fm) {
      const nm = fm[1].match(/^\s*name\s*:\s*["']?([^"'\r\n#]+?)["']?\s*$/m);
      if (nm && nm[1].trim()) return nm[1].trim();
    }
  } catch {
    /* fallback */
  }
  return fallbackName;
}

export function scanPluginConflicts() {
  const installed = scanInstalledPlugins();
  const enabledPlugins = installed.managed.filter((p) => p.enabled !== false);

  const skillOwners = new Map();
  const mcpOwners = new Map();
  const portOwners = new Map();
  const routingRulePlugins = [];
  const ruleFileOwners = new Map();
  let totalGlobalRules = 0;
  let totalGlobalRulesBytes = 0;

  for (const p of enabledPlugins) {
    const pluginDir = p.fullPath;
    if (!pluginDir || !existsSync(pluginDir)) continue;
    const displayName = p.displayName || p.name || p.dir;

    const skillsDir = path.join(pluginDir, 'skills');
    if (existsSync(skillsDir)) {
      try {
        const st = lstatSync(skillsDir);
        if (st.isDirectory() && !st.isSymbolicLink()) {
          for (const ent of readdirSync(skillsDir, { withFileTypes: true })) {
            if (!ent.isDirectory()) continue;
            const mdPath = path.join(skillsDir, ent.name, 'SKILL.md');
            if (!existsSync(mdPath)) continue;
            const rawName = extractSkillFrontmatterName(mdPath, ent.name);
            const k = rawName.toLowerCase();
            if (!skillOwners.has(k)) skillOwners.set(k, []);
            skillOwners.get(k).push({ dir: p.dir, displayName, rawName });
          }
        }
      } catch {
        /* ignore */
      }
    }

    const mcpCfg = readJsonSafe(path.join(pluginDir, 'mcp_config.json')) || readJsonSafe(path.join(pluginDir, 'mcp.json'));
    if (mcpCfg?.mcpServers && typeof mcpCfg.mcpServers === 'object') {
      for (const srvName of Object.keys(mcpCfg.mcpServers)) {
        const k = String(srvName || '').trim().toLowerCase();
        if (!k) continue;
        if (!mcpOwners.has(k)) mcpOwners.set(k, []);
        mcpOwners.get(k).push({ dir: p.dir, displayName, rawName: srvName });
      }
    }

    const scDir = path.join(pluginDir, 'sidecars');
    if (existsSync(scDir)) {
      try {
        const st = lstatSync(scDir);
        if (st.isDirectory() && !st.isSymbolicLink()) {
          for (const ent of readdirSync(scDir, { withFileTypes: true })) {
            if (!ent.isDirectory()) continue;
            const scJson = readJsonSafe(path.join(scDir, ent.name, 'sidecar.json'));
            const rawPort = Number(scJson?.port || scJson?.defaultPort || scJson?.webPort || 0);
            if (Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65536) {
              if (!portOwners.has(rawPort)) portOwners.set(rawPort, []);
              portOwners.get(rawPort).push({ dir: p.dir, displayName, sidecar: ent.name });
            }
          }
        }
      } catch {
        /* ignore */
      }
    }

    const rulesDir = path.join(pluginDir, 'rules');
    if (existsSync(rulesDir)) {
      try {
        const st = lstatSync(rulesDir);
        if (st.isDirectory() && !st.isSymbolicLink()) {
          const matchedSignals = new Set();
          for (const ent of readdirSync(rulesDir, { withFileTypes: true })) {
            if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.md')) continue;
            const fp = path.join(rulesDir, ent.name);
            const fst = lstatSync(fp);
            if (fst.isSymbolicLink()) continue;
            totalGlobalRules += 1;
            totalGlobalRulesBytes += fst.size;
            const fnLower = ent.name.toLowerCase();
            if (fnLower !== 'agents.md') {
              if (!ruleFileOwners.has(fnLower)) ruleFileOwners.set(fnLower, []);
              ruleFileOwners.get(fnLower).push({ dir: p.dir, displayName });
            }
            const content = readFileSync(fp, 'utf8').slice(0, 12_000);
            if (/batch_search|quick_outline|read_slices|apply_edits/i.test(content)) matchedSignals.add('agy-fast 批处理/大纲路由');
            if (/ctx_search|ctx_execute|context-mode|PreToolUse/i.test(content)) matchedSignals.add('context-mode 截断与检索路由');
            if (/tokless\s+skeleton|tokless\s+slice/i.test(content)) matchedSignals.add('tokless 骨架/切片读取路由');
          }
          if (matchedSignals.size >= 1) {
            routingRulePlugins.push({
              dir: p.dir,
              displayName,
              signals: [...matchedSignals],
            });
          }
        }
      } catch {
        /* ignore */
      }
    }
  }

  const conflicts = [];

  for (const [, owners] of skillOwners.entries()) {
    const uniqDirs = [...new Map(owners.map((o) => [o.dir, o])).values()];
    if (uniqDirs.length > 1) {
      conflicts.push({
        id: `skill:${owners[0].rawName.toLowerCase()}`,
        type: 'skill_collision',
        severity: 'error',
        title: `同名 Skill 冲突：「${owners[0].rawName}」`,
        detail: `共有 ${uniqDirs.length} 个已启用插件声明了同名技能「${owners[0].rawName}」，后加载的插件会静默覆盖前者。建议只保留其中一个启用。`,
        plugins: uniqDirs.map((o) => ({ dir: o.dir, displayName: o.displayName })),
      });
    }
  }

  for (const [, owners] of mcpOwners.entries()) {
    const uniqDirs = [...new Map(owners.map((o) => [o.dir, o])).values()];
    if (uniqDirs.length > 1) {
      conflicts.push({
        id: `mcp:${owners[0].rawName.toLowerCase()}`,
        type: 'mcp_collision',
        severity: 'error',
        title: `同名 MCP 服务冲突：「${owners[0].rawName}」`,
        detail: `共有 ${uniqDirs.length} 个已启用插件声明了相同 MCP 服务名「${owners[0].rawName}」，可能导致工具路由混乱或其中一个启动异常。`,
        plugins: uniqDirs.map((o) => ({ dir: o.dir, displayName: o.displayName })),
      });
    }
  }

  for (const [portNum, owners] of portOwners.entries()) {
    const uniqDirs = [...new Map(owners.map((o) => [o.dir, o])).values()];
    if (uniqDirs.length > 1) {
      conflicts.push({
        id: `port:${portNum}`,
        type: 'port_collision',
        severity: 'error',
        title: `Sidecar 固定端口冲突：:${portNum}`,
        detail: `${uniqDirs.map((o) => o.displayName).join(' 与 ')} 均声明了固定端口 ${portNum}，同时启用会导致后启动者端口占用失败（EADDRINUSE）。`,
        plugins: uniqDirs.map((o) => ({ dir: o.dir, displayName: o.displayName })),
      });
    }
  }

  if (routingRulePlugins.length >= 2) {
    conflicts.push({
      id: 'rules:tool-routing-competition',
      type: 'rule_competition',
      severity: 'warn',
      title: `常驻工具路由规则重叠（${routingRulePlugins.length} 个插件同时约束读文件/搜索方式）`,
      detail: `${routingRulePlugins.map((r) => `${r.displayName}（${r.signals.join('/')}）`).join('；')} 同时向每次对话注入了强约束的读文件/检索规范，容易互相竞争并额外消耗上下文预算。若不需要同时启用，建议停用其中一个。`,
      plugins: routingRulePlugins.map((r) => ({ dir: r.dir, displayName: r.displayName })),
    });
  }

  for (const [fnLower, owners] of ruleFileOwners.entries()) {
    const uniqDirs = [...new Map(owners.map((o) => [o.dir, o])).values()];
    if (uniqDirs.length > 1) {
      conflicts.push({
        id: `rulefile:${fnLower}`,
        type: 'rule_filename_collision',
        severity: 'warn',
        title: `同名规则文件：「${fnLower}」`,
        detail: `${uniqDirs.map((o) => o.displayName).join('、')} 均包含 rules/${fnLower}，建议确认两者指令是否重复。`,
        plugins: uniqDirs.map((o) => ({ dir: o.dir, displayName: o.displayName })),
      });
    }
  }

  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    enabledPluginsScanned: enabledPlugins.length,
    totalGlobalRules,
    totalGlobalRulesKb: Math.round((totalGlobalRulesBytes / 1024) * 10) / 10,
    conflictCount: conflicts.length,
    errorCount: conflicts.filter((c) => c.severity === 'error').length,
    warnCount: conflicts.filter((c) => c.severity === 'warn').length,
    conflicts,
  };
}

// ============================================================================
// v1.2.0 Feature 4: Ultra-Cautious Cross-Platform Storage Inspector & 2-Step Cleaner
// - Strictly confined to PLUGINS_DIR (READ-ONLY) and DATA_DIR whitelisted buckets.
// - NEVER follows symlinks; NEVER deletes installed plugins, node_modules, settings,
//   bookmarks, version-locks, custom-repos, discovered-plugins, or newest 3 backups.
// ============================================================================
const PROTECTED_DATA_BASENAMES = new Set([
  'settings.json',
  'custom-repos.json',
  'discovered-plugins.json',
  'bookmarks.json',
  'version-locks.json',
  'route-health.json',
  'runtime-health-cache.json',
  'pending-cleanup.json',
  'sponsors-cache.json',
]);

const STALE_STAGING_AGE_MS = 10 * 60 * 1000;
const KEEP_LATEST_BACKUPS_MIN = 3;

function calcPathStatsNoSymlink(targetPath, maxDepth = 12, depth = 0) {
  if (!targetPath || depth > maxDepth || !existsSync(targetPath)) {
    return { bytes: 0, files: 0, dirs: 0 };
  }
  let st;
  try {
    st = lstatSync(targetPath);
  } catch {
    return { bytes: 0, files: 0, dirs: 0 };
  }
  if (st.isSymbolicLink()) return { bytes: 0, files: 0, dirs: 0 };
  if (st.isFile()) return { bytes: st.size, files: 1, dirs: 0 };
  if (!st.isDirectory()) return { bytes: 0, files: 0, dirs: 0 };

  let bytes = 0;
  let files = 0;
  let dirs = 1;
  try {
    for (const ent of readdirSync(targetPath, { withFileTypes: true })) {
      const child = path.join(targetPath, ent.name);
      const sub = calcPathStatsNoSymlink(child, maxDepth, depth + 1);
      bytes += sub.bytes;
      files += sub.files;
      dirs += sub.dirs;
    }
  } catch {
    /* skip */
  }
  return { bytes, files, dirs };
}

function assertStrictlyCleanableDataPath(targetPath) {
  const resolved = path.resolve(String(targetPath || ''));
  if (!isSubPath(resolved, DATA_DIR)) {
    throw new Error(`安全拦截：路径越出市场数据目录 (${resolved})`);
  }
  const rel = path.relative(path.resolve(DATA_DIR), resolved);
  const topSeg = rel.split(path.sep)[0].toLowerCase();
  if (
    !topSeg ||
    PROTECTED_DATA_BASENAMES.has(topSeg) ||
    PROTECTED_DATA_BASENAMES.has(path.basename(resolved).toLowerCase())
  ) {
    throw new Error(`安全拦截：受保护的核心配置文件不可清理 (${topSeg})`);
  }
  if (existsSync(resolved)) {
    const st = lstatSync(resolved);
    if (st.isSymbolicLink()) {
      throw new Error(`安全拦截：拒绝删除符号链接目标 (${resolved})`);
    }
  }
  return resolved;
}

function collectCleanupCandidatesForCategory(categoryId) {
  const now = Date.now();
  const items = [];
  let blockedReason = null;

  if (categoryId === 'stale_staging') {
    if (inFlightInstalls.size > 0) {
      blockedReason = '当前有插件正在下载安装，已自动锁定 staging 暂存区，防止误删。';
      return { items, blockedReason };
    }
    if (existsSync(STAGING_DIR)) {
      for (const ent of readdirSync(STAGING_DIR, { withFileTypes: true })) {
        const full = path.join(STAGING_DIR, ent.name);
        try {
          const st = lstatSync(full);
          if (st.isSymbolicLink()) continue;
          if (now - st.mtimeMs < STALE_STAGING_AGE_MS) continue;
          const stats = calcPathStatsNoSymlink(full);
          items.push({
            path: full,
            relPath: path.relative(DATA_DIR, full),
            bytes: stats.bytes,
            files: stats.files,
            isDir: st.isDirectory(),
          });
        } catch {
          /* skip */
        }
      }
    }
    return { items, blockedReason };
  }

  if (categoryId === 'npm_cache') {
    if (inFlightDepInstalls.size > 0) {
      blockedReason = '当前正在执行依赖安装，已自动锁定 npm-cache，防止误删。';
      return { items, blockedReason };
    }
    if (existsSync(NPM_CACHE_DIR)) {
      const st = lstatSync(NPM_CACHE_DIR);
      if (!st.isSymbolicLink() && st.isDirectory()) {
        for (const ent of readdirSync(NPM_CACHE_DIR, { withFileTypes: true })) {
          const full = path.join(NPM_CACHE_DIR, ent.name);
          const est = lstatSync(full);
          if (est.isSymbolicLink()) continue;
          const stats = calcPathStatsNoSymlink(full);
          items.push({
            path: full,
            relPath: path.relative(DATA_DIR, full),
            bytes: stats.bytes,
            files: stats.files,
            isDir: est.isDirectory(),
          });
        }
      }
    }
    return { items, blockedReason };
  }

  if (categoryId === 'pending_cleanup') {
    const raw = readJsonSafe(PENDING_CLEANUP_FILE, null);
    const paths = Array.isArray(raw) ? raw : Array.isArray(raw?.paths) ? raw.paths : [];
    for (const p of paths) {
      if (!isSafeCleanupTarget(p) || !existsSync(p)) continue;
      try {
        const st = lstatSync(p);
        if (st.isSymbolicLink()) continue;
        const stats = calcPathStatsNoSymlink(p);
        items.push({
          path: p,
          relPath: path.relative(WORKSPACE_ROOT, p),
          bytes: stats.bytes,
          files: stats.files,
          isDir: st.isDirectory(),
          viaPendingSweep: true,
        });
      } catch {
        /* skip */
      }
    }
    return { items, blockedReason };
  }

  if (categoryId === 'old_exports') {
    const allBackups = listExportedBackups().backups || [];
    const older = allBackups.slice(KEEP_LATEST_BACKUPS_MIN);
    for (const b of older) {
      const full = path.join(EXPORTS_DIR, b.filename);
      if (!existsSync(full)) continue;
      const st = lstatSync(full);
      if (st.isSymbolicLink() || !st.isFile()) continue;
      items.push({
        path: full,
        relPath: path.relative(DATA_DIR, full),
        bytes: st.size,
        files: 1,
        isDir: false,
      });
    }
    return { items, blockedReason };
  }

  if (categoryId === 'github_cache') {
    if (existsSync(CACHE_FILE)) {
      const st = lstatSync(CACHE_FILE);
      if (!st.isSymbolicLink() && st.isFile()) {
        items.push({
          path: CACHE_FILE,
          relPath: path.basename(CACHE_FILE),
          bytes: st.size,
          files: 1,
          isDir: false,
        });
      }
    }
    return { items, blockedReason };
  }

  if (categoryId === 'translations_cache') {
    if (existsSync(TRANSLATIONS_CACHE_FILE)) {
      const st = lstatSync(TRANSLATIONS_CACHE_FILE);
      if (!st.isSymbolicLink() && st.isFile()) {
        items.push({
          path: TRANSLATIONS_CACHE_FILE,
          relPath: path.basename(TRANSLATIONS_CACHE_FILE),
          bytes: st.size,
          files: 1,
          isDir: false,
        });
      }
    }
    return { items, blockedReason };
  }

  throw new Error(`不支持的清理类别：${String(categoryId || '')}`);
}

const CLEANUP_CATEGORY_META = [
  {
    id: 'stale_staging',
    tier: 'safe',
    label: '过期暂存解压目录 (staging/)',
    desc: '仅清理超过 10 分钟未动过的孤儿临时解压目录；安装进行中自动锁定跳过。',
    defaultChecked: true,
  },
  {
    id: 'pending_cleanup',
    tier: 'safe',
    label: '延迟清理队列中的旧版残余',
    desc: '尝试清理此前因系统文件锁暂留的旧版本废弃文件。',
    defaultChecked: true,
  },
  {
    id: 'npm_cache',
    tier: 'safe',
    label: 'npm 下载缓存 (npm-cache/)',
    desc: '纯下载缓存，清理绝不影响任何已安装插件的 node_modules 运行。',
    defaultChecked: true,
  },
  {
    id: 'old_exports',
    tier: 'rebuildable',
    label: '历史旧备份清单（强制保留最新 3 份）',
    desc: '仅清理超过最新 3 份之外的更早导出备份文件。',
    defaultChecked: false,
  },
  {
    id: 'github_cache',
    tier: 'rebuildable',
    label: 'GitHub 星数与元数据缓存 (github-cache.json)',
    desc: '可重建缓存，清理后点一次「同步」即可重新拉取。',
    defaultChecked: false,
  },
  {
    id: 'translations_cache',
    tier: 'rebuildable',
    label: '动态英文翻译缓存 (translations-cache.json)',
    desc: '仅清除动态仓库译文缓存；内置精校译文不受影响。',
    defaultChecked: false,
  },
];

export function inspectWorkspaceStorage() {
  ensureStorageDirs();
  const installed = scanInstalledPlugins();
  const pluginsBreakdown = [];
  let totalPluginsBytes = 0;

  for (const p of installed.managed) {
    const fullStats = calcPathStatsNoSymlink(p.fullPath);
    const nmPath = path.join(p.fullPath, 'node_modules');
    const nmStats = existsSync(nmPath) ? calcPathStatsNoSymlink(nmPath) : { bytes: 0, files: 0 };
    totalPluginsBytes += fullStats.bytes;
    pluginsBreakdown.push({
      dir: p.dir,
      displayName: p.displayName || p.name || p.dir,
      version: p.version || null,
      enabled: p.enabled !== false,
      isSelf: Boolean(p.isSelf),
      bytes: fullStats.bytes,
      files: fullStats.files,
      nodeModulesBytes: nmStats.bytes,
    });
  }
  pluginsBreakdown.sort((a, b) => b.bytes - a.bytes);

  const totalDataStats = calcPathStatsNoSymlink(DATA_DIR);
  const categories = CLEANUP_CATEGORY_META.map((meta) => {
    const { items, blockedReason } = collectCleanupCandidatesForCategory(meta.id);
    const bytes = items.reduce((s, it) => s + it.bytes, 0);
    const files = items.reduce((s, it) => s + it.files, 0);
    return {
      ...meta,
      bytes,
      files,
      itemCount: items.length,
      blockedReason,
      samplePaths: items.slice(0, 6).map((it) => it.relPath),
    };
  });

  const safeReclaimableBytes = categories
    .filter((c) => c.tier === 'safe' && !c.blockedReason)
    .reduce((s, c) => s + c.bytes, 0);
  const allReclaimableBytes = categories
    .filter((c) => !c.blockedReason)
    .reduce((s, c) => s + c.bytes, 0);

  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    workspaceRoot: WORKSPACE_ROOT,
    pluginsDir: PLUGINS_DIR,
    dataDir: DATA_DIR,
    totalPluginsBytes,
    totalDataBytes: totalDataStats.bytes,
    totalWorkspaceBytes: totalPluginsBytes + totalDataStats.bytes,
    safeReclaimableBytes,
    allReclaimableBytes,
    pluginsBreakdown,
    categories,
    protectedSummary:
      '永久受保护（严禁瘦身删除）：全部已安装插件与 node_modules、设置与 Token、收藏夹、版本锁定、自定义仓库、动态发现记录及最新 3 份导出备份。',
  };
}

export function previewStorageCleanup({ categories = [] } = {}) {
  const validIds = new Set(CLEANUP_CATEGORY_META.map((m) => m.id));
  const selected = [...new Set((Array.isArray(categories) ? categories : []).map(String))].filter((id) =>
    validIds.has(id),
  );
  const plan = [];
  const blocked = [];
  let totalBytes = 0;
  let totalFiles = 0;

  for (const catId of selected) {
    const meta = CLEANUP_CATEGORY_META.find((m) => m.id === catId);
    const { items, blockedReason } = collectCleanupCandidatesForCategory(catId);
    if (blockedReason) {
      blocked.push({ id: catId, label: meta.label, reason: blockedReason });
      continue;
    }
    for (const it of items) {
      if (!it.viaPendingSweep) {
        assertStrictlyCleanableDataPath(it.path);
      }
      plan.push({ categoryId: catId, categoryLabel: meta.label, ...it });
      totalBytes += it.bytes;
      totalFiles += it.files;
    }
  }

  return {
    ok: true,
    selectedCategories: selected,
    itemCount: plan.length,
    totalBytes,
    totalFiles,
    blocked,
    items: plan.slice(0, 60).map((it) => ({
      categoryId: it.categoryId,
      categoryLabel: it.categoryLabel,
      relPath: it.relPath,
      bytes: it.bytes,
      files: it.files,
      isDir: it.isDir,
    })),
  };
}

export function executeStorageCleanup({ categories = [], confirm = false } = {}) {
  if (confirm !== true) {
    throw new Error('安全拦截：必须经过预演确认（confirm: true）才能执行清理');
  }
  const validIds = new Set(CLEANUP_CATEGORY_META.map((m) => m.id));
  const rawCats = Array.isArray(categories) ? categories : [];
  const unknown = rawCats.filter((id) => !validIds.has(String(id)));
  if (unknown.length > 0) {
    throw new Error(`安全拦截：包含未授权的清理类别 (${unknown.join(', ')})`);
  }
  const selected = [...new Set(rawCats.map(String))];
  if (selected.length === 0) {
    throw new Error('请至少勾选一项可清理类别');
  }

  const deleted = [];
  const skipped = [];
  let freedBytes = 0;
  let freedFiles = 0;

  for (const catId of selected) {
    const { items, blockedReason } = collectCleanupCandidatesForCategory(catId);
    if (blockedReason) {
      skipped.push({ categoryId: catId, reason: blockedReason });
      continue;
    }
    if (catId === 'pending_cleanup') {
      const beforeBytes = items.reduce((s, it) => s + it.bytes, 0);
      const beforeFiles = items.reduce((s, it) => s + it.files, 0);
      const swept = sweepPendingCleanups();
      if (swept.removed > 0) {
        freedBytes += beforeBytes;
        freedFiles += beforeFiles;
        deleted.push({ categoryId: catId, relPath: `pending-cleanup (${swept.removed} 项)`, bytes: beforeBytes });
      }
      continue;
    }

    for (const it of items) {
      try {
        const verified = assertStrictlyCleanableDataPath(it.path);
        rmSync(verified, { recursive: it.isDir, force: true });
        if (!existsSync(verified)) {
          freedBytes += it.bytes;
          freedFiles += it.files;
          deleted.push({ categoryId: catId, relPath: it.relPath, bytes: it.bytes });
        } else {
          skipped.push({ categoryId: catId, relPath: it.relPath, reason: '文件正被占用，已跳过' });
        }
      } catch (err) {
        skipped.push({ categoryId: catId, relPath: it.relPath, reason: err?.message || String(err) });
      }
    }
  }

  return {
    ok: true,
    deletedCount: deleted.length,
    skippedCount: skipped.length,
    freedBytes,
    freedFiles,
    deleted,
    skipped,
    storage: inspectWorkspaceStorage(),
    state: getMarketplaceState(),
  };
}
