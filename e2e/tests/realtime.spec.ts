import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

declare global {
  interface Window {
    __bmEvents?: Array<{ id: string; type: string; n?: number }>;
  }
}

/** A dropped stream may surface a network error; nothing else may. */
const expectedStreamError = /events\.stream|ERR_INCOMPLETE_CHUNKED_ENCODING|net::ERR/;

function baseURLOf(): string {
  const configured = test.info().project.use.baseURL;
  if (!configured) throw new Error('the Playwright config is missing a baseURL');
  return configured;
}

async function newPhoneContext(browser: Browser, baseURL: string): Promise<BrowserContext> {
  return browser.newContext({
    baseURL,
    viewport: { width: 394, height: 853 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
  });
}

async function signIn(context: BrowserContext, userId: string): Promise<void> {
  const response = await context.request.post('/api/dev/session', { data: { userId } });
  expect(response.ok()).toBeTruthy();
}

async function emit(context: BrowserContext, userId: string, n: number): Promise<void> {
  const response = await context.request.post('/api/dev/emit', {
    data: { userId, event: { type: 'debug', n } },
  });
  expect(response.ok()).toBeTruthy();
}

async function debugNumbers(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    (window.__bmEvents ?? [])
      .filter((event) => event.type === 'debug')
      .map((event) => event.n ?? -1),
  );
}

async function waitForReady(page: Page): Promise<void> {
  await expect
    .poll(
      () => page.evaluate(() => (window.__bmEvents ?? []).some((event) => event.type === 'ready')),
      {
        timeout: 20_000,
      },
    )
    .toBe(true);
}

async function enableDebugEvents(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('bm.debugEvents', '1');
  });
}

test('a dropped stream resumes from its tracked id and other users see nothing', async ({
  browser,
}) => {
  // The waits below sum near a minute; the drop itself must resume well under
  // tRPC's 25 s inactivity fallback to prove the prompt reconnect path.
  test.setTimeout(60_000);
  const baseURL = baseURLOf();
  const contextA = await newPhoneContext(browser, baseURL);
  const pageA = await contextA.newPage();
  const consoleErrors: string[] = [];
  pageA.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  try {
    await enableDebugEvents(pageA);
    await mockMapTiles(pageA);
    await signIn(contextA, 'e2e-a');
    await pageA.goto('/');
    await waitForReady(pageA);

    await emit(contextA, 'e2e-a', 1);
    await emit(contextA, 'e2e-a', 2);
    await emit(contextA, 'e2e-a', 3);
    await expect.poll(() => debugNumbers(pageA), { timeout: 20_000 }).toEqual([1, 2, 3]);

    const drop = await contextA.request.post('/api/dev/drop', { data: { userId: 'e2e-a' } });
    expect(drop.ok()).toBeTruthy();
    await emit(contextA, 'e2e-a', 4);
    await emit(contextA, 'e2e-a', 5);
    await expect.poll(() => debugNumbers(pageA), { timeout: 10_000 }).toEqual([1, 2, 3, 4, 5]);

    const contextB = await newPhoneContext(browser, baseURL);
    const pageB = await contextB.newPage();
    try {
      await enableDebugEvents(pageB);
      await mockMapTiles(pageB);
      await signIn(contextB, 'e2e-b');
      await pageB.goto('/');
      await waitForReady(pageB);

      await emit(contextA, 'e2e-a', 6);
      await expect.poll(() => debugNumbers(pageA), { timeout: 20_000 }).toEqual([1, 2, 3, 4, 5, 6]);
      await pageB.waitForTimeout(500);
      expect(await debugNumbers(pageB)).toEqual([]);
    } finally {
      await contextB.close();
    }

    const unexpected = consoleErrors.filter((text) => !expectedStreamError.test(text));
    expect(unexpected).toEqual([]);
  } finally {
    await contextA.close();
  }
});

test('a signed-out page holds no stream and the raw endpoint answers 401', async ({ browser }) => {
  const baseURL = baseURLOf();
  const context = await newPhoneContext(browser, baseURL);
  const page = await context.newPage();
  const streamRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/trpc/events.stream')) streamRequests.push(request.url());
  });

  try {
    await mockMapTiles(page);
    await page.goto('/');
    await expect(page.locator('.ph-view[data-screen="map-home"]')).toBeVisible();
    await page.waitForTimeout(5_000);

    expect(await page.evaluate(() => window.__bmEvents ?? [])).toEqual([]);
    expect(streamRequests.length).toBeLessThanOrEqual(2);

    const raw = await context.request.get('/api/trpc/events.stream?input=%7B%7D', {
      headers: { accept: 'text/event-stream' },
    });
    expect(raw.status()).toBe(401);
    expect(raw.headers()['content-type'] ?? '').not.toContain('text/event-stream');
  } finally {
    await context.close();
  }
});
