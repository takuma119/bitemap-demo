/**
 * Routes a member's phone to the decision result (WP4.4): `unanimous` →
 * deck-win, `roulette` → the synced roulette, anything else → the decided
 * chat. The hook fires once per meal id, on the refreshed `meals.get` or on
 * the `meal.decided` event, whichever arrives first, and replaces the history
 * entry so back does not return to the swiping screen.
 */
import type { MealView } from '@bitemap/shared';
import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';

import { onMealDecided } from '../../lib/meal-events';

export function decisionPath(kind: string, mealId: string): string {
  const query = `id=${encodeURIComponent(mealId)}`;
  if (kind === 'unanimous') return `/deck-win?${query}`;
  if (kind === 'roulette') return `/roulette?${query}`;
  return `/meal-chat?${query}`;
}

export function useDecisionRoute(meal: MealView | undefined): void {
  const navigate = useNavigate();
  const firedFor = useRef<string | null>(null);
  const mealId = useRef<string | null>(null);

  useEffect(() => {
    mealId.current = meal?.id ?? null;
  }, [meal?.id]);

  const route = useCallback(
    (id: string, kind: string) => {
      if (firedFor.current === id) return;
      firedFor.current = id;
      void navigate(decisionPath(kind, id), { replace: true });
    },
    [navigate],
  );

  useEffect(() => {
    if (meal === undefined || meal.state === 'choosing' || meal.decision === null) return;
    route(meal.id, meal.decision.kind);
  }, [meal, route]);

  useEffect(
    () =>
      onMealDecided((event) => {
        if (mealId.current !== null && event.mealId !== mealId.current) return;
        route(event.mealId, event.kind);
      }),
    [route],
  );
}
