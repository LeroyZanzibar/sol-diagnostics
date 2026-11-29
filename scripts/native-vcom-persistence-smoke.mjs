// One bounded scenario and verifier for native images and real local production HTTP.
// The only synthetic pieces are clock and upstream transport, never monitor state.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, renameSync, chmodSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {auth} from '../tests/selfhost/native-vcom-fixture.preload.mjs';

// Runs inside the target runtime; reads authoritative SQLite BEFORE any map GET.
// The negative mode deletes an actual row in an isolated SQLite backup, not a
// fabricated JS response, and never damages the running app's database.
export const nativeVcomStorageProgram = `
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, existsSync, mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const [directory, mode = 'read'] = process.argv.slice(1);
let db = new DatabaseSync(join(directory, 'sol-diagnostics.sqlite'), {readOnly: true}), scratch;
try {
  if (mode === 'deleted-state') {
    scratch = mkdtempSync(join(tmpdir(), 'native-lost-row-'));
    const copy = join(scratch, 'negative.sqlite');
    db.prepare('VACUUM INTO ?').run(copy); db.close(); db = new DatabaseSync(copy);
    assert.equal(db.prepare('DELETE FROM vcom_monitor_state WHERE system_key=?').run('TEST1').changes, 1);
  } else assert.equal(mode, 'read');
  db.exec('BEGIN');
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const rows = {};
  for (const [key, table, order] of [
    ['state', 'vcom_monitor_state', 'system_key'], ['slots', 'vcom_monitor_slots', 'system_key,slot'],
    ['inventory', 'vcom_monitor_inventory', 'source_site_id'], ['links', 'vcom_monitor_links', 'site_id'],
    ['settings', 'vcom_site_settings', 'site_id'], ['keyIdentity', 'vcom_key_identity', 'id'],
    ['control', 'vcom_monitor_control', 'id'],
  ]) rows[key] = db.prepare('SELECT * FROM ' + table + ' ORDER BY ' + order).all();
  rows.jobs = {};
  for (const table of ['vcom_manual_jobs', 'analysis_jobs']) rows.jobs[table] = db.prepare('SELECT COUNT(*) n FROM ' + table).get().n;
  const traceFile = join(directory, 'native-smoke.trace');
  rows.trace = existsSync(traceFile) ? readFileSync(traceFile, 'utf8').split('\\n').filter(Boolean).map(JSON.parse) : [];
  console.log(JSON.stringify(rows));
} finally { db.close(); if (scratch) rmSync(scratch, {recursive: true, force: true}); }
`;

export function setNativeVcomSmokeClock(path, config) {
  // The directory (not the inode) is mounted read-only in the image. Atomic
  // replacement prevents a timer tick observing a partially written JSON file.
  writeFileSync(path + '.next', JSON.stringify(config), {mode: 0o644});
  chmodSync(path + '.next', 0o644);
  renameSync(path + '.next', path);
}

function noSecrets(value) {
  const text = JSON.stringify(value);
  for (const secret of [auth.apiKey, auth.username, auth.password]) assert.ok(!text.includes(secret), 'No provider credentials in persisted/plaintext output');
}
function powerState(rows, status, check, evidence) {
  const row = rows.state.find(row => row.system_key === 'TEST1');
  assert.ok(row, 'Missing authoritative TEST1 monitor row');
  const state = JSON.parse(row.state);
  assert.equal(state.status, status);
  assert.equal(state.coverage, true);
  assert.equal(state.lastCheckAt, check);
  assert.equal(state.evidenceAt, evidence);
  assert.equal(state.lastAttemptAt, check);
  assert.equal(state.lastAttemptStatus, status);
  assert.equal(rows.control[0].owner, null, 'Autonomous acquisition has finished');
  assert.equal(rows.control[0].lease_until, 0);
  assert.equal(rows.control[0].available, 1);
  assert.deepEqual(rows.jobs, {vcom_manual_jobs: 0, analysis_jobs: 0});
  const settings = rows.settings.find(row => row.site_id === 'site-0');
  assert.equal(settings.system_key, 'TEST1');
  assert.ok(JSON.parse(settings.credentials).ciphertext, 'Credentials encrypted by real app store');
  noSecrets(rows);
  return state;
}
async function mapRead(request) {
  const denied = await request('/api/map-monitor', {authenticated: false});
  assert.equal(denied.status, 401);
  assert.match(denied.headers['www-authenticate'], /^Basic /);
  const response = await request('/api/map-monitor');
  assert.equal(response.status, 200);
  assert.match(response.headers['cache-control'], /private, no-store/);
  const map = JSON.parse(response.text);
  noSecrets(map);
  assert.doesNotMatch(response.text, /run_dir|manual-vcom-master|ciphertext/);
  assert.equal(map.sites.length, 6);
  return map;
}
export async function verifyNativeVcomPersistence({storage, request, expected}) {
  const rows = await storage();
  // Explicit row check first: a GET must never repair or disguise lost state.
  assert.ok(rows.state.some(row => row.system_key === 'TEST1'), 'Missing authoritative TEST1 monitor row before map GET');
  assert.deepEqual(rows, expected.rows, 'Exact authoritative rows, consumed claims and acquisition trace must survive');
  const map = await mapRead(request);
  assert.deepEqual(map, expected.map, 'Authenticated map must retain the same classified state and timestamps');
}
async function waitState(storage, status, timeout = 15000) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    const rows = await storage();
    const row = rows.state.find(row => row.system_key === 'TEST1');
    if (row && JSON.parse(row.state).status === status && rows.control[0].owner === null) return rows;
    await delay(150);
  }
  throw Error(`Autonomous native monitor did not persist ${status} within ${timeout}ms`);
}

export async function runNativeVcomPersistenceSmoke({storage, request, start, stop, restart, recreate, setClock, snapshot}) {
  await setClock({now: '2026-06-21T16:00:00Z', value: 0});
  await start();
  const rows = await waitState(storage, 'offline');
  powerState(rows, 'offline', '2026-06-21T16:00:00.000Z', '2026-06-21T15:55:00.000Z');
  assert.ok(rows.slots.some(row => row.system_key === 'TEST1' && row.claimed_at === Date.parse('2026-06-21T16:00:00Z')));
  assert.ok(rows.trace.some(row => /\/inverters\//.test(row.path)), 'Offline requires actual inverter transport evidence');
  assert.ok(!rows.trace.some(row => /systems\/TEST[345]\/(meters|inverters)/.test(row.path)));
  // The expectation is captured ONCE, only after independent timestamp/status
  // assertions, outside both the container and its app-data mount.
  const map = await mapRead(request);
  const site = map.sites.find(site => site.siteId === 'site-0');
  for (const [key, value] of Object.entries(JSON.parse(rows.state.find(row => row.system_key === 'TEST1').state))) assert.deepEqual(site[key], value);
  writeFileSync(snapshot, JSON.stringify({rows, map}), {flag: 'wx', mode: 0o600});
  const expected = () => JSON.parse(readFileSync(snapshot, 'utf8'));
  await verifyNativeVcomPersistence({storage, request, expected: expected()});
  let negativeGets = 0;
  await assert.rejects(verifyNativeVcomPersistence({storage: () => storage('deleted-state'), expected: expected(),
    request: async () => {negativeGets++; throw Error('Negative control must not reach HTTP');}}), /Missing authoritative TEST1/);
  assert.equal(negativeGets, 0);
  for (const cycle of [restart, recreate]) {
    await cycle();
    await waitState(storage, 'offline');
    await verifyNativeVcomPersistence({storage, request, expected: expected()});
  }
  // No start/restart/GET/tick hook after advancing the clock: ONLY the real
  // production 30-second timer may recover Offline with fresh positive evidence.
  await setClock({now: '2026-06-21T17:00:00Z', value: 7});
  const recovered = await waitState(storage, 'online', 45000);
  powerState(recovered, 'online', '2026-06-21T17:00:00.000Z', '2026-06-21T16:55:00.000Z');
  assert.deepEqual(recovered.settings, rows.settings, 'Timer decrypted retained encrypted credentials');
  assert.ok(recovered.slots.length > rows.slots.length);
  assert.ok(recovered.trace.length > rows.trace.length);
  const positive = (await mapRead(request)).sites.find(site => site.siteId === 'site-0');
  assert.equal(positive.status, 'online');
  assert.equal(positive.lastCheckAt, '2026-06-21T17:00:00.000Z');
  assert.equal(positive.evidenceAt, '2026-06-21T16:55:00.000Z');
  await stop();
  assert.equal((await storage()).control[0].owner, null, 'Clean shutdown releases monitor lease');
  assert.deepEqual(expected().rows, rows, 'Detached expectation was never recaptured after restart');
  return {lifecycleChecks: 3, negativeControl: 'lost-state-detected-before-map',
    offlineCheckAt: site.lastCheckAt, offlineEvidenceAt: site.evidenceAt,
    recoveredCheckAt: positive.lastCheckAt, recoveredEvidenceAt: positive.evidenceAt,
    initialRequests: rows.trace.length, recoveredRequests: recovered.trace.length};
}
