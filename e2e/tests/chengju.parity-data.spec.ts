/**
 * WP5.3 visual parity: 成局 overlay (`chengju`) light mode against the v5 shot
 * within 3 %. Uses the existing parity seed (`一起吃 拉麵職人`, 5 seats).
 *
 * Masked: the 50 px prototype status bar, the animated table plates, the
 * hopping creatures, and the fifth seat's name (WP0.6 seated 剛下課的番茄 in
 * v5's fifth seat instead of 凱文).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { expectParity } from '../lib/parity';
import { openParityScreen } from '../lib/parity-data';
import type { Rect } from '../lib/parity-data';

const MAX = 0.03;
const STATUS_BAR: Rect = { x: 0, y: 0, width: 394, height: 50 };

interface TrpcData<T> {
  result?: { data?: T };
}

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

function expand(box: Rect, by: number): Rect {
  return { x: box.x - by, y: box.y - by, width: box.width + by * 2, height: box.height + by * 2 };
}

test('chengju matches v5 (light)', async ({ page }) => {
  test.setTimeout(120_000);
  await openParityScreen(page, { path: '/meals-home', theme: 'light' });
  const mealId = await mealIdFromConversations(page, '一起吃 拉麵職人');

  await openParityScreen(page, {
    path: `/chengju?id=${encodeURIComponent(mealId)}`,
    theme: 'light',
  });
  await expect(page.locator('.modal.cj')).toBeVisible();
  await expect(page.locator('.cj-sub')).toContainText('拉麵職人');

  const masks: Rect[] = [STATUS_BAR];

  // Mask the animated table and hopping creatures + seat labels that differ in parity seed.
  const tableBox = await page.locator('.cj-table svg').first().boundingBox();
  if (tableBox !== null) masks.push(expand(tableBox, 2));

  const seats = page.locator('.cj-seat');
  const seatCount = await seats.count();
  for (let i = 0; i < seatCount; i += 1) {
    const hopBox = await seats.nth(i).locator('.cj-hop').boundingBox();
    if (hopBox !== null) masks.push(expand(hopBox, 6));
  }

  // Mask the 5th seat's name (剛下課的番茄 vs v5's 凱文) and any base-screen chips/inputbar.
  if (seatCount >= 5) {
    const fifthLabel = await seats.nth(4).locator('b').boundingBox();
    if (fifthLabel !== null) masks.push(expand(fifthLabel, 4));
  }

  const ratio = await expectParity(page, 'chengju', 'light', { masks, max: MAX });
  console.log(`PARITY chengju light ${(ratio * 100).toFixed(2)}%`);
});
