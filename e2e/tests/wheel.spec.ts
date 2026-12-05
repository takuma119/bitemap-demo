import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const ROW_HEIGHT = 36;

/**
 * Poll from Node rather than the page: a fake clock would freeze in-page
 * timers, while this loop still sees real wall-clock time.
 */
async function pollUntil(check: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  expect(await check(), `condition still false after ${timeoutMs}ms`).toBe(true);
}

async function scrollTopOf(column: Locator): Promise<number> {
  return column.evaluate((element) => element.scrollTop);
}

/** Number of rows whose box intersects the column's viewport. */
async function visibleRowCount(column: Locator): Promise<number> {
  return column.evaluate((element) => {
    const view = element.getBoundingClientRect();
    return Array.from(element.querySelectorAll('.wh-it')).filter((row) => {
      const box = row.getBoundingClientRect();
      return box.bottom > view.top && box.top < view.bottom;
    }).length;
  });
}

function readout(page: Page, key: string): Locator {
  return page.locator(`[data-wheel-value="${key}"]`);
}

test('wheels are 36 px rows in 180 px and 108 px viewports', async ({ page }) => {
  await page.goto('/__gallery?theme=light');

  const five = page.locator('#g-five .wh-col').first();
  const three = page.locator('#g-three .wh-col').first();
  await expect(five).toBeVisible();
  await expect(three).toBeVisible();

  await pollUntil(async () => (await scrollTopOf(five)) === 3 * ROW_HEIGHT, 2000);
  await pollUntil(async () => (await scrollTopOf(three)) === 1 * ROW_HEIGHT, 2000);

  expect((await five.boundingBox())?.height).toBe(180);
  expect(180 / ROW_HEIGHT).toBe(5);
  expect((await three.boundingBox())?.height).toBe(108);
  expect(108 / ROW_HEIGHT).toBe(3);

  for (const wheel of ['#g-five', '#g-three']) {
    // offsetHeight ignores the selected row's 1.08 scale transform.
    const heights = await page
      .locator(`${wheel} .wh-it`)
      .evaluateAll((rows) =>
        rows.map((row) => (row instanceof HTMLElement ? row.offsetHeight : 0)),
      );
    expect(heights.length).toBeGreaterThan(0);
    for (const height of heights) expect(height).toBe(ROW_HEIGHT);
  }

  expect(await visibleRowCount(five)).toBe(5);
  expect(await visibleRowCount(three)).toBe(3);
});

test('a wheel scroll settles on the 70th millisecond', async ({ page }) => {
  // Before the load, so the component's settle timeout uses the fake clock.
  await page.clock.install();
  await page.goto('/__gallery?theme=light');

  const column = page.locator('#g-five .wh-col').first();
  const rows = page.locator('#g-five .wh-it');
  await expect(column).toBeVisible();
  await pollUntil(async () => (await scrollTopOf(column)) === 3 * ROW_HEIGHT, 2000);

  // install() lets time keep flowing; pause it so only runFor() can reach the
  // component's settle timeout.
  await page.clock.pauseAt(new Date(Date.now() + 60_000));

  // Count scroll events from a dataset attribute: reading them needs no Node
  // access to page globals.
  await column.evaluate((element) => {
    element.dataset.scrolls = '0';
    element.addEventListener('scroll', () => {
      element.dataset.scrolls = String(Number(element.dataset.scrolls) + 1);
    });
  });

  await column.evaluate((element) => {
    element.scrollTop = 144;
  });
  await pollUntil(async () => (await column.getAttribute('data-scrolls')) !== '0', 2000);

  await page.clock.runFor(69);
  await expect(rows.nth(3)).toHaveClass(/\bon\b/);
  await expect(rows.nth(4)).not.toHaveClass(/\bon\b/);
  await expect(readout(page, 'five')).toHaveText('目前：3');

  await page.clock.runFor(1);
  await expect(rows.nth(4)).toHaveClass(/\bon\b/);
  await expect(rows.nth(3)).not.toHaveClass(/\bon\b/);
  await expect(readout(page, 'five')).toHaveText('目前：4');
});

test('tapping a row scrolls to it and selects it', async ({ page }) => {
  await page.goto('/__gallery?theme=light');

  const column = page.locator('#g-five .wh-col').first();
  await expect(column).toBeVisible();
  await pollUntil(async () => (await scrollTopOf(column)) === 3 * ROW_HEIGHT, 2000);

  const target = page.locator('#g-five .wh-it[data-i="7"]');
  await target.click();

  await pollUntil(async () => {
    const top = await scrollTopOf(column);
    const on = await target.evaluate((element) => element.classList.contains('on'));
    const value = await readout(page, 'five').textContent();
    return top === 7 * ROW_HEIGHT && on && value === '目前：7';
  }, 2000);

  expect(await scrollTopOf(column)).toBe(7 * ROW_HEIGHT);
  await expect(target).toHaveClass(/\bon\b/);
  await expect(readout(page, 'five')).toHaveText('目前：7');
});
