/**
 * WP4.5 飯局聊天 journeys: a 3-way realtime chat between two users and a LINE
 * guest, the quick replies, and the 我到了 claim (accepted within 150 m,
 * posted as text plus the confirm sheet when too far, and accepted for a guest
 * without a fix).
 *
 * Three throwaway accounts on separate browser contexts keep the spec off every
 * seeded persona. `meet_at` is the first 5-minute multiple at least 20 minutes
 * out, so the arrival window ([meet_at − 30 min, meet_at + 90 min]) is open.
 */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { destination } from '../../packages/shared/src/geo';
import { befriend, createMeal, inviteLinkPath, onboardUser, trpcGet, trpcPost } from '../lib/meals';

const SCHOOL = { lat: 24.957228, lng: 121.240428 } as const;
const MEET_STEP_MS = 5 * 60_000;
const ARRIVAL_LEAD_MS = 20 * 60_000;

interface NearbyOutput {
  items: Array<{ id: string; name: string; lat: number; lng: number }>;
}

interface InvitesForMe {
  items: Array<{ inviteId: string; mealId: string }>;
}

interface MealViewLike {
  id: string;
  conversationId: string;
  state: string;
  place: { id: string; name: string; lat: number; lng: number } | null;
  members: Array<{ ref: string; name: string; me: boolean; kind: 'user' | 'guest' }>;
}

interface Actor {
  context: BrowserContext;
  page: Page;
  errors: string[];
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function open(browser: Browser): Promise<Actor> {
  const context = await browser.newContext();
  await context.grantPermissions(['geolocation']);
  const page = await context.newPage();
  return { context, page, errors: watchErrors(page) };
}

/** The first multiple of 5 minutes at least 20 minutes from now. */
function arrivalMeetAt(now: number = Date.now()): number {
  return Math.ceil((now + ARRIVAL_LEAD_MS) / MEET_STEP_MS) * MEET_STEP_MS;
}

async function firstPlace(page: Page): Promise<NearbyOutput['items'][number]> {
  const nearby = await trpcGet<NearbyOutput>(page, 'places.nearby', {
    ...SCHOOL,
    radiusM: 1500,
    limit: 10,
  });
  const place = nearby.items[0];
  if (place === undefined) throw new Error('the seeded town has no nearby place');
  return place;
}

interface Trio {
  a: Actor;
  b: Actor;
  c: Actor;
  contexts: BrowserContext[];
  mealId: string;
  meal: MealViewLike;
}

/** A decided fixed meal with user A hosting, user B joined, and guest C. */
async function setupTrio(browser: Browser): Promise<Trio> {
  const a = await open(browser);
  const b = await open(browser);
  const c = await open(browser);
  const contexts = [a.context, b.context, c.context];
  try {
    const userA = await onboardUser(a.page, '阿明');
    const userB = await onboardUser(b.page, '小華');
    await befriend(a.page, userA.userId, userB.userId);

    const place = await firstPlace(a.page);
    const mealId = await createMeal(a.page, {
      meetAt: arrivalMeetAt(),
      mode: 'fixed',
      placeId: place.id,
      inviteUserIds: [userB.userId],
      capacity: 3,
    });

    const invites = await trpcGet<InvitesForMe>(b.page, 'meals.invitesForMe', {});
    const invite = invites.items.find((item) => item.mealId === mealId);
    if (invite === undefined) throw new Error('B has no invite for the meal');
    await trpcPost(b.page, 'meals.respondInvite', {
      inviteId: invite.inviteId,
      action: 'accept',
    });

    const path = await inviteLinkPath(a.page, mealId);
    const token = path.split('/').pop() ?? '';
    await c.page.goto(path);
    await trpcPost(c.page, 'guest.join', { token, nickname: '阿客' });

    for (const page of [a.page, b.page, c.page]) {
      await page.goto(`/meal-chat?id=${encodeURIComponent(mealId)}`);
      await expect(page.getByLabel('訊息')).toBeVisible();
    }

    const meal = await trpcGet<MealViewLike>(a.page, 'meals.get', { id: mealId });
    expect(meal.state).toBe('decided');
    return { a, b, c, contexts, mealId, meal };
  } catch (error) {
    await Promise.all(contexts.map((context) => context.close()));
    throw error;
  }
}

function chatBubble(page: Page, text: string) {
  // While my own send is in flight the optimistic row and the event row can
  // both be present for a beat; either one proves the message arrived.
  return page.locator('.chat .msg .bb').filter({ hasText: text }).first();
}

function etaChip(page: Page, name: string) {
  return page.locator('.plan .chips .eta').filter({ hasText: name });
}

async function closeAll(contexts: BrowserContext[]): Promise<void> {
  await Promise.all(contexts.map((context) => context.close()));
}

test('three members chat in realtime, names and quick replies included', async ({ browser }) => {
  test.setTimeout(120_000);
  const trio = await setupTrio(browser);
  const pages = [trio.a.page, trio.b.page, trio.c.page];
  try {
    await trio.a.page.getByLabel('訊息').fill('我先到店裡等');
    await trio.a.page.getByLabel('送出').click();
    await trio.b.page.getByLabel('訊息').fill('我快到了');
    await trio.b.page.getByLabel('送出').click();
    await trio.c.page.getByLabel('訊息').fill('第一次吃這家');
    await trio.c.page.getByLabel('送出').click();

    for (const page of pages) {
      await expect(chatBubble(page, '我先到店裡等')).toBeVisible({ timeout: 2_000 });
      await expect(chatBubble(page, '我快到了')).toBeVisible({ timeout: 2_000 });
      await expect(chatBubble(page, '第一次吃這家')).toBeVisible({ timeout: 2_000 });
    }

    // Every page names the senders: the two users by display name, the guest
    // by nickname, and my own messages as 你.
    await expect(
      trio.b.page.locator('.chat .msg').filter({ hasText: '我先到店裡等' }).first().locator('.n'),
    ).toContainText('阿明');
    await expect(
      trio.c.page.locator('.chat .msg').filter({ hasText: '我先到店裡等' }).first().locator('.n'),
    ).toContainText('阿明');
    await expect(
      trio.b.page.locator('.chat .msg').filter({ hasText: '第一次吃這家' }).first().locator('.n'),
    ).toContainText('阿客');
    await expect(
      trio.c.page.locator('.chat .msg').filter({ hasText: '第一次吃這家' }).first().locator('.n'),
    ).toContainText('你');
    await expect(
      trio.a.page.locator('.chat .msg').filter({ hasText: '我快到了' }).first().locator('.n'),
    ).toContainText('小華');

    // The quick reply posts its own text for everyone.
    await trio.a.page.locator('.sugg .chip').filter({ hasText: '好啊' }).click();
    for (const page of pages) {
      await expect(chatBubble(page, '好啊')).toBeVisible({ timeout: 2_000 });
    }

    expect([...trio.a.errors, ...trio.b.errors, ...trio.c.errors]).toEqual([]);
  } finally {
    await closeAll(trio.contexts);
  }
});

test('我到了 claims arrival within 150 m and falls back to a message when too far', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const trio = await setupTrio(browser);
  const pages = [trio.a.page, trio.b.page, trio.c.page];
  const place = trio.meal.place;
  if (place === null) throw new Error('the fixed meal has no place');
  const point = { lat: place.lat, lng: place.lng };
  try {
    const near = destination(point, 90, 100);
    const far = destination(point, 270, 300);
    await trio.a.context.setGeolocation({
      latitude: near.lat,
      longitude: near.lng,
      accuracy: 10,
    });
    await trio.b.context.setGeolocation({
      latitude: far.lat,
      longitude: far.lng,
      accuracy: 10,
    });

    // A is 100 m away: the claim is accepted, so everyone sees the system line
    // and the leaf chip.
    await trio.a.page.locator('.sugg .chip').filter({ hasText: '我到了' }).click();
    for (const page of pages) {
      await expect(page.locator('.chat .sys.leaf').filter({ hasText: '阿明 到了' })).toBeVisible({
        timeout: 5_000,
      });
      await expect(etaChip(page, '阿明')).toHaveText(/已到/);
    }

    // B is 300 m away: 我到了 is posted as text and the confirm sheet opens.
    await trio.b.page.locator('.sugg .chip').filter({ hasText: '我到了' }).click();
    await expect(chatBubble(trio.b.page, '我到了')).toBeVisible({ timeout: 5_000 });
    const sheet = trio.b.page.getByRole('dialog', { name: '確認到達' });
    await expect(sheet).toBeVisible({ timeout: 5_000 });
    await expect(sheet).toContainText(`定位顯示你還沒到 ${place.name}`);
    await expect(sheet.getByRole('button', { name: '重新定位' })).toBeVisible();
    await sheet.getByRole('button', { name: '好' }).click();
    await expect(sheet).toBeHidden();

    // The guest needs no fix: the claim is accepted directly (and triggers 成局).
    await trio.c.page.locator('.sugg .chip').filter({ hasText: '我到了' }).click();
    for (const page of pages) {
      const cjClose = page.locator('.modal.cj .cj-x');
      if (await cjClose.isVisible().catch(() => false)) {
        await cjClose.click();
      }
      await expect(page.locator('.chat .sys.leaf').filter({ hasText: '阿客 到了' })).toBeVisible({
        timeout: 5_000,
      });
      await expect(etaChip(page, '阿客')).toHaveText(/已到/);
    }

    expect([...trio.a.errors, ...trio.b.errors, ...trio.c.errors]).toEqual([]);
  } finally {
    await closeAll(trio.contexts);
  }
});
