/**
 * The daily stranger alias and ghost id (`rules.md` §4): stable per user per
 * Taipei day, derived only from HMACs of the user id and day.
 */
import { ALIAS_ADJECTIVES, ALIAS_NOUNS } from '@bitemap/shared';
import { createHmac } from 'node:crypto';

function hmac(key: Buffer, userId: string, day: string): Buffer {
  return createHmac('sha256', key).update(`${userId}|${day}`).digest();
}

/**
 * Bounded memo for the per-day derivations. The key fingerprint keeps distinct
 * keys (tests, a rotated secret) from sharing a result, so the functions stay
 * pure; an eviction only costs a recomputation.
 */
const CACHE_LIMIT = 8_192;
const aliasCache = new Map<string, { adj: number; noun: number }>();
const ghostCache = new Map<string, string>();

function cacheKey(key: Buffer, userId: string, day: string): string {
  return `${key.toString('base64url')}|${userId}|${day}`;
}

/**
 * The adjective and noun indices for `userId` on Taipei `day` (`YYYY-MM-DD`):
 * `a, b` come from `HMAC(aliasKey, `${userId}|${day}`)`, reduced modulo each
 * word list's length.
 */
export function dailyAliasIndices(
  userId: string,
  day: string,
  aliasKey: Buffer,
): { adj: number; noun: number } {
  const key = cacheKey(aliasKey, userId, day);
  const cached = aliasCache.get(key);
  if (cached !== undefined) return cached;

  const digest = hmac(aliasKey, userId, day);
  const a = digest.readUInt32BE(0);
  const b = digest.readUInt32BE(4);
  const indices = { adj: a % ALIAS_ADJECTIVES.length, noun: b % ALIAS_NOUNS.length };
  if (aliasCache.size >= CACHE_LIMIT) aliasCache.clear();
  aliasCache.set(key, indices);
  return indices;
}

/** `ALIAS_ADJECTIVES[adj] + ALIAS_NOUNS[noun]` for the same inputs. */
export function dailyAlias(userId: string, day: string, aliasKey: Buffer): string {
  const { adj, noun } = dailyAliasIndices(userId, day, aliasKey);
  const adjective = ALIAS_ADJECTIVES[adj];
  const food = ALIAS_NOUNS[noun];
  if (adjective === undefined || food === undefined) {
    throw new Error('alias index out of range');
  }
  return `${adjective}${food}`;
}

/** `base64url(HMAC(ghostKey, `${userId}|${day}`)).slice(0, 16)`. */
export function ghostIdFor(userId: string, day: string, ghostKey: Buffer): string {
  const key = cacheKey(ghostKey, userId, day);
  const cached = ghostCache.get(key);
  if (cached !== undefined) return cached;

  const id = hmac(ghostKey, userId, day).toString('base64url').slice(0, 16);
  if (ghostCache.size >= CACHE_LIMIT) ghostCache.clear();
  ghostCache.set(key, id);
  return id;
}
