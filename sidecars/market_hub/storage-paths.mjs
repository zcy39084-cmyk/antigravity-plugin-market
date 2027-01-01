// Cross-platform storage root resolver for Antigravity 插件市场 (Windows / macOS / Linux)
// Priority:
//   1. Explicit env var: AGY_MARKET_WORKSPACE_ROOT -> <root>/agy-plugins + <root>/agy-market-data
//   2. Portable custom workspace auto-detection: installed under <custom>/agy-plugins/<self>
//      (when <custom>/agy-plugins is NOT the native ~/.gemini/config/plugins directory)
//   3. Standard multi-user native default:
//      plugins -> ~/.gemini/config/plugins
//      data    -> ~/.gemini/antigravity-plugin-market-data

import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SELF_PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
export const SELF_PLUGIN_DIR_NAME = path.basename(SELF_PLUGIN_ROOT);

export function getHomeDir() {
  return process.platform === 'win32'
    ? process.env.USERPROFILE || os.homedir()
    : process.env.HOME || os.homedir();
}

export function getGeminiConfigDir() {
  return path.join(getHomeDir(), '.gemini', 'config');
}

export function getAntigravityDataDir() {
  return path.join(getHomeDir(), '.gemini', 'antigravity');
}

export function getNativePluginsDir() {
  return path.join(getGeminiConfigDir(), 'plugins');
}

export function normalizePathForCompare(p) {
  if (!p || typeof p !== 'string') return '';
  let resolved = p.trim();
  if (resolved.startsWith('~/') || resolved.startsWith('~\\')) {
    resolved = path.join(getHomeDir(), resolved.slice(2));
  }
  resolved = path.resolve(resolved).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isSamePath(a, b) {
  if (!a || !b) return false;
  return normalizePathForCompare(a) === normalizePathForCompare(b);
}

export function isSubPath(child, parent) {
  if (!child || !parent) return false;
  const cNorm = normalizePathForCompare(child);
  const pNorm = normalizePathForCompare(parent);
  if (!cNorm || !pNorm || cNorm === pNorm) return false;
  return cNorm.startsWith(pNorm + path.sep);
}

function resolveStorageRoots() {
  const nativePluginsDir = getNativePluginsDir();
  const envRoot = String(process.env.AGY_MARKET_WORKSPACE_ROOT || '').trim();
  if (envRoot) {
    const workspaceRoot = path.resolve(envRoot);
    const pluginsDir = path.join(workspaceRoot, 'agy-plugins');
    const dataDir = path.join(workspaceRoot, 'agy-market-data');
    return {
      workspaceRoot,
      pluginsDir,
      dataDir,
      storageMode: 'env-workspace',
      isCustomPluginsRoot: !isSamePath(pluginsDir, nativePluginsDir),
    };
  }

  // Auto-detect portable custom workspace layout: <customRoot>/agy-plugins/<selfDir>
  const parentDir = path.dirname(SELF_PLUGIN_ROOT);
  const parentBase = path.basename(parentDir).toLowerCase();
  if (parentBase === 'agy-plugins' && !isSamePath(parentDir, nativePluginsDir)) {
    const workspaceRoot = path.dirname(parentDir);
    return {
      workspaceRoot,
      pluginsDir: parentDir,
      dataDir: path.join(workspaceRoot, 'agy-market-data'),
      storageMode: 'portable-workspace',
      isCustomPluginsRoot: true,
    };
  }

  // Standard cross-platform native default (Windows / macOS / Linux)
  const geminiRoot = path.join(getHomeDir(), '.gemini');
  return {
    workspaceRoot: geminiRoot,
    pluginsDir: nativePluginsDir,
    dataDir: path.join(geminiRoot, 'antigravity-plugin-market-data'),
    storageMode: 'native-default',
    isCustomPluginsRoot: false,
  };
}

const resolved = resolveStorageRoots();

export const WORKSPACE_ROOT = resolved.workspaceRoot;
export const PLUGINS_DIR = resolved.pluginsDir;
export const DATA_DIR = resolved.dataDir;
export const STORAGE_MODE = resolved.storageMode;
export const IS_CUSTOM_PLUGINS_ROOT = resolved.isCustomPluginsRoot;

export function getStorageDisplayLabel() {
  if (STORAGE_MODE === 'env-workspace') return '自定义工作区 (环境变量)';
  if (STORAGE_MODE === 'portable-workspace') return '便携独立工作区';
  return 'Antigravity 默认插件目录';
}
