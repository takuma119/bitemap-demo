import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import type { ServerEvent } from '@bitemap/server';

import { createEventRouter, eventHandlers } from './events';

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
