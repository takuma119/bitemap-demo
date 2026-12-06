/**
 * `rules.md` §16 map label decluttering: greedy screen-space placement with a
 * strict priority order. Coordinates and sizes are CSS pixels in the map's
 * viewport; the caller projects lng/lat and supplies boxes.
 *
 * Priority: selected > has bubble > open (higher score first) > closed (higher
 * score first) > id ascending. A candidate is skipped when it overlaps an
 * already-placed label or any bubble by more than `maxOverlapRatio` of its own
 * area. Creatures are not obstacles and are never hidden here.
 */
import { MAP_LABEL_MAX, MAP_LABEL_MAX_OVERLAP_PCT } from './constants';

/** One label the map wants to draw. */
export interface MapLabelCandidate {
  id: string;
  /** Left edge of the label box. */
  x: number;
  /** Top edge of the label box. */
  y: number;
  width: number;
  height: number;
  selected?: boolean;
  hasBubble?: boolean;
  open: boolean;
  score: number;
}

/** A rectangle the labels must not cover (a stall bubble). */
export interface MapBubbleObstacle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DeclutterOptions {
  /** Maximum number of labels returned. */
  maxLabels?: number;
  /** Overlap fraction in [0, 1] above which a candidate is skipped. */
  maxOverlapRatio?: number;
}

function priority(candidate: MapLabelCandidate): number {
  if (candidate.selected === true) return 0;
  if (candidate.hasBubble === true) return 1;
  return candidate.open ? 2 : 3;
}

function byPriority(a: MapLabelCandidate, b: MapLabelCandidate): number {
  const rank = priority(a) - priority(b);
  if (rank !== 0) return rank;
  if (a.score !== b.score) return b.score - a.score;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

function intersectionArea(
  a: Pick<MapLabelCandidate, 'x' | 'y' | 'width' | 'height'>,
  b: MapBubbleObstacle,
): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * Greedy placement. Returns the accepted candidates in priority order, capped
 * at `maxLabels` (default `MAP_LABEL_MAX`). The input array is not mutated.
 */
export function declutterLabels(
  candidates: readonly MapLabelCandidate[],
  bubbles: readonly MapBubbleObstacle[] = [],
  opts: DeclutterOptions = {},
): MapLabelCandidate[] {
  const maxLabels = opts.maxLabels ?? MAP_LABEL_MAX;
  const maxOverlapRatio = opts.maxOverlapRatio ?? MAP_LABEL_MAX_OVERLAP_PCT / 100;
  const ordered = [...candidates].sort(byPriority);
  const placed: MapLabelCandidate[] = [];

  for (const candidate of ordered) {
    if (placed.length >= maxLabels) break;
    const area = candidate.width * candidate.height;
    if (area <= 0) continue;
    const blocked =
      placed.some((other) => intersectionArea(candidate, other) / area > maxOverlapRatio) ||
      bubbles.some((bubble) => intersectionArea(candidate, bubble) / area > maxOverlapRatio);
    if (!blocked) placed.push(candidate);
  }

  return placed;
}
