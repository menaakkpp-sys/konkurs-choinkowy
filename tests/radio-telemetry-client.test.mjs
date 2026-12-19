import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../public/js/radio-telemetry.js',import.meta.url),'utf8');

function fixture(){
 const context=vm.createContext({});
 vm.runInContext(source+'\nglobalThis.telemetry=OSRS_RADIO_TELEMETRY;',context);
 let time=0,position=10,state=1,duration=300,id='abcdefghijk',enabled=true,allowPause=true,started=123;
 const calls=[];
 let transport=()=>Promise.resolve({ok:true});
 const reporter=context.telemetry.create({now:()=>time});
 const player={getVideoData:()=>({video_id:id}),getDuration:()=>duration,getCurrentTime:()=>position,getPlayerState:()=>state};
 const report=(track={video_id:id,started_at:started})=>reporter.report({player,track,enabled,allowPause:()=>allowPause,playingState:()=>1,send:(url,init)=>{calls.push({at:time,url,method:init.method,body:JSON.parse(init.body)});return transport();}});
 const tick=async(ms=1000,{move=true}={})=>{time+=ms;if(move&&state===1)position+=ms/1000;report();await settle();};
 return {calls,report,tick,settle,at:()=>time,change:changes=>{if('position'in changes)position=changes.position;if('state'in changes)state=changes.state;if('duration'in changes)duration=changes.duration;if('id'in changes)id=changes.id;if('enabled'in changes)enabled=changes.enabled;if('allowPause'in changes)allowPause=changes.allowPause;if('started'in changes)started=changes.started;if('transport'in changes)transport=changes.transport;}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('60 local playback samples generate exactly four HTTP reports, same request contract',async()=>{
 const f=fixture();f.report();await f.settle();
 for(let i=1;i<60;i++)await f.tick();
 assert.deepEqual(f.calls.map(x=>x.at),[0,15000,30000,45000]);
 assert.equal(f.calls[0].url,'/api/radio/plugin/track-progress');
 assert.equal(f.calls[0].method,'POST');
 assert.deepEqual(f.calls[0].body,{videoId:'abcdefghijk',startedAt:123,duration:300,currentTime:10,playing:true});
});
test('idle/disabled tabs never report, pause sends once and resume sends now',async()=>{
 const f=fixture();f.change({enabled:false,state:2});
 for(let i=0;i<60;i++)await f.tick();
 assert.equal(f.calls.length,0);
 f.change({enabled:true,state:1});f.report();await f.settle();
 f.change({state:2});f.report();await f.settle();
 for(let i=0;i<60;i++)await f.tick();
 assert.equal(f.calls.length,2);
 assert.equal(f.calls[1].body.playing,false);
 f.change({state:1,enabled:true});f.report();await f.settle();
 assert.equal(f.calls.length,3);assert.equal(f.calls[2].body.playing,true);
});
test('turning radio off or pausing with other active listeners never publishes a global pause',async()=>{
 const f=fixture();f.report();await f.settle();
 f.change({state:2,enabled:false});f.report();await f.settle();
 assert.equal(f.calls.length,1);
 f.change({state:1,enabled:true});f.report();await f.settle();
 assert.equal(f.calls.length,2);
 f.change({state:2,allowPause:false});f.report();await f.settle();
 assert.equal(f.calls.length,2);
 f.change({state:1});f.report();await f.settle();
 assert.equal(f.calls.length,3);
});
test('seek, duration change, and repeat of the same video with a new start trigger immediate updates',async()=>{
 const f=fixture();f.report();await f.settle();
 await f.tick();
 f.change({position:80});f.report();await f.settle();
 assert.equal(f.calls.length,2);
 await f.tick();
 f.change({duration:320});f.report();await f.settle();
 assert.equal(f.calls.length,3);
 f.change({started:124,position:0});f.report();await f.settle();
 assert.equal(f.calls.length,4);assert.equal(f.calls[3].body.startedAt,124);
});
test('no reports for stale/malformed tracks, invalid duration or disabled still-playing player',async()=>{
 const f=fixture();assert.equal(f.report({video_id:'not-current',started_at:123}),false);
 assert.equal(f.report({video_id:'abcdefghijk',started_at:0}),false);
 f.change({duration:NaN});assert.equal(f.report(),false);
 f.change({duration:300,enabled:false});assert.equal(f.report(),false);
 assert.equal(f.calls.length,0);
});
test('slow network never creates concurrent reports; next sample observes pending state change',async()=>{
 const f=fixture();let finish;
 f.change({transport:()=>new Promise(resolve=>{finish=resolve;})});
 f.report();f.change({state:2});
 for(let i=0;i<20;i++)await f.tick();
 assert.equal(f.calls.length,1);
 finish({ok:true});await f.settle();f.change({transport:()=>Promise.resolve({ok:true})});
 await f.tick();assert.equal(f.calls.length,2);assert.equal(f.calls[1].body.playing,false);
});
test('HTTP failure and rejection back off; a successful retry restores normal heartbeat',async()=>{
 const f=fixture();f.change({transport:()=>Promise.resolve({ok:false})});f.report();await f.settle();
 for(let i=0;i<4;i++)await f.tick();
 assert.equal(f.calls.length,1);
 f.change({transport:()=>Promise.reject(Error('offline'))});await f.tick();
 assert.equal(f.calls.length,2);
 for(let i=0;i<9;i++)await f.tick();
 assert.equal(f.calls.length,2);
 f.change({transport:()=>Promise.resolve({ok:true})});await f.tick();
 assert.equal(f.calls.length,3);
 for(let i=0;i<14;i++)await f.tick();
 assert.equal(f.calls.length,3);
 await f.tick();assert.equal(f.calls.length,4);
});
