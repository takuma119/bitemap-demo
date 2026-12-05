import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';

import {
  ACC_KEYS,
  COLOUR_KEYS,
  HAT_KEYS,
  SPECIES_KEYS,
  type ColourKey,
  type SpeciesKey,
} from '../../packages/shared/src/catalogs';
import { compareImages, cropPng } from '../lib/parity';
import type { Rect } from '../lib/parity';
import { freezeSvgAnimations } from '../lib/v5-harness';

const DIR = fileURLToPath(new URL('../../design/v5-prototype/assets/creatures/', import.meta.url));
const RESULTS = fileURLToPath(new URL('../test-results/creature-parity.json', import.meta.url));

const CELL = 128;
const COLS = 8;
const MAX_DIFF = 0.01;
const DPR = 2;
const FREEZE = '*,*::before,*::after{animation-play-state:paused!important}';

test.use({ viewport: { width: COLS * CELL, height: 900 } });

type StateKey = 'idle' | 'walk' | 'eat' | 'sleep' | 'anon';

interface Cell {
  key: string;
  species: SpeciesKey;
  colour: ColourKey;
  /** Creature params state (`anon` maps to `idle`). */
  state: Exclude<StateKey, 'anon'>;
  hat: string | null;
  acc: string | null;
  /** Label used in the parity log. */
  file: string;
}

function read(file: string): string {
  return readFileSync(`${DIR}${file}`, 'utf8');
}

function originalCells(): Cell[] {
  const cells: Cell[] = [];
  for (const species of SPECIES_KEYS) {
    for (const colour of COLOUR_KEYS) {
      const file = `${species}-${colour}-idle.svg`;
      cells.push({
        key: `${species}-${colour}-idle`,
        species,
        colour,
        state: 'idle',
        hat: null,
        acc: null,
        file,
      });
    }
  }
  for (const species of SPECIES_KEYS) {
    for (const state of ['walk', 'eat', 'sleep', 'anon'] as const) {
      const file = `${species}-base-${state}.svg`;
      cells.push({
        key: `${species}-orig-${state}`,
        species,
        colour: 'orig',
        state: state === 'anon' ? 'idle' : state,
        hat: null,
        acc: null,
        file,
      });
    }
  }
  for (const hat of HAT_KEYS) {
    cells.push({
      key: `pig-hat-${hat}`,
      species: 'pig',
      colour: 'orig',
      state: 'idle',
      hat,
      acc: null,
      file: `pig-base-idle-hat-${hat}.svg`,
    });
  }
  for (const acc of ACC_KEYS) {
    cells.push({
      key: `pig-acc-${acc}`,
      species: 'pig',
      colour: 'orig',
      state: 'idle',
      hat: null,
      acc,
      file: `pig-base-idle-acc-${acc}.svg`,
    });
  }
  return cells;
}

// --- palette oracle --------------------------------------------------------

const TOKEN_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;
const GID = /cr\d+-b/g;

function closeOf(text: string, start: number): number {
  const tag = /<g\b[^>]*>|<\/g>/g;
  tag.lastIndex = start;
  let depth = 0;
  for (;;) {
    const match = tag.exec(text);
    if (match === null) throw new Error('unbalanced <g> in an oracle file');
    if (match[0] === '</g>') {
      depth -= 1;
      if (depth === 0) return tag.lastIndex;
    } else {
      depth += 1;
    }
  }
}

function paletteRanges(svg: string): Array<[number, number]> {
  const defs = /<defs>[\s\S]*?<\/defs>/.exec(svg);
  if (defs === null) throw new Error('oracle file has no defs');
  const bodyOpen = svg.indexOf('<g class="cr-body">');
  if (bodyOpen < 0) throw new Error('oracle file has no body');
  return [
    [defs.index, defs.index + defs[0].length],
    [bodyOpen, closeOf(svg, bodyOpen)],
  ];
}

function regionText(svg: string): string {
  return paletteRanges(svg)
    .map(([start, end]) => svg.slice(start, end))
    .join('');
}

function tokensOf(svg: string): string[] {
  return [...regionText(svg).matchAll(TOKEN_RE)].map((match) => match[0]);
}

function colourMap(orig: string, colour: string): Map<string, string> {
  expect(regionText(orig).replace(TOKEN_RE, '\u0000').replace(GID, 'G')).toBe(
    regionText(colour).replace(TOKEN_RE, '\u0000').replace(GID, 'G'),
  );
  const from = tokensOf(orig);
  const to = tokensOf(colour);
  expect(to).toHaveLength(from.length);
  const map = new Map<string, string>();
  for (let i = 0; i < from.length; i += 1) {
    const a = from[i]!;
    const b = to[i]!;
    if (a === b) continue;
    const seen = map.get(a);
    if (seen !== undefined) expect(seen).toBe(b);
    map.set(a, b);
  }
  const values = [...map.values()];
  expect(new Set(values).size).toBe(values.length);
  return map;
}

function swapColours(svg: string, map: Map<string, string>): string {
  let out = svg;
  for (const [start, end] of [...paletteRanges(svg)].reverse()) {
    const region = out.slice(start, end).replace(TOKEN_RE, (token) => map.get(token) ?? token);
    out = out.slice(0, start) + region + out.slice(end);
  }
  return out;
}

/** The 90 palette-swapped originals used by the second half of the matrix. */
function swappedCells(): Array<Cell & { svg: string }> {
  const cells: Array<Cell & { svg: string }> = [];
  for (const species of SPECIES_KEYS) {
    const orig = read(`${species}-orig-idle.svg`);
    for (const colour of COLOUR_KEYS) {
      if (colour === 'orig') continue;
      const map = colourMap(orig, read(`${species}-${colour}-idle.svg`));
      for (const state of ['walk', 'eat', 'sleep'] as const) {
        const file = `${species}-base-${state}.svg`;
        cells.push({
          key: `${species}-${colour}-${state}`,
          species,
          colour,
          state,
          hat: null,
          acc: null,
          file,
          svg: swapColours(read(file), map),
        });
      }
    }
  }
  return cells;
}

function cellRect(index: number): Rect {
  return {
    x: (index % COLS) * CELL,
    y: Math.floor(index / COLS) * CELL,
    width: CELL,
    height: CELL,
  };
}

async function freezeApp(page: Page): Promise<void> {
  await page.addInitScript((css: string) => {
    const install = () => {
      if (document.getElementById('bm-freeze')) return;
      const style = document.createElement('style');
      style.id = 'bm-freeze';
      style.textContent = css;
      document.head.appendChild(style);
    };
    if (document.head) {
      install();
      return;
    }
    // Init scripts run before <head> exists; install the rule as soon as the
    // parser creates it, which is still before the deferred app module runs.
    const observer = new MutationObserver(() => {
      if (document.head) {
        observer.disconnect();
        install();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  }, FREEZE);
}

async function oraclePage(page: Page, cells: Array<{ svg: string }>): Promise<void> {
  const html = [
    '<!doctype html><html><head><style>',
    'html,body{margin:0;padding:0;background:#fff}',
    `.grid{display:grid;grid-template-columns:repeat(${COLS},${CELL}px);width:${COLS * CELL}px}`,
    `.cell{width:${CELL}px;height:${CELL}px;overflow:hidden;line-height:0}`,
    `img{display:block;width:${CELL}px;height:${CELL}px}`,
    '</style></head><body><div class="grid">',
    ...cells.map(
      (cell) =>
        `<div class="cell"><img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(
          freezeSvgAnimations(cell.svg),
        )}"></div>`,
    ),
    '</div></body></html>',
  ].join('');
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await Promise.all(
      Array.from(document.images).map((image) => image.decode().catch(() => undefined)),
    );
  });
}

test('creature cells match the original SVG files', async ({ page, context }) => {
  test.setTimeout(180_000);
  const originals = originalCells();
  const swapped = swappedCells();
  const cells: Cell[] = [
    ...originals,
    ...swapped.map((cell) => ({
      key: cell.key,
      species: cell.species,
      colour: cell.colour,
      state: cell.state,
      hat: cell.hat,
      acc: cell.acc,
      file: cell.file,
    })),
  ];
  expect(cells).toHaveLength(167);

  const originalSvg = originals.map((cell) => ({ svg: read(cell.file) }));
  const all = [...originalSvg, ...swapped];

  await oraclePage(page, all);

  const app = await context.newPage();
  await freezeApp(app);
  await app.goto('/__gallery/creatures?set=parity', { waitUntil: 'load' });
  await app.locator('[data-cell]').first().waitFor({ state: 'visible' });
  expect(await app.locator('[data-cell]').count()).toBe(167);
  await app.evaluate(async () => {
    await document.fonts.ready;
  });
  const first = await app.locator('[data-cell]').first().boundingBox();
  expect(first, 'the first visual cell sits at the page origin').toMatchObject({
    x: 0,
    y: 0,
    width: CELL,
    height: CELL,
  });

  // One screenshot per page, cropped per cell in Node: per-cell clip captures
  // are far too slow through SwiftShader.
  const expectedPage = PNG.sync.read(await page.screenshot({ fullPage: true }));
  const actualPage = PNG.sync.read(await app.screenshot({ fullPage: true }));

  const results: Array<{ key: string; ratio: number; diffPixels: number; pixels: number }> = [];
  let worst: { key: string; ratio: number } = { key: '', ratio: -1 };

  for (let i = 0; i < cells.length; i += 1) {
    const key = cells[i]!.key;
    expect(await app.locator('[data-cell]').nth(i).getAttribute('data-cell')).toBe(key);
    const rect = cellRect(i);
    const expected = cropPng(expectedPage, rect, DPR);
    const actual = cropPng(actualPage, rect, DPR);
    const result = compareImages(expected, actual, { threshold: 0.1, dpr: DPR });
    results.push({
      key,
      ratio: result.ratio,
      diffPixels: result.diffPixels,
      pixels: result.comparedPixels,
    });
    if (result.ratio > worst.ratio) worst = { key, ratio: result.ratio };
  }

  mkdirSync(fileURLToPath(new URL('../test-results/', import.meta.url)), { recursive: true });
  writeFileSync(RESULTS, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`CREATURE PARITY max ${(worst.ratio * 100).toFixed(3)}% at ${worst.key || '(none)'}`);

  const failures = results.filter((result) => result.ratio > MAX_DIFF);
  expect(
    failures.map((failure) => `${failure.key}: ${(failure.ratio * 100).toFixed(2)}%`),
    'every cell must stay within 1%',
  ).toEqual([]);

  await app.close();
});

test('visual frame centres the creature in its cell', async ({ context }) => {
  test.setTimeout(120_000);
  const cells: Array<{ key: string; species: SpeciesKey; hat: string | null }> = [];
  for (const species of SPECIES_KEYS) {
    for (const hat of [null, ...HAT_KEYS]) {
      cells.push({ key: `${species}-${hat ?? 'none'}`, species, hat });
    }
  }

  const app = await context.newPage();
  await freezeApp(app);
  await app.goto('/__gallery/creatures?set=visual', { waitUntil: 'load' });
  await app.locator('[data-cell]').first().waitFor({ state: 'visible' });
  expect(await app.locator('[data-cell]').count()).toBe(cells.length);

  let maxOffset = 0;
  for (const cell of cells) {
    const locator = app.locator(`[data-cell="${cell.key}"]`);
    // getBBox() is the fill geometry the viewBox was measured from; map it to
    // screen pixels through the SVG's own CTM rather than the element box.
    const rigBox = await locator.locator('.cr-rig').evaluate((element) => {
      const box = (element as SVGGraphicsElement).getBBox();
      const matrix = (element as SVGGraphicsElement).getScreenCTM();
      if (!matrix) throw new Error('no screen CTM');
      const points: Array<[number, number]> = [
        [box.x, box.y],
        [box.x + box.width, box.y],
        [box.x, box.y + box.height],
        [box.x + box.width, box.y + box.height],
      ];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [x, y] of points) {
        const px = matrix.a * x + matrix.c * y + matrix.e;
        const py = matrix.b * x + matrix.d * y + matrix.f;
        minX = Math.min(minX, px);
        minY = Math.min(minY, py);
        maxX = Math.max(maxX, px);
        maxY = Math.max(maxY, py);
      }
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    });
    const svgBox = await locator.locator('svg.cr').evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    const svgCx = svgBox.x + svgBox.width / 2;
    const svgCy = svgBox.y + svgBox.height / 2;
    const rigCx = rigBox.x + rigBox.width / 2;
    const rigCy = rigBox.y + rigBox.height / 2;
    maxOffset = Math.max(maxOffset, Math.abs(rigCx - svgCx), Math.abs(rigCy - svgCy));
    expect(Math.abs(rigCx - svgCx), `${cell.key} centre x`).toBeLessThanOrEqual(1);
    expect(Math.abs(rigCy - svgCy), `${cell.key} centre y`).toBeLessThanOrEqual(1);
    expect(rigBox.x, `${cell.key} inside left`).toBeGreaterThanOrEqual(svgBox.x - 1);
    expect(rigBox.y, `${cell.key} inside top`).toBeGreaterThanOrEqual(svgBox.y - 1);
    expect(rigBox.x + rigBox.width, `${cell.key} inside right`).toBeLessThanOrEqual(
      svgBox.x + svgBox.width + 1,
    );
    expect(rigBox.y + rigBox.height, `${cell.key} inside bottom`).toBeLessThanOrEqual(
      svgBox.y + svgBox.height + 1,
    );
  }
  console.log(`CREATURE VISUAL max offset ${maxOffset.toFixed(3)}px`);

  await app.close();
});
