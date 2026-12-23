'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
let snapshot = { available: true, stale: false }, assets = [], production = [], yard = null;
const app = {
  util: { normalize: value => String(value).trim().toLowerCase(), number: value => String(value), escape: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;') },
  lifecycle: { emit() {} }, shipyard: { analyze: () => yard }
};
const ctx = vm.createContext({ RHWV4: app, DASHBOARD_CONFIG: { alerts: { food: { type: 'min', yellow: 100 } } },
  telemetrySnapshot: () => snapshot, operationalItems: () => assets, commodityKey: item => item.name.toLowerCase(),
  assetRoles: item => [item.role], stateForRole: item => item.state, displayName: item => item.name,
  overviewDetail: item => item.detail || 'Reserve low', firstFiniteApiStockValue: item => item.quantity,
  productionRecipes: () => production, analyzeRecipe: recipe => recipe,
  document: { body: { dataset: {} }, querySelectorAll: () => [] }
});
ctx.window = ctx;
vm.runInContext(fs.readFileSync(__dirname + '/../js/command/navigation.js', 'utf8'), ctx);
const tasks = () => app.command.priorityActions();
assets = [{ name: 'Export', role: 'export', state: 'critical', quantity: 0 },
  { name: 'Food', role: 'maintenance', state: 'critical', quantity: 10 }];
assert.equal(tasks()[0].title, 'Food', 'Facility supply risks outrank optional business goals');
assert.equal(tasks()[0].state, 'critical');
assert.equal(tasks()[0].quantity, 90);
assert.equal(tasks()[1].state, 'advisory', 'Low exports do not imply a facility emergency');
assets.push({ name:'Alloy', role:'maintenance', state:'critical', quantity:12 },
  { name:'Unknown rate', role:'maintenance', state:'critical', quantity:17 });
ctx.maintenanceRunway = item => item.name === 'Alloy' ? { hours:0.6, detail:'<1 hour' }
  : item.name === 'Food' ? { hours:8, detail:'~8 hours' } : null;
assert.deepEqual(Array.from(tasks(), a=>a.title), ['Alloy', 'Food', 'Unknown rate', 'Export'],
  'Equal supply risks use shortest time remaining first, with unknown time last');
assert.match(app.command.priorityMarkup(tasks()[0]), /&lt;1 hour left/);
assets[2].state = 'low';
assert.equal(tasks()[0].title, 'Food', 'Severity still takes precedence');
delete ctx.maintenanceRunway;

assets = [{ name: 'Superstructure Systems', role: 'export', state: 'critical', quantity: 110 }];
yard = { buildable: 0, nextHull: 1, hull: { label: 'Archon' }, bottleneck: { name: 'Superstructure Systems', gap: 87 } };
let combined = tasks();
assert.equal(combined.length, 1, 'Export and shipbuilding share one restock task');
assert.equal(combined[0].state, 'advisory');
assert.equal(combined[0].quantity, 87);
assert.deepEqual(Array.from(combined[0].nodes), ['shipyard', 'inventory']);
assert.equal(combined[0].effects.length, 2);

assets = []; yard = null;
production = [{ product: 'Chambers', cardState: 'critical', possibleCycles: 0, nextCycleGap: 50, bottleneck: { name: 'Gold' } },
  { product: 'Reactors', cardState: 'critical', possibleCycles: 0, nextCycleGap: 80, bottleneck: { name: 'Gold' } }];
production.forEach(recipe => { recipe.recipe = { product: recipe.product }; });
const before = JSON.stringify(production);
combined = tasks();
assert.equal(combined.length, 1);
assert.equal(combined[0].quantity, 80, 'Independent coverage gaps are not added and do not promise simultaneous jobs');
assert.equal(combined[0].effects.length, 2);
assert.equal(JSON.stringify(production), before, 'Summaries never spend or mutate stock');
production = [{ product: 'Chambers', recipe: { product: 'Chambers' }, cardState: 'low', possibleCycles: 3, nextCycleGap: 50, bottleneck: { name: 'Gold' } }];
assert.match(tasks()[0].meta, /3 batches covered.*batch 4/, 'Restock planning does not mislabel a covered next batch as blocked');
production = [{ cardState: 'waiting', possibleCycles: null, nextCycleGap: null }];
assert.equal(tasks().length, 0, 'Unknown inputs are not fabricated as a zero-stock deficit');
production = [{ recipe: { product: 'Food Rations', planned: true }, cardState: 'critical', possibleCycles: 0,
  nextCycleGap: 1000, bottleneck: { name: 'Water' } }];
assert.equal(tasks().length, 0, 'A planned Hydro Bay does not create an operational restock task');

snapshot = { available: false, label: 'UNAVAILABLE' };
assert.equal(tasks().length, 1);
assert.equal(tasks()[0].action, 'connection');
assert.doesNotMatch(tasks()[0].title, /stable|good|ready/i);
snapshot = { available: true, stale: true, detail: 'Saved 10:00' };
assert.equal(tasks()[0].label, 'Saved data', 'Saved inventory is explicitly identified before acting on it');
const html = app.command.priorityMarkup({ state: 'advisory', node: 'production', title: '<ore>', meta: '', supply: 'Gold', quantity: 80 });
assert.match(html, /&lt;ore>/);
assert.match(html, /data-supply-quantity="80"/);

// Exercise the actual briefing renderer, including its no-alert empty state.
const nodes = new Map();
for (const id of ['overviewNextActions', 'overviewTaskCount', 'overviewOperations', 'overviewMoreTasks']) {
  nodes.set(id, { dataset: {}, innerHTML: '', textContent: '', hidden: false, attributes: {},
    getAttribute(key) { return this.attributes[key] || null; } });
}
ctx.document.getElementById = id => nodes.get(id) || null;
app.lifecycle.on = () => {};
vm.runInContext(fs.readFileSync(__dirname + '/../js/command/overview.js', 'utf8'), ctx);
snapshot = { available: true, stale: false };
assets = [{ name: 'Food', role: 'maintenance', state: 'waiting', quantity: null }]; production = [];
app.pobOverview.render();
assert.match(nodes.get('overviewNextActions').innerHTML, /Some stock levels are unknown/);
assert.doesNotMatch(nodes.get('overviewNextActions').innerHTML, /stock look good/);
assert.match(nodes.get('overviewOperations').innerHTML, /Coverage unknown/);
assets = [{ name: 'Food', role: 'maintenance', state: 'ok', quantity: 500 }];
app.pobOverview.render();
assert.match(nodes.get('overviewNextActions').innerHTML, /Supplies and stock look good/);
app.production = { modules: () => [{ product: 'Gold' }, { product: 'MOX' }] };
production = [{ recipe: { product: 'Gold' }, possibleCycles: 2, cardState: 'low', nextCycleGap: 10, bottleneck: { name: 'Gold Ore' } }];
app.pobOverview.render();
assert.match(nodes.get('overviewOperations').innerHTML, /Coverage unknown/, 'An unavailable configured recipe cannot disappear from the coverage total');
production.push({ recipe: { product: 'MOX' }, possibleCycles: 3, cardState: 'low', nextCycleGap: 10, bottleneck: { name: 'Toxic Waste' } });
app.pobOverview.render();
assert.match(nodes.get('overviewOperations').innerHTML, /2 \/ 2 supplied/);
app.production = { modules: () => [{ product: 'Gold' }, { product: 'MOX' }, { product: 'Food Rations', planned: true }] };
production.push({ recipe: { product: 'Food Rations', planned: true }, possibleCycles: 0, cardState: 'critical', nextCycleGap: 1000, bottleneck: { name: 'Water' } });
app.pobOverview.render();
assert.match(nodes.get('overviewOperations').innerHTML, /2 \/ 2 supplied/, 'The planned Hydro Bay is excluded from active recipe coverage');
snapshot = { available: false, label: 'UNAVAILABLE' };
app.pobOverview.render();
assert.match(nodes.get('overviewOperations').innerHTML, /Ship stock unknown/);
assert.equal(nodes.get('overviewTaskCount').textContent, 'Stock unknown');
console.log('Overview priorities passed: supply urgency, grouped material causes, independent gaps, unknown/cached stock and exact restock actions.');
