import type { ReportRange } from '../../issue-periods';
import type { ExportCoverage, ExportCoverageDay } from './multi-meter';

export const EXPORT_COVERAGE_BASIS = 'Coverage is based on interval starts in the saved analysis timezone. Known export is a subtotal when any interval is partial or unknown. Estimated export is included, not added again. Actual and expected are compared only on the same complete intervals. This comparison is not the reported outage loss.';

const fields = [
  ['completeMeasuredIntervals', 'Complete measured intervals'],
  ['completeEstimatedIntervals', 'Complete intervals with estimates'],
  ['partialIntervals', 'Partial intervals'],
  ['unknownIntervals', 'Unknown intervals'],
  ['comparableIntervals', 'Comparable intervals'],
  ['knownExportKwh', 'Known export subtotal (kWh)'],
  ['measuredExportKwh', 'Measured export contribution (kWh)'],
  ['estimatedExportKwh', 'Estimated export contribution (kWh)'],
  ['comparableActualKwh', 'Actual export on comparable intervals (kWh)'],
  ['comparableExpectedKwh', 'Expected export on comparable intervals (kWh)'],
] as const satisfies readonly (readonly [keyof Omit<ExportCoverageDay, 'date'>, string])[];

export function exportCoverageForPeriod(coverage: ExportCoverage, range: ReportRange) {
  const days = coverage.days.filter(({date}) => (!range.from || date >= range.from) && (!range.through || date <= range.through));
  const totals = Object.fromEntries(fields.map(([key]) => [key, days.reduce((sum, day) => sum + day[key], 0)])) as Omit<ExportCoverageDay, 'date'>;
  return { meterCount: coverage.meterCount, intervalMinutes: coverage.intervalMinutes, days, totals };
}

type PeriodCoverage = ReturnType<typeof exportCoverageForPeriod>;
function reportedValue(totals: PeriodCoverage['totals'], field: keyof PeriodCoverage['totals']) {
  if (field === 'comparableActualKwh' || field === 'comparableExpectedKwh') return totals.comparableIntervals ? totals[field] : 'Unknown';
  if (field === 'knownExportKwh' || field === 'measuredExportKwh' || field === 'estimatedExportKwh') {
    return totals.completeMeasuredIntervals || totals.completeEstimatedIntervals || totals.partialIntervals ? totals[field] : 'Unknown';
  }
  return totals[field];
}
export function exportCoverageMetadata(coverage: PeriodCoverage) {
  return Object.fromEntries([['Revenue meters',coverage.meterCount],['Interval minutes',coverage.intervalMinutes],
    ...fields.map(([key,label]) => [label,reportedValue(coverage.totals,key)]),['Coverage basis',EXPORT_COVERAGE_BASIS]]);
}
export function exportCoverageRows(coverage: PeriodCoverage, timezone: string) {
  return [
    ['Revenue meters', coverage.meterCount], ['Interval minutes', coverage.intervalMinutes], ['Analysis timezone', timezone],
    ['Coverage basis', EXPORT_COVERAGE_BASIS], [],
    ['Local date', ...fields.map(([,label]) => label)],
    ['Selected period', ...fields.map(([key]) => reportedValue(coverage.totals,key))],
    ...coverage.days.map(day => [day.date, ...fields.map(([key]) => reportedValue(day,key))]),
  ];
}
