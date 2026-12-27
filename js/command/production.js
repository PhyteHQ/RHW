function productionDuration(seconds) {
  if (!Number.isFinite(seconds)) return 'TIME UNKNOWN';
  const minutes = Math.ceil(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS, readResponse = response => response) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    // Headers can arrive while the body is still downloading. Keep the same
    // deadline active until the caller has finished consuming the response.
    return await readResponse(response);
  } catch (error) {
    if (error.name === 'AbortError') throw new Error(`TELEMETRY TIMEOUT AFTER ${Math.round(timeoutMs / 1000)}S`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  return fetchWithTimeout(url, options, timeoutMs, async response => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (response.headers?.get('content-type')?.toLowerCase().includes('text/html')) {
      throw new Error('SERVICE RETURNED A WEB PAGE INSTEAD OF JSON. CHECK SERVICE AVAILABILITY OR NETWORK ACCESS.');
    }
    return response.json();
  });
}

function stockState(item) {
  if (!item || item.missing) return 'critical';
  const q = quantity(item);
  const nm = commodityKey(item);
  if (nm === 'toxic waste') return window.RHWV4?.inventoryModel?.moxFeedstock()?.state || 'waiting';
  const custom = CUSTOM_ALERTS[nm];
  if (custom) {
    if (custom.type === 'max') return q >= custom.red ? 'critical' : (q >= custom.yellow ? 'low' : 'ok');
    return q < custom.red ? 'critical' : (q < custom.yellow ? 'low' : 'ok');
  }
  if (PROCUREMENT.includes(nm) || BYPRODUCTS.includes(nm) || CONFISCATED.includes(nm)) return 'ok';
  const min = minStock(item);
  if (min > 0 && q <= min * 0.25) return 'critical';
  if (min > 0 && q < min) return 'low';
  return 'ok';
}

const STATE_SEVERITY = Object.freeze({ ok: 0, waiting: 0.5, low: 1, critical: 2 });

function strictestState(states = []) {
  return states.reduce((worst, state) =>
    (STATE_SEVERITY[state] ?? 0) > (STATE_SEVERITY[worst] ?? 0) ? state : worst
  , 'ok');
}

function shipyardComponentAnalysis(item) {
  const key = commodityKey(item);
  const component = window.RHWV4?.shipyard?.requirements()?.materials.find(entry => keyFromName(entry.name) === key);
  if (!component) return null;
  const required = Math.max(1, Number(component.required) || 1);
  const stock = item && !item.missing ? quantity(item) : 0;
  const coverage = Math.floor(stock / required);
  return { required, stock, coverage, state: shipyardTrafficState(coverage) };
}

function stateForRole(item, role) {
  const key = commodityKey(item);
  if (role === 'reserve' && window.RHWV4?.inventoryModel) return window.RHWV4.inventoryModel.reserve(key)?.state || 'waiting';
  if (firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']) === null) return 'waiting';
  if (role === 'shipyard') return shipyardComponentAnalysis(item)?.state || stockState(item);
  if (role === 'procurement' && FEEDSTOCK.includes(key)) return feedstockAnalysis(item).state;
  return stockState(item);
}

function operationalState(item) {
  const roles = assetRoles(item);
  if (!roles.length) return firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']) !== null && apiStockBoundary(item)?.valid ? stockState(item) : 'waiting';
  return strictestState(roles.map(role => stateForRole(item, role)));
}

function hasVerifiedTelemetry() {
  return Boolean(rhwBase && lastLoaded && Array.isArray(items));
}

// Keep snapshot availability separate from freshness. Cached stock is useful,
// but must carry its original timestamp through every screen and export.
function telemetrySnapshot(now = Date.now()) {
  const available = hasVerifiedTelemetry();
  const timestamp = available ? new Date(lastLoaded).getTime() : NaN;
  const fetchedAt = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
  const ageMs = fetchedAt ? Math.max(0, now - timestamp) : null;
  const maxAge = (typeof DASHBOARD_CONFIG !== 'undefined' ? DASHBOARD_CONFIG.autoRefreshMs : 300000) * 2;
  const stale = available && (Boolean(dataIsStale) || !fetchedAt || ageMs > maxAge || (typeof navigator !== 'undefined' && navigator.onLine === false));
  const failed = typeof lastSyncError !== 'undefined' && Boolean(lastSyncError);
  const label = available ? (stale ? 'CACHED STOCK' : 'LIVE STOCK') : (failed ? 'TELEMETRY UNAVAILABLE' : 'AWAITING VERIFIED TELEMETRY');
  const detail = fetchedAt ? `${label} // SNAPSHOT ${fetchedAt} // AGE ${Math.floor(ageMs / 60000)} MIN` : `${label} // STOCK AND COVERAGE UNKNOWN`;
  return { available, stale, fetchedAt, ageMs, label, detail, tone: available && !stale ? 'good' : 'warn' };
}

function assetRoles(item) {
  const nm = commodityKey(item);
  const roles = [];
  if (MAINTENANCE.includes(nm)) roles.push('maintenance');
  if (EXPORTS.includes(nm)) roles.push('export');
  if ((DASHBOARD_CONFIG.roles.reserve || []).includes(nm)) roles.push('reserve');
  if (SHIPYARD.includes(nm)) roles.push('shipyard');
  if (BYPRODUCTS.includes(nm)) roles.push('byproduct');
  if (CONFISCATED.includes(nm)) roles.push('confiscated');
  if (!roles.includes('reserve') && (PROCUREMENT.includes(nm) || FEEDSTOCK.includes(nm))) roles.push('procurement');
  return [...new Set(roles)];
}

function hasAssetRole(item, role) {
  return assetRoles(item).includes(role);
}

function assetRole(item) {
  return assetRoles(item)[0] || 'other';
}

function rebuildItemCaches() {
  const requiredKeys = [...FEEDSTOCK, ...MAINTENANCE, ...EXPORTS, ...(DASHBOARD_CONFIG.roles.reserve || []), ...SHIPYARD, ...BYPRODUCTS, ...CONFISCATED, ...PROCUREMENT].map(keyFromName);
  const augmentedItems = Array.isArray(items) ? [...items] : [];
  const existingKeys = new Set(augmentedItems.map(commodityKey));

  requiredKeys.forEach(reqKey => {
    if (existingKeys.has(reqKey)) return;
    augmentedItems.push({
      name: CANONICAL_NAMES[reqKey] || reqKey.toUpperCase(),
      quantity: 0,
      missing: true,
      synthetic: true,
      price_to_sell_to_base: null,
      price_to_buy_from_base: null
    });
    existingKeys.add(reqKey);
  });

  items = augmentedItems;
  itemsByKey = new Map();
  operationalItemsCache = [];
  const seenOperational = new Set();

  for (const item of items) {
    const key = commodityKey(item);
    if (!itemsByKey.has(key)) itemsByKey.set(key, item);
    if (!assetRoles(item).length || seenOperational.has(key)) continue;
    seenOperational.add(key);
    operationalItemsCache.push(item);
  }
}

function operationalItems() { return operationalItemsCache; }

function roleLabel(role) {
  if (role === 'other') return 'OTHER';
  if (role === 'maintenance') return 'FACILITY';
  if (role === 'export') return 'EXPORT';
  if (role === 'reserve') return 'INTERNAL';
  if (role === 'shipyard') return 'SHIPYARD';
  if (role === 'byproduct') return 'FEEDSTOCK';
  if (role === 'confiscated') return 'SEIZED';
  return 'PROCUREMENT';
}

function statusLabel(state, role) {
  if (state === 'waiting') return 'UNKNOWN';
  if (role === 'reserve') return state === 'critical' ? 'NEEDED' : state === 'low' ? 'LOW' : 'INTERNAL USE';
  if (role === 'byproduct') return state === 'critical' ? 'INPUT NEEDED' : state === 'low' ? 'LOW' : 'MOX FEEDSTOCK';
  if (role === 'export') return state === 'ok' ? 'IN STOCK' : 'LOW STOCK';
  if (role === 'confiscated') return state === 'critical' ? 'OVERFLOW' : (state === 'low' ? 'WARN' : 'STABLE');
  return state === 'critical' ? 'CRITICAL' : (state === 'low' ? 'LOW' : 'STABLE');
}

function rolePill(role) {
  let cls = role === 'other' ? 'other' : 'buy';
  if (role === 'export') cls = 'both';
  if (role === 'maintenance') cls = 'sell';
  if (role === 'shipyard') cls = 'shipyard-pill';
  if (role === 'byproduct') cls = 'waste';
  if (role === 'confiscated') cls = 'confiscated-pill';
  return `<span class="pill ${cls}">${roleLabel(role)}</span>`;
}

function rolePillsFor(item) {
  const roles = assetRoles(item);
  if (!roles.length) return rolePill('other');
  return `<span class="role-pill-stack">${roles.map(role => rolePill(role)).join('')}</span>`;
}

function statusPill(state, role) { return `<span class="pill ${state}">${statusLabel(state, role)}</span>`; }
function firstValidPrice(item, keys) {
  if (!item || item.missing) return null;
  for (const key of keys) {
    if (item[key] === undefined || item[key] === null || item[key] === '') continue;
    const value = finiteNumber(item[key], null, 0);
    if (value !== null) return value;
  }
  return null;
}
function priceSell(item) { return firstValidPrice(item, ['price_to_sell_to_base', 'sell_price', 'price_sell', 'price']); }
function priceBuy(item) { return firstValidPrice(item, ['price_to_buy_from_base', 'buy_price', 'price_buy', 'price']); }
function findCommodity(name) { return itemsByKey.get(keyFromName(name)) || null; }
function stockFor(name) { const item = findCommodity(name); return item ? quantity(item) : 0; }
function displayRecipeName(name) { return displayName({ name }); }
function productionRecipes() { return window.RHWV4?.production?.recipes() || []; }

function sortManifestBy(column) {
  if (!column) return;
  if (sortCol === column) sortAsc = !sortAsc;
  else { sortCol = column; sortAsc = true; }
  saveViewPreferences();
  renderManifest();
}

function handleSort(event) {
  const th = event.target.closest('th[data-sort]');
  if (th) sortManifestBy(th.dataset.sort);
}

function handleSortKeydown(event) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  const th = event.currentTarget;
  sortManifestBy(th?.dataset?.sort);
}

function updateSortArrows() {
  els.tableHeaders.forEach(th => {
    const active = th.dataset.sort === sortCol;
    if (active) th.setAttribute('data-dir', sortAsc ? 'asc' : 'desc');
    else th.removeAttribute('data-dir');
    th.setAttribute('aria-sort', active ? (sortAsc ? 'ascending' : 'descending') : 'none');
  });
}

function analyzeRecipe(recipe, stockAvailable = true, lookup = findCommodity) {
  const productItem = stockAvailable ? lookup(recipe.product) : null;
  const productStock = firstFiniteApiStockValue(productItem, ['quantity', 'amount', 'stock']);

  const ingredientData = recipe.ingredients.map(pair => {
    const originalName = pair[0];
    const required = pair[1];

    const names = recipe.inputOptions?.[originalName] || [originalName];
    const stocks = names.map(name => {
      const item = stockAvailable ? lookup(name) : null;
      return { name, item, stock: firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']) };
    });
    // An unlisted alternative contributes no reported stock. A reported item
    // with an invalid/missing quantity must still leave capacity unknown.
    const known = stocks.some(entry => entry.stock !== null)
      && stocks.every(entry => !entry.item || entry.item.missing || entry.stock !== null);
    const stock = known ? stocks.reduce((sum, entry) => sum + (entry.stock ?? 0), 0) : null;
    const extraHtml = names.length > 1 ? `<span class="recipe-stock-breakdown">${stocks.map(entry => {
      return `<span class="recipe-stock-option"><span>${escapeHTML(displayRecipeName(entry.name))}</span><strong>${stockAvailable ? number(entry.item && !entry.item.missing ? entry.stock : 0) : 'Unknown'}</strong></span>`;
    }).join('')}</span>` : '';
    const cycles = stock === null ? null : required > 0 ? Math.floor(stock / required) : 0;
    const currentCycleGap = stock === null ? null : Math.max(0, required - stock);
    return { name: originalName, displayName: names.map(displayRecipeName).join(' / '), extraHtml, required, stock, cycles, currentCycleGap };
  });

  const known = ingredientData.every(ingredient => ingredient.stock !== null);
  const possibleCycles = known && ingredientData.length ? Math.min(...ingredientData.map(i => i.cycles)) : null;
  const possibleOutput = possibleCycles === null ? null : possibleCycles * recipe.output;
  ingredientData.forEach(ingredient => {
    ingredient.nextCycleGap = possibleCycles === null ? null : Math.max(0, ((possibleCycles + 1) * ingredient.required) - ingredient.stock);
    ingredient.nextGapRatio = ingredient.required > 0 ? ingredient.nextCycleGap / ingredient.required : 0;
  });
  const bottleneck = known && ingredientData.length ? ingredientData.reduce((lowest, current) => {
    if (current.cycles < lowest.cycles) return current;
    if (current.cycles > lowest.cycles) return lowest;
    if (current.nextGapRatio > lowest.nextGapRatio) return current;
    if (current.nextGapRatio < lowest.nextGapRatio) return lowest;
    return current.nextCycleGap > lowest.nextCycleGap ? current : lowest;
  }) : null;
  const nextCycleGap = bottleneck ? bottleneck.nextCycleGap : 0;
  const cardState = possibleCycles === null ? 'waiting' : possibleCycles <= 0 ? 'critical' : possibleCycles < 10 ? 'low' : 'ok';

  const productMax = apiStockBoundary(productItem).max;
  return { recipe, productItem, productStock, productMax, ingredientData, possibleCycles, possibleOutput, bottleneck, nextCycleGap, cardState };
}

let productionModuleFilter = 'all';
let productionModuleQuery = '';

function applyProductionModuleFilters() {
  const toolbar = document.getElementById('productionModuleTools');
  const cards = [...(els.productionGrid?.querySelectorAll('.production-card') || [])];
  const counts = { all: 0, critical: 0, low: 0, ok: 0, waiting: 0 };
  let visible = 0;
  cards.forEach(card => {
    const state = card.dataset.productionState;
    const stateMatch = productionModuleFilter === 'all' || state === productionModuleFilter;
    const queryMatch = !productionModuleQuery || (card.dataset.productionSearch || card.dataset.productionProduct || '').includes(productionModuleQuery);
    if (queryMatch) {
      counts.all += 1;
      counts[state] += 1;
    }
    card.hidden = !(stateMatch && queryMatch);
    if (!card.hidden) visible += 1;
  });
  els.productionGrid?.querySelectorAll('.production-group').forEach(group => {
    group.hidden = !group.querySelector('.production-card:not([hidden])');
    const jump = toolbar?.querySelector(`[data-production-jump="${group.dataset.productionGroup}"]`);
    if (jump) jump.disabled = group.hidden;
  });
  toolbar?.querySelectorAll('[data-production-filter]').forEach(button => {
    const filter = button.dataset.productionFilter;
    const active = filter === productionModuleFilter;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    button.querySelector('.production-filter-badge').textContent = cards.length ? number(counts[filter]) : '–';
  });
  const count = document.getElementById('productionModuleCount');
  if (count) count.textContent = `${visible} / ${cards.length} RECIPE${cards.length === 1 ? '' : 'S'}`;
  const empty = document.getElementById('productionFilterEmpty');
  if (empty) empty.hidden = visible > 0 || cards.length === 0;
}

function ensureProductionModuleTools() {
  if (!els.productionGrid) return;
  let toolbar = document.getElementById('productionModuleTools');
  if (!toolbar) {
    toolbar = document.createElement('div');
    toolbar.id = 'productionModuleTools';
    toolbar.className = 'production-module-tools';
    toolbar.setAttribute('aria-label', 'Production recipe filters');
    toolbar.innerHTML = `
      <nav class="production-jumps" aria-label="Jump to production section">
        <button type="button" data-production-jump="exports">Exports</button>
        <button type="button" data-production-jump="smelter">Smelter</button>
        <button type="button" data-production-jump="support">Base</button>
        <button type="button" data-production-jump="planning">Planning</button>
      </nav>
      <div class="production-filter-row">
        <div class="production-filter-segments" role="group" aria-label="Filter production recipes by input coverage">
          <button type="button" class="active" data-production-filter="all" aria-pressed="true">All <span class="production-filter-badge">–</span></button>
          <button type="button" data-production-filter="critical" aria-pressed="false">Blocked <span class="production-filter-badge">–</span></button>
          <button type="button" data-production-filter="low" aria-pressed="false">Low <span class="production-filter-badge">–</span></button>
          <button type="button" data-production-filter="ok" aria-pressed="false">Ready <span class="production-filter-badge">–</span></button>
          <button type="button" data-production-filter="waiting" aria-pressed="false">Unknown <span class="production-filter-badge">–</span></button>
        </div>
        <label class="production-module-search">
          <span class="visually-hidden">Search production recipes</span>
          <input id="productionModuleSearch" type="search" autocomplete="off" placeholder="SEARCH PRODUCT…" aria-label="Search production recipes">
        </label>
        <span class="production-module-count" id="productionModuleCount" aria-live="polite">0 RECIPES</span>
      </div>
      <div class="production-filter-empty" id="productionFilterEmpty" hidden>NO RECIPES MATCH THIS FILTER</div>`;
    els.productionGrid.insertAdjacentElement('beforebegin', toolbar);
  }
  if (toolbar.dataset.bound !== 'true') {
    toolbar.dataset.bound = 'true';
    toolbar.addEventListener('click', event => {
      const dest = event.target.closest('[data-production-jump]')?.dataset.productionJump;
      if (dest) {
        const heading = document.getElementById(dest === 'planning' ? 'recyclingTitle' : 'production-group-' + dest);
        if (!heading) return;
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'start', behavior: 'instant' });
        return;
      }
      const button = event.target.closest('[data-production-filter]');
      if (!button) return;
      productionModuleFilter = button.dataset.productionFilter || 'all';
      applyProductionModuleFilters();
    });
    toolbar.querySelector('#productionModuleSearch')?.addEventListener('input', event => {
      productionModuleQuery = normalize(event.target.value);
      applyProductionModuleFilters();
    });
  }
  if (els.productionGrid.dataset.cardDetailsBound !== 'true') {
    els.productionGrid.dataset.cardDetailsBound = 'true';
    els.productionGrid.addEventListener('change', event => {
      const kind = event.target.matches('[data-production-mox]') ? 'mox'
        : event.target.matches('[data-production-hydro]') ? 'hydro' : null;
      if (!kind) return;
      const select = kind === 'mox' ? window.RHWV4.production.selectMoxRecipe : window.RHWV4.production.selectHydroRecipe;
      if (!select(event.target.value)) {
        window.RHWV4.notify?.('Recipe selection could not be saved on this device.', 'warn');
      }
      renderAll();
      window.RHWV4.requestUiUpdate?.();
      els.productionGrid.querySelector(`[data-production-${kind}]`)?.focus({ preventScroll: true });
    });
    els.productionGrid.addEventListener('click', event => {
      const button = event.target.closest('.production-card-toggle');
      if (!button) return;
      const card = button.closest('.production-card');
      const key = card?.dataset.productionProduct || '';
      if (!card || !key) return;
      window.RHWV4.itemDetails?.openRecipe(card.dataset.productionRecipe, button);
    });
  }
}

function renderProductionModules() {
  if (!els.productionGrid) return;
  // A fast first response or restored cache can arrive before deferred workspaces.
  const app = window.RHWV4;
  const model = app?.production;
  if (!model) {
    els.productionGrid.innerHTML = '<div class="feature-empty production-empty">LOADING RECIPE CATALOG<small>MATERIAL COVERAGE WILL APPEAR WHEN THE CATALOG IS READY</small></div>';
    return;
  }
  const materialFocus = document.activeElement?.closest?.('.production-card-toggle')?.closest('.production-card')?.dataset.productionRecipe;
  const moxFocus = document.activeElement?.matches?.('[data-production-mox]');
  const hydroFocus = document.activeElement?.matches?.('[data-production-hydro]');
  ensureProductionModuleTools();
  if (!app.operationsCore?.state.catalog) {
    els.productionGrid.innerHTML = '<div class="feature-empty production-empty">PRODUCTION RECIPES UNAVAILABLE<small>CAPACITY REQUIRES THE VERIFIED RECIPE CATALOG</small></div>';
    applyProductionModuleFilters();
    return;
  }

  const stockAvailable = hasVerifiedTelemetry();
  const groups = [
    { key: 'exports', title: 'Export products', cards: [] },
    { key: 'smelter', title: 'Smelter', note: 'One refinery · choose between Niobium, Gold and Silver. Each recipe uses the same stock.', cards: [] },
    { key: 'support', title: 'Base production', cards: [] }
  ];
  const renderCard = module => {
    const recipe = model.requirements(module);
    const label = module.label || module.product;
    const searchText = escapeHTML(normalize([label, module.product, module.facility, ...(module.aliases || [])].filter(Boolean).join(' ')));
    const kind = module.product === 'MOX' ? 'mox' : module.product === 'Food Rations' ? 'hydro' : null;
    const options = kind === 'mox' ? model.moxRecipes : kind === 'hydro' ? model.hydroRecipes : [];
    const variant = kind ? `<label class="production-variant"><span class="visually-hidden">${escapeHTML(label)} recipe</span><select data-production-${kind} aria-label="${escapeHTML(label)} recipe">${options.map(option => `<option value="${escapeHTML(option.recipeId)}"${option.recipeId === module.recipeId ? ' selected' : ''}>${escapeHTML(option.shortLabel)}</option>`).join('')}</select></label>` : '';
    const planned = module.planned ? '<span class="production-planned">Planned module</span>' : '';
    if (!recipe) return `<article class="production-card waiting production-unavailable" data-production-recipe="${escapeHTML(module.recipeId)}" data-production-state="waiting" data-production-product="${escapeHTML(normalize(module.product))}" data-production-search="${searchText}"><div class="production-card-head"><h4 class="production-title">${escapeHTML(label)}</h4><div class="production-card-meta">${planned}${variant}</div></div><p>Recipe unavailable</p></article>`;
    const analysis = analyzeRecipe(recipe, stockAvailable);
    const cycle = window.RHWV4.production.cycleSeconds(recipe.recipeId);
    const runtime = analysis.possibleCycles === null || cycle === null ? null : analysis.possibleCycles * cycle;
    const purpose = `${recipe.product} batch ${(analysis.possibleCycles ?? 0) + 1}`;
    const ingredientRows = analysis.ingredientData.map(item => {
      const isBottleneck = analysis.bottleneck && item.name === analysis.bottleneck.name;
      const route = typeof supplyRouteButton === 'function' ? supplyRouteButton(item.name, item.nextCycleGap, purpose) : '';

      return `<li class="${isBottleneck ? `bottleneck ${analysis.cardState}` : ''}">
                <span class="recipe-name"><span class="rhw-supply-material"><span>${escapeHTML(item.displayName)}</span>${route}</span>${item.extraHtml || ''}${typeof purchaseSourceButton === 'function' ? purchaseSourceButton(item.name, item.nextCycleGap, purpose) : ''}</span>
                <span class="recipe-required">${number(item.required)}</span>
                <span class="recipe-stock">${number(item.stock)}</span>
              </li>`;
    }).join('');

    const materialSummary = analysis.ingredientData.map(item => {
      const limiting = item === analysis.bottleneck;
      const stock = item.stock === null ? 'Unknown' : number(item.stock);
      return `<tr class="production-input${limiting ? ' production-input-limiting' : ''}">
                <th scope="row"><span class="production-input-name">${escapeHTML(item.displayName)}</span>${limiting ? ' <span class="production-limit">Limiting material</span>' : ''}</th>
                <td class="production-input-stock"><strong>${stock}</strong></td>
                <td class="production-input-required">${number(item.required)}</td>
              </tr>`;
    }).join('');

    const nextBatchLabel = analysis.possibleCycles > 0 ? `Batch ${number(analysis.possibleCycles + 1)}` : 'First batch';
    const otherGaps = analysis.ingredientData.filter(item => item !== analysis.bottleneck && item.nextCycleGap > 0);
    const shortage = analysis.bottleneck && analysis.nextCycleGap > 0
      ? `Missing ${number(analysis.nextCycleGap)} ${escapeHTML(analysis.bottleneck.displayName)}`
      : '';
    const source = analysis.bottleneck && typeof purchaseSourceTarget === 'function'
      ? [analysis.bottleneck, ...otherGaps].find(item => purchaseSourceTarget(item.name)) : null;
    const load = stockAvailable && !module.planned && analysis.bottleneck && shortage && analysis.cardState !== 'ok'
      ? app.delivery?.taskImpact(analysis) : null;
    const batchSummary = analysis.cardState !== 'ok' && shortage ? `<div class="production-batch-target">
      <span class="production-batch-label">${nextBatchLabel}</span>
      <strong class="production-shortage">${shortage}</strong>
      ${otherGaps.length ? `<span class="production-batch-other">+${number(otherGaps.length)} more</span>` : ''}
      ${source ? purchaseSourceButton(source.name, source.nextCycleGap, purpose, source === analysis.bottleneck ? 'Find sellers' : `Find +${number(source.nextCycleGap)} ${source.name}`) : ''}
    </div>` : '';
    const batchCoverage = analysis.possibleCycles > 0 ? `${number(analysis.possibleCycles)} ${analysis.possibleCycles === 1 ? 'batch' : 'batches'}` : '';
    const nextGapText = shortage ? `<div class="next-gap ${analysis.cardState}">
                                      ${batchCoverage ? escapeHTML(batchCoverage) + ' covered · ' : ''}
                                      ${nextBatchLabel} · <strong>${shortage}</strong>
                                      ${otherGaps.map(item => `<div>Missing ${number(item.nextCycleGap)} ${escapeHTML(item.displayName)}</div>`).join('')}
                                    </div>` : '';

    const byproductsText = recipe.byproducts && recipe.byproducts.length
      ? `<div class="byproduct-strip"><span>BYPRODUCT / CYCLE</span>${recipe.byproducts.map(bp => `<span class="byproduct-tag">${number(bp[1])} ${escapeHTML(displayRecipeName(bp[0]))}</span>`).join('')}</div>`
      : '';

    const prerequisitesText = recipe.prerequisites?.length
      ? `<div class="byproduct-strip production-prerequisites"><span>REQUIRED · NOT CONSUMED</span>${recipe.prerequisites.map(([name, qty]) => `<span class="byproduct-tag">${number(qty)} ${escapeHTML(name)}</span>`).join('')}</div>`
      : '';

    const product = displayRecipeName(recipe.product);
    const productName = escapeHTML(product);
    const productKey = escapeHTML(normalize(product));
    const titleId = escapeHTML(`production-title-${recipe.recipeId}`);
    const materialId = `production-materials-${recipe.recipeId}`;
    const inputStatus = { ok: 'Ready', low: 'Low coverage', critical: 'No full batch', waiting: 'Stock unknown' }[analysis.cardState];

    return `<article class="production-card production-row ${analysis.cardState} production-card-collapsed${module.planned ? ' production-planned-card' : ''}" aria-labelledby="${titleId}" data-production-recipe="${escapeHTML(recipe.recipeId)}" data-production-state="${analysis.cardState}" data-production-product="${productKey}" data-production-search="${searchText}">
              <div class="production-card-head">
                <span class="foundry-art" aria-hidden="true"></span>
                <h4 class="production-title" id="${titleId}">${escapeHTML(label)}</h4>
                <div class="production-card-meta">
                  ${planned}
                  ${variant}
                  <span class="module-state ${analysis.cardState}" title="Standalone input coverage, before competition or incoming production">${inputStatus}</span>
                </div>
              </div>
              ${module.planned ? '<p class="production-plan-note">Hydroponics Bay · planned module.</p>' : ''}
              <div class="production-stats">
                <div class="production-stat production-capacity rhw-key-metric" role="group" aria-label="From materials: ${number(analysis.possibleOutput)} additional units${batchCoverage ? ` across ${batchCoverage}` : ''}" title="Additional units covered by current materials; prerequisites and module activity are not checked">
                  <small class="rhw-key-metric-label">From materials</small><div class="production-stat-value">
                    <strong class="rhw-key-metric-value">${number(analysis.possibleOutput)}</strong>${batchCoverage ? `<span class="production-batch-covered">${batchCoverage}</span>` : ''}
                  </div>
                </div>
                <div class="production-stat production-stock-primary" role="group" aria-label="In stock: ${number(analysis.productStock)}">
                  <small>In stock</small><strong>${number(analysis.productStock)}</strong>
                  ${analysis.productItem ? renderStockCapacity(analysis.productItem, operationalState(analysis.productItem)) : ''}
                </div>
              </div>
              ${batchSummary}
              ${load ? `<button type="button" class="production-load" data-load-plan="${escapeHTML(analysis.bottleneck.name)}" data-load-goal="${escapeHTML(recipe.product)}">
                <span>Plan 5k load</span><strong>${escapeHTML(load.note)}</strong><span aria-hidden="true">›</span></button>` : ''}
              <div class="production-input-summary">
                <table class="production-input-table" aria-label="Materials for one batch of ${productName}">
                  <thead><tr><th scope="col">Material</th><th scope="col">Stock</th><th scope="col">Per batch</th></tr></thead>
                  <tbody>${materialSummary}</tbody>
                </table>
              </div>
              <div class="production-card-actions"><button type="button" class="production-card-toggle" aria-label="Show details for ${productName}" aria-controls="rhwItemDetails" aria-expanded="false"><span>DETAILS</span></button></div>
              <div class="production-materials" id="${escapeHTML(materialId)}" hidden>
              <div class="footnote production-batch-time">${number(recipe.output)} / BATCH <span class="production-cycle-time">${cycle === null ? 'CYCLE TIME UNKNOWN' : `~${productionDuration(cycle)} / CYCLE · REFERENCE`}</span></div>
              <div class="production-coverage-summary"><span>INPUT DETAILS</span><strong>MATERIAL CYCLES ${number(analysis.possibleCycles)} · OUTPUT ${number(analysis.possibleOutput)}</strong><small>Materials only; prerequisites and module activity are not checked. Other modules may use the same stock.</small></div>
              <span class="production-runtime">${runtime === null ? 'TIME UNKNOWN' : `~${productionDuration(runtime)}`} · AT REFERENCE CYCLE TIME</span>
              ${analysis.possibleCycles === null ? '<div class="production-stock-note">INPUT STOCK UNKNOWN</div>' : ''}
              ${nextGapText}
              <div class="recipe-column-head" aria-hidden="true">
                <span>Material</span><span>Required / Cycle</span><span>Current Stock</span>
              </div>
              <ul class="recipe-list">${ingredientRows}</ul>
              ${byproductsText}
              ${prerequisitesText}
              </div>
            </article>`;
  };
  model.modules().forEach(module => {
    const group = groups.find(entry => entry.key === module.group) || groups[2];
    group.cards.push(renderCard(module));
  });
  els.productionGrid.innerHTML = groups.map(({ key, title, note, cards }) => `<section class="production-group" data-production-group="${key}" aria-labelledby="production-group-${key}">
    <h3 id="production-group-${key}">${title}</h3>${note ? `<p class="production-group-note">${escapeHTML(note)}</p>` : ''}<div class="production-group-cards">${cards.join('')}</div>
  </section>`).join('');
  app.mining?.mount(els.productionGrid.querySelector('[data-production-group="smelter"]'));
  if (materialFocus) [...els.productionGrid.querySelectorAll('.production-card')]
    .find(card => card.dataset.productionRecipe === materialFocus)?.querySelector('.production-card-toggle')?.focus({ preventScroll: true });
  if (moxFocus) els.productionGrid.querySelector('[data-production-mox]')?.focus({ preventScroll: true });
  if (hydroFocus) els.productionGrid.querySelector('[data-production-hydro]')?.focus({ preventScroll: true });
  applyProductionModuleFilters();
  window.RHWRuntime?.rendered('production');
  window.RHWV4.itemDetails?.refresh();
}
