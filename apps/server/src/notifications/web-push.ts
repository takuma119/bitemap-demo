import type { PushPayload } from '@bitemap/shared';
import webpush from 'web-push';

import type { PushTransport } from './notify';

export interface WebPushConfig {
  subject: string;
  publicKey: string;
  privateKey: string;
}

/**
 * Web Push transport backed by `web-push` with VAPID authentication.
 * Never logs endpoints or subscription keys.
 */
export class WebPushTransport implements PushTransport {
  private readonly vapid: { subject: string; publicKey: string; privateKey: string };

  constructor(config: WebPushConfig) {
    this.vapid = {
      subject: config.subject,
      publicKey: config.publicKey,
      privateKey: config.privateKey,
    };
    webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  }

  async send(
    sub: { endpoint: string; p256dh: string; auth: string },
    payload: PushPayload,
  ): Promise<'ok' | 'gone' | 'error'> {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        JSON.stringify(payload),
        {
          TTL: 3600,
          urgency: 'normal',
          vapidDetails: this.vapid,
        },
      );
      return 'ok';
    } catch (error) {
      const statusCode =
        typeof error === 'object' && error !== null && 'statusCode' in error
          ? (error as { statusCode?: unknown }).statusCode
          : undefined;
      if (statusCode === 404 || statusCode === 410) {
        return 'gone';
      }
      return 'error';
    }
  }
}
