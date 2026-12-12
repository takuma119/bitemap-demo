import type { NotificationItem, NotificationKind } from '@bitemap/shared';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { playSfx } from '../../lib/audio';
import { onNotificationArrived } from '../../lib/notification-events';
import { sanitizeNotificationHref } from '../../pwa/sw-logic';
import { Icon, type IconName } from '../../ui';
import './NotificationToast.css';
import { shouldToastNotification } from './shouldToastNotification';

/** How long the floating banner stays up before it dismisses itself. */
export const TOAST_MS = 5_500;

/**
 * Badge glyph for a live notification: meals get the bowl, conversations the
 * chat bubble, social asks the people icon, everything else the bell.
 */
function iconForToastKind(kind: NotificationKind): IconName {
  switch (kind) {
    case 'meal.invite':
    case 'meal.joinRequest':
    case 'meal.approved':
    case 'meal.decided':
    case 'meal.soon':
      return 'bowl';
    case 'request.message':
    case 'message.dm':
    case 'message.meal':
      return 'msg';
    case 'friend.request':
    case 'friend.accepted':
      return 'users';
    case 'stamp.counted':
      return 'stamp';
    case 'precise.started':
      return 'pin';
    case 'place.firstVisitor':
      return 'star';
    case 'content.hidden':
      return 'shield';
    default:
      return 'bell';
  }
}

/** Butter tint for food notifications, coral tint for everything social. */
function toastToneForKind(kind: NotificationKind): 'meal' | 'social' {
  return kind.startsWith('meal.') ? 'meal' : 'social';
}

/**
 * Shows a floating, iOS-style push banner when a live `notification` SSE event
 * arrives (unless the user is already on the relevant screen), and handles
 * `navigate` postMessages from the service worker's `notificationclick`
 * handler.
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

  const body = current.body.trim();

  return (
    <button
      type="button"
      className="bm-notif-banner bm-notif-toast"
      role="status"
      aria-live="polite"
      data-kind={current.kind}
      onClick={() => {
        const href = sanitizeNotificationHref(current.href);
        setCurrent(null);
        void navigate(href);
      }}
    >
      <span
        className={`bm-notif-banner-icon is-${toastToneForKind(current.kind)}`}
        aria-hidden="true"
      >
        <Icon name={iconForToastKind(current.kind)} />
      </span>
      <span className="bm-notif-banner-tx">
        <b className="bm-notif-banner-title">{current.title}</b>
        {body === '' ? null : <small className="bm-notif-banner-body">{body}</small>}
      </span>
      <span className="bm-notif-banner-cta" aria-hidden="true">
        查看 ›
      </span>
    </button>
  );
}
