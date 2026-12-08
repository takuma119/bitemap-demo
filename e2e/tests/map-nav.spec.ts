/**
 * WP5.1 `map-nav` journeys:
 * 1. Walking a ~400 m L-shaped fake route updates the turn card past the corner,
 *    decreases 「再走」 distance, and decreases the sheet's remaining minutes.
 * 2. Two users in a decided meal: B navigates and walks closer; A's `/meal-chat`
 *    shows B's 「{n} 分」 chip and the number decreases live.
 * 3. Pressing 結束 removes the MapLibre route layer/source and navigates back.
 */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { destination } from '../../packages/shared/src/geo';
import { befriend, createMeal, onboardUser, trpcGet, trpcPost } from '../lib/meals';

const SCHOOL = { lat: 24.957228, lng: 121.240428 } as const;
const MEET_STEP_MS = 5 * 60_000;
const ARRIVAL_LEAD_MS = 20 * 60_000;

interface NearbyOutput {
  items: Array<{ id: string; name: string; lat: number; lng: number }>;
}

interface InvitesForMe {
  items: Array<{ inviteId: string; mealId: string }>;
}

interface NavRouteResult {
  coords: Array<{ lat: number; lng: number }>;
  distanceM: number;
  durationS: number;
  steps: Array<{ textZh: string; location: { lat: number; lng: number } }>;
  fallback: boolean;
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

function arrivalMeetAt(now: number = Date.now()): number {
  return Math.ceil((now + ARRIVAL_LEAD_MS) / MEET_STEP_MS) * MEET_STEP_MS;
}

function lerp(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
  t: number,
): { lat: number; lng: number } {
  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
  };
}

function parseLeadingInt(text: string | null): number {
  const match = /\d+/.exec(text ?? '');
  if (match === null) throw new Error(`expected integer in ${JSON.stringify(text)}`);
  return Number(match[0]);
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

test('walk L-route updates turn card, distance, minutes, and 結束 clears route', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const actor = await open(browser);
  try {
    await onboardUser(actor.page, '導航小明');
    const place = await firstPlace(actor.page);

    // Start ~400 m southwest of the place so the fake L-route has two legs.
    const start = destination(place, 225, 420);
    await actor.context.setGeolocation({ latitude: start.lat, longitude: start.lng, accuracy: 10 });

    const route = await trpcGet<NavRouteResult>(actor.page, 'nav.route', {
      from: start,
      to: { lat: place.lat, lng: place.lng },
      placeId: place.id,
      placeName: place.name,
    });
    expect(route.coords.length).toBeGreaterThanOrEqual(3);
    const p0 = route.coords[0]!;
    const corner = route.coords[1]!;
    const dest = route.coords[route.coords.length - 1]!;

    // Navigate from home so 結束 has history to return to.
    await actor.page.goto('/', { waitUntil: 'load' });
    await actor.page.goto(`/map-nav?id=${encodeURIComponent(place.id)}`, { waitUntil: 'load' });

    const title = actor.page.getByTestId('nav-turn-title');
    const sub = actor.page.getByTestId('nav-turn-sub');
    const summary = actor.page.getByTestId('nav-sheet-summary');

    await expect(title).not.toHaveText('規劃路線中…', { timeout: 15_000 });
    const firstTitle = await title.textContent();
    const firstSub = await sub.textContent();
    const firstMin = parseLeadingInt(await summary.locator('b').textContent());

    // Route source should be present on the persistent MapLibre map.
    const hasRouteBefore = await actor.page.evaluate(() => {
      const m = (window as { __bmMap?: { getSource(id: string): unknown } }).__bmMap;
      return m?.getSource('bm-nav-route-src') !== undefined;
    });
    expect(hasRouteBefore).toBe(true);

    // Step 1: halfway along the first leg → 「再走」 distance decreases.
    const midLeg1 = lerp(p0, corner, 0.55);
    await actor.context.setGeolocation({
      latitude: midLeg1.lat,
      longitude: midLeg1.lng,
      accuracy: 10,
    });
    await expect
      .poll(async () => parseLeadingInt(await sub.textContent()), { timeout: 10_000 })
      .toBeLessThan(parseLeadingInt(firstSub));

    // Step 2: past the corner onto the second leg → turn card advances to next step
    // and sheet remaining minutes decrease.
    const midLeg2 = lerp(corner, dest, 0.65);
    await actor.context.setGeolocation({
      latitude: midLeg2.lat,
      longitude: midLeg2.lng,
      accuracy: 10,
    });
    await expect(title).not.toHaveText(firstTitle ?? '', { timeout: 10_000 });
    await expect
      .poll(async () => parseLeadingInt(await summary.locator('b').textContent()), {
        timeout: 10_000,
      })
      .toBeLessThan(firstMin);

    // 結束 clears the route layer/source and returns.
    await actor.page.getByRole('button', { name: '結束' }).click();
    await expect(actor.page).not.toHaveURL(/\/map-nav/, { timeout: 10_000 });
    const hasRouteAfter = await actor.page.evaluate(() => {
      const m = (window as { __bmMap?: { getSource(id: string): unknown } }).__bmMap;
      return m?.getSource('bm-nav-route-src') !== undefined;
    });
    expect(hasRouteAfter).toBe(false);
    expect(actor.errors).toEqual([]);
  } finally {
    await actor.context.close();
  }
});

test('meal member ETA chip updates live as teammate navigates closer', async ({ browser }) => {
  test.setTimeout(60_000);
  const a = await open(browser);
  const b = await open(browser);
  try {
    const userA = await onboardUser(a.page, '等飯阿甲');
    const userB = await onboardUser(b.page, '走路阿乙');
    await befriend(a.page, userA.userId, userB.userId);

    const place = await firstPlace(a.page);
    const mealId = await createMeal(a.page, {
      mode: 'fixed',
      placeId: place.id,
      meetAt: arrivalMeetAt(),
      inviteUserIds: [userB.userId],
    });

    const invites = await trpcGet<InvitesForMe>(b.page, 'meals.invitesForMe', {});
    const invite = invites.items.find((item) => item.mealId === mealId);
    if (invite === undefined) throw new Error('invitee did not receive the meal invite');
    await trpcPost(b.page, 'meals.respondInvite', {
      inviteId: invite.inviteId,
      action: 'accept',
    });

    // User A opens meal-chat.
    await a.page.goto(`/meal-chat?id=${encodeURIComponent(mealId)}`, { waitUntil: 'load' });
    const bChip = a.page.locator('.eta', { hasText: '走路阿乙' });
    await expect(bChip).toBeVisible({ timeout: 15_000 });

    // User B starts ~650 m away and opens `/map-nav?meal=`.
    const startB = destination(place, 225, 650);
    await b.context.setGeolocation({ latitude: startB.lat, longitude: startB.lng, accuracy: 10 });
    await b.page.goto(`/map-nav?meal=${encodeURIComponent(mealId)}`, { waitUntil: 'load' });
    await expect(b.page.getByTestId('nav-turn-title')).not.toHaveText('規劃路線中…', {
      timeout: 15_000,
    });

    // A's meal-chat shows B's initial 「{n} 分」 chip.
    await expect(bChip).toContainText(/\d+ 分/, { timeout: 15_000 });
    const initialEtaMin = parseLeadingInt(await bChip.textContent());

    // Wait past the 15 s setEta throttle, then move B much closer (~120 m away).
    await b.page.waitForTimeout(15_500);
    const closerB = destination(place, 225, 120);
    await b.context.setGeolocation({
      latitude: closerB.lat,
      longitude: closerB.lng,
      accuracy: 10,
    });

    await expect
      .poll(async () => parseLeadingInt(await bChip.textContent()), { timeout: 15_000 })
      .toBeLessThan(initialEtaMin);

    expect(a.errors).toEqual([]);
    expect(b.errors).toEqual([]);
  } finally {
    await Promise.all([a.context.close(), b.context.close()]);
  }
});
