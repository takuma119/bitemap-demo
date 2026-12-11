# Data model and API

The contract that Phase 0 implements as schemas, migrations and procedure stubs. Workers may add columns and indexes; renames and removals go through Claude. Conventions: ids are UUIDv7 text; times are UTC ms integers (`*_at`); Taipei dates are `YYYY-MM-DD` text (`*_day`); money is integer NT$; booleans are 0/1; every table has `created_at`.

## 1. Tables

### Accounts
- `users` (id, phone_e164 UNIQUE NULL (NULL for personas), role user|admin, status active|banned|deleted, is_mock, adult_confirmed_at, created_at, deleted_at)
- `mock_personas` (user_id PK, kind friend|stranger|history, habits JSON (cuisine weights, active hours, pace), home_lat, home_lng): driver config for `is_mock` users (`rules.md` §20)
- `sessions` (id, user_id, token_hash UNIQUE, user_agent, created_at, last_seen_at, expires_at)
- `otp_codes` (id, phone_e164, code_hash, sent_at, expires_at, attempts, consumed_at, ip_hash). Index (phone_e164, sent_at).
- `identities` (user_id, provider line|google, subject, linked_at). UNIQUE(provider, subject).
- `profiles` (user_id PK, display_name, handle UNIQUE (lowercase), species, colour, hat NULL, acc NULL, budget_band lt100|100_200|200_400|any, visibility anon|count|hidden, town_id NULL, home_lat NULL, home_lng NULL, gender NULL female|male|other, line_id NULL, school_id NULL, school_verified_at NULL, total_xp, bites_balance (cache of the ledger), title_key, phone_searchable (default 1), mock_visible (default 1), demo_location_on (default 0), demo_lat NULL, demo_lng NULL, clock_speed (1|16, default 1), deck_taught, table_rules_ack_at NULL, onboarding_done_at NULL, starter_pack_at NULL (set when the §20.2 starter pack is written; guards exactly-once), updated_at)
- `profile_taste_tags` (user_id, tag_key, position 0–2). PK(user_id, tag_key).
- `schools` (id, name, email_domain UNIQUE); `school_verifications` (user_id, email, code_hash, expires_at, verified_at)

### Towns and places
- `towns` (id, slug UNIQUE, name 中原大學, short 中原, district_label 中原商圈, center_lat, center_lng, radius_m)
- `town_zones` (id, town_id, name 夜市一帶, center_lat, center_lng, radius_m)
- `town_spots` (id, town_id, name 校門口, lat, lng, sort): meeting points
- `places` (id, town_id NULL, name, category (cuisine key), lat, lng, address, price_min NULL, price_max NULL, phone, website, source mock|user|admin, created_by NULL, rating NULL, rating_count NULL, rating_source NULL mock|google, osm_type NULL, osm_id NULL, google_place_id NULL (future real data), hours_source mock|user|osm|google|none, hours_raw, hours_checked_at, status active|closed|hidden|deleted, why NULL, search_name, search_initials, is_mock, updated_at). Index (lat, lng); index (town_id, status); index (created_by).
- `place_edits` (id, place_id, user_id, field name|category|position|price|hours|status|confirm_hours, old_value JSON, new_value JSON, held (0/1), created_at, reverted_at NULL, reverted_by NULL). Index (place_id, created_at).
- `place_tag_votes` (place_id, tag_key, user_id, created_at). PK(place_id, tag_key, user_id).
- `place_hours` (place_id, weekday 0–6 Mon=0, open_min 0–1439, close_min 1–2880 (> 1440 = past midnight)). PK(place_id, weekday, open_min).
- `place_photos` (id, place_id, user_id NULL, source mock|user, path, width, height, bytes, status visible|hidden|deleted, created_at). Index (place_id, status, created_at); index (user_id, created_at).
- `place_reports` (id, place_id, user_id, kind hours_wrong|closed|not_exist|duplicate|wrong_location|inappropriate|other, note, status open|done|dismissed)
- `place_stats` (place_id PK, visitors_180d, returners_180d, revisit_rate, score, stamps_7d, solo_share, updated_at): rebuilt by the stats job
- `favorites` (user_id, place_id). PK.
- `places.favorites` is an authenticated query returning active saved-place summaries, newest favorite first (up to 100); `places.favorite` remains the idempotent save/remove mutation.
- `recent_searches` (user_id, query, created_at): keep the last 10 per user

### Visits and stamps
- `visits` (id, user_id, place_id, visit_day, arrived_at, pressed_at NULL, counted_at NULL, status dwelling|counted|voided|skipped, method auto|manual NULL, meal_id NULL, comment NULL (≤ 30), comment_at NULL, comment_hidden (0/1), spoofed (0/1), is_mock). Partial UNIQUE(user_id, place_id, visit_day) WHERE status='counted'. Index (place_id, status, counted_at).

### Social
- `friendships` (user_low, user_high, source request|qr|meal|message_request|mock, created_at). PK(user_low, user_high).
- `friend_requests` (id, from_user_id, to_user_id, status pending|accepted|declined|cancelled, decided_at)
- `blocks` (blocker_id, blocked_id). PK.
- `reports` (id, reporter_id, target_kind user|message|meal|place|comment|photo, target_id, target_user_id NULL, reason harass|scam|inappropriate|impersonation|other, note, status open|actioned|dismissed, resolved_at, resolver_id)
- `message_requests` (id, from_user_id, to_user_id, intent_id NULL, body ≤ 80, status pending|accepted|deleted, decided_at). Partial UNIQUE(from_user_id, to_user_id) WHERE status='pending'.
- `conversations` (id, kind dm|meal, meal_id NULL UNIQUE, dm_key NULL UNIQUE (`low|high`), last_message_at)
- `conversation_members` (conversation_id, member_key (`u:<id>` / `g:<id>`), last_read_message_id NULL, muted, joined_at, left_at NULL). PK(conversation_id, member_key).
- `messages` (id, conversation_id, sender_key NULL (= system), kind text|system|quick, body, client_id NULL). UNIQUE(conversation_id, client_id). Index (conversation_id, id).
- `intents` (id, user_id, food_key (cuisine key or `any`), until_at, seats 1–3, audience nearby|friends, ended_at NULL). Partial UNIQUE(user_id) WHERE ended_at IS NULL.

### Meals
- `meals` (id, host_user_id, title, meet_at, meet_lat, meet_lng, meet_label, meet_spot_id NULL, mode swipe|fixed, place_id NULL, state choosing|decided|done|expired|cancelled, budget_max NULL, open_to_nearby, approval_required, women_only, same_school_only, capacity (default 5), deck_round (default 1), decided_at NULL, decision_kind NULL unanimous|most|roulette|host|fixed|fallback, roulette_seed NULL, spin_start_at NULL, done_at NULL, is_mock, updated_at, version (bumped on every change))
- `meal_food_filters` (meal_id, food_key). PK.
- `meal_members` (meal_id, member_key, user_id NULL, guest_id NULL, role host|member, status invited|requested|joined|declined|left|removed, joined_at, swipe_done_at NULL, eta_min NULL, eta_at NULL, arrived_at NULL, arrival_method gps|manual NULL). PK(meal_id, member_key).
- `meal_guests` (id, meal_id, nickname ≤ 12, species, colour, token_hash UNIQUE)
- `meal_candidates` (meal_id, deck_round, position 0–5, place_id, why NULL). PK(meal_id, deck_round, position).
- `meal_swipes` (meal_id, deck_round, member_key, place_id, liked, at). PK(meal_id, deck_round, member_key, place_id).
- `meal_options` (meal_id, place_id, position, score, added_by_member_key, created_at). PK(meal_id, place_id); UNIQUE(meal_id, position). The editable shared-choice option pool is independent of the optional swipe deck.
- `meal_votes` (meal_id, member_key, place_id, voted_at, created_at). PK(meal_id, member_key, place_id); composite foreign keys require the joined member and option to belong to the same meal. A withdrawn vote deletes its row.
- `meal_roulette` (meal_id, position, place_id): the tied set, in strip order
- `meal_invites` (id, meal_id, from_user_id, to_user_id, note, status pending|accepted|declined|expired, responded_at)
- `meal_links` (token_hash PK, meal_id, created_by, expires_at)

### Rewards and wardrobe
- `ledger` (id, user_id, currency bites|xp, delta, reason stamp|first_visit|comment|chengju|checkin|contribution|welcome|levelup|purchase|admin, ref_type, ref_id, day, capped, created_at). UNIQUE(user_id, currency, reason, ref_type, ref_id).
- `checkins` (user_id, day, streak_index 1–7). PK(user_id, day).
- `items` (id like `hat:ramen`, kind species|colour|hat|acc, key, name_zh, price_bites NULL, unlock_kind NULL onboarding|cuisine_stamps|meals_done|level|reward, unlock_param NULL, sort)
- `user_items` (user_id, item_id, source onboarding|purchase|unlock|reward, acquired_at). PK.

### Privacy and safety
- `precise_shares` (id, user_id, meal_id NULL, started_at, ends_at, stopped_at NULL)
- `precise_share_targets` (share_id, friend_id). PK.
- `safety_contacts` (id, user_id, name, phone_e164, notify_after_meal default 0)

### System
- `notifications` (id, user_id, kind, ref_type, ref_id, title, body, read_at NULL). Index (user_id, created_at).
- `push_subscriptions` (id, user_id, endpoint UNIQUE, p256dh, auth, last_ok_at)
- `jobs` (id, kind, run_at, payload JSON, status pending|done|failed, attempts, last_error). Index (status, run_at).
- `audit_log` (id, actor_id, action, target, detail JSON): admin actions only

**Not in the DB:** location fixes, presence and ETAs (in memory, `architecture.md` §3).

## 2. API (tRPC routers)

Auth levels: **P** public, **G** meal guest, **U** signed-in user, **A** admin. "→" is the result. All lists are cursor-paginated (`{ cursor?, limit≤50 } → { items, nextCursor }`).

**auth**
- `config()` P → `{phoneAuthProvider:'otp'} | {phoneAuthProvider:'firebase', firebase:{apiKey, authDomain, projectId}}` · `requestOtp({phone})` P → `{resendAt, expiresAt}` · `verifyOtp({phone, code})` P → `{isNew}` and sets the session cookie · `verifyFirebasePhone({idToken ≤ 4096})` P → `{isNew}` and sets the session cookie (`rules.md` §1; whichever provider is off answers 412 `PROVIDER_DISABLED`) · `logout()` U → `{ok}` · `session()` P → `{userId, role, onboardingDone} | null` (WP1.2/1.3 extend it to the full `Me`). Auth errors carry `data.auth` (`rules.md` §1). Dev only (`DEV_AUTH=1`): `GET /api/dev/otp?phone=` returns the last code the dev SMS adapter sent.
- REST: `GET /api/auth/{line|google}/start?mode=login|link`, `GET /api/auth/{provider}/callback`

**me**
- `get()` U → profile, level, xp, xpToNext, title, Bites (balance, today), counts (friends, passport), unread counts, visibility, town, active intent, active share
- `update({displayName?, handle?, gender?, lineId?, phoneSearchable?})` · `setCreature({species, colour})` (onboarding: grants both items) · `setTaste({tags≤3, budgetBand})` · `setVisibility({mode})` (hidden = 立刻隱身's side effects: ends the intent, stops shares) · `setHomeZone({zone: {lat,lng} | null})` → `{homeZone}` · `privacy()` → `{mode, alias (my daily alias), homeZone}` (WP3.2) · `joinTown({townId})` · `completeOnboarding()` (creates the starter pack, `rules.md` §20.2) · `setMockVisible({on})` · `deleteAccount({confirm:'刪除'})` U
- `unlinkProvider({provider})` U · REST `GET /api/me/export` U (JSON download)
- `card({userId?})` U → `{userId, isMe, displayName, handle, school (verified only) | null, species, colour, hat, acc, level, titleKey, tasteTags (≤ 3), stats: {stamps, cuisines, meals}}` (friends-only, non-blocked, respects `mockVisible`; else `NOT_FOUND`) · `monthRecap({month?})` U → `{month, stamps, places, newPlaces, topCuisine: {category, count} | null, meals}` (`packages/shared/src/me-api.ts`, WP5.5)

**towns**
- `nearest({lat,lng})` P → town + distance · `get({id})` P → zones, spots

**places**
- `nearby({bbox | {lat,lng,radiusM}, chips?, openNow?, priceMax?, late?, walkMaxMin?, cursor})` P → summaries (`PlaceSummary`: id, name, category, lat, lng, open, closesAt, walkMin, price, revisit, rating, ratingCount, top crowd tag, social line)
- `get({id})` P/U → detail (+ favourite, friendsVisited, latestFriendStamp, photos)
- `picks({lat,lng})` P → 4 picks with hints · `dice({lat,lng, chips?, exclude[]})` P → one place
- `search({q, lat?, lng?})` P → `{places, cuisines, locations}` · `recentSearches()` / `addRecentSearch({q})` / `clearRecentSearch({q?})` U
- `favorite({id, on})` U · `report({id, kind, note?})` U
- Contributions (`rules.md` §21):
  - `create({name, category, lat, lng, priceMin?, priceMax?, hours?, note?, force?})` U → `{place} | {duplicates}`
  - `edit({id, changes:{name?, category?, lat?, lng?, priceMin?, priceMax?, hours?, status?}})` U · `confirmHours({id})` U · `history({id})` P · `revertEdit({editId})` place creator/admin · `remove({id})` creator ≤ 24 h/admin
  - `vote({id, tagKey, on})` U · `comments({id, cursor})` P · `photos({id})` P · `removePhoto({photoId})` uploader/admin
- REST: `POST /api/places/:id/photos` U (raw image body `image/jpeg|png|webp`, ≤ 2 MB → 201 `{photo}`; re-encoded to WebP, metadata stripped; errors `{error}` per `PHOTO_ERRORS`) · `GET /media/<id>.webp` (visible photos only, long cache). Shapes: `packages/shared/src/photos-api.ts` (WP5.8). `get` also returns `canAddPhoto`.
- `get` also returns tag counts plus my votes, the latest 3 comments, photos, the creator label, `hours_checked_at` and what I may edit. As built (WP2.2/2.7): `hours`, `why`, `status` (`get` serves active and closed places), `isCreator`, `canEdit`, `canRemove`, `tags[6]{key, votes, mine, shown}`, `comments[≤3]`, `commentCount`. Errors carry a `CONTRIB_ERRORS` message (`packages/shared/src/contrib-api.ts`).

**presence**
- `update({lat, lng, accuracy, heading?, speed?, at})` U → `{townId|null, inTown, visit?: VisitState, navEta?}`. Feeds the presence store and the visit engine (§9). Rate-limited to 1 per 5 s per user.
- `snapshot({bbox})` U → `{nearbyCount, ghosts: Ghost[], friends: FriendPin[], zones?: ZoneCount[]}`, polled every 20 s while the map is visible. It contains only what the privacy engine allows.

**intents**
- `mine()` U · `upsert({foodKey, untilAt, seats, audience})` U (one active row, updated in place) · `end()` U. Valid `untilAt` = `intentUntilOptions(now)` in `packages/shared` (none during 23:00–07:00, lead 2026-12-07)

**people**
- `ghost({ghostId})` U → stranger card (alias, title, creature without acc, tags, reliability, sameSchool, visible intent, state) · `profile({userId})` U → friend profile

**requests** (message requests)
- `send({ghostId, body})` U (ghost only in v1; a shadow-restricted sender gets `{ok:true}` and nothing is delivered) · `inbox()` U → `{id, alias (sender's alias on the send day), species, colour, hat, foodKey, body, createdAt}` (no identity) · `accept({id})` U → `{conversationId}`: creates the friendship (`source = message_request`) and the DM, whose first message is the request body · `remove({id})` U (silent)

**friends**
- `list()` · `search({q})` (exact handle, or exact phone if searchable) · `request({userId})` · `respond({requestId, accept})` · `suggestions()` · `remove({userId})` · `myQr()` → signed token (24 h) · `addByQr({token})` U

**conversations**
- `list({cursor?, limit?, kind?: dm|meal, search?})` U/G → DM and meal chat summaries with unread. Optional kind and title/last message preview search filter visible conversations before slicing the cursor page. · `messages({conversationId, before?, limit})` · `send({conversationId, body, clientId})` · `markRead({conversationId, messageId})` · `mute({conversationId, on})`

**meals**
- `create({meetAt, meet:{spotId}|{lat,lng,label}, mode, placeId?, candidatePlaceIds?, foodKeys[], budgetMax?, inviteUserIds[], openToNearby, approvalRequired, womenOnly, sameSchoolOnly, capacity?})` U → meal. `candidatePlaceIds` is a unique ordered list of active places for shared-choice mode. The first six seed the optional swipe deck; every selected place is an option. Fixed mode requires one `placeId`.
- `get({id})` U/G → full state: members (statuses, vote progress, ETAs, arrivals), my role, filters, deck progress, live tally, decision (+ roulette payload), plan, version
- `listMine({scope: active|history, cursor?, limit?})` U; history includes done, expired and cancelled meals without the active list's 12-hour cutoff · `joinable({lat,lng})` U → open tables + friends' intents · `invitesForMe()` U
- `update({id, title?, foodKeys?, budgetMax?})` host · `redeal({id})` host · `invite({id, userIds})` host/member · `createInviteLink({id})` → URL · `respondInvite({inviteId, action: accept|decline})` U
- `table({id})` U → the stranger view of an open table (host alias unless friends, anonymous seats, rules, `myStatus`, `eligibility`, `ackNeeded`) · `requestJoin({id})` U · `approveJoin({id, ref, approve})` host · `leave({id})` U/G · `cancel({id})` host · `ackTableRules()` U
- `deck({id})` U/G → optional browsing cards · `swipe({id, placeId, liked})` U/G records an explicit swipe and its vote · `addOption({id, placeId})` U/G, joined, choosing shared-choice meal → `{added,version}` · `vote({id, placeId, liked})` U/G → `{liked,version}`. Repeated add/vote is idempotent. `get({id})` includes ordered options with live vote counts, voter refs and `myVote`. The older `addCandidate` procedure remains for existing clients. · `decideNow({id})` host
- As built (WP4.4): `deck` also returns `taught` (the user's `profiles.deck_taught`; always false for guests) · `markTaught()` U/G sets it after the first touch of the teach animation (a no-op for guests, who remember it in `sessionStorage`)
- `setEta({id, minutes|null})` (normally sent automatically from navigation) · `claimArrival({id})` U/G (manual 我到了)

**guest**
- `preview({token})` P → host creature/name, meal summary, members · `join({token, nickname?})` P → `{mealId, as: guest|user}`: anonymous callers get a fresh per-guest `bm_gst` cookie; a signed-in caller joins as a user
- `session()` P → `{mealId, nickname} | null`: the guest cookie's own meal; null when anonymous or signed in (WP4.3 contract). The web's `useViewer()` combines it with `auth.session` (user / guest / anon) and the event stream runs for guests too.
- As built (WP4.2): wire shapes in `packages/shared/src/meals-api.ts`; behaviour, errors and events in `rules.md` §8.9. Members are addressed by an opaque per-meal `ref`, never `u:<id>` (except me and my friends); meal-chat `senderKey` is that ref. `conversations.list/messages/send/markRead` and `events.stream` accept a meal guest (its own meal chat only).

**nav**
- `route({from:{lat,lng}, to:{lat,lng}})` U → `{coords[], distanceM, durationS, steps[{maneuver, modifier, street, distanceM, textZh}]}`

**stamps**
- `current()` U → my active visit (place, arrivedAt, dwellMs, pressed) · `press({visitId})` U · `skip({visitId})` U · `switchPlace({visitId, placeId})` U (≤ 60 m, `rules.md` §9) · `comment({visitId, text})` U · `notifyWhenCounted({visitId})` U
- `passport({townId})` U → `{areaName, stamped, total, recent[], nextCursor, gear[{cuisine, count, need, hatItemId, hatName, unlocked}]}` · `history({townId, cursor?, limit≤50})` U → `{items[], nextCursor}` (keyset on `countedAt desc, placeId desc`; `packages/shared/src/stamps-api.ts`, WP5.5)

**bites**
- `summary()` U → `{balance, today, cap:100, streak, checkedInToday, nextCheckinBites, rules[{key, bites, note}]}` · `checkIn()` U → `{credited, streakIndex, already}` · `ledger({cursor, limit≤50})` U → own `bites` rows, newest first (keyset on created_at, id). Shapes: `packages/shared/src/bites-api.ts` (WP5.4).

**wardrobe**
- `catalog()` U → items with owned, equipped, price, unlock progress · `buy({itemId})` U · `equip({species?, colour?, hat?|null, acc?|null})` U

**rank**
- `places({townId, filter: all|hot|solo|under150|late})` P/U → `{mode: revisit|cold, items[{placeId, rank, name, category, revisitRate|null, visitors, returners, stamps7d, rating|null, ratingCount|null}]}` (limit 20; `revisitRate` null below 10 visitors; 404 on unknown town) · `friends()` U → `{items[{userId, rank, isMe, displayName, species, colour, hat|null, titleKey, places, lastStampAt|null}]}` (me + accepted friends − blocks either way − mock personas when `hidesMock`, Taipei month)

**precise**
- `start({friendIds≤10, duration: 15m|1h|meal|8h, mealId?, consent: true})` U → `{shareId, endsAt}` (one active share per user; a new start replaces it) · `stop()` U · `active()` U → `{mine: {shareId, duration, startedAt, endsAt, targets[{userId, displayName}]} | null, visible: [{sharerId, displayName, creature, endsAt, position: {lat, lng, at} | null, privacyZone}]}` (position rounded to 4 decimals; null with `privacyZone` inside the sharer's home zone; night ignored, D15)

**safety**
- `goInvisible()` U → `{previousMode}` (undo = `me.setVisibility`) · `contacts.list/add/update/remove` U (≤ 3, phone normalised) · `blocks.list/add/remove` U · `reports.list/create` U (`reports.list` carries no target identity)

**notifications**
- `list({cursor})` · `markRead({ids} | {all:true})` · `pushSubscribe({subscription})` · `pushUnsubscribe({endpoint})` U
- As built (WP6.1): items carry `href` (deep link); `markRead` → `{unread}`; `pushSubscribe` upserts by endpoint (reassigns another user's endpoint; ≤ 10 per user, oldest dropped); `pushConfig()` P → `{publicKey | null}`. Shapes: `packages/shared/src/notifications-api.ts`. `conversations.get` is U/G (WP6.4; same membership gate as `messages`).

**demo** (any signed-in user while `MOCK_WORLD=on`; `rules.md` §18)
- `get()` → `{available, on, lat, lng, spotName, clockSpeed, spots[]}` (WP2.8) · `setLocation({on, spotId? | lat,lng})` · `setClockSpeed({x: 1|16})`. The joystick runs client-side: it moves the spoofed position and sends normal `presence.update` fixes flagged `spoofed`.

**admin** (A)
- `reports.queue/resolve` · `users.ban/unban` · `places.update/hide/restore/merge` · `photos.hide/restore` · `comments.hide/restore` · `edits.release` (held edits) · `stats.rebuild` · `mock.status` (mock vs real counts, driver state)
- As built (WP6.7): `reports.queue` (open place and social reports grouped by target, keyset pages) · `reports.resolve({targetKind, targetId, action: dismiss|actioned})` · `users.list({q?, status?})` / `ban({userId, reason?})` / `unban` · `places.hide/restore/merge/duplicates` · `photos.hide/restore` · `comments.hide/restore({visitId})` · `mock.status`. Not built: `places.update`, `edits.release`, `stats.rebuild`. Shapes and `ADMIN_ERRORS`: `packages/shared/src/admin-api.ts`. UI: `/admin` (tabs 檢舉 / 使用者 / 店家 / 示範資料), linked from 設定 for admins only. DEV_AUTH-only helpers: `POST /api/dev/role`, `POST /api/dev/seed-moderation`, `GET/DELETE /api/dev/push-log`.

## 3. Realtime events

One SSE subscription per tab: `events.stream({lastEventId?})` (U or G). Events carry ids and are replayable for 10 minutes (in-memory ring per user); older → the client refetches. Most events are "something changed, refetch X". Payloads carry data only when the UI needs it immediately or for timing.

Ids are `<bootId>.<seq>` (per-process boot id, per-user sequence). A stream opened without `lastEventId` first gets `ready` (its id is the user's current cursor, so a drop before any real event still resumes correctly). A `lastEventId` that can't be resumed (another boot, unparseable, ahead of the ring, or older than what the ring kept) gets `resync` first, then every retained event; the client invalidates all queries on `resync`. An unauthenticated stream request is answered with HTTP 401 before tRPC (WP0.2). Tunables `EVENT_REPLAY_MS`, `EVENT_RING_MAX`, `SSE_PING_MS`, `SSE_RECONNECT_INACTIVE_MS` live in `packages/shared` constants.

| Event | Payload | Client action |
|---|---|---|
| `badge` | `{meals, requests, bell}` | update tab badges |
| `notification` | notification row | prepend to bell list, toast |
| `meal.changed` | `{mealId, version}` | refetch `meals.get` if version is newer |
| `meal.decided` | `{mealId, kind, placeId, roulette?: {placeIds, winnerId, spinStartAt}}` | route members to deck-win / roulette / chat |
| `meal.chengju` | `{mealId, arrivedMemberKeys}` (per-recipient: `u:<id>` for self/friends, opaque `ref` otherwise) | show `chengju` |
| `message` | `{conversationId, message}` | append; bump unread |
| `conversation.read` | `{conversationId, memberKey, messageId}` | read state |
| `request` | `{requestId}` | 陌生訊息 badge |
| `friend` | `{kind: request|accepted, userId}` | refetch friends |
| `invite` | `{inviteId, mealId}` | invites list |
| `visit` | `{visitId, placeId, status, arrivedAt, dwellMs, countedAt?}` | arrival / stamp screens |
| `rewards` | `{bites, xp, items[], levelUp?: {level, rewards}}` (`levelUp.rewards` = newly granted level-unlock item ids) | toasts; queue levelup |
| `precise` | `{sharerId, lat, lng, at} | {sharerId, privacyZone:true, at} | {sharerId, ended:true}` | move the friend's live pin |
| `ready` | `{}` | stream marker: its id is the client's resume cursor |
| `resync` | `{}` | stream marker: invalidate every query, then apply the events that follow |
| `debug` | `{n}` | dev/test only (`/api/dev/emit` with `DEV_AUTH=1`) |
| `place.changed` | `{placeId, what: info|hours|tags|comments|photos|status}` | refetch `places.get` if that card is open; invalidate `nearby`/`search` for info/status. Broadcast to every connected tab, coalesced to ≤ 1 per place per 2 s (fine at v1 scale): the first goes out at once, later ones in the window merge into one trailing event (`what` = `info` when they differ) |

Client dispatch (WP4.3): every handler runs inside a guard (`dispatchStreamEvent` in `apps/web/src/lib/events.ts`); a throw is logged with `console.error` and the stream carries on. Before that, a throwing handler closed the SSE subscription silently and the tab missed every later event.

## 4. Shared types (packages/shared)

Catalog constants (single source for web and server): cuisines (key, zh, icon, tint token, OSM tags it maps from), taste tags (10), budget bands, species (6), colours (6, with gradient stops per species from the SVGs), hats (6), accessories (11), titles (`rules.md` §12.5), item catalog (`rules.md` §12.6), crowd tags (6, `rules.md` §21.3), report kinds, editable place fields, photo limits, towns seed (中原大學), spots, zones, earn rules, limits and timings (every number in `rules.md` lives in one `constants.ts`).
