/**
 * WP4.4 visual parity: 一起滑 / 滑完了 / 全員想吃 / 平手轉盤 against the v5
 * shots, light and dark, each within 3 %. The extra seed rows live in
 * `apps/server/src/seed/parity-meals-deck.ts`.
 *
 * Masked: the 50 px prototype status bar, the friend chip (the product hides
 * friends' likes until I finish, so the app shows 「上週來過」 or nothing), the
 * rating line (the app never prints "Google"), 阿哲's 5/8 chip (the app deck is
 * 6 cards) and the walk digit the prototype draws inconsistently.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { fixedClock } from '../../packages/shared/src/clock';
import { createIdFactory, mulberry32 } from '../../packages/shared/src/ids';
import { expectParity } from '../lib/parity';
import { openParityScreen } from '../lib/parity-data';
import type { Rect } from '../lib/parity-data';
import { PARITY_NOW_MS } from '../lib/parity-data-constants';

const THEMES = ['light', 'dark'] as const;
const MAX = 0.03;
const STATUS_BAR: Rect = { x: 0, y: 0, width: 394, height: 50 };

/**
 * `parity-meals-deck.ts` draws its ids from this deterministic factory; each
 * meal is followed by its chat conversation id, so the sequence is stable.
 */
function parityDeckMeals(): { choose: string; win: string; roulette: string } {
  const ids = createIdFactory(fixedClock(PARITY_NOW_MS), mulberry32(0x64656b34));
  const choose = ids.next();
  ids.next();
  const win = ids.next();
  ids.next();
  const roulette = ids.next();
  return { choose, win, roulette };
}

interface TrpcData<T> {
  result?: { data?: T };
}

/** The meal id of a conversation row (the lunch deck has a chat but no id we know). */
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

async function waitForScreen(page: Page, screen: string): Promise<void> {
  await expect(page.locator(`.ph-view[data-screen="${screen}"]`)).toBeVisible();
}

for (const theme of THEMES) {
  test(`choose matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    const mealId = parityDeckMeals().choose;

    await openParityScreen(page, { path: `/choose?id=${encodeURIComponent(mealId)}`, theme });
    await waitForScreen(page, 'choose');
    await expect(page.locator('.deck .dk.front')).toBeVisible();

    const hero = await boxOf(page, '.deck .dk.front .dk-hero');
    const body = await boxOf(page, '.deck .dk.front .dk-body');
    const masks: Rect[] = [
      STATUS_BAR,
      { x: hero.x + hero.width - 170, y: hero.y, width: 170, height: 44 },
      { x: body.x, y: body.y + body.height - 36, width: body.width, height: 36 },
    ];
    const ratio = await expectParity(page, 'choose', theme, { masks, max: MAX });
    console.log(`PARITY choose ${theme} ${(ratio * 100).toFixed(2)}%`);
  });

  test(`deck-strip matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await openParityScreen(page, { path: '/meals-home', theme });
    const mealId = await mealIdFromConversations(page, '午餐四人組');

    await openParityScreen(page, { path: `/deck-strip?id=${encodeURIComponent(mealId)}`, theme });
    await waitForScreen(page, 'deck-strip');
    await expect(page.getByText('你滑完了')).toBeVisible();

    const lastChip = await boxOf(page, '.ph-view[data-screen="deck-strip"] .chips .tag:last-child');
    const masks: Rect[] = [
      STATUS_BAR,
      {
        x: lastChip.x - 2,
        y: lastChip.y - 2,
        width: lastChip.width + 4,
        height: lastChip.height + 4,
      },
    ];
    const ratio = await expectParity(page, 'deck-strip', theme, { masks, max: MAX });
    console.log(`PARITY deck-strip ${theme} ${(ratio * 100).toFixed(2)}%`);
  });

  test(`deck-win matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    const mealId = parityDeckMeals().win;

    await openParityScreen(page, { path: `/deck-win?id=${encodeURIComponent(mealId)}`, theme });
    await waitForScreen(page, 'deck-win');
    await expect(page.getByText('全員想吃！')).toBeVisible();

    const subtitle = await boxOf(
      page,
      '.ph-view[data-screen="deck-win"] .card:first-child span.muted',
    );
    const walk = await boxOf(page, '.ph-view[data-screen="deck-win"] .card:nth-child(2) .muted');
    const masks: Rect[] = [
      STATUS_BAR,
      {
        x: subtitle.x - 2,
        y: subtitle.y - 2,
        width: subtitle.width + 4,
        height: subtitle.height + 4,
      },
      { x: walk.x - 2, y: walk.y - 2, width: walk.width + 4, height: walk.height + 4 },
    ];
    const ratio = await expectParity(page, 'deck-win', theme, { masks, max: MAX });
    console.log(`PARITY deck-win ${theme} ${(ratio * 100).toFixed(2)}%`);
  });

  test(`roulette matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    const mealId = parityDeckMeals().roulette;

    await openParityScreen(page, { path: `/roulette?id=${encodeURIComponent(mealId)}`, theme });
    await waitForScreen(page, 'roulette');
    await expect(
      page.locator('.ph-view[data-screen="roulette"] [data-phase="result"]'),
    ).toBeVisible();

    const ratio = await expectParity(page, 'roulette', theme, { masks: [STATUS_BAR], max: MAX });
    console.log(`PARITY roulette ${theme} ${(ratio * 100).toFixed(2)}%`);
  });
}
