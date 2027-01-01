// Antigravity 插件市场 MCP App Client (v1.2.0) — uses official @modelcontextprotocol/ext-apps SDK
// Works full-page from Antigravity's left sidebar (`global`) AND in `aux_pane`!

import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const THEMES = ['auto', 'dark', 'light', 'glass'];
const THEME_LABELS = { auto: '◐ 自动', dark: '☾ 深色', light: '☀ 浅色', glass: '❖ 玻璃' };

const uiState = {
  data: null,
  activeCat: 'all',
  search: '',
  sort: 'composite',
  filters: { native: false, official: false, englishOnly: false, installed: false, enabledOnly: false, disabledOnly: false, updatable: false },
  selectedId: null,
  confirmUninstallDir: null,
  busyIds: new Set(),
  installProgress: new Map(),
  setupGuides: new Map(),
  setupLoadingDirs: new Set(),
  setupInstallingDirs: new Set(),
  readmeCache: new Map(),
  readmeLoadingRepos: new Set(),
  backups: [],
  backupBusy: false,
  storageInfo: null,
  storageLoading: false,
  storageSelectedCats: new Set(['stale_staging', 'pending_cleanup', 'npm_cache']),
  storagePreview: null,
  storageCleaning: false,
  togglingDirs: new Set(),
  translations: new Map(), // rawText.trim() -> zhText
  translatedCardIds: new Set(), // card/drawer/gh IDs currently showing Chinese translation
  translatingIds: new Set(), // currently translating card/drawer IDs
  batchTranslating: false,
  ghTranslatingAll: false,
  syncing: false,
  refreshingPage: false,
  lastPageRefreshAt: 0,
  discovering: false,
  ghSearchItems: null,
  ghSearching: false,
  historyModal: {
    open: false,
    id: null,
    repo: null,
    title: '',
    loading: false,
    data: null,
    error: null,
    confirmRef: null,
    rollingRef: null,
  },
  healthModal: {
    open: false,
    loading: false,
    refreshingAll: false,
    repairingDir: null,
    lastSteps: [],
    autoAuditedOnce: false,
  },
  theme: 'auto',
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatStars(n) {
  if (n === null || n === undefined) return '同步中';
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

function formatRelativeTime(iso) {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  const days = Math.floor(diffSec / 86400);
  if (days < 30) return `${days}天前`;
  if (days < 365) return `${Math.floor(days / 30)}个月前`;
  return `${Math.floor(days / 365)}年前`;
}

function toast(msg, type = 'ok', duration = 4200) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('toastStack').appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, duration);
}

const app = new App({ name: 'Antigravity 插件市场', version: '1.2.0' }, {});

function parseToolPayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    if (result.isError || result.structuredContent.ok === false) {
      throw new Error(result.structuredContent.error || '操作失败');
    }
    return result.structuredContent;
  }
  const textBlock = Array.isArray(result?.content)
    ? result.content.find((c) => c?.type === 'text' && typeof c.text === 'string')
    : null;
  if (result?.isError) {
    throw new Error(textBlock?.text || '工具执行失败');
  }
  if (textBlock?.text) {
    try {
      const parsed = JSON.parse(textBlock.text);
      if (parsed?.ok === false) throw new Error(parsed.error || '操作失败');
      return parsed;
    } catch {
      return { ok: true, text: textBlock.text };
    }
  }
  return { ok: true };
}

async function callAction(action, payload = {}) {
  const longActions = new Set([
    'install',
    'update_all',
    'sync',
    'check_updates',
    'github_search',
    'github_probe',
    'discover_new',
    'approve_candidate',
    'repair_plugin',
    'refresh_runtime_all',
    'install_deps',
    'fetch_readme',
    'restore_manifest',
  ]);
  const opts = longActions.has(action) ? { timeout: 180_000 } : { timeout: 60_000 };
  const result = await app.callServerTool(
    {
      name: 'hub_action',
      arguments: { action, payload },
    },
    opts,
  );
  return parseToolPayload(result);
}

function applyTheme(t, persist = false) {
  const valid = THEMES.includes(t) ? t : 'auto';
  uiState.theme = valid;
  document.documentElement.setAttribute('data-theme', valid);
  $('btnTheme').textContent = THEME_LABELS[valid];
  if (persist) {
    void callAction('save_settings', { theme: valid }).catch(() => {});
  }
}

function applyHostContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute('data-host-theme', ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function tierWeight(tier) {
  if (tier === 'S+') return 4;
  if (tier === 'S') return 3;
  if (tier === 'A+') return 2;
  return 1;
}
function tierClass(tier) {
  if (tier === 'S+') return 'tier-splus';
  if (tier === 'S') return 'tier-s';
  if (tier === 'A+') return 'tier-aplus';
  return 'tier-custom';
}
function tierLabel(tier) {
  if (tier === 'S+') return 'S+ 必装';
  if (tier === 'S') return 'S 精选';
  if (tier === 'A+') return 'A+ 推荐';
  return tier || '社区';
}
function categoryIcon(catId) {
  const cats = uiState.data?.categories || [];
  return cats.find((c) => c.id === catId)?.icon || '✦';
}

function needsChineseTranslation(text) {
  const s = String(text || '').trim();
  if (s.length < 10) return false;
  const latin = s.match(/[A-Za-z]/g) || [];
  if (latin.length < 12) return false;
  const cjk = s.match(/[\u4e00-\u9fff]/g) || [];
  const total = latin.length + cjk.length;
  return total > 0 && cjk.length / total < 0.18;
}

function hasEnglishContent(p) {
  if (!p) return false;
  return Boolean(
    p.needsTranslation ||
      p.lang === 'en' ||
      needsChineseTranslation(p.summaryZh || p.githubDescription || '') ||
      needsChineseTranslation(p.reasonZh || ''),
  );
}

function getDisplayText(rawText, itemKey) {
  const clean = String(rawText || '').trim();
  if (!clean) return '';
  if (!uiState.translatedCardIds.has(itemKey)) return clean;
  return uiState.translations.get(clean) || clean;
}

function isShowingTranslated(rawText, itemKey) {
  const clean = String(rawText || '').trim();
  return Boolean(clean && uiState.translatedCardIds.has(itemKey) && uiState.translations.has(clean));
}

function hydrateCachedTranslations(stateData) {
  for (const p of stateData?.plugins || []) {
    const ct = p.cachedTranslation;
    if (!ct) continue;
    const titleRaw = String(p.titleZh || '').trim();
    if (ct.title && titleRaw) uiState.translations.set(titleRaw, ct.title);
    const sumRaw = String(p.summaryZh || p.githubDescription || '').trim();
    if (ct.summary && sumRaw) uiState.translations.set(sumRaw, ct.summary);
    const rsnRaw = String(p.reasonZh || '').trim();
    if (ct.reason && rsnRaw) uiState.translations.set(rsnRaw, ct.reason);
    if (Array.isArray(ct.highlights) && Array.isArray(p.highlights)) {
      p.highlights.forEach((h, i) => {
        const hRaw = String(h || '').trim();
        if (ct.highlights[i] && hRaw) uiState.translations.set(hRaw, ct.highlights[i]);
      });
    }
    // User-translated cached plugins stay translated automatically; curated English plugins default to authentic EN until clicked (0ms instant switch!)
    if (ct.source === 'cache' && (ct.summary || ct.title)) {
      uiState.translatedCardIds.add(p.id);
    }
  }
}

async function translateTextsBatch(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return { translatedCount: 0, cachedCount: 0, failedCount: 0, elapsedMs: 0 };
  }
  const res = await callAction('translate_texts', { items });
  const map = res?.results || {};
  for (const it of items) {
    const r = map[it.key];
    if (r && typeof r.zh === 'string' && r.zh.trim()) {
      uiState.translations.set(String(it.text || '').trim(), r.zh.trim());
    }
  }
  return {
    translatedCount: res?.translatedCount || 0,
    cachedCount: res?.cachedCount || 0,
    failedCount: res?.failedCount || 0,
    elapsedMs: res?.elapsedMs || 0,
  };
}

function collectUntranslatedFieldsForPlugin(p, includeDetails = true) {
  const key = p.id;
  const items = [];
  const titleRaw = String(p.titleZh || '').trim();
  const sumRaw = String(p.summaryZh || p.githubDescription || '').trim();
  const rsnRaw = String(p.reasonZh || '').trim();
  const hlList = Array.isArray(p.highlights) ? p.highlights : [];

  if (needsChineseTranslation(titleRaw) && !uiState.translations.has(titleRaw)) {
    items.push({ key: `${key}:title`, text: titleRaw });
  }
  if (needsChineseTranslation(sumRaw) && !uiState.translations.has(sumRaw)) {
    items.push({ key: `${key}:sum`, text: sumRaw });
  }
  if (includeDetails) {
    if (needsChineseTranslation(rsnRaw) && !uiState.translations.has(rsnRaw)) {
      items.push({ key: `${key}:rsn`, text: rsnRaw });
    }
    hlList.forEach((h, idx) => {
      const hr = String(h || '').trim();
      if (needsChineseTranslation(hr) && !uiState.translations.has(hr)) {
        items.push({ key: `${key}:hl:${idx}`, text: hr });
      }
    });
  }
  return items;
}

async function handleTranslatePlugin(p) {
  if (!p) return;
  const key = p.id;
  const sumRaw = String(p.summaryZh || p.githubDescription || '').trim();
  const titleRaw = String(p.titleZh || '').trim();

  // If currently showing Chinese translation, toggle instantly back to English original
  if (uiState.translatedCardIds.has(key)) {
    uiState.translatedCardIds.delete(key);
    renderMain();
    return;
  }

  const needItems = collectUntranslatedFieldsForPlugin(p, true);
  // 0ms instant switch when curatedZh or D-drive cache already has everything!
  if (needItems.length === 0 && (uiState.translations.has(sumRaw) || uiState.translations.has(titleRaw))) {
    uiState.translatedCardIds.add(key);
    renderMain();
    return;
  }
  if (needItems.length === 0 || uiState.translatingIds.has(key)) return;

  uiState.translatingIds.add(key);
  renderMain();
  try {
    const stats = await translateTextsBatch(needItems);
    if (stats.failedCount > 0 && stats.translatedCount === 0 && stats.cachedCount === 0) {
      toast('翻译服务暂时不可用，请稍后重试', 'warn', 4000);
    } else {
      uiState.translatedCardIds.add(key);
      const sec = stats.elapsedMs ? ` · ${(stats.elapsedMs / 1000).toFixed(1)}s` : '';
      toast(`🌐 已翻译「${p.name}」${sec}（已缓存在本地）`, 'ok', 2800);
    }
  } catch (err) {
    toast(`翻译失败：${err.message}`, 'err', 4500);
  } finally {
    uiState.translatingIds.delete(key);
    renderMain();
  }
}

async function handleTranslateVisiblePlugins({ wholeZone = false } = {}) {
  if (uiState.batchTranslating) return;
  const targetList = wholeZone
    ? (uiState.data?.plugins || []).filter((p) => hasEnglishContent(p))
    : getFilteredPlugins().filter((p) => hasEnglishContent(p));
  if (targetList.length === 0) {
    toast('当前没有需要翻译的英文插件', 'ok', 2600);
    return;
  }

  const allAlreadyShowingZh = targetList.every((p) =>
    isShowingTranslated(p.summaryZh || p.githubDescription || '', p.id),
  );
  if (allAlreadyShowingZh) {
    targetList.forEach((p) => uiState.translatedCardIds.delete(p.id));
    renderMain();
    toast(`已切回 ${targetList.length} 款英文插件的原始英文介绍`, 'ok', 2600);
    return;
  }

  // Immediately flip all curated/cached items to Chinese at 0ms while batch-fetching any remaining live items!
  const needItems = [];
  let instantCount = 0;
  for (const p of targetList) {
    const missing = collectUntranslatedFieldsForPlugin(p, true);
    if (missing.length === 0) {
      uiState.translatedCardIds.add(p.id);
      instantCount += 1;
    } else {
      for (const m of missing) needItems.push(m);
    }
  }

  if (needItems.length === 0) {
    renderMain();
    toast(
      `✓ ${wholeZone ? '全英文专区' : '当前列表'} ${targetList.length} 款插件已秒切中文译文（精校译文 + 本地缓存）`,
      'ok',
      3200,
    );
    return;
  }

  uiState.batchTranslating = true;
  renderMain();
  const t0 = Date.now();
  try {
    const stats = await translateTextsBatch(needItems);
    for (const p of targetList) {
      const sumRaw = String(p.summaryZh || p.githubDescription || '').trim();
      if (uiState.translations.has(sumRaw) || p.hasCuratedZh) {
        uiState.translatedCardIds.add(p.id);
      }
    }
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    const curatedTxt = instantCount > 0 ? `${instantCount} 款精校直出 + ` : '';
    toast(
      stats.failedCount > 0
        ? `🌐 整区翻译完成（${curatedTxt}新译 ${stats.translatedCount} 条，失败 ${stats.failedCount} 条 · ${sec}s）`
        : `✓ ${wholeZone ? '全英文专区' : '当前列表'} ${targetList.length} 款已整体译为中文（${curatedTxt}打包直译 ${stats.translatedCount + stats.cachedCount} 条 · ${sec}s）`,
      stats.failedCount > 0 && instantCount === 0 && stats.translatedCount === 0 ? 'warn' : 'ok',
      4800,
    );
  } catch (err) {
    toast(`批量翻译失败：${err.message}`, 'err', 5000);
  } finally {
    uiState.batchTranslating = false;
    renderMain();
  }
}

async function handleTranslateGhItem(repo) {
  const r = (uiState.ghSearchItems || []).find((x) => x.repo === repo);
  if (!r) return;
  const key = `gh:${repo}`;
  const raw = String(r.summaryZh || r.description || '').trim();
  if (!needsChineseTranslation(raw)) return;
  if (uiState.translatedCardIds.has(key)) {
    uiState.translatedCardIds.delete(key);
    renderGitHubSearchResults();
    return;
  }
  if (uiState.translations.has(raw)) {
    uiState.translatedCardIds.add(key);
    renderGitHubSearchResults();
    return;
  }
  if (uiState.translatingIds.has(key)) return;
  uiState.translatingIds.add(key);
  renderGitHubSearchResults();
  try {
    await translateTextsBatch([{ key, text: raw }]);
    if (uiState.translations.has(raw)) uiState.translatedCardIds.add(key);
  } catch (err) {
    toast(`翻译失败：${err.message}`, 'err');
  } finally {
    uiState.translatingIds.delete(key);
    renderGitHubSearchResults();
  }
}

async function handleTranslateAllGhResults() {
  if (uiState.ghTranslatingAll) return;
  const items = (uiState.ghSearchItems || []).filter((r) =>
    needsChineseTranslation(r.summaryZh || r.description || ''),
  );
  if (items.length === 0) return;

  const allShowingZh = items.every((r) =>
    isShowingTranslated(r.summaryZh || r.description || '', `gh:${r.repo}`),
  );
  if (allShowingZh) {
    items.forEach((r) => uiState.translatedCardIds.delete(`gh:${r.repo}`));
    renderGitHubSearchResults();
    return;
  }

  const toFetch = [];
  for (const r of items) {
    const key = `gh:${r.repo}`;
    const raw = String(r.summaryZh || r.description || '').trim();
    if (uiState.translations.has(raw)) uiState.translatedCardIds.add(key);
    else toFetch.push({ key, text: raw });
  }
  if (toFetch.length === 0) {
    renderGitHubSearchResults();
    return;
  }
  uiState.ghTranslatingAll = true;
  renderGitHubSearchResults();
  const t0 = Date.now();
  try {
    const stats = await translateTextsBatch(toFetch);
    for (const r of items) {
      const raw = String(r.summaryZh || r.description || '').trim();
      if (uiState.translations.has(raw)) uiState.translatedCardIds.add(`gh:${r.repo}`);
    }
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    toast(`✓ 已打包翻译本页 ${stats.translatedCount + stats.cachedCount} 个英文仓库（${sec}s）`, 'ok', 3500);
  } catch (err) {
    toast(`批量翻译失败：${err.message}`, 'err');
  } finally {
    uiState.ghTranslatingAll = false;
    renderGitHubSearchResults();
  }
}

function getFilteredPlugins() {
  const all = uiState.data?.plugins || [];
  const q = uiState.search.trim().toLowerCase();

  let list = all.filter((p) => {
    if (uiState.activeCat === 'installed') {
      if (!p.installed) return false;
    } else if (uiState.activeCat === 'english') {
      if (!hasEnglishContent(p)) return false;
    } else if (uiState.activeCat === 'bookmarks') {
      if (!p.bookmarked) return false;
    } else if (uiState.activeCat !== 'all' && uiState.activeCat !== 'discover') {
      if (p.category !== uiState.activeCat) return false;
    }

    if (uiState.filters.native && p.adaptMode !== 'native') return false;
    if (uiState.filters.official && !p.officialOrg) return false;
    if (uiState.filters.englishOnly && !hasEnglishContent(p)) return false;
    if (uiState.filters.installed && !p.installed) return false;
    if (uiState.filters.enabledOnly && (!p.installed || p.installedInfo?.enabled === false)) return false;
    if (uiState.filters.disabledOnly && (!p.installed || p.installedInfo?.enabled !== false)) return false;
    if (uiState.filters.updatable && !p.hasUpdate) return false;

    if (q) {
      const sumRaw = String(p.summaryZh || p.githubDescription || '').trim();
      const titleRaw = String(p.titleZh || '').trim();
      const hay = [
        p.titleZh,
        uiState.translations.get(titleRaw) || '',
        p.name,
        p.repo,
        p.summaryZh,
        p.githubDescription,
        uiState.translations.get(sumRaw) || '',
        p.reasonZh,
        ...(p.tags || []),
        ...(p.components || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  list = [...list];
  if (uiState.sort === 'stars') {
    list.sort((a, b) => (b.stars || -1) - (a.stars || -1) || b.compositeScore - a.compositeScore);
  } else if (uiState.sort === 'quality') {
    list.sort(
      (a, b) =>
        tierWeight(b.qualityTier) - tierWeight(a.qualityTier) ||
        (b.editorScore || 0) - (a.editorScore || 0) ||
        (b.stars || 0) - (a.stars || 0),
    );
  } else if (uiState.sort === 'updated') {
    list.sort((a, b) => (Date.parse(b.pushedAt || '') || 0) - (Date.parse(a.pushedAt || '') || 0));
  } else {
    list.sort((a, b) => b.compositeScore - a.compositeScore || (b.stars || 0) - (a.stars || 0));
  }
  return list;
}

function renderCategories() {
  if (!uiState.data) return;
  const cats = uiState.data.categories || [];
  const plugins = uiState.data.plugins || [];
  const stats = uiState.data.stats || {};

  const pills = [
    ...cats.map((c) => ({
      id: c.id,
      icon: c.icon,
      name: c.name,
      count: c.id === 'all' ? plugins.length : plugins.filter((p) => p.category === c.id).length,
      alert: false,
    })),
    {
      id: 'english',
      icon: '🌍',
      name: '英文专区',
      count: plugins.filter((p) => hasEnglishContent(p)).length,
      alert: false,
    },
    {
      id: 'bookmarks',
      icon: '⭐',
      name: '收藏夹',
      count: stats.bookmarkedCount || 0,
      alert: false,
    },
    {
      id: 'installed',
      icon: '📦',
      name: '已安装/更新',
      count: stats.installedCount || 0,
      alert: (stats.updateCount || 0) > 0,
    },
    {
      id: 'discover',
      icon: '🔭',
      name: 'GitHub 直搜',
      count: null,
      alert: false,
    },
  ];

  $('catStrip').innerHTML = pills
    .map(
      (p) => `
    <button class="cat-pill ${uiState.activeCat === p.id ? 'active' : ''}" data-cat="${escapeHtml(p.id)}">
      <span>${escapeHtml(p.icon)}</span>
      <span>${escapeHtml(p.name)}</span>
      ${p.count !== null ? `<span class="cat-count">${p.count}</span>` : ''}
      ${p.alert ? '<span class="dot-alert" title="有可用更新"></span>' : ''}
    </button>
  `,
    )
    .join('');
}

function renderToggleSwitch(inst, label, extraId = '') {
  if (!inst) return '';
  const enabled = inst.enabled !== false;
  const busy = uiState.togglingDirs.has(inst.dir);
  const canToggle = Boolean(inst.canToggle);
  const title = !canToggle
    ? inst.location === 'native'
      ? '该插件位于原生默认目录，请前往「个性化定制 → 已安装」开关，或在详情中安装到托管目录后一键开关'
      : inst.disabledBy === 'native'
        ? '该插件在 Antigravity 原生「个性化定制 → 已安装」中被关闭，请先在原生页面重新开启'
        : '插件市场自身不可在此关闭'
    : enabled
      ? `点击停用「${label}」`
      : `点击启用「${label}」`;
  return `
    <button
      ${extraId ? `id="${extraId}"` : ''}
      type="button"
      role="switch"
      class="toggle-switch ${!canToggle ? 'is-readonly' : ''}"
      aria-checked="${enabled ? 'true' : 'false'}"
      aria-label="${escapeHtml(title)}"
      title="${escapeHtml(title)}"
      data-toggle-dir="${escapeHtml(inst.dir)}"
      data-toggle-next="${enabled ? 'false' : 'true'}"
      data-toggle-label="${escapeHtml(label)}"
      data-toggle-can="${canToggle ? '1' : '0'}"
      data-toggle-loc="${escapeHtml(inst.location || 'D')}"
      data-toggle-by="${escapeHtml(inst.disabledBy || '')}"
      ${busy ? 'disabled' : ''}
    ></button>
  `;
}

function renderHealthPill(rh) {
  if (!rh || rh.status === 'disabled') return '';
  if (rh.status === 'error') {
    return `<span class="pill health-err" title="${escapeHtml(rh.summary || '运行异常')}">🔴 异常无响应</span>`;
  }
  if (rh.status === 'warn') {
    return `<span class="pill health-warn" title="${escapeHtml(rh.summary || '待唤醒或需关注')}">🟡 待唤醒</span>`;
  }
  if (rh.status === 'healthy') {
    return `<span class="pill health-ok" title="${escapeHtml(rh.summary || '运行正常')}">🟢 运行正常</span>`;
  }
  return '';
}

function renderPluginCard(p, index) {
  const isBusy = uiState.busyIds.has(p.id) || p.busy;
  const inst = p.installedInfo;
  const isDisabled = Boolean(inst && inst.enabled === false);
  const rh = inst?.runtimeHealth || null;
  const hasQuickFix = Boolean(!isDisabled && rh && (rh.status === 'error' || rh.status === 'warn') && (rh.fixes || []).length > 0);
  const rankNum = index + 1;
  const rankCls = rankNum === 1 ? 'r1' : rankNum === 2 ? 'r2' : rankNum === 3 ? 'r3' : '';

  let actionArea = '';
  const histMiniBtn = p.repo
    ? `<button class="btn-mini-history" data-act="history" data-id="${escapeHtml(p.id)}" title="查看历史版本与按需回档">🕒</button>`
    : '';
  const fixMiniBtn = hasQuickFix
    ? `<button class="btn-mini-fix ${rh.status === 'error' ? 'is-error' : ''}" data-quick-fix-dir="${escapeHtml(inst.dir)}" title="${escapeHtml(rh.summary || '一键唤醒修复')}">⚡ 修复</button>`
    : '';
  if (isBusy) {
    actionArea = `<button class="btn-action secondary" disabled><span class="spin">↻</span> 处理中</button>`;
  } else if (p.installed && p.hasUpdate) {
    const verTag = p.latestLabel ? ` ${escapeHtml(p.latestLabel)}` : '';
    actionArea = `<div class="toggle-wrap">${fixMiniBtn}<button class="btn-action update" data-act="install" data-id="${escapeHtml(p.id)}">⬆ 更新${verTag}</button>${histMiniBtn}${renderToggleSwitch(inst, p.name)}</div>`;
  } else if (p.installed) {
    const loc = inst?.location === 'native' ? '原生目录' : '托管目录';
    const stateBtn = isDisabled
      ? `<button class="btn-action secondary" data-act="detail" data-id="${escapeHtml(p.id)}">已停用·${loc}</button>`
      : `<button class="btn-action installed" data-act="detail" data-id="${escapeHtml(p.id)}">✓ 已装·${loc}</button>`;
    actionArea = `<div class="toggle-wrap">${fixMiniBtn}${stateBtn}${histMiniBtn}${renderToggleSwitch(inst, p.name)}</div>`;
  } else {
    actionArea = `<button class="btn-action install" data-act="install" data-id="${escapeHtml(p.id)}">下载安装</button>`;
  }

  const adaptBadge = p.officialOrg
    ? '<span class="pill official">官方原生</span>'
    : p.adaptMode === 'native'
      ? '<span class="pill native">原生适配</span>'
      : '<span class="pill adapt">自动适配包</span>';

  const compPills = (p.components || [])
    .slice(0, 3)
    .map((c) => `<span class="pill comp">${escapeHtml(c)}</span>`)
    .join('');

  const rawDesc = p.summaryZh || p.githubDescription || '';
  const isEn = hasEnglishContent(p);
  const showingZh = isEn && isShowingTranslated(rawDesc, p.id);
  const isTransBusy = uiState.translatingIds.has(p.id);
  const displayTitle = isEn ? getDisplayText(p.titleZh || p.name, p.id) : p.titleZh;
  const displayDesc = isEn ? getDisplayText(rawDesc, p.id) : rawDesc;
  const transMiniBtn = isEn
    ? `<button type="button" class="btn-translate-mini ${showingZh ? 'is-translated' : ''}" data-translate-id="${escapeHtml(p.id)}" ${isTransBusy ? 'disabled' : ''} title="${showingZh ? '点击切回英文原文' : '一键将英文介绍翻译为中文'}">${isTransBusy ? '<span class="spin">↻</span> 译中' : showingZh ? '🌐 原文' : '🌐 翻译'}</button>`
    : '';
  const bmBtn = `<button type="button" class="btn-bookmark-mini ${p.bookmarked ? 'is-saved' : ''}" data-bookmark-id="${escapeHtml(p.id)}" title="${p.bookmarked ? '已收藏，点击取消收藏' : '加入收藏夹（零下载稍后安装）'}">${p.bookmarked ? '⭐' : '☆'}</button>`;
  const lockBadge = p.versionLock?.locked
    ? `<span class="pill lock-badge" title="已锁定当前版本，一键全部更新时自动跳过${p.updateSuppressedByLock && p.latestLabel ? `（远端新版 ${escapeHtml(p.latestLabel)}）` : ''}">🔒 已锁版</span>`
    : p.versionLock?.skippedRelease
      ? `<span class="pill lock-badge" title="已跳过新版 ${escapeHtml(p.versionLock.skippedRelease)}">⏭ 已跳过 ${escapeHtml(p.versionLock.skippedRelease)}</span>`
      : '';

  const activeProg =
    uiState.installProgress.get(String(p.id || '').toLowerCase()) ||
    uiState.installProgress.get(String(p.repo || '').toLowerCase()) ||
    null;
  const progHtml =
    isBusy && activeProg
      ? `<div class="install-prog-box">
          <div style="display:flex;justify-content:space-between;gap:6px;">
            <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(activeProg.stageLabel || '正在处理...')}</span>
            <span style="flex-shrink:0;font-weight:700;">${activeProg.percent !== null && activeProg.percent !== undefined ? `${activeProg.percent}%` : '...'}</span>
          </div>
          <div class="install-prog-track"><div class="install-prog-fill" style="width:${activeProg.percent !== null && activeProg.percent !== undefined ? Math.max(8, activeProg.percent) : 35}%;"></div></div>
        </div>`
      : '';

  return `
    <article class="card ${p.hasUpdate ? 'has-update' : ''} ${isDisabled ? 'is-disabled' : ''}" data-card-id="${escapeHtml(p.id)}">
      <div class="card-top">
        <div class="rank-avatar">
          <span class="rank-badge ${rankCls}">#${rankNum}</span>
          <span>${escapeHtml(categoryIcon(p.category))}</span>
        </div>
        <div class="card-head">
          <div class="card-title" title="${escapeHtml(displayTitle)}">${escapeHtml(displayTitle)}</div>
          <div class="card-repo">${escapeHtml(p.repo)}</div>
        </div>
      </div>

      <div class="badge-row">
        <span class="pill ${tierClass(p.qualityTier)}">${escapeHtml(tierLabel(p.qualityTier))}</span>
        ${bmBtn}
        ${isEn ? '<span class="pill lang-en">EN</span>' : ''}
        ${transMiniBtn}
        ${isDisabled ? '<span class="pill disabled-badge">⏸ 已停用</span>' : renderHealthPill(rh)}
        ${lockBadge}
        ${inst?.pinnedRef ? `<span class="pill pinned-badge" title="已手动回档到历史版本">⏪ 已回档 ${escapeHtml(inst.pinnedRef.slice(0, 12))}</span>` : ''}
        ${p.isDiscovered ? '<span class="pill new-disc">🆕 动态纳入</span>' : ''}
        ${adaptBadge}
        ${compPills}
      </div>

      <div class="card-desc">${escapeHtml(displayDesc)}</div>
      ${progHtml}

      <div class="card-foot">
        <div class="metrics">
          <span class="metric-star" title="GitHub 实时星数">★ ${escapeHtml(formatStars(p.stars))}</span>
          <span class="metric-score" title="星数与质量综合评分">${escapeHtml(p.compositeScore)}分</span>
          ${p.latestRelease ? `<span title="最新 Release">${escapeHtml(p.latestRelease)}</span>` : ''}
          ${p.pushedAt ? `<span>${escapeHtml(formatRelativeTime(p.pushedAt))}</span>` : ''}
        </div>
        ${actionArea}
      </div>
    </article>
  `;
}

function renderHeaderAndBanners() {
  if (!uiState.data) return;
  const { stats, sync, discovery } = uiState.data;
  const upd = stats?.updateCount || 0;
  const pendingCount = (discovery?.pending || []).length;
  const newIncluded = discovery?.includedCount || 0;
  const hCounts = uiState.data.health?.counts || null;
  const hErr = hCounts?.error || 0;
  const hWarn = hCounts?.warn || 0;
  const healthBtn = $('btnHealthDoctor');
  const healthLabel = $('healthDoctorLabel');
  if (healthBtn && healthLabel) {
    healthBtn.classList.toggle('err-pill', hErr > 0);
    healthBtn.classList.toggle('warn-pill', hErr === 0 && hWarn > 0);
    if (hErr > 0) {
      healthLabel.textContent = `体检 (${hErr} 异常)`;
    } else if (hWarn > 0) {
      healthLabel.textContent = `体检 (${hWarn} 待唤醒)`;
    } else if (hCounts) {
      healthLabel.textContent = '体检正常';
    } else {
      healthLabel.textContent = '体检刷新';
    }
  }

  $('discoverBtnLabel').textContent = pendingCount > 0 ? `发现新插件 (${pendingCount})` : '发现新插件';
  $('topUpdateLabel').textContent = upd > 0 ? `${upd} 个更新` : '查更新';
  $('btnUpdatesTop').classList.toggle('warn-pill', upd > 0);
  $('bannerUpdateCount').textContent = String(upd);
  $('updateBanner').classList.toggle('visible', upd > 0 && uiState.activeCat !== 'discover' && uiState.activeCat !== 'installed');

  const inInstalled = uiState.activeCat === 'installed';
  $('installedHintBanner').classList.toggle('visible', inInstalled);
  $('installedSummaryLine').textContent = `已启用 ${stats?.enabledCount ?? 0} · 已停用 ${stats?.disabledCount ?? 0}`;
  $('btnInstalledUpdateAll').style.display = upd > 0 ? 'inline-flex' : 'none';
  $('btnInstalledUpdateAll').textContent = `一键全部更新 (${upd})`;

  const inEnglish = uiState.activeCat === 'english';
  const allEnPlugins = (uiState.data.plugins || []).filter((p) => hasEnglishContent(p));
  const enBanner = $('englishZoneBanner');
  if (enBanner) {
    enBanner.classList.toggle('visible', inEnglish);
    if (inEnglish) {
      const allZoneZh =
        allEnPlugins.length > 0 &&
        allEnPlugins.every((p) => isShowingTranslated(p.summaryZh || p.githubDescription || '', p.id));
      $('englishZoneCountBadge').textContent = `${allEnPlugins.length} 款`;
      const zoneBtn = $('btnTranslateWholeZone');
      if (zoneBtn) {
        zoneBtn.disabled = uiState.batchTranslating || allEnPlugins.length === 0;
        zoneBtn.className = `btn-action ${allZoneZh ? 'secondary' : 'install'}`;
        zoneBtn.innerHTML = uiState.batchTranslating
          ? '<span class="spin">↻</span> 整区极速翻译中...'
          : allZoneZh
            ? `🌐 整区切回英文原文 (${allEnPlugins.length})`
            : `🌐 一键翻译全专区 (${allEnPlugins.length})`;
      }
    }
  }

  const inBookmarks = uiState.activeCat === 'bookmarks';
  const bmBanner = $('bookmarksBanner');
  if (bmBanner) {
    bmBanner.classList.toggle('visible', inBookmarks);
    if (inBookmarks) {
      $('bookmarksCountBadge').textContent = `${stats?.bookmarkedCount || 0} 款`;
    }
  }

  renderSponsorsBar();

  const syncedTxt = sync?.lastSyncAt
    ? `GitHub 已同步(${formatRelativeTime(new Date(sync.lastSyncAt).toISOString())})`
    : '正在直连 GitHub 同步星数...';
  const storageLabel = uiState.data.storage?.storageLabel || '跨平台目录';
  const discTxt = `每 ${discovery?.intervalDays || 5} 天自动发现新插件${newIncluded > 0 ? ` · 已动态纳入 ${newIncluded} 款` : ''}`;
  $('syncSubtext').textContent = `${syncedTxt} · ${storageLabel} · ${discTxt}`;
  if ($('storagePill')) {
    $('storagePill').textContent = `💾 ${storageLabel}`;
    $('storagePill').title = uiState.data.storage?.pluginsDir || '点击打开插件目录';
  }
}

function renderMain() {
  if (!uiState.data) return;
  renderHeaderAndBanners();
  renderCategories();

  const isDiscover = uiState.activeCat === 'discover';
  $('mainToolbar').style.display = isDiscover ? 'none' : 'flex';
  $('subBar').style.display = isDiscover ? 'none' : 'flex';
  $('pluginGrid').style.display = isDiscover ? 'none' : 'grid';
  $('discoverPanel').classList.toggle('visible', isDiscover);

  if (isDiscover) {
    $('otherInstalledSection').style.display = 'none';
    if (uiState.ghSearchItems === null && !uiState.ghSearching) {
      void runGitHubSearch('');
    }
    return;
  }

  const list = getFilteredPlugins();
  const visibleEn = list.filter((p) => hasEnglishContent(p));
  const transAllBtn = $('btnTranslateVisible');
  if (transAllBtn) {
    if (visibleEn.length === 0 || uiState.activeCat === 'english') {
      transAllBtn.style.display = 'none';
    } else {
      transAllBtn.style.display = 'inline-flex';
      transAllBtn.disabled = uiState.batchTranslating;
      const allShowingZh = visibleEn.every((p) =>
        isShowingTranslated(p.summaryZh || p.githubDescription || '', p.id),
      );
      transAllBtn.innerHTML = uiState.batchTranslating
        ? '<span class="spin">↻</span> 正在翻译...'
        : allShowingZh
          ? `🌐 显示英文原文 (${visibleEn.length})`
          : `🌐 一键翻译英文 (${visibleEn.length})`;
    }
  }
  const qLower = uiState.search.trim().toLowerCase();
  const others = (uiState.data.otherInstalled || []).filter((item) => {
    if (uiState.filters.enabledOnly && item.enabled === false) return false;
    if (uiState.filters.disabledOnly && item.enabled !== false) return false;
    if (uiState.filters.updatable) return false;
    if (qLower) {
      const hay = [item.displayName, item.name, item.dir, item.description, ...(item.components || [])]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  let extBookmarkCardsHtml = '';
  if (uiState.activeCat === 'bookmarks') {
    const extList = (uiState.data.externalBookmarks || []).filter((bm) => {
      if (!qLower) return true;
      return `${bm.title || ''} ${bm.repo || ''} ${bm.description || ''}`.toLowerCase().includes(qLower);
    });
    extBookmarkCardsHtml = extList
      .map(
        (bm) => `
      <article class="card" style="cursor:default;">
        <div class="card-top">
          <div class="rank-avatar"><span>⭐</span></div>
          <div class="card-head">
            <div class="card-title">${escapeHtml(bm.title || bm.repo || bm.id)}</div>
            <div class="card-repo">${escapeHtml(bm.repo || bm.id)}</div>
          </div>
        </div>
        <div class="badge-row">
          <span class="pill crosshost-warn">⭐ GitHub 收藏 · 未下载</span>
          ${bm.stars !== null && bm.stars !== undefined ? `<span class="pill tier-splus">★ ${escapeHtml(formatStars(bm.stars))}</span>` : ''}
        </div>
        <div class="card-desc">${escapeHtml(bm.description || '收藏自 GitHub 直搜（尚未下载到本地）')}</div>
        <div class="card-foot">
          <div class="metrics"><span>收藏于 ${escapeHtml(formatRelativeTime(bm.savedAt) || '刚刚')}</span></div>
          <div style="display:flex;gap:5px;">
            <button type="button" class="btn-action secondary" data-bm-remove-repo="${escapeHtml(bm.repo || '')}" data-bm-remove-id="${escapeHtml(bm.id || '')}">取消收藏</button>
            ${bm.repo ? `<button type="button" class="btn-action install" data-bm-install-repo="${escapeHtml(bm.repo)}">下载安装</button>` : ''}
          </div>
        </div>
      </article>
    `,
      )
      .join('');
  }

  if (list.length === 0 && !extBookmarkCardsHtml) {
    if (uiState.activeCat === 'installed' && others.length > 0) {
      $('pluginGrid').innerHTML = '';
    } else if (uiState.activeCat === 'bookmarks') {
      $('pluginGrid').innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        <div style="font-size:22px;margin-bottom:6px;">⭐</div>
        <div style="font-weight:700;color:var(--text);margin-bottom:4px;">收藏夹目前为空</div>
        <div style="font-size:12px;">在「全部精选」「🌍 英文专区」或「🔭 GitHub 直搜」里点击卡片上的 ☆ 即可收藏，不下载任何压缩包。</div>
      </div>`;
    } else {
      $('pluginGrid').innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        <div style="font-size:22px;margin-bottom:6px;">🔎</div>
        <div style="font-weight:700;color:var(--text);margin-bottom:4px;">当前筛选下没有匹配的插件</div>
        <div style="font-size:12px;">可清空搜索/筛选条件，或切换到「🔭 GitHub 直搜」搜索并添加任意仓库。</div>
      </div>
    `;
    }
  } else {
    $('pluginGrid').innerHTML = extBookmarkCardsHtml + list.map((p, idx) => renderPluginCard(p, idx)).join('');
  }

  if (uiState.activeCat === 'installed' && others.length > 0) {
    $('otherInstalledSection').style.display = 'block';
    $('otherInstalledGrid').innerHTML = others
      .map(
        (item) => `
      <article class="card ${item.enabled === false ? 'is-disabled' : ''}" style="cursor:default;">
        <div class="card-top">
          <div class="rank-avatar"><span>🧩</span></div>
          <div class="card-head">
            <div class="card-title">${escapeHtml(item.displayName || item.name)}</div>
            <div class="card-repo">${escapeHtml(item.dir)} · ${item.location === 'managed' ? '托管目录' : '原生目录'}</div>
          </div>
        </div>
        <div class="card-desc">${escapeHtml(item.description || '本地已安装的 Antigravity 插件')}</div>
        <div class="card-foot">
          <div class="metrics">
            <span>v${escapeHtml(item.version || 'local')}</span>
            ${item.enabled === false ? '<span class="pill disabled-badge">⏸ 已停用</span>' : renderHealthPill(item.runtimeHealth)}
            ${(item.components || []).map((c) => `<span class="pill comp">${escapeHtml(c)}</span>`).join('')}
          </div>
          <div class="toggle-wrap">
            ${item.enabled !== false && item.runtimeHealth && (item.runtimeHealth.status === 'error' || item.runtimeHealth.status === 'warn') && (item.runtimeHealth.fixes || []).length > 0 ? `<button class="btn-mini-fix ${item.runtimeHealth.status === 'error' ? 'is-error' : ''}" data-quick-fix-dir="${escapeHtml(item.dir)}">⚡ 修复</button>` : ''}
            <button class="btn-action secondary" data-open-path="${escapeHtml(item.fullPath)}">打开目录</button>
            ${renderToggleSwitch(item, item.displayName || item.name)}
          </div>
        </div>
      </article>
    `,
      )
      .join('');
  } else {
    $('otherInstalledSection').style.display = 'none';
  }

  if (uiState.selectedId) {
    const fresh = (uiState.data.plugins || []).find((p) => p.id === uiState.selectedId);
    if (fresh) renderDetailDrawer(fresh);
  }
}

async function openUrlOrPath(target, kind = null) {
  try {
    if (!kind && /^https?:\/\//i.test(String(target || ''))) {
      const caps = app.getHostCapabilities?.();
      if (caps?.openLinks) {
        await app.openLink({ url: target });
        return;
      }
    }
    await callAction('open_local_dir', kind ? { kind } : { target });
  } catch (err) {
    toast(`打开失败：${err.message}`, 'err');
  }
}

function renderDetailDrawer(p) {
  uiState.selectedId = p.id;
  const inst = p.installedInfo;
  const isBusy = uiState.busyIds.has(p.id);
  const confirmThis = inst && uiState.confirmUninstallDir === inst.dir;

  const isEnTitle = hasEnglishContent(p);
  $('drawerTitle').textContent = isEnTitle ? getDisplayText(p.titleZh || p.name, p.id) : p.titleZh || p.name;
  $('drawerRepo').textContent = p.repo;

  const locationText = inst
    ? inst.location === 'managed'
      ? `托管目录 (${inst.fullPath})`
      : `原生默认目录 (${inst.fullPath}) — 若点击安装将同步到当前工作区`
    : `尚未安装（点击安装将下载至 ${uiState.data?.storage?.pluginsDir || '本地插件目录'}）`;

  const rawSummary = p.summaryZh || p.githubDescription || '';
  const rawReason = p.reasonZh || 'GitHub 高星优质反重力生态插件';
  const isEn = hasEnglishContent(p);
  const showingZh = isEn && isShowingTranslated(rawSummary, p.id);
  const isTransBusy = uiState.translatingIds.has(p.id);
  const displaySummary = isEn ? getDisplayText(rawSummary, p.id) : rawSummary;
  const displayReason = isEn ? getDisplayText(rawReason, p.id) : rawReason;
  const displayHighlights = (p.highlights || []).map((h) => (isEn ? getDisplayText(h, p.id) : h));

  $('drawerBody').innerHTML = `
    <div class="badge-row">
      <span class="pill ${tierClass(p.qualityTier)}">${escapeHtml(tierLabel(p.qualityTier))}</span>
      ${isEn ? '<span class="pill lang-en">EN 英文原版</span>' : ''}
      ${p.officialOrg ? '<span class="pill official">官方仓库</span>' : ''}
      <span class="pill ${p.adaptMode === 'native' ? 'native' : 'adapt'}">
        ${p.adaptMode === 'native' ? '原生 Antigravity 插件' : '自动封装适配包'}
      </span>
      ${(p.components || []).map((c) => `<span class="pill comp">${escapeHtml(c)}</span>`).join('')}
    </div>

    ${
      isEn
        ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 11px;border-radius:9px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.3);">
            <span style="font-size:11.5px;color:var(--text-secondary);">${showingZh ? '✓ 当前显示中文译文（已缓存在本地）' : '🌍 该插件为海外/英文原版介绍，可一键译为中文'}</span>
            <button type="button" id="drawerTranslateBtn" class="btn-translate-mini ${showingZh ? 'is-translated' : ''}" ${isTransBusy ? 'disabled' : ''}>${isTransBusy ? '<span class="spin">↻</span> 翻译中...' : showingZh ? '🌐 查看英文原文' : '🌐 一键翻译成中文'}</button>
          </div>`
        : ''
    }

    <div style="font-size:13px;color:var(--text);line-height:1.6;">
      ${escapeHtml(displaySummary)}
    </div>

    ${
      p.hasUpdate
        ? `<div style="padding:10px 12px;border-radius:10px;background:var(--warn-soft);border:1px solid rgba(245,158,11,0.4);font-size:12px;">
            <strong>⬆ 检测到新版本：</strong>${escapeHtml(p.updateReason || p.latestLabel || 'GitHub 有新提交')}
           </div>`
        : ''
    }

    <div class="kv-grid">
      <div class="kv-box">
        <div class="kv-k">GitHub Stars</div>
        <div class="kv-v" style="color:var(--gold);">★ ${escapeHtml(formatStars(p.stars))}</div>
      </div>
      <div class="kv-box">
        <div class="kv-k">综合排名评分</div>
        <div class="kv-v">${escapeHtml(p.compositeScore)} 分</div>
      </div>
      <div class="kv-box">
        <div class="kv-k">远端最新版本</div>
        <div class="kv-v">${escapeHtml(p.latestRelease || (p.latestCommitShort ? `commit ${p.latestCommitShort}` : p.defaultBranch))}</div>
      </div>
      <div class="kv-box">
        <div class="kv-k">最近活跃 / 协议</div>
        <div class="kv-v">${escapeHtml(formatRelativeTime(p.pushedAt) || '未知')} · ${escapeHtml(p.license || '开源')}</div>
      </div>
    </div>

    <div>
      <div class="section-label">精选理由</div>
      <div style="font-size:12.5px;color:var(--text-secondary);background:var(--surface);border:1px solid var(--border);padding:10px 12px;border-radius:10px;">
        ${escapeHtml(displayReason)}
      </div>
    </div>

    ${
      displayHighlights.length > 0
        ? `<div>
            <div class="section-label">核心亮点</div>
            <ul class="highlight-list">
              ${displayHighlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
            </ul>
          </div>`
        : ''
    }

    <div>
      <div class="section-label">本地安装与启停开关</div>
      ${
        inst
          ? `<div class="toggle-control-bar" style="margin-bottom:8px;">
              <div>
                <div style="font-weight:700;font-size:12.5px;color:${inst.enabled !== false ? 'var(--ok)' : 'var(--muted)'};">
                  ${inst.enabled !== false ? '● 已启用 — 正在生效' : '○ 已停用 — 暂不加载'}
                </div>
                <div style="font-size:11px;color:var(--muted);margin-top:2px;">
                  ${
                    inst.canToggle
                      ? '切换右侧开关即可立即启用或停用该插件，本地文件完整保留不丢失。'
                      : inst.location === 'native'
                        ? '位于原生默认目录，请前往左侧「个性化定制 → 已安装」开关，或点击下方安装到当前工作区后一键开关。'
                        : '该插件在原生「个性化定制 → 已安装」中被关闭，请先在原生页开启。'
                  }
                </div>
              </div>
              ${renderToggleSwitch(inst, p.name, 'drawerToggleSwitch')}
            </div>`
          : ''
      }
      <div style="font-size:12px;color:var(--text-secondary);background:var(--surface);border:1px solid var(--border);padding:10px 12px;border-radius:10px;word-break:break-all;">
        <div><strong>状态：</strong>${inst ? `已安装 (v${escapeHtml(inst.version || '1.0.0')}${inst.pinnedRef ? ` · 已回档 ${escapeHtml(inst.pinnedRef)}` : ''}${p.versionLock?.locked ? ' · 🔒 已锁定版本' : p.versionLock?.skippedRelease ? ` · ⏭ 已跳过 ${escapeHtml(p.versionLock.skippedRelease)}` : ''})` : '未安装'}</div>
        <div style="margin-top:4px;"><strong>路径：</strong>${escapeHtml(locationText)}</div>
        ${
          inst
            ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
                <button type="button" class="btn-action secondary" id="drawerLockBtn" style="height:25px;padding:0 9px;font-size:11px;">${p.versionLock?.locked ? '🔓 解除版本锁定' : '🔒 锁定当前版本（跳过全部更新）'}</button>
                ${
                  p.rawHasUpdate && p.latestLabel && !p.versionLock?.locked && p.versionLock?.skippedRelease !== p.latestLabel
                    ? `<button type="button" class="btn-action secondary" id="drawerSkipVerBtn" style="height:25px;padding:0 9px;font-size:11px;">⏭ 仅跳过此版 (${escapeHtml(p.latestLabel)})</button>`
                    : ''
                }
                ${
                  p.versionLock?.skippedRelease && !p.versionLock?.locked
                    ? `<button type="button" class="btn-action secondary" id="drawerClearSkipBtn" style="height:25px;padding:0 9px;font-size:11px;">↺ 取消跳过 (${escapeHtml(p.versionLock.skippedRelease)})</button>`
                    : ''
                }
              </div>`
            : ''
        }
      </div>
      ${(() => {
        const dProg =
          uiState.installProgress.get(String(p.id || '').toLowerCase()) ||
          uiState.installProgress.get(String(p.repo || '').toLowerCase()) ||
          null;
        if (!isBusy || !dProg) return '';
        return `<div class="install-prog-box">
          <div style="display:flex;justify-content:space-between;gap:8px;">
            <span>${escapeHtml(dProg.stageLabel || '正在下载安装...')}</span>
            <strong>${dProg.percent !== null && dProg.percent !== undefined ? `${dProg.percent}%` : '...'}</strong>
          </div>
          <div class="install-prog-track"><div class="install-prog-fill" style="width:${dProg.percent !== null && dProg.percent !== undefined ? Math.max(8, dProg.percent) : 35}%;"></div></div>
        </div>`;
      })()}
      ${(() => {
        if (!inst || inst.location !== 'managed') return '';
        const sg = uiState.setupGuides.get(inst.dir);
        const sgLoading = uiState.setupLoadingDirs.has(inst.dir);
        const sgInstalling = uiState.setupInstallingDirs.has(inst.dir);
        if (!sg && !sgLoading) {
          setTimeout(() => void loadPluginSetupGuide(inst.dir), 0);
        }
        if (sgLoading && !sg) {
          return `<div class="setup-guide-box"><span class="spin">↻</span> 正在安全检测依赖与配置要求（零隐私读取）...</div>`;
        }
        if (!sg || !sg.ok) return '';
        if (!sg.needsAttention) {
          return `<div class="setup-guide-box"><strong>🧰 依赖与配置检查：</strong><span style="color:var(--ok);">依赖已就绪，无需额外配置。</span></div>`;
        }
        return `<div class="setup-guide-box needs-attn">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <strong>🧰 装后依赖与配置引导</strong>
            ${
              sg.missingDeps?.length > 0
                ? `<button class="btn-action update" id="drawerInstallDepsBtn" ${sgInstalling ? 'disabled' : ''} style="height:25px;padding:0 9px;font-size:11px;">${sgInstalling ? '<span class="spin">↻</span> 安装中...' : '📦 一键安全补装依赖'}</button>`
                : ''
            }
          </div>
          ${
            sg.missingDeps?.length > 0
              ? `<div style="margin-top:6px;color:var(--text-secondary);">缺少 <code>node_modules</code>：${sg.missingDeps.map((m) => `<code>${escapeHtml(m.relDir)}</code> (${m.dependencyCount} 项)`).join('、')}</div>`
              : ''
          }
          ${
            sg.envVars?.length > 0
              ? `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:5px;align-items:center;">
                  <span style="color:var(--text-secondary);">声明的环境变量名：</span>
                  ${sg.envVars
                    .map(
                      (ev) =>
                        `<span class="pill ${ev.configured ? 'health-ok' : 'crosshost-warn'}" title="仅检查变量是否存在，绝不读取密钥值">${ev.configured ? '✓ ' : '⚠ '}${escapeHtml(ev.name)}</span>`,
                    )
                    .join('')}
                </div>`
              : ''
          }
          ${(sg.authNotes || []).map((n) => `<div style="margin-top:5px;color:var(--text-secondary);">🔑 ${escapeHtml(n)}</div>`).join('')}
          <div style="margin-top:5px;font-size:10.5px;color:var(--muted);">🛡 ${escapeHtml(sg.privacyNotice || '')}</div>
        </div>`;
      })()}
      ${
        inst?.runtimeHealth
          ? `<div class="drawer-health-box is-${escapeHtml(inst.runtimeHealth.status)}" style="margin-top:9px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <strong>🩺 真实运行活性：${escapeHtml(inst.runtimeHealth.statusLabel)}</strong>
                <button class="btn-action secondary" id="drawerRunHealthBtn" style="height:24px;padding:0 8px;font-size:11px;">⟳ 重新检测</button>
              </div>
              <div style="margin-top:4px;color:var(--text-secondary);">${escapeHtml(inst.runtimeHealth.summary)}</div>
              ${(inst.runtimeHealth.issues || [])
                .map(
                  (iss) =>
                    `<div style="margin-top:6px;padding:6px 8px;border-radius:7px;background:var(--bg-elevated);border:1px solid var(--border);font-size:11.5px;"><strong>${escapeHtml(iss.title)}</strong><div style="color:var(--muted);margin-top:2px;">${escapeHtml(iss.detail)}</div></div>`,
                )
                .join('')}
              ${
                (inst.runtimeHealth.fixes || []).length > 0
                  ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
                      ${inst.runtimeHealth.fixes
                        .map(
                          (f) =>
                            `<button class="btn-action update" data-drawer-fix-dir="${escapeHtml(inst.dir)}" data-drawer-fix-act="${escapeHtml(f.action)}">${escapeHtml(f.label)}</button>`,
                        )
                        .join('')}
                    </div>`
                  : ''
              }
            </div>`
          : ''
      }
    </div>

    ${
      p.repo
        ? (() => {
            const rk = p.repo.toLowerCase();
            const rm = uiState.readmeCache.get(rk);
            const rmBusy = uiState.readmeLoadingRepos.has(rk);
            return `<div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                <div class="section-label" style="margin:0;">📖 用法说明（按需预览 README）</div>
                <div style="display:flex;gap:6px;">
                  ${
                    rm && rm.needsTranslation && !rm.translated
                      ? `<button class="btn-action secondary" id="drawerTranslateReadmeBtn" ${rmBusy ? 'disabled' : ''} style="height:24px;padding:0 9px;font-size:11px;">${rmBusy ? '<span class="spin">↻</span> 翻译中...' : '🌐 一键翻译 README'}</button>`
                      : ''
                  }
                  <button class="btn-action secondary" id="drawerLoadReadmeBtn" ${rmBusy ? 'disabled' : ''} style="height:24px;padding:0 9px;font-size:11px;">${rmBusy ? '<span class="spin">↻</span> 拉取中...' : rm ? '↻ 刷新 README' : '📖 展开 README 概览'}</button>
                </div>
              </div>
              ${
                rm
                  ? `<div class="readme-preview-box">
                      ${
                        rm.commands?.length
                          ? `<div style="margin-bottom:7px;display:flex;flex-wrap:wrap;gap:4px;">${rm.commands.map((c) => `<code style="padding:1px 6px;border-radius:5px;background:var(--bg-elevated);border:1px solid var(--border);font-size:11px;">${escapeHtml(c)}</code>`).join('')}</div>`
                          : ''
                      }
                      ${(rm.sections || [])
                        .map(
                          (s) =>
                            `<div class="readme-sec"><div class="readme-sec-h">${escapeHtml(s.heading)}</div><div style="white-space:pre-wrap;">${escapeHtml(s.body)}</div></div>`,
                        )
                        .join('')}
                    </div>`
                  : `<div style="font-size:11.5px;color:var(--muted);padding:8px 10px;border-radius:8px;border:1px dashed var(--border);">仅在点击「展开 README 概览」时按需拉取公开文档，不下载源码包，支持一键中文翻译。</div>`
              }
            </div>`;
          })()
        : ''
    }
  `;

  let primaryBtn = '';
  if (isBusy) {
    primaryBtn = `<button class="btn-action secondary" disabled><span class="spin">↻</span> 正在从 GitHub 下载安装...</button>`;
  } else if (inst && p.hasUpdate) {
    primaryBtn = `<button class="btn-action update" id="drawerInstallBtn">⬆ 立即更新</button>`;
  } else if (inst && inst.location === 'managed') {
    primaryBtn = `<button class="btn-action secondary" id="drawerInstallBtn">↻ 覆盖重装/拉取最新</button>`;
  } else {
    primaryBtn = `<button class="btn-action install" id="drawerInstallBtn">⬇ 一键下载安装</button>`;
  }

  $('drawerFoot').innerHTML = `
    ${primaryBtn}
    <button class="btn-action secondary" id="drawerBookmarkBtn">${p.bookmarked ? '⭐ 已收藏' : '☆ 收藏'}</button>
    ${p.repo ? `<button class="btn-action secondary" id="drawerHistoryBtn" title="仅查询 GitHub 历史版本与下载路径，绝不预下载">🕒 历史版本</button>` : ''}
    <button class="btn-action secondary" id="drawerGithubBtn">在 GitHub 查看</button>
    ${inst ? `<button class="btn-action secondary" id="drawerFolderBtn">打开本地目录</button>` : ''}
    ${
      inst && inst.canUninstall
        ? `<button class="btn-action danger" id="drawerUninstallBtn">${confirmThis ? '再次点击确认卸载' : '卸载插件'}</button>`
        : ''
    }
    ${p.isCustom ? `<button class="btn-action danger" id="drawerRemoveCustomBtn">移出列表</button>` : ''}
    ${p.isDiscovered ? `<button class="btn-action danger" id="drawerDismissDiscBtn">移出并忽略</button>` : ''}
  `;

  $('drawerTranslateBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    void handleTranslatePlugin(p);
  });
  $('drawerToggleSwitch')?.addEventListener('click', (e) => {
    e.stopPropagation();
    void handleTogglePlugin(e.currentTarget);
  });
  $('drawerRunHealthBtn')?.addEventListener('click', () => void runHealthAudit({ silent: false }));
  $('drawerInstallDepsBtn')?.addEventListener('click', () => inst && void handleInstallPluginDeps(inst.dir));
  $('drawerLoadReadmeBtn')?.addEventListener('click', () => p.repo && void handleFetchReadme(p.repo, false));
  $('drawerTranslateReadmeBtn')?.addEventListener('click', () => p.repo && void handleFetchReadme(p.repo, true));
  $('drawerBody')
    ?.querySelectorAll('[data-drawer-fix-dir]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        void handleRepairPlugin(btn.dataset.drawerFixDir, btn.dataset.drawerFixAct || 'auto');
      });
    });
  $('drawerInstallBtn')?.addEventListener('click', () => void handleInstall(p.id, p.repo));
  $('drawerBookmarkBtn')?.addEventListener('click', () => void handleToggleBookmark(p));
  $('drawerLockBtn')?.addEventListener('click', () => {
    const nextLock = !Boolean(p.versionLock?.locked);
    void handleSetVersionLock({
      dir: inst.dir,
      id: p.id,
      repo: p.repo,
      locked: nextLock,
      lockedVersion: inst.version || null,
    });
  });
  $('drawerSkipVerBtn')?.addEventListener('click', () => {
    void handleSetVersionLock({
      dir: inst.dir,
      id: p.id,
      repo: p.repo,
      locked: false,
      skippedRelease: p.latestLabel,
      lockedVersion: inst.version || null,
    });
  });
  $('drawerClearSkipBtn')?.addEventListener('click', () => {
    void handleSetVersionLock({ dir: inst.dir, id: p.id, repo: p.repo, locked: false, skippedRelease: null });
  });
  $('drawerHistoryBtn')?.addEventListener('click', () => void openHistoryModal(p, false));
  $('drawerGithubBtn')?.addEventListener('click', () => void openUrlOrPath(p.githubUrl));
  $('drawerFolderBtn')?.addEventListener('click', () => void openUrlOrPath(inst.fullPath));
  $('drawerUninstallBtn')?.addEventListener('click', () => {
    if (uiState.confirmUninstallDir !== inst.dir) {
      uiState.confirmUninstallDir = inst.dir;
      renderDetailDrawer(p);
      return;
    }
    uiState.confirmUninstallDir = null;
    void handleUninstall(inst.dir);
  });
  $('drawerRemoveCustomBtn')?.addEventListener('click', () => void handleRemoveCustom(p.id));
  $('drawerDismissDiscBtn')?.addEventListener('click', () => void handleDismissDiscovered(p.repo));

  $('detailOverlay').classList.add('open');
  $('detailOverlay').setAttribute('aria-hidden', 'false');
}

function closeDetailDrawer() {
  uiState.selectedId = null;
  uiState.confirmUninstallDir = null;
  $('detailOverlay').classList.remove('open');
  $('detailOverlay').setAttribute('aria-hidden', 'true');
}

function ingestState(stateData) {
  if (!stateData || !Array.isArray(stateData.plugins)) return;
  uiState.data = stateData;
  hydrateCachedTranslations(stateData);
  if (stateData.settings?.theme) {
    applyTheme(stateData.settings.theme, false);
  }
  renderMain();
  if (uiState.healthModal.open) renderHealthModal();
  if (!stateData.health && !uiState.healthModal.autoAuditedOnce && !uiState.healthModal.loading) {
    uiState.healthModal.autoAuditedOnce = true;
    void runHealthAudit({ silent: true });
  }
  if (!stateData.sync?.lastSyncAt && !uiState.syncing) {
    void handleSync(true, true);
  }
}

async function loadState() {
  try {
    const data = await callAction('get_state');
    ingestState(data);
  } catch (err) {
    const msg = err?.message || String(err);
    toast(`加载插件市场数据失败：${msg}`, 'err');
    if (!uiState.data) {
      $('pluginGrid').innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <div style="font-weight:700;color:var(--text);margin-bottom:6px;">加载插件市场数据失败</div>
          <div style="font-size:12px;margin-bottom:10px;">${escapeHtml(msg)}</div>
          <button class="btn-action install" id="btnRetryLoad">重新加载</button>
        </div>
      `;
      $('btnRetryLoad')?.addEventListener('click', () => void loadState());
    }
  }
}

function buildRefreshDiff(prev, next) {
  if (!prev || !next) return { changed: false, parts: [] };
  const parts = [];

  const prevPlugins = (prev.plugins || []).length;
  const nextPlugins = (next.plugins || []).length;
  if (nextPlugins > prevPlugins) parts.push(`市场目录 +${nextPlugins - prevPlugins}`);
  else if (nextPlugins < prevPlugins) parts.push(`市场目录 -${prevPlugins - nextPlugins}`);

  const prevInst = prev.stats?.installedCount || 0;
  const nextInst = next.stats?.installedCount || 0;
  if (nextInst !== prevInst) {
    parts.push(`已安装 ${prevInst} → ${nextInst}`);
  } else {
    const prevEn = prev.stats?.enabledCount || 0;
    const nextEn = next.stats?.enabledCount || 0;
    if (nextEn !== prevEn) parts.push(`已启用 ${prevEn} → ${nextEn}`);
  }

  return { changed: parts.length > 0, parts };
}

async function handleRefreshPage({ silent = false, notifyOnlyOnChange = false } = {}) {
  if (uiState.refreshingPage) return;
  if (silent && $('settingsModal')?.classList.contains('open')) return;
  uiState.refreshingPage = true;
  uiState.lastPageRefreshAt = Date.now();
  const btn = $('btnRefreshPage');
  const icon = $('refreshPageIcon');
  if (!silent) {
    if (btn) btn.disabled = true;
    icon?.classList.add('spin');
  }
  const prevData = uiState.data;
  try {
    const res = await callAction('refresh_page');
    const nextState = res?.state || (res?.plugins ? res : null);
    if (nextState) {
      const diff = buildRefreshDiff(prevData, nextState);
      ingestState(nextState);
      if ($('discoveryModal')?.classList.contains('open')) {
        renderDiscoveryModal();
      }
      if (!silent && uiState.historyModal.open && uiState.historyModal.repo) {
        void openHistoryModal(
          { id: uiState.historyModal.id, repo: uiState.historyModal.repo, titleZh: uiState.historyModal.title },
          true,
        );
      }
      if (diff.changed) {
        toast(
          silent
            ? `⟳ 检测到变更，页面已自动刷新：${diff.parts.join('，')}`
            : `✓ 页面已刷新：${diff.parts.join('，')}`,
          'ok',
          4600,
        );
      } else if (!silent && !notifyOnlyOnChange) {
        const s = res?.summary || {};
        toast(
          `✓ 页面已刷新（${s.totalPlugins ?? (nextState.plugins || []).length} 插件 · ${s.installedCount ?? nextState.stats?.installedCount ?? 0} 已安装）`,
          'ok',
          3200,
        );
      }
    }
  } catch (err) {
    if (!silent) toast(`刷新页面失败：${err.message}`, 'err', 4500);
  } finally {
    uiState.refreshingPage = false;
    if (btn) btn.disabled = false;
    icon?.classList.remove('spin');
  }
}

async function handleSync(force = true, silent = false) {
  if (uiState.syncing) return;
  uiState.syncing = true;
  $('btnSync').disabled = true;
  $('syncIcon').classList.add('spin');
  try {
    const res = await callAction('sync', { force });
    if (res.state) ingestState(res.state);
    if (res.warning) {
      toast(`已部分同步（提示：${res.warning}）`, 'warn', 5500);
    } else if (!silent) {
      toast('GitHub 星数与最新版本已同步完成', 'ok');
    }
  } catch (err) {
    if (!silent) toast(`同步失败：${err.message}`, 'err');
  } finally {
    uiState.syncing = false;
    $('btnSync').disabled = false;
    $('syncIcon').classList.remove('spin');
  }
}

async function handleInstall(id, repo, category = null, rollbackOpts = null) {
  const key = id || repo;
  const isRollback = Boolean(rollbackOpts?.targetRef);
  uiState.busyIds.add(key);
  if (isRollback) {
    uiState.historyModal.rollingRef = rollbackOpts.targetRef;
    uiState.historyModal.confirmRef = null;
    if (uiState.historyModal.open) renderHistoryModal();
  }
  renderMain();
  toast(
    isRollback
      ? `正在按需下载历史版本 ${rollbackOpts.targetVersionLabel || rollbackOpts.targetRef} 并净替换旧文件...`
      : '正在双路竞速下载最新版并验证替换...',
    'ok',
    3600,
  );
  const progKey = String(key || '').toLowerCase();
  const progTimer = setInterval(async () => {
    try {
      const pr = await callAction('get_install_progress', { key: progKey });
      if (pr?.progress) {
        uiState.installProgress.set(progKey, pr.progress);
        if (repo) uiState.installProgress.set(String(repo).toLowerCase(), pr.progress);
        renderMain();
      }
    } catch {
      /* ignore transient poll error */
    }
  }, 450);
  try {
    const payload = { id, repo, category };
    if (isRollback) {
      payload.targetRef = rollbackOpts.targetRef;
      payload.targetRefType = rollbackOpts.targetRefType || 'release';
      payload.targetDownloadUrl = rollbackOpts.targetDownloadUrl || null;
      payload.targetVersionLabel = rollbackOpts.targetVersionLabel || null;
    }
    const res = await callAction('install', payload);
    if (res.setupGuide && res.dir) {
      uiState.setupGuides.set(res.dir, res.setupGuide);
    }
    if (res.state) ingestState(res.state);
    const verb =
      res.action === 'rolled_back'
        ? '回档'
        : res.action === 'updated'
          ? '更新'
          : '安装';
    const verFlow =
      res.previousVersion && res.previousVersion !== res.version
        ? ` (${res.previousVersion} → v${res.version})`
        : ` (v${res.version})`;
    const speedParts = [];
    if (res.downloadMs) speedParts.push(`${(res.downloadMs / 1000).toFixed(1)}s`);
    if (res.downloadBytes) {
      speedParts.push(
        res.downloadBytes >= 1024 * 1024
          ? `${(res.downloadBytes / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(res.downloadBytes / 1024))} KB`,
      );
    }
    if (res.downloadKbps > 0) {
      speedParts.push(
        res.downloadKbps >= 1024
          ? `${(res.downloadKbps / 1024).toFixed(1)} MB/s`
          : `${res.downloadKbps} KB/s`,
      );
    }
    if (res.routeLabel) speedParts.push(res.routeLabel);
    const cleanNote = res.cleanedOldFiles ? ' · 已验健康并删旧版' : '';
    const speedInfo = speedParts.length ? ` · ${speedParts.join(' · ')}` : '';
    toast(`✓ ${verb}成功：${res.dir}${verFlow}${cleanNote}${speedInfo}`, 'ok', 6200);
    if (res.pendingLockedCount > 0) {
      toast(
        `提示：有 ${res.pendingLockedCount} 个运行中占用的旧文件已加入后台自动清理队列，下次重载或重启后将自动删除。`,
        'warn',
        6500,
      );
    }
    if (res.shadowedByNative) {
      toast(
        `注意：默认插件目录也存在同名插件副本 (${res.dir})，可在「体检刷新」面板查看或清理。`,
        'warn',
        7500,
      );
    }
    if (res.buildWarning) {
      toast(`提示：${res.buildWarning}`, 'warn', 7000);
    }
    if (Array.isArray(res.postSyncActions) && res.postSyncActions.length > 0) {
      toast(`⚡ 自动同步生效：${res.postSyncActions.join('；')}`, 'ok', 6200);
    }
    if (res.pluginHealth && (res.pluginHealth.status === 'error' || res.pluginHealth.status === 'warn')) {
      toast(`🩺 活性提醒 (${res.dir})：${res.pluginHealth.summary}（可点右上角「体检刷新」一键修复）`, 'warn', 7600);
    }
    if (res.setupGuide?.needsAttention) {
      const depTxt = res.setupGuide.missingDeps?.length ? '缺少 node_modules 依赖' : '';
      const envTxt = res.setupGuide.unconfiguredEnvCount ? `${res.setupGuide.unconfiguredEnvCount} 个环境变量待配置` : '';
      const msgParts = [depTxt, envTxt].filter(Boolean).join('、') || '需查看登录/配置引导';
      toast(`🧰 装后引导 (${res.dir})：${msgParts}，点开插件详情卡片即可一键补装或查看。`, 'warn', 7600);
    }
    if (uiState.historyModal.open && uiState.historyModal.repo) {
      void openHistoryModal(
        { id: uiState.historyModal.id, repo: uiState.historyModal.repo, titleZh: uiState.historyModal.title },
        true,
      );
    }
  } catch (err) {
    toast(`${isRollback ? '回档' : '安装/更新'}失败：${err.message}`, 'err', 7500);
  } finally {
    clearInterval(progTimer);
    uiState.busyIds.delete(key);
    uiState.installProgress.delete(progKey);
    if (repo) uiState.installProgress.delete(String(repo).toLowerCase());
    if (isRollback) uiState.historyModal.rollingRef = null;
    renderMain();
    if (uiState.historyModal.open) renderHistoryModal();
  }
}

async function loadPluginSetupGuide(dir) {
  if (!dir || uiState.setupLoadingDirs.has(dir)) return;
  uiState.setupLoadingDirs.add(dir);
  try {
    const res = await callAction('inspect_setup', { dir });
    if (res?.ok) uiState.setupGuides.set(dir, res);
  } catch {
    /* ignore */
  } finally {
    uiState.setupLoadingDirs.delete(dir);
    if (uiState.selectedId) {
      const fresh = (uiState.data?.plugins || []).find((x) => x.id === uiState.selectedId);
      if (fresh) renderDetailDrawer(fresh);
    }
  }
}

async function handleInstallPluginDeps(dir) {
  if (!dir || uiState.setupInstallingDirs.has(dir)) return;
  uiState.setupInstallingDirs.add(dir);
  if (uiState.selectedId) {
    const fresh = (uiState.data?.plugins || []).find((x) => x.id === uiState.selectedId);
    if (fresh) renderDetailDrawer(fresh);
  }
  toast(`正在为 ${dir} 安装缺失依赖（使用独立缓存 + --ignore-scripts 安全模式）...`, 'ok', 4500);
  try {
    const res = await callAction('install_deps', { dir });
    if (res.setup) uiState.setupGuides.set(dir, res.setup);
    if (res.state) ingestState(res.state);
    toast(`✓ ${dir} 依赖安装完成`, 'ok', 4500);
  } catch (err) {
    toast(`补装依赖失败：${err.message}`, 'err', 7000);
  } finally {
    uiState.setupInstallingDirs.delete(dir);
    if (uiState.selectedId) {
      const fresh = (uiState.data?.plugins || []).find((x) => x.id === uiState.selectedId);
      if (fresh) renderDetailDrawer(fresh);
    }
  }
}

async function handleFetchReadme(repo, translate = false) {
  const rk = String(repo || '').toLowerCase();
  if (!rk || uiState.readmeLoadingRepos.has(rk)) return;
  uiState.readmeLoadingRepos.add(rk);
  if (uiState.selectedId) {
    const fresh = (uiState.data?.plugins || []).find((x) => x.id === uiState.selectedId);
    if (fresh) renderDetailDrawer(fresh);
  }
  try {
    const res = await callAction('fetch_readme', { repo, translate });
    if (res?.ok) {
      uiState.readmeCache.set(rk, res);
      if (translate) {
        toast(`✓ README 概览已翻译为中文${res.elapsedMs ? ` (${(res.elapsedMs / 1000).toFixed(1)}s)` : ''}`, 'ok', 3200);
      }
    }
  } catch (err) {
    toast(`README 拉取失败：${err.message}`, 'warn', 5000);
  } finally {
    uiState.readmeLoadingRepos.delete(rk);
    if (uiState.selectedId) {
      const fresh = (uiState.data?.plugins || []).find((x) => x.id === uiState.selectedId);
      if (fresh) renderDetailDrawer(fresh);
    }
  }
}

async function copyTextSafe(text) {
  const val = String(text || '');
  if (!val) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(val);
      return true;
    }
  } catch {
    /* fallback below */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = val;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function renderHistoryModal() {
  const hm = uiState.historyModal;
  $('historyTitle').textContent = `🕒 历史版本 · ${hm.title || hm.repo || ''}`;
  $('historySub').textContent = hm.repo || '';
  $('btnRefreshHistory').disabled = hm.loading;

  const cur = hm.data?.currentInstalled || null;
  const curLabel = cur
    ? `当前本地：v${escapeHtml(cur.version || '1.0.0')}${cur.pinnedRef ? `（已回档 ${escapeHtml(cur.pinnedRef)}）` : ''} · ${cur.location === 'managed' ? '托管目录' : '原生目录'}`
    : '当前本地：未安装';
  const latestItem = (hm.data?.versions || []).find((v) => v.isLatest);
  const canReturnLatest = Boolean(cur && latestItem && !latestItem.isCurrent);
  $('historyCurrentBar').innerHTML = `
    <span style="font-size:12px;color:var(--text-secondary);font-weight:600;">${curLabel}</span>
    ${
      canReturnLatest
        ? `<button class="btn-action update" data-hist-latest="1" ${hm.rollingRef ? 'disabled' : ''}>⬆ 一键升回最新版 (${escapeHtml(latestItem.versionLabel)})</button>`
        : ''
    }
  `;

  if (hm.data?.warning) {
    $('historyNotice').textContent = `⚠ ${hm.data.warning}`;
    $('historyNotice').style.display = 'block';
  } else {
    $('historyNotice').style.display = 'none';
  }

  if (hm.loading && !hm.data) {
    $('historyList').innerHTML =
      '<div class="empty-state" style="padding:28px 12px;"><span class="spin">↻</span> 正在实时拉取 GitHub 历史版本列表（不下载压缩包）...</div>';
    return;
  }

  if (hm.error) {
    $('historyList').innerHTML = `<div class="empty-state" style="padding:24px 12px;color:var(--danger);">查询历史版本失败：${escapeHtml(hm.error)}</div>`;
    return;
  }

  const versions = hm.data?.versions || [];
  if (versions.length === 0) {
    $('historyList').innerHTML =
      '<div class="empty-state" style="padding:24px 12px;">该仓库暂无可查询的 GitHub Release / Tag / Commit 记录。</div>';
    return;
  }

  $('historyList').innerHTML = versions
    .map((v) => {
      const isRollingThis = hm.rollingRef === v.ref;
      const isConfirmThis = hm.confirmRef === v.ref;
      const typeLabel =
        v.refType === 'release' ? 'Release' : v.refType === 'tag' ? 'Git Tag' : 'Commit';
      const dateStr = v.publishedAt
        ? `${formatRelativeTime(v.publishedAt)} (${String(v.publishedAt).slice(0, 10)})`
        : '—';

      let actBtn = '';
      if (isRollingThis) {
        actBtn = `<button class="btn-action secondary" disabled><span class="spin">↻</span> 正在下载回档...</button>`;
      } else if (v.isCurrent) {
        actBtn = `<button class="btn-action installed" disabled>✓ 当前版本</button>`;
      } else if (v.isLatest && cur) {
        actBtn = `<button class="btn-action update" data-hist-rollback="${escapeHtml(v.ref)}" data-hist-type="${escapeHtml(v.refType)}" data-hist-url="${escapeHtml(v.downloadUrl)}" data-hist-ver="${escapeHtml(v.versionLabel)}" ${hm.rollingRef ? 'disabled' : ''}>${isConfirmThis ? '再次点击确认升级' : '⬆ 升回最新版'}</button>`;
      } else {
        actBtn = `<button class="btn-action ${isConfirmThis ? 'danger' : 'secondary'}" data-hist-rollback="${escapeHtml(v.ref)}" data-hist-type="${escapeHtml(v.refType)}" data-hist-url="${escapeHtml(v.downloadUrl)}" data-hist-ver="${escapeHtml(v.versionLabel)}" ${hm.rollingRef ? 'disabled' : ''}>${isConfirmThis ? `确认回档到 ${escapeHtml(v.versionLabel)}？` : cur ? '⏪ 回档到此版本' : '⬇ 安装此版本'}</button>`;
      }

      return `
        <div class="history-row ${v.isCurrent ? 'is-current' : ''}">
          <div class="history-row-head">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
              <span class="history-ver">${escapeHtml(v.versionLabel)}</span>
              <span class="pill comp">${typeLabel}</span>
              ${v.isCurrent ? '<span class="pill native">当前版本</span>' : ''}
              ${v.isLatest ? '<span class="pill official">最新版</span>' : ''}
              ${v.prerelease ? '<span class="pill pinned-badge">预发布</span>' : ''}
              <span style="font-size:11px;color:var(--muted);">${escapeHtml(dateStr)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              <button class="btn-mini-history" data-hist-open="${escapeHtml(v.htmlUrl)}" title="在浏览器打开 GitHub 版本页">GitHub ↗</button>
              ${actBtn}
            </div>
          </div>
          ${v.notesExcerpt ? `<div class="history-notes">${escapeHtml(v.notesExcerpt)}</div>` : ''}
          <div class="history-url-row">
            <span style="font-size:10.5px;color:var(--muted);flex-shrink:0;">下载路径:</span>
            <span class="history-url-code" title="${escapeHtml(v.downloadUrl)}">${escapeHtml(v.downloadUrl)}</span>
            <button class="btn-mini-history" data-hist-copy="${escapeHtml(v.downloadUrl)}" title="复制此版本压缩包直链">📋 复制</button>
          </div>
        </div>
      `;
    })
    .join('');
}

async function openHistoryModal(pluginOrTarget, force = false) {
  const hm = uiState.historyModal;
  hm.open = true;
  hm.id = pluginOrTarget?.id || null;
  hm.repo = pluginOrTarget?.repo || null;
  hm.title = pluginOrTarget?.titleZh || pluginOrTarget?.name || hm.repo || '';
  hm.loading = true;
  hm.error = null;
  hm.confirmRef = null;
  if (force || hm.data?.repo?.toLowerCase() !== String(hm.repo || '').toLowerCase()) {
    hm.data = null;
  }

  $('historyModal').classList.add('open');
  $('historyModal').setAttribute('aria-hidden', 'false');
  renderHistoryModal();

  try {
    const res = await callAction('get_version_history', {
      id: hm.id,
      repo: hm.repo,
      force,
      limit: 20,
    });
    if (hm.open && hm.repo === (pluginOrTarget?.repo || hm.repo)) {
      hm.data = res;
    }
  } catch (err) {
    hm.error = err.message || '加载失败';
  } finally {
    hm.loading = false;
    if (hm.open) renderHistoryModal();
  }
}

function closeHistoryModal() {
  uiState.historyModal.open = false;
  uiState.historyModal.confirmRef = null;
  $('historyModal').classList.remove('open');
  $('historyModal').setAttribute('aria-hidden', 'true');
}

function renderHealthModal() {
  const hm = uiState.healthModal;
  const audit = uiState.data?.health || null;
  const counts = audit?.counts || { total: 0, healthy: 0, warn: 0, error: 0, disabled: 0 };
  const reg = audit?.registry || null;

  $('healthStatOk').textContent = String(counts.healthy || 0);
  $('healthStatWarn').textContent = String(counts.warn || 0);
  $('healthStatErr').textContent = String(counts.error || 0);
  $('healthStatReg').textContent = reg
    ? reg.pluginsDirRegistered
      ? '✓ 注册正常'
      : '⚠ 缺失需修复'
    : '检测中';
  $('healthStatReg').style.color = reg && !reg.pluginsDirRegistered ? 'var(--err, #ef4444)' : 'var(--ok, #22c55e)';

  const checkedTxt = audit?.checkedAt
    ? `上次体检：${formatRelativeTime(audit.checkedAt)}（耗时 ${audit.durationMs || 0}ms · ${audit.lsConnected ? 'LS 实时直连' : '本地进程与端口深度探测'}）`
    : '尚未执行体检，请点击右侧按钮立即检测。';
  $('healthMetaLine').textContent = checkedTxt;

  $('btnRunHealthAudit').disabled = hm.loading || hm.refreshingAll;
  $('btnRunHealthAudit').textContent = hm.loading ? '⟳ 检测中...' : '⟳ 重新深度体检';
  $('btnRunHealthRefreshAll').disabled = hm.loading || hm.refreshingAll;
  $('btnRunHealthRefreshAll').textContent = hm.refreshingAll ? '⚡ 热刷新修复中...' : '⚡ 一键热刷新 & 自动修复';

  const fb = $('healthStepFeedback');
  if (hm.lastSteps && hm.lastSteps.length > 0) {
    fb.style.display = 'block';
    fb.innerHTML = `<strong style="color:var(--text);">最近执行结果：</strong>${hm.lastSteps
      .map((s) => `<div>${s.ok ? '✓' : '⚠'} ${s.dir ? `[${escapeHtml(s.dir)}] ` : ''}${escapeHtml(s.message)}</div>`)
      .join('')}`;
  } else {
    fb.style.display = 'none';
  }

  const radarBox = $('conflictRadarSection');
  if (radarBox) {
    const cr = uiState.data?.conflicts || null;
    const clist = cr?.conflicts || [];
    radarBox.classList.toggle('has-conflicts', clist.length > 0);
    if (!cr) {
      radarBox.innerHTML = `<div style="font-size:12px;color:var(--muted);">📡 多插件冲突雷达：等待扫描...</div>`;
    } else if (clist.length === 0) {
      radarBox.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;">
        <span><strong>📡 多插件冲突雷达：</strong><span style="color:var(--ok);">未发现同名 Skill / MCP / 端口或规则冲突</span></span>
        <span style="font-size:11px;color:var(--muted);">已扫描 ${cr.enabledPluginsScanned} 个已启用插件 · ${cr.totalGlobalRules} 份常驻规则 (${cr.totalGlobalRulesKb} KB)</span>
      </div>`;
    } else {
      radarBox.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:7px;font-size:12.5px;">
          <strong>📡 多插件冲突雷达（发现 ${clist.length} 项潜在冲突）</strong>
          <span style="font-size:11px;color:var(--muted);">已扫描 ${cr.enabledPluginsScanned} 个已启用插件 · ${cr.totalGlobalRules} 份规则 (${cr.totalGlobalRulesKb} KB)</span>
        </div>
        ${clist
          .map(
            (c) => `<div class="health-issue-box" style="margin-top:6px;">
              <strong>${c.severity === 'error' ? '🔴' : '🟡'} ${escapeHtml(c.title)}</strong>
              <div style="margin-top:2px;">${escapeHtml(c.detail)}</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                ${(c.plugins || [])
                  .filter((pl) => pl.dir !== 'antigravity-plugin-market')
                  .map(
                    (pl) =>
                      `<button type="button" class="btn-action secondary" data-conflict-disable-dir="${escapeHtml(pl.dir)}" style="height:23px;padding:0 8px;font-size:11px;">⏸ 停用 ${escapeHtml(pl.displayName || pl.dir)}</button>`,
                  )
                  .join('')}
              </div>
            </div>`,
          )
          .join('')}
      `;
    }
  }

  const list = audit?.plugins || [];
  if (hm.loading && list.length === 0) {
    $('healthPluginList').innerHTML = `<div class="empty-state"><span class="spin">↻</span> 正在逐项检测注册表、依赖、MCP 服务与侧边栏运行活性...</div>`;
    return;
  }
  if (list.length === 0) {
    $('healthPluginList').innerHTML = `<div class="empty-state">暂未检测到已安装的插件。</div>`;
    return;
  }

  $('healthPluginList').innerHTML = list
    .map((p) => {
      const busyThis = hm.repairingDir === p.dir;
      const badge =
        p.status === 'disabled'
          ? '<span class="pill disabled-badge">⚪ 已停用</span>'
          : renderHealthPill(p);
      const fixBtns = (p.fixes || [])
        .map(
          (f) =>
            `<button class="btn-action ${p.status === 'error' ? 'update' : 'secondary'}" data-health-fix-dir="${escapeHtml(p.dir)}" data-health-fix-act="${escapeHtml(f.action)}" ${busyThis ? 'disabled' : ''}>${busyThis ? '修复中...' : escapeHtml(f.label)}</button>`,
        )
        .join('');
      const extraWakeBtn =
        p.enabled && !p.isSelf && p.status === 'healthy' && (p.details?.mcp || []).length > 0
          ? `<button class="btn-action secondary" data-health-fix-dir="${escapeHtml(p.dir)}" data-health-fix-act="auto" ${busyThis ? 'disabled' : ''}>↻ 热刷新</button>`
          : '';
      return `
        <div class="health-row is-${escapeHtml(p.status)}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
              <strong style="font-size:13px;">${escapeHtml(p.displayName || p.name)}</strong>
              <span style="font-size:11px;color:var(--muted);font-family:Consolas,monospace;">${escapeHtml(p.dir)} · ${escapeHtml(p.location)}</span>
              ${badge}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">${fixBtns}${extraWakeBtn}</div>
          </div>
          <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(p.summary)}</div>
          ${(p.issues || [])
            .map(
              (iss) =>
                `<div class="health-issue-box"><strong>${iss.severity === 'error' ? '🔴' : '🟡'} ${escapeHtml(iss.title)}</strong><div>${escapeHtml(iss.detail)}</div></div>`,
            )
            .join('')}
        </div>
      `;
    })
    .join('');
}

async function runHealthAudit({ silent = false } = {}) {
  const hm = uiState.healthModal;
  if (hm.loading) return;
  hm.loading = true;
  if (hm.open) renderHealthModal();
  try {
    const res = await callAction('health_audit');
    if (res?.state) ingestState(res.state);
    if (!silent) {
      const c = res?.audit?.counts || {};
      const abnormal = (c.error || 0) + (c.warn || 0);
      toast(
        abnormal > 0
          ? `🩺 体检完成：发现 ${c.error || 0} 个异常、${c.warn || 0} 个待唤醒插件`
          : `🩺 体检完成：全部 ${c.healthy || 0} 个已启用插件运行正常`,
        abnormal > 0 ? 'warn' : 'ok',
        4500,
      );
    }
  } catch (err) {
    if (!silent) toast(`体检失败：${err.message}`, 'err', 5000);
  } finally {
    hm.loading = false;
    if (hm.open) renderHealthModal();
  }
}

async function handleRepairPlugin(dir, action = 'auto') {
  const hm = uiState.healthModal;
  if (!dir || hm.repairingDir) return;
  hm.repairingDir = dir;
  if (hm.open) renderHealthModal();
  try {
    const res = await callAction('repair_plugin', { dir, action });
    if (res?.state) ingestState(res.state);
    hm.lastSteps = (res?.steps || []).map((s) => ({ ...s, dir }));
    const msg = (res?.steps || []).map((s) => s.message).filter(Boolean).join('；') || '已执行刷新检测';
    toast(
      `${res?.afterStatus === 'healthy' ? '✓' : '⚡'} 「${dir}」${msg}`,
      res?.afterStatus === 'error' ? 'warn' : 'ok',
      6000,
    );
  } catch (err) {
    toast(`修复 ${dir} 失败：${err.message}`, 'err', 6000);
  } finally {
    hm.repairingDir = null;
    if (hm.open) renderHealthModal();
    renderMain();
  }
}

async function handleRefreshRuntimeAll() {
  const hm = uiState.healthModal;
  if (hm.refreshingAll) return;
  hm.refreshingAll = true;
  if (hm.open) renderHealthModal();
  try {
    const res = await callAction('refresh_runtime_all', { autoFix: true });
    if (res?.state) ingestState(res.state);
    hm.lastSteps = res?.steps || [];
    const c = res?.audit?.counts || {};
    toast(
      `⚡ 热刷新与自动修复完成：正常 ${c.healthy || 0} · 待唤醒 ${c.warn || 0} · 异常 ${c.error || 0}`,
      (c.error || 0) > 0 ? 'warn' : 'ok',
      5500,
    );
  } catch (err) {
    toast(`热刷新失败：${err.message}`, 'err', 6000);
  } finally {
    hm.refreshingAll = false;
    if (hm.open) renderHealthModal();
  }
}

function openHealthModal(runFresh = true) {
  uiState.healthModal.open = true;
  $('healthModal').classList.add('open');
  $('healthModal').setAttribute('aria-hidden', 'false');
  renderHealthModal();
  if (runFresh) void runHealthAudit({ silent: true });
}

function closeHealthModal() {
  uiState.healthModal.open = false;
  $('healthModal').classList.remove('open');
  $('healthModal').setAttribute('aria-hidden', 'true');
}

async function handleCheckUpdates() {
  const btns = [$('btnCheckUpdatesNow'), $('btnInstalledCheckUpdates'), $('btnUpdatesTop')].filter(Boolean);
  btns.forEach((b) => { b.disabled = true; });
  try {
    const res = await callAction('check_updates');
    if (res.state) ingestState(res.state);
    const upd = res.state?.stats?.updateCount || 0;
    toast(
      upd > 0 ? `检测完成：发现 ${upd} 个已装插件有 GitHub 新版本` : '检测完成：所有已装插件均为最新版本',
      upd > 0 ? 'warn' : 'ok',
      4500,
    );
  } catch (err) {
    toast(`检查更新失败：${err.message}`, 'err', 6000);
  } finally {
    btns.forEach((b) => { b.disabled = false; });
  }
}

async function handleUpdateAll() {
  const btns = [$('btnUpdateAll'), $('btnInstalledUpdateAll')].filter(Boolean);
  btns.forEach((b) => { b.disabled = true; });
  if ($('btnUpdateAll')) $('btnUpdateAll').textContent = '更新中...';
  if ($('btnInstalledUpdateAll')) $('btnInstalledUpdateAll').textContent = '更新中...';
  try {
    const res = await callAction('update_all');
    if (res.state) ingestState(res.state);
    if (res.checkedCount === 0) {
      toast(
        res.skippedLockedCount > 0
          ? `当前无待更新插件（已按你的锁定自动跳过 ${res.skippedLockedCount} 款锁版插件）`
          : '当前没有需要更新的插件，均已是最新版本',
        'ok',
      );
    } else {
      const failMsgs = (res.results || []).filter((r) => !r.ok).map((r) => `${r.id}: ${r.error}`);
      const skipNote = res.skippedLockedCount > 0 ? `，自动跳过 ${res.skippedLockedCount} 个锁版插件` : '';
      toast(
        `批量更新完成：成功 ${res.updatedCount} 个，失败 ${res.failedCount} 个${skipNote}`,
        res.failedCount ? 'warn' : 'ok',
        5500,
      );
      if (failMsgs.length > 0) {
        toast(`失败详情：${failMsgs[0]}`, 'err', 8000);
      }
      if ((res.shadowedDirs || []).length > 0) {
        toast(
          `提示：${res.shadowedDirs.join(', ')} 已更新至托管目录，但默认插件目录仍存在同名旧副本，可在「体检刷新」中处理。`,
          'warn',
          9000,
        );
      }
    }
  } catch (err) {
    toast(`批量更新失败：${err.message}`, 'err', 7000);
  } finally {
    btns.forEach((b) => { b.disabled = false; });
    if ($('btnUpdateAll')) $('btnUpdateAll').textContent = '一键全部更新';
    renderMain();
  }
}

async function handleUninstall(dir) {
  try {
    const res = await callAction('uninstall', { dir });
    if (res.state) ingestState(res.state);
    closeDetailDrawer();
    toast(`已卸载插件 ${dir}`, 'ok');
  } catch (err) {
    toast(`卸载失败：${err.message}`, 'err');
  }
}

async function handleTogglePlugin(btn) {
  if (!btn) return;
  const dir = btn.dataset.toggleDir;
  const nextEnabled = btn.dataset.toggleNext === 'true';
  const label = btn.dataset.toggleLabel || dir;
  const canToggle = btn.dataset.toggleCan === '1';
  const loc = btn.dataset.toggleLoc || 'managed';
  const disabledBy = btn.dataset.toggleBy || '';

  if (!canToggle) {
    if (loc === 'native') {
      toast(
        `「${label}」位于原生默认目录，请前往左侧「个性化定制 → 已安装」开关；或在详情中安装到托管目录后一键开关`,
        'warn',
        5800,
      );
    } else if (disabledBy === 'native') {
      toast(
        `「${label}」当前在原生「个性化定制 → 已安装」中被关闭，请先在原生页面重新开启`,
        'warn',
        5500,
      );
    } else {
      toast('插件市场自身不可在此关闭，以免断开市场入口', 'warn', 4500);
    }
    return;
  }

  if (!dir || uiState.togglingDirs.has(dir)) return;
  uiState.togglingDirs.add(dir);
  renderMain();
  try {
    const res = await callAction('toggle_plugin', { dir, enabled: nextEnabled });
    if (res.state) ingestState(res.state);
    toast(
      `${nextEnabled ? '✓' : '⏸'} 「${label}」${res.hint || (nextEnabled ? '已启用' : '已停用')}`,
      res.shadowedByNative && !nextEnabled ? 'warn' : 'ok',
      res.shadowedByNative && !nextEnabled ? 6800 : 4500,
    );
  } catch (err) {
    toast(`开关切换失败：${err.message}`, 'err', 5500);
  } finally {
    uiState.togglingDirs.delete(dir);
    renderMain();
  }
}

async function handleRemoveCustom(id) {
  try {
    const res = await callAction('custom_remove', { id });
    if (res.state) ingestState(res.state);
    closeDetailDrawer();
    toast('已从自定义列表移除', 'ok');
  } catch (err) {
    toast(`操作失败：${err.message}`, 'err');
  }
}

async function handleProbeRepo() {
  const val = $('customRepoInput').value.trim();
  if (!val) {
    toast('请先输入 GitHub 仓库地址或 owner/repo', 'warn');
    return;
  }
  $('btnProbeRepo').disabled = true;
  $('btnProbeRepo').textContent = '检测中...';
  try {
    const res = await callAction('github_probe', { repo: val });
    const p = res.probe;
    const box = $('probeResult');
    box.classList.add('visible');
    box.innerHTML = `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div>
          <div style="font-weight:750;font-size:13.5px;">${escapeHtml(p.repo)}</div>
          <div style="font-size:12px;color:var(--text-secondary);margin-top:3px;">${escapeHtml(p.description || '无仓库描述')}</div>
          <div class="badge-row" style="margin-top:7px;">
            <span class="pill ${p.compatible ? 'official' : 'tier-custom'}">${p.compatible ? '✓ ' : '⚠ '}${escapeHtml(p.compatibilityLabel)}</span>
            ${p.crossHostWarning ? `<span class="pill crosshost-warn" title="${escapeHtml(p.crossHostWarning.warning)}">⚠ 跨宿主(${escapeHtml(p.crossHostWarning.targetHost)})</span>` : ''}
            <span class="pill tier-splus">★ ${escapeHtml(formatStars(p.stars))}</span>
            ${p.latestRelease ? `<span class="pill comp">${escapeHtml(p.latestRelease)}</span>` : ''}
            ${(p.components || []).map((c) => `<span class="pill comp">${escapeHtml(c)}</span>`).join('')}
          </div>
          ${p.crossHostWarning ? `<div style="margin-top:6px;padding:6px 8px;border-radius:7px;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.35);font-size:11.5px;color:var(--text-secondary);">⚠ ${escapeHtml(p.crossHostWarning.warning)}</div>` : ''}
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button class="btn-action secondary" id="btnAddProbed">加入列表</button>
          ${
            p.compatible
              ? `<button class="btn-action install" id="btnInstallProbed">一键安装</button>`
              : `<button class="btn-action secondary" disabled title="未检测到 Antigravity 插件结构">不兼容</button>`
          }
        </div>
      </div>
    `;
    $('btnAddProbed')?.addEventListener('click', async () => {
      try {
        const r = await callAction('custom_add', {
          repo: p.repo,
          category: $('customCatSelect').value,
        });
        if (r.state) ingestState(r.state);
        toast(`已将 ${p.repo} 加入自定义插件列表`, 'ok');
      } catch (e) {
        toast(e.message, 'warn');
      }
    });
    $('btnInstallProbed')?.addEventListener('click', () => {
      void handleInstall(null, p.repo, $('customCatSelect').value);
    });
  } catch (err) {
    toast(`检测失败：${err.message}`, 'err', 5000);
  } finally {
    $('btnProbeRepo').disabled = false;
    $('btnProbeRepo').textContent = '检测兼容性';
  }
}

async function runGitHubSearch(keyword, overrideScope = null) {
  const scopeEl = $('ghSearchScope');
  const sortEl = $('ghSearchSort');
  if (overrideScope && scopeEl) scopeEl.value = overrideScope;
  const scope = scopeEl ? scopeEl.value : 'smart';
  const sort = sortEl ? sortEl.value : 'relevance';
  uiState.ghSearching = true;
  uiState.ghHasSearched = true;
  $('btnGhSearch').disabled = true;
  const metaEl = $('ghSearchMeta');
  if (metaEl) metaEl.style.display = 'none';
  $('ghSearchResults').innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><span class="spin">↻</span> 正在多级检索 GitHub 与精选市场...</div>`;
  try {
    const res = await callAction('github_search', { q: keyword || '', scope, sort });
    uiState.ghSearchItems = res.items || [];
    uiState.ghSearchMeta = res;
    renderGitHubSearchResults();
  } catch (err) {
    $('ghSearchResults').innerHTML = `<div class="empty-state" style="grid-column:1/-1;">搜索失败：${escapeHtml(err.message)}（如遇限流可在设置中填入 GitHub Token）</div>`;
  } finally {
    uiState.ghSearching = false;
    $('btnGhSearch').disabled = false;
  }
}

function ghMatchBadgeHtml(r) {
  const label = r.matchLabel || 'GitHub';
  const styleMap = {
    curated: 'background:rgba(16,185,129,0.14);color:#059669;border:1px solid rgba(16,185,129,0.35);',
    direct: 'background:rgba(99,102,241,0.14);color:#4f46e5;border:1px solid rgba(99,102,241,0.35);',
    antigravity: 'background:rgba(139,92,246,0.14);color:#7c3aed;border:1px solid rgba(139,92,246,0.35);',
    ecosystem: 'background:rgba(14,165,233,0.14);color:#0284c7;border:1px solid rgba(14,165,233,0.35);',
    github: 'background:rgba(100,116,139,0.12);color:var(--muted);border:1px solid var(--border);',
  };
  const st = styleMap[r.sourceTier] || styleMap.github;
  return `<span style="display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:650;${st}">${escapeHtml(label)}</span>`;
}

function renderGitHubSearchResults() {
  const items = uiState.ghSearchItems || [];
  const meta = uiState.ghSearchMeta || null;
  const metaEl = $('ghSearchMeta');
  if (metaEl && meta) {
    const parts = [`共展示 <strong>${items.length}</strong> 个相关仓库`];
    if (meta.tiersUsed?.length) parts.push(`来源：${escapeHtml(meta.tiersUsed.join(' + '))}`);
    if (meta.expandedTerms?.length) parts.push(`语义扩展：<code>${escapeHtml(meta.expandedTerms.join(', '))}</code>`);
    if (meta.cached) parts.push('命中缓存');
    if (meta.warning) parts.push(`<span style="color:#d97706;">⚠ ${escapeHtml(meta.warning)}</span>`);
    const enGhItems = items.filter((r) => needsChineseTranslation(r.summaryZh || r.description || ''));
    const allGhShowingZh =
      enGhItems.length > 0 &&
      enGhItems.every((r) => isShowingTranslated(r.summaryZh || r.description || '', `gh:${r.repo}`));
    const transAllGhBtn =
      enGhItems.length > 0
        ? `<button type="button" class="translate-bar-btn" data-gh-translate-all="1" ${uiState.ghTranslatingAll ? 'disabled' : ''} style="padding:3px 9px;font-size:11px;">${uiState.ghTranslatingAll ? '<span class="spin">↻</span> 翻译中...' : allGhShowingZh ? `🌐 切回英文原文 (${enGhItems.length})` : `🌐 一键翻译本页英文 (${enGhItems.length})`}</button>`
        : '';
    const broadenBtn =
      meta.scope !== 'all'
        ? `<button type="button" class="btn-action secondary" data-gh-broaden="all" style="padding:3px 8px;font-size:11px;">🌍 切到 GitHub 全站重搜</button>`
        : '';
    metaEl.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">${parts.join(' · ')}</div><div style="display:flex;gap:6px;flex-wrap:wrap;">${transAllGhBtn}${broadenBtn}</div>`;
    metaEl.style.display = 'flex';
  }
  if (items.length === 0) {
    const scope = $('ghSearchScope')?.value || 'smart';
    const hint =
      scope !== 'all'
        ? '没有搜到相关仓库，可点击上方「🌍 切到 GitHub 全站重搜」或换个关键词试试。'
        : '没有搜到相关仓库，换个更短的关键词或直接粘贴 owner/repo 试试。';
    $('ghSearchResults').innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${hint}</div>`;
    return;
  }
  $('ghSearchResults').innerHTML = items
    .map((r, idx) => {
      const rawDesc = r.summaryZh || r.description || 'GitHub 开源项目';
      const isEn = needsChineseTranslation(rawDesc);
      const ghKey = `gh:${r.repo}`;
      const showingZh = isEn && isShowingTranslated(rawDesc, ghKey);
      const transBusy = uiState.translatingIds.has(ghKey);
      const dispDesc = isEn ? getDisplayText(rawDesc, ghKey) : rawDesc;
      const isGhSaved = (uiState.data?.bookmarks || []).some(
        (b) => b.repo && String(b.repo).toLowerCase() === String(r.repo || '').toLowerCase(),
      );
      return `
    <article class="card" style="cursor:default;">
      <div class="card-top">
        <div class="rank-avatar">
          <span class="rank-badge ${idx < 3 ? `r${idx + 1}` : ''}">#${idx + 1}</span>
          <span>${r.sourceTier === 'curated' ? '⭐' : r.sourceTier === 'antigravity' ? '🪐' : r.sourceTier === 'ecosystem' ? '🔌' : '🔭'}</span>
        </div>
        <div class="card-head">
          <div class="card-title" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span>${escapeHtml(r.titleZh || r.name)}</span>
            <button type="button" class="btn-bookmark-mini ${isGhSaved ? 'is-saved' : ''}" data-gh-bookmark="${escapeHtml(r.repo)}" title="${isGhSaved ? '取消收藏' : '加入收藏夹（零下载）'}">${isGhSaved ? '⭐' : '☆'}</button>
            ${ghMatchBadgeHtml(r)}
            ${r.crossHostWarning ? `<span class="pill crosshost-warn" title="${escapeHtml(r.crossHostWarning.warning)}">⚠ ${escapeHtml(r.crossHostWarning.targetHost)}</span>` : ''}
            ${isEn ? `<button type="button" class="btn-translate-mini ${showingZh ? 'is-translated' : ''}" data-gh-translate="${escapeHtml(r.repo)}" ${transBusy ? 'disabled' : ''}>${transBusy ? '<span class="spin">↻</span> 译中' : showingZh ? '🌐 原文' : '🌐 翻译'}</button>` : ''}
            ${r.installed ? '<span style="display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:650;background:rgba(16,185,129,0.14);color:#059669;">已安装</span>' : ''}
          </div>
          <div class="card-repo">${escapeHtml(r.repo)}</div>
        </div>
      </div>
      <div class="card-desc">${escapeHtml(dispDesc)}</div>
      ${
        Array.isArray(r.topics) && r.topics.length
          ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;">${r.topics
              .slice(0, 4)
              .map(
                (t) =>
                  `<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--muted);">${escapeHtml(t)}</span>`,
              )
              .join('')}</div>`
          : ''
      }
      <div class="card-foot">
        <div class="metrics">
          <span class="metric-star">★ ${escapeHtml(formatStars(r.stars))}</span>
          <span>${escapeHtml(formatRelativeTime(r.pushedAt))}</span>
          ${r.license ? `<span>${escapeHtml(r.license)}</span>` : ''}
        </div>
        <div style="display:flex;gap:5px;">
          <button class="btn-action secondary" data-gh-probe="${escapeHtml(r.repo)}">检兼容</button>
          <button class="btn-action install" data-gh-install="${escapeHtml(r.repo)}" data-gh-id="${escapeHtml(r.catalogId || '')}">${r.installed ? '更新' : '安装'}</button>
        </div>
      </div>
    </article>
  `;
    })
    .join('');
}

function categoryName(catId) {
  const cats = uiState.data?.categories || [];
  const c = cats.find((x) => x.id === catId);
  return c ? `${c.icon} ${c.name}` : catId || '未分类';
}

function formatCountdown(targetTs) {
  if (!targetTs) return '即将检查';
  const diff = targetTs - Date.now();
  if (diff <= 0) return '已到期（下次打开或点手动检查即执行）';
  const hours = Math.floor(diff / 3600_000);
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  if (days > 0) return `${days} 天 ${remHours} 小时后`;
  if (hours > 0) return `${hours} 小时后`;
  return '1 小时内';
}

function renderDiscoveryModal() {
  if (!uiState.data) return;
  const d = uiState.data.discovery || {};
  const included = (uiState.data.plugins || []).filter((p) => p.isDiscovered);
  const pending = d.pending || [];

  $('discIntervalVal').textContent = `每 ${d.intervalDays || 5} 天自动检查（${d.autoInclude !== false ? '高星自动纳入' : '全部人工审核'}）`;
  const lastTxt = d.lastDiscoveryAt
    ? `${formatRelativeTime(new Date(d.lastDiscoveryAt).toISOString())} (${d.lastTrigger === 'auto' ? '自动' : '手动'})`
    : '尚未扫描过';
  $('discTimingVal').textContent = `上次：${lastTxt} · 下次：${formatCountdown(d.nextAutoCheckAt)}`;

  const summary = d.lastSummary;
  if (uiState.discovering) {
    $('discResultStatus').innerHTML = `<span class="spin">↻</span> 正在直连 GitHub 搜索并验证候选仓库的反重力兼容性（不会下载任何插件到本地）...`;
  } else if (summary) {
    $('discResultStatus').textContent =
      `最近一次巡检：扫描 ${summary.scannedCandidates || 0} 个候选仓库，深度检测 ${summary.probedCount || 0} 个，新自动纳入 ${summary.autoAddedCount || 0} 款，待审核 ${summary.pendingCount || 0} 款${summary.error ? `（提示：${summary.error}）` : ''}。`;
  } else {
    $('discResultStatus').textContent = '点击右侧「立即检查新插件」即可主动检索 GitHub 上值得纳入市场的新插件。';
  }

  $('discIncludedCount').textContent = String(included.length);
  if (included.length === 0) {
    $('discIncludedList').innerHTML = `<div style="font-size:12px;color:var(--muted);padding:10px;border-radius:9px;border:1px dashed var(--border);">暂无动态新增插件，点击上方「立即检查新插件」探索最新高星反重力插件。</div>`;
  } else {
    $('discIncludedList').innerHTML = included
      .map(
        (p) => `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 11px;border-radius:10px;background:var(--surface);border:1px solid var(--border);">
        <div style="min-width:0;flex:1;">
          <div style="font-weight:700;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.name)} <span style="color:var(--gold);font-weight:700;">★ ${escapeHtml(formatStars(p.stars))}</span></div>
          <div style="font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.repo)} · ${escapeHtml(categoryName(p.category))}</div>
        </div>
        <div style="display:flex;gap:5px;flex-shrink:0;">
          <button class="btn-action secondary" data-disc-view="${escapeHtml(p.id)}">查看</button>
          <button class="btn-action danger" data-disc-dismiss="${escapeHtml(p.repo)}">移出</button>
        </div>
      </div>
    `,
      )
      .join('');
  }

  $('discPendingCount').textContent = String(pending.length);
  if (pending.length === 0) {
    $('discPendingList').innerHTML = `<div style="font-size:12px;color:var(--muted);padding:10px;border-radius:9px;border:1px dashed var(--border);">暂无待审核候选仓库。</div>`;
  } else {
    $('discPendingList').innerHTML = pending
      .map(
        (c) => `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 11px;border-radius:10px;background:var(--surface);border:1px solid var(--border);">
        <div style="min-width:0;flex:1;">
          <div style="font-weight:700;font-size:12.5px;">${escapeHtml(c.repo)} <span style="color:var(--gold);">★ ${escapeHtml(formatStars(c.stars))}</span></div>
          <div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px;">${escapeHtml(c.description || c.compatibilityLabel)}</div>
          <div class="badge-row" style="margin-top:5px;">
            <span class="pill native">${escapeHtml(categoryName(c.category))}</span>
            <span class="pill comp">${escapeHtml(c.compatibilityLabel || '已验兼容')}</span>
          </div>
        </div>
        <div style="display:flex;gap:5px;flex-shrink:0;">
          <button class="btn-action install" data-disc-approve="${escapeHtml(c.repo)}" data-disc-cat="${escapeHtml(c.category || 'workflow')}">+ 纳入市场</button>
          <button class="btn-action secondary" data-disc-dismiss="${escapeHtml(c.repo)}">忽略</button>
        </div>
      </div>
    `,
      )
      .join('');
  }
}

function openDiscoveryModal(autoScan = false) {
  renderDiscoveryModal();
  $('discoveryModal').classList.add('open');
  $('discoveryModal').setAttribute('aria-hidden', 'false');
  if (autoScan) {
    void handleRunDiscovery();
  }
}

function closeDiscoveryModal() {
  $('discoveryModal').classList.remove('open');
  $('discoveryModal').setAttribute('aria-hidden', 'true');
}

async function handleRunDiscovery() {
  if (uiState.discovering) return;
  uiState.discovering = true;
  $('btnDiscoverNew').disabled = true;
  $('btnRunDiscoveryNow').disabled = true;
  $('discoverIcon').classList.add('spin');
  $('btnRunDiscoveryNow').textContent = '扫描验证中...';
  renderDiscoveryModal();
  try {
    const res = await callAction('discover_new', { trigger: 'manual', force: true });
    if (res.state) ingestState(res.state);
    renderDiscoveryModal();
    const addedN = (res.autoAdded || []).length;
    const pendN = (res.pendingAdded || []).length;
    if (addedN > 0) {
      toast(`✨ 发现并自动纳入 ${addedN} 款优质新插件到市场！（均未预下载）`, 'ok', 5500);
    } else if (pendN > 0) {
      toast(`扫描完成：发现 ${pendN} 款潜力候选插件，可在弹窗中手动一键纳入`, 'ok', 5000);
    } else {
      toast('扫描完成：当前市场目录已是最新，暂未发现更多符合标准的新插件', 'ok', 4500);
    }
    if (res.warning) {
      toast(`提示：${res.warning}`, 'warn', 6000);
    }
  } catch (err) {
    toast(`检查新插件失败：${err.message}`, 'err', 6500);
  } finally {
    uiState.discovering = false;
    $('btnDiscoverNew').disabled = false;
    $('btnRunDiscoveryNow').disabled = false;
    $('discoverIcon').classList.remove('spin');
    $('btnRunDiscoveryNow').textContent = '🔍 立即检查新插件';
    renderDiscoveryModal();
  }
}

async function handleApproveCandidate(repo, category) {
  try {
    const res = await callAction('approve_candidate', { repo, category });
    if (res.state) ingestState(res.state);
    renderDiscoveryModal();
    toast(`✓ 已将 ${repo} 纳入插件市场（未预下载到本地）`, 'ok');
  } catch (err) {
    toast(`纳入失败：${err.message}`, 'err');
  }
}

async function handleDismissDiscovered(repo) {
  try {
    const res = await callAction('dismiss_discovered', { repo });
    if (res.state) ingestState(res.state);
    if (uiState.selectedId) closeDetailDrawer();
    renderDiscoveryModal();
    toast(`已移出并忽略 ${repo}，后续自动巡检不会再推荐`, 'ok');
  } catch (err) {
    toast(`操作失败：${err.message}`, 'err');
  }
}

function formatSpeedKbps(kbps) {
  if (!kbps || kbps <= 0) return '—';
  return kbps >= 1024 ? `${(kbps / 1024).toFixed(1)} MB/s` : `${kbps} KB/s`;
}

function renderFastestNodeHint() {
  const tel = uiState.data?.downloadTelemetry;
  const el = $('fastestNodeHint');
  if (!el) return;
  if (tel?.fastest) {
    const f = tel.fastest;
    const speedTxt = f.kbps ? `${formatSpeedKbps(f.kbps)} · ${f.ttfbMs || '?'}ms` : `${f.ttfbMs || '?'}ms`;
    el.innerHTML = `当前优选节点：<strong style="color:var(--ok);">${escapeHtml(f.label)}</strong>（${escapeHtml(speedTxt)}）`;
  } else {
    el.textContent = '默认双路竞速：香港 Edge + EdgeOne 同时起跑，点击右侧可实测本地最快节点';
  }
}

async function handleBenchmarkRoutes() {
  const btn = $('btnBenchmarkRoutes');
  const box = $('routeBenchResult');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spin">↻</span> 测速中...';
  }
  if (box) {
    box.style.display = 'block';
    box.textContent = '正在并发探测内置加速节点与 GitHub 直连速度（纯内存测速，不写入磁盘）...';
  }
  try {
    const res = await callAction('benchmark_routes');
    if (res?.state) ingestState(res.state);
    renderFastestNodeHint();
    const nodes = res?.nodes || [];
    if (box) {
      box.innerHTML = nodes
        .map((n, idx) =>
          n.ok
            ? `<div>${idx === 0 ? '🏆' : '•'} <strong>${escapeHtml(n.label)}</strong>：${escapeHtml(formatSpeedKbps(n.kbps))}（首包 ${n.ttfbMs}ms · 总耗时 ${(n.totalMs / 1000).toFixed(2)}s）</div>`
            : `<div style="opacity:0.65;">✕ ${escapeHtml(n.label)}：不可用（${escapeHtml(n.error || '超时')}）</div>`,
        )
        .join('');
    }
    if (res?.fastest) {
      toast(`⚡ 测速完成：已锁定最快节点「${res.fastest.label}」(${formatSpeedKbps(res.fastest.kbps)})`, 'ok', 4500);
    } else {
      toast('所有节点测速失败，请检查网络连接', 'warn', 4500);
    }
  } catch (err) {
    if (box) box.textContent = `测速失败：${err.message}`;
    toast(`节点测速失败：${err.message}`, 'err');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '⚡ 测速优选节点';
    }
  }
}

function openSettingsModal() {
  const s = uiState.data?.settings || {};
  const rl = uiState.data?.sync?.rateLimit;
  $('cfgPluginsDir').textContent = s.pluginsDir || uiState.data?.storage?.pluginsDir || '';
  $('cfgDataDir').textContent = s.dataDir || uiState.data?.storage?.dataDir || '';
  $('inpGithubToken').value = '';
  if ($('chkAutoMirror')) $('chkAutoMirror').checked = s.autoMirror !== false;
  $('inpMirrorPrefix').value = s.mirrorPrefix || '';
  $('inpAutoSync').value = String(s.autoSyncMinutes || 30);
  $('inpDiscoveryDays').value = String(s.discoveryIntervalDays || 5);
  $('chkAutoInclude').checked = s.autoIncludeDiscovered !== false;
  if ($('chkShowSponsors')) $('chkShowSponsors').checked = s.showSponsors !== false;
  $('tokenStatusHint').textContent = s.hasToken
    ? `已配置 Token (${s.tokenPreview})；留空保存将保留原 Token，输入空格并保存可清除。`
    : '当前未配置 Token（匿名直连 60次/小时）；系统已启用零配额更新检查。';
  $('rateLimitBox').textContent =
    rl && rl.limit
      ? `GitHub API 剩余额度：${rl.remaining} / ${rl.limit}${rl.resetAt ? `（重置于 ${new Date(rl.resetAt).toLocaleTimeString()}）` : ''}`
      : 'GitHub API 额度将在首次同步后显示。';
  renderFastestNodeHint();
  if ($('routeBenchResult')) $('routeBenchResult').style.display = 'none';
  uiState.storagePreview = null;
  void refreshBackupsList();
  void refreshStorageInspector();

  $('settingsModal').classList.add('open');
  $('settingsModal').setAttribute('aria-hidden', 'false');
}

function renderSponsorsBar() {
  const bar = $('sponsorBannerBar');
  if (!bar) return;
  const sp = uiState.data?.sponsors || null;
  const items = sp && sp.enabled !== false && Array.isArray(sp.items) ? sp.items : [];
  if (items.length === 0 || uiState.activeCat === 'discover') {
    bar.classList.remove('visible');
    bar.innerHTML = '';
    return;
  }
  bar.classList.add('visible');
  bar.innerHTML = items
    .map(
      (it) => `<div class="sponsor-row">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;flex-wrap:wrap;">
          <span class="sponsor-tag">${escapeHtml(it.badge || '赞助推荐 · Sponsored')}</span>
          <strong style="font-size:12.5px;">${escapeHtml(it.name)}</strong>
          <span style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(it.tagline)}</span>
        </div>
        <button type="button" class="btn-action secondary" data-sponsor-url="${escapeHtml(it.url)}" style="height:24px;padding:0 9px;font-size:11px;flex-shrink:0;">${escapeHtml(it.ctaLabel || '了解详情 ↗')}</button>
      </div>`,
    )
    .join('');
}

function openSupportModal() {
  $('supportModal')?.classList.add('open');
  $('supportModal')?.setAttribute('aria-hidden', 'false');
}

function closeSupportModal() {
  $('supportModal')?.classList.remove('open');
  $('supportModal')?.setAttribute('aria-hidden', 'true');
}

function formatBytesSmart(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function renderStorageInspector() {
  const sumEl = $('storageSummaryLine');
  const plBox = $('storagePluginsList');
  const catBox = $('storageCatsList');
  const preBox = $('storagePreviewBox');
  const confirmBtn = $('btnConfirmStorageClean');
  if (!sumEl || !plBox || !catBox) return;

  if (uiState.storageLoading && !uiState.storageInfo) {
    sumEl.innerHTML = '<span class="spin">↻</span> 正在安全扫描本地工作区空间占用...';
    return;
  }
  const s = uiState.storageInfo;
  if (!s) return;

  sumEl.innerHTML = `工作区合计 <strong>${formatBytesSmart(s.totalWorkspaceBytes)}</strong>（已装插件 <strong>${formatBytesSmart(s.totalPluginsBytes)}</strong> · 数据缓存 <strong>${formatBytesSmart(s.totalDataBytes)}</strong> · 100%安全可释放 <strong style="color:var(--ok);">${formatBytesSmart(s.safeReclaimableBytes)}</strong>）`;

  plBox.innerHTML = (s.pluginsBreakdown || [])
    .map(
      (p) => `<div class="storage-bar-row">
        <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.displayName)}${p.enabled ? '' : ' (已停用)'}${p.isSelf ? ' (本体)' : ''}</span>
        <span style="flex-shrink:0;font-family:Consolas,monospace;color:var(--muted);">${formatBytesSmart(p.bytes)}${p.nodeModulesBytes > 0 ? ` (依赖 ${formatBytesSmart(p.nodeModulesBytes)})` : ''}</span>
      </div>`,
    )
    .join('');

  catBox.innerHTML = (s.categories || [])
    .map((c) => {
      const checked = uiState.storageSelectedCats.has(c.id) && !c.blockedReason;
      const tierBadge =
        c.tier === 'safe'
          ? '<span class="pill health-ok" style="font-size:10px;">安全可清</span>'
          : '<span class="pill crosshost-warn" style="font-size:10px;">可重建缓存</span>';
      return `<label class="storage-cat-row" style="cursor:${c.blockedReason ? 'not-allowed' : 'pointer'};opacity:${c.blockedReason ? '0.65' : '1'};">
        <input type="checkbox" data-storage-cat="${escapeHtml(c.id)}" ${checked ? 'checked' : ''} ${c.blockedReason ? 'disabled' : ''} style="margin-top:2px;" />
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
            <span><strong>${escapeHtml(c.label)}</strong> ${tierBadge}</span>
            <strong style="font-family:Consolas,monospace;">${formatBytesSmart(c.bytes)} (${c.itemCount}项)</strong>
          </div>
          <div style="font-size:10.5px;color:var(--muted);margin-top:2px;">${escapeHtml(c.blockedReason || c.desc)}</div>
        </div>
      </label>`;
    })
    .join('');

  if (preBox && confirmBtn) {
    const pv = uiState.storagePreview;
    if (!pv) {
      preBox.style.display = 'none';
      confirmBtn.style.display = 'none';
    } else {
      preBox.style.display = 'block';
      const lines = (pv.items || []).slice(0, 12).map((it) => `• [${it.categoryLabel}] ${it.relPath} (${formatBytesSmart(it.bytes)})`);
      if ((pv.items || []).length > 12) lines.push(`... 还有 ${pv.items.length - 12} 项`);
      preBox.innerHTML = `
        <div><strong>🔍 清理预演结果：</strong>共 <strong>${pv.itemCount}</strong> 项，预计释放 <strong>${formatBytesSmart(pv.totalBytes)}</strong>（${pv.totalFiles} 个文件）</div>
        ${(pv.blocked || []).map((b) => `<div style="color:var(--warn);">⚠ 已自动跳过「${escapeHtml(b.label)}」：${escapeHtml(b.reason)}</div>`).join('')}
        ${lines.length ? `<div style="margin-top:5px;font-family:Consolas,monospace;font-size:10.5px;white-space:pre-wrap;">${escapeHtml(lines.join('\n'))}</div>` : '<div style="margin-top:4px;color:var(--ok);">所选类别当前非常干净，无需清理。</div>'}
      `;
      confirmBtn.style.display = pv.itemCount > 0 ? 'inline-flex' : 'none';
      confirmBtn.disabled = uiState.storageCleaning;
      confirmBtn.textContent = uiState.storageCleaning
        ? '清理中...'
        : `🧹 第 2 步：确认安全清理 (${formatBytesSmart(pv.totalBytes)})`;
    }
  }
}

async function refreshStorageInspector() {
  if (uiState.storageLoading) return;
  uiState.storageLoading = true;
  renderStorageInspector();
  try {
    const res = await callAction('inspect_storage', {});
    if (res?.ok) uiState.storageInfo = res;
  } catch (err) {
    toast(`扫描空间失败：${err.message}`, 'warn');
  } finally {
    uiState.storageLoading = false;
    renderStorageInspector();
  }
}

async function handlePreviewStorageClean() {
  const cats = [...uiState.storageSelectedCats];
  if (cats.length === 0) {
    toast('请先勾选至少一项要预演的缓存类别', 'warn');
    return;
  }
  try {
    const pv = await callAction('preview_storage_cleanup', { categories: cats });
    uiState.storagePreview = pv;
    renderStorageInspector();
  } catch (err) {
    toast(`预演失败：${err.message}`, 'err');
  }
}

async function handleConfirmStorageClean() {
  if (uiState.storageCleaning || !uiState.storagePreview) return;
  const cats = uiState.storagePreview.selectedCategories || [...uiState.storageSelectedCats];
  uiState.storageCleaning = true;
  renderStorageInspector();
  try {
    const res = await callAction('execute_storage_cleanup', { categories: cats, confirm: true });
    if (res.storage) uiState.storageInfo = res.storage;
    if (res.state) ingestState(res.state);
    uiState.storagePreview = null;
    toast(`✓ 安全瘦身完成：已清理 ${res.deletedCount} 项，释放 ${formatBytesSmart(res.freedBytes)}（零误删核心数据）`, 'ok', 5500);
  } catch (err) {
    toast(`清理失败：${err.message}`, 'err', 6000);
  } finally {
    uiState.storageCleaning = false;
    renderStorageInspector();
  }
}

async function handleToggleBookmark(item) {
  try {
    const res = await callAction('toggle_bookmark', {
      id: item.id || null,
      repo: item.repo || null,
      title: item.titleZh || item.title || item.name || item.repo || '',
      description: item.summaryZh || item.description || item.githubDescription || '',
      category: item.category || 'workflow',
      stars: item.stars ?? null,
    });
    if (res.state) ingestState(res.state);
    if (uiState.activeCat === 'discover') renderGitHubSearchResults();
    toast(res.bookmarked ? '⭐ 已加入收藏夹（仅存元数据，不下载文件）' : '已移出收藏夹', 'ok', 2600);
  } catch (err) {
    toast(`收藏操作失败：${err.message}`, 'err');
  }
}

async function handleSetVersionLock(opts) {
  try {
    const res = await callAction('set_version_lock', opts);
    if (res.state) ingestState(res.state);
    const msg = opts.locked
      ? '🔒 已锁定当前版本（将静默更新提醒并在「一键全部更新」时自动跳过）'
      : opts.skippedRelease
        ? `⏭ 已跳过新版 ${opts.skippedRelease}（后续更晚版本发布时会自动提醒）`
        : '🔓 已解除版本锁定';
    toast(msg, 'ok', 4200);
  } catch (err) {
    toast(`版本锁定操作失败：${err.message}`, 'err');
  }
}

function renderBackupsList() {
  const box = $('backupListBox');
  if (!box) return;
  const list = uiState.backups || [];
  if (list.length === 0) {
    box.innerHTML = `<div style="font-size:11.5px;color:var(--muted);padding:6px 8px;border-radius:7px;border:1px dashed var(--border);">尚无本地备份，点击上方「导出备份清单」生成无隐私清单。</div>`;
    return;
  }
  box.innerHTML = list
    .slice(0, 6)
    .map(
      (b) => `<div class="backup-row">
        <div style="min-width:0;">
          <div style="font-weight:650;font-family:Consolas,monospace;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(b.filename)}</div>
          <div style="font-size:10.5px;color:var(--muted);">${escapeHtml(formatRelativeTime(b.exportedAt) || '')} · ${b.pluginCount} 插件 · ${b.customRepoCount} 自定义源</div>
        </div>
        <button type="button" class="btn-action secondary" data-restore-backup="${escapeHtml(b.filename)}" ${uiState.backupBusy ? 'disabled' : ''} style="height:24px;padding:0 9px;font-size:11px;flex-shrink:0;">♻ 还原</button>
      </div>`,
    )
    .join('');
}

async function refreshBackupsList() {
  try {
    const res = await callAction('list_backups', {});
    uiState.backups = res?.backups || [];
    renderBackupsList();
  } catch {
    /* ignore */
  }
}

async function handleExportManifest() {
  if (uiState.backupBusy) return;
  uiState.backupBusy = true;
  renderBackupsList();
  try {
    const res = await callAction('export_manifest', {});
    uiState.backups = res?.backups || [];
    renderBackupsList();
    toast(`✓ 已导出无隐私备份：${res.filename}（${res.pluginCount} 款插件，不含任何密钥）`, 'ok', 5500);
  } catch (err) {
    toast(`导出备份失败：${err.message}`, 'err', 5000);
  } finally {
    uiState.backupBusy = false;
    renderBackupsList();
  }
}

async function handleRestoreBackup({ filename = null, manifestJson = null } = {}) {
  if (uiState.backupBusy) return;
  uiState.backupBusy = true;
  renderBackupsList();
  toast('正在按无隐私备份清单还原插件与启停状态...', 'ok', 4200);
  try {
    const res = await callAction('restore_manifest', { filename, manifestJson, installMissing: true });
    if (res.state) ingestState(res.state);
    toast(
      `✓ 还原完成：新装 ${res.installedCount || 0} · 同步启停 ${res.toggledCount || 0}${res.failedCount ? ` · 失败 ${res.failedCount}` : ''}`,
      res.failedCount ? 'warn' : 'ok',
      6500,
    );
  } catch (err) {
    toast(`还原失败：${err.message}`, 'err', 6500);
  } finally {
    uiState.backupBusy = false;
    renderBackupsList();
  }
}

function closeSettingsModal() {
  $('settingsModal').classList.remove('open');
  $('settingsModal').setAttribute('aria-hidden', 'true');
}

// Wire DOM events
$('btnTheme').addEventListener('click', () => {
  const idx = (THEMES.indexOf(uiState.theme) + 1) % THEMES.length;
  applyTheme(THEMES[idx], true);
});
$('btnDiscoverNew').addEventListener('click', () => openDiscoveryModal(true));
$('btnCloseDiscovery').addEventListener('click', closeDiscoveryModal);
$('btnRunDiscoveryNow').addEventListener('click', () => void handleRunDiscovery());
$('discoveryModal').addEventListener('click', (e) => {
  if (e.target === $('discoveryModal')) closeDiscoveryModal();
  const viewBtn = e.target.closest('[data-disc-view]');
  if (viewBtn) {
    const plugin = (uiState.data?.plugins || []).find((p) => p.id === viewBtn.dataset.discView);
    if (plugin) {
      closeDiscoveryModal();
      renderDetailDrawer(plugin);
    }
    return;
  }
  const appBtn = e.target.closest('[data-disc-approve]');
  if (appBtn) {
    void handleApproveCandidate(appBtn.dataset.discApprove, appBtn.dataset.discCat);
    return;
  }
  const disBtn = e.target.closest('[data-disc-dismiss]');
  if (disBtn) {
    void handleDismissDiscovered(disBtn.dataset.discDismiss);
  }
});

$('btnRefreshPage').addEventListener('click', () => void handleRefreshPage({ silent: false }));
$('btnSync').addEventListener('click', () => void handleSync(true, false));
$('btnBenchmarkRoutes')?.addEventListener('click', () => void handleBenchmarkRoutes());
$('btnExportManifest')?.addEventListener('click', () => void handleExportManifest());
$('btnOpenExportsDir')?.addEventListener('click', () => void openUrlOrPath('', 'exports-dir'));
$('btnRestorePastedManifest')?.addEventListener('click', () => {
  const txt = $('backupPasteArea')?.value?.trim() || '';
  if (!txt) {
    toast('请先粘贴备份 JSON 内容', 'warn');
    return;
  }
  void handleRestoreBackup({ manifestJson: txt });
});
$('backupListBox')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-restore-backup]');
  if (btn) void handleRestoreBackup({ filename: btn.dataset.restoreBackup });
});
$('btnInspectStorage')?.addEventListener('click', () => void refreshStorageInspector());
$('btnPreviewStorageClean')?.addEventListener('click', () => void handlePreviewStorageClean());
$('btnConfirmStorageClean')?.addEventListener('click', () => void handleConfirmStorageClean());
$('storageCatsList')?.addEventListener('change', (e) => {
  const chk = e.target.closest('[data-storage-cat]');
  if (!chk) return;
  const id = chk.dataset.storageCat;
  if (chk.checked) uiState.storageSelectedCats.add(id);
  else uiState.storageSelectedCats.delete(id);
  uiState.storagePreview = null;
  renderStorageInspector();
});
$('btnSupport')?.addEventListener('click', openSupportModal);
$('btnCloseSupport')?.addEventListener('click', closeSupportModal);
$('supportModal')?.addEventListener('click', (e) => {
  if (e.target === $('supportModal')) closeSupportModal();
});
$('sponsorBannerBar')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-sponsor-url]');
  if (btn && btn.dataset.sponsorUrl) void openUrlOrPath(btn.dataset.sponsorUrl);
});
$('btnSettings').addEventListener('click', openSettingsModal);
$('btnCloseSettings').addEventListener('click', closeSettingsModal);
$('btnCloseDrawer').addEventListener('click', closeDetailDrawer);
$('storagePill').addEventListener('click', () => void openUrlOrPath('', 'plugins-dir'));
$('btnOpenPluginsFolder').addEventListener('click', () => void openUrlOrPath('', 'plugins-dir'));

$('btnUpdatesTop').addEventListener('click', () => {
  const upd = uiState.data?.stats?.updateCount || 0;
  if (upd > 0) {
    uiState.activeCat = 'installed';
    uiState.filters.updatable = true;
    document.querySelectorAll('.chip').forEach((el) => {
      el.classList.toggle('on', Boolean(uiState.filters[el.dataset.filter]));
    });
    renderMain();
  } else {
    void handleCheckUpdates();
  }
});

$('btnCheckUpdatesNow').addEventListener('click', () => void handleCheckUpdates());
$('btnInstalledCheckUpdates').addEventListener('click', () => void handleCheckUpdates());
$('btnUpdateAll').addEventListener('click', () => void handleUpdateAll());
$('btnInstalledUpdateAll').addEventListener('click', () => void handleUpdateAll());

// Category bar drag-to-scroll, wheel horizontal scroll, and chevron buttons (for narrow pane)
(() => {
  const strip = $('catStrip');
  let isDown = false;
  let startX = 0;
  let startScroll = 0;
  let moved = false;

  strip.addEventListener('mousedown', (e) => {
    if (strip.scrollWidth <= strip.clientWidth + 2) return;
    isDown = true;
    moved = false;
    startX = e.pageX;
    startScroll = strip.scrollLeft;
    strip.classList.add('dragging');
  });
  window.addEventListener('mousemove', (e) => {
    if (!isDown) return;
    const dx = e.pageX - startX;
    if (Math.abs(dx) > 4) moved = true;
    strip.scrollLeft = startScroll - dx;
  });
  window.addEventListener('mouseup', () => {
    if (!isDown) return;
    isDown = false;
    strip.classList.remove('dragging');
    if (moved) {
      strip.dataset.justDragged = '1';
      setTimeout(() => { delete strip.dataset.justDragged; }, 80);
    }
  });
  strip.addEventListener(
    'wheel',
    (e) => {
      if (strip.scrollWidth > strip.clientWidth + 2 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        strip.scrollLeft += e.deltaY;
      }
    },
    { passive: false },
  );
  $('catScrollLeft')?.addEventListener('click', () => {
    strip.scrollBy({ left: -180, behavior: 'smooth' });
  });
  $('catScrollRight')?.addEventListener('click', () => {
    strip.scrollBy({ left: 180, behavior: 'smooth' });
  });
})();

$('btnSaveSettings').addEventListener('click', async () => {
  const rawToken = $('inpGithubToken').value;
  const payload = {
    autoMirror: $('chkAutoMirror') ? Boolean($('chkAutoMirror').checked) : true,
    mirrorPrefix: $('inpMirrorPrefix').value.trim(),
    autoSyncMinutes: Number($('inpAutoSync').value) || 30,
    discoveryIntervalDays: Number($('inpDiscoveryDays').value) || 5,
    autoIncludeDiscovered: Boolean($('chkAutoInclude').checked),
    showSponsors: $('chkShowSponsors') ? Boolean($('chkShowSponsors').checked) : true,
  };
  if (rawToken.length > 0) payload.githubToken = rawToken.trim();
  try {
    const res = await callAction('save_settings', payload);
    if (res.state) ingestState(res.state);
    closeSettingsModal();
    toast('设置已保存至本地配置目录', 'ok');
  } catch (err) {
    toast(`保存失败：${err.message}`, 'err');
  }
});

$('btnClearCache').addEventListener('click', async () => {
  try {
    const res = await callAction('clear_cache');
    if (res.state) ingestState(res.state);
    toast('已清空缓存，正在重新同步 GitHub...', 'ok');
    closeSettingsModal();
    void handleSync(true, false);
  } catch (err) {
    toast(`清缓存失败：${err.message}`, 'err');
  }
});

$('searchInput').addEventListener('input', (e) => {
  uiState.search = e.target.value;
  $('clearSearch').classList.toggle('visible', uiState.search.length > 0);
  renderMain();
});
$('clearSearch').addEventListener('click', () => {
  uiState.search = '';
  $('searchInput').value = '';
  $('clearSearch').classList.remove('visible');
  renderMain();
});
$('sortSelect').addEventListener('change', (e) => {
  uiState.sort = e.target.value;
  renderMain();
});

$('catStrip').addEventListener('click', (e) => {
  if ($('catStrip').dataset.justDragged) return;
  const pill = e.target.closest('.cat-pill');
  if (!pill) return;
  uiState.activeCat = pill.dataset.cat;
  if (uiState.activeCat !== 'installed' && uiState.filters.updatable) {
    uiState.filters.updatable = false;
    document.querySelectorAll('.chip').forEach((el) => {
      el.classList.toggle('on', Boolean(uiState.filters[el.dataset.filter]));
    });
  }
  renderMain();
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const k = chip.dataset.filter;
    const next = !uiState.filters[k];
    uiState.filters[k] = next;
    if (k === 'enabledOnly' && next) uiState.filters.disabledOnly = false;
    if (k === 'disabledOnly' && next) uiState.filters.enabledOnly = false;
    document.querySelectorAll('.chip').forEach((el) => {
      el.classList.toggle('on', Boolean(uiState.filters[el.dataset.filter]));
    });
    renderMain();
  });
});

$('btnTranslateWholeZone')?.addEventListener('click', () => void handleTranslateVisiblePlugins({ wholeZone: true }));
$('btnTranslateVisible')?.addEventListener('click', () => void handleTranslateVisiblePlugins({ wholeZone: false }));
$('pluginGrid').addEventListener('click', async (e) => {
  const bmBtn = e.target.closest('[data-bookmark-id]');
  if (bmBtn) {
    e.stopPropagation();
    const plugin = (uiState.data?.plugins || []).find((x) => x.id === bmBtn.dataset.bookmarkId);
    if (plugin) void handleToggleBookmark(plugin);
    return;
  }
  const bmRem = e.target.closest('[data-bm-remove-repo], [data-bm-remove-id]');
  if (bmRem) {
    e.stopPropagation();
    void handleToggleBookmark({ repo: bmRem.dataset.bmRemoveRepo || null, id: bmRem.dataset.bmRemoveId || null });
    return;
  }
  const bmInst = e.target.closest('[data-bm-install-repo]');
  if (bmInst) {
    e.stopPropagation();
    void handleInstall(null, bmInst.dataset.bmInstallRepo, 'workflow');
    return;
  }
  const transBtn = e.target.closest('[data-translate-id]');
  if (transBtn) {
    e.stopPropagation();
    const plugin = (uiState.data?.plugins || []).find((x) => x.id === transBtn.dataset.translateId);
    if (plugin) void handleTranslatePlugin(plugin);
    return;
  }
  const quickFixBtn = e.target.closest('[data-quick-fix-dir]');
  if (quickFixBtn) {
    e.stopPropagation();
    void handleRepairPlugin(quickFixBtn.dataset.quickFixDir, 'auto');
    return;
  }
  const toggleBtn = e.target.closest('[data-toggle-dir]');
  if (toggleBtn) {
    e.stopPropagation();
    void handleTogglePlugin(toggleBtn);
    return;
  }
  const actBtn = e.target.closest('[data-act]');
  if (actBtn) {
    e.stopPropagation();
    const id = actBtn.dataset.id;
    const plugin = (uiState.data?.plugins || []).find((x) => x.id === id);
    if (!plugin) return;
    if (actBtn.dataset.act === 'install') {
      void handleInstall(plugin.id, plugin.repo);
    } else if (actBtn.dataset.act === 'history') {
      void openHistoryModal(plugin, false);
    } else {
      renderDetailDrawer(plugin);
    }
    return;
  }
  const card = e.target.closest('[data-card-id]');
  if (!card) return;
  const plugin = (uiState.data?.plugins || []).find((x) => x.id === card.dataset.cardId);
  if (plugin) renderDetailDrawer(plugin);
});

$('otherInstalledGrid').addEventListener('click', (e) => {
  const quickFixBtn = e.target.closest('[data-quick-fix-dir]');
  if (quickFixBtn) {
    e.stopPropagation();
    void handleRepairPlugin(quickFixBtn.dataset.quickFixDir, 'auto');
    return;
  }
  const toggleBtn = e.target.closest('[data-toggle-dir]');
  if (toggleBtn) {
    e.stopPropagation();
    void handleTogglePlugin(toggleBtn);
    return;
  }
  const btn = e.target.closest('[data-open-path]');
  if (!btn) return;
  void openUrlOrPath(btn.dataset.openPath);
});

$('btnProbeRepo').addEventListener('click', () => void handleProbeRepo());
$('customRepoInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void handleProbeRepo();
});
$('btnGhSearch').addEventListener('click', () => void runGitHubSearch($('ghSearchInput').value));
$('ghSearchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void runGitHubSearch($('ghSearchInput').value);
});
$('ghSearchScope')?.addEventListener('change', () => {
  if (uiState.ghHasSearched || $('ghSearchInput').value.trim()) {
    void runGitHubSearch($('ghSearchInput').value);
  }
});
$('ghSearchSort')?.addEventListener('change', () => {
  if (uiState.ghHasSearched || $('ghSearchInput').value.trim()) {
    void runGitHubSearch($('ghSearchInput').value);
  }
});
$('ghQuickTags')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-gh-quick]');
  if (!btn) return;
  $('ghSearchInput').value = btn.dataset.ghQuick;
  void runGitHubSearch(btn.dataset.ghQuick);
});
$('ghSearchMeta')?.addEventListener('click', (e) => {
  const transAll = e.target.closest('[data-gh-translate-all]');
  if (transAll) {
    void handleTranslateAllGhResults();
    return;
  }
  const btn = e.target.closest('[data-gh-broaden]');
  if (!btn) return;
  void runGitHubSearch($('ghSearchInput').value, btn.dataset.ghBroaden);
});
$('ghSearchResults').addEventListener('click', (e) => {
  const bmGhBtn = e.target.closest('[data-gh-bookmark]');
  if (bmGhBtn) {
    e.stopPropagation();
    const r = (uiState.ghSearchItems || []).find((x) => x.repo === bmGhBtn.dataset.ghBookmark);
    if (r) void handleToggleBookmark(r);
    return;
  }
  const transGhBtn = e.target.closest('[data-gh-translate]');
  if (transGhBtn) {
    e.stopPropagation();
    void handleTranslateGhItem(transGhBtn.dataset.ghTranslate);
    return;
  }
  const probeBtn = e.target.closest('[data-gh-probe]');
  if (probeBtn) {
    $('customRepoInput').value = probeBtn.dataset.ghProbe;
    void handleProbeRepo();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const instBtn = e.target.closest('[data-gh-install]');
  if (instBtn) {
    void handleInstall(instBtn.dataset.ghId || null, instBtn.dataset.ghInstall, $('customCatSelect').value);
  }
});

$('btnHealthDoctor')?.addEventListener('click', () => openHealthModal(true));
$('btnInstalledHealth')?.addEventListener('click', () => openHealthModal(true));
$('btnCloseHealth')?.addEventListener('click', closeHealthModal);
$('btnRunHealthAudit')?.addEventListener('click', () => void runHealthAudit({ silent: false }));
$('btnRunHealthRefreshAll')?.addEventListener('click', () => void handleRefreshRuntimeAll());
$('healthModal')?.addEventListener('click', (e) => {
  if (e.target === $('healthModal')) {
    closeHealthModal();
    return;
  }
  const fixBtn = e.target.closest('[data-health-fix-dir]');
  if (fixBtn) {
    void handleRepairPlugin(fixBtn.dataset.healthFixDir, fixBtn.dataset.healthFixAct || 'auto');
    return;
  }
  const disConflictBtn = e.target.closest('[data-conflict-disable-dir]');
  if (disConflictBtn) {
    const dir = disConflictBtn.dataset.conflictDisableDir;
    void (async () => {
      try {
        const res = await callAction('toggle_plugin', { dir, enabled: false });
        if (res.state) ingestState(res.state);
        renderHealthModal();
        toast(`⏸ 已停用冲突插件「${dir}」，冲突雷达已实时刷新`, 'ok', 4200);
      } catch (err) {
        toast(`停用失败：${err.message}`, 'err');
      }
    })();
  }
});

$('detailOverlay').addEventListener('click', (e) => {
  if (e.target === $('detailOverlay')) closeDetailDrawer();
});
$('settingsModal').addEventListener('click', (e) => {
  if (e.target === $('settingsModal')) closeSettingsModal();
});
$('btnCloseHistory').addEventListener('click', closeHistoryModal);
$('btnRefreshHistory').addEventListener('click', () => {
  const hm = uiState.historyModal;
  if (hm.repo) void openHistoryModal({ id: hm.id, repo: hm.repo, titleZh: hm.title }, true);
});
$('historyModal').addEventListener('click', (e) => {
  if (e.target === $('historyModal')) {
    closeHistoryModal();
    return;
  }
  const latestBtn = e.target.closest('[data-hist-latest]');
  if (latestBtn) {
    const hm = uiState.historyModal;
    void handleInstall(hm.id, hm.repo);
    return;
  }
  const openBtn = e.target.closest('[data-hist-open]');
  if (openBtn) {
    void openUrlOrPath(openBtn.dataset.histOpen);
    return;
  }
  const copyBtn = e.target.closest('[data-hist-copy]');
  if (copyBtn) {
    void copyTextSafe(copyBtn.dataset.histCopy).then((ok) => {
      toast(ok ? '已复制该版本下载直链' : '复制失败，请手动选中链接复制', ok ? 'ok' : 'warn', 2800);
    });
    return;
  }
  const rbBtn = e.target.closest('[data-hist-rollback]');
  if (rbBtn) {
    const ref = rbBtn.dataset.histRollback;
    const hm = uiState.historyModal;
    if (hm.confirmRef !== ref) {
      hm.confirmRef = ref;
      renderHistoryModal();
      return;
    }
    hm.confirmRef = null;
    void handleInstall(hm.id, hm.repo, null, {
      targetRef: ref,
      targetRefType: rbBtn.dataset.histType || 'release',
      targetDownloadUrl: rbBtn.dataset.histUrl || null,
      targetVersionLabel: rbBtn.dataset.histVer || ref,
    });
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeSupportModal();
    closeHealthModal();
    closeHistoryModal();
    closeDetailDrawer();
    closeSettingsModal();
    closeDiscoveryModal();
  } else if (e.altKey && (e.key === 'r' || e.key === 'R')) {
    e.preventDefault();
    void handleRefreshPage({ silent: false });
  } else if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && uiState.activeCat !== 'discover') {
    e.preventDefault();
    $('searchInput').focus();
  }
});

// Auto-refresh local market state silently when returning to the marketplace pane
function maybeAutoRefreshOnReturn() {
  if (!uiState.data || uiState.refreshingPage) return;
  if (Date.now() - uiState.lastPageRefreshAt < 2500) return;
  void handleRefreshPage({ silent: true, notifyOnlyOnChange: true });
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) maybeAutoRefreshOnReturn();
});
window.addEventListener('focus', () => {
  maybeAutoRefreshOnReturn();
});

// Register MCP Apps SDK handlers BEFORE connect() so no initial notification is missed
app.ontoolinput = () => {};
app.ontoolresult = (result) => {
  try {
    const payload = parseToolPayload(result);
    if (payload?.plugins) ingestState(payload);
  } catch {
    /* ignore */
  }
};
app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx);
};

window.addEventListener('error', (ev) => {
  if (!uiState.data) {
    $('pluginGrid').innerHTML = `<div class="empty-state" style="grid-column:1/-1;">界面脚本异常：${escapeHtml(ev.message || '未知错误')}</div>`;
  }
});

async function boot() {
  try {
    await app.connect();
    applyHostContext(app.getHostContext());
    if (!uiState.data) {
      await loadState();
    }
  } catch (err) {
    $('pluginGrid').innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        <div style="font-weight:700;color:var(--text);margin-bottom:6px;">MCP App 连接失败</div>
        <div style="font-size:12px;margin-bottom:10px;">${escapeHtml(err?.message || String(err))}</div>
        <button class="btn-action install" id="btnRetryBoot">重试连接</button>
      </div>
    `;
    $('btnRetryBoot')?.addEventListener('click', () => void boot());
  }
}

void boot();
