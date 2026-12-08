import { useCallback, useEffect, useState } from 'react';

export const INSTALL_DISMISS_KEY = 'bm_install_dismissed_at';
export const INSTALL_DISMISS_MS = 14 * 24 * 60 * 60 * 1000;

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallPromptMode = 'prompt' | 'ios' | null;

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
let globalListenersAttached = false;

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function attachInstallListeners(win: Window = window): void {
  if (globalListenersAttached) return;
  globalListenersAttached = true;
  win.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });
  win.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installed = true;
    notify();
  });
}

/** Test helper to reset module-level prompt state between unit tests. */
export function resetInstallStateForTest(): void {
  deferredPrompt = null;
  installed = false;
  globalListenersAttached = false;
  listeners.clear();
}

export function setDeferredInstallPromptForTest(event: BeforeInstallPromptEvent | null): void {
  deferredPrompt = event;
  notify();
}

export function isStandalone(win: Pick<Window, 'matchMedia' | 'navigator'> = window): boolean {
  try {
    if (
      typeof win.matchMedia === 'function' &&
      win.matchMedia('(display-mode: standalone)').matches
    ) {
      return true;
    }
  } catch {
    // ignore
  }
  const nav = win.navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true;
}

export function isIosSafari(nav: Pick<Navigator, 'userAgent'> = navigator): boolean {
  const ua = nav.userAgent ?? '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isWebkit = /WebKit/i.test(ua);
  const isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIos && isWebkit && !isOtherBrowser;
}

export function isDismissed(
  now: number,
  storage: Pick<Storage, 'getItem'> = localStorage,
): boolean {
  try {
    const raw = storage.getItem(INSTALL_DISMISS_KEY);
    if (raw === null) return false;
    const at = Number(raw);
    if (!Number.isFinite(at)) return false;
    return now - at <= INSTALL_DISMISS_MS;
  } catch {
    return false;
  }
}

export interface UseInstallPromptOptions {
  now?: () => number;
  win?: Pick<
    Window,
    'matchMedia' | 'navigator' | 'localStorage' | 'addEventListener' | 'removeEventListener'
  >;
}

export interface UseInstallPromptResult {
  canShow: boolean;
  mode: InstallPromptMode;
  install: () => Promise<void>;
  dismiss: () => void;
}

export function useInstallPrompt(options: UseInstallPromptOptions = {}): UseInstallPromptResult {
  const nowFn = options.now ?? (() => Date.now());
  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined);
  const [, setTick] = useState(0);
  const [localDismissed, setLocalDismissed] = useState(false);

  useEffect(() => {
    if (win === undefined) return undefined;
    attachInstallListeners(win as Window);
    const onChange = () => setTick((t) => t + 1);
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, [win]);

  const dismiss = useCallback(() => {
    setLocalDismissed(true);
    try {
      win?.localStorage.setItem(INSTALL_DISMISS_KEY, String(nowFn()));
    } catch {
      // ignore storage errors
    }
    notify();
  }, [nowFn, win]);

  const install = useCallback(async () => {
    const ev = deferredPrompt;
    if (ev === null) return;
    deferredPrompt = null;
    notify();
    try {
      await ev.prompt();
      await ev.userChoice;
    } catch {
      // ignore prompt errors; card stays hidden on any outcome
    }
  }, []);

  if (win === undefined || installed || localDismissed) {
    return { canShow: false, mode: null, install, dismiss };
  }
  if (isStandalone(win)) {
    return { canShow: false, mode: null, install, dismiss };
  }
  if (isDismissed(nowFn(), win.localStorage)) {
    return { canShow: false, mode: null, install, dismiss };
  }
  if (deferredPrompt !== null) {
    return { canShow: true, mode: 'prompt', install, dismiss };
  }
  if (isIosSafari(win.navigator)) {
    return { canShow: true, mode: 'ios', install, dismiss };
  }
  return { canShow: false, mode: null, install, dismiss };
}
