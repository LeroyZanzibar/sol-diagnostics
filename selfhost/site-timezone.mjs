import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
// Keep the polygon package external: it opens its packaged data relative to
// its own CommonJS module, which must not be inlined into the ESM server bundle.
const {find} = createRequire(import.meta.url)('geo-tz/all');

/** Offline comprehensive timezone-boundary-builder polygons; never browser time or longitude offsets. */
export const SITE_TIMEZONE_VERSION = 'site-local-v1:geo-tz-8.1.11-all';
export function locationBinding(site) {
  return createHash('sha256').update(JSON.stringify([SITE_TIMEZONE_VERSION,
    site.latitude ?? '', site.longitude ?? '', site.country ?? '', site.zip ?? ''])).digest('hex');
}
export function resolveSiteTimezone(site) {
  const binding = locationBinding(site);
  const base = {version:SITE_TIMEZONE_VERSION,binding,source:'saved-coordinates',timezone:null,status:'unresolved',reason:''};
  if (String(site.latitude ?? '').trim() === '' || String(site.longitude ?? '').trim() === '')
    return {...base,reason:'Site timezone unresolved. Save exact site coordinates (postal lookup can help locate the site). No UTC default is assumed.'};
  const latitude=Number(site.latitude),longitude=Number(site.longitude);
  if (!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180)
    return {...base,reason:'Site timezone unresolved: invalid saved coordinates.'};
  const candidates=[...new Set(find(latitude,longitude))];
  if(candidates.length!==1||candidates[0].startsWith('Etc/'))
    return {...base,candidates,reason:'Site coordinates have ambiguous or uninhabited timezone coverage. Verify the exact site location; no timezone has been guessed.'};
  try { new Intl.DateTimeFormat('en',{timeZone:candidates[0]}).format(0); }
  catch { return {...base,reason:'The site timezone is not supported by this runtime.'}; }
  return {...base,status:'resolved',timezone:candidates[0],latitude,longitude,reason:''};
}
export function requireResolvedTimezone(resolution) {
  if(resolution?.status!=='resolved'||!resolution.timezone) {
    const error=new Error(resolution?.reason||'Site timezone unresolved. Save the site location before continuing.');
    error.status=422;error.code='site-timezone-unresolved';throw error;
  }
  return resolution.timezone;
}
/** The derived cache is bound to exact saved location and resolver version.
 * It never changes source timezone, canonical readings, analysis or review history. */
/** Resolve postal-only settings using every returned place, never a first-place guess.
 * This is performed only on an explicit location save, not by analysis or workers. */
export async function resolvePostalTimezone(site, fetcher=fetch) {
  const unresolved=resolveSiteTimezone(site);
  if(unresolved.status==='resolved'||String(site.latitude??'').trim()||String(site.longitude??'').trim())return unresolved;
  const country=String(site.country??'').toUpperCase(),zip=String(site.zip??'').trim();
  if(!/^[A-Z]{2}$/.test(country)||!zip)return unresolved;
  try {
    const response=await fetcher(`https://api.zippopotam.us/${encodeURIComponent(country.toLowerCase())}/${encodeURIComponent(zip)}`,{signal:AbortSignal.timeout(5000)});
    if(!response.ok)return unresolved;
    const data=await response.json();
    if(!Array.isArray(data.places)||!data.places.length||data.places.length>100)return unresolved;
    const places=data.places.map(p=>({latitude:p.latitude,longitude:p.longitude}));
    const resolved=places.map(p=>resolveSiteTimezone({...site,...p}));
    if(resolved.some(r=>r.status!=='resolved')||new Set(resolved.map(r=>r.timezone)).size!==1)
      return {...unresolved,reason:'Postal code spans unresolved or different timezones. Save exact site coordinates; no timezone was selected.'};
    return {...unresolved,status:'resolved',timezone:resolved[0].timezone,source:'postal-code',provider:'zippopotam.us',places,reason:''};
  } catch { return {...unresolved,reason:'Postal timezone lookup unavailable. Save exact site coordinates or retry saving the location.'}; }
}
export function siteTimezoneFromReader(read,siteId) {
  const site=read.first('SELECT latitude,longitude,country,zip FROM site_settings WHERE id=?',siteId);
  if(!site)throw new Error('This site is not available.');
  const binding=locationBinding(site),saved=read.first('SELECT location_binding,resolution_json FROM site_timezones WHERE site_id=?',siteId);
  if(saved?.location_binding===binding)return JSON.parse(saved.resolution_json);
  return resolveSiteTimezone(site);
}
export async function saveSiteTimezone(database,siteId) {
  const site=database.withSynchronousRead(read=>read.first('SELECT latitude,longitude,country,zip FROM site_settings WHERE id=?',siteId));
  if(!site)throw new Error('This site is not available.');
  const resolution=await resolvePostalTimezone(site);
  database.withSynchronousWrite(write=>{
    const current=write.first('SELECT latitude,longitude,country,zip FROM site_settings WHERE id=?',siteId);
    if(!current||locationBinding(current)!==resolution.binding)return;
    write.run('INSERT INTO site_timezones (site_id,location_binding,resolution_json) VALUES (?,?,?) ON CONFLICT(site_id) DO UPDATE SET location_binding=excluded.location_binding,resolution_json=excluded.resolution_json',siteId,resolution.binding,JSON.stringify(resolution));
  });
  return readSiteTimezone(database,siteId);
}
export function readSiteTimezone(database,siteId) {
  if(!database.withSynchronousWrite)throw new Error('A synchronous site timezone store is required.');
  return database.withSynchronousWrite(write=>{
    const site=write.first('SELECT latitude,longitude,country,zip FROM site_settings WHERE id=?',siteId);
    if(!site)throw new Error('This site is not available.');
    const binding=locationBinding(site),saved=write.first('SELECT location_binding,resolution_json FROM site_timezones WHERE site_id=?',siteId);
    if(saved?.location_binding===binding) return JSON.parse(saved.resolution_json);
    const resolution=resolveSiteTimezone(site);
    write.run('INSERT INTO site_timezones (site_id,location_binding,resolution_json) VALUES (?,?,?) ON CONFLICT(site_id) DO UPDATE SET location_binding=excluded.location_binding,resolution_json=excluded.resolution_json',siteId,binding,JSON.stringify(resolution));
    return resolution;
  });
}
