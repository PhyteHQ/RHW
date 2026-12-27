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
const newer=h.parseMonth({schema:1,month:'2026-05',samples:[0,1,3].map((n)=>{
  const at=new Date(now-(3-n)*1800000).toISOString();
  return {at,stock:{Water:n},intervalMinutes:30,
    finance:{pricesAt:n===1?'2026-05-01T10:00:00Z':at,totalAssetsAtCost:123+n}};
})},'2026-05');
assert.equal(newer[0].finance.totalAssetsAtCost,123);
assert.equal(newer[1].finance,null,'Reject financial observations from a different time');
assert.equal(data.at(-1).finance,null);
const hour=3600000, minute=60000, water=h.summarize(newer,'water',start,now);
assert.equal(h.isOverdue(water.last,now+45*minute),false);
assert.equal(h.isOverdue(water.last,now+45*minute+1),true,'Late half-hour data still shows Past');
assert.equal(h.isOverdue(data.at(-1),now+8*hour),false);
assert.equal(h.isOverdue(data.at(-1),now+8*hour+1),true);
assert.equal(h.isOverdue(null,now),false);
assert.equal(h.intervalNote(newer.slice(0,2)),'');
assert.match(h.intervalNote(newer),/Irregular intervals/);
const commands=series=>trace(series,start,now).replace(/[^ML]/g,'');
assert.equal(commands(water),'MLL','A late snapshot still connects to its predecessor');

// Replay the uneven capture intervals that produced dots in the seven-day overview.
const delays=[0,118,54,175,221,236,124,230,130];
const elapsed=delays.reduce((sum,n)=>sum+n,0);
let at=now-elapsed*minute;
const late=h.parseMonth({schema:1,month:'2026-05',samples:delays.map((delay,i)=>({
  at:new Date(at+=delay*minute).toISOString(),intervalMinutes:30,stock:{Water:i}
}))},'2026-05');
const series=h.summarize(late,'water',start,now);
assert.equal(commands(series),'MLLLLLLLL');
assert.equal(series.measured.length,delays.length);
assert.equal(series.measured[1].time-series.measured[0].time,118*minute);
assert.equal(series.first.amount,0);
assert.equal(series.delta,8);
assert.equal(h.isOverdue(series.last,now+2*hour),true);
const legacy={...data.at(-1),time:late[0].time-6*hour};
assert.equal(commands(h.summarize([legacy,...late],'water',start,now)),commands(series),
  'An absent legacy quantity stays unknown');
const mixed=h.summarize([{...legacy,stock:late[0].stock},...late],'water',start,now);
assert.equal(commands(mixed),'M'+'L'.repeat(9),'Six-hour and half-hour snapshots share the same timeline');

// The history cards, comparisons and financial viewer all use the canvas renderer.
function canvasCommands(series,span=7*24*hour) {
  let path='';
  const ctx={scale(){},beginPath(){},stroke(){},fillText(){},arc(){},fill(){},
    moveTo(){if(this.lineWidth)path+='M';},lineTo(){if(this.lineWidth)path+='L';}};
  context.getComputedStyle=()=>({getPropertyValue:()=>''});
  const canvas={isConnected:true,clientWidth:320,clientHeight:100,closest:()=>null,getContext:()=>ctx};
  h.drawChart({canvas,series:[series],start:now-span,end:now,mini:true});
  return path;
}
assert.equal(canvasCommands(series),commands(series));
const asSeries=points=>({points,measured:points.filter(p=>p.amount!==null)});
const money=asSeries(newer.map(p=>({time:p.time,amount:p.finance?.totalAssetsAtCost??null})));
assert.equal(canvasCommands(money),'MM','An unpriced observation breaks a financial line');
const boundary=asSeries([0,8*hour,16*hour+1,17*hour,18*hour].map((time,i)=>({
  time:now-18*hour+time,amount:i===3?null:0
})));
assert.equal(commands(boundary),'MLMM','Break on an absence or more than eight hours, preserve zero');
assert.equal(canvasCommands(boundary),commands(boundary));
const dense=asSeries(Array.from({length:2000},(_,i)=>({
  time:now-(1999-i)*30*minute-(i<1500?9*hour:0),amount:i===800?null:i
})));
assert.equal(canvasCommands(dense,365*24*hour).split('M').length-1,3,
  'Condensing pixels keeps both the missing quantity and the long outage');
console.log('Inventory analytics model contracts passed.');
