import {
  ACC_PRICE_HIGH_BITES,
  ACC_PRICE_LOW_BITES,
  BUN_UNLOCK_MEALS,
  COLOUR_PRICE_BITES,
  DOUHUA_UNLOCK_DESSERT_PLACES,
  HAT_PRICE_BITES,
  HAT_UNLOCK_STAMPS,
  LANTERN_UNLOCK_LEVEL,
  SPECIES_PRICE_BITES,
} from './constants';

/**
 * Shared catalogs. Every list is ordered as the prototype shows it and every
 * zh label comes from the v5 prototype / asset manifest.
 */

// §14 Search, §8.3 deck, §15 picks — the nine cuisines in chip order (V5.CATS).
export const CUISINE_KEYS = [
  'breakfast',
  'bento',
  'noodles',
  'snack',
  'dessert',
  'ramen',
  'curry',
  'coffee',
  'drink',
] as const;

export type CuisineKey = (typeof CUISINE_KEYS)[number];

export interface Cuisine {
  readonly key: CuisineKey;
  readonly zh: string;
  readonly icon: string;
  /** CSS custom property holding this cuisine's tint. */
  readonly tint: string;
  /**
   * OSM tags that map to this cuisine, as `key=value`. Higher-specificity
   * values appear on the cuisine they belong to (e.g. ramen before curry for
   * `cuisine=japanese`); a consumer should test cuisines in this chip order.
   */
  readonly osmTags: readonly string[];
}

export const CUISINES: readonly Cuisine[] = [
  {
    key: 'breakfast',
    zh: '早餐',
    icon: 'breakfast',
    tint: '--t-breakfast',
    osmTags: ['cuisine=breakfast', 'cuisine=taiwanese_breakfast', 'cuisine=sandwich'],
  },
  {
    key: 'bento',
    zh: '便當',
    icon: 'bento',
    tint: '--t-bento',
    osmTags: ['cuisine=bento', 'cuisine=taiwanese'],
  },
  {
    key: 'noodles',
    zh: '麵食',
    icon: 'noodles',
    tint: '--t-noodles',
    osmTags: ['cuisine=noodle', 'cuisine=noodles', 'cuisine=beef_noodle'],
  },
  {
    key: 'snack',
    zh: '小吃',
    icon: 'snack',
    tint: '--t-snack',
    osmTags: ['cuisine=snack', 'cuisine=street_food', 'cuisine=night_market'],
  },
  {
    key: 'dessert',
    zh: '甜點',
    icon: 'dessert',
    tint: '--t-dessert',
    osmTags: ['cuisine=dessert', 'cuisine=ice_cream', 'cuisine=sweets'],
  },
  {
    key: 'ramen',
    zh: '拉麵',
    icon: 'ramen',
    tint: '--t-ramen',
    osmTags: ['cuisine=ramen', 'cuisine=japanese'],
  },
  {
    key: 'curry',
    zh: '咖哩',
    icon: 'japanese',
    tint: '--t-curry',
    osmTags: ['cuisine=curry', 'cuisine=japanese_curry', 'cuisine=indian'],
  },
  {
    key: 'coffee',
    zh: '咖啡',
    icon: 'coffee',
    tint: '--t-coffee',
    osmTags: ['amenity=cafe', 'cuisine=coffee'],
  },
  {
    key: 'drink',
    zh: '飲料',
    icon: 'drink',
    tint: '--t-drink',
    osmTags: ['amenity=beverages', 'cuisine=bubble_tea', 'cuisine=tea', 'cuisine=drink'],
  },
];

export const FOOD_KEYS = [...CUISINE_KEYS, 'any'] as const;

export type FoodKey = (typeof FOOD_KEYS)[number];

/**
 * §14 search keywords per cuisine: the cuisine's own zh name is added by the
 * matcher separately, so these are dish and synonym terms only.
 */
export const CUISINE_KEYWORDS: Record<CuisineKey, readonly string[]> = {
  breakfast: ['蛋餅', '早餐', '三明治'],
  bento: ['便當', '雞腿飯', '排骨飯'],
  noodles: ['牛肉麵', '牛肉湯', '麵', '湯麵', '乾麵'],
  snack: ['雞排', '鹽酥雞', '滷味', '臭豆腐'],
  dessert: ['豆花', '甜點', '冰'],
  ramen: ['拉麵', '豚骨', '沾麵'],
  curry: ['咖哩', '咖哩飯'],
  coffee: ['咖啡', '拿鐵'],
  drink: ['珍奶', '手搖', '茶', '奶茶'],
};

// §7 Intents, onboarding 口味 — ten taste tags (nine cuisines + 宵夜型).
export const TASTE_TAG_KEYS = [
  'ramen',
  'noodles',
  'dessert',
  'coffee',
  'breakfast',
  'bento',
  'snack',
  'drink',
  'curry',
  'late_night',
] as const;

export type TasteTag = (typeof TASTE_TAG_KEYS)[number];

export interface TasteTagDef {
  readonly key: TasteTag;
  readonly zh: string;
}

export const TASTE_TAGS: readonly TasteTagDef[] = [
  { key: 'ramen', zh: '拉麵派' },
  { key: 'noodles', zh: '麵食派' },
  { key: 'dessert', zh: '甜點胃' },
  { key: 'coffee', zh: '咖啡因' },
  { key: 'breakfast', zh: '早餐控' },
  { key: 'bento', zh: '便當派' },
  { key: 'snack', zh: '小吃控' },
  { key: 'drink', zh: '手搖控' },
  { key: 'curry', zh: '咖哩派' },
  { key: 'late_night', zh: '宵夜型' },
];

// Onboarding budget chips; DB values are the keys.
export const BUDGET_BAND_KEYS = ['lt100', '100_200', '200_400', 'any'] as const;

export type BudgetBand = (typeof BUDGET_BAND_KEYS)[number];

export interface BudgetBandDef {
  readonly key: BudgetBand;
  readonly zh: string;
  /** Upper bound in NT$, `null` for 看心情. */
  readonly max: number | null;
}

export const BUDGET_BANDS: readonly BudgetBandDef[] = [
  { key: 'lt100', zh: '$100 內', max: 100 },
  { key: '100_200', zh: '$100–200', max: 200 },
  { key: '200_400', zh: '$200–400', max: 400 },
  { key: 'any', zh: '看心情', max: null },
];

// §12.6 wardrobe — species. Per-species colour gradient stops are added by WP0.7.
export const SPECIES_KEYS = ['pig', 'taro', 'corn', 'tomato', 'bun', 'pudding'] as const;

export type SpeciesKey = (typeof SPECIES_KEYS)[number];

export interface SpeciesDef {
  readonly key: SpeciesKey;
  readonly zh: string;
}

export const SPECIES: readonly SpeciesDef[] = [
  { key: 'pig', zh: '小火豬' },
  { key: 'taro', zh: '芋頭' },
  { key: 'corn', zh: '玉米' },
  { key: 'tomato', zh: '番茄' },
  { key: 'bun', zh: '包子' },
  { key: 'pudding', zh: '布丁' },
];

export const COLOUR_KEYS = ['orig', 'taro', 'matcha', 'boba', 'douhua', 'mango'] as const;

export type ColourKey = (typeof COLOUR_KEYS)[number];

export interface ColourDef {
  readonly key: ColourKey;
  readonly zh: string;
  /** Display hex from the manifest; per-species gradient stops come from WP0.7. */
  readonly hex: string;
}

export const COLOURS: readonly ColourDef[] = [
  { key: 'orig', zh: '原味', hex: '#f28a70' },
  { key: 'taro', zh: '芋頭', hex: '#b98edf' },
  { key: 'matcha', zh: '抹茶', hex: '#a7cc8e' },
  { key: 'boba', zh: '珍奶', hex: '#d8a877' },
  { key: 'douhua', zh: '豆花', hex: '#f4eee3' },
  { key: 'mango', zh: '芒果', hex: '#f7c35c' },
];

export const HAT_KEYS = ['ramen', 'bento', 'chicken', 'danbing', 'douhua', 'boba'] as const;

export type HatKey = (typeof HAT_KEYS)[number];

export interface HatDef {
  readonly key: HatKey;
  readonly zh: string;
  /** Cuisine whose passport gear (3 counted stamps) unlocks this hat. */
  readonly cuisine: CuisineKey;
}

export const HATS: readonly HatDef[] = [
  { key: 'ramen', zh: '拉麵碗帽', cuisine: 'ramen' },
  { key: 'bento', zh: '便當盒帽', cuisine: 'bento' },
  { key: 'chicken', zh: '雞排帽', cuisine: 'snack' },
  { key: 'danbing', zh: '蛋餅帽', cuisine: 'breakfast' },
  { key: 'douhua', zh: '豆花碗帽', cuisine: 'dessert' },
  { key: 'boba', zh: '珍奶杯帽', cuisine: 'drink' },
];

export const ACC_KEYS = [
  'chopsticks',
  'backpack',
  'lantern',
  'spoon',
  'napkin',
  'tote',
  'camera',
  'bracelet',
  'flag',
  'polaroid',
  'table',
] as const;

export type AccKey = (typeof ACC_KEYS)[number];

export interface AccDef {
  readonly key: AccKey;
  readonly zh: string;
  /** Bites price, or `null` for an unlock-only reward. */
  readonly price: number | null;
}

export const ACCESSORIES: readonly AccDef[] = [
  { key: 'chopsticks', zh: '筷子髮夾', price: ACC_PRICE_LOW_BITES },
  { key: 'backpack', zh: '美食背包', price: ACC_PRICE_HIGH_BITES },
  { key: 'lantern', zh: '夜市燈籠', price: null },
  { key: 'spoon', zh: '金湯匙', price: ACC_PRICE_LOW_BITES },
  { key: 'napkin', zh: '餐巾領巾', price: ACC_PRICE_LOW_BITES },
  { key: 'tote', zh: '外帶提袋', price: ACC_PRICE_HIGH_BITES },
  { key: 'camera', zh: '美食相機', price: ACC_PRICE_HIGH_BITES },
  { key: 'bracelet', zh: '友情手環', price: ACC_PRICE_HIGH_BITES },
  { key: 'flag', zh: '揪團小旗', price: ACC_PRICE_LOW_BITES },
  { key: 'polaroid', zh: '拍立得', price: ACC_PRICE_HIGH_BITES },
  { key: 'table', zh: '大圓桌徽章', price: ACC_PRICE_HIGH_BITES },
];

// §12.5 titles, in priority order (first match wins).
export const TITLE_KEYS = [
  'late_night',
  'night_market',
  'breakfast',
  'ramen',
  'noodles',
  'dessert',
  'coffee',
  'bento',
  'snack',
  'drink',
  'curry',
  'regular',
  'newbie',
] as const;

export type TitleKey = (typeof TITLE_KEYS)[number];

export interface TitleDef {
  readonly key: TitleKey;
  readonly zh: string;
  /** Stable id of the matching rule. */
  readonly rule: string;
}

export const TITLES: readonly TitleDef[] = [
  { key: 'late_night', zh: '宵夜魂', rule: 'stamps_21_02' },
  { key: 'night_market', zh: '夜市常客', rule: 'night_market_zone_stamps' },
  { key: 'breakfast', zh: '早餐控', rule: 'breakfast_stamps' },
  { key: 'ramen', zh: '拉麵派', rule: 'cuisine_stamps:ramen' },
  { key: 'noodles', zh: '麵食派', rule: 'cuisine_stamps:noodles' },
  { key: 'dessert', zh: '甜點胃', rule: 'cuisine_stamps:dessert' },
  { key: 'coffee', zh: '咖啡因', rule: 'cuisine_stamps:coffee' },
  { key: 'bento', zh: '便當派', rule: 'cuisine_stamps:bento' },
  { key: 'snack', zh: '小吃控', rule: 'cuisine_stamps:snack' },
  { key: 'drink', zh: '手搖控', rule: 'cuisine_stamps:drink' },
  { key: 'curry', zh: '咖哩派', rule: 'cuisine_stamps:curry' },
  { key: 'regular', zh: '巷口常客', rule: 'counted_stamps' },
  { key: 'newbie', zh: '覓食新手', rule: 'default' },
];

// §12.6 item catalog: every wardrobe item exactly once.
export type ItemKind = 'species' | 'colour' | 'hat' | 'acc';

export type UnlockRule =
  | { readonly kind: 'cuisine_stamps'; readonly count: number; readonly cuisine: CuisineKey }
  | { readonly kind: 'meals_done'; readonly count: number }
  | { readonly kind: 'level'; readonly level: number };

export interface WardrobeItem {
  /** Matches the DB `items.id` form `${kind}:${key}`. */
  readonly id: string;
  readonly kind: ItemKind;
  readonly key: string;
  readonly zh: string;
  /** Bites price, or `null` when the item cannot be bought. */
  readonly price: number | null;
  readonly unlock: UnlockRule | null;
}

export const ITEM_CATALOG: readonly WardrobeItem[] = [
  {
    id: 'species:pig',
    kind: 'species',
    key: 'pig',
    zh: '小火豬',
    price: SPECIES_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'species:taro',
    kind: 'species',
    key: 'taro',
    zh: '芋頭',
    price: SPECIES_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'species:corn',
    kind: 'species',
    key: 'corn',
    zh: '玉米',
    price: SPECIES_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'species:tomato',
    kind: 'species',
    key: 'tomato',
    zh: '番茄',
    price: SPECIES_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'species:bun',
    kind: 'species',
    key: 'bun',
    zh: '包子',
    price: null,
    unlock: { kind: 'meals_done', count: BUN_UNLOCK_MEALS },
  },
  {
    id: 'species:pudding',
    kind: 'species',
    key: 'pudding',
    zh: '布丁',
    price: SPECIES_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'colour:orig',
    kind: 'colour',
    key: 'orig',
    zh: '原味',
    price: COLOUR_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'colour:taro',
    kind: 'colour',
    key: 'taro',
    zh: '芋頭',
    price: COLOUR_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'colour:matcha',
    kind: 'colour',
    key: 'matcha',
    zh: '抹茶',
    price: COLOUR_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'colour:boba',
    kind: 'colour',
    key: 'boba',
    zh: '珍奶',
    price: COLOUR_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'colour:douhua',
    kind: 'colour',
    key: 'douhua',
    zh: '豆花',
    price: null,
    unlock: {
      kind: 'cuisine_stamps',
      count: DOUHUA_UNLOCK_DESSERT_PLACES,
      cuisine: 'dessert',
    },
  },
  {
    id: 'colour:mango',
    kind: 'colour',
    key: 'mango',
    zh: '芒果',
    price: COLOUR_PRICE_BITES,
    unlock: null,
  },
  {
    id: 'hat:ramen',
    kind: 'hat',
    key: 'ramen',
    zh: '拉麵碗帽',
    price: HAT_PRICE_BITES,
    unlock: { kind: 'cuisine_stamps', count: HAT_UNLOCK_STAMPS, cuisine: 'ramen' },
  },
  {
    id: 'hat:bento',
    kind: 'hat',
    key: 'bento',
    zh: '便當盒帽',
    price: HAT_PRICE_BITES,
    unlock: { kind: 'cuisine_stamps', count: HAT_UNLOCK_STAMPS, cuisine: 'bento' },
  },
  {
    id: 'hat:chicken',
    kind: 'hat',
    key: 'chicken',
    zh: '雞排帽',
    price: HAT_PRICE_BITES,
    unlock: { kind: 'cuisine_stamps', count: HAT_UNLOCK_STAMPS, cuisine: 'snack' },
  },
  {
    id: 'hat:danbing',
    kind: 'hat',
    key: 'danbing',
    zh: '蛋餅帽',
    price: HAT_PRICE_BITES,
    unlock: { kind: 'cuisine_stamps', count: HAT_UNLOCK_STAMPS, cuisine: 'breakfast' },
  },
  {
    id: 'hat:douhua',
    kind: 'hat',
    key: 'douhua',
    zh: '豆花碗帽',
    price: HAT_PRICE_BITES,
    unlock: { kind: 'cuisine_stamps', count: HAT_UNLOCK_STAMPS, cuisine: 'dessert' },
  },
  {
    id: 'hat:boba',
    kind: 'hat',
    key: 'boba',
    zh: '珍奶杯帽',
    price: HAT_PRICE_BITES,
    unlock: { kind: 'cuisine_stamps', count: HAT_UNLOCK_STAMPS, cuisine: 'drink' },
  },
  {
    id: 'acc:chopsticks',
    kind: 'acc',
    key: 'chopsticks',
    zh: '筷子髮夾',
    price: ACC_PRICE_LOW_BITES,
    unlock: null,
  },
  {
    id: 'acc:backpack',
    kind: 'acc',
    key: 'backpack',
    zh: '美食背包',
    price: ACC_PRICE_HIGH_BITES,
    unlock: null,
  },
  {
    id: 'acc:lantern',
    kind: 'acc',
    key: 'lantern',
    zh: '夜市燈籠',
    price: null,
    unlock: { kind: 'level', level: LANTERN_UNLOCK_LEVEL },
  },
  {
    id: 'acc:spoon',
    kind: 'acc',
    key: 'spoon',
    zh: '金湯匙',
    price: ACC_PRICE_LOW_BITES,
    unlock: null,
  },
  {
    id: 'acc:napkin',
    kind: 'acc',
    key: 'napkin',
    zh: '餐巾領巾',
    price: ACC_PRICE_LOW_BITES,
    unlock: null,
  },
  {
    id: 'acc:tote',
    kind: 'acc',
    key: 'tote',
    zh: '外帶提袋',
    price: ACC_PRICE_HIGH_BITES,
    unlock: null,
  },
  {
    id: 'acc:camera',
    kind: 'acc',
    key: 'camera',
    zh: '美食相機',
    price: ACC_PRICE_HIGH_BITES,
    unlock: null,
  },
  {
    id: 'acc:bracelet',
    kind: 'acc',
    key: 'bracelet',
    zh: '友情手環',
    price: ACC_PRICE_HIGH_BITES,
    unlock: null,
  },
  {
    id: 'acc:flag',
    kind: 'acc',
    key: 'flag',
    zh: '揪團小旗',
    price: ACC_PRICE_LOW_BITES,
    unlock: null,
  },
  {
    id: 'acc:polaroid',
    kind: 'acc',
    key: 'polaroid',
    zh: '拍立得',
    price: ACC_PRICE_HIGH_BITES,
    unlock: null,
  },
  {
    id: 'acc:table',
    kind: 'acc',
    key: 'table',
    zh: '大圓桌徽章',
    price: ACC_PRICE_HIGH_BITES,
    unlock: null,
  },
];

// §21.3 crowd tags.
export const CROWD_TAG_KEYS = [
  'solo_ok',
  'no_queue',
  'long_stay',
  'socket',
  'group_ok',
  'student_price',
] as const;

export type CrowdTag = (typeof CROWD_TAG_KEYS)[number];

export interface CrowdTagDef {
  readonly key: CrowdTag;
  readonly zh: string;
}

export const CROWD_TAGS: readonly CrowdTagDef[] = [
  { key: 'solo_ok', zh: '一個人吃 OK' },
  { key: 'no_queue', zh: '不用排隊' },
  { key: 'long_stay', zh: '可以久坐' },
  { key: 'socket', zh: '有插座' },
  { key: 'group_ok', zh: '適合聚餐' },
  { key: 'student_price', zh: '學生價' },
];

// data-and-api §1 place_reports.kind.
export const REPORT_KIND_KEYS = [
  'hours_wrong',
  'closed',
  'not_exist',
  'duplicate',
  'wrong_location',
  'inappropriate',
  'other',
] as const;

export type ReportKind = (typeof REPORT_KIND_KEYS)[number];

export interface ReportKindDef {
  readonly key: ReportKind;
  readonly zh: string;
}

export const REPORT_KINDS: readonly ReportKindDef[] = [
  { key: 'hours_wrong', zh: '營業時間有誤' },
  { key: 'closed', zh: '歇業' },
  { key: 'not_exist', zh: '不存在' },
  { key: 'duplicate', zh: '重複' },
  { key: 'wrong_location', zh: '位置不對' },
  { key: 'inappropriate', zh: '不當內容' },
  { key: 'other', zh: '其他' },
];

// §14 map search — the five 現在想吃 quick filters, in V5 order.
export const QUICK_FILTER_KEYS = ['late', 'solo', 'under150', 'noQueue', 'near'] as const;

export type QuickFilterKey = (typeof QUICK_FILTER_KEYS)[number];

export interface QuickFilterDef {
  readonly key: QuickFilterKey;
  readonly zh: string;
  /** Icon key from `apps/web/src/ui/icons.ts` (or v5's coin glyph). */
  readonly icon: string;
}

export const QUICK_FILTERS: readonly QuickFilterDef[] = [
  { key: 'late', zh: '宵夜', icon: 'moon' },
  { key: 'solo', zh: '一個人吃', icon: 'user' },
  { key: 'under150', zh: '$150 內吃飽', icon: 'coin' },
  { key: 'noQueue', zh: '不用排隊', icon: 'walk' },
  { key: 'near', zh: '下雨不想走遠', icon: 'pin' },
];

// §15.1 nearby-list sort orders, in picker order. `recommended` keeps the
// original open-bucket/score order; the rest sort the whole filtered set.
export const NEARBY_SORT_KEYS = ['recommended', 'distance', 'revisit', 'price'] as const;

export type NearbySortKey = (typeof NEARBY_SORT_KEYS)[number];

export interface NearbySortDef {
  readonly key: NearbySortKey;
  readonly zh: string;
}

export const NEARBY_SORTS: readonly NearbySortDef[] = [
  { key: 'recommended', zh: '推薦' },
  { key: 'distance', zh: '距離最近' },
  { key: 'revisit', zh: '再訪率最高' },
  { key: 'price', zh: '價格最低' },
];

// §22 handles that may never be taken.
export const RESERVED_HANDLES: readonly string[] = [
  'admin',
  'administrator',
  'bitemap',
  'support',
  'help',
  'system',
  'root',
  'official',
  'staff',
  'moderator',
  'mod',
  'me',
  'settings',
  'api',
  'null',
  'undefined',
];

/** True when a handle is reserved (exact after lowercasing, or `deleted…`). */
export function isReservedHandle(handle: string): boolean {
  const lower = handle.toLowerCase();
  return RESERVED_HANDLES.includes(lower) || lower.startsWith('deleted');
}

// data-and-api §1 place_edits.field.
export const PLACE_EDIT_FIELD_KEYS = [
  'name',
  'category',
  'position',
  'price',
  'hours',
  'status',
  'confirm_hours',
] as const;

export type PlaceEditField = (typeof PLACE_EDIT_FIELD_KEYS)[number];

export interface PlaceEditFieldDef {
  readonly key: PlaceEditField;
  readonly zh: string;
}

export const PLACE_EDIT_FIELDS: readonly PlaceEditFieldDef[] = [
  { key: 'name', zh: '名稱' },
  { key: 'category', zh: '料理' },
  { key: 'position', zh: '位置' },
  { key: 'price', zh: '價格' },
  { key: 'hours', zh: '營業時間' },
  { key: 'status', zh: '狀態' },
  { key: 'confirm_hours', zh: '確認營業時間' },
];

// §3.1 privacy modes.
export const VISIBILITY_MODE_KEYS = ['anon', 'count', 'hidden'] as const;

export type VisibilityMode = (typeof VISIBILITY_MODE_KEYS)[number];

export interface VisibilityModeDef {
  readonly key: VisibilityMode;
  readonly zh: string;
}

export const VISIBILITY_MODES: readonly VisibilityModeDef[] = [
  { key: 'anon', zh: '匿名食靈' },
  { key: 'count', zh: '只算人數' },
  { key: 'hidden', zh: '隱身' },
];
