/**
 * `meals.get` and `meals.listMine` (`rules.md` §8.9): the full meal view with
 * the ref/privacy rules, the deck progress, the tally gate and the list's
 * last-activity ordering.
 */
import {
  DM_PREVIEW_CHARS,
  MEAL_LIST_AFTER_MEET_MS,
  closesAt,
  haversineM,
  taipeiDay,
  walkMinutes,
  type MealListItem,
  type MealListMineOutput,
  type MealMemberView,
  type MealPlaceView,
  type MealRequestView,
  type MealView,
} from '@bitemap/shared';

import type { DbHandle } from '../db';
import { dailyAlias } from '../privacy/alias';
import { friendIds } from '../social/relations';
import { lastMessageOf, previewBody, senderNamesFor, unreadCount } from '../social/conversations';
import type { Context } from '../trpc/context';
import {
  appKeys,
  hidesMockMeal,
  mealCaller,
  readVersion,
  runtimeOf,
  type MealMemberRow,
  type MealRow,
  type LoadedMeal,
} from './access';
import { decisionView } from './decisions';
import { deckOpened, filtersLocked, readCandidates } from './deck-service';
import { memberDisplayName } from './membership';
import { mealRefOf } from './refs';

interface MemberVisual {
  name: string;
  species: MealMemberView['species'];
  colour: MealMemberView['colour'];
  hat: MealMemberView['hat'];
  acc: MealMemberView['acc'];
}

function memberVisual(h: DbHandle, member: MealMemberRow): MemberVisual {
  if (member.userId !== null) {
    const row = h.sqlite
      .prepare(
        `SELECT display_name AS name, species, colour, hat, acc
           FROM profiles WHERE user_id = ?`,
      )
      .get(member.userId) as MemberVisual | undefined;
    if (row !== undefined) return row;
  }
  if (member.guestId !== null) {
    const row = h.sqlite
      .prepare('SELECT nickname AS name, species, colour FROM meal_guests WHERE id = ?')
      .get(member.guestId) as
      | { name: string; species: MemberVisual['species']; colour: MemberVisual['colour'] }
      | undefined;
    if (row !== undefined) return { ...row, hat: null, acc: null };
  }
  return {
    name: memberDisplayName(h, member.memberKey),
    species: 'pig',
    colour: 'orig',
    hat: null,
    acc: null,
  };
}

function joinedMemberRows(h: DbHandle, mealId: string): MealMemberRow[] {
  const rows = h.sqlite
    .prepare(
      `SELECT * FROM meal_members
        WHERE meal_id = ? AND status = 'joined'
        ORDER BY CASE WHEN role = 'host' THEN 0 ELSE 1 END, joined_at, member_key`,
    )
    .all(mealId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    mealId: row['meal_id'] as string,
    memberKey: row['member_key'] as string,
    userId: (row['user_id'] as string | null) ?? null,
    guestId: (row['guest_id'] as string | null) ?? null,
    role: row['role'] as MealMemberRow['role'],
    status: row['status'] as MealMemberRow['status'],
    joinedAt: row['joined_at'] as number,
    swipeDoneAt: (row['swipe_done_at'] as number | null) ?? null,
    etaMin: (row['eta_min'] as number | null) ?? null,
    etaAt: (row['eta_at'] as number | null) ?? null,
    arrivedAt: (row['arrived_at'] as number | null) ?? null,
    arrivalMethod: (row['arrival_method'] as MealMemberRow['arrivalMethod']) ?? null,
    createdAt: row['created_at'] as number,
  }));
}

function swipedCounts(h: DbHandle, mealId: string, round: number): Map<string, number> {
  const rows = h.sqlite
    .prepare(
      `SELECT member_key AS memberKey, COUNT(*) AS n FROM meal_swipes
        WHERE meal_id = ? AND deck_round = ? GROUP BY member_key`,
    )
    .all(mealId, round) as Array<{ memberKey: string; n: number }>;
  return new Map(rows.map((row) => [row.memberKey, row.n]));
}

function placeView(h: DbHandle, meal: MealRow): MealPlaceView | null {
  if (meal.placeId === null) return null;
  const row = h.sqlite
    .prepare(
      `SELECT id, name, category, lat, lng, address, price_min AS priceMin, price_max AS priceMax
         FROM places WHERE id = ?`,
    )
    .get(meal.placeId) as
    | {
        id: string;
        name: string;
        category: MealPlaceView['category'];
        lat: number;
        lng: number;
        address: string | null;
        priceMin: number | null;
        priceMax: number | null;
      }
    | undefined;
  if (row === undefined) return null;
  const hours = h.sqlite
    .prepare(
      'SELECT weekday, open_min AS openMin, close_min AS closeMin FROM place_hours WHERE place_id = ?',
    )
    .all(row.id) as Array<{ weekday: number; openMin: number; closeMin: number }>;
  const walkM = haversineM(
    { lat: meal.meetLat, lng: meal.meetLng },
    { lat: row.lat, lng: row.lng },
  );
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    lat: row.lat,
    lng: row.lng,
    address: row.address,
    priceMin: row.priceMin,
    priceMax: row.priceMax,
    walkMinFromMeet: walkMinutes(walkM),
    closesAt: closesAt(hours.length === 0 ? null : hours, meal.meetAt),
  };
}

/** The full §8.9 meal view for a joined caller. */
export function mealView(ctx: Context, loaded: LoadedMeal): MealView {
  const { meal, membership } = loaded;
  const caller = mealCaller(ctx);
  const keys = appKeys(ctx);
  const now = Math.trunc(ctx.clock.now());
  const members = joinedMemberRows(ctx.h, meal.id);
  const refs = new Map(
    members.map((member) => [member.memberKey, mealRefOf(keys.mealRef, meal.id, member.memberKey)]),
  );
  const counts = swipedCounts(ctx.h, meal.id, meal.deckRound);
  const friends = caller.userId === null ? new Set<string>() : friendIds(ctx.h, caller.userId);

  const memberViews: MealMemberView[] = members.map((member) => {
    const visual = memberVisual(ctx.h, member);
    return {
      ref: refs.get(member.memberKey) ?? '',
      kind: member.userId === null ? 'guest' : 'user',
      userId:
        member.userId !== null && (member.userId === caller.userId || friends.has(member.userId))
          ? member.userId
          : null,
      name: visual.name,
      species: visual.species,
      colour: visual.colour,
      hat: visual.hat,
      acc: visual.acc,
      role: member.role,
      me: member.memberKey === caller.memberKey,
      swiped: counts.get(member.memberKey) ?? 0,
      done: member.swipeDoneAt !== null,
      etaMin: member.etaMin,
      etaAt: member.etaAt,
      arrivedAt: member.arrivedAt,
    };
  });

  const candidates = readCandidates(ctx.h, meal.id, meal.deckRound);
  const opened = deckOpened(ctx.h, meal.id, meal.deckRound);
  const doneCount = members.filter((member) => member.swipeDoneAt !== null).length;

  const requests: MealRequestView[] = [];
  if (membership.role === 'host') {
    const day = taipeiDay(now);
    const rows = ctx.h.sqlite
      .prepare(
        `SELECT member_key AS memberKey, user_id AS userId, joined_at AS joinedAt
           FROM meal_members
          WHERE meal_id = ? AND status = 'requested'
          ORDER BY joined_at, member_key`,
      )
      .all(meal.id) as Array<{ memberKey: string; userId: string | null; joinedAt: number }>;
    for (const row of rows) {
      if (row.userId === null) continue;
      const profile = ctx.h.sqlite
        .prepare(
          `SELECT species, colour, hat, acc, title_key AS titleKey
             FROM profiles WHERE user_id = ?`,
        )
        .get(row.userId) as
        | {
            species: MealRequestView['species'];
            colour: MealRequestView['colour'];
            hat: MealRequestView['hat'];
            acc: MealRequestView['acc'];
            titleKey: string;
          }
        | undefined;
      if (profile === undefined) continue;
      requests.push({
        ref: mealRefOf(keys.mealRef, meal.id, row.memberKey),
        alias: dailyAlias(row.userId, day, keys.alias),
        species: profile.species,
        colour: profile.colour,
        hat: profile.hat,
        acc: profile.acc,
        titleKey: profile.titleKey,
        requestedAt: row.joinedAt,
      });
    }
  }

  const tally = tallyFor(ctx.h, meal, refs, members);
  const options = ctx.h.sqlite
    .prepare(
      `SELECT o.place_id AS placeId, o.position, o.score, v.member_key AS memberKey
         FROM meal_options o LEFT JOIN meal_votes v
           ON v.meal_id = o.meal_id AND v.place_id = o.place_id
        WHERE o.meal_id = ? ORDER BY o.position, v.member_key`,
    )
    .all(meal.id) as Array<{
    placeId: string;
    position: number;
    score: number;
    memberKey: string | null;
  }>;
  const optionViews = [...new Map(options.map((row) => [row.placeId, row])).values()].map((row) => {
    const voters = options
      .filter((entry) => entry.placeId === row.placeId && entry.memberKey !== null)
      .map((entry) => entry.memberKey as string)
      .filter((key) => members.some((member) => member.memberKey === key));
    return {
      placeId: row.placeId,
      position: row.position,
      score: row.score,
      votes: voters.length,
      voterRefs: voters.map((key) => refs.get(key) ?? '').filter(Boolean),
      myVote: voters.includes(caller.memberKey),
    };
  });

  const pendingInviteCount = (
    ctx.h.sqlite
      .prepare(`SELECT COUNT(*) AS n FROM meal_invites WHERE meal_id = ? AND status = 'pending'`)
      .get(meal.id) as { n: number }
  ).n;

  const conversationId =
    (
      ctx.h.sqlite
        .prepare('SELECT id FROM conversations WHERE meal_id = ? LIMIT 1')
        .get(meal.id) as { id: string } | undefined
    )?.id ?? '';

  const stored = readStoredDecisionSafe(ctx.h, meal.id);

  return {
    id: meal.id,
    version: readVersion(ctx.h, meal.id),
    serverNow: now,
    title: meal.title,
    state: meal.state,
    mode: meal.mode,
    meetAt: meal.meetAt,
    meet: {
      lat: meal.meetLat,
      lng: meal.meetLng,
      label: meal.meetLabel,
      spotId: meal.meetSpotId,
    },
    foodKeys: ctx.h.sqlite
      .prepare(
        'SELECT food_key AS foodKey FROM meal_food_filters WHERE meal_id = ? ORDER BY food_key',
      )
      .all(meal.id)
      .map((row) => (row as { foodKey: MealView['foodKeys'][number] }).foodKey),
    budgetMax: meal.budgetMax,
    openToNearby: meal.openToNearby,
    approvalRequired: meal.approvalRequired,
    womenOnly: meal.womenOnly,
    sameSchoolOnly: meal.sameSchoolOnly,
    capacity: meal.capacity,
    me: {
      ref: refs.get(caller.memberKey) ?? '',
      role: membership.role,
      isGuest: caller.kind === 'guest',
    },
    members: memberViews,
    options: optionViews,
    requests,
    pendingInviteCount,
    deck: {
      round: meal.deckRound,
      opened,
      size: candidates.length,
      doneCount,
      joinedCount: members.length,
      filtersLocked: filtersLocked(ctx.h, meal.id),
    },
    tally,
    decision: stored === null ? null : decisionView(stored),
    place: placeView(ctx.h, meal),
    conversationId,
    canDecideNow: membership.role === 'host' && meal.state === 'choosing',
  };
}

function readStoredDecisionSafe(h: DbHandle, mealId: string) {
  // Imported lazily to keep the module graph acyclic through decisions.ts.
  const row = h.sqlite
    .prepare(
      `SELECT decision_kind AS kind, place_id AS placeId, decided_at AS decidedAt,
              spin_start_at AS spinStartAt
         FROM meals WHERE id = ?`,
    )
    .get(mealId) as
    | {
        kind: MealRow['decisionKind'];
        placeId: string | null;
        decidedAt: number | null;
        spinStartAt: number | null;
      }
    | undefined;
  if (row === undefined || row.kind === null || row.placeId === null || row.decidedAt === null) {
    return null;
  }
  const tied = h.sqlite
    .prepare('SELECT place_id AS placeId FROM meal_roulette WHERE meal_id = ? ORDER BY position')
    .all(mealId)
    .map((entry) => (entry as { placeId: string }).placeId);
  return {
    kind: row.kind,
    placeId: row.placeId,
    decidedAt: row.decidedAt,
    spinStartAt: row.spinStartAt,
    tied,
  };
}

interface TallyRow {
  placeId: string;
  likes: number;
  likerRefs: string[];
}

function tallyFor(
  h: DbHandle,
  meal: MealRow,
  refs: ReadonlyMap<string, string>,
  members: readonly MealMemberRow[],
): TallyRow[] {
  const candidates =
    meal.deckRound === 1
      ? (h.sqlite
          .prepare(
            'SELECT place_id AS placeId, position FROM meal_options WHERE meal_id = ? ORDER BY position',
          )
          .all(meal.id) as Array<{ placeId: string; position: number }>)
      : readCandidates(h, meal.id, meal.deckRound);
  if (candidates.length === 0) return [];
  const joinedKeys = new Set(members.map((member) => member.memberKey));
  const placeholders = candidates.map(() => '?').join(', ');
  const rows = h.sqlite
    .prepare(
      meal.deckRound === 1
        ? `SELECT member_key AS memberKey, place_id AS placeId FROM meal_votes
            WHERE meal_id = ? AND place_id IN (${placeholders})`
        : `SELECT member_key AS memberKey, place_id AS placeId FROM meal_swipes
            WHERE meal_id = ? AND deck_round = ? AND liked = 1
              AND place_id IN (${placeholders})`,
    )
    .all(
      meal.id,
      ...(meal.deckRound === 1 ? [] : [meal.deckRound]),
      ...candidates.map((candidate) => candidate.placeId),
    ) as Array<{
    memberKey: string;
    placeId: string;
  }>;
  const memberOrder = new Map(members.map((member, index) => [member.memberKey, index]));
  const likers = new Map<string, Array<{ ref: string; order: number }>>();
  for (const row of rows) {
    if (!joinedKeys.has(row.memberKey)) continue;
    const list = likers.get(row.placeId) ?? [];
    list.push({
      ref: refs.get(row.memberKey) ?? '',
      order: memberOrder.get(row.memberKey) ?? Number.MAX_SAFE_INTEGER,
    });
    likers.set(row.placeId, list);
  }
  return candidates
    .filter((candidate) => (likers.get(candidate.placeId)?.length ?? 0) > 0)
    .map((candidate) => ({
      placeId: candidate.placeId,
      likes: likers.get(candidate.placeId)?.length ?? 0,
      likerRefs: (likers.get(candidate.placeId) ?? [])
        .sort((left, right) => left.order - right.order)
        .map((entry) => entry.ref),
      position: candidate.position,
    }))
    .sort((left, right) => right.likes - left.likes || left.position - right.position)
    .map(({ placeId, likes, likerRefs }) => ({ placeId, likes, likerRefs }));
}

/** `meals.listMine` (§8.9). */
export function listMineView(
  ctx: Context,
  input: { scope?: 'active' | 'history'; cursor?: string | undefined; limit?: number | undefined },
): MealListMineOutput {
  const rt = runtimeOf(ctx);
  const caller = mealCaller(ctx);
  if (caller.userId === null) throw new Error('listMine needs a user');
  const now = Math.trunc(ctx.clock.now());
  const cutoff = now - MEAL_LIST_AFTER_MEET_MS;
  const limit = input.limit ?? 20;
  const hides = hidesMockMeal(rt, caller.userId);

  const history = input.scope === 'history';
  const rows = ctx.h.sqlite
    .prepare(
      `SELECT m.id, m.title, m.state, m.mode, m.meet_at AS meetAt, m.meet_label AS meetLabel,
              m.place_id AS placeId, m.capacity, m.is_mock AS isMock, m.updated_at AS updatedAt,
              m.open_to_nearby AS openToNearby,
              mm.role, mm.joined_at AS joinedAt, mm.arrived_at AS arrivedAt
         FROM meal_members mm
         JOIN meals m ON m.id = mm.meal_id
        WHERE mm.member_key = ? AND mm.status = 'joined'
          AND ${history ? "m.state IN ('done', 'expired', 'cancelled')" : "m.state IN ('choosing', 'decided', 'done') AND m.meet_at > ?"}
        ORDER BY m.updated_at DESC, m.id DESC`,
    )
    .all(...(history ? [caller.memberKey] : [caller.memberKey, cutoff])) as Array<{
    id: string;
    title: string;
    state: MealRow['state'];
    mode: MealRow['mode'];
    meetAt: number;
    meetLabel: string;
    placeId: string | null;
    capacity: number;
    isMock: number;
    updatedAt: number;
    openToNearby: number;
    role: MealMemberRow['role'];
    arrivedAt: number | null;
  }>;

  const items: MealListItem[] = [];
  for (const row of rows) {
    if (hides && row.isMock === 1) continue;
    const conversationId =
      (
        ctx.h.sqlite
          .prepare('SELECT id FROM conversations WHERE meal_id = ? LIMIT 1')
          .get(row.id) as { id: string } | undefined
      )?.id ?? null;
    const conversation =
      conversationId === null
        ? null
        : (ctx.h.sqlite
            .prepare('SELECT last_message_at AS lastMessageAt FROM conversations WHERE id = ?')
            .get(conversationId) as { lastMessageAt: number } | undefined);
    const last = conversationId === null ? null : lastMessageOf(ctx.h, conversationId);
    const names = senderNamesFor(ctx.h, [last?.senderKey ?? null], caller.userId);
    const joined = (
      ctx.h.sqlite
        .prepare(`SELECT COUNT(*) AS n FROM meal_members WHERE meal_id = ? AND status = 'joined'`)
        .get(row.id) as { n: number }
    ).n;
    const readPointer =
      conversationId === null
        ? null
        : ((
            ctx.h.sqlite
              .prepare(
                'SELECT last_read_message_id AS id FROM conversation_members WHERE conversation_id = ? AND member_key = ?',
              )
              .get(conversationId, caller.memberKey) as { id: string | null } | undefined
          )?.id ?? null);
    const placeName =
      row.placeId === null
        ? null
        : ((
            ctx.h.sqlite.prepare('SELECT name FROM places WHERE id = ?').get(row.placeId) as
              { name: string } | undefined
          )?.name ?? null);
    const lastActivityAt = last?.createdAt ?? conversation?.lastMessageAt ?? row.updatedAt;
    items.push({
      id: row.id,
      title: row.title,
      state: row.state,
      mode: row.mode,
      meetAt: row.meetAt,
      meetLabel: row.meetLabel,
      placeName,
      joinedCount: joined,
      capacity: row.capacity,
      myRole: row.role,
      myArrivedAt: row.arrivedAt,
      conversationId: conversationId ?? '',
      unread:
        conversationId === null
          ? 0
          : unreadCount(ctx.h, conversationId, readPointer, caller.memberKey),
      lastMessage:
        last === null
          ? null
          : {
              body: previewBody(last.body, DM_PREVIEW_CHARS),
              senderName: last.senderKey === null ? null : (names.get(last.senderKey) ?? null),
              at: last.createdAt,
            },
      lastActivityAt,
      isMock: row.isMock === 1,
      openToNearby: row.openToNearby === 1,
    });
  }

  const sorted = items.sort(
    (left, right) => right.lastActivityAt - left.lastActivityAt || (left.id < right.id ? 1 : -1),
  );
  const cursor = parseCursor(input.cursor);
  const filtered =
    cursor === null
      ? sorted
      : sorted.filter(
          (item) =>
            item.lastActivityAt < cursor.at ||
            (item.lastActivityAt === cursor.at && item.id < cursor.id),
        );
  const page = filtered.slice(0, limit + 1);
  const hasMore = page.length > limit;
  const visible = page.slice(0, limit);
  const last = visible[visible.length - 1];
  return {
    items: visible,
    nextCursor: hasMore && last !== undefined ? `${last.lastActivityAt}|${last.id}` : null,
  };
}

function parseCursor(cursor: string | undefined): { at: number; id: string } | null {
  if (cursor === undefined) return null;
  const split = cursor.indexOf('|');
  const at = split < 0 ? Number.NaN : Number(cursor.slice(0, split));
  const id = split < 0 ? '' : cursor.slice(split + 1);
  return Number.isFinite(at) && id !== '' ? { at, id } : null;
}
