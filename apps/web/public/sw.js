/* BiteMap service worker (hand-written, no build plugin). */
/* global self, caches */
const SHELL_CACHE = 'bitemap-shell-v1';
const SHELL_URL = '/';

function hasControlChar(str) {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function sanitizeNotificationHref(raw) {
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

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.add(SHELL_URL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      try {
        data = { body: event.data.text() };
      } catch {
        data = {};
      }
    }
  }
  const title = typeof data.title === 'string' && data.title.length > 0 ? data.title : 'BiteMap';
  const body = typeof data.body === 'string' ? data.body : '';
  const href = sanitizeNotificationHref(data.href);
  const tag = typeof data.tag === 'string' && data.tag.length > 0 ? data.tag : undefined;

  // Always show a notification (iOS Safari requires every push to display one).
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      data: { href },
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-72.png',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const href = sanitizeNotificationHref(event.notification.data && event.notification.data.href);
  const targetUrl = new URL(href, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        if ('focus' in client) await client.focus();
        if ('navigate' in client) {
          try {
            await client.navigate(targetUrl);
            return;
          } catch {
            // Fall back to postMessage if navigate fails.
          }
        }
        client.postMessage({ type: 'navigate', href });
        return;
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    }),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/api') return;
  if (url.pathname.startsWith('/media/') || url.pathname === '/media') return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          void caches.open(SHELL_CACHE).then((cache) => cache.put(SHELL_URL, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(SHELL_URL);
        if (cached) return cached;
        return new Response('離線中，請稍後再試', {
          status: 503,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }),
  );
});
