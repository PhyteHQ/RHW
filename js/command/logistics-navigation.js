/* ==========================================================================
   RHW STABILITY POLISH
   Makes LOGISTICS immediately discoverable on phones and adds a durable
   SHIP COMPONENTS / INDUSTRIAL MATERIALS view switch.
   ========================================================================== */
(function initRhwStabilityPolish() {
  'use strict';
  const app = window.RHWV4;
  if (!app?.command || app.logisticsNavigation) return;


  function setLogisticsView(view = 'materials') {
    const safe = view === 'market' ? 'market' : 'materials';
    document.body.dataset.logisticsView = safe;
    document.querySelectorAll('#rhwLogisticsViewNav [data-logistics-view]').forEach(button => {
      const active = button.dataset.logisticsView === safe;
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.tabIndex = active ? 0 : -1;
    });
    document.getElementById('marketScanSection')?.setAttribute('aria-hidden', safe === 'market' ? 'false' : 'true');
    document.getElementById('materialsScanSection')?.setAttribute('aria-hidden', safe === 'materials' ? 'false' : 'true');
    return safe;
  }

  let pendingPurchaseTarget = null;
  function openPurchaseSource(name, quantity, purpose) {
    const target = typeof purchaseSourceTarget === 'function' ? purchaseSourceTarget(name) : null;
    if (!target) return false;
    pendingPurchaseTarget = { ...target, quantity, purpose };
    app.navigate('command', 'logistics');
    return true;
  }

  function revealPurchaseTarget(target) {
    const planner = document.getElementById('deliveryPlanner');
    if (planner) planner.open = false;
    setLogisticsView(target.view);
    app.supplyRoutes?.showPurchase(target);
    const section = document.getElementById(target.view === 'materials' ? 'materialsScanSection' : 'marketScanSection');
    const card = [...(section?.querySelectorAll('[data-market-commodity]') || [])].find(node => node.dataset.marketCommodity === target.key);
    const focus = card || section;
    if (!focus) return;
    focus.setAttribute('tabindex', '-1');
    focus.classList.add('rhw-target-highlight');
    focus.focus({ preventScroll: true });
    focus.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => focus.classList.remove('rhw-target-highlight'), 4200);
  }

  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-purchase-source]');
    if (!button) return;
    event.preventDefault();
    openPurchaseSource(button.dataset.purchaseSource, Number(button.dataset.purchaseQuantity), button.dataset.purchasePurpose);
  });

  function disableLegacyCommandAutoScroll() {
    const nav = document.getElementById('commandNodeNav');
    if (!nav?.classList.contains('command-module-nav')) return false;
    nav.querySelectorAll('[data-command-node]').forEach(button => {
      if (button.dataset.rhwLegacyScrollDisabled === 'true') return;
      button.dataset.rhwLegacyScrollDisabled = 'true';
      /* The legacy V4 tab bar scrolled its active button into view. COMMAND is
         now a fully visible 2x2 grid on phones, so that scheduled scroll only
         moves the page and fights the real Logistics tool positioning. */
      button.scrollIntoView = () => {};
    });
    return true;
  }

  function ensureLogisticsSwitcher() {
    disableLegacyCommandAutoScroll();
    app.workspaceSurfaces?.restoreMarketScan?.();
    const panel = document.querySelector('[data-command-panel="logistics"]');
    const market = document.getElementById('marketScanSection');
    const materials = document.getElementById('materialsScanSection');
    const legacy = document.getElementById('externalLogisticsPanel');
    if (!panel || !market || !materials || !legacy) return false;

    [market, materials].forEach(surface => {
      surface.hidden = false;
      surface.removeAttribute('hidden');
      surface.style.removeProperty('display');
      surface.style.removeProperty('visibility');
      surface.style.removeProperty('opacity');
    });
    for (const [section, names] of [[materials, MATERIALS_SCAN], [market, MARKET_SCAN]]) {
      if (section.querySelector('.market-jump')) continue;
      const jump = document.createElement('select');
      jump.className = 'market-jump';
      jump.setAttribute('aria-label', 'Jump to a commodity');
      jump.add(new Option('Jump to…', ''));
      for (const name of names) jump.add(new Option(name, keyFromName(name)));
      jump.addEventListener('change', () => {
        const card = [...section.querySelectorAll('.market-card')].find(row => row.dataset.marketCommodity === jump.value);
        jump.value = '';
        if (!card) return;
        card.tabIndex = -1;
        card.focus({ preventScroll: true });
        card.scrollIntoView({ block: 'start' });
      });
      section.querySelector('.market-scan-head').appendChild(jump);
    }
    materials.classList.add('rhw-market-scan-surface');
    market.setAttribute('role', 'tabpanel');
    market.setAttribute('aria-labelledby', 'logisticsShipsTab');
    materials.setAttribute('role', 'tabpanel');
    materials.setAttribute('aria-labelledby', 'logisticsMaterialsTab');
    legacy.setAttribute('aria-hidden', 'true');

    let nav = document.getElementById('rhwLogisticsViewNav');
    if (!nav) {
      nav = document.createElement('nav');
      nav.id = 'rhwLogisticsViewNav';
      nav.className = 'rhw-logistics-view-nav';
      nav.setAttribute('role', 'tablist');
      nav.setAttribute('aria-labelledby', 'logisticsOffersHeading');
      nav.innerHTML = `
        <button type="button" role="tab" id="logisticsMaterialsTab" data-logistics-view="materials" aria-controls="materialsScanSection">
          INDUSTRIAL MATERIALS
        </button>
        <button type="button" role="tab" id="logisticsShipsTab" data-logistics-view="market" aria-controls="marketScanSection">
          SHIP COMPONENTS
        </button>`;
      nav.addEventListener('click', event => {
        const button = event.target.closest('[data-logistics-view]');
        if (button) {
          setLogisticsView(button.dataset.logisticsView);
          revealLogistics();
        }
      });
      nav.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        const buttons = [...nav.querySelectorAll('[data-logistics-view]')];
        const current = buttons.indexOf(document.activeElement);
        if (current < 0) return;
        event.preventDefault();
        let next = current;
        if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = buttons.length - 1;
        else next = (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next].focus();
        buttons[next].click();
      });
    }

    if (nav.nextElementSibling !== market) panel.insertBefore(nav, market);
    if (market.nextElementSibling !== materials) market.insertAdjacentElement('afterend', materials);
    if (materials.nextElementSibling !== legacy) materials.insertAdjacentElement('afterend', legacy);

    setLogisticsView(document.body.dataset.logisticsView || 'materials');
    return true;
  }

  function revealLogistics() {
    if (window.innerWidth > 760) return;
    const started = performance.now();
    const settleMs = 850;
    let runs = 0;

    const align = now => {
      if (document.getElementById('deliveryPlanner')?.open || document.activeElement?.closest?.('.market-card, .market-jump')) return;
      if (document.body.dataset.workspace !== 'command' || document.body.dataset.commandNode !== 'logistics') return;
      runs += 1;
      const root = document.scrollingElement || document.documentElement;
      const primary = document.getElementById('rhwAppNav');
      const nav = document.getElementById('rhwLogisticsViewNav');
      const launcher = document.querySelector('.rhw-supply-launcher');
      const section = document.getElementById(document.body.dataset.logisticsView === 'materials' ? 'materialsScanSection' : 'marketScanSection');
      const price = section?.querySelector('[data-market-sort="price"]');
      const stock = section?.querySelector('[data-market-sort="stock"]');
      let delta = 0;
      if (primary && nav && price && stock) {
        const visibleTop = 12;
        const visibleBottom = primary.getBoundingClientRect().top - 12;
        const navTop = nav.getBoundingClientRect().top;
        const sortBottom = Math.max(price.getBoundingClientRect().bottom, stock.getBoundingClientRect().bottom);
        const launcherTop = launcher?.getBoundingClientRect().top ?? navTop;
        const toolsTop = sortBottom - launcherTop <= visibleBottom - visibleTop ? launcherTop : navTop;
        if (toolsTop < visibleTop) delta = toolsTop - visibleTop;
        else if (sortBottom > visibleBottom) delta = Math.min(sortBottom - visibleBottom, toolsTop - visibleTop);
        if (Math.abs(delta) > 2) {
          const maxScroll = Math.max(0, root.scrollHeight - window.innerHeight);
          root.scrollTop = Math.max(0, Math.min(maxScroll, root.scrollTop + delta));
        }
      }
      document.documentElement.dataset.rhwLogisticsRevealRuns = String(runs);
      document.documentElement.dataset.rhwLogisticsRevealDelta = String(Math.round(delta));
      document.documentElement.dataset.rhwLogisticsRevealScroll = String(Math.round(root.scrollTop));
      if (now - started < settleMs) requestAnimationFrame(align);
    };

    requestAnimationFrame(align);
  }

  function selfTest() {
    const failures = [];
    const panel = document.querySelector('[data-command-panel="logistics"]');
    const nav = document.getElementById('rhwLogisticsViewNav');
    const market = document.getElementById('marketScanSection');
    const materials = document.getElementById('materialsScanSection');
    const legacy = document.getElementById('externalLogisticsPanel');
    const commandButtons = [...document.querySelectorAll('#commandNodeNav [data-command-node]')];
    if (!panel || !nav || nav.parentElement !== panel || nav.nextElementSibling !== market) failures.push('logistics-nav-order');
    if (market?.nextElementSibling !== materials || materials?.nextElementSibling !== legacy) failures.push('logistics-surface-order');
    if (nav?.querySelectorAll('[data-logistics-view]').length !== 2) failures.push('logistics-tabs');
    if (!market || !materials || !materials.classList.contains('rhw-market-scan-surface')) failures.push('logistics-surfaces');
    if (!commandButtons.length || commandButtons.some(button => button.dataset.rhwLegacyScrollDisabled !== 'true')) failures.push('legacy-command-scroll');
    if (typeof setLogisticsView !== 'function') failures.push('logistics-view-api');
    return failures;
  }


  app.lifecycle.on('command:ready', 'logistics-views', 40, () => {
      if (!ensureLogisticsSwitcher()) throw new Error('RHW STABILITY COULD NOT MOUNT LOGISTICS VIEWS');
      const failures = selfTest();
      if (failures.length) throw new Error(`RHW STABILITY SELF TEST FAILED: ${failures.join(', ')}`);
  });

  app.lifecycle.on('command:before-activate', 'logistics-scroll', 10, disableLegacyCommandAutoScroll);
  app.lifecycle.on('command:activated', 'logistics-views', 40, ({ node, previous }) => {
      if (node === 'logistics') {
        const purchaseTarget = pendingPurchaseTarget;
        pendingPurchaseTarget = null;
        requestAnimationFrame(() => {
          if (app.state.activeWorkspace !== 'command' || app.state.commandNode !== 'logistics') return;
          ensureLogisticsSwitcher();
          if (purchaseTarget) revealPurchaseTarget(purchaseTarget);
          else {
            if (previous !== 'logistics') setLogisticsView('materials');
            revealLogistics();
          }
        });
      }
  });

  app.logisticsNavigation = {
    ensureLogisticsSwitcher,
    setLogisticsView,
    openPurchaseSource,
    revealLogistics,
    disableLegacyCommandAutoScroll,
    selfTest
  };
})();
