/**
 * A fictional 30-place fixture for the §14 matcher tests: real coordinates
 * near 中原, invented names, no real chains. Index fields come from the
 * already-implemented `searchName` / `searchInitials` helpers so the fixture
 * and the production index agree.
 */
import type { CuisineKey, LatLng } from '@bitemap/shared';

import type { IndexCuisineLabel, IndexLocation, IndexPlace, SearchIndex } from './matcher';
import { searchInitials, searchName } from './search-index';

/** Test origin: a little south-west of the fixture grid. */
export const FIXTURE_ORIGIN: LatLng = { lat: 24.9498, lng: 121.2397 };

interface PlaceDefinition {
  readonly id: string;
  readonly name: string;
  readonly category: CuisineKey;
  readonly keywords: readonly string[];
}

const PLACE_DEFINITIONS: readonly PlaceDefinition[] = [
  {
    id: 'p01',
    name: '牛肉麵',
    category: 'noodles',
    keywords: ['麵食', '牛肉麵', '麵', '湯麵', '實踐路', '中原'],
  },
  {
    id: 'p02',
    name: '實踐路牛肉麵',
    category: 'noodles',
    keywords: ['麵食', '牛肉麵', '麵', '紅燒', '實踐路'],
  },
  {
    id: 'p03',
    name: '阿嬤便當',
    category: 'bento',
    keywords: ['便當', '雞腿飯', '排骨飯', '幸福街'],
  },
  {
    id: 'p04',
    name: '早安蛋餅屋',
    category: 'breakfast',
    keywords: ['早餐', '蛋餅', '豆漿', '中原路'],
  },
  { id: 'p05', name: '夜市豆花', category: 'dessert', keywords: ['甜點', '豆花', '冰', '夜市巷'] },
  {
    id: 'p06',
    name: '珍奶研究所',
    category: 'drink',
    keywords: ['飲料', '珍奶', '手搖', '茶', '中原路'],
  },
  { id: 'p07', name: '巷口咖哩', category: 'curry', keywords: ['咖哩', '咖哩飯', '幸福街'] },
  {
    id: 'p08',
    name: '拉麵職人',
    category: 'ramen',
    keywords: ['拉麵', '豚骨', '醬油', '麵食', '實踐路'],
  },
  {
    id: 'p09',
    name: '豚骨拉麵屋',
    category: 'ramen',
    keywords: ['拉麵', '豚骨', '叉燒', '幸福街'],
  },
  { id: 'p10', name: '醬油拉麵', category: 'ramen', keywords: ['拉麵', '醬油', '湯麵', '夜市巷'] },
  {
    id: 'p11',
    name: '老張牛肉麵',
    category: 'noodles',
    keywords: ['麵食', '牛肉麵', '麵', '紅燒', '實踐路'],
  },
  {
    id: 'p12',
    name: '咖啡實驗室',
    category: 'coffee',
    keywords: ['咖啡', '拿鐵', '手沖', '中原路'],
  },
  {
    id: 'p13',
    name: 'Mia 的店',
    category: 'coffee',
    keywords: ['咖啡', '甜點', '下午茶', '實踐路'],
  },
  { id: 'p14', name: '滷肉飯', category: 'snack', keywords: ['小吃', '滷肉飯', '飯', '夜市巷'] },
  { id: 'p15', name: '鹽酥雞', category: 'snack', keywords: ['小吃', '鹽酥雞', '炸物', '夜市巷'] },
  {
    id: 'p16',
    name: '大腸包小腸',
    category: 'snack',
    keywords: ['小吃', '大腸包小腸', '夜市巷'],
  },
  {
    id: 'p17',
    name: '紅豆湯圓',
    category: 'dessert',
    keywords: ['甜點', '紅豆湯', '湯圓', '幸福街'],
  },
  { id: 'p18', name: '雞排大王', category: 'snack', keywords: ['小吃', '雞排', '炸物', '中原路'] },
  {
    id: 'p19',
    name: '豆漿油條',
    category: 'breakfast',
    keywords: ['早餐', '豆漿', '油條', '中原路'],
  },
  {
    id: 'p20',
    name: '燒餅夾蛋',
    category: 'breakfast',
    keywords: ['早餐', '燒餅', '蛋', '幸福街'],
  },
  { id: 'p21', name: '排骨便當', category: 'bento', keywords: ['便當', '排骨飯', '幸福街'] },
  { id: 'p22', name: '雞腿便當', category: 'bento', keywords: ['便當', '雞腿飯', '中原路'] },
  {
    id: 'p23',
    name: '咖哩烏龍麵',
    category: 'curry',
    keywords: ['咖哩', '烏龍麵', '麵', '實踐路'],
  },
  { id: 'p24', name: '抹茶拿鐵', category: 'coffee', keywords: ['咖啡', '抹茶', '拿鐵', '實踐路'] },
  { id: 'p25', name: '珍珠奶茶', category: 'drink', keywords: ['飲料', '珍奶', '奶茶', '中原路'] },
  { id: 'p26', name: '青茶專賣', category: 'drink', keywords: ['飲料', '青茶', '茶', '幸福街'] },
  { id: 'p27', name: '鍋貼水餃', category: 'snack', keywords: ['小吃', '鍋貼', '水餃', '夜市巷'] },
  { id: 'p28', name: '蚵仔煎', category: 'snack', keywords: ['小吃', '蚵仔煎', '夜市巷'] },
  { id: 'p29', name: '咖哩飯', category: 'curry', keywords: ['咖哩', '咖哩飯', '中原路'] },
  { id: 'p30', name: '綠豆湯', category: 'dessert', keywords: ['甜點', '綠豆湯', '冰', '幸福街'] },
];

/** Deterministic, distinct-ish grid around the fixture origin. */
function coordinate(index: number): LatLng {
  return {
    lat: 24.95 + (index % 6) * 0.00035,
    lng: 121.24 + Math.floor(index / 6) * 0.00045,
  };
}

export const FIXTURE_PLACES: readonly IndexPlace[] = PLACE_DEFINITIONS.map((definition, index) => {
  const { lat, lng } = coordinate(index);
  return {
    id: definition.id,
    name: definition.name,
    category: definition.category,
    lat,
    lng,
    searchName: searchName(definition.name),
    searchInitials: searchInitials(definition.name),
    keywords: definition.keywords,
  };
});

interface CuisineLabelDefinition {
  readonly category: CuisineKey;
  readonly label: string;
}

const CUISINE_LABEL_DEFINITIONS: readonly CuisineLabelDefinition[] = [
  { category: 'breakfast', label: '早餐' },
  { category: 'bento', label: '便當' },
  { category: 'noodles', label: '麵食' },
  { category: 'snack', label: '小吃' },
  { category: 'dessert', label: '甜點' },
  { category: 'ramen', label: '拉麵' },
  { category: 'curry', label: '咖哩' },
  { category: 'coffee', label: '咖啡' },
  { category: 'drink', label: '飲料' },
];

export const FIXTURE_CUISINE_LABELS: readonly IndexCuisineLabel[] = CUISINE_LABEL_DEFINITIONS.map(
  (definition) => ({
    category: definition.category,
    label: definition.label,
    initials: searchInitials(definition.label),
  }),
);

interface LocationDefinition {
  readonly kind: IndexLocation['kind'];
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lng: number;
  readonly openCount: number;
}

/** Five locations; 夜市巷 and 幸福街 tie on openCount. */
const LOCATION_DEFINITIONS: readonly LocationDefinition[] = [
  {
    kind: 'street',
    id: 'l-street-shijian',
    name: '實踐路',
    lat: 24.9512,
    lng: 121.2411,
    openCount: 12,
  },
  {
    kind: 'street',
    id: 'l-street-zhongyuan',
    name: '中原路',
    lat: 24.9501,
    lng: 121.2424,
    openCount: 9,
  },
  { kind: 'zone', id: 'l-zone-yeshi', name: '夜市巷', lat: 24.952, lng: 121.239, openCount: 6 },
  {
    kind: 'street',
    id: 'l-street-xingfu',
    name: '幸福街',
    lat: 24.9488,
    lng: 121.2408,
    openCount: 6,
  },
  {
    kind: 'spot',
    id: 'l-spot-zhongyuan-night',
    name: '中原夜市',
    lat: 24.9522,
    lng: 121.2392,
    openCount: 4,
  },
];

export const FIXTURE_LOCATIONS: readonly IndexLocation[] = LOCATION_DEFINITIONS.map(
  (definition) => ({
    kind: definition.kind,
    id: definition.id,
    name: definition.name,
    initials: searchInitials(definition.name),
    lat: definition.lat,
    lng: definition.lng,
    openCount: definition.openCount,
  }),
);

export const FIXTURE_INDEX: SearchIndex = {
  places: FIXTURE_PLACES,
  cuisineLabels: FIXTURE_CUISINE_LABELS,
  locations: FIXTURE_LOCATIONS,
};
