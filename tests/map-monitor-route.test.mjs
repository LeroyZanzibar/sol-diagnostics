import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GET} from '../app/api/map-monitor/route.ts';

const symbol = Symbol.for('sol-diagnostics.runtime');

test('GET uses runtime read adapter and returns private noncacheable JSON without request-controlled paths', async t => {
  const old = globalThis[symbol];
  t.after(() => {if (old === undefined) delete globalThis[symbol]; else globalThis[symbol] = old;});
  const value = {available: true, error: null, sourceUpdatedAt: '2026-11-28T22:00:00Z', sites: []};
  let calls = 0;
  globalThis[symbol] = {mapMonitor: {async read() {calls++; return value;}}};
  for (let i = 0; i < 2; i++) {
    const result = await GET(new Request('http://localhost/api/map-monitor?file=/etc/passwd'));
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'private, no-store');
    assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
    assert.match(result.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await result.json(), value);
  }
  assert.equal(calls, 2);
});

test('absent and failed runtimes return sanitized honest unavailability', async t => {
  const old = globalThis[symbol];
  t.after(() => {if (old === undefined) delete globalThis[symbol]; else globalThis[symbol] = old;});
  for (const runtime of [undefined, {}, {mapMonitor: {read() {throw Error('/private/file password=SECRET');}}}]) {
    globalThis[symbol] = runtime;
    const result = await (await GET()).json();
    assert.equal(result.available, false);
    assert.equal(result.sourceUpdatedAt, null);
    assert.deepEqual(result.sites, []);
    assert.ok(result.error);
    assert.doesNotMatch(JSON.stringify(result), /SECRET|private|password/);
  }
});
