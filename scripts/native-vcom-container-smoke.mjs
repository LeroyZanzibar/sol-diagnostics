// Native-image adapter. No host substitution: seed, SQLite probes, HTTP and
// scheduler all execute with the selected image's Node and production sources.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, rmSync, chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {runNativeVcomPersistenceSmoke, nativeVcomStorageProgram, setNativeVcomSmokeClock} from './native-vcom-persistence-smoke.mjs';
import {login} from '../tests/selfhost/native-vcom-fixture.preload.mjs';

export function nativeVcomContainerPlan({name, image, data, fixture}) {
  const mounts = ['--mount', `type=bind,source=${data},target=/data`,
    '--mount', `type=bind,source=${fixture},target=/fixture,readonly`];
  for (const path of ['scripts/native-vcom-smoke-fixture.mjs', 'tests/selfhost/native-vcom-fixture.preload.mjs'])
    mounts.push('--mount', `type=bind,source=${fileURLToPath(new URL('../' + path, import.meta.url))},target=/app/${path},readonly`);
  const hardened = ['--network', 'none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m', '--user', '1000:1000', ...mounts];
  return {
    probe: ['run', '--rm', ...hardened, image, 'node', '--input-type=module', '-e', nativeVcomStorageProgram, '/data'],
    seed: ['run', '--rm', ...hardened, image, 'node', '--input-type=module', '-e',
      "import {seed} from './tests/selfhost/native-vcom-fixture.preload.mjs'; seed('/data').database.close();"],
    start: ['run', '-d', '--name', name, ...hardened,
      '-e', `SOL_USERNAME=${login.username}`, '-e', `SOL_PASSWORD=${login.password}`,
      '-e', 'SOL_DATA_DIR=/data', '-e', 'SOL_NATIVE_SMOKE_CONFIG=/fixture/config.json',
      '-e', 'SOL_NATIVE_SMOKE_TRACE=/data/native-smoke.trace',
      image, 'node', '--import', '/app/scripts/native-vcom-smoke-fixture.mjs', 'selfhost/server.mjs'],
  };
}
const httpProgram = `
const [path, authenticated] = process.argv.slice(1);
const headers = authenticated === 'true' ? {Authorization: 'Basic ' + Buffer.from(process.env.SOL_USERNAME + ':' + process.env.SOL_PASSWORD).toString('base64')} : {};
const response = await fetch('http://127.0.0.1:3080' + path, {headers, redirect: 'manual', signal: AbortSignal.timeout(3000)});
console.log(JSON.stringify({status: response.status, headers: Object.fromEntries(response.headers), text: await response.text()}));
`;
export async function runNativeVcomContainerSmoke(image) {
  const root = mkdtempSync(join(tmpdir(), 'native-vcom-container-'));
  const data = join(root, 'data'), fixture = join(root, 'fixture');
  mkdirSync(data); mkdirSync(fixture); chmodSync(fixture, 0o755);
  const name = 'sol-native-smoke-' + randomUUID();
  const docker = (...args) => execFileSync('docker', args, {encoding: 'utf8', timeout: 20000,
    maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']}).trim();
  const plan = nativeVcomContainerPlan({name, image, data, fixture});
  const request = async (path, {authenticated = true} = {}) => JSON.parse(docker('exec', name, 'node', '--input-type=module', '-e', httpProgram, path, String(authenticated)));
  const storage = (mode = 'read') => JSON.parse(docker('inspect', '--format={{.State.Running}}', name) === 'true'
    ? docker('exec', name, 'node', '--input-type=module', '-e', nativeVcomStorageProgram, '/data', mode)
    : docker(...plan.probe, mode));
  const ready = async () => {
    const deadline = performance.now() + 15000;
    while (performance.now() < deadline) {
      assert.equal(docker('inspect', '--format={{.State.Running}}', name), 'true', 'Native fixture container exited');
      try {if ((await request('/healthz', {authenticated: false})).status === 200) return;} catch {}
      await delay(250);
    }
    throw Error('Native fixture container readiness timed out');
  };
  const start = async () => {docker(...plan.start); await ready();};
  const stop = async () => {
    docker('stop', '--time', '10', name);
    assert.equal(docker('inspect', '--format={{.State.ExitCode}}', name), '0', 'Clean production shutdown required');
  };
  let initialized = false;
  try {
    // Same one-shot ownership preparation as the existing image smoke. Runtime
    // and fixture seed run non-root; the application mount alone is writable.
    docker('run', '--rm', '--user', '0:0', '--network', 'none', '--read-only',
      '--cap-drop=ALL', '--cap-add=CHOWN', '--cap-add=FOWNER', '--security-opt=no-new-privileges',
      '--mount', `type=bind,source=${data},target=/data`, '--entrypoint', 'sh', image,
      '-c', 'chown 1000:1000 /data && chmod 700 /data');
    initialized = true;
    docker(...plan.seed);
    const result = await runNativeVcomPersistenceSmoke({storage, request, start, stop,
      restart: async () => {
        const id = docker('inspect', '--format={{.Id}}', name);
        await stop(); docker('start', name); await ready();
        assert.equal(docker('inspect', '--format={{.Id}}', name), id, 'Restart retains container identity');
      },
      recreate: async () => {
        const id = docker('inspect', '--format={{.Id}}', name);
        await stop(); docker('rm', name); await start();
        assert.notEqual(docker('inspect', '--format={{.Id}}', name), id, 'Recreation uses a new container, same /data');
      },
      setClock: config => setNativeVcomSmokeClock(join(fixture, 'config.json'), config),
      snapshot: join(root, 'native-expected.json'),
    });
    console.log('PASS: native-image autonomous encrypted-credential acquisition, durable Offline before map GET, exact rows/claims/no replay after clean restart and recreation, deleted-state negative control and production timer positive recovery.', JSON.stringify(result));
    return result;
  } catch (error) {
    try {console.error(docker('logs', '--tail', '100', name));} catch {}
    throw error;
  } finally {
    try {docker('rm', '-f', name);} catch {}
    try {
      if (initialized) docker('run', '--rm', '--user', '1000:1000', '--network', 'none', '--read-only',
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--mount', `type=bind,source=${data},target=/data`,
        '--entrypoint', 'node', image, '-e',
        "const fs=require('node:fs');for(const n of fs.readdirSync('/data'))fs.rmSync('/data/'+n,{recursive:true,force:true});fs.chmodSync('/data',0o755);");
    } finally {rmSync(root, {recursive: true, force: true});}
  }
}
