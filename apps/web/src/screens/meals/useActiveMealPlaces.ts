/**
 * Tracks every active meal group tied to a place so the map overlays can show
 * a floating meal bubble: my own `choosing`/`decided` meals (candidate options
 * or the decided restaurant) and other people's nearby open meals
 * (`meals.joinable`). Groups are grouped by place, mine first, so a restaurant
 * hosting several meals can adapt its bubble instead of stacking pills.
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import type {
  AccKey,
  ColourKey,
  HatKey,
  MealTableSummary,
  MealView,
  SpeciesKey,
} from '@bitemap/shared';

import { useTRPC } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';

export interface PlaceMealAvatar {
  species: SpeciesKey;
  colour: ColourKey;
  hat?: HatKey | null;
  acc?: AccKey | null;
}

export interface PlaceMealGroup {
  mealId: string;
  kind: 'mine' | 'open';
  title: string;
  meetAt: number;
  joinedCount: number;
  capacity: number;
  avatars: PlaceMealAvatar[];
}

export interface ActiveMealPlaces {
  /** Maps a placeId to all active/open meal groups at that restaurant (mine first, then earliest meetAt). */
  groupsByPlace: ReadonlyMap<string, PlaceMealGroup[]>;
  /** Backwards-compatible map of placeId -> first active mealId (preferring mine). */
  mealIdByPlace: ReadonlyMap<string, string>;
  /** Stable signature string that changes only when the grouped meal data changes. */
  signature: string;
}

function compareGroups(a: PlaceMealGroup, b: PlaceMealGroup): number {
  if (a.kind !== b.kind) return a.kind === 'mine' ? -1 : 1;
  if (a.meetAt !== b.meetAt) return a.meetAt - b.meetAt;
  if (a.mealId < b.mealId) return -1;
  if (a.mealId > b.mealId) return 1;
  return 0;
}

/**
 * Groups my active meals and nearby open tables by place. My meals are added
 * first and win the dedupe: a meal that is both mine and joinable appears
 * only once, as `mine`.
 */
function buildGroupsByPlace(
  meals: ReadonlyArray<MealView | undefined>,
  tables: readonly MealTableSummary[],
): Map<string, PlaceMealGroup[]> {
  const byPlace = new Map<string, PlaceMealGroup[]>();
  const seen = new Set<string>();
  const add = (placeId: string, group: PlaceMealGroup): void => {
    const key = `${placeId}:${group.mealId}`;
    if (seen.has(key)) return;
    seen.add(key);
    const list = byPlace.get(placeId);
    if (list !== undefined) list.push(group);
    else byPlace.set(placeId, [group]);
  };

  for (const meal of meals) {
    if (meal === undefined || (meal.state !== 'choosing' && meal.state !== 'decided')) continue;
    const placeIds = new Set<string>();
    if (meal.place !== null) placeIds.add(meal.place.id);
    for (const option of meal.options) placeIds.add(option.placeId);
    if (placeIds.size === 0) continue;
    const group: PlaceMealGroup = {
      kind: 'mine',
      mealId: meal.id,
      title: meal.title,
      meetAt: meal.meetAt,
      joinedCount: meal.members.length,
      capacity: meal.capacity,
      avatars: meal.members.map((member) => ({
        species: member.species,
        colour: member.colour,
        hat: member.hat,
        acc: member.acc,
      })),
    };
    for (const placeId of placeIds) add(placeId, group);
  }

  for (const table of tables) {
    // `placeId`/`candidatePlaceIds`/`seats` are added to the shared schema in
    // parallel; read them defensively until they land.
    const tablePlaceId = (table as { placeId?: string | null }).placeId ?? null;
    const tableCandidates = (table as { candidatePlaceIds?: string[] }).candidatePlaceIds ?? [];
    const tableSeats = (table as { seats?: Array<{ species: SpeciesKey; colour: ColourKey }> })
      .seats;
    const placeIds = new Set<string>();
    for (const placeId of [tablePlaceId, ...tableCandidates]) {
      if (placeId !== null && placeId !== '') placeIds.add(placeId);
    }
    if (placeIds.size === 0) continue;
    const group: PlaceMealGroup = {
      kind: 'open',
      mealId: table.id,
      title: `${table.host.name} 的開放飯局`,
      meetAt: table.meetAt,
      joinedCount: table.joinedCount,
      capacity: table.capacity,
      avatars:
        tableSeats !== undefined && tableSeats.length > 0
          ? tableSeats
          : [
              {
                species: table.host.species,
                colour: table.host.colour,
                hat: table.host.hat,
                acc: table.host.acc,
              },
            ],
    };
    for (const placeId of placeIds) add(placeId, group);
  }

  for (const groups of byPlace.values()) groups.sort(compareGroups);
  return byPlace;
}

function signatureFor(groupsByPlace: ReadonlyMap<string, PlaceMealGroup[]>): string {
  const parts: string[] = [];
  for (const placeId of [...groupsByPlace.keys()].sort()) {
    for (const group of groupsByPlace.get(placeId) ?? []) {
      const avatars = group.avatars.map((avatar) => `${avatar.species}.${avatar.colour}`).join('+');
      parts.push(
        `${placeId}:${group.mealId}:${group.kind}:${group.meetAt}:${group.joinedCount}:${avatars}`,
      );
    }
  }
  return parts.join('|');
}

export function useActiveMealPlaces(
  enabled: boolean,
  origin?: { lat: number; lng: number } | null,
): ActiveMealPlaces {
  const trpc = useTRPC();
  const list = useQuery({
    ...trpc.meals.listMine.queryOptions({ scope: 'active', limit: 20 }),
    enabled,
    retry: false,
  });

  const activeMealIds = useMemo(
    () =>
      (list.data?.items ?? [])
        .filter((item) => item.state === 'choosing' || item.state === 'decided')
        .map((item) => item.id),
    [list.data?.items],
  );

  const details = useQueries({
    queries: activeMealIds.map((id) => ({
      ...trpc.meals.get.queryOptions({ id }),
      enabled,
      retry: false,
    })),
  });

  const joinable = useQuery({
    ...trpc.meals.joinable.queryOptions(origin ?? DEFAULT_MAP_CENTER),
    enabled,
    retry: false,
  });

  const grouped = buildGroupsByPlace(
    details.map((query) => query.data),
    joinable.data?.tables ?? [],
  );
  const signature = signatureFor(grouped);

  const groupsByPlace = useMemo(
    () => grouped,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `signature` captures every grouped entry deterministically
    [signature],
  );

  const mealIdByPlace = useMemo(() => {
    const map = new Map<string, string>();
    for (const [placeId, groups] of groupsByPlace) {
      const first = groups[0];
      if (first !== undefined) map.set(placeId, first.mealId);
    }
    return map;
  }, [groupsByPlace]);

  return { groupsByPlace, mealIdByPlace, signature };
}
