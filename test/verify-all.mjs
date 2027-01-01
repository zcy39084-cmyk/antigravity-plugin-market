#!/usr/bin/env node
// Automated verification suite for Antigravity 插件市场 (Windows / macOS / Linux, 100% offline)

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name}: ${err?.stack || err}`);
  }
}

function walkRepoFiles(dir, out = []) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === '.git') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkRepoFiles(full, out);
    else out.push(full);
  }
  return out;
}

function makeTarGzBuffer(entries) {
  const blocks = [];
  for (const ent of entries) {
    const data = Buffer.isBuffer(ent.content) ? ent.content : Buffer.from(ent.content || '', 'utf8');
    const hdr = Buffer.alloc(512, 0);
    hdr.write(ent.name, 0, 100, 'utf8');
    hdr.write('0000644\0', 100, 8, 'ascii');
    hdr.write('0000000\0', 108, 8, 'ascii');
    hdr.write('0000000\0', 116, 8, 'ascii');
    hdr.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
    hdr.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136, 12, 'ascii');
    hdr.write('        ', 148, 8, 'ascii');
    hdr.write(ent.typeFlag || '0', 156, 1, 'ascii');
    if (ent.linkname) hdr.write(ent.linkname, 157, 100, 'utf8');
    hdr.write('ustar\0', 257, 6, 'ascii');
    hdr.write('00', 263, 2, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += hdr[i];
    hdr.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
    blocks.push(hdr);
    if (data.length > 0) {
      blocks.push(data);
      const rem = data.length % 512;
      if (rem !== 0) blocks.push(Buffer.alloc(512 - rem, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

console.log('=== Antigravity Plugin Market Verification Suite ===');

await test('1. All .mjs modules pass Node.js syntax check', () => {
  const mjsFiles = walkRepoFiles(REPO_ROOT).filter((f) => f.endsWith('.mjs'));
  assert.ok(mjsFiles.length >= 7, 'Expected at least 7 .mjs files');
  for (const f of mjsFiles) {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  }
});

await test('2. Zero private/hardcoded personal leaks across entire repository', () => {
  const leakRe =
    /D:\\AI|D:\/AI|Gemini工作区|D\s*盘|C\s*盘|shadowedByCDrive|patch[-_]?factory|补丁工厂|localPatch|pfBrief|43197|legacyC|9339|Users\\Z|Users\/Z|AGY Hub|agy-github-market/gi;
  const files = walkRepoFiles(REPO_ROOT).filter((f) => {
    const rel = path.relative(REPO_ROOT, f).replace(/\\/g, '/');
    return rel !== 'test/verify-all.mjs' && !/\.(png|jpe?g|webp|ico|woff2?)$/i.test(rel);
  });
  const leaks = [];
  for (const f of files) {
    const rel = path.relative(REPO_ROOT, f).replace(/\\/g, '/');
    const lines = readFileSync(f, 'utf8').split(/\r?\n/);
    lines.forEach((l, i) => {
      const m = l.match(leakRe);
      if (m) leaks.push(`${rel}:${i + 1} (${m.join(', ')})`);
    });
  }
  assert.equal(leaks.length, 0, `Found private leaks:\n${leaks.slice(0, 15).join('\n')}`);
});

await test('3. JSON manifests & catalog integrity + version alignment', () => {
  const pluginJson = JSON.parse(readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
  const pkgJson = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const mcpCfg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'mcp_config.json'), 'utf8'));
  const sidecarJson = JSON.parse(readFileSync(path.join(REPO_ROOT, 'sidecars/market_hub/sidecar.json'), 'utf8'));
  const catalog = JSON.parse(readFileSync(path.join(REPO_ROOT, 'sidecars/market_hub/catalog.json'), 'utf8'));

  assert.equal(pluginJson.name, 'antigravity-plugin-market');
  assert.equal(pluginJson.version, pkgJson.version);
  assert.equal(pluginJson.license, 'MIT');
  assert.ok(mcpCfg.mcpServers?.hub?.command === 'node');
  assert.ok(sidecarJson.has_web_ui === true);
  assert.ok(Array.isArray(catalog.plugins) && catalog.plugins.length >= 20);
  const ids = new Set(catalog.plugins.map((p) => p.id));
  assert.equal(ids.size, catalog.plugins.length, 'Duplicate catalog plugin IDs found');
});

await test('4. Single-file MCP App & Sidecar HTML integrity', () => {
  const distHtmlPath = path.join(REPO_ROOT, 'mcp/dist/market-app.html');
  assert.ok(existsSync(distHtmlPath), 'mcp/dist/market-app.html must exist');
  const distHtml = readFileSync(distHtmlPath, 'utf8');
  assert.ok(!distHtml.includes('<!--__MCP_APP_SCRIPT__-->'), 'Unreplaced build marker in dist HTML');
  assert.ok(distHtml.includes('Antigravity 插件市场'), 'Brand missing in dist HTML');

  const sidecarHtml = readFileSync(path.join(REPO_ROOT, 'sidecars/market_hub/index.html'), 'utf8');
  const scripts = sidecarHtml.match(/<script>([\s\S]*?)<\/script>/g) || [];
  assert.ok(scripts.length >= 1);
  new Function(scripts[scripts.length - 1].replace(/^<script>|<\/script>$/g, ''));
});

await test('5. tar-extract security: valid extract + Zip-Slip & symlink rejection', async () => {
  const { extractTarGzSafe } = await import(pathToFileURL(path.join(REPO_ROOT, 'sidecars/market_hub/tar-extract.mjs')).href);
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'agy-mkt-tar-'));
  try {
    const okBuf = makeTarGzBuffer([
      { name: 'repo-main/plugin.json', content: JSON.stringify({ name: 'demo', version: '1.0.0' }) },
      { name: 'repo-main/README.md', content: '# Demo' },
    ]);
    const okOut = path.join(tmp, 'ok');
    const info = extractTarGzSafe(okBuf, okOut, { stripRoot: true });
    assert.equal(info.extractedFiles, 2);
    assert.ok(existsSync(path.join(okOut, 'plugin.json')));

    const slipBuf = makeTarGzBuffer([{ name: 'repo-main/../../evil.txt', content: 'pwn' }]);
    const slipOut = path.join(tmp, 'slip');
    const slipInfo = extractTarGzSafe(slipBuf, slipOut, { stripRoot: true });
    assert.equal(slipInfo.extractedFiles, 0);
    assert.equal(existsSync(path.join(tmp, 'evil.txt')), false);

    const symBuf = makeTarGzBuffer([{ name: 'repo-main/link', typeFlag: '2', linkname: '/etc/passwd' }]);
    const symOut = path.join(tmp, 'sym');
    const symInfo = extractTarGzSafe(symBuf, symOut, { stripRoot: true });
    assert.equal(symInfo.extractedFiles, 0);
    assert.equal(existsSync(path.join(symOut, 'link')), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

await test('6. Cross-platform default storage & custom workspace isolation (anti-self-delete)', () => {
  const tmpHome = mkdtempSync(path.join(os.tmpdir(), 'agy-mkt-home-'));
  const tmpCustom = mkdtempSync(path.join(os.tmpdir(), 'agy-mkt-custom-'));
  const spUrl = pathToFileURL(path.join(REPO_ROOT, 'sidecars/market_hub/storage-paths.mjs')).href;
  try {
    const defaultOut = execFileSync(
      process.execPath,
      ['-e', `import(${JSON.stringify(spUrl)}).then(m => console.log(JSON.stringify({ mode: m.STORAGE_MODE, custom: m.IS_CUSTOM_PLUGINS_ROOT, plugins: m.PLUGINS_DIR, data: m.DATA_DIR, native: m.getNativePluginsDir(), same: m.isSamePath(m.PLUGINS_DIR, m.getNativePluginsDir()) })))`],
      {
        env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome, AGY_MARKET_WORKSPACE_ROOT: '' },
        encoding: 'utf8',
      },
    );
    const def = JSON.parse(defaultOut.trim());
    assert.equal(def.mode, 'native-default');
    assert.equal(def.custom, false);
    assert.equal(def.same, true);

    const customOut = execFileSync(
      process.execPath,
      ['-e', `import(${JSON.stringify(spUrl)}).then(m => console.log(JSON.stringify({ mode: m.STORAGE_MODE, custom: m.IS_CUSTOM_PLUGINS_ROOT, plugins: m.PLUGINS_DIR, data: m.DATA_DIR, same: m.isSamePath(m.PLUGINS_DIR, m.getNativePluginsDir()) })))`],
      {
        env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome, AGY_MARKET_WORKSPACE_ROOT: tmpCustom },
        encoding: 'utf8',
      },
    );
    const cus = JSON.parse(customOut.trim());
    assert.equal(cus.mode, 'env-workspace');
    assert.equal(cus.custom, true);
    assert.equal(cus.same, false);
    assert.ok(cus.plugins.includes('agy-plugins'));
    assert.ok(cus.data.includes('agy-market-data'));
  } finally {
    rmSync(tmpHome, { recursive: true, force: true });
    rmSync(tmpCustom, { recursive: true, force: true });
  }
});

await test('7. Engine functional test: dual-region routes, toggle, uninstall guard, translation polish & doctor', () => {
  const tmpWs = mkdtempSync(path.join(os.tmpdir(), 'agy-mkt-eng-'));
  const engUrl = pathToFileURL(path.join(REPO_ROOT, 'sidecars/market_hub/github-engine.mjs')).href;
  const script = `
    import assert from 'node:assert/strict';
    import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
    import path from 'node:path';
    const eng = await import(${JSON.stringify(engUrl)});

    // 1. State + storage check
    const st = eng.getMarketplaceState();
    assert.equal(st.ok, true);
    assert.equal(st.storage.storageMode, 'env-workspace');
    assert.equal('localPatches' in st, false);
    assert.equal('patchFactoryEntry' in st, false);

    // 2. Dual-region route priority: autoMirror=true puts GitHub Direct first + mirror second; autoMirror=false has 0 mirrors
    eng.saveSettings({ autoMirror: true });
    const specOn = await eng.resolveDownloadCandidates('owner/demo', 'main', false, { latestRelease: 'v1.0.0', checkedAt: new Date().toISOString() });
    const r0 = specOn.candidates[0].routes;
    assert.equal(r0[0].routeId, 'direct-codeload', 'Overseas direct-codeload must be priority 0');
    assert.ok(r0.length >= 2 && r0[1].routeId !== 'direct-codeload', 'Mirror should race at T=0ms');

    eng.saveSettings({ autoMirror: false });
    const specOff = await eng.resolveDownloadCandidates('owner/demo', 'main', false, { latestRelease: 'v1.0.0', checkedAt: new Date().toISOString() });
    for (const r of specOff.candidates[0].routes) {
      assert.ok(r.url.includes('github.com'), 'Non-GitHub mirror leaked when autoMirror=false: ' + r.url);
    }

    // 3. Toggle enable/disable + uninstall protection
    const demoDir = path.join(eng.PLUGINS_DIR, 'demo-plugin');
    mkdirSync(demoDir, { recursive: true });
    writeFileSync(path.join(demoDir, 'plugin.json'), JSON.stringify({ name: 'demo-plugin', version: '1.0.0' }));
    const dis = await eng.togglePluginEnabled('demo-plugin', false);
    assert.equal(dis.enabled, false);
    assert.equal(existsSync(path.join(demoDir, 'plugin.json.agy-disabled')), true);
    const ena = await eng.togglePluginEnabled('demo-plugin', true);
    assert.equal(ena.enabled, true);
    assert.equal(existsSync(path.join(demoDir, 'plugin.json')), true);

    await assert.rejects(() => eng.uninstallPlugin('../escape'));
    const rem = await eng.uninstallPlugin('demo-plugin');
    assert.equal(rem.ok, true);
    assert.equal(existsSync(demoDir), false);

    // 4. Translation term protection + health audit (zero prism)
    assert.equal(eng.needsChineseTranslation('Fast MCP server for Antigravity workflows'), true);
    assert.equal(eng.needsChineseTranslation('中文插件描述说明'), false);
    const prot = eng.protectTechTerms('Use Antigravity MCP with GitHub Skills');
    const restored = eng.restoreAndPolishDevZh(prot.masked, prot.tokens);
    assert.ok(restored.includes('Antigravity') && restored.includes('MCP'));

    const audit = await eng.runMarketplaceHealthAudit();
    assert.equal(audit.ok, true);
    for (const pl of audit.audit.plugins) {
      assert.equal('prism' in (pl.details || {}), false);
    }
    console.log('ENGINE_OK');
  `;
  try {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, AGY_MARKET_WORKSPACE_ROOT: tmpWs, HOME: tmpWs, USERPROFILE: tmpWs },
      encoding: 'utf8',
    });
    assert.ok(out.includes('ENGINE_OK'));
  } finally {
    rmSync(tmpWs, { recursive: true, force: true });
  }
});

await test('8. Sidecar HTTP server live probe (/health, /, /api/state, 403 CSRF guard)', async () => {
  const tmpWs = mkdtempSync(path.join(os.tmpdir(), 'agy-mkt-http-'));
  const child = spawn(process.execPath, [path.join(REPO_ROOT, 'sidecars/market_hub/main.mjs')], {
    env: {
      ...process.env,
      AGY_MARKET_WORKSPACE_ROOT: tmpWs,
      HOME: tmpWs,
      USERPROFILE: tmpWs,
      PORT: '0',
      ANTIGRAVITY_SIDECAR_UI_TOKEN: 'test-token-12345',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Sidecar startup timeout')), 8000);
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += d.toString();
        const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(buf);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Sidecar exited early: ${code}`));
      });
    });

    const h = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
    assert.equal(h.ok, true);

    const html = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text());
    assert.ok(html.includes('window.__MARKET_BOOT__'));

    const st = await fetch(`http://127.0.0.1:${port}/api/state`).then((r) => r.json());
    assert.equal(st.ok, true);

    const unauth = await fetch(`http://127.0.0.1:${port}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(unauth.status, 403);

    const auth = await fetch(`http://127.0.0.1:${port}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Market-Token': 'test-token-12345' },
      body: JSON.stringify({ autoMirror: true }),
    });
    assert.equal(auth.status, 200);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 250));
    rmSync(tmpWs, { recursive: true, force: true });
  }
});

await test('9. MCP JSON-RPC stdio server live probe (initialize, tools/list, resources/read, hub_action)', async () => {
  const tmpWs = mkdtempSync(path.join(os.tmpdir(), 'agy-mkt-mcp-'));
  const child = spawn(process.execPath, [path.join(REPO_ROOT, 'mcp/mcp-server.mjs')], {
    env: { ...process.env, AGY_MARKET_WORKSPACE_ROOT: tmpWs, HOME: tmpWs, USERPROFILE: tmpWs },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  try {
    const responses = new Map();
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl = buf.indexOf('\n');
      while (nl !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) {
          const msg = JSON.parse(line);
          if (msg.id !== undefined) responses.set(msg.id, msg);
        }
        nl = buf.indexOf('\n');
      }
    });

    const rpc = async (id, method, params = {}) => {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline) {
        if (responses.has(id)) return responses.get(id);
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`MCP RPC timeout on ${method}`);
    };

    const init = await rpc(1, 'initialize', { protocolVersion: '2025-03-26' });
    assert.equal(init.result.serverInfo.name, 'antigravity-plugin-market');

    const tools = await rpc(2, 'tools/list');
    assert.ok(tools.result.tools.some((t) => t.name === 'open_plugin_market'));
    assert.ok(tools.result.tools.some((t) => t.name === 'hub_action'));

    const resList = await rpc(3, 'resources/list');
    const uri = resList.result.resources[0].uri;
    assert.equal(uri, 'ui://antigravity-plugin-market/market.html');

    const resRead = await rpc(4, 'resources/read', { uri });
    assert.equal(resRead.result.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(resRead.result.contents[0].text.includes('Antigravity 插件市场'));

    const act = await rpc(5, 'tools/call', { name: 'hub_action', arguments: { action: 'get_state', payload: {} } });
    assert.equal(act.result.structuredContent.ok, true);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 250));
    rmSync(tmpWs, { recursive: true, force: true });
  }
});

await test('10. v1.1.0 setup guide (zero secret leaks), cross-host warning & privacy-safe backup/restore', () => {
  const tmpWs = mkdtempSync(path.join(os.tmpdir(), 'agy-mkt-v11-'));
  const engUrl = pathToFileURL(path.join(REPO_ROOT, 'sidecars/market_hub/github-engine.mjs')).href;
  const script = `
    import assert from 'node:assert/strict';
    import { mkdirSync, writeFileSync } from 'node:fs';
    import path from 'node:path';
    const eng = await import(${JSON.stringify(engUrl)});

    // 1. Setup guide checks env var existence ONLY, never echoes secret value!
    const secretVal = 'SUPER_SECRET_TOKEN_DO_NOT_LEAK_999';
    process.env.DEMO_API_KEY = secretVal;
    const demoDir = path.join(eng.PLUGINS_DIR, 'demo-setup');
    mkdirSync(demoDir, { recursive: true });
    writeFileSync(path.join(demoDir, 'plugin.json'), JSON.stringify({ name: 'demo-setup', version: '1.0.0' }));
    writeFileSync(path.join(demoDir, 'package.json'), JSON.stringify({ dependencies: { 'fake-pkg': '^1.0.0' } }));
    writeFileSync(path.join(demoDir, 'mcp_config.json'), JSON.stringify({
      mcpServers: { demo: { command: 'node', args: ['index.js'], env: { DEMO_API_KEY: '\${DEMO_API_KEY}', MISSING_KEY: '' } } }
    }));
    const sg = eng.inspectPluginSetupRequirements('demo-setup');
    assert.equal(sg.ok, true);
    assert.equal(sg.needsAttention, true);
    assert.equal(sg.missingDeps.length, 1);
    assert.equal(JSON.stringify(sg).includes(secretVal), false, 'Secret value leaked into setup guide!');
    assert.equal(sg.envVars.find(e => e.name === 'DEMO_API_KEY')?.configured, true);
    assert.equal(sg.envVars.find(e => e.name === 'MISSING_KEY')?.configured, false);

    // 2. Cross-host mismatch detection
    const vs = eng.detectCrossHostMismatch({ repo: 'a/b', name: 'b', description: 'VS Code extension', topics: ['vscode'] });
    assert.equal(vs.mismatch, true);
    assert.equal(vs.targetHost, 'VS Code');
    const agy = eng.detectCrossHostMismatch({ repo: 'a/c', name: 'c', rootNames: ['plugin.json'] });
    assert.equal(agy.mismatch, false);

    // 3. Privacy-safe manifest export excludes token & local paths
    eng.saveSettings({ githubToken: 'ghp_FAKE_SECRET_1234567890' });
    const exp = eng.exportInstalledManifest();
    assert.equal(exp.ok, true);
    const serialized = JSON.stringify(exp.manifest);
    assert.equal(serialized.includes('ghp_FAKE_SECRET_1234567890'), false, 'Token leaked in export!');
    assert.equal(serialized.includes(tmpWs), false, 'Local workspace path leaked in export!');
    const list = eng.listExportedBackups();
    assert.ok(list.backups.length >= 1);
    console.log('V11_OK');
  `.replace('tmpWs', JSON.stringify(tmpWs));
  try {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, AGY_MARKET_WORKSPACE_ROOT: tmpWs, HOME: tmpWs, USERPROFILE: tmpWs },
      encoding: 'utf8',
    });
    assert.ok(out.includes('V11_OK'));
  } finally {
    rmSync(tmpWs, { recursive: true, force: true });
  }
});

await test('11. v1.1.0 Sidecar HTTP hardening (Host/Origin anti-DNS-rebinding + Nonce CSP)', async () => {
  const tmpWs = mkdtempSync(path.join(os.tmpdir(), 'agy-mkt-csp-'));
  const child = spawn(process.execPath, [path.join(REPO_ROOT, 'sidecars/market_hub/main.mjs')], {
    env: {
      ...process.env,
      AGY_MARKET_WORKSPACE_ROOT: tmpWs,
      HOME: tmpWs,
      USERPROFILE: tmpWs,
      PORT: '0',
      ANTIGRAVITY_SIDECAR_UI_TOKEN: 'csp-tok-123',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Sidecar timeout')), 8000);
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += d.toString();
        const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(buf);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
    });

    const pageRes = await fetch(`http://127.0.0.1:${port}/`);
    const csp = pageRes.headers.get('content-security-policy') || '';
    const html = await pageRes.text();
    const nm = /'nonce-([0-9a-f]{32})'/.exec(csp);
    assert.ok(nm, 'Missing per-request random nonce in CSP header');
    assert.ok(html.includes(`nonce="${nm[1]}"`), 'Nonce missing from injected script tag');
    assert.equal(pageRes.headers.get('x-content-type-options'), 'nosniff');

    const badOrigin = await fetch(`http://127.0.0.1:${port}/api/state`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(badOrigin.status, 403, 'Cross-origin request must be rejected with 403');

    // v1.2.0 Donate QR asset serving
    const wechatRes = await fetch(`http://127.0.0.1:${port}/assets/donate/wechat`);
    const alipayRes = await fetch(`http://127.0.0.1:${port}/assets/donate/alipay`);
    assert.equal(wechatRes.status, 200, 'WeChat donate QR endpoint must return 200');
    assert.equal(alipayRes.status, 200, 'Alipay donate QR endpoint must return 200');
    assert.ok((wechatRes.headers.get('content-type') || '').startsWith('image/'), 'WeChat asset must have image/* content-type');
    assert.ok((alipayRes.headers.get('content-type') || '').startsWith('image/'), 'Alipay asset must have image/* content-type');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 250));
    rmSync(tmpWs, { recursive: true, force: true });
  }
});

await test('12. v1.2.0 Governance (bookmarks, version lock, 4-type conflict radar, Fort-Knox 2-step storage cleaner)', async () => {
  const tmpWs = mkdtempSync(path.join(os.tmpdir(), 'agy-mkt-v12-'));
  const script = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import path from 'node:path';
    import * as eng from ${JSON.stringify(pathToFileURL(path.join(REPO_ROOT, 'sidecars/market_hub/github-engine.mjs')).href)};

    // A) Zero-download bookmarks
    const b1 = eng.toggleBookmark({ repo: 'demo-org/demo-plugin', titleZh: '演示插件' });
    assert.equal(b1.ok, true);
    assert.equal(b1.bookmarked, true);
    assert.equal(eng.loadBookmarks().length, 1);
    const b2 = eng.toggleBookmark({ repo: 'demo-org/demo-plugin' });
    assert.equal(b2.bookmarked, false);
    assert.equal(eng.loadBookmarks().length, 0);

    // B) Version lock & skippedRelease
    const lk1 = eng.setPluginVersionLock({ id: 'demo-p', locked: true, lockedVersion: 'v1.0.0', skippedRelease: 'v1.1.0' });
    assert.equal(lk1.ok, true);
    assert.equal(lk1.lock.locked, true);
    assert.equal(lk1.lock.skippedRelease, 'v1.1.0');

    // C) 4-type static conflict radar (duplicate skill name + duplicate MCP name + duplicate sidecar port)
    const pA = path.join(eng.PLUGINS_DIR, 'plugin-alpha');
    const pB = path.join(eng.PLUGINS_DIR, 'plugin-beta');
    fs.mkdirSync(path.join(pA, 'skills', 'shared-skill'), { recursive: true });
    fs.mkdirSync(path.join(pB, 'skills', 'shared-skill'), { recursive: true });
    fs.mkdirSync(path.join(pA, 'sidecars', 'sc_a'), { recursive: true });
    fs.mkdirSync(path.join(pB, 'sidecars', 'sc_b'), { recursive: true });
    fs.writeFileSync(path.join(pA, 'skills', 'shared-skill', 'SKILL.md'), '---\\nname: shared-skill\\ndescription: A\\n---\\n');
    fs.writeFileSync(path.join(pB, 'skills', 'shared-skill', 'SKILL.md'), '---\\nname: shared-skill\\ndescription: B\\n---\\n');
    fs.writeFileSync(path.join(pA, 'plugin.json'), JSON.stringify({ name: 'plugin-alpha', version: '1.0.0' }));
    fs.writeFileSync(path.join(pB, 'plugin.json'), JSON.stringify({ name: 'plugin-beta', version: '1.0.0' }));
    fs.writeFileSync(path.join(pA, 'mcp_config.json'), JSON.stringify({ mcpServers: { shared_mcp: { command: 'node', args: ['a.mjs'] } } }));
    fs.writeFileSync(path.join(pB, 'mcp_config.json'), JSON.stringify({ mcpServers: { shared_mcp: { command: 'node', args: ['b.mjs'] } } }));
    fs.writeFileSync(path.join(pA, 'sidecars', 'sc_a', 'sidecar.json'), JSON.stringify({ id: 'sc_a', port: 43999 }));
    fs.writeFileSync(path.join(pB, 'sidecars', 'sc_b', 'sidecar.json'), JSON.stringify({ id: 'sc_b', port: 43999 }));

    const radar = eng.scanPluginConflicts();
    assert.equal(radar.ok, true);
    const types = new Set((radar.conflicts || []).map((c) => c.type));
    assert.ok(types.has('skill_collision'), 'Conflict radar must catch duplicate skill names');
    assert.ok(types.has('mcp_collision'), 'Conflict radar must catch duplicate MCP server names');
    assert.ok(types.has('port_collision'), 'Conflict radar must catch colliding Sidecar ports');

    // D) Fort-Knox 2-step workspace storage inspector & cleaner
    const orphanTmp = path.join(eng.DATA_DIR, 'staging', 'orphan-123');
    fs.mkdirSync(orphanTmp, { recursive: true });
    fs.writeFileSync(path.join(orphanTmp, 'junk.bin'), 'x'.repeat(2048));
    // Age mtime > 2 hours so orphan staging is eligible
    const oldTime = new Date(Date.now() - 3 * 3600 * 1000);
    fs.utimesSync(orphanTmp, oldTime, oldTime);

    const inspect = eng.inspectWorkspaceStorage();
    assert.equal(inspect.ok, true);
    assert.ok((inspect.pluginsBreakdown || []).length >= 2);
    const preview = eng.previewStorageCleanup({ categories: ['stale_staging'] });
    assert.equal(preview.ok, true);
    assert.ok((preview.totalItems ?? (preview.items || []).length) >= 1, 'Preview must find aged orphan staging dir');

    // Refuse without confirm: true
    let rejectedWithoutConfirm = false;
    try {
      eng.executeStorageCleanup({ categories: ['stale_staging'], confirm: false });
    } catch {
      rejectedWithoutConfirm = true;
    }
    assert.equal(rejectedWithoutConfirm, true, 'Cleaner must refuse execution without confirm: true');

    // Execute with confirm: true and verify protected plugins are untouched
    const cleaned = eng.executeStorageCleanup({ categories: ['stale_staging'], confirm: true });
    assert.equal(cleaned.ok, true);
    assert.equal(fs.existsSync(orphanTmp), false, 'Orphan staging dir should be removed');
    assert.equal(fs.existsSync(path.join(pA, 'plugin.json')), true, 'Installed plugin must remain strictly protected');
    console.log('V12_GOV_OK');
  `;
  try {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, AGY_MARKET_WORKSPACE_ROOT: tmpWs, HOME: tmpWs, USERPROFILE: tmpWs },
      encoding: 'utf8',
    });
    assert.ok(out.includes('V12_GOV_OK'));
  } finally {
    rmSync(tmpWs, { recursive: true, force: true });
  }
});

await test('13. v1.2.0 Sponsors security validator (HTTPS-only, XSS-safe, expiry, slot caps, opt-out) & MCP App donate Data URIs', async () => {
  const spMod = await import(pathToFileURL(path.join(REPO_ROOT, 'sidecars/market_hub/sponsors-engine.mjs')).href);

  // Security validation: reject http:, javascript:, expired, oversized, HTML tags, cap 1 featured + 2 partner
  const sample = {
    schemaVersion: 1,
    items: [
      { id: 'xss-bad', tier: 'featured', name: '<script>alert(1)</script>Bad', tagline: 'x', url: 'javascript:alert(1)' },
      { id: 'http-bad', tier: 'featured', name: 'Insecure', tagline: 'x', url: 'http://example.com' },
      { id: 'expired', tier: 'featured', name: 'Old', tagline: 'x', url: 'https://example.com', expiresAt: '2020-01-01' },
      { id: 'feat-1', tier: 'featured', name: '<b>GoodTool</b>', tagline: 'Fast OSS helper', url: 'https://example.com/good', expiresAt: '2099-12-31' },
      { id: 'feat-2', tier: 'featured', name: 'ExtraFeat', tagline: 'Should be capped', url: 'https://example.com/f2', expiresAt: '2099-12-31' },
      { id: 'part-1', tier: 'partner', name: 'Partner1', tagline: 'P1', url: 'https://example.com/p1', expiresAt: '2099-12-31' },
      { id: 'part-2', tier: 'partner', name: 'Partner2', tagline: 'P2', url: 'https://example.com/p2', expiresAt: '2099-12-31' },
      { id: 'part-3', tier: 'partner', name: 'Partner3', tagline: 'Should be capped', url: 'https://example.com/p3', expiresAt: '2099-12-31' },
    ],
  };
  const clean = spMod.sanitizeSponsorManifest(sample);
  assert.equal(clean.items.length, 3, 'Must cap at 1 featured + 2 partner valid HTTPS items');
  assert.equal(clean.items[0].id, 'feat-1');
  assert.equal(clean.items[0].name.includes('<'), false, 'Must strip HTML tags from sponsor text');
  assert.equal(clean.items.filter((i) => i.tier === 'featured').length, 1);
  assert.equal(clean.items.filter((i) => i.tier === 'partner').length, 2);

  // Opt-out toggle returns empty with zero remote fetch
  const disabled = spMod.getSponsorsState({ showSponsors: false });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.items.length, 0);

  // MCP App built bundle must have inlined data:image/* QR URIs and no unreplaced placeholders
  const builtHtml = readFileSync(path.join(REPO_ROOT, 'mcp/dist/market-app.html'), 'utf8');
  assert.equal(builtHtml.includes('__DONATE_WECHAT_DATA_URI__'), false, 'WeChat placeholder must be replaced');
  assert.equal(builtHtml.includes('__DONATE_ALIPAY_DATA_URI__'), false, 'Alipay placeholder must be replaced');
  assert.ok(builtHtml.includes('data:image/'), 'Built MCP App HTML must inline donate QR as data:image/*');
});

await test('14. UI <-> Backend endpoint parity (Sidecar & MCP App)', async () => {
  const html = readFileSync(path.join(REPO_ROOT, 'sidecars/market_hub/index.html'), 'utf8');
  const mainJs = readFileSync(path.join(REPO_ROOT, 'sidecars/market_hub/main.mjs'), 'utf8');
  const htmlApis = [...new Set([...html.matchAll(/['"](\/api\/[a-z0-9/_-]+|\/assets\/[a-z0-9/_-]+)['"]/gi)].map((m) => m[1]))];
  const missingSidecar = htmlApis.filter((ep) => !mainJs.includes(`'${ep}'`) && !mainJs.includes(`"${ep}"`));
  assert.deepEqual(missingSidecar, [], `Sidecar main.mjs missing routes: ${missingSidecar.join(', ')}`);

  const client = readFileSync(path.join(REPO_ROOT, 'mcp/app-client.mjs'), 'utf8');
  const server = readFileSync(path.join(REPO_ROOT, 'mcp/mcp-server.mjs'), 'utf8');
  const actions = [...new Set([...client.matchAll(/callAction\(\s*['"]([a-z0-9_-]+)['"]/gi)].map((m) => m[1]))];
  const missingMcp = actions.filter((a) => !server.includes(`'${a}'`) && !server.includes(`"${a}"`));
  assert.deepEqual(missingMcp, [], `MCP server missing actions: ${missingMcp.join(', ')}`);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
