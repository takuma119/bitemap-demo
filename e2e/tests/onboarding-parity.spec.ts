import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { expectParity } from '../lib/parity';
import type { Rect } from '../lib/parity';

const SCREENS = [
  'onboard-phone',
  'onboard-code',
  'onboard-creature',
  'onboard-taste',
  'onboard-visible',
] as const;
const THEMES = ['light', 'dark'] as const;
const MAX_DIFF = 0.03;
/** The reference shots carry the prototype's fake status bar; the app has none. */
const STATUS_BAR: Rect = { x: 0, y: 0, width: 394, height: 50 };

/** Finish finite CSS animations and hold infinite ones at t=0. */
async function freezeAnimations(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      const timing = animation.effect?.getTiming();
      const iterations = timing?.iterations ?? 1;
      if (Number.isFinite(iterations)) {
        try {
          animation.finish();
        } catch {
          /* an animation without a resolved current time cannot finish */
        }
      } else {
        animation.pause();
        animation.currentTime = 0;
      }
    }
  });
}

async function openScreen(page: Page, id: string, theme: 'light' | 'dark'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(`/${id}?parity=1&theme=${theme}`, { waitUntil: 'load' });
  await page.locator(`.ph-view[data-screen="${id}"] .pg`).waitFor({ state: 'visible' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images).map((image) => image.decode().catch(() => undefined)),
    );
  });
  await freezeAnimations(page);
  await page.addStyleTag({
    content: '*, *::before, *::after { caret-color: transparent !important; }',
  });
  await page.waitForTimeout(120);
  return errors;
}

for (const id of SCREENS) {
  for (const theme of THEMES) {
    test(`${id} (${theme}) matches v5`, async ({ page }) => {
      const errors = await openScreen(page, id, theme);

      const masks: Rect[] = [STATUS_BAR];
      if (id === 'onboard-phone') {
        // D11 adds a consent line the v5 shot predates; it sits in the empty
        // bottom padding, so only that strip is excluded.
        const consent = await page.locator('[data-ob-consent]').boundingBox();
        if (consent) {
          masks.push({ x: 0, y: consent.y - 2, width: 394, height: consent.height + 4 });
        }
      }

      const ratio = await expectParity(page, id, theme, {
        masks,
        max: MAX_DIFF,
      });
      console.log(`PARITY ${id} ${theme}: ${(ratio * 100).toFixed(2)}%`);
      expect(errors, `${id} (${theme}) console errors`).toEqual([]);
    });
  }
}
