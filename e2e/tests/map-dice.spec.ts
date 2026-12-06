/**
 * WP2.6 dice, night sheet and away sheet journeys. The dice pool assertions
 * read the procedure's own response rather than hard-coded mock names.
 */
import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

const NOON = new Date('2026-12-07T12:08:00+08:00');
const NIGHT = new Date('2026-12-07T23:30:00+08:00');
// 校門口, where the mock world's places are.
const SCHOOL = { latitude: 24.957228, longitude: 121.240428 };
const TAIPEI = { latitude: 25.033, longitude: 121.5654 };

interface TrpcEnvelope<T> {
  result?: { data?: T };
}

interface PlaceSummaryLike {
  id: string;
  name: string;
  open: boolean | null;
  walkMin: number;
  closesAt: string | null;
  distanceM: number;
}

interface DiceOutputLike {
  place: PlaceSummaryLike | null;
  poolSize: number;
  widened: boolean;
}

interface NearbyOutputLike {
  items: PlaceSummaryLike[];
  nextCursor: string | null;
}

interface DiceCall {
  input: Record<string, unknown>;
  output: DiceOutputLike;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

/** The `input` of a tRPC query URL, batched or not. */
function inputFromUrl(url: string): Record<string, unknown> {
  const raw = new URL(url).searchParams.get('input');
  if (raw === null) return {};
  const parsed: unknown = JSON.parse(raw);
  if (parsed === null || typeof parsed !== 'object') return {};
  if ('0' in parsed) {
    const first = (parsed as Record<string, unknown>)['0'];
    if (first !== null && typeof first === 'object' && 'json' in first) {
      return ((first as Record<string, unknown>).json as Record<string, unknown>) ?? {};
    }
    return (first as Record<string, unknown>) ?? {};
  }
  return parsed as Record<string, unknown>;
}

/** A single procedure's `result.data`, batched or not. */
function dataOf(body: unknown): unknown {
  if (Array.isArray(body)) {
    for (const entry of body) {
      const data = dataOf(entry);
      if (data !== undefined) return data;
    }
    return undefined;
  }
  if (body !== null && typeof body === 'object') {
    const envelope = body as TrpcEnvelope<unknown>;
    return envelope.result?.data;
  }
  return undefined;
}

/** Pass through the real dice request while recording its input and output. */
async function recordDice(page: Page, calls: DiceCall[]): Promise<void> {
  await page.route('**/api/trpc/places.dice**', async (route: Route) => {
    const input = inputFromUrl(route.request().url());
    const response = await route.fetch();
    const raw = await response.text();
    const body: unknown = JSON.parse(raw) as unknown;
    const output = dataOf(body) as DiceOutputLike | undefined;
    if (output !== undefined) calls.push({ input, output });
    await route.fulfill({ response, body: raw });
  });
}

async function trpcGet<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const response = await page.request.get(`/api/trpc/${path}${query}`);
  expect(response.ok(), `${path} HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as TrpcEnvelope<T>;
  if (body.result?.data === undefined) throw new Error(`${path} returned no result data`);
  return body.result.data;
}

async function trpcPost(page: Page, path: string, input: unknown): Promise<unknown> {
  const response = await page.evaluate(
    async ({ path, input }) => {
      const result = await fetch(`/api/trpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      return { status: result.status, body: (await result.json()) as unknown };
    },
    { path, input },
  );
  expect(response.status, `POST ${path}`).toBe(200);
  return response.body;
}

/** OTP sign-up plus the onboarding mutations, as me-account.spec.ts does. */
async function onboardFreshUser(page: Page, phone: string, name: string): Promise<string> {
  await page.goto('/');
  await trpcPost(page, 'auth.requestOtp', { phone });

  const dev = await page.evaluate(async (phone) => {
    const result = await fetch(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
    return (await result.json()) as { code?: string };
  }, phone);
  expect(dev.code).toMatch(/^\d{6}$/);

  await trpcPost(page, 'auth.verifyOtp', { phone, code: dev.code });
  const session = await trpcGet<{ userId: string; onboardingDone: boolean }>(page, 'auth.session');
  expect(session.onboardingDone).toBe(false);

  await trpcPost(page, 'me.setCreature', { displayName: name, species: 'pig', colour: 'orig' });
  await trpcPost(page, 'me.setTaste', { tags: [], budgetBand: 'any' });
  await trpcPost(page, 'me.setVisibility', { mode: 'anon' });
  await trpcPost(page, 'me.completeOnboarding', null);
  return session.userId;
}

/** Minutes from now until a `HH:MM` close label, as the night sheet orders. */
function closeDistance(place: PlaceSummaryLike, nowMinute: number): number {
  if (place.closesAt === null) return Number.POSITIVE_INFINITY;
  const [hours, minutes] = place.closesAt.split(':').map(Number);
  const delta = ((hours ?? 0) * 60 + (minutes ?? 0) - nowMinute + 1440) % 1440;
  return delta === 0 ? 1440 : delta;
}

test('the dice picks an open place within 10 minutes and rerolls exclude it', async ({ page }) => {
  const errors = watchErrors(page);
  const calls: DiceCall[] = [];
  await mockMapTiles(page);
  await recordDice(page, calls);
  await page.clock.setFixedTime(NOON);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ ...SCHOOL, accuracy: 10 });

  await page.goto('/');
  const diceButton = page.getByRole('button', { name: '今天吃什麼' });
  await expect(diceButton).toBeVisible({ timeout: 15_000 });
  await diceButton.click();

  const card = page.locator('.bm-dice-card');
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => calls.length, { timeout: 10_000 }).toBeGreaterThan(0);

  const first = calls[0]?.output.place;
  expect(first).not.toBeNull();
  expect(first?.open).toBe(true);
  expect(first?.walkMin ?? 99).toBeLessThanOrEqual(10);
  const cardText = (await card.textContent()) ?? '';
  const walk = Number(/步行 (\d+) 分/.exec(cardText)?.[1] ?? NaN);
  expect(walk).toBeLessThanOrEqual(10);
  expect(cardText).toContain('營業中');
  expect(cardText).toContain('就決定是這家！');

  await page.getByRole('button', { name: '再抽一次' }).click();
  await expect.poll(() => calls.length, { timeout: 10_000 }).toBeGreaterThan(1);
  const second = calls[1];
  expect(second?.input.exclude).toContain(first?.id);
  expect(second?.output.place).not.toBeNull();
  expect(second?.output.place?.name).not.toBe(first?.name);

  await expect(card.locator('.card b')).not.toHaveText(first?.name ?? '');
  expect(errors).toEqual([]);
});

test('reduced motion shows the card at once and the ring only lands on the winner', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const calls: DiceCall[] = [];
  await mockMapTiles(page);
  await recordDice(page, calls);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(NOON);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ ...SCHOOL, accuracy: 10 });

  await page.addInitScript(() => {
    const trail: Array<{ key: string; win: boolean }> = [];
    (window as unknown as { __spotTrail: typeof trail }).__spotTrail = trail;
    const record = (): void => {
      for (const element of document.querySelectorAll<HTMLElement>('.spot')) {
        if (element.hidden) continue;
        const key = `${element.style.left}|${element.style.top}`;
        if (element.style.left === '' && element.style.top === '') continue;
        trail.push({ key, win: element.classList.contains('win') });
      }
    };
    const observer = new MutationObserver(record);
    // `addInitScript` runs before `<html>` exists; a Document target always does.
    observer.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden'],
    });
  });

  await page.goto('/');
  await expect(page.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 15_000 });
  const diceButton = page.getByRole('button', { name: '今天吃什麼' });
  await expect(diceButton).toBeVisible({ timeout: 15_000 });

  const responseSeen = page.waitForResponse((response) =>
    response.url().includes('/api/trpc/places.dice'),
  );
  await diceButton.click();
  await responseSeen;
  const resolvedAt = Date.now();
  const card = page.locator('.bm-dice-card');
  await expect(card).toBeVisible({ timeout: 2_000 });
  expect(Date.now() - resolvedAt).toBeLessThanOrEqual(300);

  const trail = await page.evaluate(
    () => (window as unknown as { __spotTrail: Array<{ key: string; win: boolean }> }).__spotTrail,
  );
  expect(trail.length).toBeGreaterThan(0);
  const firstKey = trail[0]?.key;
  expect(trail.every((entry) => entry.key === firstKey)).toBe(true);
  expect(trail.some((entry) => entry.win)).toBe(true);
  expect(calls.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('normal motion waits for the v5 hop before showing the card', async ({ page }) => {
  const errors = watchErrors(page);
  await mockMapTiles(page);
  await page.clock.setFixedTime(NOON);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ ...SCHOOL, accuracy: 10 });

  await page.goto('/');
  const diceButton = page.getByRole('button', { name: '今天吃什麼' });
  await expect(diceButton).toBeVisible({ timeout: 15_000 });
  const openedAt = Date.now();
  await diceButton.click();
  await expect(page.locator('.bm-dice-card')).toBeVisible({ timeout: 10_000 });
  expect(Date.now() - openedAt).toBeGreaterThanOrEqual(2_000);
  expect(errors).toEqual([]);
});

test('the night sheet lists open places latest-closing first and opens map-place', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await mockMapTiles(page);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ ...SCHOOL, accuracy: 10 });

  const name = '小晴';
  await onboardFreshUser(page, '0912 555 601', name);
  await page.clock.setFixedTime(NIGHT);

  await page.goto('/');
  await expect(page.locator('[data-map-mode="night"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.ng-pill')).toContainText('23:30 · 宵夜');

  const nearby = await trpcGet<NearbyOutputLike>(page, 'places.nearby', {
    lat: SCHOOL.latitude,
    lng: SCHOOL.longitude,
    radiusM: 1500,
    openNow: true,
    limit: 50,
  });
  expect(nearby.items.length).toBeGreaterThan(0);
  expect(nearby.items.every((place) => place.open === true)).toBe(true);
  const expected = [...nearby.items].sort((a, b) => {
    const closeDelta = closeDistance(b, 23 * 60 + 30) - closeDistance(a, 23 * 60 + 30);
    if (closeDelta !== 0) return closeDelta;
    if (a.distanceM !== b.distanceM) return a.distanceM - b.distanceM;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const rows = page.locator('.bm-night-scroll .row');
  await expect(rows.first()).toBeVisible({ timeout: 15_000 });
  const rowNames = await page.locator('.bm-night-scroll .row .tx > b').allTextContents();
  expect(rowNames).toEqual(expected.map((place) => place.name));

  await expect(page.locator('.name-pill', { hasText: '· Zz' })).toHaveText(`${name} · Zz`);

  await rows.first().click();
  await expect(page).toHaveURL(/\/map-place\?id=/);
  expect(errors).toEqual([]);
});

test('the away sheet shows the town count and its dice uses the town centre', async ({ page }) => {
  const errors = watchErrors(page);
  const calls: DiceCall[] = [];
  await mockMapTiles(page);
  await recordDice(page, calls);
  await page.clock.setFixedTime(NOON);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ ...TAIPEI, accuracy: 10 });

  const forMap = await trpcGet<{
    town: { id: string; centerLat: number; centerLng: number } | null;
    items: { id: string; name: string }[];
  }>(page, 'places.forMap', {
    lat: TAIPEI.latitude,
    lng: TAIPEI.longitude,
    limit: 200,
  });
  const town = forMap.town;
  expect(town).not.toBeNull();

  await page.goto('/');
  await expect(page.locator('[data-map-mode="away"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('你不在附近・先逛逛中原')).toBeVisible();
  await expect(page.locator('.aw-count b')).not.toHaveText('');

  await page.getByRole('button', { name: '今天吃什麼' }).click();
  await expect(page.locator('.bm-dice-card')).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => calls.length, { timeout: 10_000 }).toBeGreaterThan(0);

  const input = calls[0]?.input;
  expect(input?.lat).toBeCloseTo(town?.centerLat ?? NaN, 6);
  expect(input?.lng).toBeCloseTo(town?.centerLng ?? NaN, 6);
  const picked = calls[0]?.output.place;
  expect(picked).not.toBeNull();
  const townIds = new Set(forMap.items.map((place) => place.id));
  expect(townIds.has(picked?.id ?? '')).toBe(true);
  expect(errors).toEqual([]);
});
