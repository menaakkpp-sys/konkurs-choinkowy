import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { sha256 } from "../src/auth.mjs";
import { handleRadioTelemetry } from "../src/routes/radio-telemetry.mjs";
import { handleRadioPairing } from "../src/routes/radio-pairing.mjs";
import { handleRadioSkip } from "../src/routes/radio-skip.mjs";
import { handleRadioEvents } from "../src/routes/radio-events.mjs";

const origin = "https://example.test";
const token = "a".repeat(48);
const videoId = "abcdefghijk";
const startedAt = 123456789;
const allCursors = { events: 0, listenerEvents: 0, discordEvents: 0 };
async function fixture(t, { paired = true, active = true } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE radio_state(id INTEGER PRIMARY KEY, video_id TEXT, started_at INTEGER, current_queue_id INTEGER);
    CREATE TABLE radio_queue(id INTEGER PRIMARY KEY, title TEXT);
    CREATE TABLE radio_listeners(client_id TEXT PRIMARY KEY, last_seen INTEGER);
    CREATE TABLE radio_plugin_pairings(token_hash TEXT PRIMARY KEY, client_id TEXT, created_at INTEGER);
    CREATE TABLE radio_plugin_track_progress(id INTEGER PRIMARY KEY, video_id TEXT, started_at INTEGER, duration REAL, current_time REAL, playing INTEGER, updated_at INTEGER);
    CREATE TABLE radio_skip_votes(client_id TEXT, video_id TEXT, started_at INTEGER, voted_at INTEGER, PRIMARY KEY(client_id,video_id,started_at));
    CREATE TABLE radio_plugin_events(id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT, created_at INTEGER);
    CREATE TABLE radio_plugin_listener_events(id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT, created_at INTEGER);
    CREATE TABLE radio_plugin_discord_events(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER);
    INSERT INTO radio_queue VALUES(1,'Example song');
    INSERT INTO radio_state VALUES(1,'${videoId}',${startedAt},1);
    INSERT INTO radio_plugin_track_progress VALUES(1,'${videoId}',${startedAt},100,20,1,123);
    INSERT INTO radio_plugin_events VALUES(1,'new listener',10),(2,'new track',20);
    INSERT INTO radio_plugin_listener_events VALUES(3,'two listeners',10);
    INSERT INTO radio_plugin_discord_events VALUES(4,10);
  `);
  if (paired) sqlite.prepare("INSERT INTO radio_plugin_pairings VALUES(?,?,?)").run(await sha256(token),"client",1);
  if (active) {
    sqlite.prepare("INSERT INTO radio_listeners VALUES(?,?)").run("client",Date.now());
    sqlite.prepare("INSERT INTO radio_skip_votes VALUES(?,?,?,?)").run("client",videoId,startedAt,Date.now());
  }
  const queries = [];
  const DB = { prepare(sql) {
    const statement = sqlite.prepare(sql);
    const bound = (args = []) => ({
      bind: (...params) => bound(params),
      run: async () => { queries.push(sql); return statement.run(...args); },
      first: async () => { queries.push(sql); return statement.get(...args) ?? null; },
      all: async () => { queries.push(sql); return { results: statement.all(...args) }; }
    });
    return bound();
  }};
  return { env: { DB }, queries };
}
async function call(handler, env, path, body) {
  const url = new URL(origin + path);
  const request = new Request(url, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });
  return handler(request, env, url);
}
const snapshot = (env, body) => call(handleRadioTelemetry, env, "/api/radio/plugin/snapshot", body);
test("all six snapshot sections match their legacy HTTP contracts, with one client request", async t => {
  const {env} = await fixture(t);
  const response = await snapshot(env, {token,cursors:allCursors});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"no-store");
  const actual = await response.json();
  assert.equal(actual.version,1);
  const old = async (handler,path,body) => {
    const r = await call(handler,env,path,body);
    return {status:r.status,data:await r.json()};
  };
  assert.deepEqual(actual.track,await old(handleRadioTelemetry,"/api/radio/plugin/current-track"));
  assert.deepEqual(actual.pairing,await old(handleRadioPairing,"/api/radio/plugin/status",{token}));
  assert.deepEqual(actual.skip,await old(handleRadioSkip,"/api/radio/plugin/skip-status",{token,videoId,startedAt}));
  assert.deepEqual(actual.streams.events,await old(handleRadioEvents,"/api/radio/plugin/events?after=0"));
  assert.deepEqual(actual.streams.listenerEvents,await old(handleRadioTelemetry,"/api/radio/plugin/listener-events?after=0"));
  assert.deepEqual(actual.streams.discordEvents,await old(handleRadioEvents,"/api/radio/plugin/discord-events?after=0"));
  assert.equal(actual.skip.data.voted,true);
});
test("initial cursor skips backlog; independent cursor and status-only options", async t => {
  const {env,queries} = await fixture(t);
  const s = await (await snapshot(env,{cursors:{events:-1,discordEvents:-1}})).json();
  assert.deepEqual(s.streams.events.data,{events:[],cursor:2});
  assert.deepEqual(s.streams.discordEvents.data,{events:[],cursor:4});
  assert.equal(s.pairing,null);
  assert.equal(s.skip,null);
  assert.equal(Object.keys(s.streams).length,2);
  assert.ok(!queries.some(q=>q.includes("radio_plugin_listener_events")));
  const next=await (await snapshot(env,{cursors:{events:1}})).json();
  assert.deepEqual(next.streams.events.data,{events:[{id:2,message:"new track"}],cursor:2});
  queries.length=0;
  const statusOnly=await (await snapshot(env,{token,includeTrack:false})).json();
  assert.equal(statusOnly.track,null);
  assert.equal(statusOnly.skip,null);
  assert.equal(statusOnly.pairing.data.paired,true);
  assert.ok(!queries.some(q=>q.includes("radio_plugin_track_progress")||q.includes("radio_skip_votes")));
});
test("inactive and revoked pairing cannot reveal voting state", async t => {
  const {env,queries}=await fixture(t,{active:false});
  const result=await (await snapshot(env,{token})).json();
  assert.equal(result.pairing.data.active,false);
  assert.deepEqual(result.skip.data,{active:false,votes:0,listeners:0,voted:false});
  assert.ok(!queries.some(q=>q.includes("radio_skip_votes")));
  const revoked=await (await snapshot(env,{token:"b".repeat(48)})).json();
  assert.deepEqual(revoked.pairing.data,{paired:false,active:false});
  assert.equal(revoked.skip,null);
});
test("malformed requests are rejected without touching D1",async()=>{
  for (const body of [null,[],{token:"short"},{includeTrack:"false"},{cursors:[]},{cursors:{events:-2}},{cursors:{events:"1"}},{cursors:{unknown:1}}]) {
    assert.equal((await snapshot({},body)).status,400);
  }
  const url=new URL(origin+"/api/radio/plugin/snapshot");
  assert.equal((await handleRadioTelemetry(new Request(url,{method:"POST",body:"{"}),{},url)).status,400);
});
test("one failed stream does not prevent other valid sections",async t=>{
  const {env}=await fixture(t);
  const orig=env.DB;
  env.DB={prepare(sql){if(sql.includes("radio_plugin_discord_events")) throw Error("offline");return orig.prepare(sql)}};
  const result=await (await snapshot(env,{token,cursors:allCursors})).json();
  assert.equal(result.track.status,200);
  assert.equal(result.streams.events.status,200);
  assert.equal(result.streams.discordEvents.status,500);
});
