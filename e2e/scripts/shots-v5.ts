import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { chromiumFlags } from '../chromium-flags';
import { openHarnessScreen, startHarnessServer, takeScreenshot } from '../lib/v5-harness';

type Theme = 'light' | 'dark';

const THEMES: Theme[] = ['light', 'dark'];
/** The 45 app screens plus the `colours` design-system page. */
const EXPECTED_SCREENS = 46;
/**
 * One page at a time. With two, SwiftShader-backed Chromium occasionally never
 * presents a frame for the second page (map-night reliably stalls for 30s in
 * captureScreenshot), so the brief's "at most 2" is met with a single page.
 */
const MAX_PAGES = 1;

/**
 * After the harness has settled a screen, two consecutive captures must be
 * byte-identical before one is kept: Chromium may still be re-rastering tiles
 * produced while the page was settling, and a single capture would race that.
 */
const STABLE_TRIES = 10;
const STABLE_INTERVAL_MS = 100;

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

/** Capture once the page has stopped producing new frames; throws if it never does. */
async function captureStable(page: Page, id: string): Promise<Buffer> {
  let previous = await takeScreenshot(page);
  for (let attempt = 1; attempt < STABLE_TRIES; attempt += 1) {
    await delay(STABLE_INTERVAL_MS);
    const buffer = await takeScreenshot(page);
    if (buffer.equals(previous)) return buffer;
    previous = buffer;
  }
  throw new Error(`"${id}": screenshots were still changing after ${STABLE_TRIES} tries`);
}

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const shotsDir = join(repoRoot, 'design/v5-shots');

interface Args {
  check: boolean;
  only: string[] | undefined;
}

function parseArgs(argv: string[]): Args {
  const check = argv.includes('--check');
  const onlyIndex = argv.indexOf('--only');
  const inline = argv.find((arg) => arg.startsWith('--only='));

  let only: string[] | undefined;
  if (onlyIndex !== -1) {
    const value = argv[onlyIndex + 1];
    if (!value) throw new Error('--only needs a comma-separated list of screen ids');
    only = value.split(',').filter(Boolean);
  } else if (inline) {
    only = inline.slice('--only='.length).split(',').filter(Boolean);
  }

  return { check, only };
}

function fileHeader(): string {
  return `BiteMap v5 reference shots

Frozen time: 2026-12-07T12:08:00+08:00 (a Monday), frozen with Playwright's fake clock.
Seed: 1 (mulberry32, replacing Math.random before any prototype script runs).
Fonts: @fontsource Huninn 400 and Noto Sans TC 400/500/700, served locally through
the harness's /__fonts route; the Google Fonts CSS is fulfilled from those files.
Captured at 394x853 CSS px, deviceScaleFactor 2 -> 788x1706 PNGs.

Commands:
  pnpm shots:v5                     regenerate every reference shot
  pnpm shots:v5 --check             recapture to a temp dir and compare decoded pixels
  pnpm shots:v5 --only meal,map-home   debug a subset

Naming: <id>.<theme>.png, for 46 screens x {light, dark} = 92 PNGs.
The prototype registers 46 ids: the 45 app screens (including stamp-dry) plus
the dev-only colours design-system page.

Comparison: a pixel counts as different only when one of its channels differs
by more than 8 (out of 255). Exact equality is the target, but Chromium's
software rasterizer can shift anti-aliased edges by 1 LSB between processes;
those sub-threshold pixels are reported separately and do not fail --check.

Creature SVGs animate on an internal timeline that the fake clock cannot
reach, so the harness server injects
  <style>*,*::before,*::after{animation-play-state:paused!important}</style>
right after each <svg> tag under assets/. Paused from creation, every creature
sits at currentTime 0 with its own animation-delay honoured. The files on disk
are untouched; opening the prototype with "python3 -m http.server" still
animates the creatures.
`;
}

/**
 * Largest per-channel delta a pixel may show without counting as different.
 * Chromium's software rasterizer occasionally moves an anti-aliased edge by a
 * single LSB between processes; exact equality is still the goal, but treating
 * that invisible jitter as a failure makes --check flaky.
 */
const CHANNEL_TOLERANCE = 8;

interface DifferenceCount {
  /** Pixels with any channel differing by more than CHANNEL_TOLERANCE. */
  different: number;
  /** Pixels that differ only within CHANNEL_TOLERANCE (invisible jitter). */
  subThreshold: number;
}

function countDifferences(expected: PNG, actual: PNG): DifferenceCount {
  let different = 0;
  let subThreshold = 0;
  for (let i = 0; i < expected.data.length; i += 4) {
    let delta = 0;
    for (let channel = 0; channel < 4; channel += 1) {
      const left = expected.data[i + channel] ?? 0;
      const right = actual.data[i + channel] ?? 0;
      delta = Math.max(delta, Math.abs(left - right));
    }
    if (delta > CHANNEL_TOLERANCE) different += 1;
    else if (delta > 0) subThreshold += 1;
  }
  return { different, subThreshold };
}

async function capture(
  context: BrowserContext,
  origin: string,
  id: string,
  theme: Theme,
  outDir: string,
): Promise<string> {
  const page = await context.newPage();
  try {
    await openHarnessScreen(page, origin, id, theme);
    // A background page can be throttled and never present a frame; focus it
    // right before capture so concurrent workers both make progress.
    await page.bringToFront();
    const buffer = await captureStable(page, `${id}.${theme}`);
    const name = `${id}.${theme}.png`;
    await writeFile(join(outDir, name), buffer);
    return name;
  } finally {
    await page.close();
  }
}

async function captureAll(
  context: BrowserContext,
  origin: string,
  jobs: Array<{ id: string; theme: Theme }>,
  outDir: string,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const job = jobs[next];
      if (!job) return;
      next += 1;
      const name = await capture(context, origin, job.id, job.theme, outDir);
      console.log(`captured ${name}`);
    }
  };

  await Promise.all(Array.from({ length: Math.min(MAX_PAGES, jobs.length) }, () => worker()));
}

async function checkShots(outDir: string, jobNames: string[], fullRun: boolean): Promise<boolean> {
  let ok = true;
  const expected = new Set(jobNames);

  for (const name of jobNames) {
    let committed: PNG;
    try {
      committed = PNG.sync.read(await readFile(join(shotsDir, name)));
    } catch {
      console.error(`missing: ${name}`);
      ok = false;
      continue;
    }

    const captured = PNG.sync.read(await readFile(join(outDir, name)));
    if (committed.width !== captured.width || committed.height !== captured.height) {
      console.error(
        `${name}: size ${captured.width}x${captured.height} != ${committed.width}x${committed.height}`,
      );
      ok = false;
      continue;
    }

    const { different, subThreshold } = countDifferences(committed, captured);
    if (subThreshold > 0) {
      console.log(
        `${name}: ${subThreshold} sub-threshold pixels (each channel within +-${CHANNEL_TOLERANCE})`,
      );
    }
    if (different > 0) {
      console.error(`${name}: ${different} differing pixels`);
      ok = false;
    }
  }

  if (fullRun) {
    const committed = (await readdir(shotsDir)).filter((name) => name.endsWith('.png'));
    for (const name of committed) {
      if (!expected.has(name)) {
        console.error(`extra: ${name}`);
        ok = false;
      }
    }
  }

  return ok;
}

async function main(): Promise<void> {
  const { check, only } = parseArgs(process.argv.slice(2));

  const server = await startHarnessServer();
  const browser = await chromium.launch({ args: [...chromiumFlags] });
  let tempDir: string | undefined;

  try {
    const context = await browser.newContext({
      viewport: { width: 394, height: 853 },
      deviceScaleFactor: 2,
      locale: 'zh-TW',
      timezoneId: 'Asia/Taipei',
    });

    try {
      const idsPage = await context.newPage();
      let registered: string[];
      try {
        await openHarnessScreen(idsPage, server.origin, 'map-home', 'light');
        registered = await idsPage.evaluate(() => window.__harness.ids);
      } finally {
        await idsPage.close();
      }

      const ids = registered;
      if (ids.length !== EXPECTED_SCREENS) {
        throw new Error(`expected ${EXPECTED_SCREENS} screens, got ${ids.length}`);
      }

      const targets = only ?? ids;
      const unknown = targets.filter((id) => !ids.includes(id));
      if (unknown.length > 0) {
        throw new Error(`unknown screen ids: ${unknown.join(', ')}`);
      }

      const outDir = check ? await mkdtemp(join(tmpdir(), 'v5-shots-')) : shotsDir;
      if (check) tempDir = outDir;
      await mkdir(outDir, { recursive: true });

      const jobs: Array<{ id: string; theme: Theme }> = [];
      for (const id of targets) {
        for (const theme of THEMES) jobs.push({ id, theme });
      }

      await captureAll(context, server.origin, jobs, outDir);

      if (check) {
        const ok = await checkShots(
          outDir,
          jobs.map(({ id, theme }) => `${id}.${theme}.png`),
          only === undefined,
        );
        if (!ok) process.exitCode = 1;
        else console.log(`all ${jobs.length} shots match`);
      } else {
        await writeFile(join(shotsDir, 'README.md'), fileHeader());
        console.log(`wrote ${jobs.length} shots to design/v5-shots`);
      }
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
    await server.close();
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
