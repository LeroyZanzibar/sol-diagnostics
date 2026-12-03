export type SiteTimezoneResolution = {
  version: string; binding: string; source: string; timezone: string | null;
  status: string; reason: string; latitude?: number; longitude?: number; candidates?: string[];
};
export function siteTimezoneFromReader(read: any,siteId:string): SiteTimezoneResolution;
export function saveSiteTimezone(database: unknown,siteId:string): Promise<SiteTimezoneResolution>;
export function resolvePostalTimezone(site:Record<string,unknown>,fetcher?:typeof fetch):Promise<SiteTimezoneResolution>;
export const SITE_TIMEZONE_VERSION: string;
export function locationBinding(site: Record<string, unknown>): string;
export function resolveSiteTimezone(site: Record<string, unknown>): SiteTimezoneResolution;
export function requireResolvedTimezone(resolution: SiteTimezoneResolution): string;
export function readSiteTimezone(database: unknown, siteId: string): SiteTimezoneResolution;
