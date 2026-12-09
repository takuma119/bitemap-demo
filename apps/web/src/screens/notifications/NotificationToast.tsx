import type { NotificationItem } from '@bitemap/shared';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { playSfx } from '../../lib/audio';
import { onNotificationArrived } from '../../lib/notification-events';
import { sanitizeNotificationHref } from '../../pwa/sw-logic';
import { shouldToastNotification } from './shouldToastNotification';

const TOAST_MS = 4_000;

/**
 * Shows a tappable toast when a live `notification` SSE event arrives (unless
 * the user is already on the relevant screen), and handles `navigate`
 * postMessages from the service worker's `notificationclick` handler.
 */
export function NotificationToast() {
  const location = useLocation();
  const navigate = useNavigate();
  const [current, setCurrent] = useState<NotificationItem | null>(null);

  useEffect(() => {
    const loc = { pathname: location.pathname, search: location.search };
    return onNotificationArrived((item) => {
      if (!shouldToastNotification(item, loc)) return;
      setCurrent(item);
      playSfx('notify');
    });
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (current === null) return undefined;
    const timer = window.setTimeout(() => setCurrent(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [current]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; href?: unknown } | null;
      if (data?.type === 'navigate') {
        void navigate(sanitizeNotificationHref(data.href));
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage);
    };
  }, [navigate]);

  if (current === null || !shouldToastNotification(current, location)) return null;

  return (
    <button
      type="button"
      className="bm-toast bm-notif-toast"
      role="status"
      onClick={() => {
        const href = sanitizeNotificationHref(current.href);
        setCurrent(null);
        void navigate(href);
      }}
    >
      {current.body || current.title}
    </button>
  );
}
