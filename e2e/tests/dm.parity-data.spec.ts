/**
 * WP3.6: per-item visual parity of 私訊 (`/dm`) against the v5 `dm` screen,
 * light and dark, on the parity-data world (小晴 + 小美's DM with the decided
 * 拉麵職人 plan). Positions may differ; sizes must agree within 1 px and each
 * item must stay within 3 %. Only the text input is masked (the status bar is
 * not part of any item's box, since both sides crop the header below it).
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { expectItemParity, openParityScreen } from '../lib/parity-data';
import type { ParityItem, Rect } from '../lib/parity-data';

const THEMES = ['light', 'dark'] as const;

const MAX_PCT = 3;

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

/** The DM's conversation id on the parity world. */
async function parityDmId(page: Page): Promise<string> {
  await openParityScreen(page, { path: '/meals-home', theme: 'light' });
  const list = await trpcQuery<{ items: { id: string; kind: string }[] }>(
    page,
    'conversations.list',
    { limit: 50 },
  );
  const dm = list.items.find((item) => item.kind === 'dm');
  if (dm === undefined) throw new Error('the parity world has no DM');
  return dm.id;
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

async function boundingBox(locator: Locator): Promise<Rect> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('expected a rendered element');
  return box;
}

/** The text input's box relative to the input bar (masked, like v5's live field). */
async function inputMask(bar: Locator): Promise<Rect> {
  const [barBox, fldBox] = await Promise.all([boundingBox(bar), boundingBox(bar.locator('.fld'))]);
  return {
    x: fldBox.x - barBox.x - 1,
    y: fldBox.y - barBox.y - 1,
    width: fldBox.width + 2,
    height: fldBox.height + 2,
  };
}

async function dmItems(page: Page): Promise<ParityItem[]> {
  const view = page.locator('.ph-view[data-screen="dm"]');
  const inputBar = view.locator('.inputbar');
  return [
    { name: 'header', app: view.locator('header.hd'), v5: 'header.hd' },
    {
      name: 'plan-card',
      app: view.locator('.pg-sc > .card').first(),
      v5: '.pg-sc > .card',
    },
    { name: 'safety-tip', app: view.locator('.tip').first(), v5: '.tip' },
    { name: 'chat', app: view.locator('.chat'), v5: '.chat' },
    {
      name: 'input-bar',
      app: inputBar,
      v5: '.inputbar',
      masks: [await inputMask(inputBar)],
    },
  ];
}

for (const theme of THEMES) {
  test(`dm matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    const id = await parityDmId(page);

    await openParityScreen(page, { path: `/dm?id=${encodeURIComponent(id)}`, theme });
    const view = page.locator('.ph-view[data-screen="dm"]');
    await expect(view.locator('.msg')).toHaveCount(4);
    await expect(view.locator('.tip')).toBeVisible();
    await freezeAnimations(page);
    await page.waitForTimeout(120);

    const results = await expectItemParity(page, 'dm', theme, await dmItems(page), {
      maxPct: MAX_PCT,
    });
    console.log(`PARITY dm ${theme} ${JSON.stringify(results)}`);
  });
}
