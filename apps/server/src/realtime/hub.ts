import { randomUUID } from 'node:crypto';

import { EVENT_REPLAY_MS, EVENT_RING_MAX, type Clock } from '@bitemap/shared';

import type { ServerEvent } from './events';

/** One retained event in a user's replay ring. */
export interface RingEntry {
  seq: number;
  at: number;
  event: ServerEvent;
}

/** An event with the tracked id the client sends back as `lastEventId`. */
export interface TrackedEvent {
  id: string;
  event: ServerEvent;
}

export interface SubscribeOptions {
  lastEventId?: string | null;
  signal?: AbortSignal;
  /** The session that opened this stream, if any (guests have none). */
  sessionId?: string | null;
  /**
   * Called when `dropUser` ends this stream. The resolver uses it to destroy
   * the raw HTTP connection so the client reconnects and resumes.
   */
  onDrop?: () => void;
}

export interface EventHubOptions {
  clock: Clock;
  /**
   * Test hook: runs synchronously between snapshotting the replay ring and
   * yielding it, so a test can publish while the ring is being read.
   */
  ringReadHook?: (userId: string) => void;
}

interface StreamControl {
  sessionId: string | null;
  push(entry: RingEntry): void;
  close(): void;
  drop(): void;
}

interface UserState {
  ring: RingEntry[];
  latestSeq: number;
  streams: Set<StreamControl>;
}

interface ParsedId {
  bootId: string;
  seq: number;
}

/**
 * In-process event bus with a per-user replay ring. The ring keeps
 * `EVENT_REPLAY_MS` of events (and at most `EVENT_RING_MAX`) so a dropped
 * SSE client can resume from its last tracked id.
 */
export class EventHub {
  readonly bootId: string;

  private readonly clock: Clock;
  private readonly ringReadHook: ((userId: string) => void) | undefined;
  private readonly users = new Map<string, UserState>();

  constructor(opts: EventHubOptions) {
    this.clock = opts.clock;
    this.ringReadHook = opts.ringReadHook;
    this.bootId = randomUUID();
  }

  /** The tracked id for a sequence number. */
  idFor(seq: number): string {
    return `${this.bootId}.${seq}`;
  }

  /** Publishes an event to a user's ring and its live listeners. */
  publishToUser(userId: string, event: ServerEvent): string {
    const state = this.getOrCreate(userId);
    state.latestSeq += 1;
    const entry: RingEntry = { seq: state.latestSeq, at: this.clock.now(), event };
    state.ring.push(entry);
    this.prune(state);
    for (const stream of [...state.streams]) {
      stream.push(entry);
    }
    return this.idFor(entry.seq);
  }

  /**
   * Publishes an event to every user who currently has a listener, through
   * `publishToUser`, so each of their rings records it too. Users with no open
   * stream are skipped (`place.changed` is broadcast, not stored for later).
   */
  broadcast(event: ServerEvent): void {
    for (const [userId, state] of this.users) {
      if (state.streams.size === 0) continue;
      this.publishToUser(userId, event);
    }
  }

  /** Number of streams currently attached to a user (tests and the dev route). */
  listenerCount(userId: string): number {
    return this.users.get(userId)?.streams.size ?? 0;
  }

  /** Ends every open stream for a user by destroying the underlying socket (dev/drop). */
  dropUser(userId: string): void {
    const state = this.users.get(userId);
    if (!state) return;
    for (const stream of [...state.streams]) {
      stream.drop();
    }
  }

  /**
   * Gracefully ends matching open streams for a user (the generator returns so
   * tRPC finishes the SSE response normally without destroying the socket).
   */
  endUser(userId: string, opts?: { exceptSessionId?: string }): void {
    const state = this.users.get(userId);
    if (!state) return;
    const except = opts?.exceptSessionId;
    for (const stream of [...state.streams]) {
      if (except !== undefined && stream.sessionId === except) continue;
      stream.close();
    }
  }

  /**
   * Yields a `ready` marker (fresh client), the events missed since
   * `lastEventId`, or a `resync` marker followed by every retained event, then
   * live events. The listener and the ring snapshot are taken in one
   * synchronous block, so an event published mid-read is delivered exactly once.
   */
  async *subscribeUser(
    userId: string,
    opts: SubscribeOptions = {},
  ): AsyncGenerator<TrackedEvent, void, void> {
    const state = this.getOrCreate(userId);
    const queue: RingEntry[] = [];
    let wake: (() => void) | undefined;
    let closed = false;
    const control: StreamControl = {
      sessionId: opts.sessionId ?? null,
      push(entry) {
        queue.push(entry);
        wake?.();
      },
      close() {
        closed = true;
        wake?.();
      },
      drop() {
        opts.onDrop?.();
        closed = true;
        wake?.();
      },
    };
    const signal = opts.signal;
    const onAbort = () => control.close();
    if (signal) {
      if (signal.aborted) control.close();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    state.streams.add(control);

    let lastSeq: number;
    try {
      if (closed) return;

      this.prune(state);
      const ring = state.ring.slice();
      const latestSeq = state.latestSeq;
      this.ringReadHook?.(userId);

      const lastEventId = opts.lastEventId ?? null;
      if (lastEventId === null) {
        lastSeq = latestSeq;
        yield { id: this.idFor(latestSeq), event: { type: 'ready' } };
      } else {
        const parsed = this.parseId(lastEventId);
        if (
          parsed !== null &&
          parsed.bootId === this.bootId &&
          this.canResume(parsed.seq, ring, latestSeq)
        ) {
          lastSeq = parsed.seq;
        } else {
          const resyncSeq = ring.length > 0 ? ring[0]!.seq - 1 : latestSeq;
          lastSeq = resyncSeq;
          yield { id: this.idFor(resyncSeq), event: { type: 'resync' } };
        }
        for (const entry of ring) {
          if (entry.seq <= lastSeq) continue;
          lastSeq = entry.seq;
          yield { id: this.idFor(entry.seq), event: entry.event };
        }
      }

      while (!closed) {
        if (queue.length > 0) {
          const entry = queue.shift()!;
          if (entry.seq <= lastSeq) continue;
          lastSeq = entry.seq;
          yield { id: this.idFor(entry.seq), event: entry.event };
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
      }
    } finally {
      state.streams.delete(control);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private canResume(lastSeq: number, ring: RingEntry[], latestSeq: number): boolean {
    if (lastSeq > latestSeq) return false;
    if (lastSeq === latestSeq) return true;
    if (ring.length === 0) return false;
    const oldest = ring[0]!.seq;
    return lastSeq >= oldest - 1;
  }

  private parseId(id: string): ParsedId | null {
    const parts = id.split('.');
    if (parts.length !== 2) return null;
    const [bootId, seqPart] = parts as [string, string];
    if (bootId.length === 0 || !/^\d+$/.test(seqPart)) return null;
    const seq = Number(seqPart);
    if (!Number.isSafeInteger(seq) || seq < 0) return null;
    return { bootId, seq };
  }

  private prune(state: UserState): void {
    const cutoff = this.clock.now() - EVENT_REPLAY_MS;
    while (state.ring.length > 0 && state.ring[0]!.at < cutoff) {
      state.ring.shift();
    }
    if (state.ring.length > EVENT_RING_MAX) {
      state.ring.splice(0, state.ring.length - EVENT_RING_MAX);
    }
  }

  private getOrCreate(userId: string): UserState {
    const existing = this.users.get(userId);
    if (existing) return existing;
    const created: UserState = { ring: [], latestSeq: 0, streams: new Set() };
    this.users.set(userId, created);
    return created;
  }
}
