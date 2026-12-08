import type { DbHandle } from '../db';
import type { EventHub } from '../realtime/hub';
import type { Tx } from '../rewards/ledger';

export function grantUnlocksInTx(tx: Tx, userId: string, now: number): string[] {
  void tx;
  void userId;
  void now;
  throw new Error('not implemented: grantUnlocksInTx');
}

export function runUnlocks(
  deps: { h: DbHandle; hub: EventHub },
  userId: string,
  now: number,
): string[] {
  void deps;
  void userId;
  void now;
  throw new Error('not implemented: runUnlocks');
}
