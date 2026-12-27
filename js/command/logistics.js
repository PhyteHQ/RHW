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
  const keys = ['price_to_buy_from_base','buy_price','price_buy'];
  const price = keys.some(key => Object.hasOwn(item, key)) ? firstValidPrice(item, keys) : priceBuy(item);
  return Number.isFinite(price) && price > 0 ? price : null;
}

function marketFeedstock(base, name) {
  const item = Array.isArray(base?.shop_items)
    ? base.shop_items.find(entry => entry && commodityKey(entry) === keyFromName(name)) : null;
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
    'wildcat gold': { family: 'gold', kind: 'metal', symbol: 'Au', label: 'WILDCAT' },
    'gold ore': { family: 'gold', kind: 'ore', symbol: 'Au', label: 'REFINING INPUT' },
    'niobium': { family: 'niobium', kind: 'metal', symbol: 'Nb', label: 'REFINED METAL' },
    'niobium ore': { family: 'niobium', kind: 'ore', symbol: 'Nb', label: 'REFINING INPUT' },
    'silver': { family: 'silver', kind: 'metal', symbol: 'Ag', label: 'REFINED METAL' },
    'silver ore': { family: 'silver', kind: 'ore', symbol: 'Ag', label: 'REFINING INPUT' },
    'prototype components': { family: 'components', kind: 'components', symbol: 'PC', label: 'DELIVERED COMPONENTS' }
  }[keyFromName(name)] || null;
}

// Compare reported sale quotes. The Trade Desk checks a specific ship and ID.
function marketDataStale() {
  return dataIsStale || (typeof rhwBase !== 'undefined' && telemetrySnapshot().stale);
}

function collectMarketOffers(targetName, sort, feedstocks, externalOnly) {
  const key = keyFromName(targetName);
  const offers = [], unverified = [];
  let local = null;
  for (const base of allBases) {
    if (!Array.isArray(base?.shop_items)) continue;
    const own = marketBaseIsLocal(base);
    if (own && externalOnly) continue;
    const item = base.shop_items.find(entry => entry && commodityKey(entry) === key);
    if (!item || item.missing || item.synthetic || item.base_sells === false) continue;
    const total = firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']);
    const reserve = apiStockBoundary(item).min;
    if (total === null || total <= 0 || (reserve !== null && total <= reserve)) continue;
    const name = String(base.name || base.nickname || '').trim() || 'UNKNOWN BASE';
    const price = validMarketPrice(item);
    const reason = base.is_fallback_info ? 'Fallback data' : reserve === null ? 'Reserve unknown'
      : price === null ? 'NOT LISTED' : '';
    if (reason) {
      unverified.push({ name, reason });
      continue;
    }
    const system = marketBaseSystem(base);
    const access = Number(base.defense_mode);
    const checks = [];
    if (!own && system === 'UNKNOWN SYSTEM') checks.push('Location unknown');
    if (!own && (access === 2 || access === 3)) checks.push('Approval required');
    else if (!own && access !== 1) checks.push('Access unverified');
    const offer = { name, baseKey: normalize(base.nickname || name), local: own, system, checks, price,
      q: total - reserve, total, reserve,
      feedstock: feedstocks[key] ? marketFeedstock(base, feedstocks[key]) : null };
    if (own) local = offer;
    offers.push(offer);
  }

  const byPrice = (a, b) => a.price - b.price || b.q - a.q || a.name.localeCompare(b.name);
  offers.sort(byPrice);
  const best = offers[0];
  const external = offers.find(offer => !offer.local);
  if (sort === 'stock') offers.sort((a, b) => b.q - a.q || byPrice(a, b));
  unverified.sort((a, b) => a.name.localeCompare(b.name));
  return { targetName, offers, best, external, local, unverified };
}

function marketComparison({ local, external }) {
  if (!local || !external) return '';
  const gap = local.price - external.price;
  const percent = (100 * Math.abs(gap) / external.price).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  const title = gap < 0 ? 'RHW leads' : gap > 0 ? 'RHW premium' : 'RHW tied';
  const detail = gap === 0 ? 'Matches best external price'
    : formatCurrency(Math.abs(gap)) + ' (' + percent + '%) ' + (gap < 0 ? 'below' : 'above') + ' best external';
  return '<div class="market-comparison" data-gap="' + Math.sign(gap) + '"><strong>' + title + '</strong> ' + escapeHTML(detail) + '</div>';
}

function marketOfferRow(offer, best, maxQ, stale) {
  const isBest = offer.price === best.price;
  const fillPct = Math.max(3, Math.min(100, (offer.q / maxQ) * 100));
  const rowClass = stale ? 'stale' : 'info';
  const labels = [offer.local ? 'RHW LOCAL' : '', offer.system === 'UNKNOWN SYSTEM' ? '' : offer.system,
    ...offer.checks, isBest ? 'BEST PRICE' : ''].filter(Boolean).join(' · ');
  const input = offer.feedstock;
  const inputStock = input ? `
      <div class="market-feedstock${input.quantity === null ? ' unknown' : ''}${stale ? ' stale' : ''}" data-market-feedstock="${escapeHTML(keyFromName(input.name))}" data-tooltip="Total input stock including reserves. Other inputs and facilities are also required.">
        <span>${stale ? 'Cached · ' : ''}${escapeHTML(input.name)} at base</span>
        <strong>${input.quantity === null ? 'NOT REPORTED' : number(input.quantity)}</strong>
      </div>` : '';
  return `
    <div class="supplier-commodity-row ${rowClass}${offer.local ? ' rhw-local-offer' : ''}${isBest ? ' best-quote' : ''}">
      <div class="supplier-commodity-name">
        <strong>${escapeHTML(offer.name)}</strong>
        <small class="${rowClass}">${escapeHTML(labels)}</small>
      </div>
      <div class="supplier-commodity-metric stock">
        <small>${offer.local ? 'Above reserve' : 'For sale'}</small>
        <strong data-val="${number(offer.q)}">${number(offer.q)}</strong>
      </div>
      <div class="supplier-commodity-metric price">
        <small>${offer.local ? 'RHW sells' : 'Unit price'}</small>
        <strong data-val="${escapeHTML(formatCurrency(offer.price))}">${escapeHTML(formatCurrency(offer.price))}</strong>
      </div>
      ${inputStock}
      <div class="supplier-progress-wrap" data-tooltip="${number(offer.q)} FOR SALE // ${number(offer.total)} TOTAL · ${number(offer.reserve)} BASE RESERVE">
        <div class="supplier-progress-fill ${rowClass}" style="width:${fillPct}%;"></div>
      </div>
    </div>`;
}

function renderCommodityScan({ grid, meta, targets, sort, enabled, feedstocks = {} }) {
  if (!grid || !enabled) return { totalOffers: 0, uniqueBases: 0, pending: false };
  const focusedToggle = document.activeElement?.matches('.market-mobile-toggle') && grid.contains(document.activeElement)
    ? document.activeElement.closest('.market-card')?.dataset.marketCommodity : null;
  updateMarketSortButtons();
  if (!targets.length || !Array.isArray(allBases) || !allBases.length) {
    const failed = Boolean(lastSyncError);
    const state = !targets.length ? 'NO CHANNELS CONFIGURED' : failed ? 'MARKET DATA UNAVAILABLE' : 'MARKET SCAN PENDING';
    if (meta) meta.textContent = state;
    grid.innerHTML = '<div class="supplier-empty">' + state + (failed ? '<small>Retry with Refresh</small>' : '') + '</div>';
    return { totalOffers: 0, uniqueBases: 0, pending: !!targets.length };
  }

  const stale = marketDataStale();
  const externalOnly = typeof marketExternalOnly !== 'undefined' && marketExternalOnly;
  const station = externalOnly ? null : allBases.find(marketBaseIsLocal);
  const sellerKeys = new Set();
  const cards = targets.map(name => collectMarketOffers(name, sort, feedstocks, externalOnly));
  let totalOffers = 0;
  for (const card of cards) {
    totalOffers += card.offers.length;
    card.offers.forEach(offer => sellerKeys.add(offer.baseKey));
  }
  if (meta) meta.textContent = (stale ? 'CACHE ONLY · ' : '') + sellerKeys.size + ' BASE' +
    (sellerKeys.size === 1 ? '' : 'S') + ' · ' + totalOffers + ' PRICED OFFER' + (totalOffers === 1 ? '' : 'S');

  grid.innerHTML = cards.map(card => {
    const { targetName, offers, best, unverified } = card;
    const title = CANONICAL_NAMES[keyFromName(targetName)] || displayRecipeName(targetName);
    const identity = marketMaterialIdentity(targetName);
    const state = stale ? 'stale' : offers.length ? 'ok' : unverified.length ? 'low' : 'empty';
    const maxQ = offers.reduce((max, offer) => Math.max(max, offer.q), 0);
    const rows = offers.map(offer => marketOfferRow(offer, best, maxQ, stale)).join('');
    const empty = '<div class="supplier-commodity-row market-empty-row"><div class="supplier-commodity-name"><strong>NO SELLERS FOUND</strong><small>No confirmed offers above reserve</small></div></div>';
    const winner = offers[0];
    const byStock = sort === 'stock';
    const metric = !winner ? '—' : byStock ? number(winner.q) : formatCurrency(winner.price);
    const caption = (externalOnly ? 'External · ' : '') + (byStock ? 'Most stock' : 'Best price');
    const headline = winner ? winner.name + ' · ' + (byStock ? formatCurrency(winner.price) + ' / unit' : number(winner.q) + ' available') : '';
    const local = Array.isArray(station?.shop_items) && !station.is_fallback_info
      ? station.shop_items.find(item => item && !item.missing && !item.synthetic && commodityKey(item) === keyFromName(targetName)) : null;
    const here = firstFiniteApiStockValue(local, ['quantity','amount','stock']);
    const payout = local?.base_buys === false ? null : firstFiniteApiStockValue(local, ['price_to_sell_to_base','sell_price','price_sell']);
    const localNote = 'RHW stock · ' + (here === null ? 'Unknown' : number(here)) + (payout > 0 ? ' · Pays ' + formatCurrency(payout) + ' / unit' : '');
    const route = typeof supplyRouteButton === 'function' ? supplyRouteButton(title) : '';
    const linkClass = stale ? 'stale' : winner ? 'online' : unverified.length ? 'degraded' : 'idle';
    const linkText = stale ? 'STALE DATA' : winner ? 'SCAN LIVE' : unverified.length ? 'UNVERIFIED' : 'NO SUPPLY';
    const uncertain = unverified.length ? `<details class="market-unverified"><summary>${unverified.length} unverified</summary>
      ${unverified.map(row => '<div>' + escapeHTML(row.name) + ' · ' + escapeHTML(row.reason) + '</div>').join('')}</details>` : '';
    return `
      <div class="supplier-card market-card ${state}${identity ? ' market-material-card' : ''}"${identity ? ` data-market-family="${identity.family}" data-market-kind="${identity.kind}"` : ''} data-market-commodity="${escapeHTML(keyFromName(targetName))}">
        <div class="remote-facility-head">
          ${identity ? `<span class="market-material-symbol" aria-hidden="true">${identity.symbol}</span>` : ''}
          <div class="market-card-heading">
            <div class="remote-card-meta">
              <span class="remote-badge">${identity ? identity.label : 'MARKET SCAN'}</span>
              <span class="remote-badge">${offers.length} OFFER${offers.length === 1 ? '' : 'S'}</span>
            </div>
            <div class="supplier-title">${escapeHTML(title)}</div>
            <div class="market-best-price rhw-key-metric">
              <small class="rhw-key-metric-label">${caption}</small>
              <strong class="rhw-key-metric-value">${escapeHTML(metric)}</strong>
              <span class="market-seller">${escapeHTML(headline)}</span>
            </div>
            ${externalOnly ? '' : '<div class="remote-facility-subline">' + escapeHTML(localNote) + '</div>'}
          </div>
          <div class="market-route"><span class="remote-link-pill ${linkClass}">${linkText}</span>${route}</div>
        </div>
        ${marketComparison(card)}
        <div class="supplier-commodity-list">${rows || empty}</div>
        ${uncertain}
      </div>`;
  }).join('');

  window.RHWRuntime?.rendered(grid.id);
  if (focusedToggle) {
    const card = [...grid.querySelectorAll('.market-card')].find(entry => entry.dataset.marketCommodity === focusedToggle);
    const toggle = card?.querySelector('.market-mobile-toggle');
    if (toggle && toggle.getClientRects().length) toggle.focus({ preventScroll: true });
    else if (card && card.getClientRects().length) {
      card.tabIndex = -1;
      card.focus({ preventScroll: true });
    }
  }
  return { totalOffers, uniqueBases: sellerKeys.size, pending: false };
}

let marketWasStale = null;
function renderSupplier() {
  if (!els.externalLogisticsPanel || (!FEATURES.materialsScan && !FEATURES.marketScan)) return;

  marketWasStale = marketDataStale();
  const shipStats = renderMarketScan();
  const materialStats = renderMaterialsScan();

  if (marketWasStale && lastLoaded) {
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
