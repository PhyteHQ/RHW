/* The upper panel plans one hull. The requirements ledger below always
   describes the station, independent of the current simulation. */
function createShipyardDesk(mount, viewer) {
  const app = window.RHWV4, project = app.shipyardProject;
  const root = mount.querySelector('.yard-desk');
  const pin = viewer.stage.querySelector('.yard-pin');
  const esc = escapeHTML;
  const icons = {
    build: 'M15 4l5 5-3 3-5-5zM14 9L4 19l2 2L16 11M5 4l4 4-2 2-4-4zM13 16l5 5 3-3-5-5',
    costs: 'M3 7a7 3 0 1 0 14 0 7 3 0 1 0-14 0M3 7v9c0 2 3 3 7 3m7-12v3M3 11c0 1.7 3.2 3 7 3m2 2a5 5 0 1 0 10 0 5 5 0 1 0-10 0',
    specs: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M2 12h20M12 7v10',
    pin: 'm15 3 6 6-2 2-1-1-4 4v4l-1 1-8-8 1-1h4l4-4-1-1zM9 15l-6 6',
    cargo: 'M12 2 2.5 7v10l9.5 5 9.5-5V7zM2.5 7l9.5 5 9.5-5M12 12v10',
    copy: 'M9 8h10q2 0 2 2v10q0 2-2 2H9q-2 0-2-2V10q0-2 2-2M16 5V4q0-2-2-2H5Q3 2 3 4v10q0 2 2 2',
    list: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h4',
    close: 'M5 5l14 14M5 19 19 5',
    edit: 'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4M13 21h8'
  };
  const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`;
  const button = (action, label, attrs = '') => `<button type="button" data-yard-desk="${action}" ${attrs}>${label}</button>`;
  const line = (label, value, cls = '') => `<div class="yd-line ${cls}"><span>${label}</span><b>${value}</b></div>`;
  const currency = n => n == null ? 'Unknown' : formatCurrency(n);
  const maybe = n => n == null ? 'Unknown' : number(n);
  const ratio = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
  const priceSource = row => row.manual !== null ? 'Manual' : !row.quote ? 'No quote'
    : row.quote.basis === 'base-sells' ? 'RHW sells' : 'RHW buys';
  const saleSource = p => p.manualSale !== null ? 'Manual' : p.liveSale !== null ? 'RHW sells'
    : p.baseSale !== null ? 'Reference' : 'No quote';

  let tab = 'build', filter = 'all', selected, analysis, plan;
  root.innerHTML = `<div class="yd-nav" role="group" aria-label="Ship tools">
    ${['build', 'costs', 'specs'].map(k => `<button type="button" data-yard-tab="${k}" aria-controls="yardPanel">${icon(k)}${k[0].toUpperCase()+k.slice(1)}</button>`).join('')}
    </div><div class="yd-status" role="status"></div><div id="yardPanel"></div>`;
  const panel = root.querySelector('#yardPanel');
  const notice = root.querySelector('.yd-status');
  let clearNotice;
  function report(message) {
    clearTimeout(clearNotice);
    notice.textContent = message;
    clearNotice = setTimeout(() => { notice.textContent = ''; }, 2800);
  }
  const dialog = mount.querySelector('.yard-sheet');
  dialog.innerHTML = `<div class="yd-dialog-head"><h3 id="yardSheetTitle"></h3>
    ${button('close', icon('close'), 'aria-label="Close dialog" autofocus')}</div><div class="yd-sheet-body"></div>`;
  const sheet = dialog.querySelector('.yd-sheet-body');
  function open(title, html) {
    dialog.querySelector('h3').textContent = title;
    sheet.innerHTML = html;
    if (!dialog.open) dialog.showModal();
    sheet.scrollTop = 0;
    dialog.querySelector('[autofocus]').focus({ preventScroll: true });
  }
  dialog.addEventListener('click', event => {
    const rect = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
  });
  app.onRender('workspace', () => {
    if (dialog.open && (app.state.activeWorkspace !== 'command' || app.state.commandNode !== 'shipyard')) dialog.close();
  });

  function selectShips() {
    const active = app.shipyard.selectedDivision();
    const divisions = [active, ...CAPITAL_SHIPYARD.divisions.filter(d => d.key !== active.key)];
    open('Select a ship', divisions.map(d => `<div class="yd-over">${esc(d.short)}</div>${
      CAPITAL_SHIPYARD.hulls.filter(h => h.division === d.key).map(h => {
        const { stock } = app.shipyard.stockRecord(h, analysis.snapshot);
        const info = stock === null ? 'Stock unknown' : number(stock) + (analysis.snapshot.stale ? ' cached' : ' in stock');
        return `<button type="button" class="yd-hull" data-yard-hull="${h.key}" aria-pressed="${h.key === selected}">
          ${hullDrawing(h)}<span>${esc(h.label)}<small>${esc(h.subtitle.replace(/^Civilian /, ''))} · ${info}</small></span>
          ${project.tracked?.key === h.key ? icon('pin') : ''}</button>`;
      }).join('')}`).join(''));
  }

  function buildView(p) {
    const next = p.loads[0], second = p.loads[1];
    const heading = next ? 'Next delivery' : p.unknown.length ? 'Check materials' : 'Materials covered';
    const more = second ? second.cargo.map(x => number(x.qty) + ' ' + esc(x.name.replace(/ Systems$/, ''))).join(' + ') : '';
    const short = p.rows.filter(r => r.need !== 0);
    const prereq = analysis.prerequisites.map(r => `<span class="${r.state === 'ok' ? '' : 'yd-warn'}">${number(r.qty)} ${esc(r.name)}${r.state === 'ok' ? '' : r.state === 'unknown' ? ' · verify' : ' · missing'}</span>`);
    const status = analysis.prerequisites.every(r => r.state === 'ok')
      ? 'Reusable requirements covered. Verify yard access before assembly.'
      : 'Check the separate crew and blueprint requirements before assembly.';
    const holdButtons = [5000,10000].map(n => button(String(n), n/1000 + 'k',
      `aria-pressed="${p.hold === n}" aria-label="${number(n)} cargo capacity"`)).join('');
    const after = more ? 'Next load · ' + more : p.incomplete ? 'Verify outstanding components' : 'After delivery · all materials covered';
    return `<div class="yd-block">
      <div class="yd-between"><div><div class="yd-over">One ship${p.done ? ' · Simulation' : ''}</div>
        <h3>${heading}</h3></div>${next ? `<div class="yd-holds" role="group" aria-label="Transport capacity">${holdButtons}</div>` : ''}</div>
      ${p.reset ? '<p class="yd-warn">Stock or recipe changed. Simulation reset.</p>' : ''}
      ${next ? `<div class="yd-shipment">
          <div class="yd-between"><span class="yd-over">Load ${p.done + 1}${p.incomplete ? ' · partial plan' : ' of ' + (p.loads.length + p.done)}</span>
            <b>${number(next.used)} / ${number(p.hold)}</b></div>
          <div class="yd-bar" aria-hidden="true">${next.cargo.map(x => `<i style="width:${100*x.used/p.hold}%"></i>`).join('')}</div>
          ${next.cargo.map(x => `<div class="yd-freight"><b>${number(x.qty)}</b>
            <button type="button" data-supply-commodity="${esc(x.name)}" data-supply-quantity="${x.qty}" data-supply-purpose="${esc(p.hull.label)} · Load ${p.done + 1}"
              title="Plan import route" aria-label="Plan import route for ${number(x.qty)} ${esc(x.name)}">${esc(x.name)}</button></div>`).join('')}
          <p>${after}</p>
          <div class="yd-actions">${button('simulate',icon('cargo')+'Simulate delivery','class="yd-primary"')}
          ${button('copy',icon('copy'),'aria-label="Copy this load" title="Copy this load"')}</div>
        </div>` : `<p class="${p.incomplete ? 'yd-warn' : 'yd-good'}">${p.incomplete ? 'Check unknown stock or cargo volumes before planning more loads.' : status}</p>`}
      ${p.done ? `<div class="yd-undo"><span>${p.done} load${p.done === 1 ? '' : 's'} simulated</span>${button('undo','Undo last')}${p.done > 1 ? button('reset','Reset') : ''}</div>` : ''}
    </div>
    <div class="yd-block"><div class="yd-between"><h4>Materials</h4><span>${p.covered} of ${p.rows.length} covered</span></div>
      ${short.map(r => line(esc(r.name), r.need === null ? 'Check stock' : number(r.need)+' short')).join('')}
      ${button('materials',icon('list')+'All materials &amp; requirements','class="yd-wide"')}
      <div class="yd-prereq">${prereq.join('')}<span>Yard level ${number(analysis.recipe.reqLevel)}${analysis.recipe.restricted ? ' · BMM' : ''}</span></div>
      ${next || p.done ? '<p class="yd-caption">Standard cargo volumes. Simulated deliveries never change RHW stock.</p>' : ''}
    </div>`;
  }

  function requirements(p) {
    open('One ship · ' + p.hull.label, `<div class="yd-over">${p.done ? 'Simulated inventory' : 'Station inventory'}</div>
      ${p.rows.map(r => line(`${esc(r.name)}<small>${maybe(r.stock)} held${r.added ? ' + '+ number(r.added)+' simulated' : ''} · ${number(r.required)} required</small>`,
        r.need === null ? 'Unknown' : r.need ? number(r.need)+' short' : 'Covered', r.need === 0 ? 'yd-covered' : '')).join('')}
      <div class="yd-over">Reusable prerequisites</div>
      ${analysis.prerequisites.map(r => line(`${esc(r.name)}<small>${number(r.qty)} needed</small>`,r.stock === null ? 'Unknown' : number(r.stock)+' held',r.state === 'ok' ? 'yd-covered' : '')).join('')}
      ${line('Shipyard level '+number(analysis.recipe.reqLevel),analysis.recipe.restricted ? 'BMM' : 'Civilian')}
      <p>Delivery simulations apply to one hull. The station ledger below uses the original stock.</p>
      ${button('ledger',icon('list')+'Open station ledger','class="yd-wide"')}`);
  }

  function costsView(p) {
    const manual = p.manualSale !== null || p.rows.some(r => r.manual !== null);
    const source = analysis.snapshot.stale ? 'Cached quotes' : analysis.snapshot.available ? 'RHW quotes' : 'No RHW quotes';
    const signed = p.margin === null ? 'Incomplete' : (p.margin < 0 ? '−' : p.margin > 0 ? '+' : '') + currency(Math.abs(p.margin));
    return `<div class="yd-block">
      <div class="yd-between"><div><div class="yd-over">${source}${manual ? ' · Manual' : ''}</div><h3>Cost per ship</h3></div>
        ${button('edit', icon('edit')+'Edit', 'aria-label="Edit prices"')}</div>
      <div class="yd-amount"><span>Still to buy${p.done ? ' · simulated' : ''}</span><b>${currency(p.purchase)}</b></div>
      ${line('Stock used',currency(p.held))}${line('Total material value',currency(p.pricing.complete ? p.pricing.materialCost : null))}
      ${p.pricing.recipeFee ? line('Assembly fee',currency(p.pricing.recipeFee)) : ''}
      <p>${p.pricing.missingCount ? `${p.pricing.missingCount} unpriced component(s). Edit prices to complete the calculation.` : 'Stock and purchases use the same unit prices.'}
        ${p.purchase === null && p.rows.some(r => r.stock === null) ? 'Some stock is unknown.' : ''}</p>
    </div><div class="yd-block">
      ${line('Sale price<small>'+saleSource(p)+'</small>',currency(p.sale))}
      <div class="yd-amount ${p.margin === null ? '' : p.margin < 0 ? 'yd-loss' : 'yd-good'}">
        <div class="yd-between">Gross margin <span>${p.percent === null ? '' : ratio.format(p.percent)+'%'}</span></div><b>${signed}</b>
      </div>
      <p>${p.sale === null ? 'Enter a sale price. ' : ''}Sale less all materials and recipe fees, before transport and labour.</p>
      ${button('breakdown', icon('list')+'Material cost breakdown','class="yd-wide"')}
    </div>`;
  }


  function breakdown(p) {
    const costLine = (r, qty) => line(`${esc(r.name)}<small>${maybe(qty)} × ${currency(r.unit)} · ${priceSource(r)}</small>`,
      currency(qty === null || r.unit === null ? null : qty*r.unit));
    open('Material costs', `<div class="yd-over">${esc(p.hull.label)} · One ship</div>
      ${p.rows.map(r => costLine(r, r.required)).join('')}
      ${line('Material value',currency(p.pricing.complete ? p.pricing.materialCost : null))}
      <div class="yd-over">Still to buy${p.done ? ' · simulated' : ''}</div>
      ${p.rows.filter(r => r.need !== 0).map(r => costLine(r, r.need)).join('') || '<p>All components covered.</p>'}
      ${line('Open purchases',currency(p.purchase))}
      <p>RHW values its own Reactor and Superstructure Systems at their selling price. Other components use station buy quotes.</p>
      ${button('edit', icon('edit')+'Edit prices','class="yd-wide"')}`);
  }

  function editPrices(p) {
    const field = (id, label, base, manual) => `<label class="yd-field"><span>${esc(label)}<small>Automatic · ${currency(base)}</small></span>
      <input type="number" step="any" min="0" max="9999999999" name="${id}" inputmode="decimal"
        placeholder="${base ?? 'Unknown'}" value="${manual ?? ''}"></label>`;
    open('Edit prices', `<form>${field('sale',p.hull.label+' sale',p.baseSale,p.manualSale)}
      <div class="yd-over">Unit prices · shared across ships</div>
      ${p.rows.map((r,i) => field('unit'+i,r.name,r.quote?.price,r.manual)).join('')}
      <p>Blank fields follow RHW quotes or reference prices. Enter 0 only for a free item. Changes apply to this Shipyard session only.</p>
      <div class="yd-actions">${button('defaults','Clear overrides')}<button type="submit" class="yd-primary">Apply prices</button></div></form>`);
    const form = sheet.querySelector('form');
    form.onsubmit = event => {
      event.preventDefault();
      const values = new FormData(form);
      project.setPrices(p.hull, Object.fromEntries(p.rows.map((r,i) => [r.id,values.get('unit'+i)])), values.get('sale'));
      dialog.close();
      render(app.shipyard.analyze());
    };
  }

  function specsView(hull) {
    const s = SHIPYARD_SPECS[hull.key];
    if (!s) return '<div class="yd-block">Hull data unavailable</div>';
    return `<div class="yd-block yd-hull"><h4>Base hull</h4>
      <div class="yd-stats">${[['Hull HP',s.hit],['Cargo',s.cargo],['Mass',s.mass]].map(([k,v]) =>
        `<div><span>${k}</span><b>${number(v)}</b></div>`).join('')}</div>
    </div><div class="yd-block yd-mounts"><h4>Mount layout</h4>${yardFilters(hull,filter)}
      <p class="yd-tech-hint">Select a group to highlight its mounts on both sides. Numbers mark overlapping positions. Rotate to separate them.</p>
      <p class="yd-tech-error">Mount positions need the 3D model. Use Retry 3D when you are online.</p>
      <p>Each mount counts once, even if it supports several equipment types.</p>
    </div>`;
  }

  function track() {
    const tracked = project.tracked;
    if (!tracked) {
      report(project.pin(selected) === false ? 'Tracking in this session only.' : 'Tracking '+analysis.hull.label+' on this device.');
      render(analysis);
      return;
    }
    const p = project.project(app.shipyard.analyze(tracked));
    open('Tracked build', `<div class="yd-tracked">${hullDrawing(tracked)}<h3>${esc(tracked.label)}</h3>
      <p>${p ? p.covered+' of '+p.rows.length+' materials covered'+(p.done ? ' · simulated' : '') : 'Recipe unavailable'}</p></div>
      <p>One build stays pinned on this device. Each ship has its own simulation. No stock is reserved.</p>
      ${selected !== tracked.key ? button('return', 'Open '+esc(tracked.label),'class="yd-wide yd-primary"') +
        button('replace','Track '+esc(analysis.hull.label)+' instead','class="yd-wide"') : ''}
      ${button('unpin','Stop tracking','class="yd-wide"')}`);
  }

  function render(nextAnalysis) {
    analysis = nextAnalysis;
    if (selected !== analysis.hull.key) {
      if (dialog.open) dialog.close();
      filter = 'all';
      selected = analysis.hull.key;
    }
    plan = project.project(analysis);
    const tracked = project.tracked;
    const label = tracked?.label || 'Track build';
    if (pin.dataset.label !== label) {
      pin.dataset.label = label;
      pin.innerHTML = icon('pin') + `<span>${esc(label)}</span>`;
      pin.title = tracked ? 'Manage tracked build' : 'Track this ship';
      pin.setAttribute('aria-label',tracked ? 'Tracked build · '+label : label);
    }
    viewer.inspect(tab === 'specs', filter);
    for (const btn of root.querySelectorAll('[data-yard-tab]')) btn.setAttribute('aria-pressed', btn.dataset.yardTab === tab);
    const stale = analysis.snapshot.stale && tab !== 'specs' ? '<div class="yd-stale">Cached snapshot</div>' : '';
    const html = stale + (tab === 'specs' ? specsView(analysis.hull) : !plan
      ? '<div class="yd-block"><h3>Awaiting recipe</h3><p>Requirements and costs need the assembly recipe.</p></div>'
      : tab === 'costs' ? costsView(plan) : buildView(plan));
    if (panel._yardHTML === html) return;
    const focused = document.activeElement;
    const previous = panel.contains(focused) && focused.dataset.yardDesk;
    panel.innerHTML = html;
    panel._yardHTML = html;
    if (previous) (panel.querySelector(`[data-yard-desk="${previous}"]`) || root.querySelector('[aria-pressed=true]'))?.focus({ preventScroll: true });
  }
  mount.addEventListener('click', async event => {
    const btn = event.target.closest('button');
    if (!btn) return;
    const { yardTab, yardFilter, yardHull, yardDesk } = btn.dataset;
    if (yardTab) { tab = yardTab; render(analysis); return; }
    if (yardFilter) {
      filter = yardFilter;
      viewer.inspect(true, filter);
      for (const node of root.querySelectorAll('[data-yard-filter]')) node.setAttribute('aria-pressed', node.dataset.yardFilter === filter);
      panel._yardHTML = specsView(analysis.hull);
      return;
    }
    if (yardHull) { dialog.close(); app.shipyard.selectHull(yardHull); return; }
    if (!yardDesk) return;
    switch (yardDesk) {
      case 'close': dialog.close(); return;
      case 'ships': selectShips(); return;
      case 'track': track(); return;
      case 'return':
        dialog.close(); tab = 'build'; app.shipyard.selectHull(project.tracked.key); return;
      case 'replace': case 'unpin':
        project.pin(yardDesk === 'replace' ? selected : null); dialog.close(); break;
      case '5000': case '10000': project.setHold(Number(yardDesk)); break;
      case 'simulate':
        if (!project.simulate(plan)) report('Stock changed. Check the updated load.');
        break;
      case 'undo': case 'reset': project.undo(yardDesk === 'reset'); break;
      case 'materials': requirements(plan); return;
      case 'ledger': {
        dialog.close();
        const ledger = mount.querySelector('#shipyardRequirementsTitle');
        ledger.tabIndex = -1;
        ledger.focus({ preventScroll: true });
        ledger.scrollIntoView({ block: 'center' });
        return;
      }
      case 'copy': {
        const load = plan.loads[0];
        const text = `RHW · ${plan.hull.label} · Load ${plan.done+1} · ${number(load.used)} / ${number(plan.hold)}\n` +
          load.cargo.map(r => `${r.qty} × ${r.name}`).join('\n');
        if (await app.util.copy(text)) report('Load copied.');
        else {
          open('Copy cargo',`<textarea readonly rows="6" aria-label="Cargo list">${esc(text)}</textarea>`);
          sheet.querySelector('textarea').select();
        }
        return;
      }
      case 'breakdown': breakdown(plan); return;
      case 'edit': editPrices(plan); return;
      case 'defaults': for (const input of sheet.querySelectorAll('input')) input.value = ''; return;
      default: return;
    }
    render(app.shipyard.analyze());
  });
  return { render };
}
