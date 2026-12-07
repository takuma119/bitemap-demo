import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import type { ServerEvent } from '@bitemap/server';

import { createEventRouter, eventHandlers } from './events';
import { onMealDecided } from './meal-events';

/** The tRPC query key for one `meals.get` input. */
function mealGetKey(id: string): unknown[] {
  return [['meals', 'get'], { input: { id }, type: 'query' }];
}

describe('createEventRouter', () => {
  it('invalidates every query on resync', () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    createEventRouter(queryClient).dispatch({ type: 'resync' });

    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith();
  });

  it('ignores an unknown event type', () => {
    const queryClient = new QueryClient();
    const router = createEventRouter(queryClient);

    expect(() => {
      router.dispatch({ type: 'not.real' } as unknown as ServerEvent);
    }).not.toThrow();
  });

  it('refetches meals.get only when meal.changed carries a newer version', () => {
    const queryClient = new QueryClient();
    const cached = mealGetKey('meal-one');
    const otherMeal = mealGetKey('meal-two');
    queryClient.setQueryData(cached, { version: 7 });
    queryClient.setQueryData(otherMeal, { version: 3 });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);
    const router = createEventRouter(queryClient);

    router.dispatch({ type: 'meal.changed', mealId: 'meal-one', version: 7 });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: cached, exact: true });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: otherMeal, exact: true });

    router.dispatch({ type: 'meal.changed', mealId: 'meal-one', version: 8 });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: cached, exact: true });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: otherMeal, exact: true });
  });

  it('notifies meal.decided listeners once, and not after unsubscribing', () => {
    const queryClient = new QueryClient();
    const listener = vi.fn();
    const unsubscribe = onMealDecided(listener);
    const router = createEventRouter(queryClient);
    const event: ServerEvent = {
      type: 'meal.decided',
      mealId: 'meal-one',
      kind: 'unanimous',
      placeId: 'place-one',
    };

    router.dispatch(event);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(event);

    unsubscribe();
    router.dispatch({
      type: 'meal.decided',
      mealId: 'meal-one',
      kind: 'unanimous',
      placeId: 'place-two',
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('refetches the invites, meal lists and open tables on invite', () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);

    createEventRouter(queryClient).dispatch({
      type: 'invite',
      inviteId: 'invite-one',
      mealId: 'meal-one',
    });

    for (const procedure of ['invitesForMe', 'listMine', 'joinable']) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [['meals', procedure]] });
    }
  });

  it('reaches the handler for every known type', () => {
    const queryClient = new QueryClient();
    const router = createEventRouter(queryClient);
    const types = Object.keys(eventHandlers) as ServerEvent['type'][];

    for (const type of types) {
      const spy = vi.spyOn(eventHandlers, type);
      const event = { type } as ServerEvent;

      router.dispatch(event);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(queryClient, event);
      spy.mockRestore();
    }
  });
});
