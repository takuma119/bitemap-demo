/**
 * WP4.4 deck journeys: pointer and real-touch gestures with the fly/snap
 * timings, the tie that lands every phone on the synced roulette with the same
 * winner and result instant, the unanimous deck-win, and a LINE guest swiping.
 *
 * Three throwaway accounts (A hosts; B and C are friends of A) keep the spec
 * off every seeded persona. `workers=1` for the run keeps it to ≤ 3 contexts.
 */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { befriend, createMeal, inviteLinkPath, onboardUser, trpcGet, trpcPost } from '../lib/meals';

interface DeckCard {
  placeId: string;
  name: string;
  position: number;
}

interface DeckView {
  round: number;
  cards: DeckCard[];
  mySwipes: Array<{ placeId: string; liked: boolean }>;
  taught: boolean;
}

interface MealDecisionView {
  decision: {
    kind: string;
    placeId: string;
    roulette: { tied: string[]; winnerId: string } | null;
  } | null;
}

interface InvitesForMe {
  items: Array<{ inviteId: string; mealId: string }>;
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

const contexts: BrowserContext[] = [];

/** Opens a fresh, console-watched context. */
async function open(
  browser: Browser,
  opts: { hasTouch?: boolean } = {},
): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await browser.newContext(opts);
  contexts.push(context);
  const page = await context.newPage();
  return { context, page, errors: watchErrors(page) };
}

async function acceptInvite(page: Page, mealId: string): Promise<void> {
  const invites = await trpcGet<InvitesForMe>(page, 'meals.invitesForMe', {});
  const invite = invites.items.find((item) => item.mealId === mealId);
  if (invite === undefined) throw new Error(`no pending invite for ${mealId}`);
  await trpcPost(page, 'meals.respondInvite', { inviteId: invite.inviteId, action: 'accept' });
}

function frontCard(page: Page) {
  return page.locator('.deck > .dk.front:not([data-flying])').first();
}

async function frontPlaceId(page: Page): Promise<string | null> {
  return frontCard(page)
    .getAttribute('data-place-id', { timeout: 1_000 })
    .catch(() => null);
}

/** A mouse drag across the front card; returns the release instant. */
async function dragMouse(page: Page, dx: number): Promise<number> {
  const card = frontCard(page);
  const box = await card.boundingBox();
  if (box === null) throw new Error('the front card is not on screen');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 10 });
  await page.mouse.up();
  return Date.now();
}

/** A real touch drag through CDP; returns the release instant. */
async function dragTouch(page: Page, dx: number): Promise<number> {
  const card = frontCard(page);
  const box = await card.boundingBox();
  if (box === null) throw new Error('the front card is not on screen');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    points: Array<{ x: number; y: number }>,
  ): Promise<unknown> => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ x, y }]);
  for (let step = 1; step <= 8; step += 1) {
    await touch('touchMove', [{ x: x + (dx * step) / 8, y }]);
  }
  await touch('touchEnd', []);
  await cdp.detach();
  return Date.now();
}

async function waitNextCard(page: Page, previous: string): Promise<number> {
  const started = Date.now();
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const current = await frontPlaceId(page);
    if (current !== previous) return Date.now() - started;
    await page.waitForTimeout(10);
  }
  throw new Error('the next card never stepped forward');
}

/**
 * Measures the release→next-card gap and the flying ghost's translateX from
 * inside the page, where the pointerup instant is observable. Playwright's
 * `mouse.up` command can return ~100 ms after the page handled the event, so
 * an outside Date.now() would under-count the 280 ms step.
 */
async function measureFly(
  page: Page,
  previous: string,
): Promise<{ delay: number; translateX: number }> {
  return page.evaluate(
    (oldId) =>
      new Promise<{ delay: number; translateX: number }>((resolve) => {
        let released = 0;
        let delay = -1;
        // The fly's end state is an inline `translateX(±520px)` the app sets on
        // the flying element for the whole transition, so reading it does not
        // depend on catching a frame mid-transition.
        let inlineX = -1;
        // Fallback for an app that only animates through CSS: the largest
        // |m41| seen on any sampled frame, including the last before removal.
        let computedX = -1;
        let sawFlying = false;
        let flyingGone = false;
        globalThis.addEventListener(
          'pointerup',
          () => {
            released = performance.now();
          },
          { capture: true, once: true },
        );
        const finish = (): void => {
          const translateX =
            Math.abs(inlineX) >= 500 ? inlineX : computedX >= 0 ? computedX : inlineX;
          resolve({ delay, translateX });
        };
        const started = performance.now();
        const tick = (): void => {
          const now = performance.now();
          const front = document.querySelector('.deck > .dk.front:not([data-flying])');
          const id = front?.getAttribute('data-place-id') ?? null;
          if (released !== 0) {
            const flying = document.querySelector<HTMLElement>('[data-flying]');
            if (flying === null) {
              if (sawFlying) flyingGone = true;
            } else {
              sawFlying = true;
              const match = /translateX\(\s*(-?[\d.]+)px\s*\)/.exec(flying.style.transform);
              if (match !== null) {
                const value = Number(match[1]);
                if (Math.abs(value) > Math.abs(inlineX)) inlineX = value;
              }
              const computed = getComputedStyle(flying).transform;
              if (computed !== 'none') {
                const m41 = new DOMMatrixReadOnly(computed).m41;
                if (Math.abs(m41) > Math.abs(computedX)) computedX = m41;
              }
            }
          }
          if (delay < 0 && released !== 0 && front !== null && id !== oldId) {
            delay = now - released;
          }
          // Keep sampling every frame: under load a stalled rAF callback can
          // land before React commits the next card, or after the 320 ms mark.
          const haveFly = Math.abs(inlineX) >= 500 || (flyingGone && computedX >= 0);
          if (delay >= 0 && haveFly) {
            finish();
            return;
          }
          if (now - started > 3_000) {
            finish();
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    previous,
  );
}

async function waitFlyingGone(page: Page): Promise<void> {
  await expect(page.locator('[data-flying]')).toHaveCount(0, { timeout: 3_000 });
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(480);
  await waitFlyingGone(page);
}

/** Swipes the current front card and waits for the deck to move on. */
async function swipe(page: Page, dx: number): Promise<void> {
  const previous = await frontPlaceId(page);
  if (previous === null) throw new Error('no front card to swipe');
  await dragMouse(page, dx);
  await waitNextCard(page, previous);
  await settle(page);
}

async function swipeAll(page: Page, likes: ReadonlySet<number>, cards: DeckCard[]): Promise<void> {
  for (let index = 0; index < cards.length; index += 1) {
    const expected = cards[index]?.placeId;
    await expect.poll(() => frontPlaceId(page), { timeout: 5_000 }).toBe(expected ?? null);
    await swipe(page, likes.has(index) ? 110 : -110);
  }
}

function resultAtAttribute(page: Page): Promise<string | null> {
  return page
    .locator('.ph-view[data-screen="roulette"] [data-phase="result"]')
    .getAttribute('data-result-at', { timeout: 15_000 });
}

function nextLunchMeetAt(now: number = Date.now()): number {
  const TAIPEI_OFFSET_MS = 8 * 60 * 60_000;
  const DAY_MS = 24 * 60 * 60_000;
  const taipeiDayStart = Math.floor((now + TAIPEI_OFFSET_MS) / DAY_MS) * DAY_MS - TAIPEI_OFFSET_MS;
  const todayLunch = taipeiDayStart + (12 * 60 + 30) * 60_000;
  return todayLunch - now >= 30 * 60_000 ? todayLunch : todayLunch + DAY_MS;
}

test.describe('meal deck', () => {
  test('pointer and touch gestures store swipes with the fly timings', async ({ browser }) => {
    test.setTimeout(90_000);
    const a = await open(browser, { hasTouch: true });
    const b = await open(browser);
    const errors = [...a.errors, ...b.errors];
    try {
      const userA = await onboardUser(a.page, '撲克A');
      const userB = await onboardUser(b.page, '撲克B');
      await befriend(a.page, userA.userId, userB.userId);
      const mealId = await createMeal(a.page, {
        inviteUserIds: [userB.userId],
        meetAt: nextLunchMeetAt(),
      });
      await acceptInvite(b.page, mealId);
      await expect
        .poll(
          async () =>
            (
              await trpcGet<{ members: Array<{ me: boolean; kind: string }> }>(
                b.page,
                'meals.get',
                { id: mealId },
              )
            ).members.length,
          { timeout: 5_000 },
        )
        .toBe(2);

      await a.page.goto(`/choose?id=${encodeURIComponent(mealId)}`);
      await expect(frontCard(a.page)).toBeVisible();
      const deck = await trpcGet<DeckView>(a.page, 'meals.deck', { id: mealId });
      const first = deck.cards[0];
      const second = deck.cards[1];
      const third = deck.cards[2];
      if (first === undefined || second === undefined || third === undefined) {
        throw new Error('the deck needs three cards');
      }
      expect(deck.mySwipes).toHaveLength(0);

      // +80 px snaps back and stores nothing.
      await dragMouse(a.page, 80);
      await a.page.waitForTimeout(400);
      expect((await trpcGet<DeckView>(a.page, 'meals.deck', { id: mealId })).mySwipes).toHaveLength(
        0,
      );

      // +100 px flies off: the ghost reaches ±520 px after 320 ms and the next
      // card appears around 280 ms after release.
      const measurement = measureFly(a.page, first.placeId);
      await dragMouse(a.page, 100);
      const { delay, translateX } = await measurement;
      // The step is DECK_NEXT_MS (280 ms); the upper bound leaves room for
      // the software rasterizer's commit under load.
      expect(delay, 'next card appears').toBeGreaterThanOrEqual(220);
      expect(delay, 'next card appears').toBeLessThanOrEqual(420);
      expect(Math.abs(translateX), 'fly reaches 520 px').toBeGreaterThanOrEqual(500);
      await expect
        .poll(
          async () =>
            (await trpcGet<DeckView>(a.page, 'meals.deck', { id: mealId })).mySwipes.find(
              (entry) => entry.placeId === first.placeId,
            )?.liked ?? null,
          { timeout: 5_000 },
        )
        .toBe(true);
      await settle(a.page);

      // -100 px stores a dislike for the second card.
      await swipe(a.page, -100);
      await expect
        .poll(
          async () =>
            (await trpcGet<DeckView>(a.page, 'meals.deck', { id: mealId })).mySwipes.find(
              (entry) => entry.placeId === second.placeId,
            )?.liked ?? null,
          { timeout: 5_000 },
        )
        .toBe(false);

      // A real touch drag stores the third.
      await dragTouch(a.page, 110);
      await waitNextCard(a.page, third.placeId);
      await expect
        .poll(
          async () =>
            (await trpcGet<DeckView>(a.page, 'meals.deck', { id: mealId })).mySwipes.find(
              (entry) => entry.placeId === third.placeId,
            )?.liked ?? null,
          { timeout: 5_000 },
        )
        .toBe(true);

      expect(errors).toEqual([]);
    } finally {
      await Promise.all(contexts.splice(0).map((context) => context.close()));
    }
  });

  test('a tie sends every phone to the same roulette winner at the same moment', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const a = await open(browser);
    const b = await open(browser);
    const c = await open(browser);
    const errors = [...a.errors, ...b.errors, ...c.errors];
    try {
      const userA = await onboardUser(a.page, '轉盤A');
      const userB = await onboardUser(b.page, '轉盤B');
      const userC = await onboardUser(c.page, '轉盤C');
      await befriend(a.page, userA.userId, userB.userId);
      await befriend(a.page, userA.userId, userC.userId);
      const mealId = await createMeal(a.page, {
        inviteUserIds: [userB.userId, userC.userId],
        meetAt: nextLunchMeetAt(),
      });
      await acceptInvite(b.page, mealId);
      await acceptInvite(c.page, mealId);

      for (const page of [a.page, b.page, c.page]) {
        await page.goto(`/choose?id=${encodeURIComponent(mealId)}`);
      }
      await expect(frontCard(a.page)).toBeVisible();
      const deck = await trpcGet<DeckView>(a.page, 'meals.deck', { id: mealId });
      expect(deck.cards).toHaveLength(6);

      const likeFirstTwo = new Set([0, 1]);
      await swipeAll(a.page, likeFirstTwo, deck.cards);
      await swipeAll(b.page, likeFirstTwo, deck.cards);
      await swipeAll(c.page, new Set(), deck.cards);

      const pages = [a.page, b.page, c.page];
      for (const page of pages) {
        await expect(page).toHaveURL(/\/roulette\?id=/, { timeout: 20_000 });
        await expect(page.locator('[data-phase="result"]')).toBeVisible({ timeout: 20_000 });
      }

      const winners = await Promise.all(
        pages.map((page) => page.locator('[data-phase="result"]').getAttribute('data-winner')),
      );
      expect(new Set(winners).size).toBe(1);
      const view = await trpcGet<MealDecisionView>(a.page, 'meals.get', { id: mealId });
      expect(view.decision?.kind).toBe('roulette');
      expect(winners[0]).toBe(view.decision?.roulette?.winnerId ?? '');

      const resultAts = (await Promise.all(pages.map((page) => resultAtAttribute(page)))).map(
        (value) => Number(value),
      );
      expect(resultAts.every((value) => Number.isFinite(value))).toBe(true);
      expect(Math.max(...resultAts) - Math.min(...resultAts)).toBeLessThanOrEqual(500);

      // 再看一次 replays locally and the winner stays the server's.
      const winner = winners[0];
      const firstPage = pages[0];
      if (firstPage === undefined) throw new Error('the first page is missing');
      await firstPage.getByText('再看一次').click();
      await expect(firstPage.locator('[data-phase="result"]')).toBeVisible({ timeout: 20_000 });
      expect(await firstPage.locator('[data-phase="result"]').getAttribute('data-winner')).toBe(
        winner,
      );

      expect(errors).toEqual([]);
    } finally {
      await Promise.all(contexts.splice(0).map((context) => context.close()));
    }
  });

  test('unanimous sends every phone to deck-win with the same place', async ({ browser }) => {
    test.setTimeout(120_000);
    const a = await open(browser);
    const b = await open(browser);
    const c = await open(browser);
    const errors = [...a.errors, ...b.errors, ...c.errors];
    try {
      const userA = await onboardUser(a.page, '全員A');
      const userB = await onboardUser(b.page, '全員B');
      const userC = await onboardUser(c.page, '全員C');
      await befriend(a.page, userA.userId, userB.userId);
      await befriend(a.page, userA.userId, userC.userId);
      const mealId = await createMeal(a.page, {
        inviteUserIds: [userB.userId, userC.userId],
        meetAt: nextLunchMeetAt(),
      });
      await acceptInvite(b.page, mealId);
      await acceptInvite(c.page, mealId);

      for (const page of [a.page, b.page, c.page]) {
        await page.goto(`/choose?id=${encodeURIComponent(mealId)}`);
      }
      await expect(frontCard(a.page)).toBeVisible();
      const deck = await trpcGet<DeckView>(a.page, 'meals.deck', { id: mealId });
      const winner = deck.cards[2];
      if (winner === undefined) throw new Error('the deck needs a third card');

      const onlyThird = new Set([2]);
      await swipeAll(a.page, onlyThird, deck.cards);
      await swipeAll(b.page, onlyThird, deck.cards);
      await swipeAll(c.page, onlyThird, deck.cards);

      for (const page of [a.page, b.page, c.page]) {
        await expect(page).toHaveURL(/\/deck-win\?id=/, { timeout: 20_000 });
        await expect(page.getByText('全員想吃！')).toBeVisible({ timeout: 10_000 });
        await expect(page.getByText(`就吃 ${winner.name}！`)).toBeVisible({ timeout: 10_000 });
      }

      expect(errors).toEqual([]);
    } finally {
      await Promise.all(contexts.splice(0).map((context) => context.close()));
    }
  });

  test('a LINE guest can open the deck and swipe one card', async ({ browser }) => {
    test.setTimeout(90_000);
    const host = await open(browser);
    const guest = await open(browser);
    const errors = [...host.errors, ...guest.errors];
    try {
      await onboardUser(host.page, '訪客主揪');
      const mealId = await createMeal(host.page, { capacity: 4, meetAt: nextLunchMeetAt() });
      const path = await inviteLinkPath(host.page, mealId);
      const token = path.split('/').pop() ?? '';
      expect(token.length).toBeGreaterThan(0);

      await guest.page.goto(path);
      await trpcPost(guest.page, 'guest.join', { token, nickname: '小訪客' });
      await guest.page.goto(`/choose?id=${encodeURIComponent(mealId)}`);
      await expect(frontCard(guest.page)).toBeVisible();

      const deck = await trpcGet<DeckView>(guest.page, 'meals.deck', { id: mealId });
      const first = deck.cards[0];
      if (first === undefined) throw new Error('the guest deck is empty');
      expect(deck.taught).toBe(false);

      await swipe(guest.page, 110);
      await expect
        .poll(
          async () => (await trpcGet<DeckView>(guest.page, 'meals.deck', { id: mealId })).mySwipes,
          { timeout: 5_000 },
        )
        .toHaveLength(1);

      expect(errors).toEqual([]);
    } finally {
      await Promise.all(contexts.splice(0).map((context) => context.close()));
    }
  });
});
