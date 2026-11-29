import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, mkdirSync, cpSync, symlinkSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createServer} from 'node:net';
import {runNativeVcomPersistenceSmoke, verifyNativeVcomPersistence, nativeVcomStorageProgram, setNativeVcomSmokeClock} from '../../scripts/native-vcom-persistence-smoke.mjs';
import {nativeVcomContainerPlan} from '../../scripts/native-vcom-container-smoke.mjs';
import {login} from './native-vcom-fixture.preload.mjs';

test('native verifier rejects a missing authoritative row before any map GET', async () => {
  let gets = 0;
  await assert.rejects(verifyNativeVcomPersistence({expected: {rows: {state: [{system_key: 'TEST1', state: '{}'}]}},
    storage: async () => ({state: []}), request: async () => {gets++;}}), /authoritative/);
  assert.equal(gets, 0);
});

test('native container plan isolates synthetic transport without changing the production image', () => {
  const plan = nativeVcomContainerPlan({name: 'synthetic', image: 'local:test', data: '/runner/data', fixture: '/runner/fixture'});
  const args = plan.start;
  for (const flag of ['--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges']) assert.ok(args.includes(flag));
  assert.equal(args[args.indexOf('--network') + 1], 'none');
  assert.equal(args[args.indexOf('--user') + 1], '1000:1000');
  assert.ok(args.includes('type=bind,source=/runner/fixture,target=/fixture,readonly'));
  assert.ok(args.includes('type=bind,source=/runner/data,target=/data'));
  assert.deepEqual(args.slice(-5), ['local:test', 'node', '--import', '/app/scripts/native-vcom-smoke-fixture.mjs', 'selfhost/server.mjs']);
  assert.ok(!args.includes('-p'), 'No host port or external network is needed');
  assert.ok(!readFileSync('Dockerfile', 'utf8').includes('smoke-fixture'), 'Fixtures are never baked into the runtime');
  const dockerfile = readFileSync('Dockerfile', 'utf8');
  const finalCopies = dockerfile.slice(dockerfile.lastIndexOf('\nFROM ')).split('\n')
    .filter(line => line.startsWith('COPY ')).map(line => line.split(/\s+/).at(-2).replace(/^\/app\//, '')).sort();
  assert.deepEqual(finalCopies, ['node_modules', 'selfhost', 'drizzle', 'dist', 'package.json',
    'app/monthly-domain.mjs', 'db/reporting-irradiance.mjs'].sort(), 'Local HTTP staging must match the actual final image COPY boundary');
  const harness = readFileSync('scripts/container-smoke.mjs', 'utf8');
  assert.match(harness, /await runNativeVcomContainerSmoke\(image\)/);
  for (const retained of ['runPerformancePersistenceSmoke', 'runMonthlyPersistenceSmoke', 'runMonthlyLossPersistenceSmoke', 'runChartViewsPersistenceSmoke', 'runManualFindingsPersistenceSmoke', 'protectedEndpoints']) assert.ok(harness.includes(retained));
});

test('shared native-image scenario on real production HTTP with final-stage-only source layout', {timeout: 100000}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'native-container-http-'));
  let child, logs = '';
  const stop = async () => {
    if (child?.exitCode === null) {
      const exit = once(child, 'exit'); child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
      try {const [code] = await exit; assert.equal(code, 0, logs);} finally {clearTimeout(timer);}
    }
  };
  t.after(async () => {try {await stop();} finally {rmSync(root, {recursive: true, force: true});}});
  const data = join(root, 'data'), fixture = join(root, 'fixture'), app = join(root, 'app');
  for (const dir of [data, fixture, app]) mkdirSync(dir);
  // Mirror Dockerfile's final COPY layout: do not give this server the source tree.
  for (const path of ['selfhost', 'drizzle', 'dist', 'package.json', 'app/monthly-domain.mjs', 'db/reporting-irradiance.mjs']) {
    mkdirSync(join(app, path, '..'), {recursive: true});
    cpSync(resolve(path), join(app, path), {recursive: true});
  }
  symlinkSync(resolve('node_modules'), join(app, 'node_modules'), 'dir');
  for (const path of ['scripts/native-vcom-smoke-fixture.mjs', 'tests/selfhost/native-vcom-fixture.preload.mjs']) {
    mkdirSync(join(app, path, '..'), {recursive: true}); cpSync(resolve(path), join(app, path));
  }
  execFileSync(process.execPath, ['--input-type=module', '-e',
    "import {seed} from './tests/selfhost/native-vcom-fixture.preload.mjs'; seed(process.argv[1]).database.close();", data],
    {cwd: app, timeout: 10000, stdio: ['ignore', 'pipe', 'pipe']});
  const reserve = createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening');
  const port = reserve.address().port; await new Promise(done => reserve.close(done));
  const base = `http://127.0.0.1:${port}`;
  const request = async (path, {authenticated = true} = {}) => {
    const response = await fetch(base + path, {signal: AbortSignal.timeout(3000), headers: authenticated ? {
      Authorization: 'Basic ' + Buffer.from(`${login.username}:${login.password}`).toString('base64'),
    } : {}});
    return {status: response.status, headers: Object.fromEntries(response.headers), text: await response.text()};
  };
  const start = async () => {
    const env = {...process.env, HOST: '127.0.0.1', PORT: String(port), SOL_DATA_DIR: data,
      SOL_USERNAME: login.username, SOL_PASSWORD: login.password, SOL_PASSWORD_FILE: '',
      SOL_NATIVE_SMOKE_CONFIG: join(fixture, 'config.json'), SOL_NATIVE_SMOKE_TRACE: join(data, 'native-smoke.trace')};
    for (const key of ['SOL_TEST_NATIVE_FIXTURE', 'SOL_MAP_MONITOR_FILE', 'SOL_MAP_SITE_LINKS_FILE']) delete env[key];
    child = spawn(process.execPath, ['--import', './scripts/native-vcom-smoke-fixture.mjs', 'selfhost/server.mjs'], {cwd: app, env, stdio: ['ignore', 'pipe', 'pipe']});
    child.stdout.on('data', bytes => {logs += bytes;}); child.stderr.on('data', bytes => {logs += bytes;});
    const deadline = performance.now() + 10000;
    while (performance.now() < deadline) {
      if (child.exitCode !== null) throw Error(logs);
      try {if ((await request('/healthz', {authenticated: false})).status === 200) return;} catch {}
      await new Promise(done => setTimeout(done, 50));
    }
    throw Error('Startup timed out\n' + logs);
  };
  const storage = (mode = 'read') => JSON.parse(execFileSync(process.execPath,
    ['--input-type=module', '-e', nativeVcomStorageProgram, data, mode], {encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe']}));
  const result = await runNativeVcomPersistenceSmoke({storage, request, start, stop,
    restart: async () => {await stop(); await start();}, recreate: async () => {await stop(); child = undefined; await start();},
    setClock: config => setNativeVcomSmokeClock(join(fixture, 'config.json'), config),
    snapshot: join(root, 'native-expected.json')});
  assert.equal(result.lifecycleChecks, 3);
  assert.equal(result.negativeControl, 'lost-state-detected-before-map');
  console.log('Native persistence local HTTP:', JSON.stringify(result));
});
