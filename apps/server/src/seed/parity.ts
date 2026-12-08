import {
  DAY_MS,
  TITLES,
  createIdFactory,
  destination,
  fixedClock,
  mulberry32,
  taipeiDay,
  taipeiTimeAt,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import type { LedgerReason } from '../db/enums';
import {
  conversationMembers,
  conversations,
  friendships,
  ledger,
  mealCandidates,
  mealInvites,
  mealMembers,
  mealSwipes,
  meals,
  messageRequests,
  messages,
  mockPersonas,
  placeHours,
  placeStats,
  places,
  profiles,
  schools,
  townSpots,
  towns,
  users,
} from '../db/schema';
import { seedBase } from './base';
import { seedParityBites } from './parity-bites';
import { seedParityBrowse } from './parity-browse';
import { seedParityFriends } from './parity-friends';
import { seedParityMe } from './parity-me';
import { seedParityMeals } from './parity-meals';
import { seedParityMealsDeck } from './parity-meals-deck';
import { seedParityMealsTable } from './parity-meals-table';
import { seedParityPassport } from './parity-passport';
import { seedParityRank } from './parity-rank';
import { seedParitySafety } from './parity-safety';
import { seedParityWardrobe } from './parity-wardrobe';
import { SCHOOL, TOWN } from '../../seed/town';

/** Noon on Monday 2026-12-07 in Taipei, the instant the v5 prototype shows. */
export const PARITY_NOW_MS = Date.parse('2026-12-07T12:08:00+08:00');

const PARITY_SEED = 0x70617269; // "pari"

/** Fixed demo positions for the prototype's cast, near 校門口 / 實踐路. */
export const PARITY_POSITIONS: Record<
  'me' | 'azhe' | 'mei' | 'mia' | 'egg' | 'boba' | 'tomato',
  { lat: number; lng: number }
> = {
  me: { lat: 24.957228, lng: 121.240428 },
  azhe: { lat: 24.95596, lng: 121.239919 },
  mei: { lat: 24.956509, lng: 121.241802 },
  mia: { lat: 24.958127, lng: 121.242146 },
  egg: { lat: 24.957858, lng: 121.239225 },
  boba: { lat: 24.955712, lng: 121.241831 },
  tomato: { lat: 24.958749, lng: 121.241039 },
};

/** A point `metres` from 小晴 along `bearing`, rounded to the stored precision. */
function fromMe(bearingDeg: number, metres: number): { lat: number; lng: number } {
  const point = destination(PARITY_POSITIONS.me, bearingDeg, metres);
  return { lat: Number(point.lat.toFixed(6)), lng: Number(point.lng.toFixed(6)) };
}

interface ParityPlace {
  readonly key: string;
  readonly name: string;
  readonly category: 'ramen' | 'bento' | 'noodles' | 'curry' | 'breakfast' | 'dessert' | 'drink';
  readonly price: readonly [number, number];
  readonly walk: number;
  readonly until: string;
  readonly revisit: number;
  readonly visitors: number;
  readonly rating: number;
  readonly ratingCount: number;
  readonly address: string | null;
  readonly why: string | null;
  readonly bearing: number;
  readonly metres: number;
  readonly openMin: number;
}

/**
 * The seven V5.PLACES, positioned along the streets around the school with
 * `destination()` so the walk time equals the prototype's `walk`.
 */
const PARITY_PLACES: readonly ParityPlace[] = [
  {
    key: 'ramen',
    name: '拉麵職人',
    category: 'ramen',
    price: [150, 250],
    walk: 4,
    until: '21:00',
    revisit: 86,
    visitors: 52,
    rating: 4.5,
    ratingCount: 812,
    address: '實踐路 21 號',
    why: null,
    bearing: 165,
    metres: 228,
    openMin: 660,
  },
  {
    key: 'bento',
    name: '阿嬤便當',
    category: 'bento',
    price: [90, 140],
    walk: 6,
    until: '19:30',
    revisit: 91,
    visitors: 38,
    rating: 4.4,
    ratingCount: 530,
    address: '中北路 52 號',
    why: null,
    bearing: 265,
    metres: 350,
    openMin: 660,
  },
  {
    key: 'beef',
    name: '實踐路牛肉麵',
    category: 'noodles',
    price: [120, 200],
    walk: 8,
    until: '20:30',
    revisit: 78,
    visitors: 64,
    rating: 4.2,
    ratingCount: 1_900,
    address: '實踐路 88 號',
    why: null,
    bearing: 170,
    metres: 465,
    openMin: 660,
  },
  {
    key: 'curry',
    name: '巷口咖哩',
    category: 'curry',
    price: [130, 180],
    walk: 5,
    until: '20:00',
    revisit: 73,
    visitors: 29,
    rating: 4.1,
    ratingCount: 1_200,
    address: '中北路 18 巷',
    why: '香料味重，加飯免費',
    bearing: 280,
    metres: 285,
    openMin: 660,
  },
  {
    key: 'egg',
    name: '早安蛋餅屋',
    category: 'breakfast',
    price: [40, 90],
    walk: 3,
    until: '13:30',
    revisit: 84,
    visitors: 96,
    rating: 4.3,
    ratingCount: 640,
    address: '校門口旁',
    why: null,
    bearing: 80,
    metres: 172,
    openMin: 360,
  },
  {
    key: 'douhua',
    name: '夜市豆花',
    category: 'dessert',
    price: [50, 80],
    walk: 7,
    until: '24:00',
    revisit: 88,
    visitors: 41,
    rating: 4.6,
    ratingCount: 980,
    address: '中原夜市 B12',
    why: null,
    bearing: 175,
    metres: 400,
    openMin: 660,
  },
  {
    key: 'boba',
    name: '珍奶研究所',
    category: 'drink',
    price: [45, 75],
    walk: 5,
    until: '22:00',
    revisit: 81,
    visitors: 47,
    rating: 4.3,
    ratingCount: 720,
    address: null,
    why: null,
    bearing: 105,
    metres: 285,
    openMin: 600,
  },
];

interface PersonSeed {
  readonly key: keyof typeof PARITY_POSITIONS;
  readonly name: string;
  readonly handle: string;
  readonly species: 'pig' | 'taro' | 'corn' | 'tomato' | 'bun' | 'pudding';
  readonly title: string | null;
  readonly mock: boolean;
  readonly persona: 'friend' | 'stranger';
  readonly school: boolean;
}

/** V5.ME and V5.PEOPLE: 小晴 is the real user; the other six are mock personas. */
const PARITY_PEOPLE: readonly PersonSeed[] = [
  {
    key: 'me',
    name: '小晴',
    handle: 'xiaoqing',
    species: 'pig',
    title: '巷口常客',
    mock: false,
    persona: 'friend',
    school: true,
  },
  {
    key: 'azhe',
    name: '阿哲',
    handle: 'azhe',
    species: 'taro',
    title: '宵夜魂',
    mock: true,
    persona: 'friend',
    school: true,
  },
  {
    key: 'mei',
    name: '小美',
    handle: 'xiaomei',
    species: 'pudding',
    title: '早餐控',
    mock: true,
    persona: 'friend',
    school: true,
  },
  {
    key: 'mia',
    name: 'Mia',
    handle: 'mia',
    species: 'corn',
    title: '覓食新手',
    mock: true,
    persona: 'friend',
    school: true,
  },
  {
    key: 'egg',
    name: '害羞的蛋餅',
    handle: 'danbing',
    species: 'bun',
    title: '巷口常客',
    mock: true,
    persona: 'stranger',
    school: true,
  },
  {
    key: 'boba',
    name: '想睡的珍奶',
    handle: 'zhennai',
    species: 'pudding',
    title: '夜市常客',
    mock: true,
    persona: 'stranger',
    school: true,
  },
  {
    key: 'tomato',
    name: '剛下課的番茄',
    handle: 'fanqie',
    species: 'tomato',
    title: null,
    mock: true,
    persona: 'stranger',
    school: true,
  },
];

/** Title key for a V5 title name; v5's nameless strangers stay 覓食新手. */
function titleKeyFor(zh: string | null): (typeof TITLES)[number]['key'] {
  if (zh === null) return 'newbie';
  const found = TITLES.find((title) => title.zh === zh);
  if (found === undefined) throw new Error(`unknown title ${zh}`);
  return found.key;
}

function userKey(id: string): string {
  return `u:${id}`;
}

function dayOf(daysAgo: number): string {
  return taipeiDay(PARITY_NOW_MS - daysAgo * DAY_MS);
}

interface LedgerSeed {
  readonly currency: 'bites' | 'xp';
  readonly delta: number;
  readonly reason: LedgerReason;
  readonly refType: string;
  readonly refId: string;
  readonly daysAgo: number;
  readonly minute: number;
}

/** The ledger that sums to V5.ME's 8,250 + 820 XP and 1,250 Bites (40 today). */
function parityLedger(): LedgerSeed[] {
  const rows: LedgerSeed[] = [];
  const add = (
    currency: 'bites' | 'xp',
    delta: number,
    reason: LedgerReason,
    refType: string,
    refId: string,
    daysAgo: number,
    minute: number,
  ): void => {
    rows.push({ currency, delta, reason, refType, refId, daysAgo, minute });
  };

  // XP to reach level 12, one row per level.
  for (let level = 2; level <= 12; level += 1) {
    add(
      'xp',
      50 * (level - 1) + 450,
      'levelup',
      'level',
      `level:${level}`,
      80 - (level - 2) * 5,
      600,
    );
  }
  add('xp', 20, 'welcome', 'user', 'welcome', 85, 600);

  for (let i = 0; i < 7; i += 1) {
    const daysAgo = 7 - i;
    add('xp', 10, 'checkin', 'day', dayOf(daysAgo), daysAgo, 480);
  }
  for (let i = 0; i < 24; i += 1) {
    add('xp', 15, 'stamp', 'visit', `stamp-${i}`, 1 + (i % 20), 720);
  }
  for (let i = 0; i < 8; i += 1) {
    add('xp', 20, 'first_visit', 'place', `first-${i}`, 2 + i, 700);
  }
  for (let i = 0; i < 5; i += 1) {
    add('xp', 10, 'comment', 'visit', `comment-${i}`, 3 + i, 760);
  }
  for (let i = 0; i < 3; i += 1) {
    add('xp', 40, 'chengju', 'meal', `chengju-${i}`, 4 + i, 780);
  }
  for (let i = 0; i < 2; i += 1) {
    add('xp', 20, 'contribution', 'place', `contrib-${i}`, 5 + i, 800);
  }

  // Bites: 1,210 from earlier days plus today's 40.
  add('bites', 100, 'welcome', 'user', 'welcome', 85, 600);
  for (let i = 0; i < 30; i += 1) {
    add('bites', 15, 'stamp', 'visit', `bites-stamp-${i}`, 1 + (i % 25), 720);
  }
  for (let i = 0; i < 12; i += 1) {
    add('bites', 20, 'first_visit', 'place', `bites-first-${i}`, 2 + i, 700);
  }
  for (let i = 0; i < 8; i += 1) {
    add('bites', 5, 'comment', 'visit', `bites-comment-${i}`, 3 + i, 760);
  }
  for (let i = 0; i < 6; i += 1) {
    add('bites', 40, 'chengju', 'meal', `bites-chengju-${i}`, 4 + i, 780);
  }
  for (let i = 0; i < 4; i += 1) {
    add('bites', 35, 'contribution', 'place', `bites-contrib-${i}`, 5 + i, 800);
  }
  add('bites', 10, 'checkin', 'day', dayOf(0), 0, 482);
  add('bites', 15, 'stamp', 'visit', 'today-stamp', 0, 485);
  add('bites', 15, 'first_visit', 'place', 'today-first', 0, 486);

  return rows;
}

/** The v5 world: people, places, meals, chats and invites at fixed times. */
export function seedParity(h: DbHandle, opts: { friends?: boolean } = {}): void {
  const existingTown = h.db
    .select({ id: towns.id })
    .from(towns)
    .where(eq(towns.slug, TOWN.slug))
    .all();
  if (existingTown[0] === undefined) seedBase(h);

  const townId = h.db
    .select({ id: towns.id })
    .from(towns)
    .where(eq(towns.slug, TOWN.slug))
    .all()[0];
  if (townId === undefined) throw new Error('parity seed needs the CYCU town');
  const schoolId = h.db
    .select({ id: schools.id })
    .from(schools)
    .where(eq(schools.name, SCHOOL.name))
    .all()[0]?.id;
  const spotId = h.db
    .select({ id: townSpots.id, lat: townSpots.lat, lng: townSpots.lng })
    .from(townSpots)
    .where(eq(townSpots.name, '校門口'))
    .all()[0];
  if (spotId === undefined) throw new Error('parity seed needs the 校門口 spot');

  const ids = createIdFactory(fixedClock(PARITY_NOW_MS), mulberry32(PARITY_SEED));
  const meId = ids.next();
  const personIds = new Map<string, string>([['me', meId]]);
  for (const person of PARITY_PEOPLE) {
    if (person.key === 'me') continue;
    personIds.set(person.key, ids.next());
  }
  const idOf = (key: string): string => {
    const id = personIds.get(key);
    if (id === undefined) throw new Error(`unknown parity person ${key}`);
    return id;
  };

  const placeIds = new Map<string, string>();
  const placePoints = new Map<string, { lat: number; lng: number }>();
  for (const place of PARITY_PLACES) {
    placeIds.set(place.key, ids.next());
    placePoints.set(place.key, fromMe(place.bearing, place.metres));
  }
  const placeIdOf = (key: string): string => {
    const id = placeIds.get(key);
    if (id === undefined) throw new Error(`unknown parity place ${key}`);
    return id;
  };
  const pointOf = (key: string): { lat: number; lng: number } => {
    const point = placePoints.get(key);
    if (point === undefined) throw new Error(`unknown parity place ${key}`);
    return point;
  };

  const day0 = dayOf(0);
  const timeOn = (daysAgo: number, minute: number): number => taipeiTimeAt(dayOf(daysAgo), minute);
  const meetAt1210 = taipeiTimeAt(day0, 12 * 60 + 10);
  const meetAt1230 = taipeiTimeAt(day0, 12 * 60 + 30);

  const ledgerRows = parityLedger();

  // Meals receive their ids up front so their chats and invitations can refer
  // to them inside the one transaction.
  const lunchMealId = ids.next();
  const ramenMealId = ids.next();
  const dmPlanMealId = ids.next();
  const bobaRamenInviteMealId = ids.next();
  const eggRamenInviteMealId = ids.next();
  const bobaDouhuaInviteMealId = ids.next();

  const lunchConversationId = ids.next();
  const ramenConversationId = ids.next();
  const dmConversationId = ids.next();

  h.db.transaction((tx) => {
    tx.insert(users)
      .values(
        PARITY_PEOPLE.map((person) => ({
          id: idOf(person.key),
          phoneE164: person.key === 'me' ? '+886900000001' : null,
          role: 'user' as const,
          status: 'active' as const,
          isMock: person.mock,
          adultConfirmedAt: PARITY_NOW_MS - 120 * DAY_MS,
          createdAt: PARITY_NOW_MS - 100 * DAY_MS,
          deletedAt: null,
        })),
      )
      .run();

    tx.insert(profiles)
      .values(
        PARITY_PEOPLE.map((person) => {
          const point = PARITY_POSITIONS[person.key];
          const isMe = person.key === 'me';
          return {
            userId: idOf(person.key),
            displayName: person.name,
            handle: person.handle,
            species: person.species,
            colour: 'orig' as const,
            hat: null,
            acc: null,
            budgetBand: 'any' as const,
            visibility: 'anon' as const,
            townId: townId.id,
            homeLat: point.lat,
            homeLng: point.lng,
            gender: null,
            lineId: null,
            schoolId: person.school ? (schoolId ?? null) : null,
            schoolVerifiedAt: person.school ? PARITY_NOW_MS - 90 * DAY_MS : null,
            totalXp: isMe ? 8_250 + 820 : 0,
            bitesBalance: isMe ? 1_250 : 0,
            titleKey: titleKeyFor(person.title),
            phoneSearchable: true,
            mockVisible: true,
            demoLocationOn: false,
            demoLat: null,
            demoLng: null,
            clockSpeed: 1 as const,
            deckTaught: true,
            tableRulesAckAt: PARITY_NOW_MS - 80 * DAY_MS,
            onboardingDoneAt: PARITY_NOW_MS - 80 * DAY_MS,
            updatedAt: PARITY_NOW_MS,
            createdAt: PARITY_NOW_MS - 100 * DAY_MS,
          };
        }),
      )
      .run();

    // The me parity needs three 一起吃過 friends, which the v5 world lacks.
    seedParityMe(h, meId, PARITY_NOW_MS);
    seedParityBites(h, meId, PARITY_NOW_MS);
    seedParityWardrobe(h, meId, PARITY_NOW_MS);

    tx.insert(mockPersonas)
      .values(
        PARITY_PEOPLE.filter((person) => person.mock).map((person) => {
          const point = PARITY_POSITIONS[person.key];
          return {
            userId: idOf(person.key),
            kind: person.persona,
            habits: {},
            homeLat: point.lat,
            homeLng: point.lng,
            createdAt: PARITY_NOW_MS - 100 * DAY_MS,
          };
        }),
      )
      .run();

    // 小晴 is friends with the three non-anonymous personas.
    tx.insert(friendships)
      .values(
        PARITY_PEOPLE.filter((person) => person.persona === 'friend' && person.mock).map(
          (person) => {
            const [low, high] = [meId, idOf(person.key)].sort();
            return {
              userLow: low ?? '',
              userHigh: high ?? '',
              source: 'mock' as const,
              createdAt: PARITY_NOW_MS - 60 * DAY_MS,
            };
          },
        ),
      )
      .run();

    tx.insert(ledger)
      .values(
        ledgerRows.map((row) => {
          const day = dayOf(row.daysAgo);
          return {
            id: ids.next(),
            userId: meId,
            currency: row.currency,
            delta: row.delta,
            reason: row.reason,
            refType: row.refType,
            refId: row.refId,
            day,
            capped: false,
            createdAt: timeOn(row.daysAgo, row.minute),
          };
        }),
      )
      .run();

    tx.insert(places)
      .values(
        PARITY_PLACES.map((place) => {
          const point = pointOf(place.key);
          return {
            id: placeIdOf(place.key),
            townId: townId.id,
            name: place.name,
            category: place.category,
            lat: point.lat,
            lng: point.lng,
            address: place.address,
            priceMin: place.price[0],
            priceMax: place.price[1],
            phone: null,
            website: null,
            source: 'mock' as const,
            createdBy: null,
            rating: place.rating,
            ratingCount: place.ratingCount,
            ratingSource: 'mock' as const,
            osmType: null,
            osmId: null,
            googlePlaceId: null,
            hoursSource: 'mock' as const,
            hoursRaw: null,
            hoursCheckedAt: PARITY_NOW_MS,
            status: 'active' as const,
            why: place.why,
            searchName: place.name.normalize('NFKC').toLowerCase(),
            searchInitials: '',
            isMock: true,
            updatedAt: PARITY_NOW_MS,
            createdAt: PARITY_NOW_MS - 90 * DAY_MS,
          };
        }),
      )
      .run();

    // Every place is open on every weekday, from its opening time to v5's.
    const hourRows = PARITY_PLACES.flatMap((place) =>
      [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        placeId: placeIdOf(place.key),
        weekday,
        openMin: place.openMin,
        closeMin:
          place.until === '24:00'
            ? 24 * 60
            : Number(place.until.slice(0, 2)) * 60 + Number(place.until.slice(3, 5)),
        createdAt: PARITY_NOW_MS - 90 * DAY_MS,
      })),
    );
    tx.insert(placeHours).values(hourRows).run();

    tx.insert(placeStats)
      .values(
        PARITY_PLACES.map((place) => ({
          placeId: placeIdOf(place.key),
          visitors180d: place.visitors,
          returners180d: Math.round((place.revisit * place.visitors) / 100),
          revisitRate: place.revisit / 100,
          score: place.rating,
          stamps7d: 0,
          soloShare: 0,
          updatedAt: PARITY_NOW_MS,
          createdAt: PARITY_NOW_MS - 90 * DAY_MS,
        })),
      )
      .run();

    // ---- meals ----
    const mealBase = {
      meetLat: spotId.lat,
      meetLng: spotId.lng,
      openToNearby: false,
      approvalRequired: false,
      womenOnly: false,
      sameSchoolOnly: false,
      deckRound: 1,
      rouletteSeed: null,
      spinStartAt: null,
      doneAt: null,
      isMock: true,
    };
    const ramenPoint = pointOf('ramen');

    tx.insert(meals)
      .values([
        {
          ...mealBase,
          id: lunchMealId,
          hostUserId: meId,
          title: '午餐四人組',
          meetAt: meetAt1210,
          meetLabel: '校門口',
          meetSpotId: spotId.id,
          mode: 'swipe' as const,
          placeId: null,
          state: 'choosing' as const,
          budgetMax: null,
          capacity: 4,
          decidedAt: null,
          decisionKind: null,
          updatedAt: meAt(meetAt1210, -10),
          version: 1,
          createdAt: meAt(meetAt1210, -40),
        },
        {
          ...mealBase,
          id: ramenMealId,
          hostUserId: meId,
          title: '一起吃 拉麵職人',
          meetAt: meetAt1230,
          meetLat: ramenPoint.lat,
          meetLng: ramenPoint.lng,
          meetLabel: '拉麵職人',
          meetSpotId: null,
          mode: 'swipe' as const,
          placeId: placeIdOf('ramen'),
          state: 'decided' as const,
          budgetMax: null,
          capacity: 5,
          decidedAt: timeOn(0, 12 * 60),
          decisionKind: 'most' as const,
          updatedAt: timeOn(0, 12 * 60),
          version: 2,
          createdAt: timeOn(0, 11 * 60 + 30),
        },
        {
          ...mealBase,
          id: dmPlanMealId,
          hostUserId: meId,
          title: '拉麵職人 午餐',
          meetAt: meetAt1230,
          meetLat: ramenPoint.lat,
          meetLng: ramenPoint.lng,
          meetLabel: '拉麵職人',
          meetSpotId: null,
          mode: 'fixed' as const,
          placeId: placeIdOf('ramen'),
          state: 'decided' as const,
          budgetMax: null,
          capacity: 2,
          decidedAt: timeOn(0, 11 * 60 + 50),
          decisionKind: 'fixed' as const,
          updatedAt: timeOn(0, 11 * 60 + 50),
          version: 1,
          createdAt: timeOn(0, 11 * 60 + 40),
        },
        {
          ...mealBase,
          id: bobaRamenInviteMealId,
          hostUserId: idOf('boba'),
          title: '想睡的珍奶 的拉麵局',
          meetAt: meetAt1230,
          meetLat: ramenPoint.lat,
          meetLng: ramenPoint.lng,
          meetLabel: '拉麵職人',
          meetSpotId: null,
          mode: 'fixed' as const,
          placeId: placeIdOf('ramen'),
          state: 'choosing' as const,
          budgetMax: null,
          capacity: 2,
          decidedAt: null,
          decisionKind: null,
          updatedAt: timeOn(0, 11 * 60 + 55),
          version: 1,
          createdAt: timeOn(0, 11 * 60 + 50),
        },
        {
          ...mealBase,
          id: eggRamenInviteMealId,
          hostUserId: idOf('egg'),
          title: '害羞的蛋餅 的拉麵局',
          meetAt: meetAt1230,
          meetLat: ramenPoint.lat,
          meetLng: ramenPoint.lng,
          meetLabel: '拉麵職人',
          meetSpotId: null,
          mode: 'fixed' as const,
          placeId: placeIdOf('ramen'),
          state: 'choosing' as const,
          budgetMax: null,
          capacity: 2,
          decidedAt: null,
          decisionKind: null,
          updatedAt: timeOn(0, 11 * 60 + 50),
          version: 1,
          createdAt: timeOn(0, 11 * 60 + 45),
        },
        {
          ...mealBase,
          id: bobaDouhuaInviteMealId,
          hostUserId: idOf('boba'),
          title: '想睡的珍奶 的豆花局',
          meetAt: timeOn(0, 20 * 60),
          meetLat: pointOf('douhua').lat,
          meetLng: pointOf('douhua').lng,
          meetLabel: '夜市豆花',
          meetSpotId: null,
          mode: 'fixed' as const,
          placeId: placeIdOf('douhua'),
          state: 'choosing' as const,
          budgetMax: null,
          capacity: 2,
          decidedAt: null,
          decisionKind: null,
          updatedAt: timeOn(0, 11 * 60 + 40),
          version: 1,
          createdAt: timeOn(0, 11 * 60 + 35),
        },
      ])
      .run();

    const memberRows = (
      mealId: string,
      members: ReadonlyArray<{
        key: string;
        role: 'host' | 'member';
        joinedAt: number;
        swipeDoneAt?: number | null;
        arrivedAt?: number | null;
        etaMin?: number | null;
      }>,
    ) => {
      for (const member of members) {
        tx.insert(mealMembers)
          .values({
            mealId,
            memberKey: userKey(idOf(member.key)),
            userId: idOf(member.key),
            guestId: null,
            role: member.role,
            status: 'joined' as const,
            joinedAt: member.joinedAt,
            swipeDoneAt: member.swipeDoneAt ?? null,
            etaMin: member.etaMin ?? null,
            etaAt: null,
            arrivedAt: member.arrivedAt ?? null,
            arrivalMethod: member.arrivedAt == null ? null : 'manual',
            createdAt: member.joinedAt,
          })
          .run();
      }
    };

    memberRows(lunchMealId, [
      {
        key: 'me',
        role: 'host',
        joinedAt: timeOn(0, 11 * 60 + 32),
        swipeDoneAt: timeOn(0, 12 * 60 + 5),
      },
      {
        key: 'mei',
        role: 'member',
        joinedAt: timeOn(0, 11 * 60 + 34),
        swipeDoneAt: timeOn(0, 12 * 60 + 4),
      },
      {
        key: 'mia',
        role: 'member',
        joinedAt: timeOn(0, 11 * 60 + 36),
        swipeDoneAt: timeOn(0, 12 * 60 + 6),
      },
      { key: 'azhe', role: 'member', joinedAt: timeOn(0, 11 * 60 + 38) },
    ]);

    memberRows(ramenMealId, [
      { key: 'me', role: 'host', joinedAt: timeOn(0, 11 * 60 + 40) },
      { key: 'mei', role: 'member', joinedAt: timeOn(0, 11 * 60 + 42), etaMin: 3 },
      {
        key: 'azhe',
        role: 'member',
        joinedAt: timeOn(0, 11 * 60 + 41),
        arrivedAt: timeOn(0, 12 * 60 + 3),
      },
      { key: 'mia', role: 'member', joinedAt: timeOn(0, 11 * 60 + 43), etaMin: 5 },
      // v5's fifth 成局 seat is 凱文, who is not in V5.PEOPLE; the stranger who
      // asks to join ramen before 13:00 fills it here.
      { key: 'tomato', role: 'member', joinedAt: timeOn(0, 11 * 60 + 45) },
    ]);

    memberRows(dmPlanMealId, [
      { key: 'me', role: 'host', joinedAt: timeOn(0, 11 * 60 + 41) },
      { key: 'mei', role: 'member', joinedAt: timeOn(0, 11 * 60 + 42) },
    ]);

    memberRows(bobaRamenInviteMealId, [
      { key: 'boba', role: 'host', joinedAt: timeOn(0, 11 * 60 + 50) },
    ]);
    memberRows(eggRamenInviteMealId, [
      { key: 'egg', role: 'host', joinedAt: timeOn(0, 11 * 60 + 45) },
    ]);
    memberRows(bobaDouhuaInviteMealId, [
      { key: 'boba', role: 'host', joinedAt: timeOn(0, 11 * 60 + 35) },
    ]);

    // The 一起滑 deck of s-meals.js: curry, bento, ramen, beef, douhua, egg.
    const deckKeys = ['curry', 'bento', 'ramen', 'beef', 'douhua', 'egg'] as const;
    tx.insert(mealCandidates)
      .values(
        deckKeys.map((key, position) => ({
          mealId: lunchMealId,
          deckRound: 1,
          position,
          placeId: placeIdOf(key),
          why: null,
          createdAt: meAt(meetAt1210, -35),
        })),
      )
      .run();

    const swipeRows: Array<{
      memberKey: string;
      place: string;
      liked: boolean;
      minute: number;
    }> = [];
    const finishLikes: Record<string, readonly string[]> = {
      me: ['curry', 'bento'],
      mei: ['curry', 'ramen'],
      mia: ['curry', 'bento'],
    };
    for (const [person, likedPlaces] of Object.entries(finishLikes)) {
      for (const place of deckKeys) {
        swipeRows.push({
          memberKey: userKey(idOf(person)),
          place,
          liked: likedPlaces.includes(place),
          minute: 12 * 60 + 2,
        });
      }
    }
    // 阿哲 has swiped 5 of the 6 cards and has not finished.
    for (const place of deckKeys.slice(0, 5)) {
      swipeRows.push({
        memberKey: userKey(idOf('azhe')),
        place,
        liked: false,
        minute: 12 * 60 + 7,
      });
    }
    tx.insert(mealSwipes)
      .values(
        swipeRows.map((row) => ({
          mealId: lunchMealId,
          deckRound: 1,
          memberKey: row.memberKey,
          placeId: placeIdOf(row.place),
          liked: row.liked,
          at: timeOn(0, row.minute),
          createdAt: timeOn(0, row.minute),
        })),
      )
      .run();

    tx.insert(mealInvites)
      .values([
        {
          id: ids.next(),
          mealId: bobaRamenInviteMealId,
          fromUserId: idOf('boba'),
          toUserId: meId,
          note: '我也想吃拉麵',
          status: 'pending' as const,
          respondedAt: null,
          createdAt: timeOn(0, 11 * 60 + 52),
        },
        {
          id: ids.next(),
          mealId: eggRamenInviteMealId,
          fromUserId: idOf('egg'),
          toUserId: meId,
          note: '我也是拉麵控',
          status: 'pending' as const,
          respondedAt: null,
          createdAt: timeOn(0, 11 * 60 + 47),
        },
        {
          id: ids.next(),
          mealId: bobaDouhuaInviteMealId,
          fromUserId: idOf('boba'),
          toUserId: meId,
          note: '剛下課，一起吃個飯？',
          status: 'pending' as const,
          respondedAt: null,
          createdAt: timeOn(0, 11 * 60 + 37),
        },
      ])
      .run();

    // ---- chats ----
    tx.insert(conversations)
      .values([
        {
          id: lunchConversationId,
          kind: 'meal' as const,
          mealId: lunchMealId,
          dmKey: null,
          lastMessageAt: timeOn(0, 11 * 60 + 54),
          createdAt: timeOn(0, 11 * 60 + 50),
        },
        {
          id: ramenConversationId,
          kind: 'meal' as const,
          mealId: ramenMealId,
          dmKey: null,
          lastMessageAt: timeOn(0, 12 * 60 + 6),
          createdAt: timeOn(0, 11 * 60 + 58),
        },
        {
          id: dmConversationId,
          kind: 'dm' as const,
          mealId: null,
          dmKey: [meId, idOf('mei')].sort().join('|'),
          lastMessageAt: timeOn(0, 12 * 60 + 3),
          createdAt: timeOn(0, 11 * 60 + 48),
        },
      ])
      .run();

    const memberConversationRows = (
      conversationId: string,
      keys: readonly string[],
      joinedAt: number,
    ): void => {
      tx.insert(conversationMembers)
        .values(
          keys.map((key) => ({
            conversationId,
            memberKey: userKey(idOf(key)),
            lastReadMessageId: null,
            muted: false,
            joinedAt,
            leftAt: null,
            createdAt: joinedAt,
          })),
        )
        .run();
    };
    memberConversationRows(
      lunchConversationId,
      ['me', 'mei', 'mia', 'azhe'],
      timeOn(0, 11 * 60 + 50),
    );
    memberConversationRows(
      ramenConversationId,
      ['me', 'mei', 'azhe', 'mia', 'tomato'],
      timeOn(0, 11 * 60 + 58),
    );
    memberConversationRows(dmConversationId, ['me', 'mei'], timeOn(0, 11 * 60 + 48));

    const messageRows = [
      // s-meals.js "meal" screen: 小美 and 小晴.
      {
        conversationId: lunchConversationId,
        senderKey: userKey(idOf('mei')),
        kind: 'text' as const,
        body: '我想吃咖哩',
        createdAt: timeOn(0, 11 * 60 + 52),
      },
      {
        conversationId: lunchConversationId,
        senderKey: userKey(idOf('me')),
        kind: 'text' as const,
        body: '先滑一輪，人到了再決定',
        createdAt: timeOn(0, 11 * 60 + 54),
      },
      // s-meals.js "meal-chat" screen.
      {
        conversationId: ramenConversationId,
        senderKey: userKey(idOf('azhe')),
        kind: 'text' as const,
        body: '我先去佔位子，12:20 到',
        createdAt: timeOn(0, 11 * 60 + 58),
      },
      {
        conversationId: ramenConversationId,
        senderKey: userKey(idOf('me')),
        kind: 'text' as const,
        body: '好，我 12:25 左右到',
        createdAt: timeOn(0, 11 * 60 + 59),
      },
      {
        conversationId: ramenConversationId,
        senderKey: null,
        kind: 'system' as const,
        body: '阿哲 到了',
        createdAt: timeOn(0, 12 * 60 + 3),
      },
      {
        conversationId: ramenConversationId,
        senderKey: userKey(idOf('mei')),
        kind: 'text' as const,
        body: '幫我點一碗豚骨',
        createdAt: timeOn(0, 12 * 60 + 4),
      },
      {
        conversationId: ramenConversationId,
        senderKey: userKey(idOf('mia')),
        kind: 'text' as const,
        body: '我在路上，五分鐘',
        createdAt: timeOn(0, 12 * 60 + 6),
      },
      // s-people.js "dm" screen (line 110).
      {
        conversationId: dmConversationId,
        senderKey: userKey(idOf('mei')),
        kind: 'text' as const,
        body: '好啊，拉麵！',
        createdAt: timeOn(0, 11 * 60 + 48),
      },
      {
        conversationId: dmConversationId,
        senderKey: userKey(idOf('me')),
        kind: 'text' as const,
        body: '12:30 在店門口見',
        createdAt: timeOn(0, 11 * 60 + 49),
      },
      {
        conversationId: dmConversationId,
        senderKey: userKey(idOf('mei')),
        kind: 'text' as const,
        body: '我先去佔位子',
        createdAt: timeOn(0, 11 * 60 + 50),
      },
      {
        conversationId: dmConversationId,
        senderKey: userKey(idOf('mei')),
        kind: 'text' as const,
        body: '我到附近了，慢慢來',
        createdAt: timeOn(0, 12 * 60 + 3),
      },
    ];
    tx.insert(messages)
      .values(
        messageRows.map((row) => ({
          id: ids.next(),
          conversationId: row.conversationId,
          senderKey: row.senderKey,
          kind: row.kind,
          body: row.body,
          clientId: null,
          createdAt: row.createdAt,
        })),
      )
      .run();

    tx.insert(messageRequests)
      .values({
        id: ids.next(),
        fromUserId: idOf('tomato'),
        toUserId: meId,
        intentId: null,
        body: '嗨！我也想吃拉麵，13:00 前一起嗎？',
        status: 'pending' as const,
        decidedAt: null,
        createdAt: timeOn(0, 11 * 60 + 50),
      })
      .run();

    // WP2.4 browse parity: friend stamps and nearby intents (add rows only).
    seedParityBrowse(tx, PARITY_NOW_MS);
    // WP5.7 rank parity: equal stamps_7d >= 3 and revisit-ordered scores.
    seedParityRank(tx);

    // WP3.5 friends parity: 一起吃過 counts and the co-arrival suggestion.
    // Off by default: the committed seed test reproduces exactly kit.js's
    // seven people, so the parity e2e instance opts in with `parity-friends`.
    if (opts.friends === true) {
      seedParityFriends(tx, PARITY_NOW_MS);
      seedParityMeals(tx, PARITY_NOW_MS);
      // The safety rows ride the same opt-in: the committed seed test pins the
      // seven-person v5 world, so the default seed keeps exactly that cast.
      seedParitySafety(tx, PARITY_NOW_MS);
      // The deck parity meals (choose, deck-win, roulette) are additive too.
      seedParityMealsDeck(tx, PARITY_NOW_MS);
      seedParityMealsTable(tx, PARITY_NOW_MS);
      seedParityPassport(tx, PARITY_NOW_MS);
    }
  });
}

/** A timestamp `offsetMin` minutes away from `at` (used for pre-meal rows). */
function meAt(at: number, offsetMin: number): number {
  return at + offsetMin * 60_000;
}
