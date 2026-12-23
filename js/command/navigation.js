/* ==========================================================================
   RHW WEB APP · V4.0 COMMAND
   COMMAND navigation, executive overview, priority actions and inventory views.
   ========================================================================== */
(function initRhwV4Command() {
  'use strict';
  const app = window.RHWV4;
  if (!app) return;

  const NODES = Object.freeze([
    ['inventory', 'INVENTORY', 'STOCK + MANIFEST'],
    ['shipyard', 'SHIPYARD', 'SHIPS + MATERIALS'],
    ['production', 'PRODUCTION', 'RECIPE CONTROL'],
    ['logistics', 'LOGISTICS', 'REMOTE SUPPLY']
  ]);

  function nodeButtons() {
    return NODES.map(([key, label, sub]) => `<button type="button" data-command-node="${key}"><span>${label}</span><small>${sub}</small></button>`).join('');
  }

  function overviewMarkup() {
    return `<section class="command-overview-panel">
      <div class="command-overview-heading">
        <div><span>COMMAND / OVERVIEW</span><h2>EXECUTIVE STATUS BOARD</h2><p>FACILITY READINESS // BOTTLENECKS // PRIORITY ACTIONS</p></div>
        <div class="command-overview-live"><i></i> LIVE TELEMETRY</div>
      </div>
      <div class="command-overview-grid">
        <button type="button" class="command-overview-card" data-command-jump="inventory" data-state="waiting"><small>INVENTORY HEALTH</small><strong id="v40OverviewInventory">SCANNING</strong><span id="v40OverviewInventoryMeta">AWAITING STATUS</span></button>
        <button type="button" class="command-overview-card" data-command-jump="shipyard" data-state="waiting"><small>SHIPYARD</small><strong id="v40OverviewShipyard">SCANNING</strong><span id="v40OverviewShipyardMeta">AWAITING YARD CONTROL</span></button>
        <button type="button" class="command-overview-card" data-command-jump="production" data-state="waiting"><small>PRODUCTION FLOOR</small><strong id="v40OverviewProduction">SCANNING</strong><span id="v40OverviewProductionMeta">AWAITING MODULE DATA</span></button>
        <button type="button" class="command-overview-card" data-command-jump="logistics" data-state="waiting"><small>REMOTE LOGISTICS</small><strong id="v40OverviewLogistics">SCANNING</strong><span id="v40OverviewLogisticsMeta">AWAITING SAT-LINK</span></button>
      </div>
      <section class="command-priority-panel">
        <div class="command-priority-head"><div><small>COMMAND QUEUE</small><strong>PRIORITY ACTIONS</strong></div><span id="v40PriorityCount">0 ACTIVE</span></div>
        <div id="v40PriorityList" class="command-priority-list"></div>
      </section>
    </section>`;
  }

  function inventoryMarkup() {
    return `<header class="inventory-view-heading">
      <div><small>COMMAND / INVENTORY</small><strong>ASSET CONTROL</strong></div>
      <span>STATUS + STOCK + MARKET VALUES</span>
    </header>
    <div class="inventory-view-nav" role="tablist" aria-label="Inventory views">
      <button type="button" id="inventoryStatusTab" role="tab" aria-controls="inventoryStatusPanel" data-inventory-view="status"><span>STATUS BOARD</span><small>FACILITY + RESERVES + EXPORT</small></button>
      <button type="button" id="inventoryManifestTab" role="tab" aria-controls="inventoryManifestPanel" data-inventory-view="manifest"><span>FULL MANIFEST</span><small>SEARCH + FILTER + PRICES</small></button>
      <button type="button" id="inventoryHistoryTab" role="tab" aria-controls="inventoryHistoryPanel" data-inventory-view="history"><span>HISTORY</span></button>
    </div>
    <section id="inventoryStatusPanel" class="inventory-view-panel" role="tabpanel" aria-labelledby="inventoryStatusTab" data-inventory-panel="status"></section>
    <section id="inventoryManifestPanel" class="inventory-view-panel" role="tabpanel" aria-labelledby="inventoryManifestTab" data-inventory-panel="manifest" hidden></section>
    <section id="inventoryHistoryPanel" class="inventory-view-panel" role="tabpanel" aria-labelledby="inventoryHistoryTab" data-inventory-panel="history" hidden></section>`;
  }

  function safeOperationalItems() {
    try { return typeof window.operationalItems === 'function' ? window.operationalItems().filter(item => window.commodityKey?.(item) !== 'wildcat gold') : []; }
    catch { return []; }
  }

  function roleSeverity(item) {
    try {
      const roles = typeof window.assetRoles === 'function' ? window.assetRoles(item) : [];
      const states = roles.map(role => ({ role, state: window.stateForRole?.(item, role) || 'ok' }));
      return states.find(entry => entry.state === 'critical') || states.find(entry => entry.state === 'low') || states.find(entry => entry.state === 'waiting') || states[0] || { role: 'other', state: 'ok' };
    } catch { return { role: 'other', state: 'ok' }; }
  }

  function shipyardAnalysis() {
    return app.shipyard?.analyze() || null;
  }

  function productionAnalysis() {
    try {
      if (typeof window.productionRecipes !== 'function' || typeof window.analyzeRecipe !== 'function') return [];
      return window.productionRecipes().map(recipe => window.analyzeRecipe(recipe)).sort((a, b) => (a.possibleCycles ?? Infinity) - (b.possibleCycles ?? Infinity));
    } catch { return []; }
  }

  function priorityActions() {
    const actions = [];
    const snapshot = window.telemetrySnapshot();
    const verified = snapshot.available;
    if (!verified) {
      const failed = /UNAVAILABLE|FAILED/i.test(snapshot.label);
      return [{ state: 'low', label: 'Connection', rank: 0, node: 'inventory', action: 'connection', title: failed ? 'Stock data unavailable' : 'Connecting to stock data', meta: 'Stock and coverage are unknown. Open connection details to retry.' }];
    }
    if (snapshot.stale) actions.push({ state: 'low', label: 'Saved data', rank: -1, node: 'inventory', action: 'connection', title: 'Refresh saved stock', meta: snapshot.detail });

    const population = app.inventoryModel?.population?.(snapshot);
    safeOperationalItems().forEach(item => {
      const severity = roleSeverity(item);
      if (!['critical', 'low'].includes(severity.state)) return;
      let name = item?.name || 'UNKNOWN ASSET';
      try { if (typeof window.displayName === 'function') name = window.displayName(item); } catch {}
      if (severity.role === 'reserve') name = app.inventoryModel?.reserve(window.commodityKey(item))?.label || name;
      const detail = typeof window.overviewDetail === 'function' ? window.overviewDetail(item, severity.state, severity.role) : '';
      const meta = detail && detail !== 'TRACKED' ? detail : `${severity.state.toUpperCase()} STOCK`;
      const node = severity.role === 'shipyard' ? 'shipyard' : 'inventory';
      const urgent = severity.role === 'maintenance';
      const action = { state: urgent ? severity.state : 'advisory', label: urgent ? (severity.state === 'critical' ? 'Supply risk' : 'Restock soon') : 'Plan restock',
        rank: urgent ? (severity.state === 'critical' ? 0 : 1) : 4, node, target: name, title: name, meta,
        effect: severity.role === 'export' ? 'Export reserve low' : severity.role === 'reserve' ? 'Production reserve low' : '' };
      const reserve = severity.role === 'reserve' ? app.inventoryModel?.reserve(window.commodityKey(item)) : null;
      const stock = reserve ? reserve.stock : window.firstFiniteApiStockValue?.(item, ['quantity', 'amount', 'stock']);
      const runway = urgent && stock != null && window.maintenanceRunway?.(item, stock, population);
      if (Number.isFinite(runway?.hours)) {
        action.hours = runway.hours;
        action.label += ` · ${runway.detail}${stock > 0 ? ' left' : ''}`;
      }
      const warning = DASHBOARD_CONFIG.alerts[window.commodityKey(item)];
      const desired = reserve?.required > 0 ? reserve.required * 2 : warning?.type === 'min' ? warning.yellow : null;
      if (stock !== null && desired > stock && ['maintenance', 'reserve'].includes(severity.role)) {
        action.supply = reserve ? reserve.members[0] : item.name;
        action.quantity = Math.ceil(desired - stock);
        action.meta = `${app.util.number(stock)} in stock · +${app.util.number(action.quantity)} to the warning threshold`;
      }
      actions.push(action);
    });

    productionAnalysis().filter(entry => !entry.recipe?.planned && ['critical', 'low'].includes(entry.cardState) && entry.bottleneck && entry.nextCycleGap > 0).forEach(constrained => actions.push({
      state: 'advisory', label: 'Production', rank: constrained.cardState === 'critical' ? 2 : 3,
      node: 'production',
      target: constrained.recipe.product,
      title: constrained.bottleneck.displayName || constrained.bottleneck.name,
      meta: constrained.possibleCycles > 0
        ? `${app.util.number(constrained.possibleCycles)} ${constrained.possibleCycles === 1 ? 'batch' : 'batches'} covered · +${app.util.number(constrained.nextCycleGap)} for batch ${constrained.possibleCycles + 1}`
        : `+${app.util.number(constrained.nextCycleGap)} for the next ${constrained.recipe.product} batch`,
      effect: `${constrained.recipe.product}: batch ${constrained.possibleCycles + 1}`,
      impact: app.delivery?.taskImpact(constrained),
      supply: constrained.bottleneck.name, quantity: Math.ceil(constrained.nextCycleGap)
    }));

    const yard = shipyardAnalysis();
    if (yard?.buildable !== null && yard?.buildable <= 1 && yard.bottleneck) actions.push({
      state: 'advisory', label: 'Shipbuilding', rank: 3,
      node: 'shipyard',
      target: yard.bottleneck.name,
      title: yard.bottleneck.name,
      meta: `+${app.util.number(yard.bottleneck.gap)} for ${yard.hull.label} #${yard.nextHull}`,
      effect: `${yard.hull.label} #${yard.nextHull}`,
      supply: yard.bottleneck.name, quantity: Math.ceil(yard.bottleneck.gap)
    });

    // A material shared by several goals is one task. These are independent
    // coverage targets, so their deficits must never be added together.
    const grouped = new Map();
    actions.sort((a, b) => a.rank - b.rank || (a.hours ?? Infinity) - (b.hours ?? Infinity)).forEach(action => {
      const key = action.action === 'connection' ? 'connection' : app.util.normalize(action.supply || action.target || action.title);
      const current = grouped.get(key);
      if (!current) { grouped.set(key, { ...action, effects: action.effect ? [action.effect] : [], nodes: [action.node] }); return; }
      if (action.effect && !current.effects.includes(action.effect)) current.effects.push(action.effect);
      if (!current.nodes.includes(action.node)) current.nodes.push(action.node);
      if (action.supply && action.quantity > (current.quantity || 0)) {
        current.supply = action.supply;
        current.quantity = action.quantity;
      }
    });
    return [...grouped.values()];
  }

  function priorityMarkup(action) {
    const esc = app.util.escape;
    const effects = action.effects?.length > 1 ? `<small class="priority-effects">Affects: ${esc(action.effects.join(' · '))}</small>` : '';
    const impact = action.impact ? `<span class="priority-impact"><small>One 5k hold · ${app.util.number(action.impact.qty)} units</small>${esc(action.impact.note)}</span>` : '';
    const preview = action.node === 'production' && action.supply && action.target
      ? `${impact}<button type="button" class="priority-supply-button" data-load-plan="${esc(action.supply)}" data-load-goal="${esc(action.target)}">Plan 5k load</button>` : '';
    const find = action.supply && Number.isSafeInteger(action.quantity) && action.quantity > 0 ? `<button type="button" class="priority-supply-button" data-supply-commodity="${esc(action.supply)}" data-supply-quantity="${action.quantity}" data-supply-purpose="${esc(action.effects?.join(' · ') || action.title)}" aria-label="Find ${app.util.number(action.quantity)} ${esc(action.supply)}">Find +${app.util.number(action.quantity)}</button>` : '';
    return `<div class="command-priority-entry state-${action.state}"><button type="button" class="command-priority-item state-${action.state}" data-priority-jump="${action.node}" data-priority-nodes="${esc((action.nodes || [action.node]).join(' '))}" data-priority-target="${esc(action.target || '')}" data-priority-action="${action.action || 'stock'}"><span class="priority-state">${esc(action.label || action.state)}</span><span><strong>${esc(action.title)}</strong><small>${esc(action.meta)}</small>${effects}</span><b>Open ↗</b></button>${preview || find}</div>`;
  }

  function renderPriorities() {
    const list = document.getElementById('v40PriorityList');
    const count = document.getElementById('v40PriorityCount');
    if (!list || !count) return;
    const actions = priorityActions();
    const countText = `${actions.length} ${actions.length === 1 ? 'task' : 'tasks'}`;
    if (count.textContent !== countText) count.textContent = countText;
    const markup = actions.length
      ? actions.map(priorityMarkup).join('')
      : '<div class="command-priority-empty"><strong>NO PRIORITY ACTIONS</strong><span>ALL MONITORED COMMAND THRESHOLDS ARE NOMINAL</span></div>';
    // Preserve the focused action during unchanged background refreshes.
    const signature = JSON.stringify(actions);
    if (list.dataset.prioritySignature !== signature) {
      list.innerHTML = markup;
      list.dataset.prioritySignature = signature;
    }
  }

  function write(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  function setOverviewState(id, state) {
    const card = document.getElementById(id)?.closest('.command-overview-card');
    if (card) card.dataset.state = ['critical', 'low', 'ok', 'waiting'].includes(state) ? state : 'waiting';
  }

  function updateOverview() {
    if (!document.getElementById('v40OverviewInventory')) return;
    const snapshot = window.telemetrySnapshot();
    const verified = snapshot.available;
    if (!verified) {
      const failed = snapshot.phase === 'failed' || snapshot.phase === 'unavailable' || Boolean(snapshot.error) || /FAILED|UNAVAILABLE|ERROR/i.test(snapshot.label || '');
      const label = failed ? 'DATA UNAVAILABLE' : 'CONNECTING';
      write('v40OverviewInventory', label);
      write('v40OverviewInventoryMeta', 'NO VERIFIED LOCAL INVENTORY');
      write('v40OverviewShipyard', label);
      write('v40OverviewShipyardMeta', 'NO VERIFIED YARD INVENTORY');
      write('v40OverviewProduction', label);
      write('v40OverviewProductionMeta', 'AWAITING VERIFIED PRODUCTION INPUTS');
      write('v40OverviewLogistics', label);
      write('v40OverviewLogisticsMeta', 'AWAITING VERIFIED REMOTE STATUS');
      ['v40OverviewInventory', 'v40OverviewShipyard', 'v40OverviewProduction', 'v40OverviewLogistics'].forEach(id => setOverviewState(id, 'waiting'));
      renderPriorities();
      return;
    }

    const items = safeOperationalItems();
    const states = items.map(roleSeverity);
    const critical = states.filter(entry => entry.state === 'critical').length;
    const low = states.filter(entry => entry.state === 'low').length;
    const unknown = states.filter(entry => entry.state === 'waiting').length;
    const exports = items.filter(item => { try { return window.hasAssetRole?.(item, 'export'); } catch { return false; } }).length;
    write('v40OverviewInventory', critical ? `${critical} CRITICAL` : low ? `${low} LOW` : unknown ? `${unknown} UNKNOWN` : 'INVENTORY NOMINAL');
    write('v40OverviewInventoryMeta', `${critical} CRITICAL // ${low} LOW${unknown ? ` // ${unknown} UNKNOWN` : ''} // ${exports} EXPORT LINES`);
    setOverviewState('v40OverviewInventory', critical ? 'critical' : low ? 'low' : unknown ? 'waiting' : 'ok');

    const yard = shipyardAnalysis();
    const yardKnown = yard?.buildable !== null && yard?.buildable !== undefined;
    write('v40OverviewShipyard', yardKnown ? `MATERIAL FOR ${app.util.number(yard.buildable)} ${String(yard.buildable === 1 ? yard.hull.label : yard.hull.plural).toUpperCase()}` : 'YARD DATA UNKNOWN');
    write('v40OverviewShipyardMeta', yard?.bottleneck ? `NEXT ${yard.hull.label.toUpperCase()} // ${String(yard.bottleneck.name).toUpperCase()} +${app.util.number(yard.bottleneck.gap)}` : 'AWAITING RECIPE AND STOCK DATA');
    setOverviewState('v40OverviewShipyard', yardKnown ? (yard.buildable <= 0 ? 'critical' : (yard.buildable === 1 ? 'low' : 'ok')) : 'waiting');

    const production = productionAnalysis().filter(entry => !entry.recipe?.planned);
    const weakest = production[0];
    const incompleteProduction = production.some(entry => entry.possibleCycles === null);
    write('v40OverviewProduction', incompleteProduction ? 'CAPACITY UNKNOWN' : weakest ? `MIN ${app.util.number(weakest.possibleCycles)} CYCLES` : 'RECIPE DATA UNKNOWN');
    write('v40OverviewProductionMeta', weakest?.bottleneck ? `${String(weakest.recipe.product).toUpperCase()} // ${String(weakest.bottleneck.displayName || weakest.bottleneck.name).toUpperCase()}` : 'AWAITING PRODUCTION RECIPE DATA');
    setOverviewState('v40OverviewProduction', !weakest || incompleteProduction ? 'waiting' : weakest.cardState === 'critical' ? 'critical' : (weakest.cardState === 'low' ? 'low' : 'ok'));

    write('v40OverviewLogistics', document.getElementById('supplierLinkText')?.textContent?.trim() || 'SAT-LINK ONLINE');
    write('v40OverviewLogisticsMeta', 'SHIP COMPONENTS + INDUSTRIAL MATERIALS · ALL KNOWN POBS');
    const linkBadge = document.getElementById('supplierLinkBadge');
    setOverviewState('v40OverviewLogistics', linkBadge?.classList.contains('stale') ? 'low' : (linkBadge?.classList.contains('polling') ? 'waiting' : 'ok'));
    renderPriorities();
  }

  function activateInventoryView(view) {
    const valid = ['status', 'manifest', 'history'].includes(view) ? view : 'status';
    app.state.inventoryView = valid;
    document.body.dataset.inventoryView = valid;
    app.store.set(app.config.storageKeys.inventoryView, valid);
    document.querySelectorAll('[data-inventory-panel]').forEach(panel => { panel.hidden = panel.dataset.inventoryPanel !== valid; });
    document.querySelectorAll('[data-inventory-view]').forEach(button => {
      const active = button.dataset.inventoryView === valid;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.tabIndex = active ? 0 : -1;
    });
    app.lifecycle.emit('inventory:view', { view: valid });
    if (valid !== 'status') {
      app.inventoryToolbar?.closeAlerts();
      document.getElementById('commandControlDeck')?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    }
  }

  function activate(node, { updateRoute = true } = {}) {
    const valid = NODES.some(([key]) => key === node) ? node : 'inventory';
    const context = { node: valid, previous: app.state.commandNode };
    app.lifecycle.emit('command:before-activate', context);
    app.state.commandNode = valid;
    if (valid === 'inventory') activateInventoryView('status');
    app.store.set(app.config.storageKeys.commandNode, valid);
    document.body.dataset.commandNode = valid;
    document.querySelectorAll('[data-command-panel]').forEach(panel => { panel.hidden = panel.dataset.commandPanel !== valid; });
    document.querySelectorAll('[data-command-node]').forEach(button => {
      const active = button.dataset.commandNode === valid;
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
      if (active) requestAnimationFrame(() => button.scrollIntoView?.({ block: 'nearest', inline: 'center' }));
    });
    if (app.state.activeWorkspace === 'command') {
      app.setActiveNode(`COMMAND / ${valid.toUpperCase()}`);
      if (updateRoute) app.route.write('command', valid);
    }
    app.lifecycle.emit('command:activated', context);
  }

  function init() {
    const workspace = document.getElementById('workspaceCommand');
    const strip = document.getElementById('commandStrip');
    const main = workspace?.querySelector('main');
    if (!workspace || !strip || !main || document.getElementById('commandNodeNav')) return;

    const nav = document.createElement('nav');
    nav.id = 'commandNodeNav';
    nav.className = 'workspace-subnav command-subnav';
    nav.setAttribute('aria-label', 'Command sections');
    nav.innerHTML = `<div class="workspace-subnav-label">COMMAND NODES</div><div class="workspace-subnav-tabs">${nodeButtons()}</div>`;
    strip.insertAdjacentElement('afterend', nav);

    const host = document.createElement('div');
    host.id = 'commandNodeHost';
    host.className = 'command-node-host';
    main.prepend(host);
    const telemetryNotice = document.getElementById('telemetryNotice');
    if (telemetryNotice) host.insertAdjacentElement('beforebegin', telemetryNotice);
    const panels = {};
    // Overview is an internal status sensor, never a public route.
    [...NODES, ['overview']].forEach(([key]) => {
      const panel = document.createElement('section');
      panel.className = 'command-node-panel';
      panel.dataset.commandPanel = key;
      panel.hidden = true;
      host.appendChild(panel);
      panels[key] = panel;
    });
    panels.overview.innerHTML = overviewMarkup();
    panels.inventory.innerHTML = inventoryMarkup();

    const summary = main.querySelector('.summary-grid');
    const manifest = main.querySelector('.manifest-panel');
    const shipyard = document.getElementById('shipyardControl');
    const production = document.getElementById('productionPanel');
    const logistics = document.getElementById('externalLogisticsPanel');
    if (summary) panels.inventory.querySelector('[data-inventory-panel="status"]')?.appendChild(summary);
    if (manifest) panels.inventory.querySelector('[data-inventory-panel="manifest"]')?.appendChild(manifest);
    if (shipyard) panels.shipyard.appendChild(shipyard);
    if (production) panels.production.appendChild(production);
    if (logistics) panels.logistics.appendChild(logistics);

    nav.addEventListener('click', event => { const button = event.target.closest('[data-command-node]'); if (button) app.navigate('command', button.dataset.commandNode); });
    panels.overview.addEventListener('click', event => {
      const target = event.target.closest('[data-command-jump], [data-priority-jump]');
      const node = target?.dataset.commandJump || target?.dataset.priorityJump;
      if (node) app.navigate('command', node);
    });
    panels.inventory.addEventListener('click', event => { const button = event.target.closest('[data-inventory-view]'); if (button) activateInventoryView(button.dataset.inventoryView); });
    panels.inventory.querySelector('.inventory-view-nav')?.addEventListener('keydown', event => {
      const button = event.target.closest('[data-inventory-view]');
      if (!button || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const tabs = [...panels.inventory.querySelectorAll('[data-inventory-view]')];
      if (!tabs.length) return;
      event.preventDefault();
      const current = Math.max(0, tabs.indexOf(button));
      const next = event.key === 'Home' ? tabs[0]
        : event.key === 'End' ? tabs[tabs.length - 1]
          : tabs[(current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      activateInventoryView(next.dataset.inventoryView);
      next.focus();
    });

    activateInventoryView('status');
    updateOverview();
    app.lifecycle.emit('command:ready');
  }

  function contextTarget(node) {
    if (!window.telemetrySnapshot().available) return null;
    if (node === 'shipyard') return shipyardAnalysis()?.bottleneck || null;
    if (node === 'production') {
      const analysis = productionAnalysis().find(entry => !entry.recipe?.planned && entry.cardState !== 'ok');
      const material = analysis?.bottleneck;
      return material ? { name: material.displayName || material.name } : null;
    }
    return null;
  }

  app.command = { contextTarget, init, activate, updateOverview, activateInventoryView, priorityActions, priorityMarkup, productionAnalysis, nodes: NODES };
})();
