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
  const mox=1000/333,metal=(425+85+170*mox)/800;
  const supers=25*(3+metal),reactors=25*(2+metal+mox);
  const ship=43+65+43+47+65*supers+44*reactors;
  const built=evaluate([...items,good('Bretonia Battleship',1,1,8500000),good('Bretonia Dreadnought',1,1,9000000),
    good('Superstructure Systems',1,1,60000),good('Reactor Systems',0,1,55000)]);
  assert.equal(built.summary.inventoryAtCost,e.round(2*ship+supers));
  assert.equal(built.summary.inventoryAtSaleValue,17560000);
  assert.equal(built.costOf('Gold').unit,metal);
  assert.equal(built.costOf('Niobium').unit,metal);
  assert.equal(built.costOf('MOX').unit,mox);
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
  console.log('Economics · BMM unit costs, hulls, reserves, missing data, recruitment, Archon rounding passed.');
})().catch(err=>{console.error(err);process.exitCode=1;});

