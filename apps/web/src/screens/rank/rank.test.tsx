import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  ColdStartBanner,
  RankBadge,
  buildRankSearch,
  formatPlaceSubtitle,
  formatRevisitPercent,
  parseRankSearch,
  type RankBoard,
  type RankChipFilter,
} from './RankScreen';

describe('RankScreen helpers (WP5.7)', () => {
  it('formats revisit rate as rounded integer percent (0.855 -> 86%)', () => {
    expect(formatRevisitPercent(0.855)).toBe(86);
    expect(formatRevisitPercent(0.91)).toBe(91);
    expect(formatRevisitPercent(0.734)).toBe(73);
    expect(
      formatPlaceSubtitle(
        {
          revisitRate: 0.855,
          visitors: 52,
          rating: 4.5,
          ratingCount: 812,
          category: 'ramen',
        },
        'revisit',
      ),
    ).toBe('再訪 86%（52 人）· 拉麵');
  });

  it('formats cold-mode subtitle with rating and rating count', () => {
    expect(
      formatPlaceSubtitle(
        {
          revisitRate: null,
          visitors: 3,
          rating: 4.5,
          ratingCount: 812,
          category: 'bento',
        },
        'cold',
      ),
    ).toBe('評分 4.5（812 則）· 便當');
  });

  it('renders medal classes for ranks 1-3 and plain number for rank 4+', () => {
    const { container } = render(
      <div>
        <RankBadge rank={1} />
        <RankBadge rank={2} />
        <RankBadge rank={3} />
        <RankBadge rank={4} />
      </div>,
    );
    const badges = container.querySelectorAll('b');
    expect(badges).toHaveLength(4);
    expect(badges[0]?.className).toBe('medal m1');
    expect(badges[1]?.className).toBe('medal m2');
    expect(badges[2]?.className).toBe('medal m3');
    expect(badges[3]?.className).toBe('');
    expect(badges[3]?.textContent).toBe('4');
  });

  it('shows cold banner only in cold mode', () => {
    const { rerender } = render(<ColdStartBanner mode="revisit" />);
    expect(screen.queryByText('BiteMap 資料累積中 · 先參考評分')).toBeNull();

    rerender(<ColdStartBanner mode="cold" />);
    expect(screen.getByText('BiteMap 資料累積中 · 先參考評分')).toBeTruthy();
  });

  it('round-trips board and filter URL query state', () => {
    const boards: readonly RankBoard[] = ['place', 'people'];
    const filters: readonly RankChipFilter[] = ['hot', 'solo', 'under150', 'late'];
    for (const board of boards) {
      for (const filter of filters) {
        const search = buildRankSearch(board, filter);
        expect(parseRankSearch(search)).toEqual({ board, filter });
      }
    }
    expect(parseRankSearch('')).toEqual({ board: 'place', filter: 'hot' });
    expect(parseRankSearch('?board=unknown&filter=bogus')).toEqual({
      board: 'place',
      filter: 'hot',
    });
  });
});
