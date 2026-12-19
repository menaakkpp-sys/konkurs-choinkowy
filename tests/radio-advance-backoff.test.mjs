import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../public/js/radio.js',import.meta.url),'utf8');
const block=source.slice(source.indexOf(' let advanceInFlight='),source.indexOf(' window.onYouTubeIframeAPIReady='));
function fixture(){
 let now=0, calls=[],refreshes=0,mode='failure';
 const state={state:{video_id:'abcdefghijk',started_at:1}};
 const ctx={state,window:{YT:{PlayerState:{}}},YT:{PlayerState:{}},OSRS_RADIO_PLAYBACK:{ended:()=>true},player:{},userEnabled:true,currentVideo:'',currentStarted:0,Date:{now:()=>now},AbortSignal,console:{warn(){}},fetch:async()=>{calls.push(now);if(mode==='network')throw Error('offline');return {ok:mode==='success',status:mode==='stale'?409:mode==='success'?200:503,json:async()=>({success:mode==='success',stale:mode==='stale'})}},refresh:async()=>{refreshes++}};
 vm.createContext(ctx);vm.runInContext(block,ctx);
 return {calls,state,refreshes:()=>refreshes,mode:m=>mode=m,run:async t=>{now=t;await ctx.autoAdvance();}};
}
test('failure backoff caps requests and avoids forced refresh',async()=>{const f=fixture();for(let t=0;t<60000;t+=250)await f.run(t);assert.deepEqual(f.calls,[0,1000,3000,7000,15000,31000]);assert.equal(f.refreshes(),0);await f.run(61000);assert.equal(f.calls.length,7);});
test('successful advance is immediate and refreshes once',async()=>{const f=fixture();f.mode('success');await f.run(0);await f.run(250);assert.deepEqual(f.calls,[0]);assert.equal(f.refreshes(),1);});
test('new track resets network failure backoff and stale response confirms',async()=>{const f=fixture();f.mode('network');await f.run(0);await f.run(1000);f.state.state.started_at=2;f.mode('stale');await f.run(1250);await f.run(1500);assert.deepEqual(f.calls,[0,1000,1250]);assert.equal(f.refreshes(),1);});
