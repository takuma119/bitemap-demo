import type { DbHandle } from '../db';

export interface WipePlan {
  tables: Record<string, number>;
  total: number;
}

export function planWipe(h: DbHandle, opts: { places: boolean }): WipePlan {
  void h;
  void opts;
  throw new Error('not implemented: planWipe');
}

export function runWipe(h: DbHandle, opts: { places: boolean }): WipePlan {
  void h;
  void opts;
  throw new Error('not implemented: runWipe');
}
