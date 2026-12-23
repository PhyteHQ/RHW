/* Closed-loop operating scenario. No future byproducts are credited to verified stock/runway. */
(function initRecycling() {
  'use strict';
  const app = window.RHWV4;
  if (!app || app.recycling) return;
  const storeKey = 'rhw-webapp-v4:recycling-scenario';
  const defaults = Object.freeze({ chamber:100, scrap:100, reactor:0, refinery:0, mox:100,
    mode:'continuous', tw:'internal', scrapRecipe:'advanced', moxRecipe:'advanced' });
  const priceDefs = Object.freeze([
    ['ba','Basic Alloy',25], ['scrap','Scrap Metal',5], ['fuel','MOX',26],
    ['im','Industrial Materials',38], ['waste','Toxic Waste',1], ['uranium','Uranium',39],
    ['baSale','Basic Alloy sale',25]
  ]);
  const valid = value => Number.isFinite(value) && value >= 0;
  const percent = (v, fallback) => valid(v) && v <= 100 ? v : fallback;
  const variant = v => v === 'basic' ? 'basic' : 'advanced';
  function settings(raw = {}) {
    const next = Object.fromEntries(['chamber','scrap','reactor','refinery','mox'].map(k => [k,percent(raw[k],defaults[k])]));
    next.mode = ['continuous','upkeep','recycled'].includes(raw.mode) ? raw.mode : defaults.mode;
    next.tw = raw.tw === 'buy' ? 'buy' : defaults.tw;
    next.scrapRecipe = variant(raw.scrapRecipe);
    next.moxRecipe = variant(raw.moxRecipe);
    next.prices = Object.fromEntries(priceDefs.filter(([key]) => valid(raw.prices?.[key])).map(([key]) => [key,raw.prices[key]]));
    return next;
  }
  let scenario = settings(app.store?.get(storeKey) || {});
  function recipeData() {
    const model = app.production, core = app.operationsCore;
    if (!model || !core?.state.catalog) return null;
    const affiliationId = app.config.operations.defaultAffiliation;
    function data(product, id) {
      const recipe = core.recipe(id), output = core.effectiveOutput(recipe,affiliationId);
      const time = model.cycleSeconds(id);
      if (!recipe || !output?.id || !(time > 0) || !core.authorizedFor(recipe,affiliationId)) return null;
      // Use the canonical item IDs, never translated/display names. Explicitly
      // choose MOX and Scrap Metal rather than another interchangeable fuel/ore.
      const altSelections = {};
      (recipe.inputs || []).forEach((group,index) => {
        const selected = group.options.find(o => ['commodity_mox_fuel','commodity_scrap_metal'].includes(o.id));
        if (selected) altSelections[id+':'+index] = selected.id;
      });
      const plan = core.buildPlan({productId:output.id,recipeId:id,quantity:1,affiliationId,
        recursive:false,useInventory:false,routingPolicy:'first',altSelections});
      const materials=core.materialRows(plan);
      const input = id => materials.find(r=>r.id===id)?.required ?? 0;
      const byproduct = id => plan.byproducts.find(r=>r.id===id)?.qty ?? 0;
      return { output:plan.actualOutput, capacity:86400/time, fuel:input('commodity_mox_fuel'),
        scrap:input('commodity_scrap_metal'), im:input('commodity_industrial'),
        waste:input('commodity_toxic_waste'), uranium:input('commodity_uranium'),
        wasteOut:byproduct('commodity_toxic_waste'), scrapOut:byproduct('commodity_scrap_metal') };
    }
    const result = {
      chamber:data('Multi-Mode Focusing Chamber','recipe_weapon_part_focusing_chamber'),
      reactor:data('Reactor Systems','ship_part_reactor'),
      // Advanced Niobium is the canonical representative of the shared refinery.
      // All three Advanced metal recipes have identical fuel/TW quantities and timing.
      refinery:data('Niobium','recipe_niobium_advanced'),
      scrapBasic:data('Basic Alloy','recipe_scrap_basic'),
      scrapAdvanced:data('Basic Alloy','recipe_scrap_advanced'),
      moxBasic:data('MOX','recipe_mox_fuel_basic'),
      moxAdvanced:data('MOX','recipe_mox_fuel_advanced')
    };
    if (Object.values(result).some(v => !v)) { return null; }
    // Do not silently interpret an unavailable or renamed critical ingredient
    // as free. Shared refinery uses the selected Advanced reference only.
    if (!(result.chamber.fuel > 0 && result.chamber.scrapOut > 0 && result.chamber.wasteOut > 0 &&
      result.reactor.fuel > 0 && result.refinery.fuel > 0 && result.refinery.wasteOut > 0 &&
      result.scrapBasic.scrap > 0 && result.scrapBasic.fuel > 0 && result.scrapBasic.wasteOut > 0 &&
      result.scrapAdvanced.scrap > 0 && result.scrapAdvanced.fuel > 0 && result.scrapAdvanced.im > 0 &&
      result.scrapAdvanced.wasteOut > 0 && result.moxBasic.waste > 0 &&
      result.moxAdvanced.waste > 0 && result.moxAdvanced.uranium > 0)) return null;
    return result;
  }

  function calculate(raw, prices, recipes = recipeData()) {
    if (!recipes) return null;
    const s = settings(raw), a = recipes[s.scrapRecipe === 'basic' ? 'scrapBasic' : 'scrapAdvanced'],
      m = recipes[s.moxRecipe === 'basic' ? 'moxBasic' : 'moxAdvanced'];
    const demandBA = DASHBOARD_CONFIG.maintenanceDailyReference['basic alloy'];
    if (!valid(demandBA)) return null;
    const c = recipes.chamber.capacity*s.chamber/100;
    const r = recipes.reactor.capacity*s.reactor/100;
    const f = recipes.refinery.capacity*s.refinery/100;
    const chamberScrap = c*recipes.chamber.scrapOut, chamberWaste = c*recipes.chamber.wasteOut,
      refineryWaste = f*recipes.refinery.wasteOut;
    const outsideFuel = c*recipes.chamber.fuel+r*recipes.reactor.fuel+f*recipes.refinery.fuel;
    const scrapCycles = Math.min(a.capacity*s.scrap/100,
      s.mode === 'upkeep' ? demandBA/a.output : s.mode === 'recycled' ? chamberScrap/a.scrap : a.capacity);
    const baOutput = scrapCycles*a.output, scrapDemand = scrapCycles*a.scrap,
      scrapInternal = Math.min(chamberScrap,scrapDemand), scrapBuy = Math.max(0,scrapDemand-scrapInternal),
      scrapFuel = scrapCycles*a.fuel, imBuy = scrapCycles*a.im, scrapWaste = scrapCycles*a.wasteOut;
    const wasteSupply = chamberWaste+refineryWaste+scrapWaste;
    const moxCycles = Math.min(m.capacity*s.mox/100,s.tw === 'internal' ? wasteSupply/m.waste : m.capacity);
    const wasteDemand = moxCycles*m.waste, wasteInternal = Math.min(wasteSupply,wasteDemand),
      wasteBuy = Math.max(0,wasteDemand-wasteInternal), uraniumBuy = moxCycles*m.uranium,
      moxOutput = moxCycles*m.output, fuelDemand = outsideFuel+scrapFuel, fuelBuy = Math.max(0,fuelDemand-moxOutput);
    const baBuy = Math.max(0,demandBA-baOutput), baSurplus = Math.max(0,baOutput-demandBA),
      moxSurplus = Math.max(0,moxOutput-fuelDemand);
    const cost = (q,k) => q === 0 ? 0 : valid(prices?.[k]) ? q*prices[k] : null;
    const sum = values => values.every(valid) ? values.reduce((x,y)=>x+y,0) : null;
    const costs = { scrap:cost(scrapBuy,'scrap'), im:cost(imBuy,'im'), uranium:cost(uraniumBuy,'uranium'),
      waste:cost(wasteBuy,'waste'), fuel:cost(fuelBuy,'fuel'), ba:cost(baBuy,'ba') };
    const external = sum(Object.values(costs));
    const baseline = sum([cost(demandBA,'ba'),cost(outsideFuel,'fuel')]);
    const savings = external === null || baseline === null ? null : baseline-external;
    const baCost = sum([costs.scrap,costs.im,cost(scrapFuel,'fuel')]);
    const moxCost = sum([costs.uranium,costs.waste]);
    const potential = cost(baSurplus,'baSale');
    return { scrapRecipe:s.scrapRecipe,moxRecipe:s.moxRecipe,demandBA,chamberScrap,chamberWaste,refineryWaste,
      scrapWaste,scrapCycles,baOutput,scrapDemand,scrapInternal,scrapBuy,scrapFuel,imBuy,
      scrapSurplus:chamberScrap-scrapInternal,wasteSupply,moxCycles,wasteDemand,wasteInternal,wasteBuy,
      wasteSurplus:wasteSupply-wasteInternal,uraniumBuy,moxOutput,fuelDemand,fuelBuy,baBuy,baSurplus,moxSurplus,
      coverage:fuelDemand>0 ? Math.min(1,moxOutput/fuelDemand) : null,
      baCoverage:demandBA>0 ? Math.min(1,baOutput/demandBA) : null,
      costs,external,baseline,savings,weekly:savings===null?null:savings*7,
      baUnit:baOutput>0&&baCost!==null?baCost/baOutput:null,
      moxUnit:moxOutput>0&&moxCost!==null?moxCost/moxOutput:null,
      baSalePotential:potential,weeklyWithSale:savings!==null&&potential!==null?(savings+potential)*7:null };
  }

  function comparison(raw, prices, data = recipeData()) {
    return ['basic','advanced'].flatMap(scrapRecipe => ['basic','advanced'].map(moxRecipe =>
      calculate({ ...raw,scrapRecipe,moxRecipe },prices,data))).filter(Boolean);
  }
  app.recycling = { settings, recipeData, calculate, comparison };

  const fmt = new Intl.NumberFormat('de-DE',{maximumFractionDigits:1});
  const moneyFmt = new Intl.NumberFormat('de-DE',{maximumFractionDigits:0});
  const unitFmt = new Intl.NumberFormat('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2});
  const q = value => Number.isFinite(value) ? fmt.format(value) : 'Unknown';
  const money = value => Number.isFinite(value) ? (value<0?'−':'')+'$'+moneyFmt.format(Math.abs(value)) : 'Unknown';
  const unitMoney = value => Number.isFinite(value) ? '$'+unitFmt.format(value) : 'Unknown';
  const pc = value => Number.isFinite(value) ? fmt.format(value*100)+'%' : 'Unknown';
  const esc = value => app.util.escape(String(value ?? ''));
  function pricesFor(snapshot) {
    return Object.fromEntries(priceDefs.map(([key,name,fallback]) => {
      if (valid(scenario.prices[key])) return [key,{value:scenario.prices[key],source:'Manual'}];
      const item = snapshot.available ? findCommodity(key==='baSale'?'Basic Alloy':name) : null;
      // Uranium's confirmed RHW planning quote is a deliberate default.
      const fields=key==='baSale'?['price_to_buy_from_base','buy_price','price_buy']:['price_to_sell_to_base','sell_price','price_sell'];
      const quote=item&&!item.missing?fields.map(field=>item[field]).filter(v=>v!==null&&v!==undefined&&String(v).trim()!=='').map(Number).find(valid)??null:null;
      return [key, valid(quote) ? {value:quote,source:snapshot.stale?'Cached RHW':'Darkstat RHW'} : {value:fallback,source:'Ledger / planning reference'}];
    }));
  }
  const opts = (list,current) => list.map(([value,label]) =>
    '<option value="'+esc(value)+'"'+(current===value?' selected':'')+'>'+esc(label)+'</option>').join('');
  const input = (key,label) => '<label>'+esc(label)+'<span><input data-recycle-setting="'+key+'" type="number" min="0" max="100" step="1" value="'+scenario[key]+'" aria-label="'+esc(label)+' percent"> %</span></label>';
  const select = (key,label,values) => '<label>'+esc(label)+'<select data-recycle-setting="'+key+'">'+opts(values,scenario[key])+'</select></label>';
  function mount() {
    const grid = document.getElementById('productionGrid') || (typeof els !== 'undefined' ? els.productionGrid : null);
    if (!grid) return null;
    let panel = document.getElementById('rhwRecycling');
    if (panel) return panel;
    panel = document.createElement('section');
    panel.id='rhwRecycling';panel.className='rhw-recycling';
    panel.setAttribute('aria-labelledby','recyclingTitle');
    panel.innerHTML = '<header class="recycling-head"><div><small>PLANNING · DAILY AVERAGES</small><h3 id="recyclingTitle">How much can RHW supply?</h3></div><a href="https://docs.google.com/spreadsheets/d/1vdCeuqa1ZtsVWxbXKwt9GVq3pA_ycykT0Wy59WNPtbw/edit#gid=202612056" target="_blank" rel="noopener noreferrer">LEDGER ↗</a></header>'+
      '<div id="recyclingSummary" aria-live="polite"></div><div id="recyclingLiveStock" class="recycling-live"></div>'+
      '<details class="recycling-settings"><summary>Scenario settings &amp; prices</summary><div class="recycling-controls">'+
      select('scrapRecipe','Scrap recipe',[['basic','Basic'],['advanced','Advanced']])+select('moxRecipe','MOX recipe',[['basic','Basic'],['advanced','Advanced']])+
      select('mode','Scrap strategy',[['continuous','Continuous'],['upkeep','Upkeep only'],['recycled','Recycled only']])+
      select('tw','Toxic Waste',[['internal','Internal only'],['buy','Buy shortage']])+
      input('chamber','Chambers uptime')+input('scrap','Scrap Smelter uptime')+input('reactor','Reactors uptime')+input('refinery','Shared refinery uptime')+input('mox','MOX Plant uptime')+
      '</div><p>Chambers and Scrap Smelter default to 100% target uptime. Reactors and the single shared Advanced metal refinery default to 0%; set their expected runtime. This is a scenario, not measured operation.</p>'+
      '<div class="recycling-controls recycling-prices">'+priceDefs.map(([key,name])=>'<label>'+esc(name)+' / u<span><input type="number" min="0" step="0.01" data-recycle-price="'+key+'" value="'+(valid(scenario.prices[key])?scenario.prices[key]:'')+'" aria-label="'+esc(name)+' price"><small data-recycle-price-source="'+key+'"></small></span></label>').join('')+
      '</div><p>Leave price overrides blank to use the available RHW quote or labelled Ledger reference. Internal Scrap Metal and Toxic Waste are charged only for external shortages.</p></details>'+
      '<details class="recycling-breakdown"><summary>Daily material flow &amp; compare recipes</summary><div id="recyclingBreakdown"></div></details>'+
      '<p class="recycling-foot">Reference daily averages. Requires sufficient staffing, material deliveries and storage for the selected rates. Unsold surplus is inventory, not savings. No upkeep, shipping or alternative byproduct-sale income included. Live stock and facility runway are unchanged.</p>';
    // Keep operational recipe cards first. The scenario planner is supplementary.
    grid.insertAdjacentElement('afterend',panel);
    panel.addEventListener('change',event=>{
      const node=event.target;
      const key=node.dataset.recycleSetting, price=node.dataset.recyclePrice;
      if (key) {
        const value=node.type==='number'?node.valueAsNumber:node.value;
        scenario=settings({...scenario,[key]:value});
        node.value=scenario[key];
      } else if (price) {
        const values={...scenario.prices};
        if (node.value!==''&&valid(node.valueAsNumber)) values[price]=node.valueAsNumber;
        else {delete values[price];node.value='';}
        scenario=settings({...scenario,prices:values});
      } else return;
      app.store?.set(storeKey,scenario);
      render();
    });
    return panel;
  }
  const pair=(label,value)=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>';
  const metric=(label,value)=>'<div><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div>';
  function update(target,markup){if(target&&target.innerHTML!==markup)target.innerHTML=markup;}
  function coverageCard(name, source, basis, need, made, coverage, buy, surplus, note) {
    const fraction = Number.isFinite(coverage) ? Math.min(1,coverage) : null;
    const label = need === 0 ? 'No demand' : pc(fraction);
    return `<article class="daily-coverage"><small>${esc(source)}</small><h4>${esc(name)}</h4>
      <div class="daily-ratio"><strong>${label}</strong>${esc(basis)}</div>
      <div class="daily-meter" aria-hidden="true"><i style="width:${100*(fraction ?? 0)}%"></i></div>
      <dl>${pair('Demand / day',q(need))}${pair('Produced / day',q(made))}${pair('Buy / day',q(buy))}${pair('Surplus / day',q(surplus))}</dl>
      <small>${esc(note)}</small></article>`;
  }

  function dailyComparison(result,snapshot) {
    const hydro = app.production.hydroEstimate({ population:app.inventoryModel.population(snapshot),
      fertilizerPrice:snapshot.available ? priceSell(findCommodity('Fertilizers')) : null,
      foodPrice:snapshot.available ? priceSell(findCommodity('Food Rations')) : null });
    const foodSavings = Number.isFinite(hydro?.savingsPerDay) ? money(7*hydro.savingsPerDay) : 'Unknown';
    const surplus = Number.isFinite(hydro?.foodToBuyPerDay) ? Math.max(0,hydro.foodPerDay-hydro.foodDemandPerDay) : null;
    const hydroMode = app.production.hydroRecipes.find(recipe => recipe.recipeId === hydro?.recipeId)?.label;
    return `<div class="daily-comparison">
      ${coverageCard('Basic Alloy',`Scrap Smelter · ${result.scrapRecipe}`,'Station upkeep',result.demandBA,result.baOutput,
        result.baCoverage,result.baBuy,result.baSurplus,`${q(result.scrapInternal)} Scrap recycled / day`)}
      ${coverageCard('Food Rations','Hydro Bay · planned',`Food for ${q(hydro?.populationTotal)} people`,hydro?.foodDemandPerDay,
        hydro?.foodPerDay,hydro?.coveragePercent / 100,hydro?.foodToBuyPerDay,surplus,`Continuous · ${hydroMode || 'Recipe unavailable'}`)}
      ${coverageCard('MOX',`MOX Plant · ${result.moxRecipe}`,'Production fuel',result.fuelDemand,result.moxOutput,
        result.coverage,result.fuelBuy,result.moxSurplus,`${q(result.wasteInternal)} Toxic Waste recycled / day`)}
    </div><div class="daily-savings">${metric('Weekly purchase savings · Alloy + MOX',money(result.weekly))}
      ${metric('Hydro Bay estimate / week · separate',foodSavings)}</div>
    <p class="daily-assumptions">MOX demand follows planned uptime · Chambers ${scenario.chamber}% · Reactors ${scenario.reactor}% · Refinery ${scenario.refinery}% · Scrap Smelter up to ${scenario.scrap}%. Consumer Goods still require deliveries.</p>`;
  }

  function render() {
    const panel=mount();
    if (!panel) return;
    const snapshot=telemetrySnapshot();
    const stock=['Scrap Metal','Toxic Waste','MOX','Uranium'].map(name=>metric(name,q(snapshot.available?app.inventoryModel.record(name).stock:null))).join('');
    update(panel.querySelector('#recyclingLiveStock'),'<small>'+(snapshot.available?(snapshot.stale?'CACHED STOCK':'CURRENT STOCK'):'STOCK UNKNOWN')+' · separate from scenario</small><div>'+stock+'</div>');
    const quotes=pricesFor(snapshot), prices=Object.fromEntries(Object.entries(quotes).map(([k,v])=>[k,v.value]));
    for(const [key,quote] of Object.entries(quotes)){
      const node=panel.querySelector('[data-recycle-price="'+key+'"]');
      const source=panel.querySelector('[data-recycle-price-source="'+key+'"]');
      if(node)node.placeholder=String(quote.value);
      if(source)source.textContent=quote.source;
    }
    const data=recipeData(), result=calculate(scenario,prices,data);
    if(!result){update(panel.querySelector('#recyclingSummary'),'<p>Recipe data or cycle time unavailable.</p>');update(panel.querySelector('#recyclingBreakdown'),'');return;}
    update(panel.querySelector('#recyclingSummary'),dailyComparison(result,snapshot));
    const material='<dl class="recycling-detail-list">'+[
      ['Chambers → free Scrap',q(result.chamberScrap)],['Chambers → free TW',q(result.chamberWaste)],
      ['Scrap Smelter → free TW',q(result.scrapWaste)],['Refinery → free TW',q(result.refineryWaste)],
      ['Scrap to buy',q(result.scrapBuy)],['Industrial Materials to buy',q(result.imBuy)],
      ['TW to buy',q(result.wasteBuy)],['Uranium to buy',q(result.uraniumBuy)],
      ['MOX demand incl. Scrap',q(result.fuelDemand)],['MOX to buy',q(result.fuelBuy)],['BA to buy',q(result.baBuy)],
      ['Unused Scrap / TW',q(result.scrapSurplus)+' / '+q(result.wasteSurplus)],['MOX surplus',q(result.moxSurplus)],
      ['BA cost / u (MOX at purchase value)',unitMoney(result.baUnit)],['MOX cost / u (external inputs)',unitMoney(result.moxUnit)],
      ['External purchases / day',money(result.external)],['Without recycling / day',money(result.baseline)],
      ['Savings / day',money(result.savings)],['BA surplus value / day if sold',money(result.baSalePotential)]
    ].map(([label,value])=>pair(label,value)).join('')+'</dl>';
    const choices=comparison(scenario,prices,data).map(entry=>{
      const selected=entry.scrapRecipe===scenario.scrapRecipe&&entry.moxRecipe===scenario.moxRecipe;
      const title='Scrap '+(entry.scrapRecipe==='basic'?'1':'2')+' · MOX '+(entry.moxRecipe==='basic'?'1':'2');
      return '<div class="recycling-compare-row'+(selected?' selected':'')+'"><strong>'+title+'</strong><span>'+esc(money(entry.weekly))+' / wk</span><small>'+esc(q(entry.baSurplus))+' surplus BA/day · '+esc(pc(entry.coverage))+' MOX</small></div>';
    }).join('');
    update(panel.querySelector('#recyclingBreakdown'),material+'<h4>Purchase savings by recipe combination</h4><div class="recycling-compare">'+choices+'</div><p>Surplus sales are excluded. Compare like-for-like output using Upkeep only or Recycled only.</p>');
  }
  app.lifecycle.on('command:ready','recycling-panel',75,render);
  app.lifecycle.on('command:activated','recycling-panel',75,render);
  app.lifecycle.on('catalog:loaded','recycling-panel',80,render);
  app.onRender?.('production',render);
  app.onUiUpdate?.(render);
})();
