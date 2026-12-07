import type { HmacSha256 } from '@bitemap/shared';
import { createHmac } from 'node:crypto';

/** The server's HMAC-SHA256 for the pure meal domain (L5). */
export const nodeHmacSha256: HmacSha256 = (key, message) =>
  createHmac('sha256', key).update(message).digest();
