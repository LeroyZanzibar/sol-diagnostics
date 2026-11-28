import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {monthlyFixture} from './monthly-fixture.mjs';
import {seedMonthlyLossRun,saveLossReview,lossRequest,monthlyLossIssues} from './monthly-confirmed-loss-fixture.mjs';
const value=x=>Number(x.n)/Number(x.d);
const protectedTables=['analysis_runs','analysis_jobs','performance_summaries','issue_event_reviews','issue_review_changes'];
const retained=f=>f.inspect(db=>({tables:Object.fromEntries(protectedTables.map(t=>[t,db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()])),objects:db.prepare('SELECT key,path FROM __sol_objects ORDER BY key').all().map(x=>[x.key,createHash('sha256').update(readFileSync(join(f.directory,'objects',x.path))).digest('hex')])}));
test('production HTTP manual findings and comments: no analysis, resource corrections, populated histories and restart',{timeout:180000},async t=>{
 const f=await monthlyFixture(t,{directory:process.env.SOL_MANUAL_HTTP_EVIDENCE});await f.start();
 const get=()=>lossRequest(f,`/api/manual-findings?siteId=${f.siteId}`),monthly=()=>lossRequest(f,`/api/monthly-data?siteId=${f.siteId}`);
 const save=p=>lossRequest(f,'/api/manual-findings',{body:{siteId:f.siteId,requestId:randomUUID(),...p}});
 const thread=(id,origin='manual',runId='')=>`/api/finding-comments?${new URLSearchParams({siteId:f.siteId,issueId:id,origin,runId})}`;
 const postComment=(issueId,p,origin='manual',runId='')=>lossRequest(f,'/api/finding-comments',{body:{siteId:f.siteId,issueId,origin,runId,requestId:randomUUID(),...p}});
 assert.equal((await get()).issues.length,0);assert.equal(f.inspect(db=>db.prepare('SELECT COUNT(*) n FROM analysis_runs').get().n),0);
 const base={equipmentId:'@site',type:'Underperformance',startDateTime:'2026-01-31T23:30:00Z',endDateTime:'2026-02-01T01:30:00Z',estimatedLossKwh:120};
 const requestId=randomUUID(),created=await save({...base,requestId,initialComment:'Manual initial comment'}),id=created.finding.id;
 assert.equal(created.finding.status,'Confirmed');assert.equal(created.issues[0].allocation.method,'elapsed');assert.equal(created.issues[0].evidenceSignature,undefined);
 assert.equal((await save({...base,requestId,initialComment:'Manual initial comment'})).finding.id,id,'same request does not duplicate');
 assert.equal((await get()).issues.length,1);let snapshot=await monthly();assert.equal(snapshot.confirmedLoss.state,'current');assert.equal(value(snapshot.confirmedLoss.months['2026-01'].value),30);assert.equal(value(snapshot.confirmedLoss.months['2026-02'].value),90);
 const another=await save(base);assert.notEqual(another.finding.id,id,'same semantic event is permitted without deduplication');await save({...base,id:another.finding.id,version:1,status:'Dismissed'});
 // Ordinary canonical import, no analysis. Legacy W/m² channel values are interval Wh/m².
 await f.commit([{timestamp:'2026-01-31T23:00:00Z',equipmentId:'weather',measurement:'Irradiance',unit:'W/m²',value:100}]);
 let issue=(await get()).issues.find(x=>x.id===id);assert.equal(issue.allocation.method,'resource');assert.equal(issue.intervalLosses.length,1);assert.equal(issue.intervalLosses[0].lossKwh,120);
 snapshot=await monthly();assert.equal(value(snapshot.confirmedLoss.months['2026-01'].value),120);assert.equal(value(snapshot.confirmedLoss.months['2026-02'].value),0);
 await f.commit([{timestamp:'2026-02-01T00:00:00Z',equipmentId:'weather',measurement:'POA irradiance',unit:'W/m²',value:150}]);
 issue=(await get()).issues.find(x=>x.id===id);assert.equal(issue.allocation.channelIds.length,2);snapshot=await monthly();assert.equal(value(snapshot.confirmedLoss.months['2026-01'].value),30);assert.equal(value(snapshot.confirmedLoss.months['2026-02'].value),90);
 await f.commit([{timestamp:'2026-02-01T00:00:00Z',equipmentId:'weather',measurement:'POA irradiance',unit:'W/m²',value:50}]);
 snapshot=await monthly();assert.equal(value(snapshot.confirmedLoss.months['2026-01'].value),60);assert.equal(value(snapshot.confirmedLoss.months['2026-02'].value),60);
 // Accepted reporting-source changes apply on the next read, without analysis or recalculate.
 const select=async measurement=>{const current=await monthly(),configuration={...current.configuration,irradianceChannelId:JSON.stringify(['weather',measurement,null])};const preview=await lossRequest(f,'/api/monthly-data',{body:{siteId:f.siteId,action:'preview',revision:current.revision,configuration}});await lossRequest(f,'/api/monthly-data',{body:{siteId:f.siteId,action:'configuration',revision:current.revision,configuration,previewToken:preview.token}});};
 await f.commit([{timestamp:'2026-02-01T00:00:00Z',equipmentId:'weather',measurement:'GHI irradiance',unit:'W/m²',value:0}]);
 await select('GHI irradiance');assert.equal((await get()).issues.find(x=>x.id===id).allocation.method,'elapsed');
 await f.commit([{timestamp:'2026-02-01T00:00:00Z',equipmentId:'weather',measurement:'GHI irradiance',unit:'W/m²',value:200}]);
 snapshot=await monthly();assert.equal(value(snapshot.confirmedLoss.months['2026-02'].value),120);assert.equal((await get()).issues.find(x=>x.id===id).allocation.method,'resource');
 await select('POA irradiance');snapshot=await monthly();assert.equal(value(snapshot.confirmedLoss.months['2026-01'].value),60);assert.equal(value(snapshot.confirmedLoss.months['2026-02'].value),60);
 // Total and boundaries edit trigger complete-event renormalization.
 await save({...base,id,version:1,estimatedLossKwh:200,endDateTime:'2026-02-01T00:30:00Z'});snapshot=await monthly();assert.ok(Math.abs(value(snapshot.confirmedLoss.months['2026-01'].value)-400/3)<1e-10);
 const unknown=await save({...base,estimatedLossKwh:null,type:'Data issue'}),zero=await save({...base,estimatedLossKwh:0,type:'Outage'});
 snapshot=await monthly();assert.equal(snapshot.confirmedLoss.months['2026-01'].unknownCount,1);assert.notEqual(snapshot.confirmedLoss.months['2026-01'].value,null,'unknown excluded from labeled known subtotal');assert.equal(zero.finding.estimatedLossKwh,0);
 const comments=(await lossRequest(f,thread(id))).comments,root=comments[0];assert.equal(root.body,'Manual initial comment');
 const reply=(await postComment(id,{parentId:root.id,body:'Reply retained'})).comment;
 const edit=(await postComment(id,{id:root.id,version:root.version,body:'Edited initial context'})).comment;assert.ok(edit.editedAt);
 await postComment(id,{id:root.id,version:edit.version,remove:true});const savedThread=(await lossRequest(f,thread(id))).comments;assert.equal(savedThread[0].body,null);assert.equal(savedThread.find(x=>x.id===reply.id).parentId,root.id);
 const other=(await lossRequest(f,'/api/site-settings',{body:{name:'Other manual isolation',country:'US',latitude:'35',longitude:'-80'},status:201})).site.id;
 assert.equal((await lossRequest(f,`/api/manual-findings?siteId=${other}`)).issues.length,0);
 await lossRequest(f,`/api/finding-comments?siteId=${other}&issueId=${id}&origin=manual`,{status:404});
 // Populate real immutable saved analysis controls and durable review audit.
 await seedMonthlyLossRun(f);await seedMonthlyLossRun(f,{runId:'history-control',publish:false});await saveLossReview(f,'monthly-current','january','Confirmed');
 const protectedBefore=retained(f),originalManual=await get();
 const automaticComment=(await postComment('january',{body:'Automatic independent discussion'},'automatic','monthly-current')).comment;
 assert.equal((await lossRequest(f,thread('january','automatic','monthly-current'))).comments[0].id,automaticComment.id);
 assert.deepEqual(retained(f),protectedBefore,'comments never alter automatic reviews, analyses, objects');
 assert.deepEqual(await get(),originalManual);await monthly();assert.deepEqual(retained(f),protectedBefore);
 // Publish a replacement with regenerated occurrence IDs but the same durable event.
 const replacements=monthlyLossIssues().map(x=>({...x,id:'rerun-'+x.id}));await seedMonthlyLossRun(f,{runId:'rerun',issues:replacements});
 assert.equal((await lossRequest(f,thread('rerun-january','automatic','rerun'))).comments[0].id,automaticComment.id);assert.deepEqual(await get(),originalManual);
 await saveLossReview(f,'rerun','rerun-january','Dismissed');await postComment('rerun-january',{body:'Comment after dismissal'},'automatic','rerun');
 const beforeRestart={manual:await get(),thread:await lossRequest(f,thread(id)),monthly:await monthly(),protected:retained(f)};
 await f.stop();await f.start();assert.deepEqual(await get(),beforeRestart.manual);assert.deepEqual(await lossRequest(f,thread(id)),beforeRestart.thread);assert.deepEqual(await monthly(),beforeRestart.monthly);assert.deepEqual(retained(f),beforeRestart.protected);
 writeFileSync(join(f.directory,'manual-findings-verified.json'),JSON.stringify({synthetic:true,manualId:id,unknownId:unknown.finding.id,zeroId:zero.finding.id,checks:['no-analysis','retry-idempotency','semantic-duplicates-allowed','resource-gap-fill','resource-correction','whole-event-edit','unknown-and-zero','comments-replies-edit-remove','automatic-comment-stable-reanalysis','review-independent-comments','site-isolation','populated-history-preservation','restart'],snapshot:beforeRestart},null,2));
 console.log('Manual findings production HTTP evidence:',f.directory);
});
