import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const context=vm.createContext({AbortSignal});
for(const name of ['presence','telemetry'])vm.runInContext(readFileSync(new URL('../public/js/radio-'+name+'.js',import.meta.url),'utf8')+'\nglobalThis.'+name+'=OSRS_RADIO_'+name.toUpperCase()+';',context);
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
 let time=100000;
 const map=new Map(),pending=new Map(),heartbeats=[],progress=[],beacons=[];
 const storage={get length(){return map.size;},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const locks={request:(key,options,fn)=>{const job=(pending.get(key)||Promise.resolve()).then(fn);pending.set(key,job.catch(()=>{}));return job;}};
 const makePresence=(tabId,options={})=>context.presence.create({storage,locks,key:'tabs',tabId,clientId:'client',now:()=>time,send:async enabled=>{heartbeats.push({time,enabled});return {ok:true,count:Number(enabled)};},beacon:enabled=>beacons.push({time,enabled}),...options});
 const makeTelemetry=(tabId,options={})=>{
  const reporter=context.telemetry.create({now:()=>time});
  let playing=true,enabled=true,startedAt=123;
  const send=context.telemetry.createSharedSend({storage,locks,key:'progress',tabId,now:()=>time,fetcher:async(url,init)=>{progress.push({time,...JSON.parse(init.body)});return {ok:true};},canSend:body=>enabled&&body.playing===playing,...options});
  const player={getVideoData:()=>({video_id:'abcdefghijk'}),getDuration:()=>300,getCurrentTime:()=>(time-100000)/1000+10,getPlayerState:()=>playing?1:2};
  return {report:()=>reporter.report({player,track:{video_id:'abcdefghijk',started_at:startedAt},playingState:()=>1,send,enabled}),disable:()=>{enabled=false;reporter.reset();},pause:()=>{playing=false;},resume:()=>{playing=true;},advance:()=>startedAt++};
 };
 return {makePresence,makeTelemetry,heartbeats,progress,beacons,storage,tick:ms=>time+=ms};
}
test('three tabs share one heartbeat per 15 seconds; intermediate closures do not send offline',async()=>{
 const f=fixture(),a=f.makePresence('a'),b=f.makePresence('b'),c=f.makePresence('c');
 for(let i=0;i<4;i++){await Promise.all([a.report(true),b.report(true),c.report(true)]);if(i<3)f.tick(15000);}
 assert.deepEqual(f.heartbeats.map(x=>x.time),[100000,115000,130000,145000]);
 assert.equal(a.hasOther(),true);
 a.release();b.release();assert.deepEqual(f.beacons,[]);assert.equal(c.hasOther(),false);
 c.release();assert.deepEqual(f.beacons,[{time:145000,enabled:false}]);
 await c.report(true);assert.deepEqual(f.heartbeats.at(-1),{time:145000,enabled:true});
});
test('power off last tab sends immediately; disabled tab and old map still respect active peers',async()=>{
 const f=fixture(),a=f.makePresence('a'),b=f.makePresence('b');
 await a.report(true);await b.report(false);assert.equal(f.heartbeats.length,1);
 await b.report(true);await a.report(false);assert.equal(f.heartbeats.length,1);
 assert.equal(b.hasOther(),false);
 await b.report(false);assert.deepEqual(f.heartbeats.map(x=>x.enabled),[true,false]);
 f.storage.setItem('tabs',JSON.stringify({old:100000}));
 await b.report(false);assert.deepEqual(f.heartbeats.map(x=>x.enabled),[true,false,true]);
});
test('failed heartbeat is not shared as confirmed; unavailable locks fall back to per-tab sends',async()=>{
 const f=fixture(),a=f.makePresence('a',{send:async()=>({ok:false})}),b=f.makePresence('b');
 assert.equal(await a.report(true),false);await b.report(true);assert.equal(f.heartbeats.length,1);
 const c=f.makePresence('c',{locks:null});await c.report(true);assert.equal(f.heartbeats.length,2);
});
test('last pagehide sends even during pending enable; queued work does not publish after release',async()=>{
 const f=fixture();let finish;
 const a=f.makePresence('a',{send:enabled=>{if(!enabled)return Promise.resolve({ok:true});return new Promise(resolve=>finish=resolve);}});
 await a.report(false);
 const pending=a.report(true);await settle();a.release();
 assert.deepEqual(f.beacons,[{time:100000,enabled:false}]);finish({ok:true});await pending;
 const b=f.makePresence('b');await b.report(true);assert.equal(f.heartbeats.length,1);
});
test('three playing tabs send four total reports per minute and hand off at shared deadline',async()=>{
 const f=fixture(),a=f.makeTelemetry('a'),b=f.makeTelemetry('b'),c=f.makeTelemetry('c');
 for(let i=0;i<60;i++){for(const r of [a,b,c])r.report();await settle();if(i===20)a.disable();if(i===35)b.disable();if(i<59)f.tick(1000);}
 assert.deepEqual(f.progress.map(x=>x.time),[100000,115000,130000,145000]);
 assert.ok(f.progress.every(p=>p.playing));
});
test('new track and lone pause/resume are immediate; unsupported locks preserve legacy reporting',async()=>{
 const f=fixture(),a=f.makeTelemetry('a'),b=f.makeTelemetry('b');
 a.report();b.report();await settle();assert.equal(f.progress.length,1);
 a.disable();b.pause();b.report();await settle();assert.equal(f.progress.at(-1).playing,false);
 b.resume();b.report();await settle();assert.equal(f.progress.at(-1).playing,true);
 b.advance();b.report();await settle();assert.equal(f.progress.at(-1).startedAt,124);
 const c=f.makeTelemetry('c',{locks:null});c.report();await settle();assert.equal(f.progress.length,5);
});
test('failed playing transport does not suppress another tab, different track is never deduplicated',async()=>{
 const f=fixture(),a=f.makeTelemetry('a',{fetcher:async()=>({ok:false})}),b=f.makeTelemetry('b'),c=f.makeTelemetry('c');
 a.report();b.report();await settle();assert.equal(f.progress.length,1);
 c.advance();c.report();await settle();assert.equal(f.progress.length,2);
 assert.equal(f.progress.at(-1).startedAt,124);
});
test('a stale shared presence ack expires and a surviving tab takes over after owner disappears',async()=>{
 const f=fixture(),a=f.makePresence('a'),b=f.makePresence('b');
 await a.report(true);f.tick(7000);await b.report(true);assert.equal(f.heartbeats.length,1);
 f.tick(15000);await b.report(true);
 assert.deepEqual(f.heartbeats.map(x=>x.time),[100000,122000]);
 f.tick(24000);await b.report(true);assert.equal(b.hasOther(),false);
});
