/**
 * Wire contracts for the map's social layer (`rules.md` §3–§4,
 * `data-and-api.md` §2 `presence` and `people`): what a stranger's ghost may
 * carry, what a friend pin may carry, and the ghost card. Every schema that
 * describes another person is `.strict()` — a stray `userId`, `acc` or raw
 * coordinate fails parsing instead of leaking through the wire.
 */
import { z } from 'zod';

import { intentAudience } from './intents-api';
import { acc, colour, foodKey, hat, id, latLng, species, tasteTag } from './schemas';

/** A map bounding box; `presence.snapshot` only looks inside it. */
export const bbox = z.object({
  west: latLng.shape.lng,
  south: latLng.shape.lat,
  east: latLng.shape.lng,
  north: latLng.shape.lat,
});

export type Bbox = z.infer<typeof bbox>;

/** An active intent as strangers may see it (no identities). */
export const awayIntentSchema = z
  .object({
    foodKey,
    untilAt: z.number().int(),
    seats: z.number().int().min(1).max(3),
  })
  .strict();

export type AwayIntent = z.infer<typeof awayIntentSchema>;

/** A friend's active intent; friends see intents of either audience (§7). */
export const friendIntentSchema = awayIntentSchema.extend({ audience: intentAudience }).strict();

export type FriendIntent = z.infer<typeof friendIntentSchema>;

/** One stranger ghost on the map: jittered cell centre, alias, no identity. */
export const ghostSchema = z
  .object({
    ghostId: z.string().length(16),
    lat: latLng.shape.lat,
    lng: latLng.shape.lng,
    alias: z.string().min(1),
    species,
    colour,
    hat: hat.nullable(),
    state: z.enum(['eat', 'idle']),
    titleKey: z.string().min(1),
    tasteTags: z.array(tasteTag),
    reliability: z
      .object({ arrived: z.number().int().min(0), total: z.number().int().min(0) })
      .nullable(),
    sameSchool: z.boolean(),
    intent: awayIntentSchema.nullable(),
  })
  .strict();

export type Ghost = z.infer<typeof ghostSchema>;

/** A friend's pin: named, at a place or at their jittered position. */
export const friendPinSchema = z
  .object({
    userId: id,
    displayName: z.string().min(1),
    species,
    colour,
    hat: hat.nullable(),
    acc: acc.nullable(),
    lat: latLng.shape.lat,
    lng: latLng.shape.lng,
    place: z
      .object({ id, name: z.string().min(1) })
      .strict()
      .nullable(),
    intent: friendIntentSchema.nullable(),
  })
  .strict();

export type FriendPin = z.infer<typeof friendPinSchema>;

/** 「附近 N 人」 per town zone; only published at `ZONE_MIN_COUNT` or more. */
export const zoneCountSchema = z.object({
  zoneId: z.string().min(1),
  name: z.string().min(1),
  lat: latLng.shape.lat,
  lng: latLng.shape.lng,
  count: z.number().int().min(3),
});

export type ZoneCount = z.infer<typeof zoneCountSchema>;

/** `presence.snapshot` input. */
export const presenceSnapshotInput = z.object({
  bbox,
  townId: z.string().min(1).optional(),
});

export type PresenceSnapshotInput = z.infer<typeof presenceSnapshotInput>;

/** `presence.snapshot` result: counts, ghosts, friend pins and away intent. */
export const presenceSnapshotOutput = z.object({
  nearbyCount: z.number().int().min(0),
  ghosts: z.array(ghostSchema),
  friends: z.array(friendPinSchema),
  zones: z.array(zoneCountSchema),
  awayIntent: awayIntentSchema.nullable(),
});

export type PresenceSnapshotOutput = z.infer<typeof presenceSnapshotOutput>;

/** `people.ghost` input: the base64url ghost id. */
export const peopleGhostInput = z.object({
  ghostId: z.string().regex(/^[A-Za-z0-9_-]{16}$/, 'expected a 16-character ghost id'),
});

export type PeopleGhostInput = z.infer<typeof peopleGhostInput>;

/** A ghost card: the ghost payload without the display position. */
export const ghostCardSchema = ghostSchema.omit({ lat: true, lng: true }).strict();

export type GhostCard = z.infer<typeof ghostCardSchema>;
