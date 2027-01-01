// Zero-Server Transparent Sponsored Recommendations Engine for Antigravity 插件市场 (v1.2.0)
// Strict security & privacy guarantees:
//   - Zero telemetry, zero click tracking, zero analytics pixels, zero user identifiers sent.
//   - When user disables `showSponsors` in Settings, returns empty immediately & makes ZERO network calls.
//   - Strict HTTPS-only URLs (rejects http:, javascript:, data:, file:).
//   - Strict pure-text sanitization (strips control chars/HTML brackets) & length caps.
//   - Automatic date window filtering (`startsAt` / `expiresAt`).
//   - Hard display caps: max 1 `featured` top card + max 2 `partner` cards.
//   - Remote manifest response hard-capped at 32 KiB with 4s timeout and fail-closed fallback.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, SELF_PLUGIN_ROOT } from './storage-paths.mjs';

export const LOCAL_SPONSORS_FILE = path.join(SELF_PLUGIN_ROOT, 'sponsors.json');
export const SPONSORS_CACHE_FILE = path.join(DATA_DIR, 'sponsors-cache.json');
export const MAX_SPONSORS_BYTES = 32 * 1024;
export const MAX_FEATURED_SLOTS = 1;
export const MAX_PARTNER_SLOTS = 2;
const SPONSORS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// Optional GitHub-hosted raw sponsors.json URL (populated once repo owner is published, or overridden via env)
const DEFAULT_REMOTE_SPONSORS_URL = String(process.env.AGY_MARKET_SPONSORS_URL || 'https://raw.githubusercontent.com/zcy39084-cmyk/antigravity-plugin-market/main/sponsors.json').trim();

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!existsSync(filePath)) return fallback;
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    if (Buffer.byteLength(raw, 'utf8') > MAX_SPONSORS_BYTES) return fallback;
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

function cleanPlainText(raw, maxLen) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function validateHttpsSponsorUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (trimmed.length > 300) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || parsed.hostname.includes(' ')) return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeSponsorManifest(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) {
    return {
      schemaVersion: 1,
      updatedAt: null,
      featured: null,
      partners: [],
      items: [],
    };
  }

  const featuredList = [];
  const partnerList = [];
  const seenIds = new Set();

  for (const entry of raw.items) {
    if (!entry || typeof entry !== 'object') continue;
    const id = cleanPlainText(entry.id || '', 40).replace(/[^A-Za-z0-9._-]/g, '');
    const name = cleanPlainText(entry.name || '', 48);
    const tagline = cleanPlainText(entry.tagline || entry.description || '', 110);
    const url = validateHttpsSponsorUrl(entry.url);
    if (!id || !name || !tagline || !url) continue;
    const idKey = id.toLowerCase();
    if (seenIds.has(idKey)) continue;

    if (entry.startsAt) {
      const startTs = Date.parse(entry.startsAt);
      if (Number.isFinite(startTs) && startTs > nowMs) continue;
    }
    if (entry.expiresAt) {
      const expTs = Date.parse(entry.expiresAt);
      if (Number.isFinite(expTs) && expTs < nowMs) continue;
    }

    const tier = String(entry.tier || 'partner').toLowerCase() === 'featured' ? 'featured' : 'partner';
    const item = {
      id,
      tier,
      name,
      tagline,
      badge: cleanPlainText(entry.badge || '赞助推荐 · Sponsored', 24) || '赞助推荐 · Sponsored',
      ctaLabel: cleanPlainText(entry.ctaLabel || '了解详情 ↗', 24) || '了解详情 ↗',
      url,
      expiresAt: typeof entry.expiresAt === 'string' ? entry.expiresAt : null,
    };

    if (tier === 'featured' && featuredList.length < MAX_FEATURED_SLOTS) {
      featuredList.push(item);
      seenIds.add(idKey);
    } else if (tier === 'partner' && partnerList.length < MAX_PARTNER_SLOTS) {
      partnerList.push(item);
      seenIds.add(idKey);
    }
  }

  return {
    schemaVersion: 1,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    featured: featuredList[0] || null,
    partners: partnerList,
    items: [...featuredList, ...partnerList],
  };
}

export function getSponsorsState({ showSponsors = true } = {}) {
  if (showSponsors === false) {
    return {
      enabled: false,
      source: 'disabled',
      featured: null,
      partners: [],
      items: [],
    };
  }
  const cached = readJsonSafe(SPONSORS_CACHE_FILE, null);
  if (cached && cached.manifest && Number.isFinite(cached.fetchedAt) && Date.now() - cached.fetchedAt < SPONSORS_CACHE_TTL_MS) {
    const clean = sanitizeSponsorManifest(cached.manifest);
    return { enabled: true, source: 'cache', ...clean };
  }
  const local = readJsonSafe(LOCAL_SPONSORS_FILE, null);
  const clean = sanitizeSponsorManifest(local);
  return { enabled: true, source: 'local', ...clean };
}

export async function refreshSponsorsRemote({ showSponsors = true, remoteUrl = DEFAULT_REMOTE_SPONSORS_URL } = {}) {
  if (showSponsors === false) {
    return { ok: true, skipped: true, reason: 'user_opted_out', state: getSponsorsState({ showSponsors: false }) };
  }
  const safeUrl = validateHttpsSponsorUrl(remoteUrl);
  if (!safeUrl) {
    return { ok: true, skipped: true, reason: 'no_remote_url', state: getSponsorsState({ showSponsors: true }) };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(safeUrl, {
      method: 'GET',
      headers: { 'User-Agent': 'Antigravity-Plugin-Market/1.2.0', Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const cl = Number(res.headers.get('content-length') || 0);
    if (cl > MAX_SPONSORS_BYTES) throw new Error('Sponsors manifest exceeds 32 KiB cap');
    const rawText = await res.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_SPONSORS_BYTES) {
      throw new Error('Sponsors manifest exceeds 32 KiB cap');
    }
    const parsed = JSON.parse(rawText);
    const clean = sanitizeSponsorManifest(parsed);
    writeJsonAtomic(SPONSORS_CACHE_FILE, { fetchedAt: Date.now(), manifest: parsed });
    return { ok: true, skipped: false, state: { enabled: true, source: 'remote', ...clean } };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || String(err),
      state: getSponsorsState({ showSponsors: true }),
    };
  } finally {
    clearTimeout(timer);
  }
}
