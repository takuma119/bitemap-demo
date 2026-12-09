import {
  AUTH_IP_BURST_MAX,
  EDITS_PER_DAY,
  FRIEND_PHONE_SEARCH_MAX_PER_WINDOW,
  FRIEND_SEARCH_IP_MAX,
  FRIEND_SEARCH_MAX_PER_WINDOW,
  HOUR_MS,
  MESSAGE_REQUEST_DAILY_LIMIT,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_MS,
  OTP_SENDS_PER_IP_PER_HOUR,
  OTP_SENDS_PER_PHONE_PER_DAY,
  OTP_SENDS_PER_PHONE_PER_HOUR,
  PHOTOS_PER_DAY,
  PLACES_PER_DAY,
  PLACES_PER_DAY_NEW_ACCOUNT,
  PRESENCE_UPDATE_MIN_INTERVAL_MS,
  REPORTS_DAILY_LIMIT,
  STRANGER_DELAY_MS,
  intentUntilOptions,
  taipeiDay,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { ghostIdFor } from '../privacy/alias';
import { DEV_APP_SECRET, deriveAppKeys } from '../secrets';
import {
  SEC_GATE,
  SEC_HOST,
  SEC_ORIGIN,
  closeSecurityRigs,
  createUser,
  insertTestPlace,
  makeOAuthConfig,
  makeSecurityRig,
  makeTinyJpeg,
  trpcMutate,
  trpcQuery,
} from './security-rig.fixture';

const KEYS = deriveAppKeys(DEV_APP_SECRET);

describe('WP6.4 rate limits', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('enforces OTP resend gap, per-phone hourly, per-phone daily, and per-IP hourly limits', async () => {
    // 1. Resend gap & per-phone hourly
    const rig = makeSecurityRig({
      authRateLimit: { max: 1000, timeWindowMs: 60_000 },
    });
    const phone = '0912345678';

    const first = await trpcMutate(rig.app, 'auth.requestOtp', { phone });
    expect(first.statusCode).toBe(200);

    // Immediate resend before OTP_RESEND_MS → 429
    const tooSoon = await trpcMutate(rig.app, 'auth.requestOtp', { phone });
    expect(tooSoon.statusCode).toBe(429);

    // Remaining sends up to OTP_SENDS_PER_PHONE_PER_HOUR
    for (let i = 1; i < OTP_SENDS_PER_PHONE_PER_HOUR; i++) {
      rig.clock.advance(OTP_RESEND_MS + 1_000);
      const res = await trpcMutate(rig.app, 'auth.requestOtp', { phone });
      expect(res.statusCode, `hourly send #${i + 1}`).toBe(200);
    }

    // N+1 within the hour → 429
    rig.clock.advance(OTP_RESEND_MS + 1_000);
    const overHour = await trpcMutate(rig.app, 'auth.requestOtp', { phone });
    expect(overHour.statusCode).toBe(429);

    // 2. Per-phone daily limit: advance past the hour window and send up to daily cap
    rig.clock.advance(HOUR_MS + 1_000);
    let sentToday = OTP_SENDS_PER_PHONE_PER_HOUR;
    while (sentToday < OTP_SENDS_PER_PHONE_PER_DAY) {
      const res = await trpcMutate(rig.app, 'auth.requestOtp', { phone });
      expect(res.statusCode, `daily send #${sentToday + 1}`).toBe(200);
      sentToday += 1;
      rig.clock.advance(OTP_RESEND_MS + 1_000);
      if (sentToday % OTP_SENDS_PER_PHONE_PER_HOUR === 0) {
        rig.clock.advance(HOUR_MS + 1_000);
      }
    }
    const overDay = await trpcMutate(rig.app, 'auth.requestOtp', { phone });
    expect(overDay.statusCode).toBe(429);

    // 3. Per-IP hourly limit across distinct phones
    const rigIp = makeSecurityRig({
      authRateLimit: { max: 1000, timeWindowMs: 60_000 },
    });
    for (let i = 0; i < OTP_SENDS_PER_IP_PER_HOUR; i++) {
      const p = `0911${String(100000 + i).slice(-6)}`;
      const res = await trpcMutate(rigIp.app, 'auth.requestOtp', { phone: p });
      expect(res.statusCode, `per-IP send #${i + 1}`).toBe(200);
    }
    const overIp = await trpcMutate(rigIp.app, 'auth.requestOtp', { phone: '0911999999' });
    expect(overIp.statusCode).toBe(429);
  });

  it('burns an OTP code after OTP_MAX_ATTEMPTS wrong verify attempts', async () => {
    const rig = makeSecurityRig();
    const phone = '0912345679';
    const reqRes = await trpcMutate(rig.app, 'auth.requestOtp', { phone });
    expect(reqRes.statusCode).toBe(200);
    const realCode = rig.sms.lastCodeFor('+886912345679');
    expect(realCode).not.toBeNull();
    const wrongCode = realCode === '000000' ? '111111' : '000000';

    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) {
      const res = await trpcMutate(rig.app, 'auth.verifyOtp', { phone, code: wrongCode });
      expect(res.statusCode, `wrong attempt #${i + 1}`).toBe(400);
    }

    // Even the real code must now be rejected.
    const afterBurn = await trpcMutate(rig.app, 'auth.verifyOtp', {
      phone,
      code: realCode ?? '000000',
    });
    expect(afterBurn.statusCode).toBe(400);
  });

  it('enforces friends.search per-user, per-user phone, and per-IP limits', async () => {
    // Per-user general search
    const rig = makeSecurityRig();
    const user = createUser(rig);
    for (let i = 0; i < FRIEND_SEARCH_MAX_PER_WINDOW; i++) {
      const res = await trpcQuery(
        rig.app,
        'friends.search',
        { q: `nobody${i}` },
        { cookie: user.cookie },
      );
      expect(res.statusCode, `friends.search #${i + 1}`).toBe(200);
    }
    const overUser = await trpcQuery(
      rig.app,
      'friends.search',
      { q: 'nobody_over' },
      { cookie: user.cookie },
    );
    expect(overUser.statusCode).toBe(429);

    // Per-user phone search
    const user2 = createUser(rig);
    for (let i = 0; i < FRIEND_PHONE_SEARCH_MAX_PER_WINDOW; i++) {
      const res = await trpcQuery(
        rig.app,
        'friends.search',
        { q: `09120000${String(i).padStart(2, '0')}` },
        { cookie: user2.cookie },
      );
      expect(res.statusCode, `phone search #${i + 1}`).toBe(200);
    }
    const overPhone = await trpcQuery(
      rig.app,
      'friends.search',
      { q: '0912000099' },
      { cookie: user2.cookie },
    );
    expect(overPhone.statusCode).toBe(429);

    // Per-IP backstop across multiple users
    const rigIp = makeSecurityRig();
    let count = 0;
    while (count < FRIEND_SEARCH_IP_MAX) {
      const u = createUser(rigIp);
      const batch = Math.min(FRIEND_SEARCH_MAX_PER_WINDOW, FRIEND_SEARCH_IP_MAX - count);
      for (let i = 0; i < batch; i++) {
        const res = await trpcQuery(
          rigIp.app,
          'friends.search',
          { q: `ipq${count}` },
          { cookie: u.cookie },
        );
        expect(res.statusCode, `IP search #${count + 1}`).toBe(200);
        count += 1;
      }
    }
    const freshUser = createUser(rigIp);
    const overIp = await trpcQuery(
      rigIp.app,
      'friends.search',
      { q: 'ipq_over' },
      { cookie: freshUser.cookie },
    );
    expect(overIp.statusCode).toBe(429);
  });

  it('enforces requests.send daily cap', async () => {
    const rig = makeSecurityRig();
    const sender = createUser(rig);

    // Place sender and N+1 targets at GATE at now - 11 min so ghosts are visible.
    const fixAt = rig.clock.now() - STRANGER_DELAY_MS - 60_000;
    rig.clock.set(fixAt);
    await trpcMutate(
      rig.app,
      'presence.update',
      { lat: SEC_GATE.lat, lng: SEC_GATE.lng, accuracy: 10, at: fixAt },
      { cookie: sender.cookie },
    );

    const targets = Array.from({ length: MESSAGE_REQUEST_DAILY_LIMIT + 1 }, () => createUser(rig));
    for (const t of targets) {
      await trpcMutate(
        rig.app,
        'presence.update',
        { lat: SEC_GATE.lat, lng: SEC_GATE.lng, accuracy: 10, at: fixAt },
        { cookie: t.cookie },
      );
    }

    rig.clock.advance(STRANGER_DELAY_MS + 60_000);
    const day = taipeiDay(rig.clock.now());
    const untilAt = intentUntilOptions(rig.clock.now())[0];
    for (const t of targets) {
      const intentRes = await trpcMutate(
        rig.app,
        'intents.upsert',
        { foodKey: 'ramen', untilAt, seats: 2, audience: 'nearby' },
        { cookie: t.cookie },
      );
      expect(intentRes.statusCode, 'setup target intent').toBe(200);
    }

    for (let i = 0; i < MESSAGE_REQUEST_DAILY_LIMIT; i++) {
      const target = targets[i];
      if (target === undefined) continue;
      const ghostId = ghostIdFor(target.userId, day, KEYS.ghost);
      const res = await trpcMutate(
        rig.app,
        'requests.send',
        { ghostId, body: `嗨 ${i}` },
        { cookie: sender.cookie },
      );
      expect(res.statusCode, `requests.send #${i + 1}`).toBe(200);
    }

    const lastTarget = targets[MESSAGE_REQUEST_DAILY_LIMIT];
    if (lastTarget !== undefined) {
      const ghostId = ghostIdFor(lastTarget.userId, day, KEYS.ghost);
      const over = await trpcMutate(
        rig.app,
        'requests.send',
        { ghostId, body: '超額' },
        { cookie: sender.cookie },
      );
      expect(over.statusCode).toBe(429);
    }
  });

  it('enforces safety.reports.create daily cap', async () => {
    const rig = makeSecurityRig();
    const reporter = createUser(rig);
    const placeId = insertTestPlace(rig);

    for (let i = 0; i < REPORTS_DAILY_LIMIT; i++) {
      const res = await trpcMutate(
        rig.app,
        'safety.reports.create',
        { targetKind: 'place', targetId: placeId, reason: 'other', note: `檢舉 ${i}` },
        { cookie: reporter.cookie },
      );
      expect(res.statusCode, `report #${i + 1}`).toBe(200);
    }
    const over = await trpcMutate(
      rig.app,
      'safety.reports.create',
      { targetKind: 'place', targetId: placeId, reason: 'other', note: '超額' },
      { cookie: reporter.cookie },
    );
    expect(over.statusCode).toBe(429);
  });

  it('enforces places.create (established & new account) and places.edit daily caps', async () => {
    const rig = makeSecurityRig();
    const established = createUser(rig);
    const newcomer = createUser(rig, { createdAt: rig.clock.now() - 60_000 });

    // New account cap
    for (let i = 0; i < PLACES_PER_DAY_NEW_ACCOUNT; i++) {
      const res = await trpcMutate(
        rig.app,
        'places.create',
        {
          name: `新手店${i}`,
          category: 'ramen',
          lat: SEC_GATE.lat + i * 0.0005,
          lng: SEC_GATE.lng,
          force: true,
        },
        { cookie: newcomer.cookie },
      );
      expect(res.statusCode, `new account place #${i + 1}`).toBe(200);
    }
    const overNew = await trpcMutate(
      rig.app,
      'places.create',
      {
        name: '新手超額店',
        category: 'ramen',
        lat: SEC_GATE.lat + 0.005,
        lng: SEC_GATE.lng,
        force: true,
      },
      { cookie: newcomer.cookie },
    );
    expect(overNew.statusCode).toBe(429);

    // Established account cap
    for (let i = 0; i < PLACES_PER_DAY; i++) {
      const res = await trpcMutate(
        rig.app,
        'places.create',
        {
          name: `老手店${i}`,
          category: 'curry',
          lat: SEC_GATE.lat,
          lng: SEC_GATE.lng + (i + 1) * 0.0005,
          force: true,
        },
        { cookie: established.cookie },
      );
      expect(res.statusCode, `established place #${i + 1}`).toBe(200);
    }
    const overEst = await trpcMutate(
      rig.app,
      'places.create',
      {
        name: '老手超額店',
        category: 'curry',
        lat: SEC_GATE.lat,
        lng: SEC_GATE.lng + 0.01,
        force: true,
      },
      { cookie: established.cookie },
    );
    expect(overEst.statusCode).toBe(429);

    // places.edit daily cap
    const placeId = insertTestPlace(rig, { createdBy: established.userId });
    for (let i = 0; i < EDITS_PER_DAY; i++) {
      const res = await trpcMutate(
        rig.app,
        'places.edit',
        { id: placeId, changes: { name: `改名${i}` } },
        { cookie: established.cookie },
      );
      expect(res.statusCode, `edit #${i + 1}`).toBe(200);
    }
    const overEdit = await trpcMutate(
      rig.app,
      'places.edit',
      { id: placeId, changes: { name: '超額改名' } },
      { cookie: established.cookie },
    );
    expect(overEdit.statusCode).toBe(429);
  });

  it('enforces photo upload daily cap', async () => {
    const rig = makeSecurityRig();
    const user = createUser(rig);
    const placeId = insertTestPlace(rig, { createdBy: user.userId });
    const jpeg = await makeTinyJpeg();

    for (let i = 0; i < PHOTOS_PER_DAY; i++) {
      const res = await rig.app.inject({
        method: 'POST',
        url: `/api/places/${placeId}/photos`,
        headers: {
          host: SEC_HOST,
          origin: SEC_ORIGIN,
          cookie: user.cookie,
          'content-type': 'image/jpeg',
        },
        payload: jpeg,
      });
      expect(res.statusCode, `photo upload #${i + 1}`).toBe(201);
    }
    const over = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: {
        host: SEC_HOST,
        origin: SEC_ORIGIN,
        cookie: user.cookie,
        'content-type': 'image/jpeg',
      },
      payload: jpeg,
    });
    expect(over.statusCode).toBe(429);
  });

  it('enforces presence.update 1 per PRESENCE_UPDATE_MIN_INTERVAL_MS', async () => {
    const rig = makeSecurityRig();
    const user = createUser(rig);
    const first = await trpcMutate(
      rig.app,
      'presence.update',
      { lat: SEC_GATE.lat, lng: SEC_GATE.lng, accuracy: 10, at: rig.clock.now() },
      { cookie: user.cookie },
    );
    expect(first.statusCode).toBe(200);

    rig.clock.advance(PRESENCE_UPDATE_MIN_INTERVAL_MS - 1_000);
    const tooFast = await trpcMutate(
      rig.app,
      'presence.update',
      { lat: SEC_GATE.lat, lng: SEC_GATE.lng, accuracy: 10, at: rig.clock.now() },
      { cookie: user.cookie },
    );
    expect(tooFast.statusCode).toBe(429);

    rig.clock.advance(2_000);
    const okAgain = await trpcMutate(
      rig.app,
      'presence.update',
      { lat: SEC_GATE.lat, lng: SEC_GATE.lng, accuracy: 10, at: rig.clock.now() },
      { cookie: user.cookie },
    );
    expect(okAgain.statusCode).toBe(200);
  });

  it('caps notifications.pushSubscribe at 10 per user and drops the oldest', async () => {
    const rig = makeSecurityRig();
    const user = createUser(rig);
    for (let i = 1; i <= 11; i++) {
      rig.clock.advance(1_000);
      const res = await trpcMutate(
        rig.app,
        'notifications.pushSubscribe',
        {
          subscription: {
            endpoint: `https://push.example.test/ep-${i}`,
            keys: { p256dh: `p256dh-${i}`, auth: `auth-${i}` },
          },
        },
        { cookie: user.cookie },
      );
      expect(res.statusCode, `pushSubscribe #${i}`).toBe(200);
    }
    const rows = rig.h.sqlite
      .prepare('SELECT endpoint FROM push_subscriptions WHERE user_id = ? ORDER BY created_at ASC')
      .all(user.userId) as Array<{ endpoint: string }>;
    expect(rows).toHaveLength(10);
    expect(rows.map((r) => r.endpoint)).not.toContain('https://push.example.test/ep-1');
    expect(rows.map((r) => r.endpoint)).toContain('https://push.example.test/ep-11');
  });

  it('caps OAuth start at AUTH_IP_BURST_MAX per IP and ignores X-Forwarded-For spoofing', async () => {
    const rig = makeSecurityRig({
      trustProxy: false,
      oauth: makeOAuthConfig(),
    });

    // Each request rotates X-Forwarded-For: with trustProxy off it must not
    // give a fresh bucket.
    for (let i = 0; i < AUTH_IP_BURST_MAX; i++) {
      const res = await rig.app.inject({
        method: 'GET',
        url: '/api/auth/line/start?mode=login',
        headers: {
          host: SEC_HOST,
          'x-forwarded-for': `203.0.113.${(i % 250) + 1}`,
        },
      });
      expect(res.statusCode, `OAuth start #${i + 1}`).toBe(302);
    }

    const over = await rig.app.inject({
      method: 'GET',
      url: '/api/auth/line/start?mode=login',
      headers: { host: SEC_HOST, 'x-forwarded-for': '198.51.100.99' },
    });
    expect(over.statusCode).toBe(429);
  });

  it('prevents rate-limit evasion via tRPC batching and X-Forwarded-For spoofing', async () => {
    const rig = makeSecurityRig({
      trustProxy: false,
      authRateLimit: { max: 1000, timeWindowMs: 60_000 },
    });

    // Send OTP_SENDS_PER_IP_PER_HOUR via batched path with rotating X-Forwarded-For.
    for (let i = 0; i < OTP_SENDS_PER_IP_PER_HOUR; i++) {
      const phone = `0913${String(100000 + i).slice(-6)}`;
      const res = await rig.app.inject({
        method: 'POST',
        url: '/api/trpc/auth.requestOtp,auth.verifyOtp?batch=1',
        headers: {
          host: SEC_HOST,
          origin: SEC_ORIGIN,
          'content-type': 'application/json',
          'x-forwarded-for': `203.0.113.${(i % 250) + 1}`,
        },
        payload: { '0': { phone }, '1': { phone, code: '000000' } },
      });
      expect(res.statusCode, `batched OTP #${i + 1}`).not.toBe(429);
    }

    const smsCountBefore = rig.sms.sent.length;
    const otpCountBefore = (
      rig.h.sqlite.prepare('SELECT COUNT(*) AS n FROM otp_codes').get() as { n: number }
    ).n;

    // Next call with yet another X-Forwarded-For must still be rate-limited:
    // either HTTP 429 overall or HTTP 207 whose auth.requestOtp item carries TOO_MANY_REQUESTS.
    const over = await rig.app.inject({
      method: 'POST',
      url: '/api/trpc/auth.requestOtp,auth.verifyOtp?batch=1',
      headers: {
        host: SEC_HOST,
        origin: SEC_ORIGIN,
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.99',
      },
      payload: { '0': { phone: '0913999999' }, '1': { phone: '0913999999', code: '000000' } },
    });
    if (over.statusCode === 207) {
      const items = JSON.parse(over.body) as Array<{ error?: { data?: { code?: string } } }>;
      expect(items[0]?.error?.data?.code).toBe('TOO_MANY_REQUESTS');
    } else {
      expect(over.statusCode).toBe(429);
    }
    expect(rig.sms.sent.length).toBe(smsCountBefore);
    expect(rig.sms.lastCodeFor('+886913999999')).toBeNull();
    const otpCountAfter = (
      rig.h.sqlite.prepare('SELECT COUNT(*) AS n FROM otp_codes').get() as { n: number }
    ).n;
    expect(otpCountAfter).toBe(otpCountBefore);
  });
});
