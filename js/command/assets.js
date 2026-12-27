/* Asset overview and historical money series. Archived amounts are never repriced. */
(function installAssets(){
  'use strict';
  const app=window.RHWV4, model=app.economics, hist=app.stockHistory;
  const esc=escapeHTML, valid=Number.isFinite;
  const fmt=n=>valid(n)?n.toLocaleString('de-DE',{maximumFractionDigits:2}):'—';
  const cash=n=>valid(n)?(n<0?'−':'')+'$'+fmt(Math.abs(n)):'—';
  const compact=n=>!valid(n)?'—':Math.abs(n)<1e6?cash(n):'$'+fmt(n/(n>=1e9?1e9:1e6))+(n>=1e9?'B':'M');
  const stamp=t=>new Date(t).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
  const metrics={totalAssetsAtCost:'Total Assets at Cost',totalAssetsAtSaleValue:'Total Assets at Sale Value',
    baseCredits:'Base Credits',inventoryAtCost:'Inventory at Cost',inventoryAtSaleValue:'Inventory at Sale Value',
    potentialAddedValue:'Potential Added Value'};
  const line=(name,value)=>`<div class="eco-line"><span>${esc(name)}</span><strong>${esc(value)}</strong></div>`;
  const amount=(s,side)=>{
    const full=s[side==='cost'?'inventoryAtCost':'inventoryAtSaleValue'];
    const known=s[side==='cost'?'knownCost':'knownSale'];
    return {value:full??known,partial:!valid(full)};
  };
  const display=(s,side,short=false)=>{
    const {value,partial}=amount(s,side);
    return (valid(value)&&partial?'≥ ':'')+(short?compact(value):cash(value));
  };
  let report=null,source=null,asOf=null,lastStatus='',sheet,selected='assets';
  // Keep the last published observation outside current(). It is display-only.
  let saved=null,archived=null;
  function observe(point){
    if(!point?.finance || point.time>Date.now() || point.time<=(saved?.time??0))return;
    if(!Number.isSafeInteger(point.finance.positions)||point.finance.positions<0)return;
    saved=point;
    if(!report)sync();
  }
  function update(base,snapshot){
    const ready=base && snapshot?.available && coreReady();
    if (source!==base || asOf!==snapshot?.fetchedAt || (!!report)!==!!ready) {
      source=base;asOf=snapshot?.fetchedAt;report=ready?model.evaluate(base):null;
      lastStatus='';
    }
    archived=!snapshot?.available&&!report?saved:null;
    const key=[asOf,snapshot?.stale,!!report,archived?.time].join('/');
    if(lastStatus===key)return;
    lastStatus=key;
    for(const button of document.querySelectorAll('.asset-stat')){
      const side=button.dataset.asset,s=report?.summary??archived?.finance;
      const price=s?display(s,side,true):'—';
      const flags=[];
      if(archived){
        flags.push('Archive · '+stamp(archived.time));
        button.dataset.archive='Archive · '+new Date(archived.time).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
      }else delete button.dataset.archive;
      if(snapshot?.stale)flags.push('Cached');
      if(s&&amount(s,side).partial)flags.push('Partial');
      if(s&&side==='sale'&&s.fallback)flags.push('Cost fallback');
      button.querySelector('strong').textContent=price;
      button.dataset.quality=flags.length?'notice':'ok';
      button.title=[button.querySelector('small').textContent,s?display(s,side):'Waiting for data',...flags,'Open Asset Overview'].join(' · ');
      button.setAttribute('aria-label',button.title);
      button.querySelector('small').dataset.note=flags.length?' •':'';
    }
    if(sheet?.open&&selected!=='history')panel(true);
    app.mining?.refresh();
  }
  function coreReady(){return !!app.operationsCore.state.catalog;}
  function sync(){update(rhwBase,telemetrySnapshot());}
  function totals(s){
    const comparable=report&&(report.paired<s.positions || s.unidentified || !valid(s.potentialAddedValue));
    const rest=report?s.positions-report.paired:Math.max(s.missingCost,s.missingSale);
    const total=key=>valid(s[key])?cash(s[key]):'Incomplete';
    return `<div class="eco-callout">
      ${archived?'<p class="eco-note">Archive · '+esc(stamp(archived.time))+' · '+(hist.isOverdue(archived)?'Overdue · ':'')+'Live inventory unavailable. Planning still requires verified stock.</p>':''}
      <small>Base Credits · ${archived?'Recorded balance':'Liquid funds'}</small><strong>${cash(s.baseCredits)}</strong>
      <p>${archived?'Recorded RHW stock and quotes':esc(stamp(asOf))+' · '+(telemetrySnapshot().stale?'Cached data · refresh required':'RHW stock and quotes')}</p></div>
      <div class="eco-duo">${['cost','sale'].map((side,i)=>`<div class="eco-value ${side}">
        <small>Inventory at ${i?'Sale Value':'Cost'}</small><strong>${display(s,side)}</strong>
        <p>${s.positions-(i?s.missingSale:s.missingCost)} of ${s.positions} lines priced${i?' · '+s.fallback+' at cost':''}</p>
        <small>Total Assets at ${i?'Sale Value':'Cost'}</small><strong>${total(i?'totalAssetsAtSaleValue':'totalAssetsAtCost')}</strong>
      </div>`).join('')}</div>
      ${line(comparable?'Potential Added Value · comparable lines only':'Potential Added Value',
        cash(comparable?report.comparable:s.potentialAddedValue))}
      <p>Sale value less cost on the same stock. Includes reserves. This is potential value before sale, expenses and demand.</p>
      ${rest||s.unidentified||s.conflicts?`<p class="eco-warn">Partial valuation · ${archived?'Missing prices or quantities':rest+' unmatched lines'} · ${s.unidentified} unidentified · ${s.conflicts} conflicts. ≥ shows the known subtotal. See Breakdown.</p>`:''}
      ${s.fallback?`<p class="eco-note">Cost fallback · ${s.fallback===1?"One item uses its cost because RHW has no sale quote.":s.fallback+" items use their costs because RHW has no sale quotes."}</p>`:''}
      ${line('Recruitment · separate',cash(s.recruitment))}
      <p>Crew and Scientists are outside both asset totals. Open Breakdown for recruitment values.</p>
      <details><summary>How these figures work</summary><p>Total assets add Base Credits to the corresponding inventory value. BMM standard costs use RHW buy quotes at the time of observation, including ore intake, and batch fees. They estimate replacement cost. Historical purchase lots and their origin are unavailable.</p>
      <p>From v4.6.4, all MOX uses the RHW buy price, including MOX used in components and ships. Earlier observations keep their Basic MOX recipe cost. A change in the valuation method can move the cost trend even if stock stays the same.</p>
      <p>The station model uses Advanced smelting and delivered Food Rations while Hydro Bay is planned. Materials use the first recipe alternative at each step. Personal time, recycling savings and local simulations are excluded.</p>
      <p>Available for sale excludes the reported minimum reserve. Missing limits remain unknown. A dash means no verified value. A gold dot in the header flags cached data, incomplete pricing or a cost fallback.</p></details>`;
  }
  function tree(d) {
    if(!d.materials.length)return '';
    return `<details class="eco-recipe"><summary>${esc(d.recipeId.replaceAll('_',' '))} · ${fmt(d.output)} per batch</summary>
      ${d.materials.map(r=>line(fmt(r.required)+' × '+r.name,valid(r.unit)?cash(r.unit*r.required):'Unknown')+tree(r.detail)).join('')}
      ${line('Batch fees',cash(d.fee))}${line('Cost per unit',cash(d.unit))}</details>`;
  }
  function breakdown(rows,recordedAt){
    const groups=new Map();
    for(const row of rows){
      if(!groups.has(row.group))groups.set(row.group,[]);
      groups.get(row.group).push(row);
    }
    const subtotal=(list,field)=>{
      const priced=list.filter(r=>valid(r[field]));
      return priced.length?(priced.length<list.length?'≥ ':'')+cash(priced.reduce((n,r)=>n+r[field],0)):'—';
    };
    return `<p>${recordedAt?'Archive · ':telemetrySnapshot().stale?'Cached · ':''}${esc(stamp(recordedAt||asOf))} · All held stock, including reserves. ≥ marks a subtotal. Open a line to inspect its basis.</p>
      <div class="eco-ledger"><div class="eco-cols"><span>Group / item</span><span>Cost</span><span>Sale value</span></div>
      ${Array.from(groups).sort(([a],[b])=>a==='Personnel'?1:b==='Personnel'?-1:a.localeCompare(b)).map(([group,list])=>{
        const staff=group==='Personnel';
        return `<details data-account="${esc(group)}"><summary class="eco-cols"><span>${staff?'Recruitment':esc(group)} <small>${list.length}</small></span><b>${subtotal(list,'cost')}</b><b>${staff?'Separate':subtotal(list,'value')}</b></summary>
        ${list.map(r=>`<details data-account="${esc(r.key)}"><summary class="eco-cols"><span>${esc(r.label)}<small>${fmt(r.qty)} held${r.fallback?' · Cost fallback':''}</small></span><b>${cash(r.cost)}</b><b>${cash(r.value)}</b></summary>
          <div class="eco-entry">${r.person?line('Recruitment per person',cash(r.unit)):line('Reserved / free to sell',fmt(r.held)+' / '+fmt(r.free))+
          line(r.recipe?'Manufacturing cost per unit':'RHW buy price per unit',cash(r.unit))+line(r.fallback?'Cost fallback per unit':'RHW sale price per unit',cash(r.saleUnit))}
          ${r.duplicate?'<p class="eco-warn">Conflicting stock records</p>':''}
          ${r.detail.missing.length?'<p class="eco-warn">Missing basis · '+esc(r.detail.missing.join(', '))+'</p>':''}
          ${tree(r.detail)}</div></details>`).join('')}</details>`;
      }).join('')}</div>`;
  }

  async function recordedBasis(point){
    const month=new Date(point.time).toISOString().slice(0,7),i=point.finance.basisIndex;
    if(!Number.isSafeInteger(i)||i<0)throw Error('No price basis');
    const file=await fetchJsonWithTimeout(hist.archive+'/months/'+month+'-bases.json?v='+i,{},10000);
    const base=file?.bases?.[i];
    if(file?.schema!==1||file.month!==month||!Array.isArray(base?.prices))throw Error('Price basis unavailable');
    return base;
  }
  async function recordedBreakdown(main,point){
    const node=document.createElement('div');
    main.replaceChildren(node);
    node.textContent='Loading recorded prices…';
    try{
      const base=await recordedBasis(point);
      if(!node.isConnected||point!==archived)return;
      node.innerHTML=breakdown(model.recordedRows(point,base),point.time);
    }catch{
      node.innerHTML='<p class="eco-warn">Archived line items unavailable. The recorded totals remain in Assets.</p><button type="button">Retry</button>';
      node.querySelector('button').onclick=()=>recordedBreakdown(main,point);
    }
  }

  // The dialog and Stock History mount the same viewer and share the month's cache.
  const views=new WeakMap();
  function history(host) {
    if(views.has(host)){views.get(host)();return;}
    let period='7',metricsShown=['totalAssetsAtCost'],samples=[],until=0,pending=false,sequence=0;
    const labels=Object.entries(metrics).map(([k,n])=>`<option value="${k}">${n}</option>`).join('');
    host.innerHTML=`<div class="eco-bar"><h3>Financial history</h3><button data-reload type="button">Refresh</button></div>
      <div class="eco-filters"><label>Metric<select data-key>${labels}</select></label>
      <label>Period<select data-range>${hist.periods.map(([k,n])=>`<option value="${k}" ${k===period?'selected':''}>${n}</option>`).join('')}</select></label></div>
      <label>Compare with<select data-compare><option value="">One series</option>${labels}</select></label>
      <p data-result role="status"></p><div data-plot hidden><canvas role="img"></canvas>
      <input type="range" min="0" step="1" aria-label="Select an observation">
      <div data-readout></div><div data-audit></div></div>`;
    const find=key=>host.querySelector(key),canvas=find('canvas'), scrub=find('input');
    const result=find('[data-result]'),plot=find('[data-plot]');
    let job=null;
    const redraw=()=>{if(job&&canvas.isConnected)hist.drawChart(job);};
    new ResizeObserver(redraw).observe(canvas);
    function inspect(){
      const point=samples[Number(scrub.value)];if(!point)return;
      scrub.setAttribute('aria-valuetext',stamp(point.time));
      const f=point.finance;
      find('[data-readout]').innerHTML=`<p>${esc(stamp(point.time))} · ${f?'RHW standard costs':'No financial data recorded'}</p>`+
        metricsShown.map((key,i)=>`<div class="eco-trace trace-${i}">${line(metrics[key],cash(f?.[key]))}</div>`).join('')+
        (f?`<p>${fmt(f.positions)} stock lines · ${fmt(f.fallback)} cost fallbacks · ${fmt(f.missingCost)} missing costs · ${fmt(f.missingSale)} missing sale values</p>`:'');
      const target=find('[data-audit]');
      target.replaceChildren();
      if(f && (!valid(f.inventoryAtCost)||!valid(f.inventoryAtSaleValue))){
        find('[data-readout]').insertAdjacentHTML('beforeend',line('Known cost subtotal',cash(f.knownCost))+line('Known sale subtotal',cash(f.knownSale)));
      }
      if(!Number.isSafeInteger(f?.basisIndex)||f.basisIndex<0)return;
      const button=document.createElement('button');button.type='button';button.textContent='Recorded prices & basis';
      target.append(button);
      button.onclick=async()=>{
        button.disabled=true;
        try{
          const base=await recordedBasis(point);
          if(!button.isConnected)return;
          target.innerHTML=`<p>${esc(base.policy)} · ${esc(stamp(point.time))} · RHW buy / cost / sell per unit</p>`+
            base.prices.map(([name,,buy,sale,cost,recipe])=>{
              const label=recipe==='recipe_mox_fuel_basic'?' · Basic recipe':recipe?' · recipe':keyFromName(name)==='mox'?' · RHW buy price':'';
              return line(name+label,[buy,cost,sale].map(cash).join(' / '));
            }).join('');
        }catch{button.disabled=false;button.textContent='Price basis unavailable · retry';}
      };
    }
    function plotHistory(){
      if(pending)return;
      metricsShown=[...new Set([find('[data-key]').value,find('[data-compare]').value].filter(Boolean))];
      const series=metricsShown.map((key,i)=>{
        const points=samples.map(p=>({time:p.time,amount:valid(p.finance?.[key])?p.finance[key]:null}));
        return {name:metrics[key],color:i?'#85bbec':'#e9c58a',points,measured:points.filter(p=>p.amount!==null)};
      });
      const recorded=samples.filter(p=>p.finance);
      plot.hidden=!recorded.length;
      job=null;
      if(!recorded.length){result.textContent='No financial data recorded in this period. Earlier stock quantities are preserved.';return;}
      const latest=samples.at(-1),overdue=hist.isOverdue(latest);
      const unpriced=samples.indexOf(recorded[0]);
      const message=recorded.length===1?'First valuation · '+stamp(recorded[0].time)+'. The next reading will show the first change.':
        stamp(latest.time)+' · '+series[0].measured.length+' of '+(samples.length-unpriced)+' observations priced. Missing or partial totals leave gaps.';
      result.textContent=(overdue?'Overdue · ':'')+message+
        (unpriced?' Earlier observations contain stock quantities only.':'')+hist.intervalNote(samples.slice(unpriced));
      const start=Math.min(recorded[0].time,until-3600000);
      canvas.setAttribute('aria-label',series.map(s=>s.name).join(' and ')+' in credits');
      job={canvas,series,start,end:until};redraw();
      scrub.min=unpriced;scrub.max=samples.length-1;scrub.value=samples.length-1;scrub.hidden=scrub.disabled=recorded.length<2;
      inspect();
    }
    async function fetchHistory(){
      const ticket=++sequence;
      pending=true;plot.hidden=true;job=null;result.textContent='Loading observed values…';
      const now=Date.now();
      try{
        const data=await hist.loadArchive(now,period);
        if(ticket!==sequence)return;
        until=now;
        const from=hist.periodStart(now,period);
        samples=data.filter(p=>p.time>=from&&p.time<=now);
        pending=false;plotHistory();
      }catch{if(ticket===sequence){pending=false;samples=[];result.textContent='Financial archive unavailable. Try Refresh.';}}
    }
    find('[data-reload]').onclick=fetchHistory;
    find('[data-range]').onchange=e=>{period=e.target.value;fetchHistory();};
    find('[data-key]').onchange=find('[data-compare]').onchange=plotHistory;
    scrub.oninput=inspect;
    views.set(host,()=>{if(!pending&&Date.now()-until>60000)fetchHistory();else redraw();});
    fetchHistory();
  }
  function panel(keep=false){
    const main=sheet.querySelector('[data-body]'), chart=sheet.querySelector('[data-time]');
    for(const b of sheet.querySelectorAll('[data-page]'))b.setAttribute('aria-pressed',String(b.dataset.page===selected));
    main.hidden=selected==='history';chart.hidden=!main.hidden;
    if(main.hidden){history(chart);return;}
    const expanded=keep?new Set([...main.querySelectorAll('[data-account][open]')].map(e=>e.dataset.account)):new Set();
    if(archived && selected==='breakdown'){void recordedBreakdown(main,archived);return;}
    const summary=report?.summary??archived?.finance;
    main.innerHTML=summary?(selected==='assets'?totals(summary):breakdown(report.rows)):'<p>Waiting for RHW stock and the recipe catalog. History remains available.</p>';
    for(const el of main.querySelectorAll('[data-account]'))el.open=expanded.has(el.dataset.account);
  }
  function open(){
    sync();
    if(!sheet){
      sheet=document.createElement('dialog');
      sheet.id='assetOverview';sheet.className='rhw-eco';sheet.setAttribute('aria-labelledby','assetTitle');
      sheet.innerHTML=`<div class="eco-bar"><h2 id="assetTitle">Asset Overview</h2><button type="button" aria-label="Close asset overview" data-close>Close ×</button></div>
        <div class="eco-tabs"><button data-page="assets">Assets</button><button data-page="breakdown">Breakdown</button><button data-page="history">History</button></div>
        <div data-body></div><div data-time class="eco-history" hidden></div>`;
      document.body.append(sheet);
      sheet.querySelector('[data-close]').onclick=()=>sheet.close();
      sheet.onclick=e=>{const b=e.target.closest('[data-page]');if(b){selected=b.dataset.page;panel();}if(e.target===sheet){const r=sheet.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)sheet.close();}};
    }
    selected='assets';panel();sheet.showModal();sheet.scrollTop=0;
  }
  document.querySelectorAll('.asset-stat').forEach(button=>button.addEventListener('click',open));
  app.assets={update,observe,history,open,current:()=>report};
  app.lifecycle.on('catalog:loaded','asset-valuation',88,sync);
  app.onUiUpdate(sync);
})();
