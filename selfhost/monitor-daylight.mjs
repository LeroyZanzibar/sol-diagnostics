/** Native, sea-level subset of Astral 3.2's NOAA solar calculation.
 * Adapted from Astral (Simon Kennedy), Apache-2.0; see licenses/astral-LICENSE.
 * No observer altitude is inferred. Node ICU supplies the site's IANA civil date.
 * Transit instants are rounded UP to the next millisecond: the first representable
 * instant at/after the Astral boundary. Sunrise inclusive; sunset exclusive.
 */
const rad = x => x * Math.PI / 180, deg = x => x * 180 / Math.PI;
const sin = x => Math.sin(rad(x)), cos = x => Math.cos(rad(x)), tan = x => Math.tan(rad(x));
const DAY = 86400000;
export function localParts(time, zone) {
  if (typeof zone !== 'string' || !zone || /^[+-]/.test(zone) || zone.trim() !== zone || !Number.isFinite(time)) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {timeZone: zone, calendar: 'iso8601', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'}).formatToParts(time);
    return Object.fromEntries(parts.filter(x => x.type !== 'literal').map(x => [x.type, x.value]));
  } catch {return null;}
}
const civilDate = p => `${p.year}-${p.month}-${p.day}`;
function solar(t) {
  const l = ((280.46646 + t * (36000.76983 + 0.0003032 * t)) % 360 + 360) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t)) + sin(2 * m) * (0.019993 - 0.000101 * t) + sin(3 * m) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const apparent = l + c - 0.00569 - 0.00478 * sin(omega);
  const obliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * cos(omega);
  const declination = deg(Math.asin(sin(obliquity) * sin(apparent)));
  const y = tan(obliquity / 2) ** 2;
  const equation = 4 * deg(y * sin(2 * l) - 2 * e * sin(m) + 4 * e * y * sin(m) * cos(2 * l) - 0.5 * y * y * sin(4 * l) - 1.25 * e * e * sin(2 * m));
  return {declination, equation};
}
function refraction(zenith) {
  const e = 90 - zenith, te = tan(e);
  if (e >= 85) return 0;
  if (e > 5) return (58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5) / 3600;
  if (e > -0.575) return (1735 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * 0.711)))) / 3600;
  return -20.774 / te / 3600;
}
const century = time => (time / DAY + 2440587.5 - 2451545) / 36525;
const latitudeFor = latitude => Math.max(-89.8, Math.min(89.8, latitude));
function transit(midnight, latitude, longitude, direction) {
  const lat = latitudeFor(latitude), zenith = 90 + 32 / 120;
  let adjustment = 0, minutes = 0;
  for (let i = 0; i < 2; i++) {
    const {declination: d, equation} = solar(century(midnight + adjustment * DAY));
    const h = (cos(zenith + refraction(zenith)) - sin(lat) * sin(d)) / (cos(lat) * cos(d));
    if (h < -1 || h > 1) throw new RangeError('polar');
    const angle = direction * deg(Math.acos(h));
    let offset = (-longitude - angle) * 4 - equation;
    if (offset < -720) offset += 1440;
    minutes = 720 + offset;
    adjustment = minutes / 1440;
  }
  return Math.ceil(midnight + minutes * 60000);
}
function elevation(time, latitude, longitude) {
  const t = Math.floor(time / 1000) * 1000, d = new Date(t), lat = latitudeFor(latitude);
  const {declination, equation} = solar(century(t));
  let solarTime = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 + equation + 4 * longitude;
  while (solarTime > 1440) solarTime -= 1440;
  let angle = solarTime / 4 - 180;
  if (angle < -180) angle += 360;
  const z = deg(Math.acos(Math.max(-1, Math.min(1, cos(lat) * cos(declination) * cos(angle) + sin(lat) * sin(declination)))));
  return 90 - z + refraction(z);
}
export function daylight(time, zone, latitude, longitude) {
  const result = {phase: 'unknown', sunrise: null, sunset: null};
  const parts = localParts(time, zone);
  if (!parts || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return result;
  const date = civilDate(parts), midnight = Date.parse(date + 'T00:00:00Z');
  const boundary = direction => {
    let value = transit(midnight, latitude, longitude, direction);
    const actual = civilDate(localParts(value, zone));
    if (actual !== date) value = transit(midnight + (actual < date ? DAY : -DAY), latitude, longitude, direction);
    if (civilDate(localParts(value, zone)) !== date) throw Error('civil-date');
    return value;
  };
  try {
    const rise = boundary(1), set = boundary(-1);
    return {phase: rise <= time && time < set ? 'day' : 'night', sunrise: new Date(rise).toISOString(), sunset: new Date(set).toISOString()};
  } catch (error) {
    if (error instanceof RangeError && error.message === 'polar') result.phase = elevation(time, latitude, longitude) > 0 ? 'day' : 'night';
    return result;
  }
}
/** UTC-unique start of this local hour, including fractional offsets and DST folds. */
export function eligibleLocalSlot(time, zone) {
  const p = localParts(time, zone);
  if (!p || Number(p.minute) >= 10) return null;
  return new Date(time - Number(p.minute) * 60000 - Number(p.second) * 1000 - ((time % 1000) + 1000) % 1000).toISOString();
}
