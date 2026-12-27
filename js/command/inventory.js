function feedstockAnalysis(item) {
  const key = commodityKey(item);
  const knownRecipes = productionRecipes();
  if (!knownRecipes.length) return { key, required: null, quantity: quantity(item), cycles: null, state: 'waiting', perRecipeRequirements: [] };
  const recipes = knownRecipes.filter(recipe => !recipe.planned);
  const perRecipeRequirements = recipes.map(recipe => recipe.ingredients
    .filter(([ingredientName]) => keyFromName(ingredientName) === key)
    .reduce((sum, [, amount]) => sum + (Number(amount) || 0), 0))
    .filter(required => required > 0);
  const required = perRecipeRequirements.length ? Math.max(...perRecipeRequirements) : 0;
  const q = quantity(item);
  const cycles = required > 0 ? Math.floor(q / required) : 0;
  const state = required === 0 ? 'ok' : cycles <= 0 ? 'critical' : cycles < 10 ? 'low' : 'ok';
  return { key, required, quantity: q, cycles, state, perRecipeRequirements };
}

function updateDataFreshnessIndicators() {
  const stale = telemetrySnapshot().stale;
  if (typeof marketWasStale === 'boolean' && stale !== marketWasStale) renderSupplier();
  document.body.classList.toggle('stale-data', stale);
  document.body.classList.toggle('no-telemetry', !hasVerifiedTelemetry());
  const time = lastLoaded ? lastLoaded.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
  document.querySelectorAll('[data-freshness-badge]').forEach(badge => {
    badge.hidden = !stale;
    badge.textContent = stale ? `CACHE · ${time}` : '';
    badge.title = stale ? `Displaying the last verified local inventory from ${time}` : '';
  });
  updateTelemetryNotice();
}

function updateTelemetryNotice() {
  const notice = document.getElementById('telemetryNotice');
  if (!notice) return;
  const snapshot = telemetrySnapshot();
  notice.hidden = snapshot.available && !snapshot.stale;
  notice.dataset.state = isLoading ? 'loading' : snapshot.available ? 'stale' : lastSyncError ? 'error' : 'loading';
  const title = isLoading ? 'Updating inventory' : snapshot.available ? 'Showing saved inventory' : lastSyncError ? 'Inventory unavailable' : 'Connecting to inventory';
  const detail = snapshot.available
    ? `${snapshot.detail} Prices and stock may have changed.`
    : 'Stock remains unknown until a verified response arrives.';
  const heading = document.getElementById('telemetryNoticeTitle');
  const copy = document.getElementById('telemetryNoticeCopy');
  if (heading.textContent !== title) heading.textContent = title;
  if (copy.textContent !== detail) copy.textContent = detail;
  const retry = document.getElementById('telemetryRetry');
  retry.hidden = !lastSyncError && !snapshot.stale;
  retry.disabled = isLoading || !navigator.onLine;
}

function telemetryPlaceholderRow() {
  return '<li class="telemetry-placeholder"><span>Stock unknown</span><strong aria-label="Stock unknown">—</strong></li>';
}

function renderOverviewTelemetryState(message, state = 'low') {
  [els.maintenanceList, els.exportList, els.reserveList, els.shipStockList,
    document.getElementById('smelterList'), document.getElementById('baseProductionList')].forEach(target => {
    if (target) {
      target._stockMarkup = null;
      target.innerHTML = telemetryPlaceholderRow(message, state);
    }
  });
  window.RHWV4?.pobOverview?.showExport();
  [els.maintenanceCount, els.exportCount, els.reserveCount, els.shipStockCount].forEach(target => {
    if (target) target.textContent = '–';
  });
}

function stockComparison() {
  if (typeof previousStock === 'undefined' || !previousStock || telemetrySnapshot().stale) return null;
  const { amounts, date } = previousStock;
  const options = { hour: '2-digit', minute: '2-digit' };
  if (date.toDateString() !== lastLoaded.toDateString()) Object.assign(options, { day: 'numeric', month: 'short' });
  return { amounts, since: date.toLocaleString('en-GB', options) };
}

function stockChange(item, stock, baseline) {
  if (!baseline || !item || stock === null) return '';
  const before = baseline.amounts.get(commodityKey(item));
  if (!Number.isFinite(before) || before === stock) return '';
  const delta = stock - before;
  const value = (delta > 0 ? '+' : '') + number(delta);
  const label = `${value} since the last successful sync at ${baseline.since}`;
  return `<small class="stock-change" data-change="${delta > 0 ? 'up' : 'down'}" title="${label}" aria-label="${label}">${value}</small>`;
}

function renderOverviewRow({ state, role, name, item = null, capacityItem = item, detail = '', detailTitle = '', quantityValue = 0, extraClass = '', pooledStock = false, breakdown = '', input = '', actions = '', forecast = '', trend = '', change = '', daily = null }) {
  const reference = overviewStockReference(item, role);
  const modules = globalThis.RHWV4?.production?.modules?.() || DASHBOARD_CONFIG.productionModules;
  const recipeId = !pooledStock && modules.find(module => keyFromName(module.product) === keyFromName(name))?.recipeId;
  const navigation = recipeId ? `data-inventory-recipe="${escapeHTML(recipeId)}"` : ['reserve', 'byproduct', 'maintenance'].includes(role) ? `data-inventory-material="${escapeHTML(item?.name || name)}"` : '';
  const title = navigation ? `<button type="button" class="inventory-production-link" ${navigation}>${escapeHTML(name)}</button>` : `<strong>${escapeHTML(name)}</strong>`;
  const trade = role === 'export' && typeof exportRouteButton === 'function' ? exportRouteButton(name)
    : role === 'reserve' && typeof supplyRouteButton === 'function' ? supplyRouteButton(item?.name || name) : '';
  const preview = role === 'export' && recipeId
    ? `<button type="button" class="foundry-art" aria-pressed="false" aria-controls="exportNext"
        data-export-preview="${escapeHTML(recipeId)}" data-export-name="${escapeHTML(name)}"
        aria-label="Show next batch for ${escapeHTML(name)}" title="Preview material needs">
        <span aria-hidden="true" class="batch-badge"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" width="16" height="16"><path d="m2 6 8-4 8 4-8 4zM2 10l8 4 8-4M2 14l8 4 8-4"/></svg>Batch</span></button>` : '';
  let reserveBadge = '';
  if (role === 'export' && quantityValue !== null) {
    const min = apiStockBoundary(item).min;
    if (min > 0) reserveBadge = ' export-reserve';
    if (min !== null) detail = quantityValue < min ? `${number(min - quantityValue)} below reserve` : `${number(quantityValue - min)} above reserve`;
  }
  const rate = daily > 0 ? `<span class="upkeep-rate">${number(daily)} / day</span>` : '';
  const safeDetail = detail ? `<small class="overview-stock-detail${reserveBadge}"${detailTitle ? ` title="${escapeHTML(detailTitle)}"` : ''}>${escapeHTML(detail)}${rate}</small>` : '';
  const referenceMarkup = reference ? `<span class="overview-stock-reference"><span aria-hidden="true">/</span> ${number(reference.value)} <small>${escapeHTML(reference.label)}</small></span>` : '';
  return `<li class="overview-stock-row alert-${state}${extraClass ? ` ${extraClass}` : ''}" data-stock-name="${escapeHTML(keyFromName(name))}" ${navigation}>
            ${preview}<span class="overview-item-copy"><span class="rhw-supply-material">${title}${trade}${actions}</span></span>
            ${statusPill(state, role)}
            <div class="overview-row-meta">
              <div class="overview-stock-value"><strong class="overview-row-qty">${number(quantityValue)}</strong>${change}${pooledStock ? '<small class="overview-stock-total">Total</small>' : ''}${referenceMarkup}</div>
              ${safeDetail}
            </div>
            ${breakdown}
            ${trend}${renderStockCapacity(capacityItem, state)}
            ${forecast}
            ${role === 'reserve' && input ? `<div class="inventory-reserve-inputs">${input}</div>` : input}
          </li>`;
}

// Only recipe inputs and handling thresholds get a numeric reference.
// Maintenance and export stock have no artificial target inventory.
// Feedstock coverage describes this input only; other recipe inputs may limit output.
function overviewStockReference(item, role) {
  if (!item) return null;
  const custom = CUSTOM_ALERTS[commodityKey(item)];
  if (role === 'procurement' && FEEDSTOCK.includes(commodityKey(item))) {
    const { required } = feedstockAnalysis(item);
    return required > 0 ? { value: required, label: 'BATCH INPUT' } : null;
  }
  if (role === 'byproduct' || role === 'confiscated') {
    return custom?.type === 'max' && custom.yellow > 0
      ? { value: custom.yellow, label: role === 'byproduct' ? 'DISPOSAL AT' : 'REVIEW AT' }
      : null;
  }
  return null;
}

function renderOverviewEmptyRow(text, statusText = 'SECURE') {
  return `<li><span>${escapeHTML(text)}</span><span class="pill ok">${escapeHTML(statusText)}</span></li>`;
}

function overviewDetail(item, state, role) {
  if (state === 'waiting') return 'STOCK UNKNOWN';
  const reference = overviewStockReference(item, role);
  if (role === 'byproduct') {
    if (commodityKey(item) === 'toxic waste') {
      const feed = window.RHWV4?.inventoryModel?.moxFeedstock();
      return feed?.cycles === null || !feed ? 'MOX RECIPE COVERAGE UNKNOWN'
        : `TW FOR ${number(feed.cycles)} ${feed.variant} MOX BATCHES`;
    }
    if (state !== 'ok') return state === 'low' ? 'DISPOSAL REQUIRED' : 'CONTAINMENT CRITICAL';
    return reference ? `${number(Math.max(0, reference.value - quantity(item)))} UNTIL DISPOSAL` : readinessText(state, role);
  }
  if (role === 'reserve') {
    const reserve = window.RHWV4?.inventoryModel?.reserve(commodityKey(item));
    return reserve?.required > 0 ? `LARGEST RECIPE INPUT · ${number(reserve.required)}` : 'AVAILABLE FOR PRODUCTION';
  }
  if (role === 'confiscated') {
    if (state !== 'ok') return state === 'low' ? 'REVIEW REQUIRED' : 'VAULT OVERFLOW';
    return reference ? `${number(Math.max(0, reference.value - quantity(item)))} UNTIL REVIEW` : 'EVIDENCE SECURED';
  }
  if (state === 'ok' && (role === 'maintenance' || role === 'export')) return '';
  return readinessText(state, role);
}

const runwayDays = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

function formatStockRunway(stock, daily) {
  if (stock === 0) return 'Empty';
  const hours = stock / daily * 24;
  if (hours < 1) return '<1 hour';
  if (hours < 48) return `~${Math.floor(hours)} ${hours < 2 ? 'hour' : 'hours'}`;
  return `~${runwayDays.format(stock / daily)} days`;
}

function maintenanceRunway(item, stock, population) {
  const key = commodityKey(item);
  const reference = DASHBOARD_CONFIG.maintenanceDailyReference[key];
  const populationSupply = key === 'food rations' || key === 'consumer goods';
  if (reference === undefined && !populationSupply) return null;
  const daily = reference ?? population?.unitsPerDay;
  if (daily === undefined) return { detail: 'No estimate', detailTitle: 'Set population to estimate supply coverage' };
  if (daily === 0) return { detail: 'No upkeep', detailTitle: population?.source ?? '' };
  return {
    detail: formatStockRunway(stock, daily),
    daily, hours: stock / daily * 24,
    detailTitle: reference !== undefined ? `Estimated upkeep ${number(reference)} per day`
      : `${number(daily)} per day for ${number(population.total)} people · ${population.source}`
  };
}

function supplyForecastMarkup(forecast) {
  if (!forecast) return '';
  const percent = forecast.coveragePercent;
  const known = Number.isFinite(percent);
  const tone = !known ? 'waiting' : percent >= 100 ? 'ok' : 'low';
  const days = Number.isFinite(forecast.projectedDays) ? `~${runwayDays.format(forecast.projectedDays)}d` : '–';
  const rate = known ? `${runwayDays.format(percent)}%` : '–';
  const hint = `${forecast.reason}. ${number(forecast.possibleOutput)} additional units from current full input batches. Daily reference output is capped by available inputs; runway stops at the first supply gap. Requires the module to run, shared inputs to be allocated, and enough free output space. ${forecast.source}${forecast.stale ? ' · Cached stock' : ''}.`;
  return `<div class="facility-supply-projection" data-supply-product="${escapeHTML(keyFromName(forecast.product))}" data-supply-state="${tone}" title="${escapeHTML(hint)}">
      <span class="facility-supply-projected"><small>If running</small><strong data-supply-runway>${days}</strong></span>
      <span class="facility-supply-daily" aria-label="${escapeHTML(known ? rate + ' daily reference demand coverage' : 'Daily coverage unknown')}">
        <span class="facility-supply-ring" aria-hidden="true" style="--supply-cover:${known ? Math.min(100, Math.max(0, percent)) : 0}%"></span>
        <span><strong data-supply-percent>${rate}</strong><small> /day ref.</small></span>
      </span>
    </div>`;
}

function renderList(target, list, emptyText, roleOverride = null, population = null, baseline = null) {
  if (!target) return;
  if (!list.length) {
    target._stockMarkup = null;
    target.innerHTML = renderOverviewEmptyRow(emptyText);
    return;
  }
  const markup = list.map(item => {
    const role = roleOverride || assetRole(item);
    const stock = item.missing ? null : firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']);
    const state = stock === null ? 'waiting' : stateForRole(item, role);
    const coverage = role === 'maintenance' && stock !== null ? maintenanceRunway(item, stock, population) : null;
    const forecast = role === 'maintenance' ? window.RHWV4?.inventoryModel?.supplyForecast?.(displayName(item), population) : null;
    return renderOverviewRow({
      state, role, name: displayName(item), item, quantityValue: stock,
      detail: overviewDetail(item, state, role), ...coverage,
      ...(coverage?.hours > 0 ? { detail: `${coverage.detail} stock` } : {}),
      change: stockChange(item, stock, baseline),
      trend: window.RHWV4?.stockTrends?.button(displayName(item)) || '',
      forecast: supplyForecastMarkup(forecast)
    });
  }).join('');
  // Keep the focused control and the selected preview intact across equal polls.
  if (target._stockMarkup === markup) return;
  const focused = target.contains(document.activeElement) ? [...target.querySelectorAll('button')].indexOf(document.activeElement) : -1;
  target.innerHTML = markup;
  target._stockMarkup = markup;
  if (focused >= 0) target.querySelectorAll('button')[focused]?.focus({ preventScroll: true });
}

function inventoryInputRow(name, recipeId, { showCapacity = false } = {}) {
  const model = window.RHWV4.inventoryModel;
  const moxFeedstock = keyFromName(name) === 'toxic waste';
  const entry = moxFeedstock ? model.moxFeedstock() : model.input(name, recipeId);
  const batches = entry.cycles === 1 ? 'input batch' : 'input batches';
  const hint = entry.stock === null ? 'Stock unknown' : entry.cycles === null ? 'Recipe unknown'
    : `${number(entry.cycles)} ${batches}${moxFeedstock ? ` · ${entry.variant} MOX` : ''}`;
  const inputState = entry.cycles === null ? 'waiting' : entry.cycles < 1 ? 'critical' : entry.cycles < 2 ? 'low' : 'ok';
  const limits = (moxFeedstock || showCapacity) && entry.stock !== null
    ? renderStockCapacity(entry.item, moxFeedstock ? entry.state : inputState) : '';
  return `<div class="inventory-input-row" data-input-name="${escapeHTML(name)}"><span>Input</span><button type="button" data-inventory-recipe="${escapeHTML(recipeId)}">${escapeHTML(name)}</button><strong>${number(entry.stock)}</strong><small>${hint}</small>${limits}</div>`;
}

function renderShipStock() {
  const rows = window.RHWV4.inventoryModel.ships();
  const available = rows.filter(row => row.stock > 0), other = rows.filter(row => !(row.stock > 0));
  const markup = ({hull,stock}) => `<li class="inventory-ship-row"><button type="button" data-inventory-hull="${escapeHTML(hull.key)}">
    ${stock > 0 ? hullDrawing(hull) : ''}
    <span>${escapeHTML(hull.label)}${stock > 0 ? `<small>${escapeHTML(hull.subtitle)}</small>` : ''}</span>
    <strong>${stock === null ? 'Not reported' : number(stock)}${stock > 0 ? '<small>In stock</small>' : ''}</strong></button></li>`;
  const html = (available.length ? available.map(markup).join('') : '<li class="inventory-ship-empty">No ships reported in stock</li>')
    + (other.length ? `<li class="inventory-other-ships"><details><summary>Other hulls · ${other.length}</summary><ul>${other.map(markup).join('')}</ul></details></li>` : '');
  const list = els.shipStockList;
  if (list._stockMarkup !== html) {
    const opened = list.querySelector('details')?.open;
    const key = list.contains(document.activeElement) && document.activeElement?.dataset.inventoryHull;
    list.innerHTML = html;
    list._stockMarkup = html;
    if (opened && list.querySelector('details')) list.querySelector('details').open = true;
    if (key) list.querySelector(`[data-inventory-hull="${key}"]`)?.focus({ preventScroll:true });
  }
  els.shipStockCount.textContent = rows.some(row => row.stock !== null) ? `${number(available.reduce((total, row) => total + row.stock, 0))} HULLS` : '—';
}

function installPopulationForm() {
  const form = document.getElementById('rhwPopulationForm');
  const fields = form?.querySelector('fieldset');
  if (!fields?.disabled) return;
  const model = window.RHWV4.inventoryModel;
  const crew = form.elements.namedItem('crew');
  const scientists = form.elements.namedItem('scientists');
  const status = document.getElementById('rhwPopulationStatus');
  const saved = model.savedPopulation();
  if (saved) {
    crew.value = saved.crew;
    scientists.value = saved.scientists;
  }
  fields.disabled = false;
  form.addEventListener('submit', event => {
    event.preventDefault();
    const outcome = model.savePopulation(crew.valueAsNumber, scientists.valueAsNumber);
    if (outcome === 'saved') {
      status.textContent = 'Fallback counts saved on this device.';
      renderOverview();
    } else if (outcome === 'invalid') {
      status.textContent = 'Enter valid whole numbers of zero or more.';
    } else {
      status.textContent = 'Could not save counts on this device.';
    }
  });
}

function renderPopulation(population) {
  const total = document.getElementById('rhwPopulationTotal');
  const coverage = document.getElementById('rhwPopulationCoverage');
  if (!total || !coverage) return;
  total.textContent = population ? `${number(population.total)} · ${population.source}` : 'Awaiting headcounts';
  coverage.hidden = !population;
  coverage.textContent = population
    ? `${number(population.crew)} Crew + ${number(population.scientists)} Scientists · ${number(population.unitsPerDay)} Food Rations and ${number(population.unitsPerDay)} Consumer Goods per day.`
    : '';
}

function renderReserveCard(spec) {
  const model = window.RHWV4.inventoryModel;
  const reserve = model.reserve(spec.key);
  if (!reserve) return '';
  const pooledStock = spec.members.length > 1;
  const breakdown = pooledStock ? `<div class="inventory-pool-parts">${reserve.parts.map(part => `<span><span>${escapeHTML(part.name)}</span><strong>${number(reserve.stock === null ? part.stock : part.stock ?? 0)}</strong></span>`).join('')}</div>` : '';
  const detail = spec.supply === 'delivered' ? 'Delivered for use in production'
    : reserve.required === null ? 'RECIPE REQUIREMENTS UNKNOWN' : reserve.required > 0
      ? `LARGEST RECIPE INPUT · ${number(reserve.required)}` : 'REFINED STOCK';
  const capacityItem = reserve.parts.length === 1 && reserve.stock !== null ? reserve.parts[0].item : null;
  const actions = spec.key === 'prototype components' ? '<button type="button" class="rhw-supply-button rhw-supply-icon" data-surplus-commodity="Prototype Components" aria-label="Check surplus export buyers for Prototype Components" title="Check surplus buyers · Internal production first"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M10 5H4v15h15v-6"/></svg></button>' : '';
  return renderOverviewRow({ role: 'reserve', name: spec.label, item: reserve.item, state: reserve.state,
    quantityValue: reserve.stock, detail, pooledStock, breakdown, capacityItem,
    input: reserve.recipeId ? (reserve.inputs || [reserve.input]).filter(Boolean).map(name => inventoryInputRow(name, reserve.recipeId)).join('') : '', actions });
}

function renderHydroOverview(population) {
  const app = window.RHWV4;
  const module = app.production?.modules().find(entry => entry.product === 'Food Rations');
  if (!module) return '';
  const batch = app.production.requirements(module);
  const inputNames = batch?.ingredients.map(([name]) => name) || [];
  const record = app.inventoryModel.record(module.product);
  const stock = record.stock;
  const state = stock === null ? 'waiting' : stateForRole(record.item, 'maintenance');
  const coverage = stock === null ? null : maintenanceRunway(record.item, stock, population);
  return renderOverviewRow({ role: 'maintenance', name: module.product, item: record.item,
    state, quantityValue: stock, capacityItem: stock === null ? null : record.item,
    extraClass: 'overview-hydro-card',
    detail: stock === null ? 'STOCK UNKNOWN' : coverage?.detail || 'FOOD RESERVE',
    detailTitle: coverage?.detailTitle,
    input: `<div class="inventory-reserve-inputs">${inputNames.map(name => inventoryInputRow(name, module.recipeId, { showCapacity: true })).join('')}</div>` });
}

function renderOverview() {
  const snapshot = telemetrySnapshot();
  const model = window.RHWV4?.inventoryModel;
  const population = model?.population(snapshot) ?? null;
  renderPopulation(population);
  if (!model) {
    renderOverviewTelemetryState();
    return;
  }
  const entry = name => snapshot.available && findCommodity(name) || { name: CANONICAL_NAMES[keyFromName(name)] || name, missing: true };
  const maintenance = DASHBOARD_CONFIG.roles.maintenance.map(entry).sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const exports = DASHBOARD_CONFIG.exportOrder.map(entry);
  const delivered = DASHBOARD_CONFIG.reserveCards.filter(spec => spec.supply === 'delivered');
  scrambleText(els.maintenanceCount, maintenance.length);
  scrambleText(els.exportCount, exports.length);
  scrambleText(els.reserveCount, delivered.length);
  const comparison = stockComparison();
  renderList(els.maintenanceList, maintenance, 'FACILITY RESERVES STABLE', 'maintenance', population, comparison);
  renderList(els.exportList, exports, 'NO EXPORT ASSETS DETECTED', 'export', null, comparison);
  const legend = document.getElementById('stockChangeLegend');
  if (legend) {
    legend.hidden = !comparison || !document.querySelector('#commandBriefing .stock-change');
    legend.textContent = legend.hidden ? '' : `± since ${comparison.since}`;
  }
  window.RHWV4?.stockTrends?.schedule();
  window.RHWV4?.pobOverview?.showExport();
  els.reserveList.innerHTML = delivered.map(renderReserveCard).join('');
  const smelter = document.getElementById('smelterList');
  if (smelter) smelter.innerHTML = ['niobium', 'gold', 'silver'].map(key => DASHBOARD_CONFIG.reserveCards.find(spec => spec.key === key)).filter(Boolean).map(renderReserveCard).join('');
  const support = document.getElementById('baseProductionList');
  if (support) {
    const alloy = entry('Basic Alloy');
    const stock = alloy.missing ? null : firstFiniteApiStockValue(alloy, ['quantity', 'amount', 'stock']);
    const coverage = stock === null ? null : maintenanceRunway(alloy, stock, population);
    const mox = DASHBOARD_CONFIG.reserveCards.find(spec => spec.key === 'mox');
    support.innerHTML = renderOverviewRow({ role: 'maintenance', name: 'Basic Alloy', item: alloy,
      state: stock === null ? 'waiting' : stateForRole(alloy, 'maintenance'), quantityValue: stock,
      detail: `Scrap smelter${coverage?.detail ? ` · ${coverage.detail}` : ''}`, detailTitle: coverage?.detailTitle,
      input: `<div class="inventory-reserve-inputs">${inventoryInputRow('Scrap Metal', 'recipe_scrap_advanced')}</div>` })
      + (mox ? renderReserveCard(mox) : '') + renderHydroOverview(population);
  }
  renderShipStock();
}

function updateRoleSegments() {
  if (!els.roleFilter || !els.roleSegmentButtons) return;
  els.roleSegmentButtons.forEach(button => {
    const active = button.dataset.role === els.roleFilter.value;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function manifestState(item) {
  return firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']) === null ? 'waiting' : operationalState(item);
}

function renderManifest() {
  if (!els.itemsBody || !els.search || !els.roleFilter) return;
  if (!hasVerifiedTelemetry()) {
    const message = lastSyncError ? 'LOCAL TELEMETRY UNAVAILABLE' : 'AWAITING FIRST TELEMETRY BURST';
    els.itemsBody.innerHTML = `<tr><td colspan="6" class="empty-state">${escapeHTML(message)}</td></tr>`;
    updateSortArrows();
    return;
  }
  const query = normalize(els.search.value);
  const roleFilter = els.roleFilter.value;

  // Status boards keep their configured operational roles. The full manifest
  // includes every reported item, including equipment and uncategorized goods.
  const visible = items.filter(item => !item.synthetic).filter(item => {
    const role = assetRole(item);
    const matchesQuery = !query || normalize(displayName(item)).includes(query) || normalize(itemName(item)).includes(query);
    return matchesQuery && (roleFilter === 'all' || hasAssetRole(item, roleFilter));
  });

  if (visible.length === 0) {
    els.itemsBody.innerHTML = `<tr><td colspan="6" class="empty-state">NO ASSETS MATCHING QUERY IN LOCAL DATABANKS</td></tr>`;
    updateSortArrows();
    return;
  }

  visible.sort((a, b) => {
    let valA, valB;
    if (sortCol === 'name') { valA = displayName(a); valB = displayName(b); }
    else if (sortCol === 'role') { valA = assetRoles(a).join(' / '); valB = assetRoles(b).join(' / '); }
    else if (sortCol === 'status') {
      const weight = { critical: 1, low: 2, ok: 3, waiting: 4 };
      valA = weight[manifestState(a)]; valB = weight[manifestState(b)];
    }
    else if (sortCol === 'quantity') { valA = firstFiniteApiStockValue(a, ['quantity', 'amount', 'stock']) ?? -1; valB = firstFiniteApiStockValue(b, ['quantity', 'amount', 'stock']) ?? -1; }
    else if (sortCol === 'sell') { valA = priceSell(a) ?? -1; valB = priceSell(b) ?? -1; }
    else if (sortCol === 'buy') { valA = priceBuy(a) ?? -1; valB = priceBuy(b) ?? -1; }

    if (valA < valB) return sortAsc ? -1 : 1;
    if (valA > valB) return sortAsc ? 1 : -1;
    return 0;
  });

  updateSortArrows();

  const comparison = stockComparison();
  els.itemsBody.innerHTML = visible.map(item => {
    const role = assetRole(item);
    const state = manifestState(item);
    const routeAction = hasAssetRole(item, 'export') && typeof exportRouteButton === 'function' ? exportRouteButton(displayName(item))
      : typeof supplyRouteButton === 'function' ? supplyRouteButton(displayName(item)) : '';
    const stock = firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']);
    const trend = window.RHWV4?.stockTrends?.button(displayName(item)) || '';
    return `<tr><td class="asset-cell"><span class="rhw-supply-material"><strong>${escapeHTML(displayName(item))}</strong>${routeAction}</span>${trend}</td><td>${rolePillsFor(item)}</td><td>${statusPill(state, role)}</td><td class="numeric-cell manifest-stock">${number(stock)}${stockChange(item, stock, comparison)}${renderStockCapacity(item, state)}</td><td class="numeric-cell price-cell sell-price">${formatCurrency(priceSell(item))}</td><td class="numeric-cell price-cell buy-price">${formatCurrency(priceBuy(item))}</td></tr>`;
  }).join('');
  window.RHWV4?.stockTrends?.schedule();
}

function renderAll() {
  renderOverview();
  if (FEATURES.capitalShipyard) renderShipyardControl();
  if (FEATURES.materialsScan || FEATURES.marketScan) renderSupplier();
  renderProductionModules();
  renderManifest();
  updateBaseTelemetry();
  updateDataFreshnessIndicators();
  window.dispatchEvent(new Event('rhw:telemetry'));
}

function findRemoteFacility(data, facility) {
  return data.find(base => {
    const candidates = [normalize(base?.name), normalize(base?.nickname)].filter(Boolean);
    return facility.matches.some(rawMatch => {
      const match = normalize(rawMatch);
      return candidates.some(candidate => candidate === match || candidate.includes(match));
    });
  }) || null;
}
