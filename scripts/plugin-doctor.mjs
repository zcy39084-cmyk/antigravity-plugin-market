#!/usr/bin/env node
// Cross-platform CLI for Antigravity Plugin Market runtime health check & live refresh.
// Usage:
//   node scripts/plugin-doctor.mjs
//   node scripts/plugin-doctor.mjs --fix
//   node scripts/plugin-doctor.mjs --plugin <dir> [--fix]

import {
  refreshAllPluginsRuntime,
  repairPluginRuntime,
  runFullPluginHealthAudit,
} from '../sidecars/market_hub/runtime-doctor.mjs';

const args = process.argv.slice(2);
const wantFix = args.includes('--fix');
const pluginIdx = args.indexOf('--plugin');
const targetPlugin = pluginIdx >= 0 ? args[pluginIdx + 1] : null;

const main = async () => {
  if (targetPlugin) {
    if (wantFix) {
      const res = await repairPluginRuntime(targetPlugin, 'auto');
      console.log(JSON.stringify({ dir: res.dir, before: res.beforeStatus, after: res.afterStatus, steps: res.steps }, null, 2));
      return;
    }
    const audit = await runFullPluginHealthAudit();
    const report = audit.byDir[targetPlugin.toLowerCase()];
    if (!report) {
      console.error(`Plugin not found: ${targetPlugin}`);
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (wantFix) {
    const res = await refreshAllPluginsRuntime({ autoFix: true });
    console.log(`Health refresh complete (${res.audit.counts.healthy}/${res.audit.counts.total} healthy, ${res.steps.length} actions)`);
    for (const s of res.steps) {
      console.log(`  [${s.ok ? 'OK' : 'WARN'}] ${s.dir}: ${s.message}`);
    }
    return;
  }

  const audit = await runFullPluginHealthAudit();
  console.log(
    `Antigravity Plugin Doctor: ${audit.counts.total} total | ${audit.counts.healthy} healthy | ${audit.counts.warn} warn | ${audit.counts.error} error | ${audit.counts.disabled} disabled`,
  );
  for (const p of audit.plugins) {
    console.log(`  - [${p.status.toUpperCase()}] ${p.dir} (${p.location}): ${p.summary}`);
  }
};

main().catch((err) => {
  console.error(err?.message || err);
  process.exitCode = 1;
});
