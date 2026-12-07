/**
 * In-process mock world driver (`rules.md` §20.3, WP3.9). This module is the
 * STUB the acceptance tests are written against: `start`, `stop` and `tick`
 * throw until the implementer replaces the bodies. The shapes below are the
 * binding interface from the WP3.9 brief.
 */
import type { Clock } from '@bitemap/shared';

import type { DbHandle } from '../../db';
import type { PresenceStore } from '../../presence/store';
import type { EventHub } from '../../realtime/hub';
import type { deriveAppKeys } from '../../secrets';

export interface MockDriverOptions {
  h: DbHandle;
  clock: Clock;
  hub: EventHub;
  presence: PresenceStore;
  keys: ReturnType<typeof deriveAppKeys>;
  mockWorld: boolean;
  /** Defaults to `MOCK_DRIVER_SEED`. */
  seed?: number;
}

export interface MockDriver {
  /** True after `start()` while the mock world is on. */
  readonly running: boolean;
  /** Backfills past fixes, then ticks every `MOCK_TICK_MS` (unref'd). */
  start(): void;
  /** Clears the interval; idempotent. */
  stop(): void;
  /** One step at `clock.now()`. */
  tick(): Promise<void>;
}

/** Stub: the implementer fills in the driver without editing the tests. */
export function createMockDriver(options: MockDriverOptions): MockDriver {
  void options;
  return {
    running: false,
    start(): void {
      throw new Error('not implemented: WP3.9');
    },
    stop(): void {
      throw new Error('not implemented: WP3.9');
    },
    tick(): Promise<void> {
      throw new Error('not implemented: WP3.9');
    },
  };
}
