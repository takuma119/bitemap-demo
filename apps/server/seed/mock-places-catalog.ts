/**
 * The 140 fictional places of the mock world (§20.1): the seven v5 places plus
 * 133 invented shops. Positions are not part of this table — `seedMock` reads
 * the committed `seed/mock-places.json` anchors and slots for them. Prices,
 * ratings and small opening-hour jitters come from the caller's seeded RNG so
 * the catalog is deterministic for a given seed.
 */
import type { CuisineKey, HoursInterval, Rng } from '@bitemap/shared';

/** Anchor keys in `seed/mock-places.json`. */
export type AnchorKey = 'ramen' | 'bento' | 'beef' | 'curry' | 'egg' | 'douhua' | 'boba';

export interface MockPlaceSpec {
  readonly name: string;
  readonly category: CuisineKey;
  readonly priceMin: number;
  readonly priceMax: number;
  readonly rating: number;
  readonly ratingCount: number;
  readonly address: string | null;
  readonly why: string | null;
  readonly hours: readonly HoursInterval[];
  readonly anchor?: AnchorKey;
}

const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** One interval on every weekday, optionally skipping a closed weekday. */
function daily(
  openMin: number,
  closeMin: number,
  closedWeekday: number | null = null,
): HoursInterval[] {
  return ALL_WEEKDAYS.filter((weekday) => weekday !== closedWeekday).map((weekday) => ({
    weekday,
    openMin,
    closeMin,
  }));
}

/** Lunch plus dinner, optionally skipping a closed weekday. */
function lunchDinner(shift: number, closedWeekday: number | null = null): HoursInterval[] {
  return ALL_WEEKDAYS.filter((weekday) => weekday !== closedWeekday).flatMap((weekday) => [
    { weekday, openMin: 11 * 60 + shift, closeMin: 14 * 60 + shift },
    { weekday, openMin: 17 * 60, closeMin: 20 * 60 + 30 },
  ]);
}

/** V5.PLACES (design/v5-prototype/js/kit.js 19–27), hours chosen for a 12:08 close. */
const V5_SPECS: readonly MockPlaceSpec[] = [
  {
    anchor: 'ramen',
    name: '拉麵職人',
    category: 'ramen',
    priceMin: 150,
    priceMax: 250,
    rating: 4.5,
    ratingCount: 812,
    address: '實踐路 21 號',
    why: null,
    hours: daily(11 * 60, 21 * 60),
  },
  {
    anchor: 'bento',
    name: '阿嬤便當',
    category: 'bento',
    priceMin: 90,
    priceMax: 140,
    rating: 4.4,
    ratingCount: 530,
    address: '中北路 52 號',
    why: null,
    hours: daily(11 * 60, 19 * 60 + 30),
  },
  {
    anchor: 'beef',
    name: '實踐路牛肉麵',
    category: 'noodles',
    priceMin: 120,
    priceMax: 200,
    rating: 4.2,
    ratingCount: 1_900,
    address: '實踐路 88 號',
    why: null,
    hours: daily(11 * 60, 20 * 60 + 30),
  },
  {
    anchor: 'curry',
    name: '巷口咖哩',
    category: 'curry',
    priceMin: 130,
    priceMax: 180,
    rating: 4.1,
    ratingCount: 1_200,
    address: '中北路 18 巷',
    why: '香料味重，加飯免費',
    hours: daily(11 * 60, 20 * 60),
  },
  {
    anchor: 'egg',
    name: '早安蛋餅屋',
    category: 'breakfast',
    priceMin: 40,
    priceMax: 90,
    rating: 4.3,
    ratingCount: 640,
    address: '校門口旁',
    why: null,
    hours: daily(6 * 60, 13 * 60 + 30),
  },
  {
    anchor: 'douhua',
    name: '夜市豆花',
    category: 'dessert',
    priceMin: 50,
    priceMax: 80,
    rating: 4.6,
    ratingCount: 980,
    address: '中原夜市 B12',
    why: null,
    hours: daily(11 * 60, 24 * 60),
  },
  {
    anchor: 'boba',
    name: '珍奶研究所',
    category: 'drink',
    priceMin: 45,
    priceMax: 75,
    rating: 4.3,
    ratingCount: 720,
    address: null,
    why: null,
    hours: daily(10 * 60, 22 * 60),
  },
];

interface CuisineGroup {
  readonly category: CuisineKey;
  readonly names: readonly string[];
  readonly price: readonly [number, number];
}

/**
 * Invented shop names, 133 of them; counts plus the seven v5 places make 140
 * with every cuisine at eight or more.
 */
const GROUPS: readonly CuisineGroup[] = [
  {
    category: 'breakfast',
    price: [35, 85],
    names: [
      '晨光蛋餅',
      '小雞蛋餅',
      '豆漿阿伯',
      '日出吐司',
      '燒餅小舖',
      '蘿蔔糕之家',
      '早安燒肉',
      '蛋香四溢',
      '飯糰小站',
      '鐵板麵屋',
      '奶茶配蛋餅',
      '饅頭早點',
      '三明治工房',
      '油條豆漿',
      '蛋餅轉角',
      '晨間食堂',
      '古早味早點',
    ],
  },
  {
    category: 'bento',
    price: [80, 150],
    names: [
      '阿財排骨飯',
      '好味便當',
      '大碗公飯',
      '幸福滷肉飯',
      '雞腿大王',
      '菜飯小館',
      '古早味控肉',
      '日日便當',
      '豐盛餐盒',
      '香腸飯包',
      '魚排飯舖',
      '三杯雞便當',
      '肉燥飯之家',
      '便當研究所',
      '阿爸的灶腳',
      '雙主菜便當',
      '鐵路便當屋',
    ],
  },
  {
    category: 'noodles',
    price: [70, 160],
    names: [
      '老街麵攤',
      '牛肉麵小館',
      '巷弄麵店',
      '大滷麵之家',
      '乾意麵小舖',
      '湯麵食堂',
      '麻醬麵屋',
      '餛飩麵店',
      '傻瓜乾麵',
      '排骨麵館',
      '榨菜肉絲麵',
      '紅油抄手麵',
      '眷村麵館',
      '麵麵俱到',
      '一碗麵館',
      '芹菜乾麵',
      '陽春麵攤',
    ],
  },
  {
    category: 'snack',
    price: [40, 120],
    names: [
      '鹽酥雞小攤',
      '香雞排大王',
      '臭豆腐之家',
      '地瓜球舖',
      '雞蛋糕攤',
      '蔥油餅小站',
      '炸物研究所',
      '烤玉米攤',
      '大腸包小腸',
      '甜不辣屋',
      '章魚小丸子',
      '麻辣燙小館',
      '滷味攤',
      '關東煮小舖',
      '月亮蝦餅',
      '脆皮雞蛋糕',
      '胡椒餅小攤',
      '臭薯條',
      '龍鬚糖攤',
      '炸彈蔥油餅',
    ],
  },
  {
    category: 'dessert',
    price: [45, 100],
    names: [
      '豆花小舖',
      '芋圓之家',
      '刨冰大王',
      '紅豆湯圓',
      '黑糖珍珠冰',
      '仙草凍飲',
      '雞蛋布丁',
      '麻糬小攤',
      '雙淇淋屋',
      '甜湯食堂',
      '米苔目冰',
      '糖水舖子',
      '烤布雷甜點',
    ],
  },
  {
    category: 'ramen',
    price: [150, 280],
    names: [
      '豚骨拉麵屋',
      '醬油拉麵舖',
      '味噌拉麵所',
      '叉燒拉麵家',
      '一夜干拉麵',
      '海老拉麵屋',
      '辛口拉麵館',
      '雞白湯拉麵',
      '沾麵小館',
    ],
  },
  {
    category: 'curry',
    price: [120, 220],
    names: [
      '咖哩飯工房',
      '日式咖哩屋',
      '香料咖哩舖',
      '黑咖哩食堂',
      '炸雞咖哩飯',
      '歐風咖哩館',
      '咖哩烏龍麵',
      '南洋咖哩攤',
    ],
  },
  {
    category: 'coffee',
    price: [60, 180],
    names: [
      '烘焙咖啡館',
      '手沖小站',
      '拿鐵轉角',
      '晨間咖啡屋',
      '豆子咖啡',
      '老屋咖啡館',
      '單品咖啡室',
      '咖啡與甜點',
      '巷內咖啡',
      '烘豆工作室',
      '特調咖啡吧',
      '冰滴咖啡舖',
      '校園咖啡',
      '一杯咖啡',
    ],
  },
  {
    category: 'drink',
    price: [30, 80],
    names: [
      '手搖茶飲',
      '珍珠奶茶舖',
      '果漾茶室',
      '冬瓜檸檬',
      '紅茶冰舖',
      '綠豆沙牛奶',
      '甘蔗汁攤',
      '芋頭鮮奶',
      '蜂蜜檸檬飲',
      '多多綠茶',
      '烏龍茶吧',
      '百香果茶',
      '粉圓鮮奶茶',
      '冷泡茶小站',
      '檸檬紅茶攤',
      '抹茶拿鐵舖',
      '楊桃汁攤',
      '黑糖鮮奶',
    ],
  },
];

/** Places whose hours are 24/7. */
const ALL_DAY = new Set(['noodles:5', 'drink:0']);
/** Places with night-market hours (17:00–24:00) on top of 夜市豆花. */
const NIGHT_HOURS = new Set([
  'snack:0',
  'snack:2',
  'snack:6',
  'snack:9',
  'snack:13',
  'snack:18',
  'dessert:4',
]);
/** Exactly one fully closed weekday each. */
const CLOSED_WEEKDAY = new Map<string, number>([
  ['breakfast:2', 0],
  ['bento:1', 0],
  ['coffee:4', 1],
  ['dessert:0', 2],
]);

function pickShift(rng: Rng): number {
  const shifts = [0, 15, 30];
  return shifts[Math.floor(rng() * shifts.length)] ?? 0;
}

function hoursFor(group: CuisineGroup, index: number, rng: Rng): HoursInterval[] {
  const key = `${group.category}:${index}`;
  const closed = CLOSED_WEEKDAY.get(key) ?? null;
  if (ALL_DAY.has(key)) return daily(0, 1440);
  if (NIGHT_HOURS.has(key)) return daily(17 * 60, 24 * 60, closed);
  const shift = pickShift(rng);
  switch (group.category) {
    case 'breakfast':
      return daily(6 * 60 + shift, 13 * 60 + 30, closed);
    case 'coffee':
      return daily(9 * 60 + shift, 18 * 60 + shift, closed);
    case 'drink':
      return daily(10 * 60 + shift, 22 * 60 + shift, closed);
    case 'snack':
      return daily(12 * 60 + shift, 20 * 60 + shift, closed);
    case 'dessert':
      return daily(11 * 60 + shift, 21 * 60 + shift, closed);
    case 'ramen':
      return daily(11 * 60 + shift, 21 * 60, closed);
    case 'bento':
    case 'noodles':
    case 'curry':
      return lunchDinner(shift, closed);
  }
}

function priceFor(band: readonly [number, number], rng: Rng): { min: number; max: number } {
  const [low, high] = band;
  const min = low + Math.floor(rng() * ((high - low) / 2));
  const max = Math.min(high, min + 10 + Math.floor(rng() * (high - min)));
  return { min, max };
}

/** The full 140-place catalog in insertion order: the seven v5 places first. */
export function buildMockPlaceCatalog(rng: Rng): MockPlaceSpec[] {
  const specs: MockPlaceSpec[] = [...V5_SPECS];
  for (const group of GROUPS) {
    group.names.forEach((name, index) => {
      const price = priceFor(group.price, rng);
      const rating = Number((3.6 + Math.round(rng() * 12) / 10).toFixed(1));
      const ratingCount = 50 + Math.floor(rng() * 1_951);
      specs.push({
        name,
        category: group.category,
        priceMin: price.min,
        priceMax: price.max,
        rating,
        ratingCount,
        address: null,
        why: null,
        hours: hoursFor(group, index, rng),
      });
    });
  }
  return specs;
}
