#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), zlib = require('node:zlib'), path = require('node:path');
const root = path.join(__dirname, '..');
const memory = new Map(), listeners = new Map();
const context = vm.createContext({ console, Map, Set, Intl,
  addEventListener: (name, handler) => listeners.set(name, handler),
  RHWV4: { state: {}, config: { operations: { defaultAffiliation: 'br_m_grp' },
    storageKeys: { moxRecipe: 'mox', hydroRecipe: 'hydro' } },
    store: { get: (key, fallback) => memory.get(key) ?? fallback,
      set: (key, value) => { memory.set(key, value); return true; } } } });
context.window = context;
const run = file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
run('js/command/config.js');
vm.runInContext('const PRODUCTION_MODULES = DASHBOARD_CONFIG.productionModules;', context);
run('js/core/lifecycle.js');
context.RHWV4.lifecycle = context.createRhwLifecycle();
run('js/calculator/model.js');
run('js/calculator/catalog.js');
run('js/command/production-model.js');
run('js/command/production-volumes.js');
for (let index = 1; index <= 6; index++) run(`assets/recipes/catalog-v1-part-${String(index).padStart(2, '0')}.js`);
context.__RHW_RECIPE_CATALOG__ = JSON.parse(zlib.gunzipSync(Buffer.from(context.__RHW_RECIPE_CATALOG_GZIP_BASE64__, 'base64')));
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-8, `${message}: ${actual} != ${expected}`);

(async () => {
  const model = context.RHWV4.production;
  assert.equal(model.hydroEstimate(), null, 'No catalog means no invented recipe or output');
  await context.RHWV4.operationsCore.loadCatalog();
  const modules = model.modules();
  assert.deepEqual(Array.from(modules, entry => entry.group), [
    'exports', 'exports', 'exports', 'smelter', 'smelter', 'smelter', 'support', 'support', 'support'
  ]);
  assert.ok(!modules.some(entry => entry.product === 'Prototype Components'), 'Delivered PCs are not an RHW production module');
  assert.equal(modules.find(entry => entry.product === 'Food Rations').planned, true);
  // Exercise the operational inventory path too: it runs before the separate
  // production-priority filter and must not alarm on planned-only inputs.
  let feedstockCatalogAvailable = true;
  const feedContext = vm.createContext({ Intl,
    productionRecipes: () => feedstockCatalogAvailable ? model.recipes() : [],
    commodityKey: item => item.name.toLowerCase(), keyFromName: name => name.toLowerCase(),
    quantity: item => item.quantity });
  vm.runInContext(fs.readFileSync(path.join(root, 'js/command/inventory.js'), 'utf8'), feedContext);
  assert.equal(feedContext.feedstockAnalysis({ name: 'Water', quantity: 0 }).state, 'ok',
    'Reported zero Water does not create an operational restock alert for a planned Hydro Bay');
  assert.equal(feedContext.feedstockAnalysis({ name: 'Fertilizers', quantity: 0 }).required, 0,
    'Advanced Hydro remains outside active feedstock thresholds');
  assert.equal(feedContext.feedstockAnalysis({ name: 'Scrap Metal', quantity: 0 }).state, 'critical',
    'The active Scrap Smelter still needs its actual feedstock');
  feedstockCatalogAvailable = false;
  assert.equal(feedContext.feedstockAnalysis({ name: 'Water', quantity: 0 }).state, 'waiting',
    'An unavailable catalog is unknown, not proof that no input is needed');
  feedstockCatalogAvailable = true;
  const silver = model.recipes().find(entry => entry.product === 'Silver');
  assert.equal(silver.output, 600);
  assert.deepEqual(Array.from(silver.ingredients, row => Array.from(row)), [
    ['Industrial Materials', 85], ['Silver Ore', 425], ['MOX', 170]
  ], 'BMM reduces Silver inputs by 15%, without increasing its output');
  assert.equal(model.selectHydroRecipe('recipe_fow_basic_perk'), false, 'A perk module is never silently selected');
  const population = { crew: 2200, scientists: 300, total: 2500, unitsPerDay: 5000 };
  let estimate = model.hydroEstimate({ population });
  assert.equal(estimate.recipeId, 'recipe_fow_advanced');
  assert.equal(estimate.foodDemandPerDay, 5000, 'The catalyst does not add 200 people to actual population');
  assert.equal(estimate.crewRequired, 200);
  assert.equal(estimate.foodPerBatch, 750);
  assert.equal(estimate.waterPerBatch, 1000);
  assert.equal(estimate.fertilizerPerBatch, 100);
  assert.equal(estimate.waterCostPerBatch, 5000);
  assert.equal(estimate.inputCostPerBatch, null, 'The unknown fertilizer price is not free');
  assert.equal(estimate.savingsPerDay, null, 'Unknown prices cannot promise savings');
  assert.equal(estimate.timingBasis, 'reference');
  close(estimate.cycleSeconds, 220 * 60, 'Advanced reference cycle');
  close(estimate.foodPerDay, 54000 / 11, 'Continuous average, not rounded whole batches each day');
  assert.equal(JSON.stringify(population), JSON.stringify({ crew: 2200, scientists: 300, total: 2500, unitsPerDay: 5000 }));

  assert.equal(model.selectHydroRecipe('recipe_fow_basic'), true);
  assert.equal(feedContext.feedstockAnalysis({ name: 'Fertilizers', quantity: 100 }).state, 'ok',
    'Switching to water-only mode cannot mark unused Fertilizers as critical');
  assert.equal(feedContext.feedstockAnalysis({ name: 'Water', quantity: 0 }).required, 0,
    'Changing Hydro mode does not turn the planned module into an active requirement');
  assert.equal(memory.get('hydro'), 'recipe_fow_basic');
  estimate = model.hydroEstimate({ population, foodPrice: 20 });
  assert.equal(estimate.fertilizerPerBatch, 0);
  assert.equal(estimate.fertilizerCostPerBatch, 0, 'Water-only mode does not require a fertilizer quote');
  assert.equal(estimate.inputCostPerBatch, 5000);
  assert.equal(estimate.foodPerDay, 3600);
  assert.equal(estimate.waterPerDay, 7200);
  assert.equal(estimate.foodToBuyPerDay, 1400);
  assert.equal(estimate.savingsPerDay, 36000, 'Illustrative input prices offset only actual Food purchases');
  assert.equal(model.hydroEstimate({ population: { total: 100 }, foodPrice: 20 }).savingsPerDay, -32000,
    'Excess food is not invented as sale income');
  assert.equal(model.hydroEstimate({ foodPrice: 20 }).foodDemandPerDay, null);
  assert.equal(model.hydroEstimate({ foodPrice: 20 }).savingsPerDay, null);
  assert.equal(model.hydroEstimate({ population: { total: '2500' }, foodPrice: 20 }).foodDemandPerDay, null);
  assert.equal(model.hydroEstimate({ population, waterPrice: null, foodPrice: 20 }).inputCostPerBatch, null);
  assert.equal(model.hydroEstimate({ population, waterPrice: -1, foodPrice: 20 }).savingsPerDay, null);
  assert.equal(model.hydroEstimate({ population, waterPrice: 0, foodPrice: 0 }).savingsPerDay, 0, 'Real zero prices remain valid');
  assert.equal(model.hydroEstimate({ recipeId: 'recipe_fow_basic_perk' }), null);

  const originalVolumes = context.RHW_PRODUCTION_VOLUMES;
  context.RHW_PRODUCTION_VOLUMES = {};
  estimate = model.hydroEstimate({ population, foodPrice: 20 });
  assert.equal(estimate.inputCostPerBatch, 5000, 'Known per-batch data survives unknown timing');
  assert.equal(estimate.foodPerDay, null);
  assert.equal(estimate.savingsPerDay, null);
  context.RHW_PRODUCTION_VOLUMES = originalVolumes;
  memory.set('hydro', 'recipe_fow_advanced');
  listeners.get('rhw:transfer-imported')({ detail: { sections: ['preferences'] } });
  assert.equal(model.hydroEstimate().recipeId, 'recipe_fow_advanced');
  memory.set('hydro', 'recipe_fow_basic_perk');
  listeners.get('rhw:transfer-imported')({ detail: { sections: ['preferences'] } });
  assert.equal(model.hydroEstimate().recipeId, 'recipe_fow_advanced', 'An unsupported saved choice returns to the normal module');
  context.RHWV4.store.set = () => false;
  assert.equal(model.selectHydroRecipe('recipe_fow_basic'), false);
  assert.equal(model.hydroEstimate().recipeId, 'recipe_fow_advanced', 'Failed persistence keeps the current choice');
  console.log('Hydroponics passed: BMM Silver, normal-module recipes, actual population, reference rates, strict prices, surplus and persistence.');
})().catch(error => { console.error(error); process.exitCode = 1; });
