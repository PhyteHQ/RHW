/* Production delivery preview, independent of the route optimizer's ship choice. */
(function initDelivery() {
  'use strict';
  const app = window.RHWV4;
  if (!app?.deliveryModel || app.delivery) return;
  const model = app.deliveryModel;
  const esc = text => app.util.escape(text);
  const numberOf = value => Number.isFinite(value) ? app.util.number(value) : 'Unknown';
  const choices = () => window.telemetrySnapshot().available
    ? app.command.productionAnalysis().filter(entry => !entry.recipe.planned) : [];
  const matches = (entry, name) => entry.ingredientData.find(row =>
    model.members(entry, row).some(item => keyFromName(item) === keyFromName(name)));
  const metric = (label, value, note) => `<div><small>${esc(label)}</small><strong>${esc(value)}</strong><span>${esc(note)}</span></div>`;
  let panel, product, material, size, mode, result, button;
  let request = null;

  function options(select, values, desired) {
    const markup = values.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('');
    if (markup !== select.dataset.options) {
      select.innerHTML = markup;
      select.dataset.options = markup;
    }
    if (values.includes(desired)) select.value = desired;
    select.disabled = !values.length;
  }

  function stationLoad(entry, name, capacity, gap = null) {
    const item = findCommodity(name);
    const info = app.operationsCore.recipe(entry.recipe.recipeId);
    const option = info?.inputs.flatMap(group => group.options).find(row => row.name === name);
    const volume = firstFiniteApiStockValue(item, ['original_volume']) || window.RHW_PRODUCTION_VOLUMES[option?.id];
    const raw = firstFiniteApiStockValue(item, ['quantity', 'amount', 'stock']);
    const constraints = apiStockBoundary(item);
    const price = item?.base_buys === false ? null : firstFiniteApiStockValue(item, ['price_to_sell_to_base', 'sell_price', 'price_sell']);
    const load = model.load({ capacity, volume, stock: raw, price, max: constraints.max, gap,
      space: firstFiniteApiStockValue(rhwBase, ['cargospace', 'cargo_space', 'cargo_space_left', 'storage_free']),
      cash: firstFiniteApiStockValue(rhwBase, ['money', 'credits', 'base_money']) });
    return { load, volume, raw, constraints, price };
  }

  function taskImpact(entry) {
    const name = entry.bottleneck.name;
    const { load } = stationLoad(entry, name, 5000);
    if (!load) return null;
    const plan = model.projection(entry, name, load.qty);
    if (!plan) return null;
    const note = load.qty === 0 ? `Limited by ${load.limit || 'hold capacity'}`
      : plan.output > 0 ? `Up to +${numberOf(plan.output)} ${entry.recipe.product}` : plan.limited ? 'Output stock limit' : 'Another input still missing';
    return { qty: load.qty, note };
  }

  function preview(entries, entry, name) {
    const input = matches(entry, name);
    const gap = input.nextCycleGap;
    const capacity = Number(size.value);
    const exact = mode.value === 'gap';
    const { load, volume, raw, constraints, price } = stationLoad(entry, name, capacity, exact ? gap : null);
    if (!load) return 'Unit volume unavailable. Check this material in Trade Desk.';
    const plan = model.projection(entry, name, load.qty, entries);
    if (!plan) return 'Missing ingredient stock. Batch and export estimates are unavailable.';
    const goal = entry.recipe.product;
    if (load.qty > 0) request = { name, quantity: load.qty, hold: capacity, purpose: goal };
    const seconds = app.production.cycleSeconds(entry.recipe.recipeId);
    const minutes = seconds && Math.ceil(plan.extra * seconds / 60);
    const hours = minutes >= 60 ? `${Math.floor(minutes / 60)}h ` : '';
    const run = minutes ? `${hours}${minutes % 60}m at reference speed` : plan.extra ? 'Timing unavailable' : 'No extra batches';
    const reserve = apiStockBoundary(entry.productItem).min;
    const exportable = reserve !== null && plan.productStock !== null && DASHBOARD_CONFIG.roles.export.some(key => keyFromName(key) === keyFromName(goal));
    const above = stock => numberOf(Math.max(0, stock - reserve));
    const projected = `${numberOf(entry.productStock)} → ${numberOf(plan.productStock)}`;
    const available = exportable ? `Above reserve ${above(entry.productStock)} → ${above(plan.productStock)}` : 'After extra batches only';
    const shortages = plan.shortages.map(row => `+${numberOf(row.qty)} ${row.name}`).join(' · ');
    const limits = load.limit ? `Limited by ${load.limit}` : exact && gap > load.qty ? 'More than one load needed' : `${numberOf(volume)} cargo / unit`;
    const tradeoff = plan.impact.map(row => `${row.name} ${numberOf(row.before)} → ${numberOf(row.remaining)} batches`).join(' · ');
    const caveats = [
      window.telemetrySnapshot().stale && 'Using saved stock.',
      !(price > 0) && 'RHW purchase price unavailable.',
      (constraints.max === null || raw === null) && 'Intake limit unknown.',
      plan.limited && `Finished stock limit ${numberOf(entry.productMax)}. Output counts only extra batches that fit.`,
      (entry.productMax === null || entry.productStock === null) && 'Finished stock limit unverified.',
      'Assumes sufficient crew. Trade Desk checks sellers, ship volumes and actual delivery.'
    ].filter(Boolean);
    return `<div class="delivery-impact">
      ${metric('Deliver to RHW', numberOf(load.qty), `${numberOf(load.used)} / ${numberOf(capacity)} cargo · ${limits}`)}
      ${metric(input.displayName, `${numberOf(input.stock)} → ${numberOf(plan.inputStock)}`, load.cost === null ? 'Before production' : `RHW pays ${formatCurrency(load.cost)}`)}
      ${metric(`${numberOf(entry.possibleCycles)} → ${numberOf(plan.cycles)} batches supplied`, `+${numberOf(plan.output)} ${goal}`, run)}
      ${metric('Projected stock', projected, available)}
    </div><p><strong>Next shortage · Batch ${numberOf(plan.cycles + 1)}</strong> ${esc(shortages)}</p>
    ${tradeoff ? `<p><strong>Shared inputs after production</strong> ${esc(tradeoff)}</p>` : ''}
    <small>${esc(caveats.join(' '))}</small>`;
  }

  function render(goal, input) {
    if (!panel?.open) return;
    const entries = choices();
    const previous = goal || product.value;
    options(product, entries.map(row => row.recipe.product), previous);
    const entry = entries.find(row => row.recipe.product === product.value);
    const names = entry ? entry.ingredientData.flatMap(row => model.members(entry, row)) : [];
    const selected = input || (goal || previous !== product.value ? '' : material.value);
    options(material, names, names.includes(selected) ? selected : entry?.bottleneck?.name);
    request = null;
    const row = entry && matches(entry, material.value);
    mode.options[1].textContent = row?.nextCycleGap > 0 ? `Next batch · +${numberOf(row.nextCycleGap)}` : 'No gap for this input';
    mode.options[1].disabled = !(row?.nextCycleGap > 0);
    if (mode.options[1].disabled) mode.value = 'full';
    const markup = row ? preview(entries, entry, material.value) : 'Waiting for inventory and recipe data.';
    if (result.innerHTML !== markup) result.innerHTML = markup;
    button.disabled = !request;
    button.textContent = request ? `Find routes · up to ${numberOf(request.quantity)} ${request.name}` : 'No delivery planned';
  }

  function install() {
    const launcher = document.querySelector('.rhw-supply-launcher');
    if (!launcher || panel) return;
    launcher.insertAdjacentHTML('afterend', `<details id="deliveryPlanner">
      <summary>Plan a delivery <span>One load → production &amp; stock</span></summary>
      <div class="delivery-controls">
        <label>Product<select id="deliveryGoal"></select></label>
        <label>Material<select id="deliveryMaterial"></select></label>
        <label>Cargo hold<select id="deliverySize"><option value="3600">3.600</option><option value="5000" selected>5.000</option><option value="10000">10.000</option><option value="30000">30.000</option></select></label>
        <label>Quantity<select id="deliveryMode"><option value="full">Fill hold</option><option value="gap">Next batch</option></select></label>
      </div>
      <div id="deliveryResult" role="status"></div>
      <button type="button" class="rhw-supply-button" id="deliveryRoute">Find routes</button>
    </details>`);
    panel = document.getElementById('deliveryPlanner');
    [product, material, size, mode] = panel.querySelectorAll('select');
    result = document.getElementById('deliveryResult');
    button = document.getElementById('deliveryRoute');
    panel.addEventListener('change', event => {
      if (event.target === product || event.target === material) mode.value = 'full';
      render(event.target === product ? product.value : null);
    });
    panel.addEventListener('toggle', () => {
      if (panel.open) app.supplyRoutes?.showPurchase(null);
      render();
    });
    button.addEventListener('click', () => {
      if (request) app.supplyRoutes.open(request.name, button, 'supply', request);
    });
    document.addEventListener('click', event => {
      const trigger = event.target.closest('[data-load-plan]');
      if (!trigger) return;
      app.inventoryToolbar?.closeAlerts();
      app.supplyRoutes?.showPurchase(null);
      app.navigate('command', 'logistics');
      panel.open = true;
      size.value = '5000';
      mode.value = 'full';
      render(trigger.dataset.loadGoal, trigger.dataset.loadPlan);
      requestAnimationFrame(() => {
        panel.querySelector('summary').focus({ preventScroll: true });
        panel.scrollIntoView({ block: 'start' });
      });
    });
    app.onUiUpdate(() => render());
  }

  // The route search may be newer than the dashboard. Use its RHW snapshot
  // for every ingredient and both gold alternatives without changing inventory.
  function routeNote(name, qty, station, purpose = '') {
    if (!Array.isArray(station?.shop_items) || station.is_fallback_info) return '';
    const lookup = new Map(station.shop_items.filter(Boolean).map(item => [commodityKey(item), item]));
    const entries = productionRecipes().filter(recipe => !recipe.planned)
      .map(recipe => analyzeRecipe(recipe, true, item => lookup.get(keyFromName(item))))
      .filter(entry => matches(entry, name));
    const entry = entries.find(row => purpose.startsWith(row.recipe.product))
      || entries.find(row => row.recipe.product === product?.value) || entries[0];
    if (!entry) return '';
    const actual = model.members(entry, matches(entry, name)).find(item => keyFromName(item) === keyFromName(name));
    const plan = model.projection(entry, actual, qty);
    if (!plan) return '<p class="supply-target-price delivery-route-impact">Production estimate unavailable · incomplete stock data</p>';
    const limit = plan.limited ? ` · Stock limit ${numberOf(entry.productMax)}`
      : entry.productMax === null || entry.productStock === null ? ' · Finished stock limit unverified' : '';
    return `<p class="supply-target-price delivery-route-impact">${esc(entry.recipe.product)} · +${numberOf(plan.output)} potential output · ${numberOf(entry.possibleCycles)} → ${numberOf(plan.cycles)} batches covered${limit}</p>`;
  }
  app.lifecycle.on('command:ready', 'delivery', 95, install);
  app.lifecycle.on('catalog:loaded', 'delivery', 95, () => render());
  app.lifecycle.on('command:activated', 'delivery', 95, () => render());
  app.delivery = { routeNote, taskImpact };
})();
