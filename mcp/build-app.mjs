#!/usr/bin/env node
// Bundles mcp/app-client.mjs (including @modelcontextprotocol/ext-apps) into a single
// self-contained HTML file at mcp/dist/market-app.html for Antigravity MCP Apps CSP compliance.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const entryPath = path.join(__dirname, 'app-client.mjs');
const templatePath = path.join(__dirname, 'market-template.html');
const outDir = path.join(__dirname, 'dist');
const outHtmlPath = path.join(__dirname, 'dist', 'market-app.html');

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

const finalHtml = template.replace('<!--__MCP_APP_SCRIPT__-->', () => `<script>${jsCode}</script>`);

// Strict self-check: ensure no replace() $&/$` corruption and valid JS syntax
if (finalHtml.includes('<!--__MCP_APP_SCRIPT__-->')) {
  throw new Error('Build self-check failed: marker leaked into output HTML');
}
if (finalHtml.indexOf('<!doctype html>') !== finalHtml.lastIndexOf('<!doctype html>')) {
  throw new Error('Build self-check failed: duplicated HTML prefix detected');
}
new Function(jsCode);

mkdirSync(outDir, { recursive: true });
writeFileSync(outHtmlPath, finalHtml, 'utf8');

console.log(
  `[build-app] Built single-file MCP App HTML (${Math.round(Buffer.byteLength(finalHtml, 'utf8') / 1024)} KiB) -> ${outHtmlPath}`,
);
