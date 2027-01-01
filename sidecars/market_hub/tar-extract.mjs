// Pure-Node, zero-dependency, security-hardened .tar.gz extractor for Antigravity Plugin Market.
// Supports USTAR, PAX extended headers ('x'/'g'), and GNU LongName ('L').
// Enforces zip-slip defense, blocks symlinks/hardlinks, and caps total files/bytes.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';

const MAX_FILES_DEFAULT = 8000;
const MAX_TOTAL_BYTES_DEFAULT = 120 * 1024 * 1024; // 120 MiB
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB

function readNullTerminated(buf, start, length) {
  let end = start;
  const limit = Math.min(buf.length, start + length);
  while (end < limit && buf[end] !== 0) end += 1;
  return buf.subarray(start, end).toString('utf8');
}

function parseOctal(buf, start, length) {
  const raw = readNullTerminated(buf, start, length).trim();
  if (!raw) return 0;
  // GNU base-256 binary encoding (high bit set)
  if ((buf[start] & 0x80) !== 0) {
    let val = 0;
    for (let i = start + 1; i < start + length; i += 1) {
      val = val * 256 + buf[i];
    }
    return val;
  }
  const parsed = parseInt(raw, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parsePaxRecords(buf) {
  const records = Object.create(null);
  let offset = 0;
  while (offset < buf.length) {
    const spaceIdx = buf.indexOf(0x20, offset);
    if (spaceIdx === -1) break;
    const len = parseInt(buf.subarray(offset, spaceIdx).toString('ascii'), 10);
    if (!Number.isFinite(len) || len <= 0 || offset + len > buf.length) break;
    const line = buf.subarray(spaceIdx + 1, offset + len).toString('utf8').replace(/\n$/, '');
    const eqIdx = line.indexOf('=');
    if (eqIdx > 0) {
      records[line.slice(0, eqIdx)] = line.slice(eqIdx + 1);
    }
    offset += len;
  }
  return records;
}

export function sanitizeArchiveRelPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null;
  if (rawPath.includes('\0')) return null;
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized.startsWith('/')) return null;
  if (/^[A-Za-z]:/.test(normalized)) return null;
  // Reject ANY raw '..' path segment before normalization (defends against 'dir/../escape')
  const rawSegments = normalized.split('/');
  if (rawSegments.some((seg) => seg === '..')) return null;
  const clean = posix.normalize(normalized).replace(/\/+$/, '');
  if (!clean || clean === '.' || clean === '..' || clean.startsWith('../') || clean.includes('/../')) {
    return null;
  }
  const segments = clean.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return null;
    if (/[<>:"|?*]/.test(seg)) return null;
  }
  return clean;
}

export function parseTarGzEntries(gzBuffer, options = {}) {
  const maxFiles = options.maxFiles || MAX_FILES_DEFAULT;
  const maxTotalBytes = options.maxTotalBytes || MAX_TOTAL_BYTES_DEFAULT;

  const tarBuf = gunzipSync(gzBuffer, { maxOutputLength: maxTotalBytes + 16 * 1024 * 1024 });
  const entries = [];
  let offset = 0;
  let globalPax = Object.create(null);
  let nextPax = null;
  let nextLongName = null;
  let totalBytes = 0;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;

    // Two consecutive zero blocks signify end of archive
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const nameField = readNullTerminated(header, 0, 100);
    const size = parseOctal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 0x30);
    const prefix = readNullTerminated(header, 345, 155);

    const dataStart = offset;
    const dataEnd = offset + size;
    if (dataEnd > tarBuf.length) {
      throw new Error('Archive appears truncated or malformed');
    }
    const data = tarBuf.subarray(dataStart, dataEnd);
    const blocks = Math.ceil(size / 512);
    offset += blocks * 512;

    if (typeFlag === 'x') {
      nextPax = parsePaxRecords(data);
      continue;
    }
    if (typeFlag === 'g') {
      globalPax = { ...globalPax, ...parsePaxRecords(data) };
      continue;
    }
    if (typeFlag === 'L') {
      nextLongName = data.toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (typeFlag === 'K' || typeFlag === 'V') {
      continue;
    }

    const pax = { ...globalPax, ...(nextPax || {}) };
    nextPax = null;

    let fullName = nextLongName || pax.path || (prefix ? `${prefix}/${nameField}` : nameField);
    nextLongName = null;

    // Skip symlinks (2), hardlinks (1), devices, fifos for security
    if (typeFlag === '1' || typeFlag === '2' || typeFlag === '3' || typeFlag === '4' || typeFlag === '6') {
      continue;
    }

    if (typeFlag === '5' || fullName.endsWith('/')) {
      entries.push({ type: 'dir', rawPath: fullName });
      continue;
    }

    if (typeFlag === '0' || typeFlag === '\0') {
      if (entries.length >= maxFiles) {
        throw new Error(`Archive exceeds safe file limit (${maxFiles} files)`);
      }
      if (size > MAX_SINGLE_FILE_BYTES) {
        continue; // Skip oversized binary blobs safely
      }
      totalBytes += size;
      if (totalBytes > maxTotalBytes) {
        throw new Error(`Archive exceeds safe size limit (${Math.round(maxTotalBytes / 1024 / 1024)} MiB)`);
      }
      entries.push({
        type: 'file',
        rawPath: fullName,
        content: data,
      });
    }
  }

  return entries;
}

export function extractTarGzSafe(gzBuffer, destDir, options = {}) {
  const entries = parseTarGzEntries(gzBuffer, options);
  const stripRoot = options.stripRoot !== false;

  // Detect whether all entries share a single top-level root folder (standard GitHub tarball format)
  let sharedTopDir = null;
  if (stripRoot) {
    const tops = new Set();
    for (const entry of entries) {
      const cleaned = sanitizeArchiveRelPath(entry.rawPath);
      if (!cleaned) continue;
      const firstSeg = cleaned.split('/')[0];
      if (firstSeg) tops.add(firstSeg);
      if (tops.size > 1) break;
    }
    if (tops.size === 1) {
      sharedTopDir = [...tops][0];
    }
  }

  const resolvedDest = resolve(destDir);
  mkdirSync(resolvedDest, { recursive: true });
  const createdDirs = new Set([resolvedDest]);
  const ensureDirFast = (dirPath) => {
    if (createdDirs.has(dirPath)) return;
    mkdirSync(dirPath, { recursive: true });
    createdDirs.add(dirPath);
  };

  let extractedFiles = 0;
  let extractedBytes = 0;

  for (const entry of entries) {
    const cleaned = sanitizeArchiveRelPath(entry.rawPath);
    if (!cleaned) continue;

    let relPath = cleaned;
    if (sharedTopDir) {
      if (relPath === sharedTopDir) continue;
      if (relPath.startsWith(`${sharedTopDir}/`)) {
        relPath = relPath.slice(sharedTopDir.length + 1);
      }
    }
    if (!relPath) continue;

    // Skip .git metadata and macOS AppleDouble junk
    if (
      relPath === '.git' ||
      relPath.startsWith('.git/') ||
      relPath.includes('/.git/') ||
      relPath.startsWith('__MACOSX/') ||
      relPath.endsWith('/.DS_Store') ||
      relPath === '.DS_Store'
    ) {
      continue;
    }

    const outPath = resolve(resolvedDest, ...relPath.split('/'));
    if (outPath !== resolvedDest && !outPath.startsWith(resolvedDest + sep)) {
      throw new Error(`Unsafe archive path blocked: ${relPath}`);
    }

    if (entry.type === 'dir') {
      ensureDirFast(outPath);
      continue;
    }

    if (entry.type === 'file') {
      ensureDirFast(dirname(outPath));
      writeFileSync(outPath, entry.content);
      extractedFiles += 1;
      extractedBytes += entry.content.length;
    }
  }

  return {
    extractedFiles,
    extractedBytes,
    strippedRoot: sharedTopDir,
  };
}
