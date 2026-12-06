/**
 * The daily stranger alias and ghost id (`rules.md` §4). Interface only:
 * WP3.1's tests pin the behaviour, a later worker implements the HMACs.
 */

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
  void userId;
  void day;
  void aliasKey;
  throw new Error('not implemented');
}

/** `ALIAS_ADJECTIVES[adj] + ALIAS_NOUNS[noun]` for the same inputs. */
export function dailyAlias(userId: string, day: string, aliasKey: Buffer): string {
  void userId;
  void day;
  void aliasKey;
  throw new Error('not implemented');
}

/** `base64url(HMAC(ghostKey, `${userId}|${day}`)).slice(0, 16)`. */
export function ghostIdFor(userId: string, day: string, ghostKey: Buffer): string {
  void userId;
  void day;
  void ghostKey;
  throw new Error('not implemented');
}
