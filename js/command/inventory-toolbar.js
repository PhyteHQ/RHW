/* ========================================================================== */
/* RHW COMMAND COMPACT POLISH                                                 */
/* Tightens the mobile COMMAND hierarchy without changing telemetry/data.     */
/* ========================================================================== */
(function initRhwCommandCompactPolish() {
  'use strict';
  const app = window.RHWV4;
  if (!app?.command || !app?.workspaceUi || app.inventoryToolbar) return;

  let unsubscribeAlerts = null;

  function installInventoryInteraction(nav) {
    if (!nav || nav.dataset.rhwCompactInteraction === 'true') return;
    nav.dataset.rhwCompactInteraction = 'true';

    nav.addEventListener('click', event => {
      const button = event.target.closest('[data-inventory-view]');
      if (!button || !nav.contains(button)) return;
      app.command.activateInventoryView?.(button.dataset.inventoryView);
    });

    nav.addEventListener('keydown', event => {
      const button = event.target.closest('[data-inventory-view]');
      if (!button || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const buttons = [...nav.querySelectorAll('[data-inventory-view]')];
      const current = buttons.indexOf(button);
      if (current < 0) return;
      event.preventDefault();
      event.stopPropagation();
      let next = current;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = buttons.length - 1;
      else next = (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      const target = buttons[next];
      if (!target) return;
      app.command.activateInventoryView?.(target.dataset.inventoryView);
      target.focus();
    });
  }

  function decorateInventoryNav() {
    const nav = document.querySelector('.inventory-view-nav');
    if (!nav) return null;
    nav.classList.add('rhw-inventory-mode-nav');
    [...nav.querySelectorAll('[data-inventory-view]')].forEach((button, index) => {
      if (button.querySelector('.rhw-subview-index')) return;
      const marker = document.createElement('i');
      marker.className = 'rhw-subview-index';
      marker.setAttribute('aria-hidden', 'true');
      marker.textContent = String(index + 1).padStart(2, '0');
      button.prepend(marker);
    });
    installInventoryInteraction(nav);
    return nav;
  }

  function mountInventoryNav() {
    const nav = decorateInventoryNav();
    const deck = document.getElementById('commandControlDeck');
    const panel = document.getElementById('commandGlobalAlerts');
    if (!nav || !deck || !panel) return false;
    if (nav.parentElement !== deck) deck.prepend(nav);
    if (panel.parentElement !== deck) deck.appendChild(panel);
    let details = document.getElementById('commandAlertDetails');
    if (!details) {
      details = document.createElement('div');
      details.id = 'commandAlertDetails';
      details.className = 'command-alert-details';
      details.appendChild(document.getElementById('v40PriorityList'));
      panel.appendChild(details);
      document.getElementById('commandAlertToggle')?.setAttribute('aria-controls', details.id);
      panel.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !panel.classList.contains('expanded')) return;
        event.preventDefault();
        closeAlerts();
        document.getElementById('commandAlertToggle')?.focus();
      });
      document.addEventListener('pointerdown', event => {
        if (!panel.contains(event.target)) closeAlerts();
      });
    }
    const group = document.querySelector('.command-focus-modes');
    if (group && group.parentElement !== details) details.prepend(group);
    return true;
  }

  function closeAlerts() {
    document.getElementById('commandGlobalAlerts')?.classList.remove('expanded');
    document.getElementById('commandAlertToggle')?.setAttribute('aria-expanded', 'false');
  }

  function installAttentionToggle() {
    const group = document.querySelector('.command-focus-modes');
    const all = group?.querySelector('[data-command-focus-mode="all"]');
    const attention = group?.querySelector('[data-command-focus-mode="attention"]');
    if (!group || !all || !attention) return false;
    group.classList.add('rhw-attention-only');
    if (attention.firstChild?.nodeType === Node.TEXT_NODE) attention.firstChild.textContent = 'FILTER AFFECTED AREAS ';
    all.hidden = true;
    all.tabIndex = -1;
    all.setAttribute('aria-hidden', 'true');
    if (attention.dataset.rhwAttentionToggle !== 'true') {
      attention.dataset.rhwAttentionToggle = 'true';
      attention.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const next = document.body.dataset.commandFocus === 'attention' ? 'all' : 'attention';
        app.workspaceUi.applyCommandFocus(next, { navigate: next === 'attention' });
        syncAttentionState();
      }, true);
    }
    return true;
  }

  function syncAttentionState() {
    const group = document.querySelector('.command-focus-modes');
    if (!group) return;
    const result = app.workspaceUi.syncCommandAttention?.() || { total: 0 };
    const total = Number(result.total) || 0;
    group.classList.toggle('rhw-attention-empty', total === 0);
    if (total === 0 && document.body.dataset.commandFocus === 'attention') app.workspaceUi.applyCommandFocus('all');
    document.getElementById('commandGlobalAlerts')?.toggleAttribute('data-filter-active', document.body.dataset.commandFocus === 'attention');
  }

  function syncAlerts() {
    app.commandStatus?.syncAlertState?.();
    const panel = document.getElementById('commandGlobalAlerts');
    if (!panel) return;
    const count = Number(panel.dataset.alertCount) || panel.querySelectorAll('.command-priority-item').length;
    panel.hidden = count <= 0 || !window.telemetrySnapshot().available;
    panel.setAttribute('aria-hidden', panel.hidden ? 'true' : 'false');
    if (count <= 0) {
      panel.classList.remove('expanded');
      document.getElementById('commandAlertToggle')?.setAttribute('aria-expanded', 'false');
    }
    syncAttentionState();
  }

  function watchAlerts() {
    if (unsubscribeAlerts) return;
    unsubscribeAlerts = app.onUiUpdate(syncAlerts);
  }

  function sync() {

    mountInventoryNav();
    installAttentionToggle();
    syncAlerts();
    watchAlerts();
  }

  function selfTest() {
    const failures = [];
    const inventoryNav = document.querySelector('.rhw-inventory-mode-nav');
    const deck = document.getElementById('commandControlDeck');
    const all = document.querySelector('[data-command-focus-mode="all"]');
    const attention = document.querySelector('[data-command-focus-mode="attention"]');
    if (!deck || inventoryNav?.parentElement !== deck) failures.push('inventory-toolbar');
    if (document.getElementById('commandGlobalAlerts')?.parentElement !== deck) failures.push('alerts-toolbar');
    if (!document.querySelector('#commandAlertDetails .command-focus-modes')) failures.push('unified-attention');
    const inventoryTabs = inventoryNav?.querySelectorAll('[data-inventory-view]') ?? [];
    if ([...inventoryTabs].some(button => !button.querySelector('.rhw-subview-index'))) failures.push('inventory-mode-indexes');
    if (inventoryNav?.dataset.rhwCompactInteraction !== 'true') failures.push('inventory-interaction');
    if (!all?.hidden) failures.push('all-areas-visible');
    if (attention?.dataset.rhwAttentionToggle !== 'true') failures.push('attention-toggle');
    return failures;
  }

  app.lifecycle.on('command:ready', 'inventory-toolbar', 50, () => {
      sync();
      const failures = selfTest();
      if (failures.length) throw new Error(`RHW COMMAND COMPACT SELF TEST FAILED: ${failures.join(', ')}`);
  });
  app.lifecycle.on('command:activated', 'inventory-toolbar', 50, () => { requestAnimationFrame(sync); });

  app.inventoryToolbar = {

    mountInventoryNav,
    installAttentionToggle,
    syncAlerts,
    syncAttentionState,
    closeAlerts,
    selfTest
  };
})();
