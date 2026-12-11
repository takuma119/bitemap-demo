# BiteMap Meal Voting and Details Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put independent, live restaurant voting on the meal page and preserve fixed-place meal behavior.

**Architecture:** Store the editable option pool and votes separately from optional deck swipes. Use transactional membership checks and the existing meal version/SSE invalidation path. Host confirmation and deadline jobs both call one race-safe ballot decision function.

**Tech Stack:** Fastify 5, tRPC 11, SQLite, Drizzle, Zod, React 19, SSE, Playwright.

---

### Task 1: Add persistent meal options and votes

**Files:**
- Modify: `apps/server/src/db/schema/meals.ts`, `apps/server/src/db/schema/index.ts`, `apps/server/src/db/schema-spec.test.ts`
- Create: `apps/server/drizzle/0004_meal_options_votes.sql`
- Test: `apps/server/src/db/migrate.test.ts`, `apps/server/src/db/constraints.test.ts`

- [ ] **Step 1: Add schema tests for option and vote constraints**

Assert option uniqueness per `(meal_id, place_id)`, stable unique position per meal, only active place references, vote uniqueness per `(meal_id, member_key, place_id)`, and composite foreign keys requiring the voter and option to belong to the same meal.

- [ ] **Step 2: Define option and vote tables**

Add these forward-only tables, represented here as SQLite constraints:

```sql
CREATE TABLE meal_options (
  meal_id TEXT NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  place_id TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  score REAL NOT NULL,
  added_by_member_key TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  PRIMARY KEY (meal_id, place_id),
  UNIQUE (meal_id, position),
  FOREIGN KEY (meal_id, added_by_member_key)
    REFERENCES meal_members(meal_id, member_key) ON DELETE CASCADE
);

CREATE TABLE meal_votes (
  meal_id TEXT NOT NULL,
  member_key TEXT NOT NULL,
  place_id TEXT NOT NULL,
  voted_at INTEGER NOT NULL CHECK (voted_at >= 0),
  PRIMARY KEY (meal_id, member_key, place_id),
  FOREIGN KEY (meal_id, member_key)
    REFERENCES meal_members(meal_id, member_key) ON DELETE CASCADE,
  FOREIGN KEY (meal_id, place_id)
    REFERENCES meal_options(meal_id, place_id) ON DELETE CASCADE
);
```

Compute and freeze each option's score through the existing deck scoring helper so the zero-vote fallback and tied-place ordering stay deterministic.

- [ ] **Step 3: Generate and review a forward-only migration**

Run `pnpm --filter @bitemap/server exec drizzle-kit generate --name meal_options_votes`; review `apps/server/drizzle/0004_meal_options_votes.sql` to ensure existing `meal_candidates` and `meal_swipes` are untouched. Add a migration test from an empty database and from the current schema.

- [ ] **Step 4: Verify schema and migration behavior**

Run `pnpm --filter @bitemap/server exec vitest run src/db/schema-spec.test.ts src/db/migrate.test.ts src/db/constraints.test.ts`.

Expected: both migration paths pass and SQLite rejects cross-meal votes and duplicate rows.

### Task 2: Add option and ballot API contracts

**Files:**
- Modify: `packages/shared/src/meals-api.ts`, `packages/shared/src/meals-api.test.ts`, `apps/server/src/trpc/routers/meals.ts`, `.claude/spec/data-and-api.md`
- Test: `apps/server/src/meals/meals-auth.test.ts`

- [ ] **Step 1: Define `meals.addOption` and `meals.vote` contracts**

Use `addOption` input `{ id, placeId }` and output `{ added: boolean, version: number }`. Use `vote` input `{ id, placeId, liked: boolean }` and output `{ liked: boolean, version: number }`. Both accept joined signed-in users or meal guests, matching current swipe access. The Zod fields are `z.object({ id, placeId })` and `z.object({ id, placeId, liked: z.boolean() })` respectively.

- [ ] **Step 2: Extend the meal view contract**

Add ordered option views with place detail, total vote count, member refs who voted, and `myVote`. Keep deck cards and swipe progress as separate fields. Document the new procedures, authorization level, validation and `meal.changed` event in `data-and-api.md`.

- [ ] **Step 3: Add access-matrix assertions**

Assert anon and non-members cannot add options or vote; joined users and guests can; removed members, blocked viewers and closed meals cannot mutate; a repeated vote is idempotent.

- [ ] **Step 4: Verify contracts and authorization**

Run `pnpm --filter @bitemap/shared exec vitest run src/meals-api.test.ts` and `pnpm --filter @bitemap/server exec vitest run src/meals/meals-auth.test.ts`.

Expected: every role receives the documented result and no unauthorized caller changes a row.

### Task 3: Implement race-safe options, votes and decision rules

**Files:**
- Create: `packages/shared/src/meals/ballot.ts`, `packages/shared/src/meals/ballot.test.ts`, `apps/server/src/meals/options.ts`, `apps/server/src/meals/options.test.ts`
- Modify: `packages/shared/src/meals/index.ts`, `apps/server/src/meals/create.ts`, `apps/server/src/meals/decisions.ts`, `apps/server/src/meals/decision-store.ts`, `apps/server/src/meals/deck-service.ts`, `apps/server/src/meals/jobs.ts`, `apps/server/src/meals/view.ts`, `apps/server/src/mock/driver/meal-reactions.ts`

- [ ] **Step 1: Add domain tests for option and vote invariants**

Test add-once behavior, duplicate adds, one vote per member and option, vote changes, vote withdrawal, membership removal, concurrent writes, and no writes after decision/cancel/expiry.

- [ ] **Step 2: Implement transactional add and vote operations**

In `options.ts`, perform membership and meal-state checks inside an immediate transaction. Add options at `max(position)+1`. Upsert a vote when `liked=true`; delete that member's row when `liked=false`. Increment meal version and update `updated_at` only when state changes; publish the existing meal fanout after commit.

- [ ] **Step 3: Make one shared decision function consume ballot counts**

In `packages/shared/src/meals/ballot.ts`, export `decideByVotes(input, hmacSha256)` with `options: Array<{ placeId: string; position: number; score: number }>`, `votes: Array<{ memberKey: string; placeId: string }>`, `joinedMemberKeys: string[]`, `mealId`, `decidedAt`, `round`, and `secret`. Count only votes from joined members; select the maximum-vote option; pass tied ids to the existing deterministic roulette routine; if every option has zero votes, choose the highest frozen score, then lowest position. Test zero votes, one winner, ties, unknown voters and deterministic replay. Export it from `packages/shared/src/meals/index.ts`.

- [ ] **Step 4: Decouple swipe completion from decision triggers**

Keep the optional six-card swipe deck as a restaurant-detail browsing surface. It may record private browsing choices, but those choices never become votes; remove member swipe progress from `MealScreen` and never use `all_finished` as a state transition trigger. Preserve automatic decision at `meet_at` and host `decideNow`; neither trigger waits for swipe completion. When a member leaves, delete only that member's optional swipe and vote rows; preserve every remaining member's ballot.

- [ ] **Step 5: Expose options and tallies in the meal view**

Load all options in position order, aggregate votes by option and voter member ref, and calculate `myVote` from the caller's member key. Do not include coordinates or identifiers for non-member viewers.

- [ ] **Step 6: Verify domain race and fallback behavior**

Run `pnpm --filter @bitemap/server exec vitest run src/meals/options.test.ts src/meals/decision-store.test.ts src/meals/meals-jobs.test.ts src/meals/meals-create.test.ts`.

Expected: tie, zero-vote fallback, host/deadline race and post-close mutation cases pass.

### Task 4: Render integrated meal details and optional browsing

**Files:**
- Modify: `apps/web/src/screens/meals/MealScreen.tsx`, `apps/web/src/screens/meals/ChooseScreen.tsx`, `apps/web/src/screens/meals/MealRequests.tsx`, `apps/web/src/screens/meals/PlacePickerScreen.tsx`, `apps/web/src/styles/components.css`
- Test: `e2e/tests/meal-voting.spec.ts`, `e2e/tests/meal-deck.spec.ts`, `e2e/tests/meal-flow.spec.ts`

- [ ] **Step 1: Add browser cases for optional swipe and live voting**

Add `votesWithoutFinishingSwipe`, `votesUpdateAcrossMembers`, `withdrawsVote`, `addsOptionWithoutLosingVotes`, `hostCanDecideEarly`, `deadlineDecidesWithoutSwipeCompletion`, and `fixedMealSkipsVoting`. Use two browser contexts for realtime assertions.

- [ ] **Step 2: Render the independent option voting list**

For swipe meals show every option with its name, existing place image/detail affordance, live count, voter member chips and a toggle vote button. Keep the optional swipe affordance, remove member swipe counters/progress from this page, and do not gate the vote list or host controls on `swipe_done_at`.

- [ ] **Step 3: Add options from the meal page**

Open the restaurant search route with `returnTo=/meal?id=<id>&action=add-option`. On selection call `meals.addOption`, return to the exact meal, and refresh using the returned version. Duplicate option selection is a no-op with a short toast.

- [ ] **Step 4: Keep fixed-place meals direct and focused**

Do not auto-redirect fixed-mode choosing state away from the meal details page. Show the selected place, members, invite action, navigation and chat link; hide swipe, option-add and vote controls.

- [ ] **Step 5: Keep member management independent of swipe progress**

Remove any UI disabling of leave/removal controls based on swipe progress. Clear only the removed member's optional swipe state; retain all other members' ballots.

- [ ] **Step 6: Verify realtime voting and existing meal journeys**

Run `pnpm --filter @bitemap/e2e exec playwright test tests/meal-voting.spec.ts tests/meal-deck.spec.ts tests/meal-flow.spec.ts tests/meal-chat.spec.ts --workers=1`.

Expected: option changes and ballots update in both contexts; decision happens once; fixed meals expose no vote actions; chat and guest links remain functional.

### Task 5: Update the product spec and run the requested verification suite

**Files:**
- Modify: `.claude/spec/screens.md`, `.claude/spec/rules.md`, `.claude/spec/data-and-api.md`, `.claude/spec/progress.md`

- [ ] **Step 1: Update screens and domain/API rules to match the shipped behavior**

Update meal home, meal creation, map resume entry, fixed mode, option voting and decision timing. Record that the optional swipe is not a voting prerequisite and votes are member-scoped.

- [ ] **Step 2: Run focused and full verification**

Run `pnpm check`, then run the four changed Playwright journeys with `--workers=1`, followed by `pnpm --filter @bitemap/e2e exec playwright test --workers=2`.

Expected: `pnpm check` and every touched journey pass with no browser console errors. If a full-suite failure is load-sensitive, rerun only that spec at `--workers=1` before assigning cause.

- [ ] **Step 3: Record completion**

Append one progress row for each implemented package to `.claude/spec/progress.md`, listing status, date, commit id and verification summary. Commit only on the authorized `dev` branch; never push or commit on `main`.
