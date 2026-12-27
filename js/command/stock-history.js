/* Inventory analytics: observed GitHub stock samples, never inferred transactions. */
(function initStockHistory() {
  'use strict';
  const app = window.RHWV4;
  const archive = 'https://raw.githubusercontent.com/PhyteHQ/RHW/stock-history';
  const hour = 3600000, day = 24 * hour, gap = 8 * hour;
  const roles = DASHBOARD_CONFIG.roles;
  const hulls = DASHBOARD_CONFIG.capitalShipyard.hulls;
  const groups = {
    supplies: new Set(roles.maintenance.map(keyFromName)),
    imports: new Set([...roles.procurement, ...roles.feedstock].map(keyFromName)),
    exports: new Set(roles.export.map(keyFromName)),
    reserves: new Set(roles.reserve.map(keyFromName)),
    personnel: new Set(['crew', 'scientists']),
    shipyard: new Set([...hulls.flatMap(h => [h.name, h.label, h.productId, h.apiCode, ...h.matches]),
      'Bretonia Battleship', 'Bretonia Dreadnought'].filter(Boolean).map(keyFromName)),
    byproducts: new Set(roles.byproduct.map(keyFromName))
  };
  const labels = { all: 'All commodities', supplies: 'Facility supplies', imports: 'Import materials',
    exports: 'Export goods', reserves: 'Reserves', personnel: 'Personnel', shipyard: 'Shipyard stock', byproducts: 'Byproducts' };
  const periods = [['1','24 hours'], ['7','7 days'], ['30','30 days'], ['90','3 months'],
    ['180','6 months'], ['365','1 year'], ['all','All time']];
  const periodLabels = Object.fromEntries(periods);
  const stamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const compact = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 });
  const palette = ['#C9AA70','#80AAD8','#80C3A8','#DC96BB','#B6A3EB'];
  const state = { period: '7', loadedPeriod: null, group: 'all', item: 'all', compare: [],
    search: '', sort: 'name', samples: [], checkedAt: 0, pending: false, error: false, queued: false };
  const monthsCache = new Map();
  let panel, observer;
  let jobs = [];
  const esc = escapeHTML;
  const fmt = n => n === null ? '—' : app.util.number(n);
  const deltaText = n => n === null ? '—' : (n > 0 ? '+' : '') + fmt(n);
  const direction = n => n > 0 ? 'up' : n < 0 ? 'down' : 'flat';

  function periodStart(now, period) {
    if (period === 'all') return -Infinity;
    const months = { '90': 3, '180': 6, '365': 12 }[period];
    if (!months) return now - Number(period) * day;
    const d = new Date(now), date = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - months);
    const last = new Date(d.getTime());
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    d.setUTCDate(Math.min(date, last.getUTCDate()));
    return d.getTime();
  }

  function monthOf(time) { return new Date(time).toISOString().slice(0, 7); }

  // A late capture affects freshness immediately. Trend lines keep the established
  // eight-hour limit so the six-hour backup and late captures stay readable.
  function isOverdue(sample, now = Date.now()) {
    return !!sample && now - sample.time > (sample.freshForMs ?? gap);
  }

  function connects(previous, point) {
    return previous?.amount != null && point?.amount != null &&
      (point.continues || point.time - previous.time <= gap);
  }

  function intervalNote(samples) {
    const irregular = samples.some((sample, i) => i > 0 && isOverdue(samples[i - 1], sample.time));
    return irregular ? ' · Irregular intervals. Lines connect readings up to 8 hours apart.' : '';
  }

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
      // Schema 1 quantities stay readable even if optional finances are unavailable.
      const finance = sample.finance && sample.finance.pricesAt === sample.at ? sample.finance : null;
      return { time, stock, finance, freshForMs: sample.intervalMinutes === 30 ? 45 * 60000 : gap };
    });
  }


  // The status board and a chart opened during the initial load share one
  // request. Completed files remain keyed by the archive's publication date.
  const inFlight = new Map();
  function loadArchive(now, period) {
    const key = period + '/' + monthOf(now);
    if (!inFlight.has(key)) {
      inFlight.set(key, readArchive(now, period).finally(() => inFlight.delete(key)));
    }
    return inFlight.get(key);
  }

  async function readArchive(now, period) {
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

    const first = period === 'all' ? '' : monthOf(periodStart(now, period));
    const lastMonth = monthOf(latest);
    const wanted = [...new Set(index.months.filter(month => month >= first && month <= lastMonth))].sort();
    if (!wanted.includes(lastMonth)) wanted.push(lastMonth);
    // Closed months are append-only and never change. The latest month is versioned.
    // Fetch bounded batches rather than issuing years of simultaneous requests.
    const files = [];
    for (let i = 0; i < wanted.length; i += 4) {
      files.push(...await Promise.all(wanted.slice(i, i + 4).map(async month => {
        const version = month === lastMonth ? index.latest : 'closed';
        const cached = monthsCache.get(month);
        if (cached?.version === version) return cached.samples;
        const url = archive + '/months/' + month + '.json?v=' + encodeURIComponent(version);
        const samples = parseMonth(await fetchJsonWithTimeout(url, {}, 10000), month);
        if (month === lastMonth && samples.at(-1)?.time !== latest) throw new Error('Stock history has not finished updating');
        monthsCache.set(month, { version, samples });
        return samples;
      })));
    }
    const samples = files.flat().filter(sample => sample.time <= latest);
    if (samples.at(-1)?.time !== latest) throw new Error('Stock history has not finished updating');
    app.assets?.observe(samples.at(-1));
    return samples;
  }

  function summarize(samples, key, start, end) {
    const points = samples.filter(s => s.time >= start && s.time <= end)
      .map(s => ({ time: s.time, freshForMs: s.freshForMs, amount: s.stock.get(key)?.amount ?? null }));
    const measured = points.filter(p => p.amount !== null);
    const first = measured[0] || null, last = measured.at(-1) || null;
    return { key, points, measured, first, last, delta: measured.length > 1 ? last.amount - first.amount : null };
  }

  function choicesFor(samples, group, start, end) {
    const choices = new Map(), membership = groups[group], current = samples.at(-1);
    for (const sample of samples) {
      if ((sample.time < start || sample.time > end) && sample !== current) continue;
      for (const [key, { name }] of sample.stock)
        if (!membership || membership.has(key)) choices.set(key, name);
    }
    return [...choices].sort((a,b) => a[1].localeCompare(b[1]));
  }

  function mount() {
    panel = document.getElementById('inventoryHistoryPanel');
    if (!panel) return;
    panel.innerHTML = `<div class="eco-tabs history-modes" role="group" aria-label="History view">
      <button type="button" data-archive-view="stock" aria-pressed="true">Inventory</button>
      <button type="button" data-archive-view="finance" aria-pressed="false">Financial</button></div>
      <div class="rhw-eco eco-history" data-finance-view hidden></div><div class="stock-history">
      <header class="stock-history-head"><div><h2>Inventory history</h2>
      <p class="stock-history-status" data-history-status role="status">Waiting for the first snapshot.</p></div></header>
      <div class="stock-history-period" role="group" aria-label="History period">
        ${periods.map(([id,label]) => '<button type="button" data-history-days="'+id+'" aria-pressed="false">'+label+'</button>').join('')}
      </div>
      <div class="stock-history-filters">
        <label><span>Group</span><select data-history-group>${Object.entries(labels).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}</select></label>
        <label><span>Commodity</span><select data-history-item disabled></select></label>
        <button type="button" data-history-refresh>Refresh history</button>
      </div>
      <p class="stock-history-coverage" data-history-coverage></p>
      <div class="stock-history-all-controls" hidden>
        <label><span>Find a commodity</span><input type="search" data-history-search maxlength="120" placeholder="Search commodities"></label>
        <label><span>Sort by</span><select data-history-sort><option value="name">Name A–Z</option><option value="change">Largest change</option><option value="stock">Last recorded stock</option></select></label>
      </div>
      <div class="stock-history-all" data-history-cards hidden></div>
      <div class="stock-history-compare" hidden>
        <div class="stock-history-compare-tools"><label><span>Add commodity (up to 5)</span><select data-history-add></select></label>
          <button type="button" data-history-clear>Clear comparison</button></div>
        <div class="stock-history-legend" data-history-legend></div>
        <figure class="stock-history-figure"><canvas role="img"></canvas><figcaption></figcaption></figure>
      </div>
      <div class="stock-history-results" hidden>
        <dl class="stock-history-metrics">
          <div><dt>First in period</dt><dd><strong data-history-first>—</strong><small data-history-first-at></small></dd></div>
          <div><dt>Last recorded</dt><dd><strong data-history-last>—</strong><small data-history-last-at></small></dd></div>
          <div><dt>Net change</dt><dd><strong data-history-delta>—</strong><small data-history-count></small></dd></div>
        </dl>
        <figure class="stock-history-figure"><canvas role="img"></canvas><figcaption></figcaption></figure>
      </div>
    </div>`;
    panel.addEventListener('click', event => {
      const mode=event.target.closest('[data-archive-view]');
      if(mode) { switchView(mode.dataset.archiveView==='finance'); return; }
      const period = event.target.closest('[data-history-days]');
      if (period && period.dataset.historyDays !== state.period) {
        state.period = period.dataset.historyDays;
        render(); refresh();
      }
      if (event.target.closest('[data-history-refresh]')) refresh();
      const card = event.target.closest('[data-history-open]');
      if (card) { state.item = card.dataset.historyOpen; render(); panel.querySelector('[data-history-item]').focus({preventScroll:true}); }
      const remove = event.target.closest('[data-history-remove]');
      if (remove) { state.compare = state.compare.filter(key => key !== remove.dataset.historyRemove); render(); }
      if (event.target.closest('[data-history-clear]')) { state.compare = []; render(); }
    });
    panel.addEventListener('change', event => {
      const t = event.target;
      if (t.matches('[data-history-group]')) { state.group = t.value; state.item = 'all'; state.compare = []; state.search = ''; panel.querySelector('[data-history-search]').value = ''; }
      else if (t.matches('[data-history-item]')) state.item = t.value;
      else if (t.matches('[data-history-sort]')) state.sort = t.value;
      else if (t.matches('[data-history-add]')) {
        if (t.value && state.compare.length < 5 && !state.compare.includes(t.value)) state.compare.push(t.value);
        t.value = '';
      } else return;
      render();
    });
    panel.addEventListener('input', event => {
      if (event.target.matches('[data-history-search]')) { state.search = event.target.value.trim().toLowerCase(); render(); }
    });
    observer = new ResizeObserver(() => jobs.forEach(drawChart));
  }

  function setOptions(select, options, value) {
    const signature = JSON.stringify(options);
    if (select._historyOptions !== signature) {
      select.replaceChildren(...options.map(([key,name]) => new Option(name,key)));
      select._historyOptions = signature;
    }
    select.value = value;
  }

  function registerChart(canvas, series, bounds, mini = false) {
    canvas.setAttribute('aria-label', series.map(s=>s.name).join(', ') + ' over ' + periodLabels[state.period] + '. Observed stock only.');
    const job = { canvas, series, ...bounds, mini };
    jobs.push(job); observer.observe(canvas); drawChart(job);
  }

  function render() {
    if (!panel || panel.hidden) return;
    observer?.disconnect(); jobs = [];
    const end = Date.now(), start = periodStart(end,state.period);
    const current = state.samples.at(-1);
    const status = panel.querySelector('[data-history-status]');
    const asOf = current ? 'Last snapshot ' + stamp.format(current.time) : '';
    status.textContent = state.error
      ? (current ? 'Archive unavailable · ' + asOf : 'Stock history is unavailable. Try refreshing.')
      : (state.pending ? 'Loading stock history…' + (asOf ? ' · ' + asOf : '') :
        (current ? asOf + (isOverdue(current, end) ? ' · Next snapshot overdue' : '') : 'Waiting for the first GitHub snapshot.'));
    panel.querySelector('[data-history-refresh]').disabled = state.pending;
    panel.querySelectorAll('[data-history-days]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.historyDays === state.period)));
    const single = panel.querySelector('.stock-history-results'), all = panel.querySelector('[data-history-cards]');
    const controls = panel.querySelector('.stock-history-all-controls'), compare = panel.querySelector('.stock-history-compare');
    const coverage = panel.querySelector('[data-history-coverage]'), select = panel.querySelector('[data-history-item]');
    single.hidden = all.hidden = controls.hidden = compare.hidden = true;
    if (state.loadedPeriod !== state.period) {
      select.disabled = true;
      coverage.textContent = state.error ? 'Selected period could not be loaded. Refresh to retry.' : 'Loading selected period…';
      return;
    }
    const visible = state.samples.filter(s=>s.time >= start && s.time <= end);
    const firstAvailable = state.samples[0]?.time;
    const chartStart = Math.min(end-hour, Math.max(Number.isFinite(start)?start:-Infinity, firstAvailable ?? end-hour));
    const bounds = { start: chartStart, end };
    coverage.textContent = visible.length
      ? visible.length + ' archived snapshots · ' + stamp.format(visible[0].time) + ' to ' + stamp.format(visible.at(-1).time)
        + intervalNote(visible)
        + (Number.isFinite(start) && firstAvailable > start ? ' · Earlier data not recorded in this range.' : '')
      : 'No snapshots in this period.';
    const options = choicesFor(state.samples,state.group,start,end), names = new Map(options);
    if (!['all','compare'].includes(state.item) && !names.has(state.item)) state.item = 'all';
    state.compare = state.compare.filter(key=>names.has(key)).slice(0,5);
    setOptions(select,[['all','All'],['compare','Compare (up to 5)'],...options],state.item);
    select.disabled = !options.length;
    if (!options.length) { coverage.textContent += ' No commodities for this group.'; return; }
    const seriesFor = key => ({ ...summarize(state.samples,key,start,end), name:names.get(key) });
    if (state.item === 'all') {
      controls.hidden = all.hidden = false;
      const records = options.filter(([,name])=>name.toLowerCase().includes(state.search)).map(([key])=>seriesFor(key));
      const metric = r => state.sort==='change' ? (r.delta===null?-Infinity:Math.abs(r.delta)) : (r.last?.amount??-Infinity);
      if (state.sort !== 'name') records.sort((a,b)=>metric(b)-metric(a)||a.name.localeCompare(b.name));
      all.innerHTML = records.length ? records.map(r=>`<article class="stock-history-card">
        <button type="button" data-history-open="${esc(r.key)}" class="stock-history-card-open"><span>${esc(r.name)}</span><small>Details ›</small></button>
        <div class="stock-history-card-values"><div><small>Last recorded</small><strong>${fmt(r.last?.amount??null)}</strong></div><div><small>Net change</small><strong data-direction="${direction(r.delta)}">${deltaText(r.delta)}</strong></div></div>
        <canvas role="img"></canvas><div class="stock-history-card-foot"><span>First: ${fmt(r.first?.amount??null)}</span><span>${r.measured.length} points</span></div>
        <small class="stock-history-card-at">${r.last ? 'Last: '+esc(stamp.format(r.last.time)) : 'No measurements in this period.'}</small></article>`).join('')
        : '<p class="stock-history-empty">No commodities match your search.</p>';
      all.querySelectorAll('canvas').forEach((canvas,i)=>registerChart(canvas,[records[i]],bounds,true));
    } else if (state.item === 'compare') {
      compare.hidden = false;
      const add = panel.querySelector('[data-history-add]');
      const remaining = options.filter(([key])=>!state.compare.includes(key));
      setOptions(add,[['',state.compare.length>=5?'Limit of 5 reached':'Choose a commodity'],...remaining],'');
      add.disabled = state.compare.length>=5 || !remaining.length;
      panel.querySelector('[data-history-clear]').disabled = !state.compare.length;
      const series = state.compare.map((key,i)=>({...seriesFor(key),color:palette[i]}));
      panel.querySelector('[data-history-legend]').innerHTML = series.map(s=>`<div class="stock-history-legend-row">
        <span class="stock-history-swatch" style="background:${s.color}"></span><span class="stock-history-legend-name">${esc(s.name)}
        <small>${fmt(s.first?.amount??null)} → ${fmt(s.last?.amount??null)} · ${s.measured.length} points</small></span>
        <strong data-direction="${direction(s.delta)}">${deltaText(s.delta)}</strong>
        <button type="button" data-history-remove="${esc(s.key)}" aria-label="Remove ${esc(s.name)}">×</button></div>`).join('');
      compare.querySelector('figcaption').textContent = series.length ? 'Shared scale in stock units. Unreported quantities leave gaps.' : 'Choose up to five commodities to compare.';
      compare.querySelector('figure').hidden = !series.length;
      if (series.length) registerChart(compare.querySelector('canvas'),series,bounds);
    } else {
      single.hidden = false;
      const s = seriesFor(state.item);
      panel.querySelector('[data-history-first]').textContent = fmt(s.first?.amount??null);
      panel.querySelector('[data-history-first-at]').textContent = s.first ? stamp.format(s.first.time) : '';
      panel.querySelector('[data-history-last]').textContent = fmt(s.last?.amount??null);
      panel.querySelector('[data-history-last-at]').textContent = s.last ? stamp.format(s.last.time) : '';
      const change = panel.querySelector('[data-history-delta]');
      change.textContent = deltaText(s.delta); change.dataset.direction = direction(s.delta);
      panel.querySelector('[data-history-count]').textContent = s.measured.length + ' measured ' + (s.measured.length===1?'point':'points');
      single.querySelector('figcaption').textContent = !s.first ? 'No measurements in this period.'
        : s.measured.length===1 ? 'The next snapshot will show the first change.' : 'Stock quantities at the recorded times.';
      registerChart(single.querySelector('canvas'),[s],bounds);
    }
  }

  // At year scale draw the extrema of each pixel column, retaining gap boundaries.
  // Summaries, selection and export always use the full observations.
  function condensed(points, x, width) {
    if(points.length < width*3) return points;
    const out=[];
    let first,low,high,last,column;
    function flush(){
      if(first){
        const columnPoints=[...new Set([first,low,high,last])].sort((a,b)=>a.time-b.time);
        // Only the first point may follow a true time gap. Points omitted
        // inside a continuous column must not disconnect its extrema.
        columnPoints.forEach((point,i)=>out.push(i?{...point,continues:true}:point));
      }
      first=null;
    }
    for(const point of points){
      if(point.amount===null){flush();if(out.at(-1)?.amount!==null)out.push(point);continue;}
      const next=Math.floor(x(point.time));
      if(first && (next!==column || !connects(last,point)))flush();
      if(!first){first=low=high=point;column=next;}
      if(point.amount<low.amount)low=point;
      if(point.amount>high.amount)high=point;
      last=point;
    }
    flush();
    return out;
  }

  function drawChart({canvas, series, start, end, mini}) {
    if (!canvas.isConnected || canvas.closest('[hidden]')) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (width < 80 || height < 45) return;
    const dpr = Math.min(window.devicePixelRatio || 1,2);
    canvas.width = Math.round(width*dpr); canvas.height = Math.round(height*dpr);
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    ctx.scale(dpr,dpr);
    let min=Infinity,max=-Infinity;
    for (const s of series) for (const p of s.measured) { min=Math.min(min,p.amount); max=Math.max(max,p.amount); }
    const has = min!==Infinity;
    if (!has) { min=0; max=1; }
    // A flat series still needs distinguishable axis labels.
    const padding = Math.max(1,(max-min)*.14,min===max?Math.abs(min)*.02:0);
    const low=min<0?Math.floor(min-padding):Math.max(0,Math.floor(min-padding)), high=Math.ceil(max+padding);
    const left=mini?34:44, right=width-12, top=10, bottom=height-(mini?24:31);
    const x=t=>left+(t-start)/Math.max(1,end-start)*(right-left);
    const y=n=>bottom-(n-low)/Math.max(1,high-low)*(bottom-top);
    const colors=getComputedStyle(canvas);
    ctx.strokeStyle=colors.getPropertyValue('--line');ctx.fillStyle=colors.getPropertyValue('--muted');
    ctx.font=(mini?'10':'12')+'px system-ui, sans-serif';ctx.textBaseline='middle';ctx.textAlign='right';
    for (const n of [low,(low+high)/2,high]) {
      ctx.beginPath();ctx.moveTo(left,y(n));ctx.lineTo(right,y(n));ctx.stroke();
      if(has)ctx.fillText(compact.format(n),left-4,y(n));
    }
    const span=end-start;
    const date=new Intl.DateTimeFormat('en-GB',span<=2*day?{hour:'2-digit',minute:'2-digit',...(mini?{}:{day:'numeric',month:'short'})}:span>300*day?{month:'short',year:'2-digit'}:{day:'numeric',month:'short'});
    ctx.textAlign='left';ctx.fillText(date.format(start),left,height-11);
    ctx.textAlign='right';ctx.fillText(date.format(end),right,height-11);
    if (!mini && width>520) {ctx.textAlign='center';ctx.fillText(date.format((start+end)/2),(left+right)/2,height-11);}
    for (const s of series) {
      ctx.strokeStyle=ctx.fillStyle=s.color||colors.getPropertyValue('--gold');ctx.lineWidth=mini?1.5:2;
      ctx.beginPath();let previous=null;
      for (const p of condensed(s.points, x, width)) {
        if(p.amount===null){previous=null;continue;}
        if(connects(previous,p))ctx.lineTo(x(p.time),y(p.amount));
        else ctx.moveTo(x(p.time),y(p.amount));
        previous=p;
      }
      ctx.stroke();
      // Keep isolated observations visible even at year/all-time scale.
      for (let i=0;i<s.points.length;i++) {
        const p=s.points[i];if(p.amount===null)continue;
        const before=s.points[i-1], after=s.points[i+1];
        const connected=connects(before,p)||connects(p,after);
        if(s.measured.length>Math.max(32,width/4)&&connected)continue;
        ctx.beginPath();ctx.arc(x(p.time),y(p.amount),mini?2:3,0,2*Math.PI);ctx.fill();
      }
    }
  }

  async function refresh() {
    if (state.pending) { state.queued=true; return; }
    const period=state.period;
    state.pending=true;state.error=false;render();
    try {
      const samples=await loadArchive(Date.now(),period);
      if (!samples.length&&state.samples.length) throw new Error('Missing stock history index');
      if (period===state.period) {
        state.samples=samples;state.loadedPeriod=period;state.checkedAt=Date.now();
        if (period !== '1') app.stockTrends?.receive(samples);
      }
    } catch { if(period===state.period) state.error=true; }
    finally {
      state.pending=false;render();
      if(state.queued||period!==state.period){state.queued=false;void refresh();}
    }
  }

  function switchView(financial) {
    const host=panel.querySelector('[data-finance-view]');
    host.hidden=!financial;
    panel.querySelector('.stock-history').hidden=financial;
    panel.querySelectorAll('[data-archive-view]').forEach(button=>{
      button.setAttribute('aria-pressed',String((button.dataset.archiveView==='finance')===financial));
    });
    if(financial) app.assets.history(host);
    else {render();if(!state.pending && (!state.loadedPeriod || Date.now()-state.checkedAt>60000))refresh();}
  }

  function openWeek(key, samples, checkedAt, error) {
    // Reuse the plotted data immediately, even if the network disappeared.
    state.samples = samples;
    state.loadedPeriod = '7';
    state.checkedAt = checkedAt;
    state.error = error;
    state.period = '7';
    state.item = key;
    state.group = 'all';
    state.search = '';
    switchView(false);
    panel.querySelector('[data-history-group]').value = 'all';
    panel.querySelector('[data-history-search]').value = '';
    app.command.activateInventoryView('history');
    document.getElementById('inventoryHistoryTab')?.focus();
    panel.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  app.stockHistory = { periodStart, parseMonth, choicesFor, summarize, loadArchive, openWeek, gap, archive, drawChart, periods,
    isOverdue, connects, intervalNote };
  app.lifecycle.on('command:ready','stock-history',75,mount);
  app.lifecycle.on('inventory:view','stock-history',75,({view})=>{
    if(view!=='history')return;
    if (panel.querySelector('.stock-history').hidden) {
      app.assets.history(panel.querySelector('[data-finance-view]'));return;
    }
    render();
    if(state.error||state.loadedPeriod!==state.period||Date.now()-state.checkedAt>60000)refresh();
  });
})();
