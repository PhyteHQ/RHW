/* Archon runs are a local comparison scenario. Never mutate the station ledger. */
(function installArchon(){
  'use strict';
  const app=window.RHWV4, model=app.economics, esc=escapeHTML, finite=Number.isFinite;
  const miner=DASHBOARD_CONFIG.capitalShipyard.hulls.find(hull=>hull.key==='archon');
  // Keep the original on-device key so previous runs remain readable after the rename.
  const storeKey='rhw-webapp-v4:archer-runs';
  const metals=['Gold','Niobium'], modes=['advanced','basic','bulk','direct'];
  const defaults={Gold:20,Niobium:30};
  const source={Gold:'Thames Outpost',Niobium:'Sandur Base',MOX:'Thames Outpost','Industrial Materials':'Kensington Shipping Platform'};
  const plans=new Map(),override=new Map();
  let active='Gold',rate=750000,mox='buy',box,log,loading,attempt=0;
  let notes=app.store.get(storeKey,{});
  const validRun=r=>Number.isSafeInteger(r?.seconds)&&r.seconds>0&&r.seconds<86400&&Number.isSafeInteger(r.qty)&&r.qty>0&&r.qty<=1e7&&finite(r.fee)&&r.fee>=0;
  notes=Object.fromEntries(metals.map(k=>[k,Array.isArray(notes?.[k])?notes[k].filter(validRun):[]]));
  const sum=(arr,key)=>arr.reduce((s,r)=>s+key(r),0);
  const number=v=>finite(v)?v.toLocaleString('de-DE',{maximumFractionDigits:2}):'—';
  const money=n=>finite(n)?(n<0?'−':'')+'$'+number(Math.abs(n)):'—';
  const line=(l,r)=>`<div class="eco-line"><span>${esc(l)}</span><strong>${esc(r)}</strong></div>`;
  const field=(id,name,value,placeholder='')=>`<label>${esc(name)}<input data-sim="${esc(id)}" inputmode="decimal" autocomplete="off" value="${value??''}" placeholder="${esc(placeholder)}"></label>`;
  const select=(id,name,value,options)=>`<label>${name}<select data-option="${id}">${options.map(([k,label])=>`<option value="${k}" ${k===value?'selected':''}>${esc(label)}</option>`).join('')}</select></label>`;
  const priceCache=()=>app.pricecheck?.state.marketCache;
  function refreshMarket(){
    const at=Date.parse(priceCache()?.fetchedAt);
    if(!app.pricecheck?.publishedMarket || loading || Date.now()-attempt<60000 || Date.now()-at<3600000 || navigator.onLine===false)return;
    attempt=Date.now();
    loading=app.pricecheck.publishedMarket().finally(()=>{loading=null;paint();});
  }
  function npc(name){
    return priceCache()?.routes?.find(r=>r.commodity===name && r.source===source[name])?.livePrice??null;
  }
  function material(name) {
    if(override.has(name))return override.get(name);
    if(name==='MOX' && mox!=='buy'){
      const b=model.batch('recipe_mox_fuel_'+mox);
      return b?unit(b,material):null;
    }
    const report=app.assets.current();
    return npc(name)??report?.byName.get(keyFromName(name))?.buy??null;
  }
  function unit(batch,price) {
    const materialPrices=Object.fromEntries(batch.rows.map(r=>[r.id,price(r.name)]));
    return app.operationsCore.priceQuote(batch.rows,{materialPrices},batch.plan).unitCost;
  }
  function applyRuns(name){
    const runs=notes[name];
    const a=plans.get(name);
    Object.assign(a,runs.length?{qty:sum(runs,r=>r.qty),minutes:sum(runs,r=>model.planMinutes(r.seconds)),fee:sum(runs,r=>r.fee),status:'Planned'}:
      {qty:2400,minutes:defaults[name],fee:0,status:'Estimated'});
  }
  function reset(){
    for(const name of metals){
      plans.set(name,{mode:'advanced',qty:2400,minutes:defaults[name],fee:0,delivery:'pickup',buy:null,bqty:5000,bmin:null,bfee:0,aux:0,auxMin:0,payout:null});
      applyRuns(name);
    }
    rate=750000;mox='buy';override.clear();
  }
  reset();
  function measure(name){
    const a=plans.get(name),raw=a.mode!=='direct';
    const id='recipe_'+name.toLowerCase()+'_'+a.mode;
    const b=raw?model.batch(id):null, ore=name+' Ore';
    const need=raw?b?.rows.find(r=>r.name===ore)?.required:1, output=raw?b?.output:1;
    const ok=finite(need)&&need>0&&finite(output)&&a.qty>0;
    const seconds=raw?app.production.cycleSeconds(id):0;
    const inputs=(b?.rows||[]).filter(r=>r.name!==ore);
    const cycles=ok?Math.floor(a.qty/need):null;
    const delivered=finite(cycles)?cycles*output:null;
    const left=ok?a.qty-cycles*need:null;
    function direct(price) {
      if(!ok||!finite(price))return null;
      if(!raw)return price;
      const base=unit(b,n=>n===ore?price:material(n));
      return finite(base)&&finite(a.aux)?base+a.aux/output:null;
    }
    const cash=direct(finite(a.fee)?a.fee/a.qty:null);
    const factor=ok&&finite(rate)?rate/60*need/(a.qty*output):null;
    const auxTime=raw?(finite(a.auxMin)&&finite(rate)&&ok?a.auxMin*rate/60/output:null):0;
    const time=finite(factor)&&a.minutes>0&&finite(auxTime)?factor*a.minutes+auxTime:null;
    const total=finite(cash)&&finite(time)?cash+time:null;
    const pickup=a.delivery==='pickup';
    const buy=a.invalidBuy?null:a.buy??(pickup?npc(name):null);
    const logistics=pickup?(a.bqty>0&&[a.bmin,a.bfee,rate].every(finite)?(a.bmin*rate/60+a.bfee)/a.bqty:null):0;
    const allIn=finite(buy)&&finite(logistics)?buy+logistics:null;
    const quote=allIn??buy;
    const diff=finite(total)&&finite(quote)?quote-total:null;
    const limit=finite(diff)&&factor>0?a.minutes+diff/factor:null;
    const pay=a.invalidPayout?null:direct(a.payout??app.assets.current()?.byName.get(keyFromName(raw?ore:name))?.buy);
    return {a,raw,b,need,output,ore,inputs,seconds,cycles,delivered,left,cash,factor,time,total,buy,allIn,quote,diff,limit,pay};
  }
  function exports(name,m){
    const rows= DASHBOARD_CONFIG.productionModules.filter(r=>r.group==='exports').map(r=>[r,model.batch(r.recipeId)]);
    return rows.filter(([,b])=>b?.rows.some(r=>r.name===name)).map(([r,b])=>{
      const n=b.rows.find(i=>i.name===name).required;
      const possible=finite(m.delivered)?Math.floor(m.delivered/n)*b.output:null;
      const quote=unit(b,i=>i===name?m.total:material(i));
      const extra=override.has('extra_'+r.product)?override.get('extra_'+r.product):0;
      const cost=finite(quote)&&finite(extra)?quote+extra:null;
      const sale=override.has('sale_'+r.product)?override.get('sale_'+r.product):app.assets.current()?.byName.get(keyFromName(r.product))?.sale;
      const margin=finite(cost)&&finite(sale)?sale-cost:null;
      return {product:r.product,possible,cost,sale,margin,extra,b,n};
    });
  }
  function controls(){
    const a=plans.get(active), m=measure(active);
    const opened=[...box.querySelectorAll('details[open]')].map(e=>e.dataset.detail);
    const products=exports(active,m);
    const inputs=new Set([...m.inputs,...products.flatMap(r=>r.b.rows)].map(r=>r.name));
    inputs.delete(active);
    if(inputs.has('MOX')&&mox!=='buy'){
      inputs.delete('MOX');inputs.add('Toxic Waste');if(mox==='advanced')inputs.add('Uranium');
    }
    const detail=(key,title,html)=>`<details data-detail="${key}" ${opened.includes(key)?'open':''}><summary>${title}</summary>${html}</details>`;
    box.querySelector('[data-settings]').innerHTML=
      detail('trip','Run & smelter',`<div class="eco-fields">
        ${select('mode','Processing',a.mode,modes.map(k=>[k,k==='direct'?'Metal · no smelter':k[0].toUpperCase()+k.slice(1)+' smelter']))}
        ${field('qty',m.raw?'Ore delivered':'Metal delivered',a.qty)}
        ${field('minutes','Total planned minutes',a.minutes)}
        ${field('fee','Flight costs · $',a.fee)}
        ${field('rate','Personal time · $/h',rate)}
        ${field('payout','RHW payout per unit · $',a.payout,'RHW buy quote')}
        </div><p>Time covers the full round trip, including mining. Use 0 per hour for cash costs only. Personal time is excluded from station assets.</p>
        <div data-run-math></div>`)+
      detail('cost','Costs & purchase',`<div data-cost-math></div><div class="eco-fields">
        ${select('delivery','Alternative',a.delivery,[['pickup','NPC pickup'],['delivered','Delivered to RHW']])}
        ${field('buy','Metal price · $/unit',a.buy,a.delivery==='pickup'?source[active]:'Delivered price')}
        ${a.delivery==='pickup'?field('bmin','Pickup round trip · min',a.bmin,'Unknown')+field('bqty','Metal per pickup',a.bqty)+field('bfee','Pickup costs · $',a.bfee):''}
        </div><p data-bound></p>`)+
      detail('exports','Export costs & margins',products.map((p,i)=>`<h4>${esc(p.product)}</h4><div data-margin="${i}"></div><div class="eco-fields">
        ${field('sale_'+p.product,'Net sale · $/unit',override.get('sale_'+p.product),'RHW sale quote')}
        ${field('extra_'+p.product,'Other costs · $/unit',p.extra)}</div>`).join('')+'<p>Contribution assumes a sale, before general overhead. No inventory changes.</p>')+
      detail('materials','Input prices & freight',`<p>Blank uses Price Check at the listed station or the RHW buy quote if unavailable. Enter a price including delivery or add freight separately. Changes are local to this scenario.</p>
        <div class="eco-fields">
        ${select('mox','MOX source',mox,[['buy','Purchase'],['basic','Basic · waste'],['advanced','Advanced · uranium']])}
        ${m.raw?field('aux','Freight · $ per batch',a.aux)+field('auxMin','Freight · min per batch',a.auxMin):''}
        ${[...inputs].map(n=>field('input_'+n,n+' · $',override.get(n),'Unknown')).join('')}</div>
        <div data-input-prices></div>`);
  }
  function paint(){
    if(!box)return;
    const find=key=>box.querySelector('['+key+']');
    const m=measure(active),a=m.a;
    for(const name of metals){
      const entry=measure(name);
      const b=box.querySelector('[data-metal="'+name+'"]');
      b.setAttribute('aria-pressed',String(name===active));
      b.querySelector('small').textContent=(entry.a.status==='Planned'?notes[name].length+(notes[name].length===1?' run':' runs'):entry.a.status)+' · '+number(entry.a.minutes)+' min';
      find('data-'+name.toLowerCase()).textContent=name+' '+money(entry.total);
    }
    const fetched=Date.parse(priceCache()?.fetchedAt);
    find('data-basis').textContent=miner.label+' · '+(rate===0?'cash per unit':'cost per unit incl. time')+
      (finite(fetched)?(Date.now()-fetched>5400000?' · stale quotes':''):' · provisional');
    if(!box.open||!find('data-run-math'))return;
    const validDiff=finite(m.diff)&&m.cycles>0;
    const label=a.delivery==='delivered'?'Delivered offer':finite(m.allIn)?'Purchase incl. flight':a.buy===null?source[active]+' · pickup':'Custom · pickup';
    const verdict=!validDiff?(!finite(m.total)?'Check input prices and load.':!m.cycles?'No full batch yet.':'Enter a metal purchase price.'):
      finite(m.allIn)?Math.abs(m.diff)<.005?'Equal cost at RHW.':(m.diff>0?'Mining':'Buying')+' saves '+money(Math.abs(m.diff))+' per unit at RHW.':
      m.diff>.005?'Mining is '+money(m.diff)+' below the pickup price before travel.':'Enter the pickup time to compare delivered costs.';
    const products=exports(active,m);
    const yields=products.map(p=>number(p.possible)+' '+({ 'Reactor Systems':'Reactors','Superstructure Systems':'Supers','Multi-Mode Focusing Chamber':'Chambers'}[p.product]||p.product)).join(' or ');
    find('data-result-cards').innerHTML=`<div class="eco-value cost"><small>Cost per unit · ${active}</small>
      ${line(rate===0?'Mining · cash only':'Mining incl. time',money(m.total))}${line(label,money(m.quote))}<p>${esc(verdict)}</p></div>
      <div class="eco-value sale"><small>${number(a.qty)} ${m.raw?'ore':'metal'} delivered</small>
      ${line(active+' output',number(m.delivered))}${line('Smelter time',finite(m.cycles)&&finite(m.seconds)?'~'+number(Math.round(m.seconds*m.cycles/60))+' min':'Unknown')}
      <p>${finite(m.delivered)&&m.delivered>0?'Up to '+esc(yields)+' with other inputs available.':'Check your load and recipe.'}</p></div>`;
    find('data-quote-date').textContent=(finite(fetched)?(Date.now()-fetched>5400000?'Stale NPC prices · ':'NPC prices · ')+new Date(fetched).toLocaleString('en-GB'):'NPC prices unavailable')+
      ' · '+(telemetrySnapshot().stale?'Cached RHW quotes':'Local scenario')+' · '+money(rate)+'/h';
    find('data-run-math').innerHTML=(m.raw?line('Batches / ore left',number(m.cycles)+' / '+number(m.left))+
      (finite(m.left)?line('More ore for next batch',number(m.need-m.left))+line('Next equal load incl. rest',number(Math.floor((a.qty+m.left)/m.need)*m.output)+' '+active):'')+
      m.inputs.map(r=>line(r.name+' per batch',number(r.required))).join(''):'')+
      line('Station cost per unit incl. payout',money(m.pay))+
      line('Five extra minutes per load',finite(m.factor)?money(5*m.factor)+' / unit':'—');
    find('data-cost-math').innerHTML=line('Cash cost per unit',money(m.cash))+line('Time per unit',money(m.time))+line('Purchase incl. delivery',money(m.allIn));
    find('data-bound').textContent=finite(m.limit)&&m.limit>=0?'Break-even at '+number(m.limit)+' mining minutes for this load vs '+(finite(m.allIn)?'delivered price.':'pickup price alone.'):'Use the same delivered unit for a fair comparison.';
    products.forEach((p,i)=>{
      const seconds=app.production.cycleSeconds(p.b.recipeId);
      find('data-margin="'+i+'"').innerHTML=line('Unit cost',money(p.cost))+line('Net sale',money(p.sale))+line('Contribution',money(p.margin))+
        line('Margin',finite(p.margin)&&p.sale>0?number(100*p.margin/p.sale)+'%':'—')+
        line('Per production hour',finite(p.margin)&&seconds>0?money(p.margin*p.b.output*3600/seconds):'—');
    });
    let prices='';
    for(const input of box.querySelectorAll('[data-sim^="input_"]')){
      const n=input.dataset.sim.slice(6),v=material(n);
      const src=override.has(n)?'Manual':finite(npc(n))?source[n]:'RHW buys';
      prices+=line(n+' · '+src,money(v));
      input.placeholder=money(v);
    }
    find('data-input-prices').innerHTML=prices+(mox!=='buy'?line('MOX produced · unit',money(material('MOX'))):'');
    find('data-measure').hidden=!m.raw;
  }

  function decimal(value){
    const s=value.trim().replace(',','.');
    if(!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)||Number(s)>1e12)return null;
    return Number(s);
  }
  function changeField(e){
    const input=e.target,k=input.dataset.sim;
    if(!k)return;
    const a=plans.get(active), optional=/^(input_|sale_|buy$|payout$)/.test(k);
    let value=decimal(input.value);
    if((k==='qty'||k==='bqty')&&(!Number.isSafeInteger(value)||value<1))value=null;
    if(k==='minutes' && value===0)value=null;
    const bad=value===null&&(!optional||input.value.trim()!=='');
    input.setAttribute('aria-invalid',String(bad));
    if(k==='rate')rate=value;
    else if(/^(input_|sale_|extra_)/.test(k)){
      const key=k.replace(/^input_/,'');
      if(value===null&&!bad)override.delete(key);else override.set(key,value);
    }else{
      a[k]=value;
      if(k==='buy')a.invalidBuy=bad;
      if(k==='payout')a.invalidPayout=bad;
      if(['qty','minutes','fee'].includes(k))a.status='Scenario';
    }
    paint();
  }
  function choose(e){
    const k=e.target.dataset.option,v=e.target.value,a=plans.get(active);
    if(!k)return;
    if(k==='mox'){mox=v;override.delete('MOX');}
    if(k==='delivery'){a.delivery=v;a.buy=null;a.invalidBuy=false;}
    if(k==='mode'){
      a.invalidPayout=false;
      if(v==='direct'){
        a.previous={qty:a.qty,fee:a.fee,minutes:a.minutes,status:a.status};
        Object.assign(a,{qty:null,minutes:null,fee:0,status:'Direct',payout:null});
      }else if(a.mode==='direct'){Object.assign(a,a.previous,{payout:null});}
      a.mode=v;
    }
    controls();paint();
    box.querySelector('[data-option="'+k+'"]').focus({preventScroll:true});
  }
  function journal(){
    if(!log){
      log=document.createElement('dialog');log.className='rhw-eco';log.id='archonLog';
      log.setAttribute('aria-labelledby','runTitle');document.body.append(log);
    }
    log.innerHTML=`<div class="eco-bar"><h2 id="runTitle">${esc(miner.label)} · ${active}</h2><button type="button" data-close>Close ×</button></div>
      <form><p>${esc(miner.name)} · Time from RHW departure to ore delivery. Each run rounds up to the next five minutes for planning. Runs are combined, including leftover ore. Saved on this device only.</p>
      <div class="eco-fields">
      <label>Minutes<input name="minutes" inputmode="numeric" placeholder="24" required></label>
      <label>Seconds<input name="seconds" inputmode="numeric" value="0"></label>
      <label>Ore delivered<input name="ore" inputmode="numeric" value="2400" required></label>
      <label>Flight costs · $<input name="fee" inputmode="decimal" value="0" required></label>
      </div><div class="eco-bar"><strong data-preview></strong><button class="eco-primary">Save run</button></div>
      <p class="eco-warn" role="status"></p><div data-log></div></form>`;
    const form=log.querySelector('form'),fields=form.elements;
    const status=form.querySelector('[role=status]'),list=form.querySelector('[data-log]');
    function read(){
      const match=fields.minutes.value.trim().match(/^(\d{1,4})(?::([0-5]?\d))?$/);
      if(match?.[2]){fields.seconds.value=match[2];fields.minutes.value=match[1];}
      const sec=fields.seconds.value.trim()||'0';
      const seconds=match&&/^[0-5]?\d$/.test(sec)?Number(match[1])*60+Number(sec):null;
      const run={seconds,qty:decimal(fields.ore.value),fee:decimal(fields.fee.value)};
      const valid=validRun(run);
      form.querySelector('[data-preview]').textContent=valid?'Plan · '+model.planMinutes(seconds)+' min':'Enter a valid run';
      return valid?run:null;
    }
    function draw(){
      list.innerHTML=notes[active].map((r,i)=>`<div class="eco-bar"><span>${Math.floor(r.seconds/60)}:${String(r.seconds%60).padStart(2,'0')} → ${model.planMinutes(r.seconds)} min · ${number(r.qty)} ore · ${money(r.fee)}</span>
        <button type="button" data-remove="${i}" aria-label="Remove run ${i+1}">Remove</button></div>`).join('');
      read();
    }
    function save(runs){
      const next={...notes,[active]:runs};
      if(!app.store.set(storeKey,next)){status.textContent='Device storage unavailable. Run log unchanged.';return false;}
      notes=next;applyRuns(active);draw();controls();paint();return true;
    }
    form.oninput=read;
    form.onsubmit=e=>{
      e.preventDefault();const run=read();
      if(!run){status.textContent='Check time, whole ore quantity and flight costs.';return;}
      if(save([...notes[active],run]))log.close();
    };
    list.onclick=e=>{
      if(e.target.matches('[data-remove]'))save(notes[active].filter((_,i)=>i!==Number(e.target.dataset.remove)));
    };
    log.querySelector('[data-close]').onclick=()=>log.close();
    draw();log.showModal();fields.minutes.focus();
  }
  function mount(group){
    if(!group)return;
    if(!box){
      box=document.createElement('details');box.id='rhwMining';box.className='rhw-eco';
      box.innerHTML=`<summary><span>Mining economics <small data-basis>${esc(miner.label)} · cost per unit incl. time</small></span><b data-gold></b><b data-niobium></b></summary>
        <div class="eco-tabs">${metals.map(name=>`<button type="button" data-metal="${name}">${name}<small></small></button>`).join('')}</div>
        <div data-result-cards class="eco-duo" aria-live="polite"></div>
        <div class="eco-bar"><button type="button" data-measure>Log ${esc(miner.label)} run</button><button type="button" data-reset>Reset scenario</button></div>
        <p data-quote-date></p><div data-settings></div>`;
      box.addEventListener('toggle',()=>{if(box.open){controls();paint();refreshMarket();}});
      box.addEventListener('click',e=>{
        const target=e.target.closest('button');
        if(!target)return;
        if(target.dataset.metal)active=target.dataset.metal;
        else if(target.hasAttribute('data-reset'))reset();
        else if(target.hasAttribute('data-measure'))return journal();
        else return;
        controls();paint();
      });
      box.addEventListener('input',changeField);
      box.addEventListener('change',choose);
    }
    group.append(box);
    if(box.open&&!box.querySelector('[data-run-math]'))controls();
    paint();
  }
  app.mining={mount,measure,refresh:paint};
})();
