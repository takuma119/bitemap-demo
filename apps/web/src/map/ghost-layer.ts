/**
 * The 附近 N 人 pill's ghost-layer preference. It is a local (per browser)
 * setting, so the sheet and the overlay both read the same localStorage key and
 * the sheet notifies the overlay through a window event when it changes.
 */
export const GHOSTS_STORAGE_KEY = 'bm.showGhosts';
export const GHOSTS_CHANGED_EVENT = 'bm:ghosts-changed';

export function readShowGhosts(): boolean {
  try {
    return window.localStorage.getItem(GHOSTS_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeShowGhosts(show: boolean): void {
  try {
    window.localStorage.setItem(GHOSTS_STORAGE_KEY, show ? '1' : '0');
  } catch {
    // Storage blocked: the overlay still follows the in-memory toggle.
  }
  window.dispatchEvent(new Event(GHOSTS_CHANGED_EVENT));
}
