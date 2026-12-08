import type { PushSubscriptionInput, PushUnsubscribeInput } from '@bitemap/shared';
import { useCallback, useEffect, useState } from 'react';

import { isIosSafari, isStandalone } from './install';

export interface PushManagerLike {
  getSubscription: () => Promise<PushSubscriptionLike | null>;
  subscribe: (options: {
    userVisibleOnly: boolean;
    applicationServerKey: Uint8Array;
  }) => Promise<PushSubscriptionLike>;
}

export interface PushSubscriptionLike {
  endpoint: string;
  toJSON: () => { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  unsubscribe: () => Promise<boolean>;
}

export interface ServiceWorkerRegistrationLike {
  pushManager?: PushManagerLike;
}

export interface PushNavigatorLike {
  userAgent: string;
  standalone?: boolean;
  serviceWorker?: {
    ready: Promise<ServiceWorkerRegistrationLike>;
  };
}

export interface NotificationApiLike {
  permission: NotificationPermission;
  requestPermission: () => Promise<NotificationPermission>;
}

export interface UsePushToggleDeps {
  publicKey: string | null | undefined;
  subscribe: (input: PushSubscriptionInput) => Promise<unknown>;
  unsubscribe: (input: PushUnsubscribeInput) => Promise<unknown>;
  nav?: PushNavigatorLike;
  notificationApi?: NotificationApiLike;
  win?: Pick<Window, 'matchMedia' | 'navigator'> & { PushManager?: unknown };
}

export interface UsePushToggleResult {
  enabled: boolean;
  busy: boolean;
  subtitle: string;
  needsInstall: boolean;
  toggle: () => Promise<void>;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

export function usePushToggle(deps: UsePushToggleDeps): UsePushToggleResult {
  const { publicKey, subscribe, unsubscribe } = deps;
  const nav: PushNavigatorLike | undefined =
    deps.nav ??
    (typeof navigator !== 'undefined' ? (navigator as unknown as PushNavigatorLike) : undefined);
  const notificationApi: NotificationApiLike | undefined =
    deps.notificationApi ?? (typeof Notification !== 'undefined' ? Notification : undefined);
  const win = deps.win ?? (typeof window !== 'undefined' ? window : undefined);

  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [subtitle, setSubtitle] = useState('接收約飯與好友通知');
  const [needsInstall, setNeedsInstall] = useState(false);

  // Sync initial toggle state from any active push subscription.
  useEffect(() => {
    let active = true;
    const sw = nav?.serviceWorker;
    if (sw === undefined) return undefined;
    void sw.ready
      .then((reg) => reg.pushManager?.getSubscription() ?? null)
      .then((sub) => {
        if (!active) return;
        setEnabled(sub !== null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [nav]);

  const toggle = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setNeedsInstall(false);
    try {
      if (enabled) {
        const reg = await nav?.serviceWorker?.ready;
        const sub = await reg?.pushManager?.getSubscription();
        if (sub != null) {
          await sub.unsubscribe();
          await unsubscribe({ endpoint: sub.endpoint });
        }
        setEnabled(false);
        setSubtitle('已關閉推播通知');
        return;
      }

      if (publicKey == null || publicKey.length === 0) {
        setEnabled(false);
        setSubtitle('推播尚未設定');
        return;
      }

      const iosNotStandalone =
        nav !== undefined && win !== undefined && isIosSafari(nav) && !isStandalone(win);

      const supported =
        notificationApi !== undefined &&
        nav?.serviceWorker !== undefined &&
        win?.PushManager !== undefined;

      if (!supported || iosNotStandalone) {
        setEnabled(false);
        setSubtitle('加到主畫面後才能開啟通知');
        setNeedsInstall(true);
        return;
      }

      const permission = await notificationApi.requestPermission();
      if (permission !== 'granted') {
        setEnabled(false);
        setSubtitle('通知被瀏覽器封鎖了');
        return;
      }

      const reg = await nav.serviceWorker!.ready;
      if (reg.pushManager === undefined) {
        setEnabled(false);
        setSubtitle('加到主畫面後才能開啟通知');
        setNeedsInstall(true);
        return;
      }

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        setEnabled(false);
        setSubtitle('無法建立推播訂閱');
        return;
      }
      await subscribe({
        subscription: {
          endpoint: json.endpoint,
          keys: {
            p256dh: json.keys.p256dh,
            auth: json.keys.auth,
          },
        },
      });
      setEnabled(true);
      setSubtitle('已開啟推播通知');
    } catch {
      setSubtitle('設定推播失敗，請稍後再試');
    } finally {
      setBusy(false);
    }
  }, [busy, enabled, nav, notificationApi, publicKey, subscribe, unsubscribe, win]);

  return { enabled, busy, subtitle, needsInstall, toggle };
}
