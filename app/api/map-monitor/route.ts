import type {MapMonitorResponse} from '../../map-contract';

export const dynamic = 'force-dynamic';

/** Protected by the existing selfhost Basic-auth wrapper, like all other APIs. */
export async function GET() {
  const runtime = (globalThis as typeof globalThis & {
    [key: symbol]: {mapMonitor?: {read(): Promise<MapMonitorResponse>}} | undefined;
  })[Symbol.for('sol-diagnostics.runtime')];
  let result: MapMonitorResponse;
  try {
    result = runtime?.mapMonitor
      ? await runtime.mapMonitor.read()
      : {available: false, sourceUpdatedAt: null, error: 'Map monitor runtime is unavailable.', sites: []};
  } catch {
    result = {available: false, sourceUpdatedAt: null, error: 'Map monitor is unavailable.', sites: []};
  }
  return Response.json(result, {
    headers: {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'},
  });
}
