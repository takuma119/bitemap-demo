import {
  CONTRIBUTION_BITES,
  CONTRIBUTION_XP,
  DAILY_CAP_BITES,
  DAY_MS,
  DEMO_DWELL_MS,
  DWELL_MS,
  FIRST_VISIT_BITES,
  FIRST_VISIT_XP,
  GAP_LIMIT_MS,
  STAMP_BITES,
  STAMP_COMMENT_BITES,
  STAMP_COMMENT_XP,
  STAMP_ERRORS,
  STAMP_XP,
  taipeiDay,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { auditLedgerCaches, CAPPED_REASONS } from '../rewards/ledger';
import { VisitService } from './service';
import { BASE_NOW, ORIGIN, at, createVisitsRig, type VisitsRig } from './visits-rig.fixture';

const rigs: VisitsRig[] = [];

function makeRig(initialNow = BASE_NOW): VisitsRig {
  const rig = createVisitsRig(initialNow);
  rigs.push(rig);
  return rig;
}

afterEach(() => {
  for (const rig of rigs) {
    rig.close();
  }
  rigs.length = 0;
});

/** Helper: drive a user to enter a place at `(eastM, northM)` and return the entry summary. */
function dwellToEnter(
  rig: VisitsRig,
  userId: string,
  eastM: number,
  northM: number,
  opts: { navPlaceId?: string | null; spoofed?: boolean } = {},
) {
  const pos = at(ORIGIN, eastM, northM);
  const fix = { lat: pos.lat, lng: pos.lng, accuracy: 10, spoofed: opts.spoofed ?? false };
  const navPlaceId = opts.navPlaceId ?? null;
  if (navPlaceId !== null) {
    rig.service.onFix(userId, fix, navPlaceId, rig.clock.now());
    rig.clock.advance(5_000);
    return rig.service.onFix(userId, fix, navPlaceId, rig.clock.now());
  }
  rig.service.onFix(userId, fix, null, rig.clock.now());
  rig.clock.advance(15_000);
  rig.service.onFix(userId, fix, null, rig.clock.now());
  rig.clock.advance(15_000);
  return rig.service.onFix(userId, fix, null, rig.clock.now());
}

/** Helper: drive a user through a full stationary dwell to counted at `(eastM, northM)`. */
function dwellToCount(
  rig: VisitsRig,
  userId: string,
  eastM: number,
  northM: number,
  opts: { navPlaceId?: string | null; spoofed?: boolean; dwellMs?: number } = {},
) {
  const startNow = rig.clock.now();
  const entry = dwellToEnter(rig, userId, eastM, northM, opts);
  expect(entry).not.toBeNull();
  const pos = at(ORIGIN, eastM, northM);
  const fix = { lat: pos.lat, lng: pos.lng, accuracy: 10, spoofed: opts.spoofed ?? false };
  const target = startNow + (opts.dwellMs ?? DWELL_MS);
  while (rig.clock.now() < target) {
    const stepMs = Math.min(15_000, target - rig.clock.now());
    rig.clock.advance(stepMs);
    rig.service.onFix(userId, fix, opts.navPlaceId ?? null, rig.clock.now());
  }
  rig.service.tickAll(rig.clock.now());
  return entry!;
}

describe('VisitService', () => {
  it('entry creates one dwelling row, emits visit event to that user only, and current() returns it', () => {
    const rig = makeRig();
    const userA = rig.createUser();
    const userB = rig.createUser();
    const place = rig.createPlace({ eastM: 0, northM: 0 });
    const startAt = rig.clock.now();

    const summary = dwellToEnter(rig, userA, 0, 10, { spoofed: true });
    expect(summary).not.toBeNull();
    expect(summary!.placeId).toBe(place.id);
    expect(summary!.status).toBe('dwelling');
    expect(summary!.arrivedAt).toBe(startAt);
    expect(summary!.nav).toBe(false);

    const rows = rig.readVisits(userA);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('dwelling');
    expect(rows[0]!.arrived_at).toBe(startAt);
    expect(rows[0]!.visit_day).toBe(taipeiDay(startAt));
    expect(rows[0]!.spoofed).toBe(1);

    const visitEventsA = rig.eventsFor(userA).filter((e) => e.type === 'visit');
    expect(visitEventsA).toHaveLength(1);
    expect(visitEventsA[0]).toMatchObject({
      type: 'visit',
      visitId: summary!.visitId,
      placeId: place.id,
      status: 'dwelling',
      arrivedAt: startAt,
    });
    expect(rig.eventsFor(userB)).toEqual([]);

    expect(rig.service.current(userA, rig.clock.now())).toEqual(summary);
  });

  it('count credits stamp + first_visit on first visit, and omits first_visit on a later Taipei day', () => {
    const rig = makeRig();
    const user = rig.createUser();
    const place = rig.createPlace({ eastM: 0, northM: 0 });
    const arrival1 = rig.clock.now();

    const entry1 = dwellToCount(rig, user, 0, 10);

    const rows1 = rig.readVisits(user);
    expect(rows1).toHaveLength(1);
    expect(rows1[0]!.status).toBe('counted');
    expect(rows1[0]!.counted_at).toBe(arrival1 + DWELL_MS);
    expect(rows1[0]!.method).toBe('auto');

    const countedEvents = rig
      .eventsFor(user)
      .filter((e) => e.type === 'visit' && e.status === 'counted');
    expect(countedEvents).toHaveLength(1);
    expect(countedEvents[0]).toMatchObject({
      type: 'visit',
      visitId: entry1.visitId,
      status: 'counted',
      countedAt: arrival1 + DWELL_MS,
    });

    const ledger1 = rig.readLedger(user);
    const stampBites = ledger1.find((r) => r.reason === 'stamp' && r.currency === 'bites');
    const stampXp = ledger1.find((r) => r.reason === 'stamp' && r.currency === 'xp');
    const fvBites = ledger1.find((r) => r.reason === 'first_visit' && r.currency === 'bites');
    const fvXp = ledger1.find((r) => r.reason === 'first_visit' && r.currency === 'xp');
    expect(stampBites).toMatchObject({
      ref_type: 'visit',
      ref_id: entry1.visitId,
      delta: STAMP_BITES,
      capped: 0,
    });
    expect(stampXp).toMatchObject({
      ref_type: 'visit',
      ref_id: entry1.visitId,
      delta: STAMP_XP,
    });
    expect(fvBites).toMatchObject({
      ref_type: 'place',
      ref_id: place.id,
      delta: FIRST_VISIT_BITES,
      capped: 0,
    });
    expect(fvXp).toMatchObject({
      ref_type: 'place',
      ref_id: place.id,
      delta: FIRST_VISIT_XP,
    });

    const rewardEvents = rig.eventsFor(user).filter((e) => e.type === 'rewards');
    expect(rewardEvents).toHaveLength(1);
    const totalBites = ledger1
      .filter((r) => r.currency === 'bites')
      .reduce((s, r) => s + r.delta, 0);
    const totalXp = ledger1.filter((r) => r.currency === 'xp').reduce((s, r) => s + r.delta, 0);
    expect(rewardEvents[0]).toMatchObject({ type: 'rewards', bites: totalBites, xp: totalXp });

    const detail1 = rig.service.visit(user, entry1.visitId, rig.clock.now());
    expect(detail1.firstVisit).toBe(true);
    expect(detail1.visitNumber).toBe(1);
    expect(detail1.rewards).toEqual({
      stampBites: STAMP_BITES,
      stampCapped: false,
      firstVisitBites: FIRST_VISIT_BITES,
      xp: STAMP_XP + FIRST_VISIT_XP,
    });

    // Next Taipei day: walk away and return → second counted stamp, no first_visit row
    rig.clock.advance(DAY_MS);
    const far = at(ORIGIN, 200, 0);
    rig.service.onFix(
      user,
      { lat: far.lat, lng: far.lng, accuracy: 10, spoofed: false },
      null,
      rig.clock.now(),
    );
    rig.clock.advance(10_000);
    const entry2 = dwellToCount(rig, user, 0, 10);

    const ledger2 = rig.readLedger(user);
    expect(
      ledger2.filter((r) => r.reason === 'first_visit' && r.currency === 'bites'),
    ).toHaveLength(1);
    const detail2 = rig.service.visit(user, entry2.visitId, rig.clock.now());
    expect(detail2.visitNumber).toBe(2);
    expect(detail2.firstVisit).toBe(false);
    expect(auditLedgerCaches(rig.h)).toEqual([]);
  });

  it('§9 test 7: second visit to same place same Taipei day never counts; next Taipei day can count', () => {
    const rig = makeRig();
    const user = rig.createUser();
    const place = rig.createPlace({ eastM: 0, northM: 0 });
    const day1 = taipeiDay(rig.clock.now());

    dwellToCount(rig, user, 0, 10);

    // Walk 200 m away, return same Taipei day and linger 5 min
    rig.clock.advance(10_000);
    const far = at(ORIGIN, 200, 0);
    rig.service.onFix(
      user,
      { lat: far.lat, lng: far.lng, accuracy: 10, spoofed: false },
      null,
      rig.clock.now(),
    );
    const near = at(ORIGIN, 0, 10);
    for (let i = 0; i < 20; i += 1) {
      rig.clock.advance(15_000);
      rig.service.onFix(
        user,
        { lat: near.lat, lng: near.lng, accuracy: 10, spoofed: false },
        null,
        rig.clock.now(),
      );
      rig.service.tickAll(rig.clock.now());
    }

    const day1Visits = rig
      .readVisits(user)
      .filter((v) => v.place_id === place.id && v.visit_day === day1 && v.status === 'counted');
    expect(day1Visits).toHaveLength(1);
    const day1Stamps = rig
      .readLedger(user)
      .filter((r) => r.reason === 'stamp' && r.currency === 'bites' && r.day === day1);
    expect(day1Stamps).toHaveLength(1);

    // Next Taipei day → new counted visit succeeds
    rig.clock.advance(DAY_MS);
    rig.service.onFix(
      user,
      { lat: far.lat, lng: far.lng, accuracy: 10, spoofed: false },
      null,
      rig.clock.now(),
    );
    rig.clock.advance(10_000);
    dwellToCount(rig, user, 0, 10);
    const allCounted = rig
      .readVisits(user)
      .filter((v) => v.place_id === place.id && v.status === 'counted');
    expect(allCounted).toHaveLength(2);
  });

  it('§9 test 11: 5 counted stamps same day — all 5 count, 5th stamp Bites is 0 capped, XP +30, cap ≤ 100', () => {
    const rig = makeRig();
    const user = rig.createUser();
    const day = taipeiDay(rig.clock.now());
    const visitIds: string[] = [];

    // 5 places spaced 300 m apart along east axis
    for (let i = 0; i < 5; i += 1) {
      const eastM = i * 300;
      rig.createPlace({ eastM, northM: 0, name: `店${i + 1}` });
      const entry = dwellToCount(rig, user, eastM, 5);
      visitIds.push(entry.visitId);
      rig.clock.advance(10_000);
    }

    const countedRows = rig.readVisits(user).filter((v) => v.status === 'counted');
    expect(countedRows).toHaveLength(5);

    const ledger = rig.readLedger(user);
    const fifthId = visitIds[4]!;
    const fifthStampBites = ledger.find(
      (r) => r.reason === 'stamp' && r.currency === 'bites' && r.ref_id === fifthId,
    );
    const fifthStampXp = ledger.find(
      (r) => r.reason === 'stamp' && r.currency === 'xp' && r.ref_id === fifthId,
    );
    expect(fifthStampBites).toMatchObject({ delta: 0, capped: 1 });
    expect(fifthStampXp).toMatchObject({ delta: STAMP_XP });

    const cappedSet = new Set<string>(CAPPED_REASONS);
    const cappedBitesSum = ledger
      .filter((r) => r.currency === 'bites' && r.day === day && cappedSet.has(r.reason))
      .reduce((s, r) => s + r.delta, 0);
    expect(cappedBitesSum).toBeLessThanOrEqual(DAILY_CAP_BITES);

    expect(auditLedgerCaches(rig.h)).toEqual([]);
  });

  it('§9 test 14: switchCandidates lists places ≤ 60 m; switchPlace ≤ 60 m keeps arrived_at; 90 m throws too-far', () => {
    const rig = makeRig();
    const user = rig.createUser();
    const pOrigin = rig.createPlace({ eastM: 0, northM: 0, name: '原本店家' });
    const pNear = rig.createPlace({ eastM: 40, northM: 0, name: '隔壁店家' });
    const pFar = rig.createPlace({ eastM: 90, northM: 0, name: '遠處店家' });

    const arrivalAt = rig.clock.now();
    const entry = dwellToEnter(rig, user, 0, 0);
    expect(entry).not.toBeNull();
    expect(entry!.placeId).toBe(pOrigin.id);

    const candidates = rig.service.switchCandidates(user, entry!.visitId, rig.clock.now());
    expect(candidates.map((c) => c.id)).toEqual([pNear.id]);
    expect(candidates[0]!.distanceM).toBeGreaterThanOrEqual(38);
    expect(candidates[0]!.distanceM).toBeLessThanOrEqual(42);

    const switched = rig.service.switchPlace(user, entry!.visitId, pNear.id, rig.clock.now());
    expect(switched.placeId).toBe(pNear.id);
    expect(switched.arrivedAt).toBe(arrivalAt);

    expect(() => rig.service.switchPlace(user, entry!.visitId, pFar.id, rig.clock.now())).toThrow(
      STAMP_ERRORS.tooFar,
    );

    const row = rig.readVisits(user)[0]!;
    expect(row.place_id).toBe(pNear.id);
    expect(row.arrived_at).toBe(arrivalAt);
  });

  it('void and skip update DB + emit visit events with no ledger rows; press sets pressed_at once and yields manual', () => {
    // Part A: gap void
    const rigVoid = makeRig();
    const uVoid = rigVoid.createUser();
    rigVoid.createPlace({ eastM: 0, northM: 0 });
    const eVoid = dwellToEnter(rigVoid, uVoid, 0, 10)!;
    rigVoid.clock.advance(GAP_LIMIT_MS);
    rigVoid.service.tickAll(rigVoid.clock.now());
    expect(rigVoid.readVisits(uVoid)[0]!.status).toBe('voided');
    expect(rigVoid.eventsFor(uVoid).some((e) => e.type === 'visit' && e.status === 'voided')).toBe(
      true,
    );
    expect(rigVoid.readLedger(uVoid)).toEqual([]);
    expect(eVoid.visitId).toBeTruthy();

    // Part B: skip
    const rigSkip = makeRig();
    const uSkip = rigSkip.createUser();
    rigSkip.createPlace({ eastM: 0, northM: 0 });
    const eSkip = dwellToEnter(rigSkip, uSkip, 0, 10)!;
    const skipped = rigSkip.service.skip(uSkip, eSkip.visitId, rigSkip.clock.now());
    expect(skipped.status).toBe('skipped');
    expect(rigSkip.readVisits(uSkip)[0]!.status).toBe('skipped');
    expect(rigSkip.eventsFor(uSkip).some((e) => e.type === 'visit' && e.status === 'skipped')).toBe(
      true,
    );
    expect(rigSkip.readLedger(uSkip)).toEqual([]);

    // Part C: press twice keeps first pressed_at and counts as manual
    const rigPress = makeRig();
    const uPress = rigPress.createUser();
    rigPress.createPlace({ eastM: 0, northM: 0 });
    const startAt = rigPress.clock.now();
    const ePress = dwellToEnter(rigPress, uPress, 0, 10)!;
    const firstPressAt = rigPress.clock.now();
    rigPress.service.press(uPress, ePress.visitId, firstPressAt);
    rigPress.clock.advance(5_000);
    rigPress.service.press(uPress, ePress.visitId, rigPress.clock.now());
    expect(rigPress.readVisits(uPress)[0]!.pressed_at).toBe(firstPressAt);

    const pos = at(ORIGIN, 0, 10);
    while (rigPress.clock.now() < startAt + DWELL_MS) {
      rigPress.clock.advance(15_000);
      rigPress.service.onFix(
        uPress,
        { lat: pos.lat, lng: pos.lng, accuracy: 10, spoofed: false },
        null,
        rigPress.clock.now(),
      );
    }
    rigPress.service.tickAll(rigPress.clock.now());
    expect(rigPress.readVisits(uPress)[0]!.status).toBe('counted');
    expect(rigPress.readVisits(uPress)[0]!.method).toBe('manual');
  });

  it('demo ×16 user counts at 11_250 ms while speed-1 user at same place counts at 180_000 ms', () => {
    const rig = makeRig();
    const fastUser = rig.createUser({ clockSpeed: 16 });
    const normalUser = rig.createUser({ clockSpeed: 1 });
    const place = rig.createPlace({ eastM: 0, northM: 0 });
    const pos = at(ORIGIN, 0, 10);
    const fix = { lat: pos.lat, lng: pos.lng, accuracy: 10, spoofed: false };
    const startAt = rig.clock.now();

    // Both navigate to place so both enter at t = 5 s with arrivedAt = startAt
    rig.service.onFix(fastUser, fix, place.id, rig.clock.now());
    rig.service.onFix(normalUser, fix, place.id, rig.clock.now());
    rig.clock.advance(5_000);
    rig.service.onFix(fastUser, fix, place.id, rig.clock.now());
    rig.service.onFix(normalUser, fix, place.id, rig.clock.now());

    // Advance to 12 s: fastUser counted at startAt + 11_250, normalUser still dwelling
    rig.clock.advance(7_000);
    rig.service.tickAll(rig.clock.now());

    const fastRow = rig.readVisits(fastUser)[0]!;
    const normalRowMid = rig.readVisits(normalUser)[0]!;
    expect(fastRow.status).toBe('counted');
    expect(fastRow.counted_at).toBe(startAt + DEMO_DWELL_MS);
    expect(normalRowMid.status).toBe('dwelling');

    // Continue fixes for normalUser until 180 s
    while (rig.clock.now() < startAt + DWELL_MS) {
      rig.clock.advance(15_000);
      rig.service.onFix(normalUser, fix, place.id, rig.clock.now());
    }
    rig.service.tickAll(rig.clock.now());

    const normalRowEnd = rig.readVisits(normalUser)[0]!;
    expect(normalRowEnd.status).toBe('counted');
    expect(normalRowEnd.counted_at).toBe(startAt + DWELL_MS);
  });

  it('contribution reward (§21.1): creator gets +20/+20 once on first other-user stamp; not self, not second user, not mock', () => {
    const rig = makeRig();
    const creator = rig.createUser();
    const userU = rig.createUser();
    const userV = rig.createUser();
    const userPlace = rig.createPlace({ eastM: 0, northM: 0, createdBy: creator, isMock: false });
    rig.createPlace({ eastM: 300, northM: 0, createdBy: null, isMock: true });

    // Creator's own stamp → no contribution row
    dwellToCount(rig, creator, 0, 10);
    expect(rig.readLedger(creator).filter((r) => r.reason === 'contribution')).toEqual([]);

    // User U's first counted stamp → creator gets one contribution row (+20 Bites, +20 XP)
    rig.clock.advance(10_000);
    dwellToCount(rig, userU, 0, 10);
    const contribAfterU = rig.readLedger(creator).filter((r) => r.reason === 'contribution');
    expect(contribAfterU.find((r) => r.currency === 'bites')).toMatchObject({
      delta: CONTRIBUTION_BITES,
      ref_type: 'place',
      ref_id: userPlace.id,
    });
    expect(contribAfterU.find((r) => r.currency === 'xp')).toMatchObject({
      delta: CONTRIBUTION_XP,
      ref_type: 'place',
      ref_id: userPlace.id,
    });

    // User V's stamp later → no second contribution row
    rig.clock.advance(10_000);
    dwellToCount(rig, userV, 0, 10);
    expect(
      rig.readLedger(creator).filter((r) => r.reason === 'contribution' && r.currency === 'bites'),
    ).toHaveLength(1);

    // Mock place (created_by null) → no contribution rows anywhere
    rig.clock.advance(10_000);
    dwellToCount(rig, userU, 300, 10);
    const allContrib = rig.h.sqlite
      .prepare("SELECT * FROM ledger WHERE reason = 'contribution'")
      .all();
    // Only the 2 rows (bites + xp) for userPlace
    expect(allContrib).toHaveLength(2);
    expect(auditLedgerCaches(rig.h)).toEqual([]);
  });

  it('comment: stores comment and credits +5/+5 once on counted visit; rejects repeat and dwelling', () => {
    const rig = makeRig();
    const user = rig.createUser();
    rig.createPlace({ eastM: 0, northM: 0 });

    const entry = dwellToEnter(rig, user, 0, 10)!;
    expect(() => rig.service.comment(user, entry.visitId, '還沒計數', rig.clock.now())).toThrow(
      STAMP_ERRORS.notCounted,
    );

    // Finish dwell
    const pos = at(ORIGIN, 0, 10);
    const target = entry.arrivedAt + DWELL_MS;
    while (rig.clock.now() < target) {
      rig.clock.advance(15_000);
      rig.service.onFix(
        user,
        { lat: pos.lat, lng: pos.lng, accuracy: 10, spoofed: false },
        null,
        rig.clock.now(),
      );
    }
    rig.service.tickAll(rig.clock.now());

    const commentAt = rig.clock.now();
    const res = rig.service.comment(user, entry.visitId, '湯頭很濃！', commentAt);
    expect(res).toEqual({ bites: STAMP_COMMENT_BITES, xp: STAMP_COMMENT_XP });

    const row = rig.readVisits(user)[0]!;
    expect(row.comment).toBe('湯頭很濃！');
    expect(row.comment_at).toBe(commentAt);

    const commentLedger = rig.readLedger(user).filter((r) => r.reason === 'comment');
    expect(commentLedger.find((r) => r.currency === 'bites')).toMatchObject({
      ref_type: 'visit',
      ref_id: entry.visitId,
      delta: STAMP_COMMENT_BITES,
    });
    expect(commentLedger.find((r) => r.currency === 'xp')).toMatchObject({
      ref_type: 'visit',
      ref_id: entry.visitId,
      delta: STAMP_COMMENT_XP,
    });

    expect(() => rig.service.comment(user, entry.visitId, '第二次留言', rig.clock.now())).toThrow(
      STAMP_ERRORS.alreadyCommented,
    );
    expect(auditLedgerCaches(rig.h)).toEqual([]);
  });

  it('ownership & state guards: other user gets not-found; press/skip on non-dwelling gets not-active', () => {
    const rig = makeRig();
    const owner = rig.createUser();
    const other = rig.createUser();
    const p1 = rig.createPlace({ eastM: 0, northM: 0 });
    const p2 = rig.createPlace({ eastM: 30, northM: 0 });

    const entry = dwellToEnter(rig, owner, 0, 0)!;
    const now = rig.clock.now();

    expect(() => rig.service.visit(other, entry.visitId, now)).toThrow(STAMP_ERRORS.notFound);
    expect(() => rig.service.press(other, entry.visitId, now)).toThrow(STAMP_ERRORS.notFound);
    expect(() => rig.service.skip(other, entry.visitId, now)).toThrow(STAMP_ERRORS.notFound);
    expect(() => rig.service.switchCandidates(other, entry.visitId, now)).toThrow(
      STAMP_ERRORS.notFound,
    );
    expect(() => rig.service.switchPlace(other, entry.visitId, p2.id, now)).toThrow(
      STAMP_ERRORS.notFound,
    );
    expect(() => rig.service.comment(other, entry.visitId, 'hi', now)).toThrow(
      STAMP_ERRORS.notFound,
    );
    expect(() => rig.service.notifyWhenCounted(other, entry.visitId)).toThrow(
      STAMP_ERRORS.notFound,
    );

    // Skip owner's visit → press/skip now throw not-active
    rig.service.skip(owner, entry.visitId, now);
    expect(() => rig.service.press(owner, entry.visitId, now)).toThrow(STAMP_ERRORS.notActive);
    expect(() => rig.service.skip(owner, entry.visitId, now)).toThrow(STAMP_ERRORS.notActive);
    expect(p1.id).toBeTruthy();
  });

  it('boot recovery: new VisitService.recover(now) restores dwelling; voids by gap 120 s later or counts with fixes', () => {
    // Part A: no further fixes → voids 120 s after recovery
    const rigA = makeRig();
    const userA = rigA.createUser();
    rigA.createPlace({ eastM: 0, northM: 0 });
    const entryA = dwellToEnter(rigA, userA, 0, 10)!;

    rigA.clock.advance(20_000);
    const recoverAtA = rigA.clock.now();
    const recoveredA = new VisitService({ h: rigA.h, hub: rigA.hub, clock: rigA.clock });
    recoveredA.recover(recoverAtA);

    expect(recoveredA.current(userA, recoverAtA)?.visitId).toBe(entryA.visitId);

    rigA.clock.advance(GAP_LIMIT_MS - 5_000);
    recoveredA.tickAll(rigA.clock.now());
    expect(rigA.readVisits(userA)[0]!.status).toBe('dwelling');

    rigA.clock.advance(5_000);
    recoveredA.tickAll(rigA.clock.now());
    expect(rigA.readVisits(userA)[0]!.status).toBe('voided');

    // Part B: fixes continue in radius → counts at arrived_at + DWELL_MS
    const rigB = makeRig();
    const userB = rigB.createUser();
    rigB.createPlace({ eastM: 0, northM: 0 });
    const entryB = dwellToEnter(rigB, userB, 0, 10)!;

    rigB.clock.advance(20_000);
    const recoveredB = new VisitService({ h: rigB.h, hub: rigB.hub, clock: rigB.clock });
    recoveredB.recover(rigB.clock.now());

    const pos = at(ORIGIN, 0, 10);
    while (rigB.clock.now() < entryB.arrivedAt + DWELL_MS) {
      rigB.clock.advance(15_000);
      recoveredB.onFix(
        userB,
        { lat: pos.lat, lng: pos.lng, accuracy: 10, spoofed: false },
        null,
        rigB.clock.now(),
      );
    }
    recoveredB.tickAll(rigB.clock.now());
    const rowB = rigB.readVisits(userB)[0]!;
    expect(rowB.status).toBe('counted');
    expect(rowB.counted_at).toBe(entryB.arrivedAt + DWELL_MS);
  });

  it('forget(userId) drops in-memory state; current() still reads DB row and far fix does not throw', () => {
    const rig = makeRig();
    const user = rig.createUser();
    rig.createPlace({ eastM: 0, northM: 0 });
    const entry = dwellToEnter(rig, user, 0, 10)!;

    rig.service.forget(user);

    const cur = rig.service.current(user, rig.clock.now());
    expect(cur).not.toBeNull();
    expect(cur!.visitId).toBe(entry.visitId);
    expect(cur!.status).toBe('dwelling');

    const far = at(ORIGIN, 500, 0);
    expect(() =>
      rig.service.onFix(
        user,
        { lat: far.lat, lng: far.lng, accuracy: 10, spoofed: false },
        null,
        rig.clock.now(),
      ),
    ).not.toThrow();
  });
});
