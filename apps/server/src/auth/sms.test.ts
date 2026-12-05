import { createFakeClock } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import { DevSmsAdapter } from './sms';

const PHONE = '+886912345678';

describe('DevSmsAdapter', () => {
  it('keeps only the newest 200 records', async () => {
    const sms = new DevSmsAdapter({ clock: createFakeClock(1_800_000_000_000) });

    for (let index = 0; index <= 200; index += 1) {
      await sms.sendOtp(PHONE, String(index));
    }

    expect(sms.sent).toHaveLength(200);
    expect(sms.sent[0]?.code).toBe('1');
    expect(sms.sent[199]?.code).toBe('200');
    expect(sms.lastCodeFor(PHONE)).toBe('200');
  });
});
