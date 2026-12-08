import { describe, expect, it } from 'vitest';

import {
  presenceUpdateOutput,
  stampsCommentInput,
  stampsSwitchCandidatesOutput,
  stampsSwitchPlaceInput,
  stampsVisitInput,
  stampsVisitOutput,
  visitSummarySchema,
} from './stamps-api';

const ID1 = '01950000-0000-7000-8000-000000000001';
const ID2 = '01950000-0000-7000-8000-000000000002';

const validSummary = {
  visitId: ID1,
  placeId: ID2,
  placeName: '巷口咖哩',
  category: 'curry' as const,
  status: 'dwelling' as const,
  arrivedAt: 1_700_000_000_000,
  dwellMs: 180_000,
  pressed: false,
  countedAt: null,
  method: null,
  nav: true,
  voidReason: null,
};

describe('stamps-api schemas', () => {
  it('parses valid samples and rejects invalid ones', () => {
    expect(visitSummarySchema.parse(validSummary).placeName).toBe('巷口咖哩');
    expect(() => visitSummarySchema.parse({ ...validSummary, dwellMs: -1 })).toThrow();

    expect(stampsVisitInput.parse({ visitId: ID1 }).visitId).toBe(ID1);
    expect(() => stampsVisitInput.parse({ visitId: 'not-a-uuid' })).toThrow();

    expect(
      stampsVisitOutput.parse({
        ...validSummary,
        visitNumber: 1,
        firstVisit: true,
        distinctPlaces: 3,
        rewards: null,
        gear: null,
        comment: null,
      }).visitNumber,
    ).toBe(1);
    expect(() =>
      stampsVisitOutput.parse({
        ...validSummary,
        visitNumber: 0,
        firstVisit: true,
        distinctPlaces: 0,
        rewards: null,
        gear: null,
        comment: null,
      }),
    ).toThrow();

    expect(stampsSwitchPlaceInput.parse({ visitId: ID1, placeId: ID2 }).placeId).toBe(ID2);
    expect(() => stampsSwitchPlaceInput.parse({ visitId: ID1, placeId: 'bad' })).toThrow();

    expect(
      stampsSwitchCandidatesOutput.parse([
        { id: ID2, name: '巷口咖哩', category: 'curry', distanceM: 25 },
      ]),
    ).toHaveLength(1);
    expect(() =>
      stampsSwitchCandidatesOutput.parse([
        { id: ID2, name: '巷口咖哩', category: 'curry', distanceM: 25.5 },
      ]),
    ).toThrow();

    expect(stampsCommentInput.parse({ visitId: ID1, text: ' 好吃 ' }).text).toBe('好吃');
    expect(() => stampsCommentInput.parse({ visitId: ID1, text: '   ' })).toThrow();

    expect(
      presenceUpdateOutput.parse({ townId: ID1, inTown: true, visit: validSummary }).inTown,
    ).toBe(true);
    expect(() =>
      presenceUpdateOutput.parse({ townId: 'bad', inTown: true, visit: null }),
    ).toThrow();
  });
});
