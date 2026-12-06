/**
 * Crowd-tag votes (`rules.md` §21.3). Reads return all six tags in catalog
 * order; a vote toggles idempotently and is visible on active places only.
 */
import {
  CROWD_TAGS,
  CROWD_TAG_MIN_VOTES,
  type Clock,
  type CrowdTag,
  type CrowdTagCount,
} from '@bitemap/shared';
import { and, eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { placeTagVotes, places } from '../db/schema';
import type { EventHub } from '../realtime/hub';
import { notifyPlaceChanged } from '../realtime/place-changes';
import { loadPlaceExtras } from './browse';
import { ContribFailure } from './contrib';

/** Builds the six catalog tags with the viewer's own vote and the shown flag. */
export function crowdTagCounts(
  h: DbHandle,
  placeId: string,
  viewerId: string | null,
  votes: Readonly<Record<string, number>>,
): CrowdTagCount[] {
  const mine = new Set<string>();
  if (viewerId !== null) {
    const rows = h.db
      .select({ tagKey: placeTagVotes.tagKey })
      .from(placeTagVotes)
      .where(and(eq(placeTagVotes.placeId, placeId), eq(placeTagVotes.userId, viewerId)))
      .all();
    for (const row of rows) mine.add(row.tagKey);
  }
  return CROWD_TAGS.map((tag) => {
    const count = votes[tag.key] ?? 0;
    return {
      key: tag.key,
      votes: count,
      mine: mine.has(tag.key),
      shown: count >= CROWD_TAG_MIN_VOTES,
    };
  });
}

export interface VoteDeps {
  h: DbHandle;
  hub: EventHub;
  clock: Clock;
  userId: string;
}

/** `places.vote` (§21.3): insert or delete one vote and return the six tags. */
export function voteCrowdTag(
  deps: VoteDeps,
  placeId: string,
  tagKey: CrowdTag,
  on: boolean,
): { tags: CrowdTagCount[] } {
  const { h, hub, clock, userId } = deps;
  const place = h.db
    .select({ status: places.status })
    .from(places)
    .where(eq(places.id, placeId))
    .get();
  if (place === undefined || place.status !== 'active') throw new ContribFailure('not-found');

  const changed = on
    ? h.db
        .insert(placeTagVotes)
        .values({ placeId, tagKey, userId, createdAt: clock.now() })
        .onConflictDoNothing()
        .run().changes > 0
    : h.db
        .delete(placeTagVotes)
        .where(
          and(
            eq(placeTagVotes.placeId, placeId),
            eq(placeTagVotes.tagKey, tagKey),
            eq(placeTagVotes.userId, userId),
          ),
        )
        .run().changes > 0;

  if (changed) notifyPlaceChanged(hub, placeId, 'tags');
  const extras = loadPlaceExtras(h, [placeId]).get(placeId);
  return { tags: crowdTagCounts(h, placeId, userId, extras?.tagVotes ?? {}) };
}
