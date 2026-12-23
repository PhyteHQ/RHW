/* ==========================================================================
   RHW WEB APP · V4.0 STORAGE
   Browser-local drafts, sender identities, migration and cache portability.
   ========================================================================== */
(function initRhwV4Storage() {
  'use strict';
  const app = window.RHWV4;
  if (!app) return;
  const keys = app.config.storageKeys;
  const LEGACY_FOOTER_MOTTO = 'CONNECTION SECURE /// BUILT IN BRETONIA - BUILT FOR THE CROWN';

  function defaultState() {
    const sender = app.config.senders[0];
    const template = app.config.templates[0];
    return {
      templateKey: template.key,
      senderKey: sender.key,
      customSenderName: '',
      signatureTitle: sender.title || '',
      senderSnapshotName: sender.name || '',
      senderSnapshotTitle: sender.title || '',
      recipient: template.recipient || '',
      location: sender.location || '',
      encryption: template.encryption || sender.encryption || '',
      classification: template.classification || 'RES OFFICIAL',
      salutation: template.salutation || 'Dear Sir or Madam,',
      subject: '',
      message: '',
      closing: template.closing || 'Yours faithfully,',
      systemDate: '',
      draftName: '',
      footerMotto: app.config.forum.footerMotto
    };
  }

  function normalizeState(raw) {
    const fallback = defaultState();
    if (!raw || typeof raw !== 'object') return fallback;
    const state = { ...fallback };
    Object.keys(fallback).forEach(key => {
      if (typeof raw[key] === 'string') state[key] = raw[key];
    });
    if (state.senderKey === '__custom__' && typeof raw.signatureTitle !== 'string') state.signatureTitle = '';
    if (!app.config.templates.some(template => template.key === state.templateKey)) state.templateKey = fallback.templateKey;
    if (state.classification === 'RHW OFFICIAL') state.classification = fallback.classification;
    if (state.footerMotto === LEGACY_FOOTER_MOTTO) state.footerMotto = fallback.footerMotto;
    if (!state.classification) state.classification = app.template(state.templateKey).classification || fallback.classification;
    if (!state.salutation) state.salutation = app.template(state.templateKey).salutation || fallback.salutation;
    if (!state.closing) state.closing = app.template(state.templateKey).closing || fallback.closing;
    return state;
  }

  function normalizeSender(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim();
    if (!name) return null;
    return {
      key: String(raw.key || app.util.uid('local-sender')),
      name,
      title: String(raw.title || '').trim(),
      organisation: String(raw.organisation || '').trim(),
      location: String(raw.location || '').trim(),
      encryption: String(raw.encryption || '').trim()
    };
  }

  function senderByKey(key, localSenders = app.state.localSenders) {
    const builtIn = app.config.senders.find(sender => sender.key === key);
    if (builtIn) return { ...builtIn, source: 'BUILT-IN' };
    const local = localSenders.find(sender => sender.key === key);
    return local ? { ...local, source: 'LOCAL' } : null;
  }

  function resolveSender(state = app.state.comms, localSenders = app.state.localSenders) {
    if (!state) return { name: '', title: '', organisation: '' };
    if (state.senderKey === '__custom__') {
      return {
        name: state.customSenderName?.trim() || 'UNASSIGNED SENDER',
        title: state.signatureTitle?.trim() || '',
        organisation: ''
      };
    }
    const sender = senderByKey(state.senderKey, localSenders);
    if (sender) return sender;
    return {
      name: state.senderSnapshotName?.trim() || 'UNASSIGNED SENDER',
      title: state.senderSnapshotTitle?.trim() || '',
      organisation: ''
    };
  }

  function snapshotSender(state, localSenders) {
    const sender = resolveSender(state, localSenders);
    state.senderSnapshotName = sender.name || '';
    state.senderSnapshotTitle = sender.title || '';
    return state;
  }

  function normalizeDraft(raw, localSenders) {
    if (!raw || typeof raw !== 'object' || !raw.id) return null;
    const state = snapshotSender(normalizeState(raw.state), localSenders);
    return {
      id: String(raw.id),
      name: String(raw.name || state.draftName || state.subject || 'Transmission').trim(),
      state,
      updatedAt: Number(raw.updatedAt) || Date.now()
    };
  }

  function saveLocalSenders() {
    return app.store.set(keys.localSenders, app.state.localSenders) !== false;
  }

  function saveDrafts() {
    return app.store.set(keys.commsDrafts, app.state.drafts) !== false;
  }

  function storedList(key) {
    const raw = app.store.get(key, []);
    if (Array.isArray(raw)) return { entries: raw, writable: true };
    // Valid JSON can still have the wrong shape. Preserve it before resetting;
    // if recovery cannot be saved, startup must not overwrite the old entry.
    const recovered = app.recoverCorruptStorageEntry?.(key, JSON.stringify(raw), new Error('EXPECTED A SAVED LIST')) === true;
    return { entries: [], writable: recovered };
  }

  function saveCurrent() {
    if (!app.state.comms) return false;
    snapshotSender(app.state.comms);
    return app.store.set(keys.commsCurrent, app.state.comms) !== false;
  }

  function saveDraft(state, name) {
    const nextState = snapshotSender(normalizeState(state));
    const nextName = String(name || nextState.draftName || nextState.subject || `Transmission ${new Date().toLocaleDateString('de-DE')}`).trim();
    nextState.draftName = nextName;
    const index = app.state.drafts.findIndex(draft => app.util.normalize(draft.name) === app.util.normalize(nextName));
    const next = [...app.state.drafts];
    if (index >= 0) {
      next[index] = { ...next[index], state: nextState, updatedAt: Date.now() };
    } else {
      next.push({ id: app.util.uid('draft'), name: nextName, state: nextState, updatedAt: Date.now() });
    }
    if (app.store.set(keys.commsDrafts, next) === false) return null;
    app.state.drafts = next;
    return nextName;
  }

  function deleteDraft(id) {
    const next = app.state.drafts.filter(draft => draft.id !== id);
    if (app.store.set(keys.commsDrafts, next) === false) return false;
    app.state.drafts = next;
    return true;
  }

  function upsertSender(profile, preferredKey = null) {
    const normalized = normalizeSender({ ...profile, key: preferredKey || profile?.key });
    if (!normalized) return null;
    const byKey = preferredKey ? app.state.localSenders.findIndex(sender => sender.key === preferredKey) : -1;
    const byName = app.state.localSenders.findIndex(sender => app.util.normalize(sender.name) === app.util.normalize(normalized.name));
    const index = byKey >= 0 ? byKey : byName;
    const next = [...app.state.localSenders];
    if (index >= 0) {
      normalized.key = next[index].key;
      next[index] = normalized;
    } else {
      next.push(normalized);
    }
    if (app.store.set(keys.localSenders, next) === false) return null;
    app.state.localSenders = next;
    return normalized;
  }

  function snapshotReferences(sender) {
    if (!sender?.key) return false;
    let changed = false;
    const nextDrafts = app.state.drafts.map(draft => {
      if (draft.state?.senderKey !== sender.key) return draft;
      changed = true;
      return { ...draft, state: { ...draft.state,
        senderSnapshotName: sender.name || draft.state.senderSnapshotName || '',
        senderSnapshotTitle: sender.title || '' } };
    });
    if (changed) {
      if (app.store.set(keys.commsDrafts, nextDrafts) === false) return false;
      app.state.drafts = nextDrafts;
    }
    if (app.state.comms?.senderKey === sender.key) {
      const nextCurrent = { ...app.state.comms,
        senderSnapshotName: sender.name || app.state.comms.senderSnapshotName || '',
        senderSnapshotTitle: sender.title || '' };
      if (app.store.set(keys.commsCurrent, nextCurrent) === false) return false;
      app.state.comms = nextCurrent;
    }
    return true;
  }

  function removeSender(key) {
    const sender = app.state.localSenders.find(entry => entry.key === key);
    if (!sender) return null;
    if (!snapshotReferences(sender)) return null;
    const next = app.state.localSenders.filter(entry => entry.key !== key);
    if (app.store.set(keys.localSenders, next) === false) return null;
    app.state.localSenders = next;
    return sender;
  }

  function mergeByKey(existing, incoming, keyFn) {
    const map = new Map(existing.map(item => [keyFn(item), item]));
    incoming.forEach(item => {
      const key = keyFn(item);
      if (!key) return;
      const current = map.get(key);
      if (!current || Number(item.updatedAt || 0) >= Number(current.updatedAt || 0)) map.set(key, item);
    });
    return [...map.values()];
  }

  const preferenceKeys = Object.freeze([
    'activeWorkspace', 'commandNode', 'inventoryView', 'operationsNode', 'commsNode', 'tickerComposer',
    'commsMobileView', 'shipyardSelection', 'shipyardDivisions', 'moxRecipe', 'hydroRecipe'
  ]);
  const transferSectionKeys = Object.freeze([
    'drafts', 'senders', 'current', 'priceProfiles', 'priceCheckOverrides', 'shipyardProject', 'shipyardPlanner', 'newswireDraft', 'productionOrders', 'preferences'
  ]);

  function portablePreferences() {
    return Object.fromEntries(preferenceKeys.map(name => [name, app.store.get(keys[name], null)]));
  }

  function portableCopy(value) {
    if (value === undefined) return null;
    return JSON.parse(JSON.stringify(value));
  }

  function inspectPayload(raw) {
    const version = Number(raw?.version);
    if (!raw || raw.format !== 'rhw-webapp-local-cache' || ![1, 2, 3, 4, 5].includes(version)) {
      throw new Error('UNSUPPORTED CACHE FILE');
    }
    const countObject = value => value && typeof value === 'object' ? Object.keys(value).length : 0;
    const sections = {
      drafts: Array.isArray(raw.drafts) ? raw.drafts.length : 0,
      senders: Array.isArray(raw.localSenders) ? raw.localSenders.length : 0,
      current: raw.current && typeof raw.current === 'object' ? 1 : 0,
      priceCheckOverrides: version >= 5 ? countObject(raw.priceCheckOverrides) : 0,
      priceProfiles: version >= 2 && Array.isArray(raw.priceProfiles) ? raw.priceProfiles.length : 0,
      shipyardProject: version >= 5 && raw.shipyardProject && typeof raw.shipyardProject === 'object' ? 1 : 0,
      shipyardPlanner: version >= 2 && raw.shipyardPlanner && typeof raw.shipyardPlanner === 'object' ? 1 : 0,
      newswireDraft: version >= 2 && raw.newswireDraft && typeof raw.newswireDraft === 'object' ? 1 : 0,
      productionOrders: version >= 3 && Array.isArray(raw.productionOrders) ? raw.productionOrders.length : 0,
      preferences: version >= 2 ? countObject(raw.preferences) : 0
    };
    return {
      version,
      appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : 'UNKNOWN',
      exportedAt: typeof raw.exportedAt === 'string' && !Number.isNaN(Date.parse(raw.exportedAt)) ? raw.exportedAt : '',
      sections,
      availableSections: transferSectionKeys.filter(key => sections[key] > 0),
      containsPrivateContent: sections.current > 0 || sections.drafts > 0 || sections.senders > 0 || sections.newswireDraft > 0
    };
  }

  function importPayload(raw, options = {}) {
    const inspection = inspectPayload(raw);
    const version = inspection.version;
    const selected = Array.isArray(options.sections)
      ? new Set(options.sections.filter(key => transferSectionKeys.includes(key)))
      : new Set(transferSectionKeys);
    const includes = key => selected.has(key);

    const incomingProject = inspection.sections.shipyardProject && includes('shipyardProject')
      ? app.shipyardProject.normalizeProject(raw.shipyardProject, true) : null;
    const incomingOverrides = version >= 5 && includes('priceCheckOverrides') && raw.priceCheckOverrides
      ? app.pricecheck.normalizeOverrides(raw.priceCheckOverrides) : null;

    const list = value => Array.isArray(value) ? value : [];
    const { composer, overrides } = app.store.batch(({ get, set }) => {
      const composer = {};
      const storedSenders = includes('senders') || includes('drafts') || includes('current')
        ? list(get(keys.localSenders, app.state.localSenders)).map(normalizeSender).filter(Boolean) : [];
      if (includes('senders')) {
        const incoming = list(raw.localSenders).map(normalizeSender).filter(Boolean);
        composer.localSenders = mergeByKey(storedSenders, incoming, sender => sender.key);
        set(keys.localSenders, composer.localSenders);
      }
      const senders = composer.localSenders || storedSenders;
      if (includes('drafts')) {
        const existing = list(get(keys.commsDrafts, app.state.drafts))
          .map(draft => normalizeDraft(draft, storedSenders)).filter(Boolean);
        const incoming = list(raw.drafts).map(draft => normalizeDraft(draft, senders)).filter(Boolean);
        composer.drafts = mergeByKey(existing, incoming, draft => draft.id);
        set(keys.commsDrafts, composer.drafts);
      }
      if (includes('current') && raw.current && typeof raw.current === 'object') {
        composer.comms = snapshotSender(normalizeState(raw.current), senders);
        set(keys.commsCurrent, composer.comms);
      }
      if (version >= 2) {
        if (includes('priceProfiles') && Array.isArray(raw.priceProfiles)) {
          const existing = list(get(keys.calculatorPriceProfiles, [])).filter(profile => profile?.id);
          const incoming = raw.priceProfiles.filter(profile => profile?.id);
          set(keys.calculatorPriceProfiles, mergeByKey(existing, incoming, profile => String(profile.id)));
        }
        if (incomingProject) set(keys.shipyardProject, incomingProject);
        if (includes('shipyardPlanner') && raw.shipyardPlanner && typeof raw.shipyardPlanner === 'object') set(keys.shipyardPlanner, raw.shipyardPlanner);
        if (includes('preferences') && raw.preferences && typeof raw.preferences === 'object') {
          preferenceKeys.forEach(name => {
            const value = raw.preferences[name];
            if (value !== undefined && value !== null) set(keys[name], value);
          });
        }
        if (includes('newswireDraft') && raw.newswireDraft && typeof raw.newswireDraft === 'object') set(keys.newswireManagerDraft, raw.newswireDraft);
      }
      if (version >= 3 && includes('productionOrders') && Array.isArray(raw.productionOrders)) {
        if (!app.legacyArchive?.prepareImport) throw new Error('LEGACY ARCHIVE NOT READY // RETRY IMPORT AFTER STARTUP');
        set(keys.productionOrders, app.legacyArchive.prepareImport(raw.productionOrders, get(keys.productionOrders, [])));
      }
      const overrides = incomingOverrides && { ...get(keys.priceCheckOverrides, {}), ...incomingOverrides };
      if (overrides) set(keys.priceCheckOverrides, overrides);
      return { composer, overrides };
    });
    Object.assign(app.state, composer);
    if (incomingProject) app.shipyardProject.restore(incomingProject);
    if (overrides) app.pricecheck.state.overrides = overrides;
    return {
      drafts: app.state.drafts.length,
      senders: app.state.localSenders.length,
      priceProfiles: (app.store.get(keys.calculatorPriceProfiles, []) || []).length,
      newswireDraft: Boolean(app.store.get(keys.newswireManagerDraft, null)),
      productionOrders: (app.store.get(keys.productionOrders, []) || []).length,
      selectedSections: [...selected],
      sourceVersion: version
    };
  }

  function exportPayload() {
    if (app.comms?.syncFromForm) app.comms.syncFromForm();
    saveCurrent();
    const project = keys.shipyardProject && app.store.get(keys.shipyardProject, null);
    return {
      format: 'rhw-webapp-local-cache',
      version: 5,
      appVersion: app.version,
      exportedAt: new Date().toISOString(),
      current: portableCopy(app.state.comms),
      drafts: portableCopy(app.state.drafts),
      localSenders: portableCopy(app.state.localSenders),
      priceCheckOverrides: portableCopy(app.store.get(keys.priceCheckOverrides, {}) || {}),
      priceProfiles: portableCopy(app.store.get(keys.calculatorPriceProfiles, []) || []),
      shipyardProject: project ? app.shipyardProject.normalizeProject(project) : null,
      shipyardPlanner: portableCopy(app.store.get(keys.shipyardPlanner, null)),
      productionOrders: portableCopy(app.legacyArchive?.snapshot?.() || app.store.get(keys.productionOrders, []) || []),
      newswireDraft: portableCopy(app.store.get(keys.newswireManagerDraft, null)),
      preferences: portableCopy(portablePreferences())
    };
  }

  app.storage = {
    defaultState,
    normalizeState,
    normalizeSender,
    normalizeDraft,
    senderByKey,
    resolveSender,
    snapshotSender,
    saveCurrent,
    saveDraft,
    deleteDraft,
    upsertSender,
    removeSender,
    importPayload,
    inspectPayload,
    exportPayload,
    init() {
      const senders = storedList(keys.localSenders), drafts = storedList(keys.commsDrafts);
      app.state.localSenders = senders.entries.map(normalizeSender).filter(Boolean);
      app.state.drafts = drafts.entries.map(draft => normalizeDraft(draft)).filter(Boolean);
      app.state.comms = snapshotSender(normalizeState(app.store.get(keys.commsCurrent, null)));
      if (senders.writable) saveLocalSenders();
      if (drafts.writable) saveDrafts();
      saveCurrent();
    }
  };
})();
