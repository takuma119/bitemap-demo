/**
 * Shared meal-screen data hooks (WP4.3–4.6). Meal screens take their id from
 * `?id=` (`/meal?id=…`, `/choose?id=…`, …), the same convention as the chat
 * screens; the guest link is the one path-routed exception.
 */
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router';

import { useTRPC } from '../../lib/trpc';

/** The `id` query parameter every meal screen deep-links with. */
export function useMealIdParam(): string | null {
  const location = useLocation();
  return new URLSearchParams(location.search).get('id');
}

/** `meals.get` for one meal; idle until the route supplies an id. */
export function useMeal(id: string | null) {
  const trpc = useTRPC();
  return useQuery({
    ...trpc.meals.get.queryOptions({ id: id ?? '' }),
    enabled: id !== null,
    retry: false,
  });
}
