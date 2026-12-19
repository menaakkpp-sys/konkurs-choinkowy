import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../public/js/public-reads.js',import.meta.url),'utf8');
const HEADER='/api/header-announcements', BOSS='/api/boss-week', CAL='/api/discord/calendar';
const header=text=>({announcements:{left:text,dragon:'',rune:''}});
const plain=value=>JSON.parse(JSON.stringify(value));
function createTest(){
 const context=vm.createContext({window:{},AbortController,setTimeout,clearTimeout});
 vm.runInContext(source,context);
 const create=context.window.OSRS_PUBLIC_READS.create;
 const map=new Map(),chains=new Map();
 const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const locks={request(key,options,callback){const last=chains.get(key)||Promise.resolve();const next=last.catch(()=>{}).then(callback);chains.set(key,next);return next;}};
 let now=1000,calls=[],response=header('fixture');
 let transport=async()=>({ok:true,json:async()=>response});
 const fetcher=async(path,options)=>{calls.push({path,options});return transport(path,options);};
 const tab=(extras={})=>create({storage,locks,fetcher,now:()=>now,...extras});
 return {tab,storage,locks,calls,advance:ms=>{now+=ms;},respond:value=>{response=value;},transport:fn=>{transport=fn;}};
}
test('three tabs requesting a public endpoint concurrently cause one request per fresh interval',async()=>{
 const f=createTest(),tabs=[f.tab(),f.tab(),f.tab()];
 const values=await Promise.all(tabs.map(t=>t.get(HEADER)));
 assert.deepEqual(plain(values),[header('fixture'),header('fixture'),header('fixture')]);
 assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].options.credentials,'omit');
 assert.equal(f.calls[0].options.method,'GET');
 f.advance(11999);await tabs[2].get(HEADER);assert.equal(f.calls.length,1);
 f.advance(1);f.respond(header('new'));const updated=await Promise.all(tabs.map(t=>t.get(HEADER)));
 assert.equal(f.calls.length,2);assert.deepEqual(plain(updated),[header('new'),header('new'),header('new')]);
});
test('manual refresh bypasses cached data, and new data becomes shared',async()=>{
 const f=createTest(),a=f.tab(),b=f.tab();await a.get(HEADER);
 f.respond(header('manual'));assert.deepEqual(plain(await b.get(HEADER,{force:true})),header('manual'));
 assert.deepEqual(plain(await a.get(HEADER)),header('manual'));assert.equal(f.calls.length,2);
});
test('only exact public GET paths are accepted; session and arbitrary queries cannot be stored',async()=>{
 const f=createTest(),a=f.tab();
 for(const path of ['/api/admin/status','/api/chat','/api/radio','/api/boss-week/admin','/api/header-announcements?token=secret','https://example.test/api/header-announcements','__proto__'])await assert.rejects(a.get(path),/not allowed/);
 assert.equal(f.calls.length,0);
});
test('invalidation during another tab request prevents stale cache publication',async()=>{
 const f=createTest(),a=f.tab(),b=f.tab();
 let finish,start;const began=new Promise(resolve=>{start=resolve;});
 f.transport(()=>{start();return new Promise(resolve=>{finish=resolve;});});
 const old=a.get(HEADER);await began;b.invalidate(HEADER);
 finish({ok:true,json:async()=>header('old')});await old;
 f.transport(async()=>({ok:true,json:async()=>header('updated')}));
 assert.deepEqual(plain(await b.get(HEADER)),header('updated'));
 assert.deepEqual(plain(await a.get(HEADER)),header('updated'));assert.equal(f.calls.length,2);
});
test('failed or malformed responses are not cached or duplicated by lock fallback',async()=>{
 const f=createTest(),a=f.tab();
 f.transport(async()=>({ok:false,status:503}));await assert.rejects(a.get(HEADER),/503/);assert.equal(f.calls.length,1);
 f.transport(async()=>({ok:true,json:async()=>({error:'wrong shape'})}));await assert.rejects(a.get(HEADER),/Invalid public read/);assert.equal(f.calls.length,2);
 f.transport(async()=>({ok:true,json:async()=>header('recovered')}));assert.deepEqual(plain(await a.get(HEADER)),header('recovered'));assert.equal(f.calls.length,3);
});
test('active boss expiry is 15 seconds, inactive 60 seconds; keys do not collide',async()=>{
 const f=createTest(),a=f.tab(),b=f.tab();
 f.respond({round:{phase:'active'}});await a.get(BOSS);f.advance(14999);await b.get(BOSS);assert.equal(f.calls.length,1);
 f.advance(1);f.respond({round:null});await b.get(BOSS);assert.equal(f.calls.length,2);
 f.advance(59999);await a.get(BOSS);assert.equal(f.calls.length,2);
 f.respond({events:[]});await b.get(CAL);assert.equal(f.calls.length,3);
 f.advance(1);f.respond({round:null});await b.get(BOSS);assert.equal(f.calls.length,4);
});
test('storage/lock restrictions fall back to in-tab caching and never block public widgets',async()=>{
 const f=createTest(),a=f.tab({storage:{getItem(){throw Error('blocked');}},locks:{request(){throw Error('unavailable');}}});
 await Promise.all([a.get(HEADER),a.get(HEADER)]);await a.get(HEADER);assert.equal(f.calls.length,1);
 const b=f.tab({locks:{request(){throw Error('unavailable');}}});await b.get(HEADER);assert.equal(f.calls.length,2);
});
