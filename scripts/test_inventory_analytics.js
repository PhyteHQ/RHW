/* History model contracts: calendars, true zero, unknown measurements and current roles. */
const assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const roles={maintenance:['Food Rations'],procurement:['Niobium Ore'],feedstock:['Niobium Ore'],export:['Reactor Systems'],reserve:['Niobium'],byproduct:['Toxic Waste']};
const context={window:{RHWV4:{lifecycle:{on(){}}}},DASHBOARD_CONFIG:{roles,capitalShipyard:{hulls:[{name:'Civilian Cruiser',matches:['civilian cruiser']}]}},keyFromName:v=>v.toLowerCase(),displayName:i=>i.name,escapeHTML:x=>x};
vm.createContext(context);vm.runInContext(fs.readFileSync('js/command/stock-history.js','utf8'),context);
const h=context.window.RHWV4.stockHistory;
const now=Date.parse('2026-05-31T12:00:00Z');
assert.equal(new Date(h.periodStart(now,'90')).toISOString(),'2026-02-28T12:00:00.000Z');
assert.equal(new Date(h.periodStart(now,'180')).toISOString(),'2025-11-30T12:00:00.000Z');
assert.equal(new Date(h.periodStart(now,'365')).toISOString(),'2025-05-31T12:00:00.000Z');
assert.equal(h.periodStart(now,'all'),-Infinity);
const data=h.parseMonth({schema:1,month:'2026-05',samples:[
{at:'2026-05-29T12:00:00Z',stock:{'Food Rations':100,'Reactor Systems':3}},
{at:'2026-05-30T12:00:00Z',stock:{'Reactor Systems':4}},
{at:'2026-05-31T12:00:00Z',stock:{'Food Rations':0,'Reactor Systems':2,'Crew':2,'Bretonia Battleship':1,'Unknown':5}}
]},'2026-05');
const s=h.summarize(data,'food rations',-Infinity,now);
assert.equal(s.first.amount,100);assert.equal(s.last.amount,0);assert.equal(s.delta,-100);
assert.equal(s.points[1].amount,null);assert.equal(s.measured.length,2);
const missing=h.summarize(data,'food rations',now+1,now+2);
assert.equal(missing.last,null);assert.equal(missing.delta,null);
vm.runInContext(fs.readFileSync('js/command/stock-trends.js','utf8'),context);
const trace=context.window.RHWV4.stockTrends.trace;
const start=h.periodStart(now,'7');
assert.equal(trace(missing,start,now),'');
const path=trace(s,start,now);
assert.equal(path.match(/M/g).length,2,'Preserve isolated observations including a reported zero');
assert.doesNotMatch(path,/L|NaN|Infinity/,'Missing measurements break the line');
const points=[0,1,2,3,14].map((n,i)=>({time:start+n*3600000,amount:i===1?null:0}));
const flat=trace({points,measured:points.filter(p=>p.amount!==null)},start,now);
assert.equal(flat.match(/M/g).length,3,'Never bridge a missing stock value or an archive gap over eight hours');
assert.equal(flat.match(/L/g).length,1);
assert.doesNotMatch(flat,/NaN|Infinity/);
assert.equal(h.choicesFor(data,'exports',-Infinity,now).length,1);
assert.equal(h.choicesFor(data,'shipyard',-Infinity,now)[0][0],'bretonia battleship');
assert.equal(h.choicesFor(data,'all',-Infinity,now).length,5);
assert.throws(()=>h.parseMonth({schema:1,month:'2026-05',samples:[{at:'2026-05-01T00:00:00Z',stock:{x:-1}}]},'2026-05'));
console.log('Inventory analytics model contracts passed.');
const newer=h.parseMonth({schema:1,month:'2026-05',samples:[0,1,3].map((n)=>{
  const at=new Date(now-(3-n)*1800000).toISOString();
  return {at,stock:{Water:n},intervalMinutes:30,
    finance:{pricesAt:n===1?'2026-05-01T10:00:00Z':at,totalAssetsAtCost:123+n}};
})},'2026-05');
assert.equal(newer[0].finance.totalAssetsAtCost,123);
assert.equal(newer[1].finance,null,'Reject financial observations from a different time');
assert.equal(newer.at(-1).gap,45*60000);
assert.equal(data.at(-1).finance,null);
assert.equal(data.at(-1).gap,8*3600000);
const trend=trace(h.summarize(newer,'water',start,now),start,now);
assert.equal(trend.match(/M/g).length,2,'A missing half-hour slot interrupts the line');
