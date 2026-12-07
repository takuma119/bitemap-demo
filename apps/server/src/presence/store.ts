/**
 * In-memory presence store (`architecture.md` §3): the latest fix and the last
 * ~15 minutes of fixes per user. Nothing is written to the DB and nothing is
 * logged; a coordinate must never leave this module except through an explicit
 * lookup.
 */
import { PRESENCE_TTL_MS, PRESENCE_UPDATE_MIN_INTERVAL_MS, type Clock } from '@bitemap/shared';

export interface PresenceFix {
  lat: number;
  lng: number;
  accuracy: number;
  heading: number | null;
  speed: number | null;
  /** Client-supplied fix time. */
  at: number;
  spoofed: boolean;
  /** Server arrival time, used for the TTL. */
  receivedAt: number;
}

interface UserPresence {
  fixes: PresenceFix[];
  lastAcceptedAt: number | null;
}

/** The last accepted spoofed fix, used to police the demo joystick's speed (§18). */
export interface SpoofBaseline {
  lat: number;
  lng: number;
  at: number;
}

export type RecordPresenceResult = { accepted: true } | { accepted: false; retryAfterMs: number };

export interface PresenceStoreOptions {
  clock: Clock;
  /** How long a fix is retained. */
  ttlMs?: number;
  /** Minimum gap between two accepted updates. */
  minIntervalMs?: number;
}

/** Per-user rate-limited fix buffer. */
export class PresenceStore {
  private readonly byUser = new Map<string, UserPresence>();
  /**
   * Per-user spoof baselines for the demo joystick. Keep them out of
   * `byUser`: the fix TTL must not expire them, since a demo position can sit
   * still for hours and its next fix still has to be speed-checked.
   */
  private readonly spoofBaselines = new Map<string, SpoofBaseline>();
  private readonly clock: Clock;
  private readonly ttlMs: number;
  private readonly minIntervalMs: number;

  constructor(opts: PresenceStoreOptions) {
    this.clock = opts.clock;
    this.ttlMs = opts.ttlMs ?? PRESENCE_TTL_MS;
    this.minIntervalMs = opts.minIntervalMs ?? PRESENCE_UPDATE_MIN_INTERVAL_MS;
  }

  /**
   * Stores a fix unless the user updated less than `minIntervalMs` ago.
   * Expired fixes are purged on every call so the buffer cannot grow forever.
   */
  record(userId: string, fix: Omit<PresenceFix, 'receivedAt'>, now = this.clock.now()) {
    const entry = this.byUser.get(userId) ?? { fixes: [], lastAcceptedAt: null };
    this.purge(entry, now);

    if (entry.lastAcceptedAt !== null) {
      const elapsed = now - entry.lastAcceptedAt;
      if (elapsed < this.minIntervalMs) {
        return {
          accepted: false,
          retryAfterMs: this.minIntervalMs - elapsed,
        } satisfies RecordPresenceResult;
      }
    }

    entry.fixes.push({ ...fix, receivedAt: now });
    entry.lastAcceptedAt = now;
    this.byUser.set(userId, entry);
    return { accepted: true } satisfies RecordPresenceResult;
  }

  /** The newest stored fix, or null when the user has none within the TTL. */
  latest(userId: string, now = this.clock.now()): PresenceFix | null {
    const entry = this.byUser.get(userId);
    if (entry === undefined) return null;
    this.purge(entry, now);
    const last = entry.fixes[entry.fixes.length - 1];
    return last ?? null;
  }

  /** Recent fixes, oldest first. */
  recent(userId: string, now = this.clock.now()): readonly PresenceFix[] {
    const entry = this.byUser.get(userId);
    if (entry === undefined) return [];
    this.purge(entry, now);
    return entry.fixes;
  }

  /** Every user with at least one fix inside the TTL window at `now`. */
  userIds(now = this.clock.now()): string[] {
    const ids: string[] = [];
    for (const [userId, entry] of this.byUser) {
      this.purge(entry, now);
      if (entry.fixes.length > 0) ids.push(userId);
    }
    return ids;
  }

  /** The last spoofed fix used as a speed baseline, or null when there is none. */
  getSpoofBaseline(userId: string): SpoofBaseline | null {
    return this.spoofBaselines.get(userId) ?? null;
  }

  /** Records the last spoofed fix accepted from a user. */
  setSpoofBaseline(userId: string, baseline: SpoofBaseline): void {
    this.spoofBaselines.set(userId, { lat: baseline.lat, lng: baseline.lng, at: baseline.at });
  }

  /** Drops the spoof baseline (示範位置 turned off, or the client resumed). */
  clearSpoofBaseline(userId: string): void {
    this.spoofBaselines.delete(userId);
  }

  /** Forgets a user entirely (account deletion); later lookups return null. */
  remove(userId: string): void {
    this.byUser.delete(userId);
    this.spoofBaselines.delete(userId);
  }

  /** Empties the store; the dev-only reset keeps one e2e spec's users out of the next. */
  clear(): void {
    this.byUser.clear();
    this.spoofBaselines.clear();
  }

  private purge(entry: UserPresence, now: number): void {
    const cutoff = now - this.ttlMs;
    entry.fixes = entry.fixes.filter((fix) => fix.receivedAt >= cutoff);
    if (entry.fixes.length === 0) entry.lastAcceptedAt = null;
  }
}
