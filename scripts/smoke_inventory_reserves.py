#!/usr/bin/env python3
"""Real inventory rendering, navigation and keyboard/touch controls."""
import base64
import json
from pathlib import Path
import shutil
import time
import smoke_v40 as base


def wait(cdp, expression, seconds=15):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if base.ev(cdp, expression):
            return
        time.sleep(.1)
    raise RuntimeError('Inventory timed out: ' + expression)


def main():
    chrome, _, port, folder, _ = base.launch()
    server = base.serve_inline_documents()
    cdp = None
    try:
        target = next(p for p in json.loads(base.get(f'http://127.0.0.1:{port}/json/list', 3)) if p.get('type') == 'page')
        cdp = base.CDP(target['webSocketDebuggerUrl'])
        for method in ('Page.enable', 'Runtime.enable', 'Network.enable'):
            cdp.call(method)
        cdp.call('Network.setBlockedURLs', {'urls': ['https://*']})
        base.load_document(cdp, target['id'], base.document('command/inventory'), f'http://127.0.0.1:{server.server_port}')
        wait(cdp, "document.documentElement.dataset.v40Ready==='true' && !!RHWV4.operationsCore.state.catalog")
        base.ev(cdp, """(()=>{
          const stock=(name,quantity)=>({name,quantity,min_stock:0,max_stock:100000,category:'commodity'});
          items=[stock('Basic Alloy',43675),stock('Consumer Goods',32568),stock('Food Rations',33277),
            stock('Gold',0),stock('Wildcat Gold',8600),stock('Niobium',9519),stock('Prototype Components',40),
            stock('Gold Ore',0),stock('Niobium Ore',0),stock('Silver',1200),stock('Silver Ore',850),stock('Water',4000),stock('Fertilizers',400),stock('Military Salvage',250),stock('Scrap Metal',7978),
            stock('Multi-Mode Focusing Chamber',50),stock('Reactor Systems',564),stock('Superstructure Systems',523),stock('Toxic Waste',10200),stock('MOX',8381),stock('Uranium',100),
            {nickname:'medium_miner_package',name:'Archon Modular Miner',quantity:2},{name:'Archon Design Schematics',quantity:99},
            {nickname:'dsy_cargobarge_1_package',name:'Barge',quantity:3},stock('Crew',2400),stock('Scientists',500)];
          rhwBase={cargospace:1000000,money:50000000};lastLoaded=new Date();dataIsStale=false;lastSyncError='';
          rebuildItemCaches();renderAll();RHWV4.command.updateOverview();return true;
        })()""")
        state = base.ev(cdp, """(()=>({counts:[maintenanceList.children.length,exportList.children.length,smelterList.children.length,baseProductionList.children.length,reserveList.children.length],
          gold:smelterList.children[1].innerText,stocks:[...smelterList.querySelectorAll('.overview-row-qty')].map(n=>n.textContent),delivered:reserveList.textContent,
          goldName:smelterList.children[1].querySelector('.inventory-production-link').textContent,
          goldTotalLabel:smelterList.querySelector('.overview-stock-total')?.textContent,
          goldParts:[...smelterList.querySelectorAll('.inventory-pool-parts>span')].map(row=>[row.firstElementChild.textContent,row.lastElementChild.textContent]),
          inputs:[...inventoryStatusPanel.querySelectorAll('[data-input-name]')].map(n=>n.dataset.inputName),
          inputMeters:[...inventoryStatusPanel.querySelectorAll('[data-input-name] [role="meter"]')].map(n=>n.closest('[data-input-name]').dataset.inputName),
          ships:[...shipStockList.querySelectorAll(':scope>.inventory-ship-row button')].map(n=>n.textContent),
          phantom:[...v40PriorityList.querySelectorAll('strong')].some(n=>n.textContent.startsWith('EXPORT // GOLD')||n.textContent.startsWith('SEIZED // WILDCAT')),
          exports:[...exportList.querySelectorAll('[data-export-commodity]')].map(n=>n.dataset.exportCommodity)}))()""")
        assert state['counts'] == [3, 3, 3, 3, 1], state
        # Selecting a photograph previews a batch. Product and route buttons
        # remain separate, and the same selection survives inventory refresh.
        preview = base.ev(cdp, """(()=>{
          const pictures=()=>[...exportList.querySelectorAll('button[data-export-preview]')];
          const chosen=()=>exportList.querySelector('[data-export-preview][aria-pressed=true]')?.dataset.exportPreview;
          const saved=items;
          items=items.filter(item=>!item.synthetic).map(item=>item.name==='Wildcat Gold'?{...item,quantity:806}:item);
          for (const name of ['Super Alloy','Titanium','Hydrocarbons']) items.push({name,quantity:5000,category:'commodity'});
          rebuildItemCaches();
          renderOverview();
          const original=JSON.stringify(items);
          const first=pictures()[0], recipe=first.dataset.exportPreview;
          const all=pictures().map(art=>{
            art.click();
            return chosen()===art.dataset.exportPreview && !exportNext.hidden
              && exportNext.dataset.recipe===chosen() && exportNext.textContent.includes(art.dataset.exportName);
          });
          const last=chosen();
          renderOverview();
          const restored=last===chosen() && last!==recipe;
          pictures()[0].click();
          const pooled=exportNext.querySelector('strong').textContent;
          const unchanged=JSON.stringify(items)===original;
          items.find(n=>n.name==='Wildcat Gold').quantity=null;
          renderOverview();
          const unknown=exportNext.textContent.includes('Material coverage unknown') && !exportNext.textContent.includes(pooled);
          items=saved;
          rebuildItemCaches();
          renderOverview();
          const visible=()=>!!maintenanceList.querySelector('.stock-capacity')?.getClientRects().length;
          const compact=!visible();
          supplyReadout.click();
          const expanded=visible() && supplyReadout.getAttribute('aria-expanded')==='true';
          supplyReadout.click();
          overviewQueueShortcut.click();
          const focused=document.activeElement===overviewNextTitle;
          window.scrollTo({top:0,behavior:'instant'});
          return {all,restored,pooled,unknown,compact,expanded,focused,unchanged,
            separate:RHWV4.state.commandNode==='inventory' && !document.querySelector('dialog[open]')
              && pictures().every(art=>art.closest('li').querySelector('.inventory-production-link')
                && art.closest('li').querySelector('[data-export-commodity]'))};
        })()""")
        assert preview['all'] == [True, True, True] and preview['pooled'] == '194 Gold / Wildcat Gold', preview
        assert all(preview[key] for key in ('restored','unknown','compact','expanded','focused','unchanged','separate')), preview
        assert state['stocks'] == ['9.519', '8.600', '1.200']
        assert 'Prototype Components' in state['delivered'] and '40' in state['delivered'] and 'Military Salvage' not in state['delivered'], state
        assert state['goldName'] == 'Gold' and state['goldTotalLabel'] == 'Total' and state['goldParts'] == [['Gold', '0'], ['Wildcat Gold', '8.600']], state
        assert 'Wildcat Gold' in state['gold'] and '0 input batches' in state['gold'].lower(), state
        assert not state['phantom'] and state['inputMeters'] == ['Toxic Waste', 'Water', 'Fertilizers'], state
        assert sorted(state['inputs']) == sorted(['Gold Ore', 'Niobium Ore', 'Silver Ore', 'Scrap Metal', 'Toxic Waste', 'Water', 'Fertilizers']), state
        assert len(state['ships']) == 2 and any('Archon' in n and '2' in n for n in state['ships']), state
        assert not any(n in state['exports'] for n in ['Gold', 'Wildcat Gold', 'Niobium', 'Prototype Components', 'MOX']), state
        assert base.ev(cdp, """(()=>{const waste=baseProductionList.children[1].querySelector('[data-input-name="Toxic Waste"]');
          return inventoryStatusPanel.querySelectorAll('[data-input-name="Toxic Waste"]').length===1
            &&waste.textContent.includes('10.200')&&waste.textContent.includes('10 input batches · BASIC MOX')
            &&waste.querySelector('.stock-capacity-max-label').textContent==='Max 100.000';})()""")
        assert base.ev(cdp, r"""(()=>{const row=baseProductionList.children[2];
          return row.classList.contains('overview-hydro-card') && row.classList.contains('alert-ok')
            && getComputedStyle(row,'::before').backgroundImage.includes('hydro-bay.webp')
            && row.querySelector('.inventory-production-link').textContent==='Food Rations'
            && row.querySelector('.overview-row-qty').textContent==='33.277'
            && row.querySelector(':scope>.stock-capacity .stock-capacity-max-label').textContent==='Max 100.000'
            && row.querySelector('.overview-stock-detail').textContent==='~5,7 days'
            && !row.querySelector('select,details,.hydro-planning,.overview-hydro-controls')
            && !/Food \/ day|Water buy target|Supply estimate|PLANNED/i.test(row.textContent)
            && row.querySelector('[data-input-name=Water] [role=meter]').getAttribute('aria-valuenow')==='4000'
            && row.querySelector('[data-input-name=Fertilizers] [role=meter]').getAttribute('aria-valuenow')==='400';})()"""), 'Food Rations uses shared stock card and real input meters'
        assert base.ev(cdp, """(()=>{const panel=document.getElementById('rhwRecycling');
          return !!panel && productionGrid.nextElementSibling===panel
            && !!productionGrid.querySelector('.production-card')
            && getComputedStyle(productionGrid.querySelector('[data-production-product="food rations"] .foundry-art'),'::before').backgroundImage.includes('hydro-bay.webp')
            && panel.querySelector('#recyclingSummary').textContent.includes('Weekly purchase savings')
            && [...panel.querySelectorAll('.daily-coverage .daily-ratio strong')].map(e=>e.textContent).join('|')==='100%|84,6%|65,2%'
            && panel.querySelectorAll('.daily-coverage dl div').length===12
            && panel.querySelector('.daily-coverage:nth-child(2)').textContent.includes('planned')
            && panel.querySelector('.daily-coverage:nth-child(3)').textContent.includes('Production fuel')
            && panel.querySelector('[data-recycle-setting=chamber]').value==='100'
            && panel.querySelector('[data-recycle-setting=scrap]').value==='100'
            && panel.querySelector('[data-recycle-setting=refinery]').value==='0'
            && panel.querySelector('#recyclingLiveStock').textContent.includes('7.978')
            && panel.querySelectorAll('.recycling-compare-row').length===4;})()"""), 'Recycling scenario is distinct from live stock'
        assert base.ev(cdp, """(()=>{const panel=document.getElementById('rhwRecycling'),mode=panel.querySelector('[data-recycle-setting=mode]');
          mode.value='upkeep';mode.dispatchEvent(new Event('change',{bubbles:true}));
          const result=RHWV4.recycling.calculate({mode:'upkeep'},{ba:25,scrap:5,fuel:26,im:38,waste:1,uranium:39,baSale:25});
          const okay=result.baOutput===4300 && panel.querySelector('#recyclingSummary').textContent.includes('4.300')
            && panel.querySelector('#recyclingLiveStock').textContent.includes('7.978');
          mode.value='continuous';mode.dispatchEvent(new Event('change',{bubbles:true}));return okay;})()"""), 'Scenario controls recalculate without spending real stock'
        reported_population = "['2.900 · Darkstat', '2.900 · Darkstat cache'].includes(rhwPopulationTotal.textContent)"
        assert base.ev(cdp, f"""maintenanceList.querySelectorAll('[role="meter"]').length===3 &&
          !smelterList.children[1].querySelector('[role="meter"]') &&
          productionGrid.querySelector('.production-stock-primary .stock-capacity-max-label')?.textContent==='Max 100.000' &&
          maintenanceList.querySelector('.stock-capacity-min-label')?.textContent==='Min 0' &&
          {reported_population} &&
          rhwPopulationCoverage.textContent.includes('5.800 Food Rations') &&
          maintenanceList.textContent.includes('~5,7 days')"""), 'Capacity and maintenance use reported stock and population'
        base.ev(cdp, """(()=>{
          rhwPopulation.open=true;
          rhwPopulationForm.elements.crew.value=1100;
          rhwPopulationForm.elements.scientists.value=100;
          rhwPopulationForm.requestSubmit();
          return true;
        })()""")
        assert base.ev(cdp, f"""rhwPopulationStatus.textContent.includes('saved on this device') &&
          {reported_population}"""), 'Reported counts take precedence over saved fallback'
        assert base.ev(cdp, """(()=>{const row=maintenanceList.querySelector('[data-supply-product="food rations"]');
          return row.querySelector('[data-supply-percent]').textContent==='51,7%'
            && row.querySelector('[data-supply-runway]').textContent==='~6,3d'
            && !!row.closest('li').querySelector('.stock-capacity');})()"""), 'Top food coverage uses current four full batches'
        # Real reported headcounts must override the saved fallback immediately.
        base.ev(cdp, """(()=>{window.forecastTestItems=JSON.stringify(items);
          items.find(n=>n.name==='Crew').quantity=2200;items.find(n=>n.name==='Scientists').quantity=300;
          items.find(n=>n.name==='Water').quantity=10000;items.find(n=>n.name==='Fertilizers').quantity=1000;
          rebuildItemCaches();renderAll();return true;})()""")
        assert base.ev(cdp, """maintenanceList.querySelector('[data-supply-product="food rations"] [data-supply-percent]').textContent==='98,2%'""")
        base.ev(cdp, """(()=>{items.find(n=>n.name==='Crew').quantity=2100;renderOverview();return true;})()""")
        assert base.ev(cdp, """maintenanceList.querySelector('[data-supply-product="food rations"] [data-supply-percent]').textContent==='102,3%' && rhwPopulationCoverage.textContent.includes('4.800 Food Rations')""")
        base.ev(cdp, """(()=>{items=JSON.parse(window.forecastTestItems);rebuildItemCaches();renderAll();return true;})()""")
        base.ev(cdp, """(()=>{items=items.filter(item=>item.name!=='Scientists');renderOverview();return true;})()""")
        assert base.ev(cdp, """rhwPopulationTotal.textContent==='1.200 · Saved on this device' &&
          rhwPopulationCoverage.textContent.includes('2.400 Consumer Goods') &&
          maintenanceList.textContent.includes('~13,9 days')"""), 'Incomplete Darkstat counts use the local fallback'
        out = Path(__file__).resolve().parents[1] / 'artifacts/interface'
        out.mkdir(parents=True, exist_ok=True)
        for width in [360, 390, 820, 1440]:
            cdp.call('Emulation.setDeviceMetricsOverride', {'width': width, 'height': 1100, 'deviceScaleFactor': 1, 'mobile': width < 760})
            base.ev(cdp, "inventoryStatusPanel.scrollIntoView({block:'start',behavior:'instant'})")
            geometry = base.ev(cdp, """(()=>{
              const r=n=>n.getBoundingClientRect();
              const panel=name=>inventoryStatusPanel.querySelector('.'+name);
              const sections=['export-panel','ship-stock-panel','maintenance-panel','smelter-panel','base-production-panel','reserve-panel'].map(name=>r(panel(name)));
              const reserve=sections[0];
              return {overflow:document.documentElement.scrollWidth>innerWidth+2,
                internal:inventoryStatusPanel.scrollWidth>inventoryStatusPanel.clientWidth+2,
                sectionsAligned:sections.every(x=>Math.abs(x.left-reserve.left)<2&&Math.abs(x.width-reserve.width)<2),
                ordered:sections.slice(1).every((section,i)=>sections[i].bottom<=section.top),
                reserveColumns:getComputedStyle(smelterList).gridTemplateColumns.split(' ').length,
                reserveCardsFit:[...smelterList.children,...baseProductionList.children,...reserveList.children].every(card=>card.scrollWidth<=card.clientWidth+1),
                reserveQuantityInline:[...smelterList.children,...baseProductionList.children,...reserveList.children].every(card=>{
                  const name=r(card.querySelector('.overview-item-copy')),stock=r(card.querySelector('.overview-stock-value'));
                  return stock.left>=name.right-1&&stock.top<name.bottom&&stock.bottom>name.top;
                }),
                reserveNamesFit:[...smelterList.querySelectorAll('.inventory-production-link'),...reserveList.querySelectorAll('.inventory-production-link')].every(button=>{
                  const text=document.createRange();text.selectNodeContents(button);
                  return text.getClientRects().length<=2;
                }),
                touch:[...inventoryStatusPanel.querySelectorAll('button')].filter(n=>n.getClientRects().length).every(n=>r(n).height>=(innerWidth<760?43:27))};
            })()""")
            assert not geometry['overflow'] and not geometry['internal'] and geometry['touch'], (width, geometry)
            assert geometry['sectionsAligned'] and geometry['ordered'], 'Inventory must use aligned full-width sections: '+str(geometry)
            assert geometry['reserveCardsFit'] and geometry['reserveColumns'] == (3 if width >= 1440 else 2 if width >= 820 else 1), (width, geometry)
            assert width >= 760 or geometry['reserveQuantityInline'] and geometry['reserveNamesFit'], (width, geometry)
            (out / f'inventory-reserves-{width}.png').write_bytes(base64.b64decode(cdp.call('Page.captureScreenshot', {'format': 'png'})['data']))
        # Raw manifest entries stay separate, including a real zero Gold stock.
        base.ev(cdp, "(()=>{inventoryManifestTab.click();roleFilter.value='reserve';roleFilter.dispatchEvent(new Event('change'));return true;})()")
        assert base.ev(cdp, """itemsBody.querySelectorAll('tr').length===6 &&
          [...itemsBody.querySelectorAll('tr')].some(n=>n.textContent.includes('Wildcat Gold')) &&
          itemsBody.querySelectorAll('.manifest-stock [role="meter"]').length===6""")
        base.ev(cdp, "(()=>{inventoryStatusTab.click();window.inventoryBefore=JSON.stringify(items);smelterList.querySelector('button[data-inventory-material=Gold]').click();return true;})()")
        wait(cdp, "!!document.querySelector('.inventory-uses-dialog[open]')")
        # A telemetry repaint can replace the original overview trigger while
        # material details are open; close must find its current replacement.
        base.ev(cdp, "(()=>{renderAll();RHWV4.itemDetails.close();return true})()")
        wait(cdp, "document.activeElement?.dataset.inventoryMaterial==='Gold'")
        base.ev(cdp, "smelterList.querySelector('button[data-inventory-material=Gold]').click()")
        base.ev(cdp, "document.querySelector('[data-inventory-choice=\"recipe_weapon_part_focusing_chamber\"]').click()")
        wait(cdp, "document.body.dataset.commandNode==='production' && !!document.querySelector('.inventory-target')")
        assert base.ev(cdp, "JSON.stringify(items)===inventoryBefore && document.querySelector('.inventory-target').dataset.productionRecipe==='recipe_weapon_part_focusing_chamber'")
        # Delivered PCs retain consuming recipes without a manufactured-PC link.
        base.ev(cdp, "(()=>{RHWV4.itemDetails.close();RHWV4.navigate('command','inventory');reserveList.querySelector('button[data-inventory-material]').click();return true;})()")
        wait(cdp, "!!document.querySelector('.inventory-uses-dialog[open]')")
        assert base.ev(cdp, "!rhwItemDetails.querySelector('[data-inventory-choice=recipe_milsal]') && !rhwItemDetails.textContent.includes('PRODUCE · Prototype Components') && rhwItemDetails.textContent.includes('USED BY')")
        base.ev(cdp, '(()=>{RHWV4.itemDetails.close();smelterList.querySelector(\'[data-input-name="Silver Ore"] button\').click();return true;})()')
        wait(cdp, "!!document.querySelector('.inventory-target[data-production-recipe=\"recipe_silver_advanced\"]')")
        assert base.ev(cdp, "document.querySelector('.inventory-target .production-cycle-time').textContent.includes('16m') && JSON.stringify(items)===inventoryBefore")
        # MOX reserve inputs, navigation and calculator stay on the same variant.
        base.ev(cdp, "(()=>{const s=document.querySelector('[data-production-mox]');s.value='recipe_mox_fuel_advanced';s.dispatchEvent(new Event('change',{bubbles:true}));RHWV4.itemDetails.close();RHWV4.navigate('command','inventory');return true;})()")
        assert base.ev(cdp, "(()=>{const r=baseProductionList.children[1];return r.dataset.inventoryRecipe==='recipe_mox_fuel_advanced'&&r.textContent.includes('INTERNAL USE')&&r.querySelectorAll('[data-input-name]').length===2&&!!r.querySelector('[data-input-name=\"Uranium\"]')&&r.textContent.includes('ADVANCED MOX')})()")
        base.ev(cdp, "baseProductionList.children[1].querySelector('.inventory-production-link').click()")
        wait(cdp, "!!document.querySelector('.inventory-target[data-production-recipe=\"recipe_mox_fuel_advanced\"]')")
        assert base.ev(cdp, "JSON.stringify(items)===inventoryBefore&&RHWV4.productionPricing.findRecipeForLabel('MOX').id==='recipe_mox_fuel_advanced'")
        base.ev(cdp, "(()=>{const s=document.querySelector('[data-production-mox]');s.value='recipe_mox_fuel_basic';s.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
        # Overview contains only stock and input rows. The recipe and all
        # estimates are accessible in Production and the shared detail dialog.
        base.ev(cdp, "(()=>{RHWV4.itemDetails.close();RHWV4.navigate('command','inventory');return true})()")
        base.ev(cdp, "baseProductionList.querySelector('.overview-hydro-card .inventory-production-link').click()")
        wait(cdp, "rhwItemDetails.open && !!rhwItemDetails.querySelector('[data-detail-hydro]')")
        assert base.ev(cdp, """(()=>{const dialog=rhwItemDetails,plan=dialog.querySelector('.hydro-planning');
          return !!plan && dialog.textContent.includes('Planned module')
            && plan.querySelector('[data-hydro-food-per-day]').textContent==='~4.909,1'
            && plan.querySelector('[data-hydro-food-demand]').textContent==='2.400'
            && plan.textContent.includes('$5 / unit') && plan.textContent.includes('Food still to buy / day')
            && plan.querySelector('[data-hydro-fertilizer]') && !!plan.querySelector('[data-detail-hydro-estimate]') && dialog.querySelector('[data-finite-output]').textContent==='3.000';})()"""), 'All Hydro planning is available in recipe details'
        base.ev(cdp, "(()=>{rhwItemDetails.querySelector('[data-detail-hydro-estimate]').open=true;const s=rhwItemDetails.querySelector('[data-detail-hydro]');s.value='recipe_fow_basic';s.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
        assert base.ev(cdp, """(()=>{const row=baseProductionList.querySelector('.overview-hydro-card'),plan=rhwItemDetails.querySelector('.hydro-planning');
          return row.dataset.inventoryRecipe==='recipe_fow_basic'&&!row.querySelector('[data-input-name=Fertilizers],select,details')
            && rhwItemDetails.dataset.recipeId==='recipe_fow_basic'
            && plan.querySelector('[data-hydro-food-per-day]').textContent==='~3.600'
            && !plan.querySelector('[data-hydro-fertilizer]')
            && plan.querySelector('[data-detail-hydro-estimate]').open
            && RHWV4.productionPricing.findRecipeForLabel('Hydro Bay').id==='recipe_fow_basic'
            && JSON.stringify(items)===inventoryBefore;})()"""), 'Recipe changes propagate to stock inputs without moving planning back to Overview'
        base.ev(cdp, "(()=>{const s=rhwItemDetails.querySelector('[data-detail-hydro]');s.value='recipe_fow_advanced';s.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
        assert base.ev(cdp, "rhwItemDetails.dataset.recipeId==='recipe_fow_advanced'&&rhwItemDetails.textContent.includes('Fertilizers')&&RHWV4.productionPricing.findRecipeForLabel('Hydro Bay').id==='recipe_fow_advanced'&&JSON.stringify(items)===inventoryBefore")
        for width in [360, 390, 1440]:
            cdp.call('Emulation.setDeviceMetricsOverride', {'width': width, 'height': 850, 'deviceScaleFactor': 1, 'mobile': width < 760})
            assert base.ev(cdp, """(()=>{const plan=rhwItemDetails.querySelector('.hydro-planning');
              return plan.scrollWidth<=plan.clientWidth+1&&rhwItemDetails.scrollWidth<=rhwItemDetails.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+2;})()"""), width
        assert base.ev(cdp, "!document.querySelector('[data-production-plan],[data-production-hull-plan],#productionPlanSummary') && !RHWV4.productionPlan && !RHWV4.productionScenario")
        assert base.ev(cdp, "rhwItemDetails.querySelector('#rhwItemDetailTitle').textContent==='Food Rations' && RHWV4.productionPricing.findRecipeForLabel('Food Rations').id==='recipe_fow_advanced'")
        # A stock click opens the matching ship preview without any plan controls.
        assert base.ev(cdp, """!performance.getEntriesByType('resource').some(r =>
          r.name.includes('/assets/shipyard/') && r.name.endsWith('.json.gz'))"""), 'Overview loaded 3D geometry'
        base.ev(cdp, '(()=>{RHWV4.itemDetails.close();RHWV4.navigate(\'command\',\'inventory\');shipStockList.querySelector(\'[data-inventory-hull="barge"]\').click();return true;})()')
        wait(cdp, "document.body.dataset.commandNode==='shipyard' && RHWV4.shipyard.selectedHull().key==='barge'")
        assert base.ev(cdp, """(()=>{
          const stage=shipyardControl.querySelector('.yard-stage'), canvas=stage.querySelector('canvas');
          if (stage.dataset.hull!=='barge' || !stage.querySelector('img').src.endsWith('/barge.webp')) return false;
          stage.querySelector('[data-yard-action=expand]').click();
          stage.querySelector('[data-yard-action=next]').click();
          renderAll();
          const ok=stage.closest('dialog')?.open && stage.dataset.hull==='starfliers-explorer'
            && RHWV4.shipyard.selectedHull().key===stage.dataset.hull
            && shipyardControl.querySelector('canvas')===canvas;
          stage.querySelector('[data-yard-action=prev]').click();
          stage.querySelector('[data-yard-action=close]').click();
          return ok && RHWV4.shipyard.selectedHull().key==='barge';
        })()"""), 'Ship inspection and planning must share a persistent live selection'
        assert base.ev(cdp, "!shipyardControl.querySelector('[data-production-hull-plan],.production-pinned-hull')")
        # An unreported PC stock is displayed as unknown, never an invented zero.
        base.ev(cdp, "(()=>{items.find(n=>n.name==='Prototype Components').quantity=null;RHWV4.itemDetails.close();RHWV4.navigate('command','inventory');renderOverview();return true;})()")
        assert base.ev(cdp, "reserveList.children[0].classList.contains('alert-waiting') && reserveList.children[0].querySelector('.overview-row-qty').textContent==='–'")
        base.ev(cdp, "(()=>{items.filter(n=>['Basic Alloy','Toxic Waste','Food Rations','Water'].includes(n.name)).forEach(n=>n.quantity=null);renderOverview();return true;})()")
        assert base.ev(cdp, """(()=>{const waste=baseProductionList.querySelector('[data-input-name="Toxic Waste"]');
          return maintenanceList.firstElementChild.textContent.includes('STOCK UNKNOWN') && !maintenanceList.firstElementChild.querySelector('[role=meter]')
            && !maintenanceList.firstElementChild.textContent.includes('FACILITY STABLE') && waste.textContent.includes('Stock unknown')
            && !waste.querySelector('[role=meter]') && !waste.textContent.includes('CONTAINMENT CRITICAL')
            && baseProductionList.children[2].querySelector('.overview-row-qty').textContent==='–'
            && !baseProductionList.children[2].querySelector(':scope>.stock-capacity')
            && !baseProductionList.children[2].querySelector('[data-input-name=Water] [role=meter]');})()"""), 'Unknown stock must not claim stability, capacity or overflow'
        base.ev(cdp, """(()=>{
          const stock=(name,quantity)=>({name,quantity,min_stock:0,max_stock:1000000,category:'commodity'});
          const names=new Set();
          for(const recipe of RHWV4.production.recipes())for(const [name] of recipe.ingredients)names.add(name);
          items=[...names].map(name=>stock(name,10000));
          items.find(n=>n.name==='Gold').quantity=8600;
          items=items.filter(n=>n.name!=='Wildcat Gold');
          rebuildItemCaches();renderAll();RHWV4.itemDetails.close();RHWV4.navigate('command','production');return true;
        })()""")
        assert base.ev(cdp, "findCommodity('Wildcat Gold').missing && Number.isFinite(analyzeRecipe(RHWV4.production.recipes().find(r=>r.recipeId==='ship_part_superstructure')).possibleCycles) && !document.querySelector('[data-production-recipe=\"ship_part_superstructure\"]').textContent.includes('INPUT STOCK UNKNOWN')"), 'Synthetic alternate rows must not invalidate reported Gold'
        # A real BMM recipe, independent of the earlier synthetic batch coverage.
        delivery = base.ev(cdp, """(()=>{
          RHWV4.navigate('command','inventory');
          const set=(name,quantity,min_stock=0)=>{
            items=items.filter(item=>item.name!==name && !item.synthetic);
            items.push({name,quantity,min_stock,max_stock:100000,category:'commodity',sell_price:100});
          };
          set('Ablative Armor Plating',0);set('Gold',15050);set('Wildcat Gold',1593);
          set('MOX',19300);set('Hull Panels',29650);set('Super Alloy',30741);set('Niobium',0);
          set('Prototype Components',29622);set('Hydrocarbons',3725);set('Titanium',3725);
          set('Exotic Systems',500);set('Reactor Systems',301,300);set('Crew',2600);
          set('Superstructure Systems',337,300);set('Avionics Systems',65);set('Propulsion Systems',205);set('Interior Systems',600);
          rebuildItemCaches();renderAll();RHWV4.command.updateOverview();
          const original=JSON.stringify(items);
          const art=exportList.querySelector('[data-export-preview=ship_part_superstructure]');
          art.click();art.click();
          const closed=exportNext.hidden;
          art.click();exportNext.querySelector('[data-load-plan]').click();
          const full=deliveryResult.textContent;
          const goal=deliveryGoal.value,material=deliveryMaterial.value;
          const station={shop_items:JSON.parse(original)};
          const route=RHWV4.delivery.routeNote(material,2000,station);
          station.shop_items.find(item=>item.name==='Hull Panels').quantity=0;
          const missingPanels=RHWV4.delivery.routeNote(material,5000,station);
          const missingStation=RHWV4.delivery.routeNote(material,5000);
          deliveryMode.value='gap';deliveryMode.dispatchEvent(new Event('change',{bubbles:true}));
          const exact=deliveryResult.textContent;
          deliveryMode.value='full';deliverySize.value='3600';deliverySize.dispatchEvent(new Event('change',{bubbles:true}));
          const custom=deliveryResult.textContent;
          overviewPlan.open=true;
          const task=overviewNextActions.querySelector('[data-load-plan="Ablative Armor Plating"]');
          const impact=task?.previousElementSibling?.textContent.includes('+200 Superstructure Systems');
          task?.click();
          return {closed,goal,material,route,missingPanels,missingStation,full,exact,custom,unchanged:JSON.stringify(items)===original,
            opened:impact && deliveryPlanner.open && document.body.dataset.commandNode==='logistics' && deliverySize.value==='5000'};
        })()""")
        assert delivery['closed'] and delivery['opened'] and delivery['unchanged'], delivery
        assert delivery['goal']=='Superstructure Systems' and delivery['material']=='Ablative Armor Plating', delivery
        assert all(text in delivery['full'] for text in ['+200 Superstructure Systems','337 → 537','37 → 237','66 → 46 batches']), delivery
        assert '337 → 338' in delivery['exact'] and '+144 Superstructure Systems' in delivery['custom'], delivery
        assert '+80 potential output' in delivery['route'], delivery
        assert '+0 potential output' in delivery['missingPanels'] and not delivery['missingStation'], delivery
        for width in [320, 390, 820, 1440]:
            cdp.call('Emulation.setDeviceMetricsOverride', {'width':width,'height':844,'deviceScaleFactor':1,'mobile':width<760})
            assert base.ev(cdp, "deliveryPlanner.scrollWidth<=deliveryPlanner.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+2"), width
        base.ev(cdp, "deliveryRoute.click()")
        wait(cdp, "document.getElementById('supplyQuantity')?.value==='5000' && supplyCommodity.value==='Ablative Armor Plating'")
        base.ev(cdp, """(()=>{
          supplyQuantity.closest('dialog').close();
          RHWV4.navigate('command','shipyard');
          shipyardControl.querySelector('[data-shipyard-division=civilian]').click();
          shipyardControl.querySelector('[data-shipyard-select=civilian-cruiser]').click();
          return true;
        })()""")
        assert base.ev(cdp, """(()=>{
          const loads=shipyardControl.querySelector('.yard-cargo');
          return loads?.querySelectorAll('li').length===2 && loads.textContent.includes('9.900 cargo')
            && loads.textContent.includes('69 Avionics Systems + 95 Propulsion Systems')
            && shipyardControl.querySelectorAll('.shipyard-next-ship strong span').length===2
            && shipyardControl.querySelector('.shipyard-next-ship [data-purchase-source="Avionics Systems"]').dataset.purchaseQuantity==='235'
            && shipyardControl.querySelector('.shipyard-next-ship [data-purchase-source="Propulsion Systems"]').dataset.purchaseQuantity==='95';
        })()"""), base.ev(cdp,"shipyardControl.innerText")
        project=base.ev(cdp, """(()=>{
          const live=JSON.stringify(items);
          const click=(key,kind='desk')=>shipyardControl.querySelector('[data-yard-'+kind+'="'+key+'"]').click();
          const cargo=()=>Object.fromEntries(Array.from(shipyardControl.querySelectorAll('.yd-freight button'),
            b=>[b.dataset.supplyCommodity, Number(b.dataset.supplyQuantity)]));
          click('5000');
          const first=cargo();
          click('simulate');
          const second=cargo();
          click('costs','tab');
          const simulated=yardPanel.textContent.includes('Still to buy · simulated');
          click('specs','tab');
          click('turretmedium','filter');
          const mounts=!!yardPanel.querySelector('[data-yard-filter=turretmedium][aria-pressed=true]');
          click('build','tab');
          click('undo');
          const restored=cargo();
          click('10000');
          return {first,second,restored,simulated,mounts,combined:cargo(),
            volume:yardPanel.textContent.includes('9.900 / 10.000'),unchanged:live===JSON.stringify(items)};
        })()""")
        assert project['first']==project['restored']=={'Avionics Systems':166}, project
        assert project['second']=={'Propulsion Systems':95,'Avionics Systems':69}, project
        assert project['combined']=={'Propulsion Systems':95,'Avionics Systems':235}, project
        assert all(project[k] for k in ['simulated','mounts','volume','unchanged']), project
        base.ev(cdp, """(()=>{
          shipyardControl.querySelector('[data-yard-tab=specs]').click();
          shipyardControl.querySelector('[data-yard-action=expand]').click();
          return true;
        })()""")
        for width,height in [(320,640),(390,844),(844,390)]:
            cdp.call('Emulation.setDeviceMetricsOverride', {'width':width,'height':height,'deviceScaleFactor':1,'mobile':True})
            assert base.ev(cdp, """(()=>{
              const stage=shipyardControl.querySelector('.yard-expanded[open] .yard-stage');
              const heading=stage.querySelector('.yard-heading').getBoundingClientRect();
              return stage.scrollWidth<=stage.clientWidth+1 && heading.left>=0 && heading.right<=innerWidth+1
                && stage.querySelector('.yard-viewport').clientHeight>=90
                && stage.querySelector('[data-yard-filter=turretmedium]')!==null;
            })()"""), (width,height)
        base.ev(cdp, "shipyardControl.querySelector('[data-yard-action=close]').click()")
        print('Inventory browser passed with export and freight planning, Trade Desk handoff, ship simulation, mounts, daily coverage, pooled Gold, unknown stock and responsive layouts.')
    finally:
        if cdp:
            cdp.close()
        server.shutdown()
        chrome.terminate()
        try:
            chrome.wait(timeout=3)
        except Exception:
            chrome.kill()
        shutil.rmtree(folder, ignore_errors=True)


if __name__ == '__main__':
    main()
