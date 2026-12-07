import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MapMe } from './useMapMe';
import { useMapMe } from './useMapMe';

const ME: MapMe = {
  displayName: '小晴',
  level: 3,
  bitesBalance: 12,
  species: 'bun',
  colour: 'orig',
  visibility: 'anon',
  unread: { notifications: 0 },
};

function meResponse(): Response {
  return {
    ok: true,
    json: () => Promise.resolve({ result: { data: ME } }),
  } as unknown as Response;
}

function deferred(): { promise: Promise<Response>; resolve: (value: Response) => void } {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useMapMe', () => {
  it('is not loaded until me.get resolves, fetched without the HTTP cache', async () => {
    const pending = deferred();
    const fetchMock = vi.fn(() => pending.promise);
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useMapMe(true));
    expect(result.current).toEqual({ me: null, loaded: false });
    expect(fetchMock).toHaveBeenCalledWith('/api/trpc/me.get', { cache: 'no-store' });

    await act(async () => {
      pending.resolve(meResponse());
      await pending.promise;
    });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.me).toEqual(ME);
  });

  it('is loaded with no profile when the request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );

    const { result } = renderHook(() => useMapMe(true));
    await waitFor(() => expect(result.current).toEqual({ me: null, loaded: true }));
  });

  it('does not fetch (and counts as loaded) when disabled', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useMapMe(false));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toEqual({ me: null, loaded: true });
  });
});
