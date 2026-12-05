import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { expectParity } from '../lib/parity';
import type { Rect } from '../lib/parity';
import { freezeSvgAnimations, openHarnessScreen, startHarnessServer } from '../lib/v5-harness';
import type { HarnessServer } from '../lib/v5-harness';

/**
 * One specimen per row. `screen`, `selector` and `nth` locate the instance in
 * the v5 prototype; `bg` is the token suffix (`--c-<bg>`) of the surface it
 * sits on. The specimen route renders the same instance at the element's
 * prototype coordinates, so both pages can be compared on one CSS-px rect.
 */
interface Specimen {
  key: string;
  screen: string;
  selector: string;
  nth: number;
  bg: string;
}

const SPECIMENS: Specimen[] = [
  { key: 'tabbar', screen: 'meals-home', selector: 'nav.ph-tabs', nth: 0, bg: 'bg' },
  { key: 'page-head', screen: 'settings', selector: '.hd', nth: 0, bg: 'bg' },
  { key: 'buttons', screen: 'levelup', selector: '.pg-foot', nth: 0, bg: 'bg' },
  // The 預算 chips are the `data-one` chip row on the meal page.
  { key: 'chips', screen: 'meal', selector: '.chips[data-one]', nth: 0, bg: 'card' },
  { key: 'seg', screen: 'settings', selector: '.seg', nth: 0, bg: 'card' },
  { key: 'toggles', screen: 'settings', selector: '.pg-sc > .card', nth: 1, bg: 'bg' },
  { key: 'otp', screen: 'onboard-code', selector: 'label:has(> .otp)', nth: 0, bg: 'bg' },
  { key: 'wheel', screen: 'meal-new', selector: '#wh-t', nth: 0, bg: 'card' },
  { key: 'place-rows', screen: 'map-half', selector: '.rows.flat', nth: 0, bg: 'card' },
  { key: 'tags', screen: 'table', selector: '.pg-sc > .chips', nth: 0, bg: 'bg' },
  { key: 'inputbar', screen: 'meal-chat', selector: '.inputbar', nth: 0, bg: 'card' },
  // The colours page is compared as a whole page below the 50 px status band
  // (see `CLIP` below); `.pg` is the full app frame.
  { key: 'colours-page', screen: 'colours', selector: '.pg', nth: 0, bg: 'bg' },
];

const THEMES = ['light', 'dark'] as const;

const VIEWPORT = { width: 394, height: 853 };
const MAX_DIFF = 0.02;
/** The whole-page comparison for `colours` starts below the status band. */
const COLOURS_CLIP: Rect = { x: 0, y: 50, width: 394, height: 803 };

let harness: HarnessServer;

test.beforeAll(async () => {
  harness = await startHarnessServer();
});

test.afterAll(async () => {
  await harness.close();
});

/** Snap a fractional prototype box outward to whole CSS pixels. */
function snapOutward(box: Rect): Rect {
  const x = Math.floor(box.x);
  const y = Math.floor(box.y);
  return {
    x,
    y,
    width: Math.ceil(box.x + box.width) - x,
    height: Math.ceil(box.y + box.height) - y,
  };
}

/**
 * Keep a crop inside the viewport. `place-rows` lives in a scrollable sheet:
 * its element box is taller than the screen, while both the reference shot and
 * a page screenshot can only show the visible part.
 */
function clampToViewport(rect: Rect): Rect {
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(VIEWPORT.width, rect.x + rect.width);
  const y1 = Math.min(VIEWPORT.height, rect.y + rect.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Finish finite CSS animations and hold infinite ones at t=0, as the harness does. */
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

/**
 * Open an app URL and settle it the way `openHarnessScreen` settles the
 * prototype: freeze creature SVGs at the network layer (the fake clock cannot
 * reach animations inside an `<img>`), decode fonts and images, then freeze
 * document animations. The app page keeps the real clock.
 */
async function openApp(page: Page, url: string, target: string): Promise<void> {
  await page.route('**/*.svg', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({ response, body: freezeSvgAnimations(body) });
  });

  await page.goto(url, { waitUntil: 'load' });
  const locator = page.locator(target).first();
  await locator.waitFor({ state: 'visible' });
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
  // The real clock is still running here; give Chromium a frame to present the
  // frozen state before the capture.
  await page.waitForTimeout(120);
  await page.bringToFront();
}

function expectBox(actual: Rect | null, expected: Rect): void {
  expect(actual, 'the specimen must render a box').not.toBeNull();
  if (!actual) return;
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(actual.width - expected.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(actual.height - expected.height)).toBeLessThanOrEqual(0.5);
}

for (const specimen of SPECIMENS) {
  for (const theme of THEMES) {
    test(`component ${specimen.key} (${theme}) matches v5`, async ({ page, context }) => {
      await openHarnessScreen(page, harness.origin, specimen.screen, theme);
      const element = page.locator(specimen.selector).nth(specimen.nth);
      await expect(element).toBeVisible();
      const box = await element.boundingBox();
      expect(box, `v5 ${specimen.selector} must exist on ${specimen.screen}`).not.toBeNull();
      if (!box) return;
      await page.close();

      const isColours = specimen.key === 'colours-page';
      const url = isColours
        ? `/__gallery/colours?parity=1&theme=${theme}`
        : `/__gallery/specimen/${specimen.key}?${new URLSearchParams({
            parity: '1',
            theme,
            x: String(box.x),
            y: String(box.y),
            w: String(box.width),
            bg: specimen.bg,
          }).toString()}`;

      const app = await context.newPage();
      await openApp(app, url, isColours ? '.pg' : '[data-specimen]');

      const rendered = isColours
        ? await app.locator('.pg').first().boundingBox()
        : await app.locator(`[data-specimen="${specimen.key}"]`).boundingBox();
      expectBox(rendered, box);

      const clip = isColours ? COLOURS_CLIP : clampToViewport(snapOutward(box));
      const ratio = await expectParity(app, specimen.screen, theme, {
        clip,
        max: MAX_DIFF,
      });
      console.log(`PARITY ${specimen.key} ${theme} ${(ratio * 100).toFixed(2)}%`);
    });
  }
}
