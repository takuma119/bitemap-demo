# BiteMap: worker house rules

You are building BiteMap, a real app made from the approved v5 prototype, **from scratch**. Read the spec section your brief points to under `.claude/spec/` (`rules.md` for any logic, `design.md` for any UI). The brief wins over this file; this file wins over habits.

## This machine is shared: safety first

- **Never kill a process you didn't start.** Never match processes by name (`pkill`, `killall`, `ps … | grep … | kill`, or a script that walks `/proc` or `psutil`). Stop only PIDs you launched yourself, recorded when you launched them. Other agents, a game server and Hermes run here.
- **At most 3 browsers at once across the VM** (standalone Playwright runs: `workers ≤ 3`; if other worktrees are verifying concurrently, use `workers = 1` per worker so total browsers stay ≤ 3). Close them when done.
- **Up to 4 parallel workers** when files are disjoint (4 vCPUs / ~8.7 GiB free RAM), keeping disk tidy (**~4.5 GiB free** — drop finished worktrees promptly and avoid extra caches).
- Stay inside this repo and your worktree. Don't touch `~/BiteMap*`, `~/reze`, `~/agy`, `~/crew`, `~/.config` (except reading `~/.config/bitemap/env` if the brief says so) or system files. No `sudo`.
- Disk is tight (≈ 4 GB free): no large downloads, no map tiles, no Docker. Playwright Chromium only.
- Ports: web 5180, server 5181 (worktrees: the brief gives ports). Check `ss -ltn` before binding; never stop whatever already holds a port. Override with `WEB_PORT=… PORT=… pnpm dev` / `pnpm e2e` (Vite, the server and `e2e/playwright.config.ts` all read them).
- Prefer letting Playwright's `webServer` start and stop the app. If you start `pnpm dev` yourself, launch it as `setsid pnpm dev > log 2>&1 &`, find its session id from the port holder (`ss -ltnp` → pid → `ps -o sid= -p <pid>`), and stop every PID in that session (`kill $(ps -o pid= -s <sid>)`). pnpm 12 spreads its children over several process groups, so killing `$!` or one group leaves servers running.
- Playwright is pinned to `1.63.0` to match the cached Chromium build 1243. Don't bump it or run `playwright install`.
- No network calls in tests: record fixtures. Live calls to Overpass, OSRM and tiles only in scripts the brief names, with a generic User-Agent (`BiteMap-dev`), never personal details. No Google APIs.
- Never commit or push. Never write secrets into files; read keys from env.

## Design source

- The v5 prototype is in `design/v5-prototype/` (read-only; WP0.4 may add `harness.html`, nothing else). Run it: `python3 -m http.server 8790 --bind 127.0.0.1 -d design/v5-prototype`.
- Find a screen with `grep -n 'V5.screen("<id>"' design/v5-prototype/js/*.js`: `body()` = markup and copy, `mount()` = behaviour. Tokens and component styles: `css/phone.css`.
- Keep v5's class names; classes you add take the `bm-` prefix. Tokens only, never raw hex in components.
- UI copy is Traditional Chinese, taken from the prototype with real values substituted. Code and comments are English.
- `design/v5-prototype/shots/` are v2–v4 screenshots, **not** v5. v5 reference shots are `design/v5-shots/` (after WP0.4).

## Conventions

- TypeScript strict; zod validates every API input. Shared schemas, catalogs and **every tunable number** live in `packages/shared` (`constants.ts`); don't inline magic numbers.
- Time: `Asia/Taipei` for days, the night window, caps and aliases. Every time-dependent function takes an injectable clock. No `Date.now()` in domain code.
- Privacy: never log coordinates, phone numbers, OTP codes or tokens. Strangers never receive raw coordinates or user ids (`rules.md` §3).
- Every timer, interval, rAF, listener and subscription is cleaned up on unmount.
- DB changes go through a migration; never edit an applied migration.

## Data is mock (`rules.md` §20–21)

- Places and people are fictional, at real coordinates. Don't add real restaurant data or real people. The only live Overpass call is WP2.1's one-off street-line script; its output is committed.
- Every mock row carries `is_mock = 1`, and every list, map, search, rank and count query must respect 示範資料 (per user) and `MOCK_WORLD` (global). Places are the exception: they always show.
- The mock driver acts only through the same domain services real users call, never by writing tables directly. It uses its own seeded RNG and the injectable clock.
- Seeds are deterministic: the same seed gives identical rows.
- Photos: re-encode with `sharp` and never call `withMetadata`/`keepExif`; a test must prove EXIF GPS is gone. Never store or serve the original upload.

## Tests

- Test risky behaviour as **invariants or against a brute-force reference implementation** (or a library oracle), never with hand-derived expected arrays. Cover boundaries (±1 unit around every threshold in `rules.md`), every axis and sign, and race orders for async code.
- Test-first packages: the acceptance tests are already committed. Make them pass without editing them; your verify checks that.
- E2E: Playwright with Chromium flags `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`; GPS via `context.setGeolocation`; time via `page.clock`; multi-user journeys use separate browser contexts. For WebGL pixels use `page.screenshot({ clip })`, not `locator.screenshot`.
- Parity: compare with `design/v5-shots/` through the shared helper; mask the map, inputs and time-varying regions.

## Known pitfalls (from the v5 work)

- Centred titles ending in a full-width ！/？ get `transform: translateX(.21em)` (the Bang rule), never a negative margin.
- Children of column flexboxes that hold horizontal-scroll rows need `flex-shrink: 0`.
- Outlined tags use an inset box-shadow, not a border (keeps the size identical to filled tags).
- Coral: fill `--c-coral` (#C9452D) under white text; `--c-coral-hi` (#EF6448) only for dots, rings, edges and pins.
- three.js r155 and later dropped legacy lighting: if you add a three.js layer, port light intensities ×π.

## Known pitfalls (Phase 0 build)

- Don't run `pnpm install` inside a `.ds-worktrees/*` worktree: its node_modules are links into the main tree, and an install rewrites the main tree's `.bin` shims to point into your worktree. If a tool binary seems missing, say so in NOTES instead of reinstalling.
- Committed acceptance tests can be oracle-heavy (hundreds of thousands of `expect` calls). If one times out under load, raise the project's `testTimeout` in its `vitest.config.ts`; never edit the test.
- v5 reference shots show the prototype's fake status bar (12:08, signal, battery) in the top 50 px; the app has none. Full-screen parity masks `{ x: 0, y: 0, width: 394, height: 50 }` and runs with `?parity=1` (`--st-h: 50px`).
- Creature SVGs carry their own infinite CSS animations, which run in real time inside `<img>` (the fake clock and `document.getAnimations()` don't reach them). Parity captures freeze them with `freezeSvgAnimations` from `e2e/lib/v5-harness.ts` (harness server; `page.route` on the app side).
- `e2e/chromium-flags.ts` adds `--disable-gpu-rasterization --num-raster-threads=1` so captures are deterministic; WebGL still goes through SwiftShader ANGLE. If MapLibre misbehaves under them (WP2.3), raise it with the lead instead of dropping the flags.
- The Vite dev proxy propagates upstream SSE closes to the browser (`proxyRes` hook in `apps/web/vite.config.ts`); without it a dropped stream only recovers after the 25 s inactivity timeout. Keep it.
- Signed-in e2e: `POST /api/dev/session { userId }` (server started with `DEV_AUTH=1`, as both Playwright configs do); emit events with `/api/dev/emit`, cut streams with `/api/dev/drop`. Production e2e: `pnpm e2e:prod` (built server serves the SPA on `PORT`, default 5182).

- Component parity pattern (WP0.3): `/__gallery/specimen/:key?parity=1&theme=&x=&y=&w=&bg=` places a component at the prototype element's exact box; `e2e/tests/parity-components.spec.ts` reads the box from the harness, asserts the app box matches within 0.5 px, then `expectParity(page, screen, theme, { clip })`. Reuse it for new components. The app body has a `margin: 0` reset and parity mode draws the home indicator (`bm-parity-home`), as the prototype shots do.

## Known pitfalls (Phase 0 batch 2)

- Many-cell pixel comparisons (e.g. 100+ creature cells): take one full-page screenshot per page at a viewport wide enough for the grid, crop cells in Node with pngjs, then pixelmatch per cell. Per-cell `scrollIntoViewIfNeeded` + clip screenshots took > 10 min for 167 cells.
- When you centre artwork on its "visual bounds", measure the bounds the same way the test does (Chrome `getBBox()` of the composed group, transforms applied), not as a union of boxes measured separately.
- `apps/web/src/gallery/bundle.test.ts` reads `apps/web/dist`; a stale `dist` from an older build can fail it. Rebuild (`pnpm --filter @bitemap/web build`) before trusting a failure there.
- Creatures (WP0.7): render with `<Creature species colour state hat acc frame size alt />` from `apps/web/src/ui`; never import files from `design/v5-prototype/assets/creatures/` (the bundle test forbids it). The art data lives in `packages/shared/src/creature/parts.generated.ts`: regenerate it with `pnpm creatures:extract` and keep `pnpm creatures:extract --check` green; never hand-edit it. Map markers and sheets use `frame: 'visual'` (centred on the drawn bounds); v5 screens use the default `source` frame.
- DB (WP0.6): schema changes go in `apps/server/src/db/schema/` and a NEW migration from `pnpm db:generate` (never edit `0000_*.sql`, it is committed); tests use `createTestDb()` (in-memory, migrated); seed ids come from `createIdFactory` in `packages/shared` with an injected clock and seeded RNG, never `Date.now()`/`Math.random()`.

## Known pitfalls (Phase 1–2, batch 1)

- pinyin-pro's `pattern: 'initial'` returns `y`/`w` for 一/魚/武 and `''` for zero-initial syllables (阿). For 注音 initials, take full syllables (`toneType: 'none'`, `v: true`) and map them yourself (`apps/server/src/places/search-index.ts`).
- Test-first test writers: an invariant must test exactly what the spec says, nothing stronger. A WP2.1 test first required "closed one weekday" places to be open 24 h on the other six days; that kind of over-constraint forces the implementer to bend the data.
- Run a verify that imports a package from the directory that declares it (`cd apps/server && node …`), not from the repo root: pnpm's isolated linker hides workspace-package dependencies from the root.
- Committed test-first tests are read-only, even when your verify seems to demand a change to them. If a verify check can only pass by editing a committed test (or by hiding it with `git update-index --assume-unchanged`/`--skip-worktree`, which is never allowed), stop and explain the conflict in NOTES: the lead's check is wrong.
- Fastify's request log prints the full URL, including tRPC query `input=` strings. Any query that takes PII (phone search, coordinates) must keep it out of the log (route `logLevel`, a request serializer, or a mutation instead of a query).
- `pnpm db:generate` (drizzle-kit) can't resolve its drizzle-orm peer inside a `.ds-worktrees/*` worktree. Write the schema change, then say in NOTES that the migration must be generated in the main tree (or generate it the way WP2.1 did and say so); never hand-write migration SQL.
- Ids for new rows come from `createRuntimeIds(clock)` (`apps/server/src/ids.ts`, UUIDv7 on a crypto RNG) at runtime and `createIdFactory(clock, mulberry32(seed))` in seeds. Never `randomUUID()` (v4 fails the shared `id` schema).

## Known pitfalls (Phase 1–2, batch 3)

- Your Bash tool call is capped at 10 minutes and long output is truncated in the middle. Don't run a long full verify (full e2e lists) yourself: run the one spec you're changing, and let ds run the full `-v` verify after you finish. A verify that outlives your round keeps running as an orphan and holds its ports.
- Expected 4xx responses (a deliberate 409 conflict, a wrong code) show up as Chrome console errors ("Failed to load resource"). In a test, allow exactly the expected one around that step; never add a blanket filter. A 401 after logout or account deletion is an app bug: cancel and clear cached queries before navigating, and gate user-only queries on the session.
- Map overlays: stall bubbles come only from real meal data (open tables, friends' meals today). Never turn "the first N open places" into bubbles.
- Parity seed (`seed:parity`): add rows in a per-WP file (`parity-<area>.ts`) called with one line from `seedParity`; never change existing parity rows or counts other screens depend on (v5's friends screen lists 3 friends; its wardrobe shows priced items unowned).
- Account export: pair tables must export only my side where the other side is someone's private action (`reports` → `reporter_id`, `blocks` → `blocker_id`).

## Known pitfalls (Phase 2, batch 4)

- Test writers: when a test simulates a client loop that sends only some states to the server (throttled sends, sampled ticks), assert the server against the LAST STATE ACTUALLY SENT, never the loop's final local state (WP2.8 replay test).
- Committed test-first tests from other WPs may be present and failing against stubs while you work; the brief's verify excludes them (`--exclude`). Never "fix" or skip them.
- Two workers can run e2e at once only on different ports: the brief gives `PORT`/`WEB_PORT`/`PARITY_API_PORT`/`PARITY_WEB_PORT`; prefix every `pnpm e2e` you run with them.
- pnpm 12 can relink `node_modules/.bin` shims when a script runs inside a `.ds-worktrees/*` worktree, pointing the MAIN tree's shims into your worktree; once the worktree is removed every tool breaks (`Cannot find module …/.ds-worktrees/<name>/node_modules/prettier/…`). If you see shims pointing into a worktree, say so in NOTES; the lead repairs it with `pnpm install --frozen-lockfile --offline` in the main tree.
- Signed-in is not enough for profile-backed queries (`me.get`, `demo.get`, anything reading `profiles`): a session mid-onboarding has no profile and they 404 (a console error that fails e2e). Gate them on `session.onboardingDone`, as `MapScreen`'s `useMapMe` call does.
- Detach every ds run that may take over a few minutes (`-d`), including small fix workers whose verify runs e2e.

## Known pitfalls (Phase 3, batch 1)

- Vitest runs as workspace projects, so test paths are project-relative (`src/privacy/x.test.ts`). `--exclude 'apps/server/src/privacy/**'` matches nothing; write `--exclude '**/privacy/**'`. A path FILTER (`pnpm vitest run apps/server/src/privacy`) works as expected.
- `ctx.keys` (APP_SECRET-derived HMAC keys) is optional on the Context type because hand-built test contexts omit it; a procedure that needs it throws INTERNAL_SERVER_ERROR when it's missing, never falls back to `DEV_APP_SECRET`.
- `node -e "require('h3-js')"` from the repo root fails (pnpm isolation); run probes from `apps/server` (`cd apps/server && node -e …`).
- Test writers: when a rule reads "as X, except Y" (zone counts = the §3.5 count without the 1.5 km-from-viewer test), add a case where ONLY Y differs (a viewer with no fix or 50 km away still gets zone counts). WP3.1 shipped `zoneCounts` reusing `countsForNearby`, which made every away-view zone empty, and no test caught it.
- Your Bash/Read tools can't open `/tmp/*` (outside the allowed dirs; only your ds scratch dir is). Files an e2e server writes for a spec to read (server logs) go in `e2e/.logs/` (gitignored), never `e2e/test-results/`, which Playwright wipes at run start.
- Use `PORT=… WEB_PORT=… pnpm e2e …` as the prefix form; `env PORT=… pnpm …` is denied.

## Known pitfalls (Phase 3, batch 2)

- E2E specs that move the server clock (`/api/dev/clock`) run in the `presence` project, named `*.presence.spec.ts`; that project runs with `workers: 1` because the clock offset is global to its server. Reset the offset to 0 in `afterAll`. Never move the clock from a spec in another project.
- A stranger is addressed only by today's ghost id. Resolve it server-side through the privacy engine (`resolveGhost`, the same path as `people.ghost`); never send or accept a stranger's user id on the wire.
- Shadow restriction is silent: a restricted user's actions return the normal success shape and nothing is delivered. Never return an error that tells them they're restricted.
- In-memory location caches (last fixes, push timestamps) are deleted as soon as the reason to keep them ends (share stopped or expired, user hidden, account deleted), not just overwritten later. Guarding reads isn't enough; raw coordinates must not linger.
- Bodyless tRPC mutations in server tests: send `content-type: application/json` (the app defaults it for empty-body `/api/trpc` POSTs since WP3.7, but don't rely on it in new client code).
- Parallel e2e workers: worktree `node_modules` are links into the main tree, so Vite's default optimizer cache (`node_modules/.vite`) was shared by every concurrent dev server and they kept invalidating each other ("Re-optimizing dependencies because vite config has changed" → page reload mid-test → flaky e2e). Since WP3.4 the web app's `cacheDir` is `apps/web/.vite-cache/<WEB_PORT>`: one cache per checkout AND per dev-server port (Playwright's projects start several Vite servers from one checkout, and the proxy port is part of the config hash); never point it back into `node_modules` or share it across ports. If you see that log line during a run, it's this, not your code.

## Known pitfalls (Phase 3 exit / Phase 4 start)

- Test writers: a stub whose `stop()`/`close()` throws inside a Fastify `onClose` hook surfaces as an uncaught exception and hangs vitest past every timeout. Stubs used in teardown must not throw; every wait-until loop needs a hard step bound and a clear failure message; never wrap the code under test in try/catch.
- Test writers: sampling with `taipeiMinute(at)` while ticking in sub-minute steps hits each minute more than once; guard with `at % 60_000 === 0` and count samples by hand (23:00–06:50 every 10 min is 48, not 47). Restore spies only after the step you want captured.
- Raw SQL in tests: check the column names in `apps/server/src/db/schema/` first (`conversation_members` has `member_key = 'u:' || userId`, no `user_id`). Fixture ids must be UUIDv7 (`createRuntimeIds`), never `randomUUID()`: output schemas reject v4 with a 500.
- Mock world (WP3.9): the driver (`apps/server/src/mock/driver/`) acts through `appRouter.createCaller` with a persona context and records reactions as `jobs` rows (`mock.react`). Every existing e2e server instance runs with `MOCK_DRIVER=off`; journeys that need moving strangers go in `*.mockworld.spec.ts` (own instance, ports base +6, `workers: 1`). The map shows ONE rotating intent bubble at a time (v5), so select intent ghosts with `[data-ghost-id]:has(.bm-say)`.
- Meal domain (WP4.1): pure rules live in `packages/shared/src/meals/` (`buildDeck`, `decide`, `rouletteStrip`, `rouletteFrame`, `nextMealState`, `afterLeave`); decisions are committed only through `apps/server/src/meals/decision-store.ts` (`commitDecision`/`commitRedeal`, compare-and-set on state + round). Pass `nodeHmacSha256` from `apps/server/src/meals/hmac.ts` to `decide`. Don't re-implement any of it in routers.
- E2E tRPC stubs: the web client batches every call (`/api/trpc/a,b?batch=1`), so a glob like `**/api/trpc/places.nearby**` misses or breaks batched requests. Always stub with `stubTrpc(page, procedure, data)` from `e2e/lib/trpc-stub.ts`.
- E2E and the time of day: real-clock instances enter night mode 23:00–07:00 Taipei (the machine is UTC), which hides ghosts and skips presence snapshots. Specs that need people on the map pin a weekday daytime with `startDaytimeClock` from `e2e/lib/daytime.ts` (server offset + `page.clock.setFixedTime`, moved together).
- The contrib spec rewrites `design/new-screens/*.png` on every run; restore them with `git checkout -- design/new-screens` before finishing, never commit the regenerated files.
- `--repeat-each` only for specs written to be repeat-safe (the mockworld spec is; most aren't: same phone → OTP resend window, same place → duplicate).
- E2E isolation: never sign in as a seeded persona (阿哲, 小美, …) when the spec asserts on that account's counts or badges: every user another spec onboards gets a starter pack that messages 小美 and friends all four, so shared persona state changes mid-test under `--workers=2`. Onboard a throwaway user instead (OTP + onboarding mutations; pattern in `e2e/tests/dm.spec.ts` `onboardPeer`).
- Map queries must not follow every fix: the joystick emits a fix per animation frame. Query inputs derived from the fix go through the settled fix (`MAP_PLACES_FIX_DEBOUNCE_MS` in `MapHost.tsx`).

## Known pitfalls (Phase 4, WP4.2)

- A shareable token (invite link, QR) is never an identity. Joining through a link mints a fresh per-guest token (`newGuestToken`) for the cookie; storing the link token's hash as the guest's identity made everyone holding the link the same guest (WP4.2 review). Test any link flow with TWO clients using the same link.
- Meal transitions: one call = one version bump and one `meal.changed` per recipient, published after commit (`apps/server/src/meals/fanout.ts`). Members go on the wire as the opaque meal `ref` (`apps/server/src/meals/refs.ts`), never `u:<id>`, except for me and my friends.
- Test writers: a helper that "plays N rounds" must read the current round first; tests that call it twice otherwise assume a fresh meal. Race tests (`Promise.all` of two mutations) must accept either winner and assert the invariant (one decision, one event set), not who won.
- Contract tests that assert a stub's 501 become obsolete when the implementation lands; write them against something that stays true (e.g. 404 for an unknown id).

## Known pitfalls (Phase 4, batch 2: WP4.3–4.6)

- An exception inside a realtime event handler (`apps/web/src/lib/events.ts`) used to close the SSE subscription silently: every later event for that tab was lost, with no console error (WP4.3: the `message` handler assumed infinite-query pages, but the meal page caches `conversations.messages` as a single page). Handlers must accept every cache shape a screen uses for that query (single page `{items}` and infinite `{pages}`), and the dispatch is guarded so a throw is logged as a console error instead of killing the stream. When you add a new query shape for an existing procedure, check the event handlers that patch it.
- Meal screens take ids as query params (`/meal?id=`, `/choose?id=`, `/meal-chat?id=`, `/table?id=`); the guest link is `/j/:token`. Use `useMeal`/`useMealIdParam` (`apps/web/src/screens/meals/useMeal.ts`) and `useViewer()` (user / guest / anon); the event stream runs for guests too.
- E2E for meals: helpers in `e2e/lib/meals.ts` (`onboardUser`, `befriend`, `createMeal`, `nextMeetAt`, `inviteLinkPath`, `trpcGet/Post`). New users get mock starter-pack invites and meals, so select cards by the other user's name, never "the first card".
- Contract smoke tests must not assert stub placeholder text (`WP 待做`); assert something that stays true once the screen is built.
- Timed-out workers leave their last `verify.sh` running and holding the e2e ports. Run one spec at a time while iterating, and let ds run the full verify.
- E2E setup must not sign users in through the OTP flow: every spec in a run shares one server and 127.0.0.1, so `OTP_SENDS_PER_IP_PER_HOUR` (20) trips once a run onboards more than 20 users (429 on `auth.requestOtp`). Use `onboardUser` from `e2e/lib/meals.ts` (dev session + onboarding mutations); only the auth/onboarding specs exercise the OTP flow.
- `git add` is denied to workers in the main tree: a conflict-resolution worker leaves the files resolved but unstaged, and the lead stages them.

## Known pitfalls (WP4.7 + WP5.4)

- Test writers: raw SQL in tests must match the real schema (`apps/server/src/db/schema/*`), CHECKs included. WP4.7's frozen tests had to be fixed twice by the lead: `meal_invites` has no `expires_at` (expiry is `status = 'expired'`), a user row in `meal_members` needs `user_id` with `member_key = 'u:' || user_id`, and `meals.create` rejects a `meetAt` off the `MEAL_MEET_STEP_MS` (5 min) grid, so after a test moves the clock, round `meetAt` up to the grid.
- Test writers: never drive a state through a procedure the spec forbids for that caller. A requester is not a member, so `meals.leave` answers 404 (§8.9, pinned by `meals-auth.test.ts`) and there is no withdraw procedure; end a request with a direct row update in the test.
- Mock driver: a `mock.react` job means exactly one persona reaction, and existing driver tests count them. Other driver bookkeeping (e.g. the open-table dedupe markers) uses its own job kind (`mock.table`).
- Rewards: credit Bites/XP only through `earn` / `earnInTx` (`apps/server/src/rewards/ledger.ts`). Never insert `ledger` rows or set `profiles.bites_balance` / `total_xp` by hand outside seeds; the nightly `ledger.audit` flags cache ≠ sum.
- Never start a second Playwright run in the same checkout while one is running, even on other ports: every run wipes that checkout's `e2e/test-results/` at start, and the first run then dies on a missing trace file (ENOENT under `.playwright-artifacts-*`). Parallel e2e needs separate worktrees.
- At `--workers=3` the load-sensitive timing checks in `meal-deck.spec.ts` (next card ≤ 420 ms, roulette skew ≤ 500 ms) and the map-dice parity screenshots (30 s) can fail under CPU contention and pass alone at `--workers=1`. Re-run a failure alone before treating it as a regression.
- The parity world is shared by every parity seed: data seeded for one screen (e.g. WP4.4's decided meals at 巷口咖哩 12:10) shows up on others (the map-half row's 「4 人想約飯 12:10」). Before adding parity rows, check which other parity screens read the same tables (places, meals, intents, ledger).

## Known pitfalls (Phase 5 batch A)

- Test writers: smoke-run every fixture helper once on a fresh `createTestDb()` before handing over (a test that calls each insert helper with its defaults). Three frozen WP5 fixtures violated CHECKs the stubs never reached: `places.source 'seed'` (allowed: mock|user|admin), `visits.method 'button'` (auto|manual), `meals.mode 'decide'` (swipe|fixed). Read the enum in `apps/server/src/db/enums.ts` for every literal you write.
- Test writers: verify a generated test input actually carries the property under test. sharp's `withExif({IFD0:{Orientation:'6'}})` produced orientation 1; use `.withMetadata({ orientation: 6 })` for an oriented fixture, and assert the fixture's own metadata first.
- Strangers see a fix only ≥ 10 min old (`rules.md` §3.2): tests that expect ghosts must record fixes at `now − 11 min` with a mutable clock, then snapshot at `now`.
- `nav.route` coordinates stay out of logs via `PRIVATE_TRPC_PROCEDURES` in `apps/server/src/app.ts`; add any new query that takes coordinates there.

## Known pitfalls (Phase 6)

- Never run a long command (the full verify, `pnpm e2e`, full vitest suites) as a background task and then wait on it. Run e2e in the FOREGROUND, one spec at a time, `--workers=1`. Two Phase 6 workers timed out while waiting on a background verify; its Playwright servers kept the e2e ports, so the launcher's own verify failed with "port already used". The launcher runs the full verify after you finish; you don't need to.
- Frozen-test writers: read each procedure's zod input/output in `packages/shared/src/*-api.ts` before calling it (`places.search` returns `{places, cuisines, locations}`; `places.photos`/`places.comments` take `{id}`; `places.photos` returns a plain array). WP6.7's frozen tests had to be fixed by the lead for these.
- Security headers, CSP and the Origin check live in `apps/server/src/app.ts` hooks (WP6.4). A new external host (tiles, fonts) must be added to the CSP origins, or the browser blocks it and e2e fails on console errors. `/api/dev/*` is exempt from the Origin check (DEV_AUTH only).
- Dependencies: never add `minimumReleaseAgeExclude` entries or set `allowBuilds: <pkg>: true` in `pnpm-workspace.yaml` to get an install through. Pick a version older than pnpm's release-age window (e.g. jose `6.2.19`, not a day-old `6.3.1`) and deny optional postinstalls (`'<pkg>': false`). If pnpm still refuses, stop and report the message.
- Env-prefixed commands (`WEB_PORT=… PORT=… pnpm …`) and `bash -c '…$var…'` are denied in the worker sandbox. Don't retry them in other forms; when the verify needs custom e2e ports, finish and let ds run the verify (it is a pre-approved script). Port 5181 may be held by another session's dev server.
- Firebase Phone Auth (2026-12-09): only `apps/web/src/auth/firebasePhone.ts` may import `@firebase/*` (ESLint enforces it; it's loaded by a dynamic `import()`). The server picks one phone provider: `FIREBASE_PROJECT_ID` set → OTP procedures answer 412 `PROVIDER_DISABLED`. E2E and dev always run on OTP.
