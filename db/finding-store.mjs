import {randomUUID} from 'node:crypto';
const statuses=new Set(['Confirmed','Unreviewed','Dismissed']);
const types=new Set(['Underperformance','Outage','Data issue']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function text(value,max,label){if(typeof value!=='string'||!value.trim()||value.length>max)throw Error(`Provide ${label} (up to ${max} characters).`);return value.trim();}
function manual(row){return {...JSON.parse(row.payload_json),id:row.id,eventKey:`manual:${row.id}`,origin:'manual',version:row.version,createdAt:row.created_at,updatedAt:row.updated_at};}
function comment(row){return {id:row.id,parentId:row.parent_id,body:row.body,author:row.author,version:row.version,createdAt:row.created_at,editedAt:row.edited_at,removedAt:row.removed_at};}
export class FindingStore {
 constructor(database){this.database=database;}
 read(fn){return this.database.withSynchronousRead(fn);}
 site(tx,siteId){const site=tx.first('SELECT id,name FROM site_settings WHERE id=?',siteId);if(!site)throw Error('Site not found.');return site;}
 author(tx){const p=tx.first("SELECT first_name,last_name FROM user_settings WHERE id='primary-user'");return p?[p.first_name,p.last_name].filter(Boolean).join(' '):'Local Analyst';}
 mutate(siteId,input,operation){
  if(!uuid.test(input.requestId||''))throw Error('Provide a valid request identity.');
  const payload=JSON.stringify(input);
  return this.database.withSynchronousWrite(tx=>{
   this.site(tx,siteId);const receipt=tx.first('SELECT * FROM finding_requests WHERE site_id=? AND request_id=?',siteId,input.requestId);
   if(receipt){if(receipt.payload_json!==payload)throw Error('This request identity was already used with different input.');return JSON.parse(receipt.response_json);}
   const result=operation(tx);tx.run('INSERT INTO finding_requests(site_id,request_id,payload_json,response_json) VALUES (?,?,?,?)',siteId,input.requestId,payload,JSON.stringify(result));return result;
  });
 }
 listManual(siteId){return this.read(tx=>{this.site(tx,siteId);return tx.all('SELECT * FROM manual_findings WHERE site_id=? ORDER BY created_at,id',siteId).map(manual);});}
 getManual(siteId,id){return this.read(tx=>{const row=tx.first('SELECT * FROM manual_findings WHERE site_id=? AND id=?',siteId,id);if(!row)throw Error('Manual finding not found.');return manual(row);});}
 saveManual(siteId,input){return this.mutate(siteId,{action:'manual',...input},tx=>{
  const site=this.site(tx,siteId),previous=input.id?tx.first('SELECT * FROM manual_findings WHERE site_id=? AND id=?',siteId,input.id):null;
  if(input.id&&(!previous||previous.version!==input.version))throw Error('Finding changed. Reload before saving.');
  if(!types.has(input.type))throw Error('Choose a finding type.');
  const equipmentId=text(input.equipmentId,200,'equipment');
  const equipment=equipmentId==='@site'?{name:site.name,type:'site',external_id:''}:tx.first('SELECT name,type,external_id FROM equipment_assets WHERE site_id=? AND id=?',siteId,equipmentId);
  if(!equipment)throw Error('Equipment does not belong to this site.');
  const start=Date.parse(input.startDateTime),end=Date.parse(input.endDateTime);
  if(typeof input.startDateTime!=='string'||typeof input.endDateTime!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(input.startDateTime)||!/(Z|[+-]\d\d:\d\d)$/.test(input.endDateTime)||!Number.isFinite(start)||!(end>start))throw Error('Provide valid start and end instants, with end after start.');
  if(typeof input.timezone!=='string')throw Error('Provide a reporting timezone.');new Intl.DateTimeFormat('en',{timeZone:input.timezone}).format(0);
  const total=input.estimatedLossKwh;
  if(total!==null&&(typeof total!=='number'||!Number.isFinite(total)||total<0||total>1e15))throw Error('Estimated loss must be blank or a non-negative number up to 1,000,000,000,000,000 kWh.');
  const status=input.status??(previous?JSON.parse(previous.payload_json).status:'Confirmed');if(!statuses.has(status))throw Error('Choose a finding status.');
  const initial=input.initialComment==null||input.initialComment===''?'':text(input.initialComment,10000,'a comment');
  if(previous&&initial)throw Error('Post additional comments in the discussion.');
  const now=new Date().toISOString(),id=previous?.id||randomUUID();
  const payload={equipmentId,equipmentName:equipment.name,equipmentType:equipment.type,equipmentExternalId:equipment.external_id||'',type:input.type,name:`${input.type} · ${equipment.name}`,category:input.type==='Data issue'?'Data quality':'Performance',startDateTime:new Date(start).toISOString(),endDateTime:new Date(end).toISOString(),timezone:input.timezone,estimatedLossKwh:total,status};
  tx.run('INSERT INTO manual_findings(id,site_id,version,payload_json,created_at,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,payload_json=excluded.payload_json,updated_at=excluded.updated_at',id,siteId,(previous?.version||0)+1,JSON.stringify(payload),previous?.created_at||now,now);
  if(initial)this.insertComment(tx,siteId,`manual:${id}`,{body:initial},now);
  return manual(tx.first('SELECT * FROM manual_findings WHERE id=?',id));
 });}
 comments(siteId,key){return this.read(tx=>{this.site(tx,siteId);return tx.all('SELECT * FROM finding_comments WHERE site_id=? AND finding_key=? ORDER BY created_at,id',siteId,key).map(comment);});}
 insertComment(tx,siteId,key,input,now){
  const parentId=input.parentId??null;
  if(parentId&&!tx.first('SELECT id FROM finding_comments WHERE site_id=? AND finding_key=? AND id=?',siteId,key,parentId))throw Error('Reply target not found in this discussion.');
  const id=randomUUID(),body=text(input.body,10000,'a comment');
  tx.run('INSERT INTO finding_comments(id,site_id,finding_key,parent_id,body,author,version,created_at) VALUES (?,?,?,?,?,?,1,?)',id,siteId,key,parentId,body,this.author(tx),now);
  return comment(tx.first('SELECT * FROM finding_comments WHERE id=?',id));
 }
 // Automated targets must be resolved by the API against a retained saved finding;
 // a caller-supplied key is never an admission credential.
 saveComment(siteId,key,input,{automaticTargetVerified=false}={}){return this.mutate(siteId,{action:'comment',findingKey:key,...input},tx=>{
  if(key.startsWith('manual:')){if(!tx.first('SELECT id FROM manual_findings WHERE site_id=? AND id=?',siteId,key.slice(7)))throw Error('Manual finding not found.');}
  else if(!automaticTargetVerified)throw Error('Saved finding identity is required.');
  const now=new Date().toISOString();if(!input.id)return this.insertComment(tx,siteId,key,input,now);
  const previous=tx.first('SELECT * FROM finding_comments WHERE site_id=? AND finding_key=? AND id=?',siteId,key,input.id);
  if(!previous||previous.version!==input.version)throw Error('Comment changed. Reload before saving.');
  if(previous.removed_at)throw Error('This comment was removed.');
  const body=input.remove===true?null:text(input.body,10000,'a comment');
  tx.run('UPDATE finding_comments SET body=?,version=version+1,edited_at=?,removed_at=? WHERE id=?',body,input.remove===true?previous.edited_at:now,input.remove===true?now:null,input.id);
  return comment(tx.first('SELECT * FROM finding_comments WHERE id=?',input.id));
 });}
}
