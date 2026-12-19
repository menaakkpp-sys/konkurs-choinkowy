import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../public/js/radio.js',import.meta.url),'utf8');
const block=source.slice(source.indexOf(' function radioPollGate('),source.indexOf(' const radioStateGate='));
function fixture(){let now=0,calls=0,fail=true;const ctx={Date:{now:()=>now},feedback(){}};vm.createContext(ctx);vm.runInContext(block,ctx);const gate=ctx.radioPollGate(3000);return {calls:()=>calls,success:()=>fail=false,run:async(t,periodic=true)=>{now=t;await gate.run(async()=>{calls++;if(fail)throw Error('offline');},periodic);}};}
test('periodic failures back off while manual refresh can recover',async()=>{const f=fixture();for(let t=0;t<60000;t+=3000)await f.run(t);assert.equal(f.calls(),4);f.success();await f.run(60000,false);await f.run(63000);assert.equal(f.calls(),6);});
test('healthy periodic polling retains cadence',async()=>{const f=fixture();f.success();for(let t=0;t<60000;t+=3000)await f.run(t);assert.equal(f.calls(),20);});
