/**
 * Ghost targets for safety actions (`rules.md` §5): a report or a block may
 * address a stranger by today's ghost id. The server resolves it through the
 * same privacy engine as `people.ghost` and stores the subject's user id, and
 * an invisible or unknown ghost is a plain NOT_FOUND.
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  addUser,
  closeRigs,
  enterFix,
  ghostIdOf,
  makeRig,
  mutateRaw,
  readData,
  setIntent,
  signIn,
} from '../../social/social-rig.fixture';

afterEach(closeRigs);

/** A viewer and a visible ghost subject, after the stranger delay elapses. */
async function viewerAndGhost() {
  const rig = makeRig();
  const viewer = addUser(rig.h, { displayName: '檢舉人' });
  const cookie = await signIn(rig, viewer);
  const subject = addUser(rig.h, { displayName: '當事人' });
  const cookieSubject = await signIn(rig, subject);
  setIntent(rig.h, subject, { foodKey: 'ramen', untilAt: rig.clock.now() + 2 * 3_600_000 });
  expect((await enterFix(rig, cookieSubject, GATE)).statusCode).toBe(200);
  rig.clock.advance(11 * 60_000);
  return { rig, viewer, cookie, subject, ghostId: ghostIdOf(rig, subject) };
}

describe('ghost targets', () => {
  it('reports a visible ghost as its user and never echoes the mapping', async () => {
    const { rig, viewer, cookie, subject, ghostId } = await viewerAndGhost();
    const response = await mutateRaw(rig, cookie, 'safety.reports.create', {
      targetKind: 'user',
      ghostId,
      reason: 'harass',
    });
    expect(readData<{ ok: true }>(response)).toEqual({ ok: true });

    const row = rig.h.sqlite
      .prepare(`SELECT target_kind, target_id, target_user_id FROM reports WHERE reporter_id = ?`)
      .get(viewer) as
      { target_kind: string; target_id: string; target_user_id: string | null } | undefined;
    expect(row).toMatchObject({
      target_kind: 'user',
      target_id: subject,
      target_user_id: subject,
    });
    const payload = JSON.stringify(response.json());
    expect(payload).not.toContain(subject);
    expect(payload).not.toContain(ghostId);
  });

  it('blocks a visible ghost as its user and never echoes the mapping', async () => {
    const { rig, viewer, cookie, subject, ghostId } = await viewerAndGhost();
    const response = await mutateRaw(rig, cookie, 'safety.blocks.add', { ghostId });
    expect(readData<{ ok: true }>(response)).toEqual({ ok: true });

    const row = rig.h.sqlite
      .prepare('SELECT blocker_id, blocked_id FROM blocks WHERE blocker_id = ?')
      .get(viewer) as { blocker_id: string; blocked_id: string } | undefined;
    expect(row).toMatchObject({ blocker_id: viewer, blocked_id: subject });
    const payload = JSON.stringify(response.json());
    expect(payload).not.toContain(subject);
    expect(payload).not.toContain(ghostId);
  });

  it('rejects an unknown or currently invisible ghost with NOT_FOUND', async () => {
    const { rig, cookie } = await viewerAndGhost();
    for (const path of ['safety.reports.create', 'safety.blocks.add'] as const) {
      const input =
        path === 'safety.reports.create'
          ? { targetKind: 'user', ghostId: 'AAAAAAAAAAAAAAAA', reason: 'other' }
          : { ghostId: 'AAAAAAAAAAAAAAAA' };
      const response = await mutateRaw(rig, cookie, path, input);
      expect(response.statusCode).toBe(404);
      expect(response.json<{ error: { data: { code: string } } }>().error.data.code).toBe(
        'NOT_FOUND',
      );
    }

    const hiddenRig = makeRig();
    const hiddenViewer = addUser(hiddenRig.h, { displayName: '檢舉人' });
    const hiddenCookie = await signIn(hiddenRig, hiddenViewer);
    const hidden = addUser(hiddenRig.h, { displayName: '隱身', visibility: 'hidden' });
    const hiddenSubjectCookie = await signIn(hiddenRig, hidden);
    setIntent(hiddenRig.h, hidden, {
      foodKey: 'ramen',
      untilAt: hiddenRig.clock.now() + 2 * 3_600_000,
    });
    expect((await enterFix(hiddenRig, hiddenSubjectCookie, GATE)).statusCode).toBe(200);
    hiddenRig.clock.advance(11 * 60_000);
    const ghostId = ghostIdOf(hiddenRig, hidden);
    for (const [path, input] of [
      ['safety.reports.create', { targetKind: 'user', ghostId, reason: 'other' }],
      ['safety.blocks.add', { ghostId }],
    ] as const) {
      const response = await mutateRaw(hiddenRig, hiddenCookie, path, input);
      expect(response.statusCode).toBe(404);
      expect(response.json<{ error: { data: { code: string } } }>().error.data.code).toBe(
        'NOT_FOUND',
      );
    }
  });
});
