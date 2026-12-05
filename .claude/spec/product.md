# Product

## 1. What BiteMap is

**今天吃什麼？跟誰吃？** BiteMap is a map-first food companion for students and young adults in Taiwan. It helps you decide what to eat in under a minute, alone or with friends, and makes it easy to eat with new people safely. A light game layer rewards actually showing up: your 食靈 creature, stamps, a passport, Bites and cosmetics.

The home screen is a living map of the neighbourhood. You see open places, friends, anonymous nearby eaters (食靈) and who wants to eat what right now. From there you can:

- **Pick alone:** browse the nearby list, roll the dice or search (including 注音 input such as ㄋㄖㄇ → 牛肉麵).
- **Decide together:** start a meal, invite friends (or anyone through a LINE link, no account needed). Everyone swipes the same 6 places, and BiteMap picks the place everyone wants, otherwise the most wanted, with a fair shared roulette for ties.
- **Meet people:** post 想約飯 ("ramen until 13:00, need 2 more"), message an anonymous 食靈, join an open table. Names are revealed only when both sides agree.
- **Go:** walk there with turn-by-turn directions and see friends' ETAs.
- **Show up:** arrive, stay 3 minutes, and the stamp counts. Meals where people actually turn up become 成局. Both earn Bites, XP and passport progress, and feed the 再訪率 that ranks places honestly.
- **Add to the map:** add a missing place, fix its details or hours, vote on tags like 一個人吃 OK, and leave a comment or photo after a visit.

**Core loop:** open map → see what's open and who's eating → pick or decide together → walk → arrive → stamp → passport, Bites and 再訪率 improve → better picks next time.

**Social loop:** 想約飯 → a stranger waves (message request) → accept → DM → meal → 成局 → "你和 Mia 一起吃了 巷口咖哩，加好友？"

## 2. Who it's for

- Students and young adults (**18+ only**) in Taiwan. v1 launches around **中原大學, 中壢**, where all v5 content is set; 實踐路, 中北路 and 中原夜市 are real places there.
- The three modes people arrive in (from the earlier product notes):
  - **Anonymous explorer:** appears as a 食靈 under a daily alias; strangers see only a rough area.
  - **Social eater:** waves at strangers, joins open tables, starts meals with friends.
  - **Private user:** shares nothing, or shares precise location with chosen friends for a limited time.

## 3. The user's decisions so far

From the Direction Book (20 Nov 2026), the v4 → v5 reviews and the user's answers on 5 Dec 2026 (`decisions.md`). Treat these as requirements.

| Topic | Decision | User's own note |
|---|---|---|
| Core promise | 今天吃什麼，一起決定: decide fast, alone or with friends | "also discovery of food, it also aims to be a social media app where you can make friends and message each other inside the app" |
| Navigation | 4 tabs: 地圖 · 約飯 · 排行榜 · 我的 | |
| Category filters | In the bottom sheet | "as long as it serves great UIUX" |
| Map camera | Diorama by default (≈ zoom 18.2, ~50° tilt, toy look) | "street level 3d immersive when using navigation or users can switch willingly by zooming in" |
| UI style | Soft toy: rounded, calm, Huninn headings, clay icons | |
| Colour | Coral = act together now; leaf = open, success, "it's on"; butter = rewards (refined in v5: one job per colour) | |
| Bites | Left to us | "I'll let you decide everything here, you can make up new concepts" (v5 defines Bites; see `rules.md` §12) |
| Other people on the map | Counts, plus opt-in friend location | "users can see 'ghosts' of other people on the map that shows a rough location and people can link up by messaging them or tapping on their ghosts/profile. Users can also use a more precise location with a disclaimer for safety" |
| Place data | **Mock data on the real map; users add to it** (5 Dec): fictional places and people at real coordinates around 中原大學 | "use mock data but real map, and also allow users to interact and add data to it" (earlier: "Find a way to get data … without thinking of copyright/trademark since it's only a proof of concept for now") |
| Open questions D1–D16 | Defaults accepted (5 Dec) | "go with the defaults" |
| Sign-in | Phone number first; LINE/Google as linked logins | "phone number as main login, users can use 3rd party to login when they have linked said third party to their phone number/accounts" |
| AI travel planner | **Removed** | "Remove it" |
| BiteCard money / payments | Out | Stored value would need a licence in Taiwan |
| Build order | "Alive map" first | |

v5 review rules that still hold: swiping is the only deck control; navigation follows v2; arrival follows v3 with the 3-minute auto stamp; no Chinese "！" that pushes a centred title off-centre; the 想約飯 preview sits at the top of its sheet; settings has a logout button; picked chips are ink, never green. The full list is in `design.md` §9.

## 4. Principles

1. **One job per colour, one main action per screen.** Coral is scarce. The screen's single primary action is coral; picked options are ink.
2. **Privacy by default.** Strangers see a ~400 m area, 10 minutes late, under a daily alias. Friends see which shop you're at. Precise location is always explicit, time-boxed and revocable. Nobody is shown 23:00–07:00. A home zone hides you nearby. **No location history is stored.**
3. **Safety always offers a next step:** 立刻隱身 (go invisible) in one tap, emergency numbers 110 / 113 / 165, block, report, meeting rules. The copy is plain and never blames.
4. **Names come after consent.** Strangers stay anonymous until both sides agree (an accepted message request or joining a meal).
5. **Show up, don't just click.** Rewards come from real visits (3-minute stay) and real meetups (成局). Bites never buy ranking and have no cash value.
6. **The map is the product.** Lists, search and rankings serve the map; this is not a restaurant directory.
7. **Traditional Chinese UI** (zh-TW). Code and comments in English.
8. **The v5 look is the bar.** New screens are composed only from v5 components and tokens.
9. **Mock world, real map.** Places and people are fictional for now, but the map, GPS, routes and real users are real. Every mock row is flagged `is_mock`, so it can be hidden per user or wiped in one step when real data arrives.
10. **Users improve the map.** Every place card invites a fix. Contributions go live at once, stay reversible, and are kept honest by limits, history and reports.

## 5. Scope

### In v1

Everything on the 45 v5 screens, made real; the screens v5 lacks but a real app needs (`screens.md` §7); a PWA (installable, web push); one town (中原大學); the mock world (fictional places and personas on the real map, a starter pack and a mock driver) so one person can try every flow alone (`rules.md` §20); 示範位置 and ×16 for trying it away from 中原 (`rules.md` §18); user contributions: add places, edit details, confirm hours, crowd tags, comments and photos (`rules.md` §21).

### Out (not now)

- Payments, BiteCard as stored value, split bills, coupons.
- The AI travel planner and itineraries (removed by the user).
- Merchant accounts and a merchant portal.
- Native iOS/Android apps and background location. The PWA updates location only while open; v5's copy already says so.
- Many towns at once. The data model supports more; v1 seeds one.
- Public profiles, follower counts, a feed.
- Real place data (OSM or Google import). The schema is ready; mock places stay until the user decides otherwise.
- User star ratings and long reviews. Ratings stay mock and display-only; comments are ≤ 30-character stamp notes.

## 6. What changes from the prototype

| Prototype | Real app |
|---|---|
| Fixed mock people (小晴, 阿哲, 小美, Mia …) | Real accounts alongside shared personas: 阿哲, 小美, Mia and 凱文 as everyone's starter friends, 30 strangers on the map, 300 more behind the stats. Each user can hide them (示範資料). 小晴 is you |
| 7 invented places | 140 fictional places on real streets (the 7 v5 places among them, with v5's numbers), plus places users add |
| Scenes where you're always at 校門口 | Real GPS; 示範位置 plus a joystick for people away from 中原 |
| Read-only place cards | Users add places, fix details and hours, vote on tags, comment and add photos |
| Painted toy-town scenes with fixed anchor points | A real map styled like the toy town, with real coordinates and GPS (decision D1) |
| Demo clock ×16 | Real time. ×16 survives as a per-user setting for the dwell timer and mock reactions (`rules.md` §18) |
| 「展示用，無動作」 controls | Every one gets real behaviour or is removed (listed per screen in `screens.md`) |
| One-shot animations (deck, roulette, dice) | Driven by real data and kept in sync across members' phones |
| No persistence except the theme | Server-side persistence for everything; theme and small UI preferences stay local |

## 7. Quality bar

- Mobile web PWA: iOS Safari 16.4+ (web push needs a home-screen install), Android Chrome current, desktop Chrome/Safari/Firefox current.
- Designed at **394×853**, works from 360 to 430 px wide; ≥ 600 px shows a centred phone-width column.
- Interactive map in < 3 s on a mid-range phone over 4G (p75). API p95 < 200 ms for list/detail calls. Realtime events reach other members in < 1 s.
- Visual fidelity: non-map screens match the v5 prototype when fed the same data (parity tests in `plan.md`, WP0.4).
- Light and dark (v5 night palette), `prefers-reduced-motion` honoured, tap targets ≥ 44 px, readable contrast.
- No console errors. No user coordinates in logs. Graceful offline and permission-denied states.

## 8. Legal and privacy baseline

The user said legal details can wait for the proof of concept. These cheap basics still ship in v1 because of Taiwan's PDPA (個資法):

- An 18+ confirmation at sign-up (the user removed the birth-year field, so it's a consent line, not a date).
- Privacy policy and terms pages (worker-drafted templates the user reviews), linked at sign-up and in settings.
- Data export (JSON download) and account deletion in settings.
- Location is held in memory only (≤ 15 min, for the 10-minute stranger delay) and never written to disk or logs.
- SMS is used only for login codes (and later for safety contacts, if the user enables that).
- User photos are re-encoded with all metadata, including GPS, stripped.
