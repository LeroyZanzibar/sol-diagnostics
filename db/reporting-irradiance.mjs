/** Shared monthly/manual reporting arbitration. Uploaded readings represent
 * interval Wh/m², including channels with legacy W/m² metadata. */
export const IRRADIANCE=new Set(['Irradiance','POA irradiance','GHI irradiance']);
export function reportingIrradianceSelection(channels,saved){
 const byEquipment=new Map();
 for(const c of channels){if(!IRRADIANCE.has(c.measurement))continue;const list=byEquipment.get(c.equipmentId)||[];list.push(c);byEquipment.set(c.equipmentId,list);}
 const groups=[];
 for(const list of byEquipment.values()){
  const aliases=list.filter(c=>c.measurement!=='GHI irradiance');
  if(aliases.length===2&&new Set(aliases.map(c=>c.measurement)).size===2)groups.push(aliases);
  else groups.push(...aliases.map(c=>[c]));
  groups.push(...list.filter(c=>c.measurement==='GHI irradiance').map(c=>[c]));
 }
 const candidates=groups.map(list=>{list.sort((a,b)=>a.id.localeCompare(b.id));return {...list[0],channelIds:list.map(c=>c.id)};}).sort((a,b)=>a.id.localeCompare(b.id));
 const selected=saved?candidates.find(c=>c.channelIds.includes(saved)):(candidates.length===1?candidates[0]:null);
 return {candidates,selected,selectedChannelId:selected?(saved??selected.id):null,selectionRequired:!!saved&&!selected||!saved&&candidates.length>1};
}
/** Agreeing aliases count once; conflicting values or durations are excluded. */
export function reportingResource(rows,selected,defaultMinutes){
 if(!selected)return [];
 const intervals=new Map();
 for(const row of rows){
  if(!selected.channelIds.includes(row.channel.id)||typeof row.value!=='number'||!Number.isFinite(row.value))continue;
  const start=Date.parse(row.timestamp),minutes=row.owner?.metadata?.intervalMinutes??defaultMinutes;
  if(!Number.isFinite(start)||!(minutes>0))continue;
  const entry={start,end:start+minutes*60000,value:row.value,semantics:'integrated'};
  if(!intervals.has(start))intervals.set(start,entry);
  else {const previous=intervals.get(start);if(previous&&(previous.value!==entry.value||previous.end!==entry.end))intervals.set(start,null);}
 }
 return [...intervals.values()].filter(Boolean).sort((a,b)=>a.start-b.start);
}
