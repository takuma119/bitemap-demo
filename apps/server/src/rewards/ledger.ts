import type { DbHandle } from '../db';

export type Tx = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

export type EarnReason =
  | 'stamp'
  | 'first_visit'
  | 'comment'
  | 'chengju'
  | 'checkin'
  | 'contribution'
  | 'levelup'
  | 'welcome';

export const CAPPED_REASONS: readonly EarnReason[] = [
  'stamp',
  'first_visit',
  'comment',
  'chengju',
  'checkin',
  'contribution',
] as const;

export interface EarnInput {
  userId: string;
  reason: EarnReason;
  refType: string;
  refId: string;
  now: number;
  streakIndex?: number;
}

export interface EarnResult {
  bites: number;
  xp: number;
  capped: boolean;
  duplicate: boolean;
  day: string;
}

export interface LedgerCacheMismatch {
  userId: string;
  currency: 'bites' | 'xp';
  cache: number;
  sum: number;
}

export function earnInTx(tx: Tx, input: EarnInput): EarnResult {
  void tx;
  void input;
  throw new Error('not implemented');
}

export function earn(h: DbHandle, input: EarnInput): EarnResult {
  void h;
  void input;
  throw new Error('not implemented');
}

export function bitesEarnedToday(h: DbHandle, userId: string, now: number): number {
  void h;
  void userId;
  void now;
  throw new Error('not implemented');
}

export function auditLedgerCaches(h: DbHandle): LedgerCacheMismatch[] {
  void h;
  throw new Error('not implemented');
}
