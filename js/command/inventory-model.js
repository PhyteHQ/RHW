/* Inventory roles do not change the live market or spend production stock. */
(function initInventoryModel() {
  'use strict';
  const app = window.RHWV4;
  const definitions = DASHBOARD_CONFIG.reserveCards;
  const populationKey = app.config.storageKeys.populationCounts;
  function definition(name) {
    const key = keyFromName(name);
    const spec = definitions.find(d => d.key === key || d.members.some(n => keyFromName(n) === key));
    if (spec?.key !== 'mox') return spec;
    const module = app.production?.modules().find(entry => entry.product === 'MOX');
    const batch = module && app.production.requirements(module);
    return { ...spec, recipeId: module?.recipeId || spec.recipeId,
      inputs: batch ? batch.ingredients.map(([ingredient]) => ingredient) : [spec.input] };
  }
  function record(name) {
    const item = findCommodity(name);
    return { name, item, stock: hasVerifiedTelemetry() && item && !item.missing
      ? firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']) : null };
  }
  function reserve(name) {
    const spec = definition(name);
    if (!spec) return null;
    const parts = spec.members.map(record);
    // An absent interchangeable variant contributes zero only when another is
    // reported. A malformed reported quantity must remain unknown.
    const known = parts.some(p => p.stock !== null) && parts.every(p => !p.item || p.item.missing || p.stock !== null);
    const stock = known ? parts.reduce((sum, p) => sum + (p.stock ?? 0), 0) : null;
    let required = null;
    const batches = app.operationsCore?.state.catalog ? app.production?.recipes() || [] : [];
    if (batches.length) {
      required = 0;
      for (const batch of batches) {
        for (const [name, quantity] of batch.ingredients) {
          const names = batch.inputOptions[name] || [name];
          if (names.some(n => spec.members.some(member => keyFromName(member) === keyFromName(n)))) {
            required = Math.max(required, quantity);
          }
        }
      }
    }
    const state = stock === null || required === null ? 'waiting' : required === 0 ? 'ok'
      : stock < required ? 'critical' : stock < required * 2 ? 'low' : 'ok';
    const maxima = parts.map(p => firstFiniteApiStockValue(p.item, ['max_stock', 'max']));
    const item = { name: spec.members[0], quantity: stock,
      max_stock: maxima.some(n => n !== null) ? maxima.reduce((s, n) => s + (n ?? 0), 0) : null };
    return { ...spec, parts, stock, required, state, item };
  }
  function input(name, recipeId) {
    const value = record(name);
    const module = (app.production?.modules() || DASHBOARD_CONFIG.productionModules).find(entry => entry.recipeId === recipeId);
    const recipe = module ? app.production?.requirements(module) : null;
    const required = recipe?.ingredients.find(([n]) => keyFromName(n) === keyFromName(name))?.[1] ?? null;
    return { ...value, required, cycles: value.stock !== null && required > 0 ? Math.floor(value.stock / required) : null };
  }
  function moxFeedstock() {
    const module = app.production?.modules().find(entry => entry.product === 'MOX');
    const recipe = module && app.production.requirements(module);
    const entry = input('Toxic Waste', module?.recipeId);
    const state = entry.stock === null || entry.required === null ? 'waiting'
      : entry.cycles < 1 ? 'critical' : entry.cycles < 2 ? 'low' : 'ok';
    return { ...entry, state, recipeId: module?.recipeId || 'recipe_mox_fuel_basic',
      outputPerBatch: recipe?.output ?? null,
      potentialOutput: entry.cycles === null || !recipe ? null : entry.cycles * recipe.output,
      variant: module?.recipeId === 'recipe_mox_fuel_advanced' ? 'ADVANCED' : 'BASIC' };
  }
  function ships() {
    return CAPITAL_SHIPYARD.hulls.map(hull => {
      const item = hasVerifiedTelemetry() ? findShipyardItem(hull) : null;
      const value = firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']);
      return { hull, stock: Number.isSafeInteger(value) ? value : null };
    });
  }
  function populationCounts(crew, scientists) {
    if (!Number.isSafeInteger(crew) || crew < 0 || !Number.isSafeInteger(scientists) || scientists < 0) return null;
    const total = crew + scientists;
    const unitsPerDay = 2 * total;
    return Number.isSafeInteger(unitsPerDay) ? { crew, scientists, total, unitsPerDay } : null;
  }

  function reportedHeadcount(nickname, name) {
    const counts = new Set();
    for (const item of items) {
      const key = normalize(item?.nickname);
      if (!item || item.synthetic || (key ? key !== nickname : commodityKey(item) !== name)) continue;
      const count = firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']);
      if (Number.isSafeInteger(count)) counts.add(count);
    }
    return counts.size === 1 ? counts.values().next().value : null;
  }

  function savedPopulation() {
    const saved = app.store.get(populationKey);
    return populationCounts(saved?.crew, saved?.scientists);
  }

  function population(snapshot) {
    if (snapshot.available) {
      const reported = populationCounts(
        reportedHeadcount('commodity_crew', 'crew'),
        reportedHeadcount('commodity_scientists', 'scientists')
      );
      if (reported) return { ...reported, source: snapshot.stale ? 'Darkstat cache' : 'Darkstat' };
    }
    const saved = savedPopulation();
    return saved ? { ...saved, source: 'Saved on this device' } : null;
  }

  // Finite, isolated production forecast. Only reported input stock, full
  // batches and confirmed/saved headcounts are used. No future deliveries,
  // upstream production or unreported in-progress batches are credited.
  function supplyForecast(name, headcount, snapshot = telemetrySnapshot()) {
    const key = keyFromName(name);
    if (!['basic alloy', 'food rations'].includes(key)) return null;
    const demand = key === 'basic alloy' ? DASHBOARD_CONFIG.maintenanceDailyReference[key]
      : headcount?.unitsPerDay ?? null;
    const stock = snapshot.available ? record(name).stock : null;
    const module = app.production?.modules().find(entry => keyFromName(entry.product) === key);
    const recipe = module && app.production.requirements(module);
    const cycleSeconds = recipe ? app.production.cycleSeconds(recipe.recipeId) : null;
    const stockDays = demand > 0 && stock !== null ? stock / demand : null;
    const ingredients = recipe?.ingredients.map(([ingredient, required]) => {
      const alternatives = recipe.inputOptions?.[ingredient] || [ingredient];
      const parts = alternatives.map(record);
      // Match the existing production model: missing alternatives do not
      // invalidate a reported usable alternative; malformed reported stock does.
      const known = snapshot.available && parts.some(part => part.stock !== null)
        && parts.every(part => !part.item || part.item.missing || part.stock !== null);
      const available = known ? parts.reduce((sum, part) => sum + (part.stock ?? 0), 0) : null;
      return { name: ingredient, alternatives, required, stock: available,
        batches: available === null || !(required > 0) ? null : Math.floor(available / required) };
    }) || [];
    const materialBatches = ingredients.some(part => part.batches === 0) ? 0
      : ingredients.length && ingredients.every(part => part.batches !== null)
        ? Math.min(...ingredients.map(part => part.batches)) : null;
    const staffing = recipe?.prerequisites.map(([prerequisite, required]) => {
      const staffKey = keyFromName(prerequisite);
      const available = staffKey === 'crew'
        ? (snapshot.available ? reportedHeadcount('commodity_crew', 'crew') : null) ?? headcount?.crew ?? null
        : staffKey === 'scientists'
          ? (snapshot.available ? reportedHeadcount('commodity_scientists', 'scientists') : null) ?? headcount?.scientists ?? null
          : snapshot.available ? record(prerequisite).stock : null;
      return { name: prerequisite, required, stock: available };
    }) || [];
    const staffState = !recipe ? 'unknown' : staffing.some(part => part.stock !== null && part.stock < part.required) ? 'short'
      : staffing.some(part => part.stock === null) ? 'unknown' : 'ready';
    const batches = materialBatches === 0 || staffState === 'short' ? 0
      : staffState === 'ready' ? materialBatches : null;
    const materialOutput = materialBatches === null || !recipe ? null : materialBatches * recipe.output;
    const possibleOutput = batches === null || !recipe ? null : batches * recipe.output;
    const nominalPerDay = recipe && cycleSeconds > 0 ? recipe.output * 86400 / cycleSeconds : null;
    // A reference daily rate, limited by total remaining full batches. This
    // deliberately describes an average, not the exact first day's completions.
    const dailyOutput = possibleOutput === 0 ? 0
      : possibleOutput !== null && nominalPerDay !== null ? Math.min(possibleOutput, nominalPerDay) : null;
    const coveragePercent = demand > 0 && dailyOutput !== null ? dailyOutput / demand * 100 : null;
    let reachableBatches = null, projectedDays = null, firstGap = false;
    if (stockDays !== null && batches === 0) {
      reachableBatches = 0; projectedDays = stockDays;
    } else if (stockDays !== null && batches !== null && cycleSeconds > 0) {
      // Before completion k the stock must cover k cycles of consumption
      // with only k-1 earlier outputs. Stop at the first supply interruption.
      const consumedPerCycle = demand * cycleSeconds / 86400;
      const epsilon = 1e-8;
      if (stock + epsilon < consumedPerCycle) reachableBatches = 0;
      else if (consumedPerCycle <= recipe.output) reachableBatches = batches;
      else reachableBatches = Math.min(batches, Math.max(0,
        Math.floor((stock - recipe.output + epsilon) / (consumedPerCycle - recipe.output))));
      firstGap = reachableBatches < batches;
      projectedDays = (stock + reachableBatches * recipe.output) / demand;
    }
    const reason = !recipe ? 'Recipe unknown'
      : batches === 0 ? staffState === 'short' ? 'Staff below recipe requirement' : 'No full input batch'
      : materialBatches === null ? 'Input stock unknown' : staffState === 'unknown' ? 'Staffing unknown'
      : !(cycleSeconds > 0) ? 'Reference time unknown' : !(demand > 0) ? 'Daily demand unknown or zero'
      : stock === null ? 'Output stock unknown' : 'With current inputs if running';
    return { product: name, recipeId: module?.recipeId, demand, stock, stockDays, ingredients, staffing, staffState,
      materialBatches, materialOutput, batches, possibleOutput, cycleSeconds, nominalPerDay, dailyOutput,
      coveragePercent, reachableBatches, projectedDays, firstGap, reason,
      source: key === 'basic alloy' ? 'Configured Basic Alloy upkeep reference' : headcount?.source ?? 'Population unknown',
      stale: !!snapshot.stale, planned: !!module?.planned };
  }

  function savePopulation(crew, scientists) {
    if (!populationCounts(crew, scientists)) return 'invalid';
    return app.store.set(populationKey, { crew, scientists }) ? 'saved' : 'unavailable';
  }

  app.inventoryModel = { definition, record, reserve, input, moxFeedstock, ships, population, savedPopulation, savePopulation, supplyForecast };
})();
