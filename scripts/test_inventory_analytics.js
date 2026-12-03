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
assert.equal(h.choicesFor(data,'exports',-Infinity,now).length,1);
assert.equal(h.choicesFor(data,'shipyard',-Infinity,now)[0][0],'bretonia battleship');
assert.equal(h.choicesFor(data,'all',-Infinity,now).length,5);
assert.throws(()=>h.parseMonth({schema:1,month:'2026-05',samples:[{at:'2026-05-01T00:00:00Z',stock:{x:-1}}]},'2026-05'));
console.log('Inventory analytics model contracts passed.');
