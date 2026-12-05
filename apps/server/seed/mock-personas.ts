/**
 * Persona data for the mock world (§20.1): four friends everyone knows, thirty
 * map strangers and three hundred people who only carry visit history.
 *
 * The rows are fictional. Handles are stable because the starter pack
 * (src/mock/starter-pack.ts) looks personas up by handle.
 */
import {
  ACC_KEYS,
  BUDGET_BAND_KEYS,
  COLOUR_KEYS,
  CUISINE_KEYS,
  HAT_KEYS,
  MOCK_HISTORY_PERSONA_COUNT,
  SPECIES_KEYS,
  TASTE_TAG_KEYS,
  TITLES,
} from '@bitemap/shared';
import type {
  AccKey,
  BudgetBand,
  ColourKey,
  CuisineKey,
  HatKey,
  SpeciesKey,
  TasteTag,
  TitleKey,
} from '@bitemap/shared';

export type PersonaKind = 'friend' | 'stranger' | 'history';

/** 成局 reliability, a hint the 成局-history WP will consume later. */
export interface ReliabilityHint {
  readonly kept: number;
  readonly total: number;
}

/** One mock persona before ids and habits are attached. */
export interface PersonaSeed {
  readonly kind: PersonaKind;
  readonly displayName: string;
  readonly handle: string;
  readonly species: SpeciesKey;
  readonly colour: ColourKey;
  readonly hat: HatKey | null;
  readonly acc: AccKey | null;
  readonly titleKey: TitleKey;
  readonly budgetBand: BudgetBand;
  readonly tasteTags: readonly TasteTag[];
  readonly reliability: ReliabilityHint;
}

/** The four friends of §20.1, in the v5 display order. */
export const FRIEND_SEEDS: readonly PersonaSeed[] = [
  {
    kind: 'friend',
    displayName: '阿哲',
    handle: 'azhe',
    species: 'taro',
    colour: 'taro',
    hat: 'ramen',
    acc: 'chopsticks',
    titleKey: 'late_night',
    budgetBand: '100_200',
    tasteTags: ['ramen', 'late_night'],
    reliability: { kept: 4, total: 5 },
  },
  {
    kind: 'friend',
    displayName: '小美',
    handle: 'xiaomei',
    species: 'pudding',
    colour: 'douhua',
    hat: 'danbing',
    acc: 'spoon',
    titleKey: 'breakfast',
    budgetBand: 'lt100',
    tasteTags: ['breakfast', 'curry'],
    reliability: { kept: 5, total: 5 },
  },
  {
    kind: 'friend',
    displayName: 'Mia',
    handle: 'mia',
    species: 'corn',
    colour: 'matcha',
    hat: null,
    acc: 'polaroid',
    titleKey: 'newbie',
    budgetBand: '100_200',
    tasteTags: ['dessert', 'coffee'],
    reliability: { kept: 3, total: 4 },
  },
  {
    kind: 'friend',
    displayName: '凱文',
    handle: 'kaiwen',
    species: 'tomato',
    colour: 'orig',
    hat: null,
    acc: 'camera',
    titleKey: 'regular',
    budgetBand: '100_200',
    tasteTags: ['bento', 'noodles'],
    reliability: { kept: 6, total: 7 },
  },
];

/**
 * The thirty map strangers. The first three are v5's (and the starter pack's)
 * named strangers; the rest keep the same adjective+food style.
 */
export const STRANGER_SEEDS: readonly PersonaSeed[] = [
  {
    kind: 'stranger',
    displayName: '害羞的蛋餅',
    handle: 'danbing',
    species: 'bun',
    colour: 'orig',
    hat: 'danbing',
    acc: 'napkin',
    titleKey: 'regular',
    budgetBand: 'lt100',
    tasteTags: ['breakfast', 'bento'],
    reliability: { kept: 5, total: 5 },
  },
  {
    kind: 'stranger',
    displayName: '想睡的珍奶',
    handle: 'zhennai',
    species: 'pudding',
    colour: 'boba',
    hat: 'boba',
    acc: 'chopsticks',
    titleKey: 'night_market',
    budgetBand: 'lt100',
    tasteTags: ['drink', 'dessert'],
    reliability: { kept: 4, total: 6 },
  },
  {
    kind: 'stranger',
    displayName: '剛下課的番茄',
    handle: 'fanqie',
    species: 'tomato',
    colour: 'orig',
    hat: null,
    acc: 'backpack',
    titleKey: 'newbie',
    budgetBand: '100_200',
    tasteTags: ['ramen'],
    reliability: { kept: 3, total: 4 },
  },
  {
    kind: 'stranger',
    displayName: '排隊的雞排',
    handle: 'jipai',
    species: 'pig',
    colour: 'mango',
    hat: 'chicken',
    acc: 'tote',
    titleKey: 'snack',
    budgetBand: '100_200',
    tasteTags: ['snack', 'late_night'],
    reliability: { kept: 6, total: 7 },
  },
  {
    kind: 'stranger',
    displayName: '趕報告的滷肉飯',
    handle: 'luru',
    species: 'taro',
    colour: 'douhua',
    hat: 'bento',
    acc: 'camera',
    titleKey: 'bento',
    budgetBand: 'lt100',
    tasteTags: ['bento', 'coffee'],
    reliability: { kept: 2, total: 3 },
  },
  {
    kind: 'stranger',
    displayName: '剛睡醒的豆漿',
    handle: 'doujiang',
    species: 'bun',
    colour: 'douhua',
    hat: 'danbing',
    acc: 'spoon',
    titleKey: 'breakfast',
    budgetBand: 'lt100',
    tasteTags: ['breakfast'],
    reliability: { kept: 5, total: 6 },
  },
  {
    kind: 'stranger',
    displayName: '加班中的咖哩',
    handle: 'gali',
    species: 'bun',
    colour: 'matcha',
    hat: null,
    acc: 'lantern',
    titleKey: 'curry',
    budgetBand: '200_400',
    tasteTags: ['curry', 'late_night'],
    reliability: { kept: 3, total: 5 },
  },
  {
    kind: 'stranger',
    displayName: '找位子的水餃',
    handle: 'shuijiao',
    species: 'corn',
    colour: 'orig',
    hat: null,
    acc: 'flag',
    titleKey: 'noodles',
    budgetBand: '100_200',
    tasteTags: ['noodles'],
    reliability: { kept: 4, total: 4 },
  },
  {
    kind: 'stranger',
    displayName: '偷閒的拿鐵',
    handle: 'natie',
    species: 'pudding',
    colour: 'orig',
    hat: null,
    acc: 'polaroid',
    titleKey: 'coffee',
    budgetBand: '100_200',
    tasteTags: ['coffee', 'dessert'],
    reliability: { kept: 2, total: 4 },
  },
  {
    kind: 'stranger',
    displayName: '剛運動完的綠茶',
    handle: 'lvcha',
    species: 'corn',
    colour: 'matcha',
    hat: null,
    acc: 'bracelet',
    titleKey: 'drink',
    budgetBand: 'lt100',
    tasteTags: ['drink', 'snack'],
    reliability: { kept: 7, total: 8 },
  },
  {
    kind: 'stranger',
    displayName: '想念家鄉的麵線',
    handle: 'mianxian',
    species: 'taro',
    colour: 'orig',
    hat: null,
    acc: 'chopsticks',
    titleKey: 'noodles',
    budgetBand: 'lt100',
    tasteTags: ['noodles', 'snack'],
    reliability: { kept: 5, total: 7 },
  },
  {
    kind: 'stranger',
    displayName: '第一次來的陽春麵',
    handle: 'yanchunmian',
    species: 'pig',
    colour: 'douhua',
    hat: null,
    acc: 'napkin',
    titleKey: 'newbie',
    budgetBand: 'lt100',
    tasteTags: ['noodles'],
    reliability: { kept: 1, total: 1 },
  },
  {
    kind: 'stranger',
    displayName: '沉默的布丁',
    handle: 'buding',
    species: 'pudding',
    colour: 'mango',
    hat: 'douhua',
    acc: 'spoon',
    titleKey: 'dessert',
    budgetBand: 'lt100',
    tasteTags: ['dessert'],
    reliability: { kept: 4, total: 6 },
  },
  {
    kind: 'stranger',
    displayName: '趕公車的飯糰',
    handle: 'fantuan',
    species: 'bun',
    colour: 'orig',
    hat: 'danbing',
    acc: 'backpack',
    titleKey: 'breakfast',
    budgetBand: 'lt100',
    tasteTags: ['breakfast'],
    reliability: { kept: 3, total: 4 },
  },
  {
    kind: 'stranger',
    displayName: '排在隊尾的雞蛋糕',
    handle: 'jidangao',
    species: 'corn',
    colour: 'mango',
    hat: 'douhua',
    acc: 'tote',
    titleKey: 'dessert',
    budgetBand: 'lt100',
    tasteTags: ['dessert', 'snack'],
    reliability: { kept: 6, total: 6 },
  },
  {
    kind: 'stranger',
    displayName: '撐傘的冰店',
    handle: 'bingdian',
    species: 'bun',
    colour: 'boba',
    hat: 'douhua',
    acc: 'polaroid',
    titleKey: 'dessert',
    budgetBand: 'lt100',
    tasteTags: ['dessert', 'drink'],
    reliability: { kept: 2, total: 3 },
  },
  {
    kind: 'stranger',
    displayName: '剛考完的紅豆餅',
    handle: 'hongdoubing',
    species: 'tomato',
    colour: 'taro',
    hat: 'douhua',
    acc: 'spoon',
    titleKey: 'dessert',
    budgetBand: 'lt100',
    tasteTags: ['dessert'],
    reliability: { kept: 5, total: 5 },
  },
  {
    kind: 'stranger',
    displayName: '想減肥的珍奶',
    handle: 'jianfeizhennai',
    species: 'pudding',
    colour: 'boba',
    hat: 'boba',
    acc: 'camera',
    titleKey: 'drink',
    budgetBand: 'any',
    tasteTags: ['drink'],
    reliability: { kept: 3, total: 6 },
  },
  {
    kind: 'stranger',
    displayName: '借充電的便當',
    handle: 'jiedianbibang',
    species: 'pig',
    colour: 'boba',
    hat: 'bento',
    acc: 'camera',
    titleKey: 'bento',
    budgetBand: '100_200',
    tasteTags: ['bento', 'coffee'],
    reliability: { kept: 4, total: 5 },
  },
  {
    kind: 'stranger',
    displayName: '找不到路的燒餅',
    handle: 'shaobing',
    species: 'bun',
    colour: 'douhua',
    hat: 'danbing',
    acc: 'flag',
    titleKey: 'newbie',
    budgetBand: 'lt100',
    tasteTags: ['breakfast'],
    reliability: { kept: 2, total: 5 },
  },
  {
    kind: 'stranger',
    displayName: '剛下班的臭豆腐',
    handle: 'choudoufu',
    species: 'taro',
    colour: 'orig',
    hat: 'chicken',
    acc: 'tote',
    titleKey: 'snack',
    budgetBand: '100_200',
    tasteTags: ['snack', 'late_night'],
    reliability: { kept: 7, total: 9 },
  },
  {
    kind: 'stranger',
    displayName: '戴耳機的仙草',
    handle: 'xiancao',
    species: 'bun',
    colour: 'matcha',
    hat: 'douhua',
    acc: 'polaroid',
    titleKey: 'dessert',
    budgetBand: '100_200',
    tasteTags: ['dessert', 'coffee'],
    reliability: { kept: 4, total: 7 },
  },
  {
    kind: 'stranger',
    displayName: '數錢的蚵仔煎',
    handle: 'ezajian',
    species: 'corn',
    colour: 'orig',
    hat: 'chicken',
    acc: 'chopsticks',
    titleKey: 'snack',
    budgetBand: 'lt100',
    tasteTags: ['snack'],
    reliability: { kept: 5, total: 8 },
  },
  {
    kind: 'stranger',
    displayName: '淋雨的蔥油餅',
    handle: 'congyoubing',
    species: 'tomato',
    colour: 'taro',
    hat: 'chicken',
    acc: 'backpack',
    titleKey: 'snack',
    budgetBand: 'lt100',
    tasteTags: ['snack', 'late_night'],
    reliability: { kept: 6, total: 9 },
  },
  {
    kind: 'stranger',
    displayName: '等朋友的豆花',
    handle: 'dengdouhua',
    species: 'taro',
    colour: 'douhua',
    hat: 'douhua',
    acc: 'bracelet',
    titleKey: 'dessert',
    budgetBand: 'lt100',
    tasteTags: ['dessert'],
    reliability: { kept: 4, total: 4 },
  },
  {
    kind: 'stranger',
    displayName: '吃完才想起來的麻糬',
    handle: 'mochi',
    species: 'pudding',
    colour: 'taro',
    hat: 'douhua',
    acc: 'napkin',
    titleKey: 'dessert',
    budgetBand: 'lt100',
    tasteTags: ['dessert', 'snack'],
    reliability: { kept: 3, total: 3 },
  },
  {
    kind: 'stranger',
    displayName: '睡過頭的吐司',
    handle: 'tusitoo',
    species: 'pig',
    colour: 'mango',
    hat: 'danbing',
    acc: 'tote',
    titleKey: 'breakfast',
    budgetBand: '100_200',
    tasteTags: ['breakfast', 'coffee'],
    reliability: { kept: 2, total: 6 },
  },
  {
    kind: 'stranger',
    displayName: '偷加辣的麵線',
    handle: 'mianxianla',
    species: 'taro',
    colour: 'boba',
    hat: null,
    acc: 'lantern',
    titleKey: 'noodles',
    budgetBand: '100_200',
    tasteTags: ['noodles', 'late_night'],
    reliability: { kept: 5, total: 6 },
  },
  {
    kind: 'stranger',
    displayName: '慢慢吃的布丁',
    handle: 'budingman',
    species: 'corn',
    colour: 'douhua',
    hat: 'douhua',
    acc: 'spoon',
    titleKey: 'dessert',
    budgetBand: 'lt100',
    tasteTags: ['dessert'],
    reliability: { kept: 6, total: 7 },
  },
  {
    kind: 'stranger',
    displayName: '搶最後一份的雞腿',
    handle: 'jitui',
    species: 'tomato',
    colour: 'matcha',
    hat: 'bento',
    acc: 'flag',
    titleKey: 'bento',
    budgetBand: '100_200',
    tasteTags: ['bento', 'snack'],
    reliability: { kept: 4, total: 5 },
  },
];

/** `list[index]` with wrap-around; throws instead of returning undefined. */
function cycled<T>(list: readonly T[], index: number): T {
  const value = list[((index % list.length) + list.length) % list.length];
  if (value === undefined) throw new Error('cannot cycle an empty list');
  return value;
}

function historyTitle(index: number): TitleKey {
  return cycled(TITLES, index * 5).key;
}

function historyTags(index: number): TasteTag[] {
  const tags: TasteTag[] = [cycled(TASTE_TAG_KEYS, index * 7)];
  if (index % 3 !== 0) {
    const second = cycled(TASTE_TAG_KEYS, index * 7 + 3);
    if (!tags.includes(second)) tags.push(second);
  }
  return tags;
}

/** The 300 history personas `食客001` … `食客300`, handles `h001` … `h300`. */
export function buildHistorySeeds(): PersonaSeed[] {
  const seeds: PersonaSeed[] = [];
  for (let index = 0; index < MOCK_HISTORY_PERSONA_COUNT; index += 1) {
    const serial = String(index + 1).padStart(3, '0');
    const total = 3 + (index % 8);
    seeds.push({
      kind: 'history',
      displayName: `食客${serial}`,
      handle: `h${serial}`,
      species: cycled(SPECIES_KEYS, index),
      colour: cycled(COLOUR_KEYS, index * 5),
      hat: index % 3 === 0 ? cycled(HAT_KEYS, index * 2) : null,
      acc: index % 4 === 0 ? cycled(ACC_KEYS, index * 3) : null,
      // 食客 names never render, but the title column still needs a valid key.
      titleKey: historyTitle(index),
      budgetBand: cycled(BUDGET_BAND_KEYS, index),
      tasteTags: historyTags(index),
      reliability: { kept: Math.max(total - (index % 4), 0), total },
    });
  }
  return seeds;
}

/** Every persona of the mock world in insertion order. */
export function buildPersonaSeeds(): PersonaSeed[] {
  return [...FRIEND_SEEDS, ...STRANGER_SEEDS, ...buildHistorySeeds()];
}

/** Cuisine weights derived from taste tags; every cuisine keeps a base 1. */
export function cuisineWeightsFor(tags: readonly TasteTag[]): Record<CuisineKey, number> {
  const weights = {} as Record<CuisineKey, number>;
  for (const cuisine of CUISINE_KEYS) {
    let weight = 1;
    if (tags.includes(cuisine)) weight += 3;
    if (
      tags.includes('late_night') &&
      (cuisine === 'snack' || cuisine === 'drink' || cuisine === 'dessert' || cuisine === 'noodles')
    ) {
      weight += 2;
    }
    weights[cuisine] = weight;
  }
  return weights;
}
