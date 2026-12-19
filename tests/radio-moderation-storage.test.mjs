import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureRadioBanTables} from '../src/storage/radio-moderation.mjs';
function fixture({column=true,error}={}){
 const statements=[];
 const env={DB:{prepare(q){statements.push(q);return {
  all:async()=>({results:column?[{name:'queue_position'}]:[]}),
  run:async()=>{if(q.startsWith('ALTER')&&error)throw Error(error);}
 };}}};
 return {env,statements};
}
function checkTables(statements){
 assert.match(statements[0],/CREATE TABLE IF NOT EXISTS radio_banned_tracks/);
 assert.match(statements[1],/CREATE TABLE IF NOT EXISTS radio_ban_history/);
 assert.match(statements[2],/CREATE INDEX IF NOT EXISTS idx_radio_ban_history_created/);
}
test('moderation storage checks schema and retains three idempotent statements',async()=>{
 const {env,statements}=fixture();
 await ensureRadioBanTables(env);
 assert.equal(statements.length,4);
 assert.match(statements[0],/PRAGMA table_info\(radio_queue\)/);
 checkTables(statements.slice(1));
});
test('moderation storage adds missing queue position',async()=>{
 const {env,statements}=fixture({column:false});
 await ensureRadioBanTables(env);
 assert.equal(statements.length,5);
 assert.match(statements[1],/ALTER TABLE radio_queue ADD COLUMN queue_position INTEGER/);
 checkTables(statements.slice(2));
});
test('moderation storage tolerates concurrent duplicate column migration',async()=>{
 const {env,statements}=fixture({column:false,error:'duplicate column name: queue_position'});
 await ensureRadioBanTables(env);
 checkTables(statements.slice(2));
});
test('moderation storage propagates unexpected migration errors',async()=>{
 const {env,statements}=fixture({column:false,error:'database unavailable'});
 await assert.rejects(ensureRadioBanTables(env),/database unavailable/);
 assert.equal(statements.length,2);
});

test('concurrent and repeated initialization shares one successful setup',async()=>{
 const {env,statements}=fixture();
 await Promise.all([ensureRadioBanTables(env),ensureRadioBanTables(env)]);
 await ensureRadioBanTables(env);
 assert.equal(statements.length,4);
});
test('failed initialization is retried',async()=>{
 let fail=true,calls=0;
 const env={DB:{prepare(q){calls++;return {all:async()=>({results:[{name:'queue_position'}]}),run:async()=>{if(fail)throw Error('temporary');}}}}};
 await assert.rejects(ensureRadioBanTables(env),/temporary/);
 fail=false;
 await ensureRadioBanTables(env);
 assert.equal(calls,6);
});
test('unauthenticated admin request does not initialize moderation schema',async()=>{
 const {handleRadioModeration}=await import('../src/routes/radio-moderation.mjs');
 let calls=0;
 const url=new URL('https://example.test/api/radio/admin');
 const response=await handleRadioModeration(new Request(url,{method:'DELETE'}),{},url,async()=>{calls++;});
 assert.equal(response.status,401);
 assert.equal(calls,0);
});
