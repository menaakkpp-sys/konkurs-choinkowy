# Module map — initial inventory
Baseline: 5d42b90e88e83ad34534d79c040eb43ce65fef94 on member-rank-news-ticker.
This is a preliminary source inventory, not a fully verified dependency graph. See public/ARCHITECTURE.md for existing detailed contracts.

| Domain | Browser files (under public/) | Server / dependencies |
|---|---|---|
| Shell and theme | index.html, js/site.js, css/site.css, css/osrs-skin.css, css/responsive-scale.css, js/responsive-scale.js | Worker assets; OSRS_CORE |
| Radio | js/radio.js, css/radio.css | /api/radio*, /api/admin/status, YouTube, RuneLite; #mennicaRadioDock |
| Radio bans | radio-banned.html, js/radio-bans.js, css/radio-bans.css | protected Worker routes; DJ/admin |
| Chat | js/chat.js, js/chat-commands.js, css/chat.css | /api/chat, OSRS_CORE, OSRS_TABS.news; #osrsChat |
| Achievements | js/clan-achievements.js, css/clan-achievements.css | /api/clan/achievements*, /api/clan/drops/*, admin deletion |
| Coffer | js/clan-coffer.js, css/clan-coffer.css | /api/clan-coffer, /api/admin/status; #clanCoffer |
| Roster / shared ranks | js/clan-ranks.js, css/clan-ranks.css, js/clan-roster.js, css/clan-roster.css | GET/POST /api/clan/roster; static public/clan-members.json fallback; admin-approved RuneLite pairing for writes |
| Discord events | js/discord-event-board.js, css/discord-event-board.css | /api/discord/events and webhook; separate from radio Discord |
| WOM | js/wom-leaderboard.js, js/wom-activity.js, js/wom-name-changes.js, css/wom-activity.css | WOM integrations; /api/wom/activity, /api/wom/name-changes |
| GE | js/ge-widgets.js | OSRS_CORE; external prices |
| Tabs/calculators | js/tabs.js, js/tabs-*.js | registry -> tab modules -> tabs-finalize.js -> tabs-ui.js; chat consumes news |
| Visual effects | js/background-effects.js, js/braziers.js, js/header-actors.js, js/seasonal-popups.js, js/tbow-popup.js | shell and theme; animation lifecycle |
| Administration | admin.html, worker.js | admin/DJ sessions and protected routes |
| Backend | worker.js, wrangler.jsonc, schema.sql, migration_*.sql | Cloudflare Worker, D1, assets, external integrations |

## Confirmed coupling / risk
- radio.js refreshAdmin calls window.OSRS_AUTH_CHAT.setDJChatAccess; preserve behavior before extracting a shared auth contract.
- radio.js has 3s refresh, 10s admin refresh and 15s presence timers. Do not change cadence before synchronization tests.
- site.css contains chat and roster styles despite separate chat.css; preserve cascade before moving rules.
- index.html loads scripts in a specific order; tabs registry/finalizer is an explicit dependency.
- worker.js combines routing, auth, database and integration logic. Extract one route family at a time; preserve routing precedence and asset handling.
- Root and public copies of clan-members.json and osrs-skin.css require source-of-truth investigation before deletion.
- The draft Java plugin is a separate project; do not change it during website refactoring.

## Next inventory steps
Record exact DOM IDs, public globals, event payloads, localStorage keys, endpoints, database table ownership and initialization/cleanup per module. Mark unknowns until verified. Move documentation outside public only after confirming references and deployment behavior.

## Boss tygodnia
`#mennicaBoss`, `public/js/boss-week.js`, `public/css/boss-week.css` replace the GE row. `/admin/boss-tygodnia` and `/api/boss-week` are owned by `src/routes/boss-week.mjs`. See docs/BOSS-WEEK.md.

## Radio plugin snapshot (optimization/radio-snapshot)
`POST /api/radio/plugin/snapshot` aggregates the existing read contracts into a single HTTP request. The JSON body accepts an optional pairing `token` and changed `nick`, boolean `includeTrack` (defaults true), and optional `cursors` object with independent integer cursors `events`, `listenerEvents`, `discordEvents` (-1 initializes to latest; omitted streams are not queried). A status-only client sends `includeTrack:false`. Response version 1 includes `track`, `pairing`, `skip` (each null when not requested/applicable, otherwise {status,data}) and `streams` (requested keys only, each {status,data}). Errors within a stream retain its legacy HTTP status and payload. No cache; pairing token remains in the POST body. Legacy endpoints and mutation authorization are unchanged. Internally the aggregate delegates to existing route handlers without HTTP subrequests; D1 work is not fully unified. Inactive paired listeners avoid the redundant vote query. No deployment implied.


## Background polling and public-read sharing (optimization/radio-snapshot)
`public/js/public-reads.js` loads before all consumers. Its fixed allowlist covers public announcements, WOM name changes/activity proxy, Discord noticeboard/calendar and public Boss Week results only. Each successful JSON response has a per-endpoint freshness interval (announcements 12 s, Discord noticeboard 30 s, calendar/WOM 60 s, Boss Week 15 s active/60 s otherwise). Same-origin tabs use a versioned localStorage record and Web Locks when available; the lock owner rechecks freshness before making a GET. In-flight requests in one tab are coalesced. Explicit manual refresh bypasses cache; a successful announcement command invalidates the record. Unavailable storage/locks fall back to local service; private/authenticated data, radio session state (handled by a separate public-only reader in radio.js), chat and all mutations remain outside the sharing helper. Expired records are never served. The design is best effort where browser locking/storage are unavailable.

Radio D1 hot read: `src/storage/radio-read-schema.mjs` centralizes narrowly scoped missing-table/column repair for radio GET/heartbeat, listener-status reads and change-only writes, and wallet reads. Never retry arbitrary database failures or cache user/session data. The existing radio mutation and moderation initialization paths remain intact.



Radio browser split: see docs/modules/radio.md for GET scope contracts. The dedicated reader in radio.js shares only the explicitly projected anonymous public state via localStorage, BroadcastChannel and Web Locks. Private wallet, paired nick and individual vote data remain per tab; the old combined URL is supported unchanged. No production deployment.


Radio browser POST deduplication: radio-presence.js coordinates successful listener heartbeats per existing browser client ID and radio-telemetry.js coordinates successful playing reports per track identity. Both use bounded Web Locks and short localStorage acknowledgements, with legacy per-tab fallbacks. See docs/modules/radio.md for lifecycle and failure details.


Radio telemetry D1: established-schema track-progress POST and current-track/listener-events GETs each execute one SQL statement. The progress upsert atomically checks track identity; lazy repair creates only a specifically missing telemetry table. Snapshot uses those same handlers. See docs/modules/radio.md.


Plugin Snapshot D1 read paths: radio-plugin-reads.mjs combines pairing/listener/track lookup and separately revalidates the token and current track inside an atomic SKIP count read. Radio and Discord event feeds repair only missing schema. Snapshot hashes the token once; all existing response sections and legacy routes remain supported. See docs/modules/radio.md for cold-schema and expiry behavior.
