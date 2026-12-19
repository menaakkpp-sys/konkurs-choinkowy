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
     if(elapsed<HEARTBEAT_MS&&(!jumped||elapsed<1000))return false;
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
      if(requestGeneration===generation)last=sample;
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
 // Preserve the existing standalone report entry point for older callers/tests.
 return Object.freeze({create,report:create().report});
})();
