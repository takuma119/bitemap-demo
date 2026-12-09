# Architecture

The user accepted these defaults on 2026-12-05. Items tagged **(D#)** point to that decision in `decisions.md`. Items tagged **(spike)** are confirmed by a small proof in Phase 0 before anything builds on them.

## 1. Shape

- **One TypeScript monorepo**, pnpm workspaces, Node 22 (installed: v22.23.5), TypeScript strict everywhere.
- **PWA front end** (React SPA) and **one Node server** (API + realtime + scheduled jobs + serves the built SPA).
- **SQLite** database through an ORM with migrations. Single node; the realtime fan-out is in-process.
- **Real map:** MapLibre GL JS with OSM vector tiles in a custom toy-town style, plus DOM overlays for v5's labels, bubbles and creatures **(D1)**.
- **Data is a mock world on the real map** (`rules.md` §20): fictional places and personas at real coordinates, kept alive by an in-process mock driver. Real users add and correct places (`rules.md` §21).
- Runs on this VM as a user service behind the existing Cloudflare Tunnel **(D2)**.

Why: one language and shared types end to end keeps parallel workers from drifting apart. SQLite needs no install and gives each test an in-memory database, which suits AI workers. A single process avoids distributed-systems work a proof of concept doesn't need. The ORM keeps a later move to Postgres/PostGIS a port rather than a rewrite.

```
~/claude/bitemap/
├─ apps/
│  ├─ web/            React 19 + Vite + React Router 7 (SPA), TanStack Query via tRPC, MapLibre, PWA
│  └─ server/         Fastify 5 + tRPC 11 (queries, mutations, SSE subscriptions), jobs, mock driver, seeds, one-off scripts
├─ packages/
│  └─ shared/         zod schemas, catalogs (cuisines, species …), constants, PURE domain logic + tests
├─ design/            v5 prototype (read-only reference), generated v5 screenshots, references
├─ e2e/               Playwright specs (multi-user journeys, parity vs prototype)
└─ .claude/           spec/, ds-worker.md (worker house rules)
```

## 2. Front end (`apps/web`)

- React 19, Vite (current major), React Router 7 in SPA mode; routes = screen ids (`screens.md`). Overlay screens render over their base route with a scrim, as in v5.
- **Data:** tRPC client with TanStack Query (`@trpc/tanstack-react-query`). One SSE subscription per tab (`events.stream`) feeds a small event router that invalidates or patches queries (`data-and-api.md` §3).
- **Styling:** plain CSS. `tokens.css` holds the v5 colour, type and shadow tokens, light plus `.dark`. Component CSS is ported from `design/v5-prototype/css/phone.css` (keep v5's class names; new classes get a `bm-` prefix). No CSS framework.
- **Fonts:** self-hosted Huninn (display) and Noto Sans TC (UI) via `@fontsource`; PingFang TC first in the stack on Apple devices, as v5.
- **Map:** MapLibre GL JS (see §6). Overlays are `maplibregl.Marker` DOM elements (labels, bubbles, creatures), positioned by lng/lat. No second WebGL context: small map previews (meal-new, intent, home-zone) use either the same map instance moved off-screen or a static image of the style.
- **Creatures:** a parametric `<Creature species colour state hat acc size/>` SVG component (`design.md` §5).
- **PWA:** `vite-plugin-pwa`: manifest (standalone, theme colours, creature icons), service worker (app shell caching, web push, `notificationclick` deep links), install prompt UI.
  - **As built (WP6.1, lead 2026-12-08):** no `vite-plugin-pwa` (it pulls in workbox; disk is tight). A hand-written `apps/web/public/sw.js` (shell cache, network-first navigations, `push` → always `showNotification`, `notificationclick` → focus + navigate to a sanitised same-origin `href`), `manifest.webmanifest` and creature icons rendered once by `apps/web/scripts/make-icons.mjs` (192, 512, 512 maskable, 72 badge, 180 apple-touch). The SW registers in production builds (or with `?sw=1` in dev), never in parity mode. 設定 → 通知 subscribes with `notifications.pushConfig`'s VAPID key; the install card (`beforeinstallprompt`, iOS instructions, 14-day snooze) shows on 通知 and 設定.
- **Geolocation:** `watchPosition` while the app is visible (high accuracy during navigation and arrival, balanced otherwise). Fixes go to `presence.update` (throttled: every 10 s when moving > 15 m, every 15 s while a visit is dwelling or navigation is on, every 30 s when still; pause when hidden). Wake Lock during navigation and arrival. With 示範位置 on, a spoofed source (spot plus joystick) replaces `watchPosition`, and its fixes carry `spoofed: true` (`rules.md` §18).
- **Clock:** every time-dependent UI reads an injectable clock (tests; the per-user ×16 speed-up, `rules.md` §18).
- **Photo upload:** the client resizes to ≤ 1600 px on a canvas and re-encodes (WebP, else JPEG) before `POST /api/places/:id/photos`; the server re-encodes again (§3).
- **Desktop ≥ 600 px:** a centred phone-width column (394 px design width, scaled up to 430); no fake status bar.

## 3. Server (`apps/server`)

- **Fastify 5** host with the **tRPC 11** adapter at `/api/trpc`. Plain routes for things tRPC doesn't fit: OAuth redirects and callbacks, data export download, photo upload (raw image body on one route, no multipart; WP5.8) and `/media/*` files, health, SPA fallback.
- **Validation:** every input is a zod schema from `packages/shared`. Every procedure declares its auth level: `public`, `guest` (meal-scoped LINE guest), `user`, `admin`.
- **Authorisation helpers** are checked in every procedure: meal membership, conversation membership, friendship, block filter (blocked pairs never see or count each other anywhere).
- **Realtime (spike):** tRPC subscriptions over **SSE** (`httpSubscriptionLink`) using tracked event ids so a reconnect resumes from `lastEventId`. One stream per signed-in tab carries all of that user's events. Fan-out: an in-process event bus keyed `user:{id}`, `meal:{id}`, `conv:{id}`. If the app ever runs on several nodes, swap the bus for Redis pub/sub. *Spike acceptance:* a client receives 3 tracked events, drops, reconnects with `lastEventId` and gets only the missed ones; two users' streams never cross.
- **Presence store:** in memory only (no DB, no logs). Per user: the last ~15 minutes of fixes (for the 10-minute stranger delay), the current place geofence state and the current navigation ETA. Purged 15 min after the last fix. Lost on restart, which is accepted.
- **Jobs:** a `jobs` table plus a 5-second polling loop. Kinds: meal deadline decision, meal window close (成局/expire), intent expiry, precise-share expiry, invite expiry, nightly stats (再訪率, rankings), daily cleanup, nightly mock-history upkeep and mock reactions (`rules.md` §20.3). Rescheduled on boot from the table.
- **Clock:** injectable `now()` everywhere (tests use a fake clock). The ×16 speed-up scales only that user's dwell timer and the mock driver's delays toward them (`rules.md` §18).
- **Mock driver** (`MOCK_WORLD=on`, `rules.md` §20.3): an in-process module with its own seeded RNG and a 1-second tick. Personas act only through the same domain services real users call (presence fix, create intent, join meal, swipe, send message), never by writing tables directly, so validation, events, privacy and block rules apply to them unchanged. Reactions are `jobs` rows (kind `mock.react`), so a restart doesn't lose them. Off → no ticks, no reactions.
- **Uploads:** `sharp` re-encodes each photo to WebP (≤ 1600 px, quality 80). Its default output drops all metadata; never call `withMetadata`/`keepExif`. Files go to `<data dir>/media/<uuidv7>.webp`; the sum of `place_photos.bytes` enforces the 1 GB cap (`rules.md` §21.5). The original bytes are never stored.
- **IDs:** UUIDv7 strings (time-sortable).
- **Logging:** pino, with phone numbers, tokens, OTP codes and **all coordinates** redacted. Request logs carry no query strings for presence calls.
- **Rate limits:** `@fastify/rate-limit` on OTP, verify, message requests, friend search, reports (numbers in `rules.md`).

## 4. Data (`data-and-api.md` §1)

- SQLite through **Drizzle ORM** plus drizzle-kit migrations. Driver: `better-sqlite3` (or `node:sqlite` if better-sqlite3 won't build). WAL mode, `foreign_keys=ON`, busy timeout 5 s.
- The DB file lives outside the repo (`~/claude/bitemap-data/bitemap.db` locally; prod path from env). Nightly online backup (keep 14).
- Geo queries: bounding box on indexed `lat`/`lng`, then haversine in code (fine for a town of a few thousand places). H3 (`h3-js`) for privacy cells.
- Seeds: `seed:base` (town, spots, zones, a small places fixture for tests), `seed:mock` (on top of base: the mock world, `rules.md` §20.1: 140 places from the committed placement file, personas, 180 days of history; deterministic RNG seed) and `seed:parity` (the v5 mock world: 小晴, 阿哲, 小美, Mia, the 7 places, 午餐四人組 … at fixed times and positions) for visual parity tests. `pnpm mock:wipe` removes persona data (`rules.md` §20.4).
- The one-off placement script (`apps/server/scripts/place-mock-places.ts`, WP2.1) fetches the town's street lines from Overpass once and writes `apps/server/seed/mock-places.json`, which is committed. Nothing else calls Overpass.
- Photos live in `<data dir>/media/` (≤ 1 GB). The nightly backup covers the DB only; media aren't backed up in v1 because the disk is tight (revisit before outside testers).

## 5. Auth

- **Phone + SMS OTP** is the only way to create an account. The SMS provider sits behind an interface with adapters: `dev` (logs the code to the server console; fixed code in dev/demo builds) and a real provider **(D4)**. Code rules in `rules.md` §1.
- **Production phone sign-in = Firebase Phone Auth (D4, user 2026-12-09).** Firebase sends the SMS (invisible reCAPTCHA); the server verifies the Firebase ID token and signs the phone in exactly like OTP (`rules.md` §1). Server env `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN` (default `<project>.firebaseapp.com`); the web gets the public config at runtime from `auth.config` (no build-time `VITE_*` vars, so one env file configures both and a build can't disagree with the server). Web: `@firebase/app` + `@firebase/auth` only (not the `firebase` meta-package), imported only by `apps/web/src/auth/firebasePhone.ts` through a dynamic `import()` (own chunk); `initializeAuth` with in-memory persistence and no popup/redirect resolver; the Firebase session is signed out right after the ID token is read. With Firebase on, the CSP adds `script-src https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/`, `frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/` and `connect-src https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.google.com/recaptcha/` (`FIREBASE_CSP_SOURCES`); without it the CSP is unchanged. Local dev and every e2e run stay on OTP.
- **Session:** an opaque random token in an httpOnly, Secure, SameSite=Lax cookie, stored hashed server-side; 30-day rolling; logout deletes it. Mutations also require same-origin `Origin`.
- **LINE/Google:** OIDC login works only for identities already linked in settings **(D13)**. The tables are ready in Phase 1; the flows come in Phase 6.
- **Guests (LINE invite links):** `/j/:token` → nickname → a guest cookie scoped to one meal (swipe, chat, see that meal only). It expires when the meal closes.
- **Admin:** role on the user row; admin procedures check it server-side.
- **As built (WP1.1):** `apps/server/src/auth/` (`otp.ts`, `session.ts` `DbSessionStore`, `guest.ts`, `sms.ts` `DevSmsAdapter` keeping its last 200 sends). A POST to `/api/trpc/*` without a same-host `Origin` is rejected (403), not only a mismatching one. The guest cookie is `bm_gst` (sha256 of the token in `meal_guests.token_hash`), valid while the meal is choosing/decided and until meet + `GUEST_LINK_TTL_AFTER_MEET_MS`; `guestOrUserProcedure` admits either. Env: `OTP_PEPPER` (required in production), `OTP_FIXED_CODE` (D4 demo), `SMS_PROVIDER=dev`, `TRUST_PROXY` (set it behind the tunnel so per-IP limits see client IPs). The server opens `DB_PATH`/`DATA_DIR` and migrates on start; `build.mjs` copies `drizzle/` into `dist/`. Playwright runs against a throwaway DB in the OS temp dir.

## 6. Map and geo

- **Engine (D1):** MapLibre GL JS (v5.24.1). **Tiles:** OpenFreeMap vector tiles (`https://tiles.openfreemap.org/planet`, OpenMapTiles schema, free, no key) behind `VITE_TILE_SOURCE_URL`. Terms verified in WP2.3 (2026-12-05): commercial and general use permitted at no fee, provided as-is without SLA, requires OSM/OpenMapTiles attribution (`OpenFreeMap © OpenMapTiles Data from OpenStreetMap`), no bulk scraping (if offline downloads are added later: ≤ 3,000 tiles, ≤ 50 MB, ≤ 4 parallel requests, unique `User-Agent`). Self-hosted fallback: Protomaps PMTiles for Taiwan.
- **Style:** our own style JSON, light ("town-day") and night ("v3 night"). Palette from the v5 tokens and scene art (`design.md` §7): warm paper land, soft white roads, low extruded buildings in cream, pastel parks and water, no POI icons, sparse street names. CJK labels use `localIdeographFontFamily` (system/Noto Sans TC) so no CJK glyph downloads are needed.
- **Cameras:** presets for browse (diorama), street, navigation and away (`design.md` §7). Zooming past ~19 on a browse map eases into the street camera (user's camera note).
- **Overlays:** DOM markers with simple decluttering (`rules.md` §16). Later polish: 3D toy stalls and trees through a three.js custom layer (WP6.8, optional).
- **Routing:** a provider interface. Default: the OSRM foot profile on the FOSSGIS public servers (`routing.openstreetmap.de`; fair use; send a generic User-Agent; cache results). Alternatives: OpenRouteService with a free key, or self-hosted OSRM/Valhalla. Instruction text is generated in zh-TW from maneuver type plus street name (`rules.md` §10). Tests use a fake provider.
- **Places data (D5):** mock (`rules.md` §20.1). Positions come from the committed placement file, so nothing fetches place data at runtime or in tests. Users add and correct places (`rules.md` §21). The `places` table keeps `osm_*`, `google_place_id` and `rating_source`, so a real-data import can replace the mock places later without a schema change.
- **Time:** `Asia/Taipei` for every day boundary, the night window, daily aliases and caps.

## 7. External services and keys

| Service | Used for | Needed when | Key/account |
|---|---|---|---|
| OpenFreeMap tiles | Map | Phase 2 | none |
| Overpass API | Street lines for the one-off mock placement script | WP2.1, once | none (fair use) |
| FOSSGIS OSRM foot | Walking routes | Phase 5 | none (fair use) |
| Google Places API (New) | Not used **(D5)**; only if real data replaces the mock places later | — | user's Google Cloud key |
| Firebase Auth (Phone) | Production phone sign-in: SMS + invisible reCAPTCHA; JWKS for token checks | Phase 6 | user's Firebase project (Blaze plan; SMS billed per message) **(D4)** |
| LINE Login | Linked login, invite share | Phase 6 | user's LINE Developers channel **(D13)** |
| Google OAuth | Linked login | Phase 6 | user's OAuth client **(D13)** |
| Web Push (VAPID) | Notifications | Phase 6 | keys generated locally |
| Email sender | School email codes | Phase 6 | user's account (Resend/SMTP), or skip |
| Cloudflare Tunnel | Public HTTPS URL | deploy | user adds a hostname **(D2)** |

Secrets live in `~/.config/bitemap/env` (mode 600, loaded by the service). `.env.example` documents every key. Nothing secret goes in git.

## 8. Hosting and environments (D2)

- **dev:** `pnpm dev` runs web (Vite) on :5180 and the server on :5181 (ports must be free; check with `ss -ltn`). For phone testing, `cloudflared tunnel --url http://localhost:5181` gives a temporary HTTPS URL (geolocation and service workers need HTTPS).
- **prod (default):** the server serves the built SPA on one port as a **systemd user service**; the existing system cloudflared tunnel maps a hostname (e.g. `bitemap.<user's domain>`) to it. The user adds the hostname in Cloudflare. Nightly DB backup; logs to journald with redaction.
- This VM is shared (game server, Hermes, other agent sessions). Budget: < 500 MB RAM for the app; disk is tight (≈ 6.5 GB free), so no tile hosting, no large data downloads, and user photos are capped at 1 GB.

## 9. Testing strategy

| Layer | Tool | What |
|---|---|---|
| Pure domain logic | Vitest (`packages/shared`) | Every algorithm in `rules.md`, tested as invariants and against brute-force reference oracles; fake clock |
| Server | Vitest + tRPC caller | Procedures against an in-memory SQLite per test; fake SMS, routing and clock; the mock driver on a seeded RNG |
| Components | Vitest + Testing Library | Wheel picker, deck gestures, chips, forms |
| E2E | Playwright, Chromium, 394×853 DPR 2 | Journeys with 2–4 browser contexts as different users; `context.setGeolocation` for GPS; `page.clock` for time; WebGL via SwiftShader flags; seeded mock world with the driver on a fixed RNG seed, or `MOCK_WORLD=off` for journeys between real users only |
| Visual parity | Playwright + pixelmatch | Non-map screens rendered from `seed:parity` vs v5 prototype screenshots (`plan.md` WP0.4); map screens compare overlays only |

- `pnpm check` = format check, lint, typecheck, unit + server tests, build. `pnpm e2e` = Playwright. Workers run targeted subsets; Claude runs the full suite after landing work.
- At most 2 browsers at once on this VM (`ds-worker.md`).

## 10. Security and privacy checklist

- Block filtering in every list, search, map and meal query; tests cover it (`rules.md` §5).
- Strangers never receive coordinates finer than the privacy engine's output, nor any user id (ghost ids are daily HMACs; the server maps them back).
- Phone search is exact-match only, rate-limited, and honours the "find me by phone" setting.
- User photos (`rules.md` §21.5): only stampers or the place's creator can upload; type and size checked; re-encoded server-side with all metadata stripped (a test uploads a JPEG carrying GPS EXIF and asserts none survives); served from our origin as `image/webp` with `X-Content-Type-Options: nosniff`; 3 distinct reports auto-hide; admins delete. Avatars stay creatures.
- User-entered text (place names, notes, comments) is length-limited and rendered as text only, never HTML.
- Personas (`is_mock`) have no phone and no identity rows, so nobody can sign in as one.
- CSP: self plus the tile host and font host; `img-src 'self' data: blob:`; `frame-ancestors 'none'`.
- **As built (WP6.4, lead 2026-12-09).** One `onSend` hook sets on every response: CSP (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'` (MapLibre/React inline styles); `img-src`/`connect-src 'self'` + `MAP_TILE_ORIGINS` (shared constant, default `https://tiles.openfreemap.org`, server env override); `font-src 'self' data:`; `worker-src 'self' blob:`; `frame-ancestors 'none'`; `base-uri`/`form-action 'self'`; `object-src 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy: geolocation=(self), camera=(self), microphone=(), payment=(), usb=()`, `Cross-Origin-Opener-Policy: same-origin`, and HSTS when cookies are secure. Every non-GET `/api/*` request needs a same-origin `Origin` (`/api/dev/*`, DEV_AUTH-only, is exempt). Unknown `/api/*` and `/media/*` paths get JSON 404s, never the SPA. Production 500s carry a generic message (no stack, SQL or paths). Request logs drop the `input=` query of every tRPC URL. The dev SMS adapter never logs the OTP code when `NODE_ENV=production`. Logout and account deletion close the user's open event streams. Tests: `apps/server/src/security/` (generated procedure × caller matrix against `auth-levels.ts`, HTTP gates, rate limits, headers). `pnpm audit`: no high/critical; one moderate (`esbuild` ≤ 0.24 via `drizzle-kit`, dev-only, not shipped).
- Account deletion removes personal rows and anonymises messages (「已刪除的使用者」); the export returns everything tied to the user.
