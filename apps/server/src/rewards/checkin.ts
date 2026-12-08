import type { BitesCheckInResult, BitesSummary } from '@bitemap/shared';

import type { DbHandle } from '../db';

export function checkIn(h: DbHandle, userId: string, now: number): BitesCheckInResult {
  void h;
  void userId;
  void now;
  throw new Error('not implemented');
}

export function bitesSummary(h: DbHandle, userId: string, now: number): BitesSummary {
  void h;
  void userId;
  void now;
  throw new Error('not implemented');
}
