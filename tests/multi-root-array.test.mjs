import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/d1';
import { sql, eq, asc, inArray } from 'drizzle-orm';
import * as sqliteCore from 'drizzle-orm/sqlite-core';
import { LocalDatabase } from '../selfhost/storage.mjs';
import { modelDcCapacity } from '../app/monthly-domain.mjs';
import { loadSource } from './source-module.mjs';

const capacity = loadSource('app/array-capacity.ts');
const schema = loadSource('db/schema.ts', [], {sql, ...sqliteCore});
const asset = (id,type,parentId=null,fields={}) => ({id,type,parentId,name:id,externalId:id,quantity:1,position:0,aliases:[],channels:[],...fields});
function forest() {
  return [
    asset('east','revenue_meter',null,{acLineLossPercent:'10',transformerLossPercent:'20'}),
    asset('tx','transformer','east',{nameplateKva:'70'}),
    asset('inv-east','inverter','tx',{acRatedCapacityKw:'100'}),
    asset('mod-east','module_group','inv-east',{moduleRatedCapacityW:'500',quantity:240}),
    asset('west','revenue_meter',null,{acLineLossPercent:'5'}),
    asset('inv-west','inverter','west',{acRatedCapacityKw:'150'}),
    asset('mod-west','module_group','inv-west',{moduleRatedCapacityW:'400',quantity:200}),
    asset('poa','weather_sensor'),
  ].map((item, position) => ({...item,position}));
}
const near = (actual, expected) => assert.ok(Math.abs(actual-expected)<1e-9, `${actual} != ${expected}`);

test('partitions by actual parent IDs, applying each branch ceiling and its own losses',()=>{
  const assets=forest(), m=capacity.arrayCapacityModel(assets);
  const roots=capacity.arrayBranches(assets);
  assert.equal(JSON.stringify(roots.map(b=>[b.meter.id,b.assets.map(a=>a.id)])),JSON.stringify([
    ['east',['east','tx','inv-east','mod-east']],['west',['west','inv-west','mod-west']],
  ]));
  assert.equal(m.complete,true);
  assert.equal(m.installedAcKw,250);
  assert.equal(m.pvCeilingKw,220);
  assert.equal(m.modeledGrossKw,150);
  near(m.gridExportKw,126.4);
  near(m.meterCapacities.get('east').gridExportKw,50.4);
  near(m.meterCapacities.get('west').gridExportKw,76);
  assert.equal(m.impactByInverter.get('inv-east'),70);
  assert.equal(m.impactByInverter.get('inv-west'),80);
  // 30-minute interval: East clips 50 kWh to 35 before losses; West delivers its own measured 30 kWh.
  near(capacity.deliveredInverterEnergy(m,new Map([['inv-east',50],['inv-west',30],['other-site',999]]),0.5),53.7);
  near(capacity.arrayCapacityModel([...assets].reverse()).gridExportKw,126.4);
  assert.deepEqual(modelDcCapacity(assets),{dcKwp:{n:'200',d:'1'},unavailableReason:null});
});

test('reparenting changes only the affected subtrees; broken or unassigned drafts do not publish a partial site ceiling',()=>{
  const assets=forest();
  assets.find(a=>a.id==='tx').parentId='west';
  const moved=capacity.arrayBranches(assets);
  assert.equal(moved[0].assets.length,1);
  assert.equal(moved[1].assets.find(a=>a.id==='mod-east').parentId,'inv-east');
  // A direct inverter under a meter with transformers needs assignment in that branch, as before.
  const pending=capacity.arrayCapacityModel(assets);
  assert.equal(pending.complete,false);
  assert.equal(pending.gridExportKw,null);
  assets.find(a=>a.id==='inv-west').parentId='tx';
  near(capacity.arrayCapacityModel(assets).gridExportKw,66.5);
  for(const [id,parent] of [['tx',null],['inv-west',null],['mod-west',null],['east','west'],['mod-east','west']]){
    const draft=forest(); draft.find(a=>a.id===id).parentId=parent;
    assert.equal(capacity.arrayCapacityModel(draft).gridExportKw,null,id);
    assert.equal(modelDcCapacity(draft).dcKwp,null,id);
  }
  const loose=[...forest(),asset('draft','inverter')];
  assert.equal(capacity.arrayBranches(loose).some(b=>b.assets.some(a=>a.id==='draft')),false);
  assert.equal(capacity.arrayCapacityModel(loose).complete,false);
});

function open(filename){
  const db=new LocalDatabase(filename,'drizzle');
  const orm=drizzle(db);
  const api=loadSource('app/api/equipment/route.ts',[],{...capacity,...schema,eq,asc,inArray,getDb:()=>orm,getDatabaseBinding:()=>db});
  return {db,api,put:(siteId,equipment,verified=true)=>api.PUT(new Request('http://test/api/equipment',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({siteId,equipment,verified})})),
    get:async siteId=>await (await api.GET(new Request(`http://test/api/equipment?siteId=${siteId}`))).json()};
}
async function saved(response) {assert.equal(response.status,200,await response.clone().text());return response.json();}

test('equipment API persists multiple roots and draft verification across SQLite reopen, with collision remapping and rejection atomicity',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'array-roots-'));
  const filename=join(directory,'test.sqlite');
  let storage;
  try {
    storage=open(filename);
    storage.db.sqlite.exec("INSERT INTO site_settings (id,name) VALUES ('other','Other'),('multi','Multi')");
    const other=await saved(await storage.put('other',forest().slice(0,4)));
    const input=forest();
    input.find(a=>a.id==='west').externalId='EAST';
    const result=await saved(await storage.put('multi',input));
    assert.equal(result.verified,true);
    assert.equal(result.nodeIdAdjustments.length,4);
    assert.equal(result.idAdjustments.length,1);
    const firstRoot=result.equipment.find(a=>a.name==='east');
    const secondRoot=result.equipment.find(a=>a.name==='west');
    assert.equal(firstRoot.externalId,'east');
    assert.equal(secondRoot.externalId,'EAST-2');
    assert.notEqual(firstRoot.id,'east');
    assert.equal(result.equipment.find(a=>a.name==='tx').parentId,firstRoot.id);
    assert.equal(result.equipment.find(a=>a.name==='inv-west').parentId,secondRoot.id);
    assert.equal(await saved(await storage.put('multi',result.equipment)).then(x=>x.nodeIdAdjustments.length),0);
    const prior=await storage.get('multi');
    assert.equal((await storage.put('multi',null)).status,400);
    assert.deepEqual(await storage.get('multi'),prior);
    for(const [id,parent] of [[secondRoot.id,firstRoot.id],['inv-west','east'],['mod-west',secondRoot.id],['poa',firstRoot.id]]){
      const invalid=prior.equipment.map(a=>a.id===id?{...a,parentId:parent}:a);
      assert.equal((await storage.put('multi',invalid)).status,400);
      assert.deepEqual(await storage.get('multi'),prior);
    }
    const draft=prior.equipment.map(a=>a.id==='inv-west'?{...a,parentId:null}:a);
    const changed=await saved(await storage.put('multi',draft));
    assert.equal(changed.verified,false);
    storage.db.sqlite.close(); storage=null;
    storage=open(filename);
    assert.deepEqual(await storage.get('multi'),{equipment:changed.equipment,verified:false});
    assert.deepEqual(await storage.get('other'),{equipment:other.equipment,verified:true});
    assert.deepEqual((await saved(await storage.put('multi',prior.equipment))).equipment.map(a=>a.id),prior.equipment.map(a=>a.id));
    assert.equal((await storage.get('multi')).verified,true);
  } finally {
    storage?.db.sqlite.close();
    rmSync(directory,{recursive:true,force:true});
  }
});

// Optional hydrated acceptance: CHROMIUM=/path/to/chrome node --test tests/multi-root-array.test.mjs
// The actual editor is bundled in isolation; HTTP requests reach the real route and disposable SQLite.
test('browser creates and reparents independent meter branches, saves, and reloads', {skip:!process.env.CHROMIUM,timeout:30000}, async()=>{
  const {build}=await import('esbuild');
  const component=await build({stdin:{contents:`
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import ArrayConfiguration from './app/ArrayConfiguration';
    const noop=()=>{};
    createRoot(document.getElementById('root')).render(<ArrayConfiguration sites={[{id:'multi',name:'Synthetic dual POI',location:'',arrayModelVerified:true}]} initialSiteId="multi" onBack={noop} notify={noop} onVerificationChange={noop}/>);
  `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,jsx:'automatic',write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const directory=mkdtempSync(join(tmpdir(),'array-roots-browser-'));
  const storage=open(join(directory,'browser.sqlite'));
  let chrome,socket,server;
  try {
    storage.db.sqlite.exec("INSERT INTO site_settings (id,name) VALUES ('multi','Synthetic dual POI')");
    await saved(await storage.put('multi',forest()));
    const styleNames=['globals','operations-theme','default-theme','responsive','array-grid','foundry-theme','issue-visibility','jade-theme','maintenance','findings','map-ui'];
    const markup=`<!doctype html><html data-theme="default"><meta name="viewport" content="width=device-width, initial-scale=1">${styleNames.map(n=>`<link rel="stylesheet" href="/${n}.css">`).join('')}<div class="app-shell"><main id="root"></main></div><script defer src="/editor.js"></script></html>`;
    let saves=0;
    server=createServer(async(req,res)=>{
      const url=new URL(req.url,'http://localhost');
      try {
        if(req.method==='GET'&&url.pathname==='/'){res.setHeader('content-type','text/html');res.end(markup);return}
        if(req.method==='GET'&&url.pathname==='/editor.js'){res.setHeader('content-type','text/javascript');res.end(component.outputFiles[0].contents);return}
        if(req.method==='GET'&&/^\/[a-z-]+\.css$/.test(url.pathname)&&existsSync(`app${url.pathname}`)){res.setHeader('content-type','text/css');res.end(readFileSync(`app${url.pathname}`));return}
        if(url.pathname==='/api/equipment'&&['GET','PUT'].includes(req.method)){
          const chunks=[];for await (const chunk of req)chunks.push(chunk);
          if(req.method==='PUT')saves++;
          const response=await storage.api[req.method](new Request(url,{method:req.method,body:req.method==='PUT'?Buffer.concat(chunks):undefined}));
          res.writeHead(response.status,{'content-type':'application/json'});res.end(await response.text());return;
        }
        res.writeHead(404).end();
      }catch(error){res.writeHead(500).end(String(error));}
    }).listen(0,'127.0.0.1');
    await once(server,'listening');
    const url=`http://127.0.0.1:${server.address().port}`;
    const chromeArgs=['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--lang=en-US','--remote-debugging-port=0',`--user-data-dir=${directory}/profile`,'about:blank'];
    chrome=spawn(process.env.CHROMIUM,chromeArgs,{stdio:'ignore'});
    const debuggerFile=join(directory,'profile','DevToolsActivePort');
    for(let i=0;i<80&&!existsSync(debuggerFile)&&chrome.exitCode===null;i++)await sleep(50);
    const port=readFileSync(debuggerFile,'utf8').split('\n')[0];
    const target=await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT',signal:AbortSignal.timeout(3000)})).json();
    socket=new WebSocket(target.webSocketDebuggerUrl);
    await Promise.race([once(socket,'open'),sleep(3000).then(()=>{throw Error('Chromium CDP timeout')})]);
    let seq=0;
    const pending=new Map();
    socket.addEventListener('message',event=>{
      const message=JSON.parse(event.data), call=pending.get(message.id);
      if(call){pending.delete(message.id);clearTimeout(call.timer);message.error?call.reject(Error(JSON.stringify(message.error))):call.resolve(message.result);}
    });
    const cdp=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++seq;
      const timer=setTimeout(()=>{pending.delete(id);reject(Error(`Chromium CDP timeout: ${method}`));},3000);
      pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));
    });
    const evaluate=async expression=>{
      const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      assert.equal(r.exceptionDetails,undefined,JSON.stringify(r.exceptionDetails));return r.result.value;
    };
    async function waitFor(expression) {
      for(let i=0;i<40;i++){if(await evaluate(expression))return;await sleep(50)}
      assert.fail(`Browser did not reach: ${expression}`);
    }
    async function click(query){
      const point=await evaluate(`(() => { const b=${query}; if(!b||b.disabled)return null; b.scrollIntoView({block:'center',inline:'center',behavior:'instant'}); const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2; return b.contains(document.elementFromPoint(x,y))?{x,y}:null })()`);
      assert.ok(point,`No clickable control: ${query}`);
      await cdp('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
      await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
    }
    const lookup=(container,tag,text)=>`[...document.querySelectorAll(${JSON.stringify(`${container} ${tag}`)})].find(el=>el.textContent.includes(${JSON.stringify(text)}))`;
    const toolbar=text=>lookup('.array-node-toolbar','button',text);
    const node=text=>`(${lookup('.topology-stage','.equipment-node strong',text)})?.closest('button')`;
    const branch=text=>`(${node(text)})?.closest('.power-tree')`;
    const field=(label,type)=>`(${lookup('.inspector-fields','label',label)})?.querySelector('${type}')`;
    const connect=field('Connected to','select');
    const edit=async (label,value,tag='input')=>evaluate(`(() => {
      const el=${field(label,tag)}; const target=${JSON.stringify(value)};
      if(el.tagName==='SELECT'){el.value=[...el.options].find(o=>o.textContent.startsWith(target)).value;el.dispatchEvent(new Event('change',{bubbles:true}));}
      else {Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,target);el.dispatchEvent(new Event('input',{bubbles:true}));}
      return true;
    })()`);
    const summary=label=>`(${lookup('.capacity-metrics','dt',label)})?.nextElementSibling?.textContent`;
    const save=lookup('.array-header-actions','button','Save model');
    await cdp('Emulation.setDeviceMetricsOverride',{width:1470,height:1100,deviceScaleFactor:1,mobile:false});
    await cdp('Page.navigate',{url});
    await waitFor(`${summary('Estimated export')} === '126 kWac'`);
    assert.match(await evaluate(`${branch('east')}.textContent`),/50.4 kW export.*inv-east.*mod-east/);
    assert.match(await evaluate(`${branch('west')}.textContent`),/76 kW export.*inv-west.*mod-west/);
    assert.equal(await evaluate(`document.querySelector('.revenue-capacity .export-capacity strong').textContent`),'50.4 kWac');
    await click(toolbar('Add revenue meter'));
    await waitFor(`document.querySelectorAll('.hierarchy-meter > .equipment-node.revenue_meter').length===3`);
    await click(toolbar('Add transformer'));
    await waitFor(`(${connect})?.selectedOptions[0]?.textContent.startsWith('Revenue meter 3')`);
    assert.equal(await evaluate(`(${connect}).options.length`),4);
    assert.equal(await evaluate(`document.querySelector('.model-verified input').disabled`),true);
    assert.equal(await evaluate(`document.querySelector('.transformer-assignments button').disabled`),true,'bulk assignment must not move direct inverters from a different meter');
    await edit('Connected to','west','select');
    await waitFor(`${branch('west')}.textContent.includes('Transformer 2')`);
    await edit('Nameplate rating','60');
    await click(node('inv-west'));
    await edit('Connected to','Transformer 2','select');
    await waitFor(`${summary('Estimated export')} === '107 kWac'`);
    await click(node('Revenue meter 3'));
    await click(toolbar('Add inverter'));
    await waitFor(`(${connect})?.selectedOptions[0]?.textContent.startsWith('Revenue meter 3')`);
    await edit('AC rated capacity','20');
    await click(toolbar('Add module group'));
    await waitFor(`(${connect})?.selectedOptions[0]?.textContent.startsWith('Inverter')`);
    await edit('Rated module capacity','500');
    await edit('Module quantity','30');
    await waitFor(`${summary('Estimated export')} === '122 kWac'`);
    await click(`document.querySelector('.model-verified input')`);
    await click(save);
    await waitFor(`(${save})?.disabled`);
    assert.equal(saves,1);
    const persisted=await storage.get('multi');
    const assets=persisted.equipment;
    const find=name=>assets.find(a=>a.name===name);
    const third=find('Revenue meter 3'), transformer=find('Transformer 2');
    assert.equal(persisted.verified,true);
    assert.equal(third.parentId,null);
    assert.equal(transformer.parentId,'west');
    assert.equal(find('inv-west').parentId,transformer.id);
    const newInverter=assets.find(a=>a.type==='inverter'&&a.parentId===third.id);
    const newModule=assets.find(a=>a.type==='module_group'&&a.parentId===newInverter.id);
    assert.equal(newModule.moduleRatedCapacityW,'500');
    assert.equal(newModule.quantity,30);
    near(capacity.arrayCapacityModel(assets).gridExportKw,122.4);
    await cdp('Page.reload');
    await waitFor(`document.querySelectorAll('.hierarchy-meter > .equipment-node.revenue_meter').length===3 && ${summary('Estimated export')} === '122 kWac'`);
    assert.match(await evaluate(`${branch('Revenue meter 3')}.textContent`),/15 kW export/);
  } finally {
    socket?.close();
    if(chrome?.exitCode===null){chrome.kill();await once(chrome,'exit');}
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    storage.db.sqlite.close();
    rmSync(directory,{recursive:true,force:true});
  }
});
