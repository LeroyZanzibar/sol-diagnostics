import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {dirname, resolve} from 'node:path';

export const MAX_MONITOR_BYTES = 2 * 1024 * 1024;
const MAX_LINK_BYTES = 1024 * 1024;
const MAX_SITES = 10000;
const statuses = new Set(['online', 'offline', 'unknown', 'not_monitored']);
const attempts = new Set(['online', 'offline', 'unknown', 'not_monitored', 'skipped_night', 'skipped_unknown_daylight_metadata', 'skipped', 'error']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isKey = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const isId = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
const invalid = () => {throw Error('Invalid monitor data.');};

// Require a real, timezone-qualified calendar instant, not Date.parse's normalized
// February 30 or a locale-dependent date. Return original strings without rounding.
function isTime(value) {
  if (typeof value !== 'string') return false;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!parts) return false;
  const [, year, month, day, hour, minute, second, , offsetHour, offsetMinute] = parts;
  const date = new Date(0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  return date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day)
    && Number(hour) <= 23 && Number(minute) <= 59 && Number(second) <= 59
    && (offsetHour === undefined || (Number(offsetHour) <= 23 && Number(offsetMinute) <= 59))
    && Number.isFinite(Date.parse(value));
}
const nullableTime = value => value === null || isTime(value);

// Open once: an atomic rename cannot combine bytes from two publications. Never
// write/create the source. NONBLOCK plus the regular-file check also rejects FIFOs.
async function readJson(file, limit) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({bigint: true});
    if (!before.isFile() || before.size > BigInt(limit)) invalid();
    const bytes = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < bytes.length) {
      const {bytesRead} = await handle.read(bytes, length, bytes.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    const after = await handle.stat({bigint: true});
    if (length > limit || BigInt(length) !== before.size || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) invalid();
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(0, length)));
  } finally {
    await handle.close();
  }
}

function validateSource(value) {
  if (!isObject(value) || value.schema_version !== 3 || !nullableTime(value.as_of) || !nullableTime(value.last_attempt_at) || !isObject(value.sites)) invalid();
  const entries = Object.entries(value.sites);
  if (entries.length > MAX_SITES) invalid();
  const sites = new Map();
  for (const [key, site] of entries) {
    if (!isKey(key) || !isObject(site) || (site.key !== undefined && site.key !== key)
      || typeof site.coverage !== 'boolean' || !statuses.has(site.effective_status)
      || (site.coverage ? site.effective_status === 'not_monitored' : site.effective_status !== 'not_monitored')
      || !nullableTime(site.last_check_at) || !nullableTime(site.status_evidence_at) || !nullableTime(site.latest_attempt_at)
      || !(site.latest_attempt_status === null || attempts.has(site.latest_attempt_status))) invalid();
    // Discard raw fields immediately. Reasons and colors are derived locally;
    // upstream run paths, credentials and arbitrary diagnostic strings never flow.
    sites.set(key, {
      coverage: site.coverage, status: site.effective_status,
      lastCheckAt: site.last_check_at, evidenceAt: site.status_evidence_at,
      lastAttemptAt: site.latest_attempt_at, lastAttemptStatus: site.latest_attempt_status,
    });
  }
  return {sites, sourceUpdatedAt: value.last_attempt_at ?? value.as_of};
}

export function coordinate(value, limit) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value);
  if (text.length > 128) return null;
  const match = /^(-?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  let digits = (match[2] + (match[3] ?? '')).replace(/^0+/, '');
  let exponent = Number(match[4] ?? 0) - (match[3]?.length ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 400) return null;
  if (!digits) return '0';
  while (digits.endsWith('0')) {digits = digits.slice(0, -1); exponent++;}
  const numerator = BigInt(digits) * (exponent > 0 ? 10n ** BigInt(exponent) : 1n);
  const denominator = exponent < 0 ? 10n ** BigInt(-exponent) : 1n;
  if (numerator > BigInt(limit) * denominator) return null;
  // Decimal equality, not floating point proximity: a changed coordinate must
  // invalidate a sidecar even when Number() would round both values identically.
  return `${match[1]}${digits}e${exponent}`;
}

export function resolveIdentities(sites, saved, sidecar) {
  const configured = new Map(sites.map(site => [site.id, site]));
  const explicit = new Map(), owners = new Map(), blocked = new Set();
  let error = null;
  for (const row of saved) {
    if (!isId(row.site_id)) invalid();
    if (!isKey(row.system_key) || explicit.has(row.site_id)) {
      blocked.add(row.site_id);
      error = 'Some saved monitor identities are invalid or ambiguous.';
    }
    explicit.set(row.site_id, row.system_key);
    const ids = owners.get(row.system_key) ?? new Set();
    ids.add(row.site_id);
    owners.set(row.system_key, ids);
  }
  for (const ids of owners.values()) if (ids.size > 1) {
    for (const id of ids) blocked.add(id);
    error = 'Some saved monitor identities are invalid or ambiguous.';
  }
  const identities = new Map();
  for (const [id, key] of explicit) if (!blocked.has(id)) identities.set(id, {systemKey: key, identity: 'saved'});
  if (sidecar === null) return {identities, error};
  // Reject the whole sidecar on any stale/malformed/ambiguous link. Saved keys
  // remain authoritative; no partial application, name joining or guessed keys.
  try {
    if (!isObject(sidecar) || sidecar.schemaVersion !== 1 || !Array.isArray(sidecar.links) || sidecar.links.length > MAX_SITES) invalid();
    const ids = new Set(), keys = new Set(), verified = [];
    for (const link of sidecar.links) {
      if (!isObject(link) || !isId(link.siteId) || !isKey(link.systemKey) || ids.has(link.siteId) || keys.has(link.systemKey)) invalid();
      const site = configured.get(link.siteId);
      const latitude = coordinate(link.latitude, 90), longitude = coordinate(link.longitude, 180);
      if (!site || typeof link.siteName !== 'string' || link.siteName !== site.name || latitude === null || longitude === null
        || latitude !== coordinate(site.latitude, 90) || longitude !== coordinate(site.longitude, 180)
        || blocked.has(link.siteId) || (explicit.has(link.siteId) && explicit.get(link.siteId) !== link.systemKey)
        || (owners.has(link.systemKey) && !owners.get(link.systemKey).has(link.siteId))) invalid();
      ids.add(link.siteId);
      keys.add(link.systemKey);
      verified.push(link);
    }
    for (const link of verified) if (!explicit.has(link.siteId)) identities.set(link.siteId, {systemKey: link.systemKey, identity: 'verified_link'});
  } catch {
    error = 'Monitor identity links are unavailable or invalid; saved identities still apply.';
  }
  return {identities, error};
}

function excluded(site) {
  const country = typeof site.country === 'string' ? site.country.trim().toUpperCase() : '';
  return (country !== '' && !['US', 'USA', 'UNITED STATES', 'UNITED STATES OF AMERICA'].includes(country)) || /newark|mcdowell/i.test(site.name);
}

/** Read-only adapter. No acquisition, timers, source mutation or last-good cache. */
export class MapMonitorService {
  constructor({database, dataDirectory = resolve(process.env.SOL_DATA_DIR || './data'), monitorFile, linksFile} = {}) {
    this.database = database;
    this.monitorFile = resolve(monitorFile ?? process.env.SOL_MAP_MONITOR_FILE ?? resolve(dataDirectory, 'map-monitor/latest.json'));
    this.linksFile = resolve(linksFile ?? process.env.SOL_MAP_SITE_LINKS_FILE ?? resolve(dirname(this.monitorFile), 'site-links.json'));
  }

  async read() {
    let sites, saved;
    try {
      ({sites, saved} = this.database.withSynchronousRead(read => ({
        sites: read.all('SELECT id, name, country, latitude, longitude FROM site_settings ORDER BY id'),
        saved: read.all('SELECT site_id, system_key FROM vcom_site_settings'),
      })));
      if (!Array.isArray(sites) || !Array.isArray(saved) || sites.length > MAX_SITES || saved.length > MAX_SITES
        || sites.some(site => !isId(site.id) || typeof site.name !== 'string') || new Set(sites.map(site => site.id)).size !== sites.length) invalid();
    } catch {
      return {available: false, sourceUpdatedAt: null, error: 'Site configuration is unavailable.', sites: []};
    }
    let source = null, sourceError = null, sidecar = null, linksError = null;
    await Promise.all([
      (async () => {
        try {source = validateSource(await readJson(this.monitorFile, MAX_MONITOR_BYTES));}
        catch {sourceError = 'Monitor export is unavailable or invalid.';}
      })(),
      (async () => {
        try {sidecar = await readJson(this.linksFile, MAX_LINK_BYTES); if (sidecar === null) invalid();}
        catch (error) {if (error?.code !== 'ENOENT') linksError = 'Monitor identity links are unavailable or invalid; saved identities still apply.';}
      })(),
    ]);
    let identities, identityError;
    try {({identities, error: identityError} = resolveIdentities(sites, saved, linksError ? null : sidecar));}
    catch {return {available: false, sourceUpdatedAt: null, error: 'Site configuration is unavailable.', sites: []};}
    return {
      available: source !== null,
      sourceUpdatedAt: source?.sourceUpdatedAt ?? null,
      error: [sourceError, linksError, identityError].filter(Boolean).join(' ') || null,
      sites: sites.map(site => {
        const identity = identities.get(site.id) ?? {systemKey: null, identity: 'unresolved'};
        const base = {siteId: site.id, ...identity, status: 'unknown', coverage: null, lastCheckAt: null, evidenceAt: null, lastAttemptAt: null, lastAttemptStatus: null, reason: ''};
        if (excluded(site)) return {...base, status: 'not_monitored', coverage: false, reason: 'Outside current monitoring coverage.'};
        if (identity.identity === 'unresolved') return {...base, reason: 'No verified monitor identity is configured.'};
        if (!source) return {...base, reason: 'Monitor export is unavailable or invalid.'};
        const status = source.sites.get(identity.systemKey);
        if (!status) return {...base, reason: 'No monitor record exists for the configured identity.'};
        const reasons = {online: 'Generation observed in the monitor’s effective evidence.', offline: 'No generation in the monitor’s effective evidence.', unknown: 'The monitor has no conclusive generation evidence.', not_monitored: 'Outside current monitoring coverage.'};
        return {...base, ...status, reason: reasons[status.status]};
      }),
    };
  }
}
