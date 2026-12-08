import type { Clock, NotificationKind, PushPayload } from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { EventHub } from '../realtime/hub';

export interface PushTransport {
  send(
    sub: { endpoint: string; p256dh: string; auth: string },
    payload: PushPayload,
  ): Promise<'ok' | 'gone' | 'error'>;
}

export interface NotifyDeps {
  h: DbHandle;
  hub: EventHub;
  clock: Clock;
  push: PushTransport | null;
}

export function notify(
  deps: NotifyDeps,
  input: {
    userId: string;
    kind: NotificationKind;
    refType: string | null;
    refId: string | null;
    title: string;
    body: string;
    tag?: string;
  },
): Promise<void> {
  void deps;
  void input;
  throw new Error('not implemented: notify');
}
