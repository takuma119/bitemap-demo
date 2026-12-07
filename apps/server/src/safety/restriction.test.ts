/**
 * §5 shadow-restriction acceptance tests (`rules.md` §5): three open reports
 * from distinct reporters within seven days hide a user's ghost and silently
 * swallow their message requests. Also covers `safety.reports.list`.
 */
import {
  SHADOW_REPORT_THRESHOLD,
  SHADOW_REPORT_WINDOW_MS,
  myReportSchema,
  type MyReportsOutput,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  addMessageRequest,
  addReport,
  addUser,
  closeRigs,
  enterFix,
  eventsOfType,
  ghostCard,
  ghostIdOf,
  makeRig,
  mutateRaw,
  queryRaw,
  readData,
  setIntent,
  signIn,
  snapshot,
  spyPublishes,
  type Rig,
} from '../social/social-rig.fixture';

afterEach(closeRigs);

interface Person {
  id: string;
  cookie: string;
}

async function addSignedIn(
  rig: Rig,
  displayName: string,
  opts: { intent?: boolean } = {},
): Promise<Person> {
  const id = addUser(rig.h, { displayName });
  if (opts.intent === true) {
    setIntent(rig.h, id, { untilAt: rig.clock.now() + 2 * 3_600_000, at: rig.clock.now() });
  }
  const cookie = await signIn(rig, id);
  expect((await enterFix(rig, cookie, GATE)).statusCode).toBe(200);
  return { id, cookie };
}

async function report(rig: Rig, reporter: Person, targetId: string): Promise<void> {
  const response = await mutateRaw(rig, reporter.cookie, 'safety.reports.create', {
    targetKind: 'user',
    targetId,
    targetUserId: targetId,
    reason: 'harass',
  });
  expect(response.statusCode).toBe(200);
}

async function fetchInbox(
  rig: Rig,
  cookie: string,
): Promise<{ items: Array<{ id: string; body: string }> }> {
  return readData(await queryRaw(rig, cookie, 'requests.inbox'));
}

function ghostIds(snapshotValue: Awaited<ReturnType<typeof snapshot>>): string[] {
  return snapshotValue.ghosts.map((ghost) => ghost.ghostId);
}

describe('§5 shadow restriction threshold', () => {
  it('keeps a user visible and mailable with two distinct open reporters', async () => {
    const rig = makeRig();
    const subject = await addSignedIn(rig, '被檢舉者', { intent: true });
    const viewer = await addSignedIn(rig, '路人');
    const recipient = await addSignedIn(rig, '收件人', { intent: true });
    rig.clock.advance(11 * 60_000);

    const first = await addSignedIn(rig, '檢舉人一');
    const second = await addSignedIn(rig, '檢舉人二');
    await report(rig, first, subject.id);
    await report(rig, second, subject.id);

    const view = await snapshot(rig, viewer.cookie, GATE);
    expect(ghostIds(view)).toContain(ghostIdOf(rig, subject.id));
    expect((await ghostCard(rig, viewer.cookie, ghostIdOf(rig, subject.id))).statusCode).toBe(200);

    const sent = await mutateRaw(rig, subject.cookie, 'requests.send', {
      ghostId: ghostIdOf(rig, recipient.id),
      body: '一起吃嗎',
    });
    expect(readData<{ ok: true }>(sent)).toEqual({ ok: true });
    const received = await fetchInbox(rig, recipient.cookie);
    expect(received.items).toHaveLength(1);
    expect(received.items[0]?.body).toBe('一起吃嗎');
  });

  it('hides the ghost and silently swallows sends at three distinct reporters', async () => {
    const rig = makeRig();
    const subject = await addSignedIn(rig, '被檢舉者', { intent: true });
    const viewer = await addSignedIn(rig, '路人');
    const firstRecipient = await addSignedIn(rig, '收件人一', { intent: true });
    const secondRecipient = await addSignedIn(rig, '收件人二', { intent: true });
    rig.clock.advance(11 * 60_000);

    const reporters = [
      await addSignedIn(rig, '檢舉人一'),
      await addSignedIn(rig, '檢舉人二'),
      await addSignedIn(rig, '檢舉人三'),
    ];
    await report(rig, reporters[0]!, subject.id);
    await report(rig, reporters[1]!, subject.id);

    // A request sent while the subject was still visible.
    addMessageRequest(rig.h, {
      from: subject.id,
      to: firstRecipient.id,
      createdAt: rig.clock.now(),
    });

    const spy = spyPublishes();
    await report(rig, reporters[2]!, subject.id);

    const view = await snapshot(rig, viewer.cookie, GATE);
    expect(ghostIds(view)).not.toContain(ghostIdOf(rig, subject.id));
    expect((await ghostCard(rig, viewer.cookie, ghostIdOf(rig, subject.id))).statusCode).toBe(404);

    // Shadow-restricted sends report success but nothing is delivered.
    const shadowSend = await mutateRaw(rig, subject.cookie, 'requests.send', {
      ghostId: ghostIdOf(rig, secondRecipient.id),
      body: '偷偷寄',
    });
    expect(readData<{ ok: true }>(shadowSend)).toEqual({ ok: true });
    expect((await fetchInbox(rig, secondRecipient.cookie)).items).toEqual([]);
    expect(eventsOfType(spy, secondRecipient.id, 'request')).toHaveLength(0);

    // Requests sent before the restriction are hidden too.
    expect((await fetchInbox(rig, firstRecipient.cookie)).items).toEqual([]);
  });

  it('counts the same reporter only once', async () => {
    const rig = makeRig();
    const subject = await addSignedIn(rig, '被檢舉者', { intent: true });
    const viewer = await addSignedIn(rig, '路人');
    const recipient = await addSignedIn(rig, '收件人', { intent: true });
    rig.clock.advance(11 * 60_000);

    const single = await addSignedIn(rig, '同一人');
    for (let index = 0; index < SHADOW_REPORT_THRESHOLD; index += 1) {
      await report(rig, single, subject.id);
    }

    const view = await snapshot(rig, viewer.cookie, GATE);
    expect(ghostIds(view)).toContain(ghostIdOf(rig, subject.id));
    expect((await ghostCard(rig, viewer.cookie, ghostIdOf(rig, subject.id))).statusCode).toBe(200);

    const sent = await mutateRaw(rig, subject.cookie, 'requests.send', {
      ghostId: ghostIdOf(rig, recipient.id),
      body: '還是可以寄',
    });
    expect(readData<{ ok: true }>(sent)).toEqual({ ok: true });
    expect((await fetchInbox(rig, recipient.cookie)).items).toHaveLength(1);
  });
});

describe('§5 shadow restriction report window and status', () => {
  it('counts only open reports strictly inside the 7-day window', async () => {
    const rig = makeRig();
    const subject = await addSignedIn(rig, '被檢舉者', { intent: true });
    const viewer = await addSignedIn(rig, '路人');
    rig.clock.advance(11 * 60_000);

    const first = await addSignedIn(rig, '檢舉人一');
    const second = await addSignedIn(rig, '檢舉人二');
    await report(rig, first, subject.id);
    await report(rig, second, subject.id);

    const boundaryReporter = addUser(rig.h, { displayName: '邊界外' });
    addReport(rig.h, {
      reporterId: boundaryReporter,
      targetUserId: subject.id,
      createdAt: rig.clock.now() - SHADOW_REPORT_WINDOW_MS,
    });
    expect(ghostIds(await snapshot(rig, viewer.cookie, GATE))).toContain(
      ghostIdOf(rig, subject.id),
    );

    const insideReporter = addUser(rig.h, { displayName: '邊界內' });
    addReport(rig.h, {
      reporterId: insideReporter,
      targetUserId: subject.id,
      createdAt: rig.clock.now() - SHADOW_REPORT_WINDOW_MS + 1,
    });
    expect(ghostIds(await snapshot(rig, viewer.cookie, GATE))).not.toContain(
      ghostIdOf(rig, subject.id),
    );
    expect((await ghostCard(rig, viewer.cookie, ghostIdOf(rig, subject.id))).statusCode).toBe(404);
  });

  it('ignores actioned and dismissed reports', async () => {
    const rig = makeRig();
    const subject = await addSignedIn(rig, '被檢舉者', { intent: true });
    const viewer = await addSignedIn(rig, '路人');
    rig.clock.advance(11 * 60_000);

    const statuses = ['actioned', 'dismissed', 'actioned'] as const;
    for (const [index, status] of statuses.entries()) {
      const reporter = addUser(rig.h, { displayName: `已處理${index}` });
      addReport(rig.h, {
        reporterId: reporter,
        targetUserId: subject.id,
        status,
        createdAt: rig.clock.now(),
      });
    }

    expect(ghostIds(await snapshot(rig, viewer.cookie, GATE))).toContain(
      ghostIdOf(rig, subject.id),
    );
    expect((await ghostCard(rig, viewer.cookie, ghostIdOf(rig, subject.id))).statusCode).toBe(200);
  });
});

describe('§5 safety.reports.list', () => {
  it('lists only my reports, newest first, without the target identity', async () => {
    const rig = makeRig();
    const me = await addSignedIn(rig, '我');
    const other = await addSignedIn(rig, '別人');
    const targetA = addUser(rig.h, { displayName: '目標甲' });
    const targetB = addUser(rig.h, { displayName: '目標乙' });

    const times: number[] = [];
    for (const targetId of [targetA, targetB, targetA]) {
      times.push(rig.clock.now());
      const response = await mutateRaw(rig, me.cookie, 'safety.reports.create', {
        targetKind: 'user',
        targetId,
        reason: 'harass',
      });
      expect(response.statusCode).toBe(200);
      rig.clock.advance(10_000);
    }
    expect(
      (
        await mutateRaw(rig, other.cookie, 'safety.reports.create', {
          targetKind: 'user',
          targetId: targetB,
          reason: 'other',
        })
      ).statusCode,
    ).toBe(200);

    const mine = readData<MyReportsOutput>(await queryRaw(rig, me.cookie, 'safety.reports.list'));
    expect(mine.items).toHaveLength(3);
    expect(mine.items.map((item) => item.createdAt)).toEqual([...times].reverse());
    for (const item of mine.items) myReportSchema.parse(item);

    const text = JSON.stringify(mine);
    expect(text).not.toContain(targetA);
    expect(text).not.toContain(targetB);

    const theirs = readData<MyReportsOutput>(
      await queryRaw(rig, other.cookie, 'safety.reports.list'),
    );
    expect(theirs.items).toHaveLength(1);
  });
});
