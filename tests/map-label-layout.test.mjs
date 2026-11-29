import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import postcss from 'postcss';

// CSS contract tests complement the computed-browser rectangle probes. These
// deliberately inspect declarations, not a mock DOM pretending to do layout.
const css=postcss.parse(readFileSync('app/map-ui.css','utf8'));
function declarations(selector,phone=false){
 const result={};
 css.walkRules(rule=>{
  if(!rule.selectors.includes(selector))return;
  if(rule.parent.type==='atrule'&&(!phone||rule.parent.params!=='(max-width:760px)'))return;
  rule.walkDecls(decl=>{result[decl.prop]=decl.value;});
 });
 return result;
}

test('camera strip uses horizontal MapLibre controls and reserves distinct phone space',()=>{
 const group='.sol-map-stage .maplibregl-ctrl-bottom-left .maplibregl-ctrl-group';
 assert.equal(declarations(group).display,'flex');
 const nav=declarations(`${group} button`);
 for(const key of ['width','height','min-width','min-height'])assert.equal(nav[key],'var(--map-camera-size)');
 assert.equal(declarations('.sol-map-stage')['--map-camera-size'],'32px');
 const phone=declarations('.sol-map-stage',true);
 assert.equal(phone['--map-camera-size'],'44px');
 assert.equal(phone['--map-camera-top'],'640px');
 assert.equal(declarations('.sol-map-filters',true).top,'696px');
 assert.equal(declarations('.sol-map-map-message',true)['max-height'],'91px');
 assert.equal(declarations('.sol-map-map-message',true).overflow,'auto');
 assert.equal(declarations('.sol-map-camera-controls',true).top,'var(--map-camera-top)');
 assert.equal(declarations('.sol-map-stage .maplibregl-ctrl-bottom-left',true).top,'var(--map-camera-top)');
 assert.equal(declarations('.sol-map-camera-controls button',true).height,'44px');
 assert.equal(declarations('.sol-map-canvas').inset,'0');
 assert.equal(declarations('.sol-map-canvas').width,'100%');
});

test('labels are subdued noninteractive absolute children; phone hit target and paint stay independent',()=>{
 const label=declarations('.sol-map-stage .sol-map-pin-label');
 assert.equal(label.position,'absolute');assert.equal(label['pointer-events'],'none');
 assert.equal(label['font-size'],'10px');assert.equal(label['font-weight'],'400');
 assert.equal(label.left,'calc(50% + 15px)');assert.equal(label.top,'50%');
 assert.ok(label['text-shadow']);assert.ok(label.background);assert.equal(label['overflow-wrap'],'anywhere');
 const target=declarations('.sol-map-stage .sol-map-pin',true);
 for(const key of ['width','height','min-width','min-height'])assert.equal(target[key],'44px');
 assert.equal(target.background,'transparent');
 const paint=declarations('.sol-map-stage .sol-map-pin::after',true);
 assert.equal(paint.width,'16px');assert.equal(paint.height,'16px');assert.equal(paint['pointer-events'],'none');
 const selected=declarations('.sol-map-stage .sol-map-pin[aria-pressed=true]::after',true);
 assert.equal(selected.width,'21px');assert.equal(selected.height,'21px');
});
