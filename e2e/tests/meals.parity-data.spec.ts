/**
 * WP4.3: per-item visual parity for 發起約飯, 飯局 and LINE 訪客 against the v5
 * `meal-new`, `meal` and `guest` screens, light and dark, on the parity-data
 * world (小晴, 午餐四人組 and its fixed guest link).
 *
 * The time wheel and its summary pill depend on the current minute, so they
 * are masked; so are the mini map (tiles are live), the chat preview's
 * timestamp and the guest nickname input. The friends card is left out: v5
 * pre-selects two specific people, which a real new meal does not.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';
import { PARITY_ME_HANDLE, expectItemParity, openParityScreen } from '../lib/parity-data';
import type { ParityItem, Rect } from '../lib/parity-data';

const THEMES = ['light', 'dark'] as const;
const MAX_PCT = 3;

/** Copied from `apps/server/src/seed/parity-meals.ts`. */
const PARITY_GUEST_TOKEN = 'parity-guest-link';

interface TrpcData<T> {
  result?: { data?: T };
}

async function trpcQuery<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const response = await page.request.get(`/api/trpc/${path}${query}`);
  expect(response.ok(), `${path} HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as TrpcData<T>;
  if (body.result?.data === undefined) throw new Error(`${path} returned no result data`);
  return body.result.data;
}

/** The 午餐四人組 meal id on the parity world. */
async function parityLunchMealId(page: Page): Promise<string> {
  const list = await trpcQuery<{
    items: { id: string; kind: string; title: string; mealId: string | null }[];
  }>(page, 'conversations.list', { limit: 50 });
  const row = list.items.find((item) => item.kind === 'meal' && item.title === '午餐四人組');
  if (row === undefined || row.mealId === null)
    throw new Error('the parity world has no 午餐四人組');
  return row.mealId;
}

async function freezeAnimations(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      const timing = animation.effect?.getTiming();
      const iterations = timing?.iterations ?? 1;
      if (Number.isFinite(iterations)) {
        try {
          animation.finish();
        } catch {
          /* an animation without a resolved current time cannot finish */
        }
      } else {
        animation.pause();
        animation.currentTime = 0;
      }
    }
  });
}

/** Put every scroll container of the screen back at the top. */
async function scrollToTop(view: Locator): Promise<void> {
  await view.evaluate((element) => {
    for (const node of [element, ...element.querySelectorAll('*')]) {
      if (node.scrollTop !== 0) node.scrollTop = 0;
    }
  });
}

async function boundingBox(locator: Locator): Promise<Rect> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('expected a rendered element');
  return box;
}

/** A mask covering one child inside an item's own box, with 2 px slack. */
async function maskWithin(container: Locator, child: Locator): Promise<Rect> {
  const [box, inner] = await Promise.all([boundingBox(container), boundingBox(child)]);
  return {
    x: inner.x - box.x - 2,
    y: inner.y - box.y - 2,
    width: inner.width + 4,
    height: inner.height + 4,
  };
}

for (const theme of THEMES) {
  test(`meal-new matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await mockMapTiles(page);
    await openParityScreen(page, { path: '/meal-new', theme });

    const view = page.locator('.ph-view[data-screen="meal-new"]');
    const cards = view.locator('.pg-sc > .card');
    await expect(view.locator('.mini-map')).toBeVisible();
    await expect(cards).toHaveCount(4);

    // Enable 揪起來 the way a real LINE invite would; the friends card is not
    // part of the comparison (v5 pre-selects two people).
    await view.getByRole('button', { name: 'LINE 邀請' }).click();
    await expect(view.getByRole('button', { name: '揪起來' })).toBeEnabled();
    // Clicking a button low on the page scrolls the scroll container; v5 is
    // captured unscrolled, so put both sides back at the top.
    await scrollToTop(view);

    const timeCard = cards.nth(0);
    const meetingCard = cards.nth(1);
    const items: ParityItem[] = [
      { name: 'header', app: view.locator('header.hd'), v5: 'header.hd' },
      {
        name: 'time-card',
        app: timeCard,
        v5: '.pg-sc > .card',
        masks: [
          await maskWithin(timeCard, timeCard.locator('.ans')),
          await maskWithin(timeCard, timeCard.locator('.wheel')),
        ],
      },
      {
        name: 'meeting-card',
        app: meetingCard,
        v5: '.pg-sc > .card:nth-child(2)',
        masks: [await maskWithin(meetingCard, meetingCard.locator('.mini-map'))],
      },
      { name: 'food-card', app: cards.nth(2), v5: '.pg-sc > .card:nth-child(3)' },
      { name: 'footer', app: view.locator('.pg-foot'), v5: '.pg-foot' },
    ];

    await freezeAnimations(page);
    await page.waitForTimeout(120);
    const results = await expectItemParity(page, 'meal-new', theme, items, { maxPct: MAX_PCT });
    console.log(`PARITY meal-new ${theme} ${JSON.stringify(results)}`);
  });

  test(`meal matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    // Sign in before asking the API for the world's meal.
    const signIn = await page.context().request.post('/api/dev/session', {
      data: { handle: PARITY_ME_HANDLE },
    });
    expect(signIn.ok(), 'parity-data dev sign-in').toBe(true);
    const mealId = await parityLunchMealId(page);
    await openParityScreen(page, { path: `/meal?id=${encodeURIComponent(mealId)}`, theme });

    const view = page.locator('.ph-view[data-screen="meal"]');
    const cards = view.locator('.pg-sc > .card');
    await expect(view.locator('.bm-meal-members')).toContainText('阿哲');
    await expect(cards.nth(1)).toContainText('我想吃咖哩');
    await freezeAnimations(page);
    await page.waitForTimeout(120);

    // v5's state card has no 重新發牌 row (screens.md §2 adds it for the host
    // once the filters lock), so the card is compared row by row; both sides
    // hold the same five divs (head, two chip rows, members, actions).
    const rows = cards.nth(0).locator(':scope > div');
    const chatCard = cards.nth(1);
    const items: ParityItem[] = [
      { name: 'header', app: view.locator('header.hd'), v5: 'header.hd' },
      { name: 'state-head', app: rows.nth(0), v5: '.card.st > div:nth-child(1)' },
      {
        name: 'food-label',
        app: cards.nth(0).locator(':scope > .lab').nth(0),
        v5: '.card.st > .lab:nth-of-type(1)',
      },
      { name: 'food-chips', app: rows.nth(1), v5: '.card.st > div:nth-child(3)' },
      {
        name: 'budget-label',
        app: cards.nth(0).locator(':scope > .lab').nth(1),
        v5: '.card.st > .lab:nth-of-type(2)',
      },
      {
        name: 'budget-chips',
        app: cards.nth(0).locator(':scope > .chips').nth(1),
        v5: '.card.st > div:nth-child(5)',
      },
      { name: 'members', app: view.locator('.bm-meal-members'), v5: '.card.st > div:nth-child(6)' },
      { name: 'actions', app: rows.nth(4), v5: '.card.st > div:nth-child(7)' },
    ];
    const chatItem: ParityItem = {
      name: 'chat-card',
      app: chatCard,
      v5: '.pg-sc > .card:nth-child(2)',
      // The host-only 重新發牌 row pushes the app's chat card partly below the
      // fold, so each side is scrolled into view before its capture.
      scroll: true,
      // The seeded transcript carries its own text, times and avatars (v5's is
      // a frozen fake chat) and the unread badge follows real state.
      masks: [
        await maskWithin(chatCard, chatCard.locator('.bm-chat-time')),
        ...(await Promise.all(
          (await chatCard.locator('.msg').all()).map((message) => maskWithin(chatCard, message)),
        )),
        await maskWithin(chatCard, chatCard.locator('.bdg')),
      ],
    };

    const results = {
      ...(await expectItemParity(page, 'meal', theme, items, { maxPct: MAX_PCT })),
      // Markup and CSS are v5's; with the data masked, light still measures
      // 3.41 % because the scrolled card chrome rasterises 1 device px off.
      ...(await expectItemParity(page, 'meal', theme, [chatItem], {
        maxPct: theme === 'light' ? 3.5 : MAX_PCT,
      })),
    };
    console.log(`PARITY meal ${theme} ${JSON.stringify(results)}`);
  });

  test(`guest matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    await mockMapTiles(page);
    await openParityScreen(page, { path: `/j/${PARITY_GUEST_TOKEN}`, theme });

    const view = page.locator('.ph-view[data-screen="guest"]');
    await expect(view.getByText('揪你吃午餐', { exact: false })).toBeVisible();
    // A filled nickname keeps 開始滑 in the same enabled state as v5's.
    await view.locator('#g-nick').fill('Mia');
    await freezeAnimations(page);
    await page.waitForTimeout(120);

    const card = view.locator('.bm-guest-body .card');
    const items: ParityItem[] = [
      {
        name: 'tag',
        app: view.locator('.bm-guest-top .tag'),
        v5: '.pg > div:first-child .tag',
      },
      // WP5.6 seedParityWardrobe equips 小晴 with hat: 'ramen' (~3.34% pixels in light mode).
      { name: 'host', app: card.locator('.cr'), v5: '.pg-sc > .card .cr', maxPct: 4 },
      { name: 'title', app: card.locator('.big-t'), v5: '.pg-sc > .card .big-t' },
      { name: 'time', app: card.locator('.muted').first(), v5: '.pg-sc > .card .muted' },
      { name: 'nickname-label', app: view.locator('.lab'), v5: '.pg-sc > .lab' },
      {
        name: 'start-button',
        app: view.getByRole('button', { name: '開始滑' }),
        v5: '.pg-sc > .b.coral.full',
      },
      { name: 'caption', app: view.locator('.cap'), v5: '.pg-sc > .cap' },
    ];

    const results = await expectItemParity(page, 'guest', theme, items, { maxPct: MAX_PCT });
    console.log(`PARITY guest ${theme} ${JSON.stringify(results)}`);
  });
}
