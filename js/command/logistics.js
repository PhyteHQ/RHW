function sellableStock(item) {
  if (!item) return 0;
  return Math.max(0, quantity(item) - Math.max(0, minStock(item)));
}

function purchaseSourceTarget(name) {
  const key = keyFromName(name);
  // Mining inputs stay out of the purchasing workflow. Only offer channels
  // already available in Logistics receive a shortcut.
  const ships = typeof MARKET_SCAN !== 'undefined' ? MARKET_SCAN : [];
  const materials = typeof MATERIALS_SCAN !== 'undefined' ? MATERIALS_SCAN : [];
  const match = [...ships, ...materials].find(target => keyFromName(target) === key && !/\bore\b/i.test(target));
  return match ? { name: match, key, view: ships.includes(match) ? 'market' : 'materials' } : null;
}

function purchaseSourceButton(name, gap, purpose = '', label = 'Find sellers') {
  const target = purchaseSourceTarget(name);
  const quantity = Math.ceil(gap);
  if (!target || !Number.isSafeInteger(quantity) || quantity <= 0) return '';
  const accessibleLabel = label === 'Find sellers' ? `Find sellers for ${number(quantity)} ${target.name}` : label;
  return `<button type="button" class="rhw-source-button" data-purchase-source="${escapeHTML(target.name)}" data-purchase-quantity="${quantity}" data-purchase-purpose="${escapeHTML(purpose)}" aria-label="${escapeHTML(accessibleLabel)}">${escapeHTML(label)}</button>`;
}

function marketBaseSystem(base) {
  const value = base?.system_name ?? base?.system ?? base?.systemName;
  return String(value || 'UNKNOWN SYSTEM').trim() || 'UNKNOWN SYSTEM';
}

function marketBaseIsLocal(base) {
  return normalize(base?.name) === BASE_NAME || normalize(base?.nickname) === BASE_NAME;
}

function validMarketPrice(item) {
  const price = priceBuy(item);
  return Number.isFinite(price) && price > 0 ? price : null;
}

function marketFeedstock(base, name) {
  const item = Array.isArray(base?.shop_items)
    ? base.shop_items.find(entry => commodityKey(entry) === keyFromName(name)) : null;
  const raw = item?.quantity ?? item?.amount ?? item?.stock;
  const reported = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '');
  // Input stocks include reserves. Missing/invalid telemetry is not a zero,
  // and the presence of input stock does not establish future production.
  return { name, quantity: reported ? finiteNumber(raw, null, 0) : null };
}

function updateMarketSortButtons() {
  els.marketSortButtons?.forEach(button => {
    const active = button.dataset.marketSort === (button.dataset.marketGroup === 'materials' ? materialsSort : marketSort);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function setMarketSort(group, nextSort) {
  const current = group === 'materials' ? materialsSort : marketSort;
  if (!['price', 'stock'].includes(nextSort) || nextSort === current) return false;
  if (group === 'materials') {
    materialsSort = nextSort;
    renderMaterialsScan();
  } else {
    marketSort = nextSort;
    renderMarketScan();
  }
  return true;
}

function renderMarketScan() {
  return renderCommodityScan({ grid: els.marketScanGrid, meta: els.marketScanMeta,
    targets: MARKET_SCAN, sort: marketSort, enabled: FEATURES.marketScan });
}

function renderMaterialsScan() {
  return renderCommodityScan({ grid: els.materialsScanGrid, meta: els.materialsScanMeta,
    targets: MATERIALS_SCAN, sort: materialsSort, enabled: FEATURES.materialsScan,
    feedstocks: MATERIAL_FEEDSTOCKS });
}

// Presentation metadata only. Offer selection and input-stock calculations are
// shared by all materials, including ores with more than one supplier.
function marketMaterialIdentity(name) {
  return {
    'gold': { family: 'gold', kind: 'metal', symbol: 'Au', label: 'REFINED METAL' },
    'gold ore': { family: 'gold', kind: 'ore', symbol: 'Au', label: 'REFINING INPUT' },
    'niobium': { family: 'niobium', kind: 'metal', symbol: 'Nb', label: 'REFINED METAL' },
    'niobium ore': { family: 'niobium', kind: 'ore', symbol: 'Nb', label: 'REFINING INPUT' },
    'silver': { family: 'silver', kind: 'metal', symbol: 'Ag', label: 'REFINED METAL' },
    'silver ore': { family: 'silver', kind: 'ore', symbol: 'Ag', label: 'REFINING INPUT' },
    'prototype components': { family: 'components', kind: 'components', symbol: 'PC', label: 'DELIVERED COMPONENTS' }
  }[keyFromName(name)] || null;
}

// Both Logistics views share offer selection, reserve handling and price rules.
function renderCommodityScan({ grid, meta, targets, sort, enabled, feedstocks = {} }) {
  if (!grid || !enabled) return { totalOffers: 0, uniqueBases: 0, pending: false };

  const focusedToggle = document.activeElement?.matches('.market-mobile-toggle') && grid.contains(document.activeElement)
    ? document.activeElement.closest('.market-card')?.dataset.marketCommodity : null;

  updateMarketSortButtons();

  if (!targets.length) {
    if (meta) meta.textContent = 'NO CHANNELS CONFIGURED';
    grid.innerHTML = '<div class="supplier-empty">MARKET SCAN STANDBY<small>NO SCAN TARGETS CONFIGURED</small></div>';
    return { totalOffers: 0, uniqueBases: 0, pending: false };
  }

  if (!Array.isArray(allBases) || !allBases.length) {
    const failed = Boolean(lastSyncError);
    if (meta) meta.textContent = failed ? 'TELEMETRY UNAVAILABLE' : 'AWAITING FIRST TELEMETRY BURST';
    grid.innerHTML = `<div class="supplier-empty">${failed ? 'MARKET DATA UNAVAILABLE' : 'MARKET SCAN PENDING'}<small>${failed ? 'SYNC FAILED // RETRY WITH REFRESH' : 'AWAITING FIRST TELEMETRY BURST'}</small></div>`;
    return { totalOffers: 0, uniqueBases: 0, pending: true };
  }

  const sellerKeys = new Set();
  const station = allBases.find(marketBaseIsLocal);
  let totalOffers = 0;
  const cards = targets.map(targetName => {
    const key = keyFromName(targetName);
    let localOffer = null;
    const priced = [];
    const unlisted = [];

    for (const base of allBases) {
      if (!base || !Array.isArray(base.shop_items)) continue;
      const item = base.shop_items.find(entry => commodityKey(entry) === key);
      if (!item) continue;

      const total = quantity(item);
      const reserve = Math.max(0, minStock(item) || 0);
      const sellable = Math.max(0, total - reserve);
      if (sellable <= 0) continue;

      const name = String(base.name || base.nickname || 'UNKNOWN BASE').trim() || 'UNKNOWN BASE';
      const baseKey = normalize(name);
      const offer = {
        baseKey,
        name,
        local: marketBaseIsLocal(base),
        system: marketBaseSystem(base),
        q: sellable,
        total,
        reserve,
        price: validMarketPrice(item),
        feedstock: feedstocks[key] ? marketFeedstock(base, feedstocks[key]) : null
      };

      // Keep local stock for reference, outside the external purchase ranking.
      if (offer.local) { localOffer = offer; continue; }
      if (offer.price === null) unlisted.push(offer);
      else {
        priced.push(offer);
        sellerKeys.add(baseKey);
        totalOffers += 1;
      }
    }

    const bestPrice = priced.length ? Math.min(...priced.map(offer => offer.price)) : null;
    if (sort === 'stock') {
      priced.sort((a, b) => (b.q - a.q) || (a.price - b.price) || a.name.localeCompare(b.name));
    } else {
      priced.sort((a, b) => (a.price - b.price) || (b.q - a.q) || a.name.localeCompare(b.name));
    }
    unlisted.sort((a, b) => (b.q - a.q) || a.name.localeCompare(b.name));

    let visiblePriced = priced.slice(0, 6);
    const bestOffer = sort === 'stock' && bestPrice !== null
      ? priced.find(offer => offer.price === bestPrice)
      : null;
    if (bestOffer && !visiblePriced.includes(bestOffer)) {
      visiblePriced = visiblePriced.length < 6
        ? [...visiblePriced, bestOffer]
        : [...visiblePriced.slice(0, 5), bestOffer];
    }
    const remainingSlots = Math.max(0, 6 - visiblePriced.length);
    const visibleUnlisted = unlisted.slice(0, remainingSlots);
    let allVisible = [...visiblePriced, ...visibleUnlisted];


    if (localOffer && !allVisible.includes(localOffer)) {
      if (allVisible.length < 6) allVisible.push(localOffer);
      else {
        let replaceIndex = allVisible.length - 1;
        if (bestOffer && allVisible[replaceIndex] === bestOffer) {
          replaceIndex = allVisible.findLastIndex(offer => offer !== bestOffer);
        }
        if (replaceIndex >= 0) allVisible[replaceIndex] = localOffer;
      }
    }

    const compareOffers = sort === 'stock'
      ? ((a, b) => (b.q - a.q) || ((a.price ?? Infinity) - (b.price ?? Infinity)) || a.name.localeCompare(b.name))
      : ((a, b) => ((a.price ?? Infinity) - (b.price ?? Infinity)) || (b.q - a.q) || a.name.localeCompare(b.name));
    allVisible.sort((a, b) => Number(a.local) - Number(b.local) || compareOffers(a, b));
    const maxQ = Math.max(0, ...allVisible.filter(offer => !offer.local).map(offer => offer.q));

    return { targetName, priced, unlisted, bestPrice, allVisible, maxQ };
  });

  if (meta) {
    const cachePrefix = dataIsStale ? 'CACHE ONLY · ' : '';
    meta.textContent = `${cachePrefix}${sellerKeys.size} BASE${sellerKeys.size === 1 ? '' : 'S'} · ${totalOffers} PRICED OFFER${totalOffers === 1 ? '' : 'S'}`;
  }

  grid.innerHTML = cards.map(card => {
    const title = CANONICAL_NAMES[keyFromName(card.targetName)] || displayRecipeName(card.targetName);
    const identity = marketMaterialIdentity(card.targetName);
    const state = dataIsStale ? 'stale' : (card.priced.length ? 'ok' : (card.unlisted.length ? 'low' : 'empty'));
    const rows = card.allVisible.map(offer => {
      const isUnlisted = offer.price === null;
      const isBest = !offer.local && !isUnlisted && card.bestPrice !== null && offer.price === card.bestPrice;
      const fillPct = !offer.local && card.maxQ > 0 ? Math.max(3, Math.min(100, (offer.q / card.maxQ) * 100)) : 0;
      const rowClass = dataIsStale ? 'stale' : (isUnlisted ? 'unlisted' : 'info');
      const localLabel = offer.local ? 'RHW LOCAL / OWN FACILITY · ' : '';
      const note = `${localLabel}${offer.system.toUpperCase()}${isBest ? ' · BEST PRICE' : ''}${isUnlisted ? ' · STOCK DETECTED / NOT LISTED' : ''}`;
      const priceText = isUnlisted ? 'NOT LISTED' : formatCurrency(offer.price);
      const input = offer.feedstock;
      const inputStock = input ? `
          <div class="market-feedstock${input.quantity === null ? ' unknown' : ''}${dataIsStale ? ' stale' : ''}" data-market-feedstock="${escapeHTML(keyFromName(input.name))}" data-tooltip="Total reported input stock at this base, including reserves. Production also depends on other inputs and facilities.">
            <span>${dataIsStale ? 'Cached · ' : ''}${escapeHTML(input.name)} at base</span>
            <strong>${input.quantity === null ? 'NOT REPORTED' : number(input.quantity)}</strong>
          </div>` : '';
      return `
        <div class="supplier-commodity-row ${rowClass}${offer.local ? ' rhw-local-offer' : ''}${isBest ? ' best-quote' : ''}">
          <div class="supplier-commodity-name">
            <strong>${escapeHTML(offer.name)}</strong>
            <small class="${rowClass}">${escapeHTML(note)}</small>
          </div>
          <div class="supplier-commodity-metric stock">
            <small>${offer.local ? 'Above reserve' : 'For Sale'}</small>
            <strong class="scramble-market" data-val="${number(offer.q)}"></strong>
          </div>
          <div class="supplier-commodity-metric price">
            <small>${offer.local ? 'RHW sells' : 'Unit Price'}</small>
            <strong class="scramble-market${isUnlisted ? ' unlisted' : ''}" data-val="${escapeHTML(priceText)}"></strong>
          </div>
          ${inputStock}
          <div class="supplier-progress-wrap" data-tooltip="${number(offer.q)} FOR SALE // ${number(offer.total)} TOTAL · ${number(offer.reserve)} BASE RESERVE">
            <div class="supplier-progress-fill ${dataIsStale ? 'stale' : (isUnlisted ? 'low' : 'info')}" style="width:${fillPct}%;"></div>
          </div>
        </div>`;
    }).join('');

    const empty = '<div class="supplier-commodity-row market-empty-row"><div class="supplier-commodity-name"><strong>NO SELLERS FOUND</strong><small>NO BASE ABOVE ITS MINIMUM RESERVE</small></div></div>';
    const pricedCount = card.priced.length;
    const unlistedCount = card.unlisted.length;
    const winner = card.bestPrice === null ? null : card.priced.find(offer => offer.price === card.bestPrice);
    const bestPrice = card.bestPrice === null ? '—' : formatCurrency(card.bestPrice);
    const local = station?.shop_items?.find(item => commodityKey(item) === keyFromName(card.targetName));
    const here = firstFiniteApiStockValue(local, ['quantity','amount','stock']);
    const payout = firstFiniteApiStockValue(local, ['price_to_sell_to_base','sell_price','price_sell']);
    const localNote = `RHW stock · ${here === null ? 'Unknown' : number(here)}${payout > 0 ? ` · Pays ${formatCurrency(payout)} / unit` : ''}`;
    const route = typeof supplyRouteButton === 'function' ? supplyRouteButton(title) : '';
    const linkClass = dataIsStale ? 'stale' : (pricedCount ? 'online' : (unlistedCount ? 'degraded' : 'idle'));
    const linkText = dataIsStale ? 'STALE DATA' : (pricedCount ? 'SCAN LIVE' : (unlistedCount ? 'UNLISTED STOCK' : 'NO SUPPLY'));

    return `
      <div class="supplier-card market-card ${state}${identity ? ' market-material-card' : ''}"${identity ? ` data-market-family="${identity.family}" data-market-kind="${identity.kind}"` : ''} data-market-commodity="${escapeHTML(keyFromName(card.targetName))}">
        <div class="supplier-scanline"></div>
        <div class="remote-facility-head">
          ${identity ? `<span class="market-material-symbol" aria-hidden="true">${identity.symbol}</span>` : ''}
          <div class="market-card-heading">
            <div class="remote-card-meta">
              <span class="remote-badge">${identity ? identity.label : 'MARKET SCAN'}</span>
              <span class="remote-badge">${pricedCount} OFFER${pricedCount === 1 ? '' : 'S'}</span>
            </div>
            <div class="supplier-title">${escapeHTML(title)}</div>
            <div class="market-best-price rhw-key-metric">
              <small class="rhw-key-metric-label">Best external price</small>
              <strong class="rhw-key-metric-value">${escapeHTML(bestPrice)}</strong>
              <span class="market-seller">${winner ? `${escapeHTML(winner.name)} · ${number(winner.q)} available` : unlistedCount ? 'No listed external price' : 'No external seller'}</span>
            </div>
            <div class="remote-facility-subline">${escapeHTML(localNote)}</div>
          </div>
          <div class="market-route"><span class="remote-link-pill ${linkClass}">${linkText}</span>${route}</div>
        </div>
        <div class="supplier-commodity-list">${rows || empty}</div>
      </div>`;
  }).join('');

  window.RHWRuntime?.rendered(grid.id);
  if (focusedToggle) {
    const card = [...grid.querySelectorAll('.market-card')].find(entry => entry.dataset.marketCommodity === focusedToggle);
    const toggle = card?.querySelector('.market-mobile-toggle');
    // A refresh can remove the disclosure when fewer offers remain. Preserve
    // the reader's position on that channel without focusing a hidden control.
    if (toggle && toggle.getClientRects().length) toggle.focus({ preventScroll: true });
    else if (card && card.getClientRects().length) {
      card.tabIndex = -1;
      card.focus({ preventScroll: true });
    }
  }
  grid.querySelectorAll('.scramble-market').forEach(el => scrambleText(el, el.dataset.val));
  return { totalOffers, uniqueBases: sellerKeys.size, pending: false };
}

function renderSupplier() {
  if (!els.externalLogisticsPanel || (!FEATURES.materialsScan && !FEATURES.marketScan)) return;

  const shipStats = renderMarketScan();
  const materialStats = renderMaterialsScan();

  if (dataIsStale && lastLoaded) {
    const staleTime = lastLoaded.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setSupplierLinkState('stale', `CACHE ONLY · LAST SYNC ${staleTime}`);
    return;
  }

  const summary = [];
  if (FEATURES.marketScan) summary.push(`${shipStats.totalOffers} SHIP OFFERS`);
  if (FEATURES.materialsScan) summary.push(`${materialStats.totalOffers} MATERIAL OFFERS`);
  if (shipStats.pending || materialStats.pending) {
    setSupplierLinkState(lastSyncError ? 'offline' : 'polling', lastSyncError ? 'MARKET DATA UNAVAILABLE' : 'MARKET SCANS PENDING');
  } else if (shipStats.totalOffers + materialStats.totalOffers > 0) {
    setSupplierLinkState('online', summary.join(' · '));
  } else {
    setSupplierLinkState('degraded', 'SCANS COMPLETE · NO PRICED OFFERS');
  }
}
