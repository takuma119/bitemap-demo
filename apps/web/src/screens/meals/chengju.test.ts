// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CHENGJU_MISSED_WINDOW_MS,
  getPendingChengju,
  markChengjuSeen,
  pickMissedChengju,
  resetChengjuQueueForTests,
} from '../../lib/chengjuQueue';
import { eventHandlers } from '../../lib/events';
import { CHENGJU_SEAT_RADIUS, renderChengjuImage, seatPositions } from './chengjuImage';

describe('chengju seat layout', () => {
  it.each([2, 3, 4, 5, 6])('matches the polar formula for n=%i', (n) => {
    const positions = seatPositions(n, CHENGJU_SEAT_RADIUS);
    expect(positions).toHaveLength(n);
    for (let i = 0; i < n; i += 1) {
      const expectedAngle = -90 + (i * 360) / n;
      const rad = (expectedAngle * Math.PI) / 180;
      const expectedX = Math.cos(rad) * CHENGJU_SEAT_RADIUS;
      const expectedY = Math.sin(rad) * CHENGJU_SEAT_RADIUS;
      expect(positions[i]?.angleDeg).toBeCloseTo(expectedAngle, 6);
      expect(positions[i]?.x).toBeCloseTo(expectedX, 6);
      expect(positions[i]?.y).toBeCloseTo(expectedY, 6);
    }
  });

  it('caps seats at 6', () => {
    expect(seatPositions(8)).toHaveLength(6);
  });
});

describe('meal.chengju event handler', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetChengjuQueueForTests();
  });

  afterEach(() => {
    window.localStorage.clear();
    resetChengjuQueueForTests();
  });

  function makeClient(viewerId: string): QueryClient {
    const qc = new QueryClient();
    qc.setQueryData([['auth', 'session']], { signedIn: true, userId: viewerId });
    return qc;
  }

  it('enqueues when viewer is arrived and meal is unseen, and invalidates meals.get', () => {
    const qc = makeClient('u-me');
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    qc.setQueryData([['meals', 'get'], { input: { id: 'meal-1' } }], { id: 'meal-1' });

    eventHandlers['meal.chengju'](qc, {
      type: 'meal.chengju',
      mealId: 'meal-1',
      arrivedMemberKeys: ['u:u-me', 'u:u-other'],
    });

    expect(getPendingChengju()).toBe('meal-1');
    expect(invalidateSpy).toHaveBeenCalled();
  });

  it('does not enqueue when viewer is not in arrivedMemberKeys', () => {
    const qc = makeClient('u-me');

    eventHandlers['meal.chengju'](qc, {
      type: 'meal.chengju',
      mealId: 'meal-2',
      arrivedMemberKeys: ['u:u-other', 'ref:abc'],
    });

    expect(getPendingChengju()).toBeNull();
  });

  it('does not enqueue when meal is already marked seen', () => {
    const qc = makeClient('u-me');
    markChengjuSeen('meal-3');

    eventHandlers['meal.chengju'](qc, {
      type: 'meal.chengju',
      mealId: 'meal-3',
      arrivedMemberKeys: ['u:u-me', 'u:u-other'],
    });

    expect(getPendingChengju()).toBeNull();
  });
});

describe('pickMissedChengju', () => {
  const NOW = 1_800_000_000_000;

  it('picks the newest unseen done meal where I arrived within 24 h', () => {
    const seen = new Set<string>(['seen-newest']);
    const result = pickMissedChengju(
      [
        {
          id: 'too-old',
          state: 'done',
          meetAt: NOW - CHENGJU_MISSED_WINDOW_MS - 1,
          myArrivedAt: NOW - CHENGJU_MISSED_WINDOW_MS,
        },
        {
          id: 'not-arrived',
          state: 'done',
          meetAt: NOW - 1_000,
          myArrivedAt: null,
        },
        {
          id: 'still-decided',
          state: 'decided',
          meetAt: NOW - 1_000,
          myArrivedAt: NOW - 500,
        },
        {
          id: 'seen-newest',
          state: 'done',
          meetAt: NOW - 500,
          myArrivedAt: NOW - 400,
        },
        {
          id: 'older-valid',
          state: 'done',
          meetAt: NOW - 60_000,
          myArrivedAt: NOW - 59_000,
        },
        {
          id: 'newest-valid',
          state: 'done',
          meetAt: NOW - 10_000,
          myArrivedAt: NOW - 9_000,
        },
      ],
      NOW,
      (id) => seen.has(id),
    );
    expect(result).toBe('newest-valid');
  });

  it('returns null when no meal qualifies', () => {
    expect(
      pickMissedChengju(
        [
          {
            id: 'old',
            state: 'done',
            meetAt: NOW - CHENGJU_MISSED_WINDOW_MS - 100,
            myArrivedAt: NOW - CHENGJU_MISSED_WINDOW_MS,
          },
        ],
        NOW,
        () => false,
      ),
    ).toBeNull();
  });
});

describe('renderChengjuImage', () => {
  it('returns a non-empty PNG blob without calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const fakeCtx = {
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      drawImage: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      textAlign: 'center',
      font: '',
    };

    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(fakeCtx as unknown as CanvasRenderingContext2D);

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((cb) => cb(new Blob([pngBytes], { type: 'image/png' })));

    // Prevent jsdom Image from hanging without firing onload/onerror.
    const OriginalImage = globalThis.Image;
    class InstantImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', InstantImage);

    try {
      const blob = await renderChengjuImage({
        placeName: '拉麵職人',
        meetAt: Date.UTC(2026, 11, 8, 4, 0, 0),
        seats: [
          { name: '小晴', species: 'pig', colour: 'orig' },
          { name: '阿哲', species: 'taro', colour: 'orig' },
        ],
      });

      expect(blob.type).toBe('image/png');
      expect(blob.size).toBeGreaterThan(0);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('Image', OriginalImage);
      getContextSpy.mockRestore();
      toBlobSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });
});
