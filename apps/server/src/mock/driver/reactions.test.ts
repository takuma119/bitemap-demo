/**
 * §20.3/§20.5 reaction acceptance tests: a wave to a stranger is accepted
 * after 30–90 s with one reply and at most one later line; a DM to a mock
 * friend gets one reply per burst; a friend request to a persona is accepted
 * after 10–30 s only for mock friends or when a DM exists. Every delay is
 * divided by 16 for a ×16 user, every trigger yields exactly one `mock.react`
 * job, and restarts never duplicate an effect. The core scenarios run at ×16;
 * one dedicated test verifies the ×1 unscaled window against the ÷16 window.
 */
import {
  MOCK_DM_REPLY_MAX_MS,
  MOCK_DM_REPLY_MIN_MS,
  MOCK_FRIEND_ACCEPT_MAX_MS,
  MOCK_FRIEND_ACCEPT_MIN_MS,
  MOCK_STRANGER_EXTRA_LINES,
  MOCK_WAVE_MAX_MS,
  MOCK_WAVE_MIN_MS,
} from '@bitemap/shared';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { DbHandle } from '../../db';
import { num, one, str } from '../../db/test-fixtures';
import { eventsOfType, spyPublishes } from '../../social/social-rig.fixture';
import { pairKey } from '../../social/relations';
import {
  NOW,
  addMessageRequest,
  bootDriver,
  countPersonaMessages,
  deleteJobs,
  dmConversation,
  enterFix,
  makeDriverApp,
  mutate,
  mutateRaw,
  newestPersonaMessage,
  onboard,
  personaByHandle,
  reactJobs,
  rows,
  seedDriverDb,
  snapshot,
  type DriverRig,
} from './driver-rig.fixture';

interface ReactionRig {
  rig: DriverRig;
  userId: string;
  cookie: string;
}

let h: DbHandle;
const rigs: DriverRig[] = [];

beforeAll(() => {
  h = seedDriverDb();
}, 180_000);

afterAll(() => {
  if (h.sqlite.open) h.close();
});

afterEach(() => {
  delete process.env.DEMO_SCENARIO;
});

function newRig(startMs = NOW): DriverRig {
  const rig = makeDriverApp(h, startMs);
  rigs.push(rig);
  return rig;
}

async function reactionRig(speed: 1 | 16, startMs = NOW): Promise<ReactionRig> {
  const rig = newRig(startMs);
  const { userId, cookie } = await onboard(rig, { clockSpeed: speed });
  expect((await enterFix(rig, cookie)).statusCode).toBe(200);
  await bootDriver(rig);
  return { rig, userId, cookie };
}

function stepMs(speed: 1 | 16): number {
  return speed === 1 ? 1_000 : 100;
}

function friendshipCount(a: string, b: string): number {
  const { low, high } = pairKey(a, b);
  return num(
    one(
      h.sqlite,
      'SELECT COUNT(*) AS c FROM friendships WHERE user_low = ? AND user_high = ?',
      low,
      high,
    )['c'],
  );
}

function activeRequests(from: string, to: string): number {
  return num(
    one(
      h.sqlite,
      `SELECT COUNT(*) AS c FROM message_requests
        WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`,
      from,
      to,
    )['c'],
  );
}

function pendingFriendRequests(from: string, to: string): number {
  return num(
    one(
      h.sqlite,
      `SELECT COUNT(*) AS c FROM friend_requests
        WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`,
      from,
      to,
    )['c'],
  );
}

/**
 * Ticks until `predicate` holds, with a hard bound derived from the reaction's
 * maximum delay: one step past the window plus one. Tick errors propagate, so
 * the stub's "not implemented: WP3.9" fails the test immediately.
 */
async function stepUntil(
  rig: DriverRig,
  step: number,
  maxMs: number,
  predicate: () => boolean,
): Promise<{ ok: boolean; elapsed: number; from: number }> {
  const from = rig.clock.now();
  const maxSteps = Math.ceil(maxMs / step) + 1;
  for (let index = 0; index < maxSteps; index += 1) {
    rig.clock.advance(step);
    await rig.app.mockDriver!.tick();
    if (predicate()) return { ok: true, elapsed: rig.clock.now() - from, from };
  }
  return { ok: false, elapsed: rig.clock.now() - from, from };
}

function expectWindow(elapsed: number, minMs: number, maxMs: number, step: number, speed: 1 | 16) {
  expect(elapsed).toBeGreaterThanOrEqual(minMs / speed);
  expect(elapsed).toBeLessThanOrEqual(maxMs / speed + step);
}

/**
 * Advances `silenceMs` of simulated time in coarse steps. A due reaction job
 * fires on the first tick at or after its `run_at`, so any spurious job
 * scheduled inside the window still executes (and is caught by the caller's
 * count assertion) without ticking every 100 ms.
 */
async function tickSilence(rig: DriverRig, silenceMs: number): Promise<void> {
  const coarseStep = 5_000;
  for (let elapsed = 0; elapsed < silenceMs; elapsed += coarseStep) {
    rig.clock.advance(coarseStep);
    await rig.app.mockDriver!.tick();
  }
}

interface Wave {
  personaId: string;
  requestAt: number;
  body: string;
  conversationId: string | null;
}

/** Sends a wave to a visible stranger ghost that holds an intent. */
async function sendWave(r: ReactionRig): Promise<Wave> {
  const snap = await snapshot(r.rig, r.cookie);
  const ghost = snap.ghosts.find((candidate) => candidate.intent !== null);
  if (ghost === undefined) throw new Error('no ghost with an intent at noon');
  // The caller may have already deleted jobs; record the trigger time first.
  const requestAt = r.rig.clock.now();
  const body = '嗨！我也想吃，一起嗎？';
  const sent = await mutateRaw(r.rig, r.cookie, 'requests.send', { ghostId: ghost.ghostId, body });
  expect(sent.statusCode).toBe(200);
  const created = rows(
    h,
    `SELECT to_user_id FROM message_requests
      WHERE from_user_id = ? AND status = 'pending'
      ORDER BY created_at DESC LIMIT 1`,
    r.userId,
  )[0];
  if (created === undefined) throw new Error('request row missing');
  return { personaId: str(created['to_user_id']), requestAt, body, conversationId: null };
}

describe('§20.3 reactions at ×16', () => {
  const speed = 16 as const;
  const step = stepMs(speed);

  it('accepts a wave within 30–90 s (÷speed) with one reply and publishes events', async () => {
    const r = await reactionRig(speed);
    deleteJobs(h);
    const spy = spyPublishes();
    try {
      const wave = await sendWave(r);
      const result = await stepUntil(
        r.rig,
        step,
        MOCK_WAVE_MAX_MS,
        () => friendshipCount(r.userId, wave.personaId) > 0,
      );
      expect(result.ok, 'the wave was not accepted within MOCK_WAVE_MAX_MS (÷speed)').toBe(true);
      expectWindow(result.elapsed, MOCK_WAVE_MIN_MS, MOCK_WAVE_MAX_MS, step, speed);

      const conversationId = dmConversation(h, r.userId, wave.personaId);
      expect(conversationId).not.toBeNull();
      if (conversationId === null) return;
      const reply = newestPersonaMessage(h, conversationId, wave.personaId);
      expect(reply).not.toBeNull();
      expect(reply).not.toBe(wave.body);
      expect((reply ?? '').trim().length).toBeGreaterThan(0);

      // Exactly one job for the trigger, already done.
      const jobs = reactJobs(h);
      expect(jobs).toHaveLength(1);
      expect(str(jobs[0]?.['status'] ?? '')).toBe('done');

      // The hub published the usual events to the real user.
      expect(eventsOfType(spy, r.userId, 'friend').some((event) => event.kind === 'accepted')).toBe(
        true,
      );
      expect(eventsOfType(spy, r.userId, 'message').length).toBeGreaterThanOrEqual(1);
    } finally {
      spy.restore();
    }
  }, 60_000);

  it('replies once to the wave DM and then stays silent after the extra line', async () => {
    const r = await reactionRig(speed);
    deleteJobs(h);
    const wave = await sendWave(r);
    const accepted = await stepUntil(
      r.rig,
      step,
      MOCK_WAVE_MAX_MS,
      () => friendshipCount(r.userId, wave.personaId) > 0,
    );
    expect(accepted.ok, 'the wave was not accepted within MOCK_WAVE_MAX_MS (÷speed)').toBe(true);
    const conversationId = dmConversation(h, r.userId, wave.personaId);
    if (conversationId === null) throw new Error('DM missing after acceptance');
    const baseline = countPersonaMessages(h, conversationId, wave.personaId);
    expect(baseline).toBe(1);

    // U's next message gets the one allowed extra line.
    const sentAt = r.rig.clock.now();
    await mutate(r.rig, r.cookie, 'conversations.send', {
      conversationId,
      body: '那約幾點？',
      clientId: randomUUID(),
    });
    const extra = await stepUntil(
      r.rig,
      step,
      MOCK_DM_REPLY_MAX_MS,
      () => countPersonaMessages(h, conversationId, wave.personaId) > baseline,
    );
    expect(extra.ok, 'the extra line did not arrive within MOCK_DM_REPLY_MAX_MS (÷speed)').toBe(
      true,
    );
    expectWindow(extra.elapsed, MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS, step, speed);
    expect(r.rig.clock.now() - sentAt).toBe(extra.elapsed);
    expect(countPersonaMessages(h, conversationId, wave.personaId)).toBe(
      baseline + MOCK_STRANGER_EXTRA_LINES,
    );

    // The cap is reached: two more messages never produce another line.
    for (const body of ['好', '到时见']) {
      await mutate(r.rig, r.cookie, 'conversations.send', {
        conversationId,
        body,
        clientId: randomUUID(),
      });
    }
    await tickSilence(r.rig, (10 * 60_000) / speed);
    expect(countPersonaMessages(h, conversationId, wave.personaId)).toBe(
      baseline + MOCK_STRANGER_EXTRA_LINES,
    );
  }, 60_000);

  it('replies once to a DM to 阿哲, once per burst, and to a later message', async () => {
    const r = await reactionRig(speed);
    deleteJobs(h);
    const azhe = personaByHandle(h, 'azhe');
    expect(friendshipCount(r.userId, azhe.userId)).toBe(1);
    const { conversationId } = await mutate<{ conversationId: string }>(
      r.rig,
      r.cookie,
      'conversations.openDm',
      { userId: azhe.userId },
    );
    expect(countPersonaMessages(h, conversationId, azhe.userId)).toBe(0);

    const firstAt = r.rig.clock.now();
    const firstBody = '阿哲晚餐吃什麼？';
    await mutate(r.rig, r.cookie, 'conversations.send', {
      conversationId,
      body: firstBody,
      clientId: randomUUID(),
    });
    const first = await stepUntil(
      r.rig,
      step,
      MOCK_DM_REPLY_MAX_MS,
      () => countPersonaMessages(h, conversationId, azhe.userId) > 0,
    );
    expect(first.ok, '阿哲 did not reply within MOCK_DM_REPLY_MAX_MS (÷speed)').toBe(true);
    expectWindow(first.elapsed, MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS, step, speed);
    expect(r.rig.clock.now() - firstAt).toBe(first.elapsed);
    const firstReply = newestPersonaMessage(h, conversationId, azhe.userId);
    expect(firstReply).not.toBeNull();
    expect(firstReply).not.toBe(firstBody);
    expect(countPersonaMessages(h, conversationId, azhe.userId)).toBe(1);

    // A burst of three messages inside one second gets exactly one reply.
    const burstBodies = ['拉麵', '咖哩', '便當'];
    const burstAt = r.rig.clock.now();
    for (const body of burstBodies) {
      await mutate(r.rig, r.cookie, 'conversations.send', {
        conversationId,
        body,
        clientId: randomUUID(),
      });
    }
    const burst = await stepUntil(
      r.rig,
      step,
      MOCK_DM_REPLY_MAX_MS,
      () => countPersonaMessages(h, conversationId, azhe.userId) > 1,
    );
    expect(burst.ok, 'the burst got no reply within MOCK_DM_REPLY_MAX_MS (÷speed)').toBe(true);
    expect(r.rig.clock.now() - burstAt).toBe(burst.elapsed);
    expectWindow(burst.elapsed, MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS, step, speed);
    expect(countPersonaMessages(h, conversationId, azhe.userId)).toBe(2);

    // A later message gets its own reply.
    await mutate(r.rig, r.cookie, 'conversations.send', {
      conversationId,
      body: '好，就拉麵',
      clientId: randomUUID(),
    });
    const later = await stepUntil(
      r.rig,
      step,
      MOCK_DM_REPLY_MAX_MS,
      () => countPersonaMessages(h, conversationId, azhe.userId) > 2,
    );
    expect(later.ok, 'the later message got no reply within MOCK_DM_REPLY_MAX_MS (÷speed)').toBe(
      true,
    );
    expectWindow(later.elapsed, MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS, step, speed);
    expect(countPersonaMessages(h, conversationId, azhe.userId)).toBe(3);
  }, 60_000);

  it('accepts a friend request to 阿哲 within 10–30 s', async () => {
    const r = await reactionRig(speed);
    deleteJobs(h);
    const azhe = personaByHandle(h, 'azhe');
    await mutate(r.rig, r.cookie, 'friends.remove', { userId: azhe.userId });
    expect(friendshipCount(r.userId, azhe.userId)).toBe(0);
    const requested = await mutate<{ status: string }>(r.rig, r.cookie, 'friends.request', {
      userId: azhe.userId,
    });
    expect(requested.status).toBe('requested');

    const result = await stepUntil(
      r.rig,
      step,
      MOCK_FRIEND_ACCEPT_MAX_MS,
      () => friendshipCount(r.userId, azhe.userId) > 0,
    );
    expect(result.ok, '阿哲 did not accept within MOCK_FRIEND_ACCEPT_MAX_MS (÷speed)').toBe(true);
    expectWindow(result.elapsed, MOCK_FRIEND_ACCEPT_MIN_MS, MOCK_FRIEND_ACCEPT_MAX_MS, step, speed);
  }, 60_000);

  it('leaves a friend request to a stranger without a DM pending for 10 minutes', async () => {
    const r = await reactionRig(speed);
    deleteJobs(h);
    const stranger = personaByHandle(h, 'zhennai');
    const requested = await mutate<{ status: string }>(r.rig, r.cookie, 'friends.request', {
      userId: stranger.userId,
    });
    expect(requested.status).toBe('requested');

    await tickSilence(r.rig, (10 * 60_000) / speed);
    expect(friendshipCount(r.userId, stranger.userId)).toBe(0);
    expect(pendingFriendRequests(r.userId, stranger.userId)).toBe(1);
    expect(reactJobs(h)).toHaveLength(0);
  }, 60_000);

  it('accepts a friend request to a stranger once a wave DM exists', async () => {
    const r = await reactionRig(speed);
    deleteJobs(h);
    const wave = await sendWave(r);
    const accepted = await stepUntil(
      r.rig,
      step,
      MOCK_WAVE_MAX_MS,
      () => friendshipCount(r.userId, wave.personaId) > 0,
    );
    expect(accepted.ok, 'the wave was not accepted within MOCK_WAVE_MAX_MS (÷speed)').toBe(true);

    await mutate(r.rig, r.cookie, 'friends.remove', { userId: wave.personaId });
    expect(friendshipCount(r.userId, wave.personaId)).toBe(0);
    deleteJobs(h);
    const requested = await mutate<{ status: string }>(r.rig, r.cookie, 'friends.request', {
      userId: wave.personaId,
    });
    expect(requested.status).toBe('requested');

    const result = await stepUntil(
      r.rig,
      step,
      MOCK_FRIEND_ACCEPT_MAX_MS,
      () => friendshipCount(r.userId, wave.personaId) > 0,
    );
    expect(result.ok, 'the stranger did not accept within MOCK_FRIEND_ACCEPT_MAX_MS (÷speed)').toBe(
      true,
    );
    expectWindow(result.elapsed, MOCK_FRIEND_ACCEPT_MIN_MS, MOCK_FRIEND_ACCEPT_MAX_MS, step, speed);
  }, 60_000);

  it('never duplicates a reaction across a restart', async () => {
    const first = await reactionRig(speed);
    deleteJobs(h);
    const wave = await sendWave(first);
    // Let the first driver run ten seconds, then "crash" it.
    for (let elapsed = 0; elapsed < 10_000 / speed; elapsed += step) {
      first.rig.clock.advance(step);
      await first.rig.app.mockDriver!.tick();
    }
    await first.rig.app.close();

    const continueAt = first.rig.clock.now();
    const second = newRig(continueAt);
    await bootDriver(second);

    const result = await stepUntil(
      second,
      step,
      MOCK_WAVE_MAX_MS,
      () => friendshipCount(first.userId, wave.personaId) > 0,
    );
    expect(result.ok, 'the restarted driver did not accept the wave within the window').toBe(true);
    // The window is measured from the trigger row's created_at, not from
    // the point the second app picked the work up.
    const acceptedAt = second.clock.now();
    expectWindow(acceptedAt - wave.requestAt, MOCK_WAVE_MIN_MS, MOCK_WAVE_MAX_MS, step, speed);

    const conversationId = dmConversation(h, first.userId, wave.personaId);
    expect(conversationId).not.toBeNull();
    if (conversationId === null) return;
    expect(countPersonaMessages(h, conversationId, wave.personaId)).toBe(1);
    expect(reactJobs(h)).toHaveLength(1);
    expect(str(reactJobs(h)[0]?.['status'] ?? '')).toBe('done');
  }, 60_000);
});

describe('§20.3 clock-speed scaling', () => {
  it('uses the unscaled DM reply window at ×1 and the ÷16 window at ×16', async () => {
    for (const speed of [1, 16] as const) {
      const r = await reactionRig(speed);
      deleteJobs(h);
      const azhe = personaByHandle(h, 'azhe');
      const { conversationId } = await mutate<{ conversationId: string }>(
        r.rig,
        r.cookie,
        'conversations.openDm',
        { userId: azhe.userId },
      );
      const body = '晚餐吃什麼？';
      await mutate(r.rig, r.cookie, 'conversations.send', {
        conversationId,
        body,
        clientId: randomUUID(),
      });
      const step = stepMs(speed);
      const result = await stepUntil(
        r.rig,
        step,
        MOCK_DM_REPLY_MAX_MS,
        () => countPersonaMessages(h, conversationId, azhe.userId) > 0,
      );
      expect(result.ok, `no DM reply at ×${speed} within MOCK_DM_REPLY_MAX_MS`).toBe(true);
      expectWindow(result.elapsed, MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS, step, speed);
      expect(countPersonaMessages(h, conversationId, azhe.userId)).toBe(1);
      const reply = newestPersonaMessage(h, conversationId, azhe.userId);
      expect(reply).not.toBeNull();
      expect(reply).not.toBe(body);
    }
  }, 60_000);
});

describe('§20.3 ignored triggers', () => {
  it('ignores a message request sent by a mock persona to another persona', async () => {
    const rig = newRig(NOW);
    await bootDriver(rig);
    deleteJobs(h);
    const stranger = personaByHandle(h, 'zhennai');
    const friend = personaByHandle(h, 'xiaomei');
    addMessageRequest(h, {
      from: stranger.userId,
      to: friend.userId,
      body: '一起吃飯嗎？',
      createdAt: NOW,
    });

    await tickSilence(rig, 120_000);
    expect(reactJobs(h)).toHaveLength(0);
    // The request itself is untouched; the driver simply never reacts.
    expect(activeRequests(stranger.userId, friend.userId)).toBe(1);
  }, 60_000);
});

describe('B5 demo wave fast lane (害羞的蛋餅)', () => {
  async function insertWave(personaHandle: string): Promise<{
    r: ReactionRig;
    personaId: string;
    requestAt: number;
  }> {
    const r = await reactionRig(1);
    deleteJobs(h);
    const persona = personaByHandle(h, personaHandle);
    const requestAt = r.rig.clock.now();
    addMessageRequest(h, {
      from: r.userId,
      to: persona.userId,
      body: '嗨！我也想吃拉麵，一起嗎？',
      createdAt: requestAt,
    });
    return { r, personaId: persona.userId, requestAt };
  }

  function onlyWaveJob(personaId: string): { runAt: number; payload: Record<string, unknown> } {
    // Other pending driver jobs (e.g. meal walks) may share the table;
    // the wave job for this persona must be exactly one.
    const waves = reactJobs(h)
      .map((job) => ({
        runAt: num(job['run_at']),
        payload: JSON.parse(str(job['payload'])) as Record<string, unknown>,
      }))
      .filter((job) => job.payload['kind'] === 'wave' && job.payload['personaId'] === personaId);
    expect(waves).toHaveLength(1);
    const job = waves[0];
    if (job === undefined) throw new Error('wave job missing');
    return job;
  }

  it('accepts within exactly 2.5 s, replies with the ramen line and banners it', async () => {
    process.env.DEMO_SCENARIO = 'on';
    const { r, personaId, requestAt } = await insertWave('danbing');
    expect(personaByHandle(h, 'danbing').displayName).toBe('害羞的蛋餅');
    const spy = spyPublishes();
    try {
      await r.rig.app.mockDriver!.tick();
      const job = onlyWaveJob(personaId);
      expect(job.payload['kind']).toBe('wave');
      expect(job.runAt - requestAt).toBe(2_500);

      r.rig.clock.advance(2_499);
      await r.rig.app.mockDriver!.tick();
      expect(friendshipCount(r.userId, personaId)).toBe(0);

      r.rig.clock.advance(1);
      await r.rig.app.mockDriver!.tick();
      expect(friendshipCount(r.userId, personaId)).toBe(1);

      const conversationId = dmConversation(h, r.userId, personaId);
      if (conversationId === null) throw new Error('DM missing after demo accept');
      expect(countPersonaMessages(h, conversationId, personaId)).toBe(1);
      expect(newestPersonaMessage(h, conversationId, personaId)).toBe(
        '好呀！我也想吃拉麵～校門口見！',
      );

      const banners = eventsOfType(spy, r.userId, 'notification').map(
        (event) => event.notification,
      );
      expect(banners).toHaveLength(1);
      expect(banners[0]?.title).toBe('害羞的蛋餅 接受了你的打招呼！');
      expect(banners[0]?.body).toBe('好呀！我也想吃拉麵～校門口見！');
      expect(banners[0]?.href).toBe(`/dm?id=${conversationId}`);

      // Continuing the DM afterwards works exactly as before the demo.
      await mutate(r.rig, r.cookie, 'conversations.send', {
        conversationId,
        body: '那校門口見！',
        clientId: randomUUID(),
      });
      const extra = await stepUntil(
        r.rig,
        1_000,
        MOCK_DM_REPLY_MAX_MS,
        () => countPersonaMessages(h, conversationId, personaId) > 1,
      );
      expect(extra.ok, 'the follow-up DM got no reply').toBe(true);
      expectWindow(extra.elapsed, MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS, 1_000, 1);
    } finally {
      spy.restore();
    }
  }, 60_000);

  it('keeps the seeded 30–90 s wave window for 害羞的蛋餅 when demo is off', async () => {
    const { r, personaId, requestAt } = await insertWave('danbing');
    await r.rig.app.mockDriver!.tick();
    const job = onlyWaveJob(personaId);
    expect(job.runAt - requestAt).toBeGreaterThanOrEqual(MOCK_WAVE_MIN_MS);
    expect(job.runAt - requestAt).toBeLessThanOrEqual(MOCK_WAVE_MAX_MS);
  }, 60_000);

  it('keeps the normal wave window for other ghosts in demo mode', async () => {
    process.env.DEMO_SCENARIO = 'on';
    const { r, personaId, requestAt } = await insertWave('zhennai');
    await r.rig.app.mockDriver!.tick();
    const job = onlyWaveJob(personaId);
    expect(job.runAt - requestAt).toBeGreaterThanOrEqual(MOCK_WAVE_MIN_MS);
    expect(job.runAt - requestAt).toBeLessThanOrEqual(MOCK_WAVE_MAX_MS);
  }, 60_000);
});
