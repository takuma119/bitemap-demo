# Decisions

## Resolved (user, 2026-12-05)

The user said: **"go with the defaults, use mock data but real map, and also allow users to interact and add data to it."**

| # | Question | Decision |
|---|---|---|
| D1 | How the map works | **Real map** (MapLibre + free OSM tiles), styled like the v5 toy town, with v5's labels, bubbles and creatures on top. Optional 3D toy stalls later (WP6.8). |
| D2 | Where it runs | **This VM**, behind a new hostname on the existing Cloudflare Tunnel (the user adds the hostname when we deploy, WP6.3). |
| D3 | Repository | **New local repo `~/claude/bitemap`**; push to a new private GitHub repo only when the user says. |
| D4 | SMS for login codes | **Dev mode** (codes in the server log; a fixed code in demo builds) until outside testers; then a real provider. |
| D5 | Google ratings/hours/photos | **Not used.** Data is mock (§ below); mock places carry mock ratings shown without the word "Google". |
| D6 | Demo mode | **Replaced by the shared mock world** (`rules.md` §20), on by default; each user can hide mock people and meals in settings. |
| D7 | Launch area | **中原大學 only.** |
| D8 | 限女生 tables | **Optional, private, self-declared gender** in profile edit. |
| D9 | Who can 現在決定 | **Host only**; otherwise everyone finishing, or the meeting time, decides. |
| D10 | When a meal is 成局 | **≥ 2 members arrived** at the place (meet −30 min to +90 min). |
| D11 | 18+ check | **Consent line on the phone screen** (no birth year). |
| D12 | Safety-contact SMS after meals | **Later.** The contact list ships now without the alert. |
| D13 | LINE/Google login linking | **Phase 6**, once the user creates the LINE channel and Google OAuth client. |
| D14 | Push notifications | **Yes, web push.** |
| D15 | Night rule vs precise sharing | Ghosts, friends and counts hide at night; **a precise share you started keeps running** until its timer ends. |
| D16 | Bites economy | As in `rules.md` §12. |

## The user's new direction, and how the spec applies it

**"Use mock data but real map"** (`rules.md` §20):
- 140 fictional places sit on real streets around 中原大學, including the 7 v5 places with v5's numbers.
- Shared personas everyone sees: 4 friends added to every account, 30 strangers wandering the map in the daytime, and 300 history personas who generate the stats.
- 180 days of mock history drives 再訪率 and the rankings.
- A starter pack gives every new user v5's content: friends, an invite, a message request, an open table, a DM and a meal waiting for their swipes.
- A server-side driver makes the personas move, post intents, and react to invites, swipes, chats, waves and arrivals.
- The map, GPS, walking routes and real users are real.
- 示範位置 and the joystick let anyone far from 中原 walk around the mock world (`rules.md` §18).

**"Allow users to interact and add data to it"** (`rules.md` §21):
- Anyone signed in can add a place (with a duplicate check), edit a place's info (logged, revertible), confirm opening hours, vote on six crowd tags, comment after stamping, and add photos (metadata stripped).
- Contributions go live immediately. Quality comes from limits, reports with auto-hide, and admin tools.
- Creators earn +20 Bites when someone else first visits a place they added.

Claude chose these defaults inside the user's direction; the user can change any of them:

| # | Default | Alternative |
|---|---|---|
| N1 | User-added places go live immediately | Hold for admin approval |
| N2 | Edits apply immediately, with history and revert | Suggestions that others confirm |
| N3 | Photos allowed (creator or stampers), 1 GB cap | No photos in v1 |
| N4 | New users start at Lv.1 with a 500 Bites welcome gift | Start at 0, or start with v5's demo profile (Lv.12, 1,250 Bites) |
| N5 | Mock data stays visible to everyone; real data can replace it later (`MOCK_WORLD=off`, `mock:wipe`) | Mock data only for new users' first week |

## Still needed from the user (not blocking Phase 0)

- ~~Local git commits~~: allowed (user, 2026-12-05). Working branch `dev`; nothing pushed.
- ~~Before outside testers: an SMS provider account (D4)~~: Firebase Phone Auth (user, 2026-12-09); the user creates the Firebase project and sets its server env vars (WP6.3).
- Phase 6: the tunnel hostname (D2), and LINE/Google OAuth credentials (D13).

## Resolved (user, 2026-12-09 — Phase 6 launch)

| # | Question | Decision |
|---|---|---|
| D4 | Production phone sign-in | **Firebase Phone Auth** (client authenticates via Firebase Phone Auth and sends the Firebase ID token to BiteMap's server for verification; dev/test OTP mode remains for local tests). |
| D2 | Public URL & VM service | Hosted at **`https://bitemap.balford.app`** (user configures Cloudflare Tunnel Public Hostname themselves). Runs as a **`systemd --user`** service on this VM with **5-day compressed nightly SQLite backup retention** (sized to stay safe on ~3.4 GiB free disk). |
| WP6.8 | Optional 3D toy stalls & trees | **Skipped / deferred for now** — revisit post-launch if wanted. |
