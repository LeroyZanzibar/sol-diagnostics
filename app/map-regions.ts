import { subdivisions } from './map-subdivisions';

const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/[_.\s-]+/g, ' ');
const aliases: Record<string, string> = { usa: 'US', 'united states': 'US', 'united states of america': 'US', canada: 'CA', japan: 'JP', uk: 'GB', 'united kingdom': 'GB' };
const subdivisionIndex = new Map<string, { key: string; label: string }>();
for (const [code, name] of subdivisions) {
  const country = code.split('-')[0];
  const entry = { key: code, label: name };
  for (const alias of [code, code.slice(country.length + 1), name, name.replace(/ (ken|to|fu|do)$/i, '')]) subdivisionIndex.set(`${country}:${normalized(alias)}`, entry);
}
// Common English names differ from the ISO romanisation.
for (const [alias, code] of [['Tokyo','JP-13'],['Kyoto','JP-26'],['Osaka','JP-27'],['Hyogo','JP-28'],['Hokkaido','JP-01']]) {
  const label = subdivisions.find(row => row[0] === code)?.[1] ?? alias;
  subdivisionIndex.set(`JP:${normalized(alias)}`, { key: code, label });
}
export function countryCode(value?: string | null): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? aliases[normalized(text)] ?? text.toUpperCase() : 'unspecified';
}
export function countryName(code: string): string {
  if (code === 'unspecified') return 'Unspecified country';
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code; } catch { return code; }
}
export function siteRegion(site: { country?: string | null; state?: string | null }) {
  const country = countryCode(site.country);
  const state = typeof site.state === 'string' ? site.state.trim() : '';
  const subdivision = subdivisionIndex.get(`${country}:${normalized(state)}`);
  return { country, countryLabel: countryName(country), key: subdivision?.key ?? `${country}:${state ? normalized(state) : 'unspecified'}`, label: subdivision?.label ?? (state || 'Unspecified subdivision') };
}
export type RegionChoice = { key: string; label: string; country: string | null; count: number };
export function regionChoices(sites: { country?: string | null; state?: string | null }[]): RegionChoice[] {
  const countries = new Map<string, { label: string; count: number; children: Map<string, RegionChoice> }>();
  for (const site of sites) {
    const r = siteRegion(site);
    const c = countries.get(r.country) ?? { label: r.countryLabel, count: 0, children: new Map() };
    c.count++;
    const child = c.children.get(r.key) ?? { key: r.key, label: r.label, country: r.country, count: 0 };
    child.count++; c.children.set(r.key, child); countries.set(r.country, c);
  }
  return [{ key: 'all', label: 'All sites', country: null, count: sites.length }, ...[...countries].sort((a,b) => a[1].label.localeCompare(b[1].label)).flatMap(([key,c]) => [
    { key, label: c.label, country: null, count: c.count },
    ...[...c.children.values()].sort((a,b) => a.label.localeCompare(b.label)),
  ])];
}
