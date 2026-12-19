import { readWithSchemaRepair } from "./radio-read-schema.mjs";

const missingPairings=/no such table:\s*(?:main\.)?radio_plugin_pairings\b/i;
const missingVotes=/no such table:\s*(?:main\.)?radio_skip_votes\b/i;
const missingRadioBase=/no such table:\s*(?:main\.)?radio_(?:state|listeners)\b/i;
const ensurePairings=env=>env.DB.prepare("CREATE TABLE IF NOT EXISTS radio_plugin_pairings (token_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, created_at INTEGER NOT NULL)").run();
const readPairing=(env,hash)=>env.DB.prepare("SELECT client_id FROM radio_plugin_pairings WHERE token_hash = ?").bind(hash).first();

export async function readPluginPairContext(env,hash,cutoff){
  const read=()=>env.DB.prepare(
    "SELECT p.client_id, CASE WHEN l.client_id IS NOT NULL THEN 1 ELSE 0 END AS active, s.video_id, s.started_at FROM radio_plugin_pairings p LEFT JOIN radio_listeners l ON l.client_id=p.client_id AND l.last_seen>=? LEFT JOIN radio_state s ON s.id=1 WHERE p.token_hash=?"
  ).bind(cutoff,hash).first();
  try{return await readWithSchemaRepair(read,()=>ensurePairings(env),missingPairings);}
  catch(error){
    if(!missingRadioBase.test(String(error?.message||error)))throw error;
    // Before the radio's base tables exist, an unpaired token must still
    // receive the same successful unpaired status as the legacy endpoint.
    const pairing=await readWithSchemaRepair(()=>readPairing(env,hash),()=>ensurePairings(env),missingPairings);
    if(!pairing)return null;
    throw error;
  }
}

// Cold-schema/error compatibility only: don't initialize vote tables for
// unpaired, inactive or stale-track requests. No stored auth context is reused.
async function readLegacySkipContext(env,hash,cutoff){
  const pairing=await readPairing(env,hash);
  if(!pairing)return null;
  const listener=await env.DB.prepare("SELECT client_id FROM radio_listeners WHERE client_id = ? AND last_seen >= ?").bind(String(pairing.client_id||""),cutoff).first();
  if(!listener)return {active:0};
  const track=await env.DB.prepare("SELECT video_id, started_at FROM radio_state WHERE id = 1").first();
  return {active:1,video_id:track?.video_id,started_at:track?.started_at};
}
export function matchesPluginTrack(row,videoId,startedAt){
  return !!row?.video_id&&row.video_id===videoId&&Number(row.started_at)===startedAt;
}
export async function readPluginVoteContext(env,hash,videoId,startedAt,cutoff){
  // The CASE expressions also avoid scanning votes for an unauthorized or
  // stale request. The token, active listener and track are checked against
  // D1 in the very same statement that reads the counts.
  const read=()=>env.DB.prepare(
    "WITH ctx AS (SELECT p.client_id, CASE WHEN l.client_id IS NOT NULL THEN 1 ELSE 0 END AS active, s.video_id, s.started_at, CASE WHEN l.client_id IS NOT NULL AND s.video_id=? AND s.started_at=? THEN 1 ELSE 0 END AS eligible FROM radio_plugin_pairings p LEFT JOIN radio_listeners l ON l.client_id=p.client_id AND l.last_seen>=? LEFT JOIN radio_state s ON s.id=1 WHERE p.token_hash=?) SELECT ctx.*, CASE WHEN eligible=1 THEN (SELECT COUNT(*) FROM radio_listeners WHERE last_seen>=?) ELSE 0 END AS listeners, CASE WHEN eligible=1 THEN (SELECT COUNT(*) FROM radio_skip_votes v WHERE v.video_id=ctx.video_id AND v.started_at=ctx.started_at) ELSE 0 END AS votes, CASE WHEN eligible=1 THEN EXISTS(SELECT 1 FROM radio_skip_votes v WHERE v.client_id=ctx.client_id AND v.video_id=ctx.video_id AND v.started_at=ctx.started_at) ELSE 0 END AS own_vote FROM ctx"
  ).bind(videoId,startedAt,cutoff,hash,cutoff).first();
  try{return await read();}
  catch(error){
    const message=String(error?.message||error);
    if(!missingVotes.test(message)&&!missingRadioBase.test(message))throw error;
    const context=await readLegacySkipContext(env,hash,cutoff);
    if(!context||context.active!==1||!matchesPluginTrack(context,videoId,startedAt))return context;
    if(!missingVotes.test(message))throw error;
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS radio_skip_votes (client_id TEXT NOT NULL, video_id TEXT NOT NULL, started_at INTEGER NOT NULL, voted_at INTEGER NOT NULL, PRIMARY KEY (client_id, video_id, started_at))").run();
    await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_radio_skip_votes_track ON radio_skip_votes(video_id, started_at)").run();
    return read();
  }
}
