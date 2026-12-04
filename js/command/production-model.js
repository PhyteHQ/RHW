/* Independent recipe quantities and reference cycle times from the BMM catalog. */
(function initRhwProductionModel() {
  'use strict';
  const app = window.RHWV4;
  const core = app?.operationsCore;
  if (!core || typeof PRODUCTION_MODULES === 'undefined') return;
  const plans = new Map();
  const moxRecipes = Object.freeze([
    Object.freeze({ recipeId: 'recipe_mox_fuel_basic', label: 'BASIC · WASTE ONLY', shortLabel: 'BASIC' }),
    Object.freeze({ recipeId: 'recipe_mox_fuel_advanced', label: 'ADVANCED · + URANIUM', shortLabel: 'ADVANCED' })
  ]);
  const hydroRecipes = Object.freeze([
    Object.freeze({ recipeId: 'recipe_fow_basic', label: 'WATER ONLY', shortLabel: 'WATER ONLY' }),
    Object.freeze({ recipeId: 'recipe_fow_advanced', label: 'WATER + FERTILIZERS', shortLabel: '+ FERTILIZERS' })
  ]);
  const moxKey = app.config.storageKeys?.moxRecipe;
  const hydroKey = app.config.storageKeys?.hydroRecipe;
  const defaultHydroRecipe = hydroRecipes[1].recipeId;
  let moxRecipe = moxKey ? app.store?.get(moxKey, moxRecipes[0].recipeId) : moxRecipes[0].recipeId;
  if (!moxRecipes.some(entry => entry.recipeId === moxRecipe)) moxRecipe = moxRecipes[0].recipeId;
  let hydroRecipe = hydroKey ? app.store?.get(hydroKey, defaultHydroRecipe) : defaultHydroRecipe;
  if (!hydroRecipes.some(entry => entry.recipeId === hydroRecipe)) hydroRecipe = defaultHydroRecipe;

  function modules() {
    return PRODUCTION_MODULES.map(module => module.product === 'MOX' ? { ...module, recipeId: moxRecipe }
      : module.product === 'Food Rations' ? { ...module, recipeId: hydroRecipe } : module);
  }

  function selectMoxRecipe(recipeId) {
    if (!moxRecipes.some(entry => entry.recipeId === recipeId)) return false;
    if (moxKey && app.store?.set(moxKey, recipeId) === false) return false;
    moxRecipe = recipeId;
    return true;
  }

  function selectHydroRecipe(recipeId) {
    if (!hydroRecipes.some(entry => entry.recipeId === recipeId)) return false;
    if (hydroKey && app.store?.set(hydroKey, recipeId) === false) return false;
    hydroRecipe = recipeId;
    return true;
  }

  function requirements(module) {
    if (!core.state.catalog || !module) return null;
    const recipe = core.recipe(module.recipeId);
    if (!recipe || !core.authorizedFor(recipe, app.config.operations.defaultAffiliation)) return null;
    const cached = plans.get(module.recipeId);
    if (cached?.source === recipe) return cached.batch;
    try {
      const output = core.effectiveOutput(recipe, app.config.operations.defaultAffiliation);
      if (!output?.id) return null;
      const plan = core.buildPlan({ productId: output.id, recipeId: recipe.id, quantity: 1,
        affiliationId: app.config.operations.defaultAffiliation, recursive: false,
        useInventory: false, routingPolicy: 'first' });
      const materials = core.materialRows(plan);
      if (!(plan.actualOutput > 0) || !materials.length || materials.some(row => !(row.required > 0))) return null;
      const batch = Object.freeze({ ...module, output: plan.actualOutput, timingBasis: 'reference',
        // These are interchangeable stocks, not a player-selected recipe mode.
        // Keep catalog order (for example Gold before Wildcat Gold).
        inputOptions: Object.freeze(Object.fromEntries((recipe.inputs || [])
          .filter(group => group.options.length > 1)
          .map(group => [group.options[0].name, Object.freeze(group.options.map(option => option.name))]))),
        ingredients: Object.freeze(materials.map(row => Object.freeze([row.name, row.required]))),
        byproducts: Object.freeze(plan.byproducts.map(row => Object.freeze([row.name, row.qty]))),
        prerequisites: Object.freeze(plan.catalysts.map(row => Object.freeze([row.name, row.qty]))) });
      plans.set(module.recipeId, { source: recipe, batch });
      return batch;
    } catch {
      // Missing/restricted catalog data must never become a zero-input batch
      // or silently select another recipe for the same product.
      return null;
    }
  }

  function recipes() {
    return modules().map(requirements).filter(Boolean);
  }

  function cycleSeconds(recipeId) {
    const recipe = core.recipe(recipeId);
    if (!recipe || !core.authorizedFor(recipe, app.config.operations.defaultAffiliation)
      || !(recipe.cookingRate > 0)) return null;
    let volume = 0;
    for (const group of recipe.inputs || []) {
      const first = group.options[0];
      if (!first || group.options.some(option => option.qty !== first.qty)) return null;
      const unitVolume = globalThis.RHW_PRODUCTION_VOLUMES?.[first.id];
      if (!Number.isFinite(unitVolume) || unitVolume < 0) return null;
      volume += first.qty * unitVolume;
    }
    const seconds = volume / recipe.cookingRate * 60;
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  }

  // Continuous reference production, not a reading of an installed/running
  // module. The calculator's volume/rate formula does not verify server ticks.
  // Crew catalysts reserve workers; they never add people to the live count.
  function hydroEstimate({ population = null,
    waterPrice = DASHBOARD_CONFIG.hydroponics?.plannedWaterPrice ?? 5,
    fertilizerPrice = null, foodPrice = null, recipeId = hydroRecipe } = {}) {
    if (!hydroRecipes.some(entry => entry.recipeId === recipeId)) return null;
    const configured = PRODUCTION_MODULES.find(module => module.product === 'Food Rations');
    const batch = configured && requirements({ ...configured, recipeId });
    if (!batch) return null;
    const ingredient = name => batch.ingredients.find(([item]) => item === name)?.[1] ?? 0;
    const foodPerBatch = batch.output;
    const waterPerBatch = ingredient('Water');
    const fertilizerPerBatch = ingredient('Fertilizers');
    const crewRequired = batch.prerequisites.find(([name]) => name === 'Crew')?.[1] ?? null;
    const price = value => Number.isFinite(value) && value >= 0 ? value : null;
    const prices = { waterPrice: price(waterPrice), fertilizerPrice: price(fertilizerPrice), foodPrice: price(foodPrice) };
    const cost = (amount, unitPrice) => amount === 0 ? 0 : unitPrice === null ? null : amount * unitPrice;
    const waterCostPerBatch = cost(waterPerBatch, prices.waterPrice);
    const fertilizerCostPerBatch = cost(fertilizerPerBatch, prices.fertilizerPrice);
    const knownInputs = batch.ingredients.every(([name]) => name === 'Water' || name === 'Fertilizers');
    const inputCostPerBatch = knownInputs && waterCostPerBatch !== null && fertilizerCostPerBatch !== null
      ? waterCostPerBatch + fertilizerCostPerBatch : null;
    const seconds = cycleSeconds(recipeId);
    const cyclesPerDay = seconds > 0 ? 86400 / seconds : null;
    const daily = amount => cyclesPerDay === null ? null : amount * cyclesPerDay;
    const foodPerDay = daily(foodPerBatch);
    const populationTotal = Number.isSafeInteger(population?.total) && population.total >= 0
      && Number.isSafeInteger(population.total * 2) ? population.total : null;
    const foodDemandPerDay = populationTotal === null ? null : populationTotal * 2;
    const foodToBuyPerDay = foodPerDay === null || foodDemandPerDay === null ? null : Math.max(0, foodDemandPerDay - foodPerDay);
    const coveragePercent = foodDemandPerDay > 0 && foodPerDay !== null ? foodPerDay / foodDemandPerDay * 100 : null;
    const inputCostPerDay = inputCostPerBatch === null ? null : daily(inputCostPerBatch);
    const baselineFoodCostPerDay = foodDemandPerDay === null ? null : cost(foodDemandPerDay, prices.foodPrice);
    const remainingFoodCostPerDay = foodToBuyPerDay === null ? null : cost(foodToBuyPerDay, prices.foodPrice);
    const totalFoodCostPerDay = inputCostPerDay === null || remainingFoodCostPerDay === null
      ? null : inputCostPerDay + remainingFoodCostPerDay;
    // Only food that this population needs offsets purchases; surplus is not
    // counted as income. Consumer Goods are unchanged for the same headcount.
    const savingsPerDay = baselineFoodCostPerDay === null || totalFoodCostPerDay === null
      ? null : baselineFoodCostPerDay - totalFoodCostPerDay;
    return { recipeId, batch, planned: true, timingBasis: 'reference', continuous: true,
      foodPerBatch, waterPerBatch, fertilizerPerBatch, crewRequired, ...prices,
      waterCostPerBatch, fertilizerCostPerBatch, inputCostPerBatch,
      foodUnitCost: inputCostPerBatch === null ? null : inputCostPerBatch / foodPerBatch,
      cycleSeconds: seconds, cyclesPerDay, foodPerDay, waterPerDay: daily(waterPerBatch),
      fertilizerPerDay: daily(fertilizerPerBatch), populationTotal, foodDemandPerDay,
      coveragePercent, foodToBuyPerDay, inputCostPerDay, baselineFoodCostPerDay,
      remainingFoodCostPerDay, totalFoodCostPerDay, savingsPerDay };
  }

  app.production = { requirements, recipes, cycleSeconds, modules, moxRecipes, selectMoxRecipe,
    hydroRecipes, selectHydroRecipe, hydroEstimate };
  window.addEventListener?.('rhw:transfer-imported', event => {
    if (!event.detail?.sections?.includes('preferences')) return;
    if (moxKey) {
      const saved = app.store.get(moxKey, moxRecipes[0].recipeId);
      moxRecipe = moxRecipes.some(entry => entry.recipeId === saved) ? saved : moxRecipes[0].recipeId;
    }
    if (hydroKey) {
      const saved = app.store.get(hydroKey, defaultHydroRecipe);
      hydroRecipe = hydroRecipes.some(entry => entry.recipeId === saved) ? saved : defaultHydroRecipe;
    }
    window.renderAll?.();
    app.requestUiUpdate?.();
  });
  // Semantics are normalized at order 10; the shared Command render follows
  // at order 40. Invalidate derived batches before that render.
  app.lifecycle.on('catalog:loaded', 'production-recipes', 30, () => { plans.clear(); });
})();
