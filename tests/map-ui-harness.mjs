import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {loadSource} from './source-module.mjs';
export const nodes=tree=>Array.isArray(tree)?tree.flatMap(nodes):!tree||typeof tree!=='object'?[]:[tree,...nodes(tree.props?.children)];
export const html=tree=>renderToStaticMarkup(tree);
export const button=(tree,label)=>nodes(tree).find(n=>n.type==='button'&&(n.props['aria-label']===label||html(n).replace(/<[^>]*>/g,'')===label));
export const field=(tree,label)=>nodes(tree).find(n=>['input','select'].includes(n.type)&&n.props['aria-label']===label);
export const event=value=>({target:{value},preventDefault(){},stopPropagation(){}});
export const settle=async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));};
export const regions=loadSource('app/map-regions.ts',[],loadSource('app/map-subdivisions.ts'));
export const model=loadSource('app/map-model.ts',[],regions);
export const site=(id,more={})=>({id,name:`Site ${id}`,city:'',country:'US',state:'NC',latitude:'35',longitude:'-80',...more});
export const asset=(id,type,parentId=null,siteId='a',more={})=>({id,siteId,type,parentId,name:id,externalId:id,acRatedCapacityKw:'100',moduleRatedCapacityW:'450',quantity:250,...more});
export const equipment=(siteId='a')=>[asset('meter','revenue_meter',null,siteId),asset('tx','transformer','meter',siteId),asset('inv','inverter','tx',siteId),asset('modules','module_group','inv',siteId),asset('direct','inverter','meter',siteId),asset('direct-modules','module_group','direct',siteId),asset('sensor','weather_sensor',null,siteId)];
export const monitorRecord=(id,status='online')=>({siteId:id,status,lastCheckAt:'2026-11-27T17:00:00Z',evidenceAt:'2026-11-27T16:45:00Z',coverage:true,reason:'saved evidence',identity:'saved',systemKey:id,lastAttemptAt:null,lastAttemptStatus:null});
export function harness({phone=false,fetch,modelOnly=false,mapFails=false}={}){
 let current,cursor=0,dirty=false,tree,props;const frames=new Map(),queue=new Set(),dom=new Map(),requests=[],timers=new Map();let timerId=0;
 const listeners=new Map();
 const doc={activeElement:null,visibilityState:'visible',addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn);},removeEventListener(type,fn){listeners.get(type)?.delete(fn);}};const engineCalls=[];let onPin=null,onMapState=null;
 const engine={update(...args){engineCalls.push(['update',...args]);},fit(...args){engineCalls.push(['fit',...args]);},locate(...args){engineCalls.push(['locate',...args]);},orbit(){engineCalls.push(['orbit']);},retry(){engineCalls.push(['retry']);},destroy(){engineCalls.push(['destroy']);}};
 const slot=init=>{const i=cursor++;return current.slots[i]??(current.slots[i]=init());};
 const memo=(fn,deps)=>{const s=slot(()=>({}));if(!s.deps||!deps||deps.some((d,i)=>d!==s.deps[i])){s.value=fn();s.deps=deps;}return s.value;};
 const hooks={useState(init){const s=slot(()=>({value:typeof init==='function'?init():init}));return [s.value,next=>{const value=typeof next==='function'?next(s.value):next;if(value!==s.value){s.value=value;dirty=true;}}];},useRef(init){return slot(()=>({current:init}));},useMemo:memo,useEffect(fn,deps){const s=slot(()=>({}));if(!s.deps||!deps||deps.some((d,i)=>d!==s.deps[i])){s.deps=deps;s.fn=fn;queue.add(s);}}};
 const bindings={React,...hooks,...regions,...model,AbortController,Error,document:doc,window:{matchMedia:()=>({matches:phone})},requestAnimationFrame:fn=>fn(),setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timers.delete(id),fetch:async(url,options)=>{requests.push([url,options]);if(fetch)return fetch(url,options);return url.startsWith('/api/equipment')?Response.json({equipment:equipment(new URL(url,'http://local').searchParams.get('siteId')),verified:false}):Response.json({available:true,sourceUpdatedAt:'2026-11-27T17:00:00Z',error:null,sites:[monitorRecord('a'),monitorRecord('b','offline')]});},createMapEngine:async(container,select,state)=>{engineCalls.push(['create',container]);onPin=select;onMapState=state;if(mapFails)throw new Error('No WebGL');state('ready');return engine;}};
 const client=loadSource('app/map-client.ts',[],bindings);
 const array=loadSource('app/map-array-model.tsx',[],bindings).default;
 const root=modelOnly?array:loadSource('app/SiteMap.tsx',[],{...bindings,...client,MapArrayModel:array}).default;
 const seenFrames=new Set();
 function renderNode(n,path='root'){
  if(Array.isArray(n))return n.map((c,i)=>renderNode(c,`${path}.${c?.key??i}`));
  if(!n||typeof n!=='object')return n;
  if(n.type===React.Fragment)return renderNode(n.props.children,`${path}.f`);
  if(typeof n.type==='function'){seenFrames.add(path);current=frames.get(path)??{slots:[]};frames.set(path,current);cursor=0;return renderNode(n.type(n.props),`${path}.c`);}
  const host=dom.get(path)??{path,focus(){doc.activeElement=this;},clientWidth:1000};host.props=n.props;dom.set(path,host);
  if(n.props.ref&&typeof n.props.ref==='object')n.props.ref.current=host;
  return React.createElement(n.type,{...n.props,key:n.key??path,children:renderNode(n.props.children,`${path}.h`)});
 }
 const h={requests,engineCalls,document:doc,dom,timers,listeners,get tree(){return tree;},pin:id=>onPin(id),mapState:s=>onMapState(s),
 visibility(state){doc.visibilityState=state;for(const fn of listeners.get('visibilitychange')??[])fn();},
 fire(ms){const entry=[...timers].find(([,t])=>t.ms===ms);if(!entry)throw new Error(`No ${ms}ms timer`);timers.delete(entry[0]);entry[1].fn();},
 render(next=props){props=next??{};dirty=false;seenFrames.clear();tree=renderNode(React.createElement(root,props));for(const [path,frame]of frames)if(!seenFrames.has(path)){for(const s of frame.slots){s.cleanup?.();queue.delete(s);}frames.delete(path);}return tree;},
 async flush(){for(let i=0;i<20;i++){for(const s of [...queue]){queue.delete(s);s.cleanup?.();s.cleanup=s.fn();}await settle();if(dirty)h.render();if(!queue.size&&!dirty)break;}return tree;},
 dispose(){for(const frame of frames.values())for(const s of frame.slots)s.cleanup?.();},
 };
 return h;
}
