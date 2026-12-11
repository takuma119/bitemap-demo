import { expect, test } from '@playwright/test';

import { onboardUser } from '../lib/meals';

test('overlayBackdropDoesNotRevealMapChrome', async ({ page }) => {
  await page.setViewportSize({ width: 394, height: 853 });
  await onboardUser(page, '覆蓋測試');
  await page.goto('/ghost-card?theme=light');

  const view = page.locator('.ph-view[data-screen="ghost-card"]');
  const base = page.locator('.ph-view[data-screen="map-home"][data-under-overlay="1"]');
  const backdrop = page.locator('.scrim');
  await expect(view).toBeVisible();
  await expect(base).toBeVisible();
  await expect(backdrop).toBeVisible();
  await expect(page.locator('.bm-map-host')).toBeVisible();
  await expect(view).not.toHaveAttribute('data-page-surface');
  await expect(view).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

  const viewBox = await view.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  });
  expect(viewBox, 'the active overlay screen must fill the 394×853 phone viewport').toMatchObject({
    x: 0,
    y: 0,
    width: 394,
    height: 853,
  });

  // This selector owns the chrome suppression while the base map remains
  // intentionally visible through the overlay scrim.
  const chrome = base.locator('.sheet, .fl, .bm-locate');
  for (const element of await chrome.all()) {
    const state = await element.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        selector: `.ph-view[data-screen="map-home"][data-under-overlay="1"] ${node.className}`,
        pointerEvents: style.pointerEvents,
      };
    });
    await expect(element, `${state.selector} must be suppressed under the scrim`).toHaveCSS(
      'opacity',
      '0',
    );
    expect(state.pointerEvents, `${state.selector} must not intercept overlay input`).toBe('none');
  }

  const hit = await page.evaluate(() => {
    const element = document.elementFromPoint(8, 420);
    const scrim = document.querySelector('.ph-view[data-screen="ghost-card"] > .scrim');
    const mapUi = document.querySelector('.bm-map-ui');
    const baseLayer = document.querySelector('.ph-base');
    return {
      tag: element?.tagName ?? null,
      className: (element as HTMLElement | null)?.className ?? null,
      isScrim: element !== null && element.closest('.scrim') !== null,
      scrimZIndex: Number(scrim === null ? NaN : getComputedStyle(scrim).zIndex),
      mapUiZIndex: Number(mapUi === null ? NaN : getComputedStyle(mapUi).zIndex),
      scrimPointerEvents: scrim === null ? null : getComputedStyle(scrim).pointerEvents,
      basePointerEvents: baseLayer === null ? null : getComputedStyle(baseLayer).pointerEvents,
    };
  });
  expect(hit.isScrim, `backdrop point should resolve to the overlay scrim; got ${JSON.stringify(hit)}`).toBe(
    true,
  );
  expect(hit.scrimZIndex, 'the scrim must stack above map chrome').toBeGreaterThan(hit.mapUiZIndex);
  expect(hit.scrimPointerEvents, 'the scrim must accept backdrop input').toBe('auto');
  expect(hit.basePointerEvents, 'the inert base layer must not intercept backdrop input').toBe('none');
  const scrimBackground = await backdrop.evaluate((node) => getComputedStyle(node).backgroundColor);
  const scrimAlpha = scrimBackground.startsWith('rgba(')
    ? (scrimBackground.match(/,\s*([\d.]+)\)$/)?.[1] ?? 'invalid')
    : '1';
  expect(Number(scrimAlpha), 'the overlay scrim must let the map show through').toBeGreaterThan(0);
  expect(Number(scrimAlpha), 'the overlay scrim must be translucent').toBeLessThan(1);
});

test('opaqueScreenCoversPreviousRoute', async ({ page }) => {
  await page.setViewportSize({ width: 394, height: 853 });
  await onboardUser(page, '畫面背景測試');
  await page.goto('/?theme=light');
  await expect(page.locator('.ph-view[data-screen="map-home"]')).toBeVisible();

  await page.goto('/meal-new?theme=light');
  const view = page.locator('.ph-view[data-screen="meal-new"]');
  const surface = view.locator('.pg');
  await expect(view).toBeVisible();
  await expect(surface).toBeVisible();
  await expect(view.getByText('發起約飯', { exact: true })).toBeVisible();
  await expect(view).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');

  const state = await surface.evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    const hit = document.elementFromPoint(8, 420);
    return {
      selector: '.ph-view[data-screen="meal-new"] .pg',
      backgroundColor: style.backgroundColor,
      position: style.position,
      zIndex: style.zIndex,
      backgroundAlpha: style.backgroundColor.startsWith('rgba(')
        ? style.backgroundColor.match(/,\s*([\d.]+)\)$/)?.[1] ?? 'invalid'
        : '1',
      opacity: style.opacity,
      pointerEvents: style.pointerEvents,
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      pointResolvesToActiveScreen: hit?.closest('.ph-view[data-screen="meal-new"]') !== null,
      staleMapTextVisible: [...document.querySelectorAll('.ph-view[data-screen="map-home"] *')].some(
        (element) => {
          const itemRect = element.getBoundingClientRect();
          if (element.textContent?.trim() === '' || itemRect.width === 0 || itemRect.height === 0) {
            return false;
          }
          for (let ancestor: Element | null = element; ancestor !== null; ancestor = ancestor.parentElement) {
            const itemStyle = getComputedStyle(ancestor);
            if (
              itemStyle.display === 'none' ||
              itemStyle.visibility === 'hidden' ||
              Number(itemStyle.opacity) === 0
            ) {
              return false;
            }
          }
          return true;
        },
      ),
    };
  });
  expect(state.rect, `${state.selector} must fill the 394×853 phone viewport`).toEqual({
    x: 0,
    y: 0,
    width: 394,
    height: 853,
  });
  expect(
    state.backgroundAlpha,
    `${state.selector} must own an opaque token background; computed background is ${state.backgroundColor}`,
  ).toBe('1');
  expect(state.opacity, `${state.selector} must remain fully opaque`).toBe('1');
  expect(state.pointerEvents, `${state.selector} must receive page input`).toBe('auto');
  expect(state.position, `${state.selector} must cover the page as an absolute surface`).toBe(
    'absolute',
  );
  expect(
    state.zIndex,
    `${state.selector} should stay in the active page's natural auto stacking layer`,
  ).toBe('auto');
  expect(state.pointResolvesToActiveScreen, `${state.selector} must cover prior route content`).toBe(
    true,
  );
  expect(state.staleMapTextVisible, 'map-home text must not remain visible outside an overlay').toBe(
    false,
  );
});
