import { pluginPairStatus } from "./radio-pairing.mjs";
import { pluginSkipStatus } from "./radio-skip.mjs";
import { sha256 } from "../auth.mjs";
import { handleRadioEvents } from "./radio-events.mjs";
import { readWithSchemaRepair } from "../storage/radio-read-schema.mjs";

const missingProgress=/no such table:\s*(?:main\.)?radio_plugin_track_progress\b/i;
const missingListenerEvents=/no such table:\s*(?:main\.)?radio_plugin_listener_events\b/i;
const ensureProgress=env=>env.DB.prepare("CREATE TABLE IF NOT EXISTS radio_plugin_track_progress (id INTEGER PRIMARY KEY CHECK(id = 1), video_id TEXT NOT NULL, started_at INTEGER NOT NULL, duration REAL NOT NULL, current_time REAL NOT NULL, playing INTEGER NOT NULL, updated_at INTEGER NOT NULL)").run();
const ensureListenerEvents=env=>env.DB.prepare("CREATE TABLE IF NOT EXISTS radio_plugin_listener_events (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL, created_at INTEGER NOT NULL)").run();


const SNAPSHOT_STREAMS = Object.freeze({
  events: [handleRadioEvents, "/api/radio/plugin/events"],
  listenerEvents: [handleRadioTelemetry, "/api/radio/plugin/listener-events"],
  discordEvents: [handleRadioEvents, "/api/radio/plugin/discord-events"]
});

export async function handleRadioTelemetry(request,env,url){
    // Aggregate existing read contracts without changing legacy clients.
    if (url.pathname === "/api/radio/plugin/snapshot" && request.method === "POST") {
      const headers = { "Cache-Control": "no-store" };
      let body;
      try { body = await request.json(); } catch {
        return Response.json({ error: "Invalid snapshot request." }, { status: 400, headers });
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Invalid snapshot request." }, { status: 400, headers });
      const { token, nick, includeTrack = true, cursors = {} } = body;
      if (token != null && (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(token))) return Response.json({ error: "Invalid token." }, { status: 400, headers });
      if (typeof includeTrack !== "boolean" || !cursors || typeof cursors !== "object" || Array.isArray(cursors)
        || Object.entries(cursors).some(([key, after]) => !Object.hasOwn(SNAPSHOT_STREAMS, key) || !Number.isSafeInteger(after) || after < -1)) {
        return Response.json({ error: "Invalid snapshot options." }, { status: 400, headers });
      }
      try {
        const invoke = async (handler, path, payload, after) => {
          const target = new URL(path, url.origin);
          if (after !== undefined) target.searchParams.set("after", String(after));
          const req = new Request(target, payload === undefined ? { method: "GET" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
          const response = await handler(req, env, target);
          return { status: response.status, data: await response.json() };
        };
        // Status-only clients do not need track telemetry or votes. Each feed is opt-in.
        const track = includeTrack ? await invoke(handleRadioTelemetry, "/api/radio/plugin/current-track") : null;
        let pairing = null, skip = null;
        if (token) {
          const hash=await sha256(token);
          const pairResponse=await pluginPairStatus(env,hash,nick);
          pairing={status:pairResponse.status,data:await pairResponse.json()};
          if (pairing.status === 200 && pairing.data.paired && track?.status === 200 && track.data.videoId && track.data.startedAt) {
            // Inactive listeners have no votes to display; avoid duplicate pairing/listener reads.
            if (!pairing.data.active) {
              skip = { status: 200, data: { active: false, votes: 0, listeners: 0, voted: false } };
            } else {
              const skipResponse=await pluginSkipStatus(env,hash,String(track.data.videoId),Number(track.data.startedAt));
              skip={status:skipResponse.status,data:await skipResponse.json()};
            }
          }
        }
        const streams = {};
        for (const [name, after] of Object.entries(cursors)) {
          const [handler, path] = SNAPSHOT_STREAMS[name];
          streams[name] = await invoke(handler, path, undefined, after);
        }
        return Response.json({ version: 1, track, pairing, skip, streams }, { headers });
      } catch {
        return Response.json({ error: "Unable to read radio snapshot." }, { status: 500, headers });
      }
    }

    // Browser playback telemetry used to animate the RuneLite track-title overlay.
    if (url.pathname === "/api/radio/plugin/track-progress" && request.method === "POST") {
      try {
        const origin = request.headers.get("Origin") || "";
        if (!origin || origin !== url.origin) {
          return Response.json({ error: "Track progress must be sent from the Mennica website." }, { status: 403, headers: { "Cache-Control": "no-store" } });
        }
        const body = await request.json();
        const videoId = String(body.videoId || "");
        const startedAt = Number(body.startedAt);
        const duration = Number(body.duration);
        const currentTime = Number(body.currentTime);
        const playing = body.playing === true;
        if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)
          || !Number.isSafeInteger(startedAt) || startedAt <= 0
          || !Number.isFinite(duration) || duration <= 0 || duration > 86400
          || !Number.isFinite(currentTime) || currentTime < 0 || currentTime > duration + 5) {
          return Response.json({ error: "Invalid track progress." }, { status: 400, headers: { "Cache-Control": "no-store" } });
        }
        // A conditional INSERT/UPSERT checks the current track and writes in
        // the same SQLite statement. Late reports cannot overwrite a newer track.
        const write=()=>env.DB.prepare(
          "INSERT INTO radio_plugin_track_progress (id, video_id, started_at, duration, current_time, playing, updated_at) SELECT 1, s.video_id, s.started_at, ?, ?, ?, ? FROM radio_state s WHERE s.id = 1 AND s.video_id = ? AND s.started_at = ? ON CONFLICT(id) DO UPDATE SET video_id = excluded.video_id, started_at = excluded.started_at, duration = excluded.duration, current_time = excluded.current_time, playing = excluded.playing, updated_at = excluded.updated_at"
        ).bind(duration, currentTime, playing ? 1 : 0, Date.now(), videoId, startedAt).run();
        const result=await readWithSchemaRepair(write,()=>ensureProgress(env),missingProgress);
        if(Number(result.meta?.changes || 0)===0) {
          return Response.json({ success: false, stale: true }, { status: 409 });
        }
        return Response.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
      } catch (err) {
        return Response.json({ error: "Unable to save current track progress." }, { status: 500, headers: { "Cache-Control": "no-store" } });
      }
    }

    // Mennica Radio RuneLite: current track title and live playback progress.
    if (url.pathname === "/api/radio/plugin/current-track" && request.method === "GET") {
      try {
        const read=()=>env.DB.prepare(
          "SELECT s.video_id AS videoId, s.started_at AS startedAt, q.title AS title, p.duration AS duration, p.current_time AS currentTime, p.playing AS playing, p.updated_at AS progressUpdatedAt FROM radio_state s LEFT JOIN radio_queue q ON q.id = s.current_queue_id LEFT JOIN radio_plugin_track_progress p ON p.id = 1 AND p.video_id = s.video_id AND p.started_at = s.started_at WHERE s.id = 1"
        ).first();
        const current=await readWithSchemaRepair(read,()=>ensureProgress(env),missingProgress);
        return Response.json({
          videoId: current?.videoId || null,
          startedAt: current?.startedAt || null,
          title: current?.title || null,
          duration: current?.duration || null,
          currentTime: current?.currentTime || 0,
          playing: current?.playing === 1,
          progressUpdatedAt: current?.progressUpdatedAt || null
        }, {
          headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" }
        });
      } catch (err) {
        return Response.json({ error: "Unable to read current track." }, {
          status: 500, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" }
        });
      }
    }

    // Mennica Radio RuneLite: opt-in stream of per-listener count announcements.
    if (url.pathname === "/api/radio/plugin/listener-events" && request.method === "GET") {
      try {
        const rawAfter = Number(url.searchParams.get("after") || 0);
        if (rawAfter === -1) {
          const read=()=>env.DB.prepare("SELECT COALESCE(MAX(id), 0) AS cursor FROM radio_plugin_listener_events").first();
          const latest=await readWithSchemaRepair(read,()=>ensureListenerEvents(env),missingListenerEvents);
          return Response.json({ events: [], cursor: Number(latest?.cursor || 0) }, {
            headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" }
          });
        }
        const after = Number.isSafeInteger(rawAfter) && rawAfter >= 0 ? rawAfter : 0;
        const read=()=>env.DB.prepare(
          "SELECT id, message FROM radio_plugin_listener_events WHERE id > ? ORDER BY id ASC LIMIT 50"
        ).bind(after).all();
        const {results}=await readWithSchemaRepair(read,()=>ensureListenerEvents(env),missingListenerEvents);
        const events = results || [];
        const cursor = events.length > 0 ? Number(events[events.length - 1].id) : after;
        return Response.json({ events, cursor }, {
          headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" }
        });
      } catch (err) {
        return Response.json({ error: "Nie udalo sie pobrac informacji o liczbie sluchaczy." }, {
          status: 500, headers: { "Cache-Control": "no-store" }
        });
      }
    }

  return null;
}



