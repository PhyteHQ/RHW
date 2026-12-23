/* Shipyard view. Recipe quantities are owned by RHWV4.shipyard. */
function normalizedAssetMatch(value) {
  return normalize(value).replace(/[\"'`´‘’“”–—_-]+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function itemIdentityCandidates(item) {
  return [item?.name, item?.item_name, item?.nickname, item?.id, item?.item_code,
    item?.itemCode, item?.code, item?.archetype, item?.archetype_id, item?.arch_id]
    .map(normalizedAssetMatch).filter(Boolean);
}

function findShipyardItem(entry) {
  const inventory = items.filter(item => !item.missing && !item.synthetic);
  const codes = [entry.id, entry.productId, entry.apiCode].map(normalizedAssetMatch).filter(Boolean);
  const exact = inventory.find(item => itemIdentityCandidates(item).some(value => codes.includes(value)));
  if (exact) return exact;
  const names = [entry.name, ...(entry.matches || [])].map(normalizedAssetMatch).filter(Boolean);
  // Exact aliases prevent Archon Design Schematics, or similarly named modules,
  // from being counted as finished ships.
  return inventory.find(item => itemIdentityCandidates(item).some(value => names.includes(value))) || null;
}

function shipyardTrafficState(value) {
  const count = Math.max(0, Math.floor(Number(value) || 0));
  return count <= 0 ? 'critical' : (count === 1 ? 'low' : 'ok');
}

function hullDrawing(hull) {
  return `<span class="hull-drawing" aria-hidden="true"><img src="./assets/shipyard/${hull.key}.webp" width="640" height="326" alt="" loading="lazy" decoding="async"></span>`;
}

// Keep the selected hull in the phone strip when the viewport changes.
function revealShipyardCard(mount) {
  const list = mount.querySelector('.yard-cards');
  if (!list?.clientWidth || list.clientWidth >= list.scrollWidth) return;
  const current = list.querySelector('[aria-pressed=true]');
  list.scrollLeft = current.offsetLeft - (list.clientWidth - current.offsetWidth) / 2;
}

function renderShipyardControl() {
  const mount = els.shipyardControl;
  if (!mount) return;
  mount.hidden = !FEATURES.capitalShipyard;
  if (mount.hidden) return;
  const yard = window.RHWV4?.shipyard;
  // A fast inventory response can precede the workspace bundle on first load.
  if (!yard || !window.RHWV4.shipyardProject) return;
  const analysis = yard.analyze();
  const snapshot = analysis.snapshot;
  const selected = analysis.hull;
  const division = CAPITAL_SHIPYARD.divisions.find(entry => entry.key === selected.division);
  mount.classList.toggle('stale', snapshot.stale);

  const hulls = CAPITAL_SHIPYARD.hulls.filter(hull => hull.division === division.key);
  const cards = hulls.map(hull => {
    const record = yard.stockRecord(hull, snapshot);
    const boundary = record.item ? apiStockBoundary(record.item) : null;
    const livePrice = record.item ? priceBuy(record.item) : null;
    const price = livePrice ?? hull.sellPrice;
    const stock = record.stock === null ? 'Unknown' : number(record.stock);
    const stockText = record.stock !== null && boundary?.valid ? `${stock} / ${number(boundary.max)}` : stock;
    return `<button type="button" class="shipyard-hull-card" data-shipyard-select="${hull.key}"
      aria-pressed="${selected.key === hull.key}" aria-controls="shipyardRequirements" aria-label="${escapeHTML(hull.name)} build requirements">
      ${hullDrawing(hull)}
      <span class="yard-card-title"><span class="shipyard-hull-name">${escapeHTML(hull.label)}</span>
        <span class="yard-type">${escapeHTML(hull.subtitle)}</span></span>
      <span class="yard-figures">
        <span><small>${record.stock !== null && boundary?.valid ? 'Stock / max' : 'In stock'}</small><strong>${stockText}</strong></span>
        <span><small>${livePrice === null && price !== null ? 'Reference price' : 'Sell price'}</small><strong>${price === null ? 'Unknown' : formatCurrency(price)}</strong></span>
      </span>
    </button>`;
  }).join('');

  let decision = '', cargoNote = '';
  let details = `<div class="shipyard-data-note">${snapshot.available ? 'RECIPE DATA UNAVAILABLE' : 'AWAITING VERIFIED INVENTORY'}<small>Stock and material coverage will appear when the data is available.</small></div>`;
  if (analysis?.recipeReady) {
    const { hull, buildable, nextHull, bottleneck, materials, prerequisites } = analysis;
    const shortages = materials.filter(row => row.gap > 0);
    const cargo = nextHull === null ? null : window.RHWV4?.deliveryModel?.packing(shortages, 5000, window.RHW_PRODUCTION_VOLUMES);
    cargoNote = cargo ? `<details class="yard-cargo"><summary>5k transport · ${number(cargo.count)} ${cargo.count === 1 ? 'load' : 'loads'} · ${number(cargo.volume)} cargo</summary>
      <ol>${cargo.trips.map(parts => `<li>${parts.map(p => `${number(p.qty)} ${escapeHTML(p.name)}`).join(' + ')}</li>`).join('')}</ol>
      <p>Standard volumes with mixed loads. Check actual ship volumes, seller availability and station limits in Trade Desk.</p></details>` : '';
    const state = buildable === null ? 'unknown' : shipyardTrafficState(buildable);
    const stock = yard.stockRecord(hull, snapshot).stock;
    const purpose = nextHull === null ? hull.label : `${hull.label} #${nextHull}`;
    const targets = shortages.map(row => {
      const label = `+${number(row.gap)} ${row.name}`;
      const link = purchaseSourceButton(row.name, row.gap, purpose, label);
      return `<span>${link || escapeHTML(label)}</span>`;
    }).join('');
    const unknown = materials.filter(row => row.stock === null);
    const rows = materials.map(row => `<tr class="shipyard-material-row ${row.state}${row.id === bottleneck?.id ? ' bottleneck' : ''}" data-shipyard-material="${escapeHTML(row.id)}">
      <th scope="row"><div class="shipyard-material-name">${typeof supplyRouteButton === 'function' ? `<button type="button" class="rhw-supply-name" data-supply-commodity="${escapeHTML(row.name)}"${row.gap > 0 ? ` data-supply-quantity="${Math.ceil(row.gap)}" data-supply-purpose="${escapeHTML(purpose)}"` : ''} aria-label="Plan import route for ${escapeHTML(row.name)}">${escapeHTML(row.name)}</button>` : `<span>${escapeHTML(row.name)}</span>`}${row.gap > 0 && typeof purchaseSourceButton === 'function' ? purchaseSourceButton(row.name, row.gap, purpose) : ''}</div></th>
      <td data-label="PER SHIP">${number(row.required)}</td><td data-label="STOCK">${row.stock === null ? '—' : `${number(row.stock)}<span class="yard-track" aria-hidden="true" style="--ready:${Math.min(100,100*row.stock/(row.required*(nextHull||1)))}%"></span>`}</td>
      <td data-label="MISSING" class="shipyard-material-gap">${row.gap > 0 ? `<span class="shipyard-shortage">+${number(row.gap)}</span>` : '—'}</td>
    </tr>`).join('');
    const prerequisiteRows = prerequisites.map(row => `<li class="shipyard-prerequisite ${row.state}">
      <span><strong>${escapeHTML(row.name)}</strong><small>${number(row.qty)} required · not consumed</small></span>
      <span class="shipyard-prerequisite-status">${row.state === 'unknown' ? 'NOT REPORTED' : row.state === 'ok' ? 'AVAILABLE' : `MISSING ${number(row.qty - row.stock)}`}</span>
    </li>`).join('');
    decision = `<div class="shipyard-decision-metric"><small>${escapeHTML(hull.label.toUpperCase())} IN STOCK</small><strong>${stock === null ? 'UNKNOWN' : number(stock)}</strong></div>
        <div class="shipyard-decision-metric shipyard-coverage state-${state}"><small>MATERIAL FOR</small><strong>${buildable === null ? 'UNKNOWN' : `${number(buildable)} <span>MORE</span>`}</strong></div>
        <div class="shipyard-decision-metric shipyard-next-ship"><small>${nextHull === null ? 'NEXT SHIP' : `MISSING FOR SHIP #${number(nextHull)}`}</small><strong>${targets || 'AWAITING STOCK'}</strong></div>`;
    details = `${unknown.length ? `<p class="shipyard-data-note">Stock not reported: ${unknown.map(row => escapeHTML(row.name)).join(', ')}. Coverage remains unknown.</p>` : ''}
      <div class="shipyard-requirement-body">
        <div class="shipyard-materials">
          <p class="shipyard-material-note">Requirements per ship${nextHull === null ? '' : ` · Missing quantities are for ship #${number(nextHull)}`}${snapshot.stale ? ' · Based on cached stock' : ''}.</p>
          <table class="shipyard-material-table"><thead><tr><th scope="col">COMPONENT</th><th scope="col">PER SHIP</th><th scope="col">STOCK</th><th scope="col">MISSING</th></tr></thead><tbody>${rows}</tbody></table>
        </div>
        <aside class="shipyard-prerequisites"><h3>BUILD PREREQUISITES</h3><p>Required separately from the material coverage above.</p>
          <ul>${prerequisiteRows}</ul>
          <p>Shipyard level ${number(analysis.recipe.reqLevel)} required. ${escapeHTML(analysis.recipe.restricted ? 'RHW BMM recipe.' : 'Civilian assembly recipe.')}</p>
        </aside>
      </div>`;
  }

  // Keep the canvas, its camera and the open dialog intact during inventory updates.
  if (!mount._yardStage) {
    mount.innerHTML = `<div class="shipyard-control-head">
        <div class="shipyard-heading-copy"><h2 class="shipyard-control-title">SHIPYARD</h2><p class="shipyard-control-subline">STOCK &amp; BUILD REQUIREMENTS</p></div>
        <div class="section-freshness" data-freshness-badge hidden></div>
      </div>
      <div class="shipyard-control-grid">
        <section class="shipyard-control-section shipyard-registry-panel" id="shipyardRegistry" aria-label="Ship inventory and selection">
          <div class="shipyard-hull-grid">
            <div class="yard-stage-slot"></div>
            <section class="yard-desk" aria-label="Ship project"></section>
            <div class="yard-register"></div>
          </div>
          <div class="shipyard-decision-strip" role="group"></div>
          <div class="yard-transport"></div>
          <dialog class="yard-sheet" aria-labelledby="yardSheetTitle"></dialog>
        </section>
        <section class="shipyard-control-section shipyard-requirements-panel" id="shipyardRequirements" aria-labelledby="shipyardRequirementsTitle"></section>
      </div>`;
    mount._yardStage = createShipyardStage(mount.querySelector('.yard-stage-slot'));
    mount._yardDesk = createShipyardDesk(mount, mount._yardStage);
    new ResizeObserver(() => revealShipyardCard(mount)).observe(mount.querySelector('.shipyard-hull-grid'));
  }
  const register = `<div class="yard-register-head"><h3>Hull register</h3><div class="yard-tabs" role="group" aria-label="Shipyard divisions">${CAPITAL_SHIPYARD.divisions.map(entry =>
    `<button type="button" data-shipyard-division="${entry.key}" aria-pressed="${entry.key === division.key}" aria-controls="yardCards" title="${escapeHTML(entry.subtitle)}">
       ${escapeHTML(entry.short)} <small>${CAPITAL_SHIPYARD.hulls.filter(h => h.division === entry.key).length}</small>
     </button>`).join('')}</div></div>
    <div id="yardCards" class="yard-cards${hulls.length > 2 ? ' yard-compact' : ''}" role="group" aria-label="${escapeHTML(division.label)} ships">${cards}</div>`;
  const requirements = `<div class="shipyard-requirements-heading"><div><p class="shipyard-eyebrow">STATION LEDGER · BUILD REQUIREMENTS</p><h3 id="shipyardRequirementsTitle">${escapeHTML(selected.label)}${selected.label === selected.subtitle ? '' : ` <span>${escapeHTML(selected.subtitle)}</span>`}</h3></div>
          <button type="button" class="shipyard-plan-button" data-shipyard-calculate ${analysis?.recipeReady ? '' : 'disabled'}>CALCULATE BUILD COST</button>
        </div>${details}`;
  const active = document.activeElement;
  const cargoOpen = mount.querySelector('.yard-cargo')?.open && mount.dataset.activeHull === selected.key;
  const update = (selector, html) => {
    const target = mount.querySelector(selector);
    if (target._yardHTML === html) return;
    target.innerHTML = html;
    target._yardHTML = html;
    if (selector === '.yard-register') revealShipyardCard(mount);
  };
  update('.yard-register', register);
  update('.shipyard-decision-strip', decision);
  update('.yard-transport', cargoNote);
  update('#shipyardRequirements', requirements);
  const strip = mount.querySelector('.shipyard-decision-strip');
  strip.hidden = !decision;
  strip.setAttribute('aria-label', `${selected.label} stock and material coverage`);
  mount.dataset.activeHull = selected.key;
  mount._yardStage.select(selected);
  mount._yardDesk.render(analysis);
  if (cargoOpen && mount.querySelector('.yard-cargo')) mount.querySelector('.yard-cargo').open = true;

  if (active && !active.isConnected) {
    const focusSelector = active.dataset.shipyardSelect
      ? `[data-shipyard-select="${active.dataset.shipyardSelect}"]`
      : active.dataset.shipyardDivision ? `[data-shipyard-division="${active.dataset.shipyardDivision}"]`
      : active.hasAttribute('data-shipyard-calculate') ? '[data-shipyard-calculate]'
      : active.matches('.yard-cargo summary') ? '.yard-cargo summary' : null;
    if (focusSelector) mount.querySelector(focusSelector)?.focus({ preventScroll: true });
  }
  updateDataFreshnessIndicators();
  window.RHWRuntime?.rendered('shipyard');
}
