import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {LocalDatabase} from '../../selfhost/storage.mjs';
import {ManualVcomStore} from '../../selfhost/manual-vcom-store.mjs';
import {NativeVcomMonitor} from '../../selfhost/native-vcom-monitor.mjs';
import {MonitorStore} from '../../selfhost/monitor-store.mjs';
import {assessReadings, classifySite, transition, acquireSite} from '../../selfhost/monitor-policy.mjs';
import {daylight, eligibleLocalSlot} from '../../selfhost/monitor-daylight.mjs';
import {createVcomMonitorClient} from '../../selfhost/vcom-provider.mjs';
import {seed, provider, auth, sites} from './native-vcom-fixture.preload.mjs';

test('production lifecycle owns native monitoring, never external files', () => {
  const source = readFileSync('selfhost/server.mjs', 'utf8');
  assert.match(source, /new NativeVcomMonitor/);
  assert.match(source, /mapMonitor\.start\(/);
  assert.match(source, /await mapMonitor\.stop\(/);
  assert.doesNotMatch(source, /new MapMonitorService/);
});

const noon = Date.parse('2026-06-21T16:00:00Z');
const point = (value, offset = 0) => ({timestamp: new Date(noon + offset).toISOString(), value});
const device = (readings, name = 'device') => ({name, readings});

test('Astral 3.2 golden transit/phase parity, civil date, DST and polar fallback', () => {
  const fixtures = JSON.parse(readFileSync('tests/selfhost/native-vcom-sun-fixtures.json', 'utf8'));
  for (const f of fixtures) {
    const time = Date.parse(f.asOf), result = daylight(time, f.zone, f.latitude, f.longitude);
    assert.equal(result.phase, f.phase, JSON.stringify(f));
    for (const field of ['sunrise', 'sunset']) {
      if (f[field] === null) assert.equal(result[field], null);
      else assert.ok(Math.abs(Date.parse(result[field]) - Date.parse(f[field])) <= 1, `${field}: ${JSON.stringify(f)} ${JSON.stringify(result)}`);
    }
    if (result.sunrise) {
      const rise = Date.parse(result.sunrise), set = Date.parse(result.sunset);
      assert.equal(daylight(rise - 1, f.zone, f.latitude, f.longitude).phase, 'night');
      assert.equal(daylight(rise, f.zone, f.latitude, f.longitude).phase, 'day');
      assert.equal(daylight(set - 1, f.zone, f.latitude, f.longitude).phase, 'day');
      assert.equal(daylight(set, f.zone, f.latitude, f.longitude).phase, 'night');
    }
  }
  for (const args of [[null, 40, -74], ['+05:30', 40, -74], ['Bad/Zone', 40, -74], ['America/New_York', null, -74], ['UTC', 91, 0], ['UTC', 40, '0']]) assert.equal(daylight(noon, ...args).phase, 'unknown');
});

test('local hour minutes 00-09, fractional offsets, no catchup and distinct DST fold slots', () => {
  assert.equal(eligibleLocalSlot(Date.parse('2026-06-21T06:15:59Z'), 'Asia/Kathmandu'), '2026-06-21T06:15:00.000Z');
  assert.equal(eligibleLocalSlot(Date.parse('2026-06-21T06:24:59Z'), 'Asia/Kathmandu'), '2026-06-21T06:15:00.000Z');
  assert.equal(eligibleLocalSlot(Date.parse('2026-06-21T06:25:00Z'), 'Asia/Kathmandu'), null);
  assert.notEqual(eligibleLocalSlot(Date.parse('2026-11-01T05:00:00Z'), 'America/New_York'), eligibleLocalSlot(Date.parse('2026-11-01T06:00:00Z'), 'America/New_York'));
  assert.equal(eligibleLocalSlot(noon + 10 * 60000, 'America/New_York'), null);
});

test('fresh inclusive finite positive power; stale/future/missing/invalid never zero', () => {
  for (const offset of [-1800000, 0]) assert.equal(assessReadings([point(1, offset)], noon).positive, true);
  for (const rows of [[point(1, -1800001)], [point(1, 1)], [point(null)], [point('1')], [point(true)], [point(NaN)], [point(Infinity)], [{timestamp: '2026-02-30T00:00:00Z', value: 1}], [], null, {error: 'x'}]) assert.equal(assessReadings(rows, noon).positive, false);
  assert.equal(assessReadings([{timestamp: '2026-06-21T16:00:00.000001Z', value: 1}], noon).positive, false);
  assert.equal(classifySite([], [device([point(0)])], noon).status, 'offline');
  for (const rows of [[], null, [point(null)], [point(0, -1800001)], [point(0), point(0, 1)], [point(0), point('0')]]) assert.equal(classifySite([], [device(rows)], noon).status, 'unknown');
  assert.equal(classifySite([device([point(1)], '651 excluded')], [device([point(0)])], noon).status, 'offline');
  assert.equal(classifySite([device([])], [device([point(0)])], noon).status, 'unknown');
  assert.equal(classifySite([], Array.from({length: 6}, () => device([point(0)])), noon).status, 'unknown');
  assert.equal(classifySite([], [], noon).status, 'unknown');
  assert.equal(classifySite([], [device([point(0)])], noon, null).status, 'unknown');
  assert.equal(classifySite([], [device([point(0)])], noon, 1, true).status, 'unknown');
  assert.equal(classifySite([device(null)], [device([point(1)])], noon, null, true).status, 'online');
});

test('Offline latch preserves evidence/check/attempt distinctions until positive recovery', () => {
  let state = transition(null, {status: 'offline', evidenceAt: point(0, -300000).timestamp, coverage: true}, noon);
  const original = {...state};
  for (const status of ['skipped_night', 'skipped_unknown_daylight_metadata', 'error']) {
    state = transition(state, {status}, noon + 3600000);
    assert.equal(state.status, 'offline'); assert.equal(state.lastCheckAt, original.lastCheckAt); assert.equal(state.evidenceAt, original.evidenceAt);
  }
  state = transition(state, {status: 'unknown', evidenceAt: null}, noon + 7200000);
  assert.equal(state.status, 'offline'); assert.equal(state.lastCheckAt, new Date(noon + 7200000).toISOString()); assert.equal(state.evidenceAt, original.evidenceAt);
  state = transition(state, {status: 'online', evidenceAt: point(1).timestamp}, noon + 7200000);
  assert.equal(state.status, 'online');
});

test('actual transport acquires only eligible meter power then first-five API order', async () => {
  const trace = [], inverters = ['9', '2', '8', '1', '7', '6'].map(id => ({id, name: id}));
  const client = createVcomMonitorClient({auth, fetchImpl: provider({value: 0, inverters}, trace), minSpacingMs: 0});
  assert.equal((await acquireSite({key: 'TEST1'}, client, noon)).status, 'unknown');
  assert.deepEqual(trace.filter(r => r.path.includes('/inverters/') && r.path.endsWith('/measurements')).map(r => r.path.split('/')[4]), ['9', '2', '8', '1', '7']);
  assert.ok(!trace.some(r => r.path.includes('/651/')));
  assert.ok(trace.every(r => !/bulk|E_INT|sensors/.test(r.path)));
  trace.length = 0;
  const positive = createVcomMonitorClient({auth, fetchImpl: provider({}, trace), minSpacingMs: 0});
  assert.equal((await acquireSite({key: 'TEST1'}, positive, noon)).status, 'online');
  assert.ok(!trace.some(r => r.path.includes('inverters')));
});

function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'native-monitor-'));
  let {database, credentials} = seed(directory), now = options.now ?? noon;
  const trace = [], transportOptions = options.provider ?? {}, monitors = [];
  const make = extra => {const m = new NativeVcomMonitor({database, credentials, clock: () => now, fetchImpl: provider(transportOptions, trace), spacingMs: 0, ...extra}); monitors.push(m); return m;};
  t.after(async () => {await Promise.all(monitors.map(m => m.stop())); database.close(); rmSync(directory, {recursive: true, force: true});});
  return {directory, trace, transportOptions, make, get database() {return database;}, get credentials() {return credentials;}, set now(value) {now = value;},
    async reopen() {await Promise.all(monitors.map(m => m.stop())); database.close(); database = new LocalDatabase(join(directory, 'sol-diagnostics.sqlite'), resolve('drizzle')); credentials = new ManualVcomStore({database, dataDirectory: directory});}};
}

test('autonomous timer -> provider -> durable state; exact links, all map sites, overlap and reopen', async t => {
  const f = fixture(t), monitor = f.make({intervalMs: 10});
  monitor.start(); await monitor.tick();
  const result = await monitor.read();
  assert.equal(result.available, true); assert.equal(result.sites.length, 6);
  assert.equal(result.sites.find(s => s.siteId === 'site-0').status, 'online');
  assert.equal(result.sites.find(s => s.siteId === 'site-1').identity, 'verified_link');
  assert.equal(result.sites.find(s => s.siteId === 'site-2').status, 'not_monitored');
  assert.equal(result.sites.find(s => s.siteId === 'unresolved').identity, 'unresolved');
  assert.ok(!f.trace.some(r => /systems\/TEST[345]\/(meters|inverters)/.test(r.path)));
  const before = f.trace.length;
  await Promise.all([monitor.tick(), monitor.tick(), f.make().tick()]);
  assert.equal(f.trace.length, before);
  await f.reopen(); const reopened = f.make(); await reopened.tick();
  assert.equal(f.trace.length, before);
  assert.deepEqual((await reopened.read()).sites, result.sites);
});

test('night/unknown metadata gate BEFORE acquisition, no catchup, DST/fractional dispatch', async t => {
  const f = fixture(t, {now: Date.parse('2026-06-21T04:00:00Z')});
  let monitor = f.make(); await monitor.tick();
  assert.ok(!f.trace.some(r => /\/(meters|inverters)/.test(r.path)));
  assert.equal((await monitor.read()).sites[0].lastCheckAt, null);
  f.now = noon + 600000; f.trace.length = 0; await monitor.tick();
  assert.ok(!f.trace.some(r => /\/(meters|inverters)/.test(r.path)));
  f.now = noon + 3600000; await monitor.tick();
  assert.equal((await monitor.read()).sites[0].status, 'online');
  const rows = [{...sites[0], timezone: {name: 'Asia/Kathmandu'}, coordinates: {latitude: 27, longitude: 85}}];
  f.transportOptions.sites = rows; f.now = Date.parse('2026-06-22T06:15:00Z'); f.trace.length = 0;
  await monitor.tick(); assert.ok(f.trace.some(r => r.path.endsWith('/measurements')));
});

test('sticky Offline through provider failures, night and restart then positive recovery', async t => {
  const f = fixture(t, {provider: {value: 0}}); let m = f.make(); await m.tick();
  const original = (await m.read()).sites.find(s => s.siteId === 'site-0'); assert.equal(original.status, 'offline');
  f.now = noon + 3600000; f.transportOptions.rows = []; await m.tick();
  let row = (await m.read()).sites.find(s => s.siteId === 'site-0'); assert.equal(row.status, 'offline'); assert.equal(row.evidenceAt, original.evidenceAt); assert.equal(row.lastAttemptStatus, 'unknown');
  await f.reopen(); m = f.make(); f.now = Date.parse('2026-06-22T04:00:00Z'); await m.tick();
  row = (await m.read()).sites.find(s => s.siteId === 'site-0'); const checked = row.lastCheckAt; assert.equal(row.status, 'offline'); assert.equal(row.lastAttemptStatus, 'skipped_night');
  f.transportOptions.fail = path => path === '/systems'; f.now = Date.parse('2026-06-22T16:00:00Z'); await m.tick();
  row = (await m.read()).sites.find(s => s.siteId === 'site-0'); assert.equal(row.status, 'offline'); assert.equal(row.lastCheckAt, checked); assert.equal(row.lastAttemptStatus, 'error');
  delete f.transportOptions.fail; delete f.transportOptions.rows; f.transportOptions.value = 4; f.now = Date.parse('2026-06-22T17:00:00Z'); await m.tick();
  assert.equal((await m.read()).sites.find(s => s.siteId === 'site-0').status, 'online');
});

test('missing credentials is unavailable, no traffic, all sites retained; no external fallback', async t => {
  const f = fixture(t); f.database.sqlite.prepare('UPDATE vcom_site_settings SET credentials=NULL').run();
  const m = f.make(); await m.tick(); const result = await m.read();
  assert.equal(result.available, false); assert.equal(result.sites.length, 6); assert.equal(f.trace.length, 0);
  assert.equal(result.sites.find(s => s.siteId === 'site-0').status, 'unknown');
});

test('saved identity wins; duplicate saved keys and changed coordinate fingerprints stay unresolved', async t => {
  const f = fixture(t), m = f.make(); await m.tick();
  f.database.sqlite.prepare('UPDATE site_settings SET latitude=? WHERE id=?').run('34.0000000000000000000000001', 'site-1');
  assert.equal((await m.read()).sites.find(s => s.siteId === 'site-1').identity, 'unresolved');
  f.credentials.configure('site-1', 0, 'TEST1', auth);
  const rows = (await m.read()).sites;
  assert.equal(rows.find(s => s.siteId === 'site-0').identity, 'unresolved');
  assert.equal(rows.find(s => s.siteId === 'site-1').identity, 'unresolved');
});

test('discovery gaps retain all sites and explicit error attempts; device failures isolate other sites', async t => {
  const f = fixture(t), m = f.make(); await m.tick();
  const first = (await m.read()).sites.find(s => s.siteId === 'site-0');
  f.now = noon + 3600000; f.transportOptions.sites = sites.slice(1); await m.tick();
  let result = await m.read(), row = result.sites.find(s => s.siteId === 'site-0');
  assert.equal(result.available, false); assert.equal(result.sites.length, 6);
  assert.equal(row.status, 'online'); assert.equal(row.lastAttemptStatus, 'error'); assert.equal(row.lastCheckAt, first.lastCheckAt);
  f.now = noon + 7200000; f.transportOptions.sites = sites;
  f.transportOptions.onRequest = path => {if (path.startsWith('/systems/TEST1/') && path.endsWith('/measurements')) throw Error('synthetic secret should not escape');};
  await m.tick(); result = await m.read();
  assert.equal(result.sites.find(s => s.siteId === 'site-0').status, 'unknown');
  assert.equal(result.sites.find(s => s.siteId === 'site-1').status, 'online');
  assert.doesNotMatch(JSON.stringify(result), /synthetic secret/);
});

test('request starts remain globally paced and concurrency stays bounded', async t => {
  const starts = []; let active = 0, maximum = 0;
  const f = fixture(t, {provider: {onRequest: async () => {
    starts.push(performance.now()); maximum = Math.max(maximum, ++active);
    await new Promise(done => setTimeout(done, 2)); active--;
  }}});
  const m = f.make({spacingMs: 12}); await m.tick();
  assert.ok(starts.length > 5); assert.ok(maximum <= 2);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 10, 'Global start spacing must not collapse between workers');
});

test('shutdown cancellation, request deadline, lease fencing and interrupted slot dedup', async t => {
  const f = fixture(t);
  let started; const ready = new Promise(resolve => {started = resolve;});
  const m = f.make({fetchImpl: async () => {started(); return new Promise(() => {});}, timeoutMs: 50});
  const active = m.tick(); await ready; await m.stop(); await active;
  assert.equal(f.database.sqlite.prepare('SELECT owner FROM vcom_monitor_control WHERE id=1').get().owner, null);
  const a = new MonitorStore(f.database, () => noon), b = new MonitorStore(f.database, () => noon);
  assert.equal(a.acquire(), true); assert.equal(b.acquire(), false); assert.equal(a.claim('TEST1', new Date(noon).toISOString()), true); a.release();
  assert.equal(b.acquire(), true); assert.equal(b.claim('TEST1', new Date(noon).toISOString()), false); assert.throws(() => a.outcome('TEST1', {status: 'online'}, noon), /fence/); b.release();
  const client = createVcomMonitorClient({auth, timeoutMs: 10, minSpacingMs: 0, fetchImpl: async () => new Promise(() => {})});
  await assert.rejects(client.get('/systems'), error => error.code === 'VCOM_TIMEOUT');
});
