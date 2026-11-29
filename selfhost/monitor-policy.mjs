/** Pure conservative power policy. No network, credentials or implicit clock. */
export const validKey = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function instant(value) {
  if (typeof value !== 'string') return NaN;
  const p = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):?(\d{2}))$/.exec(value);
  if (!p) return NaN;
  const [, y, m, d, h, min, s, oh = 0, om = 0] = p, date = new Date(0);
  date.setUTCFullYear(Number(y), Number(m) - 1, Number(d));
  if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(m) - 1 || date.getUTCDate() !== Number(d) || h > 23 || min > 59 || s > 59 || oh > 23 || om > 59) return NaN;
  return Date.parse(value);
}
export function assessReadings(rows, asOf) {
  const result = {positive: false, freshCount: 0, latest: null, positiveAt: null, reason: 'missing', complete: false};
  if (rows === null || rows === undefined) return result;
  if (!Array.isArray(rows)) return {...result, reason: 'error'};
  let future = false, invalid = false;
  const fresh = [], past = [], positive = [];
  for (const row of rows) {
    const stamp = instant(row?.timestamp);
    if (!object(row) || !Number.isFinite(row.value) || !Number.isFinite(stamp)) {invalid = true; continue;}
    // Date truncates sub-millisecond fractions. Compare the complete fractional
    // instant so a just-future observation cannot be rounded into this window.
    const fraction = row.timestamp.match(/\.(\d+)/)?.[1] ?? '';
    const nanos = BigInt(stamp) * 1000000n + BigInt(fraction.padEnd(9, '0').slice(3));
    const end = BigInt(Math.trunc(asOf)) * 1000000n;
    if (nanos > end) {future = true; continue;}
    past.push(stamp);
    if (nanos >= end - 1800000000000n) {fresh.push(row.value); if (row.value > 0) positive.push(stamp);}
  }
  result.freshCount = fresh.length;
  result.positive = positive.length > 0;
  result.latest = past.length ? new Date(past.reduce((a, b) => Math.max(a, b), -Infinity)).toISOString() : null;
  result.positiveAt = positive.length ? new Date(positive.reduce((a, b) => Math.max(a, b), -Infinity)).toISOString() : null;
  result.complete = rows.length > 0 && !invalid && !future && fresh.length > 0;
  result.reason = positive.length ? 'positive' : fresh.length ? fresh.every(x => x === 0) ? 'zero' : 'nonpositive' : past.length ? 'stale' : future ? 'future' : rows.length ? 'invalid' : 'missing';
  return result;
}
export function classifySite(meters, inverters, asOf, inventorySize = inverters.length, errors = false) {
  const eligible = meters.filter(d => typeof d?.name === 'string' && !d.name.includes('651'));
  const selected = inverters.slice(0, 5);
  const mr = eligible.map(d => assessReadings(d.readings, asOf)), ir = selected.map(d => assessReadings(d?.readings, asOf));
  const positives = (mr.some(a => a.positive) ? mr : [...mr, ...ir]).filter(a => a.positive);
  if (positives.length) return {status: 'online', evidenceAt: positives.map(a => a.positiveAt).sort().at(-1)};
  const complete = !errors && !meters.some(d => typeof d?.name !== 'string') && Number.isInteger(inventorySize) && inventorySize > 0 && inventorySize <= 5 && inventorySize === selected.length
    && [...mr, ...ir].every(a => a.complete) && [...eligible, ...selected].every(d => !d?.error);
  return complete ? {status: 'offline', evidenceAt: [...mr, ...ir].map(a => a.latest).sort()[0]} : {status: 'unknown', evidenceAt: null};
}
export const covered = site => site.country === 'US' && typeof site.name === 'string' && !/newark|mcdowell/i.test(site.name);
export function metadata(key, data) {
  if (!validKey(key) || !object(data) || (data.key !== undefined && data.key !== key) || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 1024) throw Error('metadata');
  const country = data.address?.country;
  if (typeof country !== 'string' || !country.trim() || country.length > 128) throw Error('country');
  // Keep only bounded policy fields, never arbitrary provider diagnostics.
  return {key, name: data.name.slice(0, 1024), country: country.trim().toUpperCase(), timezone: typeof data.timezone?.name === 'string' && data.timezone.name.length <= 128 ? data.timezone.name : null,
    latitude: Number.isFinite(data.coordinates?.latitude) ? data.coordinates.latitude : null,
    longitude: Number.isFinite(data.coordinates?.longitude) ? data.coordinates.longitude : null};
}
export function inventory(data) {
  if (!Array.isArray(data) || data.length > 10000) throw Error('inventory');
  const seen = new Set();
  for (const device of data) {
    if (!object(device) || !(typeof device.id === 'string' || Number.isSafeInteger(device.id)) || !String(device.id) || typeof device.name !== 'string' || seen.has(String(device.id))) throw Error('inventory');
    seen.add(String(device.id));
  }
  return data;
}
export function measurementRows(data, id, abbreviation) {
  if (object(data) && Object.keys(data).length === 0) return [];
  if (!object(data) || !object(data[String(id)]) || !Array.isArray(data[String(id)][abbreviation])) throw Error('measurements');
  return data[String(id)][abbreviation];
}
export async function acquireSite(site, api, asOf, signal) {
  const base = '/systems/' + site.key, query = {from: new Date(asOf - 1800000).toISOString(), to: new Date(asOf).toISOString(), resolution: 'interval'};
  const meters = [], inverters = [];
  let errors = false, size = null;
  async function sample(family, device, abbreviation) {
    try {
      const data = await api.get(`${base}/${family}/${encodeURIComponent(String(device.id))}/abbreviations/${abbreviation}/measurements`, query, signal);
      return {name: device.name, readings: measurementRows(data, device.id, abbreviation)};
    } catch {if (signal?.aborted) throw Error('canceled'); return {name: device.name, readings: [], error: true};}
  }
  try {
    for (const device of inventory(await api.get(base + '/meters', {}, signal))) if (!device.name.includes('651')) meters.push(await sample('meters', device, 'M_AC_P'));
  } catch {if (signal?.aborted) throw Error('canceled'); errors = true;}
  if (!meters.some(d => assessReadings(d.readings, asOf).positive)) {
    try {
      const devices = inventory(await api.get(base + '/inverters', {}, signal)); size = devices.length;
      for (const device of devices.slice(0, 5)) inverters.push(await sample('inverters', device, 'P_AC'));
    } catch {if (signal?.aborted) throw Error('canceled'); errors = true;}
  }
  return classifySite(meters, inverters, asOf, size, errors);
}
/** The offline latch is changed only by conclusive power evidence. */
export function transition(previous, attempt, time) {
  const state = previous ?? {status: 'unknown', coverage: null, lastCheckAt: null, evidenceAt: null, lastAttemptAt: null, lastAttemptStatus: null};
  const next = {...state, lastAttemptAt: new Date(time).toISOString(), lastAttemptStatus: attempt.status};
  if (attempt.coverage !== undefined) next.coverage = attempt.coverage;
  if (['online', 'offline', 'unknown'].includes(attempt.status)) {
    next.lastCheckAt = next.lastAttemptAt;
    if (attempt.status !== 'unknown' || state.status !== 'offline') {next.status = attempt.status; next.evidenceAt = attempt.evidenceAt;}
  }
  // error/skips are not power checks, do not fabricate lastCheckAt/evidence.
  return next;
}
