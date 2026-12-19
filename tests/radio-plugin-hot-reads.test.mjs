import test from 'node:test';
import assert from 'node:assert/strict';
import {sha256} from '../src/auth.mjs';
import {radioReadDb,videoId,startedAt,clientId} from './fixtures/radio-read-db.mjs';
import {handleRadioPairing} from '../src/routes/radio-pairing.mjs';
import {handleRadioSkip} from '../src/routes/radio-skip.mjs';
import {handleRadioEvents} from '../src/routes/radio-events.mjs';
import {handleRadioTelemetry} from '../src/routes/radio-telemetry.mjs';

const token='a'.repeat(48),unknown='b'.repeat(48),origin='https://example.test';
const inactive={active:false,votes:0,listeners:0,voted:false},unpaired={paired:false,active:false};
const allCursors={events:0,listenerEvents:0,discordEvents:0};
async function fixture(t){
 const f=radioReadDb();t.after(f.close);
 const hash=await sha256(token);
 f.sqlite.prepare('UPDATE radio_plugin_pairings SET token_hash=? WHERE client_id=?').run(hash,clientId);
 f.sqlite.exec('CREATE TABLE radio_plugin_track_progress(id INTEGER PRIMARY KEY CHECK(id=1),video_id TEXT NOT NULL,started_at INTEGER NOT NULL,duration REAL NOT NULL,current_time REAL NOT NULL,playing INTEGER NOT NULL,updated_at INTEGER NOT NULL); CREATE TABLE radio_plugin_discord_events(id INTEGER PRIMARY KEY AUTOINCREMENT,created_at INTEGER NOT NULL)');
 return {...f,hash};
}
async function call(f,handler,path,body){
 const url=new URL(origin+'/api/radio/plugin/'+path);
 const r=await handler(new Request(url,body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),f.env,url);
 return {status:r.status,data:await r.json(),headers:r.headers};
}
const status=(f,body={token})=>call(f,handleRadioPairing,'status',body);
const skip=(f,body={token,videoId,startedAt})=>call(f,handleRadioSkip,'skip-status',body);
const snapshot=(f,body={token,cursors:allCursors})=>call(f,handleRadioTelemetry,'snapshot',body);
const ddl=q=>/^CREATE/i.test(q);

test('warm full active snapshot uses six SQL statements, pairing and SKIP one each, no DDL or listener deletes',async t=>{
 const f=await fixture(t);
 const s=await snapshot(f);assert.equal(s.status,200);assert.equal(s.data.version,1);
 assert.deepEqual(s.data.pairing,{status:200,data:{paired:true,active:true,videoId,startedAt}});
 assert.deepEqual(s.data.skip,{status:200,data:{active:true,votes:1,listeners:1,voted:true}});
 assert.equal(f.queries.length,6);assert.ok(f.queries.every(q=>/^(SELECT|WITH)\b/.test(q)));
 f.clear();assert.deepEqual((await status(f)).data,s.data.pairing.data);assert.equal(f.queries.length,1);
 f.clear();assert.deepEqual((await skip(f)).data,s.data.skip.data);assert.equal(f.queries.length,1);
 f.clear();await snapshot(f,{token,includeTrack:false});assert.equal(f.queries.length,1);
});
test('nick update uses two warm statements, repairs missing nick/revocation tables and never resurrects revoked nick',async t=>{
 const f=await fixture(t);
 assert.equal((await status(f,{token,nick:'New Nick'})).status,200);assert.equal(f.queries.length,2);
 assert.equal(f.sqlite.prepare('SELECT nick FROM radio_plugin_nicks WHERE token_hash=?').get(f.hash).nick,'New Nick');
 f.clear();await status(f,{token,nick:'New Nick'});assert.equal(f.queries.length,2);assert.equal(f.queries.some(ddl),false);
 f.sqlite.exec('DROP TABLE radio_plugin_nicks; DROP TABLE radio_plugin_revocations');
 f.clear();assert.equal((await status(f,{token,nick:'New Nick'})).status,200);assert.ok(f.queries.some(ddl));
 f.sqlite.prepare('INSERT INTO radio_plugin_revocations VALUES (?,?)').run(f.hash,Date.now());
 f.sqlite.prepare('DELETE FROM radio_plugin_nicks WHERE token_hash=?').run(f.hash);
 await status(f,{token,nick:'Blocked'});assert.equal(f.sqlite.prepare('SELECT nick FROM radio_plugin_nicks WHERE token_hash=?').get(f.hash),undefined);
 f.sqlite.prepare('DELETE FROM radio_plugin_pairings WHERE token_hash=?').run(f.hash);
 assert.deepEqual((await status(f,{token,nick:'Blocked'})).data,unpaired);
});
test('expired/unpaired listeners and stale tracks return legacy responses without cleanup writes or vote exposure',async t=>{
 const f=await fixture(t);
 const wrong=await skip(f,{token,videoId,startedAt:startedAt+1});
 assert.deepEqual(wrong.data,{...inactive,active:true,trackChanged:true});
 assert.deepEqual((await skip(f,{token:unknown,videoId,startedAt})).data,inactive);
 f.sqlite.prepare('UPDATE radio_listeners SET last_seen=?').run(Date.now()-60000);
 f.clear();assert.deepEqual((await status(f)).data,{paired:true,active:false,videoId,startedAt});
 assert.deepEqual((await skip(f)).data,inactive);
 assert.equal(f.queries.length,2);assert.ok(f.queries.every(q=>/^(SELECT|WITH)\b/.test(q)));
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_listeners').get().n,1);
 f.clear();const result=await snapshot(f);assert.deepEqual(result.data.skip,{status:200,data:inactive});assert.equal(f.queries.length,5);
});
test('cold skip table is initialized only for an active current-track request',async t=>{
 const f=await fixture(t);f.sqlite.exec('DROP TABLE radio_skip_votes');
 for(const body of [{token:unknown,videoId,startedAt},{token,videoId,startedAt:startedAt+1}]){
  f.clear();assert.equal((await skip(f,body)).status,200);assert.equal(f.queries.some(ddl),false);
 }
 f.sqlite.prepare('UPDATE radio_listeners SET last_seen=?').run(Date.now()-60000);
 f.clear();assert.deepEqual((await skip(f)).data,inactive);assert.equal(f.queries.some(ddl),false);
 f.sqlite.prepare('UPDATE radio_listeners SET last_seen=?').run(Date.now());
 f.clear();assert.deepEqual((await skip(f)).data,{active:true,votes:0,listeners:1,voted:false});assert.equal(f.queries.filter(ddl).length,2);
 f.clear();await skip(f);assert.equal(f.queries.length,1);
});
test('first unpaired status works without base radio tables; cold skip compatibility and errors are retained',async t=>{
 const f=await fixture(t);
 f.sqlite.exec('DROP TABLE radio_plugin_pairings; DROP TABLE radio_state; DROP TABLE radio_listeners');
 assert.deepEqual((await status(f)).data,unpaired);
 assert.equal((await status(f)).status,200);
 assert.deepEqual((await skip(f)).data,inactive);
 f.sqlite.prepare('INSERT INTO radio_plugin_pairings VALUES (?,?,?)').run(f.hash,clientId,1);
 assert.equal((await status(f)).status,500);assert.equal((await skip(f)).status,500);
});
test('snapshot rechecks authorization and current track inside SKIP statement even after successful paired status',async t=>{
 for(const change of ['revoke','track']){
  const f=await fixture(t);const db=f.env.DB;
  f.env.DB={prepare(sql){
   if(sql.startsWith('WITH ctx AS')){
    if(change==='revoke')f.sqlite.prepare('DELETE FROM radio_plugin_pairings WHERE token_hash=?').run(f.hash);
    else f.sqlite.prepare('UPDATE radio_state SET started_at=? WHERE id=1').run(startedAt+1);
   }
   return db.prepare(sql);
  }};
  const result=await snapshot(f);
  assert.equal(result.data.pairing.data.active,true);
  assert.deepEqual(result.data.skip.data,change==='revoke'?inactive:{...inactive,active:true,trackChanged:true});
 }
});
test('both event feeds repair only missing table and preserve cursor, pagination and public header',async t=>{
 for(const [path,table] of [['events','radio_plugin_events'],['discord-events','radio_plugin_discord_events']]){
  const f=await fixture(t);f.sqlite.exec('DROP TABLE '+table);
  assert.deepEqual((await call(f,handleRadioEvents,path+'?after=-1')).data,{events:[],cursor:0});assert.equal(f.queries.length,3);assert.equal(f.queries.filter(ddl).length,1);
  const insert=f.sqlite.prepare(path==='events'?'INSERT INTO radio_plugin_events(message,created_at) VALUES (?,1)':'INSERT INTO radio_plugin_discord_events(created_at) VALUES (1)');
  for(let i=0;i<55;i++)if(path==='events')insert.run('event');else insert.run();
  f.clear();const r=await call(f,handleRadioEvents,path+'?after=0');assert.equal(r.data.events.length,50);assert.equal(r.data.cursor,50);assert.equal(r.headers.get('access-control-allow-origin'),'*');assert.equal(f.queries.length,1);
  f.clear();assert.deepEqual((await call(f,handleRadioEvents,path+'?after=-1')).data,{events:[],cursor:55});assert.equal(f.queries.length,1);
  f.clear();const next=await call(f,handleRadioEvents,path+'?after=50');assert.equal(next.data.events.length,5);assert.equal(next.data.cursor,55);assert.equal(f.queries.length,1);
 }
});
test('unrelated D1 errors never cause schema setup and only failing snapshot section is affected',async t=>{
 const f=await fixture(t);const db=f.env.DB;
 f.env.DB={prepare(sql){if(sql.startsWith('WITH ctx AS')){f.queries.push(sql);throw Error('offline');}return db.prepare(sql);}};
 const r=await snapshot(f);
 assert.equal(r.data.pairing.status,200);assert.equal(r.data.skip.status,500);assert.equal(r.data.streams.events.status,200);
 assert.equal(f.queries.some(ddl),false);
});
