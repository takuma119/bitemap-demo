import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { StampsVisitOutput, VisitSummary } from '@bitemap/shared';

import { ArrivalView } from './MapArriveScreen';
import { StampDryView } from './StampDryScreen';
import { StampView } from './StampScreen';

const SUMMARY: VisitSummary = {
  visitId: 'visit-1',
  placeId: 'place-1',
  placeName: '拉麵職人',
  category: 'ramen',
  status: 'dwelling',
  arrivedAt: 1_000,
  dwellMs: 180_000,
  pressed: false,
  countedAt: null,
  method: null,
  nav: true,
  voidReason: null,
};

function visitOutput(overrides: Partial<StampsVisitOutput> = {}): StampsVisitOutput {
  return {
    ...SUMMARY,
    visitNumber: 1,
    firstVisit: true,
    distinctPlaces: 10,
    rewards: null,
    gear: null,
    comment: null,
    ...overrides,
  };
}

const noop = (): void => undefined;

describe('ArrivalView', () => {
  it('fills the arrival ring by the server instant against arrivedAt + dwellMs', () => {
    const { container } = render(
      <ArrivalView
        visit={SUMMARY}
        now={1_000 + 90_000}
        species="bun"
        onPress={noop}
        onSkip={noop}
        onSwitch={noop}
      />,
    );
    const fil = container.querySelector('.arr-ring .fil');
    expect(fil).not.toBeNull();
    expect(fil?.getAttribute('stroke-dashoffset')).toBe(
      (Math.PI * 52).toFixed(1), // circumference × (1 − 0.5)
    );
    expect(container.textContent).toContain('到了！拉麵職人');
    expect(container.textContent).toContain('待滿 3 分鐘，自動蓋章');
    expect(container.textContent).toContain('拉麵職人・到了');
  });
});

describe('StampView', () => {
  it('shows the strip with this first visit counted while it is still dwelling', () => {
    const { container } = render(
      <StampView
        visit={visitOutput({
          gear: {
            cuisine: 'ramen',
            count: 2,
            need: 3,
            hatItemId: 'hat-ramen',
            hatZh: '拉麵帽',
            unlocked: false,
          },
        })}
        now={1_000}
        onComment={noop}
        onNotify={noop}
      />,
    );
    expect(container.textContent).toContain('拉麵職人 · 08:00 · 第一次來');
    expect(container.textContent).toContain('墨水晾乾中');
    expect(container.textContent).toContain('第 11 家！拉麵 3/3 → 解鎖 拉麵帽');
  });

  it('hides the strip once the cuisine hat is unlocked', () => {
    const { container } = render(
      <StampView
        visit={visitOutput({
          status: 'counted',
          gear: {
            cuisine: 'ramen',
            count: 3,
            need: 3,
            hatItemId: 'hat-ramen',
            hatZh: '拉麵帽',
            unlocked: true,
          },
        })}
        now={1_000}
        onComment={noop}
        onNotify={noop}
      />,
    );
    expect(container.textContent).not.toContain('解鎖');
  });
});

describe('StampDryView', () => {
  it('shows the auto copy and both rewards for a first auto stamp', () => {
    const { container } = render(
      <StampDryView
        visit={visitOutput({
          status: 'counted',
          method: 'auto',
          rewards: { stampBites: 30, stampCapped: false, firstVisitBites: 20, xp: 50 },
        })}
        reducedMotion
        onDone={noop}
      />,
    );
    expect(container.textContent).toContain('印章乾了！');
    expect(container.textContent).toContain('待滿 3 分鐘，自動幫你蓋好了');
    expect(container.textContent).toContain('+30 Bites');
    expect(container.textContent).toContain('第一次來 +20');
    expect(container.querySelector('[data-testid="stamp-dry-add-photo"]')).not.toBeNull();
  });

  it('shows the place line for a manual stamp and omits a zero first-visit tag', () => {
    const { container } = render(
      <StampDryView
        visit={visitOutput({
          status: 'counted',
          method: 'manual',
          firstVisit: false,
          rewards: { stampBites: 30, stampCapped: false, firstVisitBites: 0, xp: 30 },
        })}
        reducedMotion
        onDone={noop}
      />,
    );
    expect(container.textContent).toContain('拉麵職人 · 已收進你的美食護照');
    expect(container.textContent).not.toContain('第一次來 +');
  });

  it('says the daily reward is used up when the stamp was capped', () => {
    const { container } = render(
      <StampDryView
        visit={visitOutput({
          status: 'counted',
          method: 'auto',
          rewards: { stampBites: 0, stampCapped: true, firstVisitBites: 0, xp: 0 },
        })}
        reducedMotion
        onDone={noop}
      />,
    );
    expect(container.textContent).toContain('今天的蓋章獎勵領完了');
    expect(container.textContent).not.toContain('+0 Bites');
  });
});
