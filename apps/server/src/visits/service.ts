import {
  EXIT_RADIUS_M,
  ITEM_CATALOG,
  MAX_POSITION_ACCURACY_M,
  STAMP_ERRORS,
  SWITCH_PLACE_RADIUS_M,
  bboxAround,
  haversineM,
  taipeiDay,
  type Clock,
  type CuisineKey,
  type StampsSwitchCandidate,
  type StampsVisitGear,
  type StampsVisitOutput,
  type StampsVisitRewards,
  type VisitSummary,
  type VoidReason,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, desc, eq, gte, isNull, lte, ne, or, sql } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { ledger, places, userItems, users, visits } from '../db/schema';
import { dwellMsForUser } from '../demo/dwell';
import { createRuntimeIds } from '../ids';
import { recordVisitArrival } from '../meals/chengju';
import { notify, type PushTransport } from '../notifications/notify';
import type { EventHub } from '../realtime/hub';
import { earnInTx, type EarnResult } from '../rewards/ledger';
import { settleRewardsInTx, type SettledRewards } from '../rewards/levels';
import { refreshTitleInTx } from '../rewards/titles';
import { recomputeTownStats } from '../stats/job';
import type { AppKeys } from '../secrets';
import {
  INITIAL_ENGINE_STATE,
  step,
  type EngineEffect,
  type EnginePlace,
  type EngineState,
} from './engine';

export interface VisitFix {
  lat: number;
  lng: number;
  accuracy: number;
  spoofed: boolean;
}

export interface VisitServiceDeps {
  h: DbHandle;
  hub: EventHub;
  clock: Clock;
  mockWorld?: boolean;
  keys?: AppKeys;
  push?: PushTransport | null;
  log?: { warn?(obj: unknown, msg?: string): void };
}

interface UserVisitEntry {
  state: EngineState;
  visitId: string | null;
  lastAccurateFix: { lat: number; lng: number } | null;
  voidReasons: Map<string, VoidReason>;
  notifyVisitIds: Set<string>;
}

interface VisitWithPlaceRow {
  id: string;
  userId: string;
  placeId: string;
  placeName: string;
  category: CuisineKey;
  placeLat: number;
  placeLng: number;
  status: 'dwelling' | 'counted' | 'voided' | 'skipped';
  arrivedAt: number;
  pressedAt: number | null;
  countedAt: number | null;
  method: 'auto' | 'manual' | null;
  comment: string | null;
}

const NEARBY_QUERY_MARGIN_M = 50;

function isSqliteUniqueError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const code = (err as { code?: unknown }).code;
  return code === 'SQLITE_CONSTRAINT_UNIQUE';
}

export class VisitService {
  readonly deps: VisitServiceDeps;
  private readonly users = new Map<string, UserVisitEntry>();
  private readonly ids: ReturnType<typeof createRuntimeIds>;

  constructor(deps: VisitServiceDeps) {
    this.deps = deps;
    this.ids = createRuntimeIds(deps.clock);
  }

  private getOrCreateEntry(userId: string): UserVisitEntry {
    let entry = this.users.get(userId);
    if (entry === undefined) {
      entry = {
        state: INITIAL_ENGINE_STATE,
        visitId: null,
        lastAccurateFix: null,
        voidReasons: new Map(),
        notifyVisitIds: new Set(),
      };
      this.users.set(userId, entry);
    }
    return entry;
  }

  private pruneEntry(userId: string, entry: UserVisitEntry): void {
    if (entry.state.kind !== 'dwelling') {
      entry.lastAccurateFix = null;
    }
    if (
      entry.state.kind === 'none' &&
      entry.visitId === null &&
      entry.voidReasons.size === 0 &&
      entry.notifyVisitIds.size === 0
    ) {
      this.users.delete(userId);
    }
  }

  /** Test-only inspection of a user's in-memory entry. */
  debugEntry(userId: string):
    | {
        stateKind: EngineState['kind'];
        visitId: string | null;
        lastAccurateFix: { lat: number; lng: number } | null;
      }
    | undefined {
    const entry = this.users.get(userId);
    if (entry === undefined) return undefined;
    return {
      stateKind: entry.state.kind,
      visitId: entry.visitId,
      lastAccurateFix: entry.lastAccurateFix === null ? null : { ...entry.lastAccurateFix },
    };
  }

  private loadNearbyPlaces(lat: number, lng: number, radiusM: number) {
    const box = bboxAround({ lat, lng }, radiusM);
    const lngFilter =
      box.minLng <= box.maxLng
        ? and(gte(places.lng, box.minLng), lte(places.lng, box.maxLng))
        : or(gte(places.lng, box.minLng), lte(places.lng, box.maxLng));
    return this.deps.h.db
      .select({
        id: places.id,
        name: places.name,
        category: places.category,
        lat: places.lat,
        lng: places.lng,
      })
      .from(places)
      .where(
        and(
          eq(places.status, 'active'),
          gte(places.lat, box.minLat),
          lte(places.lat, box.maxLat),
          lngFilter,
        ),
      )
      .all();
  }

  private loadVisitRow(userId: string, visitId: string): VisitWithPlaceRow | undefined {
    return this.deps.h.db
      .select({
        id: visits.id,
        userId: visits.userId,
        placeId: visits.placeId,
        placeName: places.name,
        category: places.category,
        placeLat: places.lat,
        placeLng: places.lng,
        status: visits.status,
        arrivedAt: visits.arrivedAt,
        pressedAt: visits.pressedAt,
        countedAt: visits.countedAt,
        method: visits.method,
        comment: visits.comment,
      })
      .from(visits)
      .innerJoin(places, eq(places.id, visits.placeId))
      .where(and(eq(visits.id, visitId), eq(visits.userId, userId)))
      .get();
  }

  private requireVisitRow(userId: string, visitId: string): VisitWithPlaceRow {
    const row = this.loadVisitRow(userId, visitId);
    if (row === undefined) {
      throw new TRPCError({ code: 'NOT_FOUND', message: STAMP_ERRORS.notFound });
    }
    return row;
  }

  private toSummary(userId: string, row: VisitWithPlaceRow, dwellMs: number): VisitSummary {
    const entry = this.users.get(userId);
    const nav =
      entry !== undefined && entry.visitId === row.id && entry.state.kind === 'dwelling'
        ? entry.state.nav
        : false;
    const voidReason = entry?.voidReasons.get(row.id) ?? null;
    return {
      visitId: row.id,
      placeId: row.placeId,
      placeName: row.placeName,
      category: row.category,
      status: row.status,
      arrivedAt: row.arrivedAt,
      dwellMs,
      pressed: row.pressedAt !== null,
      countedAt: row.countedAt,
      method: row.method,
      nav,
      voidReason,
    };
  }

  private applyEffects(
    userId: string,
    entry: UserVisitEntry,
    effects: readonly EngineEffect[],
    spoofed: boolean,
    dwellMs: number,
    now: number,
  ): string | null {
    let lastTouchedVisitId: string | null = null;

    for (const effect of effects) {
      if (effect.kind === 'enter') {
        const visitId = this.ids.next();
        const visitDay = taipeiDay(effect.arrivedAt);
        this.deps.h.db
          .insert(visits)
          .values({
            id: visitId,
            userId,
            placeId: effect.placeId,
            visitDay,
            arrivedAt: effect.arrivedAt,
            pressedAt: null,
            countedAt: null,
            status: 'dwelling',
            method: null,
            mealId: null,
            comment: null,
            commentAt: null,
            commentHidden: false,
            spoofed,
            isMock: false,
            createdAt: now,
          })
          .run();
        entry.visitId = visitId;
        lastTouchedVisitId = visitId;
        this.deps.hub.publishToUser(userId, {
          type: 'visit',
          visitId,
          placeId: effect.placeId,
          status: 'dwelling',
          arrivedAt: effect.arrivedAt,
          dwellMs,
          countedAt: null,
        });
        try {
          recordVisitArrival(
            { h: this.deps.h, hub: this.deps.hub, keys: this.deps.keys },
            { userId, visitId, placeId: effect.placeId, arrivedAt: effect.arrivedAt, now },
          );
        } catch (err) {
          this.deps.log?.warn?.(
            { err: err instanceof Error ? err.message : String(err) },
            'recordVisitArrival failed',
          );
        }
      } else if (effect.kind === 'press') {
        if (entry.visitId === null) continue;
        const visitId = entry.visitId;
        this.deps.h.db
          .update(visits)
          .set({ pressedAt: sql`COALESCE(${visits.pressedAt}, ${effect.at})` })
          .where(
            and(eq(visits.id, visitId), eq(visits.userId, userId), eq(visits.status, 'dwelling')),
          )
          .run();
        lastTouchedVisitId = visitId;
      } else if (effect.kind === 'count') {
        if (entry.visitId === null) continue;
        const visitId = entry.visitId;
        lastTouchedVisitId = visitId;

        type CountTxResult =
          | { outcome: 'noop' }
          | { outcome: 'voided_conflict'; placeId: string; arrivedAt: number }
          | {
              outcome: 'counted';
              placeId: string;
              placeName: string;
              townId: string | null;
              arrivedAt: number;
              stampReward: EarnResult;
              firstVisitReward: EarnResult | null;
              userSettled: SettledRewards;
              creatorCredit: {
                creatorId: string;
                reward: EarnResult;
                settled: SettledRewards;
              } | null;
            };

        const txResult = this.deps.h.db.transaction(
          (tx): CountTxResult => {
            const row = tx
              .select({
                id: visits.id,
                placeId: visits.placeId,
                arrivedAt: visits.arrivedAt,
                status: visits.status,
              })
              .from(visits)
              .where(and(eq(visits.id, visitId), eq(visits.userId, userId)))
              .get();
            if (row === undefined || row.status !== 'dwelling') {
              return { outcome: 'noop' };
            }

            const priorAtPlace = tx
              .select({ id: visits.id })
              .from(visits)
              .where(
                and(
                  eq(visits.userId, userId),
                  eq(visits.placeId, row.placeId),
                  eq(visits.status, 'counted'),
                ),
              )
              .limit(1)
              .get();
            const isFirstVisit = priorAtPlace === undefined;

            try {
              const res = tx
                .update(visits)
                .set({
                  status: 'counted',
                  countedAt: effect.countedAt,
                  method: effect.method,
                })
                .where(and(eq(visits.id, visitId), eq(visits.status, 'dwelling')))
                .run();
              if (res.changes === 0) return { outcome: 'noop' };
            } catch (err) {
              if (isSqliteUniqueError(err)) {
                tx.update(visits)
                  .set({ status: 'voided' })
                  .where(and(eq(visits.id, visitId), eq(visits.status, 'dwelling')))
                  .run();
                return {
                  outcome: 'voided_conflict',
                  placeId: row.placeId,
                  arrivedAt: row.arrivedAt,
                };
              }
              throw err;
            }

            // 1. Stamp reward
            const stampReward = earnInTx(tx, {
              userId,
              reason: 'stamp',
              refType: 'visit',
              refId: visitId,
              now: effect.countedAt,
            });

            // 2. First visit reward (ever at this place)
            let firstVisitReward: EarnResult | null = null;
            if (isFirstVisit) {
              firstVisitReward = earnInTx(tx, {
                userId,
                reason: 'first_visit',
                refType: 'place',
                refId: row.placeId,
                now: effect.countedAt,
              });
            }

            // 3. Contribution reward to place creator (another real user, first other-user stamp)
            let creatorPending: { creatorId: string; reward: EarnResult } | null = null;
            const place = tx
              .select({ name: places.name, createdBy: places.createdBy, townId: places.townId })
              .from(places)
              .where(eq(places.id, row.placeId))
              .get();
            const creatorId = place?.createdBy ?? null;
            if (creatorId !== null && creatorId !== userId) {
              const creator = tx
                .select({ isMock: users.isMock })
                .from(users)
                .where(eq(users.id, creatorId))
                .get();
              if (creator !== undefined && !creator.isMock) {
                const priorOther = tx
                  .select({ id: visits.id })
                  .from(visits)
                  .where(
                    and(
                      eq(visits.placeId, row.placeId),
                      eq(visits.status, 'counted'),
                      ne(visits.userId, creatorId),
                      ne(visits.id, visitId),
                    ),
                  )
                  .limit(1)
                  .get();
                if (priorOther === undefined) {
                  const reward = earnInTx(tx, {
                    userId: creatorId,
                    reason: 'contribution',
                    refType: 'place',
                    refId: row.placeId,
                    now: effect.countedAt,
                  });
                  creatorPending = { creatorId, reward };
                }
              }
            }

            // 4. Settle level-ups and unlocks for the stamping user, then creator
            const userXpGained =
              (stampReward.duplicate ? 0 : stampReward.xp) +
              (firstVisitReward !== null && !firstVisitReward.duplicate ? firstVisitReward.xp : 0);
            const userSettled = settleRewardsInTx(tx, userId, userXpGained, effect.countedAt);

            let creatorCredit: {
              creatorId: string;
              reward: EarnResult;
              settled: SettledRewards;
            } | null = null;
            if (creatorPending !== null) {
              const creatorXpGained = creatorPending.reward.duplicate
                ? 0
                : creatorPending.reward.xp;
              const settled = settleRewardsInTx(
                tx,
                creatorPending.creatorId,
                creatorXpGained,
                effect.countedAt,
              );
              creatorCredit = {
                creatorId: creatorPending.creatorId,
                reward: creatorPending.reward,
                settled,
              };
            }

            // 5. Refresh title for the stamping user
            refreshTitleInTx(tx, userId, effect.countedAt);

            return {
              outcome: 'counted',
              placeId: row.placeId,
              placeName: place?.name ?? '',
              townId: place?.townId ?? null,
              arrivedAt: row.arrivedAt,
              stampReward,
              firstVisitReward,
              userSettled,
              creatorCredit,
            };
          },
          { behavior: 'immediate' },
        );

        entry.visitId = null;

        if (txResult.outcome === 'counted') {
          if (txResult.townId !== null) {
            try {
              recomputeTownStats(this.deps.h, txResult.townId, effect.countedAt, {
                includeMock: this.deps.mockWorld ?? true,
              });
            } catch (err) {
              this.deps.log?.warn?.(
                { err, placeId: txResult.placeId, townId: txResult.townId },
                'recomputeTownStats failed',
              );
            }
          }
          this.deps.hub.publishToUser(userId, {
            type: 'visit',
            visitId,
            placeId: txResult.placeId,
            status: 'counted',
            arrivedAt: txResult.arrivedAt,
            dwellMs,
            countedAt: effect.countedAt,
          });
          const totalUserBites =
            txResult.stampReward.bites +
            (txResult.firstVisitReward?.bites ?? 0) +
            txResult.userSettled.levelUpBites;
          this.deps.hub.publishToUser(userId, {
            type: 'rewards',
            bites: totalUserBites,
            xp: txResult.stampReward.xp + (txResult.firstVisitReward?.xp ?? 0),
            items: txResult.userSettled.items,
            ...(txResult.userSettled.levelUp !== null
              ? { levelUp: txResult.userSettled.levelUp }
              : {}),
          });
          if (entry.notifyVisitIds.delete(visitId)) {
            void notify(
              {
                h: this.deps.h,
                hub: this.deps.hub,
                clock: this.deps.clock,
                push: this.deps.push ?? null,
                mockWorld: this.deps.mockWorld ?? true,
              },
              {
                userId,
                kind: 'stamp.counted',
                refType: 'place',
                refId: txResult.placeId,
                body: `印章乾了！${txResult.placeName} +${totalUserBites} Bites`,
              },
            );
          }
          if (txResult.creatorCredit !== null && !txResult.creatorCredit.reward.duplicate) {
            this.deps.hub.publishToUser(txResult.creatorCredit.creatorId, {
              type: 'rewards',
              bites:
                txResult.creatorCredit.reward.bites + txResult.creatorCredit.settled.levelUpBites,
              xp: txResult.creatorCredit.reward.xp,
              items: txResult.creatorCredit.settled.items,
              ...(txResult.creatorCredit.settled.levelUp !== null
                ? { levelUp: txResult.creatorCredit.settled.levelUp }
                : {}),
            });
            void notify(
              {
                h: this.deps.h,
                hub: this.deps.hub,
                clock: this.deps.clock,
                push: this.deps.push ?? null,
                mockWorld: this.deps.mockWorld ?? true,
              },
              {
                userId: txResult.creatorCredit.creatorId,
                actorId: userId,
                kind: 'place.firstVisitor',
                refType: 'place',
                refId: txResult.placeId,
                body: `有人去了你新增的${txResult.placeName}！+20 Bites`,
              },
            );
          }
        } else if (txResult.outcome === 'voided_conflict') {
          this.deps.hub.publishToUser(userId, {
            type: 'visit',
            visitId,
            placeId: txResult.placeId,
            status: 'voided',
            arrivedAt: txResult.arrivedAt,
            dwellMs,
            countedAt: null,
          });
        }
      } else if (effect.kind === 'void') {
        if (entry.visitId === null) continue;
        const visitId = entry.visitId;
        lastTouchedVisitId = visitId;
        const row = this.deps.h.db
          .select({ placeId: visits.placeId, arrivedAt: visits.arrivedAt, status: visits.status })
          .from(visits)
          .where(and(eq(visits.id, visitId), eq(visits.userId, userId)))
          .get();
        const res = this.deps.h.db
          .update(visits)
          .set({ status: 'voided' })
          .where(
            and(eq(visits.id, visitId), eq(visits.userId, userId), eq(visits.status, 'dwelling')),
          )
          .run();
        entry.visitId = null;
        if (res.changes > 0 && row !== undefined) {
          entry.voidReasons.set(visitId, effect.reason);
          this.deps.hub.publishToUser(userId, {
            type: 'visit',
            visitId,
            placeId: row.placeId,
            status: 'voided',
            arrivedAt: row.arrivedAt,
            dwellMs,
            countedAt: null,
          });
        }
      } else if (effect.kind === 'skip') {
        if (entry.visitId === null) continue;
        const visitId = entry.visitId;
        lastTouchedVisitId = visitId;
        const row = this.deps.h.db
          .select({ placeId: visits.placeId, arrivedAt: visits.arrivedAt, status: visits.status })
          .from(visits)
          .where(and(eq(visits.id, visitId), eq(visits.userId, userId)))
          .get();
        const res = this.deps.h.db
          .update(visits)
          .set({ status: 'skipped' })
          .where(
            and(eq(visits.id, visitId), eq(visits.userId, userId), eq(visits.status, 'dwelling')),
          )
          .run();
        entry.visitId = null;
        if (res.changes > 0 && row !== undefined) {
          this.deps.hub.publishToUser(userId, {
            type: 'visit',
            visitId,
            placeId: row.placeId,
            status: 'skipped',
            arrivedAt: row.arrivedAt,
            dwellMs,
            countedAt: null,
          });
        }
      }
    }

    return lastTouchedVisitId;
  }

  onFix(
    userId: string,
    fix: VisitFix,
    navPlaceId: string | null,
    now: number,
  ): VisitSummary | null {
    const entry = this.getOrCreateEntry(userId);
    if (fix.accuracy <= MAX_POSITION_ACCURACY_M) {
      entry.lastAccurateFix = { lat: fix.lat, lng: fix.lng };
    }

    const nearby = this.loadNearbyPlaces(fix.lat, fix.lng, EXIT_RADIUS_M + NEARBY_QUERY_MARGIN_M);
    const fixPos = { lat: fix.lat, lng: fix.lng };
    const day = taipeiDay(now);
    const stampedRows = this.deps.h.db
      .select({ placeId: visits.placeId })
      .from(visits)
      .where(and(eq(visits.userId, userId), eq(visits.status, 'counted'), eq(visits.visitDay, day)))
      .all();
    const stampedToday = new Set(stampedRows.map((r) => r.placeId));

    const enginePlaces: EnginePlace[] = [];
    for (const p of nearby) {
      if (haversineM(fixPos, p) <= EXIT_RADIUS_M + NEARBY_QUERY_MARGIN_M) {
        enginePlaces.push({
          id: p.id,
          lat: p.lat,
          lng: p.lng,
          stampedToday: stampedToday.has(p.id),
        });
      }
    }

    const dwellMs = dwellMsForUser(this.deps.h, userId);
    const { state, effects } = step(
      entry.state,
      {
        kind: 'fix',
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy,
        places: enginePlaces,
        navPlaceId,
      },
      now,
      { dwellMs },
    );
    entry.state = state;

    const touchedId =
      effects.length > 0
        ? this.applyEffects(userId, entry, effects, fix.spoofed, dwellMs, now)
        : null;

    const summaryVisitId = entry.state.kind === 'dwelling' ? entry.visitId : touchedId;
    this.pruneEntry(userId, entry);
    if (summaryVisitId === null) return null;
    const row = this.loadVisitRow(userId, summaryVisitId);
    return row === undefined ? null : this.toSummary(userId, row, dwellMs);
  }

  tickAll(now: number): void {
    for (const [userId, entry] of this.users.entries()) {
      if (entry.state.kind !== 'dwelling') continue;
      const dwellMs = dwellMsForUser(this.deps.h, userId);
      const { state, effects } = step(entry.state, { kind: 'tick' }, now, { dwellMs });
      entry.state = state;
      if (effects.length > 0) {
        this.applyEffects(userId, entry, effects, false, dwellMs, now);
      }
      this.pruneEntry(userId, entry);
    }
  }

  current(userId: string, now: number): VisitSummary | null {
    void now;
    const row = this.deps.h.db
      .select({
        id: visits.id,
        userId: visits.userId,
        placeId: visits.placeId,
        placeName: places.name,
        category: places.category,
        placeLat: places.lat,
        placeLng: places.lng,
        status: visits.status,
        arrivedAt: visits.arrivedAt,
        pressedAt: visits.pressedAt,
        countedAt: visits.countedAt,
        method: visits.method,
        comment: visits.comment,
      })
      .from(visits)
      .innerJoin(places, eq(places.id, visits.placeId))
      .where(and(eq(visits.userId, userId), eq(visits.status, 'dwelling')))
      .orderBy(desc(visits.createdAt), desc(visits.id))
      .limit(1)
      .get();
    if (row === undefined) return null;
    const dwellMs = dwellMsForUser(this.deps.h, userId);
    return this.toSummary(userId, row, dwellMs);
  }

  visit(userId: string, visitId: string, now: number): StampsVisitOutput {
    void now;
    const row = this.requireVisitRow(userId, visitId);
    const dwellMs = dwellMsForUser(this.deps.h, userId);
    const summary = this.toSummary(userId, row, dwellMs);

    let visitNumber: number;
    if (row.status === 'counted' && row.countedAt !== null) {
      const countRow = this.deps.h.db
        .select({ count: sql<number>`COUNT(*)` })
        .from(visits)
        .where(
          and(
            eq(visits.userId, userId),
            eq(visits.placeId, row.placeId),
            eq(visits.status, 'counted'),
            or(
              sql`${visits.countedAt} < ${row.countedAt}`,
              and(eq(visits.countedAt, row.countedAt), lte(visits.id, row.id)),
            ),
          ),
        )
        .get();
      visitNumber = Math.max(1, countRow?.count ?? 1);
    } else {
      const priorRow = this.deps.h.db
        .select({ count: sql<number>`COUNT(*)` })
        .from(visits)
        .where(
          and(
            eq(visits.userId, userId),
            eq(visits.placeId, row.placeId),
            eq(visits.status, 'counted'),
          ),
        )
        .get();
      visitNumber = (priorRow?.count ?? 0) + 1;
    }

    const firstVisit = visitNumber === 1;

    const distinctRow = this.deps.h.db
      .select({ count: sql<number>`COUNT(DISTINCT ${visits.placeId})` })
      .from(visits)
      .where(and(eq(visits.userId, userId), eq(visits.status, 'counted')))
      .get();
    const distinctPlaces = distinctRow?.count ?? 0;

    let rewards: StampsVisitRewards | null = null;
    if (row.status === 'counted') {
      const stampRows = this.deps.h.db
        .select({
          currency: ledger.currency,
          delta: ledger.delta,
          capped: ledger.capped,
        })
        .from(ledger)
        .where(
          and(
            eq(ledger.userId, userId),
            eq(ledger.reason, 'stamp'),
            eq(ledger.refType, 'visit'),
            eq(ledger.refId, visitId),
          ),
        )
        .all();
      const stampBitesRow = stampRows.find((r) => r.currency === 'bites');
      const stampXpRow = stampRows.find((r) => r.currency === 'xp');

      let firstVisitBites = 0;
      let firstVisitXp = 0;
      if (firstVisit) {
        const fvRows = this.deps.h.db
          .select({ currency: ledger.currency, delta: ledger.delta })
          .from(ledger)
          .where(
            and(
              eq(ledger.userId, userId),
              eq(ledger.reason, 'first_visit'),
              eq(ledger.refType, 'place'),
              eq(ledger.refId, row.placeId),
            ),
          )
          .all();
        firstVisitBites = fvRows.find((r) => r.currency === 'bites')?.delta ?? 0;
        firstVisitXp = fvRows.find((r) => r.currency === 'xp')?.delta ?? 0;
      }

      rewards = {
        stampBites: stampBitesRow?.delta ?? 0,
        stampCapped: stampBitesRow?.capped ?? false,
        firstVisitBites,
        xp: (stampXpRow?.delta ?? 0) + firstVisitXp,
      };
    }

    let gear: StampsVisitGear | null = null;
    const hatItem = ITEM_CATALOG.find(
      (item) =>
        item.kind === 'hat' &&
        item.unlock?.kind === 'cuisine_stamps' &&
        item.unlock.cuisine === row.category,
    );
    if (hatItem !== undefined && hatItem.unlock?.kind === 'cuisine_stamps') {
      const cuisineCountRow = this.deps.h.db
        .select({ count: sql<number>`COUNT(DISTINCT ${visits.placeId})` })
        .from(visits)
        .innerJoin(places, eq(places.id, visits.placeId))
        .where(
          and(
            eq(visits.userId, userId),
            eq(visits.status, 'counted'),
            eq(places.category, row.category),
          ),
        )
        .get();
      const count = cuisineCountRow?.count ?? 0;
      const need = hatItem.unlock.count;
      const owned =
        this.deps.h.db
          .select({ itemId: userItems.itemId })
          .from(userItems)
          .where(and(eq(userItems.userId, userId), eq(userItems.itemId, hatItem.id)))
          .get() !== undefined;
      gear = {
        cuisine: row.category,
        count,
        need,
        hatItemId: hatItem.id,
        hatZh: hatItem.zh,
        unlocked: owned || count >= need,
      };
    }

    return {
      ...summary,
      visitNumber,
      firstVisit,
      distinctPlaces,
      rewards,
      gear,
      comment: row.comment,
    };
  }

  press(userId: string, visitId: string, now: number): VisitSummary {
    const row = this.requireVisitRow(userId, visitId);
    if (row.status !== 'dwelling') {
      throw new TRPCError({ code: 'CONFLICT', message: STAMP_ERRORS.notActive });
    }
    const dwellMs = dwellMsForUser(this.deps.h, userId);
    const entry = this.users.get(userId);
    if (entry !== undefined && entry.visitId === visitId && entry.state.kind === 'dwelling') {
      const { state, effects } = step(entry.state, { kind: 'press' }, now, { dwellMs });
      entry.state = state;
      this.applyEffects(userId, entry, effects, false, dwellMs, now);
      this.pruneEntry(userId, entry);
    } else {
      this.deps.h.db
        .update(visits)
        .set({ pressedAt: sql`COALESCE(${visits.pressedAt}, ${now})` })
        .where(
          and(eq(visits.id, visitId), eq(visits.userId, userId), eq(visits.status, 'dwelling')),
        )
        .run();
    }
    const updated = this.requireVisitRow(userId, visitId);
    return this.toSummary(userId, updated, dwellMs);
  }

  skip(userId: string, visitId: string, now: number): VisitSummary {
    const row = this.requireVisitRow(userId, visitId);
    if (row.status !== 'dwelling') {
      throw new TRPCError({ code: 'CONFLICT', message: STAMP_ERRORS.notActive });
    }
    const dwellMs = dwellMsForUser(this.deps.h, userId);
    const entry = this.users.get(userId);
    if (entry !== undefined && entry.visitId === visitId && entry.state.kind === 'dwelling') {
      const { state, effects } = step(entry.state, { kind: 'skip' }, now, { dwellMs });
      entry.state = state;
      this.applyEffects(userId, entry, effects, false, dwellMs, now);
      this.pruneEntry(userId, entry);
    } else {
      const res = this.deps.h.db
        .update(visits)
        .set({ status: 'skipped' })
        .where(
          and(eq(visits.id, visitId), eq(visits.userId, userId), eq(visits.status, 'dwelling')),
        )
        .run();
      if (res.changes > 0) {
        this.deps.hub.publishToUser(userId, {
          type: 'visit',
          visitId,
          placeId: row.placeId,
          status: 'skipped',
          arrivedAt: row.arrivedAt,
          dwellMs,
          countedAt: null,
        });
      }
    }
    const updated = this.requireVisitRow(userId, visitId);
    return this.toSummary(userId, updated, dwellMs);
  }

  switchCandidates(userId: string, visitId: string, now: number): StampsSwitchCandidate[] {
    void now;
    const row = this.requireVisitRow(userId, visitId);
    if (row.status !== 'dwelling') {
      throw new TRPCError({ code: 'CONFLICT', message: STAMP_ERRORS.notActive });
    }
    const entry = this.users.get(userId);
    const refPoint = entry?.lastAccurateFix ?? { lat: row.placeLat, lng: row.placeLng };
    const nearby = this.loadNearbyPlaces(
      refPoint.lat,
      refPoint.lng,
      SWITCH_PLACE_RADIUS_M + NEARBY_QUERY_MARGIN_M,
    );

    const candidates: Array<{ candidate: StampsSwitchCandidate; dist: number }> = [];
    for (const p of nearby) {
      if (p.id === row.placeId) continue;
      const dist = haversineM(refPoint, p);
      if (dist <= SWITCH_PLACE_RADIUS_M) {
        candidates.push({
          dist,
          candidate: {
            id: p.id,
            name: p.name,
            category: p.category,
            distanceM: Math.round(dist),
          },
        });
      }
    }
    candidates.sort((a, b) => a.dist - b.dist || a.candidate.id.localeCompare(b.candidate.id));
    return candidates.map((c) => c.candidate);
  }

  switchPlace(userId: string, visitId: string, placeId: string, now: number): VisitSummary {
    const row = this.requireVisitRow(userId, visitId);
    if (row.status !== 'dwelling') {
      throw new TRPCError({ code: 'CONFLICT', message: STAMP_ERRORS.notActive });
    }
    const target = this.deps.h.db
      .select({
        id: places.id,
        lat: places.lat,
        lng: places.lng,
      })
      .from(places)
      .where(and(eq(places.id, placeId), eq(places.status, 'active')))
      .get();
    if (target === undefined) {
      throw new TRPCError({ code: 'NOT_FOUND', message: STAMP_ERRORS.notFound });
    }

    const entry = this.users.get(userId);
    const refPoint = entry?.lastAccurateFix ?? { lat: row.placeLat, lng: row.placeLng };
    if (haversineM(refPoint, target) > SWITCH_PLACE_RADIUS_M) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: STAMP_ERRORS.tooFar });
    }

    this.deps.h.db
      .update(visits)
      .set({ placeId: target.id })
      .where(and(eq(visits.id, visitId), eq(visits.userId, userId), eq(visits.status, 'dwelling')))
      .run();

    if (entry !== undefined && entry.visitId === visitId && entry.state.kind === 'dwelling') {
      entry.state = {
        ...entry.state,
        placeId: target.id,
        place: { lat: target.lat, lng: target.lng },
      };
    }

    try {
      recordVisitArrival(
        { h: this.deps.h, hub: this.deps.hub, keys: this.deps.keys },
        { userId, visitId, placeId: target.id, arrivedAt: row.arrivedAt, now },
      );
    } catch (err) {
      this.deps.log?.warn?.(
        { err: err instanceof Error ? err.message : String(err) },
        'recordVisitArrival failed',
      );
    }

    const dwellMs = dwellMsForUser(this.deps.h, userId);
    const updated = this.requireVisitRow(userId, visitId);
    return this.toSummary(userId, updated, dwellMs);
  }

  comment(
    userId: string,
    visitId: string,
    text: string,
    now: number,
  ): { bites: number; xp: number } {
    const row = this.requireVisitRow(userId, visitId);
    if (row.status !== 'counted') {
      throw new TRPCError({ code: 'CONFLICT', message: STAMP_ERRORS.notCounted });
    }
    if (row.comment !== null) {
      throw new TRPCError({ code: 'CONFLICT', message: STAMP_ERRORS.alreadyCommented });
    }

    const { reward, settled } = this.deps.h.db.transaction(
      (tx) => {
        const res = tx
          .update(visits)
          .set({ comment: text, commentAt: now })
          .where(
            and(
              eq(visits.id, visitId),
              eq(visits.userId, userId),
              eq(visits.status, 'counted'),
              isNull(visits.comment),
            ),
          )
          .run();
        if (res.changes === 0) {
          throw new TRPCError({ code: 'CONFLICT', message: STAMP_ERRORS.alreadyCommented });
        }
        const earned = earnInTx(tx, {
          userId,
          reason: 'comment',
          refType: 'visit',
          refId: visitId,
          now,
        });
        const settledRewards = settleRewardsInTx(tx, userId, earned.duplicate ? 0 : earned.xp, now);
        return { reward: earned, settled: settledRewards };
      },
      { behavior: 'immediate' },
    );

    if (!reward.duplicate) {
      this.deps.hub.publishToUser(userId, {
        type: 'rewards',
        bites: reward.bites + settled.levelUpBites,
        xp: reward.xp,
        items: settled.items,
        ...(settled.levelUp !== null ? { levelUp: settled.levelUp } : {}),
      });
    }

    return { bites: reward.bites, xp: reward.xp };
  }

  notifyWhenCounted(userId: string, visitId: string): void {
    const row = this.requireVisitRow(userId, visitId);
    if (row.status !== 'dwelling') {
      throw new TRPCError({ code: 'CONFLICT', message: STAMP_ERRORS.notActive });
    }
    const entry = this.getOrCreateEntry(userId);
    entry.notifyVisitIds.add(visitId);
  }

  recover(now: number): void {
    const rows = this.deps.h.db
      .select({
        id: visits.id,
        userId: visits.userId,
        placeId: visits.placeId,
        arrivedAt: visits.arrivedAt,
        pressedAt: visits.pressedAt,
        placeLat: places.lat,
        placeLng: places.lng,
      })
      .from(visits)
      .innerJoin(places, eq(places.id, visits.placeId))
      .where(eq(visits.status, 'dwelling'))
      .orderBy(visits.createdAt, visits.id)
      .all();

    for (const row of rows) {
      this.users.set(row.userId, {
        state: {
          kind: 'dwelling',
          placeId: row.placeId,
          place: { lat: row.placeLat, lng: row.placeLng },
          nav: false,
          arrivedAt: row.arrivedAt,
          lastInAt: now,
          lastFixAt: now,
          outSince: null,
          pressedAt: row.pressedAt,
        },
        visitId: row.id,
        lastAccurateFix: { lat: row.placeLat, lng: row.placeLng },
        voidReasons: new Map(),
        notifyVisitIds: new Set(),
      });
    }
  }

  forget(userId: string): void {
    this.users.delete(userId);
  }
}
