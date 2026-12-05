/**
 * The pure 180-day mock history generator (§20.1).
 *
 * Placement is place-first so the seven v5 places hit their exact visitor
 * counts and revisit rates: for each place we pick V weighted visitors, then R
 * returners among them. Constraints are enforced here rather than by retrying
 * inserts: at most three counted visits per persona per day, at most one visit
 * per (persona, place, day), and every arrival inside the place's opening
 * hours.
 */
import {
  DWELL_MS,
  MINUTE_MS,
  MOCK_HISTORY_DAYS,
  addDays,
  expandWeek,
  taipeiDay,
  taipeiTimeAt,
  taipeiWeekday,
  type CuisineKey,
  type HoursInterval,
  type Rng,
} from '@bitemap/shared';

/** The v5 places' exact visitor counts and revisit percentages. */
export const V5_HISTORY_TARGETS = [
  { name: '拉麵職人', visitors: 52, revisit: 86 },
  { name: '阿嬤便當', visitors: 38, revisit: 91 },
  { name: '實踐路牛肉麵', visitors: 64, revisit: 78 },
  { name: '巷口咖哩', visitors: 29, revisit: 73 },
  { name: '早安蛋餅屋', visitors: 96, revisit: 84 },
  { name: '夜市豆花', visitors: 41, revisit: 88 },
  { name: '珍奶研究所', visitors: 47, revisit: 81 },
] as const;

/** Short per-cuisine stamp comments (≤ 30 chars) for the why/comment lists. */
export const CUISINE_COMMENTS: Record<CuisineKey, readonly string[]> = {
  breakfast: ['蛋餅皮酥，奶茶大杯', '豆漿濃，燒餅脆', '現做要等，值得', '飯糰扎實，米很Q'],
  bento: ['排骨大塊，飯可以加', '配菜多，主菜夠味', '雞腿現炸，皮很酥', '控肉軟嫩，很下飯'],
  noodles: ['清燉不油，湯可以續', '牛肉大塊，麵Q', '麻醬香，份量足', '餛飩大顆，湯清爽'],
  snack: ['雞排厚，胡椒香', '地瓜球外酥內Q', '臭豆腐夠味，泡菜爽', '蔥油餅煎得酥'],
  dessert: ['花生豆花，冰的熱的都有', '芋圓Q，糖水不甜', '布丁綿密，焦糖香', '紅豆湯圓很暖'],
  ramen: ['豚骨濃，叉燒厚切', '湯頭夠味，麵偏硬', '加麵免費，吃很飽', '溏心蛋很入味'],
  curry: ['香料味重，加飯免費', '咖哩濃，馬鈴薯鬆', '辣度剛好，很下飯', '炸雞咖哩很滿足'],
  coffee: ['手沖順口，環境安靜', '拿鐵香，甜點好吃', '豆子新鮮，回甘', '冰滴順，坐一下午'],
  drink: ['珍珠Q，茶味夠', '半糖剛好，冰塊少', '冬瓜檸檬很解渴', '鮮奶茶濃，甜度剛好'],
};

/** One mock persona as the history generator sees it. */
export interface HistoryPersona {
  userId: string;
  cuisineWeights: Readonly<Record<CuisineKey, number>>;
}

/** One mock place as the history generator sees it. */
export interface HistoryPlace {
  placeId: string;
  category: CuisineKey;
  hours: readonly HoursInterval[];
}

/** A v5 place and the exact history it must reproduce. */
export interface HistoryTarget {
  placeId: string;
  visitors: number;
  revisit: number;
}

/** One planned counted visit before ids and timestamps are written. */
export interface PlannedVisit {
  userId: string;
  placeId: string;
  visitDay: string;
  arrivedAt: number;
  pressedAt: number;
  countedAt: number;
  comment: string | null;
  commentAt: number | null;
  createdAt: number;
}

export interface PlanHistoryOptions {
  now: number;
  rng: Rng;
  personas: readonly HistoryPersona[];
  places: readonly HistoryPlace[];
  targets: readonly HistoryTarget[];
}

/** Fraction of counted visits that carry a stamp comment. */
const COMMENT_SHARE = 0.12;
/** At most this many counted visits per persona per Taipei day. */
const MAX_VISITS_PER_DAY = 3;

/** R that minimises |round(100 R / V) − target|, preferring more returners. */
export function chooseReturners(visitors: number, target: number): number {
  if (visitors <= 0) return 0;
  let best = 0;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let returners = visitors; returners >= 0; returners -= 1) {
    const diff = Math.abs(Math.round((100 * returners) / visitors) - target);
    if (diff < bestDiff) {
      best = returners;
      bestDiff = diff;
    }
  }
  return best;
}

/**
 * Efraimidis–Spirakis weighted sampling without replacement: each item gets
 * key u^(1/weight), and the largest keys win. Item order breaks ties.
 */
function weightedSample<T>(
  items: readonly T[],
  weights: readonly number[],
  count: number,
  rng: Rng,
): T[] {
  if (count <= 0) return [];
  const keyed = items.map((item, index) => ({
    item,
    index,
    key: Math.pow(rng(), 1 / Math.max(weights[index] ?? 1, 0.0001)),
  }));
  keyed.sort((a, b) => b.key - a.key || a.index - b.index);
  return keyed.slice(0, count).map((entry) => entry.item);
}

/** Uniform sample without replacement, preserving the input order. */
function sampleWithoutReplacement<T>(items: readonly T[], count: number, rng: Rng): T[] {
  const copy = [...items];
  const chosen = Math.min(count, copy.length);
  for (let index = 0; index < chosen; index += 1) {
    const swap = index + Math.floor(rng() * (copy.length - index));
    const current = copy[index];
    const other = copy[swap];
    if (current === undefined || other === undefined) continue;
    copy[index] = other;
    copy[swap] = current;
  }
  return copy.slice(0, chosen);
}

function openMinutesByWeekday(hours: readonly HoursInterval[]): number[][] {
  const bitmap = expandWeek(hours);
  const minutes: number[][] = [];
  for (let weekday = 0; weekday < 7; weekday += 1) {
    const day: number[] = [];
    for (let minute = 0; minute < 1440; minute += 1) {
      if (bitmap[weekday * 1440 + minute] === 1) day.push(minute);
    }
    minutes.push(day);
  }
  return minutes;
}

function dayUsageKey(userId: string, day: string): string {
  return `${userId}|${day}`;
}

/** A day where the place is open and the persona still has room for a visit. */
function pickVisitDay(
  userId: string,
  takenDays: ReadonlySet<string>,
  allowedDays: readonly string[],
  usage: Map<string, number>,
  rng: Rng,
): string {
  const available = (day: string): boolean =>
    !takenDays.has(day) && (usage.get(dayUsageKey(userId, day)) ?? 0) < MAX_VISITS_PER_DAY;

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const candidate = allowedDays[Math.floor(rng() * allowedDays.length)];
    if (candidate !== undefined && available(candidate)) return candidate;
  }
  // Deterministic fallback scan: the day pool is far larger than the cap.
  const offset = Math.floor(rng() * allowedDays.length);
  for (let step = 0; step < allowedDays.length; step += 1) {
    const candidate = allowedDays[(offset + step) % allowedDays.length];
    if (candidate !== undefined && available(candidate)) return candidate;
  }
  throw new Error(`no free visit day for persona ${userId}`);
}

/** Visitor/returner counts for an invented place; some stay under 10 visitors. */
function inventedCounts(index: number, rng: Rng): { visitors: number; returners: number } {
  if (index % 3 === 0) {
    const visitors = 5 + Math.floor(rng() * 6);
    const share = 0.2 + rng() * 0.5;
    return { visitors, returners: Math.round(visitors * share) };
  }
  const visitors = 19 + Math.floor(rng() * 41);
  const share = 0.55 + rng() * 0.35;
  return { visitors, returners: Math.round(visitors * share) };
}

/** Plans every counted visit of the mock world; deterministic for an rng. */
export function planMockHistory(options: PlanHistoryOptions): PlannedVisit[] {
  const { now, rng, personas, places, targets } = options;
  const targetById = new Map(targets.map((target) => [target.placeId, target]));
  const today = taipeiDay(now);
  const days: string[] = [];
  for (let back = 1; back <= MOCK_HISTORY_DAYS - 2; back += 1) {
    days.push(addDays(today, -back));
  }
  const weekdayByDay = new Map(
    days.map((day) => [day, taipeiWeekday(taipeiTimeAt(day, 0))] as const),
  );

  const usage = new Map<string, number>();
  const visits: PlannedVisit[] = [];
  let inventedIndex = 0;

  for (const place of places) {
    const target = targetById.get(place.placeId);
    let visitorCount: number;
    let returnerCount: number;
    if (target !== undefined) {
      visitorCount = target.visitors;
      returnerCount = chooseReturners(target.visitors, target.revisit);
    } else {
      const counts = inventedCounts(inventedIndex, rng);
      inventedIndex += 1;
      visitorCount = counts.visitors;
      returnerCount = counts.returners;
    }

    const weights = personas.map((persona) => persona.cuisineWeights[place.category] ?? 1);
    const visitors = weightedSample(
      personas,
      weights,
      Math.min(visitorCount, personas.length),
      rng,
    );
    const returnerSet = new Set(
      sampleWithoutReplacement(visitors, returnerCount, rng).map((persona) => persona.userId),
    );

    const openByWeekday = openMinutesByWeekday(place.hours);
    const allowedDays = days.filter((day) => {
      const weekday = weekdayByDay.get(day);
      return weekday !== undefined && (openByWeekday[weekday]?.length ?? 0) > 0;
    });
    if (allowedDays.length === 0) throw new Error(`place ${place.placeId} is never open`);

    const comments = CUISINE_COMMENTS[place.category];
    for (const persona of visitors) {
      const visitCount = returnerSet.has(persona.userId) ? 2 + Math.floor(rng() * 4) : 1;
      const takenDays = new Set<string>();
      for (let index = 0; index < visitCount; index += 1) {
        const day = pickVisitDay(persona.userId, takenDays, allowedDays, usage, rng);
        takenDays.add(day);
        usage.set(
          dayUsageKey(persona.userId, day),
          (usage.get(dayUsageKey(persona.userId, day)) ?? 0) + 1,
        );

        const weekday = weekdayByDay.get(day);
        const minutes = weekday === undefined ? undefined : openByWeekday[weekday];
        if (minutes === undefined || minutes.length === 0) {
          throw new Error(`no open minutes for ${place.placeId} on ${day}`);
        }
        const minute = minutes[Math.floor(rng() * minutes.length)];
        if (minute === undefined) throw new Error('no open minute selected');
        const arrivedAt = taipeiTimeAt(day, minute);
        const countedAt = arrivedAt + DWELL_MS;

        const commented = rng() < COMMENT_SHARE;
        const comment =
          commented && comments.length > 0 ? comments[Math.floor(rng() * comments.length)] : null;

        visits.push({
          userId: persona.userId,
          placeId: place.placeId,
          visitDay: day,
          arrivedAt,
          pressedAt: arrivedAt,
          countedAt,
          comment: comment ?? null,
          commentAt: comment === null ? null : countedAt + (1 + Math.floor(rng() * 8)) * MINUTE_MS,
          createdAt: arrivedAt,
        });
      }
    }
  }
  return visits;
}
