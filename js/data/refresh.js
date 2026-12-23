// A repaint, a failed request and a cached reload must never advance the
// comparison. Only the next verified response can replace this baseline.
let previousStock = null;

function stockBaseline(records, date) {
  const amounts = new Map();
  for (const item of records) {
    if (!item || item.synthetic || item.missing) continue;
    const key = commodityKey(item);
    const amount = firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']);
    amounts.set(key, amounts.has(key) ? null : amount);
  }
  return { amounts, date };
}

function acceptTelemetry(data, fetchedAt, stale = false) {
  const base = data.find(entry => normalize(entry?.name) === BASE_NAME || normalize(entry?.nickname) === BASE_NAME);
  if (!base || !Array.isArray(base.shop_items) || !Number.isFinite(Date.parse(fetchedAt))) throw new Error('INVALID RHW SHOP DATA.');
  const baseline = !stale && hasVerifiedTelemetry() && lastLoaded.getTime() < Date.parse(fetchedAt)
    ? stockBaseline(items, lastLoaded) : null;
  rhwBase = base;
  allBases = data;
  remoteBases = new Map(REMOTE_FACILITIES.map(facility => [facility.key, findRemoteFacility(data, facility)]));
  items = base.shop_items.map(item => ({ ...item }));
  rebuildItemCaches();
  lastLoaded = new Date(fetchedAt);
  dataIsStale = stale;
  previousStock = baseline;
}

async function loadData() {
  if (isLoading) return;
  isLoading = true;

  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }

  document.body.classList.add('syncing');
  if (!hasVerifiedTelemetry() && window.RHWTelemetryCache) {
    const cached = await window.RHWTelemetryCache.read().catch(() => null);
    if (cached) {
      try { acceptTelemetry(cached.bases, cached.fetchedAt, true); renderAll(); }
      catch { /* A damaged cache cannot prevent a fresh network request. */ }
    }
  }
  if (!hasVerifiedTelemetry()) {
    lastSyncError = '';
    renderAll();
  }
  setTelemetryState('POLLING', 'warn');
  setFooterConnection('SYNCING', 'warn');
  if (FEATURES.materialsScan || FEATURES.marketScan) setSupplierLinkState('polling', 'SAT-LINK SCANNING');


  if (els.liveStatus) {
    els.liveStatus.style.color = 'var(--warn)';
    scrambleText(els.liveStatus, 'SYNCING TELEMETRY...', 400);
  }
  if (els.uplinkPanel) {
    els.uplinkPanel.classList.remove('offline', 'online');
  }

  updateSyncCountdown();

  if (els.errorBox) {
    els.errorBox.style.display = 'none';
    els.errorBox.textContent = '';
  }
  if (els.refreshBtn) els.refreshBtn.disabled = true;
  if (els.headerRefreshBtn) els.headerRefreshBtn.disabled = true;

  try {
    const data = await fetchJsonWithTimeout(API_URL, { method: 'POST', headers: { 'Accept': 'application/json' } });
    if (!Array.isArray(data)) throw new Error('INVALID TELEMETRY RESPONSE.');

    acceptTelemetry(data, new Date().toISOString());
    window.RHWTelemetryCache?.write({ bases: data, fetchedAt: lastLoaded.toISOString() }).catch(() => {});
    lastSyncError = '';

    setTelemetryState('LIVE', 'good');
    setFooterConnection('SECURE', 'good');

    if (els.liveStatus) {
      els.liveStatus.style.color = 'var(--good)';
      scrambleText(els.liveStatus, 'CONNECTION SECURE', 600);
    }
    if (els.uplinkPanel) {
      els.uplinkPanel.classList.remove('offline');
      els.uplinkPanel.classList.add('online');
    }

    renderAll();

  } catch (error) {
    console.error(error);
    dataIsStale = Boolean(lastLoaded);
    lastSyncError = String(error?.message || 'UNKNOWN TELEMETRY ERROR');
    setTelemetryState(dataIsStale ? 'STALE' : 'ERROR', dataIsStale ? 'warn' : 'danger');
    setFooterConnection(dataIsStale ? 'CACHE' : 'FAILED', dataIsStale ? 'warn' : 'danger');
    renderAll();
    if (!dataIsStale && (FEATURES.materialsScan || FEATURES.marketScan)) {
      setSupplierLinkState('offline', 'UPLINK FAILED // NO VERIFIED CACHE');
    }


    if (els.liveStatus) {
      els.liveStatus.style.color = dataIsStale ? 'var(--warn)' : 'var(--danger)';
      scrambleText(els.liveStatus, dataIsStale ? 'STALE DATA // CACHE ACTIVE' : 'UPLINK FAILED', 400);
    }
    if (els.uplinkPanel) {
      els.uplinkPanel.classList.remove('online');
      els.uplinkPanel.classList.add('offline');
    }

    if (els.errorBox) {
      const staleText = lastLoaded ? ` // LAST VALID SYNC ${lastLoaded.toLocaleTimeString('de-DE')}` : '';
      els.errorBox.textContent = `TELEMETRY ERROR: ${lastSyncError}${staleText}`;
      els.errorBox.style.display = 'block';
    }
  } finally {
    isLoading = false;
    document.body.classList.remove('syncing');
    if (els.refreshBtn) els.refreshBtn.disabled = !navigator.onLine;
    if (els.headerRefreshBtn) els.headerRefreshBtn.disabled = !navigator.onLine;

    if (lastLoaded && els.syncTimeVal) {
      const timeString = lastLoaded.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      scrambleText(els.syncTimeVal, timeString);
    }

    nextSyncAt = Date.now() + AUTO_REFRESH_MS;
    updateSyncCountdown();
    scheduleTelemetryRefresh();
    updateTelemetryNotice();
    window.dispatchEvent(new Event('rhw:telemetry'));
  }
}

function scheduleTelemetryRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = null;
  if (document.hidden || navigator.onLine === false || isLoading) return;
  refreshTimer = setTimeout(loadData, Math.max(0, nextSyncAt - Date.now()));
}

document.addEventListener('visibilitychange', scheduleTelemetryRefresh);
window.addEventListener('offline', scheduleTelemetryRefresh);
window.addEventListener('online', scheduleTelemetryRefresh);

els.search?.addEventListener('input', debounce(() => { saveViewPreferences(); renderManifest(); }, 250));
els.roleFilter?.addEventListener('change', () => { saveViewPreferences(); updateRoleSegments(); renderManifest(); });
els.roleSegmentButtons.forEach(button => button.addEventListener('click', () => {
  if (!els.roleFilter) return;
  els.roleFilter.value = button.dataset.role || 'all';
  saveViewPreferences();
  updateRoleSegments();
  renderManifest();
}));
async function refreshAll() {
  await loadData();
}

els.refreshBtn?.addEventListener('click', refreshAll);
els.headerRefreshBtn?.addEventListener('click', refreshAll);
document.getElementById('telemetryRetry')?.addEventListener('click', refreshAll);
els.marketSortButtons?.forEach(button => button.addEventListener('click', () => {
  if (!setMarketSort(button.dataset.marketGroup, button.dataset.marketSort)) return;
  saveViewPreferences();
}));
els.tableHeaders.forEach(th => {
  th.addEventListener('click', handleSort);
  th.addEventListener('keydown', handleSortKeydown);
});
