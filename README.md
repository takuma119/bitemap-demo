# BiteMap

BiteMap is a real app built from the v5 prototype: fictional places and people on a real map,
with meals, intents and creatures. The full spec lives in `.claude/spec/`.

## Prerequisites

- Node.js 22 or newer
- pnpm 12 — the easiest way to get it is `corepack enable` (it uses the version pinned in
  `package.json`)

No external database or API keys are required for local UI development. The server uses a
local SQLite file, and local sign-in uses a development OTP (see below).

## Quick start

```bash
git clone https://github.com/yeowy/BiteMap.git
cd BiteMap
pnpm install
pnpm dev
```

Then open `http://127.0.0.1:5180` in your browser. The API runs on
`http://127.0.0.1:5181` (health check: `curl -s http://127.0.0.1:5181/healthz`).

`pnpm dev` is one command: on first run it creates and seeds the local SQLite database
automatically (it runs `pnpm setup` when the database file is missing), and it defaults
`OTP_FIXED_CODE=123456` unless you set your own. At `http://127.0.0.1:5180` you get a live
**iPhone 17 Pro** preview (402 × 874) with instant HMR (Vite edits reload without touching
the frame), a 1-click **Dev Sign-In** button, and a light/dark toggle. Add `?raw=1` to the
URL (`http://127.0.0.1:5180/?raw=1`) for the unframed app.

`pnpm setup` runs the database migrations and seeds the mock world (places, personas and
history). It is safe to re-run on a fresh database. Note that seeding resets the local
database file first, so any local sign-ins and data in that database are discarded. Run
`pnpm setup` (or `pnpm db:reset`, below) whenever you want to reset local data.

**Signing in locally:** enter any Taiwan mobile number (for example `0912345678`) and use
the OTP `123456` — `pnpm dev` sets `OTP_FIXED_CODE=123456` by default, and the preview's
**Dev Sign-In** button completes the whole flow for you. If you start the apps directly
without `OTP_FIXED_CODE`, the dev server prints the generated 6-digit OTP to its stdout instead.

### Interactive UI Review (Human + AI)

When an AI agent edits the UI, it works in review rounds against the live preview at
`http://127.0.0.1:5180`, so you watch every change arrive by HMR instead of reviewing
screenshots after the fact. The agent starts a round with `pnpm review start "<summary>"`:
the preview then shows an `Agent working…` status and locks editing controls so the two of
you never collide (an **Unlock** override is there if you need it). When the agent finishes,
it runs `pnpm review ready "<summary>"` and tells you the round is ready for review.

Click **Review & Edit** on the preview, then pick a mode:

- **Use (`U`)** — navigate the app normally, exactly as a user would.
- **Edit (`E`)** — hover and select components (`↑` / `↓` walk to the parent / child),
  drag to move or resize them with the 8 handles (`Shift` snaps to an 8 px grid), or mark
  an element for removal with `Del` / `Backspace` (Remove / Restore in the mini-bar or the
  review panel brings it back). Undo / Redo covers every change.
- **Add (`A`)** — draw basic shape placeholders (Box/Card, Pill/Button, Circle/Avatar, Text)
  where new components should go, so the agent designs them later. Draw a rect, optionally label
  it, and it is submitted as an added shape with its exact position and size.
- **Pin (`P`)** — drop numbered comment pins (`Change`, `Remove`, `Keep`, `Note`) tied to
  the exact React component and route, so the agent knows precisely what you mean.

The preview also has a side-by-side **Compare view (`Previous → Latest`)** and a **Session
Version List** (`v0 Baseline`, `v1`, `v2`, …). Snapshots are captured automatically — a `v0`
baseline when the agent starts working and a snapshot for each ready round — and can be taken
manually at any time, so any two versions can be compared side by side.

The loop is **UI-first**: agents iterate on the frontend and UI/UX only, using mock or
placeholder data, and only implement backend wiring (`apps/server/`, API/DB) after you click
**Approve** — `pnpm review ready` soft-warns when backend files change before approval.
**Send Feedback** captures before and annotated screenshots plus structured feedback
(component, deltas, pins, added shapes) for the agent — including a 1-click **Copy Agent
Prompt** — and starts the next round. **Approve** instead when the UI is ready: the agent may
then implement the backend so the approved UI works end-to-end, runs the full checks
(`pnpm check` and `pnpm e2e`), and opens the PR. Open **History** at any time to inspect
earlier rounds, compare their screenshots and diffs, or non-destructively revert to an
earlier round.

The loop is dev-only: rounds live in the gitignored `.dev-review/` directory and never ship
in the production build. Agents follow the same protocol — see
[AGENTS.md](AGENTS.md#interactive-ui-review-loop-human--ai).

## Resetting local data

```bash
pnpm db:reset
```

This deletes the local SQLite database and recreates it with only the base seed (the town,
no mock places or people). Run `pnpm setup` again afterwards if you want the mock world
back.

By default the database lives in `~/.bitemap-data`. Override the location with
`DATA_DIR=/path/to/dir pnpm setup`, or point `DB_PATH` at an absolute file path (see
`.env.example`).

## Ports

Ports are strict: if a port is busy, the dev servers fail instead of silently shifting.
Check that they are free first with `ss -ltn`, and override them like this:

```bash
WEB_PORT=5190 PORT=5191 pnpm dev
```

## Checks and end-to-end tests

```bash
pnpm check   # prettier --check, eslint, tsc, Vitest, build
pnpm e2e     # Playwright tests (Chromium)
```

If Playwright's Chromium is not installed yet, install it once with
`pnpm --filter @bitemap/e2e exec playwright install chromium`.

## Contributing

See [AGENTS.md](AGENTS.md) for the full AI agent & contributor workflow, architecture map, and
automated PR review rules.

- **Never commit or push directly to `main`.** Branch off the latest `origin/main` as
  `<type>/<short-slug>` (`feat/*`, `fix/*`, `docs/*`, `refactor/*`, `test/*`, `chore/*`,
  `perf/*`, e.g. `feat/place-detail`).
- One commit per logical feature or fix. Use Conventional Commits
  (`type(scope): subject`, lowercase imperative, no trailing period), e.g.
  `feat(web): add place photo gallery`.
- Run `pnpm check` locally before pushing (and `pnpm e2e` when UI flows, routes, or screens
  changed). Fill out `.github/PULL_REQUEST_TEMPLATE.md`.
- Ready PRs to `main` are automatically checked (`pnpm check` + 2× AI review under
  `rezebalford`), squash-merged, and redeployed unless labeled `hold` or `no-auto-merge`.

## Environment

Nothing auto-loads a `.env` file: the server and Vite read settings from the process
environment, so pass variables on the command line (for example
`OTP_FIXED_CODE=123456 pnpm dev`). `.env.example` documents every key, including the
optional ones for Firebase Phone Auth, LINE and Google OAuth, and Web Push (VAPID) — none
of them are needed for local UI development. Never commit a `.env` file or real secrets.

## Layout

| Path              | Package           | Purpose                                             |
| ----------------- | ----------------- | --------------------------------------------------- |
| `apps/web`        | `@bitemap/web`    | React 19 + Vite SPA                                 |
| `apps/server`     | `@bitemap/server` | Fastify 5 API, jobs, mock driver                    |
| `packages/shared` | `@bitemap/shared` | zod schemas, catalogs, constants, pure domain logic |
| `e2e`             | `@bitemap/e2e`    | Playwright journeys and visual parity               |
| `design/`         | —                 | v5 prototype (read-only reference)                  |
| `.claude/spec/`   | —                 | the spec                                            |
