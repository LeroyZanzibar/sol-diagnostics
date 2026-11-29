import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile, rename, rm, stat} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {monthlyFixture} from './monthly-fixture.mjs';
import {LocalDatabase} from '../../selfhost/storage.mjs';

// Run after the parent builds current production output. Uses the real selfhost
// server, authentication wrapper and bundled route, only synthetic app data.
test('built authenticated native map ignores legacy publications and never mutates source/configuration', {timeout: 90000}, async t => {
  const f = await monthlyFixture(t);
  t.after(async () => {await f.stop(); await rm(f.directory, {recursive: true, force: true});});
  const folder = join(f.directory, 'map-monitor');
  await mkdir(folder);
  const file = join(folder, 'latest.json'), links = join(folder, 'site-links.json');
  const check = '2026-11-28T22:00:14.742090+00:00', evidence = '2026-11-28T21:55:00+00:00', attempt = '2026-11-29T02:00:57.125218+00:00';
  const source = {schema_version: 3, as_of: check, last_attempt_at: attempt, run_dir: '/private/run', sites: {TEST1: {coverage: true, effective_status: 'offline', last_check_at: check, status_evidence_at: evidence, latest_attempt_at: attempt, latest_attempt_status: 'skipped_night', credentials: 'SYNTHETIC_SECRET'}}};
  await writeFile(file, JSON.stringify(source));
  await writeFile(links, JSON.stringify({schemaVersion: 1, links: [{siteId: f.siteId, systemKey: 'TEST1', siteName: 'Synthetic Cedar Creek Solar', latitude: '35.2', longitude: '-80.8'}]}));
  const db = new LocalDatabase(join(f.directory, 'sol-diagnostics.sqlite'), resolve('drizzle'));
  try {
    db.sqlite.prepare('INSERT INTO site_settings(id,name,country) VALUES(?,?,?)').run('not-covered', 'Synthetic Outside Coverage', 'BF');
    db.sqlite.prepare('INSERT INTO site_settings(id,name,country) VALUES(?,?,?)').run('unresolved', 'Synthetic unresolved', 'US');
  } finally {db.close();}
  const snapshot = () => f.inspect(db => Object.fromEntries(['site_settings','vcom_site_settings','equipment_assets','analysis_jobs','vcom_manual_jobs'].map(table => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()])));
  const before = snapshot(), bytes = await readFile(file), linkBytes = await readFile(links);
  await f.start();
  let response = await fetch(f.base + '/api/map-monitor');
  assert.equal(response.status, 401);
  assert.ok(response.headers.get('www-authenticate'));
  response = await fetch(f.base + '/api/map-monitor?file=/etc/passwd', {headers: {Authorization: f.authorization}});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const result = await response.json();
  assert.equal(result.available, false);
  assert.match(result.error, /VCOM credentials/);
  assert.notEqual(result.sourceUpdatedAt, attempt);
  const byId = Object.fromEntries(result.sites.map(s => [s.siteId, s]));
  assert.deepEqual([byId[f.siteId].status, byId[f.siteId].identity, byId[f.siteId].lastCheckAt, byId[f.siteId].evidenceAt, byId[f.siteId].lastAttemptAt], ['unknown', 'unresolved', null, null, null]);
  assert.equal(byId['not-covered'].status, 'not_monitored');
  assert.equal(byId.unresolved.status, 'unknown');
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_SECRET|"credentials"\s*:|private\/run|run_dir/);
  assert.deepEqual(await readFile(file), bytes);
  assert.deepEqual(await readFile(links), linkBytes);
  assert.deepEqual(snapshot(), before);
  // Existing origin policy remains in front of all state-changing requests.
  response = await fetch(f.base + '/api/map-monitor', {method: 'POST', headers: {Authorization: f.authorization, Origin: 'https://cross-origin.invalid'}});
  assert.equal(response.status, 403);
  response = await fetch(f.base + '/api/map-monitor', {method: 'POST', headers: {Authorization: f.authorization}});
  assert.equal(response.status, 405);
  source.sites.TEST1.effective_status = 'online';
  await writeFile(file + '.next', JSON.stringify(source));
  await rename(file + '.next', file);
  const changed = await f.request('/api/map-monitor');
  assert.equal(changed.sites.find(s => s.siteId === f.siteId).status, 'unknown');
  await f.stop();
  await f.start();
  assert.deepEqual((await f.request('/api/map-monitor')).sites, changed.sites);
  await rm(file);
  const missing = await f.request('/api/map-monitor');
  assert.equal(missing.available, false);
  assert.notEqual(missing.sourceUpdatedAt, attempt);
  assert.equal(missing.sites.find(s => s.siteId === f.siteId).status, 'unknown');
  assert.equal(missing.sites.find(s => s.siteId === 'not-covered').status, 'not_monitored');
  assert.deepEqual(snapshot(), before);
  await assert.rejects(stat(join(f.directory, 'offline-provider.ndjson')), {code: 'ENOENT'});
});
