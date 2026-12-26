#!/usr/bin/env node
// Run the same pure computation and corrected BMM catalog as the dashboard.
// Only the RHW object is read from stdin. Never write the original feed to disk.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),zlib=require('node:zlib');
async function loadEconomics() {
  const ctx=vm.createContext({console,Intl, RHW_BUILD:{},RHW_ROUTES:{},
    document:{getElementById:()=>null,addEventListener(){}}});
  ctx.window=ctx;
  const run=file=>vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),ctx,{filename:file});
  for (const file of ['js/command/config.js','js/core/config.js','js/shared/utils.js','js/command/shipyard.js','js/core/lifecycle.js']) run(file);
  vm.runInContext('window.RHWV4={config:RHW_APP_CONFIG,lifecycle:createRhwLifecycle()};const PRODUCTION_MODULES=DASHBOARD_CONFIG.productionModules;',ctx);
  for (const file of ['js/calculator/model.js','js/calculator/catalog.js','js/command/production-model.js','js/command/production-volumes.js','js/command/economics.js']) run(file);
  for(const name of fs.readdirSync(path.join(__dirname,'../assets/recipes')).sort()) {
    if(/^catalog-v1-part-\d+\.js$/.test(name)) run('assets/recipes/'+name);
  }
  ctx.__RHW_RECIPE_CATALOG__=JSON.parse(zlib.gunzipSync(Buffer.from(ctx.__RHW_RECIPE_CATALOG_GZIP_BASE64__,'base64')));
  await ctx.RHWV4.operationsCore.loadCatalog();
  return ctx.RHWV4;
}
module.exports=loadEconomics;
if(require.main===module) loadEconomics().then(app=>{
  const base=JSON.parse(fs.readFileSync(0,'utf8'));
  const {summary,basis}=app.economics.evaluate(base);
  process.stdout.write(JSON.stringify({summary,basis}));
}).catch(error=>{console.error(error);process.exitCode=1;});

