#!/usr/bin/env node
/**
 * PWA icon generator. Renders the BiteMap brand icon
 * (`apps/web/public/icons/brand-icon.svg`, the full-bleed winking pig
 * with a butter-gold map-pin crest) to PNGs under
 * `apps/web/public/icons/`. Run with
 * `node apps/web/scripts/make-icons.mjs`.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '../../..');
const outDir = resolve(__dirname, '../public/icons');
const brandIconPath = resolve(outDir, 'brand-icon.svg');

// Resolve `sharp` from apps/server where it is declared.
const serverRequire = createRequire(resolve(rootDir, 'apps/server/package.json'));
const sharp = serverRequire('sharp');

mkdirSync(outDir, { recursive: true });

const brandSvg = readFileSync(brandIconPath, 'utf8');

async function render(svg, size, filename) {
  await sharp(Buffer.from(svg, 'utf8'), { density: 300 })
    .resize(size, size)
    .png()
    .toFile(resolve(outDir, filename));
  console.log(`generated ${filename} (${size}x${size})`);
}

// Maskable: shrink only the hero group (pin crest, winking face and
// snout) by 0.82 around the centre so it sits comfortably inside
// Android's circular adaptive mask; the rosy background and corner
// ears stay full-bleed.
const HERO_OPEN_TAG = '<g id="bm-hero">';
const HERO_MASKABLE_TAG =
  '<g id="bm-hero" transform="translate(256 256) scale(0.82) translate(-256 -256)">';
if (!brandSvg.includes(HERO_OPEN_TAG)) {
  throw new Error(`brand-icon.svg is missing ${HERO_OPEN_TAG}`);
}
const maskableSvg = brandSvg.replace(HERO_OPEN_TAG, HERO_MASKABLE_TAG);

// Notification badge: monochrome white bitten-pin silhouette on a
// transparent background, with a hollow circular centre cutout and a
// single clean bite. Kept unchanged: it stays crisp and legible at
// 24dp Android status-bar size.
const BADGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <mask id="bm-badge-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
      <rect width="512" height="512" fill="#FFFFFF" />
      <circle cx="372" cy="142" r="62" fill="#000000" />
      <circle cx="256" cy="218" r="50" fill="#000000" />
    </mask>
  </defs>
  <path d="M 256 90 C 185.3 90 128 147.3 128 218 C 128 294 218 386 247.5 415.5 C 252.2 420.2 259.8 420.2 264.5 415.5 C 294 386 384 294 384 218 C 384 147.3 326.7 90 256 90 Z" fill="#FFFFFF" mask="url(#bm-badge-mask)" />
</svg>`;

await render(brandSvg, 192, 'icon-192.png');
await render(brandSvg, 512, 'icon-512.png');
await render(brandSvg, 180, 'apple-touch-icon-180.png');
await render(maskableSvg, 512, 'icon-512-maskable.png');
await render(BADGE_SVG, 72, 'badge-72.png');

console.log('Generated PWA icons in', outDir);
