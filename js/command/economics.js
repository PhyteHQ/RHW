/* RHW standard costs. Loaded by the dashboard and the scheduled Node reader.
   No device preferences, market scenarios or personal time rates enter the books. */
(function installEconomics() {
  'use strict';
  const app = window.RHWV4, core = app.operationsCore;
  const cfg = DASHBOARD_CONFIG, iff = app.config.operations.defaultAffiliation;
  // MOX uses the station's buy quote at every depth. Its recipes remain available for planning.
  const standard = cfg.productionModules.filter(m => !m.planned && keyFromName(m.product)!=='mox');
  const production = new Map(standard.map(m => [keyFromName(m.product), m.recipeId]));
  const hulls = new Map();
  for (const hull of cfg.capitalShipyard.hulls) {
    for (const key of [hull.name, hull.label, hull.productId, hull.apiCode, ...hull.matches]) {
      hulls.set(normalizedAssetMatch(key), hull);
    }
  }
  hulls.set('bretonia battleship', hulls.get('dunkirk'));
  hulls.set('bretonia dreadnought', hulls.get('invincible'));
  const finite = Number.isFinite;
  const round = n => finite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : null;
  const add = (a,b) => finite(a) && finite(b) ? round(a+b) : null;
  const text = s => typeof s === 'string' ? s.trim() : '';
  const count = (item, keys) => {
    for (const k of keys) {
      const n = core.unitPrice(item,k);
      if (Number.isSafeInteger(n)) return n;
    }
    return null;
  };
  function group(key,hull) {
    if (hull) return 'Shipyard inventory';
    if (['crew','scientists'].includes(key)) return 'Personnel';
    if (cfg.roles.export.includes(key)) return 'Export products';
    if (cfg.roles.maintenance.includes(key) || key === 'hangar provisions') return 'Facility supplies';
    if (cfg.roles.byproduct.includes(key) || key==='scrap metal') return 'Byproducts';
    if (cfg.roles.feedstock.includes(key) || ['uranium','military salvage'].includes(key)) return 'Raw materials';
    if (['gold','wildcat gold','silver','niobium','mox'].includes(key)) return 'Refined materials';
    if (cfg.roles.procurement.includes(key) || cfg.roles.shipyard.includes(key)) return 'Production components';
    return 'Other assets';
  }

  // Price a whole batch independently of today's availability, including build fees.
  // Only consumed inputs occur in materialRows. Crew and blueprints are prerequisites.
  function batch(recipeId) {
    const recipe=core.recipe(recipeId);
    if (!recipe || !core.authorizedFor(recipe,iff)) return null;
    const productId=core.effectiveOutput(recipe,iff)?.id;
    if (!productId) return null;
    const plan=core.buildPlan({productId,recipeId,quantity:1,affiliationId:iff,
      recursive:false,useInventory:false,routingPolicy:'first'});
    const rows=core.materialRows(plan);
    if (!rows.length || !(plan.actualOutput>0)) return null;
    return {recipeId,rows,plan,productId,output:plan.actualOutput,fee:plan.recipeFeeTotal};
  }

  function position(record,detail){
    const {qty,sale,min}=record,unit=detail.unit,person=record.group==='Personnel';
    const fallback=!person && sale===null && finite(unit);
    const saleUnit=person?null:(sale??unit);
    const held=finite(qty)&&finite(min)?Math.min(qty,min):null;
    return {...record,person,held,free:held===null?null:qty-held,detail,unit,saleUnit,fallback,
      cost:finite(qty)&&finite(unit)?qty*unit:null,
      value:finite(qty)&&finite(saleUnit)?qty*saleUnit:null};
  }

  // Reopen a recorded line with its own quantities and unit amounts. No input
  // from today's recipe catalog, price settings or telemetry is used here.
  function recordedRows(point,basis){
    if(!Array.isArray(basis?.prices)||point.finance?.conflicts)throw Error('Missing or conflicting records');
    const rows=[],seen=new Set();
    for(const [name,id,,sale,unit,recipe,min] of basis.prices){
      if(typeof name!=='string'||[sale,unit,min].some(n=>n!==null&&(!finite(n)||n<0)))throw Error('Invalid price record');
      const key=keyFromName(name);
      if(seen.has(key))throw Error('Ambiguous stock key');
      seen.add(key);
      const qty=point.stock.get(key)?.amount??null;
      if(qty===0)continue;
      const hull=itemIdentityCandidates({name,nickname:id}).map(k=>hulls.get(k)).find(Boolean);
      const record={name,key,qty,sale,recipe,min,group:group(key,hull),label:hull?.label||name};
      rows.push(position(record,{unit,materials:[],missing:finite(unit)?[]:[name]}));
    }
    const goods=rows.filter(r=>!r.person);
    if(goods.length!==point.finance.positions)throw Error('Position count mismatch');
    for(const [field,total] of [['cost','inventoryAtCost'],['value','inventoryAtSaleValue']]){
      if(!finite(point.finance[total]))continue;
      if(goods.some(r=>!finite(r[field])) || round(goods.reduce((a,r)=>a+r[field],0))!==point.finance[total]){
        throw Error('Inconsistent archived prices');
      }
    }
    return rows;
  }

  function evaluate(base) {
    if (!Array.isArray(base?.shop_items)) return null;
    const records=[], byName=new Map(), byId=new Map(), duplicates=new Set();
    let invalid=0;
    for (const item of base.shop_items) {
      if (item?.synthetic || item?.missing) continue;
      const name=text(item?.name)||text(item?.item_name)||text(item?.nickname);
      if (!name) {invalid++;continue;}
      const hull=itemIdentityCandidates(item).map(id=>hulls.get(id)).find(Boolean);
      const key=hull ? hull.productId : keyFromName(name);
      const id=text(item.nickname).toLowerCase();
      const qty=count(item,['quantity','amount','stock']);
      const min=count(item,['min_stock','min']);
      const buy=core.quotePrice(item,'base-buys');
      // The legacy single asking price is valid only on records with no
      // directional sale field. Never mask a missing current quote.
      const legacy=!['price_to_buy_from_base','buy_price','price_buy'].some(k=>Object.hasOwn(item,k));
      const sale=item.base_sells===false ? null : core.quotePrice(item,'base-sells',legacy);
      const record={name,id,key,qty,min,buy,sale,group:group(key,hull),
        recipe:hull?.recipeId || production.get(key) || null,
        label:hull?.label || name, hull:!!hull, duplicate:false};
      const previous=byName.get(key)||(id && byId.get(id));
      if (previous) {
        if (previous.qty!==qty || previous.buy!==buy || previous.sale!==sale || previous.min!==min) {
          previous.duplicate=true;
          previous.qty=previous.buy=previous.sale=null;
          duplicates.add(previous.key);
        }
        continue;
      }
      records.push(record);
      byName.set(key,record);
      if (id) byId.set(id,record);
    }
    const memo=new Map();
    function costOf(name,id='',chain=[]) {
      const item=(id && byId.get(id)) || byName.get(hulls.get(normalizedAssetMatch(name))?.productId || keyFromName(name));
      const key=item?.key || keyFromName(name);
      const recipeId=item?.recipe || production.get(key);
      const missing=()=>({unit:null,missing:[name],materials:[]});
      if (chain.includes(key) || item?.duplicate) return missing();
      if (memo.has(key)) return memo.get(key);
      let result;
      if (!recipeId) {
        result=finite(item?.buy)?{unit:item.buy,missing:[],materials:[]}:missing();
      } else {
        const b=batch(recipeId);
        if (!b || (item?.hull && b.productId!==key)) return missing();
        const materialPrices={}, gaps=new Set();
        const materials=b.rows.map(row=>{
          const input=costOf(row.name,row.id,[...chain,key]);
          for(const gap of input.missing) gaps.add(gap);
          materialPrices[row.id]=input.unit;
          return {...row,unit:input.unit,detail:input};
        });
        const quote=core.priceQuote(b.rows,{materialPrices},b.plan);
        result={unit:quote.unitCost,missing:[...gaps],materials,output:b.output,fee:b.fee,recipeId};
      }
      memo.set(key,result);
      return result;
    }
    const rows=[], basis=[];
    for (const record of records) {
      const {qty,sale,min,buy,recipe,name,id}=record;
      const person=record.group==='Personnel';
      const detail=costOf(record.hull?record.key:name,id);
      const unit=detail.unit;
      // Preserve quotes for consumed inputs even when their remaining stock is zero.
      basis.push([name,id,buy,person?null:sale,unit,recipe,min]);
      if(qty===0) continue;
      rows.push(position(record,detail));
    }
    const goods=rows.filter(r=>!r.person), staff=rows.filter(r=>r.person);
    const sum=(list,field)=>round(list.reduce((n,r)=>n+(r[field]??0),0));
    const knownCost=sum(goods,'cost'),knownSale=sum(goods,'value');
    const badCost=goods.filter(r=>!finite(r.cost)), badSale=goods.filter(r=>!finite(r.value));
    const noManifest=records.length===0;
    const inventoryAtCost=badCost.length||invalid||noManifest?null:knownCost;
    const inventoryAtSaleValue=badSale.length||invalid||noManifest?null:knownSale;
    const baseCredits=['money','credits','base_money'].map(k=>core.unitPrice(base,k)).find(finite)??null;
    const paired=goods.filter(r=>finite(r.cost)&&finite(r.value));
    const comparable=paired.length?round(paired.reduce((n,r)=>n+r.value-r.cost,0)):null;
    const bothStaff=['crew','scientists'].every(k=>byName.has(k));
    const summary={baseCredits,inventoryAtCost,inventoryAtSaleValue,
      totalAssetsAtCost:add(baseCredits,inventoryAtCost),totalAssetsAtSaleValue:add(baseCredits,inventoryAtSaleValue),
      potentialAddedValue:finite(inventoryAtCost)&&finite(inventoryAtSaleValue)?round(inventoryAtSaleValue-inventoryAtCost):null,
      recruitment:bothStaff && staff.every(r=>finite(r.cost))?sum(staff,'cost'):null,
      knownCost:goods.length===badCost.length&&badCost.length?null:knownCost,
      knownSale:goods.length===badSale.length&&badSale.length?null:knownSale,
      positions:goods.length,missingCost:badCost.length,missingSale:badSale.length,
      fallback:goods.filter(r=>r.fallback).length,unidentified:invalid,conflicts:duplicates.size};
    if (noManifest || (!goods.length&&invalid)) summary.knownCost=summary.knownSale=null;
    return {rows,summary,comparable,paired:paired.length,costOf,byName,
      basis:{policy:'rhw-4.6-standard-v2',affiliation:iff,prices:basis.sort((a,b)=>a[0].localeCompare(b[0],'en'))}};
  }
  const planMinutes=seconds=>Number.isSafeInteger(seconds)&&seconds>0?Math.ceil(seconds/300)*5:null;
  app.economics={evaluate,recordedRows,batch,planMinutes,round};
})();

