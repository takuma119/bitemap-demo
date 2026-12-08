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
import {
  ENTER_FIX_CLUSTER_M,
  ENTER_FIX_SPAN_MS,
  ENTER_MIN_FIXES,
  ENTER_RADIUS_M,
  EXIT_RADIUS_M,
  GAP_LIMIT_MS,
  MAX_POSITION_ACCURACY_M,
  NAV_ENTER_FIX_SPAN_MS,
  OUT_LIMIT_MS,
  haversineM,
} from '@bitemap/shared';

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

type DwellingState = Extract<EngineState, { kind: 'dwelling' }>;
type FixEvent = Extract<EngineEvent, { kind: 'fix' }>;

function choosePlace(event: FixEvent): { place: EnginePlace; nav: boolean } | null {
  const pos = { lat: event.lat, lng: event.lng };
  let best: EnginePlace | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const place of event.places) {
    if (place.stampedToday) continue;
    const dist = haversineM(pos, place);
    if (dist > ENTER_RADIUS_M) continue;
    if (event.navPlaceId !== null && place.id === event.navPlaceId) {
      return { place, nav: true };
    }
    if (dist < bestDist || (dist === bestDist && best !== null && place.id < best.id)) {
      best = place;
      bestDist = dist;
    }
  }

  return best === null ? null : { place: best, nav: false };
}

function isClusterValid(fixes: readonly CandidateFix[]): boolean {
  for (let i = 0; i < fixes.length; i += 1) {
    const a = fixes[i]!;
    for (let j = i + 1; j < fixes.length; j += 1) {
      const b = fixes[j]!;
      if (haversineM(a, b) > ENTER_FIX_CLUSTER_M) {
        return false;
      }
    }
  }
  return true;
}

function runDwellingChecks(
  state: DwellingState,
  now: number,
  config: EngineConfig,
  effects: EngineEffect[],
): EngineState {
  if (now - state.lastFixAt >= GAP_LIMIT_MS) {
    effects.push({ kind: 'void', placeId: state.placeId, at: now, reason: 'gap' });
    return { kind: 'done', placeId: state.placeId, place: state.place };
  }
  if (state.outSince !== null && now - state.outSince >= OUT_LIMIT_MS) {
    effects.push({ kind: 'void', placeId: state.placeId, at: now, reason: 'out' });
    return { kind: 'done', placeId: state.placeId, place: state.place };
  }
  const countedAt = state.arrivedAt + config.dwellMs;
  if (now >= countedAt) {
    effects.push({
      kind: 'count',
      placeId: state.placeId,
      countedAt,
      method: state.pressedAt !== null ? 'manual' : 'auto',
    });
    return { kind: 'done', placeId: state.placeId, place: state.place };
  }
  return state;
}

function handleFixFromNone(
  event: FixEvent,
  now: number,
): { state: EngineState; effects: EngineEffect[] } {
  const chosen = choosePlace(event);
  if (chosen === null) {
    return { state: { kind: 'none' }, effects: [] };
  }
  return {
    state: {
      kind: 'candidate',
      placeId: chosen.place.id,
      nav: chosen.nav,
      fixes: [{ lat: event.lat, lng: event.lng, at: now }],
    },
    effects: [],
  };
}

export function step(
  state: EngineState,
  event: EngineEvent,
  now: number,
  config: EngineConfig,
): { state: EngineState; effects: EngineEffect[] } {
  if (event.kind === 'press') {
    if (state.kind !== 'dwelling') return { state, effects: [] };
    const nextState: DwellingState = {
      ...state,
      pressedAt: state.pressedAt ?? now,
    };
    return {
      state: nextState,
      effects: [{ kind: 'press', placeId: state.placeId, at: now }],
    };
  }

  if (event.kind === 'skip') {
    if (state.kind !== 'dwelling') return { state, effects: [] };
    return {
      state: { kind: 'done', placeId: state.placeId, place: state.place },
      effects: [{ kind: 'skip', placeId: state.placeId, at: now }],
    };
  }

  if (event.kind === 'tick') {
    if (state.kind !== 'dwelling') return { state, effects: [] };
    const effects: EngineEffect[] = [];
    const nextState = runDwellingChecks(state, now, config, effects);
    return { state: nextState, effects };
  }

  // event.kind === 'fix'
  const accurate = event.accuracy <= MAX_POSITION_ACCURACY_M;

  if (state.kind === 'dwelling') {
    let next: DwellingState;
    if (accurate) {
      const dist = haversineM({ lat: event.lat, lng: event.lng }, state.place);
      if (dist <= EXIT_RADIUS_M) {
        next = {
          ...state,
          lastInAt: now,
          lastFixAt: now,
          outSince: null,
        };
      } else {
        next = {
          ...state,
          lastFixAt: now,
          outSince: state.outSince ?? now,
        };
      }
    } else {
      next = {
        ...state,
        lastFixAt: now,
      };
    }
    const effects: EngineEffect[] = [];
    const finalState = runDwellingChecks(next, now, config, effects);
    return { state: finalState, effects };
  }

  if (!accurate) {
    return { state, effects: [] };
  }

  if (state.kind === 'none') {
    return handleFixFromNone(event, now);
  }

  if (state.kind === 'done') {
    const dist = haversineM({ lat: event.lat, lng: event.lng }, state.place);
    const chosen = choosePlace(event);
    if (dist > EXIT_RADIUS_M || (chosen !== null && chosen.place.id !== state.placeId)) {
      return handleFixFromNone(event, now);
    }
    return { state, effects: [] };
  }

  // state.kind === 'candidate'
  const chosen = choosePlace(event);
  if (chosen === null) {
    return { state: { kind: 'none' }, effects: [] };
  }
  const newFix: CandidateFix = { lat: event.lat, lng: event.lng, at: now };
  if (chosen.place.id !== state.placeId || chosen.nav !== state.nav) {
    return {
      state: {
        kind: 'candidate',
        placeId: chosen.place.id,
        nav: chosen.nav,
        fixes: [newFix],
      },
      effects: [],
    };
  }

  const prev = state.fixes[state.fixes.length - 1];
  let fixes: CandidateFix[] =
    prev !== undefined && now - prev.at >= GAP_LIMIT_MS ? [newFix] : [...state.fixes, newFix];

  if (!chosen.nav) {
    while (fixes.length > 1 && !isClusterValid(fixes)) {
      fixes = fixes.slice(1);
    }
  }

  const first = fixes[0]!;
  const last = fixes[fixes.length - 1]!;
  const span = last.at - first.at;
  const shouldEnter = chosen.nav
    ? fixes.length >= 2 && span >= NAV_ENTER_FIX_SPAN_MS
    : fixes.length >= ENTER_MIN_FIXES && span >= ENTER_FIX_SPAN_MS;

  if (!shouldEnter) {
    return {
      state: {
        kind: 'candidate',
        placeId: chosen.place.id,
        nav: chosen.nav,
        fixes,
      },
      effects: [],
    };
  }

  const dwelling: DwellingState = {
    kind: 'dwelling',
    placeId: chosen.place.id,
    place: { lat: chosen.place.lat, lng: chosen.place.lng },
    nav: chosen.nav,
    arrivedAt: first.at,
    lastInAt: now,
    lastFixAt: now,
    outSince: null,
    pressedAt: null,
  };
  const effects: EngineEffect[] = [
    { kind: 'enter', placeId: chosen.place.id, arrivedAt: first.at, nav: chosen.nav },
  ];
  const finalState = runDwellingChecks(dwelling, now, config, effects);
  return { state: finalState, effects };
}
