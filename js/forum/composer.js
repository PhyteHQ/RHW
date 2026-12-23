/* ==========================================================================
   RHW WEB APP · V4.0 COMMS
   Forum composer, smart BBCode, drafts and sender registry.
   ========================================================================== */
(function initRhwV4Comms() {
  'use strict';
  const app = window.RHWV4;
  if (!app) return;

  const NODES = Object.freeze([
    ['forum', 'FORUM', 'TRANSMISSION COMPOSER'],
    ['drafts', 'DRAFTS', 'LOCAL ARCHIVE'],
    ['senders', 'SENDERS', 'IDENTITY REGISTRY']
  ]);

  const HEADING = Object.freeze({
    forum: ['FORUM TRANSMISSION COMPOSER', 'WRITE NORMAL TEXT // RHW BUILDS THE FORUM BB CODE'],
    drafts: ['LOCAL DRAFT ARCHIVE', 'SAVED TRANSMISSIONS // CACHE EXPORT + IMPORT'],
    senders: ['SENDER IDENTITY REGISTRY', 'BUILT-IN + BROWSER-LOCAL RHW CHARACTERS']
  });

  let autosaveTimer = null;

  function senderOptions(selected = app.state.comms?.senderKey) {
    const builtIn = app.config.senders.map(sender => `<option value="${app.util.escape(sender.key)}">${app.util.escape(sender.name)} · BUILT-IN</option>`).join('');
    const local = app.state.localSenders.map(sender => `<option value="${app.util.escape(sender.key)}">${app.util.escape(sender.name)} · LOCAL</option>`).join('');
    return { html: `${builtIn}${local}<option value="__custom__">CUSTOM / TEMPORARY SENDER…</option>`, selected };
  }

  function selectOptions(entries, includeCustom = true) {
    const options = entries.map(entry => `<option value="${app.util.escape(entry.value)}">${app.util.escape(entry.label)}</option>`).join('');
    return options + (includeCustom ? '<option value="__custom__">CUSTOM…</option>' : '');
  }

  function classificationOptions() {
    return app.config.classifications.map(value => `<option value="${app.util.escape(value)}">${app.util.escape(value)}</option>`).join('');
  }

  function templateOptions() {
    return app.config.templates.map(template => `<option value="${app.util.escape(template.key)}">${app.util.escape(template.label)}</option>`).join('');
  }

  function subnavMarkup() {
    return `<nav id="commsNodeNav" class="workspace-subnav comms-subnav" aria-label="Communications tools"><div class="workspace-subnav-label">COMMS NODES</div><div class="workspace-subnav-tabs">${NODES.map(([key, label, sub]) => `<button type="button" data-comms-node="${key}"><span>${label}</span><small>${sub}</small></button>`).join('')}</div></nav>`;
  }

  function forumMarkup() {
    return `<section class="comms-node-panel" data-comms-panel="forum">
      <div class="comms-grid">
        <section class="comms-panel composer-panel" id="commsComposerPanel">
          <div class="comms-panel-head"><div><strong>Write transmission</strong></div><small>AUTOSAVE ACTIVE</small></div>
          <div class="comms-workflow-status" id="commsWorkflowStatus" aria-live="polite"></div>
          <form id="commsForm" autocomplete="off">
            <div class="comms-field-grid comms-envelope">
              <label class="comms-field"><span>SENDER PROFILE</span><select id="commsSender"></select></label>
              <div class="comms-signature-auto" id="v40SignatureAuto"></div>
              <div class="comms-custom-sender" id="customSenderWrap" hidden>
                <label class="comms-field"><span>CUSTOM SENDER NAME</span><input id="customSenderName" type="text" maxlength="80" placeholder="Character name" /></label>
                <label class="comms-field"><span>SENDER ROLE / TITLE</span><input id="commsSignatureTitle" type="text" maxlength="120" placeholder="Role / organisation" /></label>
              </div>
              <div class="comms-field comms-wide comms-recipient">
                <label for="commsRecipient">TO · RECIPIENT</label>
                <input id="commsRecipient" name="recipient" type="text" maxlength="180" placeholder="Name or office" />
              </div>
              <div class="comms-field comms-wide">
                <label for="commsSalutation">SALUTATION / OPENING</label>
                <select id="commsSalutation">${selectOptions(app.config.salutations)}</select>
                <input id="commsSalutationCustom" type="text" maxlength="160" aria-label="Custom opening" placeholder="Custom opening" hidden />
              </div>
              <label class="comms-field comms-wide"><span>SUBJECT</span><input id="commsSubject" type="text" maxlength="180" /></label>
              <div class="comms-field comms-wide message-field"><label for="commsMessage">MESSAGE</label>
                <div class="comms-editor-toolbar" role="toolbar" aria-label="Message formatting">
                  <button type="button" data-format="heading">HEADING</button><button type="button" data-format="bold">BOLD</button><button type="button" data-format="status">STATUS</button><button type="button" data-format="warning">WARNING</button><button type="button" data-format="list">LIST</button>
                </div>
                <textarea id="commsMessage" rows="14" placeholder="Write the actual forum post here — no BB code required."></textarea><small class="comms-message-help"><span>SMART MARKUP: ## HEADING · **BOLD** · !WARNING · !STATUS · - LIST</span><b id="commsMessageCount">0 CHARACTERS</b></small>
              </div>
              <div class="comms-actions comms-copy-write comms-wide"><button class="comms-primary" type="button" id="copyBbcodeBtn">Copy BBCode</button></div>
              <label class="comms-field comms-wide"><span>DRAFT NAME</span><input id="commsDraftName" type="text" maxlength="100" placeholder="e.g. BAF Dunkirk Offer" /></label>
              <div class="comms-actions draft-save-action comms-wide"><button type="button" id="saveDraftBtn"><span>SAVE NAMED DRAFT</span></button></div>
            </div>
            <details class="comms-advanced"><summary>TRANSMISSION SETTINGS <span id="v40DocumentControlSummary"></span></summary>
            <section class="comms-document-control">
              <div class="comms-document-control-grid">
                <label class="comms-field"><span>DOCUMENT TYPE</span><select id="commsTemplate">${templateOptions()}</select><small id="templateDescription"></small></label>
                <label class="comms-field"><span>SECURITY CLASSIFICATION</span><select id="commsClassification">${classificationOptions()}</select><small>SHOWN WITH THE DISPATCH DETAILS</small></label>
              </div>
            </section>

              <div class="comms-field-grid">
              <label class="comms-field"><span>LOCATION</span><input id="commsLocation" type="text" maxlength="160" /></label>
              <label class="comms-field"><span>ENCRYPTION</span><div class="comms-inline-control"><input id="commsEncryption" type="text" maxlength="120" /><button type="button" id="randomizeCipherBtn" class="comms-mini-action">↻ ROLL CIPHER</button></div><small>RP CIPHER DESIGNATION // DOES NOT ENCRYPT THE POST</small></label>
              <label class="comms-field"><span>SIGN-OFF / CLOSING</span><select id="commsClosing">${selectOptions(app.config.closings)}</select><input id="commsClosingCustom" type="text" maxlength="100" placeholder="Custom sign-off" hidden /><small>PRESETS BY RECIPIENT CONTEXT</small></label>
              <label class="comms-field"><span>SYSTEM TIME</span><input id="commsSystemDate" type="text" maxlength="40" placeholder="Today's date" /><small>AUTOMATIC SIRIUS DATE // LEAVE EMPTY FOR TODAY</small></label>
                <label class="comms-field comms-wide"><span>FOOTER MOTTO</span><input id="commsFooterMotto" type="text" maxlength="180" /></label>
              </div>
            </details>
            <div class="comms-actions">
              <button type="button" id="saveSenderBtn" hidden><span>SAVE SENDER PROFILE</span></button>
              <button type="button" id="newTransmissionBtn"><span>NEW TRANSMISSION</span></button>
              <button type="button" class="comms-next-action" data-comms-surface="preview"><span>REVIEW TRANSMISSION →</span></button>
            </div>
          </form>
          <div class="comms-context-tools" aria-label="Forum tools"><button type="button" data-forum-tool="drafts">OPEN DRAFTS</button><button type="button" data-forum-tool="senders">MANAGE SENDERS</button></div>
        </section>

        <section class="comms-panel preview-panel">
          <div class="comms-panel-head"><div><strong>Forum preview</strong></div><small>APPROXIMATE RENDER</small></div>
          <div class="forum-preview" id="forumLivePreview"></div>
          <div class="comms-surface-actions"><button type="button" data-comms-surface="write">← EDIT TRANSMISSION</button><button type="button" class="comms-primary" data-comms-surface="bbcode">REVIEW BB CODE →</button></div>
        </section>
      </div>

      <section class="comms-panel bbcode-panel">
        <div class="comms-panel-head"><div><strong>Forum code</strong></div><small>FORUM READY</small></div>
        <textarea id="forumBbcodeOutput" readonly spellcheck="false" aria-label="Generated forum BB code"></textarea>
        <div class="bbcode-hint">THE PREVIEW REPRODUCES RHW STYLING, BUT THE FORUM REMAINS THE FINAL RENDERER FOR ITS CUSTOM BB CODE.</div>
        <div class="comms-surface-actions"><button type="button" data-comms-surface="preview">← BACK TO PREVIEW</button><button type="button" class="comms-primary" data-copy-forum-bbcode>Copy BBCode</button></div>
      </section>
    </section>`;
  }

  function draftsMarkup() {
    return `<section class="comms-node-panel" data-comms-panel="drafts" hidden>
      <section class="comms-panel drafts-panel">
        <div class="comms-panel-head"><div><span>DR</span><strong>Saved drafts</strong></div><small>LOCAL + CROSS-DEVICE</small></div>
        <div class="comms-archive-summary"><div><small>NAMED DRAFTS</small><strong id="commsDraftCount">0</strong></div><div><small>CURRENT WORK</small><strong>IN COMPOSER</strong></div><div><small>LATEST NAMED SAVE</small><strong id="commsDraftLatest">—</strong></div></div>
        <button type="button" class="draft-transfer-jump" aria-controls="rhwTransferCenter">Backup &amp; device transfer <span aria-hidden="true">↓</span></button>
        <div id="commsDraftList" class="comms-draft-list"></div>
        <section tabindex="-1" id="rhwTransferCenter" class="rhw-transfer-center" aria-labelledby="rhwTransferTitle">
          <div class="rhw-transfer-intro"><span>DEVICE TRANSFER</span><strong id="rhwTransferTitle">MOVE YOUR RHW WORK SAFELY</strong><p>Choose what to restore on your other device. Your tracked ship, cargo hold and simulated loads travel with the project. Changed stock or recipes reset the simulation. Manual session prices stay here.</p></div>
          <div class="rhw-transfer-contents" aria-label="Backup contents"><span>DRAFTS</span><span>SENDERS</span><span>PRICE PROFILES</span><span>SHIPYARD PROJECT</span><span>SETTINGS</span><span>ARCHIVED DATA</span></div>
          <div class="comms-actions comms-cache-tools rhw-transfer-actions"><button class="comms-primary" type="button" id="shareCommsCacheBtn"><span>SHARE PRIVATE BACKUP</span></button><button type="button" id="exportCommsCacheBtn"><span>DOWNLOAD BACKUP</span></button><button type="button" id="importCommsCacheBtn"><span>IMPORT BACKUP</span></button><input type="file" id="importCommsCacheInput" accept="application/json,.json" hidden /></div>
          <div class="rhw-transfer-privacy"><strong>PRIVATE FILE</strong><span>Includes private messages, sender profiles and any archived plans, orders or Newswire drafts. Share only with a trusted device.</span></div>
          <div id="rhwTransferStatus" class="rhw-transfer-status" role="status" aria-live="polite">READY // NOTHING LEAVES THIS DEVICE UNTIL YOU CHOOSE SHARE OR DOWNLOAD</div>
        </section>
      </section>
    </section>`;
  }

  function sendersMarkup() {
    return `<section class="comms-node-panel" data-comms-panel="senders" hidden>
      <section class="comms-panel v40-tool-panel">
        <div class="comms-panel-head"><div><span>ID</span><strong>Sender profiles</strong></div><small>BUILT-IN + LOCAL PROFILES</small></div>
        <div class="sender-registry-intro">Choose the identity and signature for your next transmission.</div>
        <div id="v40SenderRegistry" class="sender-registry"></div>
        <form id="v40SenderEditor" class="sender-editor" hidden>
          <div class="sender-editor-head"><div><small>LOCAL IDENTITY EDITOR</small><strong id="v40SenderEditorTitle">NEW SENDER PROFILE</strong></div><button type="button" id="v40SenderEditorCancel">CANCEL</button></div>
          <div class="v40-tool-grid">
            <label class="comms-field"><span>NAME</span><input id="v40SenderEditName" type="text" maxlength="80" /></label>
            <label class="comms-field"><span>ROLE / TITLE</span><input id="v40SenderEditTitle" type="text" maxlength="120" /></label>
            <label class="comms-field"><span>ORGANISATION</span><input id="v40SenderEditOrganisation" type="text" maxlength="120" /></label>
            <label class="comms-field"><span>DEFAULT LOCATION</span><input id="v40SenderEditLocation" type="text" maxlength="160" /></label>
            <label class="comms-field comms-wide"><span>DEFAULT CIPHER</span><input id="v40SenderEditCipher" type="text" maxlength="120" /></label>
          </div>
          <div class="comms-actions"><button class="comms-primary" type="submit"><span>SAVE LOCAL SENDER</span></button></div>
        </form>
        <div class="comms-actions"><button class="comms-primary" type="button" id="v40CreateSenderBtn"><span>CREATE LOCAL SENDER</span></button></div>
      </section>
    </section>`;
  }

  function workspaceMarkup() {
    return `<div class="workspace-frame comms-frame">
      <header class="workspace-heading"><div><div class="workspace-kicker"><span>COMMS</span> RHW COMMUNICATION NETWORK</div><h2 id="commsWorkspaceTitle">FORUM TRANSMISSION COMPOSER</h2><p id="commsWorkspaceSubtitle">WRITE NORMAL TEXT // RHW BUILDS THE FORUM BB CODE</p></div><div class="workspace-status" id="commsStatus" data-tone="muted">LOCAL COMMAND CACHE READY</div></header>
      ${subnavMarkup()}
      <div id="commsNodeHost" class="comms-node-host">${forumMarkup()}${draftsMarkup()}${sendersMarkup()}</div>
    </div>`;
  }

  function resolvePresetControl(selectId, customId) {
    const select = document.getElementById(selectId);
    const custom = document.getElementById(customId);
    if (!select) return '';
    return select.value === '__custom__' ? String(custom?.value || '').trim() : select.value;
  }

  function setPresetControl(selectId, customId, value, entries) {
    const select = document.getElementById(selectId);
    const custom = document.getElementById(customId);
    if (!select) return;
    const next = String(value ?? '').trim();
    const known = entries.some(entry => entry.value === next);
    if (known) {
      select.value = next;
      if (custom) { custom.hidden = true; custom.value = ''; }
    } else {
      select.value = '__custom__';
      if (custom) { custom.hidden = false; custom.value = next; }
    }
  }

  function resolvedSalutation(state = app.state.comms) {
    const raw = String(state?.salutation || '').trim();
    if (!raw || raw === '__none__') return '';
    const recipient = String(state?.recipient || '').trim();
    if (raw === '__dear_recipient__') return recipient ? `Dear ${recipient},` : app.template('formal').salutation;
    if (raw === '__recipient__') return recipient ? `To ${recipient},` : 'To the appropriate recipient,';
    return raw;
  }

  function inlineBbcode(value) {
    return String(value || '').replace(/\*\*(.+?)\*\*/g, '[b]$1[/b]');
  }

  function bodyToBbcode(value, accent) {
    return String(value || '').replace(/\r/g, '').split('\n').map(line => {
      const trimmed = line.trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('## ')) return `[font=Georgia][size=large][b][color=${accent}]${inlineBbcode(trimmed.slice(3))}[/color][/b][/size][/font]`;
      if (/^!warning\s+/i.test(trimmed)) return `[color=#c98b2c][b]WARNING //[/b] ${inlineBbcode(trimmed.replace(/^!warning\s+/i, ''))}[/color]`;
      if (/^!status\s+/i.test(trimmed)) return `[color=#78ad8a][b]STATUS //[/b] ${inlineBbcode(trimmed.replace(/^!status\s+/i, ''))}[/color]`;
      if (/^-\s+/.test(trimmed)) return `[b]•[/b] ${inlineBbcode(trimmed.replace(/^-\s+/, ''))}`;
      return inlineBbcode(line);
    }).join('\n');
  }

  function inlinePreview(value) {
    return app.util.escape(value).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  }

  function bodyToPreview(value) {
    const blocks = [];
    let paragraph = [];
    const flush = () => {
      if (!paragraph.length) return;
      blocks.push(`<p>${paragraph.map(inlinePreview).join('<br>')}</p>`);
      paragraph = [];
    };
    String(value || '').replace(/\r/g, '').split('\n').forEach(line => {
      const trimmed = line.trim();
      if (!trimmed) { flush(); return; }
      if (trimmed.startsWith('## ')) { flush(); blocks.push(`<h3>${inlinePreview(trimmed.slice(3))}</h3>`); return; }
      if (/^!warning\s+/i.test(trimmed)) { flush(); blocks.push(`<div class="forum-preview-callout warning"><strong>WARNING //</strong> ${inlinePreview(trimmed.replace(/^!warning\s+/i, ''))}</div>`); return; }
      if (/^!status\s+/i.test(trimmed)) { flush(); blocks.push(`<div class="forum-preview-callout status"><strong>STATUS //</strong> ${inlinePreview(trimmed.replace(/^!status\s+/i, ''))}</div>`); return; }
      if (/^-\s+/.test(trimmed)) { flush(); blocks.push(`<div class="forum-preview-bullet"><b>•</b><span>${inlinePreview(trimmed.replace(/^-\s+/, ''))}</span></div>`); return; }
      paragraph.push(line);
    });
    flush();
    return blocks.join('');
  }

  // Resolve the date on each render/export instead of storing an automatic
  // date in the draft. Explicit RP dates remain valid historical overrides.
  function todaySystemDate() {
    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    // Discovery's RP calendar follows local day/month with 2026 = 836.
    const siriusYear = now.getFullYear() - 1190;
    return `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${siriusYear}`;
  }

  function systemDateOverride(state) {
    const value = String(state?.systemDate || '').trim();
    return value.toUpperCase() === 'UNSET' ? '' : value;
  }

  function refreshSystemDate() {
    const input = document.getElementById('commsSystemDate');
    if (!input) return;
    const today = todaySystemDate();
    if (input.placeholder === today) return;
    input.placeholder = today;
    if (!systemDateOverride(app.state.comms)) {
      renderPreview();
      renderBbcode();
    }
  }

  function transmission(state) {
    const sender = app.storage.resolveSender(state);
    const template = app.template(state.templateKey);
    const classification = state.classification || template.classification;
    const systemDate = systemDateOverride(state) || todaySystemDate();
    const field = (name, fallback) => String(state[name] || '').trim() || fallback;
    return {
      sender, subject: field('subject', 'UNTITLED CORRESPONDENCE'),
      documentLine: [template.documentLabel, template.officeLabel].filter(Boolean).join(' · '),
      salutation: resolvedSalutation(state),
      closing: field('closing', template.closing),
      stamp: `SECURE TRANSMISSION · ${classification} · SYSTEM TIME: ${systemDate}`,
      footerMotto: field('footerMotto', app.config.forum.footerMotto),
      details: [
        ['FROM', sender.name],
        ['TO', field('recipient', 'UNSPECIFIED RECIPIENT')],
        ['ISSUED AT', field('location', 'Resolution Heavy Works, New London')],
        ['SECURITY', field('encryption', template.encryption || '—'), 'encrypted']
      ]
    };
  }

  function buildBbcode(state = app.state.comms) {
    const f = app.config.forum;
    const { sender, subject, documentLine, salutation, closing, stamp, footerMotto, details } = transmission(state);
    const body = [salutation, bodyToBbcode(state.message, f.brandColor)].filter(Boolean).join('\n\n');
    const rows = details.map(([label, value, kind]) => {
      const paddedLabel = label.padEnd(9).replaceAll(' ', '\u00a0');
      return `[b][color=${f.brandColor}]${paddedLabel}[/color][/b][color=${f.lineColor}] │ [/color][color=${kind === 'encrypted' ? f.blueColor : f.steelColor}]${value}[/color]`;
    }).join('[br]');
    const role = sender.title ? `[br][font=Georgia][size=small][color=${f.steelColor}]${sender.title}[/color][/size][/font]` : '';
    const organisation = sender.organisation ? `[br][font=Consolas][size=small][color=${f.blueColor}]${sender.organisation}[/color][/size][/font]` : '';

    return `[align=center][img=${f.logoWidth}x${f.logoHeight}]${f.logoUrl}[/img][br][font=Consolas][size=small][color=${f.mutedColor}]${f.locationLine}[/color][/size][/font][br][br][font=Georgia][size=x-large][b][color=${f.brandColor}]${subject}[/color][/b][/size][/font][br][font=Consolas][size=small][color=${f.blueColor}]${documentLine}[/color][/size][/font][/align]

[hrc]${f.lineColor}[/hrc]
[pi amount=12][align=left][font=Consolas][size=small]${rows}[/size][br][size=x-small][color=${f.mutedColor}]${stamp}[/color][/size][/font][/align][/pi]
[hrc]${f.brandColor}[/hrc]

[pi amount=12][font=Georgia][size=large][color=${f.textColor}]

${body}

[/color][/size][/font][/pi]

[pi amount=12][align=right][font=Georgia][i][color=${f.steelColor}]${closing}[/color][/i][/font][br][size=x-large][font=Georgia][i][color=${f.brandColor}]${sender.name}[/color][/i][/font][/size]${role}${organisation}[/align][/pi]

[align=center][img]${f.footerUrl}[/img][br][font=Georgia][size=large][i][color=${f.brandColor}]${footerMotto}[/color][/i][/size][/font][/align]`;
  }

  function renderPreview(state = app.state.comms) {
    const target = document.getElementById('forumLivePreview');
    if (!target || !state) return;
    const f = app.config.forum;
    const { sender, subject, documentLine, salutation, closing, stamp, footerMotto, details } = transmission(state);
    const esc = app.util.escape;
    const hasRecipient = Boolean(String(state.recipient || '').trim());
    target.style.setProperty('--forum-brass', f.brandColor);
    target.style.setProperty('--forum-rule', f.lineColor);
    target.style.setProperty('--forum-steel', f.steelColor);
    target.style.setProperty('--forum-muted', f.mutedColor);
    target.style.setProperty('--forum-blue', f.blueColor);
    target.style.setProperty('--forum-text', f.textColor);
    target.innerHTML = `
      <header class="forum-preview-identity">
        <img class="forum-preview-header-art" src="${esc(f.previewLogoUrl)}" width="${f.logoWidth}" height="${f.logoHeight}" alt="Resolution Heavy Works" loading="lazy" />
        <div class="forum-preview-place">${esc(f.locationLine)}</div>
        <h3 class="forum-preview-subject">${esc(subject)}</h3>
        <div class="forum-preview-document">${esc(documentLine)}</div>
      </header>
      <div class="forum-preview-routing">
        <dl class="forum-preview-meta">
          ${details.map(([label, value, kind]) => {
            const content = label === 'TO'
              ? `<button type="button" class="forum-preview-recipient" data-edit-forum-recipient aria-controls="commsRecipient" aria-label="${hasRecipient ? esc(value + ', edit recipient') : 'Add recipient'}"><span>${hasRecipient ? esc(value) : 'Add recipient'}</span><span aria-hidden="true">✎</span></button>`
              : `<span>${esc(value)}</span>`;
            return `<dt>${label}</dt><dd${kind === 'encrypted' ? ' class="encryption"' : ''}><span aria-hidden="true">│</span>${content}</dd>`;
          }).join('')}
        </dl>
        <div class="forum-preview-stamp">${esc(stamp)}</div>
      </div>
      <div class="forum-preview-body">${salutation ? `<p class="forum-preview-salutation">${esc(salutation)}</p>` : ''}${String(state.message || '').trim() ? bodyToPreview(state.message) : '<span class="preview-placeholder">AWAITING CORRESPONDENCE BODY</span>'}</div>
      <div class="forum-preview-signature">
        <em>${esc(closing)}</em><strong>${esc(sender.name)}</strong>
        ${sender.title ? `<small>${esc(sender.title)}</small>` : ''}
        ${sender.organisation ? `<span>${esc(sender.organisation)}</span>` : ''}
      </div>
      <div class="forum-preview-footer">
        <img class="forum-preview-footer-art" src="${esc(f.previewFooterUrl)}" width="360" height="120" alt="" loading="lazy" />
        <div class="forum-preview-motto">${esc(footerMotto)}</div>
      </div>`;
    app.rendered?.('forum-preview');
  }

  function renderBbcode() {
    const output = document.getElementById('forumBbcodeOutput');
    if (output) output.value = buildBbcode(app.state.comms);
  }

  function refreshSenderSelect() {
    const select = document.getElementById('commsSender');
    if (!select) return;
    const current = app.state.comms?.senderKey || app.config.senders[0].key;
    select.innerHTML = senderOptions(current).html;
    select.value = [...select.options].some(option => option.value === current) ? current : app.config.senders[0].key;
  }

  function renderSignature() {
    const target = document.getElementById('v40SignatureAuto');
    const wrap = document.getElementById('customSenderWrap');
    const custom = app.state.comms?.senderKey === '__custom__';
    if (wrap) wrap.hidden = !custom;
    const saveSender = document.getElementById('saveSenderBtn');
    if (saveSender) saveSender.hidden = !custom;
    if (!target) return;
    const sender = app.storage.resolveSender(app.state.comms);
    target.innerHTML = `<small>AUTO SIGNATURE</small><strong>${app.util.escape(custom ? 'CUSTOM SENDER' : sender.name)}</strong><span>${app.util.escape(custom ? 'NAME + ROLE COME FROM THE CUSTOM FIELDS' : (sender.title || 'NO ROLE REGISTERED'))}</span>`;
  }

  function renderWorkflowStatus() {
    const target = document.getElementById('commsWorkflowStatus');
    const count = document.getElementById('commsMessageCount');
    const state = app.state.comms;
    if (!state) return;
    const sender = app.storage.resolveSender(state);
    const checks = [
      ['SENDER', Boolean(String(sender.name || '').trim())],
      ['RECIPIENT', Boolean(String(state.recipient || '').trim())],
      ['SUBJECT', Boolean(String(state.subject || '').trim())],
      ['MESSAGE', Boolean(String(state.message || '').trim())]
    ];
    if (target) {
      const missing = checks.filter(([, ok]) => !ok).map(([label]) => label.toLowerCase());
      const compact = missing.length ? `Missing: ${missing.join(', ')}` : 'Ready for the forum';
      target.innerHTML = `<div class="comms-readiness-compact">${compact}</div><div class="comms-workflow-score"><small>TRANSMISSION READINESS</small><strong>${checks.length - missing.length} / ${checks.length} READY</strong></div>${checks.map(([label, ok]) => `<span data-ready="${ok ? 'true' : 'false'}"><i aria-hidden="true"></i>${label}</span>`).join('')}`;
    }
    if (count) count.textContent = `${String(state.message || '').length.toLocaleString('de-DE')} CHARACTERS`;
  }

  function renderDocumentSummary() {
    const target = document.getElementById('v40DocumentControlSummary');
    if (!target) return;
    const template = app.template(app.state.comms.templateKey);
    const classification = app.state.comms.classification || template.classification;
    target.textContent = `${template.label} // ${classification}`;
    target.style.setProperty('--classification-color', app.classificationColor(classification));
  }

  function renderForm() {
    const state = app.state.comms;
    if (!state) return;
    refreshSenderSelect();
    const map = {
      commsTemplate: state.templateKey, commsClassification: state.classification, customSenderName: state.customSenderName,
      commsSignatureTitle: state.signatureTitle, commsRecipient: state.recipient, commsLocation: state.location,
      commsEncryption: state.encryption, commsSubject: state.subject, commsMessage: state.message,
      commsSystemDate: systemDateOverride(state), commsDraftName: state.draftName, commsFooterMotto: state.footerMotto
    };
    Object.entries(map).forEach(([id, value]) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; });
    const dateInput = document.getElementById('commsSystemDate');
    if (dateInput) dateInput.placeholder = todaySystemDate();
    setPresetControl('commsClosing', 'commsClosingCustom', state.closing, app.config.closings);
    setPresetControl('commsSalutation', 'commsSalutationCustom', state.salutation, app.config.salutations);
    const subject = document.getElementById('commsSubject');
    const description = document.getElementById('templateDescription');
    const template = app.template(state.templateKey);
    if (subject) subject.placeholder = template.subjectPlaceholder;
    if (description) description.textContent = template.description;
    renderSignature();
    renderDocumentSummary();
    renderWorkflowStatus();
    renderPreview();
    renderBbcode();
  }

  function readForm() {
    const value = id => document.getElementById(id)?.value ?? '';
    const state = app.storage.normalizeState({
      ...app.state.comms,
      templateKey: value('commsTemplate'),
      senderKey: value('commsSender'),
      customSenderName: value('customSenderName'),
      signatureTitle: value('commsSignatureTitle'),
      recipient: value('commsRecipient'),
      location: value('commsLocation'),
      encryption: value('commsEncryption'),
      classification: value('commsClassification'),
      salutation: resolvePresetControl('commsSalutation', 'commsSalutationCustom'),
      subject: value('commsSubject'),
      message: value('commsMessage'),
      closing: resolvePresetControl('commsClosing', 'commsClosingCustom'),
      systemDate: value('commsSystemDate'),
      draftName: value('commsDraftName'),
      footerMotto: value('commsFooterMotto')
    });
    return app.storage.snapshotSender(state);
  }

  function syncFromForm() {
    app.state.comms = readForm();
    renderSignature();
    renderDocumentSummary();
    renderWorkflowStatus();
    renderPreview();
    renderBbcode();
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(app.storage.saveCurrent, 320);
  }

  function applyTemplate(nextKey) {
    const previous = app.template(app.state.comms?.templateKey);
    const state = readForm();
    const next = app.template(nextKey);
    state.templateKey = next.key;
    if (!state.recipient.trim() || state.recipient === previous.recipient) state.recipient = next.recipient || '';
    if (!state.encryption.trim() || state.encryption === previous.encryption) state.encryption = next.encryption || '';
    state.classification = next.classification;
    state.salutation = next.salutation;
    state.closing = next.closing;
    app.state.comms = state;
    renderForm();
    app.storage.saveCurrent();
  }

  function applySender(key) {
    const state = readForm();
    state.senderKey = key;
    if (key === '__custom__') {
      state.customSenderName = '';
      state.signatureTitle = '';
    } else {
      const sender = app.storage.senderByKey(key);
      if (sender) {
        state.location = sender.location || state.location;
        state.signatureTitle = sender.title || '';
        state.senderSnapshotName = sender.name || '';
        state.senderSnapshotTitle = sender.title || '';
      }
    }
    app.state.comms = state;
    renderForm();
    app.storage.saveCurrent();
    if (key === '__custom__') setTimeout(() => document.getElementById('customSenderName')?.focus(), 0);
  }

  function saveCustomSender() {
    const state = readForm();
    const name = state.customSenderName.trim();
    if (!name) { app.notify('ENTER A SENDER NAME FIRST', 'warn'); return; }
    const profile = app.storage.upsertSender({
      name,
      title: state.signatureTitle.trim(),
      organisation: '',
      location: state.location.trim(),
      encryption: state.encryption.trim()
    });
    if (!profile) { app.notify('SENDER COULD NOT BE SAVED // CHECK LOCAL STORAGE', 'warn'); return; }
    state.senderKey = profile.key;
    state.senderSnapshotName = profile.name;
    state.senderSnapshotTitle = profile.title;
    app.state.comms = state;
    renderForm();
    renderSenderRegistry();
    app.storage.saveCurrent();
    app.notify('LOCAL SENDER PROFILE SAVED');
  }

  function saveDraft() {
    app.state.comms = readForm();
    const name = app.storage.saveDraft(app.state.comms, app.state.comms.draftName);
    if (!name) { app.notify('DRAFT COULD NOT BE SAVED // CURRENT TEXT KEPT IN EDITOR', 'warn'); return; }
    renderDrafts();
    renderForm();
    app.notify(`DRAFT SAVED // ${name.toUpperCase()}`);
  }

  function loadDraft(id) {
    const draft = app.state.drafts.find(entry => entry.id === id);
    if (!draft) return;
    app.state.comms = app.storage.normalizeState(draft.state);
    app.storage.snapshotSender(app.state.comms);
    renderForm();
    app.storage.saveCurrent();
    app.navigate('comms', 'forum');
    app.notify(`DRAFT LOADED // ${draft.name.toUpperCase()}`);
  }

  function renderDrafts() {
    const target = document.getElementById('commsDraftList');
    if (!target) return;
    const sorted = app.state.drafts.slice().sort((a, b) => b.updatedAt - a.updatedAt);
    const count = document.getElementById('commsDraftCount');
    const latest = document.getElementById('commsDraftLatest');
    if (count) count.textContent = String(sorted.length);
    if (latest) latest.textContent = sorted.length ? new Date(sorted[0].updatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '—';
    if (!app.state.drafts.length) {
      target.innerHTML = '<div class="comms-empty-state">NO NAMED DRAFTS IN LOCAL CACHE<small>CURRENT TEXT REMAINS IN THE COMPOSER</small></div>';
      return;
    }
    target.innerHTML = sorted.map(draft => {
      const sender = app.storage.resolveSender(draft.state);
      const date = new Date(draft.updatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
      return `<article class="comms-draft-card"><div><strong>${app.util.escape(draft.name)}</strong><small>${app.util.escape(sender.name)} // ${app.util.escape(draft.state.subject || 'NO SUBJECT')} // ${app.util.escape(date)}</small></div><div class="comms-draft-actions"><button type="button" data-load-draft="${app.util.escape(draft.id)}">LOAD IN COMPOSER</button><button type="button" class="danger" data-delete-draft="${app.util.escape(draft.id)}">DELETE</button></div></article>`;
    }).join('');
  }

  function renderSenderRegistry() {
    const target = document.getElementById('v40SenderRegistry');
    if (!target) return;
    const profiles = [
      ...app.config.senders.map(sender => ({ ...sender, source: 'BUILT-IN' })),
      ...app.state.localSenders.map(sender => ({ ...sender, source: 'LOCAL' }))
    ];
    const activeKey = app.state.comms?.senderKey;
    target.innerHTML = profiles.map(sender => {
      const active = sender.key === activeKey;
      return `<article class="sender-registry-card${active ? ' active' : ''}"><div class="sender-registry-head"><div><small>${sender.source}</small><strong>${app.util.escape(sender.name)}</strong></div><span>${active ? 'ACTIVE PROFILE' : sender.source === 'LOCAL' ? 'LOCAL CACHE' : 'RHW REGISTRY'}</span></div><dl><div><dt>ROLE</dt><dd>${app.util.escape(sender.title || '—')}</dd></div></dl><details class="sender-details"><summary>Organisation, location &amp; cipher</summary><dl><div><dt>ORGANISATION</dt><dd>${app.util.escape(sender.organisation || '—')}</dd></div><div><dt>LOCATION</dt><dd>${app.util.escape(sender.location || '—')}</dd></div><div><dt>DEFAULT CIPHER</dt><dd>${app.util.escape(sender.encryption || '—')}</dd></div></dl></details><div class="sender-registry-actions"><button type="button" data-use-sender="${app.util.escape(sender.key)}"${active ? ' disabled' : ''}>${active ? 'ACTIVE IN COMPOSER' : 'USE IN COMPOSER'}</button>${sender.source === 'LOCAL' ? `<button type="button" data-edit-sender="${app.util.escape(sender.key)}">EDIT</button><button type="button" class="danger" data-remove-sender="${app.util.escape(sender.key)}">REMOVE</button>` : ''}</div></article>`;
    }).join('');
  }

  function showForumSurface(surface) {
    refreshSystemDate();
    const view = ['write', 'preview', 'bbcode'].includes(surface) ? surface : 'write';
    if (window.matchMedia('(max-width: 760px)').matches && app.mobileUi?.setForumView) {
      app.mobileUi.setForumView(view);
      document.getElementById('commsMobileViewSwitch')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const target = view === 'write' ? document.getElementById('commsComposerPanel') : view === 'preview' ? document.querySelector('.preview-panel') : document.querySelector('.bbcode-panel');
    if (view === 'bbcode' && target?.classList.contains('v40-collapsed')) document.getElementById('toggleBbcodePanelBtn')?.click();
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function copyForumBbcode() {
    syncFromForm();
    const copied = await app.util.copy(buildBbcode());
    app.notify(copied ? 'BB CODE COPIED TO CLIPBOARD' : 'COPY FAILED', copied ? 'good' : 'warn');
  }

  function openSenderEditor(key = null) {
    const form = document.getElementById('v40SenderEditor');
    if (!form) return;
    const sender = key ? app.state.localSenders.find(entry => entry.key === key) : null;
    app.state.editingSenderKey = sender?.key || null;
    form.hidden = false;
    document.getElementById('v40SenderEditorTitle').textContent = sender ? `EDIT // ${sender.name.toUpperCase()}` : 'NEW SENDER PROFILE';
    document.getElementById('v40SenderEditName').value = sender?.name || '';
    document.getElementById('v40SenderEditTitle').value = sender?.title || '';
    document.getElementById('v40SenderEditOrganisation').value = sender?.organisation || '';
    document.getElementById('v40SenderEditLocation').value = sender?.location || 'Resolution Heavy Works, New London';
    document.getElementById('v40SenderEditCipher').value = sender?.encryption || app.generateCipher('formal');
    form.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }

  function closeSenderEditor() {
    app.state.editingSenderKey = null;
    const form = document.getElementById('v40SenderEditor');
    if (form) form.hidden = true;
  }

  function saveSenderEditor(event) {
    event.preventDefault();
    const name = document.getElementById('v40SenderEditName')?.value.trim();
    if (!name) { app.notify('ENTER A SENDER NAME FIRST', 'warn'); return; }
    const profile = app.storage.upsertSender({
      name,
      title: document.getElementById('v40SenderEditTitle')?.value.trim() || '',
      organisation: document.getElementById('v40SenderEditOrganisation')?.value.trim() || '',
      location: document.getElementById('v40SenderEditLocation')?.value.trim() || '',
      encryption: document.getElementById('v40SenderEditCipher')?.value.trim() || ''
    }, app.state.editingSenderKey);
    if (!profile) { app.notify('SENDER COULD NOT BE SAVED // CHECK LOCAL STORAGE', 'warn'); return; }
    if (app.state.comms?.senderKey === profile.key) {
      app.state.comms.senderSnapshotName = profile.name;
      app.state.comms.senderSnapshotTitle = profile.title;
      app.state.comms.signatureTitle = profile.title;
      app.state.comms.location = profile.location || app.state.comms.location;
      app.storage.saveCurrent();
    }
    closeSenderEditor();
    refreshSenderSelect();
    renderSenderRegistry();
    renderForm();
    app.notify(`SENDER SAVED // ${profile.name.toUpperCase()}`);
  }

  function insertFormat(kind) {
    const area = document.getElementById('commsMessage');
    if (!area) return;
    const start = area.selectionStart ?? area.value.length;
    const end = area.selectionEnd ?? start;
    const selected = area.value.slice(start, end);
    const lineStart = area.value.lastIndexOf('\n', start - 1) + 1;
    let before = '', after = '', replaceStart = start, replaceEnd = end;
    if (kind === 'bold') { before = '**'; after = '**'; }
    else {
      replaceStart = lineStart;
      const prefix = { heading: '## ', status: '!status ', warning: '!warning ', list: '- ' }[kind] || '';
      if (area.value.slice(lineStart, start).trim()) before = `\n${prefix}`;
      else before = prefix;
    }
    const inserted = before + selected + after;
    area.setRangeText(inserted, replaceStart, replaceEnd, 'end');
    area.focus();
    syncFromForm();
  }

  function bindForum() {
    const form = document.getElementById('commsForm');
    if (!form) return;
    form.addEventListener('input', event => {
      if (['commsTemplate', 'commsSender', 'commsClassification', 'commsClosing', 'commsSalutation'].includes(event.target.id)) return;
      syncFromForm();
    });
    document.getElementById('forumLivePreview')?.addEventListener('click', event => {
      if (!event.target.closest('[data-edit-forum-recipient]')) return;
      if (window.matchMedia('(max-width: 760px)').matches) app.mobileUi?.setForumView('write');
      const recipient = document.getElementById('commsRecipient');
      recipient.scrollIntoView({ block: 'center', behavior: 'instant' });
      recipient.focus({ preventScroll: true });
    });
    document.getElementById('commsTemplate')?.addEventListener('change', event => applyTemplate(event.target.value));
    document.getElementById('commsSender')?.addEventListener('change', event => applySender(event.target.value));
    document.getElementById('commsClassification')?.addEventListener('change', syncFromForm);
    document.getElementById('commsClosing')?.addEventListener('change', event => {
      const custom = document.getElementById('commsClosingCustom');
      if (custom) custom.hidden = event.target.value !== '__custom__';
      if (!custom?.hidden) custom.focus();
      syncFromForm();
    });
    document.getElementById('commsSalutation')?.addEventListener('change', event => {
      const custom = document.getElementById('commsSalutationCustom');
      if (custom) custom.hidden = event.target.value !== '__custom__';
      if (!custom?.hidden) custom.focus();
      syncFromForm();
    });
    document.getElementById('randomizeCipherBtn')?.addEventListener('click', () => {
      document.getElementById('commsEncryption').value = app.generateCipher(document.getElementById('commsTemplate')?.value);
      syncFromForm();
      app.notify('NEW CIPHER DESIGNATION ISSUED');
    });
    document.querySelectorAll('[data-forum-tool]').forEach(button => button.addEventListener('click', () => app.navigate('comms', button.dataset.forumTool)));
    document.querySelector('.comms-editor-toolbar')?.addEventListener('click', event => {
      const button = event.target.closest('[data-format]');
      if (button) insertFormat(button.dataset.format);
    });
    document.getElementById('copyBbcodeBtn')?.addEventListener('click', copyForumBbcode);
    document.querySelector('[data-copy-forum-bbcode]')?.addEventListener('click', copyForumBbcode);
    document.querySelectorAll('[data-comms-surface]').forEach(button => button.addEventListener('click', () => showForumSurface(button.dataset.commsSurface)));
    document.getElementById('saveDraftBtn')?.addEventListener('click', saveDraft);
    document.getElementById('saveSenderBtn')?.addEventListener('click', saveCustomSender);
    document.getElementById('newTransmissionBtn')?.addEventListener('click', () => {
      if ((app.state.comms?.message || app.state.comms?.subject) && !window.confirm('Start a new transmission? The current transmission is autosaved.')) return;
      app.state.comms = app.storage.defaultState();
      renderForm();
      app.storage.saveCurrent();
      app.notify('NEW TRANSMISSION INITIALIZED');
    });
  }

  function bindDrafts() {
    document.querySelector('.draft-transfer-jump')?.addEventListener('click', () => {
      const transfer = document.getElementById('rhwTransferCenter');
      transfer.focus({ preventScroll: true });
      transfer.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
    document.getElementById('commsDraftList')?.addEventListener('click', event => {
      const load = event.target.closest('[data-load-draft]');
      const remove = event.target.closest('[data-delete-draft]');
      if (load) loadDraft(load.dataset.loadDraft);
      if (remove) {
        const draft = app.state.drafts.find(entry => entry.id === remove.dataset.deleteDraft);
        if (draft && window.confirm(`Delete draft “${draft.name}” from this browser?`)) {
          if (!app.storage.deleteDraft(draft.id)) { app.notify('DRAFT COULD NOT BE REMOVED // CHECK LOCAL STORAGE', 'warn'); return; }
          renderDrafts();
          app.notify('DRAFT REMOVED', 'warn');
        }
      }
    });
    document.getElementById('shareCommsCacheBtn')?.addEventListener('click', async () => {
      if (app.transferCenter?.shareBackup) await app.transferCenter.shareBackup();
      else app.notify('SHARE MODULE NOT READY // USE DOWNLOAD BACKUP', 'warn');
    });
    document.getElementById('exportCommsCacheBtn')?.addEventListener('click', () => {
      if (app.transferCenter?.downloadBackup) {
        app.transferCenter.downloadBackup();
        return;
      }
      const payload = app.storage.exportPayload();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `rhw-comms-cache-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      app.notify('LOCAL CACHE EXPORTED');
    });
    document.getElementById('importCommsCacheBtn')?.addEventListener('click', () => document.getElementById('importCommsCacheInput')?.click());
    document.getElementById('importCommsCacheInput')?.addEventListener('change', async event => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      if (!file) return;
      try {
        if (app.transferCenter?.previewFile) {
          await app.transferCenter.previewFile(file);
          return;
        }
        const result = app.storage.importPayload(JSON.parse(await file.text()));
        renderDrafts(); renderSenderRegistry(); renderForm();
        app.notify(`CACHE MERGED // ${result.drafts} DRAFTS // ${result.senders} LOCAL SENDERS`);
      } catch (error) {
        app.notify(`CACHE IMPORT FAILED // ${String(error?.message || 'INVALID FILE').toUpperCase()}`, 'danger');
      } finally { input.value = ''; }
    });
  }

  function bindSenders() {
    document.getElementById('v40SenderRegistry')?.addEventListener('click', event => {
      const use = event.target.closest('[data-use-sender]');
      const edit = event.target.closest('[data-edit-sender]');
      const remove = event.target.closest('[data-remove-sender]');
      if (use) { applySender(use.dataset.useSender); app.navigate('comms', 'forum'); app.notify('SENDER ACTIVE'); }
      if (edit) openSenderEditor(edit.dataset.editSender);
      if (remove) {
        const sender = app.state.localSenders.find(entry => entry.key === remove.dataset.removeSender);
        if (sender && window.confirm(`Remove local sender profile “${sender.name}”? Existing drafts keep a sender snapshot.`)) {
          if (!app.storage.removeSender(sender.key)) { app.notify('SENDER COULD NOT BE REMOVED // CHECK LOCAL STORAGE', 'warn'); return; }
          if (app.state.comms?.senderKey === sender.key) {
            const fallback = app.config.senders[0];
            app.state.comms.senderKey = fallback.key;
            app.state.comms.senderSnapshotName = fallback.name;
            app.state.comms.senderSnapshotTitle = fallback.title || '';
            app.state.comms.signatureTitle = fallback.title || '';
            app.state.comms.location = fallback.location || app.state.comms.location;
            app.storage.saveCurrent();
          }
          renderSenderRegistry(); renderForm();
          app.notify('LOCAL SENDER PROFILE REMOVED', 'warn');
        }
      }
    });
    document.getElementById('v40CreateSenderBtn')?.addEventListener('click', () => openSenderEditor());
    document.getElementById('v40SenderEditorCancel')?.addEventListener('click', closeSenderEditor);
    document.getElementById('v40SenderEditor')?.addEventListener('submit', saveSenderEditor);
  }

  function activate(node, { updateRoute = true } = {}) {
    const valid = NODES.some(([key]) => key === node) ? node : 'forum';
    app.state.commsNode = valid;
    app.store.set(app.config.storageKeys.commsNode, valid);
    document.body.dataset.commsNode = valid;
    document.querySelectorAll('[data-comms-panel]').forEach(panel => { panel.hidden = panel.dataset.commsPanel !== valid; });
    document.querySelectorAll('button[data-comms-node]').forEach(button => {
      const active = button.dataset.commsNode === valid;
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
      if (active) requestAnimationFrame(() => button.scrollIntoView?.({ block: 'nearest', inline: 'center' }));
    });
    const copy = HEADING[valid] || HEADING.forum;
    const title = document.getElementById('commsWorkspaceTitle');
    const subtitle = document.getElementById('commsWorkspaceSubtitle');
    if (title) title.textContent = copy[0];
    if (subtitle) subtitle.textContent = copy[1];
    if (valid === 'forum') refreshSystemDate();
    if (valid === 'drafts') renderDrafts();
    if (valid === 'senders') renderSenderRegistry();
    if (app.state.activeWorkspace === 'comms') {
      app.setActiveNode(`COMMS / ${valid.toUpperCase()}`);
      if (updateRoute) app.route.write('comms', valid);
    }
    app.lifecycle.emit('forum:activated', { node: valid });
  }

  function init() {
    const workspace = document.getElementById('workspaceComms');
    if (!workspace || document.getElementById('commsNodeNav')) return;
    workspace.innerHTML = workspaceMarkup();
    workspace.querySelector('#commsNodeNav')?.addEventListener('click', event => {
      const button = event.target.closest('[data-comms-node]');
      if (button) app.navigate('comms', button.dataset.commsNode);
    });
    bindForum(); bindDrafts(); bindSenders();
    window.addEventListener('focus', refreshSystemDate);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshSystemDate(); });
    renderForm(); renderDrafts(); renderSenderRegistry();
    app.lifecycle.emit('forum:ready');
  }

  app.comms = { init, activate, syncFromForm, renderForm, renderPreview, renderDrafts, renderSenderRegistry, buildBbcode, resolvedSalutation, nodes: NODES };
})();
