/* RuneLite playback telemetry. Local samples are cheap; HTTP reports are event-driven
 * with a 15-second playing heartbeat. The coordinator owns all timers. */
const OSRS_RADIO_TELEMETRY = (() => {
 const HEARTBEAT_MS=15000, JUMP_SECONDS=2.5;
 function create({now=Date.now}={}) {
  let last=null,inFlight=false,failures=0,retryAt=0,generation=0;
  function reset(){last=null;generation++;}
  function report({player,track,playingState,send,enabled=true,allowPause=()=>true}) {
   if(!enabled){reset();return false;}
   if(!player||!track?.video_id||inFlight)return false;
   try {
    const at=now();
    if(at<retryAt)return false;
    const id=player.getVideoData()?.video_id,startedAt=Number(track.started_at);
    if(id!==track.video_id||!Number.isSafeInteger(startedAt)||startedAt<=0)return false;
    const duration=player.getDuration(),currentTime=player.getCurrentTime();
    const playing=player.getPlayerState()===playingState();
    if(!Number.isFinite(duration)||duration<=0||duration>86400||!Number.isFinite(currentTime)||currentTime<0||currentTime>duration+5)return false;
    const key=id+':'+startedAt, same=last?.key===key;
    // Global progress must not be overwritten by a disabled tab or by a
    // locally paused tab while other listeners are known to be active.
    if(!playing&&(!same||!last.playing))return false;
    if(!playing&&!allowPause()){reset();return false;}
    if(playing&&same&&last.playing) {
     const elapsed=Math.max(0,at-last.at);
     const expected=Math.min(last.duration,last.currentTime+elapsed/1000);
     const jumped=Math.abs(currentTime-expected)>=JUMP_SECONDS||Math.abs(duration-last.duration)>=0.5;
     if(at-(last.heartbeatAt??last.at)<HEARTBEAT_MS&&(!jumped||elapsed<1000))return false;
    }
    const sample={key,at,duration,currentTime,playing},requestGeneration=generation;
    const failed=()=>{
     failures=Math.min(4,failures+1);
     retryAt=now()+Math.min(60000,5000*2**(failures-1));
    };
    inFlight=true;
    try {
     const sent=send('/api/radio/plugin/track-progress',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({videoId:id,startedAt,duration,currentTime,playing}),
      cache:'no-store',keepalive:true
     });
     Promise.resolve(sent).then(response=>{
      if(response?.ok===false){failed();return;}
      if(requestGeneration===generation&&!response?.discarded)last={...sample,heartbeatAt:Number.isFinite(response?.sharedAt)?response.sharedAt:sample.at};
      failures=0;retryAt=0;
     },failed).finally(()=>{inFlight=false;});
     return true;
    } catch(_) {
     failed();inFlight=false;return false;
    }
   } catch(_) {return false;}
  }
  return Object.freeze({report,reset});
 }
 // One successful playing sample per origin/browser identity and interval.
 // Ownership is effectively a short lease on a successful report, not a
 // persistent leader. Other tabs can take over at the exact shared deadline.
 function createSharedSend({storage,locks,key,tabId,fetcher,now=Date.now,canSend=()=>true}){
  const supportsTimeout=typeof AbortSignal!=='undefined'&&typeof AbortSignal.timeout==='function';
  let shared=!!(storage&&locks?.request&&supportsTimeout);
  return async (url,init)=>{
   let payload;
   try{payload=JSON.parse(init.body);}catch(_){return fetcher(url,init);}
   const queuedAt=now();
   const discard=()=>({ok:true,discarded:true});
   const stillCurrent=()=>now()-queuedAt<=2500&&canSend(payload);
   const read=()=>{
    try{return JSON.parse(storage.getItem(key)||'null');}
    catch(_){shared=false;return null;}
   };
   const skip=record=>shared&&payload.playing===true&&record?.playing===true&&record.tabId!==tabId&&record.videoId===payload.videoId&&record.startedAt===payload.startedAt&&Number.isFinite(record.at)&&now()-record.at>=0&&now()-record.at<HEARTBEAT_MS;
   const send=async()=>{
    if(!stillCurrent())return discard();
    const at=now();
    const result=await fetcher(url,{...init,...(supportsTimeout?{signal:AbortSignal.timeout(10000)}:{})});
    if(shared&&result?.ok===true){
     try{storage.setItem(key,JSON.stringify({tabId,videoId:payload.videoId,startedAt:payload.startedAt,playing:payload.playing,at}));}
     catch(_){shared=false;}
    }
    return result;
   };
   if(!stillCurrent())return discard();
   if(!shared)return send();
   let entered=false;
   try{
    return await locks.request(key,{mode:'exclusive',signal:AbortSignal.timeout(12000)},async()=>{
     entered=true;
     if(!stillCurrent())return discard();
     const record=read();
     return skip(record)?{ok:true,sharedAt:record.at}:send();
    });
   }catch(error){if(entered)throw error;shared=false;return send();}
  };
 }
 // Preserve the existing standalone report entry point for older callers/tests.
 return Object.freeze({create,createSharedSend,report:create().report});
})();

