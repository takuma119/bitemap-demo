/**
 * WP4.7 mock-world meal journeys (`rules.md` §20.3):
 * Runs on the mockworld project (`MOCK_DRIVER=on`, `workers: 1`).
 * 1. Create a swipe meal inviting 阿哲 and 小美, swipe in the UI → both join,
 *    finish, and decision lands (deck-win or roulette) within 60 s wall clock.
 * 2. Starter 午餐/晚餐四人組: swipe all 6 in the UI → decision lands; send a
 *    first chat message → one persona reply appears.
 * 3. Starter 害羞的蛋餅 open table: request to join in the table UI → approval
 *    arrives → UI shows the joined meal screen with real names.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { createMeal, onboardUser, trpcGet, trpcPost } from '../lib/meals';

const CYCU_CENTER = { lat: 24.957113, lng: 121.242553 } as const;

interface FriendItem {
  userId: string;
  displayName: string;
}

interface FriendsListOutput {
  items: FriendItem[];
}

interface MealSummary {
  id: string;
  title: string;
  state: string;
}

interface MealListMineOutput {
  items: MealSummary[];
}

interface JoinableTableSummary {
  id: string;
  hostName: string;
  approvalRequired: boolean;
}

interface MealJoinableOutput {
  tables: JoinableTableSummary[];
}

interface MealViewLike {
  id: string;
  state: string;
  members: Array<{ name: string; role: string }>;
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

async function enableFastMockClock(page: Page): Promise<void> {
  await trpcPost(page, 'demo.setLocation', {
    on: true,
    lat: CYCU_CENTER.lat,
    lng: CYCU_CENTER.lng,
  });
  await trpcPost(page, 'demo.setClockSpeed', { x: 16 });
}

const DECISION_SELECTOR = '.ph-view[data-screen="deck-win"], .ph-view[data-screen="roulette"]';

async function dragRight(page: Page): Promise<void> {
  const decision = page.locator(DECISION_SELECTOR);
  const card = page.locator('.deck > .dk.front:not([data-flying])').first();
  await expect(card.or(decision)).toBeVisible({ timeout: 15_000 });
  if (await decision.isVisible()) return;
  const box = await card.boundingBox().catch(() => null);
  if (box === null) {
    if (await decision.isVisible()) return;
    throw new Error('the front card is not on screen');
  }
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 180, y, { steps: 10 });
  await page.mouse.up();
}

async function swipeAllInUi(page: Page): Promise<void> {
  const decision = page.locator(DECISION_SELECTOR);
  const front = page.locator('.deck > .dk.front:not([data-flying])').first();
  for (let i = 0; i < 6; i += 1) {
    await expect(front.or(decision)).toBeVisible({ timeout: 15_000 });
    if (await decision.isVisible()) return;
    const prevPlaceId = await front.getAttribute('data-place-id').catch(() => null);
    await dragRight(page);
    if (i < 5 && prevPlaceId !== null) {
      await expect(page.locator(`.deck > .dk.front[data-place-id="${prevPlaceId}"]`)).toHaveCount(
        0,
        { timeout: 10_000 },
      );
    }
  }
}

test.describe('WP4.7 mock personas in meals', () => {
  test('1. invite 阿哲 and 小美, swipe in UI → both join, finish, and decision lands within 60 s', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = watchErrors(page);
    try {
      await onboardUser(page, '測試小豬');
      await enableFastMockClock(page);

      const friends = await trpcGet<FriendsListOutput>(page, 'friends.list', {});
      const azhe = friends.items.find((f) => f.displayName === '阿哲');
      const mei = friends.items.find((f) => f.displayName === '小美');
      expect(azhe, 'starter friend 阿哲').toBeDefined();
      expect(mei, 'starter friend 小美').toBeDefined();

      const startedAt = Date.now();
      const mealId = await createMeal(page, {
        mode: 'swipe',
        inviteUserIds: [azhe!.userId, mei!.userId],
      });

      await page.goto(`/choose?id=${encodeURIComponent(mealId)}`);
      await expect(page.locator('.ph-view[data-screen="choose"]')).toBeVisible({ timeout: 15_000 });
      await swipeAllInUi(page);

      const decisionScreen = page.locator(
        '.ph-view[data-screen="deck-win"], .ph-view[data-screen="roulette"]',
      );
      await expect(decisionScreen).toBeVisible({ timeout: 60_000 });
      expect(Date.now() - startedAt).toBeLessThanOrEqual(60_000);

      const view = await trpcGet<MealViewLike>(page, 'meals.get', { id: mealId });
      expect(view.state).toBe('decided');
      const names = view.members.map((m) => m.name);
      expect(names).toContain('阿哲');
      expect(names).toContain('小美');
    } finally {
      await context.close();
    }
    expect(errors).toEqual([]);
  });

  test('2. starter 四人組: swipe all 6 → decision lands, then first chat message gets one persona reply', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = watchErrors(page);
    try {
      await onboardUser(page, '四人組測試');
      await enableFastMockClock(page);

      const mine = await trpcGet<MealListMineOutput>(page, 'meals.listMine', {});
      const starter = mine.items.find((m) => m.title.includes('四人組'));
      expect(starter, 'starter 四人組 meal').toBeDefined();

      await page.goto(`/choose?id=${encodeURIComponent(starter!.id)}`);
      await expect(page.locator('.ph-view[data-screen="choose"]')).toBeVisible({ timeout: 15_000 });
      await swipeAllInUi(page);

      const decisionScreen = page.locator(
        '.ph-view[data-screen="deck-win"], .ph-view[data-screen="roulette"]',
      );
      await expect(decisionScreen).toBeVisible({ timeout: 30_000 });

      await page.goto(`/meal-chat?id=${encodeURIComponent(starter!.id)}`);
      await expect(page.locator('.ph-view[data-screen="meal-chat"]')).toBeVisible({
        timeout: 15_000,
      });

      const beforeBubbles = await page.locator('.chat .msg:not(.me)').count();
      const input = page.getByRole('textbox').first();
      await input.fill('好耶，等等見！');
      await page.getByLabel('送出').click();

      await expect(page.locator('.chat .msg:not(.me)')).toHaveCount(beforeBubbles + 1, {
        timeout: 15_000,
      });
    } finally {
      await context.close();
    }
    expect(errors).toEqual([]);
  });

  test('3. starter 害羞的蛋餅 open table: request to join in UI → approval arrives and shows real names', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = watchErrors(page);
    try {
      await onboardUser(page, '開桌測試');
      await enableFastMockClock(page);

      const joinable = await trpcGet<MealJoinableOutput>(page, 'meals.joinable', CYCU_CENTER);
      const table = joinable.tables.find((t) => t.approvalRequired);
      expect(table, 'starter approval-required open table').toBeDefined();

      await page.goto(`/table?id=${encodeURIComponent(table!.id)}`);
      await expect(page.locator('.ph-view[data-screen="table"]')).toBeVisible({ timeout: 15_000 });

      await page.getByRole('button', { name: '我也要加入' }).click();
      await expect(page.getByText('見面之前')).toBeVisible();
      await page.getByRole('button', { name: '我知道了，加入' }).click();

      // Approval arrives (<= 30s / 16 + job poll slack) and navigates to /meal or /meal-chat.
      await expect(page).toHaveURL(/\/meal(-chat)?\?id=/, { timeout: 15_000 });
      await expect(
        page.locator('.ph-view[data-screen="meal"], .ph-view[data-screen="meal-chat"]'),
      ).toBeVisible({ timeout: 15_000 });

      const view = await trpcGet<MealViewLike>(page, 'meals.get', { id: table!.id });
      expect(view.members.some((m) => m.name === '開桌測試')).toBe(true);
      expect(view.members.length).toBeGreaterThanOrEqual(2);
    } finally {
      await context.close();
    }
    expect(errors).toEqual([]);
  });
});
