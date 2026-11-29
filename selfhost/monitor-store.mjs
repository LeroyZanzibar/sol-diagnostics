import {randomUUID} from 'node:crypto';
import {coordinate, resolveIdentities} from './map-monitor.mjs';
import {transition} from './monitor-policy.mjs';

const LEASE_MS = 120000;
export class MonitorStore {
  constructor(database, clock = () => Date.now()) {this.database = database; this.clock = clock; this.owner = randomUUID();}
  acquire() {
    return this.database.withSynchronousWrite(w => w.run('UPDATE vcom_monitor_control SET owner=?,lease_until=? WHERE id=1 AND (owner IS NULL OR lease_until<=?)', this.owner, this.clock() + LEASE_MS, this.clock()).changes === 1);
  }
  renew() {
    return this.database.withSynchronousWrite(w => w.run('UPDATE vcom_monitor_control SET lease_until=? WHERE id=1 AND owner=? AND lease_until>?', this.clock() + LEASE_MS, this.owner, this.clock()).changes === 1);
  }
  release() {this.database.withSynchronousWrite(w => w.run('UPDATE vcom_monitor_control SET owner=NULL,lease_until=0 WHERE id=1 AND owner=?', this.owner));}
  write(operation) {
    return this.database.withSynchronousWrite(w => {
      const lease = w.first('SELECT owner,lease_until FROM vcom_monitor_control WHERE id=1');
      if (lease?.owner !== this.owner || lease.lease_until <= this.clock()) throw Error('monitor-fence');
      return operation(w);
    });
  }
  configuration() {
    return this.database.withSynchronousRead(r => ({sites: r.all('SELECT id,name,country,latitude,longitude FROM site_settings ORDER BY id'),
      saved: r.all('SELECT site_id,system_key,generation,credentials IS NOT NULL AS has_credentials FROM vcom_site_settings ORDER BY site_id'),
      inventories: r.all('SELECT source_site_id,generation,next_refresh,available,metadata FROM vcom_monitor_inventory'),
      knownKeys: r.all('SELECT system_key FROM vcom_monitor_state').map(row => row.system_key)}));
  }
  inventory(source, metadata, available, nextRefresh) {
    this.write(w => w.run(`INSERT INTO vcom_monitor_inventory(source_site_id,generation,next_refresh,available,metadata) VALUES(?,?,?,?,?)
      ON CONFLICT(source_site_id) DO UPDATE SET generation=excluded.generation,next_refresh=excluded.next_refresh,available=excluded.available,metadata=excluded.metadata`, source.site_id, source.generation, nextRefresh, available ? 1 : 0, JSON.stringify(metadata)));
  }
  health(available, error) {
    this.write(w => w.run('UPDATE vcom_monitor_control SET available=?,error=?,updated_at=? WHERE id=1', available ? 1 : 0, error, new Date(this.clock()).toISOString()));
  }
  claim(key, slot) {
    return this.write(w => {
      // A claim is consumed BEFORE I/O, even if interrupted. No restart replay.
      w.run('DELETE FROM vcom_monitor_slots WHERE claimed_at<?', this.clock() - 7 * 86400000);
      return w.run('INSERT OR IGNORE INTO vcom_monitor_slots(system_key,slot,claimed_at) VALUES(?,?,?)', key, slot, this.clock()).changes === 1;
    });
  }
  outcome(key, attempt, asOf) {
    this.write(w => {
      const row = w.first('SELECT state FROM vcom_monitor_state WHERE system_key=?', key);
      const state = transition(row ? JSON.parse(row.state) : null, attempt, asOf);
      w.run('INSERT INTO vcom_monitor_state(system_key,state) VALUES(?,?) ON CONFLICT(system_key) DO UPDATE SET state=excluded.state', key, JSON.stringify(state));
    });
  }
  /** Discovery joins are exact and unique on both sides. No name-only, fuzzy,
   * proximity, blank-coordinate or rounding matches. Saved identities win.
   */
  discoverLinks(sites, saved, metadata) {
    const {identities} = resolveIdentities(sites, saved, null);
    const reserved = new Set(saved.map(s => s.system_key));
    const candidates = new Map(), counts = new Map();
    for (const site of sites) {
      if (saved.some(s => s.site_id === site.id)) continue;
      const lat = coordinate(site.latitude, 90), lon = coordinate(site.longitude, 180);
      if (lat === null || lon === null) continue;
      const matches = metadata.filter(m => !reserved.has(m.key) && m.name === site.name && coordinate(m.latitude, 90) === lat && coordinate(m.longitude, 180) === lon && typeof site.country === 'string' && site.country.trim().toUpperCase() === m.country);
      if (matches.length !== 1) continue;
      const key = matches[0].key;
      candidates.set(site.id, {siteId: site.id, siteName: site.name, latitude: site.latitude, longitude: site.longitude, country: site.country.trim().toUpperCase(), systemKey: key});
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    this.write(w => {
      // Successful complete rediscovery invalidates stale automatic links.
      w.run('DELETE FROM vcom_monitor_links');
      for (const [id, link] of candidates) if (counts.get(link.systemKey) === 1 && !identities.has(id)) w.run('INSERT INTO vcom_monitor_links(site_id,link) VALUES(?,?) ON CONFLICT(site_id) DO UPDATE SET link=excluded.link', id, JSON.stringify(link));
    });
  }
  async read() {
    return this.database.withSynchronousRead(r => {
      const sites = r.all('SELECT id,name,country,latitude,longitude FROM site_settings ORDER BY id');
      const saved = r.all('SELECT site_id,system_key FROM vcom_site_settings');
      const links = r.all('SELECT link FROM vcom_monitor_links').map(r => JSON.parse(r.link));
      // Validate each persisted fingerprint separately so an edited site doesn't
      // invalidate unrelated identities. Duplicate keys still block both links.
      const good = links.filter(link => {
        const s = sites.find(s => s.id === link.siteId);
        return s && s.name === link.siteName && s.country?.trim().toUpperCase() === link.country && coordinate(s.latitude, 90) === coordinate(link.latitude, 90) && coordinate(s.longitude, 180) === coordinate(link.longitude, 180)
          && !saved.some(row => row.site_id === link.siteId || row.system_key === link.systemKey);
      });
      const {identities, error} = resolveIdentities(sites, saved, {schemaVersion: 1, links: good});
      const states = new Map(r.all('SELECT system_key,state FROM vcom_monitor_state').map(row => [row.system_key, JSON.parse(row.state)]));
      const health = r.first('SELECT available,error,updated_at FROM vcom_monitor_control WHERE id=1');
      return {available: Boolean(health.available), sourceUpdatedAt: health.updated_at, error: [health.error, error].filter(Boolean).join(' ') || null,
        sites: sites.map(site => {
          const identity = identities.get(site.id) ?? {systemKey: null, identity: 'unresolved'};
          const base = {siteId: site.id, ...identity, status: 'unknown', coverage: null, lastCheckAt: null, evidenceAt: null, lastAttemptAt: null, lastAttemptStatus: null, reason: 'No verified monitor identity is configured.'};
          const country = site.country?.trim().toUpperCase();
          if (/newark|mcdowell/i.test(site.name) || country && !['US', 'USA', 'UNITED STATES', 'UNITED STATES OF AMERICA'].includes(country)) return {...base, coverage: false, status: 'not_monitored', reason: 'Outside current monitoring coverage.'};
          if (!identity.systemKey) return base;
          const state = states.get(identity.systemKey);
          if (!state) return {...base, reason: 'No native power check exists for this identity.'};
          const status = state.coverage === false ? 'not_monitored' : state.status;
          const reasons = {online: 'Generation observed in native monitor evidence.', offline: 'Confirmed no generation; retained until valid positive evidence.', unknown: 'No conclusive native generation evidence.', not_monitored: 'Outside current monitoring coverage.'};
          return {...base, ...state, status, reason: reasons[status]};
        })};
    });
  }
}
