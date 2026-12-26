/* Small, shared seven-day history for the briefing and full manifest.
   Observations stay separate from the last two local inventory readings. */
(function initStockTrends() {
  'use strict';
  const app = window.RHWV4;
  const history = app.stockHistory;
  const esc = escapeHTML;
  const asOf = new Intl.DateTimeFormat('en-GB', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' });
  let samples = [], updated = 0, pending = false, failed = false;
  let frame = 0;
  const plots = new Map();

  // Shared scale in time. Preserve empty intervals and isolated samples,
  // including real zeros. A nearly flat line should not oscillate wildly.
  function trace(series, start, end) {
    if (!series.measured.length || end <= start) return '';
    const values = series.measured.map(p => p.amount);
    const low = Math.min(...values), high = Math.max(...values);
    const range = Math.max(1, high - low, high * .04);
    let path = '', lastTime = null;
    for (const point of series.points) {
      if (point.amount === null) { lastTime = null; continue; }
      const x = 2 + 96 * (point.time - start) / (end - start);
      const y = 13 - 20 * (point.amount - (low + high) / 2) / range;
      const connected = lastTime !== null && point.time - lastTime <= (point.gap ?? history.gap);
      path += (connected ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2) + (connected ? '' : 'l0 0');
      lastTime = point.time;
    }
    return path;
  }

  function plotFor(key) {
    if (plots.has(key)) return plots.get(key);
    const end = updated, start = history.periodStart(end, '7');
    const series = history.summarize(samples, key, start, end);
    const path = trace(series, start, end);
    const overdue = series.last && end - series.last.time > (series.last.gap ?? history.gap);
    const direction = overdue || series.delta === null ? 'muted' : series.delta > 0 ? 'up' : series.delta < 0 ? 'down' : 'flat';
    const change = series.delta === null ? 'One observation' :
      'Recorded change ' + (series.delta > 0 ? '+' : '') + app.util.number(series.delta);
    const description = path ? `${change} · ${series.measured.length} samples · Last ${asOf.format(series.last.time)}` : '';
    const plot = { path, direction, overdue, description };
    plots.set(key, plot);
    return plot;
  }

  function button(name) {
    return `<button type="button" class="stock-trend" data-trend="${esc(keyFromName(name))}" data-trend-name="${esc(name)}"
      aria-label="Seven-day history for ${esc(name)}" aria-controls="inventoryHistoryPanel" disabled><span>7d</span></button>`;
  }

  function paint() {
    const view = app.state.inventoryView;
    if (app.state.activeWorkspace !== 'command' || app.state.commandNode !== 'inventory' ||
        document.hidden || !['status','manifest'].includes(view)) return;
    const area = document.getElementById(view === 'status' ? 'inventoryStatusPanel' : 'inventoryManifestPanel');
    if (!area || area.hidden || (area.classList.contains('is-quick') && hasVerifiedTelemetry())) return;
    const nodes = area.querySelectorAll('button[data-trend]');
    if (!nodes.length) return;
    const now = Date.now();
    const online = navigator.onLine !== false;
    const due = !updated || now - updated >= (failed ? 60000 : 300000);
    if (online && due && !pending) {
      pending = true;
      history.loadArchive(now, '7').then(records => {
        if (!records.length && samples.length) throw new Error('Missing stock history index');
        receive(records);
      }).catch(() => {
        failed = true;
        updated = Date.now();
        plots.clear();
      }).finally(() => { pending = false; schedule(); });
    }
    const revision = [updated, pending, online].join('/');
    for (const node of nodes) {
      if (node.dataset.painted === revision) continue;
      node.dataset.painted = revision;
      const name = node.dataset.trendName;
      const plot = plotFor(node.dataset.trend);
      const outOfDate = !online || failed || plot.overdue;
      const empty = !online ? 'Offline' : pending ? 'Loading' : failed ? 'Unavailable' : 'No samples';
      const label = plot.path ? `Open seven-day history for ${name}. ${plot.description}${outOfDate ? ' · Last available archive' : ''}`
        : `Seven-day history for ${name} · ${empty}`;
      node.disabled = !plot.path;
      node.title = label;
      node.setAttribute('aria-label', label);
      node.dataset.direction = outOfDate ? 'muted' : plot.direction;
      node.innerHTML = plot.path
        ? `<span>${outOfDate ? 'Past' : '7d'}</span><svg aria-hidden="true" viewBox="0 0 100 26" preserveAspectRatio="none"><path d="${plot.path}" vector-effect="non-scaling-stroke"/></svg>`
        : `<span>7d</span><small>${pending && online ? '…' : '—'}</small>`;
    }
  }

  function receive(records) {
    updated = Date.now();
    failed = false;
    const start = history.periodStart(updated, '7');
    samples = records.filter(record => record.time >= start && record.time <= updated);
    plots.clear();
    schedule();
  }

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; paint(); });
  }

  app.lifecycle.on('command:ready', 'trend-links', 96, () => {
    document.addEventListener('click', event => {
      const button = event.target.closest('button[data-trend]');
      if (button && !button.disabled) history.openWeek(button.dataset.trend, samples, updated, failed || navigator.onLine === false);
    });
    for (const event of ['online','offline']) window.addEventListener(event, schedule);
    document.addEventListener('visibilitychange', schedule);
    schedule();
  });
  app.lifecycle.on('inventory:view', 'stock-trends', 95, schedule);
  app.lifecycle.on('command:activated', 'stock-trends', 95, schedule);
  app.stockTrends = { button, trace, receive, schedule };
})();
