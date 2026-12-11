# BiteMap Meal Navigation and Drafts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add resumable meal drafts and clear meal/chat navigation from the map and meals home.

**Architecture:** Keep a single typed pre-create draft in `sessionStorage`, expose one summary helper to all entry points, and use existing `meals.listMine`, `meals.joinable`, invites, and conversations data to render the right list sections.

**Tech Stack:** React 19, React Router, TanStack Query, tRPC, sessionStorage, Playwright.

---

### Task 1: Extend the typed meal draft and summary helpers

**Files:**
- Modify: `apps/web/src/screens/meals/mealDraft.ts`
- Test: `apps/web/src/screens/meals/mealDraft.test.ts`

- [ ] **Step 1: Add draft round-trip and recovery tests**

Add tests named `readsAndWritesCandidatesAndMode`, `returnsNullForMalformedPayload`, `clearsAfterCreation`, and `summarizesTimeModeAndCandidateCount`. Use a fake `Storage` object so tests do not share state. The candidate id list must preserve order and contain no duplicates after parsing.

- [ ] **Step 2: Define the shared draft shape**

Extend `MealDraft` with `candidatePlaces: MealDraftPlace[]` and `searchState: { query: string; cuisine: string | null; budgetMax: number | null }`. The resulting interface shape is:

```ts
export interface MealDraft {
  time: MealTimeSelection;
  meet: MeetSnap | null;
  mode: 'swipe' | 'fixed';
  place: MealDraftPlace | null;
  candidatePlaces: MealDraftPlace[];
  searchState: { query: string; cuisine: string | null; budgetMax: number | null };
  inviteUserIds: string[];
  lineInvite: boolean;
  openToNearby: boolean;
  approvalRequired: boolean;
  womenOnly: boolean;
  sameSchoolOnly: boolean;
}
```

Keep the current fields during migration so old stored drafts can be normalized.

- [ ] **Step 3: Add a safe summary function**

Export `summarizeMealDraft(draft, now)` returning `{ timeLabel, modeLabel, candidateCount }`. The display count is the candidate list length for swipe mode and `1` or `0` for fixed mode. Never include identifiers in user-facing text.

- [ ] **Step 4: Verify draft helper behavior**

Run `pnpm --filter @bitemap/web exec vitest run src/screens/meals/mealDraft.test.ts`.

Expected: all storage, malformed-payload, candidate-order and summary tests pass.

### Task 2: Split meals home into 飯局 and 聊天 tabs

**Files:**
- Modify: `apps/web/src/screens/chat/MealsHomeScreen.tsx`, `apps/web/src/styles/components.css`
- Test: `e2e/tests/meals-home.spec.ts`

- [ ] **Step 1: Add tab behavior assertions**

Add `showsMealSectionsOn飯局Tab` and `showsDirectAndGroupMessagesOn聊天Tab`. Assert invites, open tables, draft, active meals and history appear only under 飯局; DM and meal conversations appear under 聊天 with their unread count.

- [ ] **Step 2: Derive separated lists from existing query data**

Keep the existing conversations query and partition by `kind`; do not issue duplicate message queries. Add a local tab state whose URL query parameter is `view=meals|chat`, defaulting to `meals`, so refresh and back restore the selected tab.

- [ ] **Step 3: Add draft resume and delete rows**

Render the draft summary from `summarizeMealDraft`. Resume navigates to `/meal-new`; delete opens a confirmation dialog and calls `clearMealDraft()` only after confirmation.

- [ ] **Step 4: Render current meals without dropping existing entry points**

Keep invite response cards and nearby joinable meals above the meal lists. Query `trpc.meals.listMine.infiniteQueryOptions({ scope: 'active' })`; render those rows under 進行中 and provide their independent cursor sentinel. Do not label the current 12-hour list as full history.

- [ ] **Step 5: Verify list tabs and draft actions**

Run `pnpm --filter @bitemap/e2e exec playwright test tests/meals-home.spec.ts tests/friends.spec.ts tests/meal-flow.spec.ts`.

Expected: messages and meals switch independently, invite/join actions still work, and draft delete requires confirmation.

### Task 3: Add paginated meal history

**Files:**
- Modify: `packages/shared/src/meals-api.ts`, `apps/server/src/meals/view.ts`, `.claude/spec/data-and-api.md`, `.claude/spec/rules.md`
- Test: `apps/server/src/meals/meals-list.test.ts`, `e2e/tests/meals-home.spec.ts`

- [ ] **Step 1: Add an explicit history scope to the list contract**

Add optional `scope: z.enum(['active', 'history']).default('active')` to `mealListMineInputSchema`. The contract becomes:

```ts
export const mealListMineInputSchema = z.object({
  scope: z.enum(['active', 'history']).default('active'),
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
```

Keep the existing output contract and stable cursor format.

- [ ] **Step 2: Filter active and historical states in the service**

For `active`, preserve current behavior (`choosing`, `decided`, `done` within `MEAL_LIST_AFTER_MEET_MS`). For `history`, include only `done`, `expired`, and `cancelled`, with no 12-hour cutoff. Apply mock-world visibility before pagination and keep the current stable `(lastActivityAt, id)` cursor ordering.

- [ ] **Step 3: Add server tests for states, cursor and mock visibility**

Test `historyIncludesOldDoneExpiredAndCancelled`, `historyExcludesChoosingAndDecided`, `historyCursorHasNoDuplicates`, and `historyHonorsMockWorldVisibility` with the injected clock.

- [ ] **Step 4: Render history as a paginated section**

On the 飯局 tab, query `listMine({ scope: 'history' })` only when history is expanded. Use an independent cursor and empty state. Opening a historical row routes to its existing meal detail/chat target.

- [ ] **Step 5: Verify the historical list**

Run `pnpm --filter @bitemap/server exec vitest run src/meals/meals-list.test.ts` and `pnpm --filter @bitemap/e2e exec playwright test tests/meals-home.spec.ts`.

Expected: old history is reachable page by page without changing the active list or repeating rows.

### Task 4: Add the map-home resume entry

**Files:**
- Modify: `apps/web/src/screens/map/MapScreen.tsx`, `apps/web/src/styles/components.css`
- Reuse: `apps/web/src/screens/meals/mealDraft.ts`, `apps/web/src/screens/meals/useMeal.ts`
- Test: `e2e/tests/map-meal-resume.spec.ts`

- [ ] **Step 1: Add map resume coverage for draft and live meal**

Create tests `resumesMealDraftFromMap` and `resumesChoosingMealFromMap`. Assert the card shows meeting time, state and candidate count; tapping it opens the exact draft or `/meal?id=...` for the selected live meal.

- [ ] **Step 2: Build a compact resume card from local draft and live query data**

Use the draft summary helper and query `trpc.meals.listMine` with `scope: 'active'` for the user's joined choosing meals. When there are multiple resumable items, open a chooser listing every item rather than selecting one silently. Hide the card when there are no resumable items.

- [ ] **Step 3: Verify map behavior and map parity boundaries**

Run `pnpm --filter @bitemap/e2e exec playwright test tests/map-meal-resume.spec.ts tests/map-browse.spec.ts`.

Expected: resume destinations and summary text are correct; unrelated map labels, controls and overlays remain unchanged.
