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

- Always run `pnpm check` locally before pushing. Run `pnpm e2e` when changing UI flows,
  routes, or screens.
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
  toggle).
- Mock data (`rules.md` §20–21): places and people are fictional, at real coordinates. Every
  mock row carries `is_mock = 1`; every list/map/search/rank/count query respects the per-user
  示範資料 toggle and global `MOCK_WORLD` (places always show). The mock driver acts only
  through the same domain services real users call, never by writing tables directly. Seeds are
  deterministic: the same seed gives identical rows.

Ports are strict (web 5180, server 5181): if a port is busy, the dev servers fail instead of
shifting. Check with `ss -ltn`, and override with `WEB_PORT=… PORT=… pnpm dev` / `pnpm e2e`.

## Quick commands

```bash
pnpm install                                    # install workspace dependencies
pnpm setup                                      # migrate + seed the mock world (resets local DB)
pnpm dev                                        # one-command dev: auto-seeds DB if missing, OTP 123456
pnpm check                                      # format:check + lint + typecheck + test + build
pnpm e2e                                        # Playwright journeys (Chromium)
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
