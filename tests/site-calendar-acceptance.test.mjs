import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {LocalDatabase} from '../selfhost/storage.mjs';
import {saveSiteTimezone,readSiteTimezone,siteTimezoneFromReader} from '../selfhost/site-timezone.mjs';
import {monthlyFixture} from './selfhost/monthly-fixture.mjs';
import {seedMonthlyLossRun,monthlyLossIssues,lossRequest,saveLossReview} from './selfhost/monthly-confirmed-loss-fixture.mjs';
import {loadSource} from './source-module.mjs';
const time=loadSource('app/telemetry-time.ts');
const reviewTime=loadSource('app/issue-review-time.ts',[],time);

test('unsafe postal cache is invalidated and an in-flight location save cannot publish an obsolete calendar',async t=>{
 const db=new LocalDatabase(join(mkdtempSync(join(tmpdir(),'site-calendar-race-')),'db.sqlite'),'drizzle');t.after(()=>db.close());
 db.sqlite.exec("INSERT INTO site_settings(id,name,country,zip) VALUES('site','Postal-only','US','97301')");
 const version='site-local-v1:geo-tz-8.1.11-all',binding=createHash('sha256').update(JSON.stringify([version,'','','US','97301'])).digest('hex');
 db.sqlite.prepare('INSERT INTO site_timezones VALUES(?,?,?)').run('site',binding,JSON.stringify({version,binding,status:'resolved',timezone:'America/Los_Angeles',source:'postal-code'}));
 const before=JSON.stringify(db.sqlite.prepare('SELECT * FROM site_settings').all());
 assert.equal(db.withSynchronousRead(r=>siteTimezoneFromReader(r,'site')).status,'unresolved');
 assert.equal(readSiteTimezone(db,'site').status,'unresolved');
 assert.equal(JSON.stringify(db.sqlite.prepare('SELECT * FROM site_settings').all()),before);
 db.sqlite.exec("UPDATE site_settings SET latitude='44.94',longitude='-123.03' WHERE id='site'");
 const pending=saveSiteTimezone(db,'site');
 db.sqlite.exec("UPDATE site_settings SET latitude='40.7',longitude='-74' WHERE id='site'");
 assert.equal((await pending).timezone,'America/New_York');
 assert.equal(readSiteTimezone(db,'site').timezone,'America/New_York');
});

test('production HTTP: retained reviews, both fold edits, local maintenance, unresolved history access',{timeout:180000},async t=>{
 const f=await monthlyFixture(t);
 const issue={...monthlyLossIssues()[0],id:'fold-review',timezone:'UTC',startDateTime:'2026-11-01T08:00:00.000Z',endDateTime:'2026-11-01T10:00:00.000Z'};
 await seedMonthlyLossRun(f,{runId:'retained-fold',issues:[issue]});await f.start();
 const locate=async(latitude,longitude)=>lossRequest(f,'/api/site-settings',{method:'PUT',body:{id:f.siteId,name:'Synthetic calendar acceptance',country:'US',zip:'97301',latitude,longitude}});
 await locate('44.94','-123.03');
 const protectedBefore=f.inspect(db=>Object.fromEntries(['analysis_runs','performance_summaries','telemetry_imports'].map(name=>[name,db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()])));
 const detail=`/api/issue-reviews?siteId=${f.siteId}&runId=retained-fold&issueId=fold-review`;
 let review=await lossRequest(f,detail);assert.equal(review.timezone,'America/Los_Angeles');
 const choices=reviewTime.resolutionTimeOptions('2026-11-01T01:30','America/Los_Angeles');
 assert.deepEqual(Array.from(choices,x=>x.timestamp),['2026-11-01T08:30:00.000Z','2026-11-01T09:30:00.000Z']);
 for(const choice of choices){
  review=await saveLossReview(f,'retained-fold','fold-review','Confirmed',{resolution:'Resolved',resolvedAt:choice.timestamp,resolutionNote:'Verified fold occurrence'});
  assert.equal(review.review.state.resolvedAt,choice.timestamp);
 }
 assert.deepEqual(review.audit.map(x=>JSON.parse(x.state).resolvedAt),Array.from(choices,x=>x.timestamp).reverse());
 const windowId=randomUUID(),state={title:'DST window',notes:'Retain exact instants',startAt:choices[0].timestamp,endAt:choices[1].timestamp,wholeSite:true,equipmentIds:[],archived:false};
 await f.request('/api/maintenance-windows',{siteId:f.siteId,id:windowId,baseVersion:0,changeId:randomUUID(),state});
 const windows=await f.request('/api/maintenance-windows?siteId='+f.siteId);assert.equal(windows.timezone,'America/Los_Angeles');assert.equal(windows.windows[0].state.timezone,'America/Los_Angeles');
 assert.equal(windows.windows[0].state.startAt,state.startAt);assert.equal(windows.windows[0].state.endAt,state.endAt);
 const revision=randomUUID();await f.request('/api/maintenance-data',{revision,baseRevision:'',fileName:'synthetic.csv',fileSize:30,rows:[{row:1,date:'2026-11-01',sourceSite:'Synthetic',task:'Inspect'}],mappings:{Synthetic:f.siteId}});
 const calendar=await f.request('/api/maintenance-data?siteId='+f.siteId);assert.equal(calendar.timezone,'America/Los_Angeles');assert.equal(calendar.entries[0].date,'2026-11-01');
 const manual=await f.request('/api/manual-findings',{siteId:f.siteId,requestId:randomUUID(),equipmentId:'@site',type:'Outage',startDateTime:choices[0].timestamp,endDateTime:choices[1].timestamp,estimatedLossKwh:12});
 const manualBefore=f.inspect(db=>db.prepare('SELECT * FROM manual_findings').all());
 const reviewsBefore=f.inspect(db=>db.prepare('SELECT * FROM issue_review_changes ORDER BY rowid').all());
 await locate('','');
 review=await lossRequest(f,detail);assert.equal(review.siteTimezone.status,'unresolved');assert.equal(review.timezone,'UTC');assert.equal(review.audit.length,2);assert.equal(review.review.state.resolvedAt,choices[1].timestamp);
 const retained=await f.request('/api/manual-findings?siteId='+f.siteId);assert.equal(retained.timezone,null);assert.equal(retained.issues[0].id,manual.finding.id);assert.equal(retained.issues[0].estimatedLossKwh,12);
 const retainedWindows=await f.request('/api/maintenance-windows?siteId='+f.siteId);assert.equal(retainedWindows.timezone,'');assert.deepEqual(retainedWindows.windows,windows.windows);
 await f.request('/api/manual-findings',{siteId:f.siteId,requestId:randomUUID(),equipmentId:'@site',type:'Outage',startDateTime:choices[0].timestamp,endDateTime:choices[1].timestamp},409);
 assert.deepEqual(f.inspect(db=>db.prepare('SELECT * FROM manual_findings').all()),manualBefore);
 assert.deepEqual(f.inspect(db=>db.prepare('SELECT * FROM issue_review_changes ORDER BY rowid').all()),reviewsBefore);
 assert.deepEqual(f.inspect(db=>Object.fromEntries(['analysis_runs','performance_summaries','telemetry_imports'].map(name=>[name,db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()]))),protectedBefore);
});
