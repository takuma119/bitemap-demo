import { createFakeClock, id, type FakeClock } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { createRuntimeIds } from '../ids';
import { requestOtp, verifyOtp, type OtpDeps } from './otp';
import { DbSessionStore } from './session';
import { DevSmsAdapter } from './sms';

const NOW = 1_800_000_000_000;
const PEPPER = 'test-pepper';
const PHONE = '0912345678';
const CODE = '135790';
const IP = '203.0.113.10';

interface Rig {
  h: DbHandle;
  clock: FakeClock;
  deps: OtpDeps;
}

const rigs: Rig[] = [];

afterEach(() => {
  for (const rig of rigs) rig.h.close();
  rigs.length = 0;
});

function makeRig(): Rig {
  const h = createTestDb();
  const clock = createFakeClock(NOW);
  const sms = new DevSmsAdapter({ clock });
  const sessions = new DbSessionStore(h, clock);
  const deps: OtpDeps = { h, clock, sms, sessions, pepper: PEPPER, fixedCode: CODE };
  const rig: Rig = { h, clock, deps };
  rigs.push(rig);
  return rig;
}

describe('runtime ids', () => {
  it('gives users, otp codes and sessions UUIDv7 ids', async () => {
    const rig = makeRig();
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    const { userId } = await verifyOtp(rig.deps, { phone: PHONE, code: CODE });

    const otpRow = rig.h.sqlite.prepare('SELECT id FROM otp_codes').get() as { id: string };
    const sessionRow = rig.h.sqlite.prepare('SELECT id FROM sessions').get() as { id: string };

    for (const value of [userId, otpRow.id, sessionRow.id]) {
      expect(id.safeParse(value).success).toBe(true);
    }
  });

  it('is unique and strictly increasing under a fixed clock', () => {
    const ids = createRuntimeIds(createFakeClock(NOW));
    const values = Array.from({ length: 1000 }, () => ids.next());

    expect(new Set(values).size).toBe(values.length);
    for (let index = 1; index < values.length; index += 1) {
      expect(values[index]! > values[index - 1]!).toBe(true);
    }
  });
});
