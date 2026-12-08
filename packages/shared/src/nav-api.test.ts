import { describe, expect, it } from 'vitest';

import { navRouteInput, navRouteOutput, navStepSchema } from './nav-api';

const ID1 = '01950000-0000-7000-8000-000000000001';
const A = { lat: 24.957, lng: 121.241 };
const B = { lat: 24.958, lng: 121.242 };

describe('nav-api schemas', () => {
  it('parses valid samples and rejects invalid ones', () => {
    const step = {
      maneuver: 'turn',
      modifier: 'left',
      street: '中北路',
      distanceM: 120,
      durationS: 96,
      location: A,
      textZh: '左轉進入中北路',
    };
    expect(navStepSchema.parse(step).maneuver).toBe('turn');
    expect(() => navStepSchema.parse({ ...step, distanceM: -5 })).toThrow();

    expect(
      navRouteInput.parse({ from: A, to: B, placeId: ID1, placeName: '巷口咖哩' }).from,
    ).toEqual(A);
    expect(() => navRouteInput.parse({ from: { lat: 99, lng: 0 }, to: B })).toThrow();

    expect(
      navRouteOutput.parse({
        coords: [A, B],
        distanceM: 150,
        durationS: 120,
        steps: [step],
        fallback: false,
      }).coords,
    ).toHaveLength(2);
    expect(() =>
      navRouteOutput.parse({
        coords: [A],
        distanceM: 0,
        durationS: 0,
        steps: [],
        fallback: true,
      }),
    ).toThrow();
  });
});
