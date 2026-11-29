import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {harness,html,nodes,field,event,site} from './map-ui-harness.mjs';
const selected=h=>nodes(h.tree).filter(n=>n.props?.['data-site-id']&&n.props['aria-pressed']);
const equipmentRequests=h=>h.requests.filter(([url])=>url.startsWith('/api/equipment'));

test('ROC starts and remounts with no selected site or equipment request, including async site arrival',async()=>{
 for(const initial of [[],[site('a'),site('b')]]){
  const h=harness();try{
   h.render({sites:initial});await h.flush();h.render({sites:[site('a'),site('b')]});await h.flush();
   assert.equal(selected(h).length,0);assert.equal(equipmentRequests(h).length,0);
   assert.match(html(h.tree),/No site selected/);assert.match(html(h.tree),/>ROC<\/h1>/);
   assert.equal(h.engineCalls.filter(c=>c[0]==='update').at(-1)[3],null);
  }finally{h.dispose();}
 }
});

test('only deliberate pin/list interaction selects; filtering selection away never substitutes or restores it',async()=>{
 const h=harness();try{
 h.render({sites:[site('a'),site('b')]});await h.flush();
 h.pin('a');h.render();await h.flush();assert.equal(selected(h)[0].props['data-site-id'],'a');
 const before=equipmentRequests(h).length;
 field(h.tree,'Search sites').props.onChange(event('Site b'));h.render();await h.flush();
 assert.equal(selected(h).length,0);assert.equal(equipmentRequests(h).length,before);
 assert.match(html(h.tree),/No site selected/);
 field(h.tree,'Search sites').props.onChange(event(''));h.render();await h.flush();assert.equal(selected(h).length,0);
 nodes(h.tree).find(n=>n.props?.['data-site-id']==='b').props.onClick();h.render();await h.flush();
 assert.equal(selected(h)[0].props['data-site-id'],'b');assert.equal(equipmentRequests(h).length,before+1);
 }finally{h.dispose();}
});

test('painted circles are independent of shell button minimum sizes on all pointer types',()=>{
 const css=readFileSync('app/map-ui.css','utf8');
 // The painted dot must exist outside the phone-only media query. Browser QA
 // also checks computed geometry with the real shell's coarse-pointer rules.
 const beforeMedia=css.slice(0,css.indexOf('@media'));
 assert.match(beforeMedia,/\.sol-map-pin::after\{[^}]*width:16px;height:16px/);
 assert.match(beforeMedia,/\.sol-map-pin\[aria-pressed=true\]::after\{[^}]*width:21px;height:21px/);
 assert.match(beforeMedia,/\.sol-map-pin\{[^}]*width:44px;height:44px/);
});

test('desktop and mobile navigation call the view ROC without renaming the map view key',()=>{
 const page=readFileSync('app/page.tsx','utf8');
 assert.match(page,/map: "ROC"/);assert.match(page,/<span>01<\/span> ROC/);
 assert.match(page,/view === "map"/);
});
