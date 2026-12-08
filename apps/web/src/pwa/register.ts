/**
 * Registers `/sw.js` in production builds, or in dev when explicitly opted in
 * via `?sw=1` or `localStorage.bm_sw = '1'`. Always skipped in parity mode and
 * the dev gallery.
 */
export function shouldRegisterServiceWorker(
  isProd: boolean,
  win: Pick<Window, 'location' | 'localStorage'> & {
    document?: { documentElement?: { dataset?: DOMStringMap } };
  },
): boolean {
  if (win.document?.documentElement?.dataset?.parity === '1') return false;
  const params = new URLSearchParams(win.location.search);
  if (params.get('parity') === '1') return false;
  if (import.meta.env.DEV && win.location.pathname.startsWith('/__gallery')) return false;
  if (isProd) return true;
  if (params.get('sw') === '1') return true;
  try {
    return win.localStorage.getItem('bm_sw') === '1';
  } catch {
    return false;
  }
}

export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!shouldRegisterServiceWorker(import.meta.env.PROD, window)) return;
  void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}
