/* A local what-if for one hull. The original yard analysis and station inventory
   always describe the unmodified snapshot, including the next uncovered ship. */
(function initShipyardProject() {
  'use strict';
  const app = window.RHWV4, yard = app.shipyard, core = app.operationsCore;
  if (!yard || !core) return;
  const key = app.config.storageKeys.shipyardProject;
  const hullFor = id => CAPITAL_SHIPYARD.hulls.find(h => h.key === id) || null;
  const validHold = n => n === 5000 || n === 10000;
  const saved = app.store.get(key, {});
  const state = { pinned: hullFor(saved?.pinned)?.key || null, hold: validHold(saved?.hold) ? saved.hold : 5000, runs: {} };
  const resets = new Set();
  for (const hull of CAPITAL_SHIPYARD.hulls) {
    const run = saved?.runs?.[hull.key];
    if (typeof run?.basis === 'string' && run.basis.length < 4096 && Array.isArray(run.holds)
      && run.holds.length > 0 && run.holds.length <= 100 && run.holds.every(validHold)) {
      state.runs[hull.key] = { basis: run.basis, holds: [...run.holds] };
    }
  }
  if (state.pinned) app.state.shipyardHull = state.pinned;
  // Manual quotes are deliberately session-only, like Calculator prices.
  const units = Object.create(null), sales = Object.create(null);
  const persist = () => app.store.set(key, state);
  const amount = (qty, price) => qty === 0 ? 0 : qty == null || price == null ? null : qty * price;
  const sum = values => values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) : null;

  function pack(rows, capacity) {
    // At each flight start with the largest volume still missing. Smaller
    // components can share the hold, but never round up a partial unit.
    const queue = rows.filter(r => r.need > 0 && r.volume > 0 && r.volume <= capacity)
      .sort((a, b) => b.need * b.volume - a.need * a.volume);
    const cargo = [];
    let left = capacity;
    for (const row of queue) {
      const qty = Math.min(row.need, Math.floor(left / row.volume));
      if (!qty) continue;
      cargo.push({ id: row.id, name: row.name, qty, used: qty * row.volume });
      left -= qty * row.volume;
    }
    return cargo.length ? { cargo, used: capacity - left } : null;
  }

  function apply(rows, load) {
    for (const line of load.cargo) {
      const row = rows.find(r => r.id === line.id);
      row.need -= line.qty;
      row.added += line.qty;
    }
  }

  function project(analysis = yard.analyze()) {
    const { hull, snapshot, materials } = analysis;
    if (!analysis.recipeReady) return null;
    const rows = materials.map(r => {
      const quote = core.rhwQuote(r);
      const manual = core.unitPrice(units, r.id);
      const volume = window.RHW_PRODUCTION_VOLUMES?.[r.id];
      return { id: r.id, name: r.name, required: r.required, stock: r.stock,
        volume: Number.isFinite(volume) && volume > 0 ? volume : null,
        need: r.stock === null ? null : Math.max(0, r.required - r.stock), added: 0,
        quote, manual, unit: manual ?? quote?.price ?? null };
    });
    const basis = JSON.stringify(rows.map(r => [r.id, r.required, r.stock, r.volume]));
    // Record capacity choices, never trust quantities restored from local storage.
    // A changed component count or recipe invalidates the simulated deliveries.
    const run = state.runs[hull.key];
    let done = 0;
    if (run && run.basis !== basis && snapshot.available) {
      delete state.runs[hull.key];
      resets.add(hull.key);
      persist();
    } else if (run?.basis === basis) {
      for (const hold of run.holds) {
        const load = pack(rows, hold);
        if (!load) break;
        apply(rows, load);
        done++;
      }
    }
    const pending = rows.map(r => ({ ...r }));
    const loads = [];
    for (let i = 0; i < 100; i++) {
      const load = pack(pending, state.hold);
      if (!load) break;
      apply(pending, load);
      loads.push(load);
    }
    const incomplete = pending.some(r => r.need !== 0);
    const unknown = rows.filter(r => r.need === null || (r.need > 0 && !(r.volume > 0 && r.volume <= state.hold)));
    const covered = rows.filter(r => r.need === 0).length;
    const prices = Object.fromEntries(rows.map(r => [r.id, r.unit]));
    const pricing = core.priceQuote(rows, { materialPrices: prices }, {
      recipeFeeTotal: yard.requirements(hull).recipeFeeTotal, actualOutput: 1
    });
    const held = sum(rows.map(r => amount(r.need === null ? null : r.required - r.need, r.unit)));
    const purchase = sum(rows.map(r => amount(r.need, r.unit)));
    const record = yard.stockRecord(hull, snapshot);
    const liveSale = record.item ? priceBuy(record.item) : null;
    const manualSale = core.unitPrice(sales, hull.key);
    const baseSale = liveSale ?? hull.sellPrice ?? null;
    const sale = manualSale ?? baseSale;
    const margin = sale === null || pricing.totalCost === null ? null : sale - pricing.totalCost;
    return { hull, rows, loads, done, basis, hold: state.hold, incomplete, covered, unknown,
      reset: resets.has(hull.key), pricing, held, purchase, sale, baseSale, manualSale, liveSale,
      margin, percent: margin !== null && sale > 0 ? margin / sale * 100 : null };
  }

  function simulate(previous) {
    const p = project();
    if (!p?.loads.length || p.hull.key !== previous?.hull.key || p.basis !== previous.basis ||
        p.done !== previous.done || p.hold !== previous.hold || p.done >= 100) return false;
    const run = state.runs[p.hull.key] ??= { basis: p.basis, holds: [] };
    run.holds.push(state.hold);
    resets.delete(p.hull.key);
    persist();
    return true;
  }
  function undo(all = false) {
    const id = yard.selectedHull().key, run = state.runs[id];
    if (run && !all) run.holds.pop();
    if (all || !run?.holds.length) delete state.runs[id];
    resets.delete(id);
    persist();
  }
  function setPrices(hull, unitPrices, sale) {
    const needs = yard.requirements(hull);
    if (!needs) return;
    for (const r of needs.materials) units[r.id] = core.unitPrice(unitPrices, r.id);
    sales[hull.key] = core.unitPrice({ sale }, 'sale');
  }
  app.shipyardProject = {
    project, simulate, undo, setPrices,
    get tracked() { return hullFor(state.pinned); },
    pin(id) { state.pinned = hullFor(id)?.key || null; return persist(); },
    setHold(value) { if (validHold(value)) { state.hold = value; persist(); } }
  };
})();
