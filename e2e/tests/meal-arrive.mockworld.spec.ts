/**
 * WP5.9 mock-world meal arrival & 成局 journey at ×16 (`rules.md` §20.3):
 * Onboard a user, demo location on at 校門口, clock speed ×16, create a
 * fixed-mode meal at a place 150–300 m away with 阿哲 invited, watch 阿哲's
 * ETA chip count down on `/meal`, walk to the place via `/map-nav`, and
 * verify `state = 'done'`, both `arrivedAt` set, and +40 Bites.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { createMeal, onboardUser, trpcGet, trpcPost } from '../lib/meals';
import { mockMapTiles } from '../lib/mock-tiles';

const GATE = { lat: 24.957228, lng: 121.240428 } as const;
const MEET_STEP_MS = 5 * 60_000;

interface FriendItem {
  userId: string;
  displayName: string;
}

interface NearbyPlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  distanceM: number;
}

interface MealMemberView {
  name: string;
  arrivedAt: number | null;
}

interface MealView {
  id: string;
  state: string;
  members: MealMemberView[];
}

interface BitesSummary {
  balance: number;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()} ${message.location().url}`);
    }
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

/** Parses 阿哲's ETA chip text: returns minutes, `'arrived'` for 「已到 ✓」, or `null`. */
async function readAzheChip(page: Page): Promise<number | 'arrived' | null> {
  const chip = page.locator('.eta', { hasText: '阿哲' }).first();
  if ((await chip.count()) === 0) return null;
  const text = (await chip.textContent()) ?? '';
  if (text.includes('已到')) return 'arrived';
  const match = /阿哲\s+(\d+)\s*分/.exec(text);
  if (match !== null) return Number(match[1]);
  return null;
}

interface PresenceFixInput {
  lat: number;
  lng: number;
  accuracy: number;
  spoofed: boolean;
  navPlaceId: string;
}

async function postPresenceFix(page: Page, input: PresenceFixInput): Promise<void> {
  const origin = new URL(page.url()).origin;
  let lastStatus = 0;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await page.context().request.post('/api/trpc/presence.update', {
      data: { ...input, at: Date.now() },
      headers: { origin },
    });
    lastStatus = response.status();
    if (lastStatus === 429) {
      await page.waitForTimeout(2_000);
      continue;
    }
    expect(response.ok(), `presence.update HTTP ${lastStatus}`).toBe(true);
    return;
  }
  expect(false, `presence.update HTTP ${lastStatus}`).toBe(true);
}

test.describe('WP5.9 mock friend meal arrival & 成局 at ×16', () => {
  test('阿哲 walks to the meal, ETA counts down, both arrive → 成局 +40 Bites', async ({
    browser,
  }) => {
    test.setTimeout(220_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = watchErrors(page);

    try {
      await mockMapTiles(page);
      await onboardUser(page, '成局小豬');

      await trpcPost(page, 'demo.setLocation', {
        on: true,
        lat: GATE.lat,
        lng: GATE.lng,
      });
      await trpcPost(page, 'demo.setClockSpeed', { x: 16 });

      const nearby = await trpcGet<{ items: NearbyPlace[] }>(page, 'places.nearby', {
        lat: GATE.lat,
        lng: GATE.lng,
        radiusM: 400,
      });
      const target = nearby.items.find((p) => p.distanceM >= 150 && p.distanceM <= 300);
      expect(target, 'a place 150–300 m from 校門口').toBeDefined();
      const place = target!;

      const friends = await trpcGet<{ items: FriendItem[] }>(page, 'friends.list', {});
      const azhe = friends.items.find((f) => f.displayName === '阿哲');
      expect(azhe, 'starter friend 阿哲').toBeDefined();

      const meetAt = Math.ceil((Date.now() + 15 * 60_000) / MEET_STEP_MS) * MEET_STEP_MS;
      const mealId = await createMeal(page, {
        mode: 'fixed',
        placeId: place.id,
        meetAt,
        inviteUserIds: [azhe!.userId],
      });

      await page.goto(`/meal?id=${encodeURIComponent(mealId)}`, { waitUntil: 'load' });

      // Wait for 阿哲 to join and show 「N 分」 ETA chip.
      let firstEta: number | null = null;
      await expect
        .poll(
          async () => {
            const val = await readAzheChip(page);
            if (typeof val === 'number') {
              firstEta = val;
              return true;
            }
            return false;
          },
          { timeout: 60_000, intervals: [1_000] },
        )
        .toBe(true);
      expect(firstEta).not.toBeNull();

      // Wait for a later reading that is smaller (or 「已到 ✓」).
      await expect
        .poll(
          async () => {
            const val = await readAzheChip(page);
            if (val === 'arrived') return true;
            if (typeof val === 'number' && firstEta !== null && val < firstEta) return true;
            return false;
          },
          { timeout: 120_000, intervals: [2_000] },
        )
        .toBe(true);

      // Wait for 阿哲 to arrive (via meals.get) so 成局 fires immediately when the real user
      // arrives (before the real user's own ×16 dwell completes and awards stamp Bites).
      await expect
        .poll(
          async () => {
            const meal = await trpcGet<MealView>(page, 'meals.get', { id: mealId });
            const member = meal.members.find((m) => m.name === '阿哲');
            return member !== undefined && member.arrivedAt !== null;
          },
          { timeout: 160_000, intervals: [2_000] },
        )
        .toBe(true);

      const beforeBites = await trpcGet<BitesSummary>(page, 'bites.summary');

      // Move demo location to the place and open /map-nav, then send two spoofed nav fixes
      // ≥ 5.5 s apart (waiting 5.5 s after load so /map-nav's initial fix doesn't trip 429).
      await trpcPost(page, 'demo.setLocation', {
        on: true,
        lat: place.lat,
        lng: place.lng,
      });
      await page.goto(`/map-nav?id=${encodeURIComponent(place.id)}`, { waitUntil: 'load' });
      await page.waitForTimeout(5_500);
      await postPresenceFix(page, {
        lat: place.lat,
        lng: place.lng,
        accuracy: 10,
        spoofed: true,
        navPlaceId: place.id,
      });
      await page.waitForTimeout(5_500);
      await postPresenceFix(page, {
        lat: place.lat,
        lng: place.lng,
        accuracy: 10,
        spoofed: true,
        navPlaceId: place.id,
      });

      // Wait for both to arrive and 成局 to complete.
      await expect
        .poll(
          async () => {
            const meal = await trpcGet<MealView>(page, 'meals.get', { id: mealId });
            return (
              meal.state === 'done' &&
              meal.members.length >= 2 &&
              meal.members.every((m) => m.arrivedAt !== null)
            );
          },
          { timeout: 120_000, intervals: [2_000] },
        )
        .toBe(true);

      const afterBites = await trpcGet<BitesSummary>(page, 'bites.summary');
      expect(afterBites.balance - beforeBites.balance).toBeGreaterThanOrEqual(40);
      const ledger = await trpcGet<{ items: Array<{ reason: string; delta: number }> }>(
        page,
        'bites.ledger',
        { limit: 20 },
      );
      expect(ledger.items.some((item) => item.reason === 'chengju' && item.delta === 40)).toBe(
        true,
      );
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
