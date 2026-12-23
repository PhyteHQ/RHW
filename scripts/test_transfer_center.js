#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const keys = {
  activeWorkspace: 'workspace', commandNode: 'command-node', inventoryView: 'inventory-view',
  operationsNode: 'operations-node', commsNode: 'comms-node', tickerComposer: 'ticker', shipyardSelection: 'shipyard-selection',
  commsMobileView: 'comms-mobile-view', calculatorPriceProfiles: 'price-profiles', shipyardDivisions: 'shipyard-divisions',
  productionOrders: 'production-orders', shipyardPlanner: 'shipyard-planner', shipyardProject: 'yard-project',
  commsCurrent: 'comms-current', commsDrafts: 'comms-drafts', localSenders: 'local-senders',
  newswireManagerDraft: 'newswire-draft'
};
const memory = new Map();
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
global.RHW_APP_VERSION = 'V4.0.2';
global.RHW_APP_CONFIG = {
  routes: {},
  storageKeys: keys,
  senders: [{ key: 'built-in', name: 'Built In', title: 'Officer', location: 'New London', encryption: 'TEST' }],
  templates: [{ key: 'official', recipient: '', encryption: 'TEST', classification: 'RHW OFFICIAL', salutation: 'Hello,', closing: 'Regards,' }],
  operations: { defaultAffiliation: 'bmm' },
  forum: { footerMotto: 'TEST MOTTO' }
};
global.window = { createRhwLifecycle: () => ({}), RHWRuntime: {}, addEventListener() {} };
global.document = { addEventListener() {} };
const storage = {
  getItem: key => memory.has(key) ? JSON.stringify(memory.get(key)) : null,
  setItem: (key, value) => { memory.set(key, JSON.parse(value)); },
  removeItem: key => { memory.delete(key); }
};
Object.defineProperty(global, 'localStorage', { value: storage });
require(path.join(__dirname, '..', 'js', 'core', 'app.js'));
const app = window.RHWV4;
app.reportStorageFailure = () => false;
require(path.join(__dirname, '..', 'js', 'data', 'legacy-archive.js'));
require(path.join(__dirname, '..', 'js', 'data', 'storage.js'));

app.storage.init();
assert.ok(app.storage.inspectPayload, 'Transfer payload inspector must register');

app.state.localSenders = [{ key: 'sender-a', name: 'Local A', title: '', organisation: '', location: '', encryption: '' }];
app.state.drafts = [{ id: 'draft-a', name: 'Local Draft', updatedAt: 10, state: app.storage.defaultState() }];
app.state.comms = { ...app.storage.defaultState(), subject: 'KEEP LOCAL CURRENT' };
memory.set(keys.localSenders, clone(app.state.localSenders));
memory.set(keys.commsDrafts, clone(app.state.drafts));
memory.set(keys.commsCurrent, clone(app.state.comms));
memory.set(keys.calculatorPriceProfiles, [{ id: 'prices-a', name: 'Local Prices', updatedAt: 20 }]);
memory.set(keys.shipyardPlanner, { target: 'local-plan' });
memory.set(keys.newswireManagerDraft, { source: 'LOCAL NEWSWIRE' });
const order = (id, quantity, updatedAt) => ({ id, quantity, createdAt: 1, updatedAt, productId: 'hull', recipeId: 'build-hull' });
memory.set(keys.productionOrders, [order('order-a', 1, 20)]);
memory.set(keys.activeWorkspace, 'command');
memory.set(keys.shipyardSelection, 'archon');
memory.set(keys.shipyardDivisions, { mining: 'archon', civilian: 'halberd' });

const exported = app.storage.exportPayload();
assert.equal(exported.version, 5, 'New private backups must use format V5');
assert.equal(exported.preferences.shipyardSelection, 'archon');
assert.equal(exported.preferences.shipyardDivisions.civilian, 'halberd');
assert.equal(exported.preferences.productionPlan, undefined, 'Retired production plans are excluded from backups');
assert.equal(exported.preferences.personnelPlan, undefined);
exported.current.subject = 'DETACHED EXPORT MUTATION';
assert.equal(app.state.comms.subject, 'KEEP LOCAL CURRENT', 'Exported backup must be detached from live app state');
const inspection = app.storage.inspectPayload(exported);
assert.equal(inspection.version, 5);
assert.ok(inspection.containsPrivateContent, 'Inspector must flag private authoring content');
assert.ok(inspection.availableSections.includes('drafts'));
assert.ok(inspection.availableSections.includes('productionOrders'));

const incoming = clone(exported);
incoming.current.subject = 'REMOTE CURRENT';
incoming.drafts = [
  { ...incoming.drafts[0], name: 'Newer Remote Draft', updatedAt: 50 },
  { id: 'draft-b', name: 'Remote Draft B', updatedAt: 40, state: app.storage.defaultState() }
];
incoming.localSenders.push({ key: 'sender-b', name: 'Remote B', title: '', organisation: '', location: '', encryption: '' });
incoming.priceProfiles = [
  { id: 'prices-a', name: 'Older Remote Prices', updatedAt: 5 },
  { id: 'prices-b', name: 'Remote Prices B', updatedAt: 40 }
];
incoming.productionOrders = [
  order('order-a', 9, 5), order('order-b', 2, 40)
];
incoming.shipyardPlanner = { target: 'remote-plan' };
incoming.newswireDraft = { source: 'REMOTE NEWSWIRE' };
incoming.preferences = { activeWorkspace: 'comms', shipyardSelection: 'invincible' };

const mergeResult = app.storage.importPayload(incoming, {
  sections: ['drafts', 'senders', 'priceProfiles', 'productionOrders']
});
assert.deepEqual(mergeResult.selectedSections, ['drafts', 'senders', 'priceProfiles', 'productionOrders']);
assert.equal(app.state.drafts.length, 2, 'Draft import must merge instead of deleting local drafts');
assert.equal(app.state.drafts.find(draft => draft.id === 'draft-a').name, 'Newer Remote Draft', 'Newer draft must win by id');
assert.equal(app.state.localSenders.length, 2, 'Sender import must merge');
assert.equal(memory.get(keys.calculatorPriceProfiles).find(profile => profile.id === 'prices-a').name, 'Local Prices', 'Older remote price profile must not overwrite a newer local profile');
assert.equal(memory.get(keys.calculatorPriceProfiles).length, 2, 'Price profiles must merge');
assert.equal(memory.get(keys.productionOrders).find(order => order.id === 'order-a').quantity, 1, 'Older remote order must not overwrite a newer local order');
assert.equal(memory.get(keys.productionOrders).length, 2, 'Production orders must merge');
assert.equal(app.state.comms.subject, 'KEEP LOCAL CURRENT', 'Unselected current message must remain untouched');
assert.deepEqual(memory.get(keys.shipyardPlanner), { target: 'local-plan' }, 'Unselected planner must remain untouched');
assert.deepEqual(memory.get(keys.newswireManagerDraft), { source: 'LOCAL NEWSWIRE' }, 'Unselected Newswire work must remain untouched');
assert.equal(memory.get(keys.activeWorkspace), 'command', 'Unselected preferences must remain untouched');
assert.equal(memory.get(keys.shipyardSelection), 'archon');

app.storage.importPayload(incoming, { sections: ['current', 'shipyardPlanner', 'newswireDraft', 'preferences'] });
assert.equal(app.state.comms.subject, 'REMOTE CURRENT', 'Selected current message may be replaced');
assert.deepEqual(memory.get(keys.shipyardPlanner), { target: 'remote-plan' });
assert.deepEqual(memory.get(keys.newswireManagerDraft), { source: 'REMOTE NEWSWIRE' });
assert.equal(memory.get(keys.activeWorkspace), 'comms');
assert.equal(memory.get(keys.shipyardSelection), 'invincible', 'Ship selection travels with selected app settings');

const legacyPreferences = clone(exported);
legacyPreferences.preferences = { activeWorkspace: 'command', productionPlan: { version: 5, modules: {} }, personnelPlan: { stock: { crew: 99999 } } };
app.storage.importPayload(legacyPreferences, { sections: ['preferences'] });
assert.equal(memory.get(keys.activeWorkspace), 'command', 'Legacy backups still restore supported settings');
assert.equal(app.storage.exportPayload().preferences.productionPlan, undefined);
assert.equal(app.storage.exportPayload().preferences.personnelPlan, undefined);

assert.throws(() => app.storage.inspectPayload({ format: 'rhw-webapp-local-cache', version: 99 }), /UNSUPPORTED CACHE FILE/);

console.log('Transfer Center tests passed: V4 inspection, selective import, safe merge and explicit replacement.');

// The project is optional, independent of preferences and validated before any writes.
global.CAPITAL_SHIPYARD = { hulls: [{ key: 'archon' }, { key: 'halberd' }] };
app.shipyard = {};
app.operationsCore = {};
require(path.join(__dirname, '..', 'js', 'command', 'shipyard-project.js'));
const plan = { pinned: 'archon', hold: 10000, runs: { archon: { basis: '[["material",45,2,7]]', holds: [5000,10000] } } };
memory.set(keys.shipyardProject, clone(plan));
const backup = app.storage.exportPayload();
assert.deepEqual(backup.shipyardProject, plan);
assert.ok(app.storage.inspectPayload(backup).availableSections.includes('shipyardProject'));
backup.shipyardProject.runs.archon.holds.pop();
assert.deepEqual(memory.get(keys.shipyardProject), plan);
app.shipyardProject.pin('halberd');
app.storage.importPayload(backup, { sections: ['drafts'] });
assert.equal(app.shipyardProject.tracked.key, 'halberd');
app.storage.importPayload(backup, { sections: ['shipyardProject'] });
assert.equal(app.shipyardProject.tracked.key, 'archon');
assert.deepEqual(memory.get(keys.shipyardProject), backup.shipyardProject);
app.storage.importPayload(exported, { sections: ['shipyardProject'] });
assert.deepEqual(memory.get(keys.shipyardProject), backup.shipyardProject);
const rejected = clone(backup);
rejected.current.subject = 'MUST NEVER BE APPLIED';
rejected.shipyardProject.runs.archon.holds.push(5001);
const beforeInvalid = JSON.stringify([app.state, [...memory]]);
assert.throws(() => app.storage.importPayload(rejected), /INVALID SIMULATED DELIVERY/);
assert.equal(JSON.stringify([app.state, [...memory]]), beforeInvalid);
assert.throws(() => app.shipyardProject.normalizeProject({ ...plan, pinned: 'missing' }, true), /INVALID SHIPYARD PROJECT/);

// An order-capacity rejection must happen before other selected sections mutate.
const beforeRejectedImport = JSON.stringify({ state: app.state, memory: [...memory] });
const oversized = { ...incoming, productionOrders: Array.from({ length: 101 }, (_, index) => order(`oversized-${index}`, 1, 40)) };
assert.throws(() => app.storage.importPayload(oversized, { sections: ['drafts', 'senders', 'productionOrders'] }), /EXCEEDS 100/);
assert.equal(JSON.stringify({ state: app.state, memory: [...memory] }), beforeRejectedImport);

const interrupted = clone(incoming);
interrupted.localSenders[0].name = 'B';
interrupted.current.subject = 'INTERRUPTED IMPORT';
interrupted.drafts.push({ id: 'import-aborted', name: 'Aborted Draft', updatedAt: 99, state: app.storage.defaultState() });
interrupted.preferences.tickerComposer = 'previously-absent-setting';
const writeItem = storage.setItem;
const attempted = [];
storage.setItem = (key, value) => {
  attempted.push([key, value]);
  if (key === keys.commsDrafts) throw new Error('Quota exhausted');
  writeItem(key, value);
};
assert.throws(() => app.storage.importPayload(interrupted, { sections: ['senders', 'drafts', 'current', 'preferences'] }),
  /LOCAL STORAGE WRITE FAILED: comms-drafts .* NOTHING IMPORTED/);
assert.ok(attempted.some(([key, value]) => key === keys.localSenders && JSON.parse(value)[0].name === 'B'), 'A section was written before failure');
assert.ok(attempted.some(([key]) => key === keys.tickerComposer), 'An absent entry was created before failure');
assert.equal(JSON.stringify({ state: app.state, memory: [...memory] }), beforeRejectedImport, 'Rollback restores all sections and the absent key');
storage.setItem = writeItem;

// Quota/blocked-storage failures must not replace or remove a saved draft/profile.
const write = app.store.set;
app.store.set = () => false;
const draftsBefore = JSON.stringify(app.state.drafts);
const sendersBefore = JSON.stringify(app.state.localSenders);
const diskBefore = JSON.stringify([...memory]);
assert.equal(app.storage.saveDraft({ ...app.state.comms, message: 'Unsaved replacement' }, app.state.drafts[0].name), null);
assert.equal(app.storage.saveDraft(app.state.comms, 'Unsaved new draft'), null);
assert.equal(app.storage.deleteDraft(app.state.drafts[0].id), false);
assert.equal(JSON.stringify(app.state.drafts), draftsBefore, 'Failed draft writes preserve the current archive');
assert.equal(app.storage.upsertSender({ name: 'Unsaved new sender' }), null);
assert.equal(app.storage.upsertSender({ name: 'Unsaved edit' }, app.state.localSenders[0].key), null);
assert.equal(app.storage.removeSender(app.state.localSenders[0].key), null);
assert.equal(JSON.stringify(app.state.localSenders), sendersBefore, 'Failed sender writes preserve the registry');
assert.equal(app.storage.saveCurrent(), false, 'Autosave exposes a failure instead of reporting success');
assert.equal(JSON.stringify([...memory]), diskBefore);
storage.setItem = () => { throw new Error('Storage blocked'); };
for (const section of ['drafts', 'senders', 'current']) {
  assert.throws(() => app.storage.importPayload(interrupted, { sections: [section] }), /LOCAL STORAGE WRITE FAILED/);
  assert.equal(JSON.stringify(app.state.drafts), draftsBefore);
  assert.equal(JSON.stringify(app.state.localSenders), sendersBefore);
  assert.equal(app.state.comms.subject, 'REMOTE CURRENT', 'A rejected import leaves the current message in place');
}
storage.setItem = writeItem;

app.store.set = write;
const sender = app.storage.upsertSender({ name: 'Retained Signature', title: 'Retained Role' });
const reference = { ...app.storage.defaultState(), senderKey: sender.key };
app.storage.saveDraft(reference, 'Referenced Sender');
app.state.comms = reference;
for (const failKey of [keys.commsDrafts, keys.commsCurrent, keys.localSenders]) {
  app.store.set = (key, value) => key === failKey ? false : write(key, value);
  assert.equal(app.storage.removeSender(sender.key), null, `Removing a sender is blocked if ${failKey} cannot be saved`);
  assert.ok(app.storage.senderByKey(sender.key), 'A sender remains available until its references and removal persist');
}
app.store.set = write;
assert.equal(app.storage.removeSender(sender.key).name, 'Retained Signature');
const referencedDraft = app.state.drafts.find(d => d.name === 'Referenced Sender');
assert.equal(app.storage.resolveSender(referencedDraft.state).name, 'Retained Signature');
assert.equal(app.storage.resolveSender(referencedDraft.state).title, 'Retained Role');
console.log('Local save failures passed: drafts, sender edits/removal, reusable signatures and autosave.');

memory.set(keys.localSenders, { unexpected: 'preserve sender data' });
memory.set(keys.commsDrafts, 'preserve draft data');
app.recoverCorruptStorageEntry = () => false;
assert.doesNotThrow(() => app.storage.init(), 'Valid JSON with an invalid list shape must not block startup');
assert.deepEqual(memory.get(keys.localSenders), { unexpected: 'preserve sender data' });
assert.equal(memory.get(keys.commsDrafts), 'preserve draft data', 'Failed recovery must not overwrite the old entry');
const recoveries = [];
app.recoverCorruptStorageEntry = (key, raw) => { recoveries.push({ key, raw }); memory.delete(key); return true; };
app.storage.init();
assert.equal(recoveries.length, 2);
assert.deepEqual(memory.get(keys.localSenders), []);
assert.deepEqual(memory.get(keys.commsDrafts), []);
assert.equal(JSON.parse(recoveries.find(r => r.key === keys.localSenders).raw).unexpected, 'preserve sender data');
assert.equal(JSON.parse(recoveries.find(r => r.key === keys.commsDrafts).raw), 'preserve draft data');
console.log('Malformed saved lists passed: recoverable startup and preservation when recovery fails.');
