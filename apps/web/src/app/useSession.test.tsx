import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionCacheForTest, useSession } from './useSession';

const SESSION = { userId: 'u-1', role: 'user', onboardingDone: true };

function stubFetchOk() {
  const fetchMock = vi.fn(() =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ result: { data: SESSION } }),
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('useSession cache', () => {
  beforeEach(() => {
    resetSessionCacheForTest();
    vi.unstubAllGlobals();
  });

  it('dedupes concurrent mounts into one request', async () => {
    const fetchMock = stubFetchOk();
    const a = renderHook(() => useSession());
    const b = renderHook(() => useSession());
    await waitFor(() => expect(a.result.current.ready).toBe(true));
    await waitFor(() => expect(b.result.current.ready).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a.result.current.session).toEqual(SESSION);
    expect(b.result.current.session).toEqual(SESSION);
  });

  it('renders the cached session immediately on a later mount (no ready:false flash)', async () => {
    stubFetchOk();
    const first = renderHook(() => useSession());
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    first.unmount();

    const second = renderHook(() => useSession());
    expect(second.result.current).toEqual({ ready: true, session: SESSION });
  });
});
