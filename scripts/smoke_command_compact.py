#!/usr/bin/env python3
"""Focused mobile COMMAND hierarchy smoke for the compact 390px layout."""
from __future__ import annotations

import base64
import json
import time

import smoke_v40 as harness
import smoke_v40_base as base
import smoke_workflows  # noqa: F401



def main() -> int:
    try:
        chrome, browser, port, folder, _log_path = base.launch()
    except Exception as exc:
        print(f"ERROR: {exc}")
        return 1

    try:
        targets = json.loads(base.get(f"http://127.0.0.1:{port}/json/list", 3))
        page = next(item for item in targets if item.get("type") == "page")
        cdp = base.CDP(page["webSocketDebuggerUrl"])
        try:
            for method in ("Page.enable", "Runtime.enable", "Network.enable", "Log.enable"):
                cdp.call(method)
            cdp.call("Network.setBlockedURLs", {"urls": ["https://*", "http://*"]})
            cdp.call("Emulation.setDeviceMetricsOverride", {
                "width": 390, "height": 820, "deviceScaleFactor": 1, "mobile": True,
            })
            cdp.call("Page.navigate", {"url": "about:blank"})
            cdp.call("Page.setDocumentContent", {
                "frameId": page["id"],
                "html": base.document("command/inventory").replace('src="./assets/rhw-crest.png"', 'src="data:image/png;base64,' + base64.b64encode((base.ROOT / "assets/rhw-crest.png").read_bytes()).decode() + '"'),
            })

            end = time.time() + 9
            snap = {}
            while time.time() < end:
                snap = base.snapshot(cdp)
                if snap.get("ready") in {"true", "false"}:
                    break
                time.sleep(.1)
            if snap.get("ready") != "true" or snap.get("workspace") != "command" or snap.get("commandNode") != "inventory" or snap.get("errors"):
                raise RuntimeError(f"Compact COMMAND route did not boot: {snap}")

            time.sleep(.18)
            unavailable = base.ev(cdp, "({notice:!telemetryNotice.hidden,alerts:commandGlobalAlerts.hidden})")
            if not all(unavailable.values()):
                raise RuntimeError(f"Unknown stock should have one connection notice: {unavailable}")
            base.ev(cdp, """(()=>{
              lastLoaded=new Date();lastSyncError='';dataIsStale=false;isLoading=false;
              items=['Basic Alloy','Consumer Goods','Food Rations','Gold Ore','Niobium Ore'].map(name=>({name,quantity:0}));
              rhwBase={name:'Resolution Heavy Works',shop_items:items};
              rebuildItemCaches();renderAll();RHWV4.command.updateOverview();RHWV4.inventoryToolbar.syncAlerts();
              // Status subscribers coalesce onto the next animation frame.
              // Wait for that real UI update before filtering/focusing tabs.
              return new Promise(resolve=>{
                RHWV4.requestUiUpdate();
                requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)));
              });
            })()""")
            result = base.ev(cdp, """(()=>{
              const visible=el=>{
                if(!el)return false;
                const s=getComputedStyle(el),r=el.getBoundingClientRect();
                return s.display!=='none'&&s.visibility!=='hidden'&&s.opacity!=='0'&&r.width>0&&r.height>0;
              };
              const rect=el=>{
                const r=el?.getBoundingClientRect();
                return r?{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height}:{top:9999,bottom:9999,left:0,right:0,width:0,height:0};
              };
              const briefing=document.getElementById('commandBriefing');
              const briefingBeforeControls=rect(briefing).top<rect(document.getElementById('commandControlDeck')).top;
              const plan=document.getElementById('overviewPlan');
              const deferred=!plan.open && rect(plan).top>=rect(document.getElementById('reserveList')).bottom;
              document.getElementById('overviewQueueShortcut').click();
              const inlineTasksVisible=deferred && plan.open && document.activeElement===document.getElementById('overviewNextTitle')
                && visible(document.getElementById('overviewNextActions'));
              const tasksFirst=rect(document.getElementById('overviewNextActions')).top<rect(document.getElementById('overviewOperations')).top;
              const initialTasks=document.querySelectorAll('#overviewNextActions .command-priority-entry').length;
              const more=document.getElementById('overviewMoreTasks');
              more.click();
              const expandedTasks=document.querySelectorAll('#overviewNextActions .command-priority-entry').length;
              more.click();
              // The compact disclosure remains available in the detailed view.
              document.getElementById('inventoryManifestTab').click();
              const commandNav=document.getElementById('commandNodeNav');
              const shell=document.getElementById('rhwAppNav');
              const toolbar=document.getElementById('commandControlDeck');
              const modeNav=document.querySelector('.rhw-inventory-mode-nav');
              const commandButtons=[...commandNav?.querySelectorAll('[data-command-node]')||[]];
              const modeButtons=[...modeNav?.querySelectorAll('[data-inventory-view]')||[]];
              const all=document.querySelector('[data-command-focus-mode="all"]');
              const attention=document.querySelector('[data-command-focus-mode="attention"]');
              const alerts=document.getElementById('commandGlobalAlerts');
              const alertList=document.getElementById('v40PriorityList');
              const status=document.getElementById('inventoryStatusPanel');
              const manifest=document.getElementById('inventoryManifestPanel');
              const initial={
                selfFailures:RHWV4.inventoryToolbar?.selfTest?.()||[],
                briefingBeforeControls,inlineTasksVisible,tasksFirst,initialTasks,expandedTasks,
                commandCount:commandButtons.length,
                commandHeights:commandButtons.map(x=>rect(x).height),
                commandSingleRow:commandButtons.every(x=>Math.abs(rect(x).top-rect(commandButtons[0]).top)<1),
                commandLabelsFit:commandButtons.every(x=>x.scrollWidth<=x.clientWidth+1),
                toolbarHeight:rect(toolbar).height,
                modeCount:modeButtons.length,
                modeHeights:modeButtons.map(x=>rect(x).height),
                toolbar:modeNav?.parentElement===toolbar&&alerts?.parentElement===toolbar,
                separateContext:commandNav?.parentElement?.id==='appCommandNavSlot'&&shell.contains(commandNav),
                gap:modeNav&&commandNav?rect(modeNav).top-rect(commandNav).bottom:9999,
                shellBackground:getComputedStyle(shell||document.body).backgroundColor,
                modePosition:getComputedStyle(modeNav||document.body).position,
                allVisible:visible(all),allHidden:!!all?.hidden,
                attentionVisible:visible(attention),attentionState:document.body.dataset.commandFocus||'',
                alertCount:Number(alerts?.dataset.alertCount||0),alertVisible:visible(alerts),alertHeight:rect(alerts).height,
                alertListVisible:visible(alertList),alertExpanded:commandAlertToggle.getAttribute('aria-expanded'),
                statusVisible:visible(status),manifestVisible:visible(manifest),
                searchVisible:visible(document.getElementById('commandGlobalSearch')),
                searchName:document.getElementById('commandGlobalSearch')?.getAttribute('aria-label')||'',
                searchHeight:rect(document.getElementById('commandGlobalSearch')).height,
                overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-window.innerWidth,
                indexes:modeNav?.querySelectorAll('.rhw-subview-index').length||0
              };
              document.getElementById('commandAlertToggle')?.click();
              const detailsVisible=visible(document.getElementById('commandAlertDetails'));
              const details=rect(document.getElementById('commandAlertDetails')),deck=rect(toolbar);
              const disclosureFits=Math.abs(details.left-deck.left)<2&&Math.abs(details.right-deck.right)<2&&details.top>=deck.top&&details.bottom<=deck.bottom+1;
              const action=alertList?.querySelector('button');
              action?.focus();
              RHWV4.command.updateOverview();
              RHWV4.inventoryToolbar.syncAlerts();
              const stableDisclosure=visible(document.getElementById('commandAlertDetails'))&&document.activeElement===action;
              attention?.click();
              const attentionOn=document.body.dataset.commandFocus||'';
              const visibleAreas=commandButtons.filter(visible);
              visibleAreas[0]?.focus();
              visibleAreas[0]?.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));
              const filteredKeyboard=visibleAreas.length===4&&document.activeElement===visibleAreas.at(-1);
              const filteredAreas=commandButtons.map(b=>({key:b.dataset.commandNode,state:b.dataset.state,visible:visible(b)}));
              attention?.click();
              const attentionOff=document.body.dataset.commandFocus||'';
              document.getElementById('commandAlertDetails')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
              const escapeClosed=!alerts.classList.contains('expanded')&&document.activeElement?.id==='commandAlertToggle';
              document.getElementById('inventoryManifestTab')?.click();
              const manifestState={statusVisible:visible(status),manifestVisible:visible(manifest),active:document.getElementById('inventoryManifestTab')?.classList.contains('active')||false};
              document.getElementById('inventoryStatusTab')?.click();
              const statusState={statusVisible:visible(status),manifestVisible:visible(manifest),active:document.getElementById('inventoryStatusTab')?.classList.contains('active')||false};
              return{initial,detailsVisible,disclosureFits,stableDisclosure,escapeClosed,attentionOn,attentionOff,filteredKeyboard,filteredAreas,manifestState,statusState};
            })()""")

            initial = result.get("initial", {})
            if not initial.get("commandSingleRow") or not initial.get("commandLabelsFit") or initial.get("toolbarHeight", 9999) > 600:
                raise RuntimeError(f"Mobile Command navigation/toolbar is not compact: {result}")
            if not initial.get("briefingBeforeControls") or not initial.get("inlineTasksVisible"):
                raise RuntimeError(f"Tasks should open from the top shortcut below all stock sections: {result}")
            if not initial.get("tasksFirst") or initial.get("initialTasks") != 1 or initial.get("expandedTasks", 0) <= 1:
                raise RuntimeError(f"Mobile overview must show a first task with the rest readily available: {result}")
            if initial.get("selfFailures"):
                raise RuntimeError(f"Compact COMMAND self-test failed: {result}")
            if not initial.get("searchVisible") or initial.get("searchHeight", 0) < 43.5 or initial.get("searchName") != "Command finder":
                raise RuntimeError(f"COMMAND search is hidden or too small to use: {result}")
            if initial.get("commandCount") != 4 or any(h < 43.5 or h > 50 for h in initial.get("commandHeights", [])):
                raise RuntimeError(f"COMMAND module cards are not compact/touch-safe: {result}")
            if initial.get("modeCount") != 3 or initial.get("indexes") != 3 or any(h < 43.5 or h > 58 for h in initial.get("modeHeights", [])):
                raise RuntimeError(f"Inventory mode controls are not unified/touch-safe: {result}")
            if not initial.get("toolbar") or not initial.get("separateContext"):
                raise RuntimeError(f"Inventory toolbar / scrolling context is misplaced: {result}")
            if initial.get("modePosition") == "sticky" or initial.get("shellBackground") in {"rgba(0, 0, 0, 0)", "transparent"}:
                raise RuntimeError(f"COMMAND stack can expose background content: {result}")
            if initial.get("allVisible") or not initial.get("allHidden"):
                raise RuntimeError(f"ALL AREAS remains visible: {result}")
            if initial.get("alertCount", 0) <= 0 and initial.get("alertVisible"):
                raise RuntimeError(f"Empty COMMAND ALERTS should be hidden: {result}")
            if initial.get("alertCount", 0) > 0 and (not initial.get("alertVisible") or initial.get("alertHeight", 9999) > 105 or initial.get("alertListVisible") or initial.get("alertExpanded") != "false"):
                raise RuntimeError(f"Active COMMAND ALERTS are not compact/collapsed: {result}")
            if initial.get("attentionVisible"):
                raise RuntimeError(f"Duplicate attention control visible outside disclosure: {result}")
            if initial.get("alertCount", 0) > 0:
                if not result.get("detailsVisible") or not result.get("disclosureFits") or not result.get("stableDisclosure") or not result.get("escapeClosed") or not result.get("filteredKeyboard"):
                    raise RuntimeError(f"Alert disclosure / focus / refresh regressed: {result}")
                if result.get("attentionOn") != "attention" or result.get("attentionOff") != "all":
                    raise RuntimeError(f"NEEDS ATTENTION is not a reversible single toggle: {result}")
            if result.get("manifestState") != {"statusVisible": False, "manifestVisible": True, "active": True}:
                raise RuntimeError(f"FULL MANIFEST switch regressed: {result}")
            if result.get("statusState") != {"statusVisible": True, "manifestVisible": False, "active": True}:
                raise RuntimeError(f"STATUS BOARD switch regressed: {result}")
            if initial.get("overflow", 0) > 2:
                raise RuntimeError(f"Compact COMMAND layout has horizontal overflow: {result}")

            # Related panels stack independently on desktop; keyboard and
            # phone reading order follow the same operational groups.
            base.ev(cdp, """(()=>{
              document.querySelector('.uplink-details')?.removeAttribute('open');
              uplinkPanel.classList.remove('offline');uplinkPanel.classList.add('online');
              liveStatus.textContent='CONNECTION SECURE';
              baseHealthVal.textContent='100%';baseMoneyVal.textContent='$123.456.789';baseStorageVal.textContent='1.234.567';
              const names=['Basic Alloy','Consumer Goods','Food Rations'];
              const stock=(name,quantity)=>({name,quantity,min_stock:50,max_stock:150000});
              items=[...names.map(name=>stock(name,123456)),...EXPORT_ORDER.map(name=>stock(name,name==='Reactor Systems'?350:23456)),
                stock('Gold',0),stock('Wildcat Gold',23456),stock('Niobium',12345),stock('Prototype Components',500),
                stock('Gold Ore',400),stock('Niobium Ore',400),stock('Scrap Metal',7978),stock('Military Salvage',250),stock('Toxic Waste',17000),
                {name:'Archon Design Schematics',quantity:99},{nickname:'medium_miner_package',name:'Archon Modular Miner',quantity:2}];
              rhwBase=rhwBase||{cargospace:1000000};lastLoaded=new Date();dataIsStale=false;rebuildItemCaches();renderOverview();
              return true;
            })()""")
            uplink = base.ev(cdp, """(()=>{
              const visible=el=>!!el.getClientRects().length;
              const details=document.querySelector('.uplink-details');
              const compact=visible(headerRefreshBtn)&&visible(document.querySelector('.header-trade-button'));
              details.open=true;const refreshInDetails=visible(headerRefreshBtn);
              details.open=false;uplinkPanel.classList.replace('online','offline');
              const refreshOnFailure=visible(headerRefreshBtn);
              uplinkPanel.classList.replace('offline','online');
              return{compact,refreshInDetails,refreshOnFailure,retired:!document.getElementById('newswirePanel')&&!document.getElementById('newswireFilter')};
            })()""")
            if not all(uplink.values()):
                raise RuntimeError(f"Newswire retirement / compact Uplink controls failed: {uplink}")
            layout_failures=[]
            for width in [360, 390, 430, 820, 1024, 1366, 1920]:
                cdp.call('Emulation.setDeviceMetricsOverride', {'width':width,'height':900,'deviceScaleFactor':1,'mobile':width<760})
                base.ev(cdp, "(()=>{scrollTo({top:0,behavior:'instant'});return true;})()")
                time.sleep(.12)
                geometry=base.ev(cdp, """(()=>{
                  const r=el=>{const x=el.getBoundingClientRect();return{top:x.top,bottom:x.bottom,left:x.left,right:x.right,height:x.height,width:x.width}};
                  const cards=[...document.querySelectorAll('#inventoryStatusPanel .alert-card')];
                  const values=[...document.querySelectorAll('.base-telemetry-stat strong')],saved=values.map(el=>el.textContent);
                  values.forEach(el=>el.textContent='UNAVAILABLE');
                  const unavailable={header:r(document.querySelector('.command-header')),wrapped:values.some(el=>r(el).height>parseFloat(getComputedStyle(el).lineHeight)+1)};
                  values.forEach((el,i)=>el.textContent=saved[i]);
                  return{overflow:document.documentElement.scrollWidth-innerWidth,cards:cards.map(r),
                    unavailable,
                    contentOverflow:[...document.querySelectorAll('.base-telemetry-stat,.overview-row-meta,.overview-item-copy')].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.textContent),
                    rows:cards.map(c=>c.querySelector('ul')?.id),
                    scrollDeck:document.querySelector('.summary-grid').scrollWidth-document.querySelector('.summary-grid').clientWidth,
                    navHeight:r(rhwAppNav).height,toolbar:r(commandControlDeck),contextBottom:r(appSecondaryNav).bottom,
                    labels:[...document.querySelectorAll('.app-tabs [data-workspace]')].map(b=>({text:b.textContent.trim(),button:r(b),label:r(b.querySelector('span')),font:getComputedStyle(b.querySelector('span')).font})),
                    labelsFit:[...document.querySelectorAll('.app-tabs [data-workspace]')].filter(b=>b.getClientRects().length).every(b=>{const label=b.querySelector('span'),x=r(label),y=r(b);return x.left>=y.left+1&&x.right<=y.right-1;}),
                    quantity:parseFloat(getComputedStyle(document.querySelector('.overview-row-qty')).fontSize),
                    kpi:parseFloat(getComputedStyle(document.querySelector('.base-telemetry-stat strong')).fontSize),
                    header:r(document.querySelector('.command-header')),headerInner:r(document.querySelector('.command-header-inner')),
                    crest:r(document.querySelector('.crest-frame')),crestImage:r(document.querySelector('.crest')),brand:r(document.querySelector('.brand-copy')),words:[...document.querySelectorAll('.brand-copy h1 span')].map(r),operations:r(document.querySelector('.header-operations'))};
                })()""")
                if geometry['overflow']>2 or geometry['scrollDeck']>2 or len(geometry['cards'])!=6 or not geometry['labelsFit'] or geometry['contentOverflow']:
                    layout_failures.append(f'Inventory overflow at {width}px: {geometry}')
                if geometry['rows']!=['exportList','shipStockList','maintenanceList','smelterList','baseProductionList','reserveList']:
                    layout_failures.append(f'Inventory reading order at {width}px: {geometry}')
                cards=geometry['cards']
                if width>=1201:
                    crest,header,inner,brand,operations=[geometry[k] for k in ['crest','header','headerInner','brand','operations']]
                    left, right = geometry['words']
                    positioned = left['right'] < crest['left'] and crest['right'] < right['left']
                    centered = abs(crest['left'] + crest['right'] - header['left'] - header['right']) <= 2
                    if crest['top']<header['top'] or crest['bottom']>header['bottom'] or not 100<=crest['width']<=120 or not positioned or not centered or max(brand['bottom'],crest['bottom'])>operations['top']:
                        layout_failures.append(f'RHW masthead must retain the large crest without overlapping branding/actions at {width}px: {geometry}')
                    if header['height']>310 or geometry['unavailable']['header']['height']>310 or geometry['unavailable']['wrapped']:
                        layout_failures.append(f'Telemetry must fit the branded desktop masthead at {width}px: {geometry}')
                if width>=1200:
                    for idx,(parent,child) in enumerate(zip(cards,cards[1:])):
                        # The manifest toolbar follows facility supplies.
                        gap = child['top'] - parent['bottom']
                        if gap<=0 or (idx!=2 and gap>17) or abs(child['left']-parent['left'])>2 or abs(child['width']-parent['width'])>2:
                            layout_failures.append(f'Inventory sections must have one aligned reading order at {width}px: {geometry}')
                    if cards[0]['top']>740 or geometry['quantity']<19 or geometry['kpi']<20:
                        layout_failures.append(f'Desktop HUD density at {width}px: {geometry}')
                if width<760 and any(child['top']<parent['bottom']-2 for parent,child in zip(cards,cards[1:])):
                    layout_failures.append(f'Mobile card order at {width}px: {geometry}')
                base.ev(cdp, "(()=>{scrollTo({top:700,behavior:'instant'});return true;})()")
                time.sleep(.15)
                sticky=base.ev(cdp, """(()=>{const r=rhwAppNav.getBoundingClientRect();return{top:r.top,bottom:r.bottom,height:r.height,viewport:innerHeight,
                  dock:parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rhw-dock-height')),
                  context:appSecondaryNav.getBoundingClientRect().bottom,offset:parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rhw-sticky-nav-offset')),
                  scrollY:scrollY,toolsInside:rhwAppNav.contains(rhwFocusToolsBtn)}})()""")
                desktop=width>1100
                anchored = (sticky['scrollY']<=400 or abs(sticky['top'])<=2) if desktop else abs(sticky['bottom']-sticky['viewport'])<=2
                if (not desktop and sticky['height']>60) or not sticky['toolsInside'] or abs(sticky['offset']-(16 if desktop else 12))>2 or not anchored or abs(sticky['dock']-(0 if desktop else sticky['height']))>2:
                    layout_failures.append(f'Persistent navigation and scroll offset at {width}px: {sticky}')
                print(f'HUD {width}px: cards start at {cards[0]["top"]:.0f}px; sticky navigation {sticky["height"]:.0f}px')

            if layout_failures:
                raise RuntimeError("\n".join(layout_failures))

            runtime_failures = [
                failure for failure in cdp.take_runtime_failures()
                if not ("TypeError: Failed to fetch" in failure and "fetchWithTimeout" in failure)
            ]
            if runtime_failures:
                raise RuntimeError(f"Browser console/runtime errors: {runtime_failures}")

            print("RHW compact COMMAND smoke passed: toolbar, alerts, keyboard focus, card sizing and primary-only sticky navigation at 7 widths")
            return 0
        finally:
            try:
                cdp.call("Emulation.clearDeviceMetricsOverride")
            except Exception:
                pass
            cdp.close()
    finally:
        chrome.terminate()
        try:
            chrome.wait(timeout=3)
        except Exception:
            chrome.kill()
        try:
            folder.cleanup()
        except Exception:
            pass


if __name__ == '__main__':
    raise SystemExit(main())
