import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {monthlyFixture} from './selfhost/monthly-fixture.mjs';
import {seedMonthlyLossRun,monthlyLossIssues,lossRequest} from './selfhost/monthly-confirmed-loss-fixture.mjs';
import {harness,nodes,html,loadSource,noop,home} from './outage-only-ui-harness.mjs';
const time=loadSource('app/telemetry-time.ts'),rt=loadSource('app/issue-review-time.ts',[],time);
function dialog(detail,context=[],post=noop){
 const h=harness('app/IssueReviewDialog.tsx',{}, {...rt,document:{body:{style:{overflow:''}},activeElement:null},window:{addEventListener:noop,removeEventListener:noop},fetch:async(_url,options)=>{if(options?.method==='POST'){await post(JSON.parse(options.body));return Response.json({});}return Response.json(detail);}});
 const props={siteId:'site',runId:'monthly-current',issueId:detail.review.state.issue.id||'january',name:'Review',onClose:noop,onSaved:noop,maintenanceContext:context};return {h,props};
}
const resolution=tree=>nodes(tree).find(n=>n.type==='select'&&html(n).includes('<option>Resolved</option>'));
const date=tree=>nodes(tree).find(n=>n.type==='input'&&n.props.type==='datetime-local');
for(const zone of ['America/New_York','America/Los_Angeles'])test(`retained UTC defaults and unchanged saves preserve instants in ${zone}`,async t=>{
 const f=await monthlyFixture(t);
 const ends=['2026-01-10T10:00:00','2026-11-01T01:30:00','2026-03-08T02:30:00','2026-11-01T09:30:45.123Z','2026-11-01T01:30:45.123-08:00','2026-06-08T17:23:45.123'];
 const issues=ends.map((end,i)=>({...monthlyLossIssues()[0],id:`legacy-${i}`,startDateTime:`2026-01-01T00:0${i}:00Z`,timezone:'UTC',endDateTime:end}));
 await seedMonthlyLossRun(f,{issues});await f.start();
 await lossRequest(f,'/api/site-settings',{method:'PUT',body:{id:f.siteId,name:'Synthetic',country:'US',latitude:zone==='America/New_York'?'40.7':'44.94',longitude:zone==='America/New_York'?'-74':'-123.03',zip:''}});
 const objects=()=>Object.fromEntries(readdirSync(f.directory+'/objects').sort().map(name=>[name,readFileSync(f.directory+'/objects/'+name,'base64')]));
 const before=objects();
 for(const issue of issues){
  const path=`/api/issue-reviews?siteId=${f.siteId}&runId=monthly-current&issueId=${issue.id}`;
  const detail=await lossRequest(f,path);assert.equal(detail.issueTimezone,'UTC');assert.equal(detail.timezone,zone);
  const expected=new Date(issue.endDateTime.includes('Z')||issue.endDateTime.includes('-08:00')?issue.endDateTime:issue.endDateTime+'Z').toISOString();
  let posted;
  const {h,props}=dialog(detail,[],p=>(posted=lossRequest(f,'/api/issue-reviews',{body:{...p,siteId:f.siteId,issueId:issue.id}})));t.after(()=>h.dispose());
  h.render(props);await h.flush();let tree=h.render(props);assert.equal(resolution(tree).props.disabled,false);resolution(tree).props.onChange({target:{value:'Resolved'}});tree=h.render(props);
  assert.equal(h.state.state.resolvedAt,expected);assert.equal(date(tree).props.value,rt.resolutionLocalTime(expected,zone));
  const reason=nodes(tree).find(n=>n.type==='select'&&html(n).includes('Choose a reason'));reason.props.onChange({target:{value:'Returned to normal operation'}});tree=h.render(props);
  nodes(tree).find(n=>n.type==='button'&&html(n).includes('Save review')).props.onClick();assert.ok(posted);await posted;await h.flush();
  const saved=await lossRequest(f,path);assert.equal(saved.review.state.resolvedAt,expected);assert.equal(saved.audit.length,1);
  date(tree).props.onChange({target:{value:'2026-11-01T01:30'}});tree=h.render(props);assert.equal(h.state.state.resolvedAt,'');assert.match(html(tree),/occurs twice/);
  date(tree).props.onChange({target:{value:'2026-03-08T02:30'}});tree=h.render(props);assert.equal(h.state.state.resolvedAt,'');assert.match(html(tree),/does not exist/);
 }
 assert.deepEqual(objects(),before);
});

test('ambiguous, nonexistent and unknown original calendars fail closed, explicit instants do not',async t=>{
 for(const [source,end] of [['America/New_York','2026-11-01T01:30'],['America/New_York','2026-03-08T02:30'],['America/Los_Angeles','2026-11-01T01:30'],['America/Los_Angeles','2026-03-08T02:30'],['','2026-01-10T10:00'],['Invalid/Zone','2026-01-10T10:00']]){
  assert.equal(rt.issueResolutionTime(end,source),'');
  const state=loadSource('app/issue-review.ts').blankReview(monthlyLossIssues()[0]);
  const {h,props}=dialog({timezone:'America/Los_Angeles',issueTimezone:source,issueEndDateTime:end,review:{version:0,state},audit:[]});t.after(()=>h.dispose());h.render(props);await h.flush();const tree=h.render(props);
  assert.equal(resolution(tree).props.disabled,true);assert.match(html(tree),/original timezone provenance/);assert.match(html(tree),/Review history/);
 }
 assert.equal(rt.issueResolutionTime('2026-11-01T01:30:45.123-04:00',''),'2026-11-01T05:30:45.123Z');
});

test('maintenance context projects current calendar and preserves recorded provenance and rows',async t=>{
 const f=await monthlyFixture(t);await seedMonthlyLossRun(f);await f.start();
 const id=randomUUID();await f.request('/api/maintenance-windows',{siteId:f.siteId,id,baseVersion:0,changeId:randomUUID(),state:{title:'Retained',notes:'Immutable',startAt:'2026-01-15T17:00:00Z',endAt:'2026-01-15T18:00:00Z',wholeSite:true,equipmentIds:[],archived:false}});
 const initial=await f.request('/api/maintenance-windows?siteId='+f.siteId+'&id='+id);
 await lossRequest(f,'/api/site-settings',{method:'PUT',body:{id:f.siteId,name:'Moved',country:'US',latitude:'44.94',longitude:'-123.03',zip:''}});
 for(const unresolved of [false,true]){
  if(unresolved)await lossRequest(f,'/api/site-settings',{method:'PUT',body:{id:f.siteId,name:'Unknown',country:'US',latitude:'',longitude:'',zip:''}});
  const windows=await f.request('/api/maintenance-windows?siteId='+f.siteId+'&id='+id),detail=await lossRequest(f,`/api/issue-reviews?siteId=${f.siteId}&runId=monthly-current&issueId=january`);
  assert.deepEqual(windows.windows,initial.windows);assert.deepEqual(windows.audit,initial.audit);
  const {h,props}=dialog(detail,[{window:windows.windows[0],coverage:'full'}]);t.after(()=>h.dispose());h.render(props);await h.flush();const tree=h.render(props),section=nodes(tree).find(n=>n.type==='section'&&html(n).includes('Full maintenance coverage'));
  assert.match(html(section),unresolved?/12:00 GMT-5.*13:00 GMT-5/:/9:00 GMT-8.*10:00 GMT-8/);assert.match(html(section),/Recorded calendar: America\/New_York/);
  if(unresolved)assert.match(html(section),/current site calendar is unresolved/);else assert.equal(windows.timezone,detail.timezone);
 }
});

test('saving active site settings reloads maintenance even when site ID is unchanged',async()=>{
 let reloads=0;
 const h=home({view:'settings',settingsSiteId:'site',form:{id:'site',name:'Moved'}},{useMaintenanceWindows:()=>({windows:[],retrievedAt:'now',error:'',reload:()=>reloads++}),fetch:async()=>Response.json({site:{id:'site',name:'Moved'}})});
 try{const tree=h.render();await nodes(tree).find(n=>n.type==='form'&&n.props.className==='settings-form panel').props.onSubmit({preventDefault:noop});assert.equal(reloads,1);}finally{h.dispose();}
});
