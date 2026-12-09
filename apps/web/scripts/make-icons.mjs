#!/usr/bin/env node
/**
 * PWA icon generator. Renders the original BiteMap pig creature
 * (the default species and colour, idle) centred over a warm cream
 * radial background to PNGs under `apps/web/public/icons/`, and
 * writes the matching vector `apps/web/public/favicon.svg`. The
 * creature is rasterized at high density and trimmed first, so the
 * painted pig (flame and ground shadow included) — not the source
 * box with its empty headroom — is what gets centred. Run with
 * `pnpm --filter @bitemap/server exec tsx ../../apps/web/scripts/make-icons.mjs`.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COLOUR_KEYS, SPECIES_KEYS } from '../../../packages/shared/src/catalogs.ts';
import { creatureParts, creatureSvg } from '../../../packages/shared/src/creature/compose.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '../../..');
const outDir = resolve(__dirname, '../public/icons');
const faviconPath = resolve(__dirname, '../public/favicon.svg');
const brandIconPath = resolve(outDir, 'brand-icon.svg');

// Resolve `sharp` from apps/server where it is declared.
const serverRequire = createRequire(resolve(rootDir, 'apps/server/package.json'));
const sharp = serverRequire('sharp');

mkdirSync(outDir, { recursive: true });

// The original pre-session pig: default species and colour, idle.
const pigParams = { species: SPECIES_KEYS[0], colour: COLOUR_KEYS[0], state: 'idle' };
const svg = creatureSvg(pigParams, { frame: 'visual', idPrefix: 'pwa-icon' });

const untrimmedPng = await sharp(Buffer.from(svg, 'utf8'), { density: 600 }).png().toBuffer();

// Trim the empty padding around the painted artwork so compositing
// centres the pig itself.
const pigPng = await sharp(untrimmedPng).png().trim().toBuffer();

/** Bounding box of the non-transparent pixels of a PNG buffer. */
async function paintedBounds(png) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const alphaIndex = info.channels - 1;
  let minX = info.width;
  let minY = info.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < info.height; y += 1) {
    const row = y * info.width;
    for (let x = 0; x < info.width; x += 1) {
      if (data[(row + x) * info.channels + alphaIndex] > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) throw new Error('creature raster has no painted pixels');
  return { width: info.width, height: info.height, minX, minY, maxX, maxY };
}

function creamBackgroundSvg(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <radialGradient id="g" cx="50%" cy="42%" r="72%">
      <stop offset="0%" stop-color="#FFF9ED" />
      <stop offset="100%" stop-color="#EFE3CF" />
    </radialGradient>
  </defs>
  <rect width="${size}" height="${size}" fill="url(#g)" />
</svg>`;
}

async function renderSquare(size, fillFraction, filename) {
  const target = Math.round(size * fillFraction);
  const pig = await sharp(pigPng)
    .resize(target, target, {
      fit: 'inside',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
  await sharp(Buffer.from(creamBackgroundSvg(size), 'utf8'))
    .composite([{ input: pig, gravity: 'centre' }])
    .png()
    .toFile(resolve(outDir, filename));
  console.log(`generated ${filename} (${size}x${size})`);
}

async function renderBadge() {
  const size = 72;
  const target = Math.round(size * 0.8);
  const { data, info } = await sharp(pigPng)
    .resize(target, target, {
      fit: 'inside',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error(`badge raster has ${info.channels} channels`);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 20) {
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
    }
  }
  const white = await sharp(data, {
    raw: { width: info.width, height: info.height, channels: info.channels },
  })
    .png()
    .toBuffer();
  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: white, gravity: 'centre' }])
    .png()
    .toFile(resolve(outDir, 'badge-72.png'));
  console.log(`generated badge-72.png (${size}x${size})`);
}

/**
 * The vector favicon places the same pig on the same painted bounds
 * trim() finds, at the same 72% fill as icon-512.png, inside a
 * rounded warm-cream square. The bounds are measured on a raster of
 * the visual frame itself (the parts below), so pixel fractions map
 * straight onto that frame's viewBox.
 */
async function renderFavicon() {
  const size = 512;
  const fillFraction = 0.72;
  const parts = creatureParts({ ...pigParams, frame: 'visual' }, 'favicon');
  const scanSvg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" ` +
    `viewBox="${parts.viewBox}">${parts.inner}</svg>`;
  const scanPng = await sharp(Buffer.from(scanSvg, 'utf8'), { density: 600 }).png().toBuffer();
  const bounds = await paintedBounds(scanPng);
  const [viewBoxX, viewBoxY, viewBoxWidth] = parts.viewBox.split(' ').map(Number);
  const unitsPerPixel = viewBoxWidth / bounds.width;
  const centreX = viewBoxX + ((bounds.minX + bounds.maxX + 1) / 2) * unitsPerPixel;
  const centreY = viewBoxY + ((bounds.minY + bounds.maxY + 1) / 2) * unitsPerPixel;
  const paintedHeight = (bounds.maxY - bounds.minY + 1) * unitsPerPixel;
  const side = paintedHeight / fillFraction;
  const round3 = (value) => Math.round(value * 1000) / 1000;
  const faviconViewBox =
    `${round3(centreX - side / 2)} ${round3(centreY - side / 2)} ` +
    `${round3(side)} ${round3(side)}`;
  const favicon = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bm-favicon-bg" cx="50%" cy="42%" r="72%">
      <stop offset="0%" stop-color="#FFF9ED" />
      <stop offset="100%" stop-color="#EFE3CF" />
    </radialGradient>
  </defs>

  <rect width="512" height="512" rx="112" fill="url(#bm-favicon-bg)" />
  <svg width="512" height="512" viewBox="${faviconViewBox}">${parts.inner}</svg>
</svg>
`;
  writeFileSync(faviconPath, favicon);
  console.log('generated favicon.svg (512x512)');
}

await renderSquare(192, 0.72, 'icon-192.png');
await renderSquare(512, 0.72, 'icon-512.png');
await renderSquare(512, 0.6, 'icon-512-maskable.png');
await renderSquare(180, 0.72, 'apple-touch-icon-180.png');
await renderBadge();
await renderFavicon();

// The old full-bleed brand pig is retired; the creature above is the icon.
rmSync(brandIconPath, { force: true });

console.log('Generated PWA icons in', outDir);
