import {
  DAY_MS,
  HOUR_MS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_MS,
  OTP_SENDS_PER_IP_PER_HOUR,
  OTP_SENDS_PER_PHONE_PER_DAY,
  OTP_SENDS_PER_PHONE_PER_HOUR,
  OTP_TTL_MS,
  createFakeClock,
  type FakeClock,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { createUser } from '../db/test-fixtures';
import { AuthError, requestOtp, verifyOtp, type OtpDeps } from './otp';
import { DbSessionStore } from './session';
import { DevSmsAdapter, type SmsAdapter } from './sms';

const NOW = 1_800_000_000_000;
const PEPPER = 'test-pepper';
const PHONE = '0912345678';
const PHONE_E164 = '+886912345678';
const CODE = '135790';
const IP = '203.0.113.10';

interface OtpRow {
  id: string;
  phone_e164: string;
  code_hash: string;
  sent_at: number;
  expires_at: number;
  attempts: number;
  consumed_at: number | null;
  ip_hash: string;
  created_at: number;
}

interface UserRow {
  id: string;
  phone_e164: string | null;
  role: string;
  status: string;
  is_mock: number;
  adult_confirmed_at: number;
}

interface ProfileRow {
  user_id: string;
  onboarding_done_at: number | null;
}

interface Rig {
  h: DbHandle;
  clock: FakeClock;
  sms: DevSmsAdapter;
  sessions: DbSessionStore;
  deps: OtpDeps;
}

const rigs: Rig[] = [];

afterEach(() => {
  for (const rig of rigs) rig.h.close();
  rigs.length = 0;
});

function makeRig(overrides: Partial<OtpDeps> = {}): Rig {
  const h = createTestDb();
  const clock = createFakeClock(NOW);
  const sms = new DevSmsAdapter({ clock });
  const sessions = new DbSessionStore(h, clock);
  const deps: OtpDeps = {
    h,
    clock,
    sms,
    sessions,
    pepper: PEPPER,
    fixedCode: CODE,
    ...overrides,
  };
  const rig: Rig = { h, clock, sms, sessions, deps };
  rigs.push(rig);
  return rig;
}

function otpRows(h: DbHandle): OtpRow[] {
  return h.sqlite.prepare('SELECT * FROM otp_codes ORDER BY sent_at, rowid').all() as OtpRow[];
}

function countRows(h: DbHandle, table: 'otp_codes' | 'sessions' | 'users' | 'profiles'): number {
  const row = h.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
  return row.n;
}

function userRow(h: DbHandle, userId: string): UserRow {
  return h.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow;
}

function profileRow(h: DbHandle, userId: string): ProfileRow | undefined {
  return h.sqlite.prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId) as
    ProfileRow | undefined;
}

/** A distinct valid Taiwan mobile for index `i`. */
function mobile(i: number): string {
  return `09${String(i).padStart(8, '0')}`;
}

describe('requestOtp phone normalisation', () => {
  const valid = [
    '0912345678',
    '912345678',
    '+886912345678',
    '0912-345-678',
    '0912 345 678',
    '+886 912 345 678',
  ];

  it.each(valid)('accepts %s and stores E.164', async (phone) => {
    const rig = makeRig();

    const result = await requestOtp(rig.deps, { phone, ip: IP });

    expect(result).toEqual({
      phoneE164: PHONE_E164,
      resendAt: NOW + OTP_RESEND_MS,
      expiresAt: NOW + OTP_TTL_MS,
    });
    expect(otpRows(rig.h)[0]?.phone_e164).toBe(PHONE_E164);
    expect(rig.sms.sent).toHaveLength(1);
  });

  const invalid = ['0212345678', '091234567', '09123456789', '+85291234567', 'abc'];

  it.each(invalid)('rejects %s with INVALID_PHONE', async (phone) => {
    const rig = makeRig();

    await expect(requestOtp(rig.deps, { phone, ip: IP })).rejects.toBeInstanceOf(AuthError);
    await expect(requestOtp(rig.deps, { phone, ip: IP })).rejects.toMatchObject({
      code: 'INVALID_PHONE',
    });
    expect(countRows(rig.h, 'otp_codes')).toBe(0);
    expect(rig.sms.sent).toHaveLength(0);
  });
});

describe('verifyOtp expiry', () => {
  it('accepts a code at 4:59.999', async () => {
    const rig = makeRig();
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    rig.clock.advance(OTP_TTL_MS - 1);

    await expect(verifyOtp(rig.deps, { phone: PHONE, code: CODE })).resolves.toMatchObject({
      isNew: true,
    });
  });

  it('rejects a code at exactly 5:00.000 as CODE_EXPIRED', async () => {
    const rig = makeRig();
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    rig.clock.advance(OTP_TTL_MS);

    await expect(verifyOtp(rig.deps, { phone: PHONE, code: CODE })).rejects.toMatchObject({
      code: 'CODE_EXPIRED',
    });
  });

  it('rejects a code at 5:01 as CODE_EXPIRED', async () => {
    const rig = makeRig();
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    rig.clock.advance(OTP_TTL_MS + 60_000);

    await expect(verifyOtp(rig.deps, { phone: PHONE, code: CODE })).rejects.toMatchObject({
      code: 'CODE_EXPIRED',
    });
  });
});

describe('verifyOtp attempts', () => {
  it('counts each wrong attempt down to zero and then burns the code', async () => {
    const rig = makeRig();
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });

    for (let left = OTP_MAX_ATTEMPTS - 1; left >= 0; left -= 1) {
      await expect(verifyOtp(rig.deps, { phone: PHONE, code: '000000' })).rejects.toMatchObject({
        code: 'CODE_WRONG',
        attemptsLeft: left,
      });
    }

    expect(otpRows(rig.h)[0]?.attempts).toBe(OTP_MAX_ATTEMPTS);
    await expect(verifyOtp(rig.deps, { phone: PHONE, code: CODE })).rejects.toMatchObject({
      code: 'TOO_MANY_ATTEMPTS',
    });
    expect(countRows(rig.h, 'sessions')).toBe(0);
  });

  it('accepts the correct code after four wrong attempts', async () => {
    const rig = makeRig();
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    for (let attempt = 0; attempt < OTP_MAX_ATTEMPTS - 1; attempt += 1) {
      await expect(verifyOtp(rig.deps, { phone: PHONE, code: '000000' })).rejects.toMatchObject({
        code: 'CODE_WRONG',
      });
    }

    await expect(verifyOtp(rig.deps, { phone: PHONE, code: CODE })).resolves.toMatchObject({
      isNew: true,
    });
    expect(otpRows(rig.h)[0]?.consumed_at).not.toBeNull();
  });

  it('reports NO_ACTIVE_CODE when nothing was requested or the code was consumed', async () => {
    const none = makeRig();
    await expect(verifyOtp(none.deps, { phone: PHONE, code: CODE })).rejects.toMatchObject({
      code: 'NO_ACTIVE_CODE',
    });

    const consumed = makeRig();
    await requestOtp(consumed.deps, { phone: PHONE, ip: IP });
    await expect(verifyOtp(consumed.deps, { phone: PHONE, code: CODE })).resolves.toMatchObject({
      isNew: true,
    });
    await expect(verifyOtp(consumed.deps, { phone: PHONE, code: CODE })).rejects.toMatchObject({
      code: 'NO_ACTIVE_CODE',
    });
  });
});

describe('requestOtp resend window', () => {
  it('rejects a resend at 59.999 s with retryAt', async () => {
    const rig = makeRig();
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    rig.clock.advance(OTP_RESEND_MS - 1);

    await expect(requestOtp(rig.deps, { phone: PHONE, ip: IP })).rejects.toMatchObject({
      code: 'RESEND_TOO_SOON',
      retryAt: NOW + OTP_RESEND_MS,
    });
    expect(countRows(rig.h, 'otp_codes')).toBe(1);
    expect(rig.sms.sent).toHaveLength(1);
  });

  it('allows a resend at 60 s and supersedes the old code', async () => {
    const codes = ['111111', '222222'];
    const rig = makeRig({ generateCode: () => codes.shift() ?? '999999' });
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    rig.clock.advance(OTP_RESEND_MS);
    const second = await requestOtp(rig.deps, { phone: PHONE, ip: IP });

    expect(second).toEqual({
      phoneE164: PHONE_E164,
      resendAt: NOW + 2 * OTP_RESEND_MS,
      expiresAt: NOW + OTP_RESEND_MS + OTP_TTL_MS,
    });
    expect(countRows(rig.h, 'otp_codes')).toBe(2);
    // The resend superseded the first code: verifying it is just a wrong code...
    await expect(verifyOtp(rig.deps, { phone: PHONE, code: '111111' })).rejects.toMatchObject({
      code: 'CODE_WRONG',
    });
    // ...while the newest code still works after that one wrong attempt.
    await expect(verifyOtp(rig.deps, { phone: PHONE, code: '222222' })).resolves.toMatchObject({
      isNew: true,
    });
  });
});

describe('requestOtp rate limits', () => {
  it('rejects the 6th phone send in the hour with phone_hour and retries at the edge', async () => {
    const rig = makeRig({ fixedCode: null });
    for (let i = 0; i < OTP_SENDS_PER_PHONE_PER_HOUR; i += 1) {
      await requestOtp(rig.deps, { phone: PHONE, ip: IP });
      if (i < OTP_SENDS_PER_PHONE_PER_HOUR - 1) rig.clock.advance(OTP_RESEND_MS);
    }
    rig.clock.advance(OTP_RESEND_MS);

    await expect(requestOtp(rig.deps, { phone: PHONE, ip: IP })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      scope: 'phone_hour',
      retryAt: NOW + HOUR_MS,
    });
    expect(countRows(rig.h, 'otp_codes')).toBe(OTP_SENDS_PER_PHONE_PER_HOUR);
    expect(rig.sms.sent).toHaveLength(OTP_SENDS_PER_PHONE_PER_HOUR);

    rig.clock.set(NOW + HOUR_MS - 1);
    await expect(requestOtp(rig.deps, { phone: PHONE, ip: IP })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      scope: 'phone_hour',
      retryAt: NOW + HOUR_MS,
    });

    rig.clock.set(NOW + HOUR_MS);
    await expect(requestOtp(rig.deps, { phone: PHONE, ip: IP })).resolves.toMatchObject({
      phoneE164: PHONE_E164,
    });
    expect(countRows(rig.h, 'otp_codes')).toBe(OTP_SENDS_PER_PHONE_PER_HOUR + 1);
  });

  it('rejects the 11th phone send in the day with phone_day, spaced to avoid the hour cap', async () => {
    const rig = makeRig({ fixedCode: null });
    const step = 15 * 60_000;
    for (let i = 0; i < OTP_SENDS_PER_PHONE_PER_DAY; i += 1) {
      await requestOtp(rig.deps, { phone: PHONE, ip: IP });
      if (i < OTP_SENDS_PER_PHONE_PER_DAY - 1) rig.clock.advance(step);
    }
    // 135 minutes after the first send, the last send is 60 s old.
    rig.clock.advance(OTP_RESEND_MS);

    await expect(requestOtp(rig.deps, { phone: PHONE, ip: IP })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      scope: 'phone_day',
      retryAt: NOW + DAY_MS,
    });
    expect(countRows(rig.h, 'otp_codes')).toBe(OTP_SENDS_PER_PHONE_PER_DAY);
    expect(rig.sms.sent).toHaveLength(OTP_SENDS_PER_PHONE_PER_DAY);

    rig.clock.set(NOW + DAY_MS - 1);
    await expect(requestOtp(rig.deps, { phone: PHONE, ip: IP })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      scope: 'phone_day',
      retryAt: NOW + DAY_MS,
    });

    rig.clock.set(NOW + DAY_MS);
    await expect(requestOtp(rig.deps, { phone: PHONE, ip: IP })).resolves.toMatchObject({
      phoneE164: PHONE_E164,
    });
  });

  it('rejects the 21st send from one IP, across distinct phones, with ip_hour', async () => {
    const rig = makeRig({ fixedCode: null });
    for (let i = 0; i < OTP_SENDS_PER_IP_PER_HOUR; i += 1) {
      await requestOtp(rig.deps, { phone: mobile(i), ip: IP });
    }

    await expect(requestOtp(rig.deps, { phone: mobile(99), ip: IP })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      scope: 'ip_hour',
      retryAt: NOW + HOUR_MS,
    });
    expect(countRows(rig.h, 'otp_codes')).toBe(OTP_SENDS_PER_IP_PER_HOUR);
    expect(rig.sms.sent).toHaveLength(OTP_SENDS_PER_IP_PER_HOUR);

    rig.clock.set(NOW + HOUR_MS - 1);
    await expect(requestOtp(rig.deps, { phone: mobile(99), ip: IP })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      scope: 'ip_hour',
      retryAt: NOW + HOUR_MS,
    });

    rig.clock.set(NOW + HOUR_MS);
    await expect(requestOtp(rig.deps, { phone: mobile(99), ip: IP })).resolves.toMatchObject({
      phoneE164: '+886900000099',
    });
  });
});

describe('requestOtp storage', () => {
  it('stores peppered hashes only, never the code or the raw IP', async () => {
    const rig = makeRig();
    await requestOtp(rig.deps, { phone: PHONE, ip: '203.0.113.77' });
    rig.clock.advance(OTP_RESEND_MS);
    await requestOtp(rig.deps, { phone: PHONE, ip: '203.0.113.77' });
    await requestOtp(rig.deps, { phone: mobile(1), ip: '203.0.113.78' });

    const [first, second, other] = otpRows(rig.h);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(other).toBeDefined();
    const serialized = JSON.stringify(first);
    expect(serialized).not.toContain(CODE);
    expect(serialized).not.toContain('203.0.113.77');
    expect(first?.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first?.code_hash).not.toBe(CODE);
    expect(first?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first?.ip_hash).not.toBe('203.0.113.77');
    expect(first?.attempts).toBe(0);
    // HMAC(pepper, phone + code) is deterministic; a different phone differs.
    expect(second?.code_hash).toBe(first?.code_hash);
    expect(other?.code_hash).not.toBe(first?.code_hash);
  });

  it('generates 200 six-digit codes that are not all equal', async () => {
    const rig = makeRig({ fixedCode: null });
    for (let i = 0; i < 200; i += 1) {
      await requestOtp(rig.deps, { phone: mobile(i), ip: `ip-${String(i)}` });
    }

    expect(rig.sms.sent).toHaveLength(200);
    for (const record of rig.sms.sent) expect(record.code).toMatch(/^\d{6}$/);
    expect(new Set(rig.sms.sent.map((record) => record.code)).size).toBeGreaterThan(1);
  });

  it('uses fixedCode for every issued code when configured', async () => {
    const rig = makeRig({ fixedCode: '654321' });
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    await requestOtp(rig.deps, { phone: mobile(1), ip: IP });

    expect(rig.sms.sent.map((record) => record.code)).toEqual(['654321', '654321']);
    expect(rig.sms.lastCodeFor(PHONE_E164)).toBe('654321');
  });

  it('removes the row and reports SMS_FAILED when the adapter throws', async () => {
    const rig = makeRig();
    const failing: SmsAdapter = {
      name: 'failing',
      sendOtp: () => Promise.reject(new Error('boom')),
    };

    await expect(
      requestOtp({ ...rig.deps, sms: failing }, { phone: PHONE, ip: IP }),
    ).rejects.toMatchObject({ code: 'SMS_FAILED' });
    expect(countRows(rig.h, 'otp_codes')).toBe(0);
  });
});

describe('verifyOtp users and sessions', () => {
  it('creates the user and a profile stub for a new phone', async () => {
    const rig = makeRig();
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });

    const result = await verifyOtp(rig.deps, { phone: PHONE, code: CODE, userAgent: 'vitest' });

    expect(result.isNew).toBe(true);
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const user = userRow(rig.h, result.userId);
    expect(user).toMatchObject({
      phone_e164: PHONE_E164,
      role: 'user',
      status: 'active',
      is_mock: 0,
      adult_confirmed_at: NOW,
    });
    const profile = profileRow(rig.h, result.userId);
    expect(profile).toBeDefined();
    expect(profile?.onboarding_done_at).toBeNull();
    expect(countRows(rig.h, 'sessions')).toBe(1);
    expect(rig.sessions.lookup(result.token)).not.toBeNull();
  });

  it('gives an existing active user a new session and keeps the old one', async () => {
    const rig = makeRig();
    const userId = createUser(rig.h.sqlite, { phone_e164: PHONE_E164 });
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    const first = await verifyOtp(rig.deps, { phone: PHONE, code: CODE });

    rig.clock.advance(OTP_RESEND_MS);
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    const second = await verifyOtp(rig.deps, { phone: PHONE, code: CODE });

    expect(first).toMatchObject({ userId, isNew: false });
    expect(second).toMatchObject({ userId, isNew: false });
    expect(first.token).not.toBe(second.token);
    expect(countRows(rig.h, 'users')).toBe(1);
    expect(rig.sessions.lookup(first.token)).not.toBeNull();
    expect(rig.sessions.lookup(second.token)).not.toBeNull();
  });

  it.each(['banned', 'deleted'] as const)('rejects a %s user without a session', async (status) => {
    const rig = makeRig();
    createUser(rig.h.sqlite, {
      phone_e164: PHONE_E164,
      status,
      deleted_at: status === 'deleted' ? NOW : null,
    });
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });

    await expect(verifyOtp(rig.deps, { phone: PHONE, code: CODE })).rejects.toMatchObject({
      code: 'ACCOUNT_DISABLED',
    });
    expect(countRows(rig.h, 'sessions')).toBe(0);
  });
});

describe('devAcceptAny (local development)', () => {
  it.each([
    ['12345', '+12345'],
    ['+14155551234', '+14155551234'],
    ['555-1234', '+5551234'],
    ['testuser', '+dev-testuser'],
  ])('accepts the arbitrary phone %s as %s', async (phone, phoneE164) => {
    const rig = makeRig({ devAcceptAny: true });

    const result = await requestOtp(rig.deps, { phone, ip: IP });

    expect(result.phoneE164).toBe(phoneE164);
    expect(otpRows(rig.h)[0]?.phone_e164).toBe(phoneE164);
    expect(rig.sms.sent).toHaveLength(1);
  });

  it('maps the same arbitrary phone to the same dev user every time', async () => {
    const rig = makeRig({ devAcceptAny: true });

    const first = await verifyOtp(rig.deps, { phone: 'testuser', code: 'a' });
    const second = await verifyOtp(rig.deps, { phone: 'testuser', code: 'something else' });

    expect(first.isNew).toBe(true);
    expect(second).toMatchObject({ userId: first.userId, isNew: false });
    expect(userRow(rig.h, first.userId).phone_e164).toBe('+dev-testuser');
    expect(countRows(rig.h, 'users')).toBe(1);
  });

  it('skips the resend window so an immediate resend succeeds', async () => {
    const rig = makeRig({ devAcceptAny: true });
    await requestOtp(rig.deps, { phone: 'testuser', ip: IP });

    await expect(requestOtp(rig.deps, { phone: 'testuser', ip: IP })).resolves.toMatchObject({
      phoneE164: '+dev-testuser',
    });
    expect(countRows(rig.h, 'otp_codes')).toBe(2);
    expect(rig.sms.sent).toHaveLength(2);
  });

  it('skips the per-phone send caps', async () => {
    const rig = makeRig({ devAcceptAny: true });
    const sends = OTP_SENDS_PER_PHONE_PER_HOUR + 2;
    for (let i = 0; i < sends; i += 1) {
      await expect(requestOtp(rig.deps, { phone: 'testuser', ip: IP })).resolves.toBeDefined();
    }
    expect(countRows(rig.h, 'otp_codes')).toBe(sends);
    expect(rig.sms.sent).toHaveLength(sends);
  });

  it('accepts any non-empty code without a prior requestOtp', async () => {
    const rig = makeRig({ devAcceptAny: true });

    await expect(verifyOtp(rig.deps, { phone: '12345', code: 'whatever' })).resolves.toMatchObject({
      isNew: true,
    });
    expect(countRows(rig.h, 'sessions')).toBe(1);
  });

  it('accepts a wrong, expired code and consumes the active row', async () => {
    const rig = makeRig({ devAcceptAny: true });
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    rig.clock.advance(OTP_TTL_MS + 60_000);

    await expect(verifyOtp(rig.deps, { phone: PHONE, code: '000000' })).resolves.toMatchObject({
      isNew: true,
    });
    expect(otpRows(rig.h)[0]?.consumed_at).toBe(NOW + OTP_TTL_MS + 60_000);
  });

  it('still rejects an empty phone and an empty code', async () => {
    const rig = makeRig({ devAcceptAny: true });

    await expect(requestOtp(rig.deps, { phone: '   ', ip: IP })).rejects.toMatchObject({
      code: 'INVALID_PHONE',
    });
    await expect(verifyOtp(rig.deps, { phone: '   ', code: '123456' })).rejects.toMatchObject({
      code: 'INVALID_PHONE',
    });
    await expect(verifyOtp(rig.deps, { phone: PHONE, code: '   ' })).rejects.toMatchObject({
      code: 'CODE_WRONG',
    });
    expect(countRows(rig.h, 'users')).toBe(0);
    expect(countRows(rig.h, 'sessions')).toBe(0);
  });

  it('still rejects a banned account', async () => {
    const rig = makeRig({ devAcceptAny: true });
    createUser(rig.h.sqlite, { phone_e164: '+dev-testuser', status: 'banned' });

    await expect(
      verifyOtp(rig.deps, { phone: 'testuser', code: 'anything' }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED' });
    expect(countRows(rig.h, 'sessions')).toBe(0);
  });

  it('devAcceptAny: false keeps rejecting invalid phones and wrong codes', async () => {
    const rig = makeRig({ devAcceptAny: false });

    await expect(requestOtp(rig.deps, { phone: 'testuser', ip: IP })).rejects.toMatchObject({
      code: 'INVALID_PHONE',
    });
    await expect(verifyOtp(rig.deps, { phone: PHONE, code: CODE })).rejects.toMatchObject({
      code: 'NO_ACTIVE_CODE',
    });
    await requestOtp(rig.deps, { phone: PHONE, ip: IP });
    await expect(verifyOtp(rig.deps, { phone: PHONE, code: '000000' })).rejects.toMatchObject({
      code: 'CODE_WRONG',
    });
    expect(countRows(rig.h, 'sessions')).toBe(0);
  });
});

describe('DevSmsAdapter', () => {
  it('records sends and logs the code with the phone masked', async () => {
    const clock = createFakeClock(NOW);
    const lines: string[] = [];
    const sms = new DevSmsAdapter({ clock, log: (line) => lines.push(line) });

    await sms.sendOtp('+886912345678', '654321');

    expect(sms.sent).toEqual([{ to: '+886912345678', code: '654321', at: NOW }]);
    expect(sms.lastCodeFor('+886912345678')).toBe('654321');
    expect(sms.lastCodeFor('+886900000000')).toBeNull();
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(line).toContain('654321');
    expect(line).not.toContain('912345678');
  });
});
