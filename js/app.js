/* App shell: shared formatting/toast helpers, connection status, install prompt, SW registration, router boot. */

(() => {
  'use strict';

  const toast = document.getElementById('toast');
  const connectionStatus = document.getElementById('connection-status');
  const connectionStatusText = document.getElementById('connection-status-text');
  const installButton = document.getElementById('install-button');

  let toastTimer = null;

  // ---------- Shared formatting helpers ----------

  const currencyFormatter = new Intl.NumberFormat('ja-JP', {
    style: 'currency',
    currency: 'JPY',
    maximumFractionDigits: 0,
  });

  function formatCurrency(value) {
    const n = Number(value);
    return Number.isFinite(n) ? currencyFormatter.format(n) : '-';
  }

  function formatDateTime(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleString('ja-JP', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  /**
   * Show a toast. Optional `action` ({ label, onClick }) adds a button such as
   * "元に戻す" — used instead of confirm() dialogs so the register flow never blocks.
   */
  function showToast(message, isError = false, action = null) {
    clearTimeout(toastTimer);
    toast.textContent = message;
    toast.classList.toggle('toast--error', isError);
    toast.classList.toggle('toast--with-action', !!action);
    if (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast__action';
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        clearTimeout(toastTimer);
        toast.hidden = true;
        action.onClick();
      }, { once: true });
      toast.append(btn);
    }
    toast.hidden = false;
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, action ? 6000 : 2600);
  }

  // ---------- Inventory mode (managed / count_only) & live sold-count cache ----------

  const INVENTORY_MODE_KEY = 'sales-management-inventory-mode';
  let inventoryMode = 'managed';
  try {
    if (localStorage.getItem(INVENTORY_MODE_KEY) === 'count_only') inventoryMode = 'count_only';
  } catch { /* default managed */ }

  let latestSales = [];
  let soldById = new Map();
  let soldByCode = new Map();
  let soldByName = new Map();

  function todayDateStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function recomputeSoldCounts() {
    const current = window.EventDB?.currentSync?.();
    const scoped = current && window.EventDB?.salesOf
      ? window.EventDB.salesOf(current, latestSales)
      : latestSales.filter((s) => s.date === todayDateStr());

    const byId = new Map();
    const byCode = new Map();
    const byName = new Map();
    for (const sale of scoped) {
      for (const item of sale.items || []) {
        const qty = Number(item.quantity) || 0;
        if (qty <= 0) continue;
        if (item.productId != null && item.productId !== '') {
          const idKey = String(item.productId);
          byId.set(idKey, (byId.get(idKey) || 0) + qty);
        } else if (item.productCode) {
          const codeKey = String(item.productCode).trim();
          byCode.set(codeKey, (byCode.get(codeKey) || 0) + qty);
        } else if (item.productName) {
          const nameKey = String(item.productName).trim();
          byName.set(nameKey, (byName.get(nameKey) || 0) + qty);
        }
      }
    }
    soldById = byId;
    soldByCode = byCode;
    soldByName = byName;
    window.dispatchEvent(new CustomEvent('app-sales-counts-change'));
  }

  function getInventoryMode() {
    return inventoryMode;
  }

  function isStockManaged() {
    return inventoryMode !== 'count_only';
  }

  function setInventoryMode(mode) {
    inventoryMode = mode === 'count_only' ? 'count_only' : 'managed';
    try {
      localStorage.setItem(INVENTORY_MODE_KEY, inventoryMode);
    } catch { /* ignore */ }
    window.dispatchEvent(new CustomEvent('app-inventory-mode-change', { detail: { mode: inventoryMode } }));
    return inventoryMode;
  }

  function getSoldCount(product) {
    if (!product) return 0;
    const idKey = product.id != null && product.id !== '' ? String(product.id) : '';
    const codeKey = String(product.code || '').trim();
    const nameKey = String(product.name || '').trim();
    return (idKey ? (soldById.get(idKey) || 0) : 0)
      + (codeKey ? (soldByCode.get(codeKey) || 0) : 0)
      + (nameKey ? (soldByName.get(nameKey) || 0) : 0);
  }

  function getSoldScopeLabel() {
    return window.EventDB?.currentSync?.() ? 'イベント' : '本日';
  }

  // ---------- Help dialog (offline-available with keyword search) ----------

  const headerHelpButton = document.getElementById('header-help-button');
  const helpDialog = document.getElementById('help-dialog');
  const helpSearchInput = document.getElementById('help-search-input');
  const helpSections = document.getElementById('help-sections');
  const helpEmptyState = document.getElementById('help-empty-state');

  function filterHelp(query) {
    if (!helpSections) return;
    const q = String(query || '').trim().toLowerCase();
    const cards = [...helpSections.querySelectorAll('[data-help-item]')];
    let shown = 0;
    cards.forEach((card, index) => {
      const match = !q || (card.textContent || '').toLowerCase().includes(q);
      card.hidden = !match;
      if (match) {
        shown++;
        card.open = q ? true : index < 2;
      }
    });
    if (helpEmptyState) helpEmptyState.hidden = shown !== 0;
  }

  function openHelp() {
    if (!helpDialog) return;
    if (helpSearchInput) helpSearchInput.value = '';
    filterHelp('');
    if (typeof helpDialog.showModal === 'function') {
      if (!helpDialog.open) helpDialog.showModal();
    } else {
      helpDialog.setAttribute('open', '');
    }
  }

  function closeHelp() {
    if (!helpDialog) return;
    if (typeof helpDialog.close === 'function') {
      if (helpDialog.open) helpDialog.close();
    } else {
      helpDialog.removeAttribute('open');
    }
  }

  if (headerHelpButton) headerHelpButton.addEventListener('click', openHelp);
  if (helpSearchInput) helpSearchInput.addEventListener('input', () => filterHelp(helpSearchInput.value));
  if (helpDialog) {
    helpDialog.addEventListener('click', (event) => {
      if (event.target.closest('[data-help-close]')) { closeHelp(); return; }
      if (event.target === helpDialog) {
        const r = helpDialog.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) {
          closeHelp();
        }
      }
    });
  }

  window.App = {
    formatCurrency,
    formatDateTime,
    escapeHtml,
    showToast,
    isPhone: () => window.matchMedia('(max-width: 759px)').matches,
    getInventoryMode,
    isStockManaged,
    setInventoryMode,
    getSoldCount,
    getSoldScopeLabel,
    openHelp,
    closeHelp,
  };

  // ---------- Connection status ----------

  function updateConnectionStatus() {
    const online = navigator.onLine;
    connectionStatus.classList.toggle('status-pill--online', online);
    connectionStatus.classList.toggle('status-pill--offline', !online);
    connectionStatusText.textContent = online ? 'オンライン' : 'オフライン(端末内データで動作中)';
  }

  window.addEventListener('online', updateConnectionStatus);
  window.addEventListener('offline', updateConnectionStatus);

  // ---------- 未同期 ◯件 (always visible while any sale waits for the cloud) ----------
  // Sales are saved on this device first and sent in the background, so after an offline
  // stretch some may exist only here. Showing the count on every screen lets staff check,
  // before closing, that every device is back to zero.

  const syncStatus = document.getElementById('sync-status');
  const syncStatusText = document.getElementById('sync-status-text');

  let pendingSales = 0;

  function updateSyncStatus(sales) {
    latestSales = sales;
    const pending = sales.filter((s) => s.pending).length;
    pendingSales = pending;
    syncStatus.hidden = pending === 0;
    syncStatusText.textContent = `未同期 ${pending}件`;
    recomputeSoldCounts();
  }

  window.App.pendingSalesCount = () => pendingSales;

  syncStatus.addEventListener('click', () => {
    location.hash = 'history';
  });

  // ---------- PWA install prompt ----------

  let deferredInstallPrompt = null;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installButton.hidden = false;
  });

  installButton.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    installButton.hidden = true;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
  });

  window.addEventListener('appinstalled', () => {
    installButton.hidden = true;
    showToast('アプリをインストールしました。');
  });

  // ---------- Service worker ----------

  const updateBanner = document.getElementById('update-banner');
  const updateReloadButton = document.getElementById('update-reload-button');

  updateReloadButton.addEventListener('click', () => {
    location.reload();
  });

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;

    // install/activate already call skipWaiting()+clients.claim(), so a new SW
    // takes over quickly — but the page already open keeps running the JS it
    // already loaded until reloaded. 'controllerchange' fires exactly when a
    // new SW takes control; if this page already had a controller before that
    // (i.e. it's not the very first activation ever), that means a newer
    // version just replaced the one this page is still running, so prompt a
    // reload instead of leaving people on a stale, silently-outdated screen.
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      updateBanner.hidden = false;
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js')
        .then((registration) => {
          // Catch updates promptly when the user returns to an already-open tab/app,
          // rather than only whenever the browser happens to check on its own.
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              registration.update().catch(() => {});
            }
          });
        })
        .catch((err) => {
          console.error('Service worker registration failed:', err);
        });
    });
  }

  // ---------- Init ----------

  // ---------- Layout: expose header+tab height so the register can fill exactly one screen ----------

  const appHeader = document.querySelector('.app-header');
  const tabNav = document.querySelector('.tab-nav');

  // Phones (< 760px): the tab bar sits at the bottom of the screen (see style.css), so it
  // doesn't count toward the top chrome; its height is exposed separately as --bottom-nav-h.
  const phoneQuery = window.matchMedia('(max-width: 759px)');

  function updateChromeHeight() {
    const banner = updateBanner.hidden ? 0 : updateBanner.offsetHeight;
    const navAtBottom = getComputedStyle(tabNav).position === 'fixed';
    const h = appHeader.offsetHeight + (navAtBottom ? 0 : tabNav.offsetHeight) + banner;
    document.documentElement.style.setProperty('--chrome-h', `${h}px`);
    document.documentElement.style.setProperty('--bottom-nav-h', navAtBottom ? `${tabNav.offsetHeight}px` : '0px');
  }

  phoneQuery.addEventListener?.('change', updateChromeHeight);

  // 「…その他」 on phones: shows the toolbar's secondary actions (JSON import/export etc.).
  document.addEventListener('click', (event) => {
    const more = event.target.closest('.toolbar__more');
    if (!more) return;
    const toolbar = more.closest('.toolbar');
    const open = !toolbar.classList.contains('is-more-open');
    toolbar.classList.toggle('is-more-open', open);
    more.setAttribute('aria-expanded', String(open));
  });

  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(updateChromeHeight);
    [appHeader, tabNav, updateBanner].forEach((el) => ro.observe(el));
  }
  window.addEventListener('resize', updateChromeHeight);

  function init() {
    updateChromeHeight();
    updateConnectionStatus();
    registerServiceWorker();
    window.Router.render();
    window.SalesDB.subscribe(updateSyncStatus);
    const subscribeEvents = () => window.EventDB?.subscribe?.(recomputeSoldCounts);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', subscribeEvents, { once: true });
    else subscribeEvents();
  }

  init();
})();
