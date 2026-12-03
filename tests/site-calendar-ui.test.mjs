import test from 'node:test';
import assert from 'node:assert/strict';
import {harness,nodes,html,loadSource,noop,finding} from './outage-only-ui-harness.mjs';
import {createVcomClient,discoverVcom} from '../selfhost/vcom-provider.mjs';
const time=loadSource('app/telemetry-time.ts'),reviewTime=loadSource('app/issue-review-time.ts',[],time),review=loadSource('app/issue-review.ts');

test('review dialog loads the site calendar and preserves either DST-fold instant while editing',async()=>{
 const state={...review.blankReview(finding('fold')),status:'Confirmed',resolution:'Resolved',resolvedAt:'2026-11-01T09:30:00.123Z',resolutionNote:'Known occurrence'};
 const h=harness('app/IssueReviewDialog.tsx',{}, {...reviewTime,document:{body:{style:{overflow:''}},activeElement:null},window:{addEventListener:noop,removeEventListener:noop},fetch:async()=>Response.json({timezone:'America/Los_Angeles',siteTimezone:{status:'resolved'},review:{version:2,state},issueEndDateTime:'2026-11-01T10:00:00Z',audit:[]})});
 const props={siteId:'site',runId:'retained',issueId:'fold',onClose:noop,onSaved:noop};h.render(props);await h.flush();let tree=h.render(props);
 assert.equal(h.state.state.resolvedAt,'2026-11-01T09:30:00.123Z');assert.equal(h.state.resolvedLocal,'2026-11-01T01:30:00.123');assert.match(html(tree),/America\/Los_Angeles/);
 nodes(tree).find(n=>n.type==='input'&&n.props.type==='datetime-local').props.onChange({target:{value:'2026-11-01T01:30'}});tree=h.render(props);assert.equal(h.state.state.resolvedAt,'');
 const occurrence=nodes(tree).find(n=>n.type==='select'&&html(n).includes('Choose an occurrence'));
 for(const timestamp of ['2026-11-01T08:30:00.000Z','2026-11-01T09:30:00.000Z']){occurrence.props.onChange({target:{value:timestamp}});h.render(props);assert.equal(h.state.state.resolvedAt,timestamp);}
 tree=h.render(props);nodes(tree).find(n=>n.type==='input'&&n.props.type==='datetime-local').props.onChange({target:{value:'2026-03-08T02:30'}});tree=h.render(props);assert.equal(h.state.state.resolvedAt,'');assert.match(html(tree),/does not exist/);h.dispose();
});

test('unresolved review location displays retained history with an explicit historical-calendar notice',async()=>{
 const h=harness('app/IssueReviewDialog.tsx',{}, {...reviewTime,document:{body:{style:{overflow:''}},activeElement:null},window:{addEventListener:noop,removeEventListener:noop},fetch:async()=>Response.json({timezone:'UTC',siteTimezone:{status:'unresolved',reason:'Save the exact site location.'},review:{version:1,state:review.blankReview(finding('fold'))},issueEndDateTime:'2026-11-01T10:00:00Z',audit:[]})});
 const props={siteId:'site',runId:'retained',issueId:'old',onClose:noop,onSaved:noop};h.render(props);await h.flush();const tree=h.render(props);assert.match(html(tree),/Retained review shown in UTC/);assert.equal(nodes(tree).find(n=>n.type==='select'&&html(n).includes('<option>Resolved</option>')).props.disabled,true);h.dispose();
});

function providerClient(timezone){
 return createVcomClient({auth:{mode:'basic',apiKey:'synthetic',username:'synthetic',password:'synthetic'},minSpacingMs:0,fetchImpl:async url=>Response.json({data:new URL(url).pathname.endsWith('/systems/sys')?{name:'Synthetic',...(timezone==null?{}:{timezone:{name:timezone}})}:[]})});
}
for(const [provider,fallback,expected] of [['America/Chicago','America/Los_Angeles','America/Chicago'],[null,'America/Los_Angeles','America/Los_Angeles']])test(`VCOM preserves source IANA ${provider??'or falls back to site'}`,async()=>{
 const result=await discoverVcom({client:providerClient(provider),systemKey:'sys',fallbackTimezone:fallback});assert.equal(result.timezone,expected);
});
test('VCOM refuses missing or invalid source timezone without a resolved-site fallback',async()=>{
 await assert.rejects(discoverVcom({client:providerClient(null),systemKey:'sys'}),/timezone/i);
 await assert.rejects(discoverVcom({client:providerClient('Not/AZone'),systemKey:'sys',fallbackTimezone:'America/Los_Angeles'}),/timezone/i);
});
