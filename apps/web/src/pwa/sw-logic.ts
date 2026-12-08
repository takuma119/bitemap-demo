/**
 * Pure service-worker logic, mirrored in `apps/web/public/sw.js` so it can be
 * unit-tested directly under Vitest.
 */

export interface ParsedPushPayload {
  title: string;
  body: string;
  href: string;
  tag?: string;
}

/**
 * Only allow same-origin relative paths starting with a single `/`.
 * Anything else (absolute other-origin, protocol-relative `//`, `javascript:`,
 * missing, or malformed) falls back to `/`.
 */
function hasControlChar(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function sanitizeNotificationHref(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  if (hasControlChar(trimmed)) return '/';
  try {
    const parsed = new URL(trimmed, 'https://bitemap.local');
    if (parsed.origin !== 'https://bitemap.local') return '/';
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}

export function parsePushPayload(raw: unknown): ParsedPushPayload {
  const obj = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const title = typeof obj.title === 'string' && obj.title.length > 0 ? obj.title : 'BiteMap';
  const body = typeof obj.body === 'string' ? obj.body : '';
  const href = sanitizeNotificationHref(obj.href);
  const tag = typeof obj.tag === 'string' && obj.tag.length > 0 ? obj.tag : undefined;
  return tag === undefined ? { title, body, href } : { title, body, href, tag };
}

export function shouldHandleNavigationFetch(
  url: URL,
  origin: string,
  method: string,
  mode: string,
): boolean {
  if (method !== 'GET' || mode !== 'navigate') return false;
  if (url.origin !== origin) return false;
  if (url.pathname.startsWith('/api/') || url.pathname === '/api') return false;
  if (url.pathname.startsWith('/media/') || url.pathname === '/media') return false;
  return true;
}
