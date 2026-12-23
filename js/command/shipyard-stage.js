/* The stock view updates frequently. Keep a single inspection surface alive
   across refreshes and only start WebGL when the Shipyard becomes visible. */
const YARD_GROUPS = Object.freeze({
  turretlarge: ['Large turrets', '#ceb4ff'], turretmedium: ['Medium turrets', '#ffcf80'],
  turretsmall: ['Small turrets', '#84dffa'], turret: ['Turrets', '#ffd081'],
  weapon: ['Guns', '#9ad9ff'], scanner: ['Scanner', '#94e8dc'], miner: ['Mining', '#b5a3ff'],
  torpedo: ['Torpedo', '#f99992'], mine: ['Mine dropper', '#a6f2bc']
});
function yardFilters(hull, filter) {
  const mounts = SHIPYARD_SPECS[hull.key]?.mounts;
  if (!mounts) return '';
  const entries = Object.entries(mounts);
  const total = entries.reduce((n, [, positions]) => n + positions.length, 0);
  return `<div class="yard-filters" role="group" aria-label="Mount groups">
    <button type="button" data-yard-filter="all" aria-pressed="${filter === 'all'}">All <b>${total}</b></button>
    ${entries.map(([key, locations]) => `<button type="button" data-yard-filter="${key}" aria-pressed="${filter === key}">
      <i aria-hidden="true" style="--marker:${YARD_GROUPS[key][1]}"></i>${YARD_GROUPS[key][0]} <b>${locations.length}</b>
    </button>`).join('')}</div>`;
}

function createShipyardStage(slot) {
  const app = window.RHWV4;
  const order = CAPITAL_SHIPYARD.divisions.flatMap(division =>
    CAPITAL_SHIPYARD.hulls.filter(hull => hull.division === division.key));
  const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
  const divisionIcons = {
    naval: 'M12 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5M12 7v15M7 10h10M2 14l3-1.5L6 16M22 14l-3-1.5L18 16M4 13c0 4 3 7 8 9 5-2 8-5 8-9',
    mining: 'M14 7 2.8 18.2a2 2 0 0 0 3 3L17 10M5 4c6-2 9-1 12 2l1 1c3 3 4 6 2 12C18 12 12 6 5 4ZM15 4l2-2 5 5-2 2',
    civilian: 'M12 2 2.5 7v10l9.5 5 9.5-5V7zM2.5 7l9.5 5 9.5-5M12 12v10M7.25 4.5l9.5 5v4'
  };
  const divisions = CAPITAL_SHIPYARD.divisions.map(d => {
    const count = order.filter(h => h.division === d.key).length;
    const label = d.short[0] + d.short.slice(1).toLowerCase();
    return `<button type="button" data-shipyard-division="${d.key}" aria-controls="yardViewer yardPanel yardCards"
      title="${escapeHTML(d.subtitle)}" aria-label="${escapeHTML(label)}, ${count} ships">
      ${icon(divisionIcons[d.key])}${escapeHTML(label)}<small>${count}</small></button>`;
  }).join('');
  const control = (key, title, path) => `<button type="button" class="yard-icon" data-yard-action="${key}"
    aria-label="${title}" title="${title}">${icon(path)}</button>`;
  slot.innerHTML = `<div class="yd-nav yard-tabs" role="group" aria-label="Shipyard divisions">${divisions}</div>
    <div class="yard-stage" id="yardViewer" role="region" aria-label="Hull inspection" data-view="poster">
      <div class="yard-heading">
        <div aria-live="polite" aria-atomic="true"><div class="yard-class"></div><h3></h3></div>
        <div class="yard-controls">
          <button type="button" data-yard-desk="ships" class="yard-choose" aria-haspopup="dialog" aria-label="Select a ship" title="Select a ship">Ships ${icon('M6 9l6 6 6-6')}</button>
          <div class="yard-surface" role="group" aria-label="Hull finish">
            <button type="button" data-yard-action="paint" aria-pressed="true">Textured</button>
            <button type="button" data-yard-action="clay" aria-pressed="false">Hull only</button>
          </div>
          ${control('expand', 'Expand ship view', 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6')}
          ${control('close', 'Close expanded view', 'M6 6l12 12M6 18 18 6')}
        </div>
      </div>
      <div class="yard-viewport">
        <img class="yard-poster" alt="" width="640" height="326" decoding="async" loading="lazy">
        <canvas tabindex="0" hidden aria-describedby="yardHint"></canvas>
        <div class="yard-markers" aria-hidden="true"></div>
      </div>
      <div class="yard-browse">
        <div class="yard-controls">
          ${control('prev', 'Previous hull', 'M15 5l-7 7 7 7')}
          <span class="yard-index"></span>
          ${control('next', 'Next hull', 'M9 5l7 7-7 7')}
        </div>
        <span id="yardHint" role="status"></span>
        <span class="yard-xray">X-ray · both sides</span>
        <button type="button" data-yard-action="retry" hidden>Retry 3D</button>
        <button type="button" data-yard-desk="track" class="yard-pin"></button>
      </div>
      <div class="yard-tools">
        <div class="yard-presets" role="group" aria-label="Viewing angle">
          ${['3/4','Side','Top','Bow','Stern'].map((name, i) =>
            `<button type="button" data-yard-pose="${i}" aria-pressed="${!i}">${name}</button>`).join('')}
        </div>
        <div class="yard-zoom" role="group" aria-label="Zoom">
          ${control('minus','Zoom out','M5 12h14')}
          <output aria-label="Zoom level">100%</output>
          ${control('plus','Zoom in','M5 12h14M12 5v14')}
          ${control('reset','Reset view','M4 10a8 8 0 1 1 1.2 7M4 4v6h6')}
        </div>
      </div>
      <div class="yard-expanded-filters"></div>
    </div><dialog class="yard-expanded" aria-label="Expanded ship view"></dialog>`;

  const stage = slot.querySelector('.yard-stage');
  const divisionButtons = slot.querySelectorAll('[data-shipyard-division]');
  const dialog = slot.querySelector('dialog');
  const expand = stage.querySelector('[data-yard-action="expand"]');
  const retry = stage.querySelector('[data-yard-action="retry"]');
  const hint = stage.querySelector('#yardHint');
  const poster = stage.querySelector('img');
  const canvas = stage.querySelector('canvas');
  const markers = stage.querySelector('.yard-markers');
  const filters = stage.querySelector('.yard-expanded-filters');
  let hull, index, renderer, pending;
  let visible = false;
  let camera = null, technical = false, group = 'all';

  // Use the very same orthographic transform as the renderer, including
  // user zoom, pan and current hull fit. Opposite faces can share a pixel.
  function projectMounts(view) {
    camera = view;
    if (!technical || !view || canvas.hidden) {
      if (markers.firstChild) markers.replaceChildren();
      return;
    }
    const { R, px, dx, dy, w, h } = view;
    const clusters = [], width = markers.clientWidth, height = markers.clientHeight;
    for (const [key, positions] of Object.entries(SHIPYARD_SPECS[hull.key]?.mounts || {})) {
      if (group !== 'all' && group !== key) continue;
      for (const [x, y, z] of positions) {
        const left = (1 + (x * R[0] + y * R[3]) * px / w + dx) * width / 2;
        const top = (1 - (x * R[1] + y * R[4] + z * R[7]) * px / h - dy) * height / 2;
        if (left < 0 || left > width || top < 0 || top > height) continue;
        const near = clusters.find(c => Math.hypot(c.left - left, c.top - top) < (c.n === 1 ? 12 : 17));
        if (!near) clusters.push({ left, top, key, n: 1 });
        else {
          near.left = (near.left * near.n + left) / (near.n + 1);
          near.top = (near.top * near.n + top) / (near.n + 1);
          if (near.key !== key) near.key = null;
          near.n++;
        }
      }
    }
    while (markers.childElementCount > clusters.length) markers.lastChild.remove();
    clusters.forEach(({ key, left, top, n }, i) => {
      const el = markers.children[i] || markers.appendChild(document.createElement('i'));
      el.style.cssText = `left:${left}px;top:${top}px;--marker:${key ? YARD_GROUPS[key][1] : '#eef6fc'}`;
      const label = n > 1 ? String(n) : '';
      if (el.textContent !== label) el.textContent = label;
    });
  }

  function inspect(enabled, filter) {
    technical = enabled;
    group = filter;
    stage.classList.toggle('yard-technical', enabled);
    const key = [hull.key, technical, dialog.open].join(':');
    if (filters.dataset.key !== key) {
      filters.innerHTML = dialog.open && technical ? yardFilters(hull, filter) : '';
      filters.dataset.key = key;
    }
    for (const btn of filters.querySelectorAll('button')) btn.setAttribute('aria-pressed', btn.dataset.yardFilter === group);
    projectMounts(camera);
  }

  function status(mode, message) {
    stage.dataset.view = mode;
    canvas.hidden = mode !== 'model';
    poster.hidden = !canvas.hidden;
    retry.hidden = mode !== 'error';
    hint.textContent = message;
    if (mode !== 'model') projectMounts(null);
  }

  async function load() {
    pending?.abort();
    const request = new AbortController();
    const key = hull.key;
    pending = request;
    status('loading', 'Loading 3D…');
    const timer = setTimeout(() => request.abort(), 18000);
    try {
      const module = await import(new URL('js/shipyard/viewer.mjs', document.baseURI).href);
      if (pending !== request) return;
      renderer ??= module.createViewer(stage, () => {
        pending?.abort();
        pending = null;
        status('error', '3D interrupted');
      }, projectMounts);
      await renderer.load(key, request.signal);
      if (pending !== request) return;
      const touch = matchMedia('(pointer:coarse)').matches;
      status('model', touch ? 'Drag to rotate · Pinch to zoom' : 'Drag to rotate · Scroll to zoom');
      renderer.draw();
    } catch (error) {
      if (pending !== request) return;
      status('error', navigator.onLine ? '3D unavailable' : 'Offline · Still view');
    } finally {
      clearTimeout(timer);
      if (pending === request) pending = null;
    }
  }

  function visibility() {
    const active = app.state.activeWorkspace === 'command' && app.state.commandNode === 'shipyard';
    if (visible === active) return;
    visible = active;
    if (!active) {
      if (dialog.open) dialog.close();
      if (pending) {
        pending.abort();
        pending = null;
        status('poster', '');
      }
    } else if (hull) {
      if (stage.dataset.view !== 'model') load();
      else renderer.draw();
    }
  }

  function select(entry) {
    if (entry.key === hull?.key) return;
    hull = entry;
    index = order.findIndex(item => item.key === hull.key);
    stage.dataset.hull = hull.key;
    for (const button of divisionButtons) {
      button.setAttribute('aria-pressed', button.dataset.shipyardDivision === hull.division);
    }
    stage.querySelector('h3').textContent = hull.label;
    const type = stage.querySelector('.yard-class');
    type.dataset.division = hull.division;
    type.textContent = hull.subtitle.replace(/^Civilian /, '');
    stage.querySelector('.yard-index').textContent = `${String(index + 1).padStart(2, '0')} / ${String(order.length).padStart(2, '0')}`;
    poster.src = `./assets/shipyard/${hull.key}.webp`;
    poster.alt = hull.name;
    canvas.setAttribute('aria-label', `${hull.name}. Arrow keys rotate, plus and minus zoom, Home resets.`);
    status('poster', '');
    if (visible) load();
  }

  stage.addEventListener('click', event => {
    const action = event.target.closest('button')?.dataset.yardAction;
    if (action === 'expand') {
      dialog.append(stage);
      dialog.showModal();
      inspect(technical, group);
      stage.querySelector('[data-yard-action="close"]').focus({ preventScroll: true });
    } else if (action === 'close') dialog.close();
    else if (action === 'retry') load();
    else if (action === 'prev' || action === 'next') {
      const step = action === 'next' ? 1 : -1;
      app.shipyard.selectHull(order[(index + step + order.length) % order.length].key);
    }
  });
  dialog.addEventListener('close', () => {
    dialog.before(stage);
    inspect(technical, group);
    if (visible) expand.focus({ preventScroll: true });
  });
  new ResizeObserver(() => {
    if (visible && !canvas.hidden) renderer?.draw();
  }).observe(stage.querySelector('.yard-viewport'));
  app.lifecycle.on('command:activated', 'shipyard-inspection', 65, visibility);
  app.onRender('workspace', () => queueMicrotask(visibility));
  window.addEventListener('online', () => {
    if (visible && stage.dataset.view === 'error') load();
  });
  visibility();
  return { select, inspect, stage };
}
