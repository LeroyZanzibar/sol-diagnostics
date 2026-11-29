import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm, chmod} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {LocalDatabase} from '../../selfhost/storage.mjs';
import {MapMonitorService} from '../../selfhost/map-monitor.mjs';
import {GET} from '../../app/api/map-monitor/route.ts';

const stamp = '2026-11-28T22:00:00Z';
const monitor = {schema_version: 3, as_of: stamp, last_attempt_at: stamp, sites: {TEST1: {coverage: true, effective_status: 'online', last_check_at: stamp, status_evidence_at: stamp, latest_attempt_at: stamp, latest_attempt_status: 'online'}}};

test('real SQLite configuration, credential-column isolation, runtime route and readonly files stay unchanged', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'map-monitor-db-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const db = new LocalDatabase(join(directory, 'sol-diagnostics.sqlite'), resolve('drizzle'));
  t.after(() => db.close());
  db.sqlite.prepare('INSERT INTO site_settings(id,name,country,latitude,longitude) VALUES(?,?,?,?,?)').run('a', 'Synthetic A', 'US', '33.12', '-84.5');
  db.sqlite.prepare('INSERT INTO site_settings(id,name,country) VALUES(?,?,?)').run('b', 'Synthetic B', 'BF');
  db.sqlite.prepare('INSERT INTO vcom_site_settings(site_id,generation,system_key,auth_mode,credentials,mappings,updated_at) VALUES(?,?,?,?,?,?,?)').run('a', 1, 'TEST1', 'basic', 'SYNTHETIC_SECRET_MUST_NOT_BE_READ', '[]', stamp);
  const snapshot = () => ({sites: db.sqlite.prepare('SELECT * FROM site_settings ORDER BY id').all(), saved: db.sqlite.prepare('SELECT * FROM vcom_site_settings ORDER BY site_id').all(), jobs: db.sqlite.prepare('SELECT * FROM analysis_jobs').all()});
  const before = snapshot();
  await mkdir(join(directory, 'map-monitor'));
  const file = join(directory, 'map-monitor/latest.json');
  await writeFile(file, JSON.stringify(monitor));
  await chmod(file, 0o400);
  const bytes = await readFile(file);
  const adapter = {withSynchronousRead(fn) {return db.withSynchronousRead(read => fn({all(sql) {
    assert.doesNotMatch(sql, /credentials|SELECT\s+\*/i);
    return read.all(sql);
  }}));}};
  const mapMonitor = new MapMonitorService({database: adapter, dataDirectory: directory});
  const symbol = Symbol.for('sol-diagnostics.runtime'), old = globalThis[symbol];
  globalThis[symbol] = {mapMonitor};
  t.after(() => {if (old === undefined) delete globalThis[symbol]; else globalThis[symbol] = old;});
  for (let i = 0; i < 3; i++) {
    const response = await GET();
    const result = await response.json();
    assert.equal(result.available, true);
    assert.deepEqual(result.sites.map(s => s.status), ['online', 'not_monitored']);
    assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_SECRET|credentials|run_dir/);
  }
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(await readFile(file), bytes);
});

test('documented environment overrides and colocated default links are server-owned', async t => {
  const old = Object.fromEntries(['SOL_DATA_DIR', 'SOL_MAP_MONITOR_FILE', 'SOL_MAP_SITE_LINKS_FILE'].map(key => [key, process.env[key]]));
  t.after(() => {for (const [key, value] of Object.entries(old)) {if (value === undefined) delete process.env[key]; else process.env[key] = value;}});
  delete process.env.SOL_MAP_MONITOR_FILE;
  delete process.env.SOL_MAP_SITE_LINKS_FILE;
  process.env.SOL_DATA_DIR = '/synthetic/app-data';
  let service = new MapMonitorService();
  assert.equal(service.monitorFile, '/synthetic/app-data/map-monitor/latest.json');
  assert.equal(service.linksFile, '/synthetic/app-data/map-monitor/site-links.json');
  process.env.SOL_MAP_MONITOR_FILE = '/synthetic/export/latest.json';
  service = new MapMonitorService();
  assert.equal(service.linksFile, '/synthetic/export/site-links.json');
  process.env.SOL_MAP_SITE_LINKS_FILE = '/synthetic/audited-links.json';
  assert.equal(new MapMonitorService().linksFile, '/synthetic/audited-links.json');
});
