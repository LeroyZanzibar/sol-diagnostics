"use client";
import {useEffect,useRef,useState} from 'react';
import {resolutionLocalTime,resolutionTimeOptions} from './issue-review-time';
import {reviewOperationId} from './review-groups';
import FindingComments from './FindingComments';
export default function ManualFindingDialog({siteId,siteName,issue,onClose,onSaved}:{siteId:string;siteName:string;issue?:any;onClose:()=>void;onSaved:(issues:any[])=>void}){
 const [equipment,setEquipment]=useState<{id:string;name:string}[]>([]),[timezone,setTimezone]=useState(issue?.timezone||'UTC'),[loaded,setLoaded]=useState(false);
 const [equipmentId,setEquipmentId]=useState(issue?.equipmentId||'@site'),[type,setType]=useState(issue?.type||'Underperformance'),[status,setStatus]=useState(issue?.status||'Confirmed');
 const [start,setStart]=useState(issue?resolutionLocalTime(issue.startDateTime,issue.timezone):''),[end,setEnd]=useState(issue?resolutionLocalTime(issue.endDateTime,issue.timezone):'');
 const [startChoice,setStartChoice]=useState(issue?.startDateTime||''),[endChoice,setEndChoice]=useState(issue?.endDateTime||'');
 const [loss,setLoss]=useState(issue?.estimatedLossKwh==null?'':String(issue.estimatedLossKwh)),[comment,setComment]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const dialog=useRef<HTMLDivElement>(null),close=useRef<HTMLButtonElement>(null),pending=useRef(false),retry=useRef<{payload:string;requestId:string}|null>(null);
 useEffect(()=>{const controller=new AbortController(),previous=document.activeElement as HTMLElement,overflow=document.body.style.overflow;document.body.style.overflow='hidden';close.current?.focus();
  fetch(`/api/manual-findings?siteId=${encodeURIComponent(siteId)}`,{signal:controller.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);if(!controller.signal.aborted){setEquipment(d.equipment);if(!d.timezone){setError(d.siteTimezone?.reason||'Save exact site coordinates before editing dates. Retained findings and comments remain available.');return;}setTimezone(d.timezone);if(issue){setStart(resolutionLocalTime(issue.startDateTime,d.timezone));setEnd(resolutionLocalTime(issue.endDateTime,d.timezone));}setLoaded(true);}}).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
  return()=>{controller.abort();document.body.style.overflow=overflow;previous?.focus();};
 },[siteId,issue]);
 const starts=resolutionTimeOptions(start,timezone),ends=resolutionTimeOptions(end,timezone);
 const selected=(options:{timestamp:string}[],choice:string)=>options.length===1?options[0].timestamp:options.find(x=>x.timestamp===choice)?.timestamp;
 async function save(){
  if(pending.current||!loaded)return;pending.current=true;setBusy(true);setError('');
  try{
   const startDateTime=selected(starts,startChoice),endDateTime=selected(ends,endChoice);if(!startDateTime||!endDateTime)throw Error('Enter valid local times. If a clock time occurs twice, choose its occurrence.');
   const estimatedLossKwh=loss.trim()===''?null:Number(loss);if(estimatedLossKwh!==null&&(!Number.isFinite(estimatedLossKwh)||estimatedLossKwh<0))throw Error('Enter a non-negative estimated loss or leave it blank.');
   const data={siteId,id:issue?.id,version:issue?.version,equipmentId,type,status,startDateTime,endDateTime,estimatedLossKwh,initialComment:issue?undefined:comment};
   const payload=JSON.stringify(data);if(retry.current?.payload!==payload)retry.current={payload,requestId:reviewOperationId()};
   const r=await fetch('/api/manual-findings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,requestId:retry.current.requestId})}),d=await r.json();if(!r.ok)throw Error(d.error);
   const verify=await fetch(`/api/manual-findings?siteId=${encodeURIComponent(siteId)}`,{cache:'no-store'}),saved=await verify.json();if(!verify.ok)throw Error(saved.error);if(!saved.issues.some((i:any)=>i.id===d.finding.id&&i.version>=d.finding.version))throw Error('Saved finding could not be verified. Retry to check it.');
   onSaved(saved.issues);
  }catch(e){setError(e instanceof Error?e.message:'Unable to save finding.');}finally{pending.current=false;setBusy(false);}
 }
 return <div className="review-overlay" onKeyDown={e=>{
  if(e.key==='Escape'&&!busy)onClose();if(e.key==='Tab'){const items=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')||[]).filter(x=>x.getClientRects().length);const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}
 }}><div className="review-dialog manual-finding-dialog" role="dialog" aria-modal="true" aria-labelledby="manual-title" ref={dialog}>
  <header><div><p className="eyebrow">MANUAL FINDING · {siteName}</p><h2 id="manual-title">{issue?'Edit finding':'Add finding'}</h2></div><button ref={close} className="secondary-btn" disabled={busy} onClick={onClose}>Close</button></header>
  <fieldset disabled={busy||!loaded}><div className="review-form-grid">
   <label>Equipment<select value={equipmentId} onChange={e=>setEquipmentId(e.target.value)}><option value="@site">Whole site</option>{equipment.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
   <label>Finding type<select value={type} onChange={e=>setType(e.target.value)}>{['Underperformance','Outage','Data issue'].map(x=><option key={x}>{x}</option>)}</select></label>
   <label>Start ({timezone})<input type="datetime-local" step="1" value={start} onChange={e=>{setStart(e.target.value);setStartChoice('');}}/></label>
   <label>End ({timezone})<input type="datetime-local" step="1" value={end} onChange={e=>{setEnd(e.target.value);setEndChoice('');}}/></label>
   {starts.length>1&&<label>Start occurrence<select value={startChoice} onChange={e=>setStartChoice(e.target.value)}><option value="">Choose occurrence</option>{starts.map(x=><option key={x.timestamp} value={x.timestamp}>{x.label}</option>)}</select></label>}
   {ends.length>1&&<label>End occurrence<select value={endChoice} onChange={e=>setEndChoice(e.target.value)}><option value="">Choose occurrence</option>{ends.map(x=><option key={x.timestamp} value={x.timestamp}>{x.label}</option>)}</select></label>}
   <label>Estimated loss (kWh, optional)<input type="number" min="0" step="any" value={loss} onChange={e=>setLoss(e.target.value)} placeholder="Unknown"/></label>
   {issue&&<label>Finding status<select value={status} onChange={e=>setStatus(e.target.value)}>{['Confirmed','Unreviewed','Dismissed'].map(x=><option key={x}>{x}</option>)}</select></label>}
  </div>
  {!issue&&<label>Initial comment (optional)<textarea maxLength={10000} value={comment} onChange={e=>setComment(e.target.value)}/></label>}
  <p>Your total stays unchanged. Available positive reporting irradiance distributes it over the event; when none is available, elapsed time is used. Blank loss is Unknown.</p>
  <button className="primary-btn" onClick={()=>void save()}>{busy?'Saving…':'Save finding'}</button></fieldset>
  {error&&<p role="alert">{error}</p>}
  {issue&&<FindingComments siteId={siteId} issueId={issue.id} origin="manual"/>}
 </div></div>;
}
