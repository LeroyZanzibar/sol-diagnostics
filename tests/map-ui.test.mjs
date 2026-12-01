import test from 'node:test';
import assert from 'node:assert/strict';
import {harness,html,nodes,button,field,event,site,equipment,asset,monitorRecord} from './map-ui-harness.mjs';
const panel=(h,id)=>nodes(h.tree).find(n=>n.props?.id===id);
const click=(h,name)=>{const b=button(h.tree,name);assert.ok(b,`button ${name}`);b.props.onClick();h.render();};
const siteButton=(h,id)=>nodes(h.tree).find(n=>n.props?.['data-site-id']===id);
const requestCount=(h,path)=>h.requests.filter(([u])=>u.startsWith(path)).length;

test('cold monitor failure keeps excluded names gray without excluding ordinary unresolved US sites',async()=>{
 const sites=[site('newark',{name:'Newark Solar'}),site('mcdowell',{name:'mCdOwElL Project'}),site('eligible'),site('japan',{country:'JP',state:'Tokyo'})];
 let resolveMonitor;
 const h=harness({fetch:async url=>url.startsWith('/api/map-monitor')?new Promise(resolve=>{resolveMonitor=resolve;}):Response.json({equipment:[],verified:false})});
 const check=()=>{
  for(const id of ['newark','mcdowell','japan'])assert.match(html(siteButton(h,id)),/sol-map-status-not_monitored/);
  assert.match(html(siteButton(h,'eligible')),/sol-map-status-unknown/);
 };
 try{h.render({sites});await h.flush();check();resolveMonitor(new Response('Unavailable',{status:503}));await h.flush();check();assert.match(html(h.tree),/Saved monitor status is unavailable/);}
 finally{h.dispose();}
});

test('rendered map uses all configured sites, honest coordinates, global counts, synchronized pins and list',async()=>{
 const h=harness();try{
 h.render({sites:[site('a'),site('b'),site('c',{latitude:'',longitude:'',country:'JP',state:'Tokyo'})]});await h.flush();
 assert.match(html(h.tree),/3<\/strong><span>sites across all regions/);
 assert.match(html(h.tree),/Coordinates unavailable/);assert.match(html(h.tree),/Not monitored/);
 assert.equal(requestCount(h,'/api/map-monitor'),1);
 assert.equal(h.engineCalls.filter(c=>c[0]==='create').length,1);
 h.pin('b');h.render();await h.flush();assert.equal(siteButton(h,'b').props['aria-pressed'],true);
 assert.match(html(panel(h,'sol-map-site-panel')),/Site b/);assert.match(html(panel(h,'sol-map-site-panel')),/Offline/);
 assert.equal(h.engineCalls.filter(c=>c[0]==='locate').at(-1)[1].id,'b');
 field(h.tree,'Region').props.onChange(event('JP'));h.render();await h.flush();
 assert.equal(nodes(h.tree).filter(n=>n.props?.['data-site-id']).length,1);
 assert.match(html(h.tree),/3<\/strong><span>sites across all regions/);
 assert.match(html(panel(h,'sol-map-site-panel')),/No site selected/);
 assert.equal(h.engineCalls.filter(c=>c[0]==='create').length,1);
 assert.equal(requestCount(h,'/api/map-monitor'),1);
 }finally{h.dispose();}
});

test('independent panel handlers, Escape and inert state preserve exact camera calls and filters',async()=>{
 const h=harness();try{h.render({sites:[site('a'),site('b')]});await h.flush();
 field(h.tree,'Search sites').props.onChange(event('Site'));h.render();await h.flush();
 click(h,'Offline');await h.flush();h.pin('b');h.render();await h.flush();
 const cameraBefore=JSON.stringify(h.engineCalls.filter(c=>['fit','locate','orbit','create'].includes(c[0])).map(c=>[c[0],c[0]==='create'?null:c[1]]));
 click(h,'Collapse selected site');await h.flush();assert.equal(panel(h,'sol-map-site-panel').props.hidden,true);assert.equal(panel(h,'sol-map-site-panel').props.inert,true);assert.equal(panel(h,'sol-map-model-panel').props.hidden,false);
 assert.equal(h.document.activeElement.props['aria-controls'],'sol-map-site-panel');
 panel(h,'sol-map-model-panel').props.onKeyDown({key:'Escape',stopPropagation(){}});h.render();await h.flush();
 assert.equal(h.document.activeElement.props['aria-controls'],'sol-map-model-panel');
 click(h,'Site');click(h,'Array model');await h.flush();
 assert.equal(field(h.tree,'Search sites').props.value,'Site');assert.equal(button(h.tree,'Offline').props['aria-pressed'],true);
 assert.equal(siteButton(h,'b').props['aria-pressed'],true);
 assert.equal(JSON.stringify(h.engineCalls.filter(c=>['fit','locate','orbit','create'].includes(c[0])).map(c=>[c[0],c[0]==='create'?null:c[1]])),cameraBefore);
 assert.equal(requestCount(h,'/api/map-monitor'),1);
 }finally{h.dispose();}
});

test('phone starts collapsed; selection and no-result changes never reopen panels or leak old model',async()=>{
 const h=harness({phone:true});try{h.render({sites:[site('a'),site('b')]});await h.flush();
 assert.equal(panel(h,'sol-map-site-panel').props.hidden,true);assert.equal(panel(h,'sol-map-model-panel').props.hidden,true);
 h.pin('b');h.render();await h.flush();assert.equal(panel(h,'sol-map-site-panel').props.hidden,true);
 field(h.tree,'Search sites').props.onChange(event('no-such-site'));h.render();await h.flush();
 assert.match(html(panel(h,'sol-map-site-panel')),/No site selected/);assert.doesNotMatch(html(panel(h,'sol-map-model-panel')),/Site b/);
 assert.equal(h.engineCalls.filter(c=>c[0]==='update').at(-1)[1].length,0);
 click(h,'Clear filters');await h.flush();assert.equal(panel(h,'sol-map-model-panel').props.hidden,true);
 }finally{h.dispose();}
});

test('explicit refresh retains actual check time; saved-status polling; source failure preserves known online status',async()=>{
 let fail=false;const check='2026-11-27T17:00:00Z';
 const h=harness({fetch:async url=>url.startsWith('/api/equipment')?Response.json({equipment:equipment(),verified:true}):fail?Response.json({available:false,error:'Source not reachable',sourceUpdatedAt:null,sites:[{...monitorRecord('a','unknown'),lastCheckAt:null}]}):Response.json({available:true,error:null,sourceUpdatedAt:check,sites:[monitorRecord('a')]})});
 try{h.render({sites:[site('a')]});await h.flush();h.pin('a');h.render();await h.flush();
 const timestamp=nodes(panel(h,'sol-map-site-panel')).find(n=>n.type==='time');assert.equal(timestamp.props.dateTime,check);
 assert.deepEqual([...h.timers.values()].map(t=>t.ms),[900000]);assert.equal(requestCount(h,'/api/map-monitor'),1);
 fail=true;click(h,'Refresh');await h.flush();
 assert.equal(requestCount(h,'/api/map-monitor'),2);assert.match(html(panel(h,'sol-map-site-panel')),/Online/);
 assert.equal(nodes(panel(h,'sol-map-site-panel')).find(n=>n.type==='time').props.dateTime,check);
 assert.match(html(h.tree),/Source not reachable/);assert.equal(h.engineCalls.filter(c=>c[0]==='create').length,1);
 }finally{h.dispose();}
});

test('race-safe model loading aborts old site request and does not display late response',async()=>{
 const pending=new Map();
 const h=harness({fetch:async(url,options)=>url.startsWith('/api/equipment')?new Promise(resolve=>pending.set(new URL(url,'http://local').searchParams.get('siteId'),{resolve,options})):Response.json({available:true,sourceUpdatedAt:null,error:null,sites:[]})});
 try{h.render({sites:[site('a'),site('b')]});await h.flush();
 assert.equal(pending.size,0);h.pin('a');h.render();await h.flush();
 assert.ok(pending.has('a'));siteButton(h,'b').props.onClick();h.render();await h.flush();
 assert.equal(pending.get('a').options.signal.aborted,true);
 pending.get('b').resolve(Response.json({equipment:equipment('b'),verified:true}));await h.flush();
 pending.get('a').resolve(Response.json({equipment:[asset('WRONG','revenue_meter')],verified:true}));await h.flush();
 assert.match(html(panel(h,'sol-map-model-panel')),/Site b/);assert.doesNotMatch(html(panel(h,'sol-map-model-panel')),/WRONG/);
 assert.match(html(panel(h,'sol-map-site-panel')),/200 kWac/);
 }finally{h.dispose();}
});

test('monitor timeout aborts after 15 seconds; map failure retains useful list and retries',async()=>{
 let signal;const h=harness({mapFails:true,fetch:async(url,options)=>url.startsWith('/api/map-monitor')?new Promise((resolve,reject)=>{signal=options.signal;signal.addEventListener('abort',()=>reject(new Error('Aborted')));}):Response.json({equipment:[],verified:false})});
 try{h.render({sites:[site('a')]});await h.flush();assert.ok(siteButton(h,'a'));assert.match(html(h.tree),/WebGL/);
 const timeout=[...h.timers.values()].find(t=>t.ms===15000);assert.ok(timeout);timeout.fn();await h.flush();
 assert.equal(signal.aborted,true);assert.match(html(h.tree),/request timed out/);assert.match(html(panel(h,'sol-map-site-panel')),/No site selected/);
 click(h,'Retry map');await h.flush();assert.equal(h.engineCalls.filter(c=>c[0]==='create').length,2);
 }finally{h.dispose();}
});

test('saved topology, independent capacities, accessible inverter details, draft and large fleet expansion',async()=>{
 const items=equipment();for(let i=0;i<27;i++){items.push(asset(`fleet-${i}`,'inverter','tx'),asset(`fleet-mod-${i}`,'module_group',`fleet-${i}`));}
 const h=harness({modelOnly:true});try{
 h.render({saved:{siteId:'a',equipment:items,verified:false,loading:false,error:''},siteName:'Site a',onRetry(){}});await h.flush();
 assert.match(html(h.tree),/Saved draft/);assert.match(html(h.tree),/Direct meter/);assert.match(html(h.tree),/1 weather sensors/);
 assert.equal(nodes(h.tree).filter(n=>n.props?.className==='sol-map-inverter-node').length,29);
 assert.equal(nodes(h.tree).filter(n=>n.props?.className==='sol-map-inverter-node'&&n.props.hidden).length,4);
 click(h,'Show more (4)');await h.flush();assert.equal(nodes(h.tree).filter(n=>n.props?.className==='sol-map-inverter-node'&&n.props.hidden).length,0);
 const inv=nodes(h.tree).find(n=>n.type==='button'&&n.props.className?.includes('sol-map-device-inverter'));inv.props.onFocus();h.render();
 assert.match(html(h.tree),/Installed AC: 100 kWac/);assert.match(html(h.tree),/Module DC: 112.5 kWp/);
 click(h,'Show fewer');await h.flush();
 }finally{h.dispose();}
});

test('missing and invalid models never show a fabricated diagram',async()=>{
 const h=harness({modelOnly:true});try{
 h.render({saved:{siteId:'a',equipment:[],verified:false,loading:false,error:''},siteName:'Site a',onRetry(){}});await h.flush();assert.match(html(h.tree),/No saved array model/);
 h.render({saved:{siteId:'a',equipment:[asset('broken','inverter','missing')],verified:false,loading:false,error:''},siteName:'Site a',onRetry(){}});await h.flush();
 assert.match(html(h.tree),/Invalid saved model/);assert.doesNotMatch(html(h.tree),/class="sol-map-electrical"/);
 }finally{h.dispose();}
});

test('configuration changes refresh source and represented regions without reconstructing map',async()=>{
 const h=harness();try{h.render({sites:[site('a')]});await h.flush();
 field(h.tree,'Region').props.onChange(event('US-NC'));h.render();await h.flush();
 h.render({sites:[site('new',{country:'CA',state:'BC'})]});await h.flush();
 assert.equal(field(h.tree,'Region').props.value,'all');assert.match(html(field(h.tree,'Region')),/British Columbia/);assert.doesNotMatch(html(field(h.tree,'Region')),/North Carolina/);
 assert.equal(requestCount(h,'/api/map-monitor'),2);assert.equal(h.engineCalls.filter(c=>c[0]==='create').length,1);
 }finally{h.dispose();}
});
