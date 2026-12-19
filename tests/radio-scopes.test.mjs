import test from 'node:test';
import assert from 'node:assert/strict';
import {handleRadioQueue} from '../src/routes/radio-queue.mjs';
import {ensureRadioBanTables} from '../src/storage/radio-moderation.mjs';
import {radioReadDb,clientId,walletToken,videoId,startedAt} from './fixtures/radio-read-db.mjs';

async function read(f,scope='',id=clientId){
 const url=new URL('https://example.test/api/radio?clientId='+id+(scope?'&scope='+scope:''));
 const r=await handleRadioQueue(new Request(url,{headers:{cookie:'__Host-clue_wallet='+walletToken}}),f.env,url,()=>ensureRadioBanTables(f.env));
 const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return {data,headers:r.headers};
}
test('public excludes identity and personal votes even with valid credentials; private preserves legacy values',async t=>{
 const f=radioReadDb();t.after(f.close);
 const {data:legacy}=await read(f);
 f.clear();
 const {data:pub,headers}=await read(f,'public');
 assert.equal(headers.get('set-cookie'),null);assert.equal(headers.get('cache-control'),'no-store');
 assert.deepEqual(Object.keys(pub).sort(),['scope','state','queue','listenerCount','skipVoteCount','serverNow'].sort());
 const {skipVotedByMe,...queue}=legacy.queue[0];
 assert.deepEqual(pub.queue,[queue]);assert.deepEqual(pub.state,legacy.state);
 assert.equal(pub.skipVoteCount,legacy.skipVoteCount);
 assert.equal(f.queries.length,3);assert.ok(!f.queries.some(q=>/^DELETE FROM radio_listeners/.test(q)));assert.equal(f.queries.filter(q=>q.includes('AS public_vote_count')).length,1);assert.ok(!f.queries.some(q=>/clue_skip_balances|radio_plugin_pairings|client_id = \?/.test(q)));
 f.clear();const {data:priv,headers:privateHeaders}=await read(f,'private');
 assert.equal(privateHeaders.get('cache-control'),'no-store');assert.ok(privateHeaders.get('set-cookie'));
 assert.deepEqual(priv,{scope:'private',clueSkipBalance:3,clueStandardSkipBalance:2,clueHardSkipBalance:1,pairedNick:'Player',trackKey:videoId+':'+startedAt,skipVotedByMe:true,queueVotedIds:[2]});
 assert.equal(f.queries.length,4);assert.ok(!f.queries.some(q=>/radio_listeners|radio_listener_status|^DELETE|^UPDATE/.test(q)));
 const other=await read(f,'private','other-client-1234');
 assert.equal(other.data.pairedNick,undefined);assert.equal(other.data.skipVotedByMe,false);assert.deepEqual(other.data.queueVotedIds,[]);
});
test('private does not clear an expired listener queue; public performs existing cleanup',async t=>{
 const f=radioReadDb({active:false});t.after(f.close);
 await read(f,'private');assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_queue').get().n,2);
 const {data}=await read(f,'public');
 assert.equal(data.state,null);assert.deepEqual(data.queue,[]);assert.equal(data.listenerCount,0);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_queue').get().n,0);
});
test('both scopes support lazy repair on a legacy schema',async t=>{
 const f=radioReadDb({ready:false});t.after(f.close);
 const {data:priv}=await read(f,'private');
 assert.equal(priv.clueSkipBalance,2);assert.equal(priv.skipVotedByMe,false);
 assert.equal((await read(f,'public')).data.state.video_id,videoId);
});

test('public polling filters expired listeners without routine deletes and cleans up on final expiry',async t=>{
 const f=radioReadDb();t.after(f.close);
 f.sqlite.prepare('INSERT INTO radio_listeners (client_id,last_seen) VALUES (?,?)').run('expired-client-1234',Date.now()-60000);
 f.clear();const {data}=await read(f,'public');assert.equal(data.listenerCount,1);
 assert.equal(f.queries.length,3);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_listeners').get().n,2);
 f.sqlite.prepare('UPDATE radio_listeners SET last_seen=?').run(Date.now()-60000);
 f.clear();const {data:empty}=await read(f,'public');assert.equal(empty.listenerCount,0);assert.equal(empty.state,null);assert.deepEqual(empty.queue,[]);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM radio_listeners').get().n,0);
 f.clear();await read(f,'public');assert.ok(!f.queries.some(q=>/^DELETE FROM radio_listeners|^DELETE FROM radio_queue$/.test(q)));
});

test('public listener count repairs missing presence status and then uses three statements',async t=>{
 const f=radioReadDb();t.after(f.close);
 f.sqlite.exec('DROP TABLE radio_listener_status');
 const {data}=await read(f,'public');assert.equal(data.listenerCount,1);
 f.clear();await read(f,'public');assert.equal(f.queries.length,3);
 assert.equal(f.queries.filter(q=>q.includes('AS has_listeners')).length,1);
});
