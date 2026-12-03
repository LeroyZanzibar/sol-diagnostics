import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {resolveSiteTimezone,resolvePostalTimezone,readSiteTimezone,requireResolvedTimezone} from '../selfhost/site-timezone.mjs';
import {monthBounds} from '../selfhost/monthly-rollups.mjs';
import {LocalDatabase} from '../selfhost/storage.mjs';
import {loadSource} from './source-module.mjs';
const time=loadSource('app/telemetry-time.ts');
const format=loadSource('app/issue-date-format.ts',[],time);
test('analysis model identity includes postal binding and resolved calendar, not just coordinates',async()=>{
 const {arrayModelRevision}=loadSource('app/api/performance-summary/route.ts',['arrayModelRevision']);
 const site={id:'synthetic',latitude:'',longitude:'',country:'US',zip:'97301'};
 const calendar={version:'resolver-v1',binding:'synthetic',timezone:'America/Los_Angeles'};
 const original=await arrayModelRevision([],site,calendar);
 assert.notEqual(original,await arrayModelRevision([],{...site,zip:'10001'},calendar));
 assert.notEqual(original,await arrayModelRevision([],site,{...calendar,timezone:'America/New_York'}));
 assert.notEqual(original,await arrayModelRevision([],site,{...calendar,version:'resolver-v2'}));
 const legacy=loadSource('app/api/performance-data/analysis.ts',[],{optionalPerformanceStoreManager:()=>undefined});
 assert.equal(legacy.legacyAnalysisInputIsCurrent('site','input','input','zone-A','zone-A'),true);
 assert.equal(legacy.legacyAnalysisInputIsCurrent('site','input','input','zone-A','zone-B'),false);
 assert.equal(legacy.legacyAnalysisInputIsCurrent('site','input','input'),false);
 assert.equal(original,await arrayModelRevision([],site,calendar));
});
const presentation=loadSource('app/site-local-presentation.ts',[],time);
test('postal centroids never authorize a calendar; precise saved coordinates win without network',async()=>{
 const site={country:'US',zip:'97301',latitude:'',longitude:''};
 let calls=0;
 const response=places=>async()=>{calls++;return Response.json({places});};
 assert.equal((await resolvePostalTimezone(site,response([{latitude:'44.94',longitude:'-123.03'}]))).status,'unresolved');
 assert.equal((await resolvePostalTimezone(site,response([{latitude:'44.94',longitude:'-123.03'},{latitude:'44.95',longitude:'-123.04'}]))).timezone,null);
 assert.equal((await resolvePostalTimezone(site,response([{latitude:'44.94',longitude:'-123.03'},{latitude:'40.7',longitude:'-74'}]))).status,'unresolved');
 assert.equal((await resolvePostalTimezone({...site,latitude:'35.68',longitude:'139.69'},response([]))).timezone,'Asia/Tokyo');
 assert.equal(calls,0,'postal location is neither fetched nor guessed');
});
test('month boundaries use real DST elapsed time and local midnight',()=>{
 for(const [month,start,end] of [['2026-03','2026-03-01T08:00:00Z','2026-04-01T07:00:00Z'],['2026-11','2026-11-01T07:00:00Z','2026-12-01T08:00:00Z']]){
  const bounds=monthBounds(month,'America/Los_Angeles');assert.equal(bounds.start,Date.parse(start));assert.equal(bounds.end,Date.parse(end));
  assert.notEqual((bounds.end-bounds.start)%86400000,0);
 }
});
test('view projection preserves source history and invalidates only cached calendar portions',()=>{
 const issue={id:'original',eventKey:'stable',timezone:'UTC',startDateTime:'2026-11-01T07:30:00Z',endDateTime:'2026-11-01T10:30:00Z',estimatedLossKwh:12,summaryPeriods:[{month:'old'}]};
 const before=JSON.stringify(issue),projected=presentation.siteLocalIssue(issue,'America/Los_Angeles');
 assert.equal(JSON.stringify(issue),before);assert.equal(projected.timezone,'America/Los_Angeles');assert.equal(projected.analysisTimezone,'UTC');assert.equal(projected.estimatedLossKwh,12);assert.equal(projected.eventKey,'stable');assert.equal(projected.summaryPeriods,undefined);
 const naive={...issue,startDateTime:'2026-11-01T01:30:00',endDateTime:'2026-11-01T02:30:00'};
 assert.equal(presentation.siteLocalIssue(naive,'America/Los_Angeles').timezone,'UTC');
});
test('offline coordinates resolve Pacific, Eastern and non-US; no guessed zone',()=>{
  for(const [latitude,longitude,zone] of [[44.94,-123.03,'America/Los_Angeles'],[40.7,-74,'America/New_York'],[35.68,139.69,'Asia/Tokyo'],[52.52,13.4,'Europe/Berlin']])
    assert.equal(resolveSiteTimezone({latitude,longitude}).timezone,zone);
  for(const site of [{},{latitude:'',longitude:''},{latitude:91,longitude:0},{latitude:0,longitude:0},{latitude:43.839319,longitude:87.526148}])
    assert.throws(()=>requireResolvedTimezone(resolveSiteTimezone(site)),/timezone|coordinates/);
});
test('persisted resolution refreshes exact location binding, never edits site',()=>{
  const db=new LocalDatabase(join(mkdtempSync(join(tmpdir(),'site-zone-')),'test.sqlite'),'drizzle');
  db.sqlite.prepare("INSERT INTO site_settings (id,name,latitude,longitude,updated_at) VALUES ('zone','Zone','44.94','-123.03','original')").run();
  const original=JSON.stringify(db.sqlite.prepare('SELECT * FROM site_settings').all());
  assert.equal(readSiteTimezone(db,'zone').timezone,'America/Los_Angeles');
  assert.equal(JSON.stringify(db.sqlite.prepare('SELECT * FROM site_settings').all()),original);
  const old=readSiteTimezone(db,'zone');
  db.sqlite.prepare("UPDATE site_settings SET latitude='40.7',longitude='-74' WHERE id='zone'").run();
  const next=readSiteTimezone(db,'zone');assert.equal(next.timezone,'America/New_York');assert.notEqual(next.binding,old.binding);
  db.sqlite.close();
});
test('explicit UTC and local offsets preserve instants, both DST hours; gaps and folds rejected',()=>{
  const zone='America/Los_Angeles';
  assert.equal(time.parseTelemetryTimestamp('2026-11-01T01:00:00-07:00',zone),'2026-11-01T08:00:00.000Z');
  assert.equal(time.parseTelemetryTimestamp('2026-11-01T01:00:00-08:00',zone),'2026-11-01T09:00:00.000Z');
  assert.equal(time.parseTelemetryTimestamp('2026-11-01T08:00:00Z',zone),'2026-11-01T08:00:00.000Z');
  assert.equal(time.inspectTelemetryTimestamp('2026-11-01T01:00:00',zone).reason,'ambiguous');
  assert.equal(time.inspectTelemetryTimestamp('2026-03-08T02:00:00',zone).reason,'nonexistent');
  assert.equal(time.parseTelemetryTimestamp('2026-08-02T07:00:00',zone),'2026-08-02T14:00:00.000Z');
});
test('saved screenshot instants display local without mutating history',()=>{
  for(const [instant,expected] of [['2026-09-05T21:00:00.000Z','2026-09-05 14:00 GMT-7'],['2026-11-09T17:00:00.000Z','2026-11-09 09:00 GMT-8'],['2026-08-02T23:00:00.000Z','2026-08-02 16:00 GMT-7'],['2026-08-29T23:00:00.000Z','2026-08-29 16:00 GMT-7'],['2026-08-02T14:00:00.000Z','2026-08-02 07:00 GMT-7']])
    assert.equal(format.formatDateTime(instant,'America/Los_Angeles'),expected.replaceAll('-','/').replace('GMT/','GMT-').replace(' 09:', ' 9:').replace(' 07:', ' 7:'));
});
