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
