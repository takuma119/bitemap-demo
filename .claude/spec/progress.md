# Progress

What's done, newest last. Claude adds a line at the end of every work package (done or blocked); Neon reads this file at the start of every session.

| WP | Status | Date | Commit | Notes |
|---|---|---|---|---|
| spec | done | 2026-12-05 | — | Hand-off spec written. The user answered D1–D16 (defaults; mock data on a real map; user contributions), approved the plan and allowed local checkpoint commits on the working branch `dev` (no pushes) |
| 0.1 | done | 2026-12-05 | d62fa5c | pnpm 12 workspace (`apps/web`, `apps/server`, `packages/shared`, `e2e`), TS 6 strict, ESLint 10 (type-checked), Prettier, Vitest 5 projects, Playwright 1.63.0 pinned to the cached Chromium 1243. Verified: `pnpm install --frozen-lockfile && pnpm check` and `pnpm e2e` green (4 unit + 2 e2e); `pnpm dev` → :5180 title BiteMap, :5181/healthz `{"ok":true}`; the built server serves healthz. `db:*` are stubs that exit 1 until WP0.6. This row is uncommitted until the next checkpoint |
