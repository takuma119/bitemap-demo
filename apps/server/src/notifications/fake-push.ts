import type { PushPayload } from '@bitemap/shared';

import type { PushTransport } from './notify';

export class FakePushTransport implements PushTransport {
  sent: Array<{ endpoint: string; payload: PushPayload }> = [];

  send(
    sub: { endpoint: string; p256dh: string; auth: string },
    payload: PushPayload,
  ): Promise<'ok' | 'gone' | 'error'> {
    this.sent.push({ endpoint: sub.endpoint, payload });
    if (sub.endpoint.includes('gone')) {
      return Promise.resolve('gone');
    }
    return Promise.resolve('ok');
  }
}
