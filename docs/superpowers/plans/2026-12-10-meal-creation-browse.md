# BiteMap Meal Creation and Restaurant Browse Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users set up a meal draft, browse restaurant details, manage candidates, and create either a group-choice meal or a fixed-place meal.

**Architecture:** Keep `/meal-new` as the draft owner and `/place-picker` as the search route. Restore all draft fields on return, add the selected candidate list to the create request, and move member invitations to the created meal page.

**Tech Stack:** React 19, TanStack Query, tRPC, shared Zod schemas, sessionStorage, Playwright.

---

### Task 1: Define candidate-list create contracts

**Files:**
- Modify: `packages/shared/src/meals-api.ts`, `packages/shared/src/meals-api.test.ts`, `.claude/spec/data-and-api.md`
- Test: `apps/server/src/meals/meals-create.test.ts`

- [ ] **Step 1: Add create contract tests for empty, group-choice and fixed-place inputs**

Assert that swipe mode accepts an ordered non-empty `candidatePlaceIds` list, fixed mode accepts exactly one selected `placeId`, duplicate ids are rejected, and invitations may be empty.

- [ ] **Step 2: Add the Zod contract**

Add `candidatePlaceIds: z.array(id).min(1).optional()` to preserve old callers during migration. Refine the object so fixed mode uses exactly one `placeId` and swipe mode uses the ordered `candidatePlaceIds` list without a fixed product-count cap. The new field is:

```ts
candidatePlaceIds: z.array(id).min(1).optional(),
```

Rely on the existing HTTP request body limit as the transport safety boundary and show its error instead of truncating the list.

- [ ] **Step 3: Update API documentation and types**

Document `candidatePlaceIds`, post-create invitations and the fixed-mode single-place contract in `.claude/spec/data-and-api.md`; export inferred types from `meals-api.ts` as existing package exports do.

- [ ] **Step 4: Verify shared and server create contracts**

Run `pnpm --filter @bitemap/shared exec vitest run src/meals-api.test.ts` and `pnpm --filter @bitemap/server exec vitest run src/meals/meals-create.test.ts`.

Expected: valid input parses and invalid mode/candidate combinations return the matching schema or business-rule error.

### Task 2: Keep candidate selection inside the creation draft

**Files:**
- Modify: `apps/web/src/screens/meals/MealNewScreen.tsx`, `apps/web/src/screens/meals/PlacePickerScreen.tsx`, `apps/web/src/screens/meals/mealDraft.ts`
- Test: `e2e/tests/meal-create-browse.spec.ts`

- [ ] **Step 1: Add browser journeys for search, detail, filters and return**

Add `retainsDraftWhenBrowsingRestaurants`, `addsAndRemovesGroupCandidates`, and `fixedModeConfirmsReplacement`. Assert selected time, meeting point, search query, filters and candidates survive every route round-trip.

- [ ] **Step 2: Make `/meal-new` the sole draft owner**

Remove the requirement to select invitees before `canSubmit`; require a valid time, meeting point and at least one restaurant for swipe mode, or exactly one fixed restaurant. Keep open-table eligibility rules and fixed-mode eligibility constraints intact.

- [ ] **Step 3: Render and edit the candidate summary**

In swipe mode show every selected restaurant with remove control and a count. In fixed mode show one selected restaurant; choosing a second prompts before replacement. Persist each selection through `writeMealDraft`.

- [ ] **Step 4: Upgrade the picker to search/filter/detail and return**

Extend `/place-picker` to reuse `places.search`, cuisine and budget filters, and the existing place detail query/screen. Add a place to the draft, then return to the prior route without resetting the query or filter state. Keep the selection idempotent.

- [ ] **Step 5: Verify the creation browse journeys**

Run `pnpm --filter @bitemap/e2e exec playwright test tests/meal-create-browse.spec.ts tests/meal-flow.spec.ts tests/map-search.spec.ts`.

Expected: browsing is possible before creation, search and filters restore, multi-select and fixed replacement rules hold, and no guest/invite journey regresses.

### Task 3: Submit the saved candidate list

**Files:**
- Modify: `apps/web/src/screens/meals/MealNewScreen.tsx`, `apps/server/src/meals/create.ts`
- Test: `apps/server/src/meals/meals-create.test.ts`, `e2e/tests/meal-create-browse.spec.ts`

- [ ] **Step 1: Assert group and fixed request payloads**

Verify the browser sends all selected ids for swipe mode and the one selected id for fixed mode; neither request requires invitees.

- [ ] **Step 2: Persist validated initial candidates atomically**

Validate every selected place is active and belongs to the request's selected town scope. Write the meal and ordered candidate options in the same transaction as the host member and conversation. Reject duplicate, hidden or invalid places with a user-readable error and roll back the whole creation.

- [ ] **Step 3: Preserve post-create behavior**

On successful creation clear the draft and open the new meal. Preserve `?share=1` only when the user explicitly requested a LINE link. Invitation selection happens from the meal page.

- [ ] **Step 4: Verify transaction behavior and journeys**

Run `pnpm --filter @bitemap/server exec vitest run src/meals/meals-create.test.ts` and `pnpm --filter @bitemap/e2e exec playwright test tests/meal-create-browse.spec.ts tests/meal-flow.spec.ts`.

Expected: each successful creation has its initial option list, invalid lists leave no partial meal, and the browser reaches the expected mode.
