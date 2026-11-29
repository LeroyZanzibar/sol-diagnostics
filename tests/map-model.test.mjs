import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSource} from './source-module.mjs';
const regions=loadSource('app/map-regions.ts',[],loadSource('app/map-subdivisions.ts'));
const m={...regions,...loadSource('app/map-model.ts',[],regions)};
const site=(id,more={})=>({id,name:id,city:'',country:'US',state:'NC',latitude:'35',longitude:'-80',...more});
const asset=(id,type,parentId=null,more={})=>({id,siteId:'a',name:id,type,parentId,acRatedCapacityKw:'100',moduleRatedCapacityW:'450',quantity:250,...more});
const equipment=[asset('m','revenue_meter'),asset('t','transformer','m',{pvCeilingOverrideKw:'1'}),asset('i','inverter','t'),asset('d','inverter','m'),asset('p','module_group','i'),asset('q','module_group','d'),asset('w','weather_sensor')];
test('coordinates reject blanks, nulls, booleans, invalid and out-of-range; real zero survives',()=>{
 for(const value of ['', ' ', null, undefined, true, 'NaN', 'Infinity','91'])assert.equal(m.coordinates(site('a',{latitude:value})),null);
 assert.deepEqual(Array.from(m.coordinates(site('a',{latitude:'0',longitude:'0'}))),[0,0]);
});
test('region hierarchy is represented-only, country-qualified, with explicit unspecified',()=>{
 const sites=[site('a',{state:'North Carolina'}),site('b'),site('c',{country:'CA',state:'BC'}),site('d',{country:'JP',state:'Tokyo'}),site('e',{country:'',state:''}),site('f',{state:''})];
 const choices=m.regionChoices(sites);
 assert.equal(choices[0].key,'all');
 assert.equal(choices.filter(c=>c.key==='US-NC').length,1);
 assert.ok(choices.some(c=>c.key==='CA-BC'));
 assert.ok(choices.some(c=>c.key==='JP-13'));
 assert.ok(choices.some(c=>c.key==='US:unspecified'));
 assert.ok(choices.some(c=>c.key==='unspecified'));
 assert.equal(m.filterSites(sites,{},'','US-NC','all').length,2);
 assert.equal(m.filterSites(sites,{},'','US','all').length,3);
 assert.equal(m.regionChoices([sites[2]]).some(c=>c.key==='US'),false);
});
test('global status counts and filtering are independent; missing is unknown',()=>{
 const sites=[site('a'),site('b'),site('c'),site('d')], statuses={a:{status:'online'},b:{status:'offline'},c:{status:'not_monitored'}};
 assert.deepEqual({...m.statusCounts(sites,statuses)},{online:1,offline:1,unknown:1,not_monitored:1});
 assert.equal(m.filterSites(sites,statuses,'nonexistent','all','offline').length,0);
 assert.equal(m.statusFor(site('j',{country:'JP'}),{}),'not_monitored');
 assert.equal(m.statusFor(site('missing',{country:''}),{}),'unknown');
 assert.equal(m.statusFor(site('invalid',{country:'XX'}),{}),'unknown');
});
test('installed capacity uses inverter AC and module watts times quantity, never ceilings',()=>{
 const model=m.equipmentModel(equipment,'a');
 assert.equal(model.acKw,200);assert.equal(model.dcKw,225);assert.equal(model.ratio,1.125);
 assert.equal(model.counts.modules,500);assert.equal(model.counts.weather_sensor,1);
 assert.equal(model.children.get('m').find(n=>n.id==='d').parentId,'m');
 assert.equal(model.children.get('t')[0].id,'i');assert.equal(model.errors.length,0);
});
test('incomplete and malformed models do not publish partial totals or invented topology',()=>{
 assert.equal(m.equipmentModel([],'a').acKw,null);
 for(const change of [{acRatedCapacityKw:''},{acRatedCapacityKw:'0'},{acRatedCapacityKw:'-1'},{acRatedCapacityKw:'Infinity'}]){
  const changed=equipment.map(n=>n.id==='i'?{...n,...change}:n);assert.equal(m.equipmentModel(changed,'a').acKw,null);
 }
 const partial=equipment.filter(n=>n.id!=='q');assert.equal(m.equipmentModel(partial,'a').dcKw,null);
 const invalid=equipment.map(n=>n.id==='d'?{...n,parentId:'missing'}:n);
 assert.ok(m.equipmentModel(invalid,'a').errors.length);assert.equal(m.equipmentModel(invalid,'a').ratio,null);
 assert.ok(m.equipmentModel([...equipment,equipment[0]],'a').errors.length);
 assert.ok(m.equipmentModel(equipment,'wrong-site').errors.length);
 assert.equal(m.equipmentModel(equipment.map(n=>n.id==='q'?{...n,quantity:0}:n),'a').dcKw,null);
});
test('monitor updates retain known evidence during source failure without manufacturing timestamps',()=>{
 const old={a:{siteId:'a',status:'online',lastCheckAt:'2026-11-27T17:00:00Z'}};
 const merged=m.mergeMonitor(old,{available:false,sites:[{siteId:'a',status:'unknown',lastCheckAt:null}]});
 assert.equal(merged.a.status,'online');assert.equal(merged.a.lastCheckAt,old.a.lastCheckAt);
 assert.equal(m.mergeMonitor(old,{available:true,sites:[{siteId:'a',status:'offline',lastCheckAt:'2026-11-28T17:00:00Z'}]}).a.status,'offline');
 assert.equal(m.checkTime(null),'Not checked');assert.equal(m.checkTime('bad'),'Not checked');
});
