/* Only explicitly public GET data may be shared across same-origin tabs.
 * Never route authentication, chat, individual radio state or POSTs through this module. */
(() => {
 'use strict';
 const rules=Object.freeze({
  '/api/header-announcements':{ttl:()=>12000,valid:d=>d&&typeof d.announcements==='object'&&d.announcements!==null},
  '/api/wom/name-changes':{ttl:()=>60000,valid:Array.isArray},
  '/api/wom/activity':{ttl:()=>60000,valid:Array.isArray},
  '/api/discord/events?limit=50':{ttl:()=>30000,valid:d=>Array.isArray(d?.events)},
  '/api/discord/calendar':{ttl:()=>60000,valid:d=>Array.isArray(d?.events)},
  '/api/boss-week':{ttl:d=>d.round?.phase==='active'?15000:60000,valid:d=>d&&Object.hasOwn(d,'round')&&(d.round===null||typeof d.round==='object')}
 });
 const prefix='mennica-public-read:v1:', MAX_CHARS=524288;
 function create({storage=null,locks=null,fetcher=(...args)=>fetch(...args),now=Date.now}={}) {
  const memory=new Map(),pending=new Map();
  let sharedStorage=storage;
  const key=path=>prefix+path;
  function read(path){
   if(sharedStorage){
    try{
     const raw=sharedStorage.getItem(key(path));
     return raw===null?null:JSON.parse(raw);
    }catch(_){sharedStorage=null;}
   }
   return memory.get(path)||null;
  }
  function write(path,record){
   memory.set(path,record);
   if(sharedStorage){
    try{const raw=JSON.stringify(record);if(raw.length>MAX_CHARS){sharedStorage.removeItem(key(path));return;}sharedStorage.setItem(key(path),raw);}
    catch(_){sharedStorage=null;}
   }
  }
  function fresh(path,record){
   if(!record||!rules[path].valid(record.data)||!Number.isFinite(record.at))return false;
   const age=now()-record.at;
   return age>=0&&age<rules[path].ttl(record.data);
  }
  function invalidate(path){
   if(!Object.hasOwn(rules,path))return;
   // A concurrent pre-mutation GET must not replace this invalidation with stale data.
   write(path,{invalidated:now().toString(36)+':'+Math.random().toString(36)});
  }
  async function get(path,{force=false}={}){
   if(!Object.hasOwn(rules,path))throw new Error('Public read not allowed');
   const existing=pending.get(path);
   if(existing)return existing;
   const first=read(path);
   if(!force&&fresh(path,first))return first.data;
   const load=async()=>{
    const entry=read(path);
    if(!force&&fresh(path,entry))return entry.data;
    const controller=typeof AbortController==='function'?new AbortController():null;
    const timer=controller?setTimeout(()=>controller.abort(),10000):null;
    try{
     const response=await fetcher(path,{method:'GET',credentials:'omit',cache:'no-store',headers:{Accept:'application/json'},...(controller?{signal:controller.signal}:{})});
     if(!response.ok)throw new Error('HTTP '+response.status);
     const data=await response.json();
     if(!rules[path].valid(data))throw new Error('Invalid public read');
     const latest=read(path);
     if(!latest?.invalidated||latest.invalidated===entry?.invalidated)write(path,{at:now(),data});
     return data;
    }finally{if(timer!==null)clearTimeout(timer);}
   };
   const run=async()=>{
    if(!sharedStorage||!locks||typeof locks.request!=='function')return load();
    // Exactly one tab fetches a stale public key; the next tab rechecks the
    // shared cache under the lock. A frozen/unavailable peer cannot block forever.
    const controller=typeof AbortController==='function'?new AbortController():null;
    const timer=controller?setTimeout(()=>controller.abort(),12000):null;
    let entered=false;
    try{
     const options={mode:'exclusive',...(controller?{signal:controller.signal}:{})};
     return await locks.request(key(path),options,()=>{entered=true;return load();});
    }catch(error){if(entered)throw error;return load();}
    finally{if(timer!==null)clearTimeout(timer);}
   };
   const task=run().finally(()=>pending.delete(path));
   pending.set(path,task);
   return task;
  }
  return Object.freeze({get,invalidate});
 }
 let storage=null,locks=null;
 try{storage=window.localStorage;}catch(_){}
 try{locks=window.navigator?.locks;}catch(_){}
 window.OSRS_PUBLIC_READS=Object.freeze({create,...create({storage,locks})});
})();
