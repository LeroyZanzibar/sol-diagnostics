import {createHash} from 'node:crypto';
import {resolveSiteTimezone} from '../selfhost/site-timezone.mjs';
// These are explicit synthetic locations, not an application fallback. Accra
// keeps UTC-based numerical oracles on a real year-round zero-offset calendar.
export const syntheticLocation={latitude:'5.6037',longitude:'-0.1870',country:'GH',zip:''};
export const syntheticCalendar=resolveSiteTimezone(syntheticLocation);
// Unit tests below the currentAnalysisInput boundary inject a calendar explicitly.
// This mock does not resolve geography; production HTTP tests cover that contract.
export function unitCalendar(timezone='UTC'){
 new Intl.DateTimeFormat('en',{timeZone:timezone}).format(0);
 return {...syntheticCalendar,timezone,binding:createHash('sha256').update(`unit-test-calendar:${timezone}`).digest('hex')};
}
export function calendarInput(record,calendar=unitCalendar(record?.timezone)){
 if(!record)return record;
 return {...record,timezone:calendar.timezone,validation:JSON.stringify({...JSON.parse(record.validation||'{}'),sourceTimezone:record.timezone,siteTimezone:calendar})};
}
export const calendarBindings={getDatabaseBinding:()=>null,readSiteTimezone:()=>unitCalendar()};
