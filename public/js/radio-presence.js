/* Browser-tab presence bookkeeping. Storage and clock are explicit dependencies. */
const OSRS_RADIO_PRESENCE = (() => {
 const EXPIRY_MS=45000, HEARTBEAT_MS=15000;
 function updateBrowserTabPresence(enabled,storage,listenerTabsKey,listenerTabId,clock){
  try{
   const now=clock(),tabs=JSON.parse(storage.getItem(listenerTabsKey)||'{}');
   Object.keys(tabs).forEach(id=>{if(!Number.isFinite(Number(tabs[id]))||Number(tabs[id])<now-EXPIRY_MS)delete tabs[id];});
   if(enabled)tabs[listenerTabId]=now;else delete tabs[listenerTabId];
   storage.setItem(listenerTabsKey,JSON.stringify(tabs));
   return Object.keys(tabs).length>0;
  }catch(_){return !!enabled;}
 }
 function create({storage,locks,key,tabId,clientId,now=Date.now,send,beacon,onCount=()=>{}}){
  const prefix=key+':v2:'+clientId+':',ownKey=prefix+'tab:'+tabId,ackKey=prefix+'ack';
  let shared=!!(storage&&locks?.request&&typeof storage.key==='function'&&typeof AbortSignal!=='undefined'&&typeof AbortSignal.timeout==='function'),enabled=false,closed=false;
  function fresh(at,ttl){return Number.isFinite(at)&&now()-at>=0&&now()-at<ttl;}
  function registry(){
   const ids=new Set();
   try{
    // Keep the legacy map for already-open older clients. Independent per-tab
    // keys prevent lost registrations when two new tabs update concurrently.
    const tabs=JSON.parse(storage.getItem(key)||'{}');
    for(const [id,at] of Object.entries(tabs))if(fresh(Number(at),EXPIRY_MS))ids.add(id);
    const expired=[];
    for(let i=0;i<storage.length;i++){
     const k=storage.key(i);if(!k?.startsWith(prefix+'tab:'))continue;
     const at=Number(storage.getItem(k)),id=k.slice((prefix+'tab:').length);
     if(fresh(at,EXPIRY_MS))ids.add(id);
     else {ids.delete(id);if(now()-Math.abs(at)>EXPIRY_MS*3)expired.push(k);}
    }
    for(const k of expired)if(now()-Math.abs(Number(storage.getItem(k)))>EXPIRY_MS*3)storage.removeItem(k);
   }catch(_){shared=false;}
   // The current page's actual state takes precedence over an old map entry.
   if(enabled&&!closed)ids.add(tabId);else ids.delete(tabId);
   return ids;
  }
  function update(value){
   enabled=!!value;
   if(storage&&typeof storage.key==='function'){
    try{storage.setItem(ownKey,String(enabled?now():-Math.max(1,now())));}
    catch(_){shared=false;}
   }
   const legacy=updateBrowserTabPresence(enabled,storage,key,tabId,now);
   return shared?registry().size>0:legacy;
  }
  function acknowledged(){
   try{return JSON.parse(storage.getItem(ackKey)||'null');}
   catch(_){shared=false;return null;}
  }
  async function transmit(desired){
   try{
    const result=await send(desired);
    if(!result?.ok)return false;
    onCount(result.count);return true;
   }catch(_){return false;}
  }
  async function report(value){
   closed=false;
   const aggregate=update(value);
   if(!shared)return transmit(aggregate);
   let entered=false;
   try{
    return await locks.request(ackKey,{mode:'exclusive',signal:AbortSignal.timeout(12000)},async()=>{
     entered=true;if(closed)return false;
     const desired=registry().size>0;
     const previous=acknowledged();
     if(shared&&previous?.enabled===desired&&fresh(previous.at,HEARTBEAT_MS))return true;
     const at=now(),pending={pending:tabId+':'+at};
     if(shared){try{storage.setItem(ackKey,JSON.stringify(pending));}catch(_){shared=false;}}
     const success=await transmit(desired);
     // A pagehide beacon may have superseded this in-flight request.
     if(success&&shared&&!closed){
      try{if(JSON.stringify(acknowledged())===JSON.stringify(pending))storage.setItem(ackKey,JSON.stringify({enabled:desired,at}));}
      catch(_){shared=false;}
     }
     return success;
    });
   }catch(_){
    if(entered||closed)return false;
    shared=false;return transmit(updateBrowserTabPresence(enabled,storage,key,tabId,now));
   }
  }
  function release(){
   const wasEnabled=enabled;closed=true;
   const desired=update(false);
   if(shared){
    const previous=acknowledged();
    if(shared&&(desired||!wasEnabled)&&previous?.enabled===desired&&fresh(previous.at,HEARTBEAT_MS))return;
    // Do not cache a beacon as a confirmed HTTP response.
    try{storage.setItem(ackKey,JSON.stringify({invalidated:tabId+':'+now()}));}catch(_){}
   }
   try{beacon(desired);}catch(_){}
  }
  return Object.freeze({report,release,hasOther:()=>[...registry()].some(id=>id!==tabId)});
 }
 return Object.freeze({updateBrowserTabPresence,create});
})();
