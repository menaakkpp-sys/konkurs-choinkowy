import { readWithSchemaRepair, readListenerStatus, updateListenerStatus, readRadioWallet } from "../storage/radio-read-schema.mjs";
import { cookieValue, sha256, isDJ } from "../auth.mjs";
import { pairedNick, pairedNickCookie } from "../storage/radio-paired-nick.mjs";
const validClientId = id => /^[a-zA-Z0-9_-]{12,80}$/.test(id);
const noStore = {"Cache-Control":"no-store"};
async function readIdentity(env,request,clientId){
  const walletToken = cookieValue(request, "__Host-clue_wallet");
  let clueStandardSkipBalance = 0, clueHardSkipBalance = 0;
  if (/^[a-f0-9]{64}$/.test(walletToken)) {
    const wallet = await readRadioWallet(env, await sha256(walletToken));
    clueStandardSkipBalance = Number(wallet?.balance || 0);
    clueHardSkipBalance = Number(wallet?.hard_balance || 0);
  }
  const identity=await pairedNick(env,request,clientId,{lazy:true});
  return {
    fields:{clueSkipBalance:clueStandardSkipBalance+clueHardSkipBalance,clueStandardSkipBalance,clueHardSkipBalance,...(identity.nick?{pairedNick:identity.nick}:{})},
    headers:{...noStore,...(identity.nick?{"Set-Cookie":pairedNickCookie(identity.id)}:{})}
  };
}
async function repairQueueVotes(env,ensureRadioBanTables){
  await ensureRadioBanTables();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS radio_queue_skip_votes (client_id TEXT NOT NULL, queue_id INTEGER NOT NULL, voted_at INTEGER NOT NULL, PRIMARY KEY (client_id, queue_id))").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_radio_queue_skip_votes_queue ON radio_queue_skip_votes(queue_id)").run();
}
async function repairTrackVotes(env){
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS radio_skip_votes (client_id TEXT NOT NULL, video_id TEXT NOT NULL, started_at INTEGER NOT NULL, voted_at INTEGER NOT NULL, PRIMARY KEY (client_id, video_id, started_at))").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_radio_skip_votes_track ON radio_skip_votes(video_id, started_at)").run();
}
const queueSchemaMissing=/no such table:\s*(?:radio_banned_tracks|radio_queue_skip_votes)\b|no such column:\s*(?:q\.)?queue_position\b/i;
const trackVotesMissing=/no such table:\s*radio_skip_votes\b/i;
async function readPrivateRadio(env,request,clientId,ensureRadioBanTables){
  const {fields,headers}=await readIdentity(env,request,clientId);
  const readTrack=()=>env.DB.prepare("SELECT s.video_id, s.started_at, EXISTS(SELECT 1 FROM radio_skip_votes v WHERE v.client_id = ? AND v.video_id = s.video_id AND v.started_at = s.started_at) AS voted FROM radio_state s WHERE s.id = 1").bind(validClientId(clientId)?clientId:"").first();
  const track=await readWithSchemaRepair(readTrack,()=>repairTrackVotes(env),trackVotesMissing);
  const readQueue=()=>env.DB.prepare("SELECT q.id FROM (SELECT id FROM radio_queue WHERE status = 'queued' AND NOT EXISTS (SELECT 1 FROM radio_banned_tracks b WHERE b.video_id = radio_queue.video_id) ORDER BY COALESCE(queue_position,id),id LIMIT 30) q WHERE EXISTS (SELECT 1 FROM radio_queue_skip_votes v WHERE v.queue_id = q.id AND v.client_id = ?)").bind(clientId).all();
  const {results}=await readWithSchemaRepair(readQueue,()=>repairQueueVotes(env,ensureRadioBanTables),queueSchemaMissing);
  return Response.json({scope:"private",...fields,trackKey:track?.video_id?track.video_id+":"+Number(track.started_at):null,skipVotedByMe:validClientId(clientId)&&!!track?.voted,queueVotedIds:results.map(q=>q.id)},{headers});
}
export async function handleRadioQueue(request,env,url,ensureRadioBanTables,fetchUpstream=fetch){
    if (url.pathname === "/api/radio/reorder" && request.method === "POST") {
      if (!(await isDJ(request, env))) return Response.json({error:"Dostęp tylko dla administratora lub DJ."},{status:403});
      await ensureRadioBanTables();
      try {
        const {before, order} = await request.json();
        if (!Array.isArray(before) || !Array.isArray(order) || before.length < 2 || before.length > 30 || order.length !== before.length || !before.every(id=>Number.isSafeInteger(id)&&id>0) || new Set(before).size !== before.length || new Set(order).size !== order.length || !order.every(id=>before.includes(id))) return Response.json({error:"Nieprawidłowa kolejność."},{status:400});
        // One atomic statement: reject stale snapshots, preserve IDs, votes and playback.
        const visible = "SELECT id FROM radio_queue WHERE status = 'queued' AND NOT EXISTS (SELECT 1 FROM radio_banned_tracks b WHERE b.video_id = radio_queue.video_id) ORDER BY COALESCE(queue_position,id), id LIMIT 30";
        const cases = order.map((id,i)=>"WHEN "+id+" THEN "+i).join(" ");
        const sql = "UPDATE radio_queue SET queue_position = (SELECT MIN(COALESCE(queue_position,id)) FROM radio_queue WHERE status='queued') - "+order.length+" + CASE id "+cases+" END WHERE status='queued' AND id IN ("+order.join(",")+") AND (SELECT group_concat(id, ',') FROM ("+visible+")) = ?";
        const result = await env.DB.prepare(sql).bind(before.join(",")).run();
        if (Number(result.meta?.changes || 0) !== order.length) return Response.json({error:"Kolejka zmieniła się. Spróbuj ponownie."},{status:409});
        return Response.json({success:true},{headers:{"Cache-Control":"no-store"}});
      } catch (error) { return Response.json({error:"Nie udało się zmienić kolejności."},{status:500}); }
    }
    // Mennica Radio: wspolna kolejka YouTube i zsynchronizowany stan utworu
    if (url.pathname === "/api/radio") {
      if (request.method !== "GET") await ensureRadioBanTables();
      if (request.method === "GET") {
        try {
          const scope=url.searchParams.get("scope");
          const clientId=String(url.searchParams.get("clientId") || "");
          if(scope==="private")return await readPrivateRadio(env,request,clientId,ensureRadioBanTables);
          const publicOnly=scope==="public";
          const stateSql = "SELECT s.current_queue_id, s.video_id, s.started_at, q.title, q.thumbnail_url, q.requested_by";
          const stateFrom = " FROM radio_state s LEFT JOIN radio_queue q ON q.id = s.current_queue_id WHERE s.id = 1";
          let publicVoteCount = null;
          let state;
          if (publicOnly) {
            try {
              const row = await env.DB.prepare(stateSql + ", (SELECT COUNT(*) FROM radio_skip_votes v WHERE v.video_id = s.video_id AND v.started_at = s.started_at) AS public_vote_count" + stateFrom).first();
              if (row) {
                const {public_vote_count, ...trackState} = row;
                state = trackState;
                publicVoteCount = Number(public_vote_count || 0);
              } else { state = null; publicVoteCount = 0; }
            } catch (error) {
              if (!trackVotesMissing.test(String(error?.message || error))) throw error;
              state = await env.DB.prepare(stateSql + stateFrom).first();
            }
          } else {
            state = await env.DB.prepare(stateSql + stateFrom).first();
          }
          const personal=publicOnly?{fields:{},headers:noStore}:await readIdentity(env,request,clientId);
          const readQueue = () => {
            const query=env.DB.prepare(
              "SELECT q.id, q.video_id AS videoId, q.title, q.thumbnail_url AS thumbnailUrl, q.requested_by AS requestedBy, q.created_at AS createdAt, (SELECT COUNT(*) FROM radio_queue_skip_votes v WHERE v.queue_id = q.id) AS skipVoteCount"+(publicOnly?"":", EXISTS(SELECT 1 FROM radio_queue_skip_votes v WHERE v.queue_id = q.id AND v.client_id = ?) AS skipVotedByMe")+" FROM radio_queue q WHERE q.status = 'queued' AND NOT EXISTS (SELECT 1 FROM radio_banned_tracks b WHERE b.video_id = q.video_id) ORDER BY COALESCE(q.queue_position, q.id) ASC, q.id ASC LIMIT 30"
            );
            return (publicOnly?query:query.bind(clientId)).all();
          };
          const { results: queue } = await readWithSchemaRepair(readQueue,()=>repairQueueVotes(env,ensureRadioBanTables),queueSchemaMissing);
          const payload=(state,queue,listenerCount,skipVoteCount,ownVote,serverNow)=>({
            state,queue,listenerCount,skipVoteCount,serverNow,
            ...(publicOnly?{scope:"public"}:{skipVotedByMe:!!ownVote,...personal.fields})
          });
          const now = Date.now();
          // Public polling filters expired listeners; heartbeat handles routine physical cleanup.
          if (!publicOnly) await env.DB.prepare("DELETE FROM radio_listeners WHERE last_seen < ?").bind(now - 45000).run();
          let listeners, previous;
          if (publicOnly) {
            try {
              listeners = await env.DB.prepare("SELECT COUNT(*) AS count, (SELECT has_listeners FROM radio_listener_status WHERE id = 1) AS has_listeners FROM radio_listeners WHERE last_seen >= ?").bind(now - 45000).first();
              previous = listeners?.has_listeners == null ? await readListenerStatus(env) : {has_listeners:listeners.has_listeners};
            } catch (error) {
              if (!/no such table:\s*(?:main\.)?radio_listener_status\b/i.test(String(error?.message || error))) throw error;
              listeners = await env.DB.prepare("SELECT COUNT(*) AS count FROM radio_listeners WHERE last_seen >= ?").bind(now - 45000).first();
              previous = await readListenerStatus(env);
            }
          } else {
            listeners = await env.DB.prepare("SELECT COUNT(*) AS count FROM radio_listeners WHERE last_seen >= ?").bind(now - 45000).first();
            previous = await readListenerStatus(env);
          }
          const listenerCount = Number(listeners?.count || 0);
          if (listenerCount === 0 && Number(previous?.has_listeners ?? 1) === 1) {
            if (publicOnly) await env.DB.prepare("DELETE FROM radio_listeners WHERE last_seen < ?").bind(now - 45000).run();
            await env.DB.batch([
              env.DB.prepare("DELETE FROM radio_queue"),
              env.DB.prepare("UPDATE radio_state SET current_queue_id = NULL, video_id = NULL, started_at = NULL, updated_at = ? WHERE id = 1").bind(now)
            ]);
            await env.DB.prepare("DELETE FROM radio_skip_votes").run().catch(() => {});
            await env.DB.prepare("DELETE FROM radio_queue_skip_votes").run().catch(() => {});
          }
          await updateListenerStatus(env, previous, listenerCount);
          if (listenerCount === 0 && Number(previous?.has_listeners ?? 1) === 1) {
            return Response.json(payload(null,[],0,0,false,now),{headers:personal.headers});
          }
          let skipVotes = null, ownVote = null;
          try {
            skipVotes = publicVoteCount !== null ? {count:publicVoteCount} : state?.video_id ? await env.DB.prepare("SELECT COUNT(*) AS count FROM radio_skip_votes WHERE video_id = ? AND started_at = ?").bind(state.video_id, state.started_at).first() : null;
            ownVote = !publicOnly && state?.video_id && validClientId(clientId) ? await env.DB.prepare("SELECT 1 AS voted FROM radio_skip_votes WHERE client_id = ? AND video_id = ? AND started_at = ?").bind(clientId, state.video_id, state.started_at).first() : null;
          } catch (voteError) {
            if (!/no such table:\s*radio_skip_votes/i.test(String(voteError?.message || voteError))) throw voteError;
            await repairTrackVotes(env);
          }
          return Response.json(payload(state||null,queue,Number(listeners?.count||0),Number(skipVotes?.count||0),ownVote,now),{headers:personal.headers});
        } catch (err) {
          return Response.json({ error: "Nie udalo sie pobrac radia: " + err.message }, { status: 500, ...(url.searchParams.has("scope")?{headers:noStore}:{}) });
        }
      }

      if (request.method === "POST") {
        try {
          const body = await request.json();
          const rawUrl = String(body.url || "").trim();
          const identity=await pairedNick(env,request,body.clientId);
          const requestedBy = identity.nick || String(body.requestedBy || "").trim().replace(/[<>]/g, "").replace(/\s+/g, " ").slice(0, 20);
          if (!identity.nick && requestedBy.length < 2) return Response.json({ error: "Podaj nick (od 2 do 20 znakow), aby dodac utwor." }, { status: 400 });
          let videoId = "";
          try {
            const parsed = new URL(rawUrl);
            if (parsed.hostname === "youtu.be" || parsed.hostname.endsWith(".youtu.be")) videoId = parsed.pathname.split("/").filter(Boolean)[0] || "";
            else if (parsed.hostname === "youtube.com" || parsed.hostname.endsWith(".youtube.com") || parsed.hostname === "m.youtube.com") {
              videoId = parsed.searchParams.get("v") || (parsed.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/) || [])[1] || "";
            }
          } catch (_) {}
          if (!/^[\w-]{11}$/.test(videoId)) return Response.json({ error: "Wklej prawidlowy link do filmu YouTube." }, { status: 400 });

          const now = Date.now();

          const bannedTrack = await env.DB.prepare("SELECT video_id FROM radio_banned_tracks WHERE video_id = ?").bind(videoId).first();
          if (bannedTrack) return Response.json({ error: "Ten utwór jest zablokowany i nie można go dodać do kolejki." }, { status: 403, headers: { "Cache-Control": "no-store" } });
          const duplicate = await env.DB.prepare(
            "SELECT id FROM radio_queue WHERE video_id = ? AND status IN ('queued','playing')"
          ).bind(videoId).first();
          if (duplicate) return Response.json({ error: "Ten utwor jest juz w radiu lub kolejce." }, { status: 409 });

          const oembedUrl = "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + videoId);
          const metaRes = await fetchUpstream(oembedUrl);
          if (!metaRes.ok) return Response.json({ error: "YouTube nie udostepnia tego filmu. Sprawdz link lub ustawienia prywatnosci." }, { status: 422 });
          const meta = await metaRes.json();
          const title = String(meta.title || "Utwor YouTube").slice(0, 180);
          const thumbnail = String(meta.thumbnail_url || "").startsWith("https://") ? meta.thumbnail_url : null;

          const inserted = await env.DB.prepare(
            "INSERT INTO radio_queue (video_id, title, thumbnail_url, requested_by, status, created_at) SELECT ?, ?, ?, ?, 'queued', ? WHERE NOT EXISTS (SELECT 1 FROM radio_banned_tracks WHERE video_id = ?)"
          ).bind(videoId, title, thumbnail, requestedBy, now, videoId).run();
          if (!Number(inserted.meta?.changes || 0)) return Response.json({ error: "Ten utwór jest zablokowany i nie można go dodać do kolejki." }, { status: 403, headers: { "Cache-Control": "no-store" } });
          const current = await env.DB.prepare("SELECT video_id FROM radio_state WHERE id = 1").first();
          if (!current?.video_id) {
            const first = await env.DB.prepare("SELECT id, video_id FROM radio_queue WHERE status = 'queued' AND NOT EXISTS (SELECT 1 FROM radio_banned_tracks b WHERE b.video_id = radio_queue.video_id) ORDER BY COALESCE(queue_position, id) ASC, id ASC LIMIT 1").first();
            if (first) {
              await env.DB.batch([
                env.DB.prepare("UPDATE radio_queue SET status = 'playing' WHERE id = ? AND status = 'queued'").bind(first.id),
                env.DB.prepare("UPDATE radio_state SET current_queue_id = ?, video_id = ?, started_at = ?, updated_at = ? WHERE id = 1 AND video_id IS NULL").bind(first.id, first.video_id, now, now)
              ]);
            }
          }
          return Response.json({ success: true, title, videoId }, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          return Response.json({ error: "Nie udalo sie dodac utworu: " + err.message }, { status: 500 });
        }
      }

      return Response.json({ error: "Metoda niedozwolona." }, { status: 405 });
    }

    // Automatyczne przejscie po zdarzeniu ENDED; expectedStartedAt zabezpiecza przed starymi klientami.
    if (url.pathname === "/api/radio/advance" && request.method === "POST") {
      await ensureRadioBanTables();
      try {
        const body = await request.json();
        const expectedVideoId = String(body.videoId || "");
        const expectedStartedAt = Number(body.startedAt);
        const state = await env.DB.prepare("SELECT current_queue_id, video_id, started_at FROM radio_state WHERE id = 1").first();
        if (!state?.video_id || state.video_id !== expectedVideoId || Number(state.started_at) !== expectedStartedAt) {
          return Response.json({ success: false, stale: true }, { status: 409 });
        }
        // Short tracks can end immediately; the track identity and conditional update prevent stale advances.
        const next = await env.DB.prepare("SELECT id, video_id FROM radio_queue WHERE status = 'queued' AND NOT EXISTS (SELECT 1 FROM radio_banned_tracks b WHERE b.video_id = radio_queue.video_id) ORDER BY COALESCE(queue_position, id) ASC, id ASC LIMIT 1").first();
        const now = Date.now();
        const changed = await env.DB.prepare("UPDATE radio_state SET current_queue_id = ?, video_id = ?, started_at = ?, updated_at = ? WHERE id = 1 AND video_id = ? AND started_at = ?").bind(next?.id || null, next?.video_id || null, next ? now : null, now, expectedVideoId, expectedStartedAt).run();
        if (Number(changed.meta?.changes || 0) === 0) return Response.json({ success: false, stale: true }, { status: 409 });
        await env.DB.batch([
          env.DB.prepare("UPDATE radio_queue SET status = 'played' WHERE id = ?").bind(state.current_queue_id),
          env.DB.prepare("UPDATE radio_queue SET status = 'playing' WHERE id = ?").bind(next?.id || -1)
        ]);
        return Response.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
      } catch (err) {
        return Response.json({ error: "Nie udalo sie zmienic utworu: " + err.message }, { status: 500 });
      }
    }

  return null;
}

