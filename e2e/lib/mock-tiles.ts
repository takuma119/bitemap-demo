/**
 * Offline map tiles for E2E: `/planet` answers a minimal TileJSON and every
 * tile/glyph request is empty. No test ever reaches the internet; the map's
 * error listener swallows the (expected) empty-tile errors.
 */
import type { BrowserContext, Page, Route } from '@playwright/test';

const TEST_TILEJSON = {
  tilejson: '3.0.0',
  name: 'BiteMap test tiles',
  tiles: ['https://tiles.openfreemap.org/tiles/{z}/{x}/{y}.pbf'],
  minzoom: 0,
  maxzoom: 14,
};

async function handleTileRequest(route: Route): Promise<void> {
  const url = route.request().url();
  if (url.endsWith('/planet') || url.includes('/planet?')) {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(TEST_TILEJSON),
    });
    return;
  }
  await route.fulfill({ status: 200, contentType: 'application/x-protobuf', body: '' });
}

export async function mockMapTiles(target: Page | BrowserContext): Promise<void> {
  await target.route('https://tiles.openfreemap.org/**', handleTileRequest);
}
