/* ==========================================================================
   RHW WEB APP · V4.0 OPERATIONS UI
   Recipe lookup, IFF-aware material costing and sale-price calculator.
   ========================================================================== */
(function initRhwV4OperationsUi() {
  'use strict';
  const app = window.RHWV4;
  const core = app?.operationsCore;
  if (!app || !core) return;

  const NODES = Object.freeze([
    ['calculator', 'ITEM CALCULATOR', 'RECIPE + COSTING']
  ]);
  const RECIPE_ALIASES = Object.freeze({
    ship_assembly_li_frigate: Object.freeze({
      outputId: 'li_frigate_package', name: '"Longhorn" Liberty Heavy Frigate',
      terms: 'longhorn liberty heavy frigate'
    }),
    // CFG produces medium_miner_package (Modular Miner); the civilian recipe
    // requires blueprint_medium_miner (Archon Design Schematics).
    ship_assembly_medium_miner: Object.freeze({
      outputId: 'medium_miner_package', name: '"Archon" Modular Miner',
      terms: 'archon modular miner medium miner'
    }),
    ship_assembly_medium_miner_legit: Object.freeze({
      outputId: 'medium_miner_package', name: '"Archon" Modular Miner',
      terms: 'archon modular miner medium miner kishiro gmg samura'
    }),
    ship_assembly_dsy_barge: Object.freeze({
      outputId: 'dsy_barge_package',
      name: '"Bustard" Civilian Light Carrier',
      terms: 'bustard civilian light carrier civilian carrier'
    })
  });
  let rerenderTimer = null;

  const esc = value => app.util.escape(value);
  const fmt = value => app.util.number(Math.max(0, Number(value) || 0));
  function num(value, fallback = 0) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; }
  function clampMargin(value) { return Math.max(0, Math.min(95, num(value, 20))); }
  function money(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return `$${Math.round(Number(value)).toLocaleString('de-DE')}`;
  }

  function currentState() {
    const base = app.state.calculator || {};
    return {
      productId: base.productId || app.config.operations.defaultProduct,
      recipeId: base.recipeId || '',
      quantity: Math.max(1, Math.floor(num(base.quantity, 1))),
      affiliationId: base.affiliationId || app.config.operations.defaultAffiliation,
      search: typeof base.search === 'string' ? base.search : '',
      marginPercent: clampMargin(base.marginPercent),
      comparisonOpen: base.comparisonOpen === true,
      materialPriceSources: base.materialPriceSources && typeof base.materialPriceSources === 'object' ? { ...base.materialPriceSources } : {},
      materialPrices: base.materialPrices && typeof base.materialPrices === 'object' ? { ...base.materialPrices } : {}
    };
  }

  function saveState(patch, { keepComparison = false } = {}) {
    const current = currentState();
    const changedRecipe = patch.recipeId && patch.recipeId !== current.recipeId;
    const reset = changedRecipe && !keepComparison;
    app.state.calculator = { ...current, ...(reset ? { materialPrices: {}, materialPriceSources: {}, affiliationId: app.config.operations.defaultAffiliation, comparisonOpen: false } : {}), ...patch, ...(reset ? { materialPrices: {}, materialPriceSources: {}, comparisonOpen: false } : {}) };
    app.store.set(app.config.storageKeys.calculatorState, app.state.calculator);
    app.requestUiUpdate?.();
  }

  function workspaceMarkup() {
    return `<div class="operations-frame">
      <header class="workspace-heading operations-heading"><div><div class="workspace-kicker"><span>OPERATIONS</span> RHW INDUSTRIAL COSTING NETWORK</div><h2>ITEM CALCULATOR</h2><p>RECIPE LOOKUP // IFF MATERIAL REQUIREMENTS // BUILD COST // SALE PRICE</p></div><div class="workspace-status" id="operationsStatus" data-tone="muted">LOADING RECIPE DATABASE</div></header>
      <nav id="operationsNodeNav" class="workspace-subnav operations-subnav" aria-label="Operations tools"><div class="workspace-subnav-label">OPERATIONS NODES</div><div class="workspace-subnav-tabs">${NODES.map(([key, label, sub]) => `<button type="button" data-operations-node="${key}"><span>${label}</span><small>${sub}</small></button>`).join('')}</div></nav>
      <div id="operationsNodeHost" class="operations-node-host"><section data-operations-panel="calculator" class="operations-node-panel"><div id="operationsCalculatorMount" class="ops-loading">LOADING DISCOVERY RECIPE DATABASE…</div></section></div>
    </div>`;
  }

  const primaryOutput = recipe => recipe?.outputs?.[0] || null;
  const recipeProduct = recipe => { const output = primaryOutput(recipe); return output ? core.product(output.id) : null; };
  function recipeAlias(recipe) {
    const direct = RECIPE_ALIASES[recipe?.id];
    if (direct) return direct;
    const outputId = primaryOutput(recipe)?.id;
    return Object.values(RECIPE_ALIASES).find(alias => alias.outputId === outputId) || null;
  }
  function recipeDisplayName(recipe) {
    const alias = recipeAlias(recipe);
    const product = recipeProduct(recipe);
    return alias?.name || product?.name || recipe?.name || recipe?.id || 'UNKNOWN RECIPE';
  }
  function recipeSearchText(recipe) {
    const product = recipeProduct(recipe);
    const alias = recipeAlias(recipe);
    return app.util.normalize([
      alias?.name, alias?.terms, product?.name, product?.id, recipe?.name, recipe?.id, recipe?.craftType,
      ...(recipe?.outputs || []).flatMap(output => [output.name, output.id])
    ].filter(Boolean).join(' '));
  }
  function matchingRecipes(search) {
    const query = app.util.normalize(search);
    const score = recipe => {
      if (!query) return 0;
      const alias = recipeAlias(recipe);
      const names = [recipeDisplayName(recipe), recipeProduct(recipe)?.name, recipe.name,
        recipe.id, alias?.terms].filter(Boolean).map(app.util.normalize);
      if (names.some(name => name === query)) return 4;
      if (names.some(name => name.startsWith(query))) return 3;
      if (names.some(name => name.split(/[^a-z0-9]+/).includes(query))) return 2;
      return recipeSearchText(recipe).includes(query) ? 1 : 0;
    };
    return [...(core.state.catalog?.recipes || [])]
      .map(recipe => ({ recipe, score: score(recipe) }))
      .filter(entry => !query || entry.score > 0)
      .sort((a, b) => b.score - a.score || recipeDisplayName(a.recipe).localeCompare(recipeDisplayName(b.recipe)) || a.recipe.id.localeCompare(b.recipe.id))
      .map(entry => entry.recipe);
  }
  function recipeLabel(recipe) {
    if (app.calculatorPresentation) return app.calculatorPresentation.recipeLabel(recipe);
    const product = recipeProduct(recipe);
    const name = recipeDisplayName(recipe);
    const variants = product ? core.recipesFor(product.id) : [];
    if (variants.length <= 1) return name;
    const qualifier = recipe.craftType || recipe.name || recipe.id;
    return `${name} · ${app.util.normalize(qualifier) === app.util.normalize(name) ? recipe.id : qualifier}`;
  }
  function materialFactorLabel(value) {
    const percentage = Math.round(Math.abs(1 - Number(value)) * 100);
    return percentage ? `${value < 1 ? '−' : '+'}${percentage}% MATERIALS` : 'NO BONUS';
  }

  function craftLabel(recipe) {
    return String(recipe?.craftType || recipe?.sourceType || 'General')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Za-z])(\d+)/g, '$1 $2')
      .replace(/[_-]+/g, ' ');
  }

  function iffEntries(recipe, selectedId) {
    const bonuses = [...(recipe?.bonuses || [])];
    if (recipe?.restricted) {
      return bonuses
        .sort((a, b) => {
          if (a.id === 'br_m_grp') return -1;
          if (b.id === 'br_m_grp') return 1;
          return String(a.name || a.id).localeCompare(String(b.name || b.id));
        })
        .map(bonus => ({
          id: bonus.id,
          factor: Number(bonus.factor || 1),
          name: `${bonus.id === 'br_m_grp' ? 'BMM' : (bonus.name || bonus.id)} · AUTHORIZED IFF${Number(bonus.factor || 1) !== 1 ? ` · ${Number(bonus.factor || 1).toFixed(2)}×` : ''}`
        }));
    }

    const entries = [];
    const seen = new Set();
    const add = (id, name, factor) => { if (!id || seen.has(id)) return; seen.add(id); entries.push({ id, name, factor }); };
    const bmmFactor = core.factorFor(recipe, 'br_m_grp');
    add('br_m_grp', bmmFactor !== 1 ? `BMM · ${materialFactorLabel(bmmFactor)}` : 'BMM · NO BONUS', bmmFactor);
    add('__none__', 'NO IFF BONUS', 1);
    for (const bonus of bonuses) {
      if (bonus.id !== 'br_m_grp') add(bonus.id, `${bonus.name || bonus.id} · ${materialFactorLabel(Number(bonus.factor || 1))}`, Number(bonus.factor || 1));
    }
    if (selectedId && !seen.has(selectedId)) {
      const faction = core.state.catalog?.factions?.find(entry => entry.id === selectedId);
      add(selectedId, `${faction?.name || selectedId} · NO BONUS`, 1);
    }
    return entries;
  }

  function resolveSelection(raw) {
    const calc = { ...raw };
    const recipe = core.recipe(calc.recipeId) || (calc.search && matchingRecipes(calc.search)[0])
      || core.recipesFor(calc.productId)[0] || core.state.catalog?.recipes?.[0];
    if (!recipe) return { calc, recipe: null };
    if (recipe.id !== raw.recipeId) {
      calc.materialPrices = {};
      calc.materialPriceSources = {};
      calc.affiliationId = app.config.operations.defaultAffiliation;
    }
    const output = primaryOutput(recipe);
    calc.recipeId = recipe.id;
    calc.productId = output?.id || calc.productId;
    const iff = iffEntries(recipe, calc.affiliationId);
    if (!iff.some(entry => entry.id === calc.affiliationId)) {
      calc.affiliationId = iff.find(entry => entry.id === app.config.operations.defaultAffiliation)?.id || iff[0]?.id || '__none__';
    }
    return { calc, recipe };
  }

  function buildQuote(calc) {
    return core.buildPlan({ productId: calc.productId, recipeId: calc.recipeId, quantity: calc.quantity, affiliationId: calc.affiliationId, useInventory: false, recursive: false, routingPolicy: 'first', altSelections: {} });
  }

  function materialRows(plan) {
    return core.materialRows(plan);
  }

  const comparisonLabel = recipe => app.calculatorPresentation?.recipeLabel(recipe) || recipeLabel(recipe);
  const preciseMoney = value => value === null || value === undefined ? '—'
    : `$${Number(value).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  function comparisonResultsMarkup(comparison, calc) {
    const available = comparison.entries.filter(entry => entry.authorized);
    const missing = comparison.materials.filter(row => storedPrice(calc.materialPrices, row.id) === null).length;
    const status = comparison.complete
      ? `ALL ${available.length} AVAILABLE VARIANTS PRICED · LOWEST COST / PRODUCED UNIT HIGHLIGHTED`
      : `${missing} SHARED MATERIAL PRICE${missing === 1 ? '' : 'S'} MISSING · COMPARISON INCOMPLETE`;
    return `<p class="ops-comparison-status" role="status">${esc(status)}</p>
      <table class="ops-comparison-table"><caption class="sr-only">Recipe variants for ${esc(comparison.output.name)} using the same prices and IFF</caption>
        <thead><tr><th scope="col">VARIANT</th><th scope="col">MATERIALS</th><th scope="col">FEES</th><th scope="col">BATCH COST</th><th scope="col">OUTPUT</th><th scope="col">COST / UNIT</th><th scope="col">SELECTION</th></tr></thead>
        <tbody>${comparison.entries.map(entry => {
          const selected = entry.recipe.id === calc.recipeId;
          const best = comparison.bestIds.includes(entry.recipe.id);
          const label = comparisonLabel(entry.recipe);
          if (!entry.authorized) return `<tr class="ops-comparison-locked"><th scope="row">${esc(label)}</th><td colspan="6">UNAVAILABLE WITH SELECTED IFF</td></tr>`;
          const { plan, pricing } = entry;
          return `<tr data-comparison-recipe="${esc(entry.recipe.id)}" class="${best ? 'ops-comparison-best' : ''}${selected ? ' ops-comparison-selected' : ''}">
            <th scope="row"><strong>${esc(label)}</strong><small>${esc(materialFactorLabel(plan.rootFactor))}${best ? ' · LOWEST UNIT COST' : ''}</small></th>
            <td data-label="MATERIALS">${pricing.complete ? preciseMoney(pricing.materialCost) : '—'}${!pricing.complete ? `<small>${pricing.missingCount} PRICE${pricing.missingCount === 1 ? '' : 'S'} MISSING</small>` : ''}</td>
            <td data-label="FEES">${preciseMoney(pricing.recipeFee)}</td>
            <td data-label="BATCH COST">${preciseMoney(pricing.totalCost)}</td>
            <td data-label="OUTPUT">${fmt(plan.actualOutput)}<small>${fmt(plan.cycles)} CYCLE${plan.cycles === 1 ? '' : 'S'} · +${fmt(plan.surplus)} SURPLUS</small></td>
            <td class="ops-comparison-unit" data-label="COST / UNIT">${preciseMoney(pricing.unitCost)}</td>
            <td data-label="SELECTION"><button type="button" data-use-variant="${esc(entry.recipe.id)}" aria-label="${selected ? 'Selected' : 'Use'} ${esc(label)}"${selected ? ' disabled' : ''}>${selected ? 'SELECTED' : 'USE VARIANT'}</button></td>
          </tr>`;
        }).join('')}</tbody>
      </table>`;
  }

  function comparisonMarkup(comparison, calc, selectedRows) {
    if (!calc.comparisonOpen || comparison.entries.length < 2) return '';
    const selectedIds = new Set(selectedRows.map(row => row.id));
    const extra = comparison.materials.filter(row => !selectedIds.has(row.id));
    const faction = core.state.catalog.factions?.find(entry => entry.id === calc.affiliationId);
    const iff = calc.affiliationId === 'br_m_grp' ? 'BMM' : calc.affiliationId === '__none__' ? 'NO IFF' : faction?.name || calc.affiliationId;
    return `<section class="ops-panel ops-comparison-panel" id="opsComparisonPanel" tabindex="-1" aria-label="Recipe comparison">
      <div class="ops-panel-head"><div><strong>RECIPE COMPARISON</strong></div><small>${esc(comparison.output.name)} · ${fmt(calc.quantity)} REQUESTED · ${esc(iff)}</small></div>
      <p class="ops-comparison-note">One price per material applies to every variant. Enter an assigned value for self-mined ore in its price field; an explicit $0 is allowed. Whole batches may produce extra units. Byproducts are not credited.</p>
      ${extra.length ? `<div class="ops-comparison-prices"><strong>ADDITIONAL MATERIALS FOR OTHER VARIANTS</strong><div>${extra.map(row => {
        const price = storedPrice(calc.materialPrices, row.id);
        return `<label><span>${esc(row.name)}</span><div class="ops-price-input-wrap"><input class="ops-price-input" data-material-price="${esc(row.id)}" aria-label="${esc(row.name)} price per unit" type="number" inputmode="decimal" min="0" step="any" value="${price === null ? '' : esc(String(price))}"><span>$</span></div></label>`;
      }).join('')}</div></div>` : ''}
      <div id="opsComparisonResults">${comparisonResultsMarkup(comparison, calc)}</div>
      <p class="ops-comparison-note">Required catalysts and byproducts remain in each variant’s Recipe Notes. Alternative inputs use the same default option as the calculator.</p>
    </section>`;
  }

  function useComparisonVariant(recipeId) {
    const calc = currentState();
    const entry = core.compareRecipes(calc).entries.find(entry => entry.recipe.id === recipeId && entry.authorized);
    if (!entry) return false;
    saveState({ recipeId, productId: entry.plan.product.id, search: recipeDisplayName(entry.recipe), comparisonOpen: true }, { keepComparison: true });
    renderCalculator();
    const button = [...document.querySelectorAll('[data-use-variant]')].find(node => node.dataset.useVariant === recipeId);
    const panel = document.getElementById('opsComparisonPanel');
    panel?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function storedPrice(prices, id) {
    return core.unitPrice(prices, id);
  }

  function priceSourceLabel(calc, id) {
    const value = storedPrice(calc.materialPrices, id);
    if (value === null) return 'PRICE NOT ENTERED';
    const source = calc.materialPriceSources[id];
    const timestamp = Date.parse(source?.fetchedAt || '');
    if (source?.kind !== 'rhw' || source.price !== value || !Number.isFinite(timestamp)) return 'ENTERED PRICE';
    const snapshot = core.rhwPriceSnapshot();
    const cached = !snapshot.available || snapshot.stale || navigator.onLine === false
      || source.fetchedAt !== snapshot.fetchedAt || Date.now() - timestamp >= 600000;
    return `RHW ${source.basis === 'base-sells' ? 'SELLS' : 'BUYS'} · ${cached ? 'CACHED' : 'LIVE'} · ${new Date(timestamp).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  }

  function rhwPriceControlsMarkup() {
    const snapshot = core.rhwPriceSnapshot();
    return `<div class="ops-rhw-prices"><button type="button" id="opsLoadRhwPrices"${snapshot.available ? '' : ' disabled'}>${snapshot.stale ? 'LOAD CACHED RHW PRICES' : 'LOAD RHW PRICES'}</button><small id="opsRhwPriceStatus" role="status"></small><details><summary>Which prices are used?</summary><p>RHW sale prices for Reactor Systems and Superstructure Systems. RHW purchase prices for other inputs. Updates earlier imports and fills blanks. Manual entries stay unchanged.</p></details></div>`;
  }

  function updateRhwPriceControls() {
    const button = document.getElementById('opsLoadRhwPrices');
    if (!button) return;
    const snapshot = core.rhwPriceSnapshot();
    const cached = snapshot.stale || navigator.onLine === false;
    button.disabled = !snapshot.available;
    button.textContent = cached ? 'LOAD CACHED RHW PRICES' : 'LOAD RHW PRICES';
    const status = document.getElementById('opsRhwPriceStatus');
    if (status) status.textContent = !snapshot.available ? 'NO VERIFIED RHW INVENTORY AVAILABLE'
      : `${cached ? 'CACHED' : 'LIVE'} RHW QUOTATIONS · ${snapshot.fetchedAt ? new Date(snapshot.fetchedAt).toLocaleString('en-GB', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }) : 'TIME UNKNOWN'}`;
    const calc = currentState();
    document.querySelectorAll('[data-material-price-source]').forEach(node => {
      node.textContent = priceSourceLabel(calc, node.dataset.materialPriceSource);
    });
  }

  function loadRhwPrices() {
    const calc = currentState();
    const recipe = core.recipe(calc.recipeId);
    if (!recipe || !core.rhwPriceSnapshot().available) return false;
    const recipes = calc.comparisonOpen ? core.compareRecipes(calc).entries.filter(entry => entry.authorized).map(entry => entry.recipe) : [recipe];
    // Keep quotations for all valid inputs and open recipe variants available.
    const materials = recipes.flatMap(entry => (entry.inputs || []).flatMap(group => group.options || []));
    const result = core.importRhwPrices(calc, materials);
    saveState({ materialPrices: result.materialPrices, materialPriceSources: result.materialPriceSources });
    renderCalculator();
    app.notify?.(`${result.imported} RHW PRICES LOADED · ${result.preserved} ENTERED PRICES KEPT · ${result.missing} UNAVAILABLE`, result.missing ? 'warn' : undefined);
    document.getElementById('opsLoadRhwPrices')?.focus({ preventScroll: true });
    return result;
  }

  function materialsMarkup(rows, calc) {
    if (!rows.length) return '<div class="ops-empty good">THIS RECIPE HAS NO CONSUMED MATERIAL INPUTS</div>';
    return `<div class="ops-material-table-wrap"><table class="ops-material-table"><thead><tr><th>MATERIAL</th><th>REQUIRED</th><th>PRICE / UNIT</th><th>LINE COST</th></tr></thead><tbody>${rows.map(row => {
      const price = storedPrice(calc.materialPrices, row.id);
      return `<tr class="ops-material-row" data-material-id="${esc(row.id)}" data-required="${row.required}"><td><strong>${esc(row.name)}</strong></td><td>${fmt(row.required)}</td><td><div class="ops-price-input-wrap"><input class="ops-price-input" aria-label="${esc(row.name)} price per unit" data-material-price="${esc(row.id)}" type="number" inputmode="decimal" min="0" step="any" value="${price === null ? '' : esc(String(price))}" placeholder=""><span>$</span></div><small class="ops-material-price-source" data-material-price-source="${esc(row.id)}">${esc(priceSourceLabel(calc, row.id))}</small></td><td data-line-cost>${money(price === null ? null : row.required * price)}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function notesMarkup(plan) {
    if (!plan.catalysts?.length && !plan.byproducts?.length) return '';
    const catalysts = plan.catalysts?.length ? plan.catalysts.map(row => `${row.name} × ${fmt(row.qty)}`).join(' · ') : 'NONE';
    const byproducts = plan.byproducts?.length ? plan.byproducts.map(row => `${row.name} × ${fmt(row.qty)}`).join(' · ') : 'NONE';
    return `<details class="ops-details"><summary>RECIPE NOTES</summary><div><strong>RETAINED / NOT CONSUMED</strong><span>${esc(catalysts)}</span><strong>BYPRODUCTS / NOT CREDITED AGAINST COST</strong><span>${esc(byproducts)}</span></div></details>`;
  }

  function pricingMessage(pricing) {
    if (!pricing.complete) return `${pricing.missingCount} MATERIAL PRICE${pricing.missingCount === 1 ? '' : 'S'} STILL MISSING // ADD MATERIAL PRICES TO COMPLETE THE QUOTE`;
    return `ALL MATERIALS PRICED // ${pricing.recipeFee ? 'FIXED RECIPE FEE INCLUDED // ' : ''}SALE QUOTE READY`;
  }

  function quoteMarkup(pricing, calc, rows, actualOutput) {
    const total = pricing.complete ? money(pricing.totalCost) : `${money(pricing.knownCost)} PARTIAL`;
    return `<div class="ops-pricing-summary">
      <div class="ops-priced-state"><span>PRICE COVERAGE</span><strong id="opsPriceCoverage" class="${pricing.complete ? 'good' : 'warn'}">${pricing.pricedCount} / ${rows.length} MATERIALS</strong></div>
      <div class="ops-pricing-flow">
        <section class="ops-flow-card ops-flow-cost"><small>01 · FULL BUILD COST</small><strong id="opsTotalCost">${total}</strong><span>TOTAL BUILD COST</span><div><em>COST / PRODUCED ITEM</em><b id="opsUnitCost">${money(pricing.unitCost)}</b></div></section>
        <div class="ops-flow-arrow" aria-hidden="true">›</div>
        <label class="ops-flow-card ops-flow-margin"><small>02 · TARGET PROFIT MARGIN</small><div class="ops-margin-input"><input id="opsMargin" type="number" inputmode="decimal" min="0" max="95" step="1" value="${esc(String(calc.marginPercent))}"><span>%</span></div><strong id="opsMarginLabel">${calc.marginPercent}% MARGIN</strong><p>PROFIT AS SHARE OF SELL PRICE</p></label>
        <div class="ops-flow-arrow" aria-hidden="true">›</div>
        <section class="ops-flow-card ops-flow-sell"><small>03 · RECOMMENDED SALE</small><strong id="opsSellUnit">${money(pricing.sellPerUnit)}</strong><span>SELL PRICE / ITEM</span><div><em>FOR ${fmt(actualOutput)} PRODUCED</em><b>RHW QUOTE</b></div></section>
      </div>
      <div class="ops-profit-strip">
        <div><small>PROFIT / ITEM</small><strong id="opsProfitUnit">${money(pricing.profitUnit)}</strong></div>
        <div><small>TOTAL PROFIT</small><strong id="opsProfit">${money(pricing.profit)}</strong></div>
        <div class="ops-revenue-line"><small>TOTAL REVENUE // ${fmt(actualOutput)} PRODUCED</small><strong id="opsRevenue">${money(pricing.revenue)}</strong></div>
      </div>
      <div id="opsPricingWarning" class="ops-cost-note ${pricing.complete ? 'good' : 'warn'}">${pricingMessage(pricing)}</div>
      <button type="button" id="opsCompletePrices"${pricing.complete ? ' hidden' : ''}>COMPLETE MISSING PRICES</button>
    </div>`;
  }

  function recipePickerMarkup(recipe) {
    return `<div class="comms-field ops-wide ops-recipe-picker" id="opsRecipePicker">
      <label for="opsRecipeSearch" id="opsRecipeLabel">RECIPE OR VARIANT</label>
      <div class="ops-recipe-control">
        <input id="opsRecipeSearch" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="opsRecipeMatches" aria-describedby="opsRecipeHint" value="${esc(recipeLabel(recipe))}" placeholder="Search by name or recipe ID" autocomplete="off" spellcheck="false">
        <button type="button" id="opsRecipeToggle" tabindex="-1" aria-label="Browse recipes" aria-controls="opsRecipeMatches">⌄</button>
        <div class="ops-recipe-results" id="opsRecipeResults" hidden>
          <div role="listbox" id="opsRecipeMatches" aria-labelledby="opsRecipeLabel"></div>
          <p role="status" class="ops-no-match" hidden>No matching recipe</p>
        </div>
      </div>
      <small id="opsRecipeHint">Search by name or recipe ID · ${esc(craftLabel(recipe))}${recipe.restricted ? ' · Authorized IFF required' : ''}</small>
    </div>`;
  }

  function bindRecipePicker(recipe) {
    const picker = document.getElementById('opsRecipePicker');
    if (!picker) return;
    const input = picker.querySelector('#opsRecipeSearch');
    const results = picker.querySelector('#opsRecipeResults');
    const list = picker.querySelector('#opsRecipeMatches');
    const empty = picker.querySelector('.ops-no-match');
    let matches = [];
    let highlighted = -1;

    function showResults(query) {
      matches = matchingRecipes(query);
      highlighted = -1;
      list.innerHTML = matches.map((candidate, index) => `<div role="option" id="opsRecipeOption-${index}" data-recipe-option="${esc(candidate.id)}" aria-selected="${candidate.id === recipe.id}">${esc(recipeLabel(candidate))}</div>`).join('');
      list.scrollTop = 0;
      empty.hidden = matches.length > 0;
      results.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      input.removeAttribute('aria-activedescendant');
    }

    function closeResults() {
      results.hidden = true;
      input.value = recipeLabel(recipe);
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function choose(id) {
      const selected = core.recipe(id);
      if (!selected) return;
      if (id === recipe.id) { closeResults(); return; }
      clearTimeout(rerenderTimer);
      saveState({ recipeId: id, productId: primaryOutput(selected)?.id || currentState().productId, search: '' });
      renderCalculator();
      document.getElementById('opsRecipeSearch')?.focus({ preventScroll: true });
    }

    input.addEventListener('input', () => showResults(input.value));
    input.addEventListener('click', () => {
      if (!results.hidden) return;
      showResults('');
      input.select();
    });
    input.addEventListener('focus', () => input.select());
    input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape' && !results.hidden) { event.preventDefault(); closeResults(); return; }
      if (event.key === 'Enter' && !results.hidden) {
        event.preventDefault();
        choose(matches[Math.max(0, highlighted)]?.id);
        return;
      }
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      if (results.hidden) showResults('');
      if (!matches.length) return;
      const previous = list.children[highlighted];
      if (previous) previous.setAttribute('aria-selected', 'false');
      if (highlighted === -1) list.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
      const next = event.key === 'ArrowDown' ? highlighted + 1 : highlighted === -1 ? matches.length - 1 : highlighted - 1;
      highlighted = Math.min(matches.length - 1, Math.max(0, next));
      const option = list.children[highlighted];
      input.setAttribute('aria-activedescendant', option.id);
      option.setAttribute('aria-selected', 'true');
      option.scrollIntoView({ block: 'nearest' });
    });
    picker.querySelector('#opsRecipeToggle').addEventListener('click', () => {
      input.focus();
      if (results.hidden) { showResults(''); input.select(); }
      else closeResults();
    });
    results.addEventListener('mousedown', event => { if (event.target.closest('[data-recipe-option]')) event.preventDefault(); });
    results.addEventListener('click', event => {
      const option = event.target.closest('[data-recipe-option]');
      if (option) choose(option.dataset.recipeOption);
    });
    picker.addEventListener('focusout', event => { if (!picker.contains(event.relatedTarget)) closeResults(); });
  }

  function renderCalculator() {
    const mount = document.getElementById('operationsCalculatorMount');
    const catalog = core.state.catalog;
    if (!mount || !catalog) return;

    const resolved = resolveSelection(currentState());
    const calc = resolved.calc;
    saveState(calc);
    const recipe = resolved.recipe;
    if (!recipe) { mount.innerHTML = '<div class="ops-empty danger">NO RECIPE AVAILABLE</div>'; return; }
    let plan;
    try { plan = buildQuote(calc); }
    catch (error) { mount.innerHTML = `<div class="ops-empty danger">CALCULATION FAILED<small>${esc(error.message)}</small></div>`; return; }

    core.state.currentPlan = plan;
    const rows = materialRows(plan);
    const comparison = core.compareRecipes(calc);
    const pricing = core.priceQuote(rows, calc, plan);
    const iff = iffEntries(recipe, calc.affiliationId);
    const outputPerCycle = Math.max(1, Number(plan.tree?.outputPerCycle) || Number(primaryOutput(recipe)?.qty) || 1);
    const iffHint = recipe.restricted ? 'RESTRICTED RECIPE // ONLY AUTHORIZED IFF PROFILES ARE SHOWN' : 'BMM IS PRESELECTED FOR RHW';

    mount.className = 'operations-calculator';
    mount.innerHTML = `<div class="operations-layout-simple">
      <section class="ops-panel ops-setup-panel">
        <div class="ops-panel-head"><div><span>01</span><strong>RECIPE</strong></div></div>
        <div class="ops-form-grid">
          ${recipePickerMarkup(recipe)}
          <label class="comms-field"><span>OUTPUT QUANTITY</span><div class="ops-quantity-control"><button type="button" data-ops-quantity="-1" aria-label="Decrease output quantity">−</button><input id="opsQuantity" aria-label="Output quantity" type="number" inputmode="numeric" min="1" step="1" value="${calc.quantity}"><button type="button" data-ops-quantity="1" aria-label="Increase output quantity">+</button></div></label>
          <label class="comms-field"><span>AFFILIATION / IFF</span><select id="opsAffiliation">${iff.map(entry => `<option value="${esc(entry.id)}"${entry.id === calc.affiliationId ? ' selected' : ''}>${esc(entry.name)}</option>`).join('')}</select><small>${esc(iffHint)}</small></label>
        </div>
        ${rhwPriceControlsMarkup()}
        ${outputPerCycle === 1 && plan.cycles === 1 && plan.actualOutput === 1
          ? '<p class="ops-single-output">1 unit in 1 production cycle</p>' : ''}
        <div class="ops-recipe-meta"${outputPerCycle === 1 && plan.cycles === 1 && plan.actualOutput === 1 ? ' hidden' : ''}><div><small>OUTPUT / CYCLE</small><strong>${fmt(outputPerCycle)}</strong></div><div><small>CYCLES</small><strong>${fmt(plan.cycles)}</strong></div><div><small>ACTUAL OUTPUT</small><strong>${fmt(plan.actualOutput)}</strong></div></div>
        ${comparison.entries.length > 1 ? `<button type="button" id="opsCompareToggle" aria-expanded="${calc.comparisonOpen}"${calc.comparisonOpen ? ' aria-controls="opsComparisonPanel"' : ''}>${calc.comparisonOpen ? 'CLOSE COMPARISON' : `COMPARE ${comparison.entries.length} VARIANTS`}</button>` : ''}

        <nav class="ops-mobile-jumps" aria-label="Calculator sections"><button type="button" data-ops-jump="opsMaterialPanel">ENTER MATERIAL PRICES</button><button type="button" data-ops-jump="opsQuotePanel">VIEW FULL QUOTE</button></nav>
      </section>
      <section class="ops-panel ops-cost-panel" id="opsMaterialPanel"><div class="ops-panel-head"><div><span>02</span><strong>MATERIAL COST</strong></div><small>ENTER YOUR UNIT PRICES</small></div>
        <div class="ops-quote-summary" role="group" aria-label="Prices per produced unit"><div><small>Cost / unit</small><strong id="opsMobileUnitCost">${money(pricing.unitCost)}</strong></div><div><small>Sale / unit</small><strong id="opsMobileSellUnit">${money(pricing.sellPerUnit)}</strong></div><div><small>Profit / unit</small><strong id="opsMobileProfit">${money(pricing.profitUnit)}</strong></div></div>
        ${materialsMarkup(rows, calc)}${plan.recipeFeeTotal ? `<div class="ops-recipe-fee"><div><small>FIXED RECIPE FEE · INCLUDED IN QUOTE</small><strong>${money(plan.recipeFeePerCycle)} / CYCLE × ${fmt(plan.cycles)}</strong></div><b>${money(plan.recipeFeeTotal)}</b></div>` : ''}<div class="ops-price-memory">Prices apply to this calculation. Save a price profile to reuse them.</div>${notesMarkup(plan)}<button class="ops-mobile-quote-jump" type="button" data-ops-jump="opsQuotePanel">VIEW UPDATED QUOTE</button></section>
      <section class="ops-panel ops-quote-panel" id="opsQuotePanel"><div class="ops-panel-head"><div><span>03</span><strong>PRICE CALCULATION</strong></div><small>COST → MARGIN → SELL PRICE</small></div>${quoteMarkup(pricing, calc, rows, plan.actualOutput)}</section>
      ${comparisonMarkup(comparison, calc, rows)}
    </div>`;
    bindRecipePicker(recipe);
    bindCalculator(plan, rows);
    updateRhwPriceControls();
    app.rendered?.('calculator');
  }

  function scheduleRender(patch) {
    saveState(patch);
    clearTimeout(rerenderTimer);
    rerenderTimer = setTimeout(renderCalculator, 45);
  }

  function updatePricing(plan, rows) {
    const calc = currentState();
    const pricing = core.priceQuote(rows, calc, plan);
    document.querySelectorAll('.ops-material-row').forEach(row => {
      const id = row.dataset.materialId || '';
      const required = num(row.dataset.required);
      const price = storedPrice(calc.materialPrices, id);
      const target = row.querySelector('[data-line-cost]');
      if (target) target.textContent = money(price === null ? null : required * price);
    });
    const write = (id, value) => { const target = document.getElementById(id); if (target) target.textContent = value; };
    write('opsPriceCoverage', `${pricing.pricedCount} / ${rows.length} MATERIALS`);
    const coverage = document.getElementById('opsPriceCoverage'); if (coverage) coverage.className = pricing.complete ? 'good' : 'warn';
    write('opsTotalCost', pricing.complete ? money(pricing.totalCost) : `${money(pricing.knownCost)} PARTIAL`);
    write('opsUnitCost', money(pricing.unitCost));
    write('opsMarginLabel', `${calc.marginPercent}% MARGIN`);
    write('opsSellUnit', money(pricing.sellPerUnit));
    write('opsMobileSellUnit', money(pricing.sellPerUnit));
    write('opsMobileUnitCost', money(pricing.unitCost));
    write('opsMobileProfit', money(pricing.profitUnit));
    write('opsProfitUnit', money(pricing.profitUnit));
    write('opsProfit', money(pricing.profit));
    write('opsRevenue', money(pricing.revenue));
    const warning = document.getElementById('opsPricingWarning');
    const completePrices = document.getElementById('opsCompletePrices');
    if (completePrices) completePrices.hidden = pricing.complete;
    if (warning) {
      warning.className = `ops-cost-note ${pricing.complete ? 'good' : 'warn'}`;
      warning.textContent = pricingMessage(pricing);
    }
    const comparison = document.getElementById('opsComparisonResults');
    if (comparison) comparison.innerHTML = comparisonResultsMarkup(core.compareRecipes(calc), calc);
    updateRhwPriceControls();
    app.rendered?.('pricing');
  }

  function bindCalculator(plan, rows) {
    document.getElementById('opsLoadRhwPrices')?.addEventListener('click', loadRhwPrices);
    document.getElementById('opsCompareToggle')?.addEventListener('click', () => {
      const open = !currentState().comparisonOpen;
      saveState({ comparisonOpen: open });
      renderCalculator();
      const target = document.getElementById(open ? 'opsComparisonPanel' : 'opsCompareToggle');
      target?.focus({ preventScroll: true });
      if (open) target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    document.getElementById('opsComparisonResults')?.addEventListener('click', event => {
      const button = event.target.closest('[data-use-variant]');
      if (button) useComparisonVariant(button.dataset.useVariant);
    });
    document.getElementById('opsCompletePrices')?.addEventListener('click', () => {
      const missing = [...document.querySelectorAll('[data-material-price]')].find(input => input.value.trim() === '');
      if (!missing) return;
      missing.scrollIntoView({ behavior: 'smooth', block: 'center' });
      missing.focus({ preventScroll: true });
    });
    document.getElementById('opsQuantity')?.addEventListener('change', event => scheduleRender({ quantity: Math.max(1, Math.floor(num(event.target.value, 1))) }));
    document.querySelectorAll('[data-ops-quantity]').forEach(button => button.addEventListener('click', () => {
      const input = document.getElementById('opsQuantity');
      const next = Math.max(1, Math.floor(num(input?.value, 1)) + num(button.dataset.opsQuantity));
      scheduleRender({ quantity: next });
    }));
    document.querySelectorAll('[data-ops-jump]').forEach(button => button.addEventListener('click', () => {
      document.getElementById(button.dataset.opsJump)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    document.getElementById('opsAffiliation')?.addEventListener('change', event => scheduleRender({ affiliationId: event.target.value }));
    document.querySelectorAll('[data-material-price]').forEach(input => input.addEventListener('input', event => {
      const calc = currentState(); const prices = { ...calc.materialPrices }; const key = event.target.dataset.materialPrice;
      if (event.target.value === '') delete prices[key]; else prices[key] = Math.max(0, num(event.target.value));
      const sources = { ...calc.materialPriceSources }; delete sources[key];
      saveState({ materialPrices: prices, materialPriceSources: sources }); updatePricing(plan, rows);
    }));
    document.getElementById('opsMargin')?.addEventListener('input', event => {
      if (event.target.value === '') return;
      const value = clampMargin(event.target.value);
      event.target.value = String(value);
      saveState({ marginPercent: value });
      updatePricing(plan, rows);
    });

  }

  function openTarget(productId, quantity = 1) {
    const recipe = core.recipesFor(productId)[0]; const product = core.product(productId);
    if (!recipe) return;
    openSelection({ productId, recipeId: recipe.id, quantity, affiliationId: app.config.operations.defaultAffiliation, productName: recipeDisplayName(recipe) || product?.name || '' });
  }

  function openSelection(selection = {}) {
    const recipe = core.recipe(selection.recipeId) || core.recipesFor(selection.productId)[0];
    const product = core.product(selection.productId);
    if (!recipe) return;
    const requestedSearch = selection.productName || recipeDisplayName(recipe) || product?.name || '';
    // A shortcut already identifies the exact recipe. A display label with
    // different quotes/hyphens must not turn it into an empty text search.
    const search = matchingRecipes(requestedSearch).some(entry => entry.id === recipe.id)
      ? requestedSearch : recipeDisplayName(recipe) || recipe.id;
    saveState({
      productId: selection.productId,
      recipeId: recipe.id,
      quantity: Math.max(1, Math.floor(num(selection.quantity, 1))),
      affiliationId: selection.affiliationId || app.config.operations.defaultAffiliation,
      search
    });
    app.navigate('operations', 'calculator'); renderCalculator();
  }

  function activate(node, { updateRoute = true } = {}) {
    const valid = NODES.some(([key]) => key === node) ? node : 'calculator';
    app.state.operationsNode = valid;
    app.store.set(app.config.storageKeys.operationsNode, valid);
    document.body.dataset.operationsNode = valid;
    document.querySelectorAll('[data-operations-node]').forEach(button => {
      const active = button.dataset.operationsNode === valid;
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.querySelectorAll('[data-operations-panel]').forEach(panel => { panel.hidden = panel.dataset.operationsPanel !== valid; });
    const heading = document.querySelector('.operations-heading h2');
    const subheading = document.querySelector('.operations-heading p');
    if (heading) heading.textContent = 'ITEM CALCULATOR';
    if (subheading) subheading.textContent = 'RECIPE LOOKUP // IFF MATERIAL REQUIREMENTS // BUILD COST // SALE PRICE';
    app.setActiveNode('CALCULATOR / ITEM CALCULATOR');
    if (updateRoute && app.state.activeWorkspace === 'operations') app.route.write('operations', valid);
    if (core.state.catalog) renderCalculator();
    app.lifecycle.emit('calculator:activated', { node: valid });
  }

  async function init() {
    const workspace = document.getElementById('workspaceOperations');
    if (!workspace || document.getElementById('operationsNodeNav')) return;
    app.lifecycle.emit('calculator:before-init');
    workspace.innerHTML = workspaceMarkup();
    document.getElementById('operationsNodeNav')?.addEventListener('click', event => {
      const button = event.target.closest('[data-operations-node]');
      if (button) app.navigate('operations', button.dataset.operationsNode);
    });
    app.state.calculator = { ...currentState(), ...(app.store.get(app.config.storageKeys.calculatorState, {}) || {}) };
    try {
      const catalog = await core.loadCatalog();
      const status = document.getElementById('operationsStatus');
      if (status) { status.textContent = `${fmt(catalog.meta.recipeCount)} RECIPES // COSTING READY`; status.dataset.tone = 'good'; }
      renderCalculator();
    } catch (error) {
      const mount = document.getElementById('operationsCalculatorMount');
      const status = document.getElementById('operationsStatus');
      if (mount) mount.innerHTML = `<div class="ops-empty danger">RECIPE DATABASE FAILED TO LOAD<small>${esc(error.message)}</small></div>`;
      if (status) { status.textContent = 'RECIPE DATABASE ERROR'; status.dataset.tone = 'danger'; }
      throw error;
    }
    app.lifecycle.emit('calculator:ready');
  }

  window.addEventListener?.('rhw:telemetry', updateRhwPriceControls);
  window.addEventListener?.('online', updateRhwPriceControls);
  window.addEventListener?.('offline', updateRhwPriceControls);
  app.operations = { init, activate, openTarget, openSelection, renderCalculator, matchingRecipes, useComparisonVariant, loadRhwPrices, nodes: NODES, recipeAliases: RECIPE_ALIASES };
})();
