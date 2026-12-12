/**
 * Every tunable number in `.claude/spec/rules.md`, plus the realtime replay
 * window from `data-and-api.md` §3. Grouped by the rules section that owns it.
 *
 * Units are part of the name: `_MS` milliseconds, `_S` seconds, `_MIN` minutes
 * (of day when the rule is wall-clock), `_M` metres, `_MPS` metres/second,
 * `_PCT` percent, `_BITES`, `_DAYS`, `_CHARS`, `_PX`, `_BYTES`.
 */

// §1 Auth and OTP
/** Digits in an OTP code. */
export const OTP_CODE_DIGITS = 6;
/** How long an OTP code stays valid. */
export const OTP_TTL_MS = 5 * 60_000;
/** Minimum wait before requesting another code. */
export const OTP_RESEND_MS = 60_000;
/** OTP sends allowed per phone per hour. */
export const OTP_SENDS_PER_PHONE_PER_HOUR = 5;
/** OTP sends allowed per phone per day. */
export const OTP_SENDS_PER_PHONE_PER_DAY = 10;
/** OTP sends allowed per IP per hour. */
export const OTP_SENDS_PER_IP_PER_HOUR = 20;
/** Wrong-code attempts before a code is burned. */
export const OTP_MAX_ATTEMPTS = 5;
/** Records the dev SMS adapter keeps in memory (it must not grow forever). */
export const DEV_SMS_MAX_RECORDS = 200;
/** Maximum length of a Firebase ID token accepted on the wire. */
export const FIREBASE_ID_TOKEN_MAX_CHARS = 4_096;
/** How old the Firebase sign-in may be (`auth_time`) when verifying a token. */
export const FIREBASE_MAX_AUTH_AGE_MS = 5 * 60_000;
/** Clock skew tolerated when checking Firebase token `iat`/`exp`. */
export const FIREBASE_CLOCK_TOLERANCE_S = 10;
/** OAuth identity providers supported for sign-in and account linking. */
export const OAUTH_PROVIDERS = ['line', 'google'] as const;
/** How long the signed OAuth state stays valid (also the cookie's Max-Age). */
export const OAUTH_STATE_TTL_MS = 10 * 60_000;
/** The signed OAuth state cookie's name. */
export const OAUTH_STATE_COOKIE = 'bm_oauth';
/** Coarse per-IP backstop for the auth endpoints: requests per window. */
export const AUTH_IP_BURST_MAX = 30;
/** The auth backstop window. */
export const AUTH_IP_BURST_WINDOW_MS = 60_000;
/**
 * Fastify's default URL-parameter cap is 100. A batched tRPC path
 * (`/api/trpc/conversations.badge,friends.list,…`) easily exceeds it, and
 * find-my-way then answers 404 "route not found" for a valid batch.
 */
export const TRPC_MAX_PARAM_LENGTH = 2_048;
/** Random bytes in a session token. */
export const SESSION_TOKEN_BYTES = 32;
/** Session cookie lifetime, rolling. */
export const SESSION_TTL_DAYS = 30;
/** Session cookie lifetime in milliseconds. */
export const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60_000;
/** At most one session-expiry extension per this interval. */
export const SESSION_EXTEND_MIN_INTERVAL_MS = 60 * 60_000;

// §2 Time, opening hours, walking time
/** Milliseconds in a second. */
export const MS_PER_SECOND = 1_000;
/** Milliseconds in a minute. */
export const MINUTE_MS = 60 * MS_PER_SECOND;
/** Milliseconds in an hour. */
export const HOUR_MS = 60 * MINUTE_MS;
/** Milliseconds in a day. */
export const DAY_MS = 24 * HOUR_MS;
/** Taiwan is UTC+8 all year (no DST since 1979). */
export const TAIPEI_UTC_OFFSET_MS = 8 * HOUR_MS;
/** Night starts at 23:00 Taipei, in minutes of day. */
export const NIGHT_START_MIN = 23 * 60;
/** Night ends at 07:00 Taipei (exclusive), in minutes of day. */
export const NIGHT_END_MIN = 7 * 60;
/** Walking speed used when no route is known, metres per minute. */
export const WALK_SPEED_M_PER_MIN = 75;
/** Detour factor applied to straight-line distance for walking estimates. */
export const WALK_DETOUR_FACTOR = 1.25;
/** Shortest walking estimate ever shown. */
export const MIN_WALK_MINUTES = 1;

// §3 Privacy engine (presence)
/** A stranger only sees fixes at least this old. */
export const STRANGER_DELAY_MS = 10 * 60_000;
/** H3 resolution used for presence cells. */
export const PRESENCE_CELL_RES = 9;
/** Maximum deterministic jitter applied to a displayed point, in metres. */
export const PRESENCE_JITTER_MAX_M = 80;
/** Radius of the private home zone, in metres. */
export const HOME_ZONE_RADIUS_M = 300;
/** Radius of the 「附近 N 人」 count, in metres. */
export const NEARBY_RADIUS_M = 1_500;
/** How long 「臨時隱身」 can be undone before the mode sticks (`rules.md` §3.7). */
export const GO_INVISIBLE_UNDO_MS = 5_000;
/** Presence disappears this long after the last fix. */
export const PRESENCE_TTL_MS = 15 * 60_000;
/** Worst fix accuracy still usable as presence evidence, in metres. */
export const MAX_PRESENCE_FIX_ACCURACY_M = 100;
/** At most one accepted `presence.update` per user in this window. */
export const PRESENCE_UPDATE_MIN_INTERVAL_MS = 5_000;
/** A client fix sent after moving more than this many metres since the last one. */
export const PRESENCE_MOVE_THRESHOLD_M = 15;
/** Client presence cadence while moving. */
export const PRESENCE_SEND_MOVING_MS = 10_000;
/** Client presence cadence while dwelling or navigating. */
export const PRESENCE_SEND_DWELL_MS = 15_000;
/** Client presence cadence while still. */
export const PRESENCE_SEND_STILL_MS = 30_000;
/** Minimum subjects per zone before a zone bubble appears. */
export const ZONE_MIN_COUNT = 3;
/** Decimal places for precisely shared coordinates (≈ 11 m). */
export const PRECISE_SHARE_DECIMALS = 4;
/** Minimum interval between precise-share position pushes. */
export const PRECISE_SHARE_PUSH_INTERVAL_MS = 10_000;
/** Minimum friendship age before a precise share can target someone. */
export const PRECISE_SHARE_MIN_FRIENDSHIP_MS = 24 * 60 * 60_000;
/** Maximum targets of one precise share. */
export const PRECISE_SHARE_MAX_TARGETS = 10;
/** Precise-share duration option: 15 minutes. */
export const PRECISE_SHARE_15M_MS = 15 * 60_000;
/** Precise-share duration option: 1 hour. */
export const PRECISE_SHARE_1H_MS = 60 * 60_000;
/** Precise-share duration option: 8 hours. */
export const PRECISE_SHARE_8H_MS = 8 * 60 * 60_000;
/** A meal-length precise share ends at most this long after `meet_at`. */
export const PRECISE_SHARE_MEAL_MAX_AFTER_MEET_MS = 3 * 60 * 60_000;
/** `presence.snapshot` is polled this often while the map is visible (`data-and-api.md` §2). */
export const PRESENCE_SNAPSHOT_POLL_MS = 20_000;
/** A counted visit still counts as "eating now" for this long after `arrived_at`. */
export const PRESENCE_PLACE_WINDOW_MS = 3 * HOUR_MS;

// §4 Daily alias and ghost id
/** Minimum adjectives in the alias word list. */
export const ALIAS_MIN_ADJECTIVES = 40;
/** Minimum food nouns in the alias word list. */
export const ALIAS_MIN_NOUNS = 40;
/** Characters of the base64url ghost id prefix. */
export const GHOST_ID_LENGTH = 16;

// §5 Safety contacts, blocks and reports
/** Maximum safety contacts per user. */
export const SAFETY_CONTACTS_MAX = 3;
/** Maximum length of a safety contact's name. */
export const SAFETY_CONTACT_NAME_MAX_CHARS = 20;
/** Maximum note length on a report. */
export const REPORT_NOTE_MAX_CHARS = 200;
/** Distinct open reports within the window that shadow-restrict a user. */
export const SHADOW_REPORT_THRESHOLD = 3;
/** Window for counting distinct open reports against a user. */
export const SHADOW_REPORT_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** Reports one user may file per rolling 24 h (lead default; the spec sets no number). */
export const REPORTS_DAILY_LIMIT = 20;
/** Rolling window the report cap counts over. */
export const REPORTS_RATE_WINDOW_MS = 24 * 60 * 60_000;

// §6 Message requests and friends
/** Maximum message-request body length. */
export const MESSAGE_REQUEST_MAX_CHARS = 80;
/** Message requests a sender may send per day. */
export const MESSAGE_REQUEST_DAILY_LIMIT = 10;
/** A sender blocked from re-requesting after a recipient deletes, in ms. */
export const MESSAGE_REQUEST_COOLDOWN_MS = 7 * 24 * 60 * 60_000;
/** Lifetime of a signed friend-request QR token. */
export const FRIEND_QR_TTL_MS = 24 * 60 * 60_000;
/** Window for co-arrival friend suggestions. */
export const FRIEND_SUGGESTION_WINDOW_DAYS = 7;
/** A friendship younger than this shows 「剛認識」. */
export const NEW_FRIEND_DAYS = 7;
/** A deck card's friend signal looks back this many days. */
export const FRIEND_SIGNAL_DAYS = 7;
/** Friend searches allowed per rolling window (`rules.md` §6). */
export const FRIEND_SEARCH_WINDOW_MS = 10 * 60_000;
/** Maximum friend searches per window (`rules.md` §6). */
export const FRIEND_SEARCH_MAX_PER_WINDOW = 30;
/** Phone-number friend searches allowed per rolling window (`rules.md` §6). */
export const FRIEND_PHONE_SEARCH_WINDOW_MS = 60 * 60_000;
/** Maximum phone-number friend searches per window (`rules.md` §6). */
export const FRIEND_PHONE_SEARCH_MAX_PER_WINDOW = 10;
/** Per-IP backstop for `friends.search` (`architecture.md` §4). */
export const FRIEND_SEARCH_IP_MAX = 60;
/** Window of the per-IP `friends.search` backstop. */
export const FRIEND_SEARCH_IP_WINDOW_MS = 60_000;
/** Maximum DM body length (`data-and-api.md` §2 conversations). */
export const DM_BODY_MAX_CHARS = 500;
/** A new DM shows the safety tip for this many days (`rules.md` §6). */
export const DM_SAFETY_TIP_DAYS = 3;
/** Conversations and messages per page (`data-and-api.md` §2). */
export const CHAT_PAGE_SIZE = 30;
/** How long after its meet time a decided shared meal stays in a DM header. */
export const CHAT_PLAN_WINDOW_AFTER_MEET_MS = 3 * 60 * 60_000;
/** A chat shows a time separator once messages are this many minutes apart. */
export const CHAT_TIME_GAP_MINUTES = 10;

// §7 Intents
/** Intent end times round to this grid, in minutes. */
export const INTENT_QUARTER_MINUTES = 15;
/** Earliest an intent may end, relative to now. */
export const INTENT_MIN_LEAD_MS = 15 * 60_000;
/** The intent sheet preselects the first quarter at least this far ahead. */
export const INTENT_DEFAULT_LEAD_MS = 45 * 60_000;
/** Last valid intent end time, in minutes of day (22:45). */
export const INTENT_LAST_END_MIN = 22 * 60 + 45;
/** Minimum seats offered by an intent. */
export const INTENT_MIN_SEATS = 1;
/** Maximum seats offered by an intent. */
export const INTENT_MAX_SEATS = 3;

// §8 Meals
/** Earliest a meal may meet, relative to now. */
export const MEAL_MIN_LEAD_MS = 15 * 60_000;
/** Meal start times round to this grid, in ms (five minutes). */
export const MEAL_MEET_STEP_MS = 5 * 60_000;
/** Minimum meal capacity including the host. */
export const MEAL_MIN_CAPACITY = 2;
/** Default meal capacity including the host. */
export const MEAL_DEFAULT_CAPACITY = 5;
/** Maximum meal capacity including the host. */
export const MEAL_MAX_CAPACITY = 10;
/** A decided meal expires this long after `meet_at` without 成局. */
export const MEAL_EXPIRE_AFTER_MEET_MS = 90 * 60_000;
/** Most users one invite call (or a meal creation) may name. */
export const MEAL_INVITE_MAX = 9;
/** Largest ETA a member may announce, in minutes. */
export const MEAL_ETA_MAX_MIN = 180;
/** Finished meals stay in `meals.listMine` this long after `meet_at`. */
export const MEAL_LIST_AFTER_MEET_MS = 12 * 60 * 60_000;
/** Characters in the opaque per-meal member handle (`ref`), base64url. */
export const MEAL_REF_CHARS = 16;
/** A meeting-point tap within this distance of a town spot snaps to the spot. */
export const MEAL_SPOT_SNAP_M = 80;
/** Zoom of the small meeting-point map on 發起約飯. */
export const MEAL_MINI_MAP_ZOOM = 15.2;
/** Cards in a deck round. */
export const DECK_SIZE = 6;
/** Walking-estimate radius of the deck pool, in metres. */
export const DECK_RADIUS_M = 800;
/** Widened deck radius when too few places qualify, in metres. */
export const DECK_WIDEN_RADIUS_M = 1_200;
/** Fewer places than this shows 「附近符合的店不多」. */
export const DECK_MIN_PLACES = 3;
/** Maximum cards per cuisine before the filter names one cuisine. */
export const DECK_MAX_PER_CUISINE = 2;
/** Deck rounds before a no-likes round falls back to the best score. */
export const DECK_MAX_ROUNDS = 3;
/** Rating share used when a place's rating is unknown. */
export const DECK_UNKNOWN_RATING = 0.6;
/** A counted visit this recent makes the place familiar (F). */
export const DECK_VISIT_WINDOW_DAYS = 60;
/** Walk minutes are divided by this in the deck score (W). */
export const DECK_WALK_DIVISOR_MIN = 10;
/** Deck score weight for the Bayesian revisit score. */
export const DECK_WEIGHT_REVISIT = 0.45;
/** Deck score weight for rating. */
export const DECK_WEIGHT_RATING = 0.2;
/** Deck score weight for a member's recent visit. */
export const DECK_WEIGHT_FAMILIAR = 0.15;
/** Deck score weight for taste-tag share. */
export const DECK_WEIGHT_TASTE = 0.1;
/** Deck score penalty weight for walk minutes. */
export const DECK_WEIGHT_WALK = 0.1;
/** Drag distance at which the swipe hint lights up, in px. */
export const DECK_HINT_PX = 45;
/** Drag distance that commits a swipe on release, in px. */
export const DECK_FLY_PX = 90;
/** Horizontal distance a swiped card flies, in px. */
export const DECK_FLY_X_PX = 520;
/** Rotation a swiped card takes at the end of the fly, in degrees. */
export const DECK_FLY_DEG = 22;
/** Duration of the fly-off transition, in ms. */
export const DECK_FLY_MS = 320;
/** Delay before the next card steps forward, in ms. */
export const DECK_NEXT_MS = 280;
/** Duration of the snap-back transition, in ms. */
export const DECK_SNAP_MS = 320;
/** Drag rotation is `dx / this` degrees. */
export const DECK_ROT_DIV = 16;
/** How long the teach animation runs before it gives up, in ms. */
export const DECK_TEACH_MS = 6_600;
/** Interval between retries of a queued swipe, in ms. */
export const SWIPE_RETRY_MS = 5_000;
/** Delay between the decision and the start of the roulette spin. */
export const SPIN_START_DELAY_MS = 3_000;
/** Roulette spin duration. */
export const SPIN_DURATION_MS = 3_600;
/** Pause after the spin before the result appears. */
export const SPIN_RESULT_DELAY_MS = 700;
/** Items in the roulette strip. */
export const ROULETTE_STRIP_ITEMS = 18;
/** Strip index the winner must land on. */
export const ROULETTE_LANDING_INDEX = 15;
/** Roulette item width, matching v5 geometry. */
export const ROULETTE_ITEM_WIDTH_PX = 140;
/** Roulette gap between items, matching v5 geometry. */
export const ROULETTE_GAP_PX = 10;
/** Left padding of the roulette strip, matching v5 geometry. */
export const ROULETTE_STRIP_PAD_PX = 10;
/** Open tables listed only when meeting within this window. */
export const OPEN_TABLE_WINDOW_MS = 24 * 60 * 60_000;
/** Maximum distance to an open table's meet point, in metres. */
export const OPEN_TABLE_RADIUS_M = 1_500;
/** Random bytes in a guest link token (stored hashed). */
export const GUEST_TOKEN_BYTES = 24;
/** Guest links expire this long after `meet_at`. */
export const GUEST_LINK_TTL_AFTER_MEET_MS = 3 * 60 * 60_000;
/** Characters a guest may type as their nickname, after trimming. */
export const GUEST_NICKNAME_MAX = 12;

// §9 Visits and stamps (arrival engine)
/** Distance from a place point that counts as entering, in metres. */
export const ENTER_RADIUS_M = 50;
/** Distance that counts as leaving, in metres. */
export const EXIT_RADIUS_M = 100;
/** Worst position accuracy accepted as evidence, in metres. */
export const MAX_POSITION_ACCURACY_M = 60;
/** Accurate fixes needed to enter. */
export const ENTER_MIN_FIXES = 2;
/** Minimum span between the entering fixes. */
export const ENTER_FIX_SPAN_MS = 30_000;
/** Entering fixes must all sit within this cluster radius, in metres. */
export const ENTER_FIX_CLUSTER_M = 25;
/** Span needed for the 2 fixes when navigating to the destination. */
export const NAV_ENTER_FIX_SPAN_MS = 5_000;
/** Time in the place before a visit is counted. */
export const DWELL_MS = 180_000;
/** Stamps per page on 美食護照 (5 rows of 6 cells, matching v5). */
export const PASSPORT_PAGE_SIZE = 30;
/** Tick interval for dwelling visits. */
export const DWELL_TICK_MS = 5_000;
/** Server ticker interval for dwelling visits (≤ `DWELL_TICK_MS`). */
export const VISIT_TICKER_MS = 1_000;
/** A fix gap this long voids the visit. */
export const GAP_LIMIT_MS = 120_000;
/** Continuous time outside the exit radius that voids the visit. */
export const OUT_LIMIT_MS = 60_000;
/** Counted stamps allowed per (user, place, Taipei day). */
export const COUNTED_STAMPS_PER_PLACE_PER_DAY = 1;
/** Stamps per Taipei day that earn Bites. */
export const BITES_STAMPS_PER_DAY = 4;
/** Radius around recent fixes for 「不是這家？」 place choices, in metres. */
export const SWITCH_PLACE_RADIUS_M = 60;

// §10 Routing and directions
/** Distance from the route that starts the off-route timer, in metres. */
export const OFF_ROUTE_DISTANCE_M = 40;
/** Time off route before a reroute. */
export const OFF_ROUTE_DURATION_MS = 15_000;
/** Minimum time between reroutes. */
export const REROUTE_MIN_INTERVAL_MS = 20_000;
/** Decimal places for rounded route-cache coordinates. */
export const ROUTE_CACHE_DECIMALS = 4;
/** Route cache lifetime. */
export const ROUTE_CACHE_TTL_MS = 10 * 60_000;
/** Maximum `nav.route` calls per user per minute. */
export const NAV_ROUTE_RATE_PER_MIN = 30;

// §11 ETAs, 成局, reliability
/** 成局 window opens this long before `meet_at`. */
export const CHENGJU_WINDOW_BEFORE_MS = 30 * 60_000;
/** 成局 window closes this long after `meet_at`. */
export const CHENGJU_WINDOW_AFTER_MS = 90 * 60_000;
/** Arrivals needed for 成局. */
export const CHENGJU_MIN_ARRIVALS = 2;
/** A manual arrival claim needs a fix this close to the place, in metres. */
export const MANUAL_CLAIM_RADIUS_M = 150;
/** ETA display goes stale after this long. */
export const ETA_STALE_MS = 3 * 60_000;
/** Meals considered for 「赴約 a/b」. */
export const RELIABILITY_WINDOW_MEALS = 20;

// §12 Rewards
/** Bites for a counted stamp (within the daily stamp cap). */
export const STAMP_BITES = 30;
/** XP for a counted stamp. */
export const STAMP_XP = 30;
/** Bites for the first visit to a place ever. */
export const FIRST_VISIT_BITES = 20;
/** XP for the first visit to a place ever. */
export const FIRST_VISIT_XP = 20;
/** Bites for a stamp comment (once per visit). */
export const STAMP_COMMENT_BITES = 5;
/** XP for a stamp comment. */
export const STAMP_COMMENT_XP = 5;
/** Bites per arrived user at 成局. */
export const CHENGJU_BITES = 40;
/** XP per arrived user at 成局. */
export const CHENGJU_XP = 40;
/** Bites for a daily check-in. */
export const CHECKIN_BITES = 10;
/** Bites for the 7th consecutive check-in. */
export const CHECKIN_STREAK7_BITES = 50;
/** XP for a daily check-in. */
export const CHECKIN_XP = 10;
/** Bites for another user's first counted stamp at a place you added. */
export const CONTRIBUTION_BITES = 20;
/** XP for another user's first counted stamp at a place you added. */
export const CONTRIBUTION_XP = 20;
/** Bites awarded on level-up, outside the daily cap. */
export const LEVEL_UP_BITES = 100;
/** Bites in the one-time welcome gift, outside the daily cap. */
export const WELCOME_BITES = 500;
/** Daily Bites cap across capped-eligible rewards. */
export const DAILY_CAP_BITES = 100;
/** Check-in streak length that pays the streak bonus. */
export const CHECKIN_STREAK_MAX = 7;
/** `xpToNext` slope: 50·L + 450. */
export const XP_TO_NEXT_FACTOR = 50;
/** `xpToNext` intercept: 50·L + 450. */
export const XP_TO_NEXT_BASE = 450;
/** Window of counted stamps used for titles. */
export const TITLE_WINDOW_DAYS = 60;
/** 宵夜魂 needs this many late-night stamps. */
export const TITLE_LATE_NIGHT_MIN_STAMPS = 5;
/** Late-night title window starts at 21:00. */
export const TITLE_LATE_NIGHT_START_MIN = 21 * 60;
/** Late-night title window ends at 02:00 (wraps past midnight). */
export const TITLE_LATE_NIGHT_END_MIN = 2 * 60;
/** 夜市常客 needs this many night-market-zone stamps. */
export const TITLE_NIGHT_MARKET_MIN_STAMPS = 5;
/** 早餐控 needs this many breakfast stamps/arrivals. */
export const TITLE_BREAKFAST_MIN_STAMPS = 5;
/** Breakfast title window starts at 05:00. */
export const TITLE_BREAKFAST_START_MIN = 5 * 60;
/** Breakfast title window ends at 10:30. */
export const TITLE_BREAKFAST_END_MIN = 10 * 60 + 30;
/** A cuisine title needs this many stamps in that cuisine. */
export const TITLE_CUISINE_MIN_STAMPS = 5;
/** 巷口常客 needs this many counted stamps in total. */
export const TITLE_REGULAR_MIN_STAMPS = 20;
/** Bites to buy a species other than the onboarding pick. */
export const SPECIES_PRICE_BITES = 600;
/** Bites to buy a colour other than the onboarding pick. */
export const COLOUR_PRICE_BITES = 300;
/** Bites to buy a hat instead of earning it from passport gear. */
export const HAT_PRICE_BITES = 450;
/** Bites for the cheap accessory tier. */
export const ACC_PRICE_LOW_BITES = 250;
/** Bites for the expensive accessory tier. */
export const ACC_PRICE_HIGH_BITES = 400;
/** Counted stamps of a cuisine that grant its hat. */
export const HAT_UNLOCK_STAMPS = 3;
/** 成局 meals that unlock 包子. */
export const BUN_UNLOCK_MEALS = 5;
/** Distinct dessert places that unlock the 豆花 colour. */
export const DOUHUA_UNLOCK_DESSERT_PLACES = 5;
/** Level that grants the 夜市燈籠 accessory. */
export const LANTERN_UNLOCK_LEVEL = 13;
/** Level that unlocks the accessory slot. */
export const ACC_SLOT_UNLOCK_LEVEL = 5;

// §13 Revisit rate and rankings
/** Revisit statistics window. */
export const REVISIT_WINDOW_DAYS = 180;
/** Revisit rate is shown only with at least this many visitors. */
export const REVISIT_MIN_VISITORS = 10;
/** Bayesian prior visitors in the place score. */
export const REVISIT_PRIOR_VISITORS = 10;
/** Town-wide revisit ratio used when there is no data. */
export const REVISIT_DEFAULT_P0 = 0.5;
/** 店家榜 needs this many returners. */
export const RANK_MIN_RETURNERS = 10;
/** 'hot' filter window. */
export const HOT_WINDOW_DAYS = 7;
/** 'hot' filter minimum stamps. */
export const HOT_MIN_STAMPS = 3;
/** 'solo' filter minimum solo share. */
export const SOLO_SHARE_MIN = 0.5;
/** 'under150' filter maximum price, NT$. */
export const UNDER150_PRICE_MAX_NTD = 150;
/** 'late' means open at least this long past 22:00. */
export const LATE_MINUTES_AFTER_2200 = 60;
/** 'late' needs this many weekdays. */
export const LATE_MIN_WEEKDAYS = 3;
/** Below this many eligible places a town uses cold-start ranking. */
export const COLD_START_MIN_PLACES = 5;
/** Hour (Taipei) of the nightly stats job. */
export const STATS_JOB_HOUR = 4;
/** Maximum places returned by `rank.places`. */
export const RANK_PLACES_LIMIT = 20;
/** Minute of day (Taipei) for the nightly stats recompute job (04:00). */
export const STATS_NIGHTLY_MINUTE_OF_DAY = 240;
/** Minute of day (Taipei) for the nightly mock upkeep job (03:50). */
export const MOCK_UPKEEP_MINUTE_OF_DAY = 230;
/** Maximum days backfilled in one mock upkeep run. */
export const MOCK_UPKEEP_MAX_BACKFILL_DAYS = 7;
/** Performance budget for `recomputeTownStats` on the full mock world, in ms. */
export const STATS_RECOMPUTE_MAX_MS = 1_000;

// §14 Search
/** Edit distance allowed for fuzzy search. */
export const FUZZY_MAX_EDIT_DISTANCE = 1;
/** Shortest query that may be matched fuzzily. */
export const FUZZY_MIN_QUERY_CHARS = 3;
/** Maximum 店家 results. */
export const SEARCH_MAX_PLACES = 5;
/** Maximum 料理 groups. */
export const SEARCH_MAX_CUISINES = 3;
/** Maximum 地點 results. */
export const SEARCH_MAX_LOCATIONS = 3;
/** Recent searches kept per user. */
export const RECENT_SEARCHES_LIMIT = 10;
/** Recent searches shown in the empty search state. */
export const RECENT_SEARCHES_SHOWN = 5;
/** Radius around a spot in which places count for 地點 open counts. */
export const SEARCH_SPOT_RADIUS_M = 300;
/** A place without a street in its address borrows the nearest named way within this radius. */
export const SEARCH_STREET_FALLBACK_RADIUS_M = 40;

// §15 Today's picks (今日精選)
/** 早餐 slot starts at 05:00. */
export const SLOT_BREAKFAST_START_MIN = 5 * 60;
/** 午餐 slot starts at 10:30. */
export const SLOT_LUNCH_START_MIN = 10 * 60 + 30;
/** 下午 slot starts at 14:00. */
export const SLOT_AFTERNOON_START_MIN = 14 * 60;
/** 晚餐 slot starts at 17:00. */
export const SLOT_DINNER_START_MIN = 17 * 60;
/** 宵夜 slot starts at 21:00. */
export const SLOT_LATE_NIGHT_START_MIN = 21 * 60;
/** Today's-picks radius, in metres. */
export const TODAY_PICKS_RADIUS_M = 1_200;
/** Today's-picks count. */
export const TODAY_PICKS_LIMIT = 4;
/** Today's-picks weight: revisit score. */
export const TODAY_PICKS_WEIGHT_REVISIT = 0.6;
/** Today's-picks weight: rating. */
export const TODAY_PICKS_WEIGHT_RATING = 0.25;
/** Today's-picks weight: walk minutes (subtracted). */
export const TODAY_PICKS_WEIGHT_WALK = 0.15;
/** Walk minutes that normalise W = walkMin / this (1.2 km on foot). */
export const TODAY_PICKS_WALK_NORM_MIN = 20;

// §15.1 Nearby list and filters
/** Places per nearby page. */
export const NEARBY_PAGE_SIZE = 20;
/** The `$150 內吃飽` quick filter's price cap. */
export const QUICK_PRICE_MAX = 150;
/** The `下雨不想走遠` quick filter's walk-minute cap. */
export const QUICK_NEAR_WALK_MIN = 3;
/** Largest accepted budget cap on the shared place filters. */
export const PLACE_PRICE_FILTER_MAX = 10_000;
/** Largest accepted walk-minutes cap on the shared place filters. */
export const PLACE_WALK_FILTER_MAX_MIN = 60;
/** Advanced-filter budget choices (`null` = no cap), cheapest first. */
export const BUDGET_FILTER_OPTIONS: readonly (number | null)[] = [null, 100, 200, 300];
/** Advanced-filter walk choices in minutes (`null` = no cap). */
export const WALK_FILTER_OPTIONS: readonly (number | null)[] = [null, 5, 10, 15];
/** Radius of the map-night sheet's nearby list, in metres. */
export const NIGHT_LIST_RADIUS_M = 1_500;
/**
 * A moving fix (GPS or the joystick) must settle this long before the map
 * refetches its places: the joystick emits a fix every animation frame, and a
 * request per frame would saturate the server.
 */
export const MAP_PLACES_FIX_DEBOUNCE_MS = 400;

// §16 Map label decluttering
/** Maximum labels on the map at once. */
export const MAP_LABEL_MAX = 40;
/** A label overlapping a placed label by more than this is skipped. */
export const MAP_LABEL_MAX_OVERLAP_PCT = 20;

// §17 Dice
/** Dice pool: maximum walk minutes. */
export const DICE_MAX_WALK_MIN = 10;
/** Dice widen option: maximum walk minutes. */
export const DICE_WIDEN_WALK_MIN = 20;
/** Dice weight base added to the place score. */
export const DICE_WEIGHT_BASE = 0.2;

// §18 Demo location and clock
/** Demo joystick walking speed, metres per second. */
export const DEMO_WALK_SPEED_MPS = 1.4;
/** Demo joystick speed with the knob at the rim, metres per second. */
export const DEMO_JOYSTICK_RIM_SPEED_MPS = 5;
/** Maximum implied speed between spoofed fixes, metres per second. */
export const DEMO_MAX_SPEED_MPS = 6;
/** Demo clock speed multiplier. */
export const DEMO_CLOCK_SPEED_X = 16;
/** Normal clock speed multiplier. */
export const DEMO_CLOCK_NORMAL_X = 1;
/** Dwell time for a user on the ×16 demo clock (180 s / 16). */
export const DEMO_DWELL_MS = DWELL_MS / DEMO_CLOCK_SPEED_X;
/** Automatic dwell time on a `DEMO_SCENARIO=on` staging deployment (no ×16 toggle needed). */
export const STAGE_DEMO_DWELL_MS = 8_000;
/** Knob radius fraction below which the demo joystick is idle. */
export const DEMO_JOYSTICK_DEADZONE = 0.15;
/** Knob radius fraction at or above which the demo joystick is at the rim. */
export const DEMO_JOYSTICK_RIM = 0.9;
/** A spoofed fix without an in-memory baseline is accepted only this close to the stored demo position, in metres. */
export const DEMO_RESUME_RADIUS_M = 50;
/** Reported accuracy of a synthetic demo fix, in metres. */
export const DEMO_FIX_ACCURACY_M = 5;

// §19 Notifications
/** How long before `meet_at` the reminder fires. */
export const MEETING_REMINDER_MS = 30 * 60_000;
/** Characters of a DM included in a push preview. */
export const DM_PREVIEW_CHARS = 30;

// §20 Mock world
/** Fictional places in the seeded town. */
export const MOCK_PLACE_COUNT = 140;
/** Minimum seeded places per cuisine. */
export const MOCK_MIN_PLACES_PER_CUISINE = 8;
/** Seeded places that stay open late. */
export const MOCK_LATE_PLACES = 10;
/** Minimum offset of a seeded shop front from a street centreline, in metres. */
export const MOCK_STREET_OFFSET_MIN_M = 8;
/** Maximum offset of a seeded shop front from a street centreline, in metres. */
export const MOCK_STREET_OFFSET_MAX_M = 15;
/** Days of seeded counted-visit history. */
export const MOCK_HISTORY_DAYS = 180;
/** Seeded friends for every user. */
export const MOCK_FRIEND_COUNT = 4;
/** Seeded map strangers. */
export const MOCK_STRANGER_COUNT = 30;
/** Seeded history personas. */
export const MOCK_HISTORY_PERSONA_COUNT = 300;
/** Seeded places that must reach 10+ returners. */
export const MOCK_MIN_RETURNER_PLACES = 25;
/** Starter meal T must be at least this far away. */
export const STARTER_MEAL_LEAD_MS = 45 * 60_000;
/** Starter meal T rounds to this grid, in minutes. */
export const STARTER_MEAL_ROUND_MIN = 30;
/** Mock driver movement starts at this Taipei hour. */
export const MOCK_MOVE_START_HOUR = 7;
/** Mock driver movement stops at this Taipei hour. */
export const MOCK_MOVE_END_HOUR = 23;
/** Mock stranger walking speed during the day, metres per second. */
export const MOCK_WALK_SPEED_MPS = 1;
/** Shortest pause at a place, in ms. */
export const MOCK_PAUSE_MIN_MS = 5 * 60_000;
/** Longest pause at a place, in ms. */
export const MOCK_PAUSE_MAX_MS = 30 * 60_000;
/** Minimum active stranger intents in the daytime. */
export const MOCK_ACTIVE_INTENTS_MIN = 4;
/** Maximum active stranger intents in the daytime. */
export const MOCK_ACTIVE_INTENTS_MAX = 8;
/** Minimum open tables a stranger hosts per meal slot. */
export const MOCK_OPEN_TABLES_MIN = 1;
/** Maximum open tables a stranger hosts per meal slot. */
export const MOCK_OPEN_TABLES_MAX = 2;
/** Minimum stranger-intent lead time. */
export const MOCK_INTENT_LEAD_MIN_MS = 45 * 60_000;
/** Maximum stranger-intent lead time. */
export const MOCK_INTENT_LEAD_MAX_MS = 120 * 60_000;
/** Mock reaction delay: minimum. */
export const MOCK_REACTION_MIN_MS = 5_000;
/** Mock reaction delay: maximum. */
export const MOCK_REACTION_MAX_MS = 20_000;
/** Mock join-request approval delay: minimum. */
export const MOCK_APPROVAL_MIN_MS = 10_000;
/** Mock join-request approval delay: maximum. */
export const MOCK_APPROVAL_MAX_MS = 30_000;
/** Persona deck finish delay: minimum. */
export const MOCK_DECK_FINISH_MIN_MS = 15_000;
/** Persona deck finish delay: maximum. */
export const MOCK_DECK_FINISH_MAX_MS = 60_000;
/** Mock DM reply delay: minimum. */
export const MOCK_DM_REPLY_MIN_MS = 5_000;
/** Mock DM reply delay: maximum. */
export const MOCK_DM_REPLY_MAX_MS = 20_000;
/** Mock wave acceptance delay: minimum. */
export const MOCK_WAVE_MIN_MS = 30_000;
/** Mock wave acceptance delay: maximum. */
export const MOCK_WAVE_MAX_MS = 90_000;
/** Mock friend-request acceptance delay: minimum. */
export const MOCK_FRIEND_ACCEPT_MIN_MS = 10_000;
/** Mock friend-request acceptance delay: maximum. */
export const MOCK_FRIEND_ACCEPT_MAX_MS = 30_000;
/** Persona arrival window around `meet_at`, in ms. */
export const MOCK_ARRIVE_WINDOW_MS = 10 * 60_000;
/** Period of one in-process mock driver step. */
export const MOCK_TICK_MS = 1_000;
/** Minimum gap between two presence fixes per map stranger. */
export const MOCK_FIX_INTERVAL_MS = 5_000;
/** RNG seed for the deterministic mock driver ("driv"). */
export const MOCK_DRIVER_SEED = 0x64726976;
/** Extra lines a stranger sends in a DM after the wave reply (B6). */
export const MOCK_STRANGER_EXTRA_LINES = 1;
/**
 * Foods a stranger may pick for an intent, by the §15 slot at creation time:
 * breakfast, lunch, afternoon, dinner and 宵夜 (`late`).
 */
export const MOCK_INTENT_FOODS_BY_SLOT = {
  breakfast: ['breakfast', 'coffee', 'drink'],
  lunch: ['bento', 'noodles', 'ramen', 'curry', 'snack'],
  afternoon: ['dessert', 'drink', 'coffee', 'snack'],
  dinner: ['bento', 'noodles', 'ramen', 'curry', 'snack'],
  late: ['snack', 'noodles', 'dessert'],
} as const;

/** The §15 slot keys {@link MOCK_INTENT_FOODS_BY_SLOT} is keyed by. */
export type MockIntentSlot = keyof typeof MOCK_INTENT_FOODS_BY_SLOT;

// §21 User contributions
/** Maximum place name length. */
export const PLACE_NAME_MAX_CHARS = 30;
/** A new place must be inside the town radius × this. */
export const PLACE_TOWN_RADIUS_FACTOR = 1.5;
/** Maximum place note length. */
export const PLACE_NOTE_MAX_CHARS = 30;
/** Duplicate-check radius, in metres. */
export const DUPLICATE_RADIUS_M = 80;
/** Duplicate-check maximum name edit distance. */
export const DUPLICATE_MAX_EDIT_DISTANCE = 2;
/** New places a user may add per day. */
export const PLACES_PER_DAY = 10;
/** New places an account younger than 24 h may add per day. */
export const PLACES_PER_DAY_NEW_ACCOUNT = 3;
/** An account younger than this counts as new. */
export const NEW_ACCOUNT_MS = 24 * 60 * 60_000;
/** Maximum distance of one position edit, in metres. */
export const EDIT_POSITION_MAX_M = 50;
/** Distinct users needed to mark a place closed. */
export const CLOSE_PLACE_MIN_USERS = 2;
/** Place-edit history entries shown. */
export const EDIT_HISTORY_LIMIT = 20;
/** Edits a user may make per day. */
export const EDITS_PER_DAY = 30;
/** Hours confirmations a user may make per day. */
export const HOURS_CONFIRMATIONS_PER_DAY = 30;
/** Votes a crowd tag needs to show. */
export const CROWD_TAG_MIN_VOTES = 3;
/** Maximum comment length. */
export const COMMENT_MAX_CHARS = 30;
/** Comments shown on a place card. */
export const COMMENT_CARD_COUNT = 3;
/** Distinct reports that hide a comment, photo or place. */
export const CONTENT_HIDE_REPORTS = 3;
/** Photos a user may upload per day. */
export const PHOTOS_PER_DAY = 10;
/** Photos a user may own in total. */
export const PHOTOS_TOTAL = 100;
/** Total photo storage limit (the spec's 1 GB, treated as 1 GiB). */
export const PHOTO_STORAGE_LIMIT_BYTES = 1_073_741_824;
/** Client-side maximum photo dimension, in pixels. */
export const PHOTO_CLIENT_MAX_DIMENSION_PX = 1_600;
/** Maximum accepted upload size (the spec's 2 MB, treated as 2 MiB). */
export const PHOTO_MAX_BYTES = 2_097_152;
/** Newest photos shown on a place card. */
export const PHOTO_CARD_COUNT = 3;
/** Distinct reports that hide a place photo. */
export const PHOTO_REPORT_HIDE_COUNT = 3;
/** Distinct not_exist/inappropriate reports that auto-hide a place. */
export const PLACE_REPORT_HIDE_COUNT = 3;
/** Distinct reports that auto-hide a visit comment. */
export const COMMENT_REPORT_HIDE_COUNT = 3;
/** WebP encoding quality for uploaded photos. */
export const PHOTO_WEBP_QUALITY = 80;
/** Maximum input pixel count accepted for photo uploads. */
export const PHOTO_MAX_INPUT_PIXELS = 40_000_000;
/** Cache-Control max-age for immutable served media, in seconds. */
export const MEDIA_CACHE_MAX_AGE_S = 31_536_000;
/** A place's creator may remove it this long after creating it. */
export const PLACE_REMOVE_WINDOW_MS = DAY_MS;
/** Comments per `places.comments` page. */
export const COMMENTS_PAGE_SIZE = 20;
/** Map long-press that opens `place-new`, in ms. */
export const LONG_PRESS_MS = 500;
/** Finger movement that turns a long-press into a drag, in px. */
export const LONG_PRESS_MOVE_PX = 8;
/** The name a contributor appears under to non-friends (`rules.md` §21). */
export const ANON_CONTRIBUTOR_NAME = 'BiteMap 使用者';

// §3 (data-and-api) Realtime events
/** Realtime events are replayable from the in-memory ring for this long. */
export const EVENT_REPLAY_MS = 10 * 60_000;
/** Maximum number of events retained per user in the replay ring. */
export const EVENT_RING_MAX = 500;
/** Server keep-alive ping interval on SSE connections. */
export const SSE_PING_MS = 15_000;
/** Client reconnects after this long without data on an SSE connection. */
export const SSE_RECONNECT_INACTIVE_MS = 25_000;
/** `place.changed` is coalesced to at most one event per place per this window. */
export const PLACE_CHANGED_COALESCE_MS = 2_000;

// System jobs
/** How often the in-process job runner polls for due jobs, in ms. */
export const JOB_POLL_MS = 5_000;
/** Attempts a job gets before it is marked failed. */
export const JOB_MAX_ATTEMPTS = 3;
/** Delay before a failed job is retried, in ms. */
export const JOB_RETRY_DELAY_MS = 30_000;

// §22 Account
/** The display name a deleted profile's tombstone carries. */
export const DELETED_DISPLAY_NAME = '已刪除的使用者';
/** Prefix of every tombstone handle; `isReservedHandle` refuses it to new users. */
export const DELETED_HANDLE_PREFIX = 'deleted';
/** Random base32 characters appended to the tombstone handle. */
export const DELETED_HANDLE_RANDOM_CHARS = 12;
/** A demo position snaps to the nearest town spot within this distance, in metres. */
export const DEMO_SPOT_NEAR_RADIUS_M = 50;

// Map / CSP
/** Default vector-tile origins allowed by the map style and Content-Security-Policy. */
export const MAP_TILE_ORIGINS = ['https://tiles.openfreemap.org'] as const;
