import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSource} from './source-module.mjs';
import {model,site} from './map-ui-harness.mjs';

function engineHarness(){
 const calls=[],maps=[],markers=[],timers=new Map();let id=0;
 const element=tag=>({tagName:tag.toUpperCase(),children:[],textContent:'',style:{setProperty(...args){calls.push(['css',...args]);}},attributes:{},events:{},rect:{left:100,right:180,top:100,bottom:120,width:80,height:20},getBoundingClientRect(){return this.rect;},appendChild(child){this.children.push(child);return child;},setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,v){this.events[k]=v;},removeEventListener(k,v){if(this.events[k]===v)delete this.events[k];}});
 class FakeMap{constructor(options){this.options=options;this.handlers={};maps.push(this);calls.push(['new',options]);}on(event,fn){this.handlers[event]=fn;}off(event,fn){if(this.handlers[event]===fn)delete this.handlers[event];}addControl(...args){calls.push(['control',...args]);}fitBounds(...args){calls.push(['fit',...args]);}flyTo(...args){calls.push(['fly',...args]);}easeTo(...args){calls.push(['ease',...args]);}resize(){calls.push(['resize']);}remove(){calls.push(['remove']);}getSource(){return{setTiles:tiles=>calls.push(['tiles',tiles])};}triggerRepaint(){calls.push(['repaint']);}setStyle(s){calls.push(['style',s]);}}
 class FakeMarker{constructor(options){this.options=options;markers.push(this);}setLngLat(p){this.point=p;return this;}addTo(map){this.map=map;return this;}remove(){this.removed=true;}}
 class Bounds{constructor(){this.points=[];}extend(p){this.points.push(p);return this;}}
 const lib={Map:FakeMap,Marker:FakeMarker,LngLatBounds:Bounds,NavigationControl:class {}};
 const states=[],selected=[];
 const exports=loadSource('app/map-engine.ts',[],{...model,loadMapLibre:async()=>lib,document:{createElement:element},window:{matchMedia:()=>({matches:true})},ResizeObserver:class{observe(){}disconnect(){calls.push(['disconnect']);}},setTimeout:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id)},s=>s.replace("await import('maplibre-gl')","await loadMapLibre()"));
 return{...exports,calls,maps,markers,timers,states,selected,async start(){return exports.createMapEngine({clientWidth:1000,getBoundingClientRect:()=>({left:0,top:0,right:1000,bottom:800})},id=>selected.push(id),s=>states.push(s));}};
}

test('MapLibre engine uses a single globe/raster map and updates accessible pins in place',async()=>{
 const h=engineHarness(),engine=await h.start();try{
 assert.equal(h.maps.length,1);assert.equal(h.maps[0].options.style.projection.type,'globe');assert.equal(h.maps[0].options.style.sources.imagery.type,'raster');assert.match(h.maps[0].options.style.sources.imagery.tiles[0],/World_Imagery/);assert.match(h.maps[0].options.style.sources.imagery.attribution,/Esri/);assert.ok(h.maps[0].options.style.sky['atmosphere-blend']);
 engine.update([site('a'),site('b',{latitude:''})],{},'a');assert.equal(h.markers.length,1);assert.match(h.markers[0].options.element.attributes['aria-label'],/Site a: Unknown/);assert.equal(h.markers[0].options.element.attributes['aria-pressed'],'true');
 h.markers[0].options.element.events.click({stopPropagation(){}});assert.deepEqual(h.selected,['a']);
 engine.update([site('a')],{a:{status:'online'}},null);assert.equal(h.markers.length,1);assert.match(h.markers[0].options.element.attributes['aria-label'],/Online/);assert.equal(h.maps.length,1);
 engine.locate(site('a'));assert.equal(h.calls.find(c=>c[0]==='fly')[1].zoom,15);assert.equal(h.calls.find(c=>c[0]==='fly')[1].duration,0);
 engine.orbit();assert.equal(h.calls.find(c=>c[0]==='ease')[1].zoom,1.2);
 engine.update([],{},null);assert.equal(h.markers[0].removed,true);
 }finally{engine.destroy();}assert.equal(h.calls.filter(c=>c[0]==='remove').length,1);assert.equal(h.timers.size,0);
});

test('imagery errors remain explicit through idle; retry reloads same source and preserves camera',async()=>{
 const h=engineHarness(),engine=await h.start();try{
 h.maps[0].handlers.error({error:Error('tile failed')});h.maps[0].handlers.idle();assert.equal(h.states.at(-1),'tiles-error');
 engine.retry();assert.equal(h.states.at(-1),'loading');assert.equal(h.maps.length,1);assert.ok(h.calls.some(c=>c[0]==='tiles'));assert.equal(h.calls.filter(c=>['fit','fly','ease'].includes(c[0])).length,0);
 h.maps[0].handlers.idle();assert.equal(h.states.at(-1),'ready');
 h.maps[0].handlers.webglcontextlost();assert.equal(h.states.at(-1),'webgl-error');
 }finally{engine.destroy();}
});

test('state boundaries overlay imagery on the same globe, retry both sources, and pins align to viewport',async()=>{
 const h=engineHarness(),engine=await h.start();try{
 const style=h.maps[0].options.style;
 assert.match(style.sources.boundaries.tiles[0],/Reference\/World_Boundaries_and_Places/);
 assert.match(style.sources.boundaries.attribution,/Esri.*OpenStreetMap/);
 assert.equal(style.layers[0].id,'satellite');assert.equal(style.layers[1].source,'boundaries');
 engine.update([site('a')],{},null);
 assert.equal(h.markers[0].options.pitchAlignment,'viewport');assert.equal(h.markers[0].options.rotationAlignment,'viewport');
 engine.retry();assert.equal(h.calls.filter(c=>c[0]==='tiles').length,2);
 }finally{engine.destroy();}
});

const label=marker=>marker.options.element.children.find(child=>child.className==='sol-map-pin-label');

test('site labels belong to coordinate buttons, update names/status in place and leave the camera alone',async()=>{
 const h=engineHarness(),engine=await h.start();try{
 engine.update([site('a'),site('missing',{latitude:''})],{},null);
 const marker=h.markers[0],button=marker.options.element,name=label(marker);
 assert.ok(name,'visible site-name span exists');assert.equal(name.textContent,'Site a');assert.equal(name.attributes['aria-hidden'],'true');
 assert.equal(button.tagName,'BUTTON');assert.equal(button.type,'button');assert.equal(marker.options.anchor,'center');assert.equal(h.markers.length,1);
 engine.update([site('a',{name:'Renamed <solar>',longitude:'-79'})],{a:{status:'online'}},'a');
 assert.equal(h.markers.length,1);assert.equal(label(marker),name);assert.equal(name.textContent,'Renamed <solar>');assert.equal(marker.point[0],-79);
 assert.match(button.attributes['aria-label'],/Renamed <solar>: Online/);assert.equal(button.title,'Renamed <solar> · Online');
 button.events.click({stopPropagation(){}});assert.deepEqual(h.selected,['a']);
 assert.equal(h.calls.filter(c=>['fit','fly','ease'].includes(c[0])).length,0);
 engine.update([site('a',{latitude:null})],{},null);assert.equal(marker.removed,true);assert.deepEqual(Object.keys(button.events),[]);
 }finally{engine.destroy();}
});

test('dense labels suppress collisions, prioritise selection/hover/focus and reappear when separated',async()=>{
 const h=engineHarness(),engine=await h.start();try{
 engine.update([site('a'),site('b')],{},'b');
 const [a,b]=h.markers,ba=a.options.element,bb=b.options.element;
 assert.ok(label(a));assert.ok(label(b));
 assert.equal(label(a).style.visibility,'hidden');assert.equal(label(b).style.visibility,'visible');
 ba.events.mouseenter();assert.equal(label(a).style.visibility,'visible');assert.equal(label(b).style.visibility,'hidden');
 bb.events.focus();assert.equal(label(a).style.visibility,'hidden');assert.equal(label(b).style.visibility,'visible');
 bb.events.blur();ba.events.mouseleave();assert.equal(label(b).style.visibility,'visible');
 label(a).rect={left:300,right:380,top:100,bottom:120,width:80,height:20};h.maps[0].handlers.render();
 assert.equal(label(a).style.visibility,'visible');assert.equal(label(b).style.visibility,'visible');
 // A newly longer name or camera movement can collide again, without a new map.
 label(a).rect={...label(b).rect};engine.update([site('a',{name:'A longer site name'}),site('b')],{},'a');
 assert.equal(label(a).textContent,'A longer site name');assert.equal(label(b).style.visibility,'hidden');
 engine.update([site('b')],{},null);assert.equal(label(b).style.visibility,'visible');assert.equal(h.maps.length,1);
 assert.equal(h.calls.filter(c=>['fit','fly','ease'].includes(c[0])).length,0);
 }finally{engine.destroy();}
});

test('label listeners are scoped to each map and removed on filtering/destroy',async()=>{
 const h=engineHarness(),first=await h.start(),second=await h.start();try{
 first.update([site('a')],{},null);second.update([site('b')],{},null);
 assert.ok(h.maps[0].handlers.render);assert.ok(h.maps[1].handlers.render);
 const a=h.markers[0].options.element,b=h.markers[1].options.element;
 first.update([],{},null);assert.deepEqual(Object.keys(a.events),[]);
 const staleRender=h.maps[0].handlers.render;first.destroy();assert.equal(h.maps[0].handlers.render,undefined);
 assert.ok(h.maps[1].handlers.render);assert.ok(b.events.focus);staleRender();
 second.destroy();assert.deepEqual(Object.keys(b.events),[]);assert.equal(h.maps[1].handlers.render,undefined);assert.equal(h.timers.size,0);
 }finally{first.destroy();second.destroy();}
});

test('fit ignores unavailable coordinates and handles sites straddling the dateline',async()=>{
 const h=engineHarness(),engine=await h.start();try{
 engine.fit([site('missing',{latitude:null})]);assert.equal(h.calls.filter(c=>c[0]==='fit').length,0);
 engine.fit([site('a',{longitude:'179'}),site('b',{longitude:'-179'})]);const call=h.calls.find(c=>c[0]==='fit');assert.equal(Math.abs(call[1].points[0][0]-call[1].points[1][0]),2);assert.equal(call[2].duration,0);
 }finally{engine.destroy();}
});
