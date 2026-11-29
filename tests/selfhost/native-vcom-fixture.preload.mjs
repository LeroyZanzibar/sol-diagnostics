import {appendFileSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {LocalDatabase} from '../../selfhost/storage.mjs';
import {ManualVcomStore} from '../../selfhost/manual-vcom-store.mjs';
export const auth = {mode: 'basic', apiKey: 'synthetic-monitor-key', username: 'synthetic-monitor-user', password: 'synthetic-monitor-password'};
export const login = {username: 'synthetic-operator', password: 'synthetic-local-password-long'};
export const sites = [
  {key: 'TEST1', name: 'Synthetic A', address: {country: 'US'}, timezone: {name: 'America/New_York'}, coordinates: {latitude: 40, longitude: -74}},
  {key: 'TEST2', name: 'Synthetic B', address: {country: 'US'}, timezone: {name: 'America/Los_Angeles'}, coordinates: {latitude: 34, longitude: -118}},
  {key: 'TEST3', name: 'Synthetic foreign', address: {country: 'CA'}, timezone: {name: 'America/Toronto'}, coordinates: {latitude: 45, longitude: -75}},
  {key: 'TEST4', name: 'Synthetic NeWaRk', address: {country: 'US'}, timezone: {name: 'America/New_York'}, coordinates: {latitude: 40, longitude: -74}},
  {key: 'TEST5', name: 'Synthetic metadata missing', address: {country: 'US'}, timezone: {name: 'America/New_York'}, coordinates: {}},
];
export function seed(directory) {
  const database = new LocalDatabase(join(directory, 'sol-diagnostics.sqlite'), resolve('drizzle'));
  const add = database.sqlite.prepare('INSERT INTO site_settings(id,name,country,latitude,longitude) VALUES(?,?,?,?,?)');
  for (const [index, site] of sites.entries()) add.run('site-' + index, site.name, site.address.country, String(site.coordinates.latitude ?? ''), String(site.coordinates.longitude ?? ''));
  add.run('unresolved', 'Synthetic unresolved', 'US', '41', '-73');
  const credentials = new ManualVcomStore({database, dataDirectory: directory});
  credentials.configure('site-0', 0, 'TEST1', auth);
  return {database, credentials};
}
export function provider(options = {}, trace = []) {
  return async (url, init) => {
    const target = new URL(url), path = target.pathname.replace(/^\/v2/, ''), query = Object.fromEntries(target.searchParams);
    if (target.origin !== 'https://api.meteocontrol.de') throw Error('Fixture refuses unexpected network origin');
    trace.push({path, query});
    if (init?.signal?.aborted) throw Error('canceled');
    if (options.onRequest) await options.onRequest(path, init);
    if (options.fail?.(path)) return new Response('synthetic-monitor-password', {status: 503});
    const available = options.sites ?? sites;
    let data;
    if (path === '/systems') data = available.map(s => ({key: s.key}));
    else {
      const p = path.split('/'), site = available.find(s => s.key === p[2]);
      if (!site) throw Error('Fixture refuses unknown system');
      if (p.length === 3) data = site;
      else if (p.length === 4 && p[3] === 'meters') data = options.meters ?? [{id: '201', name: 'Revenue'}, {id: '651', name: 'Excluded 651'}];
      else if (p.length === 4 && p[3] === 'inverters') data = options.inverters ?? [{id: '101', name: 'Inverter first'}, {id: '102', name: 'Inverter second'}];
      else if (p.length === 8 && p[7] === 'measurements') {
        const value = options.value ?? 10, stamp = new Date(Date.parse(query.to) - 300000).toISOString();
        data = {[p[4]]: {[p[6]]: options.rows ?? [{timestamp: stamp, value}]}};
      } else throw Error('Fixture refuses unexpected endpoint');
    }
    return Response.json({data});
  };
}
// Test-only Node preload: real production server, clock + provider TRANSPORT
// injection only. No substituted scheduler/store/classification/map endpoint.
if (process.env.SOL_TEST_NATIVE_FIXTURE) {
  const file = process.env.SOL_TEST_NATIVE_FIXTURE, realFetch = globalThis.fetch;
  const config = () => JSON.parse(readFileSync(file, 'utf8'));
  Date.now = () => Date.parse(config().now);
  globalThis.fetch = async (url, init) => {
    if (new URL(url).hostname === '127.0.0.1') return realFetch(url, init);
    const trace = [], c = config();
    try {return await provider(c, trace)(url, init);}
    finally {for (const row of trace) appendFileSync(file + '.trace', JSON.stringify(row) + '\n');}
  };
}
