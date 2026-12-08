import type { NotificationItem } from '@bitemap/shared';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { onNotificationArrived } from '../../lib/notification-events';
import { sanitizeNotificationHref } from '../../pwa/sw-logic';

const TOAST_MS = 4_000;

/**
 * Shows a tappable toast when a live `notification` SSE event arrives (unless
 * the user is already on `/notifications`), and handles `navigate` postMessages
 * from the service worker's `notificationclick` handler.
 */
export function NotificationToast() {
  const location = useLocation();
  const navigate = useNavigate();
  const [current, setCurrent] = useState<NotificationItem | null>(null);

  useEffect(() => {
    return onNotificationArrived((item) => {
      if (location.pathname === '/notifications') return;
      setCurrent(item);
    });
  }, [location.pathname]);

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

  if (current === null) return null;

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
