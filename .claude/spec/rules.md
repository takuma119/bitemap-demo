# Domain rules and algorithms

Every number here lives in one `packages/shared/src/constants.ts`. Rules marked **[test-first]** are risky: a test worker writes the listed tests from this file before the implementation exists (`plan.md`). Write tests as invariants and against brute-force reference implementations; never as hand-computed expected arrays. Time is `Asia/Taipei` throughout (UTC+8, no DST, but use real TZ functions).

## 1. Auth and OTP [test-first]

- Phone: accept `09xxxxxxxx`, `9xxxxxxxx`, `+8869xxxxxxxx`, with spaces or dashes → store E.164 `+8869XXXXXXXX`. v1 accepts Taiwan mobiles only.
- Code: 6 random digits (crypto), stored as a peppered hash, valid **5 min**, single use. Resend after **60 s**. Limits: 5 sends/phone/hour, 10/phone/day, 20/IP/hour. Verify: 5 attempts per code, then the code is burned. Constant-time compare.
- Verify success: an existing user gets a new session (old sessions stay); a new phone creates user + profile stub with `adult_confirmed_at = now` (the consent line) and returns `isNew`.
- Session: 32 random bytes base64url in the httpOnly cookie `bm_sid`; 30-day rolling expiry (extend at most hourly); logout deletes it; banned or deleted users are rejected.
- As built (WP1.1): only the **latest** code for a phone counts (a resend supersedes older codes). Windows are rolling: a send counts while `sent_at > now − window`; checks run in the order resend → phone/hour → phone/day → IP/hour, and `retryAt` is when the oldest counted send leaves its window. A code is valid while `now < expires_at` (5:00.000 is expired). Errors carry `data.auth = { code, retryAt?, attemptsLeft?, scope? }` (codes `INVALID_PHONE`, `RESEND_TOO_SOON`, `RATE_LIMITED`, `NO_ACTIVE_CODE`, `CODE_EXPIRED`, `CODE_WRONG`, `TOO_MANY_ATTEMPTS`, `ACCOUNT_DISABLED`, `SMS_FAILED`). A wrong code on a banned/deleted account's phone is still just a wrong code; the account state is only revealed after a correct code. Besides the DB limits, `@fastify/rate-limit` caps `auth.requestOtp`/`auth.verifyOtp` at `AUTH_IP_BURST_MAX` per IP per `AUTH_IP_BURST_WINDOW_MS`. New users get a profile stub (`新朋友`, handle `u` + 10 base32 chars, pig/orig, budget any, visibility anon, title newbie). Ids are UUIDv7 from a crypto RNG.
- **Firebase Phone Auth (D4, production; 2026-12-09).** When the server has `FIREBASE_PROJECT_ID` (+ `FIREBASE_API_KEY`, optional `FIREBASE_AUTH_DOMAIN`), the phone provider is Firebase and the OTP procedures answer 412 `PROVIDER_DISABLED`; without it, OTP is the provider and `auth.verifyFirebasePhone` answers 412 `PROVIDER_DISABLED`. Only one provider is ever live. The client asks `auth.config`, runs Firebase's invisible reCAPTCHA + SMS, and posts the Firebase ID token. The server verifies it against Google's JWKS (`jose`): header `alg` RS256 with a `kid`; signature; `iss = https://securetoken.google.com/<project>`, `aud = <project>`; `exp`, `iat`, `auth_time` required, `iat`/`auth_time` not in the future and `auth_time` at most `FIREBASE_MAX_AUTH_AGE_MS` (5 min) old, all with `FIREBASE_CLOCK_TOLERANCE_S` (10 s); `sub` 1–128 chars; `firebase.sign_in_provider = 'phone'`; `phone_number` normalised as above (non-Taiwan → `INVALID_PHONE`). Failures → 400 `FIREBASE_TOKEN_INVALID` (key fetch/timeout → 500 `FIREBASE_UNAVAILABLE`). Success runs the same sign-in as `verifyOtp` (one shared function): ban/deleted → `ACCOUNT_DISABLED`, new phone → user + stub + consent, existing → new session. The Firebase uid isn't stored; the phone is the identity. The per-IP burst limiter counts it with the OTP mutations. Tests: `apps/server/src/auth/firebase.test.ts`, `firebase-auth.int.test.ts` (frozen, `ed6cc6e`).
- **Tests:** expiry at 4:59 ok / 5:01 rejected; 5 wrong attempts then the correct code is still rejected; resend at 59 s rejected / 60 s ok; each rate limit at its boundary; consumed code rejected; normalisation table (10 inputs incl. invalid); logout invalidates; banned user can't verify.

## 2. Time, opening hours, walking time [test-first: hours]

- Helpers: `taipeiDay(t)`, `taipeiMinute(t)` (0–1439), weekday Mon = 0. Night window = **[23:00, 07:00)**.
- Opening hours are normalised to weekly intervals `(weekday, open_min, close_min)`, where `close_min` may exceed 1440 for past-midnight. Sources: OSM `opening_hours` (evaluate with the `opening_hours` npm library over a sample week, then compress), Google periods, or user corrections. As built (WP2.1): `packages/shared/src/hours.ts` — `expandWeek`/`compressWeek` (a run ending by the next day's 24:00 stays one interval; longer runs split at midnights; all-open = seven `(d, 0, 1440)`), `normalizeHours`, `openState` (`closesAt` follows chained intervals across midnight; null when always open). OSM `opening_hours` parsing is deferred until a place source needs it (v1 places are mock or user-entered).
  - `isOpenAt(t)`: today's intervals, plus yesterday's intervals whose `close_min > 1440` (they cover today 0 to close−1440). Unknown hours → `null` (no dot, not dimmed; the place card says 「營業時間未知」).
  - `closesAt(t)`: end of the current interval, formatted `HH:MM` (1440 shows as 24:00, as in v5's 「至 24:00」); `opensNext(t)` likewise.
- Walking minutes: route-based `ceil(durationS/60)` when a route is known, else `max(1, ceil(haversine_m × 1.25 / 75))` (75 m/min with a 1.25 detour factor).
- **Tests:** 18:00–02:00 on Fri covers Sat 01:30; 24/7; closed day; split day (11:00–14:00, 17:00–21:00) at 15:00 → closed, opens 17:00; unknown → null. Oracle: 500 random interval sets × 200 random instants vs a minute-by-minute reference.

## 3. Privacy engine (presence) [test-first]

A pure function: viewer, subject, now, the subject's recent fixes, relations and settings → the view the viewer may have, or nothing.

| Constant | Value |
|---|---|
| Stranger delay | 10 min |
| Cell | H3 resolution 9 (cells ≈ 400 m across, matching 「約 400 公尺」) |
| Jitter | ≤ 80 m, deterministic per subject per Taipei day, independent of the fix |
| Home zone | 300 m radius |
| Night | 23:00–07:00 |
| Nearby radius | 1.5 km |
| Presence TTL | 15 min after the last fix |
| Max fix accuracy for presence | 100 m |

### 3.1 Modes

- **anon (匿名食靈):** strangers see an anonymous ghost; friends see you named.
- **count (只算人數, onboarding label 只有好友):** strangers only count you; friends see you named.
- **hidden (隱身):** nobody sees or counts you.

Blocked pairs (either direction) never see or count each other.

### 3.2 Stranger view (subject mode anon)

1. Hidden at night.
2. Take the newest fix with `at ≤ now − 10 min`. If none, or it is older than `now − 15 min`, hidden.
3. Hidden if that fix lies within 300 m of the subject's home zone.
4. `cell = latLngToCell(fix, 9)`; display point = cell centre moved by the subject-day jitter (bearing and distance from `HMAC(secret, subjectId|day)`).
5. Payload: ghostId, display lat/lng, alias, species, colour, hat (**no accessory**), state (`eat` if the subject had a dwelling or counted visit at `now − 10 min`, else `idle`), title, taste tags, reliability, sameSchool, and the intent if it is active with audience `nearby`. Never a user id, never raw coordinates.

### 3.3 Count only

Count-mode subjects never appear as ghosts; they're counted like anon subjects (§3.5). Friends still see them (§3.4).

### 3.4 Friend view (subject mode anon or count; not night; not in home zone)

- At a place now (dwelling or counted visit): the pin sits on the place with name, e.g. 「阿哲 在 拉麵職人」 on the label.
- Otherwise: the cell centre (res 9) of the **latest** fix (no delay) plus jitter, with name and creature (with accessory).

### 3.5 「附近 N 人」

The count of distinct subjects other than me, not blocked, in mode anon or count, not night, with a delayed fix outside their home zone, whose delayed cell centre is within 1.5 km of my current fix. Friends are included.

### 3.6 Zones and away view

Per town zone, count subjects as in §3.5 whose delayed cell centre is inside the zone radius; publish a zone only when the count is ≥ 3. The aggregated intent bubble shows the most common active `nearby` intent food in the town, its earliest until-time and its seats. It never carries identities.

### 3.7 Precise share

- Only share targets see it, while `now < ends_at` and the share isn't stopped. Coordinates are rounded to 4 decimals (≈ 11 m). Pushed on each fix, throttled to 10 s. After the sharer closes the app, targets see the last point with 「{n} 分鐘前」.
- Inside the home zone, targets see 「在隱私區域」 with no coordinates. Night does **not** pause explicit shares (D15). 立刻隱身 and switching to hidden stop all shares.
- Start rules: friendship ≥ 24 h with every target; at most 10 targets; durations 15 m / 1 h / meal (until the meal is done, expired or cancelled, max meet_at + 3 h) / 8 h; consent flag required.

### 3.8 Tests

1. Property, 10k random fixes: two fixes in the same res-9 cell give identical stranger output for the same subject and day.
2. Property: distance(display, true fix) ≤ 450 m.
3. Delay: only fixes at now−9:59 → hidden; add one at now−10:01 → shown at that fix's cell.
4. Night: 22:59:59 visible, 23:00:00 hidden, 06:59:59 hidden, 07:00:00 visible.
5. Home zone: 299 m hidden, 301 m visible (stranger and friend views).
6. Mode matrix: anon / count / hidden × stranger / friend / blocked → shown and counted exactly as §3.1–3.5 (9 cases).
7. Blocked either way: not shown, not counted, `people.ghost` → 404.
8. Ghost id stable within a day, different the next day, unrelated to the user id; yesterday's id → 404.
9. Precise: a non-target gets nothing; a target gets coordinates rounded to 1e-4; nothing after `ends_at` or `stop()`; < 24 h friend → rejected; 11 targets → rejected; `goInvisible` stops shares.
10. Log capture during `presence.update`: no coordinate digits appear in logs.

## 4. Daily alias and ghost id [test-first]

- `alias = ADJ[a mod |ADJ|] + NOUN[b mod |NOUN|]`, with `a, b` from `HMAC(ALIAS_SECRET, userId|taipeiDay)`. ≥ 40 adjectives (害羞的, 想睡的, 剛下課的, 肚子餓的, 慢吞吞的 …) × ≥ 40 food nouns (蛋餅, 珍奶, 番茄, 布丁, 包子, 鍋貼, 飯糰, 豆花 …). Claude reviews the lists for awkward combinations.
- `ghostId = base64url(HMAC(GHOST_SECRET, userId|day))[:16]`; the server resolves it by scanning current presence.
- **Tests:** stable within a day; ≥ 95% of 1,000 users get a different alias the next day; rough uniformity (chi-square); ids never collide across 10k users in a day.

## 5. Blocks and reports [test-first: block matrix]

- Blocking hides both ways everywhere: map (ghosts, friend pins, counts), search, friend lists (friendship removed), message requests (pending ones deleted), DMs (hidden for both, sends rejected), invites and join requests (rejected), 餐客榜. Existing shared meals stay but no new ones can link the pair. The blocked person isn't told.
- Reports: reason plus note; any ⋯ menu. A stranger's ghost can be reported or blocked by its ghost id; the server resolves it to the user (lead, 2026-12-07, WP3.4). Shadow restriction: ≥ 3 open reports from distinct reporters within 7 days hides that user's ghost and disables their message requests until an admin reviews.
- **Tests:** a block matrix across every feature above; the restriction threshold at 2 vs 3 reporters.

## 6. Message requests and friends [test-first: limits, consent]

- A message request can be sent only to a ghost whose active intent is visible to the sender (v5: 「對方沒開想約飯，現在不能邀請」). Body 1–80 chars. 10 sends/day/sender; one pending per pair; after the recipient deletes one, the same sender can't request again for 7 days.
- The recipient sees the sender's alias at send time, the food and the text. Accept → DM; real names and creatures become visible to both from then on. Delete → silent. The sender never learns whether it was read (no field exposes it).
- As built (lead, 2026-12-07, WP3.4): accept creates a friendship (`source = message_request`) and the DM, whose first message is the request body. Checks run in this order: ghost visible (else 404) → visible intent (else 403) → shadow restriction (silent `{ok:true}`, nothing stored) → cooldown → one pending per ordered pair → 10 per Taipei day.
- Friends: request via handle or phone search, or a QR code (signed 24 h token); accept creates the friendship. Suggestions = co-arrivers of 成局 meals in the last 7 days who aren't friends or blocked. 「一起吃過 N 次」 = done meals where both arrived. 「剛認識」 = connection younger than 7 days.
- **Tests:** each limit at its boundary; the payload before acceptance contains no real name; cooldown; suggestion rules.

## 7. Intents

- One active per user. `foodKey` ∈ cuisines ∪ {any}. `untilAt` from the next quarter hour (≥ now + 15 min) up to 22:45 today. No intents can be started during the night window 23:00–07:00 (lead, 2026-12-07, WP3.3; shared `intentUntilOptions(now)` lists the valid times). Seats 1–3. Audience `nearby` (strangers and friends) or `friends`.
- It ends at `untilAt`, at 23:00, on `end()`, on 立刻隱身 and when visibility becomes hidden.
- Strangers see it on the ghost only when the subject is anon and the audience is `nearby`; friends see it in 可加入 and on the friend pin.

## 8. Meals [test-first: decide, roulette, deck, state machine]

### 8.1 Membership

- Host plus members plus guests. Join paths: invite → accept; open table → request (approval) or direct; link → guest, or a signed-in user joins directly.
- Capacity counts joined members including the host (default 5, max 10).
- Leaving is always allowed. A host who leaves before the decision passes the host role to the earliest joined member; with nobody left, the meal is cancelled.

### 8.2 State machine

- Create: mode `swipe` → `choosing`; mode `fixed` → `decided` (kind `fixed`).
- `choosing` → `decided` when (a) every joined member has finished swiping and there are ≥ 2 joined members, (b) the host taps 現在決定, or (c) the deadline job fires at `meet_at`.
- `decided` → `done` the first time 成局 fires (§11.2). `decided` → `expired` at `meet_at + 90 min` without 成局. Any state except `done` → `cancelled` by the host.
- Every change bumps `version` and emits `meal.changed`; decisions also emit `meal.decided`. A transition happens in one transaction with a state check, so concurrent triggers produce exactly one decision.

### 8.3 Deck generation (6 cards, frozen per round)

- Pool: active places within 800 m walking estimate of the meet point, open at `meet_at` (unknown hours allowed but ranked lower), matching the food filters (none = all), `price_min ≤ budget_max` when a budget is set (unknown price allowed, ranked lower), not used in earlier rounds.
- `score = 0.45·R + 0.20·G + 0.15·F + 0.10·T − 0.10·W`, where:
  - R = Bayesian revisit score (§13), 0–1.
  - G = rating / 5 (0.6 when unknown; mock places carry a mock rating, user-added places none).
  - F = 1 if any member has a counted visit there in 60 days.
  - T = share of members whose taste tags include the cuisine.
  - W = walk minutes / 10.
  - Ties → place id.
- Diversity: walk the scores in order and take at most 2 per cuisine (unless the filter names one cuisine); stop at 6.
- Too few: widen to 1,200 m, then drop the diversity cap. With fewer than 3, deal what exists and show 「附近符合的店不多」.
- **Tests:** every constraint holds on synthetic pools; diversity cap; same inputs → same deck; widening order.

### 8.4 Why line

The latest unreported stamp comment at the place. Otherwise a true template: 「${price_max} 內吃飽」, 「步行 {n} 分」 or 「營業到 {close}」. Otherwise none.

### 8.5 Decision: pure `decide(input)`

- Input: joined members (with finished flags), the 6 candidates, swipes, trigger (`all_finished` | `host_now` | `deadline`), scores, mealId, decidedAt, round, secret.
- `likes(c)` = members (finished or not) who liked c.
- If the trigger is `all_finished` and some candidate was liked by **every** member → winner = the best score among them (tie → lower position); kind `unanimous`.
- Else if the most likes = 0:
  - trigger `all_finished` and round < 3 → kind `redeal`: no decision, new round, swipes reset, UI 「這幾家都沒人想吃，再發一組」.
  - Otherwise → best score; kind `fallback`.
- Else T = the most-liked set. |T| = 1 → kind `most`. |T| ≥ 2 → kind `roulette` with T ordered by position, `winnerIndex = uint32(HMAC(secret, mealId|decidedAt|round)) mod |T|`.
- A decided meal is final: a second call returns the stored decision.
- **Tests:**
  - 20k random cases (1–6 members, random finished flags and swipes, all triggers) vs a straightforward reference implementation.
  - Determinism.
  - Fairness: for |T| = 2…6 over 60k seeds, each index wins within ±1.5% of 1/|T|.
  - The redeal cap.
  - Concurrency: the last swipe and 現在決定 together → exactly one decision row.

### 8.6 Roulette sync

- `spin_start_at = decidedAt + 3,000 ms` (the countdown); spin 3,600 ms easeOutQuart; result 700 ms later.
- Clients estimate their clock offset from the server `now` in responses and render the phase from server time.
- The strip has 18 items cycling through T, and **item 15 must be the winner**: `strip[i] = T[(i + k) mod |T|]` with k chosen so that `strip[15]` is the winner. v5 geometry: W = 140, GAP = 10, landing index 15.
- **Tests:** `strip[15] = winner` for every |T| and winner; two clients with 400 ms skew show the same winner and finish within the skew; a client opening after the spin lands on the result phase.

**As built (WP4.1, lead decisions 2026-12-07).** Pure code in `packages/shared/src/meals/` (`state`, `deck`, `decide`, `roulette`); the race-safe commit in `apps/server/src/meals/decision-store.ts`; `nodeHmacSha256` in `apps/server/src/meals/hmac.ts`.
- Deck "ranked lower": tier = (hours unknown ? 1 : 0) + (budget set and price unknown ? 1 : 0); order = tier, then score desc, then place id. Food filter `[]` or containing `any` = all; "names one cuisine" = exactly one cuisine key and no `any`. Widening: 800 m with cap → 1,200 m with cap → 1,200 m without cap, each step selected from scratch; radius test `walkM ≤ radius`.
- `decide`: likes only from listed (joined) members; best-score ties → lower position for unanimous and fallback; throws on no candidates. Roulette draw = HMAC-SHA256(secret, `${mealId}|${decidedAt}|${round}`), bytes 0–3 big-endian as uint32, mod |T|.
- Strip `k = (winnerIndex − 15) mod n`. Phases: countdown (< decidedAt + 3 s, shows 3/2/1), spinning (3.6 s, easeOutQuart), landed (700 ms), result. Landing x = win/2 − (10 + 15·150 + 70) (v5 geometry). Clock offset = NTP midpoint of the sample with the smallest round trip.
- State machine: choosing → decided / choosing (redeal) / cancelled; decided → done / expired / cancelled; expired → cancelled; done and cancelled are terminal. A leaving host passes the role (in any state) to the earliest-joined signed-in member (ties → member key); no signed-in member left → the meal is cancelled. Capacity counts joined members incl. guests.
- `commitDecision` / `commitRedeal`: one transaction, `UPDATE … WHERE state = 'choosing' AND deck_round = ?`; a lost race returns `committed: false` with the stored decision. Candidate scores are not stored yet (`meal_candidates` has no score column); WP4.2 recomputes or adds one.

### 8.7 Open tables and guests

- 可加入 lists open meals in `choosing`/`decided`, meeting within 24 h, meet point ≤ 1.5 km away, not full, viewer eligible (women-only → viewer gender 女; same-school → same verified school), no block with any member. Strangers see the host's alias, creature, title and reliability, never names.
- Joining needs the 見面之前 acknowledgement once; with approval required the status is `requested` until the host decides (notification both ways). New members and existing members see each other's names from joining on.
- Guest links: a 24-byte random token (stored hashed), expiring at `meet_at + 3 h`. A guest is `g:<id>` with a nickname; guests swipe, chat and claim arrival manually; they can't create meals or see the map.

### 8.8 Invites

Only friends can be invited by user id (by the host or joined members). Pending until accepted, declined or `meet_at` (expired). 「還剩 N 小時」 counts to `meet_at`.

### 8.9 Meal API behaviour (lead, 2026-12-07, WP4.2)

Wire shapes live in `packages/shared/src/meals-api.ts`; error messages in `MEAL_ERRORS`.

**Callers and visibility**
- The caller is the signed-in user (`u:<id>`), else the guest cookie's guest (`g:<id>`, scoped to its one meal). A signed-in user's guest cookie is ignored.
- Member = `meal_members.status = 'joined'`. `get`, `deck`, `swipe`, `leave`, `setEta`, `claimArrival` need a joined member. Anyone else (stranger, pending invitee, requester, left/declined member, a guest of another meal, unknown id) gets `NOT_FOUND` `MEAL_NOT_FOUND`, identical to a nonexistent id.
- Host only (`update`, `redeal`, `decideNow` (D9), `cancel`, `approveJoin`): a joined non-host gets `FORBIDDEN` `MEAL_HOST_ONLY`; non-members 404.
- `invite`, `createInviteLink`: joined user members. Guests may call only `meals.get/deck/swipe/leave/setEta/claimArrival` (their meal), `conversations.list/messages/send/markRead` (their meal's chat only; DMs and other chats 404) and `events.stream`; every user procedure answers a guest 401.
- Members are identified on the wire by `ref` = the first 16 chars of base64url(HMAC-SHA256(`keys.mealRef`, `${mealId}|${memberKey}`)). `userId` appears only for me and for the viewer's friends. Open-table hosts, requesters and seats show the daily alias (§4) and creature, never a name or user id before joining. In meal chats `senderKey` is the sender's `ref`.

**Create**
- `meetAt` must pass `meetAtValid` (`MEAL_MEET_AT`). Mode `fixed` needs an active `placeId` → state `decided`, kind `fixed`, `decided_at = now`; mode `swipe` with a place → `MEAL_PLACE_REQUIRED`. `womenOnly` needs host gender 女, `sameSchoolOnly` a verified school (`MEAL_OPTION_NOT_ALLOWED`).
- Title `autoMealTitle(meetAt, 1 + invited)`; the host may rename. One transaction: meal, host member, food filters, meal conversation (host as member), invites, jobs.
- Invitees (create and `invite`): a friend of the inviter, no block either way with any joined member, not joined, no pending invite, and pending invites ≤ capacity − joined. Others are skipped silently (`skipped`, no reason).

**Invites (§8.8)**: `invitesForMe` = pending invites to me, meal `choosing`/`decided`, `meet_at > now`, no block with any joined member, mock hidden per 示範資料; `hoursLeft = ceil((meet_at − now) / 1 h)`. `respondInvite` on an invite that isn't mine, isn't pending, or crosses a block → 404 `MEAL_INVITE_GONE`; accept when full → 409 `MEAL_FULL` (stays pending).

**Joining (any path)**: member row `joined` (a re-join after leaving reuses the row: `joined_at = now`, swipe progress cleared), conversation member (`left_at` cleared), system line 「{name} 加入了」.

**Guest links**: `createInviteLink` makes a new 24-byte base64url token per call (sha256 in `meal_links`), expiring at `meet_at + 3 h`. `guest.preview`/`join` with an unknown or expired token or a meal not `choosing`/`decided` → 404 `GUEST_LINK_INVALID`; full → 409 `MEAL_FULL`. Anonymous: nickname required (missing → 400 `GUEST_NICKNAME`; blank or over 12 chars is a schema 400), creates `meal_guests` (species/colour picked deterministically from the guest id), member `g:<id>`, sets `bm_gst` to a fresh per-guest token (`newGuestToken`; the link token is never an identity, so two people with one link are two guests), `as:'guest'`; a client whose cookie is already a joined guest of this meal gets the same guest back. Signed in: joins as a user member, `as:'user'` (idempotent when already joined); a block with any joined member → 404 `GUEST_LINK_INVALID`.

**Deck (§8.3–8.4)**
- The first `deck` call of a round generates it; concurrent first calls give one candidate set. Frozen afterwards. Stored per card: position, place, `why`, `score` (`deckScore` at generation).
- Inputs: walk from the meet point (`walkMinutes` of the haversine metres), `openAtMeet` from `place_hours` at `meet_at` (no hours → null), `revisitScore` = `place_stats.score` (0 when missing), rating, familiar = a joined user member has a counted visit there within 60 days, tasteShare over joined user members (guests excluded; 0 when none). Earlier rounds' places are excluded; `fewMatches` when < 3 cards.
- Why line: the latest counted, not hidden visit comment at the place; else the first true of 「{price_max} 內吃飽」, 「步行 {n} 分」, 「營業到 {HH:MM}」; else null.
- `friendSignal`: a friend of the caller with a counted visit there within 7 days → `{kind:'visited', name}`. Likes are never shown before the caller finishes (tally rule), so v5's 「{friend}也想吃」 is not served.
- `filtersLocked` once round 1 exists: `update` of foodKeys/budgetMax → 409 `MEAL_FILTERS_LOCKED` (title stays editable).

**Swipe and decide**
- `swipe` only while `choosing` (409 `MEAL_STATE`), current-round candidates only (`MEAL_NOT_CANDIDATE`); a re-swipe updates the row; done = a swipe for every current-round card (`swipe_done_at`).
- After a swipe or a leave: every joined member done and ≥ 2 joined → `decide(all_finished)`. Host `decideNow` → `host_now`; the deadline job → `deadline`. A round without cards is generated first. Scores = stored candidate scores; secret = `keys.roulette.toString('hex')`; `decidedAt = now`. Commits only through `commitDecision`/`commitRedeal`.
- Kind `redeal` → `commitRedeal`, next round generated lazily. Host `redeal`: only while `choosing` with the current round generated; round ≥ `DECK_MAX_ROUNDS` → 409 `MEAL_REDEAL_CAP`.
- `decideNow` on a decided meal returns the stored decision (no events). No candidates even after widening → the meal is cancelled with 「附近找不到符合的店，飯局取消了」. Decision system line 「就吃 {place}！」.
- `tally` is served iff I'm done with the current round or the state isn't `choosing`: likes from joined members, places with ≥ 1 like, likes desc then position.

**Leave and cancel**: leave → `left`, conversation `left_at`, `afterLeave` hand-off; no signed-in member left → cancelled; line 「{name} 離開了」. `cancel` (host): any state but `done`/`cancelled` (409 `MEAL_STATE`); pending invites → `expired`.

**Open tables (§8.7)**
- Visible to viewer V: `open_to_nearby`, `choosing`/`decided`, `now < meet_at ≤ now + 24 h`, no block between V and any joined member, mock rules. `joinable` also needs the meet point ≤ 1.5 km from `(lat,lng)`, not full, V eligible and not joined (`myStatus: 'requested'` while pending). `table` shows ineligible or full tables with the reason (checked in the order state, full, women_only, same_school); invisible → 404.
- Eligibility: women-only → V's gender 女; same-school → V and the host verified at the same school. `table.seats` = one anonymous `{species, colour}` per joined member (the client draws the empty seats).
- `requestJoin`: invisible → 404; joined → 409 `MEAL_ALREADY_MEMBER`; pending → `requested` (idempotent, no events); declined before → 409 `MEAL_REQUEST_DECLINED`; no 見面之前 ack → 412 `MEAL_RULES_ACK`; then the `table` checks in their order: full → 409 `MEAL_FULL`, women-only/same-school → 403 `MEAL_INELIGIBLE`; approval → `requested`, else join. The 1.5 km radius limits `joinable` only (`table` and `requestJoin` ignore distance). `approveJoin`: `ref` must be a pending request (else 404); approve when full → 409.
- `table.host.name` = the display name for a friend, else the daily alias; `reliability` stays null until WP5.3.

**Arrival (§11.2)**: `claimArrival`: not decided → `not_decided`; `now ∉ [meet_at − 30 min, meet_at + 90 min]` → `window`; a user with no fix in the presence store → `no_fix`, latest fix > 150 m from the place → `too_far`; guests skip the distance. Accepted: `arrived_at = now`, method `manual`, line 「{name} 到了」; repeat → the stored time, no events. 成局 is WP5.3. `setEta` stores `eta_min`, `eta_at = now` (null clears).

**Lists**: `listMine` = meals I've joined, `choosing`/`decided`/`done`, `meet_at > now − 12 h`, mock hidden per 示範資料, by last activity (last message, else `updated_at`) desc.

**Jobs** (generic runner `apps/server/src/jobs/runner.ts`, 5 s poll, `dedupe_key = mealId`): `meal.deadline` at `meet_at` (choosing → decide), `meal.window_close` at `meet_at + 90 min` (decided → expired), `meal.invites_expire` at `meet_at` (pending invites → expired). Scheduled at create and by the starter pack; a boot hook adds missing jobs for every `choosing`/`decided` meal, and overdue ones run on the first poll. Handlers re-check state, so duplicates and late runs are no-ops. In-app notification rows wait for WP6.1.

**Events: exactly one per transition.** Members = joined members after the transition (users by user id, guests by hub key `g:<guestId>`) plus the member whose own status changed (leaver, declined requester). Every transition bumps `version` by exactly 1 and sends each recipient exactly one `meal.changed {mealId, version}` with the final version, after commit. One call is one transition: a swipe (or leave) that completes the round and triggers the decision or redeal bumps the version once in total. Extras:

| Transition | Extra events |
|---|---|
| create | (meal.changed to the host) + 1 `invite` per invitee |
| invite | 1 `invite` per new invitee |
| accept invite, join, guest join, approve, leave, arrival accepted | 1 system `message` per conversation member |
| requestJoin with approval | meal.changed to the host only |
| decline request | meal.changed to host and requester |
| decision (any trigger) | 1 `meal.decided` per member + 1 system `message` |
| cancel | 1 `invite` per pending invitee |
| invites expire | 1 `invite` per invitee; meal.changed only if ≥ 1 expired |

Swipe, redeal, update, setEta, decline invite and window close send only meal.changed. Nothing is sent for a lost race, an idempotent repeat, a no-op job or a rejected call. No payload carries the tally.

### 8.10 Meal flow revision (user, 2026-12-11)

- The map and meals home expose an unfinished local meal draft. Time, meeting point, mode and selected places survive navigation. Friend and LINE invitations move to the created meal page.
- A shared-choice draft keeps a unique ordered list of selected active places without a product count limit; a fixed-place draft keeps one place. Legacy `meals.create` calls without candidates still receive a generated deck. The selected option pool is stored in `meal_options`; the first six seed the optional `meal_candidates` browsing deck.
- Joined members see live vote counts and member names during `choosing`. `meals.vote` adds or withdraws their vote for one option independently of optional browsing; explicit deck swipes also record their choice. Opening a restaurant card or moving through the quick browse carousel does not vote. `meals.addOption` appends a distinct active place while choosing without changing earlier votes. Every changed ballot or option bumps `version` and publishes `meal.changed`; idempotent repeats do neither.
- The meal detail stays available after decision and in fixed-place mode, with member invitations and meal chat. Fixed-place mode has no candidate deck or vote controls.

## 9. Visits and stamps (arrival engine) [test-first]

| Constant | Value |
|---|---|
| Enter radius | 50 m from the place point |
| Exit radius | 100 m |
| Max accuracy for position evidence | 60 m |
| Fixes to enter | ≥ 2 accurate fixes in radius spanning ≥ 30 s and all within 25 m of each other (lingering, so walking past a food street never triggers); for the **navigation destination**, 2 fixes in radius ≥ 5 s apart |
| Dwell | 180 s (×16 in demo clock mode → 11.25 s) |
| Gap limit | 120 s without any fix → void |
| Out limit | > 60 s continuously outside the exit radius → void |
| Counted per day | 1 per (user, place, Taipei day) |
| Bites-earning stamps | first 4 counted per Taipei day (later ones still count for the passport) |

- The engine is a pure `step(state, event, now) → (state, effects)`, with events fix / tick / press / skip. Per-user state: `none` → `candidate(place, firstAt, n)` → `dwelling(visit, place, arrivedAt, lastInAt, lastFixAt, pressedAt?)`.
- Place choice: the nearest active place within the enter radius; when navigating, the destination wins if it is within the radius. Shops sit metres apart, so the arrival UI offers 「不是這家？」 → places within 60 m of my recent fixes → `stamps.switchPlace` moves the visit (keeps `arrived_at`).
- On entry, the visit is created with `arrived_at` = the first in-radius fix → `visit` event (arrival UI).
- Ticks run on every fix and every 5 s for dwelling visits.
  - At `arrivedAt + dwell`, with neither void rule tripped and no skip, the visit is **counted at exactly `arrivedAt + dwell`**: method `manual` if pressed earlier, else `auto`; rewards (§12); events.
  - Press never counts early. Skip ends the visit with no stamp.
  - Fixes worse than 60 m accuracy only keep the session alive (they update `lastFixAt`); they're never position evidence.
- **Tests** (positions in metres from the place, fake clock):
  1. Stationary fixes ≤ 20 m (t = 0, 15, 30 s) → dwelling from t = 30 s with `arrivedAt = 0`; then every 15 s at ≤ 30 m → counted at t = 180 s, auto.
  2. As 1 with a press at 30 s → counted at 180 s (not earlier), manual.
  3. At 150 m from 100 s to 170 s → voided at 160 s.
  4. One spike at 150 m at 90 s, then back → counted at 180 s.
  5. Fixes stop at 50 s → voided at 170 s.
  6. Only 80 m-accuracy fixes → never enters.
  7. Second visit the same day after a counted one → never counted again.
  8. Demo ×16 → counted at 11.25 s.
  9. Skip at 20 s → no stamp at 180 s.
  10. Two places 30 m apart → the nearest wins; the navigation target wins when both are in radius.
  11. The 5th counted stamp of the day → passport counts it, Bites 0 (ledger `capped`).
  12. Walking straight past the place at 1.4 m/s with fixes every 5 s (not navigating) → never enters.
  13. Navigating to the place: in-radius fixes at t = 0 and 5 s while walking → enters at 5 s.
  14. `switchPlace` to a shop 40 m away keeps `arrivedAt`; to one 90 m away → rejected.
- **As decided (lead, 2026-12-08, WP5.2).** The exact state machine is the doc comment of `apps/server/src/visits/engine.ts` (pure `step(state, event, now, {dwellMs})`, events fix/tick/press/skip, states none/candidate/dwelling/done). Points the table above left open:
  - Engine time is the server's `now`, never the client's `at`. Boundaries are inclusive: void when `now − lastFixAt ≥ 120 s` (gap) or `now − outSince ≥ 60 s` (out); count when `now ≥ arrivedAt + dwell`, with `countedAt = arrivedAt + dwell` exactly. Each step applies the evidence, then the gap check, the out check, then the count.
  - Lingering entry keeps only the newest fixes that are pairwise ≤ 25 m (a sliding window); `arrivedAt` = the window's first fix. A gap ≥ 120 s between candidate fixes restarts the window.
  - A place I already stamped today is never a candidate (`stampedToday`), so no second arrival UI that day; the partial unique index is the backstop (a conflicting count is stored as `voided`).
  - After a count, void or skip the state is `done(P)`: P can't start a new visit until an accurate fix is > 100 m from P or picks another place.
  - `visit_day = taipeiDay(arrived_at)`. Rewards on count, in one transaction and in this order: stamp (`ref visit`), first_visit (`ref place`), the creator's contribution reward (`ref place`), then wardrobe unlocks; events after commit (`visit`, then one `rewards`).
  - The client sends `navPlaceId` with `presence.update` while navigating; its response carries my dwelling `visit`. The server ticks dwelling visits every `VISIT_TICKER_MS` (1 s). On boot, dwelling rows resume with `lastFixAt = boot time`.

## 10. Routing and directions

- `route(from, to)` via the provider (OSRM foot) → line, distance, duration, steps (maneuver type, modifier, street name, distance).
- zh-TW text templates: turn left/right 「左轉 / 右轉 {street}」; slight 「靠左 / 靠右」; straight 「直走 {street}」; U-turn 「迴轉」; depart 「出發」; arrive 「抵達 {place}」; roundabout 「進入圓環」. Omit the street when unnamed.
- Turn card = the next maneuver ahead of my position; distance to it along the line; ETA = now + remaining duration.
- Off route: > 40 m from the line for 15 s → reroute (at most once per 20 s). Cache by (from rounded to 1e-4, place) for 10 min.
- Provider failure → straight line, estimated time (§2), 「往{place}方向走」.
- **Tests:** template table; remaining distance and ETA on a fixture line; off-route detector on synthetic fixes; fallback.

## 11. ETAs, 成局, reliability [test-first: 成局]

### 11.1 ETA

While a member navigates to the meal's place (or the meet spot before meeting), `eta_min` (rounded up) comes from the remaining route. (lead, 2026-12-08, WP5.1) The navigating client computes it from the route's remaining duration and sends only the minutes with `meals.setEta` (when the minute value changes, at most every 15 s; `null` on 結束); the server never sees the route position. Displayed 「{n} 分」; older than 3 min → 「路上」; arrived → 「已到 ✓」. Only minutes are shared, never positions.

### 11.2 成局

- Window W = [meet_at − 30 min, meet_at + 90 min] at the decided place P.
- A member counts as arrived with a visit at P whose `arrived_at` is in W (dwelling or counted), or a manual claim in W. A user's manual claim needs their latest fix within 150 m of P; a guest's needs nothing.
- The first time arrivals reach **2**: emit `meal.chengju`, set state `done`, credit +40 Bites to each arrived user. Later arrivals inside W join the list and get +40. Idempotent.

### 11.3 Reliability 「赴約 a/b」

Over the user's last 20 meals that reached `decided` while they were joined: b = that count, a = the ones they arrived at (§11.2). Hidden when b = 0.

**Tests:** window edges; threshold 1 vs 2; idempotent credits; guest manual claim; reliability arithmetic.

**As built (WP5.3).** `apps/server/src/meals/chengju.ts`.
- Window W = `[meet_at - 30 min, meet_at + 90 min]` inclusive at both ends.
- Arrivals come from `meal_members.arrived_at` in W (manual claim or prior visit) or a `dwelling`/`counted` visit at place P with `arrived_at` in W (spoofed included). Newly found visit arrivals are stored on `meal_members` (`arrival_method = 'gps'`, never overwriting) and `visits.meal_id` is linked; once stored, an arrival survives a later void of the visit.
- `evaluateChengju` runs in a single `BEGIN IMMEDIATE` transaction: transitions `decided → done` via `nextMealState` on the first time arrivals reach `CHENGJU_MIN_ARRIVALS` (2), credits each arrived user once with `earnInTx` (`reason: 'chengju'`, `refType: 'meal'`, `refId: mealId`) + `settleRewardsInTx`, and skips guests. Events publish after commit in order: `meal.changed` (via `MealFanout`), `meal.chengju` (per-recipient `arrivedMemberKeys`: `u:<id>` for self/friends, opaque meal `ref` otherwise), then `rewards` per credited user. No events when nothing changed.
- `VisitService` calls `recordVisitArrival` after `enter` and `switchPlace` (errors caught and logged without coordinates); `claimArrival` calls `evaluateChengju` after updating and on repeat claims.
- Reliability (`reliabilityFor`): last 20 meals (`meet_at DESC, id DESC`) with `decided_at IS NOT NULL`, `state IN ('done', 'expired')`, and `meal_members.status = 'joined'`; `arrived` = those with `arrived_at` in that meal's W; `null` when `total = 0`. Wired into stranger ghost cards (`privacy/assemble.ts`) and open-table host cards (`meals/tables.ts`).

## 12. Rewards [test-first: ledger, caps, purchases, unlocks]

### 12.1 Ledger

Append-only, idempotent (unique user, currency, reason, ref). `bites_balance` and `total_xp` caches are updated in the same transaction; a nightly job asserts cache = sum.

### 12.2 Earn table

| Event | Bites | XP |
|---|---|---|
| Stamp counted | 30 (first 4 per day) | 30 |
| First visit to this place ever | 20 | 20 |
| Stamp comment (once per visit) | 5 | 5 |
| 成局 (each arrived user) | 40 | 40 |
| Daily check-in | 10 (streak day 7: 50) | 10 |
| Someone else's first counted stamp at a place you added (§21.1) | 20 | 20 |
| Level up | 100 (outside the cap) | — |
| Welcome gift, once at the end of onboarding (§20.2) | 500 (outside the cap) | — |

### 12.3 Daily cap

100 Bites per Taipei day across stamps, first visits, comments, 成局, check-in and contribution rewards. A credit that would exceed the cap credits the remainder (possibly 0) with `capped = 1`. 「今天已賺 {e} / 100」 = today's capped-eligible credits.

### 12.4 Check-in

Once per Taipei day. Streak index = yesterday's + 1 if yesterday was checked in, else 1; after 7 it cycles to 1.

**As built (WP5.4, lead 2026-12-08).** `apps/server/src/rewards/`. Every Bites/XP credit goes through `earn(h, input)` (its own IMMEDIATE transaction) or `earnInTx(tx, input)` (inside the caller's); callers pass `reason`, `refType`, `refId`, `now` (and `streakIndex` for check-in) and the §12.2 amounts come from the shared constants.
- Each Bites-earning event writes one `bites` row, even when the credit is 0; `capped = credited < amount`. The 5th and later stamp of a Taipei day credits 0 Bites (capped) and still 30 XP. XP rows are never capped. A currency whose amount is 0 writes no row (levelup and welcome have no XP row).
- A repeat of (user, currency, reason, refType, refId) writes nothing and returns the stored amounts with `duplicate: true`. `profiles.bites_balance` and `total_xp` are incremented in the same transaction, never set.
- 「今天已賺」 = `bitesEarnedToday` (positive Bites today from the capped reasons only). 我的's card 「今天 +{n}」 (`me.get`) still counts every positive Bites credit today, including the welcome gift.
- `checkIn` → `{credited, streakIndex, already}`; a repeat the same day returns `already: true`, credited 0. `summary.streak` = today's index if checked in today, else yesterday's index if yesterday has a row, else 0. The screen shows 「連續第 n 天」 with n = `checkedInToday ? streak : streak % 7 + 1` (v5: 4 done + today = 第 5 天).
- Nightly job `ledger.audit` at 04:00 Taipei (dedupe `ledger.audit:<day>`) logs every cache ≠ sum mismatch and never edits balances. The starter pack's welcome gift goes through `earnInTx`.

### 12.5 XP, levels, titles

- `xpToNext(L) = 50·L + 450` (Lv.12 → 1,050, matching v5's 820/1,050). Level up → +100 Bites, level items (§12.6), `rewards.levelUp` event.
- Titles over the last 60 days of counted stamps; the first match wins:
  1. 宵夜魂: ≥ 5 stamps arriving 21:00–02:00.
  2. 夜市常客: ≥ 5 in the night-market zone.
  3. 早餐控: ≥ 5 breakfast-place stamps or arrivals 05:00–10:30.
  4. A cuisine title (拉麵派 / 麵食派 / 甜點胃 / 咖啡因 / 便當派 / 小吃控 / 手搖控 / 咖哩派): ≥ 5 in that cuisine.
  5. 巷口常客: ≥ 20 counted stamps total.
  6. 覓食新手 (default).
- **As built (WP5.5).**
  - `settleRewardsInTx(tx, userId, xpGained, now)` (`apps/server/src/rewards/levels.ts`) runs inside the same IMMEDIATE transaction after `earnInTx`, crediting `levelup` (`refType: 'level'`, `refId: 'level:<L>'`, outside the daily cap) for each crossed level `levelForXp(totalXp − xpGained).level + 1 … levelForXp(totalXp).level`, then running `grantUnlocksInTx`. In the visit count transaction the order is: `stamp` → `first_visit` → `contribution` (creator) → `settleRewardsInTx(user)` → `settleRewardsInTx(creator)` → `refreshTitleInTx(user)`, with `rewards` events published after commit.
  - Pure `computeTitle(stamps, now)` (`packages/shared/src/titles.ts`) evaluates counted stamps with `visitDay ∈ [today − 59, today]` in Taipei time; `inNightMarket` is true when the place is within the radius of the town's `夜市一帶` zone (`town_zones`).
  - Nightly job `titles.nightly` (`apps/server/src/rewards/titles.ts`, 04:05 Taipei, dedupe `titles.nightly:<day>`) refreshes every non-mock user with a counted visit in the last 61 days; mock personas keep their seeded titles.

### 12.6 Wardrobe catalog (our design; the user delegated Bites rules)

| Kind | Items (from `assets/manifest.json`) | How to get |
|---|---|---|
| Species | pig 小火豬, taro 芋頭, corn 玉米, tomato 番茄, bun 包子, pudding 布丁 | Onboarding pick free; others 600; bun = 「成局 5 次」 unlock-only (unless picked at onboarding) |
| Colours | the 6 manifest colours | Onboarding pick free; others 300; 豆花色 = 「吃 5 家甜點」 (5 distinct dessert places) unlock-only |
| Hats | ramen 拉麵碗帽, bento 便當盒帽, chicken 雞排帽, danbing 蛋餅帽, douhua 豆花碗帽, boba 珍奶杯帽 | Free via passport gear: 3 counted stamps of the matching cuisine (ramen, bento, snack, breakfast, dessert, drink); or 450 Bites |
| Accessories | the 11 manifest accessories | 250 (chopsticks, spoon, napkin, flag) or 400 (others); 夜市燈籠 = Lv.13 reward (replaces v5's 「手持道具欄位」 copy) |

- The accessory slot unlocks at Lv.5 (our call; v5's slot-unlock copy appears at Lv.13 in a demo). Below it, accessories can be neither bought nor equipped (`acc-slot-locked`).
- **As decided (lead, 2026-12-08, WP5.6).** Prices and unlock rules live in `ITEM_CATALOG` (`packages/shared/src/catalogs.ts`). Cuisine unlocks count **distinct places** with a counted stamp (hats: 3 places of that cuisine; 豆花 colour: 5 dessert places), so three stamps at one shop don't unlock a hat. 成局 count = meals in state `done` where I arrived. A purchase is one `ledger` row (`purchase`, `ref item`, −price) with the balance decremented in the same IMMEDIATE transaction; the balance never goes negative. Unlocks are granted once (`user_items` source `unlock`/`reward`) with one `rewards` event.
- **Tests:** 10 parallel buys with a balance for 3 → exactly 3 succeed and the balance is never negative; unlock-only items can't be bought; the 3rd ramen stamp grants the hat once and emits the event; equip only owned items; the stranger payload omits the accessory.

## 13. Revisit rate and rankings [test-first: math, thresholds]

- Window 180 days of counted visits (mock history included while the mock world is on, §20). `visitors` = distinct users; `returners` = users with counted visits on ≥ 2 distinct Taipei days. `revisit_rate = returners / visitors`, shown as 「再訪 {%}（{visitors} 人）」 only when visitors ≥ 10.
- `score = (returners + 10·p0) / (visitors + 10)`, where p0 = the town-wide ratio (0.5 with no data).
- 店家榜: eligible when returners ≥ 10 (「至少 10 人回訪才上榜」). Filters:
  - hot: by 7-day stamps, min 3.
  - solo: solo_share ≥ 0.5; solo = visits not linked to a meal.
  - under150: price_max ≤ 150.
  - late: open ≥ 60 min past 22:00 on ≥ 3 weekdays.
- Cold start (fewer than 5 eligible places in the town): rank by `rating × log10(1 + rating_count)` with 「BiteMap 資料累積中 · 先參考評分」.
- 餐客榜: me plus friends by distinct places counted this Taipei month; ties → earlier last stamp.
- As built (WP2.1, pure functions in `apps/server/src/stats/revisit.ts`): the window is the last 180 Taipei days including today (`visit_day ∈ [today−179, today]`, `counted_at ≤ now`); `stamps_7d` uses `[today−6, today]`; p0 is computed over the places passed in one call (one town). `late` = ≥ 60 open minutes in `[22:00, 06:00 next day)` on ≥ 3 weekdays. Cold start counts eligible places before the filter. Revisit mode sorts by score (hot: by `stamps_7d`, then score); cold mode by the rating formula; ties by place id. 餐客榜 puts users with no stamps last. `place_stats.revisit_rate`/`solo_share` store 0 when undefined (no visits).
- The stats job runs nightly at 04:00 plus an incremental update for the place on each counted visit.
- As built (WP5.7): `stats.nightly` runs at 04:00 Taipei (`STATS_NIGHTLY_MINUTE_OF_DAY`, dedupe key `stats.nightly:<day>`) and recomputes `place_stats` for every town (`recomputeTownStats` in `apps/server/src/stats/job.ts`). Incremental updates run after a counted visit commits in `VisitService` (outside the IMMEDIATE transaction, wrapped in try/catch) as a full town recompute with `includeMock = mockWorld`. `rank.places({townId, filter})` (public, 404 on unknown town, limit `RANK_PLACES_LIMIT` = 20) returns `{mode: 'revisit'|'cold', items}` with `revisitRate: null` below `REVISIT_MIN_VISITORS`. `rank.friends()` (user) ranks me + accepted friends − blocks either way − mock personas when `hidesMock`, ordered by `rankDiners` for the current Taipei month.

## 14. Search [test-first: matcher]

- Per-place index:
  - `search_name`: NFKC, lowercased, full-width → half-width.
  - `search_initials`: one 注音 symbol per Han character (the initial if any, else the first medial/final), via pinyin-pro and a pinyin→注音 table.
  - Cuisine and dish keywords (e.g. noodles: 牛肉麵 麵 湯麵 乾麵; dessert: 豆花 甜點 冰; drink: 珍奶 手搖 茶).
  - Street names; zone and spot names.
- Classification:
  - A query made only of 注音 (U+3105–U+312F, tone marks stripped) must equal a contiguous run of `search_initials`; a prefix run ranks higher.
  - Otherwise: exact > prefix > substring > keyword > fuzzy (edit distance 1 for queries ≥ 3 chars). Simplified input is converted to Traditional first.
- Sections: 店家 ≤ 5 (match class, then distance), 料理 ≤ 3 with town counts, 地點 ≤ 3 with open counts.
- **Tests** on a 30-name fixture: ㄋㄖㄇ → 牛肉麵 places first; ㄌㄇ → 拉麵職人; 拉麵 → ramen places plus the 料理 group; 拉面 → 拉麵; an empty query → recent searches.
- **Matcher details (lead, 2026-12-06, WP2.5).** Pure function `search(index, q, {origin?, recent?})` in `apps/server/src/places/matcher.ts`; the server builds the index (one town) and passes each place's keyword terms explicitly.
  - Normalise: NFKC, lowercase, trim, collapse inner whitespace, then Simplified → Traditional (OpenCC `cn → tw`, `opencc-js`). Empty after normalising → no sections; `recent` = the given recent list (newest first), at most `RECENT_SEARCHES_SHOWN` (5).
  - 注音 query: after removing tone marks (ˉ ˊ ˇ ˋ ˙) and spaces, every character is in U+3105–U+312F. A place matches iff its `search_initials` contains the query; class `initials-prefix` when the run starts at index 0, else `initials`. Other queries never match by initials.
  - Other queries, best class per place: `exact` (`search_name` = q) > `prefix` > `substring` > `keyword` (q is a substring of one of the place's keyword terms: its cuisine's zh name, that cuisine's keywords, its street name, the names of zones containing it) > `fuzzy` (|q| ≥ 3 and some substring of `search_name` is within Levenshtein distance 1 of q).
  - 店家 order: class, then distance from `origin` ascending (when given), then `search_name` by code point, then id; at most 5.
  - 注音 tip: for a 注音 query with ≥ 1 place, `{query, match}` where `match` is the Han characters of the best place's name whose initials form the first occurrence of the run (「注音也找得到：ㄋㄖㄇ → 牛肉麵」).
  - 料理: one candidate per label (each cuisine's zh name and each of its keywords). A label matches when it contains q, or q (≥ 2 chars) contains it; for a 注音 query, when the label's initials contain q. Entry `{category, label, count}`, count = places of that cuisine in the index. Order: label = q, then label starts with q, then the rest; then count descending, then label; at most 3.
  - 地點: candidates are the town's streets (distinct street names from place addresses), zones and spots, each with `openCount` (street: open places on it; zone: open places inside its radius; spot: open places within `SEARCH_SPOT_RADIUS_M` = 300 m). Match: name contains q (注音: the name's initials contain q). Order: exact, prefix, substring; then openCount descending, then name; at most 3.
  - Recent searches (`places.addRecentSearch`): store the trimmed text as typed; re-adding the same text moves it to the top; keep the newest 10 per user; `recentSearches()` returns the newest 5; `clearRecentSearch({q})` deletes one, without `q` all. The client adds one when the user opens a result or submits a non-empty query.

## 15. Today's picks (今日精選)

- Slot by Taipei time: 早餐 05:00–10:29, 午餐 10:30–13:59, 下午 14:00–16:59, 晚餐 17:00–20:59, 宵夜 21:00–04:59.
- Places within 1.2 km open during the rest of the slot, ranked by `0.6·R + 0.25·G − 0.15·W`, distinct cuisines, top 4.
- Hint: today's meal time there (friends' meals or open tables) or 「今天」/「今晚」. Header 「依再訪率」, or 「依評分」 in cold start.
- **Details (lead, 2026-12-06, WP2.4).** R = `place_stats.score` (in cold start: `coldStartScore / max coldStartScore` over the candidates); G = rating / 5 (0 without a rating); W = walkMin / `TODAY_PICKS_WALK_NORM_MIN` (20, the walk minutes of 1.2 km). Candidates: active places within 1.2 km (haversine) that are open at some minute of `[now, slot end)`. Distinct cuisines: take places in score order and skip a cuisine already picked; ties by id. Hint: the earliest meal at the place today with `meet_at ≥ now` that the viewer can see (friends' meals, open tables) as 「HH:MM」; else 「今晚」 when the place is open at some minute of `[21:00, 24:00)` today; else 「今天」.

### 15.1 Nearby list and filters (lead, 2026-12-06, WP2.4)

- `places.nearby`: active places within `radiusM` (default `NEARBY_RADIUS_M`) of the given point, any town.
- Filters (shared `placeFilters`; the same evaluation serves `places.forMap` labels and, later, dice): `cuisines` (category in the set; empty = all), `openNow` (open now; unknown hours excluded), `priceMax` (`price_max` known and ≤ n), `late` (§13 late place), `solo` (crowd tag 一個人吃 ≥ 3 votes or `solo_share` ≥ 0.5, §21.3), `noQueue` (crowd tag 不用排隊 ≥ 3 votes), `walkMaxMin` (walk minutes ≤ n). Quick filters map onto them: 宵夜 → late, 一個人吃 → solo, $150 內吃飽 → priceMax 150, 不用排隊 → noQueue, 下雨不想走遠 → walkMaxMin 3.
- Order: open → unknown hours → closed, then score descending, then distance ascending, then id. Keyset pagination: the cursor is an opaque encoding of the last row's sort tuple; the next page holds the rows strictly after it.
- Social line (signed-in viewer; else none), parts joined with 「 · 」: 「{friend} 上週來過」 (the friend with the latest counted visit there in `[today−6, today]`); then 「{n} 人想約飯 {HH:MM}」 (the earliest visible meal there today with `meet_at ≥ now`, state choosing/decided; n = joined members), or, when there is no such meal, 「附近 {n} 人想約飯」 (active intents with `food_key` = the place's cuisine by users in the place's town: audience nearby, or any audience for friends; me and blocked users excluded; n ≥ 1). Personas count only while my 示範資料 is on.

## 16. Map label decluttering

Priority: selected > has bubble > open with high score > open > closed. Greedy screen-space placement; skip a label overlapping a placed label or bubble by > 20%. Recompute on `moveend` only; at most 40 labels. Creatures are never hidden by labels.

## 17. Dice

Pool: open now (unknown hours excluded), ≤ 10 min walk from me (or the viewport centre), chips applied, minus this session's picks. Weight = `0.2 + score` (§15). Crypto RNG (seeded in tests). Empty → 「附近現在沒有開著的店」 with an option to widen to 20 min. **Tests:** exclusions; frequencies proportional to weights (chi-square, 50k draws); empty pool.

## 18. Demo location and clock [test-first]

For trying BiteMap away from 中原, where the mock world lives. Available to every user while `MOCK_WORLD=on`.

- **示範位置:** pick a town spot; the client swaps its GPS for that position and sends fixes flagged `spoofed`.
  - **搖桿移動:** an on-map joystick moves the position at walking speed (1.4 m/s), or 5 m/s when the knob is pushed to the rim; the map follows as with real GPS. The server rejects a spoofed fix implying more than 6 m/s since the previous one, except the jump made by `demo.setLocation`. (lead, 2026-12-06, WP2.8) Speed uses server receive times, never the client's `at`: the baseline is the last accepted spoofed fix, or the `setLocation` point at the time of the call; every accepted spoofed fix becomes the stored demo position (`profiles.demo_lat/lng`). With no in-memory baseline (server restart) a fix is accepted only within `DEMO_RESUME_RADIUS_M` (50 m) of the stored position. Errors: `spoof-off`, `mock-world-off` (FORBIDDEN), `spoof-speed` (BAD_REQUEST; the client snaps back to `demo.get`'s position). Joystick knob: idle below 0.15 of the radius, walking speed up to 0.9, rim speed from 0.9.
  - Offered on map-away and at the onboarding location step when you're far from every town (「用示範位置逛{short}」).
- **計時加快 ×1 / ×16:** scales only this user's dwell timer (§9: 11.25 s) and the mock driver's delays for interactions involving this user (§20.3). Meal times, intents and expiries stay real.
- Spoofed fixes behave like real ones everywhere (presence, arrival, stamps); visits made with them are flagged `spoofed`. The server accepts spoofed fixes only from users who have 示範位置 on.
- **Tests:** spoofed fixes rejected when the setting is off; ×16 dwell = 11.25 s for that user while another user's stays 180 s; joystick fixes never move faster than the allowed speed between fixes.

## 19. Notifications (in-app always; push when the app isn't visible)

| Trigger | Recipient | Copy |
|---|---|---|
| Meal invite | invitee | 「{name} 邀你 {HH:MM} 吃飯」 |
| Join request | host | 「有人想加入你的開放飯局」 |
| Request approved | requester | 「你加入了 {HH:MM} 的飯局」 |
| Decision | members | 「就吃 {place}！{HH:MM} {spot}集合」 |
| 30 min before meeting | members | 「{HH:MM} 要集合囉 · {spot}」 |
| Message request | recipient | 「有人傳訊息給你」 (no alias, no text) |
| DM / meal message | members not muted | 「{name}：{first 30 chars}」 |
| Stamp counted (乾了叫我) | user | 「印章乾了！{place} +{n} Bites」 |
| Friend request / accepted | target | 「{name} 想加你好友」 / 「{name} 接受了」 |
| Precise share started | targets | 「{name} 開始跟你分享位置（{duration}）」 |
| First visitor at a place you added | creator | 「有人去了你新增的{place}！+20 Bites」 |
| Your place, photo or comment was hidden after reports | contributor | 「你新增的內容被檢舉隱藏，等待審核」 |

Push payloads never contain coordinates.

**As built (WP6.1, lead 2026-12-08).** One service, `notify()` in `apps/server/src/notifications/notify.ts`, called after commit at the single place each trigger happens. It skips personas, non-active recipients, blocked pairs (either way) and persona actors when the recipient hides mock (示範資料 off or `MOCK_WORLD=off`). It writes the bell row, then publishes `notification` (row + `href`) and `badge`; it sends web push only when the recipient has **no open event stream** (payload `{title:'BiteMap', body, href, tag}`). Exceptions: DM and meal messages are push-only (no bell row; chat has its own unread badges) with `tag = conv:<id>` so later pushes replace earlier ones; muted members get none. 30 min before meeting is a `meal.soon` job (dedupe `meal.soon:<mealId>`, re-checked on run; skipped when the decision comes later than meet − 30 min). The starter pack creates no notifications. Deep links come from the shared `notificationHref(kind, refType, refId)`. Push transport: `PUSH_TRANSPORT=webpush|fake|off` (default `webpush` when `VAPID_PUBLIC_KEY`+`VAPID_PRIVATE_KEY` are set, else `off`; `fake` only with `DEV_AUTH=1`, readable at `GET/DELETE /api/dev/push-log`); `404/410` from the push service deletes the subscription. Real-device checks for WP6.5: `push-checklist.md`.

## 20. Mock world [test-first: seed stats, starter pack, driver, switches]

The app runs on **mock data on the real map** (user, 2026-12-05): fictional places and people, at real coordinates around 中原大學, with real GPS, real walking routes and real users alongside. `MOCK_WORLD=on` by default.

### 20.1 Seeded content (`seed:mock`, deterministic RNG seed)

- Town 中原大學 with real coordinates for its centre, spots and zones (looked up once on OpenStreetMap; sources recorded in the seed).
- **Places: 140 fictional places** (v5's passport says 「…/140」). Every cuisine has ≥ 8, about 10 open late, and the 7 v5 places carry their v5 fields (cuisine, price, closing time, rating, address).
  - **Positions:** shop fronts on real streets. A one-off script fetches the town's street lines from Overpass and places points 8–15 m off the centreline, denser on 實踐路, 中北路 and around 中原夜市. Its output is committed; nothing fetches at runtime or in tests.
  - **Hours** follow cuisine patterns: breakfast 06:00–13:30; lunch 11:00–14:00 plus dinner 17:00–20:30; night market 17:00–24:00; drinks 10:00–22:00; a few open 24 h; some closed one weekday.
  - **Prices** by cuisine band. **Ratings** 3.6–4.8 with counts 50–2,000 (`rating_source = mock`; the UI omits the word "Google").
- **Personas** (users with `is_mock = 1`, no phone, can't sign in):
  - 4 friends for everyone: 阿哲 (taro, 宵夜魂), 小美 (pudding, 早餐控), Mia (corn, 覓食新手), 凱文 (tomato, 巷口常客).
  - 30 map strangers with varied species, colours, hats, titles, taste tags and reliability; they appear as ghosts in the daytime.
  - 300 history personas who never appear; they only carry visit history.
- **History:** 180 days of counted visits by personas.
  - The 7 v5 places reproduce v5's numbers within ±1 point and with exact visitor counts: 拉麵職人 86% / 52, 阿嬤便當 91% / 38, 實踐路牛肉麵 78% / 64, 巷口咖哩 73% / 29, 早安蛋餅屋 84% / 96, 夜市豆花 88% / 41, 珍奶研究所 81% / 47.
  - ≥ 25 places have ≥ 10 returners, so 店家榜 has content.
  - Mock stamp comments (≤ 30 chars, e.g. 「香料味重，加飯免費」) feed the why lines and comment lists.
  - Mock 成局 history gives personas reliability (e.g. 害羞的蛋餅 赴約 5/5). *Deferred from WP2.1 to the WP that builds §11.3 reliability; personas carry a `habits.reliability` hint for it.*
  - As built (WP2.1): the 7 v5 places sit on street points whose walk from 校門口 equals v5's minutes (夜市豆花: 6 instead of 7, no exact point inside 夜市一帶); street lines and shop-front slots are committed in `apps/server/seed/streets.json` and `mock-places.json` (`pnpm place:mock`, `--offline --check` recomputes without network). History visits fall on `[today−178, today−1]`.
  - As built (WP3.9): a cuisine-band share of each place's history visits is grouped into past same-day mock meals (2–4 personas, `is_mock = 1`, `state = 'done'`, `mode = 'fixed'`), so `solo_share` varies across places while visit days, visitor/returner counts and per-persona counts stay put.

### 20.2 Starter pack (created once, when a real user finishes onboarding)

T = the next lunch or dinner slot at :00 or :30 that is ≥ 45 min away.

- Friendships with 阿哲, 小美, Mia and 凱文 (source `mock`).
- A meal invite from 想睡的珍奶 for T at 拉麵職人: 「我也想吃拉麵」.
- A message request from 剛下課的番茄: 「嗨！我也想吃拉麵，{T} 前一起嗎？」.
- An open table near 校門口 by 害羞的蛋餅 at T: 3/5, 需要我同意, 見面再決定.
- A DM with 小美 holding a decided 2-person plan at 拉麵職人 for T, with v5's lines.
- 「{午餐|晚餐}四人組」: the user plus 小美, Mia and 阿哲, swipe mode, meeting at T at 校門口. 小美, Mia and 阿哲 have all finished their 6 swipes; the user (host) has none, so the user's swipes complete the deck (WP2.1 resolved the old wording 「Three of the four have finished (阿哲 at 5/6)」, which contradicted itself). Chat: 小美「我想吃咖哩」.
- Welcome gift 500 Bites (ledger `welcome`, outside the daily cap). Everything else starts at zero: Lv.1, empty passport.

All starter content is `is_mock` and disappears for that user when 示範資料 is off.

### 20.3 Mock driver (in-process server module)

- **Movement (07:00–23:00):** map strangers walk along the committed street points inside the town (≈ 1 m/s) and pause at places for 5–30 min. Their positions enter the presence store like real fixes, so they pass through the same privacy engine (delay, cells, night).
- **Activity:** in the daytime 4–8 strangers hold active intents (food weighted by time of day, until 45–120 min ahead, seats 1–3). Strangers host 1–2 open tables per meal slot.
- **Reactions** (delays at ×1; divided by 16 when the real user's clock speed is ×16):
  - Invited persona → joins 5–20 s later. A request to join a persona's open table → approved 10–30 s later.
  - Persona in a deck → finishes 15–60 s after the deck opens. It likes places matching its taste tags or scoring in the top half, at least one like, never all of them.
  - Meal chat → one canned reply (v5 lines) to the user's first message, then quiet.
  - DM to a mock friend → one reply from a small pool after 5–20 s.
  - A wave to a mock stranger → accepted after 30–90 s, plus one reply, then at most one more line.
  - Friend request to a persona → accepted after 10–30 s (strangers only once a DM exists).
  - Decided meal → each joined persona "walks" (its ETA falls realistically from its position) and arrives between meet −10 and +10 min (about 2 min under ×16), so 成局 fires with the real user.
- **Nightly upkeep:** add the day's visits for history personas and mock friends (per-persona habits) so 本週熱門, 餐客榜 and 再訪率 stay alive.
- Personas are shared: everyone sees the same strangers and open tables, and a persona can be in any number of meals.
- **As built (WP3.9, lead 2026-12-07).** `apps/server/src/mock/driver/` (`createMockDriver`; `buildApp({ mockDriver: 'off' | 'manual' | 'auto' })`, default off; `index.ts` runs it when `MOCK_DRIVER=on`, the default, and the existing e2e instances set `MOCK_DRIVER=off`). One tick per second (`MOCK_TICK_MS`). Only the 30 map strangers move: a position is a pure function of (seed, persona, time), from a per-day itinerary (pause 5–30 min at a place, walk ≤ 600 m via the nearest street vertices at the persona's pace). Fixes go into the presence store at most every 5 s; on start the driver backfills one fix at now − 10 min − 1 s so ghosts show right after a restart. Intents: 4–8 active stranger intents 07:00–22:45, food from `MOCK_INTENT_FOODS_BY_SLOT`, `until` a valid quarter-hour option 45–120 min ahead. Persona actions go through the tRPC procedures (`appRouter.createCaller` with a persona context). Reactions are `jobs` rows (`mock.react`, one per trigger, dedupe key in the payload, delay drawn from a seed keyed by the trigger id, ÷16 for a ×16 user); a wave's acceptance and its reply line run in one job; a stranger sends at most one more line, triggered by the user's first message after acceptance; a mock friend replies once per burst. **Moved out of WP3.9:** strangers hosting open tables, invited personas joining, persona swipes, meal-chat replies and arrival walks (WP4.6/4.7, which need the meal API); nightly history upkeep (Phase 5 rankings).
- **As built (WP4.7, lead 2026-12-08).** `meal-reactions.ts` (scans + handlers) and `open-tables.ts` beside the WP3.9 driver; every persona action still goes through the meal/chat procedures. One `mock.react` job per trigger, keyed `mealJoin:<inviteId>` (invited persona joins via `respondInvite`, 5–20 s, inviter's speed), `tableApprove:<mealId>:<memberKey>` (persona host approves via `approveJoin`, 10–30 s, requester's speed; a full table leaves the request pending), `mealDeck:<mealId>:<round>:<personaId>` (15–60 s after max(round dealt = first `meal_candidates.created_at` of the round, persona joined); ×16 if any joined real member is ×16; only in meals with a joined real user who has 示範資料 on; a redeal makes the old job a no-op), `mealChat:<mealId>:<userId>` (the earliest-joined persona answers a real user's first message once with a v5 line, 5–20 s, sender's speed). Jobs whose world changed (invite gone, meal cancelled, round changed, table full) end `done` without retries.
  - Persona likes (`personaDeckLikes`): cuisines in its taste tags ∪ the top ceil(n/2) by score (ties → lower position); if that is every card (n ≥ 2), drop the lowest-ranked. So personas never cause a redeal or fallback.
  - Stranger open tables: per Taipei day and §15 slot, 1–2 (seeded) while now ∈ [07:00, 22:00) and inside the slot; meet at a quarter hour in [now + 30 min, min(slot end, 22:45)], swipe mode, capacity 4–6, approval seeded 50/50, host plus 0–2 strangers, one active table per host. Dedupe markers are `jobs` rows of kind `mock.table` (status `done`, `dedupe_key = table:<day>:<slot>:<i>`), so `mock.react` stays one row per reaction. Meals a persona creates get `is_mock = 1`.
  - Starter pack: the open table, the decided DM-plan meal and the invite meal now get their meal-chat conversations (they had none, so joining them couldn't chat).
  - Not built here: arrival walks and 成局 for personas (WP5.9), nightly upkeep (WP5.7). A requester can't withdraw a join request (no procedure; `meals.leave` is members-only per §8.9).
- **As built (WP5.7):** nightly mock upkeep (`apps/server/src/mock/upkeep.ts`) runs at 03:50 Taipei (`MOCK_UPKEEP_MINUTE_OF_DAY`, dedupe key `mock.upkeep:<day>`, scheduled on boot when `mockDriver = 'auto'` and `mockWorld` is on), followed by `recomputeTownStats(..., { includeMock: true })` for every town. `runMockUpkeep` fills missing Taipei days up to yesterday, capped at `MOCK_UPKEEP_MAX_BACKFILL_DAYS` (7), never filling today or later (`counted_at ≤ now`). For each `(seed, persona, day)` over non-stranger personas (`kind != 'stranger'`, sorted by `user_id`), it rolls `min(1, visitsPerWeek / 7)`, picks a known place with probability `loyalty` or else a cuisine-weighted active place open in `openHours ∩ activeHours`, and inserts counted history visits directly (`method = 'auto'`, `is_mock = 1`, `counted_at = arrived_at + DWELL_MS`, seeded UUIDv7 ids).
- **As built (WP5.9):** meal arrival walks (`apps/server/src/mock/driver/meal-walks.ts`) run inside `createMockDriver` (with `visits` and `routing` wired from `buildApp`). Scans `decided` meals with `now ≤ meet_at + 90 min`, ≥ 1 joined real member with 示範資料 on, and joined persona members not yet arrived; enqueues one `mock.react` job per `(meal, persona)` keyed `mealWalk:<mealId>:<personaId>` whose payload stores the deterministic walk plan (`start` = persona home if ≤ 1.5 km from P else 600–1,200 m at a seeded bearing snapped to the nearest street vertex; ×1 `arrivalAt = meetAt + U[−10, +10] min`, `walkStart = max(arrivalAt − routeDuration, decidedAt + 60 s)`, stay +20 min; ×16 `walkStart = decidedAt + U[5, 20] s`, `arrivalAt = walkStart + U[90, 150] s`, stay +90 s). Routes come from the app's `RoutingProvider` (cached in memory, refetched on restart, straight-line fallback). Each tick interpolates along the route (or ≤ 8 m seeded jitter at P after arrival), sends fixes through `presence.update` (accuracy 10 m, `navPlaceId = P`, ≥ 5 s apart) so visits and 成局 flow through the real engine, and sends `meals.setEta` (normal-pace remaining minutes, ≥ 15 s apart when changed; `null` at arrival or abort). Stops and clears ETA on cancel/expire/leave.

### 20.4 Switches

- Per user: 設定 → 示範資料 (default on). Off → that user stops seeing personas (ghosts, friends, requests, invites, meals, open tables, rank rows) and their starter content. Mock **places** always stay, because they're the map's data.
- Global: `MOCK_WORLD=off` stops the driver and hides every `is_mock` row except places. `pnpm mock:wipe` deletes persona data (places only with `--places`).
- Real users always see and interact with each other under the normal privacy rules.
- **As built (WP6.2, lead 2026-12-08).** `MOCK_WORLD=off` was already honoured everywhere (`mock-world-off.test.ts` sweeps every persona-facing procedure; boot schedules no `mock.*` jobs and the driver stays inert). `pnpm mock:wipe [--dry-run] [--places] --yes` (`apps/server/src/mock/wipe.ts`): one deletion set computed from the schema at runtime (seed = `is_mock = 1` rows, places only with `--places`; propagate over CASCADE FKs, the persona-owned `SET NULL` user columns `reports.target_user_id`, `place_photos.user_id`, `audit_log.actor_id`, polymorphic `member_key`/`sender_key` (`u:<id>`), DM conversations with a persona member, `reports.target_id`, `notifications.ref_id`, `audit_log.target`, and `jobs` (`mock.*` kinds or payloads naming a deleted persona/meal/conversation)); children deleted before parents in one `BEGIN IMMEDIATE` transaction; the dry run executes the same deletes and rolls back, so its counts equal the real run's; `place_stats` recomputed from the surviving non-mock visits. Real users' own rows (profiles, sessions, ledger incl. the welcome gift, visits, favourites, places they added, real–real friendships, DMs and meals) are untouched; a real meal loses only its persona member rows. Without `--yes` (and not `--dry-run`) it refuses. Run it with the server stopped or `MOCK_WORLD=off`. Migration 0003 adds `jobs (kind, json_extract(payload,'$.key'))` and `jobs (kind, dedupe_key)` indexes for the driver's duplicate checks.

### 20.5 Tests

- Seeding twice with the same seed gives identical rows; every place is inside the town radius; each cuisine has ≥ 8.
- The 7 v5 places' stats after seeding match §20.1.
- The starter pack is created exactly once per user, with times relative to the frozen clock.
- 示範資料 off hides exactly the mock rows for that user; `MOCK_WORLD=off` hides all persona rows and stops the driver.
- Each reaction fires within its delay window under a seeded RNG and fake clock, at ×1 and ×16.
- No persona ghost appears 23:00–07:00.

## 21. User contributions [test-first: duplicates, limits, edits, moderation, photo metadata]

Users add to and correct the map (user, 2026-12-05). Contributions go live immediately; quality comes from duplicate checks, limits, history, crowd reports and admin tools. Creators and commenters appear by name to friends and as 「BiteMap 使用者」 / their daily alias to everyone else. (lead, 2026-12-06) Until the §4 daily alias exists, everyone else sees 「BiteMap 使用者」 for editors, creators and commenters (`contributorLabel`).

### 21.1 Add a place (`places.create`)

- **Fields:**
  - name, 1–30 chars, required
  - cuisine, required
  - position, required; inside a town's radius × 1.5 in v1
  - price range, optional
  - weekly hours, optional (「不確定」 allowed)
  - a note of ≤ 30 chars, optional; it becomes the why line
- **Duplicates:** an active place within 80 m whose normalised name is equal, contains or is contained, or within edit distance 2 → return those candidates instead of creating. The client asks 「是這家嗎？」; the user opens one or re-sends with `force`.
- **Limits:** 10 new places per user per Taipei day; 3 for accounts younger than 24 h. Every place created that day counts, whatever its status now (removing doesn't refund); duplicate answers don't count. Errors: `outside-town`, `daily-limit`.
- The place is `source = user` with `created_by`, live for everyone, searchable immediately, and labelled 「由{name}新增」 on its card.
- **Reward:** +20 Bites (reason `contribution`, capped) to the creator the first time **someone else** gets a counted stamp there.

### 21.2 Edit a place (`places.edit`)

- Editable: name, cuisine, position (≤ 50 m per edit), price range, hours, status. Marking a place closed (歇業) takes 2 distinct users. (lead, 2026-12-06) Each request is an open `place_reports` row of kind `closed`, so a 「已歇業」 report from the report sheet counts too; at 2 distinct users the status changes (logged as an edit by the second user) and those reports become `done`. Reopening takes one user.
- Edits apply immediately and are logged in `place_edits` (field, old, new, user, time). Anyone sees the latest 20 changes (held edits and 「營業時間正確」 confirmations aren't listed). The place's creator and admins can revert any edit, newest first per field: reverting an edit while a newer applied edit of the same field exists is refused (`stale-revert`). A revert restores the exact old value, marks the edit 已還原 and adds no new row.
- 「營業時間正確」 confirms the hours (logged, no change) and resets 「{n} 天前確認」; editing hours resets it too.
- **Limits:** 30 edits and 30 confirmations per user per day (an edit = one changed field; a call that would pass 30 is refused whole). Edits by shadow-restricted users (§5) are held until an admin reviews them. Mock places are editable like any other.

### 21.3 Crowd tags

- Six tags: 一個人吃 OK, 不用排隊, 可以久坐, 有插座, 適合聚餐, 學生價. One toggleable vote per user per tag per place. A tag shows on the card at ≥ 3 votes (「一個人吃 OK · 12 人」).
- Search quick filters use them: 一個人吃 = tag ≥ 3 votes or solo_share ≥ 0.5; 不用排隊 = tag ≥ 3 votes.

### 21.4 Comments

- Only users with a counted stamp at the place can comment: the stamp's 寫一句留言, ≤ 30 chars, one per visit.
- The card shows the latest 3 with creature and name (or alias), plus 「看全部」. Order: newest `comment_at`, then visit id. Comments by mock people are hidden when my 示範資料 is off or `MOCK_WORLD=off`.
- 3 distinct reporters hide a comment; admins restore or delete it.

### 21.5 Photos

- **Who:** the place's creator, or anyone with a counted stamp there.
- **Limits:** 10 photos per user per day, 100 per user in total, 1 GB of storage overall (uploads are refused beyond that).
- **Processing:** the client resizes to ≤ 1600 px and re-encodes. The server accepts JPEG/WebP/PNG ≤ 2 MB, re-encodes to WebP with **all metadata stripped** (EXIF GPS must never survive), stores the file under the data dir and serves it with long cache headers.
- **On the card:** the 3 newest visible photos (mock places keep v5's placeholder tiles until someone adds real ones). Tap → viewer with 檢舉.
- 3 distinct reports hide a photo; the uploader or an admin can delete it.
- **As decided (lead, 2026-12-08, WP5.8).** Upload is a raw image body (`Content-Type: image/jpeg|png|webp`), not multipart. The server checks the decoded format, auto-orients, resizes to ≤ 1 600 px and writes WebP with no EXIF/XMP/IPTC/ICC; only that file is stored (`<photoId>.webp`). The daily limit counts every photo uploaded that Taipei day, whatever its status now; the total limit and the 1 GB storage sum count photos that aren't `deleted`. Errors: 401, 403 `not-allowed`, 404, 413 `too-large`, 415/400 `bad-image`, 429 `daily-limit`/`total-limit`, 507 `storage-full`. `/media/<id>.webp` serves only visible photos (`Cache-Control: public, max-age=31536000, immutable`). Photo reports go through `safety.reports.create({targetKind:'photo'})`; hiding publishes `place.changed {what:'photos'}`.

### 21.6 Reports and admin

- Report kinds now cover places (不存在, 重複, 位置不對, 不當內容), comments and photos.
- A place reported 不存在 or 不當內容 by 3 distinct users is hidden pending review.
- 重複 reports surface merge candidates; `admin.places.merge` moves visits, favourites, photos, tags and comments onto the kept place.
- **As built (WP6.7, lead 2026-12-08).** Auto-hide: a place at 3 distinct open `not_exist`∪`inappropriate` reporters → `hidden` (audit `auto.places.hide`, creator notified); a comment (`safety.reports.create({targetKind:'comment', targetId: visitId})`) at 3 distinct open reporters → `comment_hidden = 1`; photos as WP5.8 but counting only `open` reports. Admin restore of a place/photo/comment dismisses its open reports, so one new report doesn't re-hide it; a place restores to its status before hiding. Ban: refuses self, admins and deleted accounts; sets `banned`, deletes all sessions, ends the intent and precise shares, purges presence and closes open event streams; profile visibility is left as it was. Unban only from `banned` (`not-banned` otherwise). Merge (`{keepId, dropId}`, neither deleted, different): every FK column pointing at `places` (found at runtime) except `place_edits`/`place_reports` history is rewritten to the kept place; rows that would break a unique index (partial-index predicates respected, e.g. `visits_counted_unique` only for counted visits) are merged away; the dropped place becomes `deleted`, open 重複 reports on both are `done`, the kept place's stats are recomputed. Every admin mutation writes one `audit_log` row. Not built (not needed for the minimal admin): `admin.places.update` (admins use `places.edit`), `admin.edits.release`, `admin.stats.rebuild`.

### 21.7 Tests

- Duplicates: name variants (full/half width, simplified/traditional, spaces) within 80 m are flagged; the same name 120 m away isn't; `force` creates.
- Each limit at its boundary (10/day, 3 for new accounts, 30 edits).
- An edit then a revert restores the exact previous value; history order is correct; a position edit > 50 m is rejected.
- Closed status needs 2 distinct users.
- Tags: 2 votes hidden, 3 shown; voting twice removes the vote.
- Comment and photo permissions (no stamp → rejected; the creator may add photos).
- An uploaded JPEG carrying EXIF GPS comes back with no metadata at all.
- Auto-hide at 3 distinct reporters; the same reporter twice counts once.
- The contribution reward fires once, only for another user's first counted stamp.

## 22. Account: profile, export, deletion (lead, 2026-12-06, WP1.3)

- **Profile fields** (`me.update`): display name 1–10 chars after trim; handle per the shared `handle` schema (3–20 of `a-z 0-9 _ .`, stored lowercase, unique), not reserved (`RESERVED_HANDLES`: admin, administrator, bitemap, support, help, system, root, official, staff, moderator, mod, me, settings, api, null, undefined, plus anything starting with `deleted`); a taken handle → CONFLICT 「這個 ID 已經有人用了」. Gender female / male / other / null: private, returned only by `me.get`, used only for 限女生 eligibility (D8). LINE ID: optional, `^[a-z0-9._-]{4,20}$` after trim and lowercase, null clears; shown later only to people I've had a 成局 with. Phone appears masked as 「+886 912 *** 678」.
- **Export** (`GET /api/me/export`, signed in, else 401): a JSON attachment `{exportedAt, userId, tables: {<table>: rows[]}}` with every row that references me, from one registry (`USER_DATA_TABLES`: table → link columns, incl. `u:<id>` member/sender keys). Omitted secrets: `sessions.token_hash`, `school_verifications.code_hash`, `push_subscriptions.p256dh/auth`; `otp_codes` (phone-keyed, short-lived hashes) is excluded entirely. `Cache-Control: no-store`. A test introspects the live schema and fails when a user-linked column is neither in the registry nor on the documented exclusion list.
- **Delete** (`me.deleteAccount({confirm: '刪除'})`), one transaction:
  - `users`: status deleted, `deleted_at` now, `phone_e164` NULL (the phone can sign up again as a new user).
  - `profiles` becomes a tombstone: display name 「已刪除的使用者」, handle `deleted` + 12 random base32 chars, gender, LINE ID, school, home zone and demo coordinates NULL, `phone_searchable` 0, visibility hidden.
  - Deleted: sessions, identities, taste tags, school verifications, safety contacts, push subscriptions, precise shares (mine, and me as a target), recent searches, favourites, notifications, friendships, friend requests and message requests (both directions), blocks (both directions), intents, check-ins, ledger, user items, tag votes, and the old phone's OTP rows.
  - Kept but anonymised: messages I sent (rows and bodies stay; the sender resolves to the tombstone, shown as 「已刪除的使用者」), my conversation memberships (`left_at` = now), visits (kept for stats; comment cleared and hidden), place edits, places I created, reports and audit rows (they point at the tombstone), my photos (status deleted, files removed).
  - Meals in choosing/decided: my membership → left; meals I host → cancelled.
  - My in-memory presence is dropped; the response clears the session cookie and the old token stops working.
