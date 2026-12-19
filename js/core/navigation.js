/* ==========================================================================
   RHW WEB APP · NAVIGATION HIERARCHY
   Keeps daily destinations in one persistent desktop sidebar or compact row.
   Auxiliary navigation stays mounted for route contracts without duplicate UI.
   ========================================================================== */
(function initRhwV4NavigationHierarchy() {
  'use strict';
  const app = window.RHWV4;
  if (!app) return;

  const SUBNAV_IDS = Object.freeze({
    command: 'commandNodeNav',
    operations: 'operationsNodeNav',
    pricecheck: null,
    comms: 'commsNodeNav'
  });
  let unsubscribeWorkspace = null;
  let sizeObserver = null;
  let resizeBound = false;

  function safeWorkspace(value) {
    return Object.prototype.hasOwnProperty.call(SUBNAV_IDS, value) ? value : 'command';
  }

  function ensureShell() {
    const rootNav = document.getElementById('rhwAppNav');
    const inner = rootNav?.querySelector('.app-nav-inner');
    const tabs = inner?.querySelector('.app-tabs');
    if (!rootNav || !inner || !tabs) return false;

    let cluster = document.getElementById('appNavigationCluster');
    if (!cluster) {
      cluster = document.createElement('div');
      cluster.id = 'appNavigationCluster';
      cluster.className = 'app-navigation-cluster';
      tabs.insertAdjacentElement('beforebegin', cluster);
      cluster.appendChild(tabs);

      const slot = document.createElement('div');
      slot.id = 'appContextNavSlot';
      slot.className = 'app-context-nav-slot';
      slot.setAttribute('aria-label', 'Active workspace navigation');
      cluster.appendChild(slot);
    }
    document.documentElement.classList.add('rhw-workbench');
    document.querySelectorAll('.app-workspace').forEach(panel => panel.setAttribute('role', 'region'));
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'RHW workspaces');
    tabs.querySelectorAll('[data-workspace]').forEach(button => {
      button.setAttribute('role', 'button');
      button.removeAttribute('aria-selected');
      button.setAttribute('aria-pressed', String(button.dataset.workspace === app.state.activeWorkspace));
      button.tabIndex = 0;
    });
    let primary = document.getElementById('appCommandNavSlot');
    if (!primary) {
      primary = document.createElement('div');
      primary.id = 'appCommandNavSlot';
      primary.className = 'app-command-nav-slot';
      tabs.querySelector('[data-workspace="command"]').insertAdjacentElement('afterend', primary);
    }
    const commandNav = document.getElementById('commandNodeNav');
    if (commandNav && commandNav.parentElement !== primary) primary.appendChild(commandNav);
    // Daily destinations stay visible while secondary workspaces are open.
    let secondary = document.getElementById('appSecondaryNav');
    if (!secondary) {
      secondary = document.createElement('div');
      secondary.id = 'appSecondaryNav';
      secondary.className = 'app-secondary-nav';
      rootNav.insertAdjacentElement('afterend', secondary);
    }
    const slot = document.getElementById('appContextNavSlot');
    const brand = document.querySelector('.app-nav-brand');
    if (slot && slot.parentElement !== secondary) secondary.prepend(slot);
    const motto = inner.querySelector('.command-motto');
    if (brand && brand.nextElementSibling !== motto) inner.insertBefore(brand, motto);
    return true;
  }

  function ensureHome(nav, workspace) {
    let home = nav.dataset.navHomeId ? document.getElementById(nav.dataset.navHomeId) : null;
    if (home) return home;

    home = document.createElement('span');
    home.id = `${nav.id}Home`;
    home.className = 'workspace-subnav-home';
    home.hidden = true;
    nav.insertAdjacentElement('beforebegin', home);
    nav.dataset.navHomeId = home.id;
    nav.dataset.workspaceOwner = workspace;
    return home;
  }

  function restore(nav) {
    if (!nav) return;
    const home = nav.dataset.navHomeId ? document.getElementById(nav.dataset.navHomeId) : null;
    if (home) home.insertAdjacentElement('afterend', nav);
    nav.classList.remove('app-mounted-subnav');
  }

  function updateStickyOffset() {
    const rootNav = document.getElementById('rhwAppNav');
    const mobile = window.matchMedia('(max-width: 1100px)').matches;
    const height = mobile && rootNav ? Math.ceil(rootNav.getBoundingClientRect().height) : 0;
    document.documentElement.style.setProperty('--rhw-dock-height', `${height}px`);
  }

  function installBbcodeCollapse() {
    const panel = document.querySelector('.bbcode-panel');
    const head = panel?.querySelector('.comms-panel-head');
    if (!panel || !head || document.getElementById('toggleBbcodePanelBtn')) return Boolean(panel && head);

    panel.classList.add('v40-collapsed');
    const small = head.querySelector('small');
    const actions = document.createElement('div');
    actions.className = 'comms-bbcode-head-actions';
    if (small) actions.appendChild(small);

    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'toggleBbcodePanelBtn';
    button.className = 'comms-bbcode-toggle';
    button.setAttribute('aria-expanded', 'false');
    button.textContent = 'SHOW BB CODE';
    button.addEventListener('click', () => {
      const collapsed = panel.classList.toggle('v40-collapsed');
      button.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      button.textContent = collapsed ? 'SHOW BB CODE' : 'HIDE BB CODE';
    });
    actions.appendChild(button);
    head.appendChild(actions);
    return true;
  }

  function sync(workspace = app.state.activeWorkspace || document.body.dataset.workspace || 'command') {
    if (!ensureShell()) return false;
    const active = safeWorkspace(workspace);
    document.querySelectorAll('#commandNodeNav [data-command-node]').forEach(button => {
      const selected = active === 'command' && button.dataset.commandNode === app.state.commandNode;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-current', selected ? 'page' : 'false');
    });
    const slot = document.getElementById('appContextNavSlot');
    const target = document.getElementById(SUBNAV_IDS[active]);
    if (!slot) return false;

    [...slot.querySelectorAll(':scope > .workspace-subnav')].forEach(nav => {
      if (nav !== target) restore(nav);
    });

    /* data-workspace is reserved for the actual workspace tabs. */
    slot.dataset.activeWorkspace = active;
    document.getElementById('appSecondaryNav').hidden = true;
    if (!target) {
      requestAnimationFrame(updateStickyOffset);
      return SUBNAV_IDS[active] === null;
    }

    const mount = active === 'command' ? document.getElementById('appCommandNavSlot') : slot;
    if (active !== 'command') ensureHome(target, active);
    if (target.parentElement !== mount) mount.appendChild(target);
    target.classList.add('app-mounted-subnav');
    requestAnimationFrame(updateStickyOffset);
    return true;
  }

  function selfTest() {
    const failures = [];
    const active = safeWorkspace(app.state.activeWorkspace || document.body.dataset.workspace || 'command');
    const slot = document.getElementById('appContextNavSlot');
    const expectedId = SUBNAV_IDS[active];
    const mount = active === 'command' ? document.getElementById('appCommandNavSlot') : slot;
    const mounted = mount?.querySelector(':scope > .workspace-subnav');

    if (!document.getElementById('appNavigationCluster')) failures.push('missing-cluster');
    if (!slot) failures.push('missing-context-slot');
    if (slot?.hasAttribute('data-workspace')) failures.push('context-slot-workspace-collision');
    if (slot?.dataset.activeWorkspace !== active) failures.push(`context-slot-state:${active}`);
    if (expectedId ? mounted?.id !== expectedId : Boolean(mounted)) failures.push(`mounted-subnav:${expectedId || 'none'}`);
    if (!document.querySelector(`.app-tabs [data-workspace="${active}"].active`)) failures.push(`active-workspace-tab:${active}`);
    if (!document.getElementById('toggleBbcodePanelBtn')) failures.push('missing-bbcode-collapse');
    return failures;
  }

  function init() {
    if (!ensureShell()) return false;

    sync();
    installBbcodeCollapse();
    updateStickyOffset();

    unsubscribeWorkspace?.();
    unsubscribeWorkspace = app.onRender('workspace', () => sync());

    sizeObserver?.disconnect();
    const rootNav = document.getElementById('rhwAppNav');
    if (rootNav && typeof ResizeObserver === 'function') {
      sizeObserver = new ResizeObserver(updateStickyOffset);
      sizeObserver.observe(rootNav);
    }
    if (!resizeBound) {
      window.addEventListener('resize', updateStickyOffset, { passive: true });
      resizeBound = true;
    }
    return true;
  }

  app.navHierarchy = { init, sync, selfTest, updateStickyOffset, installBbcodeCollapse };
})();
