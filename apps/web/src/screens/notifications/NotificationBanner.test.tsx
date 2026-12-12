// Component tests for the floating banner. This file is NOT named
// `NotificationToast.test.tsx`: tsc and eslint's project service drop a `.tsx`
// whenever a same-base-name `.ts` exists, and `NotificationToast.test.ts` holds
// the committed `shouldToastNotification` tests.
import { readFileSync } from 'node:fs';

import type { NotificationItem } from '@bitemap/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { playSfx } from '../../lib/audio';
import { emitNotificationArrived } from '../../lib/notification-events';
import { TOAST_MS, NotificationToast } from './NotificationToast';

const mockNavigate = vi.fn();

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../../lib/audio', () => ({
  playSfx: vi.fn(),
}));

function makeItem(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: '01950000-0000-7000-8000-000000000001',
    kind: 'message.dm',
    refType: 'user',
    refId: 'u-2',
    title: '害羞的蛋餅',
    body: '好呀！我也想吃拉麵～校門口見！',
    createdAt: 0,
    readAt: null,
    href: '/dm?u=u-2',
    ...overrides,
  };
}

function renderToast(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <NotificationToast />
    </MemoryRouter>,
  );
}

function arrive(item: NotificationItem) {
  act(() => emitNotificationArrived(item));
}

describe('NotificationToast banner', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    vi.mocked(playSfx).mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays up for 5.5 seconds', () => {
    expect(TOAST_MS).toBe(5_500);
  });

  it('renders the bold title, the one-line body preview and the 查看 pill', () => {
    renderToast();
    arrive(makeItem());

    const banner = screen.getByRole('status');
    expect(banner).toHaveAttribute('aria-live', 'polite');
    expect(banner).toHaveClass('bm-notif-toast');

    const title = screen.getByText('害羞的蛋餅');
    expect(title.tagName).toBe('B');
    expect(title).toHaveClass('bm-notif-banner-title');

    const body = screen.getByText('好呀！我也想吃拉麵～校門口見！');
    expect(body.tagName).toBe('SMALL');
    expect(body).toHaveClass('bm-notif-banner-body');

    expect(screen.getByText('查看 ›')).toBeInTheDocument();
    expect(playSfx).toHaveBeenCalledWith('notify');
  });

  it('omits the body preview when the notification has no body', () => {
    renderToast();
    arrive(makeItem({ kind: 'friend.accepted', body: '', title: '好友通過' }));

    expect(screen.getByText('好友通過')).toBeInTheDocument();
    expect(document.querySelector('.bm-notif-banner-body')).toBeNull();
    expect(screen.getByText('查看 ›')).toBeInTheDocument();
  });

  it('navigates to the sanitized href and dismisses when tapped', () => {
    renderToast();
    arrive(makeItem({ href: '/meal?id=m-1' }));

    fireEvent.click(screen.getByRole('status'));

    expect(mockNavigate).toHaveBeenCalledWith('/meal?id=m-1');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('never navigates off-origin: an unsafe href is sanitized to /', () => {
    renderToast();
    arrive(makeItem({ href: '//evil.example/x' }));

    fireEvent.click(screen.getByRole('status'));

    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('auto-dismisses exactly at 5,500 ms and not before', () => {
    vi.useFakeTimers();
    renderToast();
    arrive(makeItem());

    act(() => void vi.advanceTimersByTime(TOAST_MS - 1));
    expect(screen.queryByRole('status')).not.toBeNull();

    act(() => void vi.advanceTimersByTime(1));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('suppresses notifications the current screen already shows', () => {
    renderToast('/notifications');
    arrive(makeItem());

    expect(screen.queryByRole('status')).toBeNull();
    expect(playSfx).not.toHaveBeenCalled();
  });

  it('suppresses a notification whose href equals the current URL', () => {
    renderToast('/meal?id=m-1');
    arrive(makeItem({ refType: 'meal', refId: 'm-1', href: '/meal?id=m-1' }));

    expect(screen.queryByRole('status')).toBeNull();
    expect(playSfx).not.toHaveBeenCalled();
  });

  it('is a floating safe-area banner with its own slide-down entrance', () => {
    const css = readFileSync('apps/web/src/screens/notifications/NotificationToast.css', 'utf8');
    const rule = css.slice(
      css.indexOf('.bm-app .bm-notif-banner.bm-notif-toast {'),
      css.indexOf('}', css.indexOf('.bm-app .bm-notif-banner.bm-notif-toast {')),
    );

    expect(rule).toContain('position: fixed');
    expect(rule).toContain('top: calc(env(safe-area-inset-top, 0px) + 10px)');
    expect(rule).toContain('left: 50%');
    expect(rule).toContain('transform: translateX(-50%)');
    expect(rule).toContain('width: calc(100% - 24px)');
    expect(rule).toContain('max-width: 420px');
    expect(rule).toContain('z-index: 900');
    expect(rule).toContain('background: var(--c-card)');
    expect(rule).toContain('border: 1px solid var(--c-line)');
    expect(rule).toContain('border-radius: 18px');
    expect(rule).toContain('padding: 12px 14px');
    expect(rule).toContain('animation: bm-notif-banner-in');
    expect(rule).toContain('align-items: center');
    expect(rule).toContain('gap: 11px');

    expect(css).toContain('@keyframes bm-notif-banner-in');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none;/);
  });

  it('picks a badge glyph per notification kind', () => {
    renderToast();
    arrive(makeItem({ kind: 'meal.invite', title: '新飯局邀請', body: '阿哲邀你去吃拉麵' }));

    const banner = screen.getByRole('status');
    expect(banner).toHaveAttribute('data-kind', 'meal.invite');
    expect(banner.querySelector('.bm-notif-banner-icon')).toHaveClass('is-meal');
    expect(banner.querySelector('.bm-notif-banner-icon svg')).not.toBeNull();

    arrive(makeItem({ kind: 'friend.request', title: '好友邀請', body: '小美想加你好友' }));
    expect(screen.getByRole('status').querySelector('.bm-notif-banner-icon')).toHaveClass(
      'is-social',
    );
  });
});
