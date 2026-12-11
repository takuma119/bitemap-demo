/**
 * WP4.3 meal flow: A builds a meal in 發起約飯, B accepts the invite from 約飯,
 * and an anonymous LINE guest joins through the share link as Kiki. Plus a
 * declined invite and an invalid guest link's dead end.
 *
 * A and B are throwaway accounts (their starter packs also carry mock invites,
 * so the cards are selected by name). Console errors are asserted to be empty
 * except the expected 404 of the invalid guest preview, if Chrome logs it.
 */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { befriend, createMeal, onboardUser, trpcGet } from '../lib/meals';
import { mockMapTiles } from '../lib/mock-tiles';

const A_NAME = 'A小明';
const B_NAME = 'B小華';
const GUEST_NAME = 'Kiki';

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

let contextA: BrowserContext;
let contextB: BrowserContext;
let contextC: BrowserContext;
let pageA: Page;
let pageB: Page;
let pageC: Page;
let errorsA: string[] = [];
let errorsB: string[] = [];
let errorsC: string[] = [];
let aUserId = '';
let bUserId = '';
let mealId = '';
let guestLink = '';

test.describe.serial('meal flow', () => {
  test.beforeAll(async ({ browser }: { browser: Browser }) => {
    contextA = await browser.newContext();
    contextB = await browser.newContext();
    contextC = await browser.newContext();
    pageA = await contextA.newPage();
    pageB = await contextB.newPage();
    pageC = await contextC.newPage();
    errorsA = watchErrors(pageA);
    errorsB = watchErrors(pageB);
    errorsC = watchErrors(pageC);
    await mockMapTiles(pageA);

    aUserId = (await onboardUser(pageA, A_NAME)).userId;
    bUserId = (await onboardUser(pageB, B_NAME)).userId;
    await befriend(pageA, aUserId, bUserId);
  });

  test.afterAll(async () => {
    await contextA.close();
    await contextB.close();
    await contextC.close();
  });

  test('A creates a swipe meal, then invites B and shares a LINE link', async () => {
    test.setTimeout(120_000);
    await pageA.goto('/meal-new');
    await expect(pageA.getByRole('group', { name: '飯局建立流程' })).toBeVisible();

    await pageA.getByRole('button', { name: '校門口' }).click();
    await pageA.getByRole('button', { name: '搜尋及新增餐廳' }).click();
    await expect(pageA).toHaveURL(/\/place-picker/);
    await pageA.getByRole('textbox', { name: '搜尋地點或店家' }).fill('拉麵職人');
    await pageA.locator('.rows .row:visible .tx').filter({ hasText: '拉麵職人' }).first().click();
    await expect(pageA).toHaveURL(/\/meal-new/);
    await expect(pageA.getByText('已選 1 家')).toBeVisible();

    const start = pageA.getByRole('button', { name: '揪起來' });
    await expect(start).toBeEnabled();
    await start.click();

    await expect(pageA).toHaveURL(/\/meal\?id=[^&]+/);
    await pageA.getByRole('button', { name: '邀請成員' }).click();
    await pageA.locator('.modal .row').filter({ hasText: B_NAME }).click();
    await pageA.locator('.modal').getByRole('button', { name: '邀請', exact: true }).click();
    await pageA.getByRole('button', { name: 'LINE 連結' }).click();
    const linkInput = pageA.locator('#bm-share-link');
    await expect(linkInput).toBeVisible();
    await expect.poll(async () => linkInput.inputValue(), { timeout: 15_000 }).toMatch(/\/j\/.+/);

    mealId = new URL(pageA.url()).searchParams.get('id') ?? '';
    expect(mealId.length).toBeGreaterThan(0);
    guestLink = new URL(await linkInput.inputValue()).toString();
    await pageA.getByRole('button', { name: '關閉' }).click();

    const members = pageA.locator('.bm-meal-members');
    await expect(members).toContainText(A_NAME);

    expect(errorsA, 'A console errors').toEqual([]);
  });

  test('B accepts the invite from 約飯 and A sees the join live', async () => {
    test.setTimeout(120_000);
    await pageB.goto('/meals-home');

    const card = pageB.locator('.card.bm-meal-invite').filter({ hasText: `${A_NAME} 邀你` });
    await expect(card).toHaveCount(1, { timeout: 15_000 });
    await card.getByRole('button', { name: '好啊' }).click();

    await expect(pageB).toHaveURL(/\/meal\?id=/);
    const membersB = pageB.locator('.bm-meal-members');
    await expect(membersB).toContainText(A_NAME);
    await expect(membersB).toContainText(B_NAME);

    // No reload on A: the meal.changed event refreshes the member row.
    await expect(pageA.locator('.bm-meal-members')).toContainText(B_NAME, {
      timeout: 15_000,
    });

    await pageA.getByRole('button', { name: '投票', exact: true }).click();
    await expect(pageA.getByText('已投票', { exact: true })).toBeVisible();
    await expect(pageB.getByText('1 票', { exact: false })).toBeVisible({ timeout: 15_000 });

    const meal = await trpcGet<{ title: string }>(pageB, 'meals.get', { id: mealId });
    await pageB.goto('/meals-home');
    await pageB.getByRole('button', { name: '聊天', exact: true }).click();
    await pageB.locator('.rows .row:visible').filter({ hasText: meal.title }).first().click();
    await expect(pageB).toHaveURL(
      (url) => url.pathname === '/meal-chat' && url.searchParams.get('id') === mealId,
    );

    expect(errorsA, 'A console errors').toEqual([]);
    expect(errorsB, 'B console errors').toEqual([]);
  });

  test('an anonymous guest joins the LINE link as Kiki', async () => {
    test.setTimeout(120_000);
    await pageC.goto(guestLink);

    await expect(pageC.getByText(`${A_NAME} 揪你吃`, { exact: false })).toBeVisible();
    await pageC.locator('#g-nick').fill(GUEST_NAME);
    await pageC.getByRole('button', { name: '開始滑' }).click();

    await expect(pageC).toHaveURL(
      (url) => url.pathname === '/choose' && url.searchParams.get('id') === mealId,
    );

    // The server really has the guest, so the only way A can show her is the
    // live update (no reload, no polling).
    const api = await trpcGet<{ members: { name: string }[]; version: number }>(
      pageA,
      'meals.get',
      { id: mealId },
    );
    expect(api.members.map((member) => member.name)).toContain(GUEST_NAME);

    // A's open meal page picks up the third member without a reload.
    await pageA.bringToFront();
    await expect(pageA.locator('.bm-meal-members')).toContainText(GUEST_NAME, {
      timeout: 15_000,
    });

    expect(errorsA, 'A console errors').toEqual([]);
    expect(errorsC, 'C console errors').toEqual([]);
  });

  test('a declined invite card disappears', async () => {
    test.setTimeout(120_000);
    const secondMealId = await createMeal(pageA, {
      meet: { lat: 24.957228, lng: 121.240428, label: '測試點' },
      inviteUserIds: [bUserId],
    });
    expect(secondMealId.length).toBeGreaterThan(0);

    await pageB.goto('/meals-home');
    const declineCard = pageB
      .locator('.card.bm-meal-invite')
      .filter({ hasText: `${A_NAME} 邀你` })
      .filter({ hasText: '測試點' });
    await expect(declineCard).toHaveCount(1, { timeout: 15_000 });
    await declineCard.getByRole('button', { name: '這次不了' }).click();
    await expect(declineCard).toHaveCount(0, { timeout: 15_000 });

    expect(errorsB, 'B console errors').toEqual([]);
  });

  test('an invalid guest link shows the friendly dead end', async () => {
    test.setTimeout(60_000);
    await pageC.goto('/j/definitely-not-a-real-token');

    await expect(pageC.getByText('這個連結已經失效')).toBeVisible();
    await expect(pageC.getByRole('button', { name: '下載／打開 BiteMap' })).toBeVisible();

    // The invalid preview is a batch error (HTTP 207), so Chrome does not log
    // it as a resource failure; if it ever surfaces as a console error it is
    // the only one the page may produce.
    const unexpected = errorsC.filter(
      (error) => !(error.includes('guest.preview') && error.includes('404')),
    );
    expect(unexpected, 'C console errors').toEqual([]);
  });
});
