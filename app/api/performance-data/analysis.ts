import {readSiteTimezone} from "../../../selfhost/site-timezone.mjs";
import {getDatabaseBinding} from "../../../db/binding";
import { createHash } from "node:crypto";
import { getPerformanceStoreManager, optionalPerformanceStoreManager, type PerformanceAnalysisProvenance, type PerformanceInputScope, type PerformanceReading, type SitePerformanceStore } from "../../../db/performance-store";
import type { telemetryImports } from "../../../db/schema";
import { localDate } from "../../telemetry-time";
import { meterEnergyDirection, siteAggregateEnergyLabel } from "../../telemetry-csv";

type InputRecord = typeof telemetryImports.$inferSelect;
type Asset = { id: string; type: string; name: string; externalId?: string };
// Meter export keeps the legacy Energy identity. Imported energy is retained
// in the dataset and CSV export, never in analysis or its dependency hashes.
const measurements = ["Active power", "Energy", "Expected Production", "Irradiance", "POA irradiance", "GHI irradiance"];
const snowMeasurements = ["Other", "Snow code", "Status"];
const snowIds = (equipment: Asset[]) => equipment.filter(a => a.type === "weather_sensor" && a.name.trim().toLowerCase() === "snow sensor").map(a => a.id).sort();
// Storage may canonicalize object key order; compare contract values, not JSON
// property insertion order, when verifying a retained checkpoint.
const provenanceIdentity = (p: PerformanceAnalysisProvenance) => JSON.stringify([p.version,p.siteId,p.revision,p.revisionId,p.dependencyScope,
  p.scopes.map(scope=>[scope.start,scope.end,scope.equipmentIds,scope.measurements,scope.branchExport?.version,scope.branchExport?.meters]),p.hashes,p.siteTimezone?.version,p.siteTimezone?.binding,p.siteTimezone?.timezone]);

/** A revision ID, not an upload ID, is the cache/job identity after migration. */
export function performanceAnalysisInput(siteId: string, revision?: number): InputRecord | undefined {
  const store = optionalPerformanceStoreManager()?.site(siteId);
  if (!store) return undefined;
  const dataset = store.describe(revision);
  if (!dataset.revision) return undefined;
  return {
    id: dataset.revisionId, siteId, fileName: `Site performance data · revision ${dataset.revision}`,
    objectKey: "", fileSize: 0, rowCount: dataset.readingCount, validRows: dataset.readingCount,
    warningCount: 0, errorCount: 0, status: "imported", timezone: dataset.timezone,
    timestampStart: dataset.timestampStart, timestampEnd: dataset.timestampEnd, createdAt: dataset.updatedAt,
    mapping: JSON.stringify({ roles: { timestamp: "Timestamp", equipment: "Equipment", measurement: "Measurement", value: "Value", unit: "Unit", expectedProduction: "Expected Production" }, equipment: { signals: [] } }),
    detectedTypes: "{}", validation: JSON.stringify({ performanceStore: true, datasetRevision: dataset.revision, revisionId: dataset.revisionId, intervalMinutes: dataset.intervalMinutes, timestampConvention: "start" }),
  };
}

export function analysisInputRevision(record: Pick<InputRecord, "validation">): number | null {
  let metadata;
  try { metadata = JSON.parse(record.validation || "{}"); } catch { return null; }
  if (!metadata?.performanceStore) return null;
  if (!Number.isSafeInteger(metadata.datasetRevision) || metadata.datasetRevision < 1) throw new Error("Invalid saved performance dataset revision.");
  return metadata.datasetRevision;
}

function inputScopes(record: InputRecord, equipment: Asset[]): PerformanceInputScope[] {
  if (!record.timestampStart || !record.timestampEnd) throw new Error("The saved performance dataset has no input range.");
  const snow = snowIds(equipment), excluded = new Set(snow);
  const meters = [...branchMeterSources(equipment)];
  const range = { start: record.timestampStart, end: record.timestampEnd };
  return [
    { ...range, equipmentIds: [...new Set(["@site", ...equipment.filter(a => !excluded.has(a.id)).map(a => a.id)])].sort(), measurements: [...measurements],
      ...(meters.length > 1 ? {branchExport: {version: 1, meters}} : {}) },
    ...(snow.length ? [{ ...range, equipmentIds: snow, measurements: [...snowMeasurements] }] : []),
  ];
}
export function branchMeterSources(equipment: (Pick<Asset, "id" | "externalId"> & { type?: string })[]): Map<string, string> {
  const meters = equipment.filter(asset => asset.type === "revenue_meter").sort((a,b) => a.id.localeCompare(b.id));
  const counts = new Map<string, number>();
  for (const meter of meters) if (meter.externalId?.trim()) counts.set(meter.externalId, (counts.get(meter.externalId) || 0) + 1);
  return new Map(meters.map(meter => [meter.id, meter.externalId && counts.get(meter.externalId) === 1 ? meter.externalId : ""]));
}
export function explicitPhysicalMeterExport(source: string | undefined, meterId: string, physicalId: string) {
  // A source ID must independently bind direction and a unique physical meter;
  // neither a destination ID nor arbitrary descriptive text can do that.
  return !!physicalId && source !== meterId && source === `meter:${physicalId}:M_E_INT_EXP`;
}
function explicitChannelSource({id,equipmentId,measurement}: PerformanceReading["channel"]) {
  try {
    const key = JSON.parse(id);
    if (Array.isArray(key) && key[0] === equipmentId && key[1] === measurement) return typeof key[2] === "string" ? key[2] : undefined;
  } catch { /* A retained plain channel ID may name an explicit source. */ }
  return id;
}

/** The same bounded projection supplies the parser, range and semantic hash. */
function* projectedRows(store: SitePerformanceStore, revision: number, scope: PerformanceInputScope): Generator<PerformanceReading | undefined> {
  if (!scope.branchExport) { yield* store.rows(revision, scope); return; }
  if (scope.branchExport.version !== 1) throw new Error("Unknown saved branch export projection.");
  const meters = new Map(scope.branchExport.meters);
  const pending = new Map<string, {row: PerformanceReading; validCount: number}>();
  let timestamp: string | undefined;
  function* flush() {
    for (const {row, validCount} of pending.values()) yield validCount === 1 ? row : {...row, value:null};
    pending.clear();
  }
  for (const row of store.reportingRows(revision, scope)) {
    if (timestamp !== row.timestamp) { yield* flush(); timestamp = row.timestamp; }
    const meterId = row.channel.equipmentId, physicalId = meters.get(meterId);
    if (physicalId === undefined || row.channel.measurement !== "Energy" && row.channel.measurement !== "Active power") { yield row; continue; }
    const source = explicitChannelSource(row.channel);
    const explicit = explicitPhysicalMeterExport(source, meterId, physicalId);
    const direction = source && source !== meterId && source !== physicalId && meterEnergyDirection(source);
    const rejected = source && source !== meterId && source !== physicalId && (direction === "import" || direction === "ambiguous" || siteAggregateEnergyLabel(source) || /^meter:.*:M_E_INT_EXP$/.test(source));
    const proof = row.owner.metadata.branchExportMeterSources;
    // The node can be reused for a different device. Older node-only evidence
    // cannot bind a physical source, and is never consulted for measurement.
    const matchesOwner = !!physicalId && Array.isArray(proof) && proof.some(pair =>
      Array.isArray(pair) && pair.length === 2 && pair[0] === meterId && pair[1] === physicalId);
    if (row.channel.measurement === "Energy" && (explicit || !rejected && matchesOwner)) {
      const valid = typeof row.value === "number" && Number.isFinite(row.value) && row.value >= 0;
      const saved = pending.get(meterId);
      if (!saved) pending.set(meterId, {row, validCount:Number(valid)});
      else if (valid) { if (!saved.validCount) saved.row = row; saved.validCount++; }
    }
    // Skipped/deferred work still consumes the caller's per-pull row budget.
    yield undefined;
  }
  yield* flush();
}

function scopeFingerprint(store: SitePerformanceStore, revision: number, scope: PerformanceInputScope) {
  if (!scope.branchExport) return store.fingerprint(revision, scope);
  const hash = createHash("sha256").update("sol-performance-branch-projection-v1\n");
  for (const row of projectedRows(store, revision, scope)) if (row)
    hash.update(JSON.stringify([row.timestamp,row.channel.equipmentId,row.channel.measurement,row.channel.unit,row.value]) + "\n");
  return hash.digest("hex");
}

/** Bounded pull adapter. The store already holds canonical units and UTC starts;
 * snow readings retain observation instants. No shift/conversion happens here. */
export function canonicalAnalysisCsv(record: InputRecord, equipment: Asset[]): ReadableStream<Uint8Array> {
  const revision = analysisInputRevision(record);
  if (revision === null) throw new Error("A canonical performance dataset revision is required.");
  const store = getPerformanceStoreManager().site(record.siteId);
  if (store.describe(revision).revisionId !== record.id) throw new Error("The saved performance dataset revision does not match this analysis.");
  const scopes = inputScopes(record, equipment), encoder = new TextEncoder();
  // Keep the original row ordering for single-meter analyses. For multi-meter
  // runs, snow is a separate disjoint scope and never defines interval cadence.
  function* streamRows() {
    if (scopes[0].branchExport) {
      for (const scope of scopes) yield* projectedRows(store, revision!, scope);
    } else {
      for (const row of store.rows(revision!)) yield scopes.some(scope => row.timestamp >= scope.start && row.timestamp <= scope.end &&
        scope.equipmentIds!.includes(row.channel.equipmentId) && scope.measurements!.includes(row.channel.measurement)) ? row : undefined;
    }
  }
  const iterator = streamRows();
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const line = (row: PerformanceReading) => {
    const expected = row.channel.equipmentId === "@site" && row.channel.measurement === "Expected Production";
    return [row.timestamp, row.channel.equipmentId, row.channel.measurement, expected ? "" : row.value, row.channel.unit, expected ? row.value : ""].map(escape).join(",") + "\n";
  };

  let header = true;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      let chunk = header ? "Timestamp,Equipment,Measurement,Value,Unit,Expected Production\n" : "";
      header = false;
      try {
        // Bound both produced bytes and database work per pull, including skipped channels.
        for (let count = 0; count < 256; count++) {
          const next = iterator.next();
          if (next.done) { if (chunk) controller.enqueue(encoder.encode(chunk)); controller.close(); return; }
          if (next.value) chunk += line(next.value);
        }
        controller.enqueue(encoder.encode(chunk));
      } catch (error) { iterator.return?.(); controller.error(error); }
    },
    cancel() { iterator.return?.(); },
  });
}

/** Inclusive UTC bounds of a reporting-local day. Search instants rather than
 * assuming 24 hours or parsing midnight, which may be missing or repeated. */
function localDayEdge(moment: number, timezone: string, edge: "start" | "end"): string {
  const day = localDate(new Date(moment).toISOString(), timezone);
  if (!day) throw new Error("The saved reporting timezone or input range is invalid.");
  const margin = 48 * 3600000;
  let low = edge === "start" ? moment - margin : moment;
  let high = edge === "start" ? moment : moment + margin;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    const date = localDate(new Date(mid).toISOString(), timezone);
    if (edge === "start" ? date < day : date <= day) low = mid;
    else high = mid;
  }
  return new Date(edge === "start" ? high : high - 1).toISOString();
}

/** Fixed at the read checkpoint and immutable for the attempt, including retries. */
export function captureAnalysisProvenance(runId: string, record: InputRecord, equipment: Asset[]): PerformanceAnalysisProvenance | null {
  const revision = analysisInputRevision(record);
  if (revision === null) return null;
  const store = getPerformanceStoreManager().site(record.siteId), existing = store.analysis(runId);
  if (existing) {
    if (existing.siteId !== record.siteId || existing.revision !== revision || existing.revisionId !== record.id) throw new Error("This analysis attempt already belongs to another dataset revision.");
    return existing;
  }
  const dataset = store.describe(revision);
  if (dataset.revisionId !== record.id) throw new Error("The analysis input revision is unavailable.");
  const scopes = inputScopes(record, equipment), [intervals, snow] = scopes;

  // Only interval inputs establish the analysis domain. Asynchronous snow or
  // unrelated channels must not stretch baseline/peer/site dependency ranges.
  let start: string | null = null, end: string | null = null;
  for (const row of projectedRows(store, revision, intervals)) {
    if (!row) continue;
    if (start === null || row.timestamp < start) start = row.timestamp;
    if (end === null || row.timestamp > end) end = row.timestamp;
  }
  if (start === null || end === null) throw new Error("The saved performance dataset has no configured analysis inputs.");
  intervals.start = start; intervals.end = end;
  if (snow) {
    // A code anywhere on a covered local date can classify/split findings.
    // Expand only snow dependencies, including a final interval that crosses
    // midnight; an interval ending exactly at midnight excludes the next day.
    snow.start = localDayEdge(Date.parse(start), record.timezone, "start");
    snow.end = localDayEdge(Date.parse(end) + dataset.intervalMinutes * 60000 - 1, record.timezone, "end");
  }
  const provenance: PerformanceAnalysisProvenance = { version: 1, siteId: record.siteId, revision, revisionId: record.id,
    scopes, hashes: scopes.map(scope => scopeFingerprint(store, revision, scope)), dependencyScope: "analysis-range",
    ...(JSON.parse(record.validation || "{}").siteTimezone ? {siteTimezone:JSON.parse(record.validation).siteTimezone} : {}) };
  store.recordAnalysis(runId, provenance);
  const saved = store.analysis(runId);
  if (!saved || provenanceIdentity(saved) !== provenanceIdentity(provenance)) throw new Error("Analysis input provenance was not retained.");
  return saved;
}

export function resumeAnalysisProvenance(runId: string, record: InputRecord, checkpoint?: PerformanceAnalysisProvenance | null): PerformanceAnalysisProvenance | null {
  const revision = analysisInputRevision(record);
  if (revision === null) return null;
  const saved = getPerformanceStoreManager().site(record.siteId).analysis(runId);
  if (!saved || !checkpoint || saved.revision !== revision || saved.revisionId !== record.id || saved.siteId !== record.siteId || provenanceIdentity(saved) !== provenanceIdentity(checkpoint))
    throw new Error("The immutable analysis input checkpoint is unavailable or inconsistent.");
  return saved;
}

export function savedAnalysisProvenance(siteId: string, runId: string): PerformanceAnalysisProvenance | null {
  try { return optionalPerformanceStoreManager()?.site(siteId).analysis(runId) || null; }
  catch { return null; }
}

export type AnalysisFreshness = {
  runId: string; status: "current" | "older" | "unknown"; assessedAt: string;
  comparedRevision: number | null; reasons: string[]; dependencyScope: "analysis-range";
};
export function assessAnalysisFreshness(siteId: string, runId: string, provenance = savedAnalysisProvenance(siteId, runId), hashes = new Map<string, string>()): AnalysisFreshness {
  const result: AnalysisFreshness = { runId, status: "unknown", assessedAt: new Date().toISOString(), comparedRevision: null,
    reasons: [], dependencyScope: "analysis-range" };
  try {
    const store = optionalPerformanceStoreManager()?.site(siteId);
    if (!store) { result.reasons = ["The site performance database is unavailable."]; return result; }
    const current = store.describe();
    result.comparedRevision = current.revision || null;
    if (!current.revision) { result.reasons = ["The site has not migrated to revisioned performance data."]; return result; }
    if (!provenance || provenance.version !== 1 || provenance.siteId !== siteId || !Number.isSafeInteger(provenance.revision) || provenance.revision < 1 || !provenance.revisionId || provenance.dependencyScope !== "analysis-range" || !provenance.scopes?.length || provenance.hashes?.length !== provenance.scopes.length ||
        provenance.scopes.some(scope => !scope.start || !scope.end || scope.start > scope.end || !scope.equipmentIds?.length || !scope.measurements?.length) || provenance.hashes.some(hash => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash))) {
      result.reasons = ["This saved analysis has no usable immutable input provenance."]; return result;
    }
    const siteTimezone=readSiteTimezone(getDatabaseBinding(),siteId);
    if (siteTimezone.status !== "resolved") { result.reasons=[siteTimezone.reason]; return result; }
    if (!provenance.siteTimezone || provenance.siteTimezone.version!==siteTimezone.version || provenance.siteTimezone.binding!==siteTimezone.binding || provenance.siteTimezone.timezone!==siteTimezone.timezone) {
      result.status="older"; result.reasons=["Saved analysis uses an earlier site-calendar methodology or location. Its original results and reviews are retained; a new analysis is required for current local-calendar calculations."]; return result;
    }
    const changed = provenance.scopes.some((scope, index) => {
      const key = JSON.stringify([siteId, current.revision, scope]);
      let hash = hashes.get(key);
      if (hash === undefined) { hash = scopeFingerprint(store, current.revision, scope); hashes.set(key, hash); }
      return hash !== provenance.hashes[index];
    });
    result.status = changed ? "older" : "current";
    result.reasons = [changed ? "Consumed inputs changed within the saved analysis range, including baseline, peer, site and configured snow dependencies. This assessment applies to the whole analysis, not individual event windows."
      : "Consumed inputs are unchanged within the saved analysis range. New revisions or data outside that fixed input domain do not make this analysis older."];
  } catch { result.status = "unknown"; result.reasons = ["The saved input dependencies could not be compared with the current site data."]; }
  return result;
}

/** Single-server synchronous guard only; this is not a cross-database transaction. */
export function analysisRevisionIsCurrent(provenance: PerformanceAnalysisProvenance): boolean {
  try {
    const current = getPerformanceStoreManager().site(provenance.siteId).describe();
    const zone=readSiteTimezone(getDatabaseBinding(),provenance.siteId);
    return current.revision === provenance.revision && current.revisionId === provenance.revisionId && !!provenance.siteTimezone && zone.status === "resolved" && provenance.siteTimezone.binding === zone.binding && provenance.siteTimezone.timezone === zone.timezone;
  } catch { return false; }
}
export function legacyAnalysisInputIsCurrent(siteId: string, importId: string, latestImportId?: string, calendar?: string, latestCalendar?: string): boolean {
  try { return !!calendar && calendar === latestCalendar && importId === latestImportId && !optionalPerformanceStoreManager()?.site(siteId).describe().revision; }
  catch { return false; }
}
