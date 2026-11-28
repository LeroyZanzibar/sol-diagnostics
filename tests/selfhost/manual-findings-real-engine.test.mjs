import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createOutageFixture} from './outage-only-fixture.mjs';

test('manual finding and automatic discussion survive real detector reanalysis with populated unchanged controls',{timeout:180000},async t=>{
 const f=await createOutageFixture({directory:process.env.SOL_MANUAL_REAL_EVIDENCE,keep:!!process.env.SOL_MANUAL_REAL_EVIDENCE});t.after(()=>f.cleanup());await f.start();
 const seeded=await f.seed(),siteId=seeded.site.id,issue=seeded.reviewedIssue,runId=seeded.current.runId;
 const baseline={old:await f.readRetained(seeded.older.runId),retained:await f.readRetained(seeded.retained.runId),other:await f.readRetained(seeded.other.runId),reviews:f.inspect(db=>db.prepare('SELECT * FROM issue_review_changes ORDER BY rowid').all())};
 const manualPath=`/api/manual-findings?siteId=${siteId}`;
 const created=await f.api('/api/manual-findings','POST',{siteId,requestId:randomUUID(),equipmentId:'@site',type:'Underperformance',startDateTime:'2026-05-02T10:30:00Z',endDateTime:'2026-05-03T12:30:00Z',estimatedLossKwh:123,initialComment:'Manual alongside real detector results'});
 assert.equal(created.finding.status,'Confirmed');const manuals=await f.api(manualPath);assert.equal(manuals.issues.length,1);
 const comment=await f.api('/api/finding-comments','POST',{siteId,origin:'automatic',runId,issueId:issue.id,requestId:randomUUID(),body:'Discussion on real automatic outage'});
 assert.equal(comment.comment.body,'Discussion on real automatic outage');
 const next=await f.analyze(siteId),matched=next.saved.analysis.issues.find(x=>x.eventKey===issue.eventKey);assert.ok(matched,'Real engine regenerates the stable event key');
 const threadPath=`/api/finding-comments?${new URLSearchParams({siteId,origin:'automatic',runId:next.runId,issueId:matched.id})}`;
 assert.equal((await f.api(threadPath)).comments[0].id,comment.comment.id);
 assert.deepEqual(await f.api(manualPath),manuals,'Manual records stay independent of replacement analysis');
 assert.deepEqual(await f.readRetained(seeded.older.runId),baseline.old);assert.deepEqual(await f.readRetained(seeded.retained.runId),baseline.retained);assert.deepEqual(await f.readRetained(seeded.other.runId),baseline.other);
 assert.deepEqual(f.inspect(db=>db.prepare('SELECT * FROM issue_review_changes ORDER BY rowid').all()),baseline.reviews);
 assert.ok(!next.saved.analysis.issues.some(x=>x.origin==='manual'),'Frozen automatic results never absorb manual records');
 await f.stop();await f.start();assert.deepEqual(await f.api(manualPath),manuals);assert.equal((await f.api(threadPath)).comments[0].id,comment.comment.id);
 if(process.env.SOL_MANUAL_REAL_EVIDENCE)writeFileSync(join(f.directory,'verified.json'),JSON.stringify({synthetic:true,realEngine:true,siteId,manualId:created.finding.id,automaticFindingId:issue.id,eventKey:issue.eventKey,runs:{older:seeded.older.runId,retained:seeded.retained.runId,current:runId,reanalysis:next.runId,other:seeded.other.runId},checks:['real-detector-findings','real-reanalysis','stable-automatic-discussion','manual-persistence','populated-history-isolation','review-audit-preservation','restart']},null,2));
});
