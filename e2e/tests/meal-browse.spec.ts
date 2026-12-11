/** Restaurant browsing is independent from the meal ballot. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { createMeal, onboardUser, trpcGet, trpcPost } from '../lib/meals';

interface PlaceList {
  items: Array<{ id: string }>;
}
interface MealView {
  options: Array<{ placeId: string; votes: number; myVote: boolean }>;
  place: { id: string } | null;
}
interface DeckView {
  mySwipes: Array<{ placeId: string }>;
}

async function nearbyPlaceIds(page: Page): Promise<string[]> {
  const nearby = await trpcGet<PlaceList>(page, 'places.nearby', {
    lat: 24.955,
    lng: 121.24,
    radiusM: 5000,
    limit: 20,
  });
  const ids = nearby.items.map((item) => item.id);
  if (ids.length < 3) throw new Error('mock town needs three nearby places');
  return ids;
}

test('both browse gestures and arrows change cards without voting', async ({ page }) => {
  await onboardUser(page, '看店主揪');
  const ids = await nearbyPlaceIds(page);
  const mealId = await createMeal(page, { candidatePlaceIds: ids.slice(0, 3) });
  await page.goto(`/meal?id=${encodeURIComponent(mealId)}`);
  await page.getByRole('button', { name: /一起滑.*快速瀏覽候選餐廳資訊/ }).click();
  const front = page.locator('.dk.front');
  await expect(front).toHaveAttribute('data-place-id', ids[0]!);
  await page.getByRole('button', { name: '下一家餐廳' }).click();
  await expect(front).toHaveAttribute('data-place-id', ids[1]!);
  const box = await front.boundingBox();
  if (box === null) throw new Error('card missing');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 110, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(front).toHaveAttribute('data-place-id', ids[2]!);
  await page.getByRole('button', { name: '上一家餐廳' }).click();
  await expect(front).toHaveAttribute('data-place-id', ids[1]!);
  const meal = await trpcGet<MealView>(page, 'meals.get', { id: mealId });
  expect(meal.options.map((option) => option.votes)).toEqual([0, 0, 0]);
  expect((await trpcGet<DeckView>(page, 'meals.deck', { id: mealId })).mySwipes).toEqual([]);
});

test('the ballot leads to the tie roulette and fixed meals still browse', async ({ page }) => {
  await onboardUser(page, '投票主揪');
  const ids = await nearbyPlaceIds(page);
  const mealId = await createMeal(page, { candidatePlaceIds: ids.slice(0, 2) });
  await trpcPost(page, 'meals.vote', { id: mealId, placeId: ids[0], liked: true });
  await trpcPost(page, 'meals.vote', { id: mealId, placeId: ids[1], liked: true });
  await page.goto(`/meal?id=${encodeURIComponent(mealId)}`);
  await page.getByRole('button', { name: '確認餐廳' }).click();
  await expect(page).toHaveURL(/\/roulette\?id=/);

  const fixedId = await createMeal(page, { mode: 'fixed', placeId: ids[2] });
  await page.goto(`/meal?id=${encodeURIComponent(fixedId)}`);
  await expect(page.getByText('已指定用餐餐廳')).toBeVisible();
  await expect(page.getByText('餐廳投票')).toHaveCount(0);
  await page.getByRole('button', { name: /一起滑.*快速瀏覽候選餐廳資訊/ }).click();
  await expect(page.locator('.dk.front')).toHaveAttribute('data-place-id', ids[2]!);
  await expect(page.getByRole('button', { name: '下一家餐廳' })).toBeDisabled();
});
