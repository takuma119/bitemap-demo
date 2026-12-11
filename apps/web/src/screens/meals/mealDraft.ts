/**
 * The 發起約飯 draft (WP4.3): sessionStorage-backed so the form survives the
 * round trip through 選一家店. Cleared once the meal is created.
 */
import {
  MEAL_HOURS,
  MEAL_MINUTES,
  mealTimeSummary,
  type MealTimeSelection,
  type MeetSnap,
} from './mealNewModel';

export const MEAL_DRAFT_KEY = 'bm-meal-draft';

export interface MealDraftPlace {
  id: string;
  name: string;
}

export interface MealDraft {
  time: MealTimeSelection;
  meet: MeetSnap | null;
  mode: 'swipe' | 'fixed';
  place: MealDraftPlace | null;
  candidates: MealDraftPlace[];
  searchState: { query: string; cuisine: string | null; budgetMax: number | null };
  inviteUserIds: string[];
  lineInvite: boolean;
  openToNearby: boolean;
  approvalRequired: boolean;
  womenOnly: boolean;
  sameSchoolOnly: boolean;
}

function draftPlace(value: unknown): MealDraftPlace | null {
  if (value === null || typeof value !== 'object') return null;
  const place = value as Record<string, unknown>;
  return typeof place['id'] === 'string' && typeof place['name'] === 'string'
    ? { id: place['id'], name: place['name'] }
    : null;
}

function draftMeet(value: unknown): MeetSnap | null {
  if (value === null || typeof value !== 'object') return null;
  const meet = value as Record<string, unknown>;
  if (
    typeof meet['label'] !== 'string' ||
    typeof meet['lat'] !== 'number' ||
    typeof meet['lng'] !== 'number'
  )
    return null;
  if (meet['kind'] === 'spot' && typeof meet['spotId'] === 'string') {
    return {
      kind: 'spot',
      spotId: meet['spotId'],
      label: meet['label'],
      lat: meet['lat'],
      lng: meet['lng'],
    };
  }
  if (meet['kind'] === 'point')
    return { kind: 'point', label: meet['label'], lat: meet['lat'], lng: meet['lng'] };
  return null;
}

export function summarizeMealDraft(draft: MealDraft) {
  return {
    timeLabel: mealTimeSummary(draft.time),
    modeLabel: draft.mode === 'fixed' ? '指定店家' : '共同選店',
    candidateCount:
      draft.mode === 'fixed' ? (draft.place === null ? 0 : 1) : draft.candidates.length,
  };
}

export function readMealDraft(): MealDraft | null {
  try {
    const raw = window.sessionStorage.getItem(MEAL_DRAFT_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<MealDraft>;
    if (
      parsed.time === undefined ||
      parsed.time === null ||
      (parsed.time.day !== 0 && parsed.time.day !== 1) ||
      !Number.isInteger(parsed.time.hourIndex) ||
      parsed.time.hourIndex < 0 ||
      parsed.time.hourIndex >= MEAL_HOURS.length ||
      !Number.isInteger(parsed.time.minuteIndex) ||
      parsed.time.minuteIndex < 0 ||
      parsed.time.minuteIndex >= MEAL_MINUTES.length
    )
      return null;
    const seen = new Set<string>();
    const candidates = (Array.isArray(parsed.candidates) ? parsed.candidates : [])
      .map(draftPlace)
      .filter((item): item is MealDraftPlace => {
        if (item === null || seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
    return {
      time: parsed.time,
      meet: draftMeet(parsed.meet),
      mode: parsed.mode === 'fixed' ? 'fixed' : 'swipe',
      place: draftPlace(parsed.place),
      candidates,
      searchState:
        parsed.searchState !== null && typeof parsed.searchState === 'object'
          ? {
              query: typeof parsed.searchState.query === 'string' ? parsed.searchState.query : '',
              cuisine:
                typeof parsed.searchState.cuisine === 'string' ? parsed.searchState.cuisine : null,
              budgetMax:
                typeof parsed.searchState.budgetMax === 'number'
                  ? parsed.searchState.budgetMax
                  : null,
            }
          : { query: '', cuisine: null, budgetMax: null },
      inviteUserIds: Array.isArray(parsed.inviteUserIds) ? parsed.inviteUserIds : [],
      lineInvite: parsed.lineInvite === true,
      openToNearby: parsed.openToNearby === true,
      approvalRequired: parsed.approvalRequired !== false,
      womenOnly: parsed.womenOnly === true,
      sameSchoolOnly: parsed.sameSchoolOnly === true,
    };
  } catch {
    return null;
  }
}

export function writeMealDraft(draft: MealDraft): void {
  window.sessionStorage.setItem(MEAL_DRAFT_KEY, JSON.stringify(draft));
}

export function clearMealDraft(): void {
  window.sessionStorage.removeItem(MEAL_DRAFT_KEY);
}
