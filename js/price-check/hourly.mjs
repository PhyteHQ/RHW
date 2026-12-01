import { matchingBaseNode } from '../supply/core/navigation.mjs';
import { number, volumeFor } from '../supply/core/trade.mjs';
import { DOCK_SECONDS, ShipNavigator } from '../supply/navigation.mjs';

export function fixedRouteHome(base) {
  if (!base?.nickname || !base.system_nickname) return null;
  const position = base.base_pos ?? base.pos;
  const pos = (Array.isArray(position) ? position : [position?.X, position?.Y, position?.Z]).map(number);
  if (pos.length !== 3 || pos.some(value => value === null)) return null;
  return { id: base.nickname, system: base.system_nickname, pos };
}

export function estimateRoundTrips({ home, routes, goods, ships, navigation }) {
  const nodes = new Map(navigation.nodes.map(node => [node.id, node]));
  const byGood = new Map(goods.map(good => [good.id, good]));
  const trips = {};
  const stops = [];
  for (const route of routes) {
    const mapped = nodes.get(navigation.baseNodes?.[route.sourceId]);
    const source = { id: route.sourceId, system: route.system || mapped?.system };
    const dock = matchingBaseNode(source, mapped)?.allows;
    const good = byGood.get(route.goodId);
    const output = trips[route.key] = { candidates: [], reason: 'No compatible round trip' };
    if (!dock?.length) output.reason = 'Supplier dock not confirmed on route map';
    else if (!good) output.reason = 'Cargo volume unavailable';
    else stops.push({ source, dock, good, output });
  }
  if (!stops.length) return trips;

  const locations = [home, ...new Map(stops.map(stop => [stop.source.id, stop.source])).values()];
  for (const ship of ships) {
    const outbound = new ShipNavigator(navigation, locations, ship);
    const inbound = new ShipNavigator(navigation, locations, ship, { reverse: true });
    const roundTrips = new Map();
    for (const { source, dock, good, output } of stops) {
      if (!dock.includes(ship.dock)) continue;
      const volume = volumeFor(good, ship);
      const units = volume === null ? 0 : Math.floor(ship.cargo / volume);
      if (!Number.isSafeInteger(units) || units < 1) continue;
      if (!roundTrips.has(source.id)) {
        const there = outbound.route(home.id, source.id);
        const back = inbound.route(home.id, source.id);
        roundTrips.set(source.id, there && back ? there.seconds + back.seconds + 3 * DOCK_SECONDS : null);
      }
      const seconds = roundTrips.get(source.id);
      if (seconds === null) continue;
      output.candidates.push({ hauler: ship.fleetId, ship: ship.name, units, seconds });
    }
  }
  return trips;
}

export function quoteHourly(candidates, { hauler, quantity, sourcePrice, payout, target, purchaseLimit = null }) {
  if (sourcePrice === null) return null;
  let plan = null, delivery = null;
  for (const candidate of candidates) {
    if (hauler !== 'auto' && candidate.hauler !== hauler) continue;
    const units = quantity === null ? candidate.units : Math.min(candidate.units, quantity);
    const unitsPerHour = units * 3600 / candidate.seconds;
    if (!plan || unitsPerHour > plan.unitsPerHour) plan = { ...candidate, units, unitsPerHour };
    if (!(purchaseLimit > 0)) continue;
    const accepted = Math.min(units, purchaseLimit);
    const acceptedPerHour = accepted * 3600 / candidate.seconds;
    if (!delivery || acceptedPerHour > delivery.unitsPerHour) {
      delivery = { ...candidate, units: accepted, unitsPerHour: acceptedPerHour };
    }
  }
  if (!plan) return null;
  const targetUnitCost = sourcePrice + target * plan.seconds / (3600 * plan.units);
  const targetPrice = Math.ceil(targetUnitCost);
  if (!Number.isSafeInteger(targetPrice)) return null;
  const currentRate = delivery && payout !== null ? (payout - sourcePrice) * delivery.unitsPerHour : null;
  return { ...plan, targetUnitCost, targetPrice, delivery, currentRate };
}
