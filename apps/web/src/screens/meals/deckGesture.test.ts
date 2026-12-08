/** Deck gesture boundaries (§8.4): hint above 45 px, fly above 90 px. */
import { describe, expect, it } from 'vitest';

import { DECK_FLY_MS, DECK_FLY_X_PX, DECK_ROT_DIV, DECK_SNAP_MS } from '@bitemap/shared';

import { dragVisual, release } from './deckGesture';

const BOUNDARIES = [44, 45, 46, 89, 90, 91] as const;

describe('dragVisual', () => {
  for (const distance of BOUNDARIES) {
    for (const sign of [1, -1] as const) {
      it(`lights the hint above ${DECK_FLY_MS} for ${sign * distance}`, () => {
        const visual = dragVisual(sign * distance);
        expect(visual.hint).toBe(distance > 45 ? (sign > 0 ? 'like' : 'nope') : null);
        expect(visual.rotateDeg).toBe((sign * distance) / DECK_ROT_DIV);
        expect(visual.stampOpacity).toBe(Math.min(1, distance / 90));
      });
    }
  }

  it('maps offsets to rotation and stamp opacity', () => {
    expect(dragVisual(0)).toEqual({ rotateDeg: 0, hint: null, stampOpacity: 0 });
    expect(dragVisual(45).stampOpacity).toBe(0.5);
    expect(dragVisual(-45).stampOpacity).toBe(0.5);
    expect(dragVisual(180).stampOpacity).toBe(1);
    expect(dragVisual(-180).stampOpacity).toBe(1);
    expect(dragVisual(160).rotateDeg).toBe(10);
    expect(dragVisual(-160).rotateDeg).toBe(-10);
  });
});

describe('release', () => {
  for (const distance of BOUNDARIES) {
    for (const sign of [1, -1] as const) {
      const dx = sign * distance;
      it(`snaps at ${dx} and flies above ${DECK_FLY_X_PX}`, () => {
        const result = release(dx, false);
        if (distance <= 90) {
          expect(result).toEqual({ kind: 'snap', ms: DECK_SNAP_MS });
          return;
        }
        expect(result).toEqual({
          kind: 'fly',
          liked: sign > 0,
          x: sign * DECK_FLY_X_PX,
          rotateDeg: sign * 22,
          ms: DECK_FLY_MS,
        });
      });
    }
  }

  it('keeps the horizontal direction but drops rotation for reduced motion', () => {
    expect(release(120, true)).toEqual({
      kind: 'fly',
      liked: true,
      x: DECK_FLY_X_PX,
      rotateDeg: 0,
      ms: DECK_FLY_MS,
    });
    expect(release(-120, true)).toEqual({
      kind: 'fly',
      liked: false,
      x: -DECK_FLY_X_PX,
      rotateDeg: 0,
      ms: DECK_FLY_MS,
    });
  });
});
