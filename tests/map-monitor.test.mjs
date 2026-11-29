import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, rename, rm, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {MapMonitorService, MAX_MONITOR_BYTES} from '../selfhost/map-monitor.mjs';

const check = '2026-11-28T22:00:14.742090+00:00';
const evidence = '2026-11-28T21:55:00+00:00';
const attempt = '2026-11-29T02:00:57.125218+00:00';
const site = (id, extra = {}) => ({id, name: `Site ${id}`, country: 'US', latitude: '33.1200', longitude: '-84.5', ...extra});
const record = (extra = {}) => ({coverage: true, effective_status: 'online', last_check_at: check, status_evidence_at: evidence, latest_attempt_at: attempt, latest_attempt_status: 'skipped_night', ...extra});
const source = (sites = {AAAAA: record()}) => ({schema_version: 3, as_of: check, last_attempt_at: attempt, sites});
const link = (s, systemKey = 'AAAAA') => ({siteId: s.id, siteName: s.name, latitude: s.latitude, longitude: s.longitude, systemKey});

async function fixture(t, {sites = [site('a')], saved = [{site_id: 'a', system_key: 'AAAAA'}], monitor = source(), links} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'map-monitor-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = join(dir, 'latest.json'), linksFile = join(dir, 'site-links.json');
  if (monitor !== null) await writeFile(file, JSON.stringify(monitor));
  if (links !== undefined) await writeFile(linksFile, JSON.stringify({schemaVersion: 1, links}));
  const queries = [];
  const database = {withSynchronousRead(fn) {return fn({all(sql) {
    queries.push(sql);
    if (sql === 'SELECT id, name, country, latitude, longitude FROM site_settings ORDER BY id') return structuredClone(sites);
    if (sql === 'SELECT site_id, system_key FROM vcom_site_settings') return structuredClone(saved);
    throw Error(`Unexpected query: ${sql}`);
  }});}};
  const service = new MapMonitorService({database, dataDirectory: dir, monitorFile: file, linksFile});
  return {service, file, linksFile, queries, sites, saved};
}

test('saved exact identity preserves effective status and distinct original timestamps; payload is allowlisted', async t => {
  const monitor = source({AAAAA: record({effective_status: 'offline', latest_attempt_status: 'unknown', run_dir: '/secret/path', raw: {credentials: 'SECRET'}, reason: 'SECRET'})});
  monitor.run_dir = '/secret/path';
  const f = await fixture(t, {monitor});
  const before = await readFile(f.file);
  const result = await f.service.read();
  assert.deepEqual(result, {available: true, error: null, sourceUpdatedAt: attempt, sites: [{siteId: 'a', systemKey: 'AAAAA', status: 'offline', coverage: true, lastCheckAt: check, evidenceAt: evidence, lastAttemptAt: attempt, lastAttemptStatus: 'unknown', reason: 'No generation in the monitor’s effective evidence.', identity: 'saved'}]});
  assert.deepEqual(await readFile(f.file), before);
  assert.equal(f.queries.length, 2);
  assert.doesNotMatch(JSON.stringify(result), /SECRET|run_dir|secret\/path|credentials/);
});

test('online legacy positives retain source evidence; unknown/skipped attempts never recompute offline', async t => {
  for (const latest_attempt_status of ['unknown', 'skipped_night', 'error']) {
    const f = await fixture(t, {monitor: source({AAAAA: record({effective_status: 'offline', latest_attempt_status})})});
    assert.equal((await f.service.read()).sites[0].status, 'offline');
  }
  const f = await fixture(t);
  const result = await f.service.read();
  assert.equal(result.sites[0].status, 'online');
  assert.equal(result.sites[0].evidenceAt, evidence);
  assert.equal(result.sites[0].lastCheckAt, check);
});

test('skipped_unknown_daylight_metadata preserves effective status and all original timestamps without inventing a check', async t => {
  for (const effective_status of ['offline', 'online', 'unknown']) {
    for (const unchecked of [false, true]) {
      const row = record({effective_status, latest_attempt_status: 'skipped_unknown_daylight_metadata',
        last_check_at: unchecked ? null : '2026-11-28T17:00:14.742090-05:00',
        status_evidence_at: unchecked ? null : '2026-11-28T16:55:00.123456789-05:00'});
      const f = await fixture(t, {monitor: source({AAAAA: row})});
      const before = await readFile(f.file);
      const result = await f.service.read();
      assert.equal(result.available, true);
      assert.equal(result.error, null);
      assert.equal(result.sourceUpdatedAt, attempt);
      const actual = result.sites[0];
      assert.deepEqual([actual.status, actual.coverage, actual.lastCheckAt, actual.evidenceAt, actual.lastAttemptAt, actual.lastAttemptStatus],
        [row.effective_status, row.coverage, row.last_check_at, row.status_evidence_at, row.latest_attempt_at, row.latest_attempt_status]);
      assert.deepEqual(await readFile(f.file), before);
    }
  }
});

test('unknown daylight skip is an exact attempt enum, not an open skipped prefix or effective status', async t => {
  for (const latest_attempt_status of ['skipped_unknown_daylight_metadata_typo', 'skipped_unknown_daylight', 'SKIPPED_UNKNOWN_DAYLIGHT_METADATA', 'skipped_unknown_daylight_metadata ', 'skipped_anything']) {
    const f = await fixture(t, {monitor: source({AAAAA: record({latest_attempt_status})})});
    const result = await f.service.read();
    assert.equal(result.available, false);
    assert.equal(result.sites[0].status, 'unknown');
    assert.equal(result.sites[0].lastCheckAt, null);
    assert.equal(result.sites[0].lastAttemptStatus, null);
  }
  const f = await fixture(t, {monitor: source({AAAAA: record({effective_status: 'skipped_unknown_daylight_metadata'})})});
  assert.equal((await f.service.read()).available, false);
});

test('all configured sites appear; geographic exclusions gray, unresolved eligible identity unknown, never name-joined', async t => {
  const sites = [site('a'), site('b', {country: 'BF'}), site('c', {name: 'Newark Solar'}), site('d', {name: 'McDowell Project'}), site('e', {country: ''})];
  const f = await fixture(t, {sites, saved: [], monitor: source({AAAAA: record({name: sites[0].name})})});
  const result = await f.service.read();
  assert.equal(result.sites.length, 5);
  assert.deepEqual(result.sites.map(s => s.status), ['unknown', 'not_monitored', 'not_monitored', 'not_monitored', 'unknown']);
  assert.ok(result.sites.every(s => s.identity === 'unresolved' && s.systemKey === null));
  assert.equal(result.sites[0].coverage, null);
});

test('verified sidecar requires exact site ID, name and coordinates; saved mappings win', async t => {
  const a = site('a'), b = site('b');
  const f = await fixture(t, {sites: [a, b], saved: [{site_id: 'a', system_key: 'BBBBB'}], links: [link(a, 'BBBBB'), link(b)], monitor: source({AAAAA: record(), BBBBB: record({effective_status: 'offline'})})});
  const result = await f.service.read();
  assert.deepEqual(result.sites.map(s => [s.status, s.identity, s.systemKey]), [['offline', 'saved', 'BBBBB'], ['online', 'verified_link', 'AAAAA']]);
  for (const changed of [{siteName: 'site b'}, {latitude: '33.120001'}, {latitude: '33.120000000000000001'}, {longitude: '-84.500001'}, {siteId: 'unknown'}, {latitude: ''}]) {
    await writeFile(f.linksFile, JSON.stringify({schemaVersion: 1, links: [{...link(b), ...changed}]}));
    const next = await f.service.read();
    assert.equal(next.sites[0].identity, 'saved');
    assert.equal(next.sites[1].identity, 'unresolved');
    assert.equal(next.sites[1].status, 'unknown');
    assert.match(next.error, /identity links/i);
  }
});

test('coordinate comparison supports exact numeric values without fuzzy/name joins', async t => {
  const a = site('a');
  const f = await fixture(t, {saved: [], links: [{...link(a), latitude: 33.12, longitude: -84.5}]});
  assert.equal((await f.service.read()).sites[0].identity, 'verified_link');
});

test('duplicate sidecar IDs/keys and conflicts with explicit keys reject sidecar atomically', async t => {
  const a = site('a'), b = site('b'), c = site('c');
  for (const links of [[link(b), link(b, 'CCCCC')], [link(b), link(c)], [link(a), link(b, 'CCCCC')], [link(b, 'BBBBB'), link(c, 'CCCCC')]]) {
    const f = await fixture(t, {sites: [a, b, c], saved: [{site_id: 'a', system_key: 'BBBBB'}], links, monitor: source({BBBBB: record()})});
    const result = await f.service.read();
    assert.equal(result.available, true);
    assert.match(result.error, /identity links/i);
    assert.equal(result.sites[0].identity, 'saved');
    assert.deepEqual(result.sites.slice(1).map(s => s.identity), ['unresolved', 'unresolved']);
  }
});

test('duplicate explicit system keys fail closed rather than assigning one monitor to two sites', async t => {
  const f = await fixture(t, {sites: [site('a'), site('b')], saved: [{site_id: 'a', system_key: 'AAAAA'}, {site_id: 'b', system_key: 'AAAAA'}]});
  const result = await f.service.read();
  assert.deepEqual(result.sites.map(s => s.status), ['unknown', 'unknown']);
  assert.ok(result.sites.every(s => s.identity === 'unresolved'));
  assert.match(result.error, /identit/i);
});

test('known exclusion overrides source online; source coverage false is gray; absent key is unknown', async t => {
  const f = await fixture(t, {sites: [site('a', {country: 'CA'}), site('b'), site('c')], saved: [{site_id: 'a', system_key: 'AAAAA'}, {site_id: 'b', system_key: 'BBBBB'}, {site_id: 'c', system_key: 'CCCCC'}], monitor: source({AAAAA: record(), BBBBB: record({coverage: false, effective_status: 'not_monitored', last_check_at: null, status_evidence_at: null})})});
  const result = await f.service.read();
  assert.deepEqual(result.sites.map(s => s.status), ['not_monitored', 'not_monitored', 'unknown']);
  assert.equal(result.sites[0].lastCheckAt, null);
  assert.equal(result.sites[2].lastCheckAt, null);
});

test('missing file and malformed/schema/type/timestamp errors return sanitized unavailable, not offline', async t => {
  const variants = [null, {schema_version: 2}, {...source(), sites: []}, {...source(), as_of: 'yesterday'}, source({AAAAA: record({coverage: 'true'})}), source({AAAAA: record({effective_status: 'red'})}), source({AAAAA: record({last_check_at: '2026-02-30T20:00:00Z'})}), source({AAAAA: record({status_evidence_at: '2026-11-28T25:00:00Z'})}), source({AAAAA: record({latest_attempt_status: '/private/secret'})}), source({AAAAA: record({effective_status: 'not_monitored'})}), source({AAAAA: record({coverage: false})})];
  for (const monitor of variants) {
    const f = await fixture(t, {monitor, sites: [site('a'), site('b', {country: 'BF'})]});
    const result = await f.service.read();
    assert.equal(result.available, false);
    assert.equal(result.sourceUpdatedAt, null);
    assert.deepEqual(result.sites.map(s => s.status), ['unknown', 'not_monitored']);
    assert.ok(result.error);
    assert.doesNotMatch(result.error, /\/|ENOENT|private|secret/);
    assert.ok(result.sites.every(s => s.lastCheckAt === null && s.evidenceAt === null));
  }
  const f = await fixture(t);
  await writeFile(f.file, '{broken');
  assert.equal((await f.service.read()).available, false);
  await writeFile(f.file, Buffer.from([0xff, 0xfe]));
  assert.equal((await f.service.read()).available, false);
});

test('bounded reads reject oversized and nonregular files', async t => {
  const f = await fixture(t);
  await writeFile(f.file, ' '.repeat(MAX_MONITOR_BYTES + 1));
  assert.equal((await f.service.read()).available, false);
  await rm(f.file);
  await mkdir(f.file);
  assert.equal((await f.service.read()).available, false);
});

test('each request rereads atomically replaced source; failure does not silently retain last good values', async t => {
  const f = await fixture(t);
  assert.equal((await f.service.read()).sites[0].status, 'online');
  await writeFile(`${f.file}.next`, JSON.stringify(source({AAAAA: record({effective_status: 'offline'})})));
  await rename(`${f.file}.next`, f.file);
  assert.equal((await f.service.read()).sites[0].status, 'offline');
  await rm(f.file);
  const failed = await f.service.read();
  assert.equal(failed.available, false);
  assert.equal(failed.sites[0].status, 'unknown');
  assert.equal(failed.sites[0].lastCheckAt, null);
});

test('missing optional links is normal; malformed configured links cannot erase saved mappings', async t => {
  const f = await fixture(t);
  assert.equal((await f.service.read()).error, null);
  await writeFile(f.linksFile, '{bad');
  const result = await f.service.read();
  assert.equal(result.sites[0].identity, 'saved');
  assert.equal(result.sites[0].status, 'online');
  assert.match(result.error, /identity links/i);
});

test('FIFOs are rejected without waiting for a writer', {skip: process.platform === 'win32', timeout: 5000}, async t => {
  const f = await fixture(t);
  await rm(f.file);
  execFileSync('mkfifo', [f.file]);
  assert.equal((await f.service.read()).available, false);
});

test('atomic publication during concurrent reads yields complete snapshots or explicit unavailability', async t => {
  const f = await fixture(t);
  const nextCheck = '2026-11-29T14:00:00Z';
  const next = source({AAAAA: record({effective_status: 'offline', last_check_at: nextCheck, status_evidence_at: nextCheck})});
  const reads = Array.from({length: 30}, () => f.service.read());
  await writeFile(`${f.file}.next`, JSON.stringify(next));
  await rename(`${f.file}.next`, f.file);
  const results = await Promise.all([...reads, f.service.read()]);
  for (const result of results) {
    if (!result.available) {assert.equal(result.sites[0].status, 'unknown'); continue;}
    const s = result.sites[0];
    assert.ok((s.status === 'online' && s.lastCheckAt === check && s.evidenceAt === evidence)
      || (s.status === 'offline' && s.lastCheckAt === nextCheck && s.evidenceAt === nextCheck));
  }
  assert.equal((await f.service.read()).sites[0].status, 'offline');
});

test('malformed, unsupported and oversized sidecars report sanitized error without changing saved identities', async t => {
  const f = await fixture(t);
  for (const value of [null, [], {schemaVersion: 2, links: []}, {schemaVersion: 1, links: {}}, {schemaVersion: 1, links: [{siteId: 'a', systemKey: '../SECRET', siteName: 'Site a', latitude: 33.12, longitude: -84.5}]}]) {
    await writeFile(f.linksFile, JSON.stringify(value));
    const result = await f.service.read();
    assert.equal(result.available, true);
    assert.equal(result.sites[0].identity, 'saved');
    assert.match(result.error, /identity links/i);
    assert.doesNotMatch(result.error, /SECRET|\.\./);
  }
  await writeFile(f.linksFile, ' '.repeat(1024 * 1024 + 1));
  assert.match((await f.service.read()).error, /identity links/i);
});

test('configuration failure is sanitized and does not leak database errors', async t => {
  const f = await fixture(t);
  const service = new MapMonitorService({database: {withSynchronousRead() {throw Error('/secret/database password=SECRET');}}, monitorFile: f.file});
  assert.deepEqual(await service.read(), {available: false, sourceUpdatedAt: null, error: 'Site configuration is unavailable.', sites: []});
});
