/**
 * Decides whether the dev-only iPhone 17 Pro preview shell should wrap the
 * app. Pure and framework-free so the rule is unit-testable without a DOM.
 *
 * The shell shows only on a desktop-width top window in a dev build. Mobile
 * viewports (including Playwright's 394 px E2E/parity viewports, which are
 * never top-window desktop pages) bypass it automatically, as do the
 * explicit opt-outs `?raw=1`, `?parity=1`, `?dev_phone=0` and the dev
 * gallery under `/__gallery`.
 */
export interface DevPhoneEnv {
  /** `import.meta.env.DEV` at the call site. */
  isDev: boolean;
  /** `window.self === window.top` at the call site. */
  isTopWindow: boolean;
  /** Layout viewport width in CSS pixels (`window.innerWidth`). */
  viewportWidth: number;
  /** Query string, with or without the leading `?`. */
  search: string;
  /** Location pathname, e.g. `/meals` or `/__gallery/colours`. */
  pathname: string;
}

/** Desktop widths get the framed preview; narrower viewports stay raw. */
export const DEV_PHONE_MIN_VIEWPORT_WIDTH = 768;

/**
 * True on Windows dev hosts, which get only the lightweight view-only
 * preview shell (no interactive reviewer tooling). The Vite config reads
 * `process.platform` directly; this pure twin keeps the rule unit-testable.
 */
export function isViewOnlyDevPlatform(platform: string): boolean {
  return platform === 'win32';
}

/**
 * Reads an env field, tolerating the alias spellings callers naturally use
 * (`innerWidth` for the viewport width, `path` for the pathname). Unknown
 * shapes fail closed instead of throwing.
 */
function pick(env: DevPhoneEnv, primary: keyof DevPhoneEnv, aliases: string[]): unknown {
  const record = env as unknown as Record<string, unknown>;
  const value = record[primary];
  if (value !== undefined) return value;
  for (const alias of aliases) {
    if (record[alias] !== undefined) return record[alias];
  }
  return undefined;
}

/** True only when every activation rule for the preview shell holds. */
export function shouldShowDevPhone(env: DevPhoneEnv): boolean {
  if (env === null || typeof env !== 'object') return false;
  if (pick(env, 'isDev', ['dev']) !== true) return false;
  if (pick(env, 'isTopWindow', ['topWindow', 'isTop']) !== true) return false;

  const viewportWidth = pick(env, 'viewportWidth', ['innerWidth', 'width']);
  if (
    typeof viewportWidth !== 'number' ||
    !Number.isFinite(viewportWidth) ||
    viewportWidth < DEV_PHONE_MIN_VIEWPORT_WIDTH
  ) {
    return false;
  }

  const searchValue = pick(env, 'search', ['queryString', 'locationSearch', 'query']);
  const search = typeof searchValue === 'string' ? searchValue : '';
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.get('raw') === '1') return false;
  if (params.get('parity') === '1') return false;
  if (params.get('dev_phone') === '0') return false;

  const pathnameValue = pick(env, 'pathname', ['path', 'locationPathname']);
  const pathname = typeof pathnameValue === 'string' && pathnameValue !== '' ? pathnameValue : '/';
  if (pathname.startsWith('/__gallery')) return false;

  return true;
}
