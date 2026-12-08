import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  usePushToggle,
  type NotificationApiLike,
  type PushNavigatorLike,
  type PushSubscriptionLike,
} from './usePushToggle';

function makeSub(endpoint = 'https://push.example/sub/1'): PushSubscriptionLike {
  return {
    endpoint,
    toJSON: () => ({
      endpoint,
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
    }),
    unsubscribe: vi.fn(() => Promise.resolve(true)),
  };
}

function makeWin(opts: { standalone?: boolean; pushManager?: boolean } = {}) {
  return {
    matchMedia: () => ({ matches: opts.standalone ?? false }) as MediaQueryList,
    navigator: { standalone: opts.standalone ?? false } as unknown as Navigator,
    PushManager: opts.pushManager === false ? undefined : function PushManager() {},
  };
}

describe('usePushToggle', () => {
  it('stays off with subtitle when publicKey is null', async () => {
    const subscribe = vi.fn(() => Promise.resolve({ ok: true }));
    const unsubscribe = vi.fn(() => Promise.resolve({ ok: true }));
    const { result } = renderHook(() =>
      usePushToggle({
        publicKey: null,
        subscribe,
        unsubscribe,
        win: makeWin(),
      }),
    );

    await act(async () => {
      await result.current.toggle();
    });

    expect(result.current.enabled).toBe(false);
    expect(result.current.subtitle).toBe('推播尚未設定');
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('shows install hint when PushManager/Notification is unsupported', async () => {
    const { result } = renderHook(() =>
      usePushToggle({
        publicKey:
          'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
        subscribe: vi.fn(() => Promise.resolve({ ok: true })),
        unsubscribe: vi.fn(() => Promise.resolve({ ok: true })),
        nav: { userAgent: 'Mozilla/5.0' },
        notificationApi: undefined,
        win: makeWin({ pushManager: false }),
      }),
    );

    await act(async () => {
      await result.current.toggle();
    });

    expect(result.current.enabled).toBe(false);
    expect(result.current.needsInstall).toBe(true);
    expect(result.current.subtitle).toBe('加到主畫面後才能開啟通知');
  });

  it('shows install hint on iOS Safari when not standalone', async () => {
    const nav: PushNavigatorLike = {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      serviceWorker: {
        ready: Promise.resolve({
          pushManager: {
            getSubscription: vi.fn(() => Promise.resolve(null)),
            subscribe: vi.fn(() => Promise.resolve(makeSub())),
          },
        }),
      },
    };
    const notificationApi: NotificationApiLike = {
      permission: 'default',
      requestPermission: vi.fn((): Promise<NotificationPermission> => Promise.resolve('granted')),
    };

    const { result } = renderHook(() =>
      usePushToggle({
        publicKey:
          'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
        subscribe: vi.fn(() => Promise.resolve({ ok: true })),
        unsubscribe: vi.fn(() => Promise.resolve({ ok: true })),
        nav,
        notificationApi,
        win: makeWin({ standalone: false }),
      }),
    );

    await act(async () => {
      await result.current.toggle();
    });

    expect(result.current.enabled).toBe(false);
    expect(result.current.needsInstall).toBe(true);
    expect(result.current.subtitle).toBe('加到主畫面後才能開啟通知');
  });

  it('shows blocked subtitle when permission is denied', async () => {
    const nav: PushNavigatorLike = {
      userAgent: 'Mozilla/5.0 Chrome/120.0',
      serviceWorker: {
        ready: Promise.resolve({
          pushManager: {
            getSubscription: vi.fn(() => Promise.resolve(null)),
            subscribe: vi.fn(() => Promise.resolve(makeSub())),
          },
        }),
      },
    };
    const notificationApi: NotificationApiLike = {
      permission: 'default',
      requestPermission: vi.fn((): Promise<NotificationPermission> => Promise.resolve('denied')),
    };

    const { result } = renderHook(() =>
      usePushToggle({
        publicKey:
          'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
        subscribe: vi.fn(() => Promise.resolve({ ok: true })),
        unsubscribe: vi.fn(() => Promise.resolve({ ok: true })),
        nav,
        notificationApi,
        win: makeWin(),
      }),
    );

    await act(async () => {
      await result.current.toggle();
    });

    expect(result.current.enabled).toBe(false);
    expect(result.current.subtitle).toBe('通知被瀏覽器封鎖了');
  });

  it('subscribes on granted and unsubscribes when toggled off', async () => {
    let activeSub: PushSubscriptionLike | null = null;
    const sub = makeSub();
    const pmSubscribe = vi.fn(
      (opts: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => {
        void opts;
        activeSub = sub;
        return Promise.resolve(sub);
      },
    );
    const nav: PushNavigatorLike = {
      userAgent: 'Mozilla/5.0 Chrome/120.0',
      serviceWorker: {
        ready: Promise.resolve({
          pushManager: {
            getSubscription: vi.fn(() => Promise.resolve(activeSub)),
            subscribe: pmSubscribe,
          },
        }),
      },
    };
    const notificationApi: NotificationApiLike = {
      permission: 'default',
      requestPermission: vi.fn((): Promise<NotificationPermission> => Promise.resolve('granted')),
    };
    const subscribeMut = vi.fn(() => Promise.resolve({ ok: true }));
    const unsubscribeMut = vi.fn(() => Promise.resolve({ ok: true }));

    const { result } = renderHook(() =>
      usePushToggle({
        publicKey:
          'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
        subscribe: subscribeMut,
        unsubscribe: unsubscribeMut,
        nav,
        notificationApi,
        win: makeWin(),
      }),
    );

    await act(async () => {
      await result.current.toggle();
    });

    await waitFor(() => expect(result.current.enabled).toBe(true));
    expect(pmSubscribe).toHaveBeenCalledTimes(1);
    const callArg = pmSubscribe.mock.calls[0]?.[0];
    expect(callArg?.userVisibleOnly).toBe(true);
    expect(callArg?.applicationServerKey).toBeInstanceOf(Uint8Array);
    expect(subscribeMut).toHaveBeenCalledWith({
      subscription: {
        endpoint: 'https://push.example/sub/1',
        keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
      },
    });

    // Toggle off
    await act(async () => {
      await result.current.toggle();
    });

    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribeMut).toHaveBeenCalledWith({ endpoint: 'https://push.example/sub/1' });
    expect(result.current.enabled).toBe(false);
  });
});
