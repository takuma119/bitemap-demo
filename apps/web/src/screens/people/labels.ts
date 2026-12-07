/** Labels shared by the stranger card, the wave sheet and the request inbox. */
import {
  COLOURS,
  CUISINES,
  SPECIES,
  TASTE_TAGS,
  TITLES,
  formatHHMM,
  taipeiMinute,
  type AwayIntent,
  type ColourKey,
  type FoodKey,
  type SpeciesKey,
  type TasteTag,
} from '@bitemap/shared';

const TITLE_ZH = new Map<string, string>(TITLES.map((title) => [title.key, title.zh]));
const TASTE_ZH = new Map<string, string>(TASTE_TAGS.map((tag) => [tag.key, tag.zh]));
const SPECIES_ZH = new Map<string, string>(SPECIES.map((entry) => [entry.key, entry.zh]));
const COLOUR_ZH = new Map<string, string>(COLOURS.map((entry) => [entry.key, entry.zh]));

export function titleZh(key: string): string {
  return TITLE_ZH.get(key) ?? '';
}

export function tasteZh(key: TasteTag): string {
  return TASTE_ZH.get(key) ?? '';
}

export function speciesZh(key: SpeciesKey): string {
  return SPECIES_ZH.get(key) ?? '';
}

export function colourZh(key: ColourKey): string {
  return COLOUR_ZH.get(key) ?? '';
}

/** The zh label for a 想約飯 food key; `any` has no cuisine. */
export function foodZh(key: FoodKey): string {
  return CUISINES.find((cuisine) => cuisine.key === key)?.zh ?? '';
}

/** 「想吃拉麵 · 到 13:00」; 隨便 reads 想找人吃飯. */
export function intentFoodTime(intent: AwayIntent): string {
  const food = intent.foodKey === 'any' ? '想找人吃飯' : `想吃${foodZh(intent.foodKey)}`;
  return `${food} · 到 ${formatHHMM(taipeiMinute(intent.untilAt))}`;
}

/** 「n 分鐘前」 and coarser units for the request inbox. */
export function relativeTime(createdAt: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - createdAt) / 60_000));
  if (minutes < 1) return '剛剛';
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小時前`;
  return `${Math.floor(hours / 24)} 天前`;
}
