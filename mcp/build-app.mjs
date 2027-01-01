#!/usr/bin/env node
// Bundles mcp/app-client.mjs (including @modelcontextprotocol/ext-apps) AND base64-inlines
// local donation QR assets into a single self-contained HTML file at mcp/dist/market-app.html
// for strict Antigravity MCP Apps CSP compliance (img-src 'self' data:).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const entryPath = path.join(__dirname, 'app-client.mjs');
const templatePath = path.join(__dirname, 'market-template.html');
const donateDir = path.join(repoRoot, 'assets', 'donate');
const outDir = path.join(__dirname, 'dist');
const outHtmlPath = path.join(__dirname, 'dist', 'market-app.html');

function resolveDonateAssetDataUri(baseName) {
  const candidates = [
    { ext: '.png', mime: 'image/png' },
    { ext: '.jpg', mime: 'image/jpeg' },
    { ext: '.jpeg', mime: 'image/jpeg' },
    { ext: '.webp', mime: 'image/webp' },
    { ext: '.svg', mime: 'image/svg+xml' },
  ];
  for (const c of candidates) {
    const fp = path.join(donateDir, `${baseName}${c.ext}`);
    if (existsSync(fp)) {
      const buf = readFileSync(fp);
      return {
        file: `${baseName}${c.ext}`,
        dataUri: `data:${c.mime};base64,${buf.toString('base64')}`,
      };
    }
  }
  return { file: null, dataUri: '' };
}

const buildResult = await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120'],
  minify: true,
  write: false,
});

const jsCode = buildResult.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
const template = readFileSync(templatePath, 'utf8');
if (!template.includes('<!--__MCP_APP_SCRIPT__-->')) {
  throw new Error('Missing <!--__MCP_APP_SCRIPT__--> marker in market-template.html');
}

const wechatAsset = resolveDonateAssetDataUri('wechat');
const alipayAsset = resolveDonateAssetDataUri('alipay');

let finalHtml = template;
if (finalHtml.includes('__DONATE_WECHAT_DATA_URI__')) {
  finalHtml = finalHtml.replace(/__DONATE_WECHAT_DATA_URI__/g, () => wechatAsset.dataUri);
}
if (finalHtml.includes('__DONATE_ALIPAY_DATA_URI__')) {
  finalHtml = finalHtml.replace(/__DONATE_ALIPAY_DATA_URI__/g, () => alipayAsset.dataUri);
}
finalHtml = finalHtml.replace('<!--__MCP_APP_SCRIPT__-->', () => `<script>${jsCode}</script>`);

// Strict self-check: ensure no unreplaced markers or syntax corruption
if (finalHtml.includes('<!--__MCP_APP_SCRIPT__-->')) {
  throw new Error('Build self-check failed: script marker leaked into output HTML');
}
if (finalHtml.includes('__DONATE_WECHAT_DATA_URI__') || finalHtml.includes('__DONATE_ALIPAY_DATA_URI__')) {
  throw new Error('Build self-check failed: donate asset marker leaked into output HTML');
}
if (finalHtml.indexOf('<!doctype html>') !== finalHtml.lastIndexOf('<!doctype html>')) {
  throw new Error('Build self-check failed: duplicated HTML prefix detected');
}
new Function(jsCode);

mkdirSync(outDir, { recursive: true });
writeFileSync(outHtmlPath, finalHtml, 'utf8');

console.log(
  `[build-app] Built single-file MCP App HTML (${Math.round(Buffer.byteLength(finalHtml, 'utf8') / 1024)} KiB, donate=${wechatAsset.file || 'none'}/${alipayAsset.file || 'none'}) -> ${outHtmlPath}`,
);
