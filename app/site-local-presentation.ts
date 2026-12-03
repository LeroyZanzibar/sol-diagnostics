import {isValidTimezone} from './telemetry-time';
/** Presentation projection only. Persisted findings, event keys and methodology
 * are untouched. Rebuild calendar portions from the retained interval ledger;
 * do not relabel cached source-calendar month totals. Legacy naive labels cannot
 * identify an instant and must retain their recorded calendar. */
export function siteLocalIssue<T extends {timezone?:string;startDateTime:string;endDateTime:string;summaryPeriods?:unknown}>(issue:T,timezone?:string):T & {displayTimezone?:string;analysisTimezone?:string} {
  if(!timezone||!isValidTimezone(timezone)||![issue.startDateTime,issue.endDateTime].every(value=>/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)))return {...issue};
  return {...issue,analysisTimezone:issue.timezone,displayTimezone:timezone,timezone,
    ...(timezone!==issue.timezone?{summaryPeriods:undefined}:{})};
}
