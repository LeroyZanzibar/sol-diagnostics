// Test-only, read-only bind mounted preload. Never COPY this into the image.
// Reuse accepted synthetic responses without changing the original HTTP fixture.
import assert from 'node:assert/strict';
import {appendFileSync, readFileSync} from 'node:fs';
import {auth, provider} from '../tests/selfhost/native-vcom-fixture.preload.mjs';

assert.ok(!process.env.SOL_TEST_NATIVE_FIXTURE, 'Do not combine test preloads');
const configFile = process.env.SOL_NATIVE_SMOKE_CONFIG;
assert.ok(configFile && process.env.SOL_NATIVE_SMOKE_TRACE, 'Explicit isolated synthetic fixture paths required');
const config = () => JSON.parse(readFileSync(configFile, 'utf8'));
Date.now = () => Date.parse(config().now);
globalThis.fetch = async (url, init) => {
  // No passthrough at all: every fetch must be a known synthetic VCOM request.
  const headers = new Headers(init?.headers);
  assert.equal(headers.get('x-api-key'), auth.apiKey);
  assert.equal(headers.get('authorization'), 'Basic ' + Buffer.from(`${auth.username}:${auth.password}`).toString('base64'));
  const trace = [];
  try {return await provider(config(), trace)(url, init);}
  finally {for (const row of trace) appendFileSync(process.env.SOL_NATIVE_SMOKE_TRACE, JSON.stringify(row) + '\n');}
};
