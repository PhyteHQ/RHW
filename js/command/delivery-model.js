/* One inbound hold, then only the extra batches it unlocked. No stock mutations. */
(function initDeliveryModel() {
  'use strict';
  const app = window.RHWV4;
  const known = value => Number.isFinite(value) && value >= 0;
  const positive = value => Number.isSafeInteger(value) && value > 0;
  const members = (entry, row) => entry.recipe.inputOptions?.[row.name] || [row.name];
  const pool = (entry, row) => [...members(entry, row)].sort().join('|');

  function load({ capacity, volume, space, stock, max, cash, price, gap }) {
    if (!positive(capacity) || !(volume > 0) || !Number.isFinite(volume)) return null;
    const full = Math.floor(capacity / volume);
    const limits = [];
    if (known(space)) limits.push(['free storage', Math.floor(space / volume)]);
    if (known(max) && known(stock)) limits.push(['stock limit', Math.max(0, Math.floor(max - stock))]);
    if (known(cash) && known(price) && price > 0) limits.push(['station credits', Math.floor(cash / price)]);
    const request = known(gap) ? Math.min(full, Math.ceil(gap)) : full;
    const qty = Math.min(request, ...limits.map(([, limit]) => limit));
    return { full, qty, used: qty * volume, cost: known(price) && price > 0 ? qty * price : null,
      limit: qty < request ? limits.find(([, limit]) => qty === limit)[0] : null };
  }

  function projection(entry, name, qty, others = []) {
    if (!known(entry?.possibleCycles) || !positive(entry.recipe.output) || !Number.isSafeInteger(qty) || qty < 0) return null;
    const rows = entry.ingredientData;
    const target = rows.find(row => members(entry, row).includes(name));
    if (!target || rows.some(row => !known(row.stock) || !positive(row.required))) return null;
    const after = row => row.stock + (row === target ? qty : 0);
    const cycles = Math.min(...rows.map(row => Math.floor(after(row) / row.required)));
    // Material coverage and output that fits at RHW are different. Existing
    // batches already have first claim on the remaining finished-goods space.
    const room = known(entry.productStock) && known(entry.productMax)
      ? Math.max(0, Math.floor((entry.productMax - entry.productStock) / entry.recipe.output)) : Infinity;
    const extra = Math.min(cycles, room) - Math.min(entry.possibleCycles, room);
    const limited = cycles > room;
    const output = extra * entry.recipe.output;
    const shortages = rows.map(row => ({ name: row.displayName || row.name,
      qty: (cycles + 1) * row.required - after(row) })).filter(row => row.qty > 0);
    // Compare only identical pools. A partial overlap would require a routing choice.
    const impact = [];
    if (extra > 0) for (const other of others) {
      if (other.recipe.recipeId === entry.recipe.recipeId || !known(other.possibleCycles) || other.recipe.planned) continue;
      const available = other.ingredientData.map(row => {
        const shared = rows.find(input => pool(entry, input) === pool(other, row));
        const stock = shared ? after(shared) - shared.required * extra : row.stock;
        return Math.floor(stock / row.required);
      });
      const remaining = Math.min(...available);
      if (remaining < other.possibleCycles) impact.push({ name: other.recipe.product, before: other.possibleCycles, remaining });
    }
    return { cycles, extra, output, limited, shortages, impact, inputStock: after(target),
      productStock: known(entry.productStock) ? entry.productStock + output : null };
  }

  // Hull components currently have equal standard volume. Never assume that
  // a future mixed-volume component or unreported shortage will fit.
  function packing(rows, capacity, volumes) {
    if (!rows.length || !positive(capacity)) return null;
    const volume = volumes?.[rows[0].id];
    if (!positive(volume) || volume > capacity || rows.some(row => volumes[row.id] !== volume || !positive(row.gap))) return null;
    const units = rows.reduce((total, row) => total + row.gap, 0);
    const perTrip = Math.floor(capacity / volume);
    if (Math.ceil(units / perTrip) > 100) return null;
    const trips = [];
    let left = 0;
    for (const row of rows) {
      let missing = row.gap;
      while (missing > 0) {
        if (!left) { trips.push([]); left = perTrip; }
        const qty = Math.min(missing, left);
        trips[trips.length - 1].push({ name: row.name, qty });
        missing -= qty;
        left -= qty;
      }
    }
    return { count: trips.length, volume: units * volume, trips };
  }

  app.deliveryModel = { load, members, projection, packing };
})();
