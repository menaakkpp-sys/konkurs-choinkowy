# Regression baseline and release gate
Status: planned; no browser, API or integration tests have been executed in this documentation commit.

Use a separate preview environment with isolated test data and secrets. Never run destructive tests against production D1 or send real Discord notifications without approval. Record baseline commit, environment, viewport, date, expected and actual result, evidence and pass/fail/not run.

| Area | Required baseline and post-change checks |
|---|---|
| Shell | desktop/mobile layout, scrolling, responsive scale, console errors, missing assets |
| Radio | playback, pause/resume, queue, volume, skip voting, earned skip, DJ controls, bans, presence, resize, collapse, cross-tab and RuneLite pairing/sync |
| Chat | send/read, commands, admin/DJ access, delete, resize, collapse, radio auth interaction |
| Achievements | load, filters, drops, collection log, image previews, protected deletion on test data |
| Coffer | read and authorized update on test data; unauthorized write rejected |
| Roster/news | member ranks, ticker, announcements, empty and error states |
| Discord | event feed, webhook authentication, duplicate delivery on isolated fixtures |
| WOM/GE | successful response, empty data, external failure, recovery |
| Calculators | each tab opens, sample calculations match baseline, switching works |
| Effects | animations, popups, reduced motion, mobile performance |
| Backend | methods, status codes, response shapes, cookies, authorization, route order, asset serving |
| Isolation | changing one module leaves unrelated DOM, styles, state and API contracts unchanged |

## Proposed automation
Add static syntax checks, DOM ID/reference checks, API contract fixtures and browser smoke/visual regression tests. Use deterministic screenshots with controlled animation and mocked external data. Test mobile and desktop. Establish a passing baseline before code extraction; do not update snapshots merely to hide regressions.

## Gate
No merge into member-rank-news-ticker or deployment until relevant tests are run and results reviewed. Missing environment/access is a blocker, not a pass. Roll back via reviewed revert of the relevant commit; backup branch backup/pre-refactor-2026-12-15 preserves original code, not database contents.

## 2026-12-18 — clan rank synchronization (feature/clan-rank-sync)

Baseline website commit: e6e72b79d946cb53c5ef7e429a39c459b2ae2151. Isolated local source copies; no production DB, network or deployment. 
- Baseline Node tests: 56 passed / 59 total. Post-change: 59 passed / 62 total. All three new roster tests passed, including authorization, complete snapshot validation, shrink protection, no-op update, changes/removal and revocation. Three identical failures in both copies: paired session rejects a stale administrator roster; moderation storage retains three idempotent statements; worker preserves static asset fallback and admin rewrite. Treat these as unresolved baseline failures, not passes.
- Static checks: passed (`node tests/static-checks.mjs`).
- Existing static roster baseline: 494/494 name/rank records pass the new validator; all 12 current titles are covered by existing icon mapping.
- Browser checks: not run. Local Chromium launcher has no installed browser executable, Firefox is unavailable and the JavaScript Playwright runner is not installed. New test `tests/browser/clan-ranks.spec.mjs` and updated existing ticker and radio fixtures are ready. Verify 1080p/1440p layouts, nickname icon alignment, Firefox/Chrome ticker and radio on an isolated preview before merging.
- Release gate: blocked pending browser checks and real RuneLite build/login tests. No production deployment.

## 2026-12-18 — odznaki SVG w dwóch listach osiągnięć
Baza: 16c9c4a48953f70fcf071b8590720bfa31cc356c. Kopia zapasowa: backup-before-vector-ranks-2026-12-18.
- Nowe testy Node: 3/3 zaliczone (12 mapowań, nieznane rangi, hydratacja, jedno zapytanie, wariant domyślny WebP, zakres dwóch list).
- Kontrola składni obu JS: zaliczona.
- Inkscape 1.4: 36/36 renderów SVG (12 × 18/22/32 px); sprawdzone wymiary, niepusta grafika i plansza kontaktowa.
- Playwright: dodany test izolacji, rozmiaru i poprawnego ładowania obrazów. Nie wykonano go: lokalny Chromium nie ma binarnego pliku, Firefox i @playwright/test niedostępne. Nie potwierdzono layoutu na żywo ani 1080p/1440p.

## Korekta ikon OSRS
12 oryginalnych siatek 13×13 odczytano z WebP 104×104 (każdy blok 8×8 identyczny). Kontury zamknięte i palety sprawdzone podczas generowania SVG. Testów przeglądarkowych nie wykonano.

## 2026-12-18 — SVG ranks except the top ticker
- Baseline 2bd7fc9 and updated working copy, Node 24.24.0, `node --test tests/clan-rank-badges.test.mjs` passed 3/3 each. Updated expectations cover SVG defaults, ticker WebP, unknown ranks, delayed hydration and WOM.
- Inkscape rendered all 12 SVG assets at 23 × 23. Browser layout checks pending at 1080p and 1440p. Local Chromium executable and Playwright runner unavailable.

## 2026-12-18 — Public Chat dla sparowanych graczy
- Baza: 7d14b4b34916fe1860f1676d719ff5cfc306817b, kopia backup/pre-paired-chat-2026-12-18. Izolowana lokalna kopia źródeł i Node 24.24.0, baza testowa SQLite w pamięci, bez zapisu do produkcyjnego D1.
- Przed zmianą: 61/64 testów Node. Po zmianie: 66/69. Pięć nowych testów zaliczonych (4 backendowe z rzeczywistym SQL i 1 frontendowy z izolowanymi zdarzeniami DOM), wraz z dotychczasowymi testami chat-routes i radio-pairing-routes: 9/9. Obejmuje publiczny odczyt, serwerowy nick, ciasteczka i ich hash, brak zaufania do ID radia, limity, nieaktywną sesję radia, zmianę nicku, wygaśnięcie, odwołanie, zastąpienie, replay kodu, admin/DJ, komendy, bezpieczne przejście hasło/treść.
- Trzy identyczne niezaliczone testy bazowe: paired session rejects a stale administrator roster; moderation storage retains three idempotent statements; worker preserves static asset fallback and admin rewrite. Nie naprawiano ich w tej zmianie.
- Statyczne sprawdzenie i budowanie 3 paczek frontendowych zaliczone. Dodano tests/browser/paired-chat.spec.mjs (izolowany widok faktycznego czatu z rangami i zmianą ról, desktop/mobile); lokalnie nieuruchomiony: brak wykonywalnej binarki Chromium/Firefox i runnera @playwright/test. Pełny wizualny/prawdziwy RuneLite test pozostaje do weryfikacji. Nie publikowano na main ani nie wdrażano ręcznie produkcji.


## 2026-12-19 — radio snapshot, six read contracts
Baseline: de94f04fdd2f6abd44ab85ee2477858aa2218a04 (optimization/radio-snapshot), derived from b8c43c0f59e0a061e0a26f79a202b79fd836fd3e. Tested isolated local copies of the radio route files and their dependencies with Node 24.24.0, using in-memory SQLite (real SQL, synthetic records, no production D1).
- Baseline targeted radio tests: 8/8 passed.
- Post-change command: `node --test tests/radio-{snapshot,telemetry-routes,events,pairing-routes,skip-routes}.test.mjs`: 13/13 passed. Five new tests cover six-section legacy parity, independent cursor initialization and no backlog, status-only reads, inactive/revoked pairing, malformed input, and per-stream failure.
- Plugin integration and live Cloudflare/RuneLite verification not included in this backend test. No production deployment. Browser/full-suite CI remains a release gate.


## 2026-12-19 — radio playback telemetry
Baseline: 891f081a4ddbe119d0ffe73168e4be7e6f163848 (optimization/radio-snapshot). Local deterministic Node VM simulation of existing browser telemetry: 60 HTTP sends per 60 one-second samples during playback and 60 while paused. After change: 4 sends per 60 playing samples, no repeated sends while paused/disabled, immediate valid track and state changes, bounded retry and no overlapping requests. The seven new client tests and seven snapshot/telemetry route tests pass locally (14/14). Disabled tabs suppress terminal pauses to avoid overwriting shared radio state; a still-enabled pause is sent once if there are no other known active listeners. Heartbeat is per active browser tab; multi-tab and multi-user reporter election is still pending. No production API calls. Existing browser regression and isolated end-to-end playback verification remain release gates.


## 2026-12-19 — background polling and public reads
Baseline 91231ee87a2797cf13996dda6f405ec081aa3460. Local deterministic 60-second full-frontend timer/DOM mock with an active Boss Week round and fake YouTube player: visible idle dynamic API calls 49 → 45; hidden idle 42 → 0; visible playing 53 → 53; hidden playing 46 → 28 (the 20 state reads, four listener heartbeats and four telemetry reports remain). Excludes navigation and manual actions, external APIs, actual browser timer throttling and additional error retries. Seven new public-read unit tests pass; three concurrent tabs share one public fetch per fresh interval and manual refresh/invalidation, private endpoint rejection, failure and browser capability fallback are covered. Browser tests on a real same-origin pair of tabs and simulated hidden/visible page are included for CI; no production traffic or deploy.

## 2026-12-19 — D1 radio hot reads and steady heartbeat
Baseline 2cd95c64cabd89ad9435aeea12afbc0da54c8fa8. Measured real SQL with isolated in-memory SQLite fixture and same radio handlers, one active listener, paired nick, standard/hard wallet and two queue records. Established-schema GET /api/radio: 23 → 9 attempted/executed SQL statements; steady POST /api/radio/listeners: 12 → 5. At 20 reads plus 4 heartbeats/minute: 508 → 200 statements/minute (−60.6% on these two endpoints), same HTTP JSON except server clock. This is a statement count, not D1 rows_read/rows_written or production billing. The six new regression tests cover full response fields, legacy schema and wallet preservation, last-listener and expired-listener queue cleanup, no duplicate announcements, steady heartbeat, targeted repair versus unrelated errors. Local targeted radio, wallet, and chat suites: 31/31. Static checks pass. No production D1 data, migration file, deployment settings or live API were changed. The previous background-polling browser CI ran 84 passed, 12 existing failures, 2 skipped (run 50420029255); static CI 86/89 (run 50420171108), three established baseline failures. Full CI remains a release gate.


## 2026-12-19 — split radio read scopes and cross-tab public snapshots
Baseline: 4f6aa6dfe430398dcaeada7efb33e67c0af51b22 (optimization/radio-snapshot); isolated local Node 24.24.0 source and in-memory SQLite fixture. Baseline targeted legacy tests 10/10; post-change 17/17 with seven new tests of public/private separation, legacy SQL/response parity, missing-schema repair, expired-listener behavior, three concurrent readers, original timing, private isolation, mutation refresh, track mismatch and capability/backend fallback. Command: `node --test tests/radio-scopes.test.mjs tests/radio-read-storage.test.mjs tests/radio-queue-routes.test.mjs tests/radio-shared-state.test.mjs`. Changed JS/MJS syntax checks pass. Warm active-listener fixture: legacy 9 SQL statements, public 6, private 4. Ideal steady-state browser HTTP reads/minute: old 20 per tab, new 20 shared public plus 4 private per tab; additional reads on changes/manual actions/fallbacks not counted. This is a deterministic model, not measured production traffic. Full browser and real same-origin Web Locks/BroadcastChannel lifecycle checks, live playback and full CI not run locally; no deployment or production DB access.


## 2026-12-19 — shared browser radio POSTs
Baseline: 33c28687c0301e8354bcd6dca012ba359027cfea on optimization/radio-snapshot. Baseline 11/11 existing targeted tests. Post-change 19/19: `node --test tests/radio-shared-reports.test.mjs tests/radio-telemetry-client.test.mjs tests/radio-shared-state.test.mjs`. Eight deterministic tests cover concurrent 3-tab presence and telemetry, individual/final tab exit, pagehide while a request is pending, old map compatibility, offline/lock fallback, heartbeat expiry, playing handoff, track change and pause/resume. Changed JS syntax checks passed. In an aligned steady 60-second three-tab fixture the 12 presence POSTs become 4 and 12 playback progress POSTs become 4 (24 to 8, 66.7% fewer; no startup, transitions or retries included). Background throttling or network failures may reduce/alter savings. Local Chromium wrapper has no executable, Firefox is unavailable; real-browser cross-tab lifecycle, production playback, full CI and actual D1 measurements not verified. No production changes.


## 2026-12-19 — D1 hot telemetry paths
Baseline e75abbbce998bdcf882808a46ad9611dff77de50 on optimization/radio-snapshot. Isolated Node 24.24.0 and in-memory SQLite fixture with existing progress/listener tables: track-progress POST 3 -> 1 SQL statements, current-track GET 2 -> 1, listener-events initial cursor and incremental page GET each 2 -> 1. Four playing reports/minute therefore use 12 -> 4 statements on that endpoint (-66.7%); no HTTP cadence change. This counts attempted/executed SQL statements, not billed D1 rows or actual production usage. Cold missing-table operations use one failed attempt, one repair and one successful retry. Baseline targeted suite 13/13; post-change 19/19, including six new tests for warm/cold write and read, same-video restart, stale writes and idle state, validation/errors, cursor pagination and snapshot parity. Command: `node --test tests/radio-{snapshot,telemetry-routes,telemetry-d1,events,pairing-routes,skip-routes}.test.mjs`. Changed MJS syntax passes. Full CI/live Cloudflare/RuneLite and real browser tests not run locally; no production D1 access or deployment.


## 2026-12-19 — optimized remaining plugin snapshot reads
Baseline a07ec7598393a6bae6e1c8f074349db18f46a458, isolated Node 24.24.0 and in-memory SQLite fixture with active paired listener and warm tables. Measured statements: status without nick 5 -> 1; status with valid nick 9 -> 2; SKIP status 7 -> 1; radio events and Discord events each 2 -> 1; full active snapshot (all three feeds, no nick update) 18 -> 6 (-66.7%). Counts are SQL statements, not billed D1 rows, network requests or actual production traffic. Baseline 19/19 targeted tests; after change 27/27, including eight new tests for statement counts, nickname revocation/lazy repair, inactive/stale/unpaired behavior, cold missing schema, revalidation after a pairing or track change, cursor pagination and section-isolated errors. Command: `node --test tests/radio-{snapshot,telemetry-routes,telemetry-d1,plugin-hot-reads,events,pairing-routes,skip-routes}.test.mjs`. Changed MJS syntax passes. Expired listener rows are now filtered rather than deleted by status-only requests; existing browser and vote mutation cleanup remains. Full CI/live Cloudflare/RuneLite and real browser tests not run locally, no production D1 access or deployment.
