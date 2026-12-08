import { describe, expect, it } from 'vitest';

import { nextVisitRoute, type VisitRouteLocation, type VisitRouteState } from './visitRoute';

const VISIT: VisitRouteState = {
  visitId: 'visit-1',
  placeName: '拉麵職人',
  nav: false,
  notify: false,
};

const HOME: VisitRouteLocation = { screen: 'map-home', visitId: null };
const NAV: VisitRouteLocation = { screen: 'map-nav', visitId: null };
const ARRIVE: VisitRouteLocation = { screen: 'map-arrive', visitId: 'visit-1' };
const STAMP: VisitRouteLocation = { screen: 'stamp', visitId: 'visit-1' };
const DRY: VisitRouteLocation = { screen: 'stamp-dry', visitId: 'visit-1' };
const OTHER_VISIT: VisitRouteLocation = { screen: 'map-arrive', visitId: 'visit-2' };

describe('nextVisitRoute', () => {
  it('opens map-arrive for a dwelling nav visit from anywhere but its own flow', () => {
    for (const location of [HOME, NAV, DRY, OTHER_VISIT]) {
      expect(nextVisitRoute({ ...VISIT, nav: true }, 'dwelling', location)).toEqual({
        kind: 'arrive',
        visitId: 'visit-1',
      });
    }
  });

  it('does nothing when already on that visit’s arrival or stamp screen', () => {
    for (const location of [ARRIVE, STAMP]) {
      expect(nextVisitRoute({ ...VISIT, nav: true }, 'dwelling', location)).toEqual({
        kind: 'none',
      });
    }
  });

  it('shows the map prompt only for a non-nav dwelling visit on map-home', () => {
    expect(nextVisitRoute(VISIT, 'dwelling', HOME)).toEqual({
      kind: 'prompt',
      visitId: 'visit-1',
      placeName: '拉麵職人',
    });
    for (const location of [NAV, ARRIVE, STAMP, DRY]) {
      expect(nextVisitRoute(VISIT, 'dwelling', location)).toEqual({ kind: 'none' });
    }
  });

  it('moves to stamp-dry when the watched visit counts on its flow screens', () => {
    for (const location of [ARRIVE, STAMP]) {
      expect(nextVisitRoute(VISIT, 'counted', location)).toEqual({
        kind: 'stamp-dry',
        visitId: 'visit-1',
      });
    }
  });

  it('toasts a counted visit elsewhere only after 乾了叫我', () => {
    for (const location of [HOME, NAV, DRY, OTHER_VISIT]) {
      expect(nextVisitRoute(VISIT, 'counted', location)).toEqual({ kind: 'none' });
      expect(nextVisitRoute({ ...VISIT, notify: true }, 'counted', location)).toEqual({
        kind: 'toast',
        visitId: 'visit-1',
        placeName: '拉麵職人',
      });
    }
  });

  it('shows the voided sheet only on that visit’s flow screens', () => {
    for (const location of [ARRIVE, STAMP]) {
      expect(nextVisitRoute(VISIT, 'voided', location)).toEqual({
        kind: 'voided',
        visitId: 'visit-1',
      });
    }
    for (const location of [HOME, NAV, DRY, OTHER_VISIT]) {
      expect(nextVisitRoute(VISIT, 'voided', location)).toEqual({ kind: 'none' });
    }
  });

  it('does nothing for a skipped visit or a blank visit id', () => {
    expect(nextVisitRoute(VISIT, 'skipped', ARRIVE)).toEqual({ kind: 'none' });
    expect(nextVisitRoute({ ...VISIT, visitId: '', nav: true }, 'dwelling', NAV)).toEqual({
      kind: 'none',
    });
  });
});
