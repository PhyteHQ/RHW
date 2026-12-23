/* Daily POB briefing: verified supplies, material coverage and the next tasks. */
(function initPobOverview() {
  'use strict';
  const app = window.RHWV4;
  if (!app?.command || app.pobOverview) return;
  let unsubscribe;
  const esc = value => app.util.escape(value);
  const phone = window.matchMedia?.('(max-width: 760px)');

  function mount() {
    const status = document.getElementById('inventoryStatusPanel');
    if (!status) return;
    let briefing = document.getElementById('commandBriefing');
    if (!briefing) {
      briefing = document.createElement('section');
      briefing.id = 'commandBriefing';
      briefing.className = 'command-briefing';
      briefing.setAttribute('aria-label', 'POB at a glance');
      const plan = document.createElement('details');
      plan.id = 'overviewPlan';
      plan.innerHTML = `<summary class="overview-section-head" id="overviewNextTitle"><span>Next steps</span><span id="overviewTaskCount"></span></summary>
      <section class="overview-next" aria-labelledby="overviewNextTitle">
        <p class="queue-priority">Station supplies first, then blocked recipes, low coverage and shipbuilding, then reserves. Ranked by need, independent of profit.</p>
        <div id="overviewNextActions" class="overview-next-actions"></div>
        <button type="button" id="overviewMoreTasks" aria-expanded="false" aria-controls="overviewNextActions" hidden></button>
      </section><div class="overview-station"><div class="overview-operations" id="overviewOperations"></div></div>`;
      status.prepend(briefing);
      status.append(plan);
      const supplies = status.querySelector('.maintenance-panel');
      const exports = status.querySelector('.export-panel');
      if (exports) {
        briefing.prepend(exports);
        exports.querySelector('.alert-title').insertAdjacentHTML('beforeend',
          '<button type="button" id="quickPriceCheck" class="overview-history-shortcut">Price Check<svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" fill="none" stroke-width="1.5"><path d="M3 13 13 3M5 3h8v8"/></svg></button>');
        document.getElementById('quickPriceCheck').addEventListener('click', () => app.navigate('pricecheck', 'routes'));
        exports.insertAdjacentHTML('beforeend', `<div class="export-next" id="exportNext" aria-live="polite" aria-atomic="true" hidden>
          <div class="foundry-art" aria-hidden="true"></div>
          <div class="batch-copy"><small></small><strong></strong><span></span></div>
          <button type="button" class="overview-history-shortcut" data-load-plan hidden>Plan delivery</button>
        </div>`);
        exports.addEventListener('click', event => {
          const choice = event.target.closest('[data-export-preview]');
          if (choice) showExport(choice.getAttribute('aria-pressed') === 'true' ? '' : choice.dataset.exportPreview);
        });
      }
      if (supplies) {
        const ships = status.querySelector('.ship-stock-panel');
        if (ships) briefing.append(ships);
        briefing.append(supplies);
        const head = supplies.querySelector('.alert-title');
        head.querySelector('span').textContent = 'Facility supplies';
        head.insertAdjacentHTML('beforeend', '<small id="stockChangeLegend" hidden></small>');
        const details = document.createElement('button');
        details.type = 'button';
        details.id = 'supplyReadout';
        details.setAttribute('aria-controls', 'maintenanceList');
        details.setAttribute('aria-expanded', 'false');
        details.setAttribute('aria-label', 'Details about capacity limits and production forecasts');
        details.textContent = 'Details';
        details.addEventListener('click', () => {
          details.setAttribute('aria-expanded', String(details.getAttribute('aria-expanded') !== 'true'));
        });
        head.appendChild(details);
        const population = document.getElementById('rhwPopulation');
        if (population) {
          const edit = document.createElement('button');
          edit.id = 'quickPopulation';
          edit.className = 'overview-history-shortcut';
          edit.type = 'button';
          edit.textContent = 'Set population';
          edit.setAttribute('aria-controls', population.id);
          edit.addEventListener('click', () => {
            population.open = true;
            population.querySelector('summary').focus();
          });
          head.appendChild(edit);
        }
      }
      const controls = document.createElement('div');
      controls.id = 'overviewControlsHost';
      briefing.insertAdjacentElement('afterend', controls);
      document.getElementById('overviewMoreTasks').addEventListener('click', event => {
        const button = event.currentTarget;
        button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'));
        render();
      });
      plan.addEventListener('click', event => {
        const button = event.target.closest('[data-overview-node]');
        if (!button) return;
        app.navigate('command', button.dataset.overviewNode);
        requestAnimationFrame(() => {
          const panel = document.querySelector(`[data-command-panel="${button.dataset.overviewNode}"]`);
          panel?.scrollIntoView({ block: 'start', behavior: 'instant' });
          panel?.querySelector('button,input')?.focus({ preventScroll: true });
        });
      });
      app.workspaceUi.installAlertDeepLinks(document.getElementById('overviewNextActions'));
      phone?.addEventListener('change', render);
    }
    // Keep visual, reading and keyboard order identical at every screen width.
    // Full-width sections replace independent columns of unrelated heights.
    const stocks = status.querySelector('.summary-grid');
    if (stocks && stocks.dataset.ordered !== 'true') {
      const panels = ['smelter-panel', 'base-production-panel', 'reserve-panel'].map(name => stocks.querySelector(`.${name}`)).filter(Boolean);
      if (panels.length === 3) { stocks.replaceChildren(...panels); stocks.dataset.ordered = 'true'; }
    }
    placeControls();
  }

  // The image selects an inline batch preview. Product names and route
  // buttons keep their existing Production and Trade Desk destinations.
  function showExport(id) {
    const next = document.getElementById('exportNext');
    if (!next) return;
    const buttons = [...document.querySelectorAll('#exportList [data-export-preview]')];
    const activeId = id ?? next.dataset.recipe;
    const selected = buttons.find(button => button.dataset.exportPreview === activeId);
    next.hidden = !selected;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button === selected));
    if (!selected) { delete next.dataset.recipe; return; }
    const key = selected.dataset.exportPreview;
    const recipe = window.productionRecipes().find(entry => entry.recipeId === key);
    const analysis = recipe && window.analyzeRecipe(recipe, window.telemetrySnapshot().available);
    const input = analysis?.bottleneck;
    const complete = input && analysis.possibleCycles !== null && analysis.nextCycleGap > 0;
    const other = complete ? analysis.ingredientData.filter(i => i !== input && i.nextCycleGap > 0).length : 0;
    const headline = complete ? `${app.util.number(analysis.nextCycleGap)} ${input.displayName}` : 'Material coverage unknown';
    const additional = other ? ` · ${other} more ${other === 1 ? 'input' : 'inputs'} short` : '';
    const coverage = !complete ? 'Batch coverage' : analysis.possibleCycles === 0 ? 'First batch · Still needed'
      : `${app.util.number(analysis.possibleCycles)} ${analysis.possibleCycles === 1 ? 'batch' : 'batches'} covered · Still needed for batch ${app.util.number(analysis.possibleCycles + 1)}`;
    const reason = complete
      ? `${recipe.product}${additional}`
      : `${selected.dataset.exportName} · ${recipe ? 'Missing stock data' : 'Recipe unavailable'}`;
    next.dataset.recipe = key;
    next.dataset.ingredient = input?.name?.toLowerCase() || '';
    const load = next.querySelector('[data-load-plan]');
    load.hidden = !complete;
    load.dataset.loadPlan = input?.name || '';
    load.dataset.loadGoal = recipe?.product || '';
    const title = next.querySelector('strong');
    const copy = next.querySelector('span');
    const status = next.querySelector('small');
    if (status.textContent !== coverage) status.textContent = coverage;
    if (title.textContent !== headline) title.textContent = headline;
    if (copy.textContent !== reason) copy.textContent = reason;
  }

  function placeControls() {
    const deck = document.getElementById('commandControlDeck');
    const home = document.getElementById('overviewControlsHost');
    const nodeHost = document.getElementById('commandNodeHost');
    if (!deck || !home || !nodeHost) return;
    if (app.state.commandNode === 'inventory' && app.state.inventoryView === 'status') {
      if (deck.parentElement !== home) home.appendChild(deck);
    } else if (deck.parentElement !== nodeHost.parentElement) nodeHost.insertAdjacentElement('beforebegin', deck);
  }

  function renderOperations() {
    const snapshot = window.telemetrySnapshot();
    const known = snapshot.available;
    const production = known ? app.command.productionAnalysis().filter(entry => !entry.recipe?.planned) : [];
    const moduleCount = (app.production?.modules?.() || DASHBOARD_CONFIG.productionModules || []).filter(entry => !entry.planned).length;
    const covered = production.filter(entry => entry.possibleCycles !== null && entry.possibleCycles >= 1).length;
    const complete = moduleCount > 0 && production.length === moduleCount && production.every(entry => entry.possibleCycles !== null);
    const blocked = production.filter(entry => entry.possibleCycles === 0);
    const first = blocked[0] || production.find(entry => entry.cardState === 'low');
    const coverageKnown = known && complete;
    const productionValue = coverageKnown || known && production.some(p => p.possibleCycles !== null)
      ? `${covered} / ${moduleCount} supplied` : 'Coverage unknown';
    const productionDetail = !known ? 'Waiting for stock data' : !complete ? `${blocked.length} blocked · ${moduleCount - covered - blocked.length} unknown` : first
      ? `${first.recipe.product}: ${first.bottleneck?.displayName || first.bottleneck?.name || 'input needed'}`
      : 'Recipe inputs checked separately · Hydro planned';
    const yard = known ? app.shipyard?.analyze() : null;
    const ships = known ? app.inventoryModel?.ships() || [] : [];
    const reportedShips = ships.filter(entry => entry.stock !== null);
    const shipCount = reportedShips.reduce((sum, entry) => sum + entry.stock, 0);
    const archon = reportedShips.find(entry => entry.hull.key === 'archon');
    const yardValue = !known || !reportedShips.length ? 'Ship stock unknown' : `${app.util.number(shipCount)} in stock`;
    const yardDetail = yard?.buildable !== null && yard?.buildable !== undefined
      ? `${archon?.stock > 0 ? `${app.util.number(archon.stock)} Archon in stock · ` : ''}Material for ${app.util.number(yard.buildable)} ${yard.hull.label}`
      : 'Open hulls and requirements';
    const meter = coverageKnown ? `<span class="overview-coverage-meter" aria-hidden="true" style="--segment:${360 / moduleCount}deg;--coverage:${360 * covered / moduleCount}deg">
      <strong>${covered}<span> / ${moduleCount}</span></strong><small>Supplied</small>
    </span>` : '';
    const productionStatus = coverageKnown && blocked.length
      ? `${blocked.length} ${blocked.length === 1 ? 'recipe needs' : 'recipes need'} inputs`
      : coverageKnown ? 'Next batches covered' : productionValue;
    const markup = `<button type="button" class="overview-operation overview-production" data-overview-node="production" data-state="${!coverageKnown ? 'waiting' : blocked.length ? 'advisory' : 'ok'}" aria-label="Production. ${esc(productionValue)}. ${esc(productionDetail)}">
      ${meter}<span class="overview-operation-copy"><span class="overview-operation-label">Production</span><strong>${productionStatus}</strong><small>${esc(productionDetail)}</small></span><span class="overview-operation-arrow" aria-hidden="true"></span>
    </button><button type="button" class="overview-operation overview-shipyard" data-overview-node="shipyard">
      <span class="overview-operation-label">Shipyard</span><strong>${esc(yardValue)}</strong><small>${esc(yardDetail)}</small><span class="overview-operation-arrow" aria-hidden="true"></span>
    </button>`;
    const target = document.getElementById('overviewOperations');
    if (target && target.innerHTML !== markup) target.innerHTML = markup;
  }

  function render() {
    const target = document.getElementById('overviewNextActions');
    if (!target) return;
    const snapshot = window.telemetrySnapshot();
    const actions = app.command.priorityActions();
    const more = document.getElementById('overviewMoreTasks');
    const expanded = more.getAttribute('aria-expanded') === 'true';
    const status = document.getElementById('inventoryStatusPanel');
    const quick = status?.classList.contains('is-quick');
    const plan = document.getElementById('overviewPlan');
    if (plan && plan.dataset.mode !== (quick ? 'quick' : 'full')) {
      plan.dataset.mode = quick ? 'quick' : 'full';
      const briefing = document.getElementById('commandBriefing');
      const ships = briefing.querySelector('.ship-stock-panel');
      (quick ? briefing : status).append(plan);
      if (ships) {
        if (quick) briefing.append(ships);
        else briefing.querySelector('.export-panel')?.after(ships);
      }
      plan.open = quick;
    }
    const limit = phone?.matches || quick ? 1 : 3;
    const shown = expanded ? actions : actions.slice(0, limit);
    const unknownStock = snapshot.available && window.operationalItems().some(item => window.firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']) === null);
    const signature = JSON.stringify({ shown, available: snapshot.available, unknownStock });
    if (target.dataset.signature !== signature) {
      target.innerHTML = shown.length ? shown.map(app.command.priorityMarkup).join('')
        : !snapshot.available ? '<div class="overview-clear overview-incomplete"><strong>Waiting for stock data</strong></div>'
        : `<div class="overview-clear${unknownStock ? ' overview-incomplete' : ''}"><strong>${unknownStock ? 'No known shortages' : 'Supplies and stock look good'}</strong><span>${unknownStock ? 'Some stock levels are unknown. Check the full inventory.' : 'No monitored threshold needs attention.'}</span></div>`;
      target.dataset.signature = signature;
    }
    document.getElementById('overviewTaskCount').textContent = !snapshot.available ? 'Stock unknown' : `${actions.length} ${actions.length === 1 ? 'task' : 'tasks'}`;
    const shortcut = document.getElementById('overviewQueueShortcut');
    if (shortcut) {
      const risks = actions.filter(action => action.state === 'critical');
      shortcut.textContent = risks.length ? `${risks.length} ${risks.length === 1 ? 'risk' : 'risks'} ↓`
        : actions.length ? `${actions.length} ${actions.length === 1 ? 'task' : 'tasks'} ↓` : 'Next steps';
      shortcut.classList.toggle('urgent', !!risks.length);
      shortcut.title = risks.length ? `Supply risk · ${risks.map(action => action.title).join(', ')}` : 'Go to next steps';
    }
    const remaining = actions.length - limit;
    more.hidden = remaining <= 0;
    more.textContent = expanded ? 'Show fewer tasks' : `Show ${remaining} more ${remaining === 1 ? 'task' : 'tasks'}`;
    renderOperations();
    placeControls();
  }

  function install() {
    mount(); render();
    unsubscribe?.();
    unsubscribe = app.onUiUpdate(render);
  }
  app.lifecycle.on('command:ready', 'pob-overview', 60, install);
  app.lifecycle.on('command:activated', 'pob-overview', 60, () => { placeControls(); render(); });
  app.lifecycle.on('inventory:view', 'pob-overview', 60, placeControls);
  app.lifecycle.on('catalog:loaded', 'pob-overview', 65, render);
  app.pobOverview = { render, mount, placeControls, showExport };
})();
