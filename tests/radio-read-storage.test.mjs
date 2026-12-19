import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRadioQueue } from '../src/routes/radio-queue.mjs';
import { handleRadioListeners } from '../src/routes/radio-listeners.mjs';
import { ensureRadioBanTables } from '../src/storage/radio-moderation.mjs';
import { readWithSchemaRepair } from '../src/storage/radio-read-schema.mjs';
import { radioReadDb, clientId, walletToken, videoId } from './fixtures/radio-read-db.mjs';

const origin='https://example.test';
const read=async f=>{
  const url=new URL(origin+'/api/radio?clientId='+clientId);
  const r=await handleRadioQueue(new Request(url,{headers:{cookie:'__Host-clue_wallet='+walletToken}}),f.env,url,()=>ensureRadioBanTables(f.env));
  const body=await r.json(); assert.equal(r.status,200,JSON.stringify(body));return {body,headers:r.headers};
};
const heartbeat=async(f,enabled)=>{
  const url=new URL(origin+'/api/radio/listeners');
  const r=await handleRadioListeners(new Request(url,{method:'POST',body:JSON.stringify({clientId,enabled})}),f.env,url);
  const body=await r.json();assert.equal(r.status,200,JSON.stringify(body));return body;
};
const ddl=q=>/^(CREATE|ALTER|PRAGMA)\b/i.test(q);
const statusWrite=q=>/^(UPDATE|INSERT OR IGNORE) radio_listener_status\b/i.test(q)||/^INSERT OR IGNORE INTO radio_listener_status\b/i.test(q);

test('warm radio read retains queue, identity, wallet and vote fields with nine SQL instructions',async t=>{
  const f=radioReadDb();t.after(f.close);
  const {body,headers}=await read(f);
  assert.equal(body.state.video_id,videoId);
  assert.equal(body.queue.length,1);assert.equal(body.queue[0].skipVoteCount,1);assert.equal(body.queue[0].skipVotedByMe,1);
  assert.equal(body.listenerCount,1);assert.equal(body.skipVoteCount,1);assert.equal(body.skipVotedByMe,true);
  assert.equal(body.pairedNick,'Player');assert.match(headers.get('set-cookie'),new RegExp(clientId));assert.equal(headers.get('cache-control'),'no-store');
  assert.equal(body.clueSkipBalance,3);assert.equal(body.clueHardSkipBalance,1);assert.equal(body.clueStandardSkipBalance,2);
  assert.equal(f.queries.length,9);assert.equal(f.queries.some(ddl),false);assert.equal(f.queries.some(statusWrite),false);
  f.clear();await read(f);assert.equal(f.queries.length,9);
});
test('legacy database gets missing tables and columns on demand, preserves existing wallet, then stops DDL',async t=>{
  const f=radioReadDb({ready:false});t.after(f.close);
  const {body}=await read(f);
  assert.equal(body.state.video_id,videoId);assert.equal(body.clueSkipBalance,2);assert.equal(body.clueHardSkipBalance,0);
  assert.ok(f.queries.some(q=>/^ALTER TABLE clue_skip_balances/.test(q)));
  assert.ok(f.queries.some(q=>/^ALTER TABLE radio_queue/.test(q)));
  assert.ok(f.queries.some(q=>/^CREATE TABLE IF NOT EXISTS radio_listener_status/.test(q)));
  f.clear();await read(f);assert.equal(f.queries.length,9);assert.equal(f.queries.some(ddl),false);
});
test('expired final listener causes one queue cleanup, and a stable empty status eliminates redundant writes',async t=>{
  const f=radioReadDb();t.after(f.close);
  f.sqlite.prepare('UPDATE radio_listeners SET last_seen=?').run(Date.now()-60000);
  const {body}=await read(f);assert.equal(body.state,null);assert.deepEqual(body.queue,[]);assert.equal(body.listenerCount,0);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_queue').get().n,0);
  assert.equal(f.sqlite.prepare('SELECT has_listeners FROM radio_listener_status').get().has_listeners,0);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_skip_votes').get().n,0);
  f.clear();await read(f);assert.equal(f.queries.some(statusWrite),false);assert.equal(f.queries.some(q=>q==='DELETE FROM radio_queue'),false);
});
test('steady heartbeat executes four statements, preserves expiry and does not reset queue or repeat announcements',async t=>{
  const f=radioReadDb();t.after(f.close);
  assert.deepEqual(await heartbeat(f,true),{success:true,count:1});
  assert.equal(f.queries.length,4);assert.equal(f.queries.some(ddl),false);assert.equal(f.queries.some(statusWrite),false);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_plugin_listener_events').get().n,0);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_queue').get().n,2);
  assert.deepEqual(await heartbeat(f,false),{success:true,count:0});
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_plugin_events').get().n,1);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_queue').get().n,0);
  assert.deepEqual(await heartbeat(f,false),{success:true,count:0});
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_plugin_events').get().n,1);
  assert.deepEqual(await heartbeat(f,true),{success:true,count:1});
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_plugin_listener_events').get().n,1);
});
test('legacy heartbeat initializes tables, first join publishes exactly one event, and later requests stay cheap',async t=>{
  const f=radioReadDb({ready:false,active:false});t.after(f.close);
  assert.deepEqual(await heartbeat(f,true),{success:true,count:1});
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_plugin_listener_events').get().n,1);
  f.clear();assert.deepEqual(await heartbeat(f,true),{success:true,count:1});assert.equal(f.queries.length,4);
});
test('only specific missing schema triggers one repair, and arbitrary D1 errors never trigger DDL',async()=>{
  let repaired=0,attempt=0;
  await assert.rejects(readWithSchemaRepair(async()=>{throw Error('D1 unavailable');},async()=>{repaired++;},/no such table: radio_queue/),/unavailable/);
  assert.equal(repaired,0);
  assert.equal(await readWithSchemaRepair(async()=>{if(++attempt===1)throw Error('D1_ERROR: no such table: radio_queue');return 2;},async()=>{repaired++;},/no such table: radio_queue/),2);
  assert.equal(repaired,1);assert.equal(attempt,2);
  await assert.rejects(readWithSchemaRepair(async()=>{throw Error('no such table: radio_queue');},async()=>{repaired++;},/no such table: radio_queue/));
  assert.equal(repaired,2);
});
