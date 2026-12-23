/* The stock view updates frequently. Keep a single inspection surface alive
   across refreshes and only start WebGL when the Shipyard becomes visible. */
function createShipyardStage(slot) {
  const app = window.RHWV4;
  const order = CAPITAL_SHIPYARD.divisions.flatMap(division =>
    CAPITAL_SHIPYARD.hulls.filter(hull => hull.division === division.key));
  const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
  const control = (key, title, path) => `<button type="button" class="yard-icon" data-yard-action="${key}"
    aria-label="${title}" title="${title}">${icon(path)}</button>`;
  slot.innerHTML = `<div class="yard-stage" role="region" aria-label="Hull inspection" data-view="poster">
      <div class="yard-heading">
        <div aria-live="polite" aria-atomic="true"><div class="yard-class"></div><h3></h3></div>
        <div class="yard-controls">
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
      </div>
      <div class="yard-browse">
        <div class="yard-controls">
          ${control('prev', 'Previous hull', 'M15 5l-7 7 7 7')}
          <span class="yard-index"></span>
          ${control('next', 'Next hull', 'M9 5l7 7-7 7')}
        </div>
        <span id="yardHint" role="status"></span>
        <button type="button" data-yard-action="retry" hidden>Retry 3D</button>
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
    </div><dialog class="yard-expanded" aria-label="Expanded ship view"></dialog>`;

  const stage = slot.querySelector('.yard-stage');
  const dialog = slot.querySelector('dialog');
  const expand = stage.querySelector('[data-yard-action="expand"]');
  const retry = stage.querySelector('[data-yard-action="retry"]');
  const hint = stage.querySelector('#yardHint');
  const poster = stage.querySelector('img');
  const canvas = stage.querySelector('canvas');
  let hull, index, renderer, pending;
  let visible = false;

  function status(mode, message) {
    stage.dataset.view = mode;
    canvas.hidden = mode !== 'model';
    poster.hidden = !canvas.hidden;
    retry.hidden = mode !== 'error';
    hint.textContent = message;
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
      });
      if (!renderer) {
        status('poster', 'Still view · WebGL 2 unavailable');
        return;
      }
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
    stage.querySelector('h3').textContent = hull.label;
    stage.querySelector('.yard-class').textContent = `${hull.division} / ${hull.subtitle.replace(/^Civilian /, '')}`;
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
      stage.querySelector('[data-yard-action="close"]').focus({ preventScroll: true });
    } else if (action === 'close') dialog.close();
    else if (action === 'retry') load();
    else if (action === 'prev' || action === 'next') {
      const step = action === 'next' ? 1 : -1;
      app.shipyard.selectHull(order[(index + step + order.length) % order.length].key);
    }
  });
  dialog.addEventListener('close', () => {
    slot.prepend(stage);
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
  return { select };
}
