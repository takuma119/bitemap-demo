/**
 * WP2.7 crowd tags, 大家說 and the comments-list screen. Votes are cast by
 * three different signed-in users (dev sessions), and the comment list loads
 * a second page on scroll.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

const NOON = new Date('2026-12-07T12:08:00+08:00');
const SCHOOL = { lat: 24.957228, lng: 121.240428 } as const;
const CROWD_TAG_MIN_VOTES = 3;
const COMMENTS_PAGE_SIZE = 20;

interface TrpcData<T> {
  result: { data: T };
}

interface PlaceDetailLike {
  id: string;
  name: string;
  status: string;
  open: boolean | null;
  comments: { text: string }[];
  commentCount: number;
  tags: { key: string; votes: number; mine: boolean; shown: boolean }[];
}

interface CommentItem {
  id: string;
  text: string;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function trpcGet<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const response = await page.request.get(`/api/trpc/${path}${query}`);
  expect(response.ok(), `${path} HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as TrpcData<T>;
  return body.result.data;
}

/** Signs this browser context in through the dev route (DEV_AUTH=1). */
async function signIn(page: Page, handle: string): Promise<void> {
  const response = await page.context().request.post('/api/dev/session', { data: { handle } });
  expect(response.ok(), `dev session ${handle} HTTP ${response.status()}`).toBe(true);
}

async function createTestPlace(page: Page): Promise<string> {
  // Same-origin fetch: tRPC mutations reject a POST without an Origin header.
  const body = await page.evaluate(async () => {
    const response = await fetch('/api/trpc/places.create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'WP27 一個人吃測試店',
        category: 'noodles',
        lat: 24.95685,
        lng: 121.23995,
        priceMin: 80,
        priceMax: 120,
        hours: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          openMin: 0,
          closeMin: 1440,
        })),
      }),
    });
    return { status: response.status, json: (await response.json()) as unknown };
  });
  expect(body.status, 'places.create HTTP status').toBe(200);
  const result = body.json as TrpcData<{ kind: string; id: string }>;
  expect(result.result.data.kind).toBe('created');
  return result.result.data.id;
}

async function detail(page: Page, id: string): Promise<PlaceDetailLike> {
  return trpcGet<PlaceDetailLike>(page, 'places.get', { id });
}

function soloVotes(place: PlaceDetailLike): number {
  return place.tags.find((tag) => tag.key === 'solo_ok')?.votes ?? -1;
}

async function nearbyIds(page: Page, solo: boolean): Promise<string[]> {
  // Walk every page: at midday more than 50 open mock places can sit inside
  // the radius, and the test place would otherwise be truncated away.
  const ids: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const pageResult = await trpcGet<{ items: { id: string }[]; nextCursor: string | null }>(
      page,
      'places.nearby',
      {
        ...SCHOOL,
        radiusM: 1500,
        limit: 50,
        solo,
        ...(cursor === undefined ? {} : { cursor }),
      },
    );
    ids.push(...pageResult.items.map((item) => item.id));
    if (pageResult.nextCursor === null) return ids;
    cursor = pageResult.nextCursor;
  }
}

/** The chip for 一個人吃 OK inside the card's crowd-tag row. */
function soloChip(page: Page) {
  return page.locator('.bm-contrib .chip').filter({ hasText: '一個人吃 OK' });
}

test('crowd tags show from three votes, filter the map and toggle off again', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await mockMapTiles(page);

  await signIn(page, 'azhe');
  await page.clock.setFixedTime(NOON);
  await page.goto('/');
  const placeId = await createTestPlace(page);
  const cardUrl = `/map-place?id=${encodeURIComponent(placeId)}`;

  // No solo votes and no solo_share row yet: the solo filter leaves it out.
  expect(soloVotes(await detail(page, placeId))).toBe(0);
  expect(await nearbyIds(page, true)).not.toContain(placeId);

  await page.goto(cardUrl);
  await expect(page.locator('.sheet.place .pl-hd .big-t')).toHaveText('WP27 一個人吃測試店');
  await expect(soloChip(page)).toHaveText('一個人吃 OK');

  await soloChip(page).click();
  await expect(soloChip(page)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => soloVotes(await detail(page, placeId))).toBe(1);

  // Second user: two votes still hide the badge.
  await signIn(page, 'xiaomei');
  await page.goto(cardUrl);
  await expect(soloChip(page)).toHaveText('一個人吃 OK');
  await soloChip(page).click();
  await expect.poll(async () => soloVotes(await detail(page, placeId))).toBe(2);

  // Third user sees the two-vote chip, then puts it over the threshold.
  await signIn(page, 'mia');
  await page.goto(cardUrl);
  await expect(soloChip(page)).toHaveText('一個人吃 OK');
  await expect(soloChip(page)).toHaveAttribute('aria-pressed', 'false');
  await soloChip(page).click();
  await expect(soloChip(page)).toHaveText(`一個人吃 OK · ${CROWD_TAG_MIN_VOTES} 人`);
  await expect.poll(async () => soloVotes(await detail(page, placeId))).toBe(3);
  expect(await nearbyIds(page, true)).toContain(placeId);

  // The map tab's quick filter passes 一個人吃 through to places.forMap.
  await page.goto('/map-search');
  await page.getByRole('button', { name: '一個人吃' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.sheet .chip.on').filter({ hasText: '一個人吃' })).toBeVisible();
  const forMap = await trpcGet<{ items: { id: string }[] }>(page, 'places.forMap', {
    ...SCHOOL,
    limit: 200,
    filters: { solo: true },
  });
  expect(forMap.items.map((item) => item.id)).toContain(placeId);

  // Tapping the selected chip removes this user's vote, then adds it back.
  await page.goto(cardUrl);
  await soloChip(page).click();
  await expect.poll(async () => soloVotes(await detail(page, placeId))).toBe(2);
  await expect(soloChip(page)).toHaveText('一個人吃 OK');
  await soloChip(page).click();
  await expect(soloChip(page)).toHaveText(`一個人吃 OK · ${CROWD_TAG_MIN_VOTES} 人`);

  expect(errors, 'console errors').toEqual([]);
});

test('the card shows three comments and 看全部 pages through the rest', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await mockMapTiles(page);
  await signIn(page, 'azhe');
  await page.clock.setFixedTime(NOON);
  await page.goto('/');

  const { items } = await trpcGet<{ items: { id: string }[] }>(page, 'places.nearby', {
    ...SCHOOL,
    radiusM: 1500,
    limit: 50,
  });
  let commentPlaceId: string | null = null;
  for (const item of items) {
    const place = await detail(page, item.id);
    if (place.status === 'active' && place.commentCount > COMMENTS_PAGE_SIZE) {
      commentPlaceId = item.id;
      break;
    }
  }
  expect(commentPlaceId, 'a mock place with more than one page of comments').not.toBeNull();
  if (commentPlaceId === null) return;

  const firstPage = await trpcGet<{ items: CommentItem[] }>(page, 'places.comments', {
    id: commentPlaceId,
    limit: 3,
  });
  const place = await detail(page, commentPlaceId);

  await page.goto(`/map-place?id=${encodeURIComponent(commentPlaceId)}`);
  await expect(page.locator('.sheet.place .pl-hd .big-t')).toHaveText(place.name);
  const cardRows = page.locator('.bm-comments .bm-comment-row');
  const cardCount = Math.min(3, firstPage.items.length);
  await expect(cardRows).toHaveCount(cardCount);
  for (const [index, comment] of firstPage.items.slice(0, cardCount).entries()) {
    await expect(cardRows.nth(index)).toContainText(comment.text);
  }

  await page.getByRole('button', { name: '看全部' }).click();
  await expect(page).toHaveURL(new RegExp(`/comments-list\\?id=${commentPlaceId}`));
  const rows = page.locator('.bm-comment-row');
  await expect(rows.first()).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(async () => rows.count(), { timeout: 15_000 })
    .toBeGreaterThanOrEqual(COMMENTS_PAGE_SIZE);
  const initialRows = await rows.count();
  expect(initialRows).toBeLessThan(place.commentCount);

  await page.locator('.pg-sc').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(async () => rows.count(), { timeout: 15_000 }).toBeGreaterThan(initialRows);
  expect(errors, 'console errors').toEqual([]);
});
