import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../public/js/radio.js',import.meta.url),'utf8');
const create=vm.runInNewContext('('+source.slice(source.indexOf(' function createRadioStateReader('),source.indexOf(' let radioStorage=' )).trim()+')',{AbortSignal});
const json=x=>JSON.parse(JSON.stringify(x));
function setup(){
 let time=100000,pending=Promise.resolve(),version=1,oldBackend=false,wrongTrack=false,failPrivate=false;
 const store=new Map(),calls=[],broadcasts=[];
 const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
 const locks={request:(key,options,fn)=>{const job=pending.then(fn);pending=job.catch(()=>{});return job;}};
 const channels=[];
 const pub=()=>({scope:'public',state:{current_queue_id:1,video_id:'abcdefghijk',started_at:version,title:'Track',thumbnail_url:null,requested_by:'Player',privateExtra:'secret'},queue:[{id:2,videoId:'lmnopqrstuv',title:'Next',thumbnailUrl:null,requestedBy:'Player',createdAt:20,skipVoteCount:1,skipVotedByMe:true,token:'secret'}],listenerCount:2,skipVoteCount:1,serverNow:time,clueSkipBalance:999,pairedNick:'secret'});
 const old=()=>({...pub(),scope:undefined,pairedNick:'Legacy'});
 const fetcher=async(path,options)=>{
  calls.push({path,credentials:options.credentials});
  if(path.includes('scope=public'))return oldBackend?old():pub();
  if(path.includes('scope=private')){
   if(failPrivate)throw Error('offline');
   const id=new URL(path,'https://test').searchParams.get('clientId'),one=id==='one';
   return {scope:'private',trackKey:'abcdefghijk:'+(wrongTrack?version+1:version),skipVotedByMe:one,queueVotedIds:one?[2]:[],pairedNick:id,clueSkipBalance:one?3:0,clueStandardSkipBalance:one?2:0,clueHardSkipBalance:one?1:0};
  }
  return old();
 };
 const reader=(id,overrides={})=>{
  const channel={postMessage:r=>{broadcasts.push(json(r));for(const peer of channels)if(peer!==channel)peer.onmessage?.({data:json(r)});}};channels.push(channel);
  return create({clientId:id,fetcher,decode:async r=>r,now:()=>time,storage,locks,channel,...overrides});
 };
 return {reader,calls,broadcasts,store,tick:n=>time+=n,advance:()=>version++,older:()=>oldBackend=true,mismatch:()=>wrongTrack=true,offline:()=>failPrivate=true};
}
const count=(f,scope)=>f.calls.filter(c=>c.path.includes('scope='+scope)).length;
test('three tabs share a public GET; personal fields and original timing stay isolated',async()=>{
 const f=setup(),a=f.reader('one'),b=f.reader('two'),c=f.reader('three');
 const rs=await Promise.all([a.read(),b.read(),c.read()]);
 assert.equal(count(f,'public'),1);assert.equal(count(f,'private'),3);
 assert.deepEqual(rs.map(r=>r.data.clueSkipBalance),[3,0,0]);assert.deepEqual(rs.map(r=>r.data.skipVotedByMe),[true,false,false]);
 assert.deepEqual(rs.map(r=>r.data.queue[0].skipVotedByMe),[1,0,0]);
 assert.deepEqual(rs.map(r=>r.t0),[100000,100000,100000]);
 assert.equal(f.calls[0].credentials,'omit');assert.ok(f.calls.slice(1).every(r=>r.credentials==='same-origin'));
 for(const payload of [JSON.stringify(f.broadcasts),...f.store.values()])assert.doesNotMatch(payload,/secret|clueSkipBalance|pairedNick|skipVotedByMe|privateExtra|token/);
 f.tick(1000);assert.equal((await b.read()).t0,100000);
 assert.equal(count(f,'public'),1);assert.equal(count(f,'private'),3);
 f.tick(2000);await Promise.all([b.read(),c.read(),a.read()]);
 assert.equal(count(f,'public'),2);assert.equal(count(f,'private'),3);
 f.tick(12000);await a.read();assert.equal(count(f,'private'),4);
});
test('track changes and manual refresh request fresh personal state; broadcast notifies peers',async()=>{
 const f=setup();let notices=0;
 const a=f.reader('one'),b=f.reader('two',{onPublic:()=>notices++});
 await a.read({force:true});await b.read({force:true});
 assert.equal(count(f,'public'),1);assert.equal(notices,1);
 f.advance();f.tick(3000);await a.read();await b.read();
 assert.equal(count(f,'private'),4);assert.equal(notices,2);
 await a.read({force:true});assert.equal(count(f,'public'),3);assert.equal(count(f,'private'),5);assert.equal(notices,3);
});
test('legacy backend, unavailable sharing, and locks failure use authenticated legacy GET without publication',async()=>{
 const f=setup();f.older();const a=f.reader('one');
 assert.equal((await a.read()).data.pairedNick,'Legacy');await a.read();
 assert.equal(count(f,'public'),1);assert.equal(f.broadcasts.length,0);assert.equal(f.store.size,0);
 const b=f.reader('two',{locks:null});await b.read();assert.equal(count(f,'public'),1);
 const c=f.reader('three',{locks:{request:async()=>{throw Error('lock denied');}}});await c.read();
 assert.equal(count(f,'public'),1);assert.equal(f.calls.at(-1).credentials,'same-origin');
});
test('track mismatch and private failure use combined endpoint instead of attaching incorrect votes',async()=>{
 const f=setup(),a=f.reader('one');f.mismatch();
 assert.equal((await a.read()).data.pairedNick,'Legacy');
 f.offline();assert.equal((await a.read()).data.pairedNick,'Legacy');
 assert.equal(f.calls.at(-1).path,'/api/radio?clientId=one');
});
