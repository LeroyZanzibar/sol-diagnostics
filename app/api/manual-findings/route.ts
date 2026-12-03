import {findingStore,manualTimezone,readManualFindings} from './service';
import {readSiteTimezone} from '../../../selfhost/site-timezone.mjs';
import {inspectTelemetryTimestamp} from '../../telemetry-time';
import {getDatabaseBinding} from '../../../db/binding';
export const dynamic='force-dynamic';
const respond=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(request:Request){try{
 const siteId=new URL(request.url).searchParams.get('siteId')||'';
 findingStore().listManual(siteId); // Validate exact site even when there are no records.
 const equipment=await getDatabaseBinding().prepare('SELECT id,name,type FROM equipment_assets WHERE site_id=? ORDER BY name,id').bind(siteId).all();
 const siteTimezone=readSiteTimezone(getDatabaseBinding(),siteId);
 return respond({issues:readManualFindings(siteId),timezone:siteTimezone.timezone,siteTimezone,equipment:equipment.results});
}catch(error){return respond({error:error instanceof Error?error.message:'Unable to load manual findings.'},400);}}
export async function POST(request:Request){try{
 const text=await request.text();if(text.length>32000)throw Error('Finding request is too large.');
 const p=JSON.parse(text),timezone=manualTimezone(p.siteId);
 const instant=(value:string)=>{const parsed=inspectTelemetryTimestamp(value,timezone);if(!parsed.timestamp)throw Error(parsed.reason==='ambiguous'?'This local time occurs twice. Choose a time occurrence.':'Enter a valid local date and time.');return parsed.timestamp;};
 const finding=findingStore().saveManual(p.siteId,{requestId:p.requestId,id:p.id,version:p.version,equipmentId:p.equipmentId,type:p.type,
  startDateTime:instant(p.startDateTime),endDateTime:instant(p.endDateTime),timezone,estimatedLossKwh:p.estimatedLossKwh??null,status:p.status,initialComment:p.initialComment});
 return respond({finding,issues:readManualFindings(p.siteId)});
}catch(error){return respond({error:error instanceof Error?error.message:'Unable to save manual finding.'},409);}}
