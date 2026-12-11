/**
 * The account data registry (`rules.md` §22): every table that references a
 * user, the columns that link it, and what account deletion does to it.
 *
 * Export and deletion both read this file, and `user-data.test.ts` introspects
 * the live schema so a new user-linked column cannot be forgotten.
 */

/** Columns whose value is the opaque key `u:<userId>` rather than a bare id. */
export const USER_KEY_COLUMNS: ReadonlySet<string> = new Set([
  'member_key',
  'sender_key',
  'added_by_member_key',
]);

/**
 * Table → the columns that link a row to a user. Pair tables list both sides,
 * so a row matches when any one of its link columns is mine.
 */
export const USER_DATA_TABLES: Readonly<Record<string, readonly string[]>> = {
  users: ['id'],
  mock_personas: ['user_id'],
  sessions: ['user_id'],
  identities: ['user_id'],
  profiles: ['user_id'],
  profile_taste_tags: ['user_id'],
  school_verifications: ['user_id'],
  places: ['created_by'],
  place_edits: ['user_id', 'reverted_by'],
  place_tag_votes: ['user_id'],
  place_photos: ['user_id'],
  place_reports: ['user_id'],
  favorites: ['user_id'],
  recent_searches: ['user_id'],
  visits: ['user_id'],
  friendships: ['user_low', 'user_high'],
  friend_requests: ['from_user_id', 'to_user_id'],
  blocks: ['blocker_id', 'blocked_id'],
  reports: ['reporter_id', 'target_user_id', 'resolver_id'],
  intents: ['user_id'],
  message_requests: ['from_user_id', 'to_user_id'],
  messages: ['sender_key'],
  conversation_members: ['member_key'],
  meals: ['host_user_id'],
  meal_members: ['user_id', 'member_key'],
  meal_swipes: ['member_key'],
  meal_options: ['added_by_member_key'],
  meal_votes: ['member_key'],
  meal_invites: ['from_user_id', 'to_user_id'],
  meal_links: ['created_by'],
  ledger: ['user_id'],
  checkins: ['user_id'],
  user_items: ['user_id'],
  precise_shares: ['user_id'],
  precise_share_targets: ['friend_id'],
  safety_contacts: ['user_id'],
  notifications: ['user_id'],
  push_subscriptions: ['user_id'],
  audit_log: ['actor_id'],
};

/**
 * Tables whose export uses a narrower set of link columns than deletion does
 * (`rules.md` §5, §22). Deletion still uses every `USER_DATA_TABLES` column.
 */
export const EXPORT_LINK_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  // Only my own reports leave the server; never who reported or resolved me.
  reports: ['reporter_id'],
  // The blocked person is never told who blocked them.
  blocks: ['blocker_id'],
};

/** One documented export omission: a whole table (`column` null) or a secret column. */
export interface ExportExclusion {
  readonly table: string;
  /** `null` excludes every row of the table. */
  readonly column: string | null;
  readonly reason: string;
}

/** Secrets and phone-keyed hashes that never leave the server (`rules.md` §22). */
export const EXPORT_EXCLUSIONS: readonly ExportExclusion[] = [
  {
    table: 'otp_codes',
    column: null,
    reason: 'phone-keyed short-lived OTP hashes; excluded entirely',
  },
  { table: 'sessions', column: 'token_hash', reason: 'session token hash' },
  { table: 'school_verifications', column: 'code_hash', reason: 'school email code hash' },
  { table: 'push_subscriptions', column: 'p256dh', reason: 'push subscription key' },
  { table: 'push_subscriptions', column: 'auth', reason: 'push subscription secret' },
  { table: 'meal_guests', column: 'token_hash', reason: 'guest session token hash' },
  { table: 'meal_links', column: 'token_hash', reason: 'meal invite link token hash' },
];

/** What account deletion does to a table's rows (`rules.md` §22). */
export type DeleteAction = 'delete' | 'anonymise' | 'keep';

/** Table → §22 deletion treatment; must cover every `USER_DATA_TABLES` table. */
export const DELETE_ACTIONS: Readonly<Record<string, DeleteAction>> = {
  users: 'anonymise',
  mock_personas: 'delete',
  sessions: 'delete',
  identities: 'delete',
  profiles: 'anonymise',
  profile_taste_tags: 'delete',
  school_verifications: 'delete',
  places: 'keep',
  place_edits: 'keep',
  place_tag_votes: 'delete',
  place_photos: 'anonymise',
  place_reports: 'keep',
  favorites: 'delete',
  recent_searches: 'delete',
  visits: 'anonymise',
  friendships: 'delete',
  friend_requests: 'delete',
  blocks: 'delete',
  reports: 'keep',
  intents: 'delete',
  message_requests: 'delete',
  messages: 'keep',
  conversation_members: 'anonymise',
  meals: 'anonymise',
  meal_members: 'anonymise',
  meal_swipes: 'keep',
  meal_options: 'keep',
  meal_votes: 'keep',
  meal_invites: 'anonymise',
  meal_links: 'keep',
  ledger: 'delete',
  checkins: 'delete',
  user_items: 'delete',
  precise_shares: 'delete',
  precise_share_targets: 'delete',
  safety_contacts: 'delete',
  notifications: 'delete',
  push_subscriptions: 'delete',
  audit_log: 'keep',
  // Not a registry table: phone-keyed OTP rows are deleted by number (§22).
  otp_codes: 'delete',
};

/** The SQL value that links a row's `column` to `userId`. */
export function linkValue(column: string, userId: string): string {
  return USER_KEY_COLUMNS.has(column) ? `u:${userId}` : userId;
}
