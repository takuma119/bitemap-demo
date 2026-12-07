/**
 * Account deletion (`rules.md` §22), in one transaction: tombstone the user
 * and profile, delete the deletable rows, anonymise the kept ones, and leave
 * the phone free to sign up again.
 */
import {
  DELETED_DISPLAY_NAME,
  DELETED_HANDLE_PREFIX,
  DELETED_HANDLE_RANDOM_CHARS,
} from '@bitemap/shared';
import { randomInt } from 'node:crypto';

import type { DbHandle } from '../db';
import { forgetPreciseFix } from '../privacy/precise';

/** Lowercase base32 without the look-alike digits. */
const HANDLE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** A fresh `deleted` + 12 base32 characters handle (§22). */
function tombstoneHandle(): string {
  let suffix = '';
  for (let index = 0; index < DELETED_HANDLE_RANDOM_CHARS; index += 1) {
    suffix += HANDLE_ALPHABET.charAt(randomInt(0, HANDLE_ALPHABET.length));
  }
  return `${DELETED_HANDLE_PREFIX}${suffix}`;
}

function isUniqueConstraint(error: unknown): boolean {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT');
}

/** Thrown when the account does not exist. */
export class AccountMissingError extends Error {
  constructor() {
    super('account not found');
    this.name = 'AccountMissingError';
  }
}

/**
 * Deletes the account in one transaction. Sessions and presence are removed by
 * the caller (the transaction also clears sessions so a crash cannot revive
 * them).
 */
export function deleteAccountData(h: DbHandle, userId: string, now: number): { ok: true } {
  const user = h.sqlite.prepare('SELECT phone_e164 FROM users WHERE id = ?').get(userId) as
    { phone_e164: string | null } | undefined;
  if (user === undefined) throw new AccountMissingError();

  const run = h.sqlite.transaction(() => {
    // Meals: my memberships in live meals leave, then the meals I host cancel.
    // Memberships are updated first so the cancel below cannot hide them.
    h.sqlite
      .prepare(
        `UPDATE meal_members SET status = 'left'
          WHERE user_id = ?
            AND meal_id IN (SELECT id FROM meals WHERE state IN ('choosing', 'decided'))`,
      )
      .run(userId);
    h.sqlite
      .prepare(
        `UPDATE meals
            SET state = 'cancelled', updated_at = ?, version = version + 1
          WHERE host_user_id = ? AND state IN ('choosing', 'decided')`,
      )
      .run(now, userId);

    // Kept rows: visits keep their stats, the comment is cleared and hidden.
    h.sqlite
      .prepare('UPDATE visits SET comment = NULL, comment_hidden = 1 WHERE user_id = ?')
      .run(userId);
    h.sqlite
      .prepare(
        `UPDATE conversation_members SET left_at = ?
          WHERE member_key = ? AND left_at IS NULL`,
      )
      .run(now, `u:${userId}`);
    h.sqlite.prepare('UPDATE place_photos SET status = ? WHERE user_id = ?').run('deleted', userId);
    // Pending invites to or from me expire, so no one can accept a dead invite.
    h.sqlite
      .prepare(
        `UPDATE meal_invites
            SET status = 'expired', responded_at = ?
          WHERE status = 'pending' AND (from_user_id = ? OR to_user_id = ?)`,
      )
      .run(now, userId, userId);

    // Deleted rows.
    h.sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM identities WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM profile_taste_tags WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM school_verifications WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM mock_personas WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM place_tag_votes WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM favorites WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM recent_searches WHERE user_id = ?').run(userId);
    h.sqlite
      .prepare('DELETE FROM friendships WHERE user_low = ? OR user_high = ?')
      .run(userId, userId);
    h.sqlite
      .prepare('DELETE FROM friend_requests WHERE from_user_id = ? OR to_user_id = ?')
      .run(userId, userId);
    h.sqlite
      .prepare('DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?')
      .run(userId, userId);
    h.sqlite.prepare('DELETE FROM intents WHERE user_id = ?').run(userId);
    h.sqlite
      .prepare('DELETE FROM message_requests WHERE from_user_id = ? OR to_user_id = ?')
      .run(userId, userId);
    h.sqlite.prepare('DELETE FROM ledger WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM checkins WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM user_items WHERE user_id = ?').run(userId);
    // Deleting my shares cascades their targets; dropping me as a target keeps
    // the other person's share alive.
    h.sqlite.prepare('DELETE FROM precise_shares WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM precise_share_targets WHERE friend_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM safety_contacts WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId);
    h.sqlite.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId);
    if (user.phone_e164 !== null) {
      h.sqlite.prepare('DELETE FROM otp_codes WHERE phone_e164 = ?').run(user.phone_e164);
    }

    // Tombstones (the row stays so messages and audit rows still resolve).
    h.sqlite
      .prepare('UPDATE users SET status = ?, deleted_at = ?, phone_e164 = NULL WHERE id = ?')
      .run('deleted', now, userId);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        h.sqlite
          .prepare(
            `UPDATE profiles
                SET display_name = ?, handle = ?, gender = NULL, line_id = NULL,
                    school_id = NULL, school_verified_at = NULL,
                    home_lat = NULL, home_lng = NULL,
                    demo_location_on = 0, demo_lat = NULL, demo_lng = NULL,
                    phone_searchable = 0, visibility = 'hidden', updated_at = ?
              WHERE user_id = ?`,
          )
          .run(DELETED_DISPLAY_NAME, tombstoneHandle(), now, userId);
        break;
      } catch (error) {
        if (!isUniqueConstraint(error) || attempt === 4) throw error;
      }
    }
  });

  run();
  // No raw position of a deleted user may stay in memory (§3.7).
  forgetPreciseFix(userId);
  return { ok: true };
}
