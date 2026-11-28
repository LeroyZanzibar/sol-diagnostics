"use client";
import {useEffect,useRef,useState} from 'react';
import {reviewOperationId} from './review-groups';
type Comment={id:string;parentId:string|null;body:string|null;author:string;version:number;createdAt:string;editedAt:string|null;removedAt:string|null};
export default function FindingComments({siteId,issueId,runId='',origin='automatic'}:{siteId:string;issueId:string;runId?:string;origin?:string}){
 const [comments,setComments]=useState<Comment[]>([]),[body,setBody]=useState(''),[parentId,setParentId]=useState<string|null>(null),[editing,setEditing]=useState<Comment|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef(false),retry=useRef<{payload:string;requestId:string}|null>(null),mounted=useRef(true),input=useRef<HTMLTextAreaElement>(null);
 const query=new URLSearchParams({siteId,issueId,runId,origin}).toString();
 async function read(signal?:AbortSignal){const r=await fetch(`/api/finding-comments?${query}`,{signal,cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error);return d.comments as Comment[];}
 useEffect(()=>{mounted.current=true;const c=new AbortController();setComments([]);void read(c.signal).then(rows=>{if(!c.signal.aborted)setComments(rows);}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>{mounted.current=false;c.abort();};},[query]);
 async function save(remove?:Comment){
  if(pending.current)return;pending.current=true;setBusy(true);setError('');
  try{
   const data={siteId,issueId,runId,origin,...(remove?{id:remove.id,version:remove.version,remove:true}:editing?{id:editing.id,version:editing.version,body}:{parentId,body})};
   const payload=JSON.stringify(data);if(retry.current?.payload!==payload)retry.current={payload,requestId:reviewOperationId()};
   const r=await fetch('/api/finding-comments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,requestId:retry.current.requestId})}),d=await r.json();if(!r.ok)throw Error(d.error);
   const rows=await read();if(!mounted.current)return;setComments(rows);setBody('');setParentId(null);setEditing(null);retry.current=null;
  }catch(e){if(mounted.current)setError(e instanceof Error?e.message:'Unable to save comment.');}finally{pending.current=false;if(mounted.current)setBusy(false);}
 }
 function begin(c:Comment,edit:boolean){setEditing(edit?c:null);setParentId(edit?null:c.id);setBody(edit?c.body||'':'');input.current?.focus();}
 // Flattened parent labels keep arbitrary-depth replies accessible without an
 // unbounded recursive DOM or deleting descendants when a parent is removed.
 return <section className="finding-comments" aria-label="Comments"><h3>Comments</h3>
  {!comments.length&&<p>No comments yet.</p>}
  {comments.map(c=><article key={c.id} className={c.parentId?'comment-reply':''}>
   <header><strong>{c.author}</strong><small>{new Date(c.createdAt).toLocaleString()}{c.editedAt?' · Edited':''}</small></header>
   {c.parentId&&<small>Reply to {comments.find(p=>p.id===c.parentId)?.author||'earlier comment'}</small>}
   <p className="preserve-notes">{c.removedAt?'Comment removed':c.body}</p>
   <div><button className="secondary-btn" disabled={busy} onClick={()=>begin(c,false)}>Reply</button>{!c.removedAt&&<><button className="secondary-btn" disabled={busy} onClick={()=>begin(c,true)}>Edit comment</button><button className="secondary-btn" disabled={busy} onClick={()=>void save(c)}>Remove comment</button></>}</div>
  </article>)}
  <fieldset disabled={busy}><label>{editing?'Edit comment':parentId?'Reply':'Add comment'}<textarea ref={input} maxLength={10000} value={body} onChange={e=>setBody(e.target.value)}/></label>
  {(editing||parentId)&&<button className="secondary-btn" onClick={()=>{setEditing(null);setParentId(null);setBody('');}}>Cancel reply or edit</button>}
  <button className="primary-btn" disabled={!body.trim()} onClick={()=>void save()}>{busy?'Saving…':editing?'Save comment':'Post comment'}</button></fieldset>
  {error&&<p role="alert">{error} <button className="secondary-btn" disabled={busy} onClick={()=>void read().then(rows=>{setComments(rows);setError('');}).catch(e=>setError(e.message))}>Reload comments</button></p>}
 </section>;
}
