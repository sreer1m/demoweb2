/**
 * ContentSync — Client-side Sync Engine for Website Y
 * Fetches content from Website X and updates matched DOM elements.
 *
 * Features:
 *   - Version-based change detection (skips unchanged items)
 *   - Hash comparison for same-URL image changes
 *   - Cache busting for images via ?v= parameter
 *   - Retry with exponential backoff on failure
 *   - Local snapshot storage to diff changes
 *   - Detailed console logging
 *   - Configurable poll interval for live sync
 */
(function () {
  'use strict';

  // ============================================================
  // CONFIGURATION — edit these for your deployment
  // ============================================================
  const CONFIG = {
    // URL of Website X's content endpoint
    sourceUrl: './demo-content.json', // change to https://your-website-x.vercel.app/content.json in production
    // How often to poll for changes (ms). 0 = only on page load.
    pollInterval: 0,
    // Max retries on fetch failure
    maxRetries: 3,
    // Base delay between retries (doubles each attempt)
    retryBaseDelay: 1000,
    // LocalStorage key for snapshot
    snapshotKey: 'contentSync_snapshot',
    // Enable verbose logging
    verbose: true,
  };

  // ============================================================
  // LOGGING
  // ============================================================
  const log = {
    info: (...args) => CONFIG.verbose && console.log('%c[Sync]', 'color:#6366f1;font-weight:bold', ...args),
    warn: (...args) => console.warn('%c[Sync]', 'color:#f59e0b;font-weight:bold', ...args),
    error: (...args) => console.error('%c[Sync]', 'color:#ef4444;font-weight:bold', ...args),
    change: (...args) => console.log('%c[Sync ✓]', 'color:#10b981;font-weight:bold', ...args),
    skip: (...args) => CONFIG.verbose && console.log('%c[Sync ·]', 'color:#94a3b8;font-weight:bold', ...args),
  };

  // ============================================================
  // SNAPSHOT (previous state stored in localStorage)
  // ============================================================
  function getSnapshot() {
    try {
      const raw = localStorage.getItem(CONFIG.snapshotKey);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  function saveSnapshot(content) {
    try {
      localStorage.setItem(CONFIG.snapshotKey, JSON.stringify(content));
    } catch (e) {
      log.warn('Could not save snapshot:', e.message);
    }
  }

  // ============================================================
  // FETCH WITH RETRY
  // ============================================================
  async function fetchWithRetry(url, retries = CONFIG.maxRetries) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const res = await fetch(url + (url.includes('?') ? '&' : '?') + '_t=' + Date.now());
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        log.warn(`Fetch attempt ${attempt}/${retries} failed:`, err.message);
        if (attempt === retries) throw err;
        const delay = CONFIG.retryBaseDelay * Math.pow(2, attempt - 1);
        await new Promise(r => setTimeout(r, delay));
      }
    }
  }

  // ============================================================
  // DOM UPDATE ENGINE
  // ============================================================
  function updateElement(id, item, previousItem) {
    const elements = document.querySelectorAll(`[data-sync-id="${id}"]`);

    if (elements.length === 0) {
      log.warn(`No element found for data-sync-id="${id}" — skipping`);
      return { status: 'missing', id };
    }

    // Version check — skip if unchanged
    if (previousItem && item.version === previousItem.version && item.hash === previousItem.hash) {
      log.skip(`${id} unchanged (v${item.version})`);
      return { status: 'unchanged', id };
    }

    elements.forEach(el => {
      if (item.type === 'image') {
        // Image handling with cache busting
        const newSrc = item.url + '?v=' + item.version;
        if (el.tagName === 'IMG') {
          el.src = newSrc;
          if (item.alt) el.alt = item.alt;
        } else {
          // Background image
          el.style.backgroundImage = `url('${newSrc}')`;
        }
        log.change(`${id} image → ${item.url} (v${item.version})`);
      } else {
        // Text content
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          el.value = item.text;
        } else {
          el.textContent = item.text;
        }
        log.change(`${id} text → "${item.text.substring(0, 50)}${item.text.length > 50 ? '...' : ''}" (v${item.version})`);
      }

      // Visual feedback — brief highlight
      el.style.transition = 'outline 0.3s';
      el.style.outline = '2px solid #10b981';
      setTimeout(() => { el.style.outline = 'none'; }, 1500);
    });

    return { status: 'updated', id, version: item.version };
  }

  // ============================================================
  // MAIN SYNC
  // ============================================================
  async function sync() {
    log.info('Starting sync from', CONFIG.sourceUrl);
    const statusEl = document.getElementById('sync-status');

    try {
      const data = await fetchWithRetry(CONFIG.sourceUrl);
      const content = data.content;
      const snapshot = getSnapshot();
      const results = [];

      for (const [key, item] of Object.entries(content)) {
        const prev = snapshot ? snapshot[key] : null;
        const result = updateElement(item.id, item, prev);
        results.push(result);
      }

      // Save new snapshot
      saveSnapshot(content);

      // Summary
      const updated = results.filter(r => r.status === 'updated').length;
      const unchanged = results.filter(r => r.status === 'unchanged').length;
      const missing = results.filter(r => r.status === 'missing').length;

      const summary = `Sync complete: ${updated} updated, ${unchanged} unchanged, ${missing} missing`;
      log.info(summary);

      if (statusEl) {
        statusEl.textContent = `Last sync: ${new Date().toLocaleTimeString()} — ${updated} updated`;
        statusEl.style.color = updated > 0 ? '#10b981' : '#64748b';
      }

      // Dispatch custom event for external listeners
      window.dispatchEvent(new CustomEvent('content-synced', {
        detail: { results, timestamp: Date.now(), source: CONFIG.sourceUrl }
      }));

      return results;

    } catch (err) {
      log.error('Sync failed after retries:', err.message);
      if (statusEl) {
        statusEl.textContent = `Sync failed: ${err.message}`;
        statusEl.style.color = '#ef4444';
      }
      return null;
    }
  }

  // ============================================================
  // INIT
  // ============================================================
  function init() {
    log.info('ContentSync initialized');

    // Sync on load
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => sync());
    } else {
      sync();
    }

    // Optional polling
    if (CONFIG.pollInterval > 0) {
      setInterval(sync, CONFIG.pollInterval);
      log.info(`Polling every ${CONFIG.pollInterval / 1000}s`);
    }

    // Expose manual sync
    window.ContentSync = {
      sync,
      getSnapshot,
      clearSnapshot: () => localStorage.removeItem(CONFIG.snapshotKey),
      config: CONFIG,
    };
  }

  init();
})();
