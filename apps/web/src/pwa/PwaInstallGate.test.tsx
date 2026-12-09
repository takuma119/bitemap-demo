import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  resetInstallStateForTest,
  setDeferredInstallPromptForTest,
  type BeforeInstallPromptEvent,
} from './install';
import { detectPwaPlatform, PwaInstallGate, shouldShowPwaGate } from './PwaInstallGate';

const IOS_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

interface FakeWinOptions {
  hostname?: string;
  search?: string;
  standalone?: boolean;
  ua?: string;
  platform?: string;
  maxTouchPoints?: number;
  parityDataset?: boolean;
}

function fakeWin(options: FakeWinOptions = {}): Window {
  const {
    hostname = 'localhost',
    search = '',
    standalone = false,
    ua = DESKTOP_UA,
    platform = 'MacIntel',
    maxTouchPoints = 0,
    parityDataset = false,
  } = options;
  return {
    location: { hostname, search },
    matchMedia: () => ({ matches: standalone }) as MediaQueryList,
    navigator: {
      userAgent: ua,
      platform,
      maxTouchPoints,
      standalone,
    } as Navigator & { standalone?: boolean },
    document: {
      documentElement: { dataset: parityDataset ? { parity: '1' } : {} },
    },
  } as unknown as Window;
}

function makePromptEvent(): BeforeInstallPromptEvent {
  const ev = new Event('beforeinstallprompt') as BeforeInstallPromptEvent;
  ev.prompt = vi.fn(() => Promise.resolve());
  ev.userChoice = Promise.resolve({ outcome: 'accepted' });
  return ev;
}

describe('shouldShowPwaGate', () => {
  it('returns true on the production host when not standalone', () => {
    expect(shouldShowPwaGate(fakeWin({ hostname: 'bitemap.balford.app' }))).toBe(true);
  });

  it('returns false on the production host when standalone', () => {
    expect(shouldShowPwaGate(fakeWin({ hostname: 'bitemap.balford.app', standalone: true }))).toBe(
      false,
    );
  });

  it('returns false on localhost and the loopback IP by default', () => {
    expect(shouldShowPwaGate(fakeWin({ hostname: 'localhost' }))).toBe(false);
    expect(shouldShowPwaGate(fakeWin({ hostname: '127.0.0.1' }))).toBe(false);
  });

  it('returns true with ?pwa_gate=1 and false with ?pwa_gate=0', () => {
    expect(shouldShowPwaGate(fakeWin({ hostname: 'localhost', search: '?pwa_gate=1' }))).toBe(true);
    expect(
      shouldShowPwaGate(fakeWin({ hostname: 'bitemap.balford.app', search: '?pwa_gate=0' })),
    ).toBe(false);
  });

  it('returns false under parity mode (param or dataset), even with pwa_gate=1', () => {
    expect(
      shouldShowPwaGate(fakeWin({ hostname: 'localhost', search: '?parity=1&pwa_gate=1' })),
    ).toBe(false);
    expect(
      shouldShowPwaGate(fakeWin({ hostname: 'bitemap.balford.app', parityDataset: true })),
    ).toBe(false);
  });

  it('returns false for an undefined window', () => {
    expect(shouldShowPwaGate(undefined)).toBe(false);
    expect(shouldShowPwaGate()).toBe(false);
  });
});

describe('detectPwaPlatform', () => {
  it('detects iOS Safari, in-app browsers, Android and desktop', () => {
    expect(detectPwaPlatform(fakeWin({ ua: IOS_SAFARI_UA }))).toBe('ios-safari');
    expect(detectPwaPlatform(fakeWin({ ua: `${IOS_SAFARI_UA} Line/14.0.0` }))).toBe('ios-inapp');
    expect(
      detectPwaPlatform(
        fakeWin({ ua: IOS_SAFARI_UA.replace('Safari/604.1', 'CriOS/124.0 Mobile/15E148') }),
      ),
    ).toBe('ios-inapp');
    expect(detectPwaPlatform(fakeWin({ ua: ANDROID_UA }))).toBe('android');
    expect(detectPwaPlatform(fakeWin({ ua: DESKTOP_UA }))).toBe('desktop');
  });

  it('detects iPadOS via MacIntel with touch points', () => {
    expect(
      detectPwaPlatform(fakeWin({ ua: DESKTOP_UA, platform: 'MacIntel', maxTouchPoints: 5 })),
    ).toBe('ios-safari');
    expect(
      detectPwaPlatform(fakeWin({ ua: DESKTOP_UA, platform: 'MacIntel', maxTouchPoints: 0 })),
    ).toBe('desktop');
  });

  it('honors the ?pwa_platform= override and ignores unknown values', () => {
    expect(detectPwaPlatform(fakeWin({ ua: DESKTOP_UA, search: '?pwa_platform=android' }))).toBe(
      'android',
    );
    expect(detectPwaPlatform(fakeWin({ ua: ANDROID_UA, search: '?pwa_platform=bogus' }))).toBe(
      'android',
    );
  });

  it('returns desktop for an undefined window', () => {
    expect(detectPwaPlatform(undefined)).toBe('desktop');
  });
});

describe('<PwaInstallGate />', () => {
  beforeEach(() => {
    localStorage.clear();
    resetInstallStateForTest();
    window.history.replaceState(null, '', '/');
    delete document.documentElement.dataset.parity;
  });

  afterEach(() => {
    localStorage.clear();
    resetInstallStateForTest();
    window.history.replaceState(null, '', '/');
    delete document.documentElement.dataset.parity;
    vi.restoreAllMocks();
  });

  it('blocks children and renders the iOS Safari guide when active', () => {
    window.history.replaceState(null, '', '/?pwa_gate=1&pwa_platform=ios-safari');

    render(
      <PwaInstallGate>
        <div>secret app content</div>
      </PwaInstallGate>,
    );

    expect(screen.queryByText('secret app content')).not.toBeInTheDocument();
    expect(screen.getByText('把 BiteMap 加到主畫面')).toBeInTheDocument();
    expect(screen.getByText(/點擊 Safari 底部工具列的「分享」按鈕/)).toBeInTheDocument();
    expect(screen.getByText(/往下滑並點選「加入主畫面」/)).toBeInTheDocument();
    expect(screen.getByText(/點右上角「加入」，再從手機主畫面開啟 BiteMap/)).toBeInTheDocument();
    expect(screen.getByText('分享按鈕就在下方')).toBeInTheDocument();
    expect(screen.queryByText('偵測到你正在 App 內建瀏覽器開啟')).not.toBeInTheDocument();
  });

  it('renders children and no gate when inactive (localhost default)', () => {
    render(
      <PwaInstallGate>
        <div>secret app content</div>
      </PwaInstallGate>,
    );

    expect(screen.getByText('secret app content')).toBeInTheDocument();
    expect(screen.queryByText('必須以 App 模式開啟')).not.toBeInTheDocument();
  });

  it('shows the in-app browser warning only for ios-inapp', () => {
    window.history.replaceState(null, '', '/?pwa_gate=1&pwa_platform=ios-inapp');

    render(
      <PwaInstallGate>
        <div>secret app content</div>
      </PwaInstallGate>,
    );

    expect(screen.getByText('偵測到你正在 App 內建瀏覽器開啟')).toBeInTheDocument();
    expect(screen.getByText(/選擇「在 Safari 開啟」，再執行以下步驟/)).toBeInTheDocument();
    expect(screen.queryByText('分享按鈕就在下方')).not.toBeInTheDocument();
  });

  it('shows the native install CTA on Android when a prompt is available', async () => {
    window.history.replaceState(null, '', '/?pwa_gate=1&pwa_platform=android');
    const ev = makePromptEvent();
    setDeferredInstallPromptForTest(ev);

    render(
      <PwaInstallGate>
        <div>secret app content</div>
      </PwaInstallGate>,
    );

    expect(screen.queryByText('secret app content')).not.toBeInTheDocument();
    expect(screen.getByText(/點擊瀏覽器右上角的「⋮」選單/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '立即安裝 BiteMap App' }));
      await Promise.resolve();
    });
    expect(ev.prompt).toHaveBeenCalledTimes(1);
  });

  it('copies the production URL on desktop', async () => {
    window.history.replaceState(null, '', '/?pwa_gate=1&pwa_platform=desktop');
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { container } = render(
      <PwaInstallGate>
        <div>secret app content</div>
      </PwaInstallGate>,
    );

    expect(screen.getByText(/開啟 bitemap\.balford\.app/)).toBeInTheDocument();
    expect(screen.getByText('用手機相機掃描開啟')).toBeInTheDocument();
    expect(
      container.querySelector('[data-qr-url="https://bitemap.balford.app"] svg'),
    ).not.toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '複製網址' }));
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith('https://bitemap.balford.app');
    expect(screen.getByRole('button', { name: '已複製網址 ✓' })).toBeInTheDocument();
  });
});
