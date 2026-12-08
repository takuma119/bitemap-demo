/**
 * Shared meal-screen data hooks (WP4.3–4.6). Meal screens take their id from
 * `?id=` (`/meal?id=…`, `/choose?id=…`, …), the same convention as the chat
 * screens; the guest link is the one path-routed exception.
 */
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router';

import { recordClockSample } from '../../lib/clock-samples';
import { useTRPC, useTRPCClient } from '../../lib/trpc';

/** The `id` query parameter every meal screen deep-links with. */
export function useMealIdParam(): string | null {
  const location = useLocation();
  return new URLSearchParams(location.search).get('id');
}

/** `meals.get` for one meal; idle until the route supplies an id. */
export function useMeal(id: string | null) {
  const trpc = useTRPC();
  const client = useTRPCClient();
  return useQuery({
    ...trpc.meals.get.queryOptions({ id: id ?? '' }),
    queryFn: async () => {
      const sentAt = Date.now();
      const data = await client.meals.get.query({ id: id ?? '' });
      recordClockSample({ sentAt, receivedAt: Date.now(), serverNow: data.serverNow });
      return data;
    },
    enabled: id !== null,
    retry: false,
  });
}

/** `meals.table` for one open table; idle until the route supplies an id. */
export function useTable(id: string | null) {
  const trpc = useTRPC();
  return useQuery({
    ...trpc.meals.table.queryOptions({ id: id ?? '' }),
    enabled: id !== null,
    retry: false,
  });
}

/** `meals.deck` for one meal, recording its clock sample like `useMeal`. */
export function useMealDeck(id: string | null) {
  const trpc = useTRPC();
  const client = useTRPCClient();
  return useQuery({
    ...trpc.meals.deck.queryOptions({ id: id ?? '' }),
    queryFn: async () => {
      const sentAt = Date.now();
      const data = await client.meals.deck.query({ id: id ?? '' });
      recordClockSample({ sentAt, receivedAt: Date.now(), serverNow: data.serverNow });
      return data;
    },
    enabled: id !== null,
    retry: false,
  });
}
