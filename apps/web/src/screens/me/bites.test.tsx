import { describe, expect, it } from 'vitest';

import { checkinButtonState, checkinDisplayDay, checkinStripCells } from './BitesScreen';

describe('Bites check-in streak & strip mapping', () => {
  it.each([
    {
      streak: 0,
      checkedInToday: false,
      expectedN: 1,
      expectedStates: ['today', 'future', 'future', 'future', 'future', 'future', 'future'],
    },
    {
      streak: 4,
      checkedInToday: false,
      expectedN: 5,
      expectedStates: ['done', 'done', 'done', 'done', 'today', 'future', 'future'],
    },
    {
      streak: 5,
      checkedInToday: true,
      expectedN: 5,
      expectedStates: ['done', 'done', 'done', 'done', 'done', 'future', 'future'],
    },
    {
      streak: 7,
      checkedInToday: false,
      expectedN: 1,
      expectedStates: ['today', 'future', 'future', 'future', 'future', 'future', 'future'],
    },
    {
      streak: 7,
      checkedInToday: true,
      expectedN: 7,
      expectedStates: ['done', 'done', 'done', 'done', 'done', 'done', 'done'],
    },
  ])(
    'maps (streak=$streak, checkedInToday=$checkedInToday) to n=$expectedN',
    ({ streak, checkedInToday, expectedN, expectedStates }) => {
      expect(checkinDisplayDay(streak, checkedInToday)).toBe(expectedN);

      const cells = checkinStripCells(streak, checkedInToday);
      expect(cells).toHaveLength(7);
      expect(cells.map((c) => c.state)).toEqual(expectedStates);
      expect(cells.map((c) => c.bites)).toEqual([10, 10, 10, 10, 10, 10, 50]);
      expect(cells[expectedN - 1]?.label).toBe('今天');
    },
  );
});

describe('Bites check-in button state', () => {
  it('shows coral enabled CTA with nextCheckinBites when not checked in', () => {
    expect(checkinButtonState(false, 10, false)).toEqual({
      label: '簽到 +10',
      disabled: false,
      tone: 'coral',
    });
    expect(checkinButtonState(false, 50, false)).toEqual({
      label: '簽到 +50',
      disabled: false,
      tone: 'coral',
    });
  });

  it('disables the button while mutation is pending', () => {
    expect(checkinButtonState(false, 10, true)).toEqual({
      label: '簽到 +10',
      disabled: true,
      tone: 'coral',
    });
  });

  it('shows leaf disabled CTA after check-in', () => {
    expect(checkinButtonState(true, 0, false)).toEqual({
      label: '今天簽到了',
      disabled: true,
      tone: 'leaf',
    });
  });
});
