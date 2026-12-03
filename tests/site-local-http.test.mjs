import test from 'node:test';
import assert from 'node:assert/strict';
import {monthlyFixture} from './selfhost/monthly-fixture.mjs';

test('production HTTP: UTC dataset, automatic local default, analysis, freshness and immutable history',{timeout:180000},async t=>{
 const f=await monthlyFixture(t);await f.start();
 const saveLocation=async(latitude,longitude)=>{
  const response=await fetch(f.base+'/api/site-settings',{method:'PUT',headers:{Authorization:f.authorization,'Content-Type':'application/json'},body:JSON.stringify({id:f.siteId,name:'Synthetic Cedar Creek Solar',country:'US',latitude,longitude})});
  const data=await response.json();assert.equal(response.status,200,JSON.stringify(data));return data.site;
 };
 assert.equal((await saveLocation('44.94','-123.03')).siteTimezone.timezone,'America/Los_Angeles');
 const readings=[];
 for(let n=0;n<73;n++){
  const timestamp=new Date(Date.parse('2026-10-31T07:00:00Z')+n*3600000).toISOString();
  const h=new Date(timestamp).getUTCHours(),daylight=h>=15&&h<=23;
  for(const [equipmentId,measurement,unit,value] of [['meter','Energy','kWh',daylight?20:0],['inv1','Energy','kWh',daylight?10:0],['inv2','Energy','kWh',daylight?10:0],['@site','Expected Production','kWh',daylight?20:0],['weather','Irradiance','W/m²',daylight?600:0]])readings.push({timestamp,equipmentId,measurement,unit,value});
 }
 await f.commit(readings);
 const initial=await f.request('/api/performance-data?siteId='+f.siteId);
 assert.equal(initial.dataset.timezone,'UTC');assert.equal(initial.siteTimezone.timezone,'America/Los_Angeles');
 const p=await f.request('/api/performance-data',{action:'preview',siteId:f.siteId,timestampConvention:'start',intervalMinutes:60,readings});
 assert.equal(p.preview.metadata.timezone,'America/Los_Angeles');assert.equal(p.preview.counts.changed,0);assert.equal(p.preview.counts.added,0);
 await f.request('/api/performance-data',{action:'cancel',siteId:f.siteId,stageId:p.preview.stageId});
 const localFold=[['2026-11-01T01:00:00-07:00','2026-11-01T08:00:00.000Z'],['2026-11-01T01:00:00-08:00','2026-11-01T09:00:00.000Z']].map(([timestamp,utc])=>({...readings.find(r=>r.timestamp===utc&&r.equipmentId==='inv1'),timestamp}));
 const foldPreview=await f.request('/api/performance-data',{action:'preview',siteId:f.siteId,timestampConvention:'start',intervalMinutes:60,readings:localFold});
 assert.equal(foldPreview.preview.counts.overlapping,2);assert.equal(foldPreview.preview.counts.changed,0);assert.equal(foldPreview.preview.counts.added,0);
 await f.request('/api/performance-data',{action:'cancel',siteId:f.siteId,stageId:foldPreview.preview.stageId});
 for(const [timestamp] of [['2026-11-01T01:00:00','ambiguous'],['2026-03-08T02:00:00','nonexistent']]){
  const bad=await f.request('/api/performance-data',{action:'preview',siteId:f.siteId,timestampConvention:'start',intervalMinutes:60,readings:[{timestamp,equipmentId:'inv1',measurement:'Energy',unit:'kWh',value:10}]},400);
  assert.match(bad.error,/offset|daylight|ambiguous|nonexistent/i);
 }
 const started=await f.request('/api/performance-summary',{siteId:f.siteId,action:'reanalyze'},202);
 const attempt=started.progress.attemptId;let result;
 for(let i=0;i<200;i++){
  const response=await fetch(f.base+`/api/performance-summary?siteId=${f.siteId}&attemptId=${attempt}`,{headers:{Authorization:f.authorization}});
  result=await response.json();assert.ok([200,202].includes(response.status),JSON.stringify(result));
  if(result.hasData)break;
  if(result.error)throw Error(JSON.stringify(result));
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.equal(result.hasData,true,JSON.stringify(result));assert.equal(result.timeZone,'America/Los_Angeles');
 assert.equal(result.methodology.timezone,'America/Los_Angeles');assert.equal(result.dataFreshness.status,'current');
 const published=f.inspect(db=>db.prepare('SELECT summary FROM performance_summaries WHERE site_id=?').get(f.siteId));
 assert.equal(JSON.parse(published.summary).analysisRunId,attempt);
 const historyBefore=f.inspect(db=>db.prepare('SELECT * FROM analysis_runs').all());
 const inputsBefore=f.inspect(db=>db.prepare('SELECT * FROM telemetry_imports').all());
 await saveLocation('40.7','-74');
 const freshness=await f.request(`/api/analysis-freshness?siteId=${f.siteId}&runId=${attempt}`);assert.equal(freshness.status,'older');
 const retained=await f.request(`/api/performance-summary?siteId=${f.siteId}&attemptId=${attempt}`);
 assert.equal(retained.methodology.timezone,'America/Los_Angeles');assert.equal(retained.dataFreshness.status,'older');
 assert.deepEqual(f.inspect(db=>db.prepare('SELECT * FROM analysis_runs').all()),historyBefore);
 assert.deepEqual(f.inspect(db=>db.prepare('SELECT * FROM telemetry_imports').all()),inputsBefore);
 assert.equal((await f.request('/api/performance-data?siteId='+f.siteId)).dataset.timezone,'UTC');
});
