import { describe, expect, it } from 'vitest';

import { declutterLabels, type MapLabelCandidate } from './declutter';

function candidate(overrides: Partial<MapLabelCandidate> & Pick<MapLabelCandidate, 'id'>) {
  return {
    x: 0,
    y: 0,
    width: 100,
    height: 30,
    open: true,
    score: 0,
    ...overrides,
  } satisfies MapLabelCandidate;
}

describe('declutterLabels', () => {
  it('places labels in the §16 priority order', () => {
    const labels = [
      candidate({ id: 'closed-high', x: 0, score: 9, open: false }),
      candidate({ id: 'open-low', x: 100, score: 5 }),
      candidate({ id: 'open-high', x: 200, score: 10 }),
      candidate({ id: 'bubble', x: 300, score: 1, open: false, hasBubble: true }),
      candidate({ id: 'selected', x: 400, score: 0, open: false, selected: true }),
    ];

    const placed = declutterLabels(labels, [], { maxLabels: 40 });

    expect(placed.map((label) => label.id)).toEqual([
      'selected',
      'bubble',
      'open-high',
      'open-low',
      'closed-high',
    ]);
  });

  it('breaks equal priority and score ties by id ascending', () => {
    const placed = declutterLabels(
      [
        candidate({ id: 'c', x: 0, score: 3 }),
        candidate({ id: 'a', x: 100, score: 3 }),
        candidate({ id: 'b', x: 200, score: 3 }),
      ],
      [],
    );

    expect(placed.map((label) => label.id)).toEqual(['a', 'b', 'c']);
  });

  it('keeps a label with 19.9% overlap and skips one with 20.1%', () => {
    const kept = declutterLabels(
      [candidate({ id: 'first', x: 0, score: 2 }), candidate({ id: 'second', x: 80.1, score: 1 })],
      [],
    );
    expect(kept.map((label) => label.id)).toEqual(['first', 'second']);

    const skipped = declutterLabels(
      [candidate({ id: 'first', x: 0, score: 2 }), candidate({ id: 'second', x: 79.9, score: 1 })],
      [],
    );
    expect(skipped.map((label) => label.id)).toEqual(['first']);
  });

  it('applies the same overlap boundary against bubbles', () => {
    const kept = declutterLabels(
      [candidate({ id: 'label', x: 0 })],
      [{ x: 80.1, y: 0, width: 100, height: 100 }],
    );
    expect(kept).toHaveLength(1);

    const skipped = declutterLabels(
      [candidate({ id: 'label', x: 0 })],
      [{ x: 79.9, y: 0, width: 100, height: 100 }],
    );
    expect(skipped).toHaveLength(0);
  });

  it('skips candidates with no area', () => {
    expect(declutterLabels([candidate({ id: 'flat', width: 0, height: 0 })]).length).toBe(0);
    expect(declutterLabels([candidate({ id: 'water', height: 0 })]).length).toBe(0);
  });

  it('caps non-overlapping labels at 40, highest priority first', () => {
    const labels = Array.from({ length: 100 }, (_, index) =>
      candidate({
        id: `p${String(index).padStart(3, '0')}`,
        x: index * 20,
        width: 10,
        height: 10,
      }),
    );

    const placed = declutterLabels(labels);

    expect(placed).toHaveLength(40);
    expect(placed.map((label) => label.id)).toEqual(labels.slice(0, 40).map((label) => label.id));
  });
});
