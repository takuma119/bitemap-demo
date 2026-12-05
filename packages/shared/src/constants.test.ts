import { describe, expect, it } from 'vitest';

import { EVENT_REPLAY_MS, NIGHT_END_MIN, NIGHT_START_MIN } from './constants';
import { isNight, taipeiTimeAt } from './time';

describe('constants', () => {
  it('replays realtime events for ten minutes', () => {
    expect(EVENT_REPLAY_MS).toBe(600_000);
  });

  it('isNight agrees with the night-window constants at every minute of a day', () => {
    const day = '2026-12-05';
    for (let minute = 0; minute < 1440; minute += 1) {
      const direct = minute >= NIGHT_START_MIN || minute < NIGHT_END_MIN;
      expect(isNight(taipeiTimeAt(day, minute)), `minute=${minute}`).toBe(direct);
    }
  });
});
