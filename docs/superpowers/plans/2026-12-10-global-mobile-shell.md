# BiteMap Global Mobile Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix mobile transparency, safe-area coverage, and back navigation state across the app.

**Architecture:** Preserve the full-bleed app shell and route model. Trace the transparent layer to its owning screen before changing CSS, use shared shell tokens for safe areas, and store transient form/search state at the screen or URL level so router navigation can restore it.

**Tech Stack:** React 19, React Router, CSS custom properties, Playwright, Vitest.

---

### Task 1: Reproduce and fix the transparent mobile layer

**Files:**
- Inspect: `apps/web/src/styles/base.css`, `apps/web/src/styles/components.css`, `apps/web/src/app/ScreenFrame.tsx`, `apps/web/src/map/MapHost.tsx`
- Test: `e2e/tests/global-layout.spec.ts`

- [x] **Step 1: Add a mobile reproduction covering an overlay over map-home and a non-map screen**

In `global-layout.spec.ts`, add tests `overlayBackdropDoesNotRevealMapChrome` and `opaqueScreenCoversPreviousRoute`. Set a 394×853 viewport; open `/` and `/meal-new`; assert the active `.ph-view` fills its viewport, `document.elementFromPoint()` resolves to the visible screen where expected, and no prior route's visible text is present outside an intentional overlay.

- [x] **Step 2: Trace the element with the transparent computed background**

Use the failing browser assertion to identify the actual element and route. Check its `background-color`, opacity, stacking context and `pointer-events`; record the selector in the test so the regression stays tied to the owner.

- [x] **Step 3: Make the smallest owning-layer correction**

Set an opaque token background on the screen surface or the relevant overlay container. Do not add a blanket background to every `div`; keep intentional transparent map overlays transparent.

- [x] **Step 4: Verify the reproduction and existing overlay journeys**

Run `pnpm --filter @bitemap/e2e exec playwright test tests/global-layout.spec.ts tests/routes.spec.ts`.

Expected: both new assertions and route checks pass, and intended map overlays still show the map beneath them.

### Task 2: Audit safe areas in the shared shell

**Files:**
- Modify if needed: `apps/web/src/styles/base.css`, `apps/web/src/styles/tokens.css`, `apps/web/src/ui/Shell.tsx`, `apps/web/src/styles/components.css`
- Test: `apps/web/src/styles/css.test.ts`, `apps/web/src/ui/Shell.test.tsx`

- [x] **Step 1: Add assertions for top, bottom, left and right safe-area ownership**

Assert that the header uses the top inset, side controls use the corresponding horizontal inset, and tab bars plus sticky footers include the bottom inset. Keep the 394×853 parity override unchanged.

- [x] **Step 2: Correct only shared shell rules that fail those assertions**

Use `env(safe-area-inset-*, 0px)` and the existing `--st-h`, `--tab-h`, and `--bm-sab` tokens. Ensure scroll content reserves room for sticky footers and the tab bar.

- [x] **Step 3: Verify shell CSS and screen rendering**

Run `pnpm --filter @bitemap/web exec vitest run src/styles/css.test.ts src/ui/Shell.test.tsx` and `pnpm --filter @bitemap/e2e exec playwright test tests/pwa.prod.spec.ts`.

Expected: tests pass; screenshots show no content under the status bar, home indicator, or sticky controls.

### Task 3: Preserve state on back navigation

**Files:**
- Inspect/modify: `apps/web/src/app/useBack.ts`, `apps/web/src/app/ScreenFrame.tsx`, and route-specific state owners identified by tests
- Test: `apps/web/src/app/useBack.test.tsx`, `e2e/tests/global-layout.spec.ts`

- [ ] **Step 1: Add a route round-trip test for search and form state**

In `global-layout.spec.ts`, enter a search query and select a filter, navigate to a detail page, return with the app back button, and assert the query and filter remain. Add a form round-trip assertion for meal time and selected place in the meal-specific plan.

- [ ] **Step 2: Keep durable state in existing state owners**

Use URL search parameters for shareable search/filter state and screen state or `sessionStorage` for unfinished forms. Keep `useBack`'s history-aware fallback; do not replace it with unconditional `navigate(-1)`.

- [ ] **Step 3: Verify navigation regressions**

Run `pnpm --filter @bitemap/web exec vitest run src/app/useBack.test.tsx` and `pnpm --filter @bitemap/e2e exec playwright test tests/global-layout.spec.ts tests/routes.spec.ts`.

Expected: in-app back returns to the previous route and restores state; a direct URL entry still uses its safe fallback.
