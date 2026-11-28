/** Distribution of an authoritative user estimate, never detector evidence.
 * End instants are exclusive. Integrated values retain their original duration.
 * The last positive segment absorbs floating point residual deterministically. */
export function allocateManualLoss(finding, resource) {
  const total=finding.estimatedLossKwh,start=Date.parse(finding.startDateTime),end=Date.parse(finding.endDateTime);
  if(total===null)return {method:'unknown',intervals:[]};
  if(!Number.isFinite(total)||total<0||!Number.isFinite(start)||!(end>start))throw Error('Invalid manual allocation inputs.');
  const weighted=[];
  for(const row of resource){
    const left=Math.max(start,row.start),right=Math.min(end,row.end);
    if(!(right>left)||!(row.end>row.start)||!Number.isFinite(row.value)||row.value<=0)continue;
    const weight=row.value*(right-left)/(row.semantics==='average'?3600000:row.end-row.start);
    if(Number.isFinite(weight)&&weight>0)weighted.push({start:left,end:right,weight});
  }
  weighted.sort((a,b)=>a.start-b.start||a.end-b.end);
  const method=weighted.length?'resource':'elapsed';
  if(!weighted.length)weighted.push({start,end,weight:1});
  // Scaling avoids denominator overflow for large but finite source readings.
  const scale=weighted.reduce((n,row)=>Math.max(n,row.weight),0),sum=weighted.reduce((n,row)=>n+row.weight/scale,0);
  let remaining=total;
  const intervals=weighted.map((row,i)=>{const lossKwh=i===weighted.length-1?remaining:Math.min(remaining,total*(row.weight/scale)/sum);remaining-=lossKwh;return {timestamp:new Date(row.start).toISOString(),intervalMinutes:(row.end-row.start)/60000,lossKwh,countedLossKwh:lossKwh};});
  return {method,intervals};
}
