/* ==========================================================================
   RHW COMMAND REWORK
   Removes Overview from the visible command flow, promotes the four operational
   areas, keeps legacy overview analysis as an internal status sensor, and moves
   priority actions into a persistent command alert strip.
   ========================================================================== */
(function initRhwCommandRework() {
  'use strict';
  const app = window.RHWV4;
  if (!app?.command || app.commandStatus) return;

  const MODULES = Object.freeze([
    Object.freeze({ key: 'inventory', label: 'OVERVIEW', sub: 'STATUS + MANIFEST', index: '01' }),
    Object.freeze({ key: 'production', label: 'PRODUCTION', sub: 'RECIPES + MATERIALS', index: '02' }),
    Object.freeze({ key: 'shipyard', label: 'SHIPYARD', sub: 'HULLS + COMPONENTS', index: '03' }),
    Object.freeze({ key: 'logistics', label: 'LOGISTICS', sub: 'REMOTE BASES + MARKET + SUPPLY', index: '04' })
  ]);
  let unsubscribeStatus = null;

  // Small line symbols inherit the active destination's colour in both layouts.
  const SYMBOLS = Object.freeze({
    inventory: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/>',
    production: '<path d="M3 21V4h4l1 10 6-5v5l7-5v12H3Zm5-4v1m4-1v1m4-1v1"/>',
    shipyard: '<path d="M4 17 2 12l10-4 10 4-2 5M6 10V5h12v5M12 2v3m0 3v9M2 20q2 2 5 0 2 2 5 0 2 2 5 0 2 2 5 0"/>',
    logistics: '<path d="M4 17H2V5h12v12H8m6-10h4l4 5v5h-2m-6 0h2"/><circle cx="6" cy="17" r="2"/><circle cx="18" cy="17" r="2"/>'
  });

  function navMarkup() {
    return `<div class="workspace-subnav-tabs command-module-grid">${MODULES.map(module => `
      <button type="button" data-command-node="${module.key}" data-state="waiting" aria-label="${module.label}: ${module.sub}">
        <svg class="command-symbol" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">${SYMBOLS[module.key]}</svg>
        <span class="command-module-index" aria-hidden="true">${module.index}</span>
        <span class="command-module-copy"><strong>${module.label}</strong><small>${module.sub}</small></span>
        <b class="command-module-state" data-command-status="${module.key}">AWAITING DATA</b>
      </button>`).join('')}</div>`;
  }

  function buildNavigation() {
    const nav = document.getElementById('commandNodeNav');
    if (!nav) return false;
    nav.classList.add('command-module-nav');
    nav.setAttribute('aria-label', 'Command operational areas');
    nav.innerHTML = navMarkup();
    if (nav.dataset.commandReworkKeys !== 'true') {
      nav.dataset.commandReworkKeys = 'true';
      nav.addEventListener('keydown', event => {
        const button = event.target.closest('[data-command-node]');
        if (!button || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        const buttons = [...nav.querySelectorAll('[data-command-node]')].filter(candidate => !candidate.hidden && candidate.getClientRects().length);
        const current = buttons.indexOf(button);
        if (current < 0) return;
        event.preventDefault();
        let nextIndex = current;
        if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = buttons.length - 1;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (current - 1 + buttons.length) % buttons.length;
        else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (current + 1) % buttons.length;
        buttons[nextIndex]?.focus();
      });
    }
    return true;
  }

  function movePriorityActions() {
    const host = document.getElementById('commandNodeHost');
    const overview = document.querySelector('[data-command-panel="overview"]');
    if (!host || !overview) return false;
    overview.classList.add('command-overview-sensor');
    overview.setAttribute('aria-hidden', 'true');

    let panel = document.getElementById('commandGlobalAlerts');
    if (!panel) {
      panel = overview.querySelector('.command-priority-panel');
      if (!panel) return false;
      panel.id = 'commandGlobalAlerts';
      panel.classList.add('command-global-alerts');
      panel.dataset.alertState = 'clear';
      panel.dataset.alertCount = '0';
      const head = panel.querySelector('.command-priority-head');
      if (head) head.innerHTML = `<button type="button" class="command-alert-toggle" id="commandAlertToggle" aria-expanded="false" aria-controls="v40PriorityList">
        <i class="command-alert-signal" aria-hidden="true"></i>
        <span class="command-alert-copy"><strong>Next steps</strong><small>Tasks from current stock</small></span>
        <span class="command-alert-meta"><b id="v40PriorityCount">0 ACTIVE</b><i class="command-alert-chevron" aria-hidden="true">⌄</i></span>
      </button>`;
      host.insertAdjacentElement('beforebegin', panel);
      document.getElementById('commandAlertToggle')?.addEventListener('click', () => {
        const expanded = panel.classList.toggle('expanded');
        document.getElementById('commandAlertToggle')?.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      });
      panel.addEventListener('click', event => {
        const target = event.target.closest('[data-priority-jump]');
        if (target?.dataset.priorityJump) app.navigate('command', target.dataset.priorityJump);
      });
    }
    return true;
  }

  function syncAlertState() {
    const panel = document.getElementById('commandGlobalAlerts');
    const list = document.getElementById('v40PriorityList');
    if (!panel || !list) return;
    const items = [...list.querySelectorAll('.command-priority-item')];
    const state = items.some(item => item.classList.contains('state-critical')) ? 'critical'
      : items.some(item => item.classList.contains('state-low')) ? 'low'
        : items.length ? 'advisory' : 'clear';
    panel.dataset.alertState = state;
    panel.dataset.alertCount = String(items.length);
    const hint = panel.querySelector('.command-alert-copy small');
    if (hint) hint.textContent = items.length
      ? items[0].querySelector('strong')?.textContent || 'OPEN PRIORITY ACTIONS'
      : 'NO PRIORITY ACTIONS // MONITORED THRESHOLDS NOMINAL';
    if (hint) hint.title = hint.textContent;
    if (items.length === 0) {
      panel.classList.remove('expanded');
      document.getElementById('commandAlertToggle')?.setAttribute('aria-expanded', 'false');
    }
  }

  function syncModuleStatuses() {
    try { app.command.updateOverview?.(); } catch {}
    MODULES.forEach(module => {
      const source = document.querySelector(`.command-overview-card[data-command-jump="${module.key}"]`);
      const button = document.querySelector(`#commandNodeNav [data-command-node="${module.key}"]`);
      const status = button?.querySelector(`[data-command-status="${module.key}"]`);
      if (!button || !status) return;
      const state = source?.dataset.state || 'waiting';
      const summary = source?.querySelector('strong')?.textContent?.trim() || 'AWAITING DATA';
      button.dataset.state = ['critical', 'low', 'ok', 'waiting'].includes(state) ? state : 'waiting';
      status.textContent = summary;
    });
    syncAlertState();
  }

  function selfTest() {
    const failures = [];
    const visibleButtons = [...document.querySelectorAll('#commandNodeNav [data-command-node]')];
    if (visibleButtons.length !== 4) failures.push('command-nav-count');
    if (visibleButtons.some(button => button.dataset.commandNode === 'overview')) failures.push('overview-visible');
    if (!document.getElementById('commandGlobalAlerts')) failures.push('alert-strip');
    if (!document.querySelector('[data-command-panel="overview"].command-overview-sensor')) failures.push('overview-sensor');
    if (!document.querySelector('.inventory-view-nav')) failures.push('inventory-view-switch');
    return failures;
  }

  function install() {

    buildNavigation();
    movePriorityActions();
    clearInterval(app.commandOverviewTimer);
    unsubscribeStatus?.();
    syncModuleStatuses();
    unsubscribeStatus = app.onUiUpdate(() => {
      if (app.state.activeWorkspace === 'command') syncModuleStatuses();
    });
    app.command.nodes = MODULES.map(module => [module.key, module.label, module.sub]);
    const failures = selfTest();
    if (failures.length) throw new Error(`COMMAND REWORK SELF TEST FAILED: ${failures.join(', ')}`);
    return true;
  }

  app.lifecycle.on('command:ready', 'command-navigation', 10, install);
  app.lifecycle.on('command:activated', 'command-status', 10, () => {
    requestAnimationFrame(syncModuleStatuses);
  });

  app.commandStatus = {
    modules: MODULES,
    install,
    syncModuleStatuses,
    syncAlertState,
    selfTest
  };
})();
