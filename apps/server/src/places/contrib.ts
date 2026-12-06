/**
 * Place contributions (`rules.md` §21.1, §21.2): add, edit, confirm hours,
 * history, revert and remove. The router validates, calls these, and maps
 * `ContribFailure` to a TRPCError; every write happens in one transaction.
 */
import {
  CLOSE_PLACE_MIN_USERS,
  DAY_MS,
  EDITS_PER_DAY,
  EDIT_HISTORY_LIMIT,
  EDIT_POSITION_MAX_M,
  HOURS_CONFIRMATIONS_PER_DAY,
  NEW_ACCOUNT_MS,
  PLACES_PER_DAY,
  PLACES_PER_DAY_NEW_ACCOUNT,
  PLACE_REMOVE_WINDOW_MS,
  PLACE_TOWN_RADIUS_FACTOR,
  haversineM,
  normalizeHours,
  taipeiDayStart,
  type Clock,
  type HoursInterval,
  type LatLng,
  type PlaceCreateInput,
  type PlaceCreateOutput,
  type PlaceEditChanges,
  type PlaceEditField,
  type PlaceEditOutput,
  type PlaceEditValue,
  type PlaceHistoryItem,
  type PlaceHistoryOutput,
  type ConfirmHoursOutput,
  type OkOutput,
} from '@bitemap/shared';
import { and, desc, eq, gt, gte, isNull, lt, ne, or, sql } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { placeEdits, placeHours, placeReports, places, towns, users } from '../db/schema';
import { createRuntimeIds } from '../ids';
import { notifyPlaceChanged, type PlaceChangedWhat } from '../realtime/place-changes';
import type { EventHub } from '../realtime/hub';
import { isShadowRestricted } from '../safety/shadow';
import { PLACE_COLUMNS, type PlaceRow } from './browse';
import { findDuplicates } from './duplicates';
import { contributorLabel } from './labels';
import { invalidateSearchIndex } from './search-service';
import { searchInitials, searchName } from './search-index';

/** A contributed failure the router maps to a TRPCError code. */
export type ContribFailureCode =
  | 'outside-town'
  | 'daily-limit'
  | 'too-far'
  | 'not-allowed'
  | 'stale-revert'
  | 'already-reverted'
  | 'not-found';

export class ContribFailure extends Error {
  constructor(readonly failure: ContribFailureCode) {
    super(failure);
    this.name = 'ContribFailure';
  }
}

export interface ContribDeps {
  h: DbHandle;
  hub: EventHub;
  clock: Clock;
  userId: string;
}

interface FieldChange {
  field: PlaceEditField;
  oldValue: PlaceEditValue;
  newValue: PlaceEditValue;
}

/**
 * A JSON column value. Drizzle binds a JS `null` as SQL NULL (which the
 * `NOT NULL` edit columns refuse), so serialise here: `null` becomes `'null'`.
 */
function jsonValue(value: unknown) {
  return sql`${JSON.stringify(value)}`;
}

interface TownRow {
  id: string;
  centerLat: number;
  centerLng: number;
  radiusM: number;
}

function dayBounds(now: number): { start: number; end: number } {
  const start = taipeiDayStart(now);
  return { start, end: start + DAY_MS };
}

function isAdmin(h: DbHandle, userId: string): boolean {
  return (
    h.db.select({ role: users.role }).from(users).where(eq(users.id, userId)).get()?.role ===
    'admin'
  );
}

function isNewAccount(h: DbHandle, userId: string, now: number): boolean {
  const row = h.db
    .select({ createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  return row !== undefined && now - row.createdAt < NEW_ACCOUNT_MS;
}

/** Places this user created on the Taipei day of `now`, any status. */
function createdToday(h: DbHandle, userId: string, now: number): number {
  const { start, end } = dayBounds(now);
  return h.db
    .select({ id: places.id })
    .from(places)
    .where(
      and(eq(places.createdBy, userId), gte(places.createdAt, start), lt(places.createdAt, end)),
    )
    .all().length;
}

/** Non-confirmation edit rows this user made on the Taipei day of `now`. */
function editsToday(h: DbHandle, userId: string, now: number): number {
  const { start, end } = dayBounds(now);
  return h.db
    .select({ id: placeEdits.id })
    .from(placeEdits)
    .where(
      and(
        eq(placeEdits.userId, userId),
        ne(placeEdits.field, 'confirm_hours'),
        gte(placeEdits.createdAt, start),
        lt(placeEdits.createdAt, end),
      ),
    )
    .all().length;
}

function confirmationsToday(h: DbHandle, userId: string, now: number): number {
  const { start, end } = dayBounds(now);
  return h.db
    .select({ id: placeEdits.id })
    .from(placeEdits)
    .where(
      and(
        eq(placeEdits.userId, userId),
        eq(placeEdits.field, 'confirm_hours'),
        gte(placeEdits.createdAt, start),
        lt(placeEdits.createdAt, end),
      ),
    )
    .all().length;
}

function assertEditAllowance(h: DbHandle, userId: string, now: number, rows: number): void {
  if (rows === 0) return;
  if (editsToday(h, userId, now) + rows > EDITS_PER_DAY) {
    throw new ContribFailure('daily-limit');
  }
}

/** The nearest town containing `point` within radius × factor, else a failure. */
function resolveTown(h: DbHandle, point: LatLng): TownRow {
  const rows = h.db
    .select({
      id: towns.id,
      centerLat: towns.centerLat,
      centerLng: towns.centerLng,
      radiusM: towns.radiusM,
    })
    .from(towns)
    .all();

  let best: TownRow | null = null;
  let bestM = Number.POSITIVE_INFINITY;
  for (const row of rows) {
    const distanceM = haversineM(point, { lat: row.centerLat, lng: row.centerLng });
    if (distanceM < bestM) {
      best = row;
      bestM = distanceM;
    }
  }
  if (best === null || bestM > best.radiusM * PLACE_TOWN_RADIUS_FACTOR) {
    throw new ContribFailure('outside-town');
  }
  return best;
}

/** A place that may still be edited: not hidden and not deleted. */
function loadPlace(h: DbHandle, placeId: string): PlaceRow {
  const row = h.db.select(PLACE_COLUMNS).from(places).where(eq(places.id, placeId)).get();
  if (row === undefined || row.status === 'hidden' || row.status === 'deleted') {
    throw new ContribFailure('not-found');
  }
  return row;
}

/** The place's canonical hours: `null` when no rows exist (unknown). */
function loadHours(h: DbHandle, placeId: string): HoursInterval[] | null {
  const rows = h.db
    .select({
      weekday: placeHours.weekday,
      openMin: placeHours.openMin,
      closeMin: placeHours.closeMin,
    })
    .from(placeHours)
    .where(eq(placeHours.placeId, placeId))
    .all();
  if (rows.length === 0) return null;
  return normalizeHours(rows);
}

function hoursEqual(a: HoursInterval[] | null, b: HoursInterval[] | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  return a.every(
    (interval, index) =>
      interval.weekday === b[index]?.weekday &&
      interval.openMin === b[index]?.openMin &&
      interval.closeMin === b[index]?.closeMin,
  );
}

function writeHours(
  h: DbHandle,
  placeId: string,
  hours: HoursInterval[] | null,
  now: number,
): void {
  h.db.delete(placeHours).where(eq(placeHours.placeId, placeId)).run();
  if (hours === null) return;
  const rows = hours.map((interval) => ({
    placeId,
    weekday: interval.weekday,
    openMin: interval.openMin,
    closeMin: interval.closeMin,
    createdAt: now,
  }));
  if (rows.length === 0) return;
  h.db.insert(placeHours).values(rows).run();
}

/** The distinct users with an open 歇業 report on the place. */
function openClosedVoters(h: DbHandle, placeId: string): Set<string> {
  const rows = h.db
    .select({ userId: placeReports.userId })
    .from(placeReports)
    .where(
      and(
        eq(placeReports.placeId, placeId),
        eq(placeReports.kind, 'closed'),
        eq(placeReports.status, 'open'),
      ),
    )
    .all();
  return new Set(rows.map((row) => row.userId));
}

function markClosedReportsDone(h: DbHandle, placeId: string): void {
  h.db
    .update(placeReports)
    .set({ status: 'done' })
    .where(
      and(
        eq(placeReports.placeId, placeId),
        eq(placeReports.kind, 'closed'),
        eq(placeReports.status, 'open'),
      ),
    )
    .run();
}

/** Applies one logged field value to the place row (and its hours). */
function restoreField(
  h: DbHandle,
  placeId: string,
  field: PlaceEditField,
  value: PlaceEditValue,
  now: number,
): void {
  switch (field) {
    case 'name': {
      const name = typeof value === 'string' ? value : '';
      h.db
        .update(places)
        .set({ name, searchName: searchName(name), searchInitials: searchInitials(name) })
        .where(eq(places.id, placeId))
        .run();
      return;
    }
    case 'category': {
      if (typeof value === 'string') {
        h.db
          .update(places)
          .set({ category: value as PlaceRow['category'] })
          .where(eq(places.id, placeId))
          .run();
      }
      return;
    }
    case 'position': {
      if (value !== null && typeof value === 'object' && 'lat' in value && 'lng' in value) {
        h.db
          .update(places)
          .set({ lat: value.lat, lng: value.lng })
          .where(eq(places.id, placeId))
          .run();
      }
      return;
    }
    case 'price': {
      if (value !== null && typeof value === 'object' && 'min' in value && 'max' in value) {
        h.db
          .update(places)
          .set({ priceMin: value.min, priceMax: value.max })
          .where(eq(places.id, placeId))
          .run();
      }
      return;
    }
    case 'hours': {
      writeHours(h, placeId, Array.isArray(value) ? normalizeHours(value) : null, now);
      h.db.update(places).set({ hoursCheckedAt: now }).where(eq(places.id, placeId)).run();
      return;
    }
    case 'status': {
      if (value === 'active' || value === 'closed') {
        h.db.update(places).set({ status: value }).where(eq(places.id, placeId)).run();
        if (value === 'active') markClosedReportsDone(h, placeId);
      }
      return;
    }
    case 'confirm_hours':
      return;
  }
}

function placeChangedWhat(applied: readonly PlaceEditField[]): PlaceChangedWhat {
  if (applied.length === 1 && applied[0] === 'hours') return 'hours';
  if (applied.includes('status')) return 'status';
  return 'info';
}

/** `places.create` (§21.1): duplicates, limits, then one transaction. */
export function createPlace(deps: ContribDeps, input: PlaceCreateInput): PlaceCreateOutput {
  const { h, hub, clock, userId } = deps;
  const now = clock.now();
  const point = { lat: input.lat, lng: input.lng };
  const town = resolveTown(h, point);

  if (input.force !== true) {
    const duplicates = findDuplicates(h, input.name, point);
    if (duplicates.length > 0) return { kind: 'duplicates', duplicates };
  }

  const limit = isNewAccount(h, userId, now) ? PLACES_PER_DAY_NEW_ACCOUNT : PLACES_PER_DAY;
  if (createdToday(h, userId, now) >= limit) throw new ContribFailure('daily-limit');

  const hours =
    input.hours === null || input.hours === undefined ? null : normalizeHours(input.hours);
  const hasHours = hours !== null;
  const ids = createRuntimeIds(clock);
  const id = ids.next();

  h.sqlite.transaction(() => {
    h.db
      .insert(places)
      .values({
        id,
        townId: town.id,
        name: input.name,
        category: input.category,
        lat: input.lat,
        lng: input.lng,
        address: null,
        priceMin: input.priceMin ?? null,
        priceMax: input.priceMax ?? null,
        phone: null,
        website: null,
        source: 'user',
        createdBy: userId,
        rating: null,
        ratingCount: null,
        ratingSource: null,
        osmType: null,
        osmId: null,
        googlePlaceId: null,
        hoursSource: hasHours ? 'user' : 'none',
        hoursRaw: null,
        hoursCheckedAt: hasHours ? now : null,
        status: 'active',
        why: input.note ?? null,
        searchName: searchName(input.name),
        searchInitials: searchInitials(input.name),
        isMock: false,
        updatedAt: now,
        createdAt: now,
      })
      .run();
    if (hours !== null) writeHours(h, id, hours, now);
  })();

  invalidateSearchIndex(h, town.id);
  notifyPlaceChanged(hub, id, 'info');
  return { kind: 'created', id, name: input.name, lat: input.lat, lng: input.lng };
}

/** `places.edit` (§21.2): shadows, close votes, limits, logged fields. */
export function editPlace(
  deps: ContribDeps,
  placeId: string,
  changes: PlaceEditChanges,
): PlaceEditOutput {
  const { h, hub, clock, userId } = deps;
  const now = clock.now();
  const place = loadPlace(h, placeId);
  const currentHours = loadHours(h, placeId);

  const pending: FieldChange[] = [];

  if (changes.name !== undefined && changes.name !== place.name) {
    pending.push({ field: 'name', oldValue: place.name, newValue: changes.name });
  }
  if (changes.category !== undefined && changes.category !== place.category) {
    pending.push({ field: 'category', oldValue: place.category, newValue: changes.category });
  }
  if (changes.lat !== undefined && changes.lng !== undefined) {
    const target = { lat: changes.lat, lng: changes.lng };
    if (haversineM({ lat: place.lat, lng: place.lng }, target) > EDIT_POSITION_MAX_M) {
      throw new ContribFailure('too-far');
    }
    if (target.lat !== place.lat || target.lng !== place.lng) {
      pending.push({
        field: 'position',
        oldValue: { lat: place.lat, lng: place.lng },
        newValue: target,
      });
    }
  }
  const nextMin = changes.priceMin === undefined ? place.priceMin : changes.priceMin;
  const nextMax = changes.priceMax === undefined ? place.priceMax : changes.priceMax;
  if (nextMin !== place.priceMin || nextMax !== place.priceMax) {
    pending.push({
      field: 'price',
      oldValue: { min: place.priceMin, max: place.priceMax },
      newValue: { min: nextMin, max: nextMax },
    });
  }
  if (changes.hours !== undefined) {
    const next = changes.hours === null ? null : normalizeHours(changes.hours);
    if (!hoursEqual(currentHours, next)) {
      pending.push({ field: 'hours', oldValue: currentHours, newValue: next });
    }
  }

  const statusAction =
    changes.status !== undefined && changes.status !== place.status
      ? changes.status === 'closed'
        ? 'close'
        : 'reopen'
      : null;
  const statusValue: PlaceEditValue = changes.status === 'closed' ? 'closed' : 'active';

  if (isShadowRestricted(h, userId, now)) {
    const held = [...pending];
    if (statusAction !== null) {
      held.push({ field: 'status', oldValue: place.status, newValue: statusValue });
    }
    assertEditAllowance(h, userId, now, held.length);
    const ids = createRuntimeIds(clock);
    h.sqlite.transaction(() => {
      for (const change of held) {
        h.db
          .insert(placeEdits)
          .values({
            id: ids.next(),
            placeId,
            userId,
            field: change.field,
            oldValue: jsonValue(change.oldValue),
            newValue: jsonValue(change.newValue),
            held: true,
            createdAt: now,
            revertedAt: null,
            revertedBy: null,
          })
          .run();
      }
    })();
    return { applied: [], held: true, closeVotes: null };
  }

  let closeVotes: number | null = null;
  let statusRow: FieldChange | null = null;
  if (statusAction === 'close') {
    const voters = openClosedVoters(h, placeId);
    voters.add(userId);
    closeVotes = voters.size;
    if (closeVotes >= CLOSE_PLACE_MIN_USERS) {
      statusRow = { field: 'status', oldValue: place.status, newValue: 'closed' };
    }
  } else if (statusAction === 'reopen') {
    statusRow = { field: 'status', oldValue: place.status, newValue: 'active' };
  }

  const rows = statusRow === null ? pending : [...pending, statusRow];
  assertEditAllowance(h, userId, now, rows.length);

  const ids = createRuntimeIds(clock);
  h.sqlite.transaction(() => {
    if (statusAction === 'close') {
      const existing = h.db
        .select({ id: placeReports.id })
        .from(placeReports)
        .where(
          and(
            eq(placeReports.placeId, placeId),
            eq(placeReports.userId, userId),
            eq(placeReports.kind, 'closed'),
            eq(placeReports.status, 'open'),
          ),
        )
        .get();
      if (existing === undefined) {
        h.db
          .insert(placeReports)
          .values({
            id: ids.next(),
            placeId,
            userId,
            kind: 'closed',
            note: null,
            status: 'open',
            createdAt: now,
          })
          .run();
      }
    }

    for (const change of rows) {
      h.db
        .insert(placeEdits)
        .values({
          id: ids.next(),
          placeId,
          userId,
          field: change.field,
          oldValue: jsonValue(change.oldValue),
          newValue: jsonValue(change.newValue),
          held: false,
          createdAt: now,
          revertedAt: null,
          revertedBy: null,
        })
        .run();
      restoreField(h, placeId, change.field, change.newValue, now);
    }

    if (rows.length > 0) {
      h.db.update(places).set({ updatedAt: now }).where(eq(places.id, placeId)).run();
      if (statusRow !== null && statusAction === 'close') markClosedReportsDone(h, placeId);
    }
  })();

  const applied = rows.map((row) => row.field);
  if (applied.length > 0) {
    invalidateSearchIndex(h, place.townId);
    notifyPlaceChanged(hub, placeId, placeChangedWhat(applied));
  }
  return { applied, held: false, closeVotes };
}

/** `places.confirmHours` (§21.2): log a confirmation and reset the anchor. */
export function confirmPlaceHours(deps: ContribDeps, placeId: string): ConfirmHoursOutput {
  const { h, hub, clock, userId } = deps;
  const now = clock.now();
  loadPlace(h, placeId);
  if (confirmationsToday(h, userId, now) >= HOURS_CONFIRMATIONS_PER_DAY) {
    throw new ContribFailure('daily-limit');
  }
  const hours = loadHours(h, placeId);
  const ids = createRuntimeIds(clock);
  h.sqlite.transaction(() => {
    h.db
      .insert(placeEdits)
      .values({
        id: ids.next(),
        placeId,
        userId,
        field: 'confirm_hours',
        oldValue: jsonValue(hours),
        newValue: jsonValue(hours),
        held: false,
        createdAt: now,
        revertedAt: null,
        revertedBy: null,
      })
      .run();
    h.db
      .update(places)
      .set({ hoursCheckedAt: now, updatedAt: now })
      .where(eq(places.id, placeId))
      .run();
  })();
  notifyPlaceChanged(hub, placeId, 'hours');
  return { hoursCheckedAt: now };
}

/** True when a newer, live edit of the same field exists. */
function hasNewerEdit(
  h: DbHandle,
  placeId: string,
  field: PlaceEditField,
  createdAt: number,
  editId: string,
): boolean {
  const row = h.db
    .select({ id: placeEdits.id })
    .from(placeEdits)
    .where(
      and(
        eq(placeEdits.placeId, placeId),
        eq(placeEdits.field, field),
        eq(placeEdits.held, false),
        isNull(placeEdits.revertedAt),
        or(
          gt(placeEdits.createdAt, createdAt),
          and(eq(placeEdits.createdAt, createdAt), gt(placeEdits.id, editId)),
        ),
      ),
    )
    .get();
  return row !== undefined;
}

/** `places.history` (§21.2): the newest visible edits, newest first. */
export function placeHistory(
  h: DbHandle,
  viewerId: string | null,
  placeId: string,
): PlaceHistoryOutput {
  const place = loadPlace(h, placeId);
  const rows = h.db
    .select({
      id: placeEdits.id,
      userId: placeEdits.userId,
      field: placeEdits.field,
      oldValue: placeEdits.oldValue,
      newValue: placeEdits.newValue,
      createdAt: placeEdits.createdAt,
      revertedAt: placeEdits.revertedAt,
    })
    .from(placeEdits)
    .where(
      and(
        eq(placeEdits.placeId, placeId),
        eq(placeEdits.held, false),
        ne(placeEdits.field, 'confirm_hours'),
      ),
    )
    .orderBy(desc(placeEdits.createdAt), desc(placeEdits.id))
    .limit(EDIT_HISTORY_LIMIT)
    .all();

  const admin = viewerId === null ? false : isAdmin(h, viewerId);
  const items: PlaceHistoryItem[] = rows.map((row) => {
    const reverted = row.revertedAt !== null;
    const allowed =
      viewerId !== null &&
      !reverted &&
      (admin || place.createdBy === viewerId) &&
      !hasNewerEdit(h, placeId, row.field, row.createdAt, row.id);
    return {
      editId: row.id,
      field: row.field,
      oldValue: row.oldValue as PlaceEditValue,
      newValue: row.newValue as PlaceEditValue,
      byName: contributorLabel(h, viewerId, row.userId),
      byMe: viewerId !== null && viewerId === row.userId,
      at: row.createdAt,
      reverted,
      canRevert: allowed,
    };
  });
  return { items };
}

/** `places.revertEdit` (§21.2): creator or admin, newest-live check, restore. */
export function revertPlaceEdit(deps: ContribDeps, editId: string): OkOutput {
  const { h, hub, clock, userId } = deps;
  const now = clock.now();
  const edit = h.db.select().from(placeEdits).where(eq(placeEdits.id, editId)).get();
  if (edit === undefined) throw new ContribFailure('not-found');
  const place = loadPlace(h, edit.placeId);
  if (!isAdmin(h, userId) && place.createdBy !== userId) {
    throw new ContribFailure('not-allowed');
  }
  if (edit.revertedAt !== null) throw new ContribFailure('already-reverted');
  if (edit.held) throw new ContribFailure('not-allowed');
  if (hasNewerEdit(h, edit.placeId, edit.field, edit.createdAt, edit.id)) {
    throw new ContribFailure('stale-revert');
  }

  h.sqlite.transaction(() => {
    restoreField(h, edit.placeId, edit.field, edit.oldValue as PlaceEditValue, now);
    h.db
      .update(placeEdits)
      .set({ revertedAt: now, revertedBy: userId })
      .where(eq(placeEdits.id, editId))
      .run();
    h.db.update(places).set({ updatedAt: now }).where(eq(places.id, edit.placeId)).run();
  })();

  invalidateSearchIndex(h, place.townId);
  notifyPlaceChanged(hub, edit.placeId, placeChangedWhat([edit.field]));
  return { ok: true };
}

/** `places.remove` (§21.2): the creator's window, or an admin at any time. */
export function removePlace(deps: ContribDeps, placeId: string): OkOutput {
  const { h, hub, clock, userId } = deps;
  const now = clock.now();
  const place = loadPlace(h, placeId);
  const withinWindow = now - place.createdAt <= PLACE_REMOVE_WINDOW_MS;
  if (!isAdmin(h, userId) && !(place.createdBy === userId && withinWindow)) {
    throw new ContribFailure('not-allowed');
  }
  h.sqlite.transaction(() => {
    h.db
      .update(places)
      .set({ status: 'deleted', updatedAt: now })
      .where(eq(places.id, placeId))
      .run();
  })();
  invalidateSearchIndex(h, place.townId);
  notifyPlaceChanged(hub, placeId, 'status');
  return { ok: true };
}
