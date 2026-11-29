import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createServer} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {seed, auth as providerAuth, login} from './native-vcom-fixture.preload.mjs';

// Uses this worktree's production build and unmodified server entry point.
// Only clock + upstream fetch transport are injected. All state, classification,
// scheduling, Basic auth, built route and shutdown paths are production code.
test('real autonomous server -> provider -> SQLite -> authenticated map API -> reopen -> timer recovery', {timeout: 100000}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'native-monitor-http-'));
  seed(directory).database.close();
  const fixture = join(directory, 'fixture.json');
  const set = config => writeFileSync(fixture, JSON.stringify(config));
  set({now: '2026-06-21T16:00:00Z', value: 0});
  const reserve = createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening');
  const port = reserve.address().port; await new Promise(done => reserve.close(done));
  const base = `http://127.0.0.1:${port}`, authorization = 'Basic ' + Buffer.from(`${login.username}:${login.password}`).toString('base64');
  let child, logs = '', legacyOverride = false;
  const inspect = fn => {const db = new DatabaseSync(join(directory, 'sol-diagnostics.sqlite'), {readOnly: true}); try {return fn(db);} finally {db.close();}};
  const state = () => inspect(db => {const row = db.prepare('SELECT state FROM vcom_monitor_state WHERE system_key=?').get('TEST1'); return row ? JSON.parse(row.state) : null;});
  const traces = () => existsSync(fixture + '.trace') ? readFileSync(fixture + '.trace', 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  const waitFor = async (condition, label, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {if (condition()) return; if (child?.exitCode !== null && child?.exitCode !== undefined) throw Error(logs); await new Promise(done => setTimeout(done, 50));}
    throw Error(label + '\n' + logs);
  };
  const start = async () => {
    const env = {...process.env, HOST: '127.0.0.1', PORT: String(port), SOL_DATA_DIR: directory, SOL_USERNAME: login.username, SOL_PASSWORD: login.password, SOL_PASSWORD_FILE: '', SOL_TEST_NATIVE_FIXTURE: fixture};
    delete env.SOL_MAP_MONITOR_FILE; delete env.SOL_MAP_SITE_LINKS_FILE;
    if (legacyOverride) {env.SOL_MAP_MONITOR_FILE = join(directory, 'legacy-source.json'); env.SOL_MAP_SITE_LINKS_FILE = join(directory, 'legacy-links.json');}
    child = spawn(process.execPath, ['--import', resolve('tests/selfhost/native-vcom-fixture.preload.mjs'), 'selfhost/server.mjs'], {env, stdio: ['ignore', 'pipe', 'pipe']});
    child.stdout.on('data', bytes => {logs += bytes;}); child.stderr.on('data', bytes => {logs += bytes;});
    for (let i = 0; i < 200; i++) {
      if (child.exitCode !== null) throw Error(logs);
      try {if ((await fetch(base + '/healthz', {signal: AbortSignal.timeout(500)})).ok) return;} catch {}
      await new Promise(done => setTimeout(done, 50));
    }
    throw Error('Server startup timed out\n' + logs);
  };
  const stop = async () => {
    if (child?.exitCode === null) {
      const exiting = once(child, 'exit'); child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
      try {const [code, signal] = await exiting; assert.equal(code, 0, `shutdown ${signal}\n${logs}`);} finally {clearTimeout(timer);}
    }
  };
  t.after(async () => {await stop(); rmSync(directory, {recursive: true, force: true});});
  const map = async () => {
    const response = await fetch(base + '/api/map-monitor', {headers: {Authorization: authorization}});
    assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /private, no-store/);
    const json = await response.json();
    for (const secret of Object.values(providerAuth)) if (secret !== 'basic') assert.ok(!JSON.stringify(json).includes(secret));
    assert.doesNotMatch(JSON.stringify(json), /run_dir|\/opt\/data|manual-vcom-master|ciphertext/);
    return json;
  };
  await start();
  // No map/browser/worker calls until the durable classified result exists.
  await waitFor(() => state()?.status === 'offline', 'Autonomous acquisition did not persist Offline');
  assert.equal((await fetch(base + '/api/map-monitor')).status, 401);
  const first = await map(); assert.equal(first.sites.length, 6);
  const original = first.sites.find(s => s.siteId === 'site-0');
  assert.equal(original.status, 'offline'); assert.equal(original.lastCheckAt, '2026-06-21T16:00:00.000Z'); assert.equal(original.evidenceAt, '2026-06-21T15:55:00.000Z');
  const requests = traces().length;
  assert.ok(requests > 0); assert.ok(!traces().some(r => /systems\/TEST[345]\/(meters|inverters)/.test(r.path)));
  await stop();
  writeFileSync(join(directory, 'legacy-source.json'), JSON.stringify({schema_version: 3, as_of: original.lastCheckAt, last_attempt_at: original.lastAttemptAt, sites: {TEST1: {coverage: true, effective_status: 'online', last_check_at: original.lastCheckAt, status_evidence_at: original.evidenceAt, latest_attempt_at: original.lastAttemptAt, latest_attempt_status: 'online'}}}));
  legacyOverride = true; await start();
  const reopened = await map(); assert.deepEqual(reopened.sites.find(s => s.siteId === 'site-0'), original);
  assert.equal(traces().length, requests, 'A restart must not reacquire a consumed slot');
  // Advance injected clock only. The production 30-second timer, with no browser
  // or map requests, must perform the next site's scheduled check itself.
  set({now: '2026-06-21T17:00:00Z', value: 7});
  await waitFor(() => state()?.status === 'online', 'Production interval did not recover Online', 45000);
  assert.equal((await map()).sites.find(s => s.siteId === 'site-0').lastCheckAt, '2026-06-21T17:00:00.000Z');
  const check = state().lastCheckAt;
  await stop(); set({now: '2026-06-22T04:00:00Z', value: 0}); const beforeNight = traces().filter(r => /\/(meters|inverters)/.test(r.path)).length; await start();
  await waitFor(() => state()?.lastAttemptStatus === 'skipped_night', 'Night skip missing');
  assert.equal(state().lastCheckAt, check); assert.equal(traces().filter(r => /\/(meters|inverters)/.test(r.path)).length, beforeNight);
  assert.equal((await map()).sites.find(s => s.siteId === 'site-0').status, 'online');
  await stop();
  assert.equal(inspect(db => db.prepare('SELECT owner FROM vcom_monitor_control WHERE id=1').get().owner), null);
  assert.equal(inspect(db => db.prepare('SELECT COUNT(*) n FROM vcom_manual_jobs').get().n), 0);
  assert.equal(inspect(db => db.prepare('SELECT COUNT(*) n FROM analysis_jobs').get().n), 0);
  for (const secret of Object.values(providerAuth)) if (secret !== 'basic') assert.ok(!logs.includes(secret));
  assert.equal(existsSync(join(directory, 'map-monitor')), false, 'No external publisher directory is needed or created');
});
