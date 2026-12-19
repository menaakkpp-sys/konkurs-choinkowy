import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

export const clientId = 'client-test-1234';
export const walletToken = 'a'.repeat(64);
export const videoId = 'abcdefghijk';
export const startedAt = 123456789;
const hash = createHash('sha256').update(walletToken).digest('hex');

export function radioReadDb({ ready = true, active = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE radio_queue (id INTEGER PRIMARY KEY, video_id TEXT, title TEXT, thumbnail_url TEXT, requested_by TEXT, status TEXT, created_at INTEGER);
    CREATE TABLE radio_state (id INTEGER PRIMARY KEY, current_queue_id INTEGER, video_id TEXT, started_at INTEGER, updated_at INTEGER);
    CREATE TABLE radio_listeners (client_id TEXT PRIMARY KEY, last_seen INTEGER);
    CREATE TABLE clue_skip_balances (token_hash TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
    INSERT INTO radio_queue VALUES (1,'${videoId}','playing',NULL,'Player','playing',10),(2,'lmnopqrstuv','next',NULL,'Player','queued',20);
    INSERT INTO radio_state VALUES (1,1,'${videoId}',${startedAt},10);
    INSERT INTO clue_skip_balances VALUES ('${hash}',2,10);
  `);
  if (active) sqlite.prepare('INSERT INTO radio_listeners VALUES (?,?)').run(clientId, Date.now());
  if (ready) sqlite.exec(`
    ALTER TABLE radio_queue ADD COLUMN queue_position INTEGER;
    ALTER TABLE clue_skip_balances ADD COLUMN hard_balance INTEGER NOT NULL DEFAULT 0;
    UPDATE clue_skip_balances SET hard_balance=1;
    CREATE TABLE radio_banned_tracks (video_id TEXT PRIMARY KEY, title TEXT NOT NULL, thumbnail_url TEXT, banned_by_role TEXT NOT NULL, banned_at INTEGER NOT NULL);
    CREATE TABLE radio_ban_history (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id TEXT NOT NULL, title TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('ban','unban')), actor_role TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX idx_radio_ban_history_created ON radio_ban_history(created_at DESC);
    CREATE TABLE radio_plugin_pairings (token_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE radio_plugin_nicks (token_hash TEXT PRIMARY KEY, nick TEXT NOT NULL);
    CREATE TABLE radio_plugin_revocations (token_hash TEXT PRIMARY KEY, revoked_at INTEGER NOT NULL);
    CREATE TABLE radio_queue_skip_votes (client_id TEXT NOT NULL, queue_id INTEGER NOT NULL, voted_at INTEGER NOT NULL, PRIMARY KEY(client_id,queue_id));
    CREATE INDEX idx_radio_queue_skip_votes_queue ON radio_queue_skip_votes(queue_id);
    CREATE TABLE radio_skip_votes (client_id TEXT NOT NULL, video_id TEXT NOT NULL, started_at INTEGER NOT NULL, voted_at INTEGER NOT NULL, PRIMARY KEY(client_id,video_id,started_at));
    CREATE TABLE radio_listener_status (id INTEGER PRIMARY KEY CHECK(id=1), has_listeners INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE radio_plugin_status (id INTEGER PRIMARY KEY CHECK(id=1), listener_count INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE radio_plugin_events (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE radio_plugin_listener_events (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO radio_plugin_pairings VALUES ('pair','${clientId}',10);
    INSERT INTO radio_plugin_nicks VALUES ('pair','Player');
    INSERT INTO radio_queue_skip_votes VALUES ('${clientId}',2,10);
    INSERT INTO radio_skip_votes VALUES ('${clientId}','${videoId}',${startedAt},10);
    INSERT INTO radio_listener_status VALUES (1,1);
    INSERT INTO radio_plugin_status VALUES (1,${active ? 1 : 0});
  `);
  const queries = [];
  const DB = {
    prepare(sql) {
      const bound = (args = []) => {
        function execute(method) {
          queries.push(sql);
          const statement = sqlite.prepare(sql);
          if (method === 'first') return statement.get(...args) ?? null;
          if (method === 'all') return {results:statement.all(...args)};
          const result = statement.run(...args);
          return {meta:{changes:Number(result.changes)}};
        }
        return {bind:(...params)=>bound(params),first:async()=>execute('first'),all:async()=>execute('all'),run:async()=>execute('run'),_execute:execute};
      };
      return bound();
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try { const result=statements.map(s=>s._execute('run')); sqlite.exec('COMMIT'); return result; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    }
  };
  return {sqlite,env:{DB},queries,clear:()=>{queries.length=0;},close:()=>sqlite.close()};
}
