import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import { COMMENT_MAX_CHARS, type StampsVisitOutput, type VisitSummary } from '@bitemap/shared';

import { resetSessionCacheForTest, setSessionState } from '../../app/useSession';
import { TRPCProvider } from '../../lib/trpc';
import { ArrivalView } from './MapArriveScreen';
import { StampDryScreen, StampDryView } from './StampDryScreen';
import { StampView } from './StampScreen';
import { stampQuickChips } from './stampQuickChips';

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

describe('stamp quick-phrase chips', () => {
  it('keys phrases by cuisine and keeps every one within COMMENT_MAX_CHARS', () => {
    expect(stampQuickChips('ramen')).toContain('湯頭超濃，一個人吃也不尷尬！');
    expect(stampQuickChips('bento')).toContain('配菜豐富，學生價吃超飽！');
    expect(stampQuickChips('curry')).toContain('香料味很濃，加飯超滿足！');
    expect(stampQuickChips('dessert')).toContain('甜度剛好，飯後必吃！');
    // 麵食、早餐 and unknown cuisines share the everyday list.
    expect(stampQuickChips('noodles')).toEqual(stampQuickChips('breakfast'));
    expect(stampQuickChips('snack')).toEqual(stampQuickChips('breakfast'));

    for (const category of ['ramen', 'bento', 'curry', 'dessert', 'noodles', 'snack', 'coffee']) {
      const chips = stampQuickChips(category);
      expect(chips.length).toBeGreaterThanOrEqual(3);
      expect(chips.length).toBeLessThanOrEqual(4);
      for (const chip of chips) expect(chip.length).toBeLessThanOrEqual(COMMENT_MAX_CHARS);
    }
  });
});

describe('StampDryView 1-liner review', () => {
  it('offers ramen quick phrases, fills the field on a tap and submits the comment', () => {
    const onComment = vi.fn<(text: string) => void>();
    render(
      <StampDryView
        visit={visitOutput({ status: 'counted', method: 'auto' })}
        reducedMotion
        onDone={noop}
        onComment={onComment}
      />,
    );

    const chips = screen.getAllByTestId('stamp-dry-chip');
    expect(chips.length).toBeGreaterThanOrEqual(3);
    expect(chips.some((chip) => chip.textContent === '湯頭超濃，一個人吃也不尷尬！')).toBe(true);

    const input = screen.getByTestId<HTMLInputElement>('stamp-dry-comment-input');
    expect(input.placeholder).toBe('留一句真實心得（+5 XP）');
    expect(input.maxLength).toBe(COMMENT_MAX_CHARS);
    const send = screen.getByTestId<HTMLButtonElement>('stamp-dry-comment-send');
    expect(send.disabled).toBe(true);

    // A tap fills the field…
    fireEvent.click(screen.getByText('湯頭超濃，一個人吃也不尷尬！'));
    expect(input.value).toBe('湯頭超濃，一個人吃也不尷尬！');
    expect(send.disabled).toBe(false);

    // …and free keyboard editing stays open on top of it.
    fireEvent.change(input, { target: { value: '自己打的心得' } });
    expect(input.value).toBe('自己打的心得');

    fireEvent.click(send);
    expect(onComment).toHaveBeenCalledWith('自己打的心得');
  });

  it('hides the review once the visit already has a comment', () => {
    render(
      <StampDryView
        visit={visitOutput({ status: 'counted', method: 'auto', comment: '好吃' })}
        reducedMotion
        onDone={noop}
        onComment={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('stamp-dry-review')).toBeNull();
  });
});

describe('StampDryScreen comment submission', () => {
  const VISIT_ID = '01900000-0000-7000-8000-000000000001';
  const USER_ID = '01900000-0000-7000-8000-0000000000aa';
  let commentCalls: Array<{ visitId: string; text: string }>;
  let queryClient: QueryClient;
  let trpcClient: ReturnType<typeof createTRPCClient<AppRouter>>;

  beforeEach(() => {
    commentCalls = [];
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const link: TRPCLink<AppRouter> = () => (opts) =>
      observable<{ result: { data: unknown } }>((observer) => {
        if (opts.op.path === 'stamps.visit') {
          observer.next({
            result: { data: visitOutput({ visitId: VISIT_ID, status: 'counted', method: 'auto' }) },
          });
          observer.complete();
          return;
        }
        if (opts.op.path === 'stamps.comment') {
          commentCalls.push(opts.op.input as { visitId: string; text: string });
          observer.next({ result: { data: { bites: 5, xp: 5 } } });
          observer.complete();
          return;
        }
        observer.next({ result: { data: undefined } });
        observer.complete();
      });
    trpcClient = createTRPCClient<AppRouter>({ links: [link] });
    resetSessionCacheForTest();
    setSessionState({ userId: USER_ID, role: 'user', onboardingDone: true });
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              result: { data: { userId: USER_ID, role: 'user', onboardingDone: true } },
            }),
        }),
      ),
    );
  });

  afterEach(() => {
    queryClient.clear();
    vi.unstubAllGlobals();
    resetSessionCacheForTest();
  });

  it('sends the tapped phrase through stamps.comment and confirms the +5 XP', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
          <MemoryRouter initialEntries={[`/stamp-dry?visit=${VISIT_ID}`]}>
            <StampDryScreen />
          </MemoryRouter>
        </TRPCProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByText('湯頭超濃，一個人吃也不尷尬！'));
    fireEvent.click(screen.getByTestId('stamp-dry-comment-send'));

    await waitFor(() => expect(commentCalls).toHaveLength(1), { timeout: 5000 });
    expect(commentCalls[0]).toEqual({ visitId: VISIT_ID, text: '湯頭超濃，一個人吃也不尷尬！' });
    expect(await screen.findByText('已送出心得 +5 XP')).toBeInTheDocument();
  });
});
