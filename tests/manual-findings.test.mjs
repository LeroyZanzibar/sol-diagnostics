import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,finding,databaseSnapshot} from './monthly-confirmed-loss-fixture.mjs';

const input={equipmentId:'@site',type:'Underperformance',startDateTime:'2026-06-30T23:30:00.000Z',endDateTime:'2026-07-01T01:30:00.000Z',timezone:'UTC',estimatedLossKwh:120};
test('manual findings preserve populated automated history, unknown/zero, retry receipts, comments and restart',async t=>{
 const f=fixture(t),automatic=finding();await f.run({issues:[automatic]});await f.decide('current',automatic,'Confirmed');
 await f.run({id:'retained-history',publish:false,issues:[finding('control',{estimatedLossKwh:77})]});
 f.db.sqlite.prepare('INSERT INTO site_settings(id,name) VALUES (?,?)').run('other','Control');
 const protectedTables=['analysis_runs','performance_summaries','issue_event_reviews','issue_review_changes','telemetry_imports'];
 const before=databaseSnapshot(f.db),bytes=await (await f.bucket.get('analysis/site/jobs/current/result.json')).text();
 assert.equal((await f.loss()).months['2026-06'].value.n,'10','populated automatic control');
 const {FindingStore}=await import('../db/finding-store.mjs');
 let store=new FindingStore(f.db);const requestId=randomUUID();
 const created=store.saveManual('site',{...input,requestId,initialComment:'Initial operational context'});
 assert.equal(created.status,'Confirmed');assert.equal(created.origin,'manual');assert.equal(created.estimatedLossKwh,120);
 assert.equal(store.saveManual('site',{...input,requestId,initialComment:'Initial operational context'}).id,created.id);
 assert.throws(()=>store.saveManual('site',{...input,estimatedLossKwh:121,requestId}),/request/i);
 const unknown=store.saveManual('site',{...input,estimatedLossKwh:null,requestId:randomUUID()});
 const zero=store.saveManual('site',{...input,estimatedLossKwh:0,requestId:randomUUID()});
 assert.equal(unknown.estimatedLossKwh,null);assert.equal(zero.estimatedLossKwh,0);assert.equal(store.listManual('other').length,0);
 let comments=store.comments('site',created.eventKey);assert.equal(comments.length,1);
 const root=comments[0],reply=store.saveComment('site',created.eventKey,{requestId:randomUUID(),parentId:root.id,body:'Reply survives removal'});
 store.saveComment('site',created.eventKey,{requestId:randomUUID(),id:root.id,version:root.version,body:'Edited context'});
 assert.ok(store.comments('site',created.eventKey)[0].editedAt);
 store.saveComment('site',created.eventKey,{requestId:randomUUID(),id:root.id,version:2,remove:true});
 comments=store.comments('site',created.eventKey);assert.equal(comments[0].body,null);assert.ok(comments[0].removedAt);assert.equal(comments[1].id,reply.id);
 assert.throws(()=>store.saveComment('other',created.eventKey,{requestId:randomUUID(),parentId:reply.id,body:'wrong site'}));
 const edited=store.saveManual('site',{...input,id:created.id,version:created.version,requestId:randomUUID(),status:'Dismissed'});assert.equal(edited.eventKey,created.eventKey);
 await f.reopen();store=new FindingStore(f.db);assert.equal(store.listManual('site').length,3);assert.equal(store.listManual('site').find(x=>x.id===created.id).status,'Dismissed');assert.deepEqual(store.comments('site',created.eventKey),comments);
 const after=databaseSnapshot(f.db);for(const table of protectedTables)assert.deepEqual(after[table],before[table],table);
 assert.equal(await (await f.bucket.get('analysis/site/jobs/current/result.json')).text(),bytes);
});

test('whole-event resource allocation conserves totals, clips integrated intervals and falls back only without positive resource',async()=>{
 const {allocateManualLoss}=await import('../app/manual-loss.mjs');
 const a=Date.parse(input.startDateTime),rows=[{start:a-1800000,end:a+1800000,value:100,semantics:'integrated'},{start:a+1800000,end:a+7200000,value:300,semantics:'integrated'}];
 const result=allocateManualLoss(input,rows);assert.equal(result.method,'resource');
 // 50 Wh/m² of the first interval + 300 Wh/m² of the second: 120 * 1/7 and 6/7.
 assert.ok(Math.abs(result.intervals[0].lossKwh-120/7)<1e-12);assert.equal(result.intervals.reduce((s,x)=>s+x.lossKwh,0),120);
 const average=allocateManualLoss(input,rows.map(r=>({...r,value:r.value/((r.end-r.start)/3600000),semantics:'average'})));
 assert.deepEqual(average.intervals,result.intervals);
 const partial=allocateManualLoss(input,[rows[0]]);assert.equal(partial.intervals[0].lossKwh,120);
 for(const values of [[],rows.map(r=>({...r,value:0})),rows.map(r=>({...r,value:-1}))]){const fallback=allocateManualLoss(input,values);assert.equal(fallback.method,'elapsed');assert.equal(fallback.intervals[0].intervalMinutes,120);assert.equal(fallback.intervals[0].lossKwh,120);}
 assert.equal(allocateManualLoss({...input,estimatedLossKwh:null},rows).method,'unknown');assert.equal(allocateManualLoss({...input,estimatedLossKwh:0},rows).intervals.reduce((s,x)=>s+x.lossKwh,0),0);
});
