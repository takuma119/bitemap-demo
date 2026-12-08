/**
 * The 發起約飯 draft (WP4.3): sessionStorage-backed so the form survives the
 * round trip through 選一家店. Cleared once the meal is created.
 */
import type { MealTimeSelection, MeetSnap } from './mealNewModel';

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
  inviteUserIds: string[];
  lineInvite: boolean;
  openToNearby: boolean;
  approvalRequired: boolean;
  womenOnly: boolean;
  sameSchoolOnly: boolean;
}

export function readMealDraft(): MealDraft | null {
  try {
    const raw = window.sessionStorage.getItem(MEAL_DRAFT_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<MealDraft>;
    if (parsed.time === undefined) return null;
    return {
      time: parsed.time,
      meet: parsed.meet ?? null,
      mode: parsed.mode === 'fixed' ? 'fixed' : 'swipe',
      place: parsed.place ?? null,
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
