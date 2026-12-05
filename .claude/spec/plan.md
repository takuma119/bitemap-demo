# Build plan

Seven phases, 51 work packages (WPs). Data is mock on a real map, and users can add to it (user, 2026-12-05; `rules.md` §20–21). Phase 1 (accounts) and Phase 2 (the real map) run in parallel, honouring the user's "alive map first". Sizes: **S** = one worker, short; **M** = one or two workers; **L** = several workers or worktrees. **[test-first]** = a test worker writes the acceptance tests from `rules.md` first; they're committed; the implementer must make them pass without editing them (`git diff --quiet <test-commit> -- <test files>` is part of its verify).

## How each WP runs (Claude's side)

1. Contract check: the schemas, constants and procedure signatures the WP needs exist (`data-and-api.md`); if not, a small contract worker adds them first.
2. Tests (test-first WPs) → commit → implementation worker(s) in worktrees → Claude reviews the diff (full read for auth, privacy, ledger, money-like and migration code) → targeted verify → land → full `pnpm check` (+ the relevant e2e).
3. Report to Neon: changed areas, verify output, deviations, open questions. Spec updated if behaviour changed.

**Definition of done (every WP):** acceptance lines met; new tests for the risky behaviour; `pnpm check` green; touched journeys' e2e green; parity thresholds met for touched screens; no console errors; spec in sync.

**Parity (UI WPs):** app screens rendered from `seed:parity` with the clock frozen at a weekday 12:08 Taipei, compared with the v5 prototype shots from WP0.4. Pixel mismatch ≤ **3%** (pixelmatch threshold 0.1) outside masked regions; mask the map, text inputs and anything time-varying. Claude also looks at every pair side by side before the WP closes.

## Milestones the user can try (temporary HTTPS link via `cloudflared tunnel --url`)

| Milestone | After | What works |
|---|---|---|
| M1 | P1 + P2 | Sign in with a phone code (dev sink), onboarding, the real map of 中原 with 140 mock places, 示範位置 + joystick to explore from anywhere, list, place card, search, dice, add and edit places, crowd tags |
| M2 | P3 | Mock strangers wandering with intents, wave → replies, the starter pack, friends (mock and real), DMs, precise share, safety |
| M3 | P4 | Meals with mock friends, real friends and LINE guests: swipe together, shared roulette, chat |
| M4 | P5 | Walking directions, arrival, stamps, 成局 (mock friends turn up too), photos, Bites, levels, passport, wardrobe, rankings |
| M5 | P6 | Push, PWA install, mock-world controls, deployed at the real hostname |

---

## Phase 0: Foundations

| WP | Title | Size | Needs | Parallel |
|---|---|---|---|---|
| 0.1 | Repo scaffold and toolchain | M | decisions D1–D3 | first, alone |
| 0.2 | API + realtime spike | M | 0.1 | with 0.3, 0.4, 0.5 |
| 0.3 | Design-system port and app shell | L | 0.1 (0.4 for parity) | yes |
| 0.4 | Prototype harness and reference shots | S | 0.1 | yes |
| 0.5 | Shared package: catalogs, constants, time and geo utils | S | 0.1 | yes |
| 0.6 | DB schema v1, migrations, seeds | M | 0.5 | with 0.7 |
| 0.7 | Creature renderer | M | 0.5 | with 0.6 |

**0.1:** `git init` (local), pnpm workspace (`apps/web`, `apps/server`, `packages/shared`, `e2e`), TS strict, ESLint, Prettier, Vitest projects, Playwright (Chromium, 394×853 DPR 2, flags `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`, ≤ 2 workers), scripts `dev` / `build` / `check` / `e2e` / `db:*`, `.env.example`, README dev section.
*Accept:* `pnpm install && pnpm check` green; `pnpm dev` → web on :5180 and `GET :5181/healthz` → `{ok:true}`; the e2e smoke (page title BiteMap) passes.

**0.2:** Fastify + tRPC 11, cookie-session context, `events.stream` SSE subscription with tracked ids and a 10-minute replay ring, in-process bus, and the web client links (split: batch HTTP + subscription) with the event router skeleton.
*Accept:* tests show (1) 3 events delivered, a drop, then a reconnect with `lastEventId` → only the missed events; (2) two users' streams isolated; (3) unauthenticated stream rejected; (4) works in dev (Vite proxy) and in the production build (server serves the SPA). If SSE can't meet this, switch to the tRPC WebSocket link and report.

**0.3:** `tokens.css` (light/dark), self-hosted fonts, components from `design.md` §4 (shell, controls, content, wheel), the overlay-route system (base screen + scrim), theme switch, the icon component (from `kit.js` paths), and a dev-only `/__gallery` with every component in light and dark plus the colours page.
*Accept:* 12 component crops vs the prototype ≤ 2% mismatch; wheel tests (36 px rows, 5/3 visible, 70 ms settle, tap-to-select); no console errors.

**0.4:** `design/v5-prototype/harness.html?screen=<id>&theme=light|dark` renders one phone screen at 394×853 without the review bench (the only file added to the prototype). `pnpm shots:v5` captures 45 × 2 PNGs into `design/v5-shots/` with the clock frozen and finite animations finished. Also an `expectParity(page, id, theme, {masks, max})` helper.
*Accept:* 90 PNGs; a second run is pixel-identical; helper unit-tested.

**0.5:** catalogs (cuisines with zh, icon, tint, OSM tags; taste tags; budget bands; species; colours; hats; accessories; titles; item catalog), `constants.ts` with every number in `rules.md`, Taipei time utils, geo utils (haversine, destination, bearing, point-to-line), core zod schemas, clock abstraction.
*Accept:* unit tests for day boundaries and the night window; geo utils vs reference values.

**0.6:** Drizzle schema for every table in `data-and-api.md` §1, migrations, connection (WAL, FKs). `seed:base`: town 中原大學 with spots 校門口 / 圖書館前 / 夜市入口 / 中北路口 / 實踐路, zones 夜市一帶 / 實踐路一帶, coordinates verified against OSM (sources recorded), plus a small places fixture for tests (WP2.1's `seed:mock` builds on it). `seed:parity`: the v5 world at fixed times and positions.
*Accept:* migrate from empty; reset works; `seed:parity` reproduces the prototype's entities (6 people, 7 places with v5 fields, 午餐四人組 at 3/4 swiped, 一起吃 拉麵職人 decided, the 小美 DM, the invites); FK tests. Claude reviews the full schema before anything builds on it.

**0.7:** parametric `<Creature>` per `design.md` §5 (palette and layer extraction scripts, per-species anchors, visual-bounds centring) and a contact-sheet generator.
*Accept:* every species × colour × idle/walk/eat/sleep matches the original SVG ≤ 1% at 128 px; the pig with each hat or accessory matches its original ≤ 1%; the contact sheet of other species wearing hats and accessories goes to the user for a look (manual gate).

**Exit P0:** checkpoint commit (if allowed); the user sees the gallery and the creature sheet.

## Phase 1: Accounts and onboarding (parallel with Phase 2)

| WP | Title | Size | Needs |
|---|---|---|---|
| 1.1 | Auth, OTP, sessions [test-first] | M | P0 |
| 1.2 | Onboarding screens + profile APIs | M | 1.1 |
| 1.3 | Me, settings, account, legal | M | 1.2 |

**1.1:** `rules.md` §1; SMS adapter interface + dev adapter (code in server log); auth router; session middleware; rate limits; guest-session plumbing.
*Accept:* all §1 tests; e2e: phone → code from the dev sink → signed in → reload keeps the session → logout.

**1.2:** the five onboarding screens; `me.setCreature / setTaste / setVisibility / joinTown / completeOnboarding`; `towns.nearest`; first-run routing; location permission flow.
*Accept:* parity for the 5 screens (light and dark); e2e full onboarding with geolocation at 校門口 → joined 中原; skipping taste works; a returning user skips onboarding.

**1.3:** `me` (live data), `settings`, `profile-edit` (new), handle rules, logout, export, delete account, legal pages (drafts marked DRAFT).
*Accept:* parity for me and settings; server tests show deletion removes PII and anonymises messages, and the export covers every user-linked table.

## Phase 2: Map and places (parallel with Phase 1)

| WP | Title | Size | Needs |
|---|---|---|---|
| 2.1 | Mock world seed: places on real streets, personas, history, starter pack [test-first: hours, §20.5 seed tests] | L | P0 |
| 2.2 | Add and edit places [test-first: §21.1–21.2] | M | 1.1, 2.1, 2.3 |
| 2.3 | Map engine, toy-town styles, cameras, overlays, geolocation | L | P0 |
| 2.4 | Map-home sheet, nearby list, place card | M | 2.1, 2.3 |
| 2.5 | Search incl. 注音 [test-first: matcher] | M | 2.1 |
| 2.6 | Dice, night map, away map | S | 2.3 |
| 2.7 | Crowd tags + comment list on the place card [test-first: §21.3] | S | 1.1, 2.4 |
| 2.8 | Demo location: 示範位置, joystick, ×16 clock [test-first: §18] | S | 1.1, 2.3 |

Start 2.1 and 2.3 together; then 2.4, 2.5, 2.6 and 2.8; then 2.2 and 2.7.

**2.1:**
- Town, spots and zones with coordinates verified on OSM (sources recorded).
- The one-off placement script: Overpass street lines for the town → shop-front points, committed as JSON; never run in tests.
- The 140 mock places per `rules.md` §20.1, the 7 v5 places exact; hours normalisation (§2); search index fields (§14).
- Personas (4 friends, 30 strangers, 300 history) with habits; the 180-day history generator; the §13 pure stats functions (5.7 adds the job and screens).
- The starter-pack generator (§20.2) as a pure function plus its writer; `seed:mock`.

*Accept:* §2 and §20.5 seed tests (determinism, radius, ≥ 8 per cuisine, the 7 places' stats within ±1 point, starter pack once with relative times). A screenshot of all mock places on the real map goes to the user to check that shops sit along streets.

**2.2:** `place-new` (from a map long-press, the empty search result or the place picker), `place-edit` (fields plus hours editor), the duplicate dialog, edit history, revert, 「營業時間正確」, `places.create / edit / confirmHours / history / revertEdit / remove`, search index refresh, limits.
*Accept:* the §21.1–21.2 parts of §21.7; e2e: user A long-presses to add 「測試小吃」 → it appears on user B's map and in B's search; A edits the hours → the card shows 「今天確認」; the creator's revert restores the old hours.

**2.3:** one shared MapLibre instance across map screens; light and night style JSON (`design.md` §7); camera presets and eased transitions (zoom past ~19 → street); the overlay system (labels with §16 decluttering, bubbles, creature markers, me marker); the geolocation service (watch, throttle, permission states); `presence.update` stub (stores the fix only); town detection; locate; automatic map-home / map-night / map-away switching. Verify the tile provider's terms; WebGL missing → list fallback.
*Accept:* e2e at 校門口 shows the mock places' labels; `page.clock` 23:30 → night style with my sleeping creature; geolocation in Taipei → map-away pill; first map render < 3 s (measured in the e2e run); decluttering unit tests.

**2.4:** map-home chrome (pills, sheet, chips), map-half (§15 picks + paginated list), map-place (detail, favourite, share, `place-report` sheet), `places.nearby / get / picks / favorite / report`, walking estimates.
*Accept:* parity of sheet and card regions (map masked); API tests for each filter and stable pagination; e2e: chips change both labels and list; a favourite persists.

**2.5:** §14 matcher, `places.search`, recent searches, map-search with a real input and quick filters.
*Accept:* §14 tests; e2e: typing ㄋㄖㄇ lists 牛肉麵 places first with the 注音 tip; recent searches saved and deletable.

**2.6:** §17 dice with the hop animation over visible labels; map-night sheet; map-away (zone counts arrive in 3.1).
*Accept:* §17 tests; e2e dice → result card, reroll excludes the previous pick, reduced motion shows the result at once.

**2.7:** crowd-tag chips on the place card (toggle vote, badges at ≥ 3), the latest 3 comments plus `comments-list` (mock comments until 5.2 lets users post), quick filters 一個人吃 / 不用排隊 wired to tags.
*Accept:* §21.3 tests; e2e: three users vote 一個人吃 OK → the badge appears and the quick filter lists the place.

**2.8:** settings rows (示範位置, 搖桿移動, 計時加快), the offers on map-away and at the onboarding location step, client-side GPS substitution with the `spoofed` flag, the joystick overlay.
*Accept:* §18 tests; e2e: geolocation in Taipei → turn on 示範位置 at 校門口 → map-home at 中原; the joystick moves me along a street and the map follows.

## Phase 3: People and privacy

| WP | Title | Size | Needs |
|---|---|---|---|
| 3.1 | Privacy engine + presence + ghosts on map [test-first] | L | P1, 2.3 |
| 3.2 | Visibility, home zone, 立刻隱身 | S | 3.1 |
| 3.3 | Intents + bubbles | S | 3.1 |
| 3.4 | Ghost card, wave, message requests [test-first: §6] | M | 3.1, 3.6 |
| 3.5 | Friends (search, QR, requests, suggestions) | M | P1 |
| 3.6 | Conversations, DM, realtime, report/block sheets | M | P1, 0.2 |
| 3.7 | Precise share [test-first] | M | 3.1, 3.5 |
| 3.8 | Safety center, blocks, reports [test-first: §5] | M | 3.6 |
| 3.9 | Mock people driver: movement, intents, open tables, reactions to waves, DMs, friend requests; starter pack wiring [test-first: §20.3–20.5] | M | 3.1–3.6, 2.1 |

Start 3.1, 3.5 and 3.6 together; then 3.2, 3.3, 3.4, 3.7 and 3.8; then 3.9.

- **3.1** *Accept:* every §3 and §4 test; e2e with contexts A (anon), B (count) and C (hidden) near 校門口: viewer D sees only A, and only after advancing 10 min; count = 2; C nowhere; log capture shows no coordinates.
- **3.2** *Accept:* parity for visibility; server tests show 立刻隱身 stops shares and ends the intent; the home-zone screen goes to the user for a look.
- **3.3** *Accept:* §7 validation tests; e2e: A's nearby intent appears on A's ghost for B after the delay; a friends-only intent stays hidden from strangers.
- **3.4** *Accept:* §6 tests; e2e: B waves at A's ghost → A sees the alias-only request → accept → both see real names in the DM.
- **3.5** *Accept:* phone search is exact-only, honours the setting and is rate-limited (tests); e2e adds a friend by handle and by QR token.
- **3.6** *Accept:* e2e 2-user chat delivers in < 1 s; unread badges update; a block hides the conversation and rejects sends; sends with a `clientId` are idempotent.
- **3.7** *Accept:* §3.8 test 9; e2e: A shares 15 min with B → B's map shows A's live pin following A's geolocation; gone after 15 min.
- **3.8** *Accept:* §5 tests (block matrix, restriction threshold); parity for safety.
- **3.9** *Accept:* §20 driver and switch tests; e2e: a new user at 校門口 at 12:00 sees ≥ 5 ghosts after the delay and gets the starter pack (4 friends, invite, request, open table, DM); waving at a stranger with an intent → accepted within 90 s with a reply; 示範資料 off hides all of it.

## Phase 4: Meals

| WP | Title | Size | Needs |
|---|---|---|---|
| 4.1 | Meal domain: state machine, deck, decide, roulette [test-first] | M | P0 |
| 4.2 | Meal and guest APIs, jobs, events | M | 4.1, P3 |
| 4.3 | meal-new, meal page, invites, meals-home, guest | M | 4.2 |
| 4.4 | Deck, deck-strip, deck-win, roulette UI (synced) | L | 4.2 |
| 4.5 | Meal chat, quick replies, ETA chips | M | 4.2, 3.6 |
| 4.6 | Open tables (eligibility, requests, approval) | M | 4.2 |
| 4.7 | Mock friends in meals: join, swipe, chat; the starter meal [test-first: §20.3 meal reactions] | M | 4.2–4.5, 3.9 |

4.1 can start during Phase 3. 4.3–4.6 run in parallel.

- **4.1** *Accept:* every §8 test (20k-case oracle, determinism, fairness ±1.5%, redeal cap, concurrency, `strip[15] = winner`).
- **4.2** *Accept:* authorisation tests (non-members 404; guests scoped to their meal; tally hidden until the caller finished); deadline and window jobs under a fake clock; one event per transition.
- **4.3** *Accept:* parity for meal-new, meal, meals-home, guest; e2e: A creates a meal inviting B, B accepts from the invite card, C joins through the link as a guest.
- **4.4** *Accept:* gesture tests (45 / 90 px, fly 520 px / 22°, 280 ms); e2e with 3 contexts → a 2-way tie → all three see the same roulette winner and finish within 500 ms of each other; the unanimous path → deck-win on all; parity of static states.
- **4.5** *Accept:* e2e 3-way chat including the guest; the 我到了 150 m rule tested server-side; parity for meal-chat.
- **4.6** *Accept:* eligibility matrix tests (women-only, same school, full, blocked); e2e request → approve → names revealed; parity for table.
- **4.7** *Accept:* e2e with one real user: a meal inviting 阿哲 and 小美 → both join, finish swiping within 60 s, the decision lands (deck-win or roulette); the starter 四人組 meal completes the same way; a persona's open table approves the user's request.

## Phase 5: Go, stamp, play

| WP | Title | Size | Needs |
|---|---|---|---|
| 5.1 | Routing provider + map-nav + ETAs | M | 2.3, 4.2 |
| 5.2 | Visits and stamps engine + arrive/stamp/stamp-dry [test-first] | L | 2.3 |
| 5.3 | 成局 + reliability + group image [test-first: §11] | S | 5.2, 4.2 |
| 5.4 | Bites ledger, caps, check-in, bites screen [test-first] | M | P1 |
| 5.5 | XP, levels, titles, levelup, passport, bitecard | M | 5.4, 5.2 |
| 5.6 | Wardrobe catalog, buy, equip, unlocks [test-first: §12.6] | M | 5.4, 0.7 |
| 5.7 | Revisit stats, rankings, picks from stats [test-first: §13] | M | 5.2 |
| 5.8 | Place photos: upload, metadata stripping, caps, viewer, reports [test-first: §21.5] | M | 5.2, 2.4 |
| 5.9 | Mock friends walk and arrive (ETAs, 成局 with the real user) | S | 5.1, 5.3, 4.7 |

5.1, 5.2 and 5.4 start together.

- **5.1** *Accept:* §10 tests; e2e with a scripted walk → the turn card updates, arrival opens map-arrive, the other member's ETA chip counts down.
- **5.2** *Accept:* every §9 test; e2e: walk to a place → arrival modal → advance 180 s → stamp-dry with +30; the early-press path; the leave-early void; parity for the three screens.
- **5.3** *Accept:* §11 tests; e2e: two members arrive → both see 成局 and +40; the friend suggestion appears.
- **5.4** *Accept:* §12.1–12.4 tests (cap remainder, idempotency, concurrent credits); parity for bites.
- **5.5** *Accept:* level-curve and title tests; parity for levelup, passport, bitecard; the 月食記 image renders.
- **5.6** *Accept:* §12.6 tests; e2e: buy and equip a hat → a stranger sees the hat on the ghost (and no accessory).
- **5.7** *Accept:* §13 tests including the cold-start switch; parity for rank; the nightly mock upkeep (§20.3) keeps 本週熱門 non-empty.
- **5.8** *Accept:* §21.5 tests (an EXIF-GPS JPEG comes back metadata-free; caps; permissions); e2e: add a photo from stamp-dry → another user sees it on the card; 3 reports hide it.
- **5.9** *Accept:* e2e at ×16: a decided meal with 阿哲 → his ETA chip counts down → the user walks there with the joystick → both arrive → 成局 for both.

## Phase 6: Production

| WP | Title | Size | Needs |
|---|---|---|---|
| 6.1 | Notifications center, web push, PWA install | M | P5 |
| 6.2 | Mock world controls: global switch, wipe script, admin mock/real counts | S | 3.9 |
| 6.3 | Deploy: systemd, tunnel hostname, backups, redaction | S | D2 |
| 6.4 | Security and privacy audit | S | 6.1–6.3 |
| 6.5 | Real-device QA and performance | S | 6.3 |
| 6.6 | LINE and Google linking (needs D13 keys) | M | P1 |
| 6.7 | Minimal admin (reports queue, ban, hide/restore places, photos and comments, merge duplicate places) | S | 3.8, 2.2 |
| 6.8 | Optional: 3D toy stalls and trees | L | 2.3 |

- **6.1** *Accept:* §19 trigger tests; deep links open the right screen; the user checks push on an installed iPhone PWA and on Android (checklist).
- **6.2** *Accept:* `MOCK_WORLD=off` hides every persona row and stops the driver (test); `pnpm mock:wipe --dry-run` lists what it would delete; the admin page shows mock vs real counts.
- **6.3** *Accept:* the app is reachable at the public HTTPS hostname (the user adds it in Cloudflare); it survives a restart; the nightly backup file exists; no secrets in the repo; logs show no coordinates.
- **6.4** *Accept:* a generated authorisation matrix covers every procedure × auth level; rate-limit tests; CSP present; `pnpm audit` shows no high-severity issues; Claude reads the full auth, privacy and ledger diffs.
- **6.5** *Accept:* the checklist passes on iOS Safari and Android Chrome (or has tickets); the map is interactive in < 3 s on the user's phone over 4G.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| The real map looks less charming than v5's painted town | Style pass against the v5 plates in WP2.3 with the user's sign-off; optional 3D toy layer (6.8) |
| Mock shops land in odd spots (inside buildings, on campus) | Placement along real street lines; the user checks a screenshot in 2.1; anyone can move a pin (§21.2) |
| Mock world feels canned | Varied persona habits and timings, nightly upkeep, real users mixed in; 示範資料 can be switched off |
| Open contributions get abused (fake places, spam photos) | Duplicate checks, daily limits, rewards only when someone else visits, reports with auto-hide, admin tools, photo metadata stripping |
| GPS jitter breaks arrival/stamps | Radii, accuracy filter and void rules in §9 with tests; manual 我到了 for 成局 |
| Free public services (tiles, Overpass, OSRM) rate-limit or change | Provider interfaces, caching, self-host fallbacks named in `architecture.md` |
| Privacy leak through presence | Pure engine, test-first, property tests, log redaction tests, Claude reads every privacy diff |
| iOS PWA limits (no background location, push only when installed) | v5 copy already says updates happen while open; install prompt; push optional |
| Shared VM (CPU/RAM/disk, other agents) | ≤ 2 browsers, < 500 MB app RSS, no large downloads, `ds-worker.md` safety rules |
