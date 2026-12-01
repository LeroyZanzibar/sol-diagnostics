import test from 'node:test';
import assert from 'node:assert/strict';
import {harness,html,nodes,button,field,event,site,equipment,monitorRecord} from './map-ui-harness.mjs';
const response=(status='online',more={})=>Response.json({available:true,sourceUpdatedAt:'2026-11-30T12:00:00Z',error:null,sites:[monitorRecord('a',status)],...more});
const monitors=h=>h.requests.filter(([url])=>url==='/api/map-monitor');
const equipmentReads=h=>h.requests.filter(([url])=>url.startsWith('/api/equipment'));
const selected=h=>nodes(h.tree).filter(n=>n.props?.['data-site-id']&&n.props['aria-pressed']);
const camera=h=>h.engineCalls.filter(c=>['fit','locate','orbit','create','destroy'].includes(c[0])).length;
const click=async(h,label)=>{button(h.tree,label).props.onClick();h.render();await h.flush();};
const start=async h=>{h.render({sites:[site('a')]});await h.flush();};

test('visible ROC refreshes saved status after 15 minutes without equipment, camera, selection or panel reset',async()=>{
 let status='offline';const h=harness({fetch:async url=>url.startsWith('/api/equipment')?Response.json({equipment:equipment(),verified:true}):response(status)});
 try{await start(h);assert.equal(selected(h).length,0);assert.equal(equipmentReads(h).length,0);
 h.fire(900000);await h.flush();assert.equal(monitors(h).length,2);assert.equal(selected(h).length,0);assert.equal(equipmentReads(h).length,0);
 h.pin('a');h.render();await h.flush();await click(h,'Collapse array model');
 field(h.tree,'Search sites').props.onChange(event('Site'));h.render();await h.flush();const before=camera(h);
 status='online';h.fire(900000);await h.flush();
 assert.equal(monitors(h).length,3);assert.equal(equipmentReads(h).length,1);assert.equal(camera(h),before);assert.equal(selected(h)[0].props['data-site-id'],'a');
 assert.equal(field(h.tree,'Search sites').props.value,'Site');assert.equal(nodes(h.tree).find(n=>n.props?.id==='sol-map-model-panel').props.hidden,true);
 assert.match(html(h.tree),/sol-map-selected-status sol-map-status-online/);assert.match(html(h.tree),/sol-map-status-online"><dd>1/);
 assert.equal(h.engineCalls.filter(c=>c[0]==='update').at(-1)[2].a.status,'online');
 assert.ok(monitors(h).every(([,options])=>options.cache==='no-store'));
 }finally{h.dispose();}assert.equal(h.timers.size,0);
});

for (const selectedId of ['a','b']) test(`status-only membership changes preserve camera with ${selectedId === 'a' ? 'retained' : 'filtered-out'} selection and nonempty results`,async()=>{
 let bStatus='offline';
 const h=harness({fetch:async url=>url.startsWith('/api/equipment')?Response.json({equipment:equipment(selectedId),verified:true}):Response.json({available:true,error:null,sourceUpdatedAt:'2026-11-30T15:00:00Z',sites:[monitorRecord('a','offline'),monitorRecord('b',bStatus)]})});
 try{
  h.render({sites:[site('a'),site('b',{latitude:'31',longitude:'-99'})]});await h.flush();
  await click(h,'Offline');h.pin(selectedId);h.render();await h.flush();await click(h,'Collapse array model');
  field(h.tree,'Search sites').props.onChange(event('Site'));h.render();await h.flush();
  const before=camera(h);bStatus='online';h.fire(900000);await h.flush();
  assert.equal(camera(h),before,'status-only removal must not fit even when results remain nonempty');
  assert.deepEqual(selected(h).map(n=>n.props['data-site-id']),selectedId==='a'?['a']:[]);
  assert.deepEqual(nodes(h.tree).filter(n=>n.props?.['data-site-id']).map(n=>n.props['data-site-id']),['a']);
  assert.equal(button(h.tree,'Offline').props['aria-pressed'],true);assert.equal(field(h.tree,'Search sites').props.value,'Site');
  assert.equal(nodes(h.tree).find(n=>n.props?.id==='sol-map-model-panel').props.hidden,true);
  assert.match(html(h.tree),/sol-map-status-online"><dd>1/);assert.match(html(h.tree),/sol-map-status-offline"><dd>1/);
  const update=h.engineCalls.filter(c=>c[0]==='update').at(-1);assert.deepEqual(update[1].map(s=>s.id),['a']);assert.equal(update[2].b.status,'online');assert.equal(update[3],selectedId==='a'?'a':null);
  // Status-only growth is not navigation either; cleared selection must not resurrect.
  bStatus='offline';h.fire(900000);await h.flush();assert.equal(camera(h),before);
  assert.deepEqual(h.engineCalls.filter(c=>c[0]==='update').at(-1)[1].map(s=>s.id),['a','b']);
  assert.deepEqual(selected(h).map(n=>n.props['data-site-id']),selectedId==='a'?['a']:[]);assert.equal(equipmentReads(h).length,1);
  await click(h,'Fit results');assert.equal(camera(h),before+1);assert.deepEqual(h.engineCalls.at(-1)[1].map(s=>s.id),['a','b']);
 }finally{h.dispose();}
});

test('initial/delayed geography and deliberate region, query, status and selection navigation still move the camera',async()=>{
 const h=harness();const fits=()=>h.engineCalls.filter(c=>c[0]==='fit');
 try{
  h.render({sites:[]});await h.flush();assert.ok(fits().length);const initial=fits().length;
  const sites=[site('a'),site('b',{state:'TX',latitude:'31',longitude:'-99'})];
  h.render({sites});await h.flush();assert.equal(fits().length,initial+1);assert.deepEqual(fits().at(-1)[1].map(s=>s.id),['a','b']);
  sites[0]={...sites[0],latitude:'36'};h.render({sites:[...sites]});await h.flush();assert.equal(fits().length,initial+2);assert.equal(fits().at(-1)[1][0].latitude,'36');
  // A semantically identical site array is not navigation.
  h.render({sites:sites.map(s=>({...s}))});await h.flush();assert.equal(fits().length,initial+2);
  field(h.tree,'Region').props.onChange(event('US-NC'));h.render();await h.flush();assert.equal(fits().length,initial+3);assert.deepEqual(fits().at(-1)[1].map(s=>s.id),['a']);
  field(h.tree,'Search sites').props.onChange(event('Site a'));h.render();await h.flush();assert.equal(fits().length,initial+4);
  await click(h,'Online');assert.equal(fits().length,initial+5);
  h.pin('a');h.render();await h.flush();assert.equal(h.engineCalls.filter(c=>c[0]==='locate').at(-1)[1].id,'a');
  await click(h,'Fit results');assert.equal(fits().length,initial+6);assert.deepEqual(fits().at(-1)[1].map(s=>s.id),['a']);
  assert.equal(h.engineCalls.filter(c=>c[0]==='create').length,1);
 }finally{h.dispose();}
});

test('automatic status change preserves filter-out clearing and never selects a replacement',async()=>{
 let status='offline';const h=harness({fetch:async url=>url.startsWith('/api/equipment')?Response.json({equipment:[],verified:false}):response(status)});
 try{await start(h);await click(h,'Offline');h.pin('a');h.render();await h.flush();status='online';h.fire(900000);await h.flush();
 assert.equal(selected(h).length,0);assert.match(html(h.tree),/No site selected/);await click(h,'All');assert.equal(selected(h).length,0);assert.equal(equipmentReads(h).length,1);
 }finally{h.dispose();}
});

test('hidden mount pauses reads, visible resume is immediate, and repeated visibility events cannot overlap',async()=>{
 const pending=[];const h=harness({fetch:async(url,options)=>new Promise(resolve=>pending.push({resolve,options}))});
 try{h.visibility('hidden');await start(h);assert.equal(monitors(h).length,0);assert.equal(h.timers.size,0);
 h.visibility('visible');await h.flush();assert.equal(monitors(h).length,1);
 h.visibility('visible');await h.flush();assert.equal(monitors(h).length,1);assert.equal([...h.timers.values()].filter(t=>t.ms===900000).length,0);
 pending[0].resolve(response());await h.flush();h.visibility('hidden');await h.flush();assert.equal(h.timers.size,0);
 h.visibility('visible');await h.flush();assert.equal(monitors(h).length,2);
 h.visibility('hidden');await h.flush();assert.equal(pending[1].options.signal.aborted,true);
 pending[1].resolve(response('offline'));await h.flush();assert.doesNotMatch(html(h.tree),/sol-map-status-offline"><dd>1/);
 h.visibility('visible');await h.flush();assert.equal(monitors(h).length,3);
 }finally{h.dispose();}assert.equal(h.timers.size,0);assert.equal(h.listeners.get('visibilitychange')?.size,0);
});

test('timeout bounds even an abort-ignoring body, retains evidence, rejects late commits and recovers automatically',async()=>{
 let count=0,late;const h=harness({fetch:async()=>++count===1?response('offline'):count===2?{ok:true,json:()=>new Promise(resolve=>{late=resolve;})}:response('online')});
 try{await start(h);h.fire(900000);await h.flush();assert.equal(monitors(h).length,2);
 assert.equal([...h.timers.values()].filter(t=>t.ms===900000).length,0);h.fire(15000);await h.flush();
 assert.equal(monitors(h)[1][1].signal.aborted,true);assert.match(html(h.tree),/request timed out/);assert.match(html(h.tree),/sol-map-status-offline"><dd>1/);assert.equal(button(h.tree,'Refresh').props.disabled,false);
 h.fire(900000);await h.flush();assert.match(html(h.tree),/sol-map-status-online"><dd>1/);assert.doesNotMatch(html(h.tree),/request timed out/);
 late({available:true,sites:[monitorRecord('a','offline')],sourceUpdatedAt:'2000-01-01T00:00:00Z'});await h.flush();assert.match(html(h.tree),/sol-map-status-online"><dd>1/);assert.doesNotMatch(html(h.tree),/2000/);
 }finally{h.dispose();}
});

test('HTTP, malformed and unavailable responses preserve evidence and error through retry until valid recovery',async()=>{
 const outcomes=[()=>response('offline'),()=>new Response('',{status:503}),()=>Response.json({sites:null}),()=>response('unknown',{available:false,error:'Source unavailable',sourceUpdatedAt:null,sites:[{...monitorRecord('a','unknown'),lastCheckAt:null,evidenceAt:null}]}),()=>response('online')];
 const h=harness({fetch:async()=>outcomes.shift()()});
 try{await start(h);for(const message of [/Saved monitor status is unavailable/,/Invalid monitor response/,/Source unavailable/]){h.fire(900000);await h.flush();assert.match(html(h.tree),message);assert.match(html(h.tree),/sol-map-status-offline"><dd>1/);}
 h.fire(900000);await h.flush();assert.match(html(h.tree),/sol-map-status-online"><dd>1/);assert.doesNotMatch(html(h.tree),/sol-map-source-error/);
 }finally{h.dispose();}
});

test('manual replacement, siteKey replacement and unmount abort old reads and prevent late state or timers',async()=>{
 const pending=[];const h=harness({fetch:async(url,options)=>new Promise(resolve=>pending.push({resolve,options}))});
 await start(h);
 // Invoke the real handler directly to cover replacement even before the disabled button re-renders.
 const refresh=button(h.tree,'Refreshing…');refresh.props.onClick();h.render();await h.flush();assert.equal(pending[0].options.signal.aborted,true);assert.equal(monitors(h).length,2);
 h.render({sites:[site('a'),site('b')]});await h.flush();assert.equal(pending[1].options.signal.aborted,true);assert.equal(monitors(h).length,3);
 pending[2].resolve(response('online'));await h.flush();pending[0].resolve(response('offline'));pending[1].resolve(response('offline'));await h.flush();assert.match(html(h.tree),/sol-map-status-online"><dd>1/);
 h.fire(900000);await h.flush();h.dispose();assert.equal(pending[3].options.signal.aborted,true);assert.equal(h.timers.size,0);
 pending[3].resolve(response('offline'));await h.flush();assert.equal(h.timers.size,0);assert.match(html(h.tree),/sol-map-status-online"><dd>1/);assert.equal(h.listeners.get('visibilitychange')?.size,0);
});
