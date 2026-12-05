# BiteMap: real-app build spec

Start here. This folder is the hand-off for building BiteMap as a real, working app from the approved v5 prototype. Written 2026-12-05 by Claude (Opus) for Gemini Neon, who orchestrates the build.

## The ask

The user (product owner) wants the BiteMap v5 prototype turned into a real working app. v5 is a front end only: 45 phone screens running on mock data, with a painted toy-town map, invented people and many buttons that do nothing. The real app needs accounts, a real map with GPS, live presence, meals decided together in real time, chat, walking directions, check-in stamps and rewards.

**Mock data on a real map, and users add to it** (user, 2026-12-05). Places and people stay fictional for now but sit at real coordinates around 中原大學, on a real map with real GPS and walking routes. A shared mock world (personas, history, a starter pack, a driver that makes personas react) keeps the app alive for one person. Real users can add places, fix details and hours, vote on tags, and comment and add photos after a visit (`rules.md` §20–21).

**Build it from scratch** (user, 2026-12-05). Don't reuse code from `~/BiteMap`, `~/BiteMap-src` or GitHub `yeowy/BiteMap`. Those hold an older full-stack BiteMap and an earlier front-end-only port of v5. The v5 prototype is the only design source: layout, copy, colours, motion and flows. Its assets (creature SVGs, food icons, scene art) are the art the app ships with.

## Roles

| Who | Does |
|---|---|
| **User** | Product owner. Made the product decisions (`decisions.md`). Approves the plan, commits/pushes, deploys and anything that costs money (SMS, API keys). |
| **Gemini Neon** (Antigravity CLI) | Orchestrator. Sequences the work packages in `plan.md`, sends them to Claude one at a time (or in the parallel groups the plan allows), checks each report against the package's acceptance criteria, brings decisions to the user. |
| **Claude Code** (Opus, on this VM) | Tech lead. Turns each work package into worker briefs (contract → tests → implementation), runs and supervises the deepseek-flash workers, reviews diffs, runs the full suite and reports back. Claude never writes app code itself. That is a standing rule. |
| **ds workers** (deepseek-flash via `~/.claude/bin/ds`, OpenCode Go) | Write all code, tests, config and repo docs, each in its own git worktree. |

## Working protocol (Neon ⇄ Claude)

1. **One message = one work package** (`WP2.3` etc. from `plan.md`), or one parallel group the plan marks as such. Include any user decision that affects it. Don't send a package whose dependencies aren't done.
2. Claude replies with a short report: what changed (areas, not diffs), the verify commands and their results, any deviation from the spec and why, and open questions. A package is done only when every acceptance line in `plan.md` is met.
3. Risky logic (marked **test-first** in the plan) goes in a fixed order. A test worker writes the acceptance tests from the spec without seeing the implementation. Those tests are committed. Then the implementing worker makes them pass without editing them. Don't ask Claude to skip this.
4. If the spec is wrong or silent, Claude asks rather than guessing. Neon decides small things inside the spec's intent and brings product calls to the user.
5. When a package changes behaviour the spec describes, update the spec in the same package (Claude edits files under `.claude/`).
6. Commits, pushes and deploys happen only after the user OKs them. The user allowed local checkpoint commits on `dev` (2026-12-05): the tests of test-first WPs, and a checkpoint after each verified WP.

## Files

| File | What's in it |
|---|---|
| `README.md` | This page: the ask, roles, protocol, sources, glossary |
| `product.md` | What BiteMap is, the user's decisions so far, principles, scope, quality bar |
| `screens.md` | All 45 v5 screens with the real data each shows and what every control does for real, plus the screens v5 lacks |
| `architecture.md` | Stack, repo layout, runtime, realtime, auth, map, external services, hosting, testing |
| `data-and-api.md` | Database tables, API procedures, realtime events |
| `rules.md` | Domain rules and algorithms (privacy, stamps, meal decisions, Bites, rankings …) with the acceptance tests for each |
| `design.md` | Design system from v5: tokens, components, motion numbers, creatures, map look |
| `plan.md` | Phases and work packages with dependencies, parallel groups and acceptance criteria |
| `progress.md` | What's done: one line per WP, written by Claude after each one |
| `decisions.md` | The user's decisions (D1–D16, answered 2026-12-05), Claude's defaults inside them (N1–N5), and what's still needed |
| `../ds-worker.md` | House rules appended to every worker prompt (VM safety, conventions, pitfalls) |

## Status (2026-12-05)

- Nothing is built yet. The project folder is `~/claude/bitemap` (not a git repo yet; WP0.1 creates it).
- **Decisions answered** (2026-12-05): the user accepted every default, chose mock data on the real map, and asked for user contributions. `decisions.md` records them, plus Claude's defaults N1–N5 inside that direction (the user can still change those).
- **Plan approved, local commits allowed** (user, 2026-12-05): checkpoint commits on the working branch `dev`, never pushed. What's done is logged in `progress.md`.
- Later, not blocking: an SMS provider before outside testers; the tunnel hostname and LINE/Google OAuth credentials in Phase 6.

## Sources

- `design/v5-prototype/`: a complete copy of the artifact **BiteMap v5** (https://claude.ai/artifact/J7DAXFCTFRA6XgTDN69orn, version 1795442681-4710, 174 files). Run it with
  `python3 -m http.server 8790 --bind 127.0.0.1 -d ~/claude/bitemap/design/v5-prototype` and open http://127.0.0.1:8790. That opens the review bench with every screen in a phone frame. Leave the click mode on "Use" to tap through the flows.
  - `js/kit.js`: mock data, icons, creature/food helpers and shared components (`V5.page`, `V5.wheel`, `V5.bang` …).
  - `js/s-system.js`, `s-map.js`, `s-meals.js`, `s-people.js`, `s-me.js`: one `V5.screen(id, …)` per screen. Its `body()` is the exact markup and copy; `mount()` is the behaviour; `changes[]` explains the design reasoning.
  - `css/phone.css`: every colour token (light and `.phone.dark` night) and every component style.
  - `assets/`: 82 creature SVGs, 13 food icons, scene backgrounds and `manifest.json` (species, colours, hats, accessories).
  - `data/old.json`: the user's review of v4, already applied in v5. Keep those rules (see `design.md` §9).
  - `shots/`: screenshots of v2–v4 used for comparison in the bench. **They are not v5.**
  - `js/shell.js` and the inline styles in `index.html` are the review bench, not the app.
- `design/references/direction-book-2026-11-20.html`: the user's product direction answers from 20 Nov, summarised in `product.md` §3. It predates v5; where they differ, v5 wins.
- Not sources: `~/BiteMap`, `~/BiteMap-src`, `yeowy/BiteMap` (see "The ask").

## Glossary

| Term | Meaning |
|---|---|
| 食靈 | The soft food-spirit creature that represents a person on the map (species × colour, plus hat and accessory) |
| 小鎮 / town | A curated area around a campus (v1: 中原大學, 中壢). Passport, rankings and the away view are per town |
| 想約飯 / intent | "I want to eat X until HH:MM and need N more people." Shows as a bubble over your 食靈 |
| 約飯 / meal | A planned meal with a time, a meeting point and members |
| 一起滑 / deck | Every member swipes the same 6 candidate places; results stay hidden until you finish |
| 平手轉盤 / roulette | Tie-break between equally liked places. Every phone shows the same spin and winner |
| 開放飯局 / open table | A meal open to nearby strangers (optionally with host approval, women-only, same school) |
| 抵達 / 蓋章 / 印章乾了 | Arrive at a place, stamp it, then the stamp counts once you've stayed 3 minutes |
| 成局 | At least two members of a meal actually turned up. Everyone who arrived gets +40 Bites |
| 美食護照 / passport | Your stamps per town, plus cuisine "gear" progress that unlocks hats |
| Bites | Reward points for showing up; spent only on 食靈 cosmetics. No cash value, no effect on rankings |
| 再訪率 | Revisit rate: of the people who stamped a place, the share who came back on another day |
| 匿名食靈 / 只算人數 / 隱身 | Visibility modes: anonymous creature at a ~400 m area, 10 min late / counted but not drawn / invisible |
| 精確位置 | Live precise location shared with chosen friends, time-boxed, with explicit consent |
| ghost | A stranger's anonymous 食靈 on the map (daily alias such as 害羞的蛋餅) |
| mock world / 示範資料 | The fictional places, personas and history the app ships with (`is_mock` rows). Each user can hide the personas in settings; places always stay |
| persona | A mock user (no phone, can't sign in) driven by the server: everyone's 4 starter friends, 30 map strangers, 300 history-only personas |
| 示範位置 | Demo location: a spoofed position plus joystick, for trying the mock world away from 中原 |
| contribution | A user-added place, edit, hours confirmation, crowd-tag vote, comment or photo (`rules.md` §21) |
