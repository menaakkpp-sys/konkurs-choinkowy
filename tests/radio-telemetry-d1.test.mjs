import test from 'node:test';
import assert from 'node:assert/strict';
import {handleRadioTelemetry} from '../src/routes/radio-telemetry.mjs';
import {radioReadDb,videoId,startedAt} from './fixtures/radio-read-db.mjs';

const origin='https://example.test';
const progress={videoId,startedAt,duration:100,currentTime:20,playing:true};
function fixture(t,{warm=true}={}){
 const f=radioReadDb();t.after(f.close);
 if(warm)f.sqlite.exec('CREATE TABLE radio_plugin_track_progress(id INTEGER PRIMARY KEY CHECK(id=1),video_id TEXT NOT NULL,started_at INTEGER NOT NULL,duration REAL NOT NULL,current_time REAL NOT NULL,playing INTEGER NOT NULL,updated_at INTEGER NOT NULL)');
 else f.sqlite.exec('DROP TABLE radio_plugin_listener_events');
 return f;
}
async function call(f,path,body,requestOrigin=origin){
 const url=new URL(origin+'/api/radio/plugin/'+path);
 const r=await handleRadioTelemetry(new Request(url,body===undefined?{}:{method:'POST',headers:{Origin:requestOrigin},body:JSON.stringify(body)}),f.env,url);
 return {status:r.status,headers:r.headers,data:await r.json()};
}
const ddl=q=>/^CREATE TABLE/i.test(q);

test('warm telemetry writes in one atomic statement and reads in one; existing payload and headers remain',async t=>{
 const f=fixture(t);
 for(const sample of [progress,{...progress,currentTime:21,playing:false},{...progress,currentTime:21,playing:false}]){
  f.clear();const result=await call(f,'track-progress',sample);
  assert.equal(result.status,200);assert.deepEqual(result.data,{success:true});assert.equal(result.headers.get('cache-control'),'no-store');
  assert.equal(f.queries.length,1);assert.match(f.queries[0],/INSERT INTO .* SELECT .* FROM radio_state .* WHERE .* ON CONFLICT/);assert.equal(f.queries.some(ddl),false);
  f.clear();const read=await call(f,'current-track');
  assert.equal(read.status,200);assert.equal(read.headers.get('access-control-allow-origin'),'*');assert.equal(read.headers.get('cache-control'),'no-store');
  const {progressUpdatedAt,...actual}=read.data;
  assert.ok(progressUpdatedAt>0);assert.deepEqual(actual,{videoId,startedAt,title:'playing',duration:100,currentTime:sample.currentTime,playing:sample.playing});
  assert.equal(f.queries.length,1);assert.equal(f.queries.some(ddl),false);
 }
});
test('stale reports cannot overwrite the progress row, including a restart of the same video', async t=>{
 const f=fixture(t);assert.equal((await call(f,'track-progress',progress)).status,200);
 const previous=f.sqlite.prepare('SELECT * FROM radio_plugin_track_progress').get();
 f.sqlite.prepare('UPDATE radio_state SET started_at=? WHERE id=1').run(startedAt+1);
 f.clear();const stale=await call(f,'track-progress',{...progress,currentTime:99});
 assert.equal(stale.status,409);assert.deepEqual(stale.data,{success:false,stale:true});assert.equal(f.queries.length,1);
 assert.deepEqual(f.sqlite.prepare('SELECT * FROM radio_plugin_track_progress').get(),previous);
 assert.equal((await call(f,'current-track')).data.duration,null);
 assert.equal((await call(f,'track-progress',{...progress,startedAt:startedAt+1,currentTime:1})).status,200);
 const current=f.sqlite.prepare('SELECT * FROM radio_plugin_track_progress').get();
 assert.equal(current.started_at,startedAt+1);assert.equal(current.current_time,1);
 f.sqlite.exec('UPDATE radio_state SET video_id=NULL, started_at=NULL WHERE id=1');
 assert.equal((await call(f,'track-progress',{...progress,startedAt:startedAt+1})).status,409);
 assert.deepEqual(f.sqlite.prepare('SELECT * FROM radio_plugin_track_progress').get(),current);
});
test('missing progress table is repaired on write or first read, without repeated schema setup',async t=>{
 for(const method of ['track-progress','current-track']){
  const f=fixture(t,{warm:false});const r=await call(f,method,method==='track-progress'?progress:undefined);
  assert.equal(r.status,200);assert.equal(f.queries.length,3);assert.equal(f.queries.filter(ddl).length,1);
  if(method==='current-track')assert.deepEqual(r.data,{videoId,startedAt,title:'playing',duration:null,currentTime:0,playing:false,progressUpdatedAt:null});
  f.clear();assert.equal((await call(f,method,method==='track-progress'?progress:undefined)).status,200);assert.equal(f.queries.length,1);
 }
});
test('listener stream repairs missing table for both cursor modes, retains pagination and skips DDL after repair',async t=>{
 for(const after of [-1,0]){
  const f=fixture(t,{warm:false});const path='listener-events?after='+after;
  assert.deepEqual((await call(f,path)).data,{events:[],cursor:0});assert.equal(f.queries.length,3);assert.equal(f.queries.filter(ddl).length,1);
  const insert=f.sqlite.prepare('INSERT INTO radio_plugin_listener_events(message,created_at) VALUES (?,?)');
  for(let i=1;i<=55;i++)insert.run('event '+i,1);
  f.clear();const latest=await call(f,'listener-events?after=-1');
  assert.deepEqual(latest.data,{events:[],cursor:55});assert.equal(f.queries.length,1);assert.equal(latest.headers.get('access-control-allow-origin'),'*');
  f.clear();const first=await call(f,'listener-events?after=0');assert.equal(first.data.events.length,50);assert.equal(first.data.cursor,50);assert.equal(f.queries.length,1);
  f.clear();const next=await call(f,'listener-events?after=50');assert.equal(next.data.events.length,5);assert.equal(next.data.cursor,55);assert.equal(f.queries.length,1);
 }
});
test('foreign origins and malformed payloads touch no SQL; unrelated database failures do not trigger schema repair',async t=>{
 const f=fixture(t);
 assert.equal((await call(f,'track-progress',progress,'https://foreign.test')).status,403);
 assert.equal((await call(f,'track-progress',{...progress,startedAt:0})).status,400);
 assert.equal(f.queries.length,0);
 f.sqlite.exec('DROP TABLE radio_state');
 assert.equal((await call(f,'track-progress',progress)).status,500);
 assert.equal(f.queries.length,1);assert.equal(f.queries.some(ddl),false);
 f.clear();assert.equal((await call(f,'current-track')).status,500);assert.equal(f.queries.length,1);assert.equal(f.queries.some(ddl),false);
 f.env.DB={prepare(sql){f.queries.push(sql);throw Error('D1 transport offline');}};
 f.clear();assert.equal((await call(f,'listener-events?after=0')).status,500);assert.equal(f.queries.length,1);assert.equal(f.queries.some(ddl),false);
});
test('snapshot benefits from the same cheap reads without modifying the response envelope',async t=>{
 const f=fixture(t);
 await call(f,'track-progress',progress);f.clear();
 const r=await call(f,'snapshot',{cursors:{listenerEvents:-1}});
 assert.equal(r.status,200);assert.equal(r.data.version,1);assert.equal(r.data.track.status,200);assert.equal(r.data.track.data.currentTime,20);
 assert.deepEqual(r.data.streams.listenerEvents,{status:200,data:{events:[],cursor:0}});assert.equal(r.data.pairing,null);assert.equal(r.data.skip,null);
 assert.equal(f.queries.length,2);assert.equal(f.queries.some(ddl),false);
});
