/**
 * WP4.5 visual parity: 飯局聊天 against the v5 shot, light and dark, each
 * within 3 %. The screen runs on the seeded `一起吃 拉麵職人` meal, whose
 * transcript is v5's.
 *
 * Masked: the 50 px prototype status bar, the input bar, the ETA chip row (the
 * product shows one chip per joined member, v5 drew three) and the walk
 * minutes (the seeded meal meets at the place itself, so the derived walk is
 * 1 分 instead of v5's 4 分).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { expectParity } from '../lib/parity';
import { openParityScreen } from '../lib/parity-data';
import type { Rect } from '../lib/parity-data';

const THEMES = ['light', 'dark'] as const;
const MAX = 0.03;
const STATUS_BAR: Rect = { x: 0, y: 0, width: 394, height: 50 };

interface TrpcData<T> {
  result?: { data?: T };
}

/** The meal id of the seeded 飯局聊天 conversation. */
async function mealIdFromConversations(page: Page, title: string): Promise<string> {
  const input = encodeURIComponent(JSON.stringify({ limit: 50 }));
  const response = await page.request.get(`/api/trpc/conversations.list?input=${input}`);
  expect(response.ok(), `conversations.list HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as TrpcData<{
    items: Array<{ title: string; mealId: string | null }>;
  }>;
  const item = body.result?.data?.items.find((entry) => entry.title === title);
  if (item?.mealId == null) throw new Error(`no conversation for meal ${title}`);
  return item.mealId;
}

async function boxOf(page: Page, selector: string): Promise<Rect> {
  const box = await page.locator(selector).first().boundingBox();
  if (box === null) throw new Error(`expected ${selector} to render`);
  return box;
}

function expand(box: Rect, by: number): Rect {
  return { x: box.x - by, y: box.y - by, width: box.width + by * 2, height: box.height + by * 2 };
}

for (const theme of THEMES) {
  test(`meal-chat matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await openParityScreen(page, { path: '/meals-home', theme });
    const mealId = await mealIdFromConversations(page, '一起吃 拉麵職人');

    await openParityScreen(page, { path: `/meal-chat?id=${encodeURIComponent(mealId)}`, theme });
    await expect(page.locator('.ph-view[data-screen="meal-chat"]')).toBeVisible();
    await expect(page.locator('.plan .plan-r1 .big-t')).toHaveText('拉麵職人');
    await expect(page.locator('.chat')).toContainText('阿哲 到了');

    const inputbar = await boxOf(page, '.inputbar');
    const chips = await boxOf(page, '.plan .chips');
    const planText = await boxOf(page, '.plan-r2 > span');
    const masks: Rect[] = [
      STATUS_BAR,
      expand(inputbar, 1),
      expand(chips, 2),
      {
        x: planText.x + planText.width - 74,
        y: planText.y - 3,
        width: 78,
        height: planText.height + 6,
      },
    ];

    const ratio = await expectParity(page, 'meal-chat', theme, { masks, max: MAX });
    console.log(`PARITY meal-chat ${theme} ${(ratio * 100).toFixed(2)}%`);
  });
}
