/**
 * Assembles the privacy engine's inputs (`rules.md` §3) from the in-memory
 * presence store and the database, then evaluates a viewer's snapshot.
 *
 * All reads are batched: one query per table with `IN (...)` for the live
 * subjects, never one query per subject. Nothing here logs a coordinate.
 */
import {
  EXIT_RADIUS_M,
  PRESENCE_PLACE_WINDOW_MS,
  SHADOW_REPORT_THRESHOLD,
  SHADOW_REPORT_WINDOW_MS,
  STRANGER_DELAY_MS,
  haversineM,
  presenceSnapshotOutput,
  type AwayIntent as AwayIntentPayload,
  type Bbox,
  type FriendPin,
  type Ghost,
  type PresenceSnapshotOutput,
  type TasteTag,
  type ZoneCount,
} from '@bitemap/shared';
import { and, asc, eq, gt, gte, inArray, isNull, or } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { reliabilityForUsers } from '../meals/chengju';
import {
  intents,
  places,
  profileTasteTags,
  profiles,
  reports,
  towns,
  townZones,
  users,
  visits,
} from '../db/schema';
import { demoScenarioEnabled } from '../demo/dwell';
import { hidesMock } from '../mock/visibility';
import type { PresenceFix, PresenceStore } from '../presence/store';
import { blockedEitherWaySet, friendIds } from '../social/relations';
import {
  awayIntent,
  delayedFix,
  latestFix,
  nearbyCount,
  viewFor,
  zoneCounts,
  type EngineFix,
  type EngineIntent,
  type EngineKeys,
  type EnginePlace,
  type EngineSubject,
  type EngineViewer,
  type EngineZone,
  type Entry,
  type Relation,
} from './engine';

export interface AssembleInput {
  h: DbHandle;
  presence: PresenceStore;
  viewer: EngineViewer;
  now: number;
  keys: EngineKeys;
  /** The global mock switch; `undefined` counts as on. */
  mockWorld?: boolean;
  /**
   * Stage-demo scenario (`DEMO_SCENARIO`); when on (or the env is on), the
   * featured ghost (handle `danbing`) is assembled as pinned so she stays
   * visible at night near 校門口 during rehearsals.
   */
  demoScenario?: boolean;
}

/** The featured stage-demo ghost's profile handle. */
export const STAGE_DEMO_GHOST_HANDLE = 'danbing';

export interface SnapshotInput extends AssembleInput {
  bbox: Bbox;
  townId?: string;
}

function toEngineFixes(fixes: readonly PresenceFix[]): EngineFix[] {
  return fixes.map((fix) => ({
    lat: fix.lat,
    lng: fix.lng,
    accuracy: fix.accuracy,
    at: fix.receivedAt,
  }));
}

/** The viewer's latest usable fix plus their verified school. */
export function loadViewer(
  h: DbHandle,
  presence: PresenceStore,
  userId: string,
  now: number,
): EngineViewer {
  const fix = latestFix(toEngineFixes(presence.recent(userId, now)), now);
  const row = h.db
    .select({ schoolId: profiles.schoolId, schoolVerifiedAt: profiles.schoolVerifiedAt })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .get();
  const schoolId = row !== undefined && row.schoolVerifiedAt !== null ? row.schoolId : null;
  return { userId, fix, schoolId };
}

interface VisitCandidate {
  status: 'dwelling' | 'counted';
  arrivedAt: number;
  place: EnginePlace;
}

function visitMatches(visit: VisitCandidate, fix: EngineFix | null, referenceNow: number): boolean {
  if (fix === null) return false;
  const active =
    visit.status === 'dwelling' ||
    (visit.status === 'counted' && visit.arrivedAt >= referenceNow - PRESENCE_PLACE_WINDOW_MS);
  return active && haversineM(fix, visit.place) <= EXIT_RADIUS_M;
}

function placeNowFor(
  candidates: readonly VisitCandidate[],
  fix: EngineFix | null,
  now: number,
): EnginePlace | null {
  let best: VisitCandidate | null = null;
  for (const candidate of candidates) {
    if (!visitMatches(candidate, fix, now)) continue;
    if (best === null || candidate.arrivedAt > best.arrivedAt) best = candidate;
  }
  return best === null ? null : best.place;
}

/** Targets with at least `SHADOW_REPORT_THRESHOLD` distinct open reporters. */
function shadowRestrictedSet(h: DbHandle, userIds: readonly string[], now: number): Set<string> {
  const rows = h.db
    .select({ targetUserId: reports.targetUserId, reporterId: reports.reporterId })
    .from(reports)
    .where(
      and(
        inArray(reports.targetUserId, userIds),
        eq(reports.status, 'open'),
        gt(reports.createdAt, now - SHADOW_REPORT_WINDOW_MS),
      ),
    )
    .all();

  const reporters = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.targetUserId === null) continue;
    const set = reporters.get(row.targetUserId) ?? new Set<string>();
    set.add(row.reporterId);
    reporters.set(row.targetUserId, set);
  }

  const restricted = new Set<string>();
  for (const [userId, set] of reporters) {
    if (set.size >= SHADOW_REPORT_THRESHOLD) restricted.add(userId);
  }
  return restricted;
}

function relationFor(
  userId: string,
  blocked: ReadonlySet<string>,
  friends: ReadonlySet<string>,
): Relation {
  if (blocked.has(userId)) return 'blocked';
  if (friends.has(userId)) return 'friend';
  return 'stranger';
}

/** Every live subject except the viewer, with their relation to the viewer. */
export function assembleEntries(input: AssembleInput): Entry[] {
  const { h, presence, viewer, now } = input;
  const candidateIds = presence.userIds(now).filter((id) => id !== viewer.userId);
  if (candidateIds.length === 0) return [];

  const hideMock = hidesMock(h, viewer.userId, input.mockWorld ?? true);
  const userRows = h.db
    .select({ id: users.id, status: users.status, isMock: users.isMock })
    .from(users)
    .where(inArray(users.id, candidateIds))
    .all();
  const activeIds = userRows
    .filter((row) => row.status === 'active' && !(hideMock && row.isMock))
    .map((row) => row.id);
  if (activeIds.length === 0) return [];

  const profileRows = h.db
    .select({
      userId: profiles.userId,
      displayName: profiles.displayName,
      visibility: profiles.visibility,
      homeLat: profiles.homeLat,
      homeLng: profiles.homeLng,
      species: profiles.species,
      colour: profiles.colour,
      hat: profiles.hat,
      acc: profiles.acc,
      titleKey: profiles.titleKey,
      schoolId: profiles.schoolId,
      schoolVerifiedAt: profiles.schoolVerifiedAt,
    })
    .from(profiles)
    .where(inArray(profiles.userId, activeIds))
    .all();
  if (profileRows.length === 0) return [];
  const subjectIds = profileRows.map((row) => row.userId);

  const tagRows = h.db
    .select({
      userId: profileTasteTags.userId,
      tagKey: profileTasteTags.tagKey,
      position: profileTasteTags.position,
    })
    .from(profileTasteTags)
    .where(inArray(profileTasteTags.userId, subjectIds))
    .orderBy(asc(profileTasteTags.userId), asc(profileTasteTags.position))
    .all();
  const tagsByUser = new Map<string, TasteTag[]>();
  for (const row of tagRows) {
    const tags = tagsByUser.get(row.userId) ?? [];
    tags.push(row.tagKey as TasteTag);
    tagsByUser.set(row.userId, tags);
  }

  const intentRows = h.db
    .select({
      userId: intents.userId,
      foodKey: intents.foodKey,
      untilAt: intents.untilAt,
      seats: intents.seats,
      audience: intents.audience,
    })
    .from(intents)
    .where(
      and(inArray(intents.userId, subjectIds), isNull(intents.endedAt), gt(intents.untilAt, now)),
    )
    .all();
  const intentByUser = new Map<string, EngineIntent>();
  for (const row of intentRows) {
    intentByUser.set(row.userId, {
      foodKey: row.foodKey,
      untilAt: row.untilAt,
      seats: row.seats,
      audience: row.audience,
    });
  }

  // Only dwelling visits, or counted visits new enough for either the current
  // or the delayed place test (the delayed window starts earlier).
  const visitRows = h.db
    .select({
      userId: visits.userId,
      status: visits.status,
      arrivedAt: visits.arrivedAt,
      placeId: places.id,
      placeName: places.name,
      lat: places.lat,
      lng: places.lng,
    })
    .from(visits)
    .innerJoin(places, eq(places.id, visits.placeId))
    .where(
      and(
        inArray(visits.userId, subjectIds),
        or(
          eq(visits.status, 'dwelling'),
          and(
            eq(visits.status, 'counted'),
            gte(visits.arrivedAt, now - STRANGER_DELAY_MS - PRESENCE_PLACE_WINDOW_MS),
          ),
        ),
      ),
    )
    .all();
  const visitsByUser = new Map<string, VisitCandidate[]>();
  for (const row of visitRows) {
    if (row.status !== 'dwelling' && row.status !== 'counted') continue;
    const list = visitsByUser.get(row.userId) ?? [];
    list.push({
      status: row.status,
      arrivedAt: row.arrivedAt,
      place: { id: row.placeId, name: row.placeName, lat: row.lat, lng: row.lng },
    });
    visitsByUser.set(row.userId, list);
  }

  const fixesByUser = new Map<string, EngineFix[]>();
  for (const userId of subjectIds) {
    fixesByUser.set(userId, toEngineFixes(presence.recent(userId, now)));
  }

  const featuredGhostId = demoScenarioEnabled(input.demoScenario)
    ? (h.db
        .select({ userId: profiles.userId })
        .from(profiles)
        .where(eq(profiles.handle, STAGE_DEMO_GHOST_HANDLE))
        .get()?.userId ?? null)
    : null;

  const blocked = blockedEitherWaySet(h, viewer.userId);
  const friends = friendIds(h, viewer.userId);
  const restricted = shadowRestrictedSet(h, subjectIds, now);
  const reliabilityByUser = reliabilityForUsers(h, subjectIds);

  const entries: Entry[] = [];
  for (const row of profileRows) {
    const fixes = fixesByUser.get(row.userId) ?? [];
    const latest = latestFix(fixes, now);
    const delayed = delayedFix(fixes, now);
    const candidates = visitsByUser.get(row.userId) ?? [];
    const homeZone =
      row.homeLat !== null && row.homeLng !== null ? { lat: row.homeLat, lng: row.homeLng } : null;

    const subject: EngineSubject = {
      userId: row.userId,
      mode: row.visibility,
      homeZone,
      fixes,
      restricted: restricted.has(row.userId),
      displayName: row.displayName,
      species: row.species,
      colour: row.colour,
      hat: row.hat ?? null,
      acc: row.acc ?? null,
      titleKey: row.titleKey,
      tasteTags: tagsByUser.get(row.userId) ?? [],
      reliability: reliabilityByUser.get(row.userId) ?? null,
      schoolId: row.schoolVerifiedAt !== null ? row.schoolId : null,
      intent: intentByUser.get(row.userId) ?? null,
      placeNow: placeNowFor(candidates, latest, now),
      eatingAtDelayed: candidates.some((visit) =>
        visitMatches(visit, delayed, now - STRANGER_DELAY_MS),
      ),
      stageDemoPinned: featuredGhostId !== null && row.userId === featuredGhostId,
    };
    entries.push({
      subject,
      relation: relationFor(row.userId, blocked, friends),
    });
  }

  return entries;
}

function inBbox(point: { lat: number; lng: number }, bbox: Bbox): boolean {
  return (
    point.lat >= bbox.south &&
    point.lat <= bbox.north &&
    point.lng >= bbox.west &&
    point.lng <= bbox.east
  );
}

/** The viewer's map snapshot (`presence.snapshot`). */
export function buildSnapshot(input: SnapshotInput): PresenceSnapshotOutput {
  const entries = assembleEntries(input);
  const ghosts: Ghost[] = [];
  const friends: FriendPin[] = [];

  for (const entry of entries) {
    const view = viewFor(input.viewer, entry, input.now, input.keys);
    if (view === null) continue;
    if (view.kind === 'ghost') {
      if (inBbox(view.ghost, input.bbox)) ghosts.push(view.ghost);
    } else if (inBbox(view.friend, input.bbox)) {
      friends.push(view.friend);
    }
  }

  let zones: ZoneCount[] = [];
  let intent: AwayIntentPayload | null = null;
  if (input.townId !== undefined) {
    const town = input.h.db
      .select({
        id: towns.id,
        centerLat: towns.centerLat,
        centerLng: towns.centerLng,
        radiusM: towns.radiusM,
      })
      .from(towns)
      .where(eq(towns.id, input.townId))
      .get();
    if (town !== undefined) {
      const zoneRows = input.h.db
        .select({
          id: townZones.id,
          name: townZones.name,
          centerLat: townZones.centerLat,
          centerLng: townZones.centerLng,
          radiusM: townZones.radiusM,
        })
        .from(townZones)
        .where(eq(townZones.townId, town.id))
        .orderBy(asc(townZones.createdAt))
        .all();
      const engineZones: EngineZone[] = zoneRows.map((row) => ({
        zoneId: row.id,
        name: row.name,
        lat: row.centerLat,
        lng: row.centerLng,
        radiusM: row.radiusM,
      }));
      zones = zoneCounts(input.viewer, engineZones, entries, input.now);
      intent = awayIntent(
        input.viewer,
        { lat: town.centerLat, lng: town.centerLng, radiusM: town.radiusM },
        entries,
        input.now,
      );
    }
  }

  return presenceSnapshotOutput.parse({
    nearbyCount: nearbyCount(input.viewer, entries, input.now),
    ghosts,
    friends,
    zones,
    awayIntent: intent,
  });
}
