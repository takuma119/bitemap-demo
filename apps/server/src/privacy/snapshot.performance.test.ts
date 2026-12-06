/**
 * `presence.snapshot` must stay cheap: 500 live subjects plus the viewer
 * assemble and evaluate in well under a frame budget on this VM.
 */
import {
  DAY_MS,
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiTimeAt,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile } from '../db/test-fixtures';
import { PresenceStore } from '../presence/store';
import { buildSnapshot, loadViewer } from './assemble';

const NOW = taipeiTimeAt('2026-12-07', 12 * 60);
const GATE = { lat: 24.957228, lng: 121.240428 };
const KEYS = {
  alias: Buffer.alloc(32, 0x11),
  ghost: Buffer.alloc(32, 0x22),
  jitter: Buffer.alloc(32, 0x33),
};

const handles: DbHandle[] = [];

afterEach(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

describe('presence.snapshot performance', () => {
  it('assembles 500 subjects plus the viewer in under 100 ms (median of 5)', () => {
    const h = createTestDb();
    handles.push(h);
    const clock = createFakeClock(NOW);
    const presence = new PresenceStore({ clock });
    const ids = createIdFactory(fixedClock(NOW), mulberry32(0x5a11));

    const subjectIds: string[] = [];
    for (let index = 0; index < 500; index += 1) {
      const userId = ids.next();
      createUserWithProfile(h.sqlite, { id: userId, created_at: NOW - 2 * DAY_MS });
      subjectIds.push(userId);
    }
    const viewerId = ids.next();
    createUserWithProfile(h.sqlite, { id: viewerId, created_at: NOW - 2 * DAY_MS });

    const fixAt = NOW - 11 * 60_000;
    for (const [index, userId] of subjectIds.entries()) {
      // A busy cluster around the gate, spread over a few res-9 cells.
      const offset = (index % 10) * 0.0006;
      presence.record(
        userId,
        {
          lat: GATE.lat + offset * 0.5,
          lng: GATE.lng + offset,
          accuracy: 10,
          heading: null,
          speed: null,
          at: fixAt,
          spoofed: false,
        },
        fixAt,
      );
    }
    presence.record(
      viewerId,
      {
        lat: GATE.lat,
        lng: GATE.lng,
        accuracy: 10,
        heading: null,
        speed: null,
        at: NOW,
        spoofed: false,
      },
      NOW,
    );

    const viewer = loadViewer(h, presence, viewerId, NOW);
    const input = {
      h,
      presence,
      viewer,
      now: NOW,
      keys: KEYS,
      bbox: {
        west: GATE.lng - 0.02,
        south: GATE.lat - 0.02,
        east: GATE.lng + 0.02,
        north: GATE.lat + 0.02,
      },
    } satisfies Parameters<typeof buildSnapshot>[0];

    // One warm-up so module/JIT costs do not count.
    buildSnapshot(input);

    const samples: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const start = performance.now();
      buildSnapshot(input);
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    const median = samples[2] ?? Number.POSITIVE_INFINITY;
    expect(median).toBeLessThan(100);
  });
});
