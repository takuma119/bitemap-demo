/**
 * In-memory friend-search rate limits (`rules.md` §6). Every search counts
 * toward the general window and phone-form searches also toward the phone
 * window. One instance lives on the app context, so tests that build their own
 * context are isolated from each other.
 */
import {
  FRIEND_PHONE_SEARCH_MAX_PER_WINDOW,
  FRIEND_PHONE_SEARCH_WINDOW_MS,
  FRIEND_SEARCH_MAX_PER_WINDOW,
  FRIEND_SEARCH_WINDOW_MS,
  type Clock,
} from '@bitemap/shared';

export type FriendSearchLimitResult = { ok: true } | { ok: false; retryAt: number };

/** The rate limit as a domain error, carried as the `TRPCError` cause. */
export class FriendSearchLimitError extends Error {
  readonly retryAt: number;

  constructor(retryAt: number) {
    super('friend search rate limited');
    this.name = 'FriendSearchLimitError';
    this.retryAt = retryAt;
  }
}

interface Counts {
  /** Timestamp of every counted search inside the general window. */
  general: number[];
  /** Timestamp of every counted phone-form search inside the phone window. */
  phone: number[];
}

export interface FriendSearchLimiterOptions {
  clock: Clock;
  searchWindowMs?: number;
  searchMax?: number;
  phoneWindowMs?: number;
  phoneMax?: number;
}

/** Per-user rolling-window limiter for `friends.search`. */
export class FriendSearchLimiter {
  private readonly byUser = new Map<string, Counts>();
  private readonly clock: Clock;
  private readonly searchWindowMs: number;
  private readonly searchMax: number;
  private readonly phoneWindowMs: number;
  private readonly phoneMax: number;

  constructor(opts: FriendSearchLimiterOptions) {
    this.clock = opts.clock;
    this.searchWindowMs = opts.searchWindowMs ?? FRIEND_SEARCH_WINDOW_MS;
    this.searchMax = opts.searchMax ?? FRIEND_SEARCH_MAX_PER_WINDOW;
    this.phoneWindowMs = opts.phoneWindowMs ?? FRIEND_PHONE_SEARCH_WINDOW_MS;
    this.phoneMax = opts.phoneMax ?? FRIEND_PHONE_SEARCH_MAX_PER_WINDOW;
  }

  /**
   * Counts one search (found or not) and reports whether it is allowed. A
   * rejected search is not recorded, so the limit cannot extend itself.
   */
  record(userId: string, phoneForm: boolean): FriendSearchLimitResult {
    const now = Math.trunc(this.clock.now());
    const counts = this.byUser.get(userId) ?? { general: [], phone: [] };
    this.byUser.set(userId, counts);

    counts.general = counts.general.filter((at) => at > now - this.searchWindowMs);
    counts.phone = counts.phone.filter((at) => at > now - this.phoneWindowMs);

    const retryAts: number[] = [];
    if (counts.general.length >= this.searchMax) {
      retryAts.push(counts.general[0]! + this.searchWindowMs);
    }
    if (phoneForm && counts.phone.length >= this.phoneMax) {
      retryAts.push(counts.phone[0]! + this.phoneWindowMs);
    }
    if (retryAts.length > 0) {
      return { ok: false, retryAt: Math.max(...retryAts) };
    }

    counts.general.push(now);
    if (phoneForm) counts.phone.push(now);
    return { ok: true };
  }

  /** Test hook: forget a user's history. */
  clear(userId: string): void {
    this.byUser.delete(userId);
  }
}
