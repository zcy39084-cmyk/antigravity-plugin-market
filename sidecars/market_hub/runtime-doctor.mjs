// Antigravity Plugin Market — Cross-Platform Runtime Health Detection & Live Refresh Engine
// Zero external dependencies. Supports Windows, macOS, and Linux.
// Detects "looks enabled, actually not active / no reaction" across Antigravity plugins:
//   1. Registry & Manifest layer (~/.gemini/config/plugins.json, plugin.json, duplicate shadow, read-only config.json)
//   2. Entrypoints & Dependencies layer (mcp_config.json / mcp.json, sidecars, hooks.json, package.json node_modules)
//   3. Antigravity Language Server live layer (GetAllPlugins, GetMcpServerStates, RefreshMcpServers when LS env present)
//   4. MCP tool schema cache layer (~/.gemini/antigravity/mcp/<dir>_<server>/)
//   5. Sidecar process liveness, HTTP health, error log & stale-code detection

import { execFile } from 'node:child_process';
import {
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
import {
  DATA_DIR,
  getAntigravityDataDir,
  getGeminiConfigDir,
  getHomeDir,
  getNativePluginsDir,
  IS_CUSTOM_PLUGINS_ROOT,
  isSamePath,
  isSubPath,
  normalizePathForCompare,
  PLUGINS_DIR,
  SELF_PLUGIN_DIR_NAME,
} from './storage-paths.mjs';

export { getAntigravityDataDir, getGeminiConfigDir };

const HEALTH_CACHE_FILE = path.join(DATA_DIR, 'runtime-health-cache.json');
const HUB_META_FILENAME = '.agy-hub-meta.json';
const DISABLED_MANIFEST_SUFFIX = '.agy-disabled';
const MANIFEST_REL_PATHS = [
  ['plugin.json'],
  ['.antigravity-plugin', 'plugin.json'],
  ['.gemini-plugin', 'plugin.json'],
];

const FATAL_LOG_PATTERNS = [
  /SyntaxError:/i,
  /ERR_MODULE_NOT_FOUND/i,
  /Cannot find module/i,
  /Cannot find package/i,
  /ReferenceError:/i,
  /EADDRINUSE/i,
  /UnhandledPromiseRejection/i,
  /Uncaught\s+\w*Error/i,
];

let lastAuditMemory = null;

function getPluginsJsonPath() {
  return path.join(getGeminiConfigDir(), 'plugins.json');
}

function getConfigJsonPath() {
  return path.join(getGeminiConfigDir(), 'config.json');
}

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

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function readPluginManifestInfo(pluginDir) {
  for (const segs of MANIFEST_REL_PATHS) {
    const activeP = path.join(pluginDir, ...segs);
    if (existsSync(activeP)) {
      const parsed = readJsonSafe(activeP, null);
      return {
        manifest: parsed,
        manifestPath: activeP,
        manifestBroken: parsed === null,
        disabledByHub: false,
      };
    }
  }
  for (const segs of MANIFEST_REL_PATHS) {
    const disabledP = `${path.join(pluginDir, ...segs)}${DISABLED_MANIFEST_SUFFIX}`;
    if (existsSync(disabledP)) {
      const parsed = readJsonSafe(disabledP, null);
      return {
        manifest: parsed,
        manifestPath: disabledP,
        manifestBroken: parsed === null,
        disabledByHub: true,
      };
    }
  }
  return { manifest: null, manifestPath: null, manifestBroken: false, disabledByHub: false };
}

// Strictly READ-ONLY check of ~/.gemini/config/config.json `plugins` map
function readNativePluginOverrides() {
  const cfg = readJsonSafe(getConfigJsonPath(), null);
  const map = cfg?.plugins && typeof cfg.plugins === 'object' ? cfg.plugins : {};
  const out = Object.create(null);
  for (const [k, v] of Object.entries(map)) {
    if (v && typeof v === 'object' && typeof v.enabled === 'boolean') {
      out[k.toLowerCase()] = v.enabled;
    }
  }
  return out;
}

// ---------- Layer 1: plugins.json Registry Verification & Auto-Fix ----------

export function inspectPluginsJsonRegistry() {
  const pluginsJsonPath = getPluginsJsonPath();
  const exists = existsSync(pluginsJsonPath);
  const parsed = exists ? readJsonSafe(pluginsJsonPath, null) : null;
  const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
  const managedNorm = normalizePathForCompare(PLUGINS_DIR);
  const nativeNorm = normalizePathForCompare(getNativePluginsDir());

  // When using Antigravity's native ~/.gemini/config/plugins directory, Antigravity discovers it automatically
  const registeredInJson = entries.some((ent) => {
    const rawPath = typeof ent === 'string' ? ent : ent?.path;
    return rawPath && normalizePathForCompare(rawPath) === managedNorm;
  });
  const pluginsDirRegistered = !IS_CUSTOM_PLUGINS_ROOT || registeredInJson;

  const extraRoots = [];
  const seen = new Set([managedNorm, nativeNorm]);
  for (const ent of entries) {
    const rawPath = typeof ent === 'string' ? ent : ent?.path;
    if (!rawPath) continue;
    const resolved =
      rawPath.startsWith('~/') || rawPath.startsWith('~\\')
        ? path.join(getHomeDir(), rawPath.slice(2))
        : path.resolve(rawPath);
    const norm = normalizePathForCompare(resolved);
    if (!seen.has(norm) && existsSync(resolved)) {
      seen.add(norm);
      extraRoots.push(resolved);
    }
  }

  return {
    pluginsJsonPath,
    exists,
    validJson: !exists || parsed !== null,
    pluginsDir: PLUGINS_DIR,
    isCustomPluginsRoot: IS_CUSTOM_PLUGINS_ROOT,
    pluginsDirRegistered,
    entryCount: entries.length,
    extraRoots,
  };
}

export function ensurePluginsJsonRegistered() {
  const pluginsJsonPath = getPluginsJsonPath();
  if (!IS_CUSTOM_PLUGINS_ROOT) {
    return { ok: true, changed: false, pluginsJsonPath, nativeDefault: true };
  }
  const existing = existsSync(pluginsJsonPath) ? readJsonSafe(pluginsJsonPath, null) : null;
  if (existsSync(pluginsJsonPath) && existing === null) {
    throw new Error(`无法自动修复：${pluginsJsonPath} JSON 语法损坏，请先检查文件格式`);
  }
  const base = existing && typeof existing === 'object' ? { ...existing } : {};
  const entries = Array.isArray(base.entries) ? [...base.entries] : [];
  const managedNorm = normalizePathForCompare(PLUGINS_DIR);
  const already = entries.some((ent) => {
    const rawPath = typeof ent === 'string' ? ent : ent?.path;
    return rawPath && normalizePathForCompare(rawPath) === managedNorm;
  });
  if (already) {
    return { ok: true, changed: false, pluginsJsonPath };
  }
  const posixPath = PLUGINS_DIR.replace(/\\/g, '/');
  entries.unshift({ path: posixPath });
  base.entries = entries;
  writeJsonAtomic(pluginsJsonPath, base);
  return { ok: true, changed: true, pluginsJsonPath, addedPath: posixPath };
}

// ---------- Layer 3: Official Antigravity Language Server RPC (when env available) ----------

function getLsCredentials() {
  const addr = String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (!addr || !csrf) return null;
  return { addr, csrf };
}

async function callLsRpc(method, body = {}, timeoutMs = 2500) {
  const creds = getLsCredentials();
  if (!creds) return null;
  const res = await fetchWithTimeout(
    `http://${creds.addr}/exa.language_server_pb.LanguageServerService/${method}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': creds.csrf,
      },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
  if (!res.ok) {
    throw new Error(`LS ${method} HTTP ${res.status}`);
  }
  return res.json();
}

function uriOrPathToFsPath(rawUri) {
  const str = String(rawUri || '').trim();
  if (!str) return '';
  if (str.startsWith('file://')) {
    try {
      return fileURLToPath(str);
    } catch {
      const stripped = decodeURIComponent(str.replace(/^file:\/\//i, ''));
      return process.platform === 'win32' && /^\/[A-Za-z]:/.test(stripped)
        ? stripped.slice(1)
        : stripped;
    }
  }
  return str;
}

export async function queryLanguageServerState() {
  const creds = getLsCredentials();
  if (!creds) {
    return {
      available: false,
      reason: 'no_ls_env',
      pluginsByDir: new Map(),
      pluginsByPath: new Map(),
      mcpByPluginPath: new Map(),
      mcpByServerName: new Map(),
    };
  }
  try {
    const [pluginsRes, mcpRes] = await Promise.all([
      callLsRpc('GetAllPlugins', {}, 3000).catch(() => null),
      callLsRpc('GetMcpServerStates', {}, 3000).catch(() => null),
    ]);
    const pluginsByDir = new Map();
    const pluginsByPath = new Map();
    for (const p of Array.isArray(pluginsRes?.plugins) ? pluginsRes.plugins : []) {
      const fsPath = uriOrPathToFsPath(p.path);
      const normPath = normalizePathForCompare(fsPath);
      const dirName = fsPath.split(/[/\\]/).filter(Boolean).pop() || String(p.name || '');
      const summary = {
        name: p.name || dirName,
        dir: dirName,
        path: fsPath,
        disabled: Boolean(p.disabled),
        isGlobal: Boolean(p.isGlobal),
        skillsCount: Array.isArray(p.skills) ? p.skills.length : 0,
        mcpCount: Array.isArray(p.mcpServers) ? p.mcpServers.length : 0,
        sidecarsCount: Array.isArray(p.sidecars) ? p.sidecars.length : 0,
        hasHooks: Boolean(p.hooksJson && String(p.hooksJson).trim().length > 0),
      };
      if (dirName) pluginsByDir.set(dirName.toLowerCase(), summary);
      if (normPath) pluginsByPath.set(normPath, summary);
    }

    const mcpByPluginPath = new Map();
    const mcpByServerName = new Map();
    for (const st of Array.isArray(mcpRes?.states) ? mcpRes.states : []) {
      const spec = st.spec || {};
      const serverName = String(spec.serverName || '').trim();
      const pluginRoot = spec.pluginRoot ? normalizePathForCompare(uriOrPathToFsPath(spec.pluginRoot)) : '';
      const rec = {
        serverName,
        originalServerName: spec.originalServerName || '',
        pluginName: spec.pluginName || '',
        pluginRoot: spec.pluginRoot || '',
        status: st.status || 'UNKNOWN',
        toolsCount: Array.isArray(st.tools) ? st.tools.length : 0,
        toolNames: Array.isArray(st.tools) ? st.tools.map((t) => t.name).filter(Boolean) : [],
        error: st.error || null,
        authUrl: st.authUrl || null,
      };
      if (serverName) mcpByServerName.set(serverName.toLowerCase(), rec);
      if (pluginRoot) {
        const list = mcpByPluginPath.get(pluginRoot) || [];
        list.push(rec);
        mcpByPluginPath.set(pluginRoot, list);
      }
    }

    return {
      available: Boolean(pluginsRes || mcpRes),
      reason: pluginsRes || mcpRes ? 'ok' : 'rpc_failed',
      pluginsByDir,
      pluginsByPath,
      mcpByPluginPath,
      mcpByServerName,
    };
  } catch (err) {
    return {
      available: false,
      reason: err?.message || 'ls_error',
      pluginsByDir: new Map(),
      pluginsByPath: new Map(),
      mcpByPluginPath: new Map(),
      mcpByServerName: new Map(),
    };
  }
}

export async function refreshMcpServersLive(serverNames = []) {
  const creds = getLsCredentials();
  const uniqueSafe = [
    ...new Set(
      (serverNames || []).filter(
        (n) => typeof n === 'string' && n.trim().length > 0 && !n.startsWith(`${SELF_PLUGIN_DIR_NAME}_`),
      ),
    ),
  ];
  if (!creds || uniqueSafe.length === 0) {
    return { attempted: false, refreshed: [], failed: [], lsAvailable: Boolean(creds) };
  }
  const refreshed = [];
  const failed = [];
  for (const serverName of uniqueSafe) {
    try {
      await callLsRpc('RefreshMcpServers', { serverName }, 3500);
      refreshed.push(serverName);
    } catch (err) {
      failed.push({ serverName, error: err?.message || String(err) });
    }
  }
  return { attempted: true, refreshed, failed, lsAvailable: true };
}

export function resolvePluginMcpServerNames(pluginDir, dirName, manifestName = null) {
  const names = [];
  const candidates = [path.join(pluginDir, 'mcp_config.json'), path.join(pluginDir, 'mcp.json')];
  for (const fp of candidates) {
    const cfg = readJsonSafe(fp, null);
    if (!cfg?.mcpServers || typeof cfg.mcpServers !== 'object') continue;
    for (const key of Object.keys(cfg.mcpServers)) {
      names.push(`${dirName}_${key}`);
      if (manifestName && manifestName.toLowerCase() !== dirName.toLowerCase()) {
        names.push(`${manifestName}_${key}`);
      }
    }
    break;
  }
  return [...new Set(names)];
}

// ---------- Layer 2 & 4: Entrypoints, Dependencies, Hooks & MCP Schema Cache ----------

function readMcpConfigAny(pluginDir) {
  const primary = path.join(pluginDir, 'mcp_config.json');
  const alt = path.join(pluginDir, 'mcp.json');
  const fp = existsSync(primary) ? primary : existsSync(alt) ? alt : null;
  if (!fp) return { exists: false, path: null, broken: false, servers: {} };
  const parsed = readJsonSafe(fp, null);
  if (!parsed || typeof parsed !== 'object') {
    return { exists: true, path: fp, broken: true, servers: {} };
  }
  const servers = parsed.mcpServers && typeof parsed.mcpServers === 'object' ? parsed.mcpServers : {};
  return { exists: true, path: fp, broken: false, servers };
}

function resolveCommandScriptPath(baseDir, command, args = []) {
  const cmd = String(command || '').trim().toLowerCase();
  if (!['node', 'node.exe', 'bun', 'deno', 'python', 'python3', 'py'].includes(cmd)) {
    return null;
  }
  for (const rawArg of Array.isArray(args) ? args : []) {
    const str = String(rawArg || '').trim();
    if (!str || str.startsWith('-')) continue;
    if (str.includes('${PLUGIN_ROOT}')) {
      const rel = str.replace(/\$\{PLUGIN_ROOT\}[/\\]?/g, '');
      return path.resolve(baseDir, rel);
    }
    if (str.startsWith('./') || str.startsWith('.\\') || /\.(m?js|cjs|ts|py)$/i.test(str)) {
      return path.isAbsolute(str) ? str : path.resolve(baseDir, str);
    }
    break;
  }
  return null;
}

function countCachedMcpToolSchemas(dirName, manifestName, serverKey) {
  const mcpDir = path.join(getAntigravityDataDir(), 'mcp');
  if (!existsSync(mcpDir)) return { foundDir: null, count: 0 };
  const tryNames = [`${dirName}_${serverKey}`];
  if (manifestName && manifestName.toLowerCase() !== dirName.toLowerCase()) {
    tryNames.push(`${manifestName}_${serverKey}`);
  }
  for (const name of tryNames) {
    const full = path.join(mcpDir, name);
    if (existsSync(full) && lstatSync(full).isDirectory()) {
      try {
        const files = readdirSync(full).filter((f) => f.endsWith('.json'));
        return { foundDir: name, count: files.length };
      } catch {
        return { foundDir: name, count: 0 };
      }
    }
  }
  return { foundDir: null, count: 0 };
}

function inspectHooks(pluginDir) {
  const hooksPath = path.join(pluginDir, 'hooks.json');
  if (!existsSync(hooksPath)) return { exists: false, broken: false, missingScripts: [] };
  const parsed = readJsonSafe(hooksPath, null);
  if (!parsed || typeof parsed !== 'object') {
    return { exists: true, broken: true, missingScripts: [] };
  }
  const missingScripts = [];
  const inspectCmd = (cmdStr) => {
    const str = String(cmdStr || '').trim();
    if (!str || /^node\s+-e\b/i.test(str)) return;
    const m = /^node\s+["']?(\.?[/\\][^"'\s]+?\.(?:m?js|cjs))["']?/i.exec(str);
    if (m) {
      const target = path.resolve(pluginDir, m[1]);
      if (!existsSync(target)) {
        missingScripts.push(m[1]);
      }
    }
  };

  for (const group of Object.values(parsed)) {
    if (!group || typeof group !== 'object') continue;
    for (const [k, val] of Object.entries(group)) {
      if (k === 'enabled' || !Array.isArray(val)) continue;
      for (const item of val) {
        if (item?.command) inspectCmd(item.command);
        if (Array.isArray(item?.hooks)) {
          for (const h of item.hooks) {
            if (h?.command) inspectCmd(h.command);
          }
        }
      }
    }
  }
  return { exists: true, broken: false, missingScripts: [...new Set(missingScripts)] };
}

function checkMissingDependencies(pluginDir) {
  const pkgPath = path.join(pluginDir, 'package.json');
  if (!existsSync(pkgPath)) return { needsInstall: false, depNames: [] };
  const pkg = readJsonSafe(pkgPath, null);
  if (!pkg || typeof pkg !== 'object') return { needsInstall: false, depNames: [] };
  const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? Object.keys(pkg.dependencies) : [];
  if (deps.length === 0) return { needsInstall: false, depNames: [] };
  const nmDir = path.join(pluginDir, 'node_modules');
  if (existsSync(nmDir) && lstatSync(nmDir).isDirectory()) {
    const missing = deps.filter((d) => !existsSync(path.join(nmDir, ...d.split('/'))));
    return { needsInstall: missing.length > 0, depNames: missing };
  }
  const hasDist = existsSync(path.join(pluginDir, 'dist'));
  if (hasDist) return { needsInstall: false, depNames: [] };
  return { needsInstall: true, depNames: deps };
}

// ---------- Layer 5: Sidecar Liveness, HTTP Health & Stale-Code Detection ----------

function locateSidecarDataDir(dirName, manifestName, sidecarId) {
  const base = path.join(getAntigravityDataDir(), 'sidecar_data');
  const candidates = [
    path.join(base, dirName, sidecarId),
    ...(manifestName && manifestName.toLowerCase() !== dirName.toLowerCase()
      ? [path.join(base, manifestName, sidecarId)]
      : []),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return candidates[0];
}

function parseSidecarLogTail(logPath) {
  if (!existsSync(logPath)) {
    return { exists: false, startedAt: null, port: null, pid: null, recentErrors: [], tailLines: [] };
  }
  try {
    const raw = readFileSync(logPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const tail = lines.slice(-60);
    let lastStartIdx = -1;
    let startedAt = null;
    for (let i = tail.length - 1; i >= 0; i -= 1) {
      const m = /=== sidecar "[^"]+" started at ([^\s=]+) ===/.exec(tail[i]);
      if (m) {
        lastStartIdx = i;
        startedAt = m[1];
        break;
      }
    }
    const sessionLines = lastStartIdx >= 0 ? tail.slice(lastStartIdx) : tail.slice(-15);
    let port = null;
    let pid = null;
    const recentErrors = [];
    for (const line of sessionLines) {
      const portMatch =
        /http:\/\/127\.0\.0\.1:(\d+)/.exec(line) ||
        /127\.0\.0\.1:(\d+)/.exec(line) ||
        /"port"\s*:\s*(\d+)/.exec(line);
      if (portMatch) port = Number(portMatch[1]);
      const pidMatch = /\bpid[=:\s]+(\d+)/i.exec(line);
      if (pidMatch) pid = Number(pidMatch[1]);
      if (FATAL_LOG_PATTERNS.some((re) => re.test(line))) {
        recentErrors.push(line.slice(0, 220));
      }
    }
    return {
      exists: true,
      startedAt,
      port,
      pid,
      recentErrors: recentErrors.slice(-3),
      tailLines: sessionLines.slice(-6),
    };
  } catch {
    return { exists: false, startedAt: null, port: null, pid: null, recentErrors: [], tailLines: [] };
  }
}

async function probeSidecarHttp(port, token = null) {
  if (!Number.isInteger(Number(port)) || Number(port) <= 0) {
    return { reachable: false, status: null, payload: null, endpoint: null };
  }
  const endpoints = ['/health', '/api/status', '/'];
  const headers = token ? { 'X-Sidecar-Token': token } : {};
  for (const ep of endpoints) {
    try {
      const res = await fetchWithTimeout(`http://127.0.0.1:${port}${ep}`, { headers }, 1200);
      if (res.status < 500) {
        let payload = null;
        const ct = String(res.headers.get('content-type') || '');
        if (ct.includes('application/json')) {
          payload = await res.json().catch(() => null);
        }
        return { reachable: true, status: res.status, payload, endpoint: ep };
      }
    } catch {
      /* try next */
    }
  }
  return { reachable: false, status: null, payload: null, endpoint: null };
}

async function inspectPluginSidecars(pluginDir, dirName, manifestName, hubMeta) {
  const sidecarsRoot = path.join(pluginDir, 'sidecars');
  if (!existsSync(sidecarsRoot) || !lstatSync(sidecarsRoot).isDirectory()) {
    return [];
  }
  const results = [];
  let entries = [];
  try {
    entries = readdirSync(sidecarsRoot, { withFileTypes: true }).filter((e) => e.isDirectory());
  } catch {
    return [];
  }

  for (const ent of entries) {
    const scId = ent.name;
    const scDir = path.join(sidecarsRoot, scId);
    const scJsonPath = path.join(scDir, 'sidecar.json');
    if (!existsSync(scJsonPath)) continue;

    const scCfg = readJsonSafe(scJsonPath, null);
    if (!scCfg || typeof scCfg !== 'object') {
      results.push({
        id: scId,
        configBroken: true,
        entryMissing: false,
        reachable: false,
        pidAlive: false,
        staleCode: false,
        recentErrors: ['sidecar.json JSON 语法无效'],
      });
      continue;
    }

    const entryPath = resolveCommandScriptPath(scDir, scCfg.command, scCfg.args);
    const entryMissing = Boolean(entryPath && !existsSync(entryPath));
    let entryMtimeMs = 0;
    if (entryPath && existsSync(entryPath)) {
      try {
        entryMtimeMs = statSync(entryPath).mtimeMs;
      } catch {
        /* ignore */
      }
    }

    const scDataRoot = locateSidecarDataDir(dirName, manifestName, scId);
    const serverInfoPath = path.join(scDataRoot, 'data', 'server_info.json');
    const serverInfo = readJsonSafe(serverInfoPath, null);
    const logInfo = parseSidecarLogTail(path.join(scDataRoot, 'logs', 'sidecar.log'));

    const pid = Number(serverInfo?.pid || logInfo.pid || 0) || null;
    const port = Number(serverInfo?.port || logInfo.port || 0) || null;
    const token = serverInfo?.token || null;
    const startedAt = serverInfo?.startedAt || logInfo.startedAt || null;
    const pidAlive = pid ? isPidAlive(pid) : false;
    const httpProbe = port ? await probeSidecarHttp(port, token) : { reachable: false };

    const startedMs = startedAt ? Date.parse(startedAt) : 0;
    const updatedMs = hubMeta?.updatedAt ? Date.parse(hubMeta.updatedAt) : 0;
    const newestDiskMs = Math.max(entryMtimeMs || 0, updatedMs || 0);
    const staleCode = Boolean(
      httpProbe.reachable && startedMs > 0 && newestDiskMs > 0 && newestDiskMs - startedMs > 8000,
    );

    results.push({
      id: scId,
      displayName: scCfg.display_name || scId,
      restartPolicy: scCfg.restart_policy || 'none',
      hasWebUi: Boolean(scCfg.has_web_ui),
      configBroken: false,
      entryMissing,
      entryPath,
      dataDir: path.join(scDataRoot, 'data'),
      pid,
      port,
      tokenPresent: Boolean(token),
      startedAt,
      pidAlive,
      reachable: Boolean(httpProbe.reachable),
      httpStatus: httpProbe.status ?? null,
      staleCode,
      recentErrors: logInfo.recentErrors || [],
      logExists: logInfo.exists,
      isSelfSidecar: dirName.toLowerCase() === SELF_PLUGIN_DIR_NAME.toLowerCase(),
    });
  }
  return results;
}

// ---------- Single Plugin Comprehensive Diagnosis ----------

export async function diagnoseSinglePlugin(item, { lsState = null, registry = null } = {}) {
  const effectiveRegistry = registry || inspectPluginsJsonRegistry();
  const effectiveLs = lsState || (await queryLanguageServerState());

  const { dir, fullPath, location, name, displayName, enabled, disabledBy, shadowedByNative, isSelf } = item;
  const manifestInfo = readPluginManifestInfo(fullPath);
  const hubMeta = readJsonSafe(path.join(fullPath, HUB_META_FILENAME), null);
  const normPath = normalizePathForCompare(fullPath);

  const issues = [];
  const fixes = [];
  const addFix = (action, label, danger = false) => {
    if (!fixes.some((f) => f.action === action)) {
      fixes.push({ action, label, danger });
    }
  };

  if (enabled === false) {
    let reason = '已在插件市场停用';
    if (disabledBy === 'native') reason = '在 Antigravity 原生「个性化定制 → 已安装」中被关闭';
    else if (disabledBy === 'manifest') reason = '插件清单默认声明 disabled: true';
    return {
      dir,
      name: name || dir,
      displayName: displayName || name || dir,
      location,
      fullPath,
      enabled: false,
      disabledBy: disabledBy || null,
      status: 'disabled',
      statusLabel: '已停用',
      summary: reason,
      issues:
        disabledBy === 'native'
          ? [
              {
                code: 'native_disabled',
                severity: 'warn',
                title: '原生配置已关闭该插件',
                detail: 'Antigravity 原生 config.json 中将该插件设为关闭，请前往「个性化定制 → 已安装」手动开启。',
              },
            ]
          : [],
      fixes: [],
      details: { lsDiscovered: null, mcp: [], sidecars: [] },
    };
  }

  // 1. Registry check (only required when using a custom plugins directory outside ~/.gemini/config/plugins)
  if (IS_CUSTOM_PLUGINS_ROOT && location === 'managed' && !effectiveRegistry.pluginsDirRegistered) {
    issues.push({
      code: 'plugins_json_missing_root',
      severity: 'error',
      title: '自定义插件目录未在 plugins.json 注册',
      detail: `Antigravity 未挂载 ${PLUGINS_DIR}，导致自定义工作区内的插件无法被自动加载。`,
    });
    addFix('fix_plugins_json', '修复 plugins.json 注册');
  }

  // 2. Manifest check
  if (manifestInfo.manifestBroken || !manifestInfo.manifest) {
    issues.push({
      code: 'manifest_broken',
      severity: 'error',
      title: 'plugin.json 清单损坏或缺失',
      detail: '无法解析插件清单文件，Antigravity 将忽略该插件。',
    });
  }

  // 3. Duplicate native shadow check (only possible in custom workspace mode when native dir differs)
  if (IS_CUSTOM_PLUGINS_ROOT && location === 'managed' && shadowedByNative && !isSelf) {
    const nativeCopy = path.join(getNativePluginsDir(), dir);
    if (!isSamePath(nativeCopy, fullPath)) {
      issues.push({
        code: 'native_dir_shadow',
        severity: 'warn',
        title: '默认插件目录存在同名旧副本（可能抢占加载）',
        detail: `默认目录 ${nativeCopy} 存在同名插件副本，可能导致自定义目录中的新版更新不生效。`,
      });
      addFix('clean_native_shadow', '清理默认目录旧副本');
    }
  }

  // 4. Dependencies check (only relevant if the plugin executes local Node.js runtime code)
  const mcpPreview = readMcpConfigAny(fullPath);
  const hooksPreview = inspectHooks(fullPath);
  const hasLocalNodeMcp =
    mcpPreview.exists &&
    !mcpPreview.broken &&
    Object.values(mcpPreview.servers).some(
      (srv) => !srv?.url && !srv?.serverUrl && /^node(?:\.exe)?$/i.test(String(srv?.command || '').trim()),
    );
  const hasLocalNodeSidecar =
    existsSync(path.join(fullPath, 'sidecars')) &&
    lstatSync(path.join(fullPath, 'sidecars')).isDirectory();
  const hasLocalNodeRuntime = hasLocalNodeMcp || hasLocalNodeSidecar || hooksPreview.exists;
  const depsCheck = hasLocalNodeRuntime
    ? checkMissingDependencies(fullPath)
    : { needsInstall: false, depNames: [] };
  if (depsCheck.needsInstall) {
    issues.push({
      code: 'missing_node_modules',
      severity: 'error',
      title: '缺少运行依赖 (node_modules)',
      detail: `package.json 声明了依赖 (${depsCheck.depNames.slice(0, 4).join(', ')}) 但未安装 node_modules，插件可能启动失败。`,
    });
    if (isSubPath(fullPath, PLUGINS_DIR)) {
      addFix('install_deps', '安全补装依赖 (npm install)');
    }
  }

  // 5. Language Server discovery check (when LS RPC available)
  let lsPlugin = null;
  if (effectiveLs.available) {
    lsPlugin =
      effectiveLs.pluginsByPath.get(normPath) ||
      effectiveLs.pluginsByDir.get(dir.toLowerCase()) ||
      null;
    if (!lsPlugin) {
      issues.push({
        code: 'ls_not_discovered',
        severity: 'warn',
        title: 'Antigravity 主服务尚未发现该插件',
        detail: '文件已在磁盘就绪，但运行中的 Antigravity Language Server 列表中未查到该插件，刷新或重启后生效。',
      });
    } else if (lsPlugin.disabled) {
      issues.push({
        code: 'ls_marked_disabled',
        severity: 'error',
        title: 'Antigravity 实际处于停用状态',
        detail: '市场界面显示启用，但 Antigravity Language Server 将该插件标记为 disabled，请在「个性化定制 → 已安装」开启。',
      });
    }
  }

  // 6. MCP servers check
  const mcpInfo = mcpPreview;
  const mcpDetails = [];
  if (mcpInfo.exists) {
    if (mcpInfo.broken) {
      issues.push({
        code: 'mcp_config_broken',
        severity: 'error',
        title: 'mcp_config.json 语法损坏',
        detail: 'MCP 配置文件无法解析，工具服务无法启动。',
      });
    } else {
      for (const [serverKey, srvCfg] of Object.entries(mcpInfo.servers)) {
        const expectedServerName = `${dir}_${serverKey}`;
        const altServerName = name ? `${name}_${serverKey}` : null;
        const isRemote = Boolean(srvCfg?.url || srvCfg?.serverUrl);
        const entryScript = isRemote ? null : resolveCommandScriptPath(fullPath, srvCfg?.command, srvCfg?.args);
        const entryMissing = Boolean(entryScript && !existsSync(entryScript));
        const schemaCache = countCachedMcpToolSchemas(dir, name, serverKey);

        let lsMcp = null;
        if (effectiveLs.available) {
          lsMcp =
            effectiveLs.mcpByServerName.get(expectedServerName.toLowerCase()) ||
            (altServerName ? effectiveLs.mcpByServerName.get(altServerName.toLowerCase()) : null) ||
            (effectiveLs.mcpByPluginPath.get(normPath) || []).find(
              (m) => m.originalServerName === serverKey,
            ) ||
            null;
        }

        mcpDetails.push({
          serverKey,
          serverName: lsMcp?.serverName || expectedServerName,
          isRemote,
          entryMissing,
          cachedTools: schemaCache.count,
          lsStatus: lsMcp?.status || null,
          lsTools: lsMcp?.toolsCount ?? null,
          lsError: lsMcp?.error || null,
          authUrl: lsMcp?.authUrl || null,
        });

        if (entryMissing) {
          issues.push({
            code: 'mcp_entry_missing',
            severity: 'error',
            title: `MCP 入口脚本缺失 (${serverKey})`,
            detail: `找不到可执行入口文件 ${path.relative(fullPath, entryScript)}，可能源仓库未构建 dist 产物。`,
          });
        } else if (lsMcp && lsMcp.status !== 'MCP_SERVER_STATUS_READY') {
          const isAuthErr = /unauthoriz|auth|token|401|403/i.test(String(lsMcp.error || ''));
          issues.push({
            code: isAuthErr ? 'mcp_unauthorized' : 'mcp_server_error',
            severity: 'error',
            title: isAuthErr
              ? `MCP 服务未登录/鉴权失败 (${serverKey})`
              : `MCP 服务启动异常 (${serverKey}: ${lsMcp.status})`,
            detail: lsMcp.error
              ? `${lsMcp.error}${isAuthErr ? ' — 请在插件管理页完成账号授权登录' : ''}`
              : 'MCP 服务端当前未处于 READY 状态，无法响应调用。',
          });
          if (!isSelf) addFix('refresh_mcp', '热刷新 MCP 服务');
        } else if (lsMcp && lsMcp.toolsCount === 0) {
          issues.push({
            code: 'mcp_zero_tools',
            severity: 'warn',
            title: `MCP 服务已连接但暴露工具数为 0 (${serverKey})`,
            detail: '服务启动成功但未返回任何可用工具，可尝试热刷新 MCP 服务。',
          });
          if (!isSelf) addFix('refresh_mcp', '热刷新 MCP 服务');
        } else if (!effectiveLs.available && schemaCache.count === 0) {
          if (isRemote) {
            issues.push({
              code: 'mcp_remote_unverified',
              severity: 'warn',
              title: `远程 MCP 尚未就绪或待鉴权 (${serverKey})`,
              detail: `远程服务 ${srvCfg.url || srvCfg.serverUrl} 本地工具缓存为 0，常见原因为尚未完成 OAuth 授权登录或网络不可达。`,
            });
          } else {
            issues.push({
              code: 'mcp_not_cached',
              severity: 'warn',
              title: `MCP 服务尚未加载工具 (${serverKey})`,
              detail: '未检测到该 MCP 的本地工具元数据缓存，若为新装插件请点击热刷新或重启 Antigravity 加载。',
            });
            if (!isSelf) addFix('refresh_mcp', '热刷新 MCP 服务');
          }
        }
      }
    }
  }

  // 7. Sidecars check
  const sidecarDetails = await inspectPluginSidecars(fullPath, dir, name, hubMeta);
  for (const sc of sidecarDetails) {
    if (sc.configBroken) {
      issues.push({
        code: 'sidecar_config_broken',
        severity: 'error',
        title: `侧边栏配置损坏 (${sc.id})`,
        detail: `sidecars/${sc.id}/sidecar.json 无法解析。`,
      });
    } else if (sc.entryMissing) {
      issues.push({
        code: 'sidecar_entry_missing',
        severity: 'error',
        title: `侧边栏入口脚本缺失 (${sc.id})`,
        detail: `缺少启动文件 ${sc.entryPath ? path.relative(fullPath, sc.entryPath) : 'main.mjs'}。`,
      });
    } else if (!sc.reachable) {
      issues.push({
        code: 'sidecar_offline',
        severity: 'error',
        title: `侧边栏服务未运行或无响应 (${sc.displayName || sc.id})`,
        detail:
          sc.recentErrors.length > 0
            ? `进程离线，最近错误：${sc.recentErrors[sc.recentErrors.length - 1]}`
            : sc.logExists
              ? '侧边栏进程当前不可达（端口未响应），可能尚未拉起或已意外退出。'
              : 'Antigravity 尚未启动过该插件的侧边栏（新装插件需重启或切页拉起）。',
      });
      if (!sc.isSelfSidecar && sc.pidAlive && ['on-failure', 'always'].includes(sc.restartPolicy)) {
        addFix('restart_sidecar', '热重启侧边栏服务');
      }
    } else {
      if (sc.recentErrors.length > 0) {
        issues.push({
          code: 'sidecar_log_errors',
          severity: 'warn',
          title: `侧边栏日志出现运行异常 (${sc.displayName || sc.id})`,
          detail: sc.recentErrors[sc.recentErrors.length - 1],
        });
      }
      if (sc.staleCode && !sc.isSelfSidecar) {
        issues.push({
          code: 'sidecar_stale_code',
          severity: 'warn',
          title: `侧边栏仍在运行旧版代码 (${sc.displayName || sc.id})`,
          detail: '磁盘文件已在侧边栏启动之后被更新，当前内存仍为旧版本；点击热重启可立即加载新版。',
        });
        if (['on-failure', 'always'].includes(sc.restartPolicy)) {
          addFix('restart_sidecar', '热重启加载新版侧边栏');
        }
      }
    }
  }

  // 8. Hooks check
  const hooksInfo = hooksPreview;
  if (hooksInfo.exists) {
    if (hooksInfo.broken) {
      issues.push({
        code: 'hooks_broken',
        severity: 'error',
        title: 'hooks.json 语法损坏',
        detail: '生命周期钩子配置无法解析，拦截与自动化规则不会触发。',
      });
    } else if (hooksInfo.missingScripts.length > 0) {
      issues.push({
        code: 'hooks_script_missing',
        severity: 'error',
        title: '钩子脚本文件缺失',
        detail: `hooks.json 引用了不存在的脚本：${hooksInfo.missingScripts.join(', ')}`,
      });
    }
  }

  const hasError = issues.some((i) => i.severity === 'error');
  const hasWarn = issues.some((i) => i.severity === 'warn');
  const status = hasError ? 'error' : hasWarn ? 'warn' : 'healthy';
  const statusLabel = status === 'error' ? '异常无响应' : status === 'warn' ? '待关注' : '运行正常';

  let summary = '清单、入口与运行时组件均检测正常';
  if (issues.length > 0) {
    summary = issues[0].title;
  } else if (sidecarDetails.length > 0 && sidecarDetails.every((s) => s.reachable)) {
    summary = `侧边栏服务在线 (${sidecarDetails.map((s) => `:${s.port}`).join(', ')})`;
  } else if (mcpDetails.length > 0) {
    const toolTotal = mcpDetails.reduce((acc, m) => acc + (m.lsTools ?? m.cachedTools ?? 0), 0);
    summary = `MCP 服务就绪（${toolTotal} 个工具可用）`;
  }

  return {
    dir,
    name: name || dir,
    displayName: displayName || name || dir,
    location,
    fullPath,
    enabled: true,
    disabledBy: null,
    isSelf: Boolean(isSelf),
    status,
    statusLabel,
    summary,
    issues,
    fixes,
    details: {
      lsDiscovered: lsPlugin ? !lsPlugin.disabled : null,
      mcp: mcpDetails,
      sidecars: sidecarDetails,
      hooks: hooksInfo.exists ? hooksInfo : null,
    },
  };
}

// ---------- Full Audit Across All Installed Plugins ----------

function scanRootMinimal(rootDir, locationTag, nativeOverrides) {
  if (!existsSync(rootDir)) return [];
  let entries = [];
  try {
    entries = readdirSync(rootDir, { withFileTypes: true }).filter((e) => e.isDirectory());
  } catch {
    return [];
  }
  const out = [];
  for (const ent of entries) {
    const dirName = ent.name;
    if (dirName.startsWith('.') || dirName.startsWith('_')) continue;
    const fullPath = path.join(rootDir, dirName);
    const { manifest, disabledByHub } = readPluginManifestInfo(fullPath);
    const hubMeta = readJsonSafe(path.join(fullPath, HUB_META_FILENAME), null);
    if (!manifest && !hubMeta) continue;
    const isSelf = dirName.toLowerCase() === SELF_PLUGIN_DIR_NAME.toLowerCase();
    const manifestNameKey = manifest?.name ? String(manifest.name).toLowerCase() : null;
    const nativeOverride =
      nativeOverrides[dirName.toLowerCase()] ??
      (manifestNameKey ? nativeOverrides[manifestNameKey] : undefined);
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
    out.push({
      dir: dirName,
      fullPath,
      location: locationTag,
      name: manifest?.name || dirName,
      displayName: manifest?.displayName || manifest?.name || dirName,
      enabled,
      disabledBy,
      isSelf,
    });
  }
  return out;
}

export async function runFullPluginHealthAudit({ includeExtraRoots = true } = {}) {
  const startedAt = Date.now();
  const registry = inspectPluginsJsonRegistry();
  const lsState = await queryLanguageServerState();
  const nativeOverrides = readNativePluginOverrides();

  const managedItems = scanRootMinimal(PLUGINS_DIR, 'managed', nativeOverrides);
  const nativeItems = IS_CUSTOM_PLUGINS_ROOT
    ? scanRootMinimal(getNativePluginsDir(), 'native', nativeOverrides)
    : [];
  const nativeDirSet = new Set(nativeItems.map((i) => i.dir.toLowerCase()));

  const merged = new Map();
  for (const item of nativeItems) {
    merged.set(item.dir.toLowerCase(), { ...item, shadowedByNative: false });
  }
  for (const item of managedItems) {
    merged.set(item.dir.toLowerCase(), {
      ...item,
      shadowedByNative: IS_CUSTOM_PLUGINS_ROOT && nativeDirSet.has(item.dir.toLowerCase()),
    });
  }
  if (includeExtraRoots) {
    for (const extraRoot of registry.extraRoots) {
      for (const item of scanRootMinimal(extraRoot, 'extra', nativeOverrides)) {
        if (!merged.has(item.dir.toLowerCase())) {
          merged.set(item.dir.toLowerCase(), { ...item, shadowedByNative: false });
        }
      }
    }
  }

  const allTargets = [...merged.values()];
  const reports = await Promise.all(
    allTargets.map((item) => diagnoseSinglePlugin(item, { lsState, registry })),
  );

  const order = { error: 0, warn: 1, healthy: 2, disabled: 3 };
  reports.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || a.dir.localeCompare(b.dir));

  const counts = {
    total: reports.length,
    healthy: reports.filter((r) => r.status === 'healthy').length,
    warn: reports.filter((r) => r.status === 'warn').length,
    error: reports.filter((r) => r.status === 'error').length,
    disabled: reports.filter((r) => r.status === 'disabled').length,
    issuesTotal: reports.reduce((acc, r) => acc + r.issues.length, 0),
    fixableCount: reports.filter((r) => r.fixes.length > 0).length,
  };

  const audit = {
    ok: true,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    lsConnected: Boolean(lsState.available),
    registry,
    counts,
    plugins: reports,
    byDir: Object.fromEntries(reports.map((r) => [r.dir.toLowerCase(), r])),
  };

  lastAuditMemory = audit;
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeJsonAtomic(HEALTH_CACHE_FILE, audit);
  } catch {
    /* ignore cache write failure */
  }

  return audit;
}

export function getCachedHealthAudit() {
  if (lastAuditMemory) return lastAuditMemory;
  const fromDisk = readJsonSafe(HEALTH_CACHE_FILE, null);
  if (fromDisk && typeof fromDisk === 'object' && Array.isArray(fromDisk.plugins)) {
    lastAuditMemory = fromDisk;
    return fromDisk;
  }
  return null;
}

// ---------- Concrete Safe Repair Actions ----------

async function restartNonSelfSidecars(pluginReport) {
  if (pluginReport.isSelf) {
    return { ok: false, action: 'restart_sidecar', message: '市场自身侧边栏不允许自我终止' };
  }
  const sidecars = pluginReport.details?.sidecars || [];
  const restarted = [];
  const skipped = [];

  for (const sc of sidecars) {
    if (!['on-failure', 'always'].includes(sc.restartPolicy)) {
      skipped.push(`${sc.id}(restart_policy=${sc.restartPolicy})`);
      continue;
    }
    if (!sc.pid || sc.pid === process.pid || !isPidAlive(sc.pid)) {
      skipped.push(`${sc.id}(未运行或无有效PID)`);
      continue;
    }
    const oldPid = sc.pid;
    try {
      process.kill(oldPid, 'SIGTERM');
    } catch {
      try {
        process.kill(oldPid);
      } catch (err) {
        skipped.push(`${sc.id}(终止失败: ${err?.message || err})`);
        continue;
      }
    }

    const deadline = Date.now() + 3500;
    let respawnedPid = null;
    const scDataRoot = path.dirname(sc.dataDir);
    const serverInfoPath = path.join(sc.dataDir, 'server_info.json');
    const logPath = path.join(scDataRoot, 'logs', 'sidecar.log');

    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 350));
      const nextInfo = readJsonSafe(serverInfoPath, null);
      const nextLog = parseSidecarLogTail(logPath);
      const candidatePid = Number(nextInfo?.pid || nextLog.pid || 0);
      if (candidatePid > 0 && candidatePid !== oldPid && isPidAlive(candidatePid)) {
        respawnedPid = candidatePid;
        break;
      }
    }
    restarted.push({ id: sc.id, oldPid, newPid: respawnedPid });
  }

  if (restarted.length === 0) {
    return {
      ok: false,
      action: 'restart_sidecar',
      message: `未找到可热重启的侧边栏进程${skipped.length ? `（${skipped.join(', ')}）` : ''}，建议重启 Antigravity 生效`,
    };
  }
  const summary = restarted.map((r) => `${r.id}: PID ${r.oldPid} → ${r.newPid || '重启中'}`).join('; ');
  return {
    ok: true,
    action: 'restart_sidecar',
    message: `已触发侧边栏热重启（${summary}）`,
  };
}

function runNpmInstallInDir(targetDir) {
  if (!isSubPath(targetDir, PLUGINS_DIR)) {
    return Promise.resolve({
      ok: false,
      action: 'install_deps',
      message: `安全策略：仅允许在当前插件目录 (${PLUGINS_DIR}) 内安装依赖`,
    });
  }
  const npmCacheDir = path.join(DATA_DIR, 'npm-cache');
  try {
    mkdirSync(npmCacheDir, { recursive: true });
  } catch {
    /* ignore */
  }
  return new Promise((resolveDone) => {
    const bin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execFile(
      bin,
      ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', npmCacheDir],
      { cwd: path.resolve(targetDir), timeout: 90_000, windowsHide: true },
      (err, _stdout, stderr) => {
        if (err) {
          resolveDone({
            ok: false,
            action: 'install_deps',
            message: `npm install 失败：${String(stderr || err.message || err).trim().slice(0, 200)}`,
          });
        } else {
          resolveDone({
            ok: true,
            action: 'install_deps',
            message: '已安全补装插件缺失的 node_modules 依赖（--ignore-scripts）',
          });
        }
      },
    );
  });
}

function cleanNativeShadowCopy(dirName) {
  if (!IS_CUSTOM_PLUGINS_ROOT) {
    return { ok: false, action: 'clean_native_shadow', message: '当前使用原生默认插件目录，无需清理副本' };
  }
  const nativePath = path.join(getNativePluginsDir(), dirName);
  const managedPath = path.join(PLUGINS_DIR, dirName);
  if (isSamePath(nativePath, managedPath)) {
    return { ok: false, action: 'clean_native_shadow', message: '安全拦截：目标与当前插件目录相同，已中止清理' };
  }
  if (!existsSync(managedPath)) {
    return { ok: false, action: 'clean_native_shadow', message: '托管目录不存在该插件，已取消清理默认目录副本' };
  }
  if (!existsSync(nativePath)) {
    return { ok: true, action: 'clean_native_shadow', message: '默认插件目录已无同名旧副本' };
  }
  try {
    rmSync(nativePath, { recursive: true, force: true });
    return { ok: true, action: 'clean_native_shadow', message: `已清理默认目录同名旧副本 (${nativePath})` };
  } catch (err) {
    return { ok: false, action: 'clean_native_shadow', message: `清理失败（文件可能被占用）：${err?.message || err}` };
  }
}

export async function repairPluginRuntime(dirName, action = 'auto') {
  const cleanDir = String(dirName || '').trim();
  if (!cleanDir) throw new Error('缺少插件目录名');

  const preAudit = await runFullPluginHealthAudit();
  const report = preAudit.byDir[cleanDir.toLowerCase()];
  if (!report) {
    throw new Error(`未找到已安装的插件：${cleanDir}`);
  }

  const actionsToRun = action === 'auto' ? report.fixes.map((f) => f.action) : [action];
  if (actionsToRun.length === 0 && action === 'auto') {
    if (report.details?.mcp?.length > 0 && !report.isSelf) {
      actionsToRun.push('refresh_mcp');
    }
  }

  const stepResults = [];
  for (const act of actionsToRun) {
    if (act === 'fix_plugins_json') {
      const r = ensurePluginsJsonRegistered();
      stepResults.push({
        ok: r.ok,
        action: act,
        message: r.changed
          ? `已将插件目录注册回 ${r.pluginsJsonPath}`
          : 'plugins.json 配置正常',
      });
    } else if (act === 'refresh_mcp') {
      const serverNames = resolvePluginMcpServerNames(report.fullPath, report.dir, report.name);
      const r = await refreshMcpServersLive(serverNames);
      stepResults.push({
        ok: r.refreshed.length > 0,
        action: act,
        message:
          r.refreshed.length > 0
            ? `已通知 Antigravity 热刷新 MCP 服务：${r.refreshed.join(', ')}`
            : r.lsAvailable
              ? `MCP 热刷新未成功${r.failed.length ? `（${r.failed[0].error}）` : ''}`
              : '当前进程未继承 Language Server 刷新令牌，请在 Antigravity 内点击「MCP Servers → Refresh」或重启生效',
      });
    } else if (act === 'restart_sidecar') {
      stepResults.push(await restartNonSelfSidecars(report));
    } else if (act === 'install_deps') {
      stepResults.push(await runNpmInstallInDir(report.fullPath));
    } else if (act === 'clean_native_shadow') {
      stepResults.push(cleanNativeShadowCopy(report.dir));
    }
  }

  const postAudit = await runFullPluginHealthAudit();
  const afterReport = postAudit.byDir[cleanDir.toLowerCase()] || null;
  return {
    ok: true,
    dir: report.dir,
    action,
    steps: stepResults,
    beforeStatus: report.status,
    afterStatus: afterReport?.status || 'unknown',
    pluginHealth: afterReport,
    audit: postAudit,
  };
}

export async function refreshAllPluginsRuntime({ autoFix = true } = {}) {
  const regResult = ensurePluginsJsonRegistered();
  const initialAudit = await runFullPluginHealthAudit();
  const stepResults = [];

  if (regResult.changed) {
    stepResults.push({
      dir: '_registry',
      ok: true,
      action: 'fix_plugins_json',
      message: '已自动补回 plugins.json 中的自定义插件根目录',
    });
  }

  const allMcpServers = [];
  for (const p of initialAudit.plugins) {
    if (!p.enabled || p.isSelf) continue;
    if (p.details?.mcp?.length > 0) {
      for (const m of p.details.mcp) {
        if (m.serverName && !m.serverName.startsWith(`${SELF_PLUGIN_DIR_NAME}_`)) {
          allMcpServers.push(m.serverName);
        }
      }
    }
  }
  const mcpRefresh = await refreshMcpServersLive(allMcpServers);
  if (mcpRefresh.refreshed.length > 0) {
    stepResults.push({
      dir: '_mcp',
      ok: true,
      action: 'refresh_mcp',
      message: `已热刷新 ${mcpRefresh.refreshed.length} 个 MCP 服务`,
    });
  }

  const safeAutoActions = new Set(['restart_sidecar']);
  if (autoFix) {
    for (const p of initialAudit.plugins) {
      if (!p.enabled || p.isSelf) continue;
      for (const fix of p.fixes || []) {
        if (!safeAutoActions.has(fix.action)) continue;
        try {
          if (fix.action === 'restart_sidecar') {
            stepResults.push({ dir: p.dir, ...(await restartNonSelfSidecars(p)) });
          }
        } catch (err) {
          stepResults.push({ dir: p.dir, ok: false, action: fix.action, message: err?.message || String(err) });
        }
      }
    }
  }

  const finalAudit = await runFullPluginHealthAudit();
  return {
    ok: true,
    refreshedAt: new Date().toISOString(),
    lsConnected: finalAudit.lsConnected,
    mcpRefreshed: mcpRefresh.refreshed,
    steps: stepResults,
    audit: finalAudit,
  };
}

export async function postPluginMutationSync(
  dirName,
  { action = 'install', wasUpdate = false, wantEnabled = true } = {},
) {
  const actionsTaken = [];
  try {
    const reg = ensurePluginsJsonRegistered();
    if (reg.changed) actionsTaken.push('已自动注册 plugins.json 插件根目录');
  } catch {
    /* ignore */
  }

  const targetDir = path.join(PLUGINS_DIR, dirName);
  const manifestInfo = existsSync(targetDir) ? readPluginManifestInfo(targetDir) : { manifest: null };
  const mcpServers = existsSync(targetDir)
    ? resolvePluginMcpServerNames(targetDir, dirName, manifestInfo.manifest?.name || null)
    : [];

  let mcpRefreshed = false;
  if (mcpServers.length > 0 && dirName.toLowerCase() !== SELF_PLUGIN_DIR_NAME.toLowerCase()) {
    const r = await refreshMcpServersLive(mcpServers);
    mcpRefreshed = r.refreshed.length > 0;
    if (mcpRefreshed) actionsTaken.push(`已热刷新 MCP (${r.refreshed.join(', ')})`);
  }

  let audit = await runFullPluginHealthAudit();
  let pluginHealth = audit.byDir[dirName.toLowerCase()] || null;

  if (pluginHealth && wantEnabled && !pluginHealth.isSelf) {
    const hasStaleSidecar = pluginHealth.issues.some((i) => i.code === 'sidecar_stale_code');
    if (wasUpdate && hasStaleSidecar) {
      const restartRes = await restartNonSelfSidecars(pluginHealth);
      if (restartRes.ok) {
        actionsTaken.push(restartRes.message);
        audit = await runFullPluginHealthAudit();
        pluginHealth = audit.byDir[dirName.toLowerCase()] || null;
      }
    }
  }

  return {
    mcpRefreshed,
    actionsTaken,
    pluginHealth,
    audit,
  };
}
