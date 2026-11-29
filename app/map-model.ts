import type { EquipmentAsset, EquipmentType } from './equipment';
import type { MapMonitorResponse, MapMonitorSite, MapStatus } from './map-contract';
import { countryCode, countryName, siteRegion } from './map-regions';
export type MappableSite = { id: string; name: string; city?: string; state?: string; country?: string; latitude?: string | null; longitude?: string | null };
export type MonitorIndex = Record<string, MapMonitorSite>;
export const statusLabels: Record<MapStatus, string> = { online: 'Online', offline: 'Offline', unknown: 'Unknown', not_monitored: 'Not monitored' };
export const statusColors: Record<MapStatus, string> = { online: '#65d99a', offline: '#f08383', unknown: '#e9bb64', not_monitored: '#a5afb8' };
export function finiteNumber(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value); return Number.isFinite(n) ? n : null;
}
export function coordinates(site: MappableSite): [number, number] | null {
  const lat = finiteNumber(site.latitude), lng = finiteNumber(site.longitude);
  return lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lng, lat] : null;
}
export function statusFor(site: MappableSite, records: MonitorIndex): MapStatus {
  if (records[site.id]) return records[site.id].status;
  // Coverage exclusions remain known even before the first successful status read.
  if (/newark|mcdowell/i.test(site.name)) return 'not_monitored';
  const country = countryCode(site.country);
  return country !== 'US' && country !== 'ZZ' && country !== 'unspecified' && /^[A-Z]{2}$/.test(country) && countryName(country) !== country ? 'not_monitored' : 'unknown';
}
export function statusCounts(sites: MappableSite[], records: MonitorIndex) {
  const counts = { online: 0, offline: 0, unknown: 0, not_monitored: 0 };
  for (const site of sites) counts[statusFor(site, records)]++;
  return counts;
}
export function filterSites(sites: MappableSite[], records: MonitorIndex, query: string, region: string, status: MapStatus | 'all') {
  const q = query.trim().toLocaleLowerCase();
  return sites.filter(site => {
    const r = siteRegion(site);
    return (region === 'all' || region === r.country || region === r.key) && (status === 'all' || statusFor(site, records) === status) &&
      (!q || [site.name, site.city, site.state, r.label, r.countryLabel].join(' ').toLocaleLowerCase().includes(q));
  });
}
export function mergeMonitor(previous: MonitorIndex, response: MapMonitorResponse): MonitorIndex {
  const next = { ...previous };
  for (const record of response.sites) {
    if (!record || typeof record.siteId !== 'string' || !Object.hasOwn(statusLabels, record.status)) continue;
    // An unavailable source is not evidence that generation stopped or that a check happened.
    if (!response.available && previous[record.siteId]?.lastCheckAt && record.status === 'unknown' && !record.lastCheckAt) continue;
    next[record.siteId] = record;
  }
  return next;
}
export function checkTime(value: string | null | undefined): string {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not checked';
  return new Date(value).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
}
export type EquipmentModel = ReturnType<typeof equipmentModel>;
export function equipmentModel(equipment: EquipmentAsset[], siteId: string) {
  const types: EquipmentType[] = ['revenue_meter','transformer','inverter','module_group','weather_sensor'];
  const counts = { revenue_meter: 0, transformer: 0, inverter: 0, module_group: 0, weather_sensor: 0, modules: 0 };
  const errors: string[] = [], byId = new Map<string, EquipmentAsset>(), children = new Map<string, EquipmentAsset[]>();
  const assets = equipment.filter(item => {
    if (!item || !types.includes(item.type) || typeof item.id !== 'string' || !item.id) { errors.push('Unrecognized equipment record.'); return false; }
    if (item.siteId !== siteId) { errors.push('Equipment belongs to a different site.'); return false; }
    if (byId.has(item.id)) { errors.push(`Duplicate equipment ID: ${item.id}.`); return false; }
    byId.set(item.id, item); counts[item.type]++; return true;
  });
  for (const item of assets) {
    const parent = item.parentId ? byId.get(item.parentId) : undefined;
    const valid = item.type === 'revenue_meter' ? !item.parentId : item.type === 'weather_sensor' ? (!item.parentId || !!parent) :
      item.type === 'transformer' ? parent?.type === 'revenue_meter' : item.type === 'inverter' ? parent?.type === 'revenue_meter' || parent?.type === 'transformer' : parent?.type === 'inverter';
    if (!valid) errors.push(`${item.name || item.id}: missing or invalid saved parent.`);
    if (item.parentId) children.set(item.parentId, [...children.get(item.parentId) ?? [], item]);
    if (item.type === 'module_group') {
      if (Number.isInteger(item.quantity) && item.quantity > 0) counts.modules += item.quantity;
      else errors.push(`${item.name || item.id}: invalid module quantity.`);
    }
  }
  // Never repair or silently invent a hierarchy. Reject cycles even for sensor records.
  for (const item of assets) {
    const seen = new Set<string>(); let current: EquipmentAsset | undefined = item;
    while (current) { if (seen.has(current.id)) { errors.push('Saved equipment contains a parent cycle.'); break; } seen.add(current.id); current = current.parentId ? byId.get(current.parentId) : undefined; }
  }
  const inverters = assets.filter(item => item.type === 'inverter'), modules = assets.filter(item => item.type === 'module_group');
  const positive = (v: unknown) => { const n = finiteNumber(v); return n !== null && n > 0 ? n : null; };
  const acValues = inverters.map(item => positive(item.acRatedCapacityKw));
  const dcValues = modules.map(item => { const watts = positive(item.moduleRatedCapacityW); return watts !== null && Number.isInteger(item.quantity) && item.quantity > 0 ? watts * item.quantity / 1000 : null; });
  const completeTopology = !errors.length && counts.revenue_meter > 0;
  const acTotal = acValues.reduce<number>((sum,n) => sum + (n ?? 0), 0), dcTotal = dcValues.reduce<number>((sum,n) => sum + (n ?? 0), 0);
  const acKw = completeTopology && inverters.length > 0 && acValues.every(n => n !== null) && Number.isFinite(acTotal) ? acTotal : null;
  const dcKw = completeTopology && inverters.length > 0 && modules.length > 0 && dcValues.every(n => n !== null) && Number.isFinite(dcTotal) && inverters.every(inv => children.get(inv.id)?.some(n => n.type === 'module_group')) ? dcTotal : null;
  return { assets, byId, children, counts, errors: [...new Set(errors)], roots: assets.filter(item => item.type === 'revenue_meter' && !item.parentId), acKw, dcKw, ratio: acKw !== null && acKw > 0 && dcKw !== null ? dcKw / acKw : null };
}
export function capacityText(value: number | null | undefined, unit: string): string {
  return value == null ? 'Unavailable' : `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`;
}
