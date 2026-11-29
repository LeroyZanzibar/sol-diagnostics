/** Read-only map response. Acquisition remains owned by the external daylight monitor. */
export type MapStatus = 'online' | 'offline' | 'unknown' | 'not_monitored';
export type MapMonitorSite = {
  siteId: string;
  systemKey: string | null;
  status: MapStatus;
  coverage: boolean | null;
  lastCheckAt: string | null;
  evidenceAt: string | null;
  lastAttemptAt: string | null;
  lastAttemptStatus: string | null;
  reason: string;
  identity: 'saved' | 'verified_link' | 'unresolved';
};
export type MapMonitorResponse = {
  available: boolean;
  sourceUpdatedAt: string | null;
  error: string | null;
  sites: MapMonitorSite[];
};
