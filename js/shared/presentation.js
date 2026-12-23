/* One page identity for every public RHW workspace. */
(function initPresentation() {
  'use strict';
  const app = window.RHWV4;
  if (!app || app.presentation) return;
  const pages = Object.freeze({
    'command/inventory': ['COMMAND', 'Overview', 'Your POB at a glance. Supplies, stock and next steps.'],
    'command/production': ['COMMAND', 'Production', 'Recipe inputs, current stock and material coverage.'],
    'command/shipyard': ['COMMAND', 'Shipyard', 'Choose a hull, check its requirements and source missing components.'],
    'command/logistics': ['COMMAND', 'Logistics', 'Find component and material offers across player bases.'],
    'operations/calculator': ['OPERATIONS', 'Calculator', 'Choose a recipe, enter material prices and review your quote.'],
    'pricecheck/routes': ['OPERATIONS', 'Price Check', 'Find the best NPC source for each commodity in the RHW Full Manifest.'],
    'comms/forum': ['COMMUNICATIONS', 'Forum', 'Write your transmission, review the preview and copy the forum code.'],
    'comms/drafts': ['TOOLS', 'Backup & Drafts', 'Resume a saved draft or transfer your local RHW work to another device.'],
    'comms/senders': ['COMMUNICATIONS', 'Senders', 'Manage the identities and signatures used in your transmissions.']
  });
  const nodeKeys = { command: 'commandNode', operations: 'operationsNode', pricecheck: 'pricecheckNode', comms: 'commsNode' };
  function applySurfaces() {
    document.querySelectorAll(':is(.panel,.ops-panel,.comms-panel,.alert-card,.overview-next,.overview-operation,.remote-card,.capital-shipyard-control,.market-card,.pricecheck-table-wrap,.v40-tool-panel):not(.rhw-surface)').forEach(node => node.classList.add('rhw-surface'));
    document.querySelectorAll(':is(.panel-head,.ops-panel-head,.comms-panel-head,.alert-title,.overview-section-head,.remote-facility-head,.logistics-subhead):not(.rhw-surface-head)').forEach(node => node.classList.add('rhw-surface-head'));
  }
  function sync() {
    const root = document.getElementById('rhwWorkspaceRoot');
    if (!root) return;
    applySurfaces();
    const workspace = app.state.activeWorkspace;
    const route = `${workspace}/${app.state[nodeKeys[workspace]]}`;
    const page = pages[route];
    if (!page) return;
    let heading = document.getElementById('rhwPageHeading');
    if (!heading) {
      heading = document.createElement('header');
      heading.id = 'rhwPageHeading';
      heading.className = 'rhw-page-heading';
      heading.setAttribute('aria-labelledby', 'rhwPageTitle');
      heading.innerHTML = `<div><small id="rhwPageArea"></small><h2 id="rhwPageTitle"></h2><p id="rhwPageDescription"></p></div>
        <button type="button" class="overview-history-shortcut" id="yardCommands" aria-controls="commandControlDeck" aria-expanded="false" hidden>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
          Search &amp; tasks</button>
        <button type="button" class="overview-history-shortcut" id="overviewQuickToggle" aria-controls="inventoryStatusPanel" aria-pressed="false" aria-label="Quick view" hidden>
          <svg viewBox="0 0 24 24" width="17" height="17" stroke="currentColor" fill="none" stroke-width="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 11h18M10 11v9"/></svg>
          <span>Quick view</span></button>
        <button type="button" class="overview-history-shortcut" id="overviewQueueShortcut" aria-controls="overviewNextActions" hidden>Next steps</button>
        <button type="button" class="overview-history-shortcut" id="overviewHistoryShortcut" aria-controls="inventoryHistoryPanel" aria-label="Stock history" hidden><span>Stock </span>history</button>`;
      const compact = window.matchMedia('(max-width: 1100px)');
      const tools = heading.querySelector('#yardCommands');
      tools.addEventListener('click', () => tools.setAttribute('aria-expanded', String(tools.getAttribute('aria-expanded') !== 'true')));
      // The global "/" shortcut must be able to focus the search field even
      // while the phone toolbar is collapsed.
      window.addEventListener('keydown', event => {
        if (event.key === '/' && !tools.hidden && tools.offsetWidth && !event.target?.closest?.('input,textarea,select,[contenteditable="true"],dialog')) {
          tools.setAttribute('aria-expanded', 'true');
        }
      }, true);
      const toggle = heading.querySelector('#overviewQuickToggle');
      let preferred = app.store.get(app.config.storageKeys.quickView, false) === true;
      function syncQuick() {
        const quick = compact.matches && preferred;
        document.getElementById('inventoryStatusPanel')?.classList.toggle('is-quick', quick);
        toggle.setAttribute('aria-pressed', String(quick));
        toggle.querySelector('span').textContent = quick ? 'Full view' : 'Quick view';
        toggle.title = quick ? 'Return to the full overview' : 'Show compact inventory and next task';
        app.pobOverview?.render();
        if (!quick) app.stockTrends?.schedule();
      }
      toggle.addEventListener('click', () => {
        preferred = !preferred;
        app.store.set(app.config.storageKeys.quickView, preferred);
        syncQuick();
      });
      compact.addEventListener('change', syncQuick);
      app.lifecycle.on('command:ready', 'quick-view', 98, syncQuick);
      syncQuick();
      heading.querySelector('#overviewQueueShortcut').addEventListener('click', () => {
        const plan = document.getElementById('overviewPlan');
        if (plan) plan.open = true;
        const queue = document.getElementById('overviewNextTitle');
        queue?.focus({ preventScroll: true });
        queue?.scrollIntoView({ block: 'start' });
      });
      heading.querySelector('#overviewHistoryShortcut').addEventListener('click', () => {
        app.command.activateInventoryView('history');
        document.getElementById('inventoryHistoryTab')?.focus({ preventScroll: true });
      });
      root.prepend(heading);
    }
    const overview = route === 'command/inventory' && app.state.inventoryView === 'status';
    const tools = heading.querySelector('#yardCommands');
    tools.hidden = !['command/shipyard', 'command/production', 'command/logistics'].includes(route);
    if (tools.hidden || heading.dataset.route !== route) tools.setAttribute('aria-expanded', 'false');
    heading.querySelector('#overviewHistoryShortcut').hidden = !overview;
    heading.querySelector('#overviewQueueShortcut').hidden = !overview;
    heading.querySelector('#overviewQuickToggle').hidden = !overview;
    if (heading.dataset.route === route) return;
    heading.dataset.route = route;
    ['rhwPageArea', 'rhwPageTitle', 'rhwPageDescription'].forEach((id, index) => {
      document.getElementById(id).textContent = page[index];
    });
  }
  app.presentation = { sync, applySurfaces };
  app.lifecycle.on('shell:ready', 'page-presentation', 90, sync);
  app.lifecycle.on('inventory:view', 'page-presentation', 90, sync);
  app.onRender('workspace', () => requestAnimationFrame(sync));
  app.onUiUpdate(sync);
})();
