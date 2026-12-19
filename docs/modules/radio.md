# Mennica Radio

Owner: public/js/radio.js, radio.css, radio-legacy.css and radio-bans module. Root #mennicaRadioDock. Owns YouTube player, queue, skip, clock offset, drift correction, listener presence, DJ/admin state and RuneLite pairing. Cross-module coupling: window.OSRS_AUTH_CHAT.setDJChatAccess; chat calls radio auth refresh. Preserve YouTube global callback, localStorage listener ID and tab-presence key, BroadcastChannel pairing and URL pairing code. Polling: state 3s, admin 10s, listener presence 15s, playback synchronization 2s plus other player timers. Do not alter cadence without synchronization tests. API domains /api/radio, /api/clue, /api/admin/status, /api/admin/dj-password. Worker is authorization authority. Test queue, skip, pause, power, multi-tab presence, reconnect, DJ permissions and plugin pairing before structural changes. No production mutation in automated fixtures.

Radio initialization is guarded on #mennicaRadioDock after the required form is found. Duplicate script execution must not create another listener identity, BroadcastChannel, player callback or polling loop. Playback, pairing, presence and polling cadence remain unchanged.

Radio child lookup helper now resolves IDs within #mennicaRadioDock. All 39 literal IDs (including root) verified against the aside markup. Floating art stays within the dock DOM even in the popover top layer. No playback or timing changes.

Pure display formatting extracted to radio-format.js, loaded immediately before radio.js. OSRS_RADIO_FORMAT.formatTime preserves existing minute:second output including minutes above 59. No DOM/network dependencies.

radio-api.js owns response decoding only (OSRS_RADIO_API.readApi). Existing status handling, JSON parsing and Polish errors are preserved verbatim. It does not issue requests. Load before radio.js.

radio-clock.js exposes pure expectedPosition(track, clockOffset, now). The coordinator supplies the current clock and track. Paused and running position calculations retain the original arithmetic; drift thresholds and polling are unchanged.

radio-layout.js owns pure dock size clamping. The coordinator passes viewport dimensions explicitly. Original minimum and maximum bounds are retained, including legacy behavior on extremely small viewports. No CSS or pointer handling changes.

radio-presence.js owns browser-tab presence bookkeeping with explicit storage and clock dependencies. The 45-second expiry and fallback behavior remain unchanged. Network reporting stays in radio.js.

radio-chests.js owns chest panel toggles and balance normalization. The coordinator supplies scoped DOM lookup and retains draw requests, cooldowns and server-authoritative state. Existing limits (3 standard, 1 hard), labels and nested panel behavior are unchanged.

radio-queue.js renders queue rows into an explicit list element. It receives state, permissions, balances and action callbacks; it owns no requests, timers or playback state. Existing classes, labels, ordering and action availability are preserved.

radio-pairing.js owns pending pair code, BroadcastChannel and confirmation lifecycle. It receives a live enabled-state getter, client ID and API/feedback callbacks. Existing channel name, request body and URL cleanup are preserved. The confirmation prompt also explains public chat access under the RuneLite nickname. Successful confirmation issues a separate HttpOnly chat cookie without changing the radio client ID, plugin payload or playback. See chat.md.

radio-auth.js binds the DJ password form using injected scoped DOM lookup, response decoder, feedback and refresh callback. The existing endpoint, validation and session-refresh behavior remain unchanged. The coordinator still owns role state and chat access; Worker remains authoritative.

radio-playback.js isolates drift correction using explicit player, track identity, clock, thresholds and correction callback. The coordinator retains track loading, player lifecycle and timer ownership. Cooldown, thresholds and seek behavior are unchanged.

radio-controls.js renders current-track skip controls from explicit state and scoped DOM lookup. Vote rules, earned skip visibility and hidden DJ control are preserved. Requests and playback remain in the coordinator.

radio-track.js renders current track metadata and administrator buttons using scoped DOM lookup and injected action callbacks. No network, player or authorization state is owned by this module.

radio-progress.js paints elapsed time and progress from an injected player, track, scoped DOM lookup and formatter. The coordinator retains the original 250 ms timer and player lifecycle.

radio-telemetry.js owns per-tab telemetry throttling: the coordinator samples locally each second and on YouTube state changes, but POSTs a 15-second playing heartbeat plus start/resume/pause and significant seek/duration changes. Idle or disabled tabs do not publish background playback (power-off updates existing listener presence instead); a still-enabled tab may publish one pause only if it previously reported playing and no other active listeners are known from existing presence data. This is a best-effort guard, not global reporter election. Requests do not overlap and transport errors back off to 60 seconds. The endpoint and payload remain unchanged. Current playback instance and pending-seek guards stay in radio.js. Do not remove the plugin’s matching interpolation window; shared cross-tab reporting is not introduced by this change.



Background-cadence optimization: periodic radio state reads continue while the page is visible OR radio is enabled; admin status is polled only while visible, with an explicit refresh on foreground return. Periodic listener presence runs only in an enabled radio tab; explicit power-change, initial foreground and pagehide presence remain. Active background playback retains the original radio state, heartbeat, synchronization and telemetry cadence. Private radio responses and mutation routes are not shared across tabs.

D1 hot-read optimization: `src/storage/radio-read-schema.mjs` owns targeted missing-schema repair, listener status reads and change-only writes, and read-only wallet lookup. `GET /api/radio` reads established tables without schema setup; only recognized missing table/column failures initialize the required tables using existing DDL and retry once. Moderation/queue mutation paths retain the previous initialization. Paired nick lazy lookup is limited to radio GET. The listener heartbeat initializes plugin announcement tables only if missing or a count transition requires them; a stable count does not repeat schema or status writes. No shared cross-request promise, database migration edits, cached identity, or public API changes. Listener expiry, last-listener queue clearing, and event publishing remain in their original handlers. Indexes are created by the existing initialization/repair and mutation paths.


## Split browser read contract (optimization/radio-snapshot)
- `GET /api/radio` without scope retains the legacy combined contract, including existing cookie and vote behavior. All POSTs, DJ/admin routes, plugin snapshot and pairing remain unchanged.
- `GET /api/radio?scope=public`: anonymous GET, no Set-Cookie; scope marker `public`, public track/queue metadata, aggregate votes, listener count and server time only. Existing listener expiry/last listener cleanup runs here. Queue rows omit individual vote ownership.
- `GET /api/radio?scope=private&clientId=...`: same-origin credentials, scope marker `private`, wallet balances, paired nick (when present), trackKey (video ID and start timestamp), personal current-song vote and IDs of voted visible queue rows. No aggregate data or listener cleanup. Existing cookie/ID precedence and lazy schema repair remain; both scopes are no-store.

Browser shared reads: `radio.js` owns the explicit public projection and same-origin versioned snapshot (`mennica-radio-public:v1`) in localStorage. Web Locks serialize anonymous GETs and recheck freshness under the lock; BroadcastChannel announces validated public updates to visible/playing peers. Snapshot freshness is three seconds measured from the original request start, with original request/response timestamps retained for clock synchronization. No long-lived leader or lock; browser close releases the lock, and bounded timeouts permit legacy fallback. The per-tab private response is never persisted or broadcast. It is refreshed initially, every 15 seconds, on foreground/manual refresh and on changes to track identity, aggregate votes or visible queue signature. Manual refresh after a mutation bypasses the shared snapshot (except the first read). A legacy server without the explicit scope marker, unavailable sharing primitives, or a failed lock falls back to the credentialed combined endpoint; mismatched track identity and failed private GET use the combined endpoint for that refresh. Admin polling, presence, telemetry and plugin pairing are not shared or retimed.
