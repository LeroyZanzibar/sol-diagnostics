import {getDatabaseBinding,type SynchronousDatabaseReader} from '../../../db/binding';
import {optionalPerformanceStoreManager} from '../../../db/performance-store';
import {FindingStore} from '../../../db/finding-store.mjs';
import {IRRADIANCE,reportingIrradianceSelection,reportingResource} from '../../../db/reporting-irradiance.mjs';
import {allocateManualLoss} from '../../manual-loss.mjs';
import {monthlyLosses} from '../../issue-periods';

export function findingStore(){return new FindingStore(getDatabaseBinding());}
export function manualTimezone(siteId:string){
 const performance=optionalPerformanceStoreManager();
 if(performance?.hasData(siteId))return performance.site(siteId).describe().timezone;
 return getDatabaseBinding().withSynchronousRead!((read:SynchronousDatabaseReader)=>read.first<{timezone:string}>('SELECT timezone FROM telemetry_imports WHERE site_id=? ORDER BY created_at DESC LIMIT 1',siteId)?.timezone||'UTC');
}
/** Current manual inputs are composed independently of immutable saved analyses.
 * No awaits: selected configuration and current inputs share a SQLite snapshot;
 * telemetry rows are pinned to a single committed revision. */
export function readManualFindings(siteId:string,reader?:SynchronousDatabaseReader):any[]{
 const read=(tx:SynchronousDatabaseReader)=>{
  const rows=tx.all<any>('SELECT * FROM manual_findings WHERE site_id=? ORDER BY created_at,id',siteId);
  if(!rows.length)return [];
  const config=tx.first<{configuration_json:string}>('SELECT configuration_json FROM monthly_configuration WHERE site_id=?',siteId);
  const selection=config?JSON.parse(config.configuration_json).irradianceChannelId:null;
  const performance=optionalPerformanceStoreManager();let resource:any[]=[],source:any={revision:0,channelIds:[],semantics:'uploaded-interval-Wh/m²',version:1};
  let reportingTimezone=tx.first<{timezone:string}>('SELECT timezone FROM telemetry_imports WHERE site_id=? ORDER BY created_at DESC LIMIT 1',siteId)?.timezone;
  if(performance?.hasData(siteId)){
   const store=performance.site(siteId),dataset=store.describe(),scope={start:dataset.timestampStart!,end:dataset.timestampEnd!,measurements:[...IRRADIANCE]};
   reportingTimezone=dataset.timezone;
   const channels=new Map();for(const row of store.rows(dataset.revision,scope))channels.set(row.channel.id,row.channel);
   const {selected,selectedChannelId}=reportingIrradianceSelection(channels.values(),selection);
   resource=reportingResource(store.reportingRows(dataset.revision,scope),selected,dataset.intervalMinutes);
   source={...source,revision:dataset.revision,revisionId:dataset.revisionId,selectedChannelId,channelIds:selected?.channelIds||[]};
  }
  return rows.map(row=>{
   const saved=JSON.parse(row.payload_json),allocation=allocateManualLoss(saved,resource);
   const confidenceDetail={anomaly:{level:'Unknown',reason:'Manually recorded operational finding; not an automated detection.'},cause:{level:'Unknown',reason:'No cause has been established.'},loss:{level:saved.estimatedLossKwh===null?'Unknown':'Moderate',reason:'User-entered estimate; resource data distributes the total, not its magnitude.'}};
   const issue={...saved,timezone:reportingTimezone||saved.timezone,id:row.id,eventKey:`manual:${row.id}`,origin:'manual',enteredLossKwh:saved.estimatedLossKwh,version:row.version,createdAt:row.created_at,updatedAt:row.updated_at,
    durationMinutes:(Date.parse(saved.endDateTime)-Date.parse(saved.startDateTime))/60000,intervalMinutes:0,intervalLosses:allocation.intervals,
    allocation:{...source,method:allocation.method},lossUnknown:saved.estimatedLossKwh===null,expectedUnknown:true,productionUnknown:true,
    actualEnergyKwh:null,expectedEnergyKwh:null,lossPercent:null,siteImpactPercent:0,severity:'medium',confidence:'model-based',confidenceDetail,
    description:'Manually recorded finding. Estimated loss is user supplied; interval allocation is estimated, not measured.'};
   return {...issue,summaryPeriods:monthlyLosses(issue,0)};
  });
 };
 return reader?read(reader):getDatabaseBinding().withSynchronousRead!(read);
}
