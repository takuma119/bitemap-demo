/**
 * Pure deck-gesture maths (§8.4, design.md §8): the visual of a drag and what
 * releasing it means. The screen only applies the numbers; mouse and touch
 * share this one path.
 */
import {
  DECK_FLY_DEG,
  DECK_FLY_MS,
  DECK_FLY_PX,
  DECK_FLY_X_PX,
  DECK_HINT_PX,
  DECK_ROT_DIV,
  DECK_SNAP_MS,
} from '@bitemap/shared';

export type DeckHint = 'like' | 'nope' | null;

export interface DragVisual {
  /** Rotation while the card follows the pointer. */
  rotateDeg: number;
  /** Which hint label lights, if either. */
  hint: DeckHint;
  /** 想吃/不想吃 stamp opacity for this side (0–1). */
  stampOpacity: number;
}

/** What the dragged card looks like at horizontal offset `dx`. */
export function dragVisual(dx: number): DragVisual {
  const distance = Math.abs(dx);
  return {
    rotateDeg: dx / DECK_ROT_DIV,
    hint: dx > DECK_HINT_PX ? 'like' : dx < -DECK_HINT_PX ? 'nope' : null,
    stampOpacity: Math.min(1, distance / DECK_FLY_PX),
  };
}

export type DeckRelease =
  | { kind: 'fly'; liked: boolean; x: number; rotateDeg: number; ms: number }
  | { kind: 'snap'; ms: number };

/** What releasing at `dx` does: fly off past the line, else snap back. */
export function release(dx: number, reducedMotion: boolean): DeckRelease {
  if (Math.abs(dx) > DECK_FLY_PX) {
    const sign = dx > 0 ? 1 : -1;
    return {
      kind: 'fly',
      liked: sign > 0,
      x: sign * DECK_FLY_X_PX,
      rotateDeg: reducedMotion ? 0 : sign * DECK_FLY_DEG,
      ms: DECK_FLY_MS,
    };
  }
  return { kind: 'snap', ms: DECK_SNAP_MS };
}
