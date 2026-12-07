/** Host-side join-request approvals (WP4.6), a slot on the meal page. */
import type { MealView } from '@bitemap/shared';
import type { ReactNode } from 'react';

export function MealRequests({ meal }: { meal: MealView }): ReactNode {
  // WP4.6 renders the host's approvals from `meal.requests` here.
  void meal;
  return null;
}
