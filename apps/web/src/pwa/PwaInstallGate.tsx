import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { renderSVG } from 'uqr';

import { Icon } from '../ui';
import { isStandalone, useInstallPrompt } from './install';
import './PwaInstallGate.css';

export const PWA_PROD_HOST = 'bitemap.balford.app';
export const PWA_PROD_URL = 'https://bitemap.balford.app';
const COPIED_FEEDBACK_MS = 2000;

export type PwaPlatform = 'ios-safari' | 'ios-inapp' | 'android' | 'desktop';

const PLATFORMS: readonly PwaPlatform[] = ['ios-safari', 'ios-inapp', 'android', 'desktop'];

function searchParamsOf(win: Window): URLSearchParams {
  try {
    return new URLSearchParams(win.location?.search ?? '');
  } catch {
    return new URLSearchParams();
  }
}

function isParityActive(win: Window): boolean {
  const doc = win.document ?? (typeof document !== 'undefined' ? document : undefined);
  if (doc?.documentElement?.dataset?.parity === '1') return true;
  return searchParamsOf(win).get('parity') === '1';
}

/**
 * Gate rule: block the website unless it is opened as an installed Home
 * Screen Web App. Only the production host is gated; local dev and e2e keep
 * working. `?pwa_gate=1` forces the gate on (preview/testing) and
 * `?pwa_gate=0` forces it off. Parity mode and standalone never show it.
 */
export function shouldShowPwaGate(win?: Window): boolean {
  if (win === undefined) return false;
  if (isParityActive(win)) return false;
  try {
    if (isStandalone(win)) return false;
  } catch {
    // A window without matchMedia/navigator still falls through to the URL rules.
  }
  const gateParam = searchParamsOf(win).get('pwa_gate');
  if (gateParam === '1') return true;
  if (gateParam === '0') return false;
  return win.location?.hostname === PWA_PROD_HOST;
}

/** Classify the browser so the gate can show matching install instructions. */
export function detectPwaPlatform(win?: Window): PwaPlatform {
  if (win === undefined) return 'desktop';
  const forced = searchParamsOf(win).get('pwa_platform');
  if (forced !== null && (PLATFORMS as readonly string[]).includes(forced)) {
    return forced as PwaPlatform;
  }
  const nav = win.navigator as
    (Navigator & { platform?: string; maxTouchPoints?: number }) | undefined;
  const ua = nav?.userAgent ?? '';
  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    ((nav?.platform === 'MacIntel' || /Macintosh/i.test(ua)) && (nav?.maxTouchPoints ?? 0) > 1);
  if (isIos) {
    return /Line|Instagram|FBAN|FBAV|CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua)
      ? 'ios-inapp'
      : 'ios-safari';
  }
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

function ShareIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 15.5V3.5M8.2 7.2 12 3.4l3.8 3.8" />
      <path d="M6 10.5H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}

function AddToHomeIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="16" height="16" rx="4.5" />
      <path d="M12 8.5v7M8.5 12h7" />
    </svg>
  );
}

const HOME_GRID_TINTS = [
  'bm-pwa-tile-a',
  'bm-pwa-tile-b',
  'bm-pwa-tile-c',
  'bm-pwa-tile-d',
  'bm-pwa-tile-e',
  'bm-pwa-tile-f',
] as const;

/** Decorative 3-beat iOS demo: share button → share sheet → home screen. */
function IosDemo() {
  return (
    <div className="bm-pwa-demo" aria-hidden="true">
      <div className="bm-pwa-phone">
        <div className="bm-pwa-screen">
          {/* Beat 1: Safari page with the highlighted Share button. */}
          <div className="bm-pwa-beat bm-pwa-beat-safari">
            <div className="bm-pwa-url-pill">bitemap.balford.app</div>
            <div className="bm-pwa-map-blob bm-pwa-map-blob-1" />
            <div className="bm-pwa-map-blob bm-pwa-map-blob-2" />
            <div className="bm-pwa-map-blob bm-pwa-map-blob-3" />
            <span className="bm-pwa-pin" />
            <span className="bm-pwa-pin bm-pwa-pin-2" />
            <div className="bm-pwa-toolbar">
              <span className="bm-pwa-tool-glyph">‹</span>
              <span className="bm-pwa-tool-glyph">›</span>
              <span className="bm-pwa-tool-share">
                <ShareIcon className="bm-pwa-tool-icon" />
                <span className="bm-pwa-ripple" />
              </span>
              <span className="bm-pwa-tool-glyph">▢</span>
              <span className="bm-pwa-tool-glyph">⧉</span>
            </div>
          </div>

          {/* Beat 3 (under the sheet): BiteMap pops onto the home screen. */}
          <div className="bm-pwa-beat bm-pwa-beat-home">
            <div className="bm-pwa-home-grid">
              {HOME_GRID_TINTS.slice(0, 2).map((tint) => (
                <span key={tint} className={`bm-pwa-tile ${tint}`} />
              ))}
              <span className="bm-pwa-tile bm-pwa-tile-app">
                <img src="/icons/icon-192.png" alt="" className="bm-pwa-brand-img" />
                <span className="bm-pwa-check-badge">
                  <Icon name="check" className="bm-pwa-check-icon" />
                </span>
              </span>
              {HOME_GRID_TINTS.slice(2).map((tint) => (
                <span key={tint} className={`bm-pwa-tile ${tint}`} />
              ))}
              <span className="bm-pwa-tile bm-pwa-tile-g" />
              <span className="bm-pwa-tile bm-pwa-tile-h" />
              <span className="bm-pwa-tile bm-pwa-tile-i" />
            </div>
            <div className="bm-pwa-home-label">BiteMap</div>
          </div>

          {/* Beat 2: the share sheet slides up over Safari. */}
          <div className="bm-pwa-beat bm-pwa-beat-sheet">
            <div className="bm-pwa-sheet">
              <span className="bm-pwa-grabber" />
              <div className="bm-pwa-sheet-row">
                <span className="bm-pwa-sheet-icon">
                  <Icon name="link" className="bm-pwa-sheet-icon-svg" />
                </span>
                複製連結
              </div>
              <div className="bm-pwa-sheet-row bm-pwa-sheet-row-add">
                <span className="bm-pwa-sheet-icon bm-pwa-sheet-icon-add">
                  <AddToHomeIcon className="bm-pwa-sheet-icon-svg" />
                </span>
                加入主畫面
                <span className="bm-pwa-sheet-plus">+</span>
              </div>
              <div className="bm-pwa-sheet-row">
                <span className="bm-pwa-sheet-icon">
                  <Icon name="bookmark" className="bm-pwa-sheet-icon-svg" />
                </span>
                加入書籤
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="bm-pwa-dots">
        <span className="bm-pwa-dot bm-pwa-dot-1" />
        <span className="bm-pwa-dot bm-pwa-dot-2" />
        <span className="bm-pwa-dot bm-pwa-dot-3" />
      </div>
    </div>
  );
}

/** Decorative Android Chrome menu: ⋮ → 安裝應用程式. */
function AndroidDemo() {
  return (
    <div className="bm-pwa-demo" aria-hidden="true">
      <div className="bm-pwa-android">
        <div className="bm-pwa-android-bar">
          <span className="bm-pwa-android-url">bitemap.balford.app</span>
          <span className="bm-pwa-android-dots">
            ⋮<span className="bm-pwa-android-ring" />
          </span>
        </div>
        <div className="bm-pwa-android-menu">
          <div className="bm-pwa-android-row">重新整理</div>
          <div className="bm-pwa-android-row bm-pwa-android-row-add">
            <AddToHomeIcon className="bm-pwa-android-row-icon" />
            安裝應用程式
          </div>
          <div className="bm-pwa-android-row">分享…</div>
        </div>
      </div>
    </div>
  );
}

/**
 * Scannable QR for the production URL (desktop view). Colours are fixed
 * black on white on purpose: phone cameras must scan it in both modes.
 */
function DesktopQrCode() {
  const qrSvg = useMemo(
    () =>
      renderSVG(PWA_PROD_URL, {
        ecc: 'M',
        border: 2,
        whiteColor: '#ffffff',
        blackColor: '#000000',
      }),
    [],
  );
  return (
    <div
      className="bm-pwa-qr-card"
      data-qr-url={PWA_PROD_URL}
      role="img"
      aria-label={`用手機相機掃描開啟 ${PWA_PROD_URL}`}
      dangerouslySetInnerHTML={{ __html: qrSvg }}
    />
  );
}

function StepsCard({ platform }: { platform: PwaPlatform }) {
  const steps: ReactNode[] =
    platform === 'android'
      ? [
          <span key="s1">點擊瀏覽器右上角的「⋮」選單</span>,
          <span key="s2">點選「安裝應用程式」或「加到主畫面」</span>,
          <span key="s3">確認安裝後，從手機主畫面開啟 BiteMap</span>,
        ]
      : platform === 'desktop'
        ? [
            <span key="s1">用手機的 Safari（iPhone）或 Chrome（Android）開啟 {PWA_PROD_HOST}</span>,
            <span key="s2">將 BiteMap 加入手機主畫面</span>,
            <span key="s3">從主畫面點擊 BiteMap 圖示開始使用</span>,
          ]
        : [
            <span key="s1">
              點擊 Safari 底部工具列的「分享」按鈕 <ShareIcon className="bm-pwa-step-icon" />
            </span>,
            <span key="s2">
              往下滑並點選「加入主畫面」 <AddToHomeIcon className="bm-pwa-step-icon" />
            </span>,
            <span key="s3">
              點右上角「加入」，再從手機主畫面開啟 BiteMap{' '}
              <Icon name="check" className="bm-pwa-step-icon" />
            </span>,
          ];

  return (
    <section className="bm-pwa-steps" aria-label="安裝步驟">
      <ol className="bm-pwa-steps-list">
        {steps.map((step, index) => (
          <li key={index} className="bm-pwa-step">
            <span className="bm-pwa-step-badge" aria-hidden="true">
              {index + 1}
            </span>
            <span className="bm-pwa-step-text">{step}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export interface PwaInstallGateProps {
  children?: ReactNode;
  /** Window to evaluate the gate against; defaults to the real window. */
  win?: Window;
}

/**
 * Full-screen install gate: when active it renders only the guide and never
 * renders `children`, so the website cannot be used from a plain browser tab.
 */
export function PwaInstallGate({ children, win }: PwaInstallGateProps) {
  const targetWin = win ?? (typeof window !== 'undefined' ? window : undefined);
  const show = targetWin !== undefined && shouldShowPwaGate(targetWin);
  const platform: PwaPlatform = targetWin !== undefined ? detectPwaPlatform(targetWin) : 'desktop';
  const { mode, install } = useInstallPrompt(targetWin !== undefined ? { win: targetWin } : {});

  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    };
  }, []);

  if (!show) return <>{children}</>;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(PWA_PROD_URL);
    } catch {
      return;
    }
    setCopied(true);
    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
  };

  const isIos = platform === 'ios-safari' || platform === 'ios-inapp';

  return (
    <main className="bm-pwa-gate">
      <div className="bm-pwa-inner">
        <header className="bm-pwa-hero">
          <div className="bm-pwa-app-icon" aria-hidden="true">
            <img src="/icons/icon-192.png" alt="BiteMap" className="bm-pwa-brand-img" />
          </div>
          <div className="bm-pwa-eyebrow">BiteMap · 必須以 App 模式開啟</div>
          <h1 className="bm-pwa-title">把 BiteMap 加到主畫面</h1>
          <p className="bm-pwa-subtitle">加入主畫面後從桌面開啟，享受全螢幕美食地圖與即時通知</p>
        </header>

        {platform === 'ios-inapp' ? (
          <div className="bm-pwa-inapp" role="note">
            <div className="bm-pwa-inapp-title">偵測到你正在 App 內建瀏覽器開啟</div>
            <p className="bm-pwa-inapp-body">
              請先點右下角「⋯」或分享鈕，選擇「在 Safari 開啟」，再執行以下步驟。
            </p>
          </div>
        ) : null}

        {isIos ? (
          <IosDemo />
        ) : platform === 'android' ? (
          <>
            {mode === 'prompt' ? (
              <button type="button" className="bm-pwa-cta" onClick={() => void install()}>
                立即安裝 BiteMap App
              </button>
            ) : null}
            <AndroidDemo />
          </>
        ) : (
          <div className="bm-pwa-demo bm-pwa-demo-desktop">
            <p className="bm-pwa-qr-caption">用手機相機掃描開啟</p>
            <DesktopQrCode />
            <div className="bm-pwa-desktop-row">
              <span className="bm-pwa-url-pill bm-pwa-desktop-url">{PWA_PROD_URL}</span>
              <button type="button" className="bm-pwa-copy-btn" onClick={() => void handleCopy()}>
                {copied ? '已複製網址 ✓' : '複製網址'}
              </button>
            </div>
          </div>
        )}

        <StepsCard platform={platform} />

        {platform === 'ios-safari' ? (
          <div className="bm-pwa-hint" aria-hidden="true">
            <span className="bm-pwa-hint-arrow">↓</span>
            <span>分享按鈕就在下方</span>
          </div>
        ) : null}
      </div>
    </main>
  );
}
