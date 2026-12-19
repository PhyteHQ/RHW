#!/usr/bin/env python3
"""Browser workflow checks for the shipped RHW route manifest."""
from __future__ import annotations

import json, shutil, subprocess, time

import smoke_v40_base as base

MOBILE_WIDTHS = (360, 390, 412, 430)


def test_boot_failure(cdp, frame_id, origin):
    bootstrap = base.safe((base.ROOT / "js/00-bootstrap.js").read_text(encoding="utf-8"))
    build_info = base.safe((base.ROOT / "js/build-info.js").read_text(encoding="utf-8"))
    markup = f"""<!doctype html><html><head><meta charset="utf-8"></head><body>
    <script>window.__RHW_BOOTSTRAP_TEST__={{failAsset:'./js/rhw-workspaces.js'}};</script>
    <script>{build_info}</script><script>{bootstrap}</script></body></html>"""
    base.load_document(cdp, frame_id, markup, origin)
    end = time.time() + 3
    result = {}
    while time.time() < end:
        result = base.ev(cdp, "({error:document.documentElement.dataset.rhwBootError||'',asset:document.documentElement.dataset.rhwBootAsset||'',text:document.getElementById('rhwBootFailure')?.textContent||'',retry:!!document.querySelector('#rhwBootFailure button')})")
        if result.get("error") == "true":
            break
        time.sleep(.05)
    if result.get("error") != "true" or result.get("asset") != "./js/rhw-workspaces.js" or "COULD NOT START" not in result.get("text", "") or not result.get("retry"):
        raise RuntimeError(f"Visible bootstrap failure UI missing: {result}")
    print("V4.0.2 + PR2 smoke passed: visible bootstrap failure + retry")


def test_mobile_layout(cdp, workspace, node):
    failures = []
    try:
        for width in MOBILE_WIDTHS:
            cdp.call("Emulation.setDeviceMetricsOverride", {
                "width": width, "height": 820, "deviceScaleFactor": 1, "mobile": True,
            })
            time.sleep(.04)
            result = base.ev(cdp, "(()=>{const html=document.documentElement,body=document.body;return{inner:window.innerWidth,html:html.scrollWidth,body:body?.scrollWidth||0,focus:[...document.querySelectorAll('button,input,select,textarea,a[href]')].filter(x=>{const r=x.getBoundingClientRect();return r.width>0&&r.height>0&&r.right>window.innerWidth+2}).slice(0,5).map(x=>x.id||x.className||x.tagName)}})()")
            overflow = max(result.get("html", 0), result.get("body", 0)) - result.get("inner", width)
            if overflow > 2:
                failures.append({"width": width, "overflow": overflow, "elements": result.get("focus", [])})
    finally:
        cdp.call("Emulation.clearDeviceMetricsOverride")
    if failures:
        raise RuntimeError(f"Mobile horizontal overflow {workspace}/{node}: {failures}")


def test_mobile_forum_controls(cdp):
    cdp.call("Emulation.setDeviceMetricsOverride", {
        "width": 390, "height": 820, "deviceScaleFactor": 1, "mobile": True,
    })
    try:
        time.sleep(.08)
        result = base.ev(cdp, """(()=>{
          const visible=element=>{const style=getComputedStyle(element),rect=element.getBoundingClientRect();return style.display!=='none'&&style.visibility!=='hidden'&&rect.width>0&&rect.height>0};
          const controls=document.getElementById('commsMobileViewSwitch');
          const dock=document.querySelector('.app-tabs');
          const context=document.getElementById('appContextNavSlot');
          if(!controls||!RHWV4.mobileUi)return{error:'mobile controls missing'};
          commsSubject.value='RHW MOBILE UI TEST';
          commsMessage.value='Mobile composer and forum BBCode remain synchronized.';
          [commsSubject,commsMessage].forEach(input=>input.dispatchEvent(new Event('input',{bubbles:true})));
          RHWV4.mobileUi.setForumView('preview');
          const preview={
            composer:visible(commsComposerPanel),
            panel:visible(document.querySelector('.preview-panel')),
            text:forumLivePreview.textContent
          };
          RHWV4.mobileUi.setForumView('bbcode');
          const bbcode={
            panel:visible(document.querySelector('.bbcode-panel')),
            output:visible(forumBbcodeOutput),
            value:forumBbcodeOutput.value
          };
          const touch=[...document.querySelectorAll('.rhw-app-nav button,.comms-mobile-view-switch button')]
            .filter(visible).map(element=>({name:element.textContent.trim(),height:element.getBoundingClientRect().height}))
            .filter(item=>item.height<43.5);
          document.querySelector('.app-tabs [data-workspace="operations"]')?.click();
          const operations=document.body.dataset.workspace;
          document.querySelector('.app-tabs [data-workspace="comms"]')?.click();
          const comms=document.body.dataset.workspace;
          RHWV4.mobileUi.setForumView('write');
          return{
            mode:document.documentElement.dataset.rhwMobileUi,
            dock:{position:getComputedStyle(rhwAppNav).position,height:rhwAppNav.getBoundingClientRect().height,
              atBottom:Math.abs(rhwAppNav.getBoundingClientRect().bottom-innerHeight)<2},
            context:{position:getComputedStyle(context).position,height:context.getBoundingClientRect().height},
            preview,bbcode,touch,operations,comms,
            activeView:document.body.dataset.commsMobileView
          };
        })()""")
    finally:
        cdp.call("Emulation.clearDeviceMetricsOverride")
    if result.get("error") or result.get("mode") != "true" or result.get("dock", {}).get("position") != "fixed" or not result["dock"]["atBottom"] or not 47.5 <= result.get("dock", {}).get("height", 0) <= 60:
        raise RuntimeError(f"Mobile workspace dock failed: {result}")
    if result.get("context", {}).get("position") == "sticky" or result.get("touch") or result.get("operations") != "operations" or result.get("comms") != "comms":
        raise RuntimeError(f"Mobile navigation / touch targets failed: {result}")
    preview, bbcode = result.get("preview", {}), result.get("bbcode", {})
    if preview.get("composer") or not preview.get("panel") or "RHW MOBILE UI TEST" not in preview.get("text", ""):
        raise RuntimeError(f"Mobile forum preview lens failed: {result}")
    if not bbcode.get("panel") or not bbcode.get("output") or "RHW MOBILE UI TEST" not in bbcode.get("value", "") or "Mobile composer and forum BBCode remain synchronized." not in bbcode.get("value", ""):
        raise RuntimeError(f"Mobile BBCode lens synchronization failed: {result}")
    if result.get("activeView") != "write":
        raise RuntimeError(f"Mobile forum view state failed: {result}")
    print("V4.0.2 + PR2 smoke passed: thumb dock + WRITE / PREVIEW / BB CODE synchronization")


def test_pr3_comms_workflow(cdp, workspace, node):
    if workspace != "comms":
        return
    cdp.call("Emulation.setDeviceMetricsOverride", {
        "width": 390, "height": 820, "deviceScaleFactor": 1, "mobile": True,
    })
    try:
        time.sleep(.08)
        if node == "forum":
            result = base.ev(cdp, """(()=>{
              const fire=input=>input.dispatchEvent(new Event('input',{bubbles:true}));
              const visible=element=>{const style=getComputedStyle(element),rect=element.getBoundingClientRect();return style.display!=='none'&&style.visibility!=='hidden'&&rect.width>0&&rect.height>0};
              commsRecipient.value='Bretonia Admiralty';fire(commsRecipient);
              commsSubject.value='Dockyard readiness confirmation';fire(commsSubject);
              commsMessage.value='## Production readiness\\n**Heavy Works** reports full output.\\n!WARNING Restricted gantry access.\\n!STATUS All lines operational.\\n- Hull plating ready';fire(commsMessage);
              commsDraftName.value='PR3 COMMS workflow smoke';fire(commsDraftName);
              const readiness=commsWorkflowStatus.querySelector('.comms-readiness-compact').textContent;
              const countCopy=()=>[...document.querySelectorAll('#copyBbcodeBtn,#copyBbcodePreviewBtn,[data-copy-forum-bbcode]')].filter(visible).length;
              const writeCopy=countCopy();
              const sameRow=Math.abs(commsSender.getBoundingClientRect().top-commsRecipient.getBoundingClientRect().top)<1;
              const subjectBox=commsSubject.getBoundingClientRect(),messageBox=commsMessage.getBoundingClientRect();
              const hasWritingSpace=messageBox.top>=subjectBox.bottom&&Math.abs(subjectBox.width-messageBox.width)<2;
              document.querySelector('[data-comms-surface="preview"]').click();
              const preview={
                active:document.body.dataset.commsMobileView,
                heading:document.querySelector('.forum-preview-body h3')?.textContent||'',
                warning:document.querySelector('.forum-preview-callout.warning')?.textContent||'',
                status:document.querySelector('.forum-preview-callout.status')?.textContent||'',
                bullets:document.querySelectorAll('.forum-preview-bullet').length,
                copies:countCopy()
              };
              document.querySelector('.preview-panel [data-comms-surface="bbcode"]').click();
              const code=forumBbcodeOutput.value;
              const bbcode={
                active:document.body.dataset.commsMobileView,
                heading:code.includes('Production readiness'),
                bold:code.includes('[b]Heavy Works[/b]'),
                warning:code.includes('[color=#c98b2c][b]WARNING //[/b] Restricted gantry access.[/color]'),
                status:code.includes('[color=#78ad8a][b]STATUS //[/b] All lines operational.[/color]'),
                bullet:code.includes('[b]•[/b] Hull plating ready'),
                recipient:code.includes('Bretonia Admiralty'),
                subject:code.includes('Dockyard readiness confirmation'),
                copies:countCopy()
              };
              RHWV4.mobileUi.setForumView('write');
              saveDraftBtn.click();
              document.querySelector('[data-comms-node="drafts"]').click();
              const card=[...document.querySelectorAll('.comms-draft-card')].find(item=>item.textContent.includes('PR3 COMMS workflow smoke'));
              const load=card?.querySelector('[data-load-draft]');
              const draft={
                count:Number(commsDraftCount.textContent),
                found:Boolean(card),
                loadHeight:load?.getBoundingClientRect().height||0,
                latest:commsDraftLatest.textContent
              };
              load?.click();
              draft.restored=commsSubject.value==='Dockyard readiness confirmation'&&commsRecipient.value==='Bretonia Admiralty';
              const app=RHWV4,previous=app.state.comms;
              commsSender.value=app.config.senders[0].key;commsSender.dispatchEvent(new Event('change',{bubbles:true}));
              const builtInTitle=app.storage.resolveSender().title;
              commsSender.value='__custom__';commsSender.dispatchEvent(new Event('change',{bubbles:true}));
              customSenderName.value='Custom Test Sender';fire(customSenderName);
              const customSender=app.comms.buildBbcode().includes('Custom Test Sender')&&!!builtInTitle
                &&!app.comms.buildBbcode().includes(builtInTitle)&&commsSignatureTitle.value==='';
              app.state.comms=previous;app.comms.renderForm();
              const touch=[...document.querySelectorAll('.comms-mobile-view-switch button,.comms-surface-actions button,.comms-actions button')]
                .filter(visible).map(element=>element.getBoundingClientRect().height);
              return{readiness,preview,bbcode,writeCopy,sameRow,hasWritingSpace,draft,customSender,touch,hash:location.hash,overflow:document.documentElement.scrollWidth-window.innerWidth};
            })()""")
            if result.get("readiness") != "Ready for the forum" or result.get("preview", {}).get("active") != "preview" or result.get("preview", {}).get("heading") != "Production readiness" or result.get("preview", {}).get("bullets") != 1 or not result.get("sameRow") or not result.get("hasWritingSpace"):
                raise RuntimeError(f"PR3 COMMS write/preview workflow failed: {result}")
            if [result.get('writeCopy'),result['preview'].get('copies'),result['bbcode'].get('copies')] != [1,1,1]:
                raise RuntimeError(f"Forum must show one copy action per mobile view: {result}")
            if not all(result.get("bbcode", {}).values()) or result.get("bbcode", {}).get("active") != "bbcode":
                raise RuntimeError(f"PR3 COMMS preview/BBCode parity failed: {result}")
            if not result.get("customSender"):
                raise RuntimeError(f"A custom sender with an empty title inherited a role: {result}")
            draft = result.get("draft", {})
            if draft.get("count", 0) < 1 or not draft.get("found") or draft.get("loadHeight", 0) < 43.5 or draft.get("latest") == "—" or not draft.get("restored") or result.get("hash") != "#comms/forum":
                raise RuntimeError(f"PR3 COMMS named draft resume failed: {result}")
            if result.get("overflow", 0) > 2 or any(height < 43.5 for height in result.get("touch", [])):
                raise RuntimeError(f"PR3 COMMS mobile touch/overflow failed: {result}")
            print("PR3 smoke passed: COMMS readiness → preview → BBCode + named draft resume")
        elif node == "drafts":
            result = base.ev(cdp, "({summary:!!document.querySelector('.comms-archive-summary'),count:!!document.getElementById('commsDraftCount'),latest:!!document.getElementById('commsDraftLatest')})")
            if not all(result.values()):
                raise RuntimeError(f"PR3 COMMS draft archive summary failed: {result}")
        elif node == "senders":
            result = base.ev(cdp, """(()=>{
              const active=document.querySelector('.sender-registry-card.active');
              const create=document.getElementById('v40CreateSenderBtn');
              create?.click();
              const editor=document.getElementById('v40SenderEditor');
              const controls=[...editor.querySelectorAll('button,input')].filter(element=>{const r=element.getBoundingClientRect();return r.width>0&&r.height>0}).map(element=>element.getBoundingClientRect().height);
              const editorVisible=!editor.hidden;
              v40SenderEditorCancel.click();
              return{active:!!active,badge:active?.querySelector('.sender-registry-head span')?.textContent||'',disabled:active?.querySelector('[data-use-sender]')?.disabled||false,createHeight:create?.getBoundingClientRect().height||0,editor:editorVisible,controls};
            })()""")
            if not result.get("active") or result.get("badge") != "ACTIVE PROFILE" or not result.get("disabled") or result.get("createHeight", 0) < 43.5 or not result.get("editor") or any(height < 43.5 for height in result.get("controls", [])):
                raise RuntimeError(f"PR3 COMMS sender registry/editor failed: {result}")
            print("PR3 smoke passed: active sender registry + touch-ready local editor")
    finally:
        cdp.call("Emulation.clearDeviceMetricsOverride")


def test_backup_and_storage(cdp):
    result = base.ev(cdp, """(()=>{
      const app=RHWV4,k=app.config.storageKeys;
      const {getItem,setItem,removeItem}=Storage.prototype;
      const memory=new Map();
      Storage.prototype.getItem=function(key){return this===localStorage ? memory.get(key)??null : getItem.call(this,key);};
      Storage.prototype.setItem=function(key,value){if(this===localStorage)memory.set(key,value);else setItem.call(this,key,value);};
      Storage.prototype.removeItem=function(key){if(this===localStorage)memory.delete(key);else removeItem.call(this,key);};
      try{
        app.store.set(k.newswireManagerDraft,{entries:[{category:'security',tone:'warn',tag:'RECOVERY TEST',message:'DURABLE LOCAL DRAFT'}]});
        app.store.set(k.calculatorPriceProfiles,[{id:'pr1-profile',name:'PR1 Market',prices:{steel:1234},updatedAt:42}]);
        app.store.set(k.shipyardPlanner,{target:'dunkirk',quantity:3});
        app.store.set(k.productionOrders,[{id:'backup-order',productId:'dsy_br_battleship_package',recipeId:'ship_assembly_dsy_br_battleship',quantity:2,affiliationId:'br_m_grp',priority:'high',productName:'Backup Hull',createdAt:42,updatedAt:42}]);
        app.store.set(k.activeWorkspace,'comms');
        app.store.set(k.commsMobileView,'preview');
        const payload=app.storage.exportPayload();
        memory.clear();
        const imported=app.storage.importPayload(payload);
        const restoredDraft=app.store.get(k.newswireManagerDraft,null);
        const legacy={format:'rhw-webapp-local-cache',version:1,current:payload.current,drafts:[],localSenders:[]};
        const legacyResult=app.storage.importPayload(legacy);
        app.reportStorageFailure('Smoke test','pr1-smoke',new Error('EXPECTED'));
        const warning={shown:document.documentElement.dataset.rhwStorageError==='true',button:!!document.querySelector('#rhwStorageWarning button')};
        app.clearStorageWarning();
        return{
          version:payload.version,
          profile:app.store.get(k.calculatorPriceProfiles,[])[0]?.name||'',
          planner:app.store.get(k.shipyardPlanner,null),
          orders:app.legacyArchive.snapshot(),
          draft:restoredDraft?.entries?.some(entry=>entry.tag==='RECOVERY TEST')||false,
          mobileView:app.store.get(k.commsMobileView,''),
          imported,legacy:legacyResult,warning
        };
      }catch(error){
        return{error:String(error?.stack||error)};
      }finally{
        app.clearStorageWarning();
        Object.assign(Storage.prototype,{getItem,setItem,removeItem});
      }
    })()""")
    if result.get("error") or result.get("version") != 5 or result.get("profile") != "PR1 Market" or result.get("planner", {}).get("quantity") != 3 or len(result.get("orders", [])) != 1 or result.get("orders", [{}])[0].get("productName") != "Backup Hull" or not result.get("draft") or result.get("mobileView") != "preview" or not all(result.get("warning", {}).values()) or "legacy" not in result:
        raise RuntimeError(f"V4 local backup / storage warning failed: {result}")
    print("V4.0.2 + PR9 smoke passed: V4 backup with production orders, V1 import, durable Newswire draft, storage warning")

def test_v402(cdp, workspace, node):
    if (workspace, node) == ("command", "inventory"):
        states = base.ev(cdp, "(()=>{const f=(verified,stale)=>{window.hasVerifiedTelemetry=()=>verified;dataIsStale=stale;lastSyncError='';lastLoaded=verified?new Date():null;RHWV4.command.updateOverview();RHWV4.accessibility.sync();return [v40OverviewTelemetryState.textContent.trim(),v40OverviewTelemetryState.dataset.state]};return{live:f(true,false),cache:f(true,true),offline:f(false,false)}})()")
        if states != {"live": ["LIVE TELEMETRY", "live"], "cache": ["CACHE TELEMETRY", "stale"], "offline": ["AWAITING VERIFIED TELEMETRY", "offline"]}:
            raise RuntimeError(f"V4.0.2 telemetry truth-state failed: {states}")
        cache = base.ev(cdp, """(()=>{
          lastLoaded=null;lastSyncError='test outage';renderOverview();
          const rows=[...document.querySelectorAll('#inventoryStatusPanel .overview-stock-row')]
            .filter(row=>row.querySelector('.overview-row-qty'));
          return{retired:!document.getElementById('newswirePanel')&&!document.getElementById('newswireFilter'),
            navigation:!!document.querySelector('#rhwAppNav .app-tabs'),
            unknown:rows.length===13&&rows.filter(row=>row.closest('#baseProductionList')).length===3
              &&rows.some(row=>row.classList.contains('overview-hydro-card')&&row.querySelector('.inventory-production-link')?.textContent.trim()==='Food Rations'&&!row.querySelector('select,details,.hydro-planning'))
              &&rows.every(row=>row.classList.contains('alert-waiting')
              &&row.querySelector('.overview-row-qty').textContent.trim()==='–'
              &&row.querySelector('.overview-item-copy')?.textContent.trim()
              &&!row.querySelector('[role="meter"]'))&&shipStockCount.textContent.trim()==='—'};
        })()""")
        if cache != {"retired": True, "navigation": True, "unknown": True}:
            raise RuntimeError(f"No-cache stock / navigation without Newswire failed: {cache}")
    elif workspace == "operations":
        labels = base.ev(cdp, "(()=>{RHWV4.accessibility.sync();return [...document.querySelectorAll('[data-material-price]')].map(x=>x.getAttribute('aria-label')||'')})()")
        if not labels or any(not label.strip() for label in labels):
            raise RuntimeError(f"V4.0.2 calculator accessibility labels failed: {labels}")


def test_qol_profiles(cdp):
    mounted = base.ev(cdp, "({panel:!!document.getElementById('opsPriceProfiles'),priceProfiles:!!RHWV4.priceProfiles,plannerKey:!!RHWV4.config.storageKeys.shipyardPlanner,profileKey:!!RHWV4.config.storageKeys.calculatorPriceProfiles})")
    if not all(mounted.values()):
        raise RuntimeError(f"QoL calculator mounts missing: {mounted}")
    result = base.ev(cdp, "(()=>{try{const key=RHWV4.config.storageKeys.calculatorPriceProfiles,baseGet=RHWV4.store.get.bind(RHWV4.store),baseSet=RHWV4.store.set.bind(RHWV4.store);let memory=[];RHWV4.store.get=(k,f)=>k===key?memory:baseGet(k,f);RHWV4.store.set=(k,v)=>{if(k===key){memory=v;return true}return baseSet(k,v)};const inputs=[...document.querySelectorAll('[data-material-price]')],name=document.getElementById('opsPriceProfileName'),save=document.getElementById('opsPriceProfileSave'),select=document.getElementById('opsPriceProfileSelect'),load=document.getElementById('opsPriceProfileLoad');if(!name||!save||!select||!load)return{error:'profile controls missing'};inputs.forEach((i,n)=>{i.value=String(1200+n);i.dispatchEvent(new Event('input',{bubbles:true}))});name.value='Smoke Market';save.click();const saved=RHWV4.priceProfiles.profiles().find(p=>p.name==='Smoke Market');inputs.forEach(i=>{i.value='';i.dispatchEvent(new Event('input',{bubbles:true}))});select.value=saved?.id||'';select.dispatchEvent(new Event('change',{bubbles:true}));load.click();const restored=inputs.map(i=>i.value);RHWV4.store.get=baseGet;RHWV4.store.set=baseSet;return{saved:!!saved,restored,count:inputs.length}}catch(e){return{error:String(e&&e.stack||e)}}})()")
    if not result.get("saved") or result.get("count", 0) <= 0 or any(not value for value in result.get("restored", [])):
        raise RuntimeError(f"Explicit price profile save/load failed: {result}")
    print("V4 interaction smoke passed: explicit Calculator price profiles")


def test_qol_shipyard(cdp):
    base.ev(cdp, "(()=>{window.hasVerifiedTelemetry=()=>true;window.stockFor=()=>50000;renderShipyardControl();return true;})()")
    time.sleep(.12)
    result = base.ev(cdp, """(()=>{
      const retired=!!document.getElementById('shipyardBuildPlanner');
      const grid=document.querySelector('#shipyardControl .shipyard-control-grid');
      const button=grid?.querySelector('.shipyard-plan-button');
      if(!button)return{ok:false,retired};
      const label=button.textContent;
      button.click();
      return{ok:true,retired,label,hash:location.hash,qty:document.getElementById('opsQuantity')?.value||'',ws:document.body.dataset.workspace};
    })()""")
    if not result.get("ok") or result.get("retired") or result.get("label") != "CALCULATE BUILD COST" or result.get("hash") != "#operations/calculator" or result.get("qty") != "1" or result.get("ws") != "operations":
        raise RuntimeError(f"Shipyard planner retirement / Calculator shortcut failed: {result}")
    print("V4 interaction smoke passed: Shipyard has no multi-hull planner; per-hull Calculator shortcut works")


def test_pr3_decision_ui(cdp, workspace, node):
    if (workspace, node) == ("command", "shipyard"):
        result = base.ev(cdp, """(()=>{
          window.hasVerifiedTelemetry=()=>true;
          window.stockFor=()=>50000;
          if(typeof renderShipyardControl==='function')renderShipyardControl();
          const strip=document.querySelector('.shipyard-decision-strip');
          const grid=document.querySelector('#shipyardControl .shipyard-control-grid');
          const planner=document.getElementById('shipyardBuildPlanner');
          return{
            metrics:strip?.querySelectorAll('.shipyard-decision-metric').length||0,
            labels:[...(strip?.querySelectorAll('small')||[])].map(x=>x.textContent.trim()),
            besideHull:strip?.previousElementSibling?.classList.contains('shipyard-hull-grid'),
            mobileLabels:[...document.querySelectorAll('.shipyard-material-row td')].every(x=>Boolean(x.dataset.label)),
            ships:document.querySelectorAll('[data-shipyard-select]').length,
            division:document.querySelector('[data-shipyard-division][aria-pressed="true"]')?.dataset.shipyardDivision,
            divisions:document.querySelectorAll('[data-shipyard-division]').length,
            plannerAbsent:!planner,stockSections:grid?.querySelectorAll('.shipyard-control-section').length||0
          };
        })()""")
        if result.get("metrics") != 3 or not result['labels'][0].endswith('IN STOCK') or result['labels'][1] != "MATERIAL FOR" or not result.get("besideHull") or result.get("ships") != {"naval":2,"mining":2,"civilian":5}.get(result.get("division")) or result.get("divisions") != 3 or not result.get("mobileLabels") or not result.get("plannerAbsent") or result.get("stockSections") != 2:
            raise RuntimeError(f"PR3 Shipyard decision UI failed: {result}")
        print("PR3 smoke passed: Shipyard readiness strip + stock and hull registry without planner")
    elif (workspace, node) == ("command", "production"):
        cdp.call("Emulation.setDeviceMetricsOverride", {
            "width": 390, "height": 820, "deviceScaleFactor": 1, "mobile": True,
        })
        try:
            result = base.ev(cdp, """(()=>{
              window.hasVerifiedTelemetry=()=>true;
              renderProductionModules();
              const tools=document.getElementById('productionModuleTools');
              const grid=document.getElementById('productionGrid');
              const visible=element=>{const style=getComputedStyle(element),rect=element.getBoundingClientRect();return !element.hidden&&style.display!=='none'&&rect.width>0&&rect.height>0};
              const all=tools?.querySelector('[data-production-filter="all"]');
              const blocked=tools?.querySelector('[data-production-filter="critical"]');
              const search=tools?.querySelector('#productionModuleSearch');
              if(!tools||!grid||!all||!blocked||!search)return{error:'production decision controls missing'};
              search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));
              const total=grid.querySelectorAll('.production-card').length;
              const grouped=()=>[...grid.querySelectorAll('[data-production-group]')].map(group=>[
                group.dataset.productionGroup,group.querySelectorAll('.production-card').length
              ]);
              const groups=grouped();
              blocked.click();
              const blockedStates=[...grid.querySelectorAll('.production-card')].filter(card=>!card.hidden).map(card=>card.dataset.productionState);
              const blockedCount=Number(blocked.querySelector('.production-filter-badge')?.textContent);
              all.click();
              search.value='Gold';search.dispatchEvent(new Event('input',{bubbles:true}));
              const searchProducts=[...grid.querySelectorAll('.production-card')].filter(card=>!card.hidden).map(card=>card.dataset.productionProduct);
              const searchGroups=[...grid.querySelectorAll('[data-production-group]:not([hidden])')].map(group=>group.dataset.productionGroup);
              const searchCount=Number(all.querySelector('.production-filter-badge')?.textContent);
              search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));
              const card=grid.querySelector('.production-card'),toggle=card?.querySelector('.production-card-toggle'),list=card?.querySelector('.recipe-list');
              const before={collapsed:card?.classList.contains('production-card-collapsed'),visible:Boolean(list?.getClientRects().length)};
              toggle?.click();
              const dialog=document.getElementById('rhwItemDetails');
              const after={expanded:dialog?.open,visible:Boolean(dialog?.querySelector('.recipe-list')?.getClientRects().length),aria:toggle?.getAttribute('aria-expanded')};
              dialog.close();
              const touch=[...tools.querySelectorAll('button,input'),...grid.querySelectorAll('.production-card-toggle')].filter(visible).map(x=>x.getBoundingClientRect().height);
              const verified=window.hasVerifiedTelemetry;
              window.hasVerifiedTelemetry=()=>false;renderProductionModules();
              tools.querySelector('[data-production-filter="waiting"]').click();
              const offline=[...grid.querySelectorAll('.production-card')].filter(visible);
              const offlineRecipes=offline.every(card=>card.querySelector('.production-input-table tbody tr')
                &&card.querySelector('.module-state').textContent==='Stock unknown'
                &&[...card.querySelectorAll('.production-stat strong')].every(node=>node.textContent==='–'));
              window.hasVerifiedTelemetry=verified;renderProductionModules();all.click();
              return{
                total,filters:tools.querySelectorAll('[data-production-filter]').length,
                blockedStates,blockedCount,searchProducts,searchCount,searchGroups,before,after,touch,groups,offline:offline.length,offlineRecipes,
                overflow:document.documentElement.scrollWidth-window.innerWidth
              };
            })()""")
        finally:
            cdp.call("Emulation.clearDeviceMetricsOverride")
        if result.get("error") or result.get("total") != 9 or result.get("filters") != 5 or any(state != "critical" for state in result.get("blockedStates", [])) or result.get("blockedCount") != len(result.get("blockedStates", [])):
            raise RuntimeError(f"PR3 Production filters failed: {result}")
        if result.get('groups') != [['exports', 3], ['smelter', 3], ['support', 3]] or result.get('offline') != result['total'] or not result.get('offlineRecipes'):
            raise RuntimeError(f"Production groups / offline recipes failed: {result}")
        if not result.get("searchProducts") or any("gold" not in product for product in result.get("searchProducts", [])) or result.get("searchCount") != len(result.get("searchProducts", [])) or result.get('searchGroups') != ['smelter']:
            raise RuntimeError(f"PR3 Production search failed: {result}")
        if not result.get("before", {}).get("collapsed") or result.get("before", {}).get("visible") or not result.get("after", {}).get("expanded") or not result.get("after", {}).get("visible") or result.get("after", {}).get("aria") != "true":
            raise RuntimeError(f"PR3 Production card details failed: {result}")
        if result.get("overflow", 0) > 2 or any(height < 43.5 for height in result.get("touch", [])):
            raise RuntimeError(f"PR3 Production mobile layout failed: {result}")
        print("PR3 smoke passed: Production filters + search + independent mobile details")



def test_pr3_calculator_ui(cdp, workspace, node):
    if (workspace, node) != ("operations", "calculator"):
        return
    for width in MOBILE_WIDTHS:
        cdp.call("Emulation.setDeviceMetricsOverride", {
            "width": width, "height": 820, "deviceScaleFactor": 1, "mobile": True,
        })
        try:
            result = base.ev(cdp, """(()=>{
              RHWV4.operations.renderCalculator();
              RHWV4.priceProfiles.ensureProfilePanel();
              const root=document.documentElement;
              const rows=[...document.querySelectorAll('.ops-material-row')];
              const prices=[...document.querySelectorAll('[data-material-price]')];
              prices.forEach((input,index)=>{
                input.value=String((index+1)*111);
                input.dispatchEvent(new Event('input',{bubbles:true}));
              });
              const visible=element=>{
                const style=getComputedStyle(element),rect=element.getBoundingClientRect();
                return style.display!=='none'&&rect.width>0&&rect.height>0;
              };
              const touch=[
                ...document.querySelectorAll('[data-ops-quantity],.ops-mobile-jumps button,.ops-mobile-quote-jump,.ops-profile-actions button,.ops-price-input')
              ].filter(visible).map(element=>element.getBoundingClientRect().height);
              const first=rows[0];
              const materialWrap=document.querySelector('.ops-material-table-wrap');
              const decision=document.querySelector('.ops-quote-summary');
              const profile=document.getElementById('opsPriceProfiles');
              const costPanel=document.querySelector('.ops-cost-panel');
              const coverage=document.getElementById('opsPriceCoverage')?.textContent.trim()||'';
              const sell=document.getElementById('opsSellUnit')?.textContent.trim()||'';
              const mirror=document.getElementById('opsMobileSellUnit')?.textContent.trim()||'';
              const summaryTop=parseFloat(getComputedStyle(decision).top);
              const scrollStart=window.scrollY;
              window.scrollBy({top:decision.getBoundingClientRect().top-summaryTop+100,behavior:'instant'});
              const staysVisible=Math.abs(decision.getBoundingClientRect().top-summaryTop)<=2;
              window.scrollTo({top:scrollStart,behavior:'instant'});
              return{
                recipes:RHWV4.operations.matchingRecipes('').length,
                rows:rows.length,
                rowDisplay:first?getComputedStyle(first).display:'',
                wrapOverflow:materialWrap?getComputedStyle(materialWrap).overflowX:'',
                decisionDisplay:decision?getComputedStyle(decision).display:'',
                decisionPosition:decision?getComputedStyle(decision).position:'',
                mirrors:decision?.querySelectorAll('strong').length||0,
                staysVisible,
                profileOrder:profile?getComputedStyle(profile).order:'',
                profileInCost:Boolean(profile&&costPanel&&costPanel.contains(profile)),
                touch,coverage,sell,mirror,
                jumpTargets:[...document.querySelectorAll('[data-ops-jump]')].every(button=>Boolean(document.getElementById(button.dataset.opsJump))),
                overflow:root.scrollWidth-window.innerWidth
              };
            })()""")
        finally:
            cdp.call("Emulation.clearDeviceMetricsOverride")
        if result.get("recipes") != base.CATALOG_COUNTS["recipeCount"] or result.get("rows", 0) <= 0:
            raise RuntimeError(f"PR3 Calculator catalog/material rows failed at {width}px: {result}")
        if result.get("rowDisplay") != "grid" or result.get("wrapOverflow") != "visible" or result.get("decisionDisplay") != "grid" or result.get("decisionPosition") != "sticky" or result.get("mirrors") != 3 or not result.get("staysVisible"):
            raise RuntimeError(f"PR3 Calculator mobile hierarchy failed at {width}px: {result}")
        if result.get("profileOrder") != "2" or not result.get("profileInCost") or not result.get("jumpTargets"):
            raise RuntimeError(f"PR3 Calculator mobile workflow failed at {width}px: {result}")
        if result.get("overflow", 0) > 2 or any(height < 43.5 for height in result.get("touch", [])):
            raise RuntimeError(f"PR3 Calculator overflow/touch target failed at {width}px: {result}")
        if not result.get("coverage", "").startswith(f'{result["rows"]} / {result["rows"]}') or result.get("sell") in ("", "—") or result.get("sell") != result.get("mirror"):
            raise RuntimeError(f"PR3 Calculator live quote mirror failed at {width}px: {result}")

    cdp.call("Emulation.setDeviceMetricsOverride", {
        "width": 768, "height": 900, "deviceScaleFactor": 1, "mobile": False,
    })
    try:
        tablet = base.ev(cdp, """(()=>{
          RHWV4.operations.renderCalculator();
          const root=document.documentElement,row=document.querySelector('.ops-material-row');
          return{overflow:root.scrollWidth-window.innerWidth,rowDisplay:row?getComputedStyle(row).display:''};
        })()""")
    finally:
        cdp.call("Emulation.clearDeviceMetricsOverride")
    if tablet.get("overflow", 0) > 2 or tablet.get("rowDisplay") != "table-row":
        raise RuntimeError(f"PR3 Calculator tablet layout failed: {tablet}")
    print("PR3 smoke passed: Calculator mobile cards + touch controls + live quote + tablet table")


def run_interactions(cdp, workspace, node):
    if (workspace, node) == ("command", "inventory"):
        base.test_status_sensor(cdp)
    elif (workspace, node) == ("command", "shipyard"):
        test_qol_shipyard(cdp)
    elif (workspace, node) == ("command", "production"):
        base.test_production_bridge(cdp)
    elif workspace == "operations":
        base.test_calculator(cdp)
        test_qol_profiles(cdp)
    elif (workspace, node) == ("comms", "forum"):
        base.test_comms(cdp)


def test_pr4_pwa(cdp, workspace, node):
    if (workspace, node) != ("command", "inventory"):
        return
    cdp.call("Emulation.setDeviceMetricsOverride", {
        "width": 390, "height": 820, "deviceScaleFactor": 1, "mobile": True,
    })
    try:
        result = base.ev(cdp, """(async()=>{
          const install=document.getElementById('rhwPwaInstallBtn');
          const appButton=document.getElementById('rhwDiagnosticsApp');
          const openApp=()=>{RHWV4.toolsNavigation.openTool('system');return appButton;};
          const panel=document.getElementById('rhwPwaPanel');
          const primary=document.getElementById('rhwPwaPrimary');
          const later=document.getElementById('rhwPwaClose');
          const offline=document.getElementById('rhwPwaOffline');
          openApp().click();
          Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
          RHWPWA.syncConnectionState();
          const snapshot={
            api:!!window.RHWPWA,
            inTools:!!appButton.closest('#rhwDiagnosticsPanel'),
            unavailable:install.hidden && install.getBoundingClientRect().height===0 && appButton.textContent==='APP STATUS'
              && panel.open && document.getElementById('rhwPwaTitle').textContent==='INSTALLATION UNAVAILABLE',
            network:document.documentElement.dataset.rhwNetwork,
            offlineVisible:!offline?.hidden,
            headerDisabled:!!document.getElementById('headerRefreshBtn')?.disabled,
            tableDisabled:!!document.getElementById('refreshBtn')?.disabled,
            overflow:document.documentElement.scrollWidth-window.innerWidth
          };
          delete navigator.onLine;
          RHWPWA.syncConnectionState();
          let legacyCalls=0;
          const event=new Event('beforeinstallprompt',{cancelable:true});
          event.prompt=()=>{
            legacyCalls++;
            return Promise.reject(new Error('EXPECTED PROMPT FAILURE'));
          };
          window.dispatchEvent(event);
          openApp();
          snapshot.installHeight=appButton.getBoundingClientRect().height;
          snapshot.lateOffer=event.defaultPrevented && !panel.open && install.hidden && appButton.textContent==='INSTALL APP';
          appButton.click();
          snapshot.oneTap=legacyCalls===1 && !panel.open;
          await Promise.resolve();
          snapshot.promptFailure=document.documentElement.dataset.rhwPwaInstall||'';
          snapshot.errorSheet=panel.open && primary.textContent==='CLOSE' && later.hidden
            && document.getElementById('rhwPwaTitle').textContent==='INSTALLATION COULD NOT START';
          primary.click();
          snapshot.closed=!panel.open && install.hidden && appButton.textContent==='APP STATUS';
          let nativeCalls=0;
          Object.defineProperty(navigator,'install',{configurable:true, value:()=>{
            nativeCalls++;
            return Promise.reject(new DOMException('Closed','AbortError'));
          }});
          RHWPWA.syncInstallState();
          snapshot.nativeReady=install.hidden && appButton.textContent==='INSTALL APP';
          openApp().click();
          await Promise.resolve();
          snapshot.nativeCancel=nativeCalls===1 && !panel.open && !appButton.disabled
            && document.documentElement.dataset.rhwPwaInstall==='dismissed';
          Object.defineProperty(navigator,'install',{configurable:true, value:undefined});
          RHWPWA.syncInstallState();
          openApp();
          snapshot.systemStatus=!appButton.hidden && appButton.textContent==='APP STATUS';
          appButton.click();
          snapshot.systemStatus=snapshot.systemStatus && panel.open
            && document.getElementById('rhwPwaTitle').textContent==='INSTALLATION UNAVAILABLE';
          primary.click();
          Object.defineProperty(navigator,'standalone',{configurable:true,value:true});
          RHWPWA.syncInstallState();
          RHWV4.toolsNavigation.openTool('system');
          snapshot.installed=install.hidden && appButton.textContent==='APP INSTALLED';
          appButton.click();
          snapshot.installedSheet=panel.open && document.getElementById('rhwPwaTitle').textContent==='RHW IS INSTALLED'
            && document.getElementById('rhwDiagnosticsPanel').hidden;
          primary.click();
          RHWPWA.announceUpdate({state:'installed'});
          snapshot.updateReady=!install.hidden && install.querySelector('span').textContent==='UPDATE'
            && appButton.textContent==='UPDATE APP' && !panel.open;
          install.click();
          snapshot.updateSheet=panel.open && primary.textContent==='UPDATE NOW';
          later.click();
          RHWPWA.state.updateWorker=null;
          delete navigator.standalone;
          RHWPWA.syncInstallState();
          return snapshot;
        })()""")
    finally:
        cdp.call("Emulation.clearDeviceMetricsOverride")
    if (not result.get("api") or result.get("installHeight", 0) < 43.5
            or not result.get("inTools")
            or result.get("network") != "offline"
            or not result.get("offlineVisible") or not result.get("headerDisabled")
            or not result.get("tableDisabled") or result.get("overflow", 0) > 2
            or not all(result.get(key) for key in ('unavailable', 'lateOffer', 'oneTap', 'errorSheet', 'closed',
                       'nativeReady', 'nativeCancel', 'systemStatus', 'installed', 'installedSheet', 'updateReady', 'updateSheet'))
            or result.get("promptFailure") != "prompt-failed"):
        raise RuntimeError(f"PR4 PWA mobile/install/offline state failed: {result}")
    print("PWA smoke passed: Tools app status, one-tap native install, visible updates and offline state")




def test_pr6_discovery_status(cdp, workspace, node):
    if (workspace, node) != ("operations", "calculator"):
        return
    cdp.call("Emulation.setDeviceMetricsOverride", {
        "width": 390, "height": 820, "deviceScaleFactor": 1, "mobile": True,
    })
    try:
        base.ev(cdp, "RHWV4.toolsNavigation.openTool('data')")
        result = base.ev(cdp, """(()=>{
          const panel=document.getElementById('discoveryDataStatus');
          const api=RHWV4.discoveryStatus;
          const visible=element=>{const style=getComputedStyle(element),rect=element.getBoundingClientRect();return style.display!=='none'&&style.visibility!=='hidden'&&rect.width>0&&rect.height>0};
          const controls=[...panel.querySelectorAll('button,a')].filter(visible).map(element=>({text:element.textContent.trim(),height:element.getBoundingClientRect().height}));
          const links=[...panel.querySelectorAll('a')].map(element=>element.href);
          return{
            api:!!api,panel:!!panel,failures:api?.selfTest?.()||[],text:panel?.textContent.replace(/\\s+/g,' ').trim()||'',
            controls,links,details:!!panel?.querySelector('.discovery-source-details'),
            counts:api?.state?.status?.catalog?.effective||{},autoMerge:api?.state?.status?.workflow?.autoMerge,
            overflow:document.documentElement.scrollWidth-window.innerWidth
          };
        })()""")
    finally:
        base.ev(cdp, "RHWV4.diagnostics.close()")
        cdp.call("Emulation.clearDeviceMetricsOverride")
    if not result.get("api") or not result.get("panel") or result.get("failures"):
        raise RuntimeError(f"PR6 Discovery status failed to mount: {result}")
    if f'{base.CATALOG_COUNTS["recipeCount"]} RECIPES' not in result.get("text", "") or f'{base.CATALOG_COUNTS["productCount"]} BUILD TARGETS' not in result.get("text", "") or "AUTO-MERGE DISABLED" not in result.get("text", ""):
        raise RuntimeError(f"PR6 Discovery provenance/status content failed: {result}")
    if result.get("autoMerge") is not False or not result.get("details") or len(result.get("controls", [])) != 4:
        raise RuntimeError(f"PR6 Discovery review controls failed: {result}")
    if any(control.get("height", 0) < 47.5 for control in result.get("controls", [])) or result.get("overflow", 0) > 2:
        raise RuntimeError(f"PR6 Discovery mobile controls/overflow failed: {result}")
    if not any("discovery-catalog-sync.yml" in link for link in result.get("links", [])) or not any("discovery-sync-report.md" in link for link in result.get("links", [])) or not any("compare/main...automation/discovery-catalog-sync" in link for link in result.get("links", [])):
        raise RuntimeError(f"PR6 Discovery workflow/report links failed: {result}")
    print("PR6 smoke passed: mobile Discovery provenance + sync controls + no-auto-merge policy")


def test_pr7_diagnostics(cdp, workspace, node):
    if (workspace, node) != ("command", "inventory"):
        return
    cdp.call("Emulation.setDeviceMetricsOverride", {
        "width": 390, "height": 820, "deviceScaleFactor": 1, "mobile": True,
    })
    try:
        result = base.ev(cdp, """(async()=>{
          const app=RHWV4,api=app.diagnostics;
          if(!api)return{error:'diagnostics API missing'};
          app.clearStorageWarning();
          const corruptKey='rhw-webapp-v4:pr7-corrupt-smoke';
          const memory=new Map([[corruptKey,'{broken-json']]);
          const storageAdapter={
            setItem:(key,value)=>memory.set(key,String(value)),
            getItem:key=>memory.has(key)?memory.get(key):null,
            removeItem:key=>memory.delete(key)
          };
          const recovered=app.recoverCorruptStorageEntry(corruptKey,'{broken-json',new SyntaxError('EXPECTED CORRUPT JSON'),storageAdapter);
          const recovery=app.state.storageRecoveries.at(-1);
          const backup=recovery?.backupKey?JSON.parse(storageAdapter.getItem(recovery.backupKey)||'null'):null;
          const storage={fallback:{safe:true},removed:storageAdapter.getItem(corruptKey)===null,recovered:recovered&&recovery?.recovered===true,backup:backup?.raw||'',warning:document.documentElement.dataset.rhwStorageError||''};

          const copyFalse=app.util.fallbackCopy('PR7 COPY FALLBACK TEST',null)===false;

          const privateMarker='PRIVATE-RHW-DRAFT-MUST-NOT-LEAK';
          const previousMessage=app.state.comms?.message||'';
          if(app.state.comms)app.state.comms.message=privateMarker;
          app.toolsNavigation.openTools();
          const opener=document.querySelector('[data-rhw-tool="system"]');
          const buttonHeight=opener.getBoundingClientRect().height;
          opener.click();
          const failures=api.runNow();
          const report=api.buildReport();
          if(app.state.comms)app.state.comms.message=previousMessage;
          const panel=document.getElementById('rhwDiagnosticsPanel');
          const visible=element=>{const style=getComputedStyle(element),rect=element.getBoundingClientRect();return style.display!=='none'&&style.visibility!=='hidden'&&rect.width>0&&rect.height>0};
          const controls=[...panel.querySelectorAll('button')].filter(visible).map(element=>({id:element.id,height:element.getBoundingClientRect().height}));
          const snapshot={
            api:!!api,button:!!opener,buttonHeight,
            open:!panel.hidden,cards:panel.querySelectorAll('.rhw-diagnostics-card').length,
            checks:api.collect().map(check=>check.key),failures,controls,storage,copyFalse,
            privacy:report.includes('PRIVACY: This report contains no drafts'),leaked:report.includes(privateMarker),
            overflow:document.documentElement.scrollWidth-window.innerWidth
          };
          api.close();
          return snapshot;
        })()""")
    finally:
        cdp.call("Emulation.clearDeviceMetricsOverride")
    if result.get("error") or not result.get("api") or not result.get("button") or result.get("buttonHeight", 0) < 43.5 or not result.get("open"):
        raise RuntimeError(f"PR7 diagnostics failed to mount: {result}")
    if result.get("cards") != 7 or len(result.get("checks", [])) != 7 or result.get("failures"):
        raise RuntimeError(f"PR7 diagnostics self-check failed: {result}")
    storage = result.get("storage", {})
    if storage.get("fallback") != {"safe": True} or not storage.get("removed") or not storage.get("recovered") or storage.get("backup") != "{broken-json" or storage.get("warning"):
        raise RuntimeError(f"PR7 corrupt local-cache recovery failed: {result}")
    if not result.get("copyFalse") or not result.get("privacy") or result.get("leaked"):
        raise RuntimeError(f"PR7 Clipboard/privacy truth-state failed: {result}")
    if result.get("overflow", 0) > 2 or any(control.get("height", 0) < 43.5 for control in result.get("controls", [])):
        raise RuntimeError(f"PR7 diagnostics mobile touch/overflow failed: {result}")
    print("PR7 smoke passed: mobile system check + private report + cache recovery + Clipboard truth-state")


def test_pr8_production_orders(cdp, workspace, node):
    """Legacy links redirect to the calculator; order data remains importable."""
    if (workspace, node) != ("operations", "calculator"):
        return
    result = base.ev(cdp, """(()=>{
      RHWV4.navigate('operations','orders');
      return {route:location.hash, node:RHWV4.state.operationsNode,
        orderPanel:!!document.querySelector('[data-operations-panel="orders"]'),
        addButton:!!document.getElementById('opsAddProductionOrder'),
        tools:!!document.querySelector('[data-rhw-tool="build-queue"]'),
        legacyImport:typeof RHWV4.legacyArchive.prepareImport==='function'};
    })()""")
    if result.get("route") != "#operations/calculator" or result.get("node") != "calculator" or result.get("orderPanel") or result.get("addButton") or result.get("tools") or not result.get("legacyImport"):
        raise RuntimeError(f"Retired order UI or legacy compatibility failed: {result}")
    print("Order retirement passed: no tracking controls, old links redirect, legacy import preserved")


def test_pr9_transfer_center(cdp, workspace, node):
    if (workspace, node) != ("comms", "drafts"):
        return
    result = base.ev(cdp, """(()=>{
      const app=RHWV4,clone=value=>JSON.parse(JSON.stringify(value));
      const {commsCurrent,commsDrafts,localSenders}=app.config.storageKeys;
      const original={current:clone(app.state.comms),drafts:clone(app.state.drafts),senders:clone(app.state.localSenders),
        disk:[commsCurrent,commsDrafts,localSenders].map(key=>[key,localStorage.getItem(key)])};
      window.__RHW_PR9_SMOKE_RESTORE__=original;
      try{
        const sender=app.storage.upsertSender({key:'pr9-smoke-sender',name:'PR9 LOCAL SENDER'});
        const subject=document.getElementById('commsSubject');
        if(subject)subject.value='PR9 LOCAL CURRENT';
        app.comms.syncFromForm();
        const payload=app.storage.exportPayload();
        payload.current.subject='PR9 REMOTE CURRENT';
        payload.localSenders.find(candidate=>candidate.key===sender.key).name='PR9 REMOTE SENDER';
        payload.drafts.push({id:'pr9-transfer-smoke',name:'PR9 REMOTE DRAFT',updatedAt:Date.now()+1000,state:app.storage.defaultState()});
        const inspection=app.transferCenter.previewPayload(payload,'rhw-pr9-smoke.json');
        const controls=[...document.querySelectorAll('#rhwTransferSectionList input')].map(input=>({
          key:input.value,checked:input.checked,mode:input.closest('.rhw-transfer-section')?.dataset.mode||''
        }));
        const save=Storage.prototype.setItem;
        const beforeAbort=localStorage.getItem(localSenders);
        let rolledBack;
        Storage.prototype.setItem=function(key,value){
          if(this===localStorage&&key===commsDrafts)throw new DOMException('Fixture quota exhaustion','QuotaExceededError');
          return save.call(this,key,value);
        };
        try{
          rolledBack=app.transferCenter.confirmImport()===false
            &&rhwTransferImportWarning.textContent.includes('NOTHING IMPORTED')
            &&localStorage.getItem(localSenders)===beforeAbort&&app.storage.senderByKey(sender.key).name===sender.name
            &&!app.state.drafts.some(draft=>draft.id==='pr9-transfer-smoke');
        }finally{Storage.prototype.setItem=save;app.clearStorageWarning();}
        const imported=app.transferCenter.confirmImport();
        const importWarning=document.getElementById('rhwTransferImportWarning')?.textContent||'';
        const merged=app.state.drafts.some(draft=>draft.id==='pr9-transfer-smoke');
        const currentKept=app.state.comms.subject==='PR9 LOCAL CURRENT';
        app.transferCenter.previewPayload(payload,'rhw-pr9-layout.json');
        const dialog=document.getElementById('rhwTransferDialog');
        const confirm=document.getElementById('rhwTransferConfirmBtn');
        const close=dialog?.querySelector('header [data-transfer-close]');
        confirm?.focus();confirm?.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true}));
        const forwardContained=dialog?.contains(document.activeElement);
        close?.focus();close?.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true}));
        const backwardContained=dialog?.contains(document.activeElement);
        return{
          api:!!app.transferCenter,inspection,controls,imported:!!imported,rolledBack,importWarning,merged,currentKept,
          dialogOpen:!document.getElementById('rhwTransferDialog')?.hidden,
          focusContained:Boolean(forwardContained&&backwardContained),
          privacy:(document.querySelector('.rhw-transfer-privacy')?.textContent||'').includes('PRIVATE FILE'),
          failures:app.transferCenter.selfTest()
        };
      }catch(error){return{error:String(error?.stack||error)}}
    })()""")
    layouts = []
    try:
        for width in MOBILE_WIDTHS:
            cdp.call("Emulation.setDeviceMetricsOverride", {
                "width": width, "height": 820, "deviceScaleFactor": 1, "mobile": True,
            })
            time.sleep(.04)
            layouts.append(base.ev(cdp, """(()=>{
              const sheet=document.querySelector('.rhw-transfer-sheet'),rect=sheet?.getBoundingClientRect();
              const visible=element=>{const style=getComputedStyle(element),box=element.getBoundingClientRect();return style.display!=='none'&&style.visibility!=='hidden'&&box.width>0&&box.height>0};
              return{
                width:innerWidth,
                overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth,rect?rect.right-innerWidth:0),
                controls:[...document.querySelectorAll('.rhw-transfer-sheet button,.rhw-transfer-section')].filter(visible).map(element=>element.getBoundingClientRect().height),
                bottomSheet:rect?Math.abs(rect.bottom-innerHeight)<2:false
              };
            })()"""))
    finally:
        cdp.call("Emulation.clearDeviceMetricsOverride")
        base.ev(cdp, """(()=>{
          document.querySelector('#rhwTransferDialog [data-transfer-close]')?.click();
          const original=window.__RHW_PR9_SMOKE_RESTORE__;
          if(original){
            RHWV4.state.comms=original.current;
            RHWV4.state.drafts=original.drafts;
            RHWV4.state.localSenders=original.senders;
            original.disk.forEach(([key,value])=>value===null?localStorage.removeItem(key):localStorage.setItem(key,value));
            RHWV4.comms.renderDrafts();RHWV4.comms.renderForm();
          }
          delete window.__RHW_PR9_SMOKE_RESTORE__;
          return true;
        })()""")
    merge_controls = [control for control in result.get("controls", []) if control.get("mode") == "merge"]
    replace_controls = [control for control in result.get("controls", []) if control.get("mode") == "replace"]
    if result.get("error") or not result.get("api") or result.get("failures") or not result.get("dialogOpen") or not result.get("focusContained") or not result.get("privacy"):
        raise RuntimeError(f"PR9 Transfer Center mount/privacy failed: {result}")
    if not merge_controls or not all(control.get("checked") for control in merge_controls) or not replace_controls or any(control.get("checked") for control in replace_controls):
        raise RuntimeError(f"PR9 safe import defaults failed: {result}")
    if not result.get("imported") or not result.get("rolledBack") or not result.get("merged") or not result.get("currentKept") or not result.get("inspection", {}).get("containsPrivateContent"):
        raise RuntimeError(f"PR9 reviewed selective import failed: {result}")
    if any(layout.get("overflow", 0) > 2 or not layout.get("bottomSheet") or any(height < 43.5 for height in layout.get("controls", [])) for layout in layouts):
        raise RuntimeError(f"PR9 mobile bottom-sheet/touch failed: {layouts}")
    print("PR9 smoke passed: private sharing UI + review defaults + selective merge + 360/390/412/430 bottom sheet")




def test_pr11_full_audit(cdp, workspace, node):
    if (workspace, node) != ("command", "inventory"):
        return
    cdp.call("Emulation.setDeviceMetricsOverride", {
        "width": 390, "height": 820, "deviceScaleFactor": 1, "mobile": True,
    })
    try:
        result = base.ev(cdp, """(async()=>{
          const app=RHWV4,api=app.fullAudit;
          if(!api)return{error:'Full App Audit API missing'};
          const results=await api.run();
          const totals=api.summary(results),report=api.buildReport(results);
          const route=results.find(item=>item.key==='routes');
          const privacy=report.includes('PRIVACY: This audit uses synthetic markers')&&!report.includes('PR11 PRIVATE USER MESSAGE');
          const opener=document.getElementById('rhwDiagnosticsBtn');
          opener.click();
          const expandedOpen=opener.getAttribute('aria-expanded');
          document.getElementById('rhwDiagnosticsClose')?.click();
          const expandedClosed=opener.getAttribute('aria-expanded');
          app.navigate('command','inventory');
          const status=document.getElementById('inventoryStatusTab'),manifest=document.getElementById('inventoryManifestTab');
          status.focus();
          status.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
          const tabs={
            statusIndex:status.tabIndex,manifestIndex:manifest.tabIndex,
            manifestSelected:manifest.getAttribute('aria-selected'),
            focused:document.activeElement===manifest,
            labelled:document.querySelector('[data-inventory-panel="manifest"]')?.getAttribute('aria-labelledby')||'',
            manifestVisible:!document.querySelector('[data-inventory-panel="manifest"]')?.hidden
          };
          app.navigate('command','inventory',{replace:true});
          return{
            totals,routeStatus:route?.status||'',routeTone:route?.tone||'',privacy,
            blocking:results.filter(item=>item.tone==='danger').map(item=>({key:item.key,status:item.status,detail:item.detail})),
            notices:results.filter(item=>item.tone==='warn').map(item=>({key:item.key,status:item.status,detail:item.detail})),
            expandedOpen,expandedClosed,tabs,
            metrics:{total:Number(rhwAuditTotal.textContent),pass:Number(rhwAuditPass.textContent),warn:Number(rhwAuditWarn.textContent),fail:Number(rhwAuditFail.textContent)},
            failures:api.selfTest(),overflow:document.documentElement.scrollWidth-window.innerWidth
          };
        })()""")
    finally:
        cdp.call("Emulation.clearDeviceMetricsOverride")
    if result.get("error") or result.get("failures") or result.get("totals", {}).get("fail") != 0:
        raise RuntimeError(f"PR11 Full App Audit blocking result: {result}")
    if result.get("routeStatus") != "9 MOUNTED" or result.get("routeTone") != "good" or not result.get("privacy"):
        raise RuntimeError(f"PR11 route/privacy audit failed: {result}")
    if result.get("metrics") != result.get("totals") or result.get("expandedOpen") != "true" or result.get("expandedClosed") != "false":
        raise RuntimeError(f"PR11 audit UI/state failed: {result}")
    tabs = result.get("tabs", {})
    if tabs.get("statusIndex") != -1 or tabs.get("manifestIndex") != 0 or tabs.get("manifestSelected") != "true" or not tabs.get("focused") or tabs.get("labelled") != "inventoryManifestTab" or not tabs.get("manifestVisible"):
        raise RuntimeError(f"PR11 Inventory keyboard/ARIA tabs failed: {result}")
    if result.get("overflow", 0) > 2:
        raise RuntimeError(f"PR11 audit mobile overflow failed: {result}")
    print("PR11 smoke passed: 15-part live audit + privacy boundary + SYS CHECK state + Inventory keyboard tabs")


def main():
    try:
        chrome, browser, port, folder, _log_path = base.launch()
    except Exception as exc:
        print(f"ERROR: {exc}")
        return 1
    print(f"V4.0.2 production smoke browser: {browser}")
    server = base.serve_inline_documents()
    origin = f"http://127.0.0.1:{server.server_port}"
    try:
        targets = json.loads(base.get(f"http://127.0.0.1:{port}/json/list", 3))
        page = next(item for item in targets if item.get("type") == "page")
        cdp = base.CDP(page["webSocketDebuggerUrl"])
        try:
            for method in ("Page.enable", "Runtime.enable", "Network.enable", "Log.enable"):
                cdp.call(method)
            cdp.call("Network.setBlockedURLs", {"urls": ["https://*"]})
            test_boot_failure(cdp, page["id"], origin)
            cdp.take_runtime_failures()
            for workspace, node in base.ROUTES:
                cdp.take_runtime_failures()
                base.load_document(cdp, page["id"], base.document(f"{workspace}/{node}"), origin)
                end = time.time() + 8
                snap = {}
                while time.time() < end:
                    snap = base.snapshot(cdp)
                    if snap.get("ready") in {"true", "false"}:
                        break
                    time.sleep(.1)
                key = {"command": "commandNode", "operations": "operationsNode", "pricecheck": "pricecheckNode", "comms": "commsNode"}[workspace]
                nav = {"command": "commandNodeNav", "operations": "operationsNodeNav", "pricecheck": "", "comms": "commsNodeNav"}[workspace]
                if snap.get("ready") != "true" or snap.get("error") == "true" or snap.get("workspace") != workspace or snap.get(key) != node or snap.get("mountedNav") != nav or snap.get("errors"):
                    raise RuntimeError(f"V4.0.2 production route failed {workspace}/{node}: {snap}")
                if snap.get("recipes") != base.CATALOG_COUNTS["recipeCount"] or snap.get("products") != base.CATALOG_COUNTS["productCount"]:
                    raise RuntimeError(f"V4.0.2 corrected catalog mismatch {workspace}/{node}: {snap}")
                title = base.ev(cdp, "document.title")
                if title != "RHW COMMAND":
                    raise RuntimeError(f"Browser title changed on {workspace}/{node}: {title}")
                test_v402(cdp, workspace, node)
                test_pr3_decision_ui(cdp, workspace, node)
                test_pr3_calculator_ui(cdp, workspace, node)
                test_pr3_comms_workflow(cdp, workspace, node)
                test_pr4_pwa(cdp, workspace, node)
                test_pr6_discovery_status(cdp, workspace, node)
                test_pr7_diagnostics(cdp, workspace, node)
                test_pr8_production_orders(cdp, workspace, node)
                test_pr9_transfer_center(cdp, workspace, node)
                test_pr11_full_audit(cdp, workspace, node)
                if (workspace, node) == ("comms", "forum"):
                    test_mobile_forum_controls(cdp)
                run_interactions(cdp, workspace, node)
                test_mobile_layout(cdp, workspace, node)
                cdp.call("Runtime.evaluate", {"expression": "void 0"})
                runtime_failures = [
                    failure for failure in cdp.take_runtime_failures()
                    if not ("TypeError: Failed to fetch" in failure and "fetchWithTimeout" in failure)
                ]
                if runtime_failures:
                    raise RuntimeError(f"Browser console/runtime errors {workspace}/{node}: {runtime_failures}")
                print(f"V4.0.2 + PR6 smoke passed: {workspace}/{node} (catalog validated; mobile 360/390/412/430)")
        finally:
            cdp.close()
    finally:
        server.shutdown()
        server.server_close()
        chrome.terminate()
        try:
            chrome.wait(timeout=3)
        except subprocess.TimeoutExpired:
            chrome.kill()
        shutil.rmtree(folder, ignore_errors=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
