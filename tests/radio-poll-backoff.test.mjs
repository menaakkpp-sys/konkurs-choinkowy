import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../public/js/radio.js',import.meta.url),'utf8');
const block=source.slice(source.indexOf(' function radioPollGate('),source.indexOf(' const radioStateGate='));
function fixture(){let now=0,calls=0,fail=true;const ctx={Date:{now:()=>now},feedback(){}};vm.createContext(ctx);vm.runInContext(block,ctx);const gate=ctx.radioPollGate(3000);return {calls:()=>calls,success:()=>fail=false,run:async(t,periodic=true)=>{now=t;await gate.run(async()=>{calls++;if(fail)throw Error('offline');},periodic);}};}
test('periodic failures back off while manual refresh can recover',async()=>{const f=fixture();for(let t=0;t<60000;t+=3000)await f.run(t);assert.equal(f.calls(),4);f.success();await f.run(60000,false);await f.run(63000);assert.equal(f.calls(),6);});
test('healthy periodic polling retains cadence',async()=>{const f=fixture();f.success();for(let t=0;t<60000;t+=3000)await f.run(t);assert.equal(f.calls(),20);});

test('idle radio polls every 15 seconds but active playback and queues retain 3 seconds',()=>{
 const ctx={};vm.createContext(ctx);
 vm.runInContext(source.slice(source.indexOf(' function radioPollInterval('),source.indexOf(' function radioPollGate(')),ctx);
 assert.equal(ctx.radioPollInterval(false,{state:null,queue:[]}),15000);
 assert.equal(ctx.radioPollInterval(true,{state:null,queue:[]}),3000);
 assert.equal(ctx.radioPollInterval(false,{state:{video_id:'abc'},queue:[]}),3000);
 assert.equal(ctx.radioPollInterval(false,{state:null,queue:[{id:1}]}),3000);
});

test('ordinary users poll admin status every minute; privileged users retain ten seconds',()=>{
 const ctx={};vm.createContext(ctx);
 vm.runInContext(source.slice(source.indexOf(' function radioAdminPollInterval('),source.indexOf(' function radioPollGate(')),ctx);
 assert.equal(ctx.radioAdminPollInterval(false,false),60000);
 assert.equal(ctx.radioAdminPollInterval(true,false),10000);
 assert.equal(ctx.radioAdminPollInterval(false,true),10000);
 assert.equal(ctx.radioAdminPollInterval(true,true),10000);
});
