/* Read GitHub's stock archive independently of the live stock feed. */
(function initStockHistory() {
  'use strict';
  const app = window.RHWV4;
  const archive = 'https://raw.githubusercontent.com/PhyteHQ/RHW/stock-history';
  const hour = 3600000;
  const day = 24 * hour;
  const gap = 8 * hour;
  const roles = DASHBOARD_CONFIG.roles;
  const groups = {
    supplies: new Set(roles.maintenance.map(keyFromName)),
    imports: new Set([...roles.procurement, ...roles.feedstock].map(keyFromName)),
    exports: new Set(roles.export.map(keyFromName))
  };
  const stamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
  const compact = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 });
  const state = { days: 7, group: 'all', item: '', samples: [], checkedAt: 0, pending: false, error: false };
  let panel;
  let chart;

  function monthOf(time) { return new Date(time).toISOString().slice(0, 7); }

  function parseMonth(data, month) {
    if (data?.schema !== 1 || data.month !== month || !Array.isArray(data.samples) || !data.samples.length) {
      throw new Error('Invalid stock history file');
    }
    let previous = 0;
    return data.samples.map(sample => {
      const time = Date.parse(sample?.at);
      if (!Number.isFinite(time) || time <= previous || monthOf(time) !== month
        || !sample.stock || typeof sample.stock !== 'object' || Array.isArray(sample.stock)) {
        throw new Error('Invalid stock sample');
      }
      previous = time;
      const stock = new Map();
      for (const [name, amount] of Object.entries(sample.stock)) {
        if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Invalid stock quantity');
        const key = keyFromName(name);
        if (key && !stock.has(key)) stock.set(key, { name: displayName({ name }), amount });
      }
      if (!stock.size) throw new Error('Empty stock sample');
      return { time, stock };
    });
  }

  async function loadArchive(now) {
    const index = await fetchWithTimeout(`${archive}/index.json`, { cache: 'no-cache' }, 10000, response => {
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Stock history index unavailable');
      return response.json();
    });
    if (!index) return [];
    const latest = Date.parse(index.latest);
    if (index.schema !== 1 || !Number.isFinite(latest) || latest > now + 5 * 60000
      || !Array.isArray(index.months) || index.months.some(month => !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      || !index.months.includes(monthOf(latest))) throw new Error('Invalid stock history index');
    const first = monthOf(now - 30 * day);
    const wanted = [...new Set(index.months.filter(month => month >= first && month <= monthOf(latest)))];
    if (!wanted.length) wanted.push(monthOf(latest));
    const files = await Promise.all(wanted.sort().map(async month => {
      const url = `${archive}/months/${month}.json?v=${encodeURIComponent(index.latest)}`;
      return parseMonth(await fetchJsonWithTimeout(url, {}, 10000), month);
    }));
    const samples = files.flat().filter(sample => sample.time <= latest);
    if (samples.at(-1)?.time !== latest) throw new Error('Stock history has not finished updating');
    return samples;
  }

  function mount() {
    panel = document.getElementById('inventoryHistoryPanel');
    if (!panel) return;
    panel.innerHTML = `<div class="stock-history">
      <header class="stock-history-head">
        <div><h2>Inventory history</h2><p class="stock-history-status" data-history-status role="status">Waiting for the first snapshot.</p></div>
        <div class="stock-history-period" role="group" aria-label="History period">
          <button type="button" data-history-days="7" aria-pressed="true">7 days</button>
          <button type="button" data-history-days="30" aria-pressed="false">30 days</button>
        </div>
      </header>
      <div class="stock-history-filters">
        <label><span>Group</span><select data-history-group>
          <option value="all">All commodities</option>
          <option value="supplies">Facility supplies</option>
          <option value="imports">Import materials</option>
          <option value="exports">Export goods</option>
        </select></label>
        <label><span>Commodity</span><select data-history-item disabled></select></label>
        <button type="button" data-history-refresh>Refresh history</button>
      </div>
      <div class="stock-history-results" hidden>
        <dl class="stock-history-metrics">
          <div><dt>First in period</dt><dd><strong data-history-first>—</strong><small data-history-first-at></small></dd></div>
          <div><dt>Last recorded</dt><dd><strong data-history-last>—</strong><small data-history-last-at></small></dd></div>
          <div><dt>Net change</dt><dd><strong data-history-delta>—</strong><small data-history-count></small></dd></div>
        </dl>
        <figure class="stock-history-figure">
          <canvas role="img"></canvas><figcaption></figcaption>
        </figure>
      </div>
    </div>`;
    panel.addEventListener('click', event => {
      const period = event.target.closest('[data-history-days]');
      if (period) {
        state.days = Number(period.dataset.historyDays);
        render();
      }
      if (event.target.closest('[data-history-refresh]')) refresh();
    });
    panel.addEventListener('change', event => {
      if (event.target.matches('[data-history-group]')) state.group = event.target.value;
      else if (event.target.matches('[data-history-item]')) state.item = event.target.value;
      else return;
      render();
    });
    new ResizeObserver(drawChart).observe(panel.querySelector('canvas'));
  }

  function render() {
    if (!panel || panel.hidden) return;
    const end = Date.now();
    const start = end - state.days * day;
    const current = state.samples.at(-1);
    const status = panel.querySelector('[data-history-status]');
    const asOf = current ? `Last snapshot ${stamp.format(current.time)}` : '';
    status.textContent = state.error
      ? (current ? `Archive unavailable · ${asOf}` : 'Stock history is unavailable. Try refreshing.')
      : (current ? `${asOf}${end - current.time > gap ? ' · Next snapshot overdue' : ''}`
        : (state.pending ? 'Loading stock history…' : 'Waiting for the first GitHub snapshot.'));
    panel.querySelector('[data-history-refresh]').disabled = state.pending;
    panel.querySelectorAll('[data-history-days]').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.historyDays) === state.days));
    });

    const group = groups[state.group];
    const choices = new Map();
    for (const sample of state.samples) {
      if (sample.time < start && sample !== current) continue;
      for (const [key, { name }] of sample.stock) {
        if (!group || group.has(key)) choices.set(key, name);
      }
    }
    const options = [...choices].sort((a, b) => a[1].localeCompare(b[1]));
    if (!choices.has(state.item)) state.item = choices.has('food rations') ? 'food rations' : (options[0]?.[0] || '');
    const select = panel.querySelector('[data-history-item]');
    select.replaceChildren(...options.map(([key, name]) => new Option(name, key)));
    select.disabled = !options.length;
    select.value = state.item;
    const results = panel.querySelector('.stock-history-results');
    results.hidden = !state.item;
    if (!state.item) {
      chart = null;
      if (current && !state.error) status.textContent = `${asOf} · No samples for this group.`;
      return;
    }

    const points = state.samples.filter(sample => sample.time >= start && sample.time <= end)
      .map(sample => ({ time: sample.time, amount: sample.stock.get(state.item)?.amount ?? null }));
    const measured = points.filter(point => point.amount !== null);
    const first = measured[0];
    const last = measured.at(-1) || (current.stock.has(state.item)
      ? { time: current.time, amount: current.stock.get(state.item).amount } : null);
    const delta = measured.length > 1 ? last.amount - first.amount : null;
    const amount = point => point ? app.util.number(point.amount) : '—';
    const at = point => point ? stamp.format(point.time) : '';
    panel.querySelector('[data-history-first]').textContent = amount(first);
    panel.querySelector('[data-history-first-at]').textContent = at(first);
    panel.querySelector('[data-history-last]').textContent = amount(last);
    panel.querySelector('[data-history-last-at]').textContent = at(last);
    const change = panel.querySelector('[data-history-delta]');
    change.textContent = delta === null ? '—' : `${delta > 0 ? '+' : ''}${app.util.number(delta)}`;
    change.dataset.direction = delta > 0 ? 'up' : (delta < 0 ? 'down' : 'flat');
    panel.querySelector('[data-history-count]').textContent = `${measured.length} measured ${measured.length === 1 ? 'point' : 'points'}`;

    const summary = !first ? 'No measurements in this period.'
      : (measured.length === 1 ? 'The next snapshot will show the first change.' : 'Stock quantities at the recorded times.');
    results.querySelector('figcaption').textContent = summary;
    results.querySelector('canvas').setAttribute('aria-label', `${choices.get(state.item)} over the last ${state.days} days. ${summary}`);
    chart = { points, measured, start, end };
    drawChart();
  }

  function drawChart() {
    if (!panel || panel.hidden || !chart) return;
    const canvas = panel.querySelector('canvas');
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    const { points, measured, start, end } = chart;
    const amounts = measured.map(point => point.amount);
    const min = amounts.length ? Math.min(...amounts) : 0;
    const max = amounts.length ? Math.max(...amounts) : 0;
    const padding = Math.max(1, (max - min) * .14);
    const low = Math.max(0, Math.floor(min - padding));
    const high = Math.ceil(max + padding);
    const left = 44, right = width - 17, top = 14, bottom = height - 31;
    const x = time => left + (time - start) / (end - start) * (right - left);
    const y = value => bottom - (value - low) / (high - low) * (bottom - top);
    const colors = getComputedStyle(panel);
    ctx.strokeStyle = colors.getPropertyValue('--line');
    ctx.fillStyle = colors.getPropertyValue('--muted');
    ctx.font = '12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (const value of [low, (low + high) / 2, high]) {
      const row = y(value);
      ctx.beginPath(); ctx.moveTo(left, row); ctx.lineTo(right, row); ctx.stroke();
      if (measured.length) ctx.fillText(compact.format(value), left - 6, row);
    }
    ctx.textAlign = 'left'; ctx.fillText(date.format(start), left, height - 13);
    ctx.textAlign = 'right'; ctx.fillText(date.format(end), right, height - 13);
    ctx.strokeStyle = ctx.fillStyle = colors.getPropertyValue('--gold');
    ctx.lineWidth = 2;
    ctx.beginPath();
    let previous = null;
    for (const point of points) {
      if (point.amount === null) { previous = null; continue; }
      if (previous && point.time - previous.time <= gap) ctx.lineTo(x(point.time), y(point.amount));
      else ctx.moveTo(x(point.time), y(point.amount));
      previous = point;
    }
    ctx.stroke();
    for (const point of measured) {
      ctx.beginPath(); ctx.arc(x(point.time), y(point.amount), 3, 0, 2 * Math.PI); ctx.fill();
    }
  }

  async function refresh() {
    if (state.pending) return;
    state.pending = true;
    state.error = false;
    render();
    try {
      const samples = await loadArchive(Date.now());
      if (!samples.length && state.samples.length) throw new Error('Missing stock history index');
      state.samples = samples;
      state.checkedAt = Date.now();
    } catch {
      state.error = true;
    } finally {
      state.pending = false;
      render();
    }
  }

  app.lifecycle.on('command:ready', 'stock-history', 75, mount);
  app.lifecycle.on('inventory:view', 'stock-history', 75, ({ view }) => {
    if (view !== 'history') return;
    render();
    if (state.error || Date.now() - state.checkedAt > 60000) refresh();
  });
})();
