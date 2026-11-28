import {findingStore} from '../manual-findings/service';
import {reviewContext} from '../issue-reviews/service';
export const dynamic='force-dynamic';
const respond=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
async function target(siteId:string,issueId:string,runId:string,origin:string){
 if(origin==='manual')return {key:findingStore().getManual(siteId,issueId).eventKey,automaticTargetVerified:false};
 const {eventKey}=await reviewContext(siteId,runId,issueId);
 if(typeof eventKey!=='string'||!eventKey)throw Error('This finding has no durable identity.');
 return {key:eventKey,automaticTargetVerified:true};
}
export async function GET(request:Request){try{
 const q=new URL(request.url).searchParams,siteId=q.get('siteId')||'';
 const {key}=await target(siteId,q.get('issueId')||'',q.get('runId')||'',q.get('origin')||'');
 return respond({comments:findingStore().comments(siteId,key)});
}catch(error){return respond({error:error instanceof Error?error.message:'Unable to load comments.'},404);}}
export async function POST(request:Request){try{
 const text=await request.text();if(text.length>32000)throw Error('Comment request is too large.');
 const p=JSON.parse(text),resolved=await target(p.siteId,p.issueId,p.runId,p.origin);
 const comment=findingStore().saveComment(p.siteId,resolved.key,{requestId:p.requestId,id:p.id,version:p.version,parentId:p.parentId,body:p.body,remove:p.remove},resolved);
 return respond({comment,comments:findingStore().comments(p.siteId,resolved.key)});
}catch(error){return respond({error:error instanceof Error?error.message:'Unable to save comment.'},409);}}
