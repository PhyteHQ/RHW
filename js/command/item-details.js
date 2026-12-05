/* One recipe/material detail surface, fed by the live stock and shared catalog. */
(function initItemDetails() {
  'use strict';
  const app = window.RHWV4;
  if (!app || app.itemDetails) return;
  let dialog, selected, openedBy, focusRecipe, signature = '';
  const esc = value => app.util.escape(String(value ?? ''));

  function visible(element) { return Boolean(element?.isConnected && element.getClientRects().length); }
  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'rhwItemDetails';
    dialog.className = 'rhw-item-detail inventory-uses-dialog';
    dialog.setAttribute('aria-labelledby', 'rhwItemDetailTitle');
    dialog.innerHTML = '<header class="rhw-item-detail-head"><span>STOCK &amp; RECIPE</span><button type="button" data-item-detail-close aria-label="Close item details">CLOSE ×</button></header><div id="rhwItemDetailBody"><h2 id="rhwItemDetailTitle">ITEM DETAILS</h2></div>';
    document.body.appendChild(dialog);
    dialog.addEventListener('click', event => {
      if (event.target.closest('[data-item-detail-close]')) dialog.close();
      if (event.target.closest('[data-purchase-source]')) dialog.close('navigate');
      const choice = event.target.closest('[data-inventory-choice]');
      if (choice) app.inventoryNavigation.recipe(choice.dataset.inventoryChoice);
      const calculate = event.target.closest('[data-detail-calculator]');
      if (calculate) {
        const label = calculate.dataset.detailCalculator;
        dialog.close('navigate');
        app.productionPricing.openProductionTarget(label, 1);
      }
    });
    dialog.addEventListener('change', event => {
      const kind = event.target.matches('[data-detail-mox]') ? 'mox'
        : event.target.matches('[data-detail-hydro]') ? 'hydro' : null;
      if (!kind) return;
      const select = kind === 'mox' ? app.production.selectMoxRecipe : app.production.selectHydroRecipe;
      if (!select(event.target.value)) app.notify('Recipe selection could not be saved on this device.', 'warn');
      signature = '';
      renderAll(); app.requestUiUpdate(); refresh();
      dialog.querySelector(`[data-detail-${kind}]`)?.focus({ preventScroll: true });
    });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      document.querySelectorAll('.production-card-toggle').forEach(button => button.setAttribute('aria-expanded', 'false'));
      if (dialog.returnValue !== 'navigate') {
        const fallback = selected?.type === 'material'
          ? [...document.querySelectorAll('button[data-inventory-material]')].find(button => button.dataset.inventoryMaterial === selected.name)
          : [...document.querySelectorAll('.production-card')].find(card => card.dataset.productionRecipe === focusRecipe)?.querySelector('.production-card-toggle');
        const target = visible(openedBy) ? openedBy : fallback;
        if (visible(target)) target.focus({ preventScroll: true });
      }
      selected = null; signature = '';
    });
    return dialog;
  }

  function finiteSupplyContent(module, snapshot) {
    const forecast = app.inventoryModel.supplyForecast(module.product, app.inventoryModel.population(snapshot), snapshot);
    if (!forecast) return '';
    const fmt = value => Number.isFinite(value) ? runwayDays.format(value) : 'Unknown';
    const days = value => Number.isFinite(value) ? `~${fmt(value)} days` : 'Unknown';
    const status = forecast.firstGap ? 'Stock runs out before all material-backed batches finish.' : forecast.reason;
    return `<section class="hydro-planning finite-supply-detail" aria-label="Supply coverage from current stock">
      <h3>Current supply coverage</h3>
      <dl>
        <div><dt>Daily consumption</dt><dd>${number(forecast.demand)}</dd></div>
        <div><dt>Stock only</dt><dd>${days(forecast.stockDays)}</dd></div>
        <div><dt>Full batches from materials</dt><dd data-finite-batches>${number(forecast.materialBatches)}</dd></div>
        <div><dt>Output from materials</dt><dd data-finite-output>${number(forecast.materialOutput)}</dd></div>
        <div><dt>Daily output · stock-limited reference</dt><dd>${fmt(forecast.dailyOutput)}</dd></div>
        <div><dt>Daily demand covered · reference</dt><dd>${Number.isFinite(forecast.coveragePercent) ? fmt(forecast.coveragePercent) + '%' : 'Unknown'}</dd></div>
        <div><dt>Runway with inputs if running</dt><dd data-finite-runway>${days(forecast.projectedDays)}</dd></div>
      </dl>
      <p>${esc(status)} ${esc(forecast.source)}${forecast.stale ? ' · Cached stock.' : '.'} ${forecast.planned ? 'Hydro Bay is still marked planned. ' : ''}Assumes the selected recipe runs from now, available crew and materials are assigned to it, and output space is available. No further deliveries, other production, or shared-input use is assumed. The daily percentage is a reference average capped by stock, not an exact first-day batch count.</p>
    </section>`;
  }

  // Operational stock belongs to Overview; prospective Hydro economics belong
  // to the selected production recipe and use the exact same reference model.
  function hydroPlanningContent(module, snapshot) {
    const population = app.inventoryModel.population(snapshot);
    const waterTarget = DASHBOARD_CONFIG.hydroponics?.plannedWaterPrice ?? 5;
    const quote = app.production.hydroEstimate({ population, recipeId: module.recipeId,
      waterPrice: waterTarget,
      fertilizerPrice: snapshot.available ? priceSell(findCommodity('Fertilizers')) : null,
      foodPrice: snapshot.available ? priceSell(findCommodity('Food Rations')) : null });
    const approximate = value => Number.isFinite(value) ? `~${runwayDays.format(value)}` : 'Unknown';
    const currency = value => Number.isFinite(value) ? `${value < 0 ? '−' : ''}$${runwayDays.format(Math.abs(value))}` : 'Unknown';
    const savings = quote?.savingsPerDay;
    return `<section class="hydro-planning" aria-label="Hydroponics Bay supply planning">
      <div class="hydro-planning-metrics">
        <div><small>Food / day · reference</small><strong data-hydro-food-per-day>${approximate(quote?.foodPerDay)}</strong></div>
        <div><small>Food needed / day</small><strong data-hydro-food-demand>${number(quote?.foodDemandPerDay)}</strong></div>
      </div>
      <p class="hydro-planning-target">Water buy target <strong>${currency(waterTarget)} / unit</strong></p>
      <details class="hydro-supply-estimate" data-detail-hydro-estimate>
        <summary data-detail-hydro-toggle>Supply estimate</summary><dl>
        <div><dt>Food / batch</dt><dd>${number(quote?.foodPerBatch)}</dd></div>
        <div><dt>Water / day</dt><dd>${approximate(quote?.waterPerDay)}</dd></div>
        ${quote?.fertilizerPerBatch > 0 ? `<div data-hydro-fertilizer><dt>Fertilizers / day</dt><dd>${approximate(quote?.fertilizerPerDay)}</dd></div>` : ''}
        <div><dt>Food still to buy / day</dt><dd>${approximate(quote?.foodToBuyPerDay)}</dd></div>
        <div><dt>Inputs / batch</dt><dd>${currency(quote?.inputCostPerBatch)}</dd></div>
        <div><dt>${savings < 0 ? 'Extra food cost' : 'Food cost saved'} / day</dt><dd>${currency(Number.isFinite(savings) ? Math.abs(savings) : null)}</dd></div>
        </dl><p>Reference average at continuous production. Requires ${number(quote?.crewRequired)} available crew. Coverage uses the reported or saved population; live upkeep is unchanged.</p>
        <p>${!quote || quote.inputCostPerBatch === null || quote.savingsPerDay === null ? 'Missing delivery prices or recipe data keep the affected cost estimate unknown. ' : ''}Uses the ${currency(waterTarget)} water target and reported RHW buy prices${snapshot.stale ? ' from saved stock' : ''}; building costs and any additional crew upkeep are excluded.</p>
      </details>
    </section>`;
  }

  function recipeContent() {
    const module = app.production.modules().find(entry => entry.product === selected.product);
    if (!module) return '<h2 id="rhwItemDetailTitle">RECIPE UNAVAILABLE</h2><p>This recipe is not available in the current catalog.</p>';
    const batch = app.production.requirements(module);
    const card = [...document.querySelectorAll('.production-card')].find(node => node.dataset.productionRecipe === module.recipeId);
    focusRecipe = module.recipeId;
    dialog.dataset.recipeId = module.recipeId;
    card?.querySelector('.production-card-toggle')?.setAttribute('aria-expanded', 'true');
    const label = module.label || displayRecipeName(module.product);
    const kind = module.product === 'MOX' ? 'mox' : module.product === 'Food Rations' ? 'hydro' : null;
    const options = kind === 'mox' ? app.production.moxRecipes : kind === 'hydro' ? app.production.hydroRecipes : [];
    const variant = kind ? `<label class="production-variant detail-variant">${esc(label)} recipe<select data-detail-${kind} aria-label="${esc(label)} recipe in details">${options.map(option => `<option value="${esc(option.recipeId)}"${option.recipeId === module.recipeId ? ' selected' : ''}>${esc(option.label)}</option>`).join('')}</select></label>` : '';
    const snapshot = telemetrySnapshot();
    const stock = findCommodity(module.product);
    const quantity = snapshot.available ? firstFiniteApiStockValue(stock, ['quantity', 'amount', 'stock']) : null;
    const body = card?.querySelector('.production-materials')?.innerHTML || '<p class="rhw-detail-empty">Material coverage is unknown until verified stock and this recipe are available.</p>';
    return `<div class="rhw-item-detail-title"><small>${snapshot.stale ? 'CACHED STOCK' : snapshot.available ? 'CURRENT STOCK' : 'STOCK UNKNOWN'}</small><h2 id="rhwItemDetailTitle">${esc(label)}</h2><strong>${number(quantity)} <small>${module.product === 'Food Rations' ? 'FOOD RATIONS IN STOCK' : 'IN STOCK'}</small></strong></div>${module.planned ? '<p class="production-plan-note">Planned module · input coverage and reference timing for the new Hydro Bay.</p>' : ''}${variant}${finiteSupplyContent(module, snapshot)}${kind === 'hydro' ? hydroPlanningContent(module, snapshot) : ''}<div class="rhw-item-detail-materials">${body}</div>${batch ? `<button type="button" class="rhw-detail-calculator" data-detail-calculator="${esc(module.product)}">OPEN IN CALCULATOR ↗</button>` : ''}`;
  }

  function materialContent() {
    const name = selected.name;
    const spec = app.inventoryModel.definition(name);
    const entry = app.inventoryModel.record(name);
    const keys = (spec?.members || [name]).map(keyFromName);
    const options = [];
    if (spec?.recipeId) options.push({ id: spec.recipeId, label: 'PRODUCE · ' + spec.members[0] });
    for (const recipe of app.production.recipes()) {
      const consumed = recipe.ingredients.some(([n]) => keys.includes(keyFromName(n)))
        || Object.values(recipe.inputOptions || {}).some(group => group.some(n => keys.includes(keyFromName(n))));
      const produced = recipe.byproducts.some(([n]) => keys.includes(keyFromName(n)));
      if (consumed || produced) options.push({ id: recipe.recipeId, label: `${consumed ? 'USED BY' : 'PRODUCED BY'} · ${recipe.product}` });
    }
    const feed = keyFromName(name) === 'toxic waste' ? app.inventoryModel.moxFeedstock() : null;
    const context = feed ? `<div class="rhw-feedstock-conversion"><strong>${number(feed.required)} TW → ${number(feed.outputPerBatch)} MOX</strong><span>${feed.cycles === null ? 'TW stock unknown' : `${number(feed.cycles)} full ${feed.variant} batches covered by TW`}</span><small>TW coverage only. Other inputs, scientists and module activity are checked separately.</small><button type="button" data-inventory-choice="${esc(feed.recipeId)}">OPEN MOX RECIPE ↗</button></div>` : '';
    const quantity = spec ? app.inventoryModel.reserve(spec.key)?.stock : entry.stock;
    return `<div class="rhw-item-detail-title"><small>${telemetrySnapshot().stale ? 'CACHED STOCK' : 'MATERIAL CONNECTIONS'}</small><h2 id="rhwItemDetailTitle">${esc(spec?.label || name)}</h2><strong>${number(quantity)} <small>IN STOCK</small></strong></div>${context}<div class="rhw-material-connections"><h3>CONNECTED RECIPES</h3>${options.map(option => `<button type="button" data-inventory-choice="${esc(option.id)}">${esc(option.label)} ↗</button>`).join('') || '<p>No connected production recipes are available.</p>'}</div>`;
  }

  function refresh() {
    if (!dialog?.open || !selected) return;
    // A nested supply/source dialog must keep its original trigger connected.
    const nested = [...document.querySelectorAll('dialog[open],[role="dialog"][aria-modal="true"]')]
      .some(element => element !== dialog && element.getClientRects().length);
    if (nested) return;
    const markup = selected.type === 'recipe' ? recipeContent() : materialContent();
    if (signature === markup) return;
    const active = document.activeElement;
    const body = document.getElementById('rhwItemDetailBody');
    const focusedInside = body.contains(active);
    const estimateOpen = body.querySelector('[data-detail-hydro-estimate]')?.open;
    const attributes = ['data-detail-mox', 'data-detail-hydro', 'data-detail-hydro-toggle', 'data-detail-calculator', 'data-inventory-choice', 'data-supply-commodity', 'data-purchase-source'];
    const focusAttribute = focusedInside && attributes.find(name => active.hasAttribute(name));
    const focusValue = focusAttribute ? active.getAttribute(focusAttribute) : null;
    body.innerHTML = markup;
    if (estimateOpen && body.querySelector('[data-detail-hydro-estimate]')) body.querySelector('[data-detail-hydro-estimate]').open = true;
    signature = markup;
    if (focusedInside) {
      const replacement = focusAttribute && [...body.querySelectorAll('button,select,summary')].find(node => node.getAttribute(focusAttribute) === focusValue);
      (replacement || dialog.querySelector('[data-item-detail-close]')).focus({ preventScroll: true });
    }
  }

  function show(trigger) {
    ensureDialog(); openedBy = trigger || document.activeElement; signature = '';
    dialog.returnValue = '';
    if (!dialog.open) dialog.showModal();
    refresh();
    dialog.querySelector('[data-item-detail-close]')?.focus({ preventScroll: true });
  }
  function openRecipe(recipeId, trigger) {
    const module = app.production.modules().find(entry => entry.recipeId === recipeId);
    if (!module) { app.notify('Production recipe is not available in this view.', 'warn'); return false; }
    selected = { type: 'recipe', product: module.product };
    focusRecipe = recipeId;
    show(trigger);
    return true;
  }
  function openMaterial(name, trigger) { selected = { type: 'material', name }; show(trigger); }
  app.itemDetails = { openRecipe, openMaterial, refresh, close: () => dialog?.close() };
  ensureDialog();
  app.onRender('production', refresh);
  app.onUiUpdate(refresh);
  app.lifecycle.on('catalog:loaded', 'item-details', 90, refresh);
})();
