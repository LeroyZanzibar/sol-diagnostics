import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {FindingStore} from '../db/finding-store.mjs';
import {fixture,plain,load} from './monthly-confirmed-loss-fixture.mjs';
import {home,html,button,performance,finding,method,XLSX,visibility,review,periods} from './outage-only-ui-harness.mjs';
const base={equipmentId:'@site',type:'Underperformance',startDateTime:'2026-06-30T23:45:00Z',endDateTime:'2026-07-01T00:30:00Z',timezone:'UTC',estimatedLossKwh:120};
const number=x=>Number(x.n)/Number(x.d);
async function select(f,id){const s=f.runtime.inputs.read('site'),c={...s.configuration,irradianceChannelId:id},p=f.runtime.inputs.preview('site',s.revision,c);await f.runtime.validateSelection('site',c);f.runtime.inputs.saveConfiguration('site',s.revision,c,p.token);}
test('manual reporting reuses selected logical irradiance, aliases and conflict exclusion at current revision',async t=>{
 const f=fixture(t);f.db.sqlite.prepare('INSERT INTO site_settings(id,name,latitude,longitude) VALUES (?,?,?,?)').run('site','Manual site','5.6','-0.18');
 const store=new FindingStore(f.db);const saved=store.saveManual('site',{...base,requestId:randomUUID()});
 const a={id:'a',equipmentId:'weather-a',measurement:'Irradiance',unit:'W/m²'},alias={...a,id:'alias',measurement:'POA irradiance'},b={...a,id:'b',equipmentId:'weather-b',unit:'Wh/m²'};
 async function commit(rows){const s=f.performance.site('site'),p=await s.stage({source:'csv',fileName:'synthetic',timezone:'UTC',intervalMinutes:30,modelRevision:'test'},rows);s.commit(p.stageId,{previewToken:p.previewToken,approveOverlap:true,modelRevision:'test',actor:'Local Analyst'});}
 const row=(channel,timestamp,value)=>({channel,timestamp,value});
 await commit([row(a,'2026-06-30T23:30:00Z',100),row(alias,'2026-07-01T00:00:00Z',100),row(b,'2026-06-30T23:30:00Z',0),row(b,'2026-07-01T00:00:00Z',0)]);
 const read=()=>f.bindings().readManualFindings('site')[0];
 assert.equal(read().allocation.method,'elapsed','competing sensors are not summed or guessed');
 await select(f,'alias');let issue=read();assert.deepEqual(plain(issue.allocation.channelIds),['a','alias']);assert.equal(issue.intervalLosses[0].lossKwh,40);assert.equal(issue.intervalLosses[1].lossKwh,80);
 let loss=await f.loss();assert.equal(number(loss.months['2026-06'].value),40);assert.equal(number(loss.months['2026-07'].value),80);
 await select(f,'b');assert.equal(read().allocation.method,'elapsed','all-zero selected series falls back');
 await commit([row(b,'2026-07-01T00:00:00Z',400)]);issue=read();assert.equal(issue.allocation.method,'resource');assert.equal(issue.intervalLosses[0].lossKwh,120);
 await select(f,'a');await commit([row(alias,'2026-06-30T23:30:00Z',200)]);issue=read();assert.equal(issue.intervalLosses.length,1,'conflicting aliases excluded, not summed');assert.equal(issue.intervalLosses[0].lossKwh,120);
 const key=issue.eventKey;store.saveManual('site',{...base,id:saved.id,version:1,status:'Unreviewed',requestId:randomUUID()});loss=plain(await f.service().readMonthlyReviewedLoss('site'));assert.equal(number(loss.unconfirmedLoss.months['2026-07'].value),120);assert.equal(read().eventKey,key);
 await f.reopen();assert.equal(read().allocation.method,'resource');assert.equal(read().status,'Unreviewed');
});
test('first telemetry import cannot change location-bound manual reporting or event instants',async t=>{
 const f=fixture(t);f.db.sqlite.prepare('INSERT INTO site_settings(id,name,latitude,longitude) VALUES (?,?,?,?)').run('site','Late import timezone','40.7','-74');
 const store=new FindingStore(f.db),saved=store.saveManual('site',{...base,startDateTime:'2026-07-01T00:00:00Z',endDateTime:'2026-07-01T01:00:00Z',requestId:randomUUID()});
 assert.equal(number((await f.loss()).months['2026-06'].value),120);
 const data=f.performance.site('site'),preview=await data.stage({source:'csv',fileName:'timezone-first-import',timezone:'America/Los_Angeles',intervalMinutes:60,modelRevision:'test'},[{timestamp:'2026-07-01T00:00:00Z',channel:{id:'poa',equipmentId:'weather',measurement:'Irradiance',unit:'Wh/m²'},value:100}]);
 data.commit(preview.stageId,{previewToken:preview.previewToken,approveOverlap:false,modelRevision:'test',actor:'Local Analyst'});
 const issue=f.bindings().readManualFindings('site')[0];assert.equal(issue.timezone,'America/New_York');assert.equal(issue.startDateTime,saved.startDateTime);
 assert.equal(number((await f.loss()).months['2026-06'].value),120);assert.deepEqual(store.getManual('site',saved.id),saved,'Read-time reporting must not rewrite the original input');
});
test('DST elapsed fallback uses actual duration and local-month clipping without duplicate totals',async t=>{
 const f=fixture(t);f.db.sqlite.prepare('INSERT INTO site_settings(id,name,latitude,longitude) VALUES (?,?,?,?)').run('site','DST','40.7','-74');
 const store=new FindingStore(f.db);store.saveManual('site',{...base,startDateTime:'2024-10-31T23:00:00-04:00',endDateTime:'2024-11-03T02:00:00-05:00',timezone:'America/New_York',estimatedLossKwh:520,requestId:randomUUID()});
 const issue=f.bindings().readManualFindings('site')[0],loss=await f.loss();
 // Independent elapsed oracle: 1 October hour + 51 November hours (including repeated hour).
 assert.equal(issue.durationMinutes,3120);assert.equal(number(loss.months['2024-10'].value),10);assert.equal(number(loss.months['2024-11'].value),510);
 const clipped=periods.clipIssueToReport(issue,{from:'2024-11-03',through:'2024-11-03'});assert.equal(clipped.estimatedLossKwh,30);
});
test('local ambiguous/nonexistent dates are rejected, explicit DST occurrences accepted',async t=>{
 const f=fixture(t);f.db.sqlite.prepare('INSERT INTO site_settings(id,name,latitude,longitude) VALUES (?,?,?,?)').run('site','DST','40.7','-74');
 const bindings=f.bindings(),time=load('app/telemetry-time.ts'),api=load('app/api/manual-findings/route.ts',{...bindings,...time,manualTimezone:()=> 'America/New_York'});
 const post=(startDateTime,endDateTime)=>api.POST(new Request('http://test/api/manual-findings',{method:'POST',body:JSON.stringify({...base,siteId:'site',startDateTime,endDateTime,requestId:randomUUID()})}));
 assert.equal((await post('2024-11-03T01:30','2024-11-03T03:00')).status,409);assert.equal((await post('2024-03-10T02:30','2024-03-10T04:00')).status,409);
 const response=await post('2024-11-03T01:30:00-04:00','2024-11-03T01:30:00-05:00');assert.equal(response.status,200);assert.equal((await response.json()).issues[0].durationMinutes,60);
});
test('actual Findings render/export supports manual-only and mixed results without restoring retired detectors',()=>{
 const manual=finding('manual-one',{...base,origin:'manual',eventKey:'manual:one',evidenceSignature:undefined,status:'Confirmed',name:'Manual outage',enteredLossKwh:120,version:1,updatedAt:'2026-07-01T00:00:00Z',intervalLosses:[{timestamp:'2026-06-30T23:45:00Z',intervalMinutes:45,lossKwh:120}],allocation:{method:'elapsed'}});
 for(const data of [null,performance('run',[finding('automatic'),finding('retired',{type:'Underperformance',name:'Retired detector'})])]){
  const h=home({performance:data,reviewsRetrievedAt:data?'now':'',manualState:{siteId:'site',issues:[manual],ready:true,error:'',retrievedAt:'now'}});
  let tree=h.render(),markup=html(tree);assert.match(markup,/Manual outage/);assert.match(markup,/manual-badge/);assert.doesNotMatch(markup,/Retired detector/);
  const add=button(tree,'Add finding');assert.ok(add);add.props.onClick();assert.equal(h.state.manualDialog,'new');
  button(tree,'Export XLSX').props.onClick();const book=h.getBook();assert.ok(book.SheetNames.includes('Manual findings'));assert.equal(XLSX.utils.sheet_to_json(book.Sheets['Manual findings'])[0].enteredLossKwh,120);
  const rows=XLSX.utils.sheet_to_json(book.Sheets['Analyst reviews']),row=rows.find(x=>x.issueId===manual.id);assert.equal(row.savedDecision,'Confirmed');assert.equal(row.evidenceSignature,'');assert.equal(row.reviewVersion,1);
  const ctx=h.render();h.state.view='summaries';tree=h.render();const summary=(function walk(n){if(!n||typeof n!=='object')return; if(n.props?.reportContext)return n;for(const child of [n.props?.children].flat(Infinity)){const got=walk(child);if(got)return got;}})(tree);
  assert.equal(summary.props.reportContext.reviewRetrievedAt,'now','manual-only summaries and their export are ready');
 }
 for(const path of ['app/MonthlyWorkspace.tsx','app/MonthlyCharts.tsx','app/monthly-chart-model.ts'])assert.match(readFileSync(path,'utf8'),/current manual findings/,'Reporting labels must disclose manual contributions: '+path);
 assert.equal(visibility.isIssueVisible(manual,visibility.defaultIssueVisibility),true);assert.equal(review.effectiveReviewStatus(manual), 'Confirmed');assert.equal(visibility.isIssueVisible({...manual,origin:undefined},visibility.defaultIssueVisibility),false);
});
