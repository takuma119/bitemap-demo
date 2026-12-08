import { NOTIFICATION_KINDS, notificationHref, type NotificationKind } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import { ALL_SCREENS } from './screens';

const REGISTERED_PATHS = new Set(ALL_SCREENS.map((s) => s.path));

const SAMPLE_REF_BY_KIND: Record<
  NotificationKind,
  { refType: string | null; refId: string | null }
> = {
  'meal.invite': { refType: 'meal', refId: '01900000-0000-7000-8000-000000000001' },
  'meal.joinRequest': { refType: 'meal', refId: '01900000-0000-7000-8000-000000000001' },
  'meal.approved': { refType: 'meal', refId: '01900000-0000-7000-8000-000000000001' },
  'meal.decided': { refType: 'meal', refId: '01900000-0000-7000-8000-000000000001' },
  'meal.soon': { refType: 'meal', refId: '01900000-0000-7000-8000-000000000001' },
  'request.message': { refType: 'request', refId: '01900000-0000-7000-8000-000000000002' },
  'message.dm': { refType: 'conversation', refId: '01900000-0000-7000-8000-000000000003' },
  'message.meal': { refType: 'meal', refId: '01900000-0000-7000-8000-000000000001' },
  'stamp.counted': { refType: 'place', refId: '01900000-0000-7000-8000-000000000004' },
  'friend.request': { refType: 'user', refId: '01900000-0000-7000-8000-000000000005' },
  'friend.accepted': { refType: 'user', refId: '01900000-0000-7000-8000-000000000005' },
  'precise.started': { refType: 'user', refId: '01900000-0000-7000-8000-000000000005' },
  'place.firstVisitor': { refType: 'place', refId: '01900000-0000-7000-8000-000000000004' },
  'content.hidden': { refType: 'photo', refId: '01900000-0000-7000-8000-000000000004' },
};

describe('notificationHref', () => {
  it('resolves every NotificationKind to a registered screen path in screens.ts', () => {
    for (const kind of NOTIFICATION_KINDS) {
      const sample = SAMPLE_REF_BY_KIND[kind];
      const href = notificationHref(kind, sample.refType, sample.refId);
      expect(href.startsWith('/')).toBe(true);
      const pathname = new URL(href, 'https://bitemap.invalid').pathname;
      expect(REGISTERED_PATHS.has(pathname), `${kind} -> ${href} (${pathname})`).toBe(true);
    }
  });

  it('falls back to a registered screen path when ref is missing', () => {
    for (const kind of NOTIFICATION_KINDS) {
      const href = notificationHref(kind, null, null);
      expect(href.startsWith('/')).toBe(true);
      const pathname = new URL(href, 'https://bitemap.invalid').pathname;
      expect(REGISTERED_PATHS.has(pathname), `${kind} (no ref) -> ${href}`).toBe(true);
    }
  });
});
