/* Food icons and cuisine tints. Local to web for now; WP0.5's shared catalog replaces this later. */
import bentoUrl from '../assets/food/bento.svg?url';
import breakfastUrl from '../assets/food/breakfast.svg?url';
import coffeeUrl from '../assets/food/coffee.svg?url';
import dessertUrl from '../assets/food/dessert.svg?url';
import drinkUrl from '../assets/food/drink.svg?url';
import hotpotUrl from '../assets/food/hotpot.svg?url';
import japaneseUrl from '../assets/food/japanese.svg?url';
import koreanUrl from '../assets/food/korean.svg?url';
import latenightUrl from '../assets/food/latenight.svg?url';
import noodlesUrl from '../assets/food/noodles.svg?url';
import openUrl from '../assets/food/open.svg?url';
import ramenUrl from '../assets/food/ramen.svg?url';
import snackUrl from '../assets/food/snack.svg?url';

export const FOOD_ICON_URLS = {
  bento: bentoUrl,
  breakfast: breakfastUrl,
  coffee: coffeeUrl,
  dessert: dessertUrl,
  drink: drinkUrl,
  hotpot: hotpotUrl,
  japanese: japaneseUrl,
  korean: koreanUrl,
  latenight: latenightUrl,
  noodles: noodlesUrl,
  open: openUrl,
  ramen: ramenUrl,
  snack: snackUrl,
} as const;

export type FoodIconId = keyof typeof FOOD_ICON_URLS;

/** kit.js `ICON_ALIAS`: one food may be named several ways. */
export const ICON_ALIAS: Record<string, readonly string[]> = {
  noodles: ['noodles', 'beef', 'beef-noodles', 'noodle'],
  snack: ['snack', 'skewer', 'night-snack'],
  drink: ['drink', 'boba', 'tea', 'milktea'],
  breakfast: ['breakfast', 'egg', 'danbing'],
  dessert: ['dessert', 'douhua', 'sweet'],
  ramen: ['ramen', 'noodles'],
  bento: ['bento'],
  curry: ['curry', 'japanese'],
  coffee: ['coffee'],
  moon: ['latenight'],
};

/** design.md §6 cuisine → icon mapping (hotpot and korean are extra cuisines). */
export const CUISINE_ICON: Record<string, FoodIconId> = {
  ramen: 'ramen',
  noodles: 'noodles',
  bento: 'bento',
  curry: 'japanese',
  breakfast: 'breakfast',
  dessert: 'dessert',
  drink: 'drink',
  coffee: 'coffee',
  snack: 'snack',
  'late night': 'latenight',
  latenight: 'latenight',
  hotpot: 'hotpot',
  korean: 'korean',
};

/** kit.js `catId`: Traditional Chinese cuisine names → icon id. */
export const CATEGORY_ZH: Record<string, string> = {
  拉麵: 'ramen',
  便當: 'bento',
  麵食: 'noodles',
  甜點: 'dessert',
  早餐: 'breakfast',
  日式: 'curry',
  咖哩: 'curry',
  飲料: 'drink',
  小吃: 'snack',
  咖啡: 'coffee',
};

/** kit.js `CAT_T`: cuisine → CSS tint variable suffix. */
export const CAT_T: Record<string, string> = {
  ramen: 'ramen',
  noodles: 'noodles',
  bento: 'bento',
  curry: 'curry',
  breakfast: 'breakfast',
  dessert: 'dessert',
  drink: 'drink',
  coffee: 'coffee',
  snack: 'snack',
  moon: 'moon',
};

export function catVar(cuisine: string): string {
  return `var(--t-${CAT_T[cuisine] ?? 'ramen'})`;
}

function isFoodIconId(id: string): id is FoodIconId {
  return id in FOOD_ICON_URLS;
}

export function foodIconUrl(id: string): string {
  const key = CATEGORY_ZH[id] ?? id;
  const direct = CUISINE_ICON[key];
  if (direct) return FOOD_ICON_URLS[direct];
  const names = ICON_ALIAS[key] ?? [key];
  for (const name of names) {
    if (isFoodIconId(name)) return FOOD_ICON_URLS[name];
  }
  return FOOD_ICON_URLS.ramen;
}
