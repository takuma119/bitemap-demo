import { expect, test } from '@playwright/test';

test.describe('PWA production headers and service worker (WP6.1)', () => {
  test('/sw.js, /manifest.webmanifest headers and automatic SW registration', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(String(err)));

    const swRes = await page.request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    expect(swRes.headers()['content-type']).toMatch(/javascript/);
    expect(swRes.headers()['cache-control'] ?? '').not.toContain('immutable');

    const manifestRes = await page.request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    expect(manifestRes.headers()['content-type']).toContain('application/manifest+json');

    // In production build, SW registers without ?sw=1.
    await page.goto('/');
    const swScriptUrl = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return reg.active?.scriptURL ?? '';
    });
    expect(swScriptUrl).toMatch(/\/sw\.js$/);

    expect(errors).toEqual([]);
  });
});
