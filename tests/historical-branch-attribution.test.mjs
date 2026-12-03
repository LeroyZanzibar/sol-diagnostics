import {calendarInput,calendarBindings} from './site-calendar-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSource, modelCapacityBindings } from './source-module.mjs';
import { PerformanceStoreManager } from '../selfhost/performance-store.mjs';
import { LocalDatabase, LocalBucket } from '../selfhost/storage.mjs';

const base = '4759af9a57964a6b996bdd48dbb48ac5f94e77f0';
const time = loadSource('app/telemetry-time.ts');
const csv = loadSource('app/telemetry-csv.ts', [], time);
const ingest = loadSource('app/performance-ingest.ts', [], {...time, ...csv});
const instant = h => `2025-07-01T${h}:00:00.000Z`;
const oldSource = (path, bindings) => loadSource(path, [], bindings, () => execFileSync('git', ['show', `${base}:${path}`], {encoding:'utf8'}));
const asJson = value => JSON.parse(JSON.stringify(value));
const energyId = id => JSON.stringify([id, 'Energy', null]);
const fixture = new URL('./historical-branch-fixture.json', import.meta.url);

test('base CSV attribution survives reopen only when proven by the effective cell owner', async t => {
  const root = mkdtempSync(join(tmpdir(), 'legacy-branch-owner-'));
  const db = new LocalDatabase(join(root,'shared.sqlite'),'drizzle');
  const bucket = new LocalBucket(db,join(root,'objects'));
  const storePath = join(root,'performance');
  const sqlitePath = join(storePath,`${createHash('sha256').update('site').digest('hex')}.sqlite`);
  let manager;
  t.after(() => { manager?.close(); db.close(); rmSync(root, {recursive:true,force:true}); });
  db.sqlite.exec("INSERT INTO site_settings(id,name) VALUES ('site','Solar site'); INSERT INTO equipment_assets(id,site_id,type,name,external_id) VALUES ('east','site','revenue_meter','East','device-east');");
  const signal = (column, equipmentId) => ({column,equipmentId,measurement:'Energy'});
  const upload = (fileName, signals) => ({siteId:'site',fileName,timezone:'UTC',timestampConvention:'start',intervalMinutes:60,mapping:{timestamp:'time'},equipmentMapping:{signals}});
  const bindings = { ...time,...csv,...ingest,getPerformanceStoreManager:()=>manager,optionalPerformanceStoreManager:()=>manager,
    getDatabaseBinding:()=>db,getBucketBinding:()=>bucket,depotCleanupInProgress:async()=>false };

  const analysis = loadSource('app/api/performance-data/analysis.ts',[],{...bindings,...calendarBindings});
  const svc = loadSource('app/api/performance-data/service.ts',[],{...bindings,branchMeterSources:analysis.branchMeterSources});
  const visit = (record, equipment) => new Response(analysis.canonicalAnalysisCsv(record,equipment)).text();
  const stage = async (service, input, text) => {
    await bucket.put(input.fileName,text);
    return service.previewPerformanceCsv(await service.loadPerformanceContext('site'),input,input.fileName);
  };
  const save = (preview, approveOverlap = false) => manager.site('site').commit(preview.stageId,{previewToken:preview.previewToken,approveOverlap,modelRevision:preview.metadata.modelRevision,actor:'test'});
  const oldLabel = 'Site Export Total (kWh)';
  // The default suite also runs on a shallow checkout. Regenerate explicitly
  // with SOL_REGENERATE_HISTORICAL_BRANCH_FIXTURE=1 and the named base present.
  if (process.env.SOL_REGENERATE_HISTORICAL_BRANCH_FIXTURE === '1') {
    const baselinePath = join(root,'old-performance-store.mjs');
    writeFileSync(baselinePath,execFileSync('git',['show',`${base}:selfhost/performance-store.mjs`]));
    const {PerformanceStoreManager: OldManager} = await import(baselinePath);
    manager = new OldManager(storePath);
    const oldIngest = oldSource('app/performance-ingest.ts',{...time,...oldSource('app/telemetry-csv.ts',time)});
    const oldSvc = oldSource('app/api/performance-data/service.ts',{...bindings,...oldIngest});
    save(await stage(oldSvc,upload('old.csv',[signal(oldLabel,'east')]),`time,${oldLabel}\n${instant('12')},120\n${instant('13')},30\n${instant('14')},99`));
    const single = await oldSvc.loadPerformanceContext('site');
    const analysisBefore = oldSource('app/api/performance-data/analysis.ts',bindings);
    const record = analysisBefore.performanceAnalysisInput('site');
    const singleText = await new Response(analysisBefore.canonicalAnalysisCsv(record,single.equipment)).text();
    const legacyAnalysis = asJson(analysisBefore.captureAnalysisProvenance('single-before-upgrade',record,single.equipment));
    manager.close();
    writeFileSync(fixture,JSON.stringify({base,singleText,legacyAnalysis,sqliteGzip:gzipSync(readFileSync(sqlitePath)).toString('base64')},null,2)+'\n');
  } else {
    mkdirSync(storePath);
    writeFileSync(sqlitePath,gunzipSync(Buffer.from(JSON.parse(readFileSync(fixture)).sqliteGzip,'base64')));
  }
  const checkpoint = JSON.parse(readFileSync(fixture));
  assert.equal(checkpoint.base,base);
  manager = new PerformanceStoreManager(storePath);
  const single = await svc.loadPerformanceContext('site');
  db.sqlite.exec("INSERT INTO equipment_assets(id,site_id,type,name,external_id) VALUES ('west','site','revenue_meter','West','device-west');");
  const context = await svc.loadPerformanceContext('site');
  const current = () => calendarInput(analysis.performanceAnalysisInput('site'));
  const store = manager.site('site');
  const first = store.describe();
  assert.deepEqual([...store.rows()].map(r=>[r.channel.id,r.value]),[[energyId('east'),120],[energyId('east'),30],[energyId('east'),99]]);
  const control = upload('branch.csv',[signal('East export (kWh)','east'),signal('West export (kWh)','west')]);
  const second = save(await stage(svc,control,`time,East export (kWh),West export (kWh)\n${instant('12')},,80\n${instant('13')},30,60`),true);
  assert.equal(second.counts.blankPreserved,1);
  assert.equal(second.counts.identical,1);
  const text = await visit(current(),context.equipment);
  assert.doesNotMatch(text,/"east","Energy","120"/, 'a null overwrite must not attribute the retained whole-site value');
  assert.match(text,/"west","Energy","80"/);
  assert.match(text,/"east","Energy","30"/);
  assert.doesNotMatch(text,/"east","Energy","99"/, 'uncovered old cells remain unproven');
  const engineBindings = {...modelCapacityBindings(),...time,...csv,...analysis};
  const multi = loadSource('app/api/performance-summary/multi-meter.ts',[],engineBindings);
  const engine = loadSource('app/api/performance-summary/route.ts',['buildSummary','buildAnalysis'],{...engineBindings,...multi});
  const day = async () => {
    const summary = await engine.buildSummary(current(),context.equipment);
    engine.buildAnalysis(summary,context.equipment);
    return summary.exportCoverage.days[0];
  };
  const partial = await day();
  assert.deepEqual([partial.knownExportKwh,partial.partialIntervals,partial.completeMeasuredIntervals],[170,1,1]);
  assert.deepEqual([...store.reportingRows()].filter(r=>r.channel.id===energyId('east')).map(r=>[r.value,r.owner.revision]),[[120,first.revision],[30,second.revision],[99,first.revision]]);
  const p = asJson(analysis.captureAnalysisProvenance('multi',current(),context.equipment));
  assert.equal(p.scopes[0].end,instant('13'));
  assert.equal(await visit(analysis.performanceAnalysisInput('site',1),single.equipment),checkpoint.singleText);
  assert.deepEqual(asJson(store.analysis('single-before-upgrade')),checkpoint.legacyAnalysis);
  const correct = upload('correct.csv',[signal('East export (kWh)','east')]);
  const scope = p.scopes[0], beforeHash = store.fingerprint(second.revision,scope);
  save(await stage(svc,correct,`time,East export (kWh)\n${instant('12')},120`),true);
  assert.equal(store.fingerprint(store.describe().revision,scope),beforeHash,'raw semantic hash did not change');
  assert.equal(analysis.assessAnalysisFreshness('site','multi').status,'older','an identical verified write changes branch evidence');
  const restored = await visit(current(),context.equipment);
  assert.match(restored,/"east","Energy","120"/);
  assert.doesNotMatch(restored,/"east","Energy","99"/);
  const complete = await day();
  assert.deepEqual([complete.knownExportKwh,complete.partialIntervals,complete.completeMeasuredIntervals],[290,0,2]);
  manager.close(); manager = new PerformanceStoreManager(storePath);
  assert.equal(await visit(current(),context.equipment),restored);
  assert.equal(await visit(analysis.performanceAnalysisInput('site',2),context.equipment),text);
  assert.deepEqual(asJson(manager.site('site').analysis('multi')),p);
});
