#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict');
const load=require('./value_stock.js');
(async()=>{
  const {economics:e}=await load();
  const good=(name,quantity,buy,sell,min_stock=0)=>({name,quantity,price_to_sell_to_base:buy,price_to_buy_from_base:sell,min_stock});
  const evaluate=(shop_items,money=120)=>e.evaluate({shop_items,money});
  const simple=evaluate([good('Consumer Goods',10,3,7,6),good('Water',2,5,null),good('Crew',7,3,200),
    good('Scientists',5,4,50),{...good('fake',1,999,999),synthetic:true}]);
  const s=simple.summary;
  assert.equal(s.inventoryAtCost,40);assert.equal(s.inventoryAtSaleValue,80);
  assert.equal(s.totalAssetsAtCost,160);assert.equal(s.totalAssetsAtSaleValue,200);
  assert.equal(s.recruitment,41);assert.equal(s.potentialAddedValue,40);
  assert.equal(s.fallback,1);assert.equal(simple.rows[0].free,4);
  assert.equal(evaluate([good('Water',1,0,0)],0).summary.totalAssetsAtCost,0);
  assert.equal(evaluate([good('Water',1,null,10)]).summary.inventoryAtCost,null);
  assert.equal(evaluate([good('Water',null,10,12)]).summary.inventoryAtSaleValue,null);
  assert.equal(evaluate([good('Water',1,null,10)]).summary.inventoryAtSaleValue,10);
  assert.equal(evaluate([good('Water',3,4,null)],null).summary.totalAssetsAtCost,null);
  assert.equal(evaluate([good('Water',1,1,1),good('Water',2,1,1)]).summary.inventoryAtCost,null);
  assert.equal(evaluate([good('Water',1,2,null),good('Other',1,null,5)]).summary.potentialAddedValue,null);
  assert.equal(evaluate([good('Food Rations',12,4,null)]).summary.inventoryAtCost,48);
  // A full Archon load sold to RHW exchanges credits for ore at the intake quote.
  for(const [name,price,payout] of [['Gold Ore',200,480000],['Niobium Ore',250,600000]]){
    const delivered=evaluate([good(name,2400,price,price+10)],2000000-payout);
    assert.equal(delivered.summary.inventoryAtCost,payout);
    assert.equal(delivered.summary.totalAssetsAtCost,2000000);
  }
  const items=['Industrial Materials','Gold Ore','Niobium Ore','Toxic Waste','Hull Panels','Ablative Armor Plating',
    'Super Alloy','Energy Field Equipment','Avionics Systems','Interior Systems','Propulsion Systems','Exotic Systems'].map(n=>good(n,0,1,null));
  const mox=26,metal=(425+85+170*mox)/800;
  items.push(good('MOX',0,mox,39));
  const supers=25*(3+metal),reactors=25*(2+metal+mox);
  const ship=43+65+43+47+65*supers+44*reactors;
  const built=evaluate([...items,good('Bretonia Battleship',1,1,8500000),good('Bretonia Dreadnought',1,1,9000000),
    good('Superstructure Systems',1,1,60000),good('Reactor Systems',0,1,55000)]);
  assert.equal(built.summary.inventoryAtCost,e.round(2*ship+supers));
  assert.equal(built.summary.inventoryAtSaleValue,17560000);
  assert.equal(built.costOf('Gold').unit,metal);
  assert.equal(built.costOf('Niobium').unit,metal);
  assert.equal(built.costOf('MOX').unit,mox);
  // MOX has a direct station quote even at zero stock. Keep it independent of the recipe selector.
  assert.equal(built.basis.policy,'rhw-4.6-standard-v2');
  assert.deepEqual([...built.basis.prices.find(r=>r[0]==='MOX')],['MOX','',26,39,26,null,0]);
  const chamber='Multi-Mode Focusing Chamber';
  const inputs=Object.entries({'Industrial Materials':38,'Gold Ore':200,'Super Alloy':65,Titanium:44,
    Hydrocarbons:31,'Prototype Components':1500,'Toxic Waste':1}).map(([name,price])=>good(name,0,price,null));
  const order=(fuel)=>evaluate([...inputs,good(chamber,1,4000,7250),...fuel]);
  const priced=order([good('MOX',2,26,39,2)]);
  assert.equal(priced.costOf('Gold').unit,115.8125);
  assert.equal(priced.costOf(chamber).unit,5980.3125);
  assert.equal(priced.summary.inventoryAtCost,6032.31);
  assert.equal(priced.summary.inventoryAtSaleValue,7328);
  assert.equal(order([good('MOX',0,30,39)]).costOf(chamber).unit,5980.3125+4*(225+250*170/800)/10);
  for(const fuel of [[],[good('MOX',2,null,39)]]){
    const incomplete=order(fuel);
    assert.equal(incomplete.costOf('Gold').unit,null);
    assert.equal(incomplete.costOf(chamber).unit,null);
    assert.equal(incomplete.summary.inventoryAtCost,null);
    assert.ok(incomplete.costOf(chamber).missing.includes('MOX'));
  }
  const legacy={policy:'rhw-4.6-standard-v1',prices:[['MOX','commodity_mox_fuel',26,26,1000/333,'recipe_mox_fuel_basic',0]]};
  const point={finance:{positions:1,inventoryAtCost:1000,inventoryAtSaleValue:8658},stock:new Map([['mox',{amount:333}]])};
  const [stored]=e.recordedRows(point,legacy);
  assert.equal(stored.unit,1000/333);
  assert.equal(stored.recipe,'recipe_mox_fuel_basic');
  assert.equal(built.rows[0].label,'Dunkirk');assert.equal(built.rows[1].label,'Invincible');
  const hulls=['Dunkirk','Invincible','Archon','Asteroid Miner','Bustard','Barge','Starfliers Explorer','Civilian Cruiser','Halberd'];
  const yard=evaluate([...items,...['Science Data','Prototype Components','Hyperspace Matrix MK1'].map(n=>good(n,0,1,null)),...hulls.map(n=>good(n,1,1,9000000))]);
  const ships=yard.rows.filter(r=>r.group==='Shipyard inventory');
  assert.equal(ships.length,9);assert.ok(ships.every(r=>r.detail.materials.length>0&&r.cost>1));
  assert.equal(evaluate([{name:'Water',quantity:1,sell_price:1,price:9}]).summary.inventoryAtSaleValue,9);
  assert.equal(evaluate([{...good('Water',1,1,null),price:9}]).summary.inventoryAtSaleValue,1);
  assert.equal(evaluate([{...good('Water',1,1,5),base_sells:false}]).summary.fallback,1);
  const archived={finance:simple.summary,stock:new Map(simple.rows.map(r=>[r.key,{amount:r.qty}]))};
  const recorded=e.recordedRows(archived,simple.basis);
  assert.equal(recorded.find(r=>r.key==='water').cost,10);
  assert.equal(recorded.find(r=>r.key==='water').fallback,true);
  assert.equal(recorded.find(r=>r.key==='consumer goods').free,4);
  assert.equal(recorded.filter(r=>r.person).length,2);
  assert.throws(()=>e.recordedRows(archived,{prices:[]}),/mismatch/);
  const mismatch=JSON.parse(JSON.stringify(simple.basis));
  mismatch.prices.find(r=>r[0]==='Water')[4]=42;
  assert.throws(()=>e.recordedRows(archived,mismatch),/Inconsistent/);
  const unpriced=evaluate([good('Dunkirk',1,1,null)]);
  assert.equal(unpriced.summary.inventoryAtSaleValue,null);
  assert.equal(unpriced.summary.knownCost,null);
  assert.equal(e.planMinutes(18*60),20);
  assert.equal(e.planMinutes(20*60),20);
  assert.equal(e.planMinutes(24*60+32),25);
  assert.equal(e.planMinutes(1501),30);assert.equal(e.planMinutes(0),null);
  for (const id of ['gold','niobium']) {
    const b=e.batch('recipe_'+id+'_advanced');
    assert.equal(b.output,800);assert.equal(b.rows.find(r=>r.name.endsWith(' Ore')).required,425);
  }
  console.log('Economics · MOX intake and legacy costs, BMM unit costs, hulls, reserves, missing data, recruitment, Archon rounding passed.');
})().catch(err=>{console.error(err);process.exitCode=1;});

