/**
 * The 我到了 decision table (`screens.md` §3 meal-chat, `rules.md` §11.2): what
 * the client does for each `meals.claimArrival` result. A claim the server
 * accepted needs nothing else — the server adds the 「{name} 到了」 line — while
 * a claim that could not verify my position is posted as a normal message and
 * followed by the confirm sheet. The window rejection is only a toast.
 */
import type { MealClaimArrivalOutput } from '@bitemap/shared';

/** The text 我到了 posts when the server will not accept the claim. */
export const ARRIVAL_TEXT = '我到了';
/** The toast for a claim outside `meet_at − 30 min … meet_at + 90 min`. */
export const ARRIVAL_WINDOW_TOAST = '飯局前 30 分鐘才能報到';

export type ArrivalAction =
  | { kind: 'accepted' }
  | { kind: 'confirm'; message: string }
  | { kind: 'toast'; message: string }
  | { kind: 'ignore' };

export function arrivalAction(result: MealClaimArrivalOutput): ArrivalAction {
  if (result.accepted) return { kind: 'accepted' };
  switch (result.reason) {
    case 'too_far':
    case 'no_fix':
      return { kind: 'confirm', message: ARRIVAL_TEXT };
    case 'window':
      return { kind: 'toast', message: ARRIVAL_WINDOW_TOAST };
    case 'not_decided':
      return { kind: 'ignore' };
  }
}
