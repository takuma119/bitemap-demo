/**
 * The opaque per-meal member handle (`rules.md` §5, §8.9): the first
 * `MEAL_REF_CHARS` base64url characters of `HMAC-SHA256(mealRefKey,
 * `${mealId}|${memberKey}`)`. Strangers never see a member's user id on the
 * meal wire or in the meal chat; they see this ref.
 */
import { MEAL_REF_CHARS } from '@bitemap/shared';
import { createHmac } from 'node:crypto';

/** One member's ref for a meal. */
export function mealRefOf(key: Buffer, mealId: string, memberKey: string): string {
  return createHmac('sha256', key)
    .update(`${mealId}|${memberKey}`)
    .digest('base64url')
    .slice(0, MEAL_REF_CHARS);
}

/** Refs for several member keys of one meal. */
export function mealRefsOf(
  key: Buffer,
  mealId: string,
  memberKeys: readonly string[],
): Map<string, string> {
  const refs = new Map<string, string>();
  for (const memberKey of memberKeys) refs.set(memberKey, mealRefOf(key, mealId, memberKey));
  return refs;
}

/** The reverse lookup a meal chat needs: ref → stored `u:`/`g:` member key. */
export function memberKeysByRef(
  key: Buffer,
  mealId: string,
  memberKeys: readonly string[],
): Map<string, string> {
  const byRef = new Map<string, string>();
  for (const memberKey of memberKeys) byRef.set(mealRefOf(key, mealId, memberKey), memberKey);
  return byRef;
}
