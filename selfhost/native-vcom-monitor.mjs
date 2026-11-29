import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {createVcomMonitorClient} from './vcom-provider.mjs';
import {MonitorStore} from './monitor-store.mjs';
import {acquireSite, covered, metadata, validKey} from './monitor-policy.mjs';
import {daylight, eligibleLocalSlot, localParts} from './monitor-daylight.mjs';

async function pool(items, operation, signal) {
  let index = 0;
  const outcomes = await Promise.allSettled(Array.from({length: Math.min(2, items.length)}, async () => {
    while (index < items.length && !signal.aborted) {const item = items[index++]; await operation(item);}
  }));
  const failure = outcomes.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}
/** Process-owned dispatcher. App SQLite is the only durable status/identity store.
 * No browser polling, external monitor paths, worker HTTP routes or Hermes state.
 */
export class NativeVcomMonitor {
  constructor({database, credentials, clock = () => Date.now(), fetchImpl = globalThis.fetch, intervalMs = 30000, spacingMs = 150, timeoutMs = 15000}) {
    this.store = new MonitorStore(database, clock);
    this.credentials = credentials;
    this.clock = clock;
    this.intervalMs = intervalMs;
    this.timeoutMs = timeoutMs;
    this.active = null; this.timer = null; this.stopped = false;
    // Start-spacing is global to all native-monitor accounts/workers. Requests
    // retain their transport deadline while waiting and while reading the body.
    let tail = Promise.resolve(), last = -Infinity;
    this.fetchImpl = async (url, options) => {
      const turn = tail.then(async () => {
        await sleep(Math.max(0, last + spacingMs - performance.now()), undefined, {signal: options.signal});
        options.signal.throwIfAborted(); last = performance.now();
      });
      tail = turn.catch(() => {});
      await turn;
      return fetchImpl(url, options);
    };
  }
  start() {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => {void this.tick();}, this.intervalMs); this.timer.unref();
    void this.tick();
  }
  tick() {
    if (this.stopped || this.active) return this.active ?? Promise.resolve();
    this.abort = new AbortController();
    this.active = this.run(this.abort.signal).catch(() => {
      // No provider errors, headers, arbitrary bodies or secrets in logs/API.
      try {this.store.health(false, 'Native monitoring is temporarily unavailable.');} catch {}
    }).finally(() => {this.active = null;});
    return this.active;
  }
  async stop() {
    this.stopped = true; clearInterval(this.timer); this.timer = null;
    this.abort?.abort(); await this.active;
  }
  async run(signal) {
    if (!this.store.acquire()) return;
    const heartbeat = setInterval(() => {try {if (!this.store.renew()) this.abort.abort();} catch {this.abort.abort();}}, 15000); heartbeat.unref();
    try {
      const config = this.store.configuration(), sources = config.saved.filter(s => s.has_credentials), groups = new Map();
      let errors = false;
      for (const source of sources) {
        try {
          const auth = this.credentials.credentials(source.site_id);
          const fingerprint = createHash('sha256').update(JSON.stringify(auth)).digest('hex');
          if (!groups.has(fingerprint)) groups.set(fingerprint, {source, api: createVcomMonitorClient({auth, fetchImpl: this.fetchImpl, clock: this.clock, timeoutMs: this.timeoutMs, minSpacingMs: 0})});
        } catch {errors = true;}
      }
      if (!groups.size) {
        for (const row of config.saved) if (validKey(row.system_key)) this.store.outcome(row.system_key, {status: 'error'}, this.clock());
        this.store.health(false, 'Save usable VCOM credentials in the app’s VCOM settings to enable native monitoring.');
        return;
      }
      const portfolios = [];
      // Two metadata workers globally, not two nested pools per credential set.
      for (const {source, api} of groups.values()) {
        if (signal.aborted) return;
        const cached = config.inventories.find(i => i.source_site_id === source.site_id && i.generation === source.generation);
        let rows = cached ? JSON.parse(cached.metadata) : [], available = Boolean(cached?.available);
        if (!cached || cached.next_refresh <= this.clock()) {
          // Persist the refresh deadline first. Interrupted/error discovery never
          // turns into a restart-driven request storm or smaller valid portfolio.
          this.store.inventory(source, rows, false, this.clock() + 3600000);
          try {
            const systems = await api.get('/systems', {}, signal);
            if (!Array.isArray(systems) || !systems.length || systems.length > 10000 || systems.some(s => !validKey(s?.key)) || new Set(systems.map(s => s.key)).size !== systems.length) throw Error('portfolio');
            const next = [];
            let failed = false;
            await pool(systems, async s => {
              try {next.push(metadata(s.key, await api.get('/systems/' + s.key, {}, signal)));}
              catch {failed = true;}
            }, signal);
            if (failed || signal.aborted) throw Error('discovery');
            rows = next; available = true;
            this.store.inventory(source, rows, true, this.clock() + 3600000);
          } catch {available = false; errors = true;}
        }
        if (!available) errors = true;
        portfolios.push({rows, available, api, source});
      }
      if (signal.aborted) return;
      // Reject conflicting identities across accounts. Never silently pick one.
      const records = new Map(), conflicts = new Set();
      for (const portfolio of portfolios) for (const site of portfolio.rows) {
        const prior = records.get(site.key);
        if (prior && JSON.stringify(prior.site) !== JSON.stringify(site)) conflicts.add(site.key);
        if (!prior || !prior.available && portfolio.available) records.set(site.key, {...portfolio, site});
      }
      if (conflicts.size) errors = true;
      // Missing previously known/saved keys are an explicit discovery gap, not
      // evidence of changed coverage or a smaller successful portfolio.
      const expected = new Set([...config.knownKeys, ...config.saved.map(s => s.system_key)]);
      for (const key of expected) if (validKey(key) && !records.has(key)) {
        errors = true; this.store.outcome(key, {status: 'error'}, this.clock());
      }
      if (!errors) this.store.discoverLinks(config.sites, config.saved, [...records.values()].map(r => r.site));
      this.store.health(!errors, errors ? 'VCOM discovery is incomplete; retained status is not a new power check.' : null);
      await pool([...records.values()], async record => {
        const {site, api, source} = record;
        const asOf = Math.floor(this.clock() / 1000) * 1000;
        // Guard settings changes during discovery/acquisition. No obsolete
        // account may publish after credentials or saved system settings change.
        const stillCurrent = () => {
          const current = this.credentials.settings(source.site_id);
          return current.generation === source.generation && current.hasCredentials;
        };
        if (!stillCurrent()) return;
        if (!record.available || conflicts.has(site.key)) {
          this.store.outcome(site.key, {status: 'error'}, asOf); return;
        }
        if (!covered(site)) {
          this.store.outcome(site.key, {status: 'not_monitored', coverage: false}, asOf); return;
        }
        const slot = eligibleLocalSlot(asOf, site.timezone);
        if (!slot) {
          if (!localParts(asOf, site.timezone)) {
            this.store.outcome(site.key, {status: 'skipped_unknown_daylight_metadata', coverage: true}, asOf);
          }
          return;
        }
        if (!this.store.claim(site.key, slot)) return;
        const sun = daylight(asOf, site.timezone, site.latitude, site.longitude);
        if (sun.phase !== 'day') {
          this.store.outcome(site.key, {status: sun.phase === 'night' ? 'skipped_night' : 'skipped_unknown_daylight_metadata', coverage: true}, asOf); return;
        }
        try {
          const result = await acquireSite(site, api, asOf, signal);
          if (!signal.aborted && stillCurrent()) this.store.outcome(site.key, {...result, coverage: true}, asOf);
        } catch {if (!signal.aborted && stillCurrent()) this.store.outcome(site.key, {status: 'error', coverage: true}, asOf);}
      }, signal);
    } finally {clearInterval(heartbeat); this.store.release();}
  }
  read() {return this.store.read();}
}
