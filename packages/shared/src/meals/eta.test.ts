import { describe, expect, it } from 'vitest';

import { ETA_STALE_MS } from '../constants';
import { etaChip } from './eta';

const NOW = 1_800_000_000_000;

function member(
  fields: Partial<{ etaMin: number | null; etaAt: number | null; arrivedAt: number | null }>,
) {
  return { etaMin: 5, etaAt: NOW, arrivedAt: null, ...fields };
}

describe('etaChip', () => {
  it('keeps the minutes while the ETA is at most three minutes old', () => {
    expect(etaChip(member({ etaMin: 7, etaAt: NOW - (ETA_STALE_MS - 1) }), NOW)).toEqual({
      kind: 'minutes',
      minutes: 7,
    });
    expect(etaChip(member({ etaMin: 7, etaAt: NOW - ETA_STALE_MS }), NOW)).toEqual({
      kind: 'minutes',
      minutes: 7,
    });
  });

  it('falls back to 路上 one millisecond past the stale threshold', () => {
    expect(etaChip(member({ etaAt: NOW - (ETA_STALE_MS + 1) }), NOW)).toEqual({
      kind: 'onTheWay',
    });
  });

  it('lets an arrival win over a fresh or a stale ETA', () => {
    expect(etaChip(member({ etaAt: NOW, arrivedAt: NOW - 60_000 }), NOW)).toEqual({
      kind: 'arrived',
    });
    expect(
      etaChip(member({ etaAt: NOW - ETA_STALE_MS * 2, arrivedAt: NOW - 60_000 }), NOW),
    ).toEqual({ kind: 'arrived' });
  });

  it('returns none without an ETA', () => {
    expect(etaChip(member({ etaMin: null, etaAt: null }), NOW)).toEqual({ kind: 'none' });
  });

  it('still shows the minutes when only the timestamp is missing', () => {
    expect(etaChip(member({ etaMin: 4, etaAt: null }), NOW)).toEqual({
      kind: 'minutes',
      minutes: 4,
    });
  });
});
