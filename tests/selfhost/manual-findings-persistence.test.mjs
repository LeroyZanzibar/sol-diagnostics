import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';

// No fixture preloads or synthetic responses: production startup migrates a new
// SQLite store and every seed/retry goes through the compiled HTTP routes.
async function fixture(t, storageProgram) {
  const root = mkdtempSync(join(tmpdir(), 'sol-manual-persistence-http-'));
  const directory = join(root, 'data');
  mkdirSync(directory);
  const password = randomUUID();
  let child, logs = '', spawnError;
  async function stop() {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
    try {
      const [code, signal] = await exited;
      assert.equal(code, 0, `Production server did not stop cleanly (${signal}): ${logs}`);
    } finally { clearTimeout(timer); }
  }
  t.after(async () => {
    try { await stop(); } finally { rmSync(root, {recursive: true, force: true}); }
  });
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const base = `http://127.0.0.1:${port}`;
  const auth = `Basic ${Buffer.from(`tester:${password}`).toString('base64')}`;
  async function start() {
    const env = {PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      TMP: process.env.TMP, TEMP: process.env.TEMP, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port),
      SOL_DATA_DIR: directory, SOL_PASSWORD: password, SOL_USERNAME: 'tester'};
    logs = ''; spawnError = undefined;
    child = spawn(process.execPath, ['selfhost/server.mjs'], {
      cwd: fileURLToPath(new URL('../../', import.meta.url)), env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const log = data => { logs = (logs + data).slice(-65536); };
    child.stdout.on('data', log); child.stderr.on('data', log);
    child.on('error', error => { spawnError = error; });
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode !== null) throw Error(`Production server exited: ${logs}`);
      try {
        const response = await fetch(base + '/healthz', {signal: AbortSignal.timeout(1000)});
        if (response.ok && (await response.json()).status === 'ok') return;
      } catch {}
      await delay(50);
    }
    throw Error(`Production server readiness timed out: ${logs}`);
  }
  async function request(path, {authenticated = true, ...options} = {}) {
    return fetch(base + path, {...options, redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: {...(authenticated ? {Authorization: auth} : {}), ...options.headers}});
  }
  async function api(path, method = 'GET', body) {
    const response = await request(path, {method,
      headers: body === undefined ? {} : {'Content-Type': 'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body)});
    const text = await response.text();
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${text.slice(0, 4096)}\n${logs}`);
    assert.match(response.headers.get('content-type') || '', /^application\/json/);
    return JSON.parse(text);
  }
  const storage = siteId => JSON.parse(execFileSync(process.execPath,
    ['--input-type=module', '-e', storageProgram, directory, siteId], {
      cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', timeout: 15000,
    }));
  return {root, directory, start, stop, request, api, storage};
}

test('shared native manual findings smoke: exact rows, receipts, threads and positive monthly loss survive production reopen', {timeout: 90000}, async t => {
  const {manualFindingsStorageProgram, runManualFindingsPersistenceSmoke, verifyManualFindingsPersistence} =
    await import('../../scripts/manual-findings-persistence-smoke.mjs');
  const f = await fixture(t, manualFindingsStorageProgram);
  await f.start();
  const {expected} = await runManualFindingsPersistenceSmoke(f);
  assert.ok(Object.isFrozen(expected));
  assert.ok(Object.isFrozen(expected.stored.finding_requests));
  assert.ok(Object.isFrozen(expected.replays[0].body));
  assert.throws(() => { expected.replays[0].body.estimatedLossKwh = 999; }, TypeError);
  const snapshot = join(f.root, 'manual-findings-expected.json'); // NOT under data/.
  writeFileSync(snapshot, JSON.stringify(expected), {flag: 'wx'});
  const bytes = readFileSync(snapshot, 'utf8');
  const verify = () => verifyManualFindingsPersistence({...f, expected: JSON.parse(readFileSync(snapshot, 'utf8'))});
  await verify();
  for (let reopen = 0; reopen < 2; reopen++) {
    await f.stop();
    await f.start();
    assert.equal(readFileSync(snapshot, 'utf8'), bytes, 'Never recapture lifecycle expectations');
    await verify();
  }
  if (process.env.SOL_MANUAL_PERSISTENCE_EVIDENCE_DIR) {
    mkdirSync(process.env.SOL_MANUAL_PERSISTENCE_EVIDENCE_DIR, {recursive: true});
    writeFileSync(join(process.env.SOL_MANUAL_PERSISTENCE_EVIDENCE_DIR, 'manual-findings-expected.json'), bytes);
    writeFileSync(join(process.env.SOL_MANUAL_PERSISTENCE_EVIDENCE_DIR, 'manual-findings-after-reopen.json'),
      JSON.stringify(f.storage(expected.siteId)));
  }
  // Real deleted-row controls, not altered/mock HTTP responses. A lost receipt
  // would otherwise be recreated by retry; a materialization by monthly GET.
  for (const table of ['manual_findings', 'finding_comments', 'finding_requests', 'monthly_unconfirmed_loss']) {
    const db = new DatabaseSync(join(f.directory, 'sol-diagnostics.sqlite'));
    // Delete the leaf reply, never its referenced parent (UUID order is random).
    const row = table === 'finding_comments'
      ? expected.stored[table].find(item => item.id === expected.ids.reply) : expected.stored[table][0];
    const key = table === 'finding_requests' ? 'request_id' : table === 'monthly_unconfirmed_loss' ? 'site_id' : 'id';
    let deleted = false;
    try {
      assert.equal(db.prepare(`DELETE FROM ${table} WHERE ${key}=?`).run(row[key]).changes, 1);
      deleted = true;
      let requests = 0;
      await assert.rejects(verifyManualFindingsPersistence({expected: JSON.parse(bytes), storage: f.storage,
        api: async (...args) => { requests++; return f.api(...args); }}), /persisted manual findings/);
      assert.equal(requests, 0, `${table}: fail before GET or receipt replay can mask loss`);
    } finally {
      try {
        if (deleted) db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
      } finally { db.close(); }
    }
    await verify();
  }
  t.diagnostic('Real production migrations, 123.25 kWh known subtotal, Unknown/0, removed parent/reply, exact authoritative/derived rows and idempotent receipts survive two clean reopens. Native hardened images/recreation remain CI gates.');
});

test('native container wires the shared manual scenario and detached lifecycle expectation without replacing existing checks', async () => {
  const source = readFileSync(new URL('../../scripts/container-smoke.mjs', import.meta.url), 'utf8');
  assert.match(source, /import .*manual-findings-persistence-smoke\.mjs/);
  assert.match(source, /runManualFindingsPersistenceSmoke\(\{api, request, storage: manualStorage\}\)/);
  assert.match(source, /join\(root, 'manual-findings-expected\.json'\)/);
  assert.match(source, /verifyManualFindingsPersistence\(\{api, storage: manualStorage,/);
  for (const name of ['verifyMonthlyLossPersistence', 'verifyMonthlyPersistence', 'verifyChartViewsPersistence', 'performance.verify']) {
    assert.ok(source.includes(name), `Preserve ${name}`);
  }
  for (const endpoint of ['/api/manual-findings', '/api/finding-comments']) assert.ok(source.includes(`'${endpoint}'`));
});
