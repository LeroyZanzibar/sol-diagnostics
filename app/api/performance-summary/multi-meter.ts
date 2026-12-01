import { arrayBranches, arrayCapacityModel, deliveredInverterEnergy, type CapacityAsset } from '../../array-capacity';
import { localDate } from '../../telemetry-time';
import { solarPosition } from './causes';
import type { PerformanceIssue, TelemetrySummary } from './route';

export const MULTI_METER_METHOD = 'Revenue meters are independent export boundaries. Each meter is cross-checked only against its assigned inverters. Supported estimates use complete inverter readings, local transformer limits and that meter’s delivery losses. The supplied site Expected Production is never allocated to branches. Only supported site shortfalls with complete combined export are counted, once per interval. Partial export preserves known energy but is not compared with site expectation.';

export type ExportCoverageDay = {
  date: string;
  completeMeasuredIntervals: number;
  completeEstimatedIntervals: number;
  partialIntervals: number;
  unknownIntervals: number;
  comparableIntervals: number;
  knownExportKwh: number;
  measuredExportKwh: number;
  estimatedExportKwh: number;
  comparableActualKwh: number;
  comparableExpectedKwh: number;
};
export type ExportCoverage = { meterCount: number; intervalMinutes: number; days: ExportCoverageDay[] };

const SITE = { id: '@site', name: 'All revenue meters', externalId: '', type: 'site' };
const zoned = (stamp: string) => /(?:Z|[+-]\d{2}:?\d{2})$/i.test(stamp);
const time = (stamp: string) => Date.parse(zoned(stamp) ? stamp : `${stamp}Z`);
const stampAt = (moment: number, reference: string) => {
  const iso = new Date(moment).toISOString();
  return zoned(reference) ? iso : iso.slice(0, 19);
};
const validEnergy = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const validLoss = (n: unknown) => n == null || n === '' || (Number.isFinite(Number(n)) && Number(n) >= 0 && Number(n) < 100);
const asEquipment = (a: CapacityAsset) => ({ id: a.id, name: a.name || a.id });

/** Detect outages separately from export coverage: incomplete coverage never implies zero. */
export function analyzeMultipleMeters(summary: TelemetrySummary, equipment: CapacityAsset[], threshold: number) {
  const minutes = summary.intervalMinutes || 60, cadence = minutes * 60000;
  const timezone = summary.timezone || summary.causeContext?.timeZone || 'UTC';
  const dateFor = (t: string) => zoned(t) ? localDate(t, timezone) : t.slice(0, 10);
  const assetsByMeter = new Map(arrayBranches(equipment).map(({ meter, assets }) => [meter.id, assets]));
  const branches = equipment.filter(a => a.type === 'revenue_meter').sort((a, b) => a.id.localeCompare(b.id)).map(meter => {
    const assets = assetsByMeter.get(meter.id) || [meter];
    const inverters = assets.filter(a => a.type === 'inverter').sort((a, b) => a.id.localeCompare(b.id));
    const model = arrayCapacityModel(assets);
    const fallbackReady = inverters.length > 0 && model.complete &&
      inverters.every(a => Number.isFinite(Number(a.acRatedCapacityKw)) && Number(a.acRatedCapacityKw) > 0) &&
      [meter.acLineLossPercent, meter.transformerLossPercent].every(validLoss);
    return { meter, inverters, model, fallbackReady, acKw: inverters.reduce((sum, a) => sum + (Math.max(0, Number(a.acRatedCapacityKw)) || 0), 0) };
  });
  const totalAcKw = branches.reduce((sum, b) => sum + b.acKw, 0);
  const fleet = equipment.filter(a => a.type === 'inverter');
  const assigned = new Set(branches.flatMap(b => b.inverters.map(a => a.id)));
  const unassigned = fleet.filter(a => !assigned.has(a.id));
  const productionIds = new Set([...fleet.map(a => a.id), ...branches.map(b => b.meter.id)]);
  const series = (summary.equipmentProduction || []).filter(p => productionIds.has(p.equipmentId));
  const readings = new Map(series.map(p => [p.equipmentId, new Map((p.intervalProduction || [])
    .filter(v => validEnergy(v.energyKwh)).map(v => [v.timestamp, v.energyKwh]))]));
  const at = (id: string, t: string) => readings.get(id)?.get(t);
  const expected = new Map((summary.expectedProduction || []).map(p => [p.timestamp, p.energyKwh]));
  const sunlight = new Map((summary.intervalIrradiance || []).map(p => [p.timestamp, p.averageWm2]));
  const keys = new Set([...(summary.timestamps || []), ...expected.keys(), ...sunlight.keys()]);
  for (const series of readings.values()) for (const t of series.keys()) keys.add(t);
  const observed = [...keys].sort();
  if (observed.length) {
    const start = time(observed[0]), end = time(observed.at(-1)!);
    for (let t = start; t <= end; t += cadence) keys.add(stampAt(t, observed[0]));
  }
  const context = summary.causeContext;
  const lat = Number(context?.latitude), lon = Number(context?.longitude);
  const solarClock = context?.latitude.trim() && context?.longitude.trim() && Number.isFinite(lat) && Number.isFinite(lon)
    ? new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
    : undefined;

  const days = new Map<string, ExportCoverageDay>();
  const qualifiedDays = new Set<string>(), lowDays = new Set<string>();
  let analyzedIntervals = 0, lowIntervals = 0;
  const grouped = new Map<string, PerformanceIssue>();
  const issues: PerformanceIssue[] = [];
  function add({ owner, type, name, description, timestamp, actual, reference, share, affected = [], estimated = false, meterId }: {
    owner: CapacityAsset; type: PerformanceIssue['type']; name: string; description: string; timestamp: string; actual?: number; reference?: number;
    share: number; affected?: CapacityAsset[]; estimated?: boolean; meterId?: string;
  }) {
    const performance = type === 'Site outage' || type === 'Partial site outage' || type === 'Equipment outage';
    const unknown = !performance || reference === undefined || actual === undefined;
    const loss = unknown ? 0 : Math.max(0, reference! - actual!);
    const key = JSON.stringify([owner.id, type, description, unknown, actual === undefined, reference === undefined, estimated, affected.map(a => a.id)]);
    let issue = grouped.get(key);
    if (!issue || issue.endDateTime !== timestamp) {
      issue = { id: `${owner.id}-${type.replaceAll(' ', '-')}-${timestamp}`, name, description,
        type, category: performance ? 'Performance' : 'Communications', confidence: performance ? 'model-based' : 'confirmed',
        severity: performance ? 'critical' : 'high', equipmentId: owner.id, equipmentName: owner.name || owner.id,
        equipmentType: owner.type, equipmentExternalId: owner.externalId || '', timezone, intervalMinutes: minutes,
        startDateTime: timestamp, endDateTime: timestamp, durationMinutes: 0, durationDays: 0,
        estimatedLossKwh: 0, lossPercent: 0, actualEnergyKwh: 0, expectedEnergyKwh: 0, siteImpactPercent: share,
        lossUnknown: unknown, expectedUnknown: reference === undefined, productionUnknown: actual === undefined,
        affectedEquipment: affected.map(asEquipment), detectionBasis: 'multi_meter_outage_v1',
        evidence: { rule: 'multi_meter_outage_v1', lossUnknown: unknown, expectedUnknown: reference === undefined,
          productionUnknown: actual === undefined, exportEstimated: estimated, meterId, intervalLosses: [] },
      };
      grouped.set(key, issue);
      issues.push(issue);
    }
    issue.endDateTime = stampAt(time(timestamp) + cadence, timestamp);
    issue.durationMinutes += minutes;
    issue.durationDays = issue.durationMinutes / 1440;
    issue.estimatedLossKwh += loss;
    issue.actualEnergyKwh += actual ?? 0;
    issue.expectedEnergyKwh += reference ?? 0;
    issue.lossPercent = issue.expectedEnergyKwh > 0 ? 100 * issue.estimatedLossKwh / issue.expectedEnergyKwh : 0;
    (issue.evidence!.intervalLosses as unknown[]).push({ timestamp, intervalMinutes: minutes, actualKwh: actual, expectedKwh: reference,
      lossKwh: loss, countedLossKwh: loss, lossUnknown: unknown, expectedUnknown: reference === undefined, productionUnknown: actual === undefined });
  }

  for (const timestamp of [...keys].sort()) {
    const date = dateFor(timestamp);
    let day = days.get(date);
    if (!day) {
      day = { date, completeMeasuredIntervals: 0, completeEstimatedIntervals: 0, partialIntervals: 0, unknownIntervals: 0,
        comparableIntervals: 0, knownExportKwh: 0, measuredExportKwh: 0, estimatedExportKwh: 0, comparableActualKwh: 0, comparableExpectedKwh: 0 };
      days.set(date, day);
    }
    const rawExpected = expected.get(timestamp), reference = validEnergy(rawExpected) ? rawExpected : undefined;
    const sun = sunlight.get(timestamp);
    const qualified = sun !== undefined ? sun >= threshold : (reference ?? 0) > 0;
    if (qualified) { qualifiedDays.add(date); analyzedIntervals++; }
    if (sun !== undefined && sun < threshold) { lowDays.add(date); lowIntervals++; }
    const moment = time(timestamp);
    const night = !qualified && !(reference! > 0) && !!solarClock && [0, .5, 1].every(offset =>
      solarPosition(stampAt(moment + cadence * offset, timestamp), lat, lon, solarClock).elevation < -6);
    const states = branches.map(branch => {
      const { meter, inverters, model, fallbackReady } = branch;
      const raw = at(meter.id, timestamp);
      const available = inverters.flatMap(a => {
        const value = at(a.id, timestamp);
        return value === undefined ? [] : [[a.id, value] as const];
      });
      const producing = available.some(([, value]) => value > 0);
      const conflict = raw === 0 && producing;
      const substituted = (raw === undefined || conflict) && fallbackReady && available.length === inverters.length;
      const actual = substituted ? deliveredInverterEnergy(model, new Map(available), minutes / 60) : conflict ? undefined : raw;
      const outage = qualified && actual === 0 && !producing;
      return { ...branch, raw, available, actual, outage, substituted, conflict };
    });
    const known = states.filter(s => s.actual !== undefined);
    const complete = known.length === states.length;
    const estimated = known.some(s => s.substituted);
    const knownExport = known.reduce((sum, s) => sum + s.actual!, 0);
    day.knownExportKwh += knownExport;
    for (const state of known) {
      if (state.substituted) day.estimatedExportKwh += state.actual!;
      else day.measuredExportKwh += state.actual!;
    }
    if (complete) {
      if (estimated) day.completeEstimatedIntervals++;
      else day.completeMeasuredIntervals++;
      if (reference !== undefined) {
        day.comparableIntervals++;
        day.comparableActualKwh += knownExport;
        day.comparableExpectedKwh += reference;
      }
    } else if (known.length) day.partialIntervals++;
    else day.unknownIntervals++;

    // Darkness does not turn absent readings into measured zeroes.
    if (night) continue;
    const unassignedPresent = unassigned.some(a => at(a.id, timestamp) !== undefined);
    if (!unassignedPresent && states.every(s => s.raw === undefined && !s.available.length)) {
      add({ owner: SITE, type: 'Site telemetry outage', name: 'Site telemetry outage', timestamp, reference, share: 100,
        description: 'All revenue meter and inverter readings are missing. Site export and loss are unknown.' });
      continue;
    }
    const down = states.filter(s => s.outage);
    const contradictoryUnassignedOutput = unassigned.some(a => (at(a.id, timestamp) ?? 0) > 0);
    if (down.length === states.length && !contradictoryUnassignedOutput) {
      add({ owner: SITE, type: 'Site outage', name: 'Site outage', timestamp, actual: knownExport, reference, share: 100, estimated,
        affected: down.flatMap(s => s.inverters), description: 'Every revenue meter branch supports an outage during qualified daylight. Loss compares combined export with the supplied site expectation.' });
      continue;
    }
    if (down.length && complete && !contradictoryUnassignedOutput && reference !== undefined && knownExport < reference) {
      const share = totalAcKw ? 100 * down.reduce((sum, s) => sum + s.acKw, 0) / totalAcKw : 0;
      add({ owner: SITE, type: 'Partial site outage', name: 'Combined site export shortfall', timestamp, actual: knownExport, reference, share, estimated,
        affected: down.flatMap(s => s.inverters), description: 'An outage is supported on at least one branch. This is the combined shortfall across all revenue meters, not an allocation to any branch.' });
    }
    for (const state of states) {
      const { meter, inverters, raw, actual, outage, substituted, conflict, acKw } = state;
      const share = totalAcKw ? 100 * acKw / totalAcKw : 0;
      if (outage) {
        add({ owner: meter, type: 'Partial site outage', name: 'Meter branch outage', timestamp, actual, share, affected: inverters,
          estimated: substituted, meterId: meter.id, description: 'This meter branch supports an outage. Site Expected Production cannot establish branch loss.' });
        continue;
      }
      if (raw === undefined || conflict) add({ owner: meter, type: 'Communication issue', name: 'Revenue meter communication issue', timestamp, actual, share,
        estimated: substituted, meterId: meter.id, description: substituted
          ? 'This meter reading is missing or contradicts local inverter output. Complete readings from its own inverters support an estimated export.'
          : 'This meter reading is missing or contradicts local inverter output. Its branch lacks evidence for a reliable export estimate.' });
      if (!qualified) continue;
      for (const inverter of inverters) {
        const reading = at(inverter.id, timestamp);
        const inverterShare = totalAcKw ? 100 * (Math.max(0, Number(inverter.acRatedCapacityKw)) || 0) / totalAcKw : 0;
        if (reading === 0) add({ owner: inverter, type: 'Equipment outage', name: `Inverter ${inverter.name || inverter.id} offline`, timestamp,
          share: inverterShare, actual: 0, meterId: meter.id, description: 'This inverter reports zero production during qualified daylight. Site Expected Production cannot establish inverter loss.' });
        else if (reading === undefined && (raw !== undefined || state.available.length)) add({ owner: inverter, type: 'Equipment telemetry issue',
          name: 'Inverter telemetry issue', timestamp, share: inverterShare, meterId: meter.id, description: 'This inverter is missing readings. Available branch telemetry does not establish an outage.' });
      }
    }
    for (const inverter of unassigned) if (qualified && at(inverter.id, timestamp) === 0) {
      add({ owner: inverter, type: 'Equipment outage', name: `Inverter ${inverter.name || inverter.id} offline`, timestamp, share: 0, actual: 0,
        description: 'This inverter reports zero production but is not assigned to a revenue meter branch. No export or loss is attributed to it.' });
    }
  }
  const byDay = [...days.values()];
  summary.exportCoverage = { meterCount: branches.length, intervalMinutes: minutes, days: byDay };
  summary.dailyProduction = byDay.filter(d => d.completeMeasuredIntervals || d.completeEstimatedIntervals || d.partialIntervals)
    .map(d => ({ date: d.date, energyKwh: d.knownExportKwh }));
  summary.totalEnergyKwh = byDay.reduce((sum, d) => sum + d.knownExportKwh, 0);
  summary.latestDate = byDay.at(-1)?.date || '';
  summary.latestDayEnergyKwh = byDay.at(-1)?.knownExportKwh || 0;
  return {
    issues: issues.sort((a, b) => b.estimatedLossKwh - a.estimatedLossKwh || a.startDateTime.localeCompare(b.startDateTime) || a.id.localeCompare(b.id)),
    timezone, totalLossKwh: issues.reduce((sum, i) => sum + i.estimatedLossKwh, 0),
    analyzedDays: qualifiedDays.size, analyzedIntervals, analysisIntervalMinutes: minutes,
    irradianceAvailable: sunlight.size > 0, irradianceDays: new Set([...sunlight.keys()].map(dateFor)).size,
    skippedLowIrradianceDays: lowDays.size, skippedLowIrradianceIntervals: lowIntervals, lowIrradianceThresholdWm2: threshold,
    baselineMethod: MULTI_METER_METHOD,
  };
}
