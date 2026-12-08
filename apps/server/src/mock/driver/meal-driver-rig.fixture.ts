/**
 * Shared test fixture for the WP4.7 mock-driver meal reaction and open-table
 * acceptance tests (`meal-reactions.test.ts`, `open-tables.test.ts`).
 */
import type { DbHandle } from '../../db';
import { num, one, str } from '../../db/test-fixtures';
import { reactJobs, rows, type DriverRig } from './driver-rig.fixture';
import type { PersonaDeckCandidate } from './meal-reactions';

export interface ParsedReactJob {
  id: string;
  status: string;
  runAt: number;
  payload: Record<string, unknown>;
  key: string;
}

export function parsedReactJobs(h: DbHandle): ParsedReactJob[] {
  return reactJobs(h).map((job) => {
    const raw = job['payload'];
    const payload =
      typeof raw === 'string'
        ? (JSON.parse(raw) as Record<string, unknown>)
        : ((raw ?? {}) as Record<string, unknown>);
    const key = typeof payload['key'] === 'string' ? payload['key'] : '';
    return {
      id: str(job['id']),
      status: str(job['status']),
      runAt: num(job['run_at']),
      payload,
      key,
    };
  });
}

export function reactJobsByKey(h: DbHandle, key: string): ParsedReactJob[] {
  return parsedReactJobs(h).filter((job) => job.key === key);
}

export function reactJobsByPrefix(h: DbHandle, prefix: string): ParsedReactJob[] {
  return parsedReactJobs(h).filter((job) => job.key.startsWith(prefix));
}

export function windowBounds(
  minMs: number,
  maxMs: number,
  speed: 1 | 16,
): { min: number; max: number } {
  return {
    min: Math.floor(minMs / speed),
    max: Math.ceil(maxMs / speed),
  };
}

/** Advances the fake clock to `targetMs` and runs one driver tick. */
export async function tickAt(rig: DriverRig, targetMs: number): Promise<void> {
  rig.clock.set(targetMs);
  await rig.app.mockDriver!.tick();
}

/** Ticks in `step` increments until `predicate()` holds or `maxMs` is exceeded. */
export async function stepUntil(
  rig: DriverRig,
  step: number,
  maxMs: number,
  predicate: () => boolean,
): Promise<{ ok: boolean; elapsed: number }> {
  const from = rig.clock.now();
  const maxSteps = Math.ceil(maxMs / step) + 2;
  for (let i = 0; i < maxSteps; i += 1) {
    rig.clock.advance(step);
    await rig.app.mockDriver!.tick();
    if (predicate()) return { ok: true, elapsed: rig.clock.now() - from };
  }
  return { ok: false, elapsed: rig.clock.now() - from };
}

export function firstSpotId(h: DbHandle): string {
  return str(one(h.sqlite, 'SELECT id FROM town_spots ORDER BY id LIMIT 1')['id']);
}

export function firstPlaceId(h: DbHandle): string {
  return str(
    one(h.sqlite, `SELECT id FROM places WHERE status = 'active' ORDER BY id LIMIT 1`)['id'],
  );
}

export function mealMemberStatus(h: DbHandle, mealId: string, userId: string): string | null {
  const found = rows(
    h,
    `SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?`,
    mealId,
    `u:${userId}`,
  )[0];
  return found !== undefined && typeof found['status'] === 'string' ? found['status'] : null;
}

export function personaTasteCuisines(h: DbHandle, userId: string): Set<string> {
  const found = rows(h, `SELECT tag_key FROM profile_taste_tags WHERE user_id = ?`, userId);
  return new Set(found.map((r) => str(r['tag_key'])));
}

export function roundCandidates(
  h: DbHandle,
  mealId: string,
  round: number,
): PersonaDeckCandidate[] {
  return rows(
    h,
    `SELECT mc.place_id AS place_id, mc.position AS position, p.category AS cuisine, mc.score AS score
       FROM meal_candidates mc
       JOIN places p ON p.id = mc.place_id
      WHERE mc.meal_id = ? AND mc.deck_round = ?
      ORDER BY mc.position`,
    mealId,
    round,
  ).map((r) => ({
    placeId: str(r['place_id']),
    position: num(r['position']),
    cuisine: str(r['cuisine']),
    score: num(r['score']),
  }));
}

export function personaSwipes(
  h: DbHandle,
  mealId: string,
  round: number,
  userId: string,
): Array<{ placeId: string; liked: boolean }> {
  return rows(
    h,
    `SELECT place_id, liked FROM meal_swipes
      WHERE meal_id = ? AND deck_round = ? AND member_key = ?`,
    mealId,
    round,
    `u:${userId}`,
  ).map((r) => ({
    placeId: str(r['place_id']),
    liked: num(r['liked']) === 1,
  }));
}

/** Reference implementation of `personaDeckLikes` (§20.3) used as an oracle in tests. */
export function referencePersonaDeckLikes(
  candidates: readonly PersonaDeckCandidate[],
  tasteCuisines: ReadonlySet<string>,
): Set<string> {
  const n = candidates.length;
  if (n === 0) return new Set();
  const rank = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.position - b.position;
  });
  const liked = new Set<string>();
  for (const c of rank) {
    if (tasteCuisines.has(c.cuisine)) liked.add(c.placeId);
  }
  const topCount = Math.ceil(n / 2);
  for (let i = 0; i < topCount; i += 1) {
    const item = rank[i];
    if (item !== undefined) liked.add(item.placeId);
  }
  if (n >= 2 && liked.size === n) {
    const last = rank[n - 1];
    if (last !== undefined) liked.delete(last.placeId);
  }
  return liked;
}

export function mealChatMessages(
  h: DbHandle,
  conversationId: string,
): Array<{ senderKey: string; body: string; createdAt: number }> {
  return rows(
    h,
    `SELECT sender_key, body, created_at FROM messages
      WHERE conversation_id = ? AND kind = 'text'
      ORDER BY created_at ASC, id ASC`,
    conversationId,
  ).map((r) => ({
    senderKey: str(r['sender_key']),
    body: str(r['body']),
    createdAt: num(r['created_at']),
  }));
}
