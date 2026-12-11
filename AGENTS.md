# BiteMap: agent and contributor guide

BiteMap is a real app built from the approved v5 prototype: fictional places and people on a
real map, with meals, intents and creatures. Any AI coding agent (external or local) and any
human collaborator should read this file first, then the spec section for the work at hand.

## What BiteMap is and the stack

| Path              | Package           | Purpose                                                |
| ----------------- | ----------------- | ------------------------------------------------------ |
| `apps/web`        | `@bitemap/web`    | React 19 + Vite SPA (mobile-first PWA)                 |
| `apps/server`     | `@bitemap/server` | Fastify 5 API, tRPC, Drizzle/SQLite, jobs, mock driver |
| `packages/shared` | `@bitemap/shared` | Zod schemas, catalogs, constants, pure domain logic    |
| `e2e`             | `@bitemap/e2e`    | Playwright journeys and visual parity                  |
| `design/`         | —                 | v5 prototype (read-only reference)                     |
| `.claude/spec/`   | —                 | The spec (see below)                                   |

- Node >= 22, pnpm 12 (pinned via `packageManager` in `package.json`; `corepack enable` gets it).
- No external database or API keys are needed for local UI development. The server uses a local
  SQLite file, and local sign-in uses a development OTP.
- UI copy is Traditional Chinese, taken from the prototype with real values substituted. Code
  and comments are English.
- Times use `Asia/Taipei` for days, the night window, caps and aliases. Every time-dependent
  function takes an injectable clock; no `Date.now()` in domain code.
- Shared schemas, catalogs and every tunable number live in `packages/shared` (`constants.ts`).
  Do not inline magic numbers. TypeScript is strict, and Zod validates every API input.

## Spec-driven implementation: read before coding

Start at [`.claude/spec/README.md`](.claude/spec/README.md), the index for the full spec:

| File              | What's in it                                                       |
| ----------------- | ------------------------------------------------------------------ |
| `product.md`      | What BiteMap is, decisions, principles, scope, quality bar         |
| `architecture.md` | Stack, repo layout, runtime, realtime, auth, map, hosting, testing |
| `data-and-api.md` | Database tables, API procedures, realtime events                   |
| `rules.md`        | Domain rules and algorithms (privacy, stamps, meals, Bites, ranks) |
| `screens.md`      | All v5 screens: the real data each shows and what controls do      |
| `design.md`       | Design system from v5: tokens, components, motion, creatures       |
| `decisions.md`    | The product owner's decisions (D1–D16) and open questions          |
| `progress.md`     | What's done: one line per work package                             |

Rules:

- Read the relevant spec section **before** changing domain logic, DB schema, or API contracts.
  `rules.md` is authoritative for any logic; `design.md` for any UI.
- If your change intentionally alters specified behavior, update `.claude/spec/` in the same PR.
- Build from scratch in this repo. Never reuse legacy code from outside this repo.
  `design/v5-prototype/` is the read-only visual and copy reference (run it with
  `python3 -m http.server 8790 --bind 127.0.0.1 -d design/v5-prototype`). Keep v5 class
  names; classes you add take the `bm-` prefix. Use tokens only, never raw hex in components.

## Branching and multi-agent coordination

- **Never commit or push directly to `main`.** Always branch off the latest `origin/main`.
- Branch naming: `<type>/<short-slug>`, where `<type>` is `feat`, `fix`, `docs`, `refactor`,
  `test`, `chore`, or `perf` (e.g. `feat/place-detail`, `fix/otp-expiry`, `docs/agent-workflow`).
- **Working alongside other AI agents:** keep each PR focused on one feature/fix with a tight
  file footprint to minimize conflicts. Check open PRs (`gh pr list`) before starting
  overlapping work. Rebase or merge `origin/main` into your branch and resolve conflicts
  before marking a PR ready.
- Use **Draft PRs** for work in progress; mark Ready for Review only when checks pass.

## Commits and pull requests

- One commit per logical feature or fix while developing. Do not dump unrelated changes together.
- Conventional Commits: `type(scope): subject`, lowercase imperative, no trailing period,
  blank line then a concise what/why body. Valid types: `feat`, `fix`, `docs`, `refactor`,
  `test`, `chore`, `perf`. Common scopes: `web`, `server`, `shared`, `e2e`, `spec`, `docs`.
  Example: `feat(web): add place photo gallery`.
- Fill out `.github/PULL_REQUEST_TEMPLATE.md` clearly. Keep the summary small and reviewable.

## Automated PR review, auto-merge and auto-deploy gate

PRs to `main` are gated automatically by the maintainer's bot account **`rezebalford`**:

1. **Draft PRs are skipped** until marked Ready for Review.
2. **Clean merge check** against `origin/main` (no merge conflicts).
3. **Full automated verification:** `pnpm check` (`format:check`, `lint`, `typecheck`, `test`,
   `build`).
4. **2 parallel AI reviewers:** one for spec/architecture/correctness/tests, one for
   security/reliability/diff hygiene.
5. If any check fails or either reviewer finds blocking issues, `rezebalford` posts a
   `REQUEST_CHANGES` review with a summary and inline comments. Fix the issues and push a new
   commit to trigger an automatic re-review.
6. When all checks pass and both reviewers approve, `rezebalford` approves, **squash-merges to
   `main`**, deletes the feature branch, and automatically redeploys the live site — unless the
   PR has a `hold` or `no-auto-merge` label.

Do not try to bypass this gate. If manual merge is needed, add the `hold` or `no-auto-merge`
label and say so in the PR.

## Code, testing and security rules

- **Run tests only on affected/changed files during local development:** use
  `npx vitest run --changed` (or pass the specific test files / package filter, e.g.
  `pnpm --filter @bitemap/web test`) instead of running the full 255-file monorepo `pnpm test`
  suite on unrelated packages. Only run the full `pnpm check` once before pushing a PR (or rely
  on the automated PR gate when appropriate), and run `pnpm e2e` when changing UI flows, routes,
  or screens.
- Never commit `.env` files, API keys, tokens, or real secrets. Use `.env.example` for
  placeholders. Nothing auto-loads a `.env` file: pass variables on the command line.
- Database migrations: add Drizzle migrations via `pnpm db:generate`. Keep migrations
  additive/safe, and **never edit an already-applied migration** — write a new one instead.
- High-risk areas (auth/OTP/OAuth, privacy/visibility modes, DB migrations, API permissions,
  ledger/Bites): add or update unit tests covering edge cases and failure paths. Test risky
  behavior as invariants or against a brute-force reference implementation, never with
  hand-derived expected arrays. Cover boundaries (±1 unit around every threshold in
  `rules.md`), every axis and sign, and race orders for async code.
- Privacy (see `rules.md` §3): never log coordinates, phone numbers, OTP codes or tokens.
  Strangers never receive raw coordinates or user ids.
- Every timer, interval, rAF, listener and subscription is cleaned up on unmount.
- Photos: re-encode with `sharp` and never call `withMetadata`/`keepExif`; never store or
  serve the original upload (a test must prove EXIF GPS is gone).
- UI/UX changes: follow `design/v5-prototype/` and `.claude/spec/design.md` tokens/components.
  Do not invent arbitrary styles or break the mobile-first PWA layout. **Always use the live
  iPhone 17 Pro preview when making UI changes:** start or keep `pnpm dev` running and share
  `http://127.0.0.1:5180` (or the active `WEB_PORT`) with the developer so they can inspect your
  changes updating live in real time via Vite HMR (with 1-click **Dev Sign-In** and Light/Dark
  toggle). Drive every UI round with the Interactive UI Review Loop below (`pnpm review`).
- Mock data (`rules.md` §20–21): places and people are fictional, at real coordinates. Every
  mock row carries `is_mock = 1`; every list/map/search/rank/count query respects the per-user
  示範資料 toggle and global `MOCK_WORLD` (places always show). The mock driver acts only
  through the same domain services real users call, never by writing tables directly. Seeds are
  deterministic: the same seed gives identical rows.

Ports are strict (web 5180, server 5181): if a port is busy, the dev servers fail instead of
shifting. Check with `ss -ltn`, and override with `WEB_PORT=… PORT=… pnpm dev` / `pnpm e2e`.

## Interactive UI Review Loop (Human + AI)

UI changes are reviewed live in the iPhone 17 Pro preview, not from screenshots alone. The
loop below is dev-only and portable: any local or external AI agent and any human collaborator
drive it with `pnpm review`. Follow it for every UI change.

**Auto-connect on session start (mandatory):** whenever you start a BiteMap session and the dev
server (`pnpm dev`) or `.dev-review/` is active (or whenever you are working on BiteMap UI),
**automatically** launch a background listener right away without waiting for the user to ask:

```bash
pnpm review wait --next --agent "<Your Agent Name>" --session "<your-session-id>"
```

Run it in the background so your harness wakes you automatically whenever the developer clicks
**Send Feedback** or **Approve**. Starting a new `pnpm review wait` cleanly supersedes any older
session's listener (the old listener detects takeover and exits cleanly), so auto-connecting on
startup never conflicts with previous sessions.

**Always inform the developer first:** keep `pnpm dev` running for the whole round, share the
live preview URL (`http://127.0.0.1:5180`, or the active `WEB_PORT`), and say clearly whether
you are actively editing or the round is ready for their review. Never edit UI silently.

**UI-first rule (strict):** during UI design and revision rounds, work on **frontend / UI-UX
only** (use mock or placeholder data as needed) and **do not implement backend/API/DB changes**
(`apps/server/`). Only after the developer explicitly **Approves** the UI (not on revision
rounds) should you implement the backend and wire everything up to work end-to-end.

**ZERO CHECKS DURING UI ROUNDS (STRICT — NEVER VIOLATE):** during UI design and revision
rounds (before the developer explicitly clicks **Approve**), **NEVER run `eslint`, `tsc` /
`typecheck`, `vitest` / `test`, `pnpm check`, `pnpm build`, or `pnpm e2e`** — not inside your
turn, not in worker briefs, and **NEVER in `worker -v` verify flags**. Vite HMR already
surfaces compile errors live in the browser; running linters/typecheckers/tests on every UI
tweak wastes 2–3 minutes per round and destroys iteration speed. Edit the UI, land it
immediately, and run `pnpm review ready`. Reserve **all** technical verification (`prettier`,
`eslint`, `typecheck`, `vitest`, `build`, `e2e`) strictly for **after** the developer clicks
**Approve**.

### The portable agent protocol (`pnpm review`)

1. **Before editing app UI (UI edits only):** run `pnpm review start "<short summary>"` (add `--agent <name>` to
   sign the round). This locks the preview's **Review & Edit** controls, dims the live right phone
   with an animated `Agent working…` overlay, and captures a `v0` Baseline snapshot on the first
   round of the session. **Only lock when actively editing the app UI being reviewed** — never call
   `pnpm review start` for unrelated work (scripts, docs, dev-phone tooling, backend, or git/PR
   tasks).
2. **Edit UI live (frontend only):** make the UI/UX change following `design/v5-prototype/` and
   `.claude/spec/design.md` — design tokens only, never raw hex in app components. Use mock or
   placeholder state if backend support does not exist yet; do not touch `apps/server/` until
   the UI is approved.
3. **Hand off for review:** run `pnpm review ready "<short summary>"`. On a feature branch this
   creates a checkpoint commit (excluding `.dev-review/`), auto-captures a version snapshot for
   the side-by-side `Previous → Latest` comparison view and session version list, and unlocks
   the developer's **Review & Edit** controls. `pnpm review ready` refuses to commit on `main`;
   pass `--no-commit` only for a local-only status update that must not create a commit.
4. **Wait for, then consume, feedback:** tell the developer the round is ready at
   `http://127.0.0.1:5180`. They compare the previous version (left phone) against the latest
   live version (right phone) and review directly on the right phone. Either block on
   `pnpm review wait` (returns when the developer clicks **Send Feedback** or **Approve**) or
   read the round files with `pnpm review read`: `.dev-review/rounds/round-N/feedback.md` and
   `feedback.json`, plus the captured `before.png` and `annotated.png` screenshots.
5. **Iterate cleanly (still frontend only):** apply the feedback in real React/CSS — layout
   move/resize deltas (`dx, dy, dw, dh`), element removals, added basic-shape placeholders
   (Box/Card, Pill/Button, Circle/Avatar, Text — design them properly using BiteMap tokens),
   and numbered pin comments (`Change` / `Remove` / `Keep` / `Note`) — then loop back to step 1
   (`pnpm review start` → edit → `pnpm review ready`).
   - **Layout intent, never static pixels (strict):** treat move/resize deltas (`dx, dy, dw, dh`)
     as **directional and layout intent**, NOT literal coordinates to hardcode. Never slap
     brittle `position: absolute; top/left`, literal `transform: translate(dx, dy)`, or arbitrary
     magic pixel values onto components unless the developer explicitly asks for an exact value.
     Inspect the surrounding layout and choose harmonious spacing/alignment using responsive
     flex/grid, natural `margin`/`padding`/`gap`, and BiteMap design tokens.
6. **Approval → backend wiring → PR:** once the developer clicks **Approve** (the round status
   becomes `approved` and `pr-summary.md` is generated), implement any needed backend/API/DB
   wiring (`apps/server/`, `packages/shared/`) so the approved UI works end-to-end, run
   `pnpm check` and `pnpm e2e`, then open the PR per the branching and pull-request rules
   above. Never commit directly to `main`.

| Command                         | What it does                                                                |
| ------------------------------- | --------------------------------------------------------------------------- |
| `pnpm review start "<summary>"` | Start a round; lock Review & Edit and show `Agent working…`                 |
| `pnpm review ready "<summary>"` | Checkpoint-commit the round (feature branches) and unlock Review & Edit     |
| `pnpm review wait`              | Block until the developer sends feedback or approves                        |
| `pnpm review status`            | Show the current round, its status and summary                              |
| `pnpm review read`              | Print the latest round's feedback (pins, deltas, screenshots)               |
| `pnpm review history`           | List rounds with their statuses and summaries                               |
| `pnpm review revert <round>`    | Non-destructively revert to an earlier round as a new round                 |
| `pnpm review unlock`            | Unlock Review & Edit without the developer's override (agent recovery only) |

Guardrails: `.dev-review/` is gitignored and strictly dev-only (gated on
`import.meta.env.DEV`); never commit `.dev-review/` artifacts. The loop must leave Playwright
E2E and parity untouched: the preview frame is bypassed at 394 px, with `?raw=1` / `?parity=1`
/ `?dev_phone=0`, and on `/__gallery` (see `apps/web/src/dev-phone/detect.ts`), and no review
state may leak into those surfaces.

## High-efficiency multi-agent workflow (`worker` & `loom`)

Collaborators using `worker` (headless parallel worktree workers) and `loom` (shared cross-agent
memory) should follow these practices so agents finish in minutes instead of contending on CPU:

### Do (fast path)

- **Recall `loom` memory first, write back durable lessons:** before starting a feature or
  architectural change, query `loom` (`memory_search` / `memory_list` for scope `bitemap` and
  `global`) so you don't repeat solved pitfalls. Save durable rulings and recurring traps back
  to `loom` rather than harness-private folders.
- **Parallelize independent slices across disjoint worktrees:** split features into non-overlapping
  file ownership (e.g. backend/scripts, web UI, docs/tests) and launch `worker start` in parallel
  (up to 4 concurrent workers). Specify exact file ownership and interface contracts in each
  worker's brief to prevent merge conflicts on `worker land`.
- **Scope every parallel worker's verification (`-v`) to its owned files/package:**
  - Good: `npx prettier --check <files> && npx eslint <files> && npx vitest run <test-files>`
  - Good: `pnpm --filter @bitemap/web typecheck && pnpm --filter @bitemap/web test`
  - Also tell the worker in its brief to run only scoped checks during its turn.
- **After landing, verify only affected scopes first** (`npx prettier --check <files>`,
  `npx eslint <files>`, `pnpm --filter <pkg> typecheck`, `npx vitest run --changed`, and
  `pnpm build` for affected packages) so you don't waste ~10 minutes running unrelated
  `@bitemap/server` tests when only frontend/scripts changed. Reserve full monorepo
  `pnpm check` (and `pnpm e2e`) for final pre-PR verification when needed.
- **Keep `pnpm e2e` single-stream and bounded:** run E2E after `pnpm check` passes, with at most
  3 Chromium browsers machine-wide (`--workers=1` if running in a worktree). After a full
  `pnpm e2e`, check `git status` and discard any regenerated `design/new-screens/place-*.png`
  unless your PR is intentionally updating parity shots.

### Avoid (common slowdowns & traps)

- **Never pass full-monorepo `pnpm check`, `pnpm test`, or `eslint .` as `-v` on parallel
  workers:** each worker runs checks during its turn and `worker`'s `-v` wrapper re-runs them
  again — running heavy `@bitemap/server` SQLite/rate-limit/oracle tests and full-repo
  type-checked ESLint 2× per worker causes 10–20 minute CPU bottlenecks.
- **Never run two parallel `pnpm e2e` workers at the same time** (port and Chromium contention
  causes timeouts and orphaned Playwright servers).
- **Never leave finished worktrees around:** `worker land` or `worker drop` promptly so disk
  space stays healthy.
- **Never edit a running script/harness in place** while workers are active; wait until
  `worker ps` shows no running tasks.

## Quick commands

```bash
pnpm install                                    # install workspace dependencies
pnpm setup                                      # migrate + seed the mock world (resets local DB)
pnpm dev                                        # one-command dev: auto-seeds DB if missing, OTP 123456
pnpm check                                      # format:check + lint + typecheck + test + build
pnpm e2e                                        # Playwright journeys (Chromium)
pnpm review start "<summary>"                   # start an interactive UI review round
pnpm review ready "<summary>"                   # hand the round off for human review
pnpm review wait                                # block until feedback or approval
pnpm review status                              # show the current review round
pnpm review read                                # print the latest round's feedback
pnpm review history                             # list review rounds
pnpm review revert <round>                      # revert to an earlier round (new round)
pnpm review unlock                              # unlock Review & Edit (agent recovery)
pnpm format                                     # prettier --write .
```

Local sign-in: enter any Taiwan mobile number (e.g. `0912345678`) and the OTP above. Without
`OTP_FIXED_CODE`, the dev server prints the generated OTP to stdout. If Playwright's Chromium
is not installed yet, run it once:
`pnpm --filter @bitemap/e2e exec playwright install chromium`.

On desktop browsers `pnpm dev` serves a live iPhone 17 Pro preview (402 × 874) at
`http://127.0.0.1:5180` (auto-seeded on first run, `?raw=1` for the unframed view). The
preview frame is bypassed automatically in mobile viewports and Playwright E2E (394 px),
with `?raw=1` / `?parity=1` / `?dev_phone=0`, and on `/__gallery` — see
`apps/web/src/dev-phone/detect.ts`.

See `README.md` for the full quick start, reset (`pnpm db:reset`), ports and layout table.

## Testing in practice

- Unit tests (Vitest) cover domain rules in `packages/shared` and server procedures; pure
  rules live in shared packages and are committed only through the server stores that own them.
- E2E tests (Playwright, Chromium) cover multi-user journeys and visual parity against
  `design/v5-prototype/`. GPS is faked with `context.setGeolocation`, time with `page.clock`.
- When a PR is test-first, the acceptance tests land first and the implementation follows in
  the same PR without editing those tests (raise the project `testTimeout` if an
  oracle-heavy test times out under load; never edit the test to make it pass).
- Commit only the files your change needs: no `.env`, no generated caches, no regenerated
  screenshots unless the PR is explicitly about parity shots.

## Local VM notes

`CLAUDE.md` holds local orchestrator-specific instructions for this VM (worker launches, house
rules, report protocol). Those are VM-only: they do not apply to external agents or human
collaborators, and they never override this file or the spec. When in doubt, this file plus
`.claude/spec/` win.
