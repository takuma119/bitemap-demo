import { describe, expect, it } from 'vitest';

import {
  awayIntentSchema,
  friendIntentSchema,
  friendPinSchema,
  ghostCardSchema,
  ghostSchema,
  peopleGhostInput,
  presenceSnapshotOutput,
  type FriendPin,
  type Ghost,
} from './people-api';

const ID = '01901234-5678-7abc-8def-0123456789ab';

const GHOST: Ghost = {
  ghostId: 'AbCdEfGh_-012345',
  lat: 24.957,
  lng: 121.24,
  alias: '害羞的蛋餅',
  species: 'pig',
  colour: 'orig',
  hat: 'ramen',
  state: 'eat',
  titleKey: 'newbie',
  tasteTags: ['ramen'],
  reliability: { arrived: 3, total: 5 },
  sameSchool: true,
  intent: { foodKey: 'ramen', untilAt: 1_800_000_000_000, seats: 2 },
};

describe('people api schemas', () => {
  it('round-trips a valid ghost', () => {
    expect(ghostSchema.parse(GHOST)).toEqual(GHOST);
  });

  it('rejects a ghost that carries an identity or an accessory', () => {
    expect(ghostSchema.safeParse({ ...GHOST, userId: ID }).success).toBe(false);
    expect(ghostSchema.safeParse({ ...GHOST, acc: 'chopsticks' }).success).toBe(false);
  });

  it('strips the position from a ghost card', () => {
    const cardInput: Record<string, unknown> = { ...GHOST };
    delete cardInput.lat;
    delete cardInput.lng;

    const card = ghostCardSchema.parse(cardInput);
    expect(card).not.toHaveProperty('lat');
    expect(card).not.toHaveProperty('lng');
    expect(ghostCardSchema.safeParse({ ...GHOST, userId: ID }).success).toBe(false);
  });

  it('keeps identities out of an away intent', () => {
    const intent = { foodKey: 'ramen', untilAt: 1_800_000_000_000, seats: 1 };
    expect(awayIntentSchema.parse(intent)).toEqual(intent);
    expect(awayIntentSchema.safeParse({ ...intent, userId: ID }).success).toBe(false);
    expect(awayIntentSchema.safeParse({ ...intent, seats: 4 }).success).toBe(false);
  });

  it('parses a snapshot with ghosts, friend pins and zones', () => {
    const snapshot = {
      nearbyCount: 7,
      ghosts: [GHOST],
      friends: [
        {
          userId: ID,
          displayName: '阿哲',
          species: 'pig',
          colour: 'taro',
          hat: null,
          acc: 'chopsticks',
          lat: 24.958,
          lng: 121.241,
          place: { id: ID, name: '拉麵職人' },
          intent: null,
        },
      ],
      zones: [{ zoneId: 'z1', name: '校門口', lat: 24.957, lng: 121.24, count: 3 }],
      awayIntent: null,
    };
    expect(presenceSnapshotOutput.parse(snapshot)).toEqual(snapshot);
    expect(
      presenceSnapshotOutput.safeParse({
        ...snapshot,
        zones: [{ zoneId: 'z1', name: '校門口', lat: 24.957, lng: 121.24, count: 2 }],
      }).success,
    ).toBe(false);
  });

  it('parses a friend pin with and without an intent', () => {
    const pin: FriendPin = {
      userId: ID,
      displayName: '阿哲',
      species: 'pig',
      colour: 'taro',
      hat: null,
      acc: null,
      lat: 24.958,
      lng: 121.241,
      place: null,
      intent: null,
    };
    expect(friendPinSchema.parse(pin)).toEqual(pin);

    const intent = {
      foodKey: 'ramen' as const,
      untilAt: 1_800_000_000_000,
      seats: 2,
      audience: 'friends' as const,
    };
    expect(friendIntentSchema.parse(intent)).toEqual(intent);
    expect(friendPinSchema.parse({ ...pin, intent })).toEqual({ ...pin, intent });
    expect(friendPinSchema.safeParse({ ...pin, intent: { ...intent, userId: ID } }).success).toBe(
      false,
    );
  });

  it('accepts only a 16-character ghost id', () => {
    expect(peopleGhostInput.parse({ ghostId: GHOST.ghostId })).toEqual({
      ghostId: GHOST.ghostId,
    });
    for (const ghostId of ['short', 'AbCdEfGh_-0123456', 'AbCdEfGh_-01234!']) {
      expect(peopleGhostInput.safeParse({ ghostId }).success, ghostId).toBe(false);
    }
  });
});
