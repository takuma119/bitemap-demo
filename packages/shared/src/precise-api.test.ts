import { describe, expect, it } from 'vitest';

import {
  PRECISE_ERRORS,
  preciseMineSchema,
  preciseStartInput,
  preciseVisibleSchema,
} from './precise-api';

const ID = '01901234-5678-7abc-8def-0123456789ab';
const MEAL_ID = '01901234-5678-7abc-8def-0123456789ac';

const VALID = {
  friendIds: [ID],
  duration: '15m' as const,
  consent: true as const,
};

const VISIBLE = {
  sharerId: ID,
  displayName: '阿哲',
  species: 'pig' as const,
  colour: 'taro' as const,
  hat: null,
  acc: null,
  endsAt: 1_800_000_000_000,
  position: { lat: 24.958, lng: 121.241, at: 1_800_000_000_000 },
  privacyZone: false,
};

describe('precise api schemas', () => {
  it('offers the four share durations', () => {
    for (const duration of ['15m', '1h', 'meal', '8h'] as const) {
      const input =
        duration === 'meal' ? { ...VALID, duration, mealId: MEAL_ID } : { ...VALID, duration };
      expect(preciseStartInput.safeParse(input).success, duration).toBe(true);
    }
  });

  it('pairs a meal duration with exactly one meal id', () => {
    expect(preciseStartInput.safeParse({ ...VALID, duration: 'meal' }).success).toBe(false);
    expect(preciseStartInput.safeParse({ ...VALID, mealId: MEAL_ID }).success).toBe(false);
    expect(preciseStartInput.safeParse({ ...VALID, duration: '1h', mealId: MEAL_ID }).success).toBe(
      false,
    );
  });

  it('requires consent, 1–10 unique targets and no duplicate check left to the server', () => {
    expect(preciseStartInput.safeParse({ ...VALID, consent: false }).success).toBe(false);
    expect(preciseStartInput.safeParse({ ...VALID, friendIds: [] }).success).toBe(false);
    expect(preciseStartInput.safeParse({ ...VALID, friendIds: Array(11).fill(ID) }).success).toBe(
      false,
    );
    expect(preciseStartInput.safeParse({ ...VALID, friendIds: Array(10).fill(ID) }).success).toBe(
      true,
    );
  });

  it('keeps a visible share free of the sharer user id and other extras', () => {
    expect(preciseVisibleSchema.parse(VISIBLE)).toEqual(VISIBLE);
    expect(preciseVisibleSchema.safeParse({ ...VISIBLE, userId: ID }).success).toBe(false);
    expect(preciseVisibleSchema.safeParse({ ...VISIBLE, lat: 24.958 }).success).toBe(false);
    expect(
      preciseVisibleSchema.safeParse({ ...VISIBLE, position: null, privacyZone: true }).success,
    ).toBe(true);
  });

  it('round-trips my share with its targets', () => {
    const mine = {
      shareId: ID,
      duration: 'meal' as const,
      startedAt: 1_800_000_000_000,
      endsAt: 1_800_000_000_000,
      targets: [{ userId: ID, displayName: '阿哲' }],
    };
    expect(preciseMineSchema.parse(mine)).toEqual(mine);
    expect(preciseMineSchema.safeParse({ ...mine, userId: ID }).success).toBe(false);
  });

  it('has the precise-share error copy', () => {
    expect(PRECISE_ERRORS.tooNew).toBe('成為好友未滿 24 小時，還不能分享');
  });
});
