import { normalizeDarkstat, validateDataset } from './core/trade.mjs';
import { FALLBACK_SHIPS, normalizeShipRegistry, shipFlightRules, isSelectableShip } from './ship-profiles.mjs';
import { haulerCategories, haulerCategory, matchesHauler } from './hauler-categories.mjs';
import { dockingAccess, BMM_ID } from './access.mjs';
import { normalize, findRhw } from './planner.mjs';
import { commodityGroups } from './commodity-groups.mjs';
import { identityRegistry, parseIdentityRules, identityShipCheck, PREFERRED_TRADER_IDS } from './identity-profiles.mjs';
import { MAP_MAX_AGE_MS } from './map-cache.mjs';
import { database, read, loadNavigation, mapCache, mapUpdates } from './routing-data.mjs';
import { comparisonFleet, COMPARISON_FLEET } from './comparison-fleet.mjs';
import { normalizeNpcMarket } from './npc-market.mjs';

const FIVE_MINUTES = 300000, NPC_MAX_AGE = 3600000, SIX_HOURS = 21600000, DAY = 86400000;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const count = value => Math.round(value).toLocaleString('de-DE');
const money = value => `${value < 0 ? '-' : ''}$${count(Math.abs(value))}`;
const duration = seconds => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
const date = value => new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const mapDate = value => new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
let dialog, context, worker, abort, request = 0, prepared = null, result = null, busy = false;
mapUpdates.addEventListener('change', () => { if (dialog?.open) mapStatus(); });
const selectedByMode = { supply: '', export: '' };
let plannedHold = null;
// A load passed to Trade Desk applies only to its own route. Keep the user's
// previous fleet selection unless they explicitly choose a new one.
function restoreFleet() {
  if (!plannedHold) return;
  const { hauler, ship } = plannedHold;
  plannedHold = null;
  haulerOptions();
  if ([...$('supplyHauler').options].some(o => o.value === hauler && !o.disabled)) $('supplyHauler').value = hauler;
  shipOptions();
  if ([...$('supplyShip').options].some(o => o.value === ship && !o.disabled)) $('supplyShip').value = ship;
}
const $ = id => dialog.querySelector('#' + id);
const exporting = () => $('supplyMode').value === 'export';

function commodityOptions(selected) {
  const names = [...new Set([context.commodity, ...context.commodities].filter(Boolean))];
  const mode = $('supplyMode').value;
  const groups = commodityGroups(names, context.exportCommodities, mode, context.importCommodities);
  const choices = groups.flatMap(group => group.names);
  $('supplyCommodity').innerHTML = groups
    .map(group => `<optgroup label="${esc(group.label)}">${group.names.map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('')}</optgroup>`).join('');
  $('supplyCommodity').value = choices.find(name => normalize(name) === normalize(selected))
    || choices.find(name => normalize(name) === normalize(selectedByMode[mode])) || choices[0] || '';
  selectedByMode[mode] = $('supplyCommodity').value;
}
function updateMode(selected = $('supplyCommodity').value) {
  const out = exporting();
  commodityOptions(selected);
  $('supplySurplusNote').hidden = !(out && context?.surplusCommodity && normalize($('supplyCommodity').value) === normalize(context.surplusCommodity));
  dialog.querySelectorAll('[data-supply-only]').forEach(node => { node.hidden = out; });
  dialog.querySelectorAll('[data-export-only]').forEach(node => { node.hidden = !out; });
  $('supplyExtraLabel').textContent = out ? 'MAX RETURN DETOUR' : 'MAX EXTRA TIME';
  $('supplyExtra').options[0].textContent = out ? 'No extra stops' : 'Direct import only';
  $('supplySettingsTitle').textContent = out ? 'EXPORT SETTINGS' : 'IMPORT SETTINGS';
  $('supplyPobsLabel').textContent = out ? 'Include POB buyers' : 'Include POB sellers';
  $('supplyQuantity').placeholder = out ? 'Full hold within stock and buyer limits' : 'Full hold within RHW limits';
  $('supplySearch').textContent = out ? 'FIND EXPORT BUYERS' : 'CALCULATE IMPORT ROUTE';
  $('supplySettingsCopy').textContent = out
    ? 'Deliver the selected export first, then look for profitable return cargo to RHW or another buyer in New London. Return cargo may use one pickup and one delivery stop within the chosen extra-time limit. Export quantities stay fixed. Every trade respects funds, stock reserves, purchase limits, storage and your capital. The best full round-trip $/hour is recommended.'
    : 'Import priority defaults to the lowest material buy price within the time and delivery-rate limit. Equal prices favor the best whole-trip $/hour. You can also prioritize hauler income or supply speed. Standard imports buy at or below RHW’s payout; their delivery speed sets the allowance. Faster-return alternatives must keep a comparable hourly delivery. Higher material prices appear separately as express options with a visible delivery loss. Every run starts and ends at RHW.';
}

function mapStatus() {
  const { current, updating, error } = mapCache.state();
  const used = prepared?.mapSnapshot || current;
  const newer = current && used && Date.parse(current.snapshot.capturedAt) > Date.parse(used.snapshot.capturedAt);
  const old = used && Date.now() - Date.parse(used.snapshot.capturedAt) >= MAP_MAX_AGE_MS;
  $('supplyMapState').dataset.state = error || old ? 'saved' : 'ready';
  $('supplyMapSummary').textContent = !used ? 'LOADING SAVED ROUTE MAP…'
    : 'ROUTE MAP · ' + mapDate(used.snapshot.capturedAt) + (used.origin === 'bundled' ? ' · BUNDLED SNAPSHOT' : ' · SAVED MAP');
  $('supplyMapNote').textContent = (updating ? 'Updating the map in the background. '
    : newer ? 'Updated map ready. Recalculate to use it. '
    : error ? 'Map update unavailable; the last checked map stays in use. '
    : old ? 'Using the last checked map; newer changes may be missing. ' : 'Map updates once a day. ')
    + 'Each search refreshes POB stock. NPC prices update hourly or on manual refresh.';
  $('supplyMapRefresh').disabled = !current || updating;
  $('supplyMapRefresh').textContent = updating ? 'UPDATING MAP…' : 'UPDATE MAP';
  $('supplyMapApply').hidden = !newer;
  $('supplyMapApply').disabled = busy;
}
function mergeMarket(npc, pobs, receivedAt) {
  const meta = new Map((npc.goods || []).map(item => [item.id, item]));
  npc.bases.forEach(base => base.offers.forEach(item => { if (!meta.has(item.id)) meta.set(item.id, item); }));
  const dynamic = normalizeDarkstat(pobs, [], new Date(receivedAt).toISOString());
  dynamic.bases.forEach(base => base.offers.forEach(item => {
    const info = meta.get(item.id);
    if (item.volume === null && info?.volume > 0) item.volume = info.volume;
    item.volumes = info?.volumes || {};
  }));
  const ids = new Set(dynamic.bases.map(base => base.id));
  return validateDataset({ ...npc, asOf: new Date(receivedAt).toISOString(), bases: [...npc.bases.filter(base => !ids.has(base.id)), ...dynamic.bases] });
}
async function prepare(force, signal, progress = () => {}) {
  const now = Date.now();
  const cache = prepared?.reference || await database('get').catch(() => null) || {};
  if (signal.aborted) throw Error('Search canceled');
  // POB snapshots are never reused. The independently stored map can be
  // reused without rereading or rewriting reference data on every search.
  let referenceChanged = Object.hasOwn(cache, 'pobs') || Object.hasOwn(cache, 'pobAt');
  let npc = cache.npc, npcAt = cache.npcAt || 0, pobs, pobAt = 0;
  let ships = comparisonFleet((cache.ships || FALLBACK_SHIPS).filter(isSelectableShip).map(ship => ({ ...ship, ...shipFlightRules(ship) }))), shipAt = cache.shipAt || 0;
  let shipIdentityVersion = cache.shipIdentityVersion || 0, accessIdentityVersion = cache.accessIdentityVersion || 0;
  let owners = cache.owners || [], factions = cache.factions || [], tractors = cache.tractors || [];
  let identityCards = cache.identityPolicyVersion === 2 ? cache.identityCards || {} : {}, identityAt = cache.identityPolicyVersion === 2 ? cache.identityAt || 0 : 0;
  let identityPolicyVersion = cache.identityPolicyVersion || 0;
  let baseNavigation = prepared?.baseNavigation;
  const waiting = new Set();
  const track = (label, task) => {
    waiting.add(label);
    const report = () => { if (!signal.aborted && waiting.size) progress('LOADING ' + [...waiting].join(' + ') + '…'); };
    report();
    return task.finally(() => { waiting.delete(label); report(); });
  };
  const fresh = (path, label, description, accept) => track(label, read(path, undefined, signal).then(data => {
    if (!data.length) throw Error('Empty feed');
    accept(data);
  }).catch(error => {
    const failure = Error(`LIVE SEARCH PAUSED · ${description} unavailable · RETRY SEARCH. ${error.message}`);
    failure.feed = path; throw failure;
  }));
  // Each quote requires fresh markets, while map updates have their own
  // lifetime and deadline. A slow map endpoint cannot block this search.
  const live = [
    fresh('pobs', 'LIVE POB STOCK', 'fresh POB stock', data => { pobs = data; pobAt = Date.now(); })
  ];
  live.push(track('SAVED ROUTE MAP', (baseNavigation ? Promise.resolve(baseNavigation) : loadNavigation(signal)).then(async data => {
    baseNavigation = data;
    await mapCache.ready(data);
    if (!signal.aborted) void mapCache.refresh();
  })));
  const tasks = [];
  const reference = (label, task) => tasks.push(track(label, task.then(() => { referenceChanged = true; })));
  const refreshNpc = force || !npc || now - npcAt >= NPC_MAX_AGE;
  if (refreshNpc) reference('NPC PRICES', Promise.all([
    read('commodities', { include_market_goods: false, filter_to_useful: true }, signal),
    read('npc_bases', { include_market_goods: true, filter_market_good_category: ['commodity'] }, signal)
  ]).then(([commodities, bases]) => {
    npc = normalizeNpcMarket(commodities, bases);
    owners = bases.map(({ market_goods, ...owner }) => owner);
    npcAt = Date.now();
  }));
  if (force || shipIdentityVersion < 2 || !shipAt || now - shipAt > DAY) reference('HAULER DATA', read('ships', { include_tech_compat: true }, signal).then(data => {
    ships = comparisonFleet(normalizeShipRegistry(data));
    shipIdentityVersion = 2;
    shipAt = Date.now();
  }));
  if (force || accessIdentityVersion < 2 || !cache.accessAt || now - cache.accessAt > SIX_HOURS) {
    if (!refreshNpc) reference('BASE OWNERS', read('npc_bases', {}, signal).then(data => { owners = data; }));
    reference('FACTION DATA', read('factions', { include_reputations: false, include_bribes: false, filter_to_useful: false }, signal).then(data => { factions = data; }));
    reference('ID DOCKING RULES', read('tractors', { include_rephacks: true, include_market_goods: true, filter_to_useful: true }, signal).then(data => { tractors = data; accessIdentityVersion = 2; }));
  }
  // A failed required live feed must not wait for unrelated slow reference
  // requests to finish before the user can retry. The caller aborts those.
  const [, settled] = await Promise.all([Promise.all(live), Promise.allSettled(tasks)]);
  if (signal.aborted) throw Error('Search canceled');
  const failures = settled.filter(entry => entry.status === 'rejected').map(entry => entry.reason?.message || 'Market request failed');
  if (force || !identityAt || now - identityAt > SIX_HOURS) {
    const nicknames = identityRegistry(tractors).filter(id => tractors.some(raw => raw.nickname === id.id)).map(id => id.id);
    if (nicknames.length) try {
      progress('LOADING ID SHIP RULES…');
      const replies = await read('infocards', nicknames, signal);
      if (replies.length !== nicknames.length) throw Error('ID infocard response length does not match the requested IDs');
      identityCards = Object.fromEntries(nicknames.map((id, index) => [id, { rules: parseIdentityRules(replies[index]) }]));
      identityAt = Date.now(); identityPolicyVersion = 2; referenceChanged = true;
    } catch (error) { failures.push('ID ship rules: ' + error.message); }
    if (signal.aborted) throw Error('Search canceled');
  }
  if (!npc || !pobs?.length) throw Error(failures.join(' · ') || 'No market snapshot available');
  const dataset = mergeMarket(npc, pobs, pobAt);
  if (!findRhw(dataset)) throw Error('RHW was not found in the market snapshot');
  progress('CHECKING ROUTE MAP + DOCKING RULES…');
  const mapSnapshot = mapCache.get(), navigation = mapSnapshot.navigation;
  const navigationAt = Date.parse(mapSnapshot.snapshot.capturedAt);
  if (!navigation.nodes.some(node => node.system === findRhw(dataset).system)) throw Error('Route map does not cover RHW’s system');
  const identities = identityRegistry(tractors, identityCards, identityAt);
  const access = dockingAccess(dataset.bases, owners, factions, tractors, BMM_ID, pobs);
  const saved = { npc, npcAt, ships, shipAt, owners, factions, tractors,
    identityCards, identityAt, identityPolicyVersion, shipIdentityVersion, accessIdentityVersion,
    accessAt: failures.length ? cache.accessAt || 0 : now };
  if (referenceChanged) await database('put', saved).catch(() => null);
  if (signal.aborted) throw Error('Search canceled');
  prepared = { dataset, navigation, baseNavigation, navigationAt, mapSnapshot, ships, shipAt, pobAt, npcAt, access, failures, identities,
    identityAt, owners, factions, tractors, pobs, reference: saved, accessByIdentity: new Map([[BMM_ID, access]]) };
  return prepared;
}
function sourceMarkup() {
  if (!prepared) return 'No complete market and navigation snapshot available.';
  const cached = Date.now() - prepared.pobAt >= FIVE_MINUTES || navigator.onLine === false;
  const npcStatus = Date.now() - prepared.npcAt >= NPC_MAX_AGE ? 'STALE NPC PRICES' : 'NPC PRICES';
  const map = 'ROUTE MAP CHECKED ' + mapDate(prepared.navigationAt)
    + (prepared.mapSnapshot.origin === 'bundled' ? ' · BUNDLED SNAPSHOT' : ' · SAVED MAP');
  return `${cached ? 'CACHED POB STOCK' : 'POB STOCK RECEIVED'} ${date(prepared.pobAt)} · ${npcStatus} ${date(prepared.npcAt)} · ${map}${prepared.navigation.live.geometryBuiltAt ? ' · BASE GEOMETRY ' + date(prepared.navigation.live.geometryBuiltAt) : ''} · KNOWN CLOSURE: ${prepared.navigation.live.knownClosures.map(row => row.name).join(', ') || 'NONE'} · ${prepared.shipAt ? 'SHIP DATA ' + date(prepared.shipAt) : 'LAST VERIFIED SHIP PROFILES'} · ${prepared.identityAt ? 'ID RULES ' + date(prepared.identityAt) : 'ID SHIP RULES UNAVAILABLE'}${prepared.failures.length ? ' · SOME UPLINKS FAILED; SAVED REFERENCE DATA IN USE' : ''}`;
}
function selectedIdentities() {
  const ids = prepared?.identities || identityRegistry();
  return $('supplyIdentity').value === 'all' ? ids
    : ids.filter(id => id.id === ($('supplyIdentity').value || BMM_ID));
}
function accessFor(identityId = BMM_ID) {
  if (!prepared.accessByIdentity.has(identityId)) prepared.accessByIdentity.set(identityId,
    dockingAccess(prepared.dataset.bases, prepared.owners, prepared.factions, prepared.tractors, identityId, prepared.pobs));
  return prepared.accessByIdentity.get(identityId);
}
function identityOptions() {
  const selector = $('supplyIdentity'), selected = selector.value || 'all';
  const ids = prepared?.identities || identityRegistry();
  selector.innerHTML = '<option value="all">AUTO · All available IDs</option>'
    + ids.map(id => `<option value="${esc(id.id)}">${esc(id.name)}</option>`).join('');
  selector.value = ids.some(id => id.id === selected) || selected === 'all' ? selected : 'all';
}
function setBusy(value, message = '') {
  busy = value;
  $('supplySearch').disabled = value;
  $('supplyRefresh').disabled = value;
  $('supplyCancel').hidden = !value;
  dialog.querySelectorAll('form select,form input').forEach(control => { control.disabled = value; });
  $('supplyStatus').textContent = message;
  $('supplyStatus').setAttribute('aria-busy', value ? 'true' : 'false');
  mapStatus();
}
function shipOptions() {
  const selector = $('supplyShip'), selected = selector.value;
  const ships = comparisonFleet(prepared?.ships || FALLBACK_SHIPS).filter(ship => matchesHauler(ship, $('supplyHauler').value));
  const ids = selectedIdentities();
  selector.innerHTML = '<option value="auto">AUTO · Any matching model</option>'
    + ships.map(ship => {
      const checks = ids.map(id => identityShipCheck(id, ship));
      const blocked = checks.length && checks.every(check => check.state === 'blocked');
      const restriction = checks.every(check => check.code === 'tech-incompatible') ? 'TECH INCOMPATIBLE' : 'ID RESTRICTED';
      return `<option value="${esc(ship.id)}"${blocked ? ' disabled' : ''}>${esc(ship.name)} · ${count(ship.cargo)} hold · ${ship.cruise} m/s · ${ship.dockLabel}${shipFlightRules(ship).tradeLanes ? '' : ' · NO TRADE LANES'}${blocked ? ' · ' + restriction : ''}</option>`;
    }).join('');
  if (selected && [...selector.options].some(option => option.value === selected && !option.disabled)) selector.value = selected;
}
function haulerOptions() {
  const selector = $('supplyHauler'), selected = selector.value, ids = selectedIdentities();
  const fleet = comparisonFleet(prepared?.ships || FALLBACK_SHIPS);
  const categories = haulerCategories(fleet).sort((a, b) =>
    COMPARISON_FLEET.findIndex(slot => slot.id === a.models[0].fleetId) - COMPARISON_FLEET.findIndex(slot => slot.id === b.models[0].fleetId));
  selector.innerHTML = '<option value="auto">AUTO · Compare four profiles</option>' + categories.map(category => {
      const blocked = ids.length && category.models.every(ship => ids.every(id => identityShipCheck(id, ship).state === 'blocked'));
      return '<option data-hold="' + category.cargo + '" value="' + esc(category.id) + '"' + (blocked ? ' disabled' : '') + '>' + esc(category.label)
        + ' · ' + category.dockLabel + (category.tradeLanes ? '' : ' · NO TRADE LANES')
        + (blocked ? ' · NO COMPATIBLE ID' : '') + '</option>';
    }).join('');
  if (selected && [...selector.options].some(option => option.value === selected && !option.disabled)) selector.value = selected;
}
function modelMarkup(route) {
  const models = route.hauler?.models || [{ ship: route.ship, preferredIdentities: route.preferredIdentities || [] }];
  return '<details class="supply-models"><summary>' + (route.hauler?.selectedModel ? 'SELECTED MODEL' : 'CHECKED MODELS · ' + models.length)
    + '</summary><p>Use a model marked AVAILABLE with your ID. These models match the quoted hold, flight profile and commodity volumes.</p><ul>'
    + models.map(model => '<li data-hauler-model="' + esc(model.ship.id) + '"><strong>' + esc(model.ship.name)
      + '</strong><div>' + model.preferredIdentities.map(row => '<span data-state="' + esc(row.shipCheck.state) + '">'
        + esc(row.label) + ' · ' + ({ checked: 'AVAILABLE', conditional: 'CONDITIONAL', blocked: 'UNAVAILABLE', unknown: 'NO DATA' }[row.shipCheck.state] || 'NO DATA')
        + '</span>').join('') + '</div></li>').join('') + '</ul><small>Calculation reference: ' + esc(route.ship.name) + '.</small></details>';
}
function staleResults() {
  if (!result || busy) return;
  $('supplyStatus').textContent = 'SETTINGS CHANGED · CALCULATE TO UPDATE';
  $('supplyResults').dataset.stale = 'true';
}
function timePath(leg) {
  const nodes = new Map(prepared.navigation.nodes.map(node => [node.id, node]));
  const systems = [];
  const names = Object.fromEntries(prepared.dataset.bases.filter(base => base.system && base.systemName).map(base => [base.system, base.systemName]));
  for (const step of leg.flight?.path || []) if (step.kind === 'jump') {
    const from = names[step.fromSystem] || nodes.get(step.from)?.system || step.fromSystem;
    const to = names[step.toSystem] || nodes.get(step.to)?.system || step.toSystem;
    systems.push(`${from} → ${to}`);
  }
  return systems.length ? systems.join(' · ') : 'Within one system';
}
function accessSummary(route, warnings) {
  const verified = route.compatibleIdentities?.filter(item => item.shipCheck.state === 'checked') || [];
  const names = verified.slice(0, 3).map(item => item.identity.name.replace(/ ID$/i, ''));
  const rest = verified.length > names.length ? ` +${verified.length - names.length}` : '';
  const conditional = !names.length || warnings.length;
  const summary = names.length ? names.join(' · ') + rest : 'Verify ID access';
  return `<button type="button" class="supply-access-jump" data-conditional="${Boolean(conditional)}">${conditional ? 'Check permissions · ' : 'IDs · '}${esc(summary)} <span aria-hidden="true">⌄</span></button>`;
}
function identityMarkup(route) {
  const compatible = route.compatibleIdentities || (route.identity ? [{ identity: route.identity, shipCheck: route.shipCheck }] : []);
  const priority = id => { const index = PREFERRED_TRADER_IDS.findIndex(row => row.id === id); return index < 0 ? 99 : index; };
  const checked = compatible.filter(row => row.shipCheck.state === 'checked')
    .sort((a, b) => priority(a.identity.id) - priority(b.identity.id) || a.identity.name.localeCompare(b.identity.name));
  const conditional = compatible.filter(row => row.shipCheck.state !== 'checked');
  const preferred = route.preferredIdentities || PREFERRED_TRADER_IDS.map(row => ({
    label: row.label, identity: { id: row.id }, shipCheck: { state: 'unknown', reason: 'ID status unavailable for this route' }
  }));
  const states = { checked: 'AVAILABLE', blocked: 'UNAVAILABLE', conditional: 'CONDITIONAL', unknown: 'NO DATA' };
  const favorites = preferred.map(row => '<details class="supply-preferred-id" data-preferred-identity="' + esc(row.identity.id) + '" data-state="' + esc(row.shipCheck.state) + '"><summary><span>' + esc(row.label) + '</span><b>' + (states[row.shipCheck.state] || 'NO DATA') + '</b></summary><p>' + esc(row.shipCheck.reason) + '</p></details>').join('');
  const tags = rows => rows.map(row => '<span data-compatible-identity="' + esc(row.identity.id) + '">' + esc(row.identity.name)
    + (row.models?.length ? '<small>' + row.models.map(model => esc(model.name)).join(', ') + '</small>' : '') + '</span>').join('');
  const others = checked.some(row => priority(row.identity.id) === 99);
  const extra = others ? '<details class="supply-all-identities"><summary>SHOW ALL ' + checked.length + ' COMPATIBLE IDs</summary><div class="supply-id-tags">' + tags(checked) + '</div></details>' : '';
  const pending = conditional.length ? '<details><summary>' + conditional.length + ' CONDITIONAL ID' + (conditional.length === 1 ? '' : 's') + ' · CHECK RULES / ACCESS</summary>' + conditional.slice(0, 8).map(row => '<p><b>' + esc(row.identity.name) + '</b> · ' + esc(row.shipCheck.reason) + '</p>').join('') + (conditional.length > 8 ? '<p>' + (conditional.length - 8) + ' more conditional profiles omitted.</p>' : '') + '</details>' : '';
  return '<div class="supply-identity-note" data-state="' + (checked.length ? 'checked' : 'conditional') + '"><strong>' + (checked.length ? 'COMPATIBLE IDs · ' + checked.length : 'CONDITIONAL ACCESS') + '</strong><div class="supply-preferred-ids">' + favorites + '</div><small>Open an ID for matching models checked for every stop, including return cargo. Personal reputation, membership and POB permissions still apply.</small>' + extra + pending + '</div>';
}
function renderResults() {
  $('supplySource').textContent = sourceMarkup();
  $('supplyResults').dataset.stale = 'false';
  if (result?.mode === 'export') { renderExports(); return; }
  if (!result?.results.length) {
    $('supplyResults').innerHTML = '<div class="supply-empty">NO USABLE IMPORT ROUTE FOUND<p>' + esc(result?.reason || 'A source needs a sale quotation, a reachable dock and known volumes. RHW needs an open purchase limit, cash and cargo space. Mined-only goods may have no market seller.') + '</p></div>';
    return;
  }
  const station = prepared.pobs.find(base => base.nickname === result.origin);
  $('supplyResults').innerHTML = result.results.map(route => {
    const category = route.hauler || haulerCategory(route.ship);
    const extra = route.extraSeconds > 1 ? `+${duration(route.extraSeconds)} vs standard import` : route.extraSeconds < -1 ? `${duration(-route.extraSeconds)} sooner` : 'No extra flight time';
    const warnings = [...new Set(route.stops)].filter(id => id !== result.origin && (accessFor(route.identity?.id).byId[id]?.state === 'unknown' || prepared.dataset.bases.find(base => base.id === id)?.kind === 'pob'));
    const volume = route.legs.at(-1).volume;
    const comparison = route.recommendation;
    const timing = route.extraSeconds > 1 ? `about ${duration(route.extraSeconds)} longer` : route.extraSeconds < -1 ? `${duration(-route.extraSeconds)} sooner` : 'the same estimated time';
    const delivery = comparison?.fastDelivered === route.delivered ? `the same ${count(route.delivered)} units delivered` : `${count(route.delivered)} units delivered within the import limit`;
    const economics = route.delivery;
    const express = economics?.loss > 1e-6;
    const expressNote = express ? `<p class="supply-express-note"><strong>EXPRESS · MATERIAL DELIVERY LOSS</strong>Buy at ${money(economics.buyPerUnit)} per unit and deliver to RHW at ${money(economics.rhwPerUnit)}: ${money(-economics.loss)} on the material delivery. Whole-run hauler profit: ${money(route.profit)}, including the other trades.</p>` : '';
    const reason = comparison?.kind === 'lowest-price'
      ? `<p class="supply-recommendation-reason"><strong>WHY THIS ROUTE</strong>Lowest material purchase price among checked routes within the time and delivery-rate limit.${comparison.buyPriceDelta > 1e-6 ? ` ${money(comparison.buyPriceDelta)} less per unit than fast standard import.` : ' Equal purchase prices are compared by whole-trip $/hour.'}${comparison.hourlyProfitDelta > .01 ? ` ${money(comparison.hourlyProfitDelta)} more per hour than fast standard import.` : ''}</p>`
      : comparison?.kind === 'profit-within-limit'
      ? `<p class="supply-recommendation-reason"><strong>WHY THIS ROUTE</strong>${money(comparison.hourlyProfitDelta)} more per hour than fast standard import, for ${timing} and ${delivery}.${comparison.profitDelta > 0 ? ` ${money(comparison.profitDelta)} more per run.` : ''}</p>` : '';
    const label = route.recommendation && (result.stats.timedOut || result.stats.pruned) ? route.label.replace(/^RECOMMENDED/, 'BEST FOUND') : route.label;
    return `<article data-hauler-category="${esc(category.id)}" data-reference-ship="${esc(route.ship.id)}" class="supply-result${route.recommendation ? ' supply-recommended' : express ? ' supply-express' : ''}"><header><div><small>${esc(label)}</small><h3>${esc(category.title)}</h3></div><span>${category.cruise} M/S · ${category.dockLabel} DOCK</span></header>
      ${expressNote}
      ${accessSummary(route, warnings)}
      <div class="supply-itinerary">${route.legs.map((leg, i) => `${i === 0 ? '<span>RHW</span>' : ''}<b aria-hidden="true">→</b><span>${esc(leg.target === result.origin ? 'RHW' : leg.to)}</span>`).join('')}</div>
      <div class="supply-metrics"><div><small>DELIVER TO RHW</small><strong>${count(route.delivered)}</strong><span>${esc(result.commodity.name)}</span></div><div><small>EST. ROUND TRIP</small><strong>${duration(route.seconds)}</strong><span>${esc(extra)}</span></div><div><small>SUPPLY / HOUR</small><strong>${count(route.unitsPerHour)}</strong><span>units per hour</span></div><div><small>HAULER PROFIT / HOUR</small><strong class="${route.profit < 0 ? 'supply-loss' : ''}">${money(route.hourlyProfit)}</strong><span>${money(route.profit)} per trip</span></div></div>
      ${globalThis.RHWV4?.delivery?.routeNote(result.commodity.name, route.delivered, station, $('supplyPurchaseRequest').hidden ? '' : context.purpose) || ''}
      ${reason}
      ${economics ? `<p class="supply-target-price">MATERIAL PURCHASE ${money(economics.cost)} · ${money(economics.buyPerUnit)} / UNIT · RHW PAYS ${money(economics.rhwPerUnit)} / UNIT</p>` : ''}
      <p class="supply-ship-note">${route.ship.dockLabel} DOCK · ${shipFlightRules(route.ship).tradeLanes ? 'TRADE LANES' : 'NO TRADE LANES'} · ${shipFlightRules(route.ship).cruiseCharge} S CRUISE CHARGE · ${volume} cargo volume / unit · Start capital ${money(route.capitalNeeded)} · RHW pays ${money(route.rhwPayout)}</p>
      ${warnings.length ? '<p class="supply-access-note">Private POB owner exceptions and personal reputation may apply at ' + warnings.map(id => esc(prepared.dataset.bases.find(base => base.id === id)?.name || id)).join(', ') + '.</p>' : ''}
      ${identityMarkup(route)}
      ${modelMarkup(route)}
      <details class="supply-details"><summary>FLIGHT + TRADE STEPS</summary>${route.legs.map((leg, i) => `<section><h4>${i + 1}. ${esc(leg.from)} → ${esc(leg.to)}</h4><p>${leg.good ? `BUY ${count(route.quantities[i])} ${esc(leg.name)} · ${money(leg.buy)} each<br>SELL ${leg.target === result.origin ? 'TO RHW' : 'AT DESTINATION'} · ${money(leg.sell)} each · ${money(route.quantities[i] * leg.margin)} profit` : 'EMPTY APPROACH'}</p><small>${esc(leg.fromSystem || '')} → ${esc(leg.toSystem || '')} · ${duration(leg.flight.seconds)} flight · ${leg.flight.jumps} jumps</small><p class="supply-path">${esc(timePath(leg))}</p></section>`).join('')}
      <p>Estimates use trade lanes at 2.500 m/s only when this hull can use them, this ship's cruise speed and charge time, 15 s per jump and 30 s per docking operation. Interruptions and manual loading time may vary. Hauler profit includes buying from and selling to RHW. Company manufacturing profit is separate.</p></details></article>`;
  }).join('');
  const { stats } = result;
  $('supplyStatus').textContent = `${stats.identities || 1} ID POLICIES · ${stats.ships} SHIPS · ${stats.sources} SOURCE COMPARISONS · ${stats.checked} QUOTES · MAX 1 EXTRA STOP / ${stats.extraPercent}% EXTRA TIME${stats.expressOnly ? ' · NO LOSS-FREE DELIVERY FOUND; EXPRESS OPTIONS SHOWN' : ' · TIME LIMIT BASED ON STANDARD IMPORTS'}${stats.pruned || stats.timedOut ? ' · BEST FOUND WITHIN SEARCH LIMIT' : ''}`;
}

function renderExports() {
  if (!result.results.length) {
    $('supplyResults').innerHTML = '<div class="supply-empty">NO USABLE EXPORT BUYER FOUND<p>' + esc(result.reason || 'RHW needs a sale quote and stock above its reserve. Buyers need a reachable dock, an open purchase quotation and known cargo volumes. POB funds, free storage and purchase limits must be reported; unknown limits are not treated as unlimited.') + '</p></div>';
    $('supplyStatus').textContent = `${result.stats.ships} SHIPS · ${result.stats.checked} QUOTES · NO VERIFIED EXPORT CAPACITY${result.stats.timedOut ? ' · SEARCH TIME LIMIT REACHED' : ''}`;
    return;
  }
  $('supplyResults').innerHTML = result.results.map(route => {
    const category = route.hauler || haulerCategory(route.ship);
    const buyer = route.buyer, back = route.returnTrade;
    const label = route.recommendation && (result.stats.timedOut || result.stats.pruned) ? route.label.replace(/^RECOMMENDED/, 'BEST FOUND') : route.label;
    const exportLoss = (route.outboundProfit ?? route.profit) < 0;
    const warnings = [...new Set(route.stops)].filter(id => id !== result.origin && (accessFor(route.identity?.id).byId[id]?.state === 'unknown' || prepared.dataset.bases.find(base => base.id === id)?.kind === 'pob'));
    const limits = buyer.kind === 'pob' ? `<div class="supply-buyer-grid"><div><small>BUYER FUNDS</small><strong>${money(buyer.cash)}</strong></div><div><small>OPEN PURCHASE LIMIT</small><strong>${count(buyer.demand)} units</strong></div><div><small>FREE BUYER STORAGE</small><strong>${count(buyer.space)}</strong></div></div>` : '<p class="supply-ship-note">NPC buyer · no POB cash or storage limits</p>';
    const alternative = route.returnAlternative;
    const emptyNote = !result.stats.returnEnabled ? 'Return cargo is disabled in Export Settings.' : exportLoss ? 'A return trade does not turn a loss-making export into a recommendation.'
      : !route.returnChecked ? 'Return-cargo search did not reach this quote within the search limit.'
      : alternative ? `The best paid return found (${esc(alternative.name)}) adds ${money(alternative.profit)} and ${duration(Math.max(0, alternative.extraSeconds))}, but reduces the full-trip rate to ${money(alternative.hourlyProfit)} / hour. The empty return keeps the higher $/hour.`
      : `No profitable return found among the checked markets within ${result.stats.extraPercent}% extra time and the reported cash, stock and storage limits.`;
    const backMarkup = back ? `<section class="supply-return-cargo"><small>RETURN CARGO</small><h4>${count(back.quantity)} ${esc(back.name)} <span>+${money(back.profit)}</span></h4><p>${esc(back.from)} → ${esc(back.to)} · BUY ${money(back.buy)} / UNIT · SELL ${money(back.sell)} / UNIT</p><p>EXPORT MARGIN ${money(route.outboundProfit)} + RETURN MARGIN ${money(back.profit)} = ${money(route.profit)} PER RUN</p><p>${duration(Math.max(0, route.extraSeconds))} extra vs empty return · ${money(route.hourlyProfit - route.emptyReturn.hourlyProfit)} / hour more · Return load limited by ${esc(back.limiting.join(' / '))}</p></section>`
      : `<p class="supply-ship-note supply-return-note">EMPTY RETURN · ${emptyNote}</p>`;
    return `<article data-hauler-category="${esc(category.id)}" data-reference-ship="${esc(route.ship.id)}" class="supply-result${route.recommendation ? ' supply-recommended' : exportLoss || route.profit <= 0 ? ' supply-express' : ''}"><header><div><small>${esc(label)}</small><h3>${esc(buyer.name)}</h3></div><span>${esc(category.title)}<br>${category.cruise} M/S · ${category.dockLabel} DOCK</span></header>
      ${exportLoss || route.profit <= 0 ? '<p class="supply-express-note"><strong>NO PROFITABLE HAULER EXPORT</strong>This buyer pays at or below RHW’s sale price. The export margin is shown separately from any return trade; this is not a profitable export recommendation.</p>' : ''}
      ${accessSummary(route, warnings)}
      <div class="supply-itinerary"><span>RHW</span>${route.legs.map(leg => `<b aria-hidden="true">→</b><span>${esc(leg.target === result.origin ? 'RHW' : leg.to)}${!leg.good ? ' · empty' : ''}</span>`).join('')}</div>
      <div class="supply-metrics"><div><small>SELL AT DESTINATION</small><strong>${count(route.delivered)}</strong><span>${esc(result.commodity.name)}</span></div><div><small>EST. ROUND TRIP</small><strong>${duration(route.seconds)}</strong><span>${duration(route.deliverySeconds)} until export delivery</span></div><div><small>RHW EXPORT RECEIPTS</small><strong>${money(route.rhwRevenue)}</strong><span>export revenue, before costs</span></div><div><small>HAULER PROFIT / HOUR</small><strong class="${route.profit < 0 ? 'supply-loss' : ''}">${money(route.hourlyProfit)}</strong><span>${money(route.profit)} per trip</span></div></div>
      <p class="supply-target-price">BUY EXPORT FROM RHW ${money(route.leg.buy)} / UNIT · EXPORT BUYER PAYS ${money(buyer.price)} / UNIT</p>
      ${limits}
      <p class="supply-ship-note">EXPORT LOAD LIMITED BY ${esc(route.limiting.join(' / '))} · ${count(route.availableAtRhw)} units available above RHW’s reserve · Start capital ${money(route.capitalNeeded)}</p>
      <p class="supply-ship-note">${route.ship.cruise} M/S · ${shipFlightRules(route.ship).tradeLanes ? 'TRADE LANES' : 'NO TRADE LANES'} · ${shipFlightRules(route.ship).cruiseCharge} S CRUISE CHARGE</p>
      ${backMarkup}
      ${warnings.length ? `<p class="supply-access-note">Personal reputation and POB owner permissions may add restrictions at ${warnings.map(id => esc(prepared.dataset.bases.find(base => base.id === id)?.name || id)).join(', ')}.</p>` : ''}
      ${identityMarkup(route)}
      ${modelMarkup(route)}
      <details class="supply-details"><summary>FLIGHT + TRADE STEPS</summary>${route.legs.map((leg, i) => `<section><h4>${i + 1}. ${esc(leg.from)} → ${esc(leg.to)}</h4><p>${leg.good ? `BUY ${count(route.quantities[i])} ${esc(leg.name)} · ${money(leg.buy)} each<br>SELL AT DESTINATION · ${money(leg.sell)} each · ${money(route.quantities[i] * leg.margin)} hauling profit` : 'EMPTY TRANSFER'}</p><small>${esc(leg.fromSystem || '')} → ${esc(leg.toSystem || '')} · ${duration(leg.flight.seconds)} flight · ${leg.flight.jumps} jumps</small><p class="supply-path">${esc(timePath(leg))}</p></section>`).join('')}
      <p>Full-trip estimates include every return leg and docking stop, trade lanes at 2.500 m/s only when this hull can use them, this ship’s cruise speed and charge time, 15 s per jump and 30 s per docking operation. Hauler profit subtracts all purchases. RHW export receipts are revenue before manufacturing costs and return purchases. POB funds and stock limits can change before arrival.</p></details></article>`;
  }).join('');
  const stats = result.stats;
  $('supplyStatus').textContent = `${stats.identities || 1} ID POLICIES · ${stats.ships} SHIPS · ${stats.sources} BUYER COMPARISONS · ${stats.checked} EXPORT / ${stats.returnChecked} RETURN QUOTES${stats.returnEnabled ? ` · MAX ${stats.extraPercent}% RETURN DETOUR` : ' · RETURN CARGO OFF'}${stats.noProfit ? ' · NO POSITIVE EXPORT MARGIN' : ''}${stats.timedOut || stats.pruned ? ' · BEST FOUND WITHIN SEARCH LIMIT' : ''}`;
}
function jumpToRoute(target) {
  const heading = dialog.querySelector('.supply-heading');
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  dialog.scrollTop += target.getBoundingClientRect().top - heading.getBoundingClientRect().bottom - 6;
}

async function search(force = false, reveal = false) {
  if (exporting() && context.surplusCommodity && normalize($('supplyCommodity').value) === normalize(context.surplusCommodity)
    && !(Number.isSafeInteger(Number($('supplyQuantity').value)) && Number($('supplyQuantity').value) > 0)) {
    request++; abort?.abort(); worker?.terminate(); worker = null;
    setBusy(false, 'CHOOSE A SURPLUS QUANTITY · ALLOW FOR INTERNAL PRODUCTION FIRST');
    $('supplyResults').dataset.stale = 'true';
    $('supplySource').textContent = 'Fresh stock and prices will load when you calculate the chosen quantity.';
    $('supplySettingsTitle').closest('details').open = true;
    $('supplyQuantity').focus(); return;
  }
  const token = ++request;
  const focusAtStart = document.activeElement;
  const initialScroll = dialog.scrollTop;
  const started = performance.now();
  worker?.terminate(); worker = null;
  abort?.abort(); abort = new AbortController();
  const controller = abort, timeout = setTimeout(() => controller.abort(), 45000);
  setBusy(true, 'LOADING MARKETS…');
  $('supplyResults').dataset.stale = 'true';
  try {
    await prepare(force, controller.signal, message => {
      if (token === request && dialog.open) $('supplyStatus').textContent = message;
    });
    clearTimeout(timeout);
    if (token !== request || !dialog.open) return;
    const loaded = performance.now();
    identityOptions(); haulerOptions();
    let holdNotice = '';
    if (plannedHold) {
      const match = [...$('supplyHauler').options].find(o => !o.disabled && Number(o.dataset.hold) === plannedHold.capacity);
      $('supplyHauler').value = match?.value || 'auto';
      if (!match) holdNotice = `No compatible ${count(plannedHold.capacity)} hold. Comparing available profiles.`;
      $('supplyPurchaseRequest').textContent = [plannedHold.label, holdNotice].filter(Boolean).join(' · ');
    }
    shipOptions(); $('supplySource').textContent = sourceMarkup();
    mapStatus();
    const shipId = $('supplyShip').value;
    const profiles = prepared.ships;
    if (!profiles.length) throw Error('No usable ship profile; select another ship.');
    if (!$('supplyCommodity').value) throw Error(exporting() ? 'No export goods are configured for RHW.' : 'No import goods are configured for RHW.');
    const capital = $('supplyCapital').value.trim(), quantity = $('supplyQuantity').value.trim();
    if (capital && (!Number.isFinite(Number(capital)) || Number(capital) < 0)) throw Error('Enter a valid starting capital.');
    if (quantity && (!Number.isSafeInteger(Number(quantity)) || Number(quantity) < 1)) throw Error('Delivery quantity must be a positive whole number.');
    worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (token !== request || data.id !== token) return;
      if (data.type === 'progress') $('supplyStatus').textContent = `${data.progress.identity ? data.progress.identity + ' · ' : ''}${data.progress.phase === 'profiles' ? 'MATCHING IDS + SHIPS TO ROUTES' : data.progress.phase === 'return' ? 'CHECKING PROFITABLE RETURN CARGO' : data.progress.phase === 'export' ? 'CHECKING EXPORT BUYERS' : data.progress.phase === 'direct' ? 'CHECKING DIRECT IMPORTS' : 'CHECKING PROFITABLE APPROACHES'} · ${data.progress.checked} QUOTES`;
      if (data.type === 'error') { setBusy(false, data.message); worker?.terminate(); worker = null; }
      if (data.type === 'result') {
        result = data.result;
        setBusy(false); renderResults();
        if (holdNotice) {
          const note = document.createElement('p');
          note.className = 'supply-access-note';
          note.textContent = holdNotice;
          $('supplyResults').querySelector('.supply-result>header,.supply-empty')?.after(note);
        }
        // Keep the form in place on background searches and when the user has moved on.
        const first = $('supplyResults').firstElementChild;
        const active = document.activeElement;
        if (reveal && first && dialog.open && Math.abs(initialScroll - dialog.scrollTop) < 80 && (active === focusAtStart || active === document.body || active === dialog)) jumpToRoute(first);
        $('supplyStatus').textContent = ($('supplyStatus').textContent || 'SEARCH COMPLETE')
          + ` · DATA ${((loaded - started) / 1000).toFixed(1)}s · SEARCH ${((performance.now() - loaded) / 1000).toFixed(1)}s`;
        worker?.terminate(); worker = null;
      }
    };
    worker.onerror = () => {
      if (token !== request) return;
      setBusy(false, 'Route worker unavailable. Reload RHW and try again.'); worker?.terminate(); worker = null;
    };
    worker.postMessage({ id: token, dataset: prepared.dataset, navigation: prepared.navigation, profiles,
      scopes: prepared.identities.map(identity => ({ identity, blocked: accessFor(identity.id).blocked,
        accessReady: accessFor(identity.id).ready, approvalDocks: accessFor(identity.id).approvalDocks, unverifiedDocks: accessFor(identity.id).unverifiedDocks })),
      options: { fleetOnly: true, mode: $('supplyMode').value, commodity: $('supplyCommodity').value, extraPercent: Number($('supplyExtra').value), returnCargo: $('supplyBackhaul').checked, includePobs: $('supplyPobs').checked,
        shipId, haulerId: $('supplyHauler').value, includeUnverified: $('supplyUnverified').checked, identityId: $('supplyIdentity').value, importGoal: $('supplyImportGoal').value, includeRestrictedPobs: $('supplyRestrictedPobs').checked,
        capital: capital ? Number(capital) : null, quantity: quantity ? Number(quantity) : null } });
  } catch (error) {
    const timedOut = controller.signal.aborted;
    controller.abort();
    if (token === request && dialog.open) {
      setBusy(false, timedOut ? 'UPLINK TIMED OUT · RETRY OR REFRESH MARKETS' : error.message);
      const priorQuotes = $('supplyResults').querySelector('.supply-result');
      $('supplySource').textContent = priorQuotes ? 'REFRESH FAILED · PREVIOUS QUOTES ARE OUT OF DATE · ' + sourceMarkup()
        : 'NO LIVE QUOTE AVAILABLE';
    }
  } finally { clearTimeout(timeout); }
}
function stop() {
  request++; abort?.abort(); worker?.terminate(); worker = null;
  setBusy(false, 'SEARCH CANCELED · CALCULATE TO RESTART');
}
function mount() {
  if (dialog) return;
  dialog = document.createElement('dialog'); dialog.id = 'rhwSupplyDialog'; dialog.className = 'rhw-supply-dialog';
  dialog.setAttribute('aria-labelledby', 'supplyTitle');
  dialog.innerHTML = `<header class="supply-heading"><div><small>RHW LOGISTICS</small><h2 id="supplyTitle">Trade Desk</h2></div><button type="button" id="supplyEdit">Edit route</button><button type="button" id="supplyClose" aria-label="Close Trade Desk">CLOSE</button></header>
    <div class="supply-content"><p class="supply-source">Compare round trips. Profit excludes ship and ID purchases.</p><form id="supplyForm"><div class="supply-fields supply-main-fields"><label>TRADE MODE<select id="supplyMode"><option value="supply">IMPORT</option><option value="export">EXPORT</option></select></label><label>COMMODITY<select id="supplyCommodity"></select></label><label>HAULER CATEGORY<select id="supplyHauler"></select></label></div><details class="supply-settings"><summary id="supplySettingsTitle">IMPORT SETTINGS</summary><div class="supply-fields"><label>LIMIT TO ID<select id="supplyIdentity"><option value="all">AUTO · All available IDs</option></select></label><label>SPECIFIC MODEL · OPTIONAL<select id="supplyShip"></select></label><label data-supply-only>IMPORT PRIORITY<select id="supplyImportGoal"><option value="price">Lowest buy price within time limit</option><option value="income">Best hauler $/hour within time limit</option><option value="speed">Fastest supply rate</option></select></label><label><span id="supplyExtraLabel">MAX EXTRA TIME</span><select id="supplyExtra"><option value="0">Direct import only</option><option value="10">10% extra</option><option value="20" selected>20% extra</option><option value="35">35% extra</option><option value="50">50% extra</option></select></label><label>START CAPITAL · $<input id="supplyCapital" type="number" min="0" step="1" inputmode="numeric" placeholder="Show capital required"></label><label>DELIVERY QUANTITY<input id="supplyQuantity" type="number" min="1" step="1" inputmode="numeric" placeholder="Full hold within RHW limits"></label><label class="supply-check" data-export-only hidden><input id="supplyBackhaul" type="checkbox" checked>Find profitable return cargo</label><label class="supply-check"><input id="supplyPobs" type="checkbox" checked><span id="supplyPobsLabel">Include POB sellers</span></label><label class="supply-check"><input id="supplyUnverified" type="checkbox">Include unverified ID / docking rules · conditional quotes</label><label class="supply-check"><input id="supplyRestrictedPobs" type="checkbox">Include approval-only POBs · conditional quotes</label></div><p id="supplySettingsCopy"></p></details><div class="supply-actions"><button type="submit" id="supplySearch">CALCULATE IMPORT ROUTE</button><button type="button" id="supplyRefresh">REFRESH MARKETS</button><button type="button" id="supplyCancel" hidden>CANCEL SEARCH</button></div></form><p id="supplySource" class="supply-source"></p><p id="supplyStatus" role="status" aria-live="polite"></p><div id="supplyResults"></div></div>`;
  document.body.append(dialog);
  $('supplyForm').insertAdjacentHTML('beforebegin', '<p id="supplySurplusNote" class="supply-surplus-note" hidden>PROTOTYPE COMPONENTS · INTERNAL RESERVE. Choose an export quantity after allowing for planned production. Fresh quotes still respect RHW’s reported sale reserve and stock.</p>');
  $('supplyForm').insertAdjacentHTML('beforebegin', '<p id="supplyPurchaseRequest" class="supply-purchase-request" hidden></p>');
  $('supplySource').insertAdjacentHTML('beforebegin', '<section id="supplyMapState" class="supply-map-state" aria-label="Route map"><div><strong id="supplyMapSummary"></strong><p id="supplyMapNote" role="status" aria-live="polite"></p></div><div class="supply-actions"><button type="button" id="supplyMapApply" hidden>RECALCULATE WITH UPDATED MAP</button><button type="button" id="supplyMapRefresh">UPDATE MAP</button></div></section>');
  $('supplyEdit').addEventListener('click', () => {
    dialog.scrollTop = 0;
    $('supplyCommodity').focus({ preventScroll: true });
  });
  $('supplyResults').addEventListener('click', event => {
    const button = event.target.closest('.supply-access-jump');
    if (button) jumpToRoute(button.closest('.supply-result').querySelector('.supply-identity-note'));
  });
  $('supplyClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    // A queued close event from the previous opening must not cancel a new search.
    if (dialog.open) return;
    stop();
    // Wait for the native modal's focus/inert restoration before restoring the
    // context button (which may have been replaced by a telemetry render).
    requestAnimationFrame(() => {
      if (dialog.open) return;
      const visible = node => node?.isConnected && node.getClientRects().length > 0 && !node.closest('[hidden]');
      const trigger = visible(context?.trigger) ? context.trigger : [...document.querySelectorAll('[data-supply-commodity],[data-export-commodity],[data-surplus-commodity]')]
        .find(node => (node.dataset.supplyCommodity || node.dataset.exportCommodity || node.dataset.surplusCommodity) === context?.commodity && visible(node));
      const oldCard = context?.trigger?.closest('.production-card');
      const card = oldCard?.isConnected ? oldCard : [...document.querySelectorAll('.production-card')]
        .find(node => oldCard && node.dataset.productionProduct === oldCard.dataset.productionProduct);
      // Desktop can hide the material list after a phone/desktop resize. Return
      // to a visible control on the same module rather than focusing hidden UI.
      const fallback = [...(card?.querySelectorAll('.production-card-toggle,.production-calc-button') || [])].find(visible);
      (trigger || fallback || document.querySelector('.header-trade-button'))?.focus({ preventScroll: true });
    });
  });
  $('supplyCancel').addEventListener('click', stop);
  $('supplyRefresh').addEventListener('click', () => search(true));
  $('supplyMapRefresh').addEventListener('click', () => { void mapCache.refresh(true); });
  $('supplyMapApply').addEventListener('click', () => search());
  $('supplyForm').addEventListener('submit', event => { event.preventDefault(); search(false, true); });
  $('supplyQuantity').addEventListener('input', () => {
    if (!$('supplyPurchaseRequest').hidden && Number($('supplyQuantity').value) !== context?.quantity) {
      $('supplyPurchaseRequest').hidden = true;
      $('supplyPurchaseRequest').textContent = '';
      if (plannedHold) plannedHold.label = '';
    }
    staleResults();
  });
  $('supplyForm').addEventListener('change', event => {
    if (['supplyHauler', 'supplyShip'].includes(event.target.id) && plannedHold) {
      $('supplyPurchaseRequest').textContent = plannedHold.label;
      plannedHold = null;
    }
    if (['supplyMode', 'supplyCommodity'].includes(event.target.id)) {
      restoreFleet();
      $('supplyPurchaseRequest').hidden = true;
      $('supplyPurchaseRequest').textContent = '';
      $('supplyQuantity').value = '';
      result = null;
      $('supplyResults').innerHTML = '';
      $('supplyResults').dataset.stale = 'true';
      $('supplyStatus').textContent = 'MATERIAL CHANGED · CALCULATE TO UPDATE';
      $('supplySurplusNote').hidden = !(exporting() && context.surplusCommodity && normalize($('supplyCommodity').value) === normalize(context.surplusCommodity));
    }
    if (event.target.id === 'supplyMode') {
      result = null; $('supplyResults').innerHTML = ''; updateMode(selectedByMode[$('supplyMode').value]); search();
    } else if (event.target.id === 'supplyIdentity') {
      result = null; $('supplyResults').innerHTML = ''; haulerOptions(); shipOptions(); search();
    } else if (event.target.id === 'supplyHauler') {
      result = null; $('supplyResults').innerHTML = ''; shipOptions(); search();
    } else {
      if (event.target.id === 'supplyCommodity') selectedByMode[$('supplyMode').value] = $('supplyCommodity').value;
      staleResults();
    }
  });
}
export function open(next) {
  const resetQuantity = next.commodity || next.surplusCommodity || context?.surplusCommodity || context?.quantity;
  mount(); restoreFleet(); context = next; result = null; $('supplyResults').innerHTML = '';
  const selected = next.commodity || $('supplyCommodity').value;
  if (next.mode) $('supplyMode').value = next.mode;
  if (resetQuantity) $('supplyQuantity').value = '';
  updateMode(selected);
  const requested = Number.isSafeInteger(next.quantity) && next.quantity > 0 && !exporting()
    && normalize($('supplyCommodity').value) === normalize(next.commodity);
  const purchase = $('supplyPurchaseRequest');
  purchase.hidden = !requested;
  purchase.textContent = requested ? `Requested: ${count(next.quantity)} ${$('supplyCommodity').value}${next.purpose ? ` for ${next.purpose}` : ''}` : '';
  if (requested) $('supplyQuantity').value = String(next.quantity);
  identityOptions(); haulerOptions(); shipOptions();
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  if (requested && next.hold) {
    plannedHold = { capacity: next.hold, label: purchase.textContent, hauler: $('supplyHauler').value, ship: $('supplyShip').value };
  }
  search(false, !!next.commodity);
}
