/**
 * Pure visits / arrival state machine (`rules.md` §9).
 *
 * Rules:
 * - Accurate fix = `accuracy ≤ MAX_POSITION_ACCURACY_M`. Inaccurate fixes are never position evidence: in `dwelling` they only set `lastFixAt = now`; in every other state they change nothing.
 * - Place choice for an accurate fix: places with `!stampedToday` and distance ≤ `ENTER_RADIUS_M`; `navPlaceId` wins if it is among them, else the nearest (tie → smaller id). The candidate's `nav` = (chosen id === navPlaceId).
 * - `none` + accurate fix choosing P → `candidate(P, [fix])`; choosing nothing → `none`.
 * - `candidate(P)` + accurate fix choosing P (same nav flag) → append `{lat,lng,at: now}`; if `now − previous fix at ≥ GAP_LIMIT_MS` restart the window with this fix. Non-nav: drop the oldest fixes until all remaining fixes are pairwise ≤ `ENTER_FIX_CLUSTER_M`; enter when ≥ `ENTER_MIN_FIXES` remain and `last.at − first.at ≥ ENTER_FIX_SPAN_MS`. Nav: enter when ≥ 2 fixes and `last.at − first.at ≥ NAV_ENTER_FIX_SPAN_MS` (no cluster rule). Choosing another place Q → `candidate(Q, [fix])`; choosing nothing → `none`.
 * - Enter → `dwelling{placeId, place, nav, arrivedAt: first.at of the window, lastInAt: now, lastFixAt: now, outSince: null, pressedAt: null}` + effect `enter`; then run the dwelling checks below in the same step.
 * - `dwelling` + accurate fix: distance to the place ≤ `EXIT_RADIUS_M` → `lastInAt = now, outSince = null`; else `outSince ??= now`. Always `lastFixAt = now`.
 * - Dwelling checks, after every fix or tick, in this order: (1) `now − lastFixAt ≥ GAP_LIMIT_MS` → `void(gap, at: now)`; (2) `outSince !== null && now − outSince ≥ OUT_LIMIT_MS` → `void(out, at: now)`; (3) `now ≥ arrivedAt + dwellMs` → `count{countedAt: arrivedAt + dwellMs, method: pressedAt !== null ? 'manual' : 'auto'}`. Void/count → state `done`.
 * - `press` in `dwelling` → `pressedAt ??= now`, effect `press` (never counts early). `skip` in `dwelling` → effect `skip`, state `done`. Press/skip/tick in other states → no change, no effects.
 * - `done(P)` + accurate fix: farther than `EXIT_RADIUS_M` from P, or choosing a place other than P → handle the fix exactly as from `none`; otherwise stay `done`.
 */

export interface EnginePlace {
  id: string;
  lat: number;
  lng: number;
  stampedToday: boolean;
}

export interface EngineConfig {
  dwellMs: number;
}

export type EngineEvent =
  | {
      kind: 'fix';
      lat: number;
      lng: number;
      accuracy: number;
      places: readonly EnginePlace[];
      navPlaceId: string | null;
    }
  | { kind: 'tick' }
  | { kind: 'press' }
  | { kind: 'skip' };

export interface CandidateFix {
  lat: number;
  lng: number;
  at: number;
}

export type EngineState =
  | { kind: 'none' }
  | { kind: 'candidate'; placeId: string; nav: boolean; fixes: readonly CandidateFix[] }
  | {
      kind: 'dwelling';
      placeId: string;
      place: { lat: number; lng: number };
      nav: boolean;
      arrivedAt: number;
      lastInAt: number;
      lastFixAt: number;
      outSince: number | null;
      pressedAt: number | null;
    }
  | { kind: 'done'; placeId: string; place: { lat: number; lng: number } };

export type EngineEffect =
  | { kind: 'enter'; placeId: string; arrivedAt: number; nav: boolean }
  | { kind: 'press'; placeId: string; at: number }
  | { kind: 'count'; placeId: string; countedAt: number; method: 'auto' | 'manual' }
  | { kind: 'void'; placeId: string; at: number; reason: 'gap' | 'out' }
  | { kind: 'skip'; placeId: string; at: number };

export const INITIAL_ENGINE_STATE: EngineState = { kind: 'none' };

export function step(
  state: EngineState,
  event: EngineEvent,
  now: number,
  config: EngineConfig,
): { state: EngineState; effects: EngineEffect[] } {
  void state;
  void event;
  void now;
  void config;
  throw new Error('not implemented: step');
}
