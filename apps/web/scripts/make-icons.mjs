#!/usr/bin/env node
/**
 * One-off PWA icon generator. Renders the default BiteMap creature centred on
 * the v5 cream background (`--c-bg`: #f2ece2) to PNGs under `apps/web/public/icons/`.
 * Run with `npx tsx apps/web/scripts/make-icons.mjs` (or `pnpm tsx …`).
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COLOUR_KEYS, SPECIES_KEYS } from '../../../packages/shared/src/catalogs.ts';
import { creatureSvg } from '../../../packages/shared/src/creature/compose.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '../../..');
const outDir = resolve(__dirname, '../public/icons');

// Resolve `sharp` from apps/server where it is declared.
const serverRequire = createRequire(resolve(rootDir, 'apps/server/package.json'));
const sharp = serverRequire('sharp');

mkdirSync(outDir, { recursive: true });

const CREAM = '#f2ece2';
const svg = creatureSvg(
  { species: SPECIES_KEYS[0], colour: COLOUR_KEYS[0], state: 'idle' },
  { frame: 'visual', idPrefix: 'pwa-icon' },
);
const svgBuf = Buffer.from(svg, 'utf8');

async function renderSquare(size, paddingFraction, filename) {
  const inner = Math.round(size * (1 - paddingFraction * 2));
  const creaturePng = await sharp(svgBuf, { density: 300 })
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: CREAM,
    },
  })
    .composite([{ input: creaturePng, gravity: 'centre' }])
    .png()
    .toFile(resolve(outDir, filename));
}

async function renderBadge(size, filename) {
  // Monochrome white silhouette on transparent background for Android notification badge.
  const inner = Math.round(size * 0.8);
  const { data, info } = await sharp(svgBuf, { density: 300 })
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 20) {
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
    } else {
      data[i + 3] = 0;
    }
  }

  const badgeInner = await sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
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
    .composite([{ input: badgeInner, gravity: 'centre' }])
    .png()
    .toFile(resolve(outDir, filename));
}

await renderSquare(192, 0.1, 'icon-192.png');
await renderSquare(512, 0.1, 'icon-512.png');
await renderSquare(512, 0.2, 'icon-512-maskable.png');
await renderSquare(180, 0.1, 'apple-touch-icon-180.png');
await renderBadge(72, 'badge-72.png');

console.log('Generated PWA icons in', outDir);
