import { expect, test } from '@playwright/test';
import process from 'node:process';

const apiPort = process.env.PORT ?? '5181';

test('the web app boots without console errors', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  await page.goto('/');
  await expect(page).toHaveTitle('BiteMap');
  await expect(page.getByRole('heading', { level: 1, name: 'BiteMap' })).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('the server answers its health check', async ({ request }) => {
  const response = await request.get(`http://127.0.0.1:${apiPort}/healthz`);

  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});
